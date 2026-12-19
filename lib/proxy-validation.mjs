const ROUTE_FIELDS = {
  'sign/translations': ['input', 'sign_language', 'language'],
  'sign/generations': ['text', 'language', 'sign_language'],
  'audio/speech': ['text', 'voice', 'response_format', 'speed'],
  'audio/transcriptions': ['url', 'language', 'prompt'],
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

  const result = {};
  for (const field of allowed) {
    if (!(field in body)) continue;
    const value = body[field];
    if (field === 'input' && path === 'sign/translations') {
      if (!value || typeof value !== 'object' || Array.isArray(value) || typeof value.url !== 'string' || !validHttpUrl(value.url)) {
        return { error: 'A valid clip URL is required.' };
      }
      result.input = { url: value.url.trim() };
    } else if (typeof value === 'string' && value.trim()) {
      result[field] = value.trim();
    } else if (field === 'speed' && typeof value === 'number' && Number.isFinite(value)) {
      result[field] = value;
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
