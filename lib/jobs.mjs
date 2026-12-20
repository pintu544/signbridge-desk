const PREFIX = { 'sign-translate': 'sign/translations', 'sign-generate': 'sign/generations', transcribe: 'audio/transcriptions' };

export function extractJobId(body, location) {
  const candidates = [body?.id, body?.job_id, body?.translation?.id, body?.generation?.id, body?.transcription?.id];
  for (const candidate of candidates) if (validJobId(candidate)) return candidate;
  if (typeof location === 'string') {
    const match = location.match(/\/(?:sign\/translations|sign\/generations|audio\/transcriptions)\/([A-Za-z0-9_-]{1,128})(?:\?.*)?$/);
    if (match && validJobId(match[1])) return match[1];
  }
  return null;
}
export function validJobId(id) { return typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id); }
export function normalizeJobStatus(status) {
  const value = typeof status === 'string' ? status.toLowerCase() : '';
  if (['queued', 'in_progress', 'processing'].includes(value)) return value === 'queued' ? 'queued' : 'processing';
  if (value === 'completed') return 'completed';
  if (value === 'canceled' || value === 'cancelled') return 'canceled';
  // Terminal failure synonyms must not poll for 3 minutes and then be
  // misreported as a timeout.
  if (['failed', 'error', 'expired'].includes(value)) return 'failed';
  return 'unknown';
}
export function isTerminalJobStatus(status) { return ['completed', 'failed', 'canceled'].includes(normalizeJobStatus(status)); }
export function extractJobResult(body) {
  const item = body?.translation ?? body?.generation ?? body?.transcription ?? body?.result ?? body ?? {};
  const output = item.output ?? {};
  const result = item.result ?? {};
  // Read every shape the UI previously guessed at, in one place, so a
  // completed job's text is never reported as "not returned yet".
  const textCandidate = [item.text, item.translation, output.text, output.translation, result.text, result.translation]
    .find((v) => typeof v === 'string' && v.trim());
  return {
    text: textCandidate ? textCandidate.trim() : null,
    segments: Array.isArray(item.segments) ? item.segments : [],
    // https only: an http video URL is blocked as mixed content on the
    // https page and would show a broken player under a success message.
    videoUrl: [output.url, output.download_url, output.video_url, item.video_url, item.url, result.url, result.video_url]
      .find((v) => typeof v === 'string' && /^https:\/\//i.test(v)) ?? null,
    error: typeof item.error === 'string' ? item.error : null,
  };
}
export function pollDelay(attempt) { return Math.min(10_000, 2_000 * (2 ** Math.max(0, Math.min(attempt, 3)))); }
export function jobResourcePath(kind, id) { return PREFIX[kind] && validJobId(id) ? `${PREFIX[kind]}/${id}` : null; }
