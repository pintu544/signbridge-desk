import { NextResponse } from 'next/server';
import { errorResponse, jobLimiter, originAllowed, requestIp } from '../../../lib/proxy';
import { jobResourcePath, validJobId } from '../../../lib/jobs.mjs';

export async function GET(request: Request) {
  // Same-origin browser polling only: reject cross-site fetches and any
  // Origin that does not match this host.
  const fetchSite = request.headers.get('sec-fetch-site');
  if ((fetchSite && fetchSite !== 'same-origin') || (request.headers.get('origin') && !originAllowed(request))) return errorResponse('Request origin is not allowed.', 403);
  if (jobLimiter(requestIp(request))) return errorResponse('Too many requests. Please wait a minute and try again.', 429, 'rate_limited');
  const url = new URL(request.url);
  const kind = url.searchParams.get('kind');
  const id = url.searchParams.get('id');
  const path = kind && id && validJobId(id) ? jobResourcePath(kind, id) : null;
  if (!path) return errorResponse('Invalid job kind or id.', 400);
  const key = process.env.SIGN_SPEAK_API_KEY;
  if (!key) return errorResponse('Sign-Speak is not configured. You can continue in demo mode.', 503, 'demo');
  try {
    const response = await fetch(`https://api.sign-speak.com/v1/${path}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20_000) });
    if (!response.ok) {
      if (response.status === 402) return errorResponse('Sign-Speak credits are exhausted.', 402, 'credit_exhausted');
      if (response.status === 429) return errorResponse('Sign-Speak is rate limiting requests.', 429, 'rate_limited');
      return errorResponse('Sign-Speak could not retrieve this job.', response.status >= 500 ? 502 : response.status, 'api_error');
    }
    const data = await response.json().catch(() => null);
    return NextResponse.json(data ?? {}, { status: 200 });
  } catch (error) {
    return errorResponse(error instanceof Error && error.name === 'TimeoutError' ? 'Sign-Speak request timed out.' : 'Could not reach Sign-Speak.', 502, 'api_down');
  }
}
