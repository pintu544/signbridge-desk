const timestamp = (seconds, comma = false) => {
  const ms = Math.max(0, Math.round(Number(seconds || 0) * 1000));
  const hours = String(Math.floor(ms / 3600000)).padStart(2, '0');
  const minutes = String(Math.floor((ms % 3600000) / 60000)).padStart(2, '0');
  const secs = String(Math.floor((ms % 60000) / 1000)).padStart(2, '0');
  const millis = String(ms % 1000).padStart(3, '0');
  return `${hours}:${minutes}:${secs}${comma ? ',' : '.'}${millis}`;
};
const safeLine = (value) => String(value ?? '').replace(/[\r\n]+/g, ' ').replace(/-->/g, '→').replace(/[ \t]+/g, ' ').trim();
// Machine-translated rows must stay identifiable in exports: the visitor
// never wrote those words.
export const speakerLabel = (entry) => safeLine(entry.speaker) + (typeof entry.source === 'string' && entry.source.endsWith('-mt') ? ' (Sign-Speak MT)' : '');
export function formatTranscript(entries, format = 'txt') {
  if (format === 'txt') return entries.map((e) => `[${timestamp(e.start)}] ${speakerLabel(e)}: ${safeLine(e.text)}`).join('\n');
  return entries.map((e, i) => `${format === 'srt' ? i + 1 : ''}\n${timestamp(e.start, format === 'srt')} --> ${timestamp(e.end, format === 'srt')}\n${speakerLabel(e)}: ${safeLine(e.text)}`).join('\n\n');
}
// Append with real elapsed-session timing. Start is monotonic against the
// last non-sample entry (sample rows are excluded from exports and must not
// push real cue times into the future); duration stays an approximation.
export function appendEntry(entries, { speaker, text, source }, elapsedSeconds) {
  const lastReal = [...entries].reverse().find((entry) => !entry.sample);
  const start = Math.max(0, elapsedSeconds || 0, lastReal ? lastReal.start : 0);
  return [...entries, { start, end: start + 4, speaker, text, ...(source ? { source } : {}) }];
}
// Re-base exported cues so the first exported entry starts at 0, removing
// idle time before the conversation and gaps left by excluded sample rows
// at the head. Relative spacing between real entries is preserved.
export function rebaseEntries(entries) {
  if (!entries.length) return entries;
  const offset = entries[0].start;
  return entries.map((entry) => ({ ...entry, start: entry.start - offset, end: entry.end - offset }));
}
