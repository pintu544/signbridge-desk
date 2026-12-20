// Only fields that are actually forwarded upstream are accepted. Fields that
// look plausible but are not forwarded are rejected with an explicit error
// instead of being silently dropped, so a caller asking for e.g. BSL or a
// different speech speed never receives default output with a 200.
const ROUTE_FIELDS = {
  'sign/translations': ['input'],
  'sign/generations': ['text'],
  'audio/speech': ['text', 'voice'],
  'audio/transcriptions': ['url', 'language'],
};

const UNSUPPORTED_FIELDS = {
  'sign/translations': ['sign_language', 'language'],
  'sign/generations': ['language', 'sign_language'],
  'audio/speech': ['response_format', 'speed'],
  'audio/transcriptions': ['prompt'],
};

export const MAX_PROXY_BODY_BYTES = 16 * 1024;

export function buildUpstreamPayload(path, value, env = process.env) {
  switch (path) {
    case 'sign/generations':
      return {
        model: env.SIGN_SPEAK_GENERATION_MODEL || 'slg.3.md',
        input: { text: value.text },
        avatar: 'default-female',
      };
    case 'sign/translations':
      return {
        model: env.SIGN_SPEAK_MODEL || 'iris.5.glance',
        input: value.input,
      };
    case 'audio/speech':
      return {
        model: 'tts.1',
        input: value.text,
        voice: value.voice || 'default-female',
      };
    case 'audio/transcriptions':
      return {
        model: 'asr.1',
        input: { url: value.url },
        ...(value.language ? { language: value.language } : {}),
      };
    default:
      throw new Error('Unknown API route.');
  }
}

export function validateProxyBody(path, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Expected a JSON object.' };
  }

  const allowed = ROUTE_FIELDS[path];
  if (!allowed) return { error: 'Unknown API route.' };

  for (const field of UNSUPPORTED_FIELDS[path] ?? []) {
    if (field in body) {
      return { error: `Field "${field}" is not supported by this route and would not be forwarded; remove it.` };
    }
  }

  const result = {};
  for (const field of allowed) {
    if (!(field in body)) continue;
    const value = body[field];
    if (field === 'input' && path === 'sign/translations') {
      if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.url !== 'string' || !validHttpUrl(value.url)) {
        return { error: 'A valid clip URL is required.' };
      }
      result.input = { url: value.url.trim() };
    } else if (field === 'url' && path === 'audio/transcriptions') {
      if (typeof value !== 'string' || !validHttpUrl(value)) {
        return { error: 'A valid audio URL is required.' };
      }
      result.url = value.trim();
    } else if (typeof value === 'string') {
      if (value.trim()) result[field] = value.trim();
      // Empty/whitespace falls through to the required-field error below.
    } else {
      return { error: `Field "${field}" must be a non-empty string.` };
    }
  }

  if (path === 'sign/translations' && !result.input) return { error: 'A valid clip URL is required.' };
  if ((path === 'sign/generations' || path === 'audio/speech') && !result.text) return { error: 'Text is required.' };
  if (path === 'audio/transcriptions' && !result.url) return { error: 'A valid audio URL is required.' };
  return { value: result };
}

export function validHttpUrl(value) {
  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && Boolean(url.hostname);
  } catch {
    return false;
  }
}
