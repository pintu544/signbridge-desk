import { NextResponse } from 'next/server';
import { MAX_PROXY_BODY_BYTES, validateProxyBody } from './proxy-validation.mjs';

const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 20;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
export function originAllowed(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
}

export function limited(ip: string, now = Date.now(), limit = RATE_LIMIT, cap = 5_000) {
  for (const [key, bucket] of rateBuckets) if (bucket.resetAt <= now) rateBuckets.delete(key);
  if (!rateBuckets.has(ip) && rateBuckets.size >= cap) rateBuckets.delete(rateBuckets.keys().next().value!);
  const current = rateBuckets.get(ip);
  if (!current || current.resetAt <= now) {
    rateBuckets.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return false;
  }
  current.count += 1;
  return current.count > limit;
}

export function requestIp(request: Request) {
  return request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
}

export function errorResponse(message: string, status: number, mode?: string) {
  return NextResponse.json({ ...(mode ? { mode } : {}), error: message }, { status });
}

async function readLimitedBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return { body: '', tooLarge: false };
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_PROXY_BODY_BYTES) {
        await reader.cancel();
        return { body: '', tooLarge: true };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  return { body: new TextDecoder().decode(body), tooLarge: false };
}

export async function proxy(path: string, request: Request) {
  if (!originAllowed(request)) return errorResponse('Request origin is not allowed.', 403);
  if (limited(requestIp(request))) return errorResponse('Too many requests. Please wait a minute and try again.', 429, 'rate_limited');

  const declaredLength = Number(request.headers.get('content-length') || 0);
  if (declaredLength > MAX_PROXY_BODY_BYTES) return errorResponse('Request body is too large.', 413);

  let rawBody: string;
  try {
    const result = await readLimitedBody(request);
    if (result.tooLarge) return errorResponse('Request body is too large.', 413);
    rawBody = result.body;
  } catch {
    return errorResponse('Could not read the request body.', 400);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return errorResponse('Request body must contain valid JSON.', 400);
  }

  const validation = validateProxyBody(path, parsed);
  if (validation.error) return errorResponse(validation.error, 400);

  const key = process.env.SIGN_SPEAK_API_KEY;
  if (!key) return errorResponse('Sign-Speak is not configured. You can still add messages to the transcript.', 503, 'demo');

  const payload = { ...validation.value } as Record<string, unknown>;
  if (path === 'sign/translations') payload.model = process.env.SIGN_SPEAK_MODEL || 'iris.5.glance';

  try {
    const response = await fetch(`https://api.sign-speak.com/v1/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(60_000),
    });
    const contentType = response.headers.get('content-type') || '';
    let data: unknown = null;
    if (contentType.includes('application/json')) {
      try { data = await response.json(); } catch { data = null; }
    }
    if (!response.ok) {
      if (response.status === 402) return errorResponse('Sign-Speak credits are exhausted. Add credits or continue in demo mode.', 402, 'credit_exhausted');
      if (response.status === 429) return errorResponse('Sign-Speak is rate limiting requests. Please wait and try again.', 429, 'rate_limited');
      return errorResponse('Sign-Speak could not complete this request.', response.status >= 500 ? 502 : response.status, 'api_error');
    }
    return NextResponse.json(data ?? {}, { status: response.status });
  } catch (error) {
    return errorResponse(error instanceof Error && error.name === 'TimeoutError' ? 'Sign-Speak request timed out.' : 'Could not reach Sign-Speak. Check your connection and try again.', 502, 'api_down');
  }
}
