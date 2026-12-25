import { NextResponse } from 'next/server';
import { MAX_PROXY_BODY_BYTES, buildUpstreamPayload, validateProxyBody } from './proxy-validation.mjs';
import { createLimiter } from './rate-limit.mjs';

// Separate bucket scopes: polling and realtime minting must not consume the
// proxy allowance, and proxy use must not block live translation.
export const proxyLimiter = createLimiter({ limit: 20, cap: 5_000 });
export const jobLimiter = createLimiter({ limit: 60, cap: 5_000 });
export const realtimeLimiter = createLimiter({ limit: 3, cap: 500 });
export function originAllowed(request: Request) {
  const origin = request.headers.get('origin');
  // Browsers always send Origin on POST; a missing Origin means a non-browser
  // caller (curl/scripts) trying to spend the server-side API key. Reject.
  if (!origin) return false;
  try { return new URL(origin).host === new URL(request.url).host; } catch { return false; }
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
  if (proxyLimiter(requestIp(request))) return errorResponse('Too many requests. Please wait a minute and try again.', 429, 'rate_limited');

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

  const payload = buildUpstreamPayload(path, validation.value);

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
    const headers: Record<string, string> = {};
    const location = response.headers.get('location');
    if (location && /\/(?:sign\/translations|sign\/generations|audio\/transcriptions)\/[A-Za-z0-9_-]{1,128}(?:\?.*)?$/.test(location)) {
      headers.Location = location;
    }
    return NextResponse.json(data ?? {}, { status: response.status, headers });
  } catch (error) {
    // A POST timeout may mean the job was accepted and charged upstream;
    // label it distinctly so the UI warns instead of inviting a retry.
    if (error instanceof Error && error.name === 'TimeoutError') {
      return errorResponse('Sign-Speak request timed out; it may still be processing upstream.', 504, 'upstream_timeout');
    }
    return errorResponse('Could not reach Sign-Speak. Check your connection and try again.', 502, 'api_down');
  }
}
