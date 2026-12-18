import { NextResponse } from 'next/server';
import { errorResponse, limited, originAllowed, requestIp } from '../../../lib/proxy';
import { validateClientSecretResponse } from '../../../lib/realtime.mjs';

export async function POST(request: Request) {
  if (!originAllowed(request)) return errorResponse('Request origin is not allowed.', 403);
  if (limited(requestIp(request), Date.now(), 3, 500)) return errorResponse('Too many live session requests. Please wait a minute and try again.', 429, 'rate_limited');

  const key = process.env.SIGN_SPEAK_API_KEY;
  if (!key) return errorResponse('Sign-Speak is not configured. You can continue by typing.', 503, 'demo');

  const payload = {
    expires_after_seconds: 60,
    session: {
      modalities: ['slr'],
      slr: {
        model: process.env.SIGN_SPEAK_MODEL || 'iris.5.glance',
        interim: { model: 'iris.5.glimpse', rate_hz: 2 },
      },
    },
  };

  try {
    const response = await fetch('https://api.sign-speak.com/v1/realtime/client_secrets', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      if (response.status === 402) return errorResponse('Sign-Speak credits are exhausted. Add credits or continue by typing.', 402, 'credit_exhausted');
      if (response.status === 429) return errorResponse('Sign-Speak is rate limiting requests. Please wait and try again.', 429, 'rate_limited');
      return errorResponse('Sign-Speak could not create a live session. Check account access and try again later.', 502, 'api_error');
    }
    const data: unknown = await response.json().catch(() => null);
    const clientSecret = validateClientSecretResponse(data);
    if (!clientSecret) return errorResponse('Sign-Speak returned an invalid live session response.', 502, 'api_error');
    return NextResponse.json(clientSecret, { status: 200 });
  } catch (error) {
    return errorResponse(error instanceof Error && error.name === 'TimeoutError' ? 'Sign-Speak session request timed out.' : 'Could not reach Sign-Speak. Check your connection and try again.', 502, 'api_down');
  }
}
