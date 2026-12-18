const timestamp = (seconds, comma = false) => {
  const ms = Math.max(0, Math.round(Number(seconds || 0) * 1000));
  const hours = String(Math.floor(ms / 3600000)).padStart(2, '0');
  const minutes = String(Math.floor((ms % 3600000) / 60000)).padStart(2, '0');
  const secs = String(Math.floor((ms % 60000) / 1000)).padStart(2, '0');
  const millis = String(ms % 1000).padStart(3, '0');
  return `${hours}:${minutes}:${secs}${comma ? ',' : '.'}${millis}`;
};
const safeLine = (value) => String(value ?? '').replace(/[\r\n]+/g, ' ').replace(/-->/g, '→').replace(/[ \t]+/g, ' ').trim();
export function formatTranscript(entries, format = 'txt') {
  if (format === 'txt') return entries.map((e) => `[${timestamp(e.start)}] ${safeLine(e.speaker)}: ${safeLine(e.text)}`).join('\n');
  return entries.map((e, i) => `${format === 'srt' ? i + 1 : ''}\n${timestamp(e.start, format === 'srt')} --> ${timestamp(e.end, format === 'srt')}\n${safeLine(e.speaker)}: ${safeLine(e.text)}`).join('\n\n');
}
