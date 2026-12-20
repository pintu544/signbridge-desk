import test from 'node:test';
import assert from 'node:assert/strict';
import { appendEntry, formatTranscript, rebaseEntries } from '../lib/transcript.mjs';
const entries = [{ start: 1.25, end: 2.5, speaker: 'Guest', text: 'I need help.' }];
test('formats SRT timestamps and sequence numbers', () => assert.equal(formatTranscript(entries, 'srt'), '1\n00:00:01,250 --> 00:00:02,500\nGuest: I need help.'));
test('formats WebVTT and plain text', () => {
  assert.equal(formatTranscript(entries, 'vtt'), '\n00:00:01.250 --> 00:00:02.500\nGuest: I need help.');
  assert.equal(formatTranscript(entries), '[00:00:01.250] Guest: I need help.');
});
test('sanitizes subtitle control lines and blank lines', () => {
  const unsafe = [{ start: 0, end: 1, speaker: 'Guest\nStaff', text: 'First line\n\n--> injected cue' }];
  assert.equal(formatTranscript(unsafe, 'srt'), '1\n00:00:00,000 --> 00:00:01,000\nGuest Staff: First line → injected cue');
});

test('machine-translated rows stay labelled in exports', () => {
  const mt = [{ start: 0, end: 4, speaker: 'You', text: 'Hello', source: 'live-mt' }];
  assert.equal(formatTranscript(mt), '[00:00:00.000] You (Sign-Speak MT): Hello');
  const typed = [{ start: 0, end: 4, speaker: 'You', text: 'Hello', source: 'typed' }];
  assert.equal(formatTranscript(typed), '[00:00:00.000] You: Hello');
});

test('appendEntry uses elapsed time, stays monotonic, ignores sample rows', () => {
  let entries = appendEntry([], { speaker: 'You', text: 'a', source: 'typed' }, 65);
  assert.deepEqual([entries[0].start, entries[0].end], [65, 69]);
  entries = [...entries, { start: 65, end: 73, speaker: 'You', text: 'sample', sample: true }];
  entries = appendEntry(entries, { speaker: 'Staff', text: 'b', source: 'staff' }, 70);
  assert.equal(entries.at(-1).start, 70); // not pushed past the sample row
  entries = appendEntry(entries, { speaker: 'You', text: 'c' }, 10); // clock skew never goes backwards
  assert.equal(entries.at(-1).start, 70);
});

test('rebaseEntries starts exports at zero preserving spacing', () => {
  const rebased = rebaseEntries([{ start: 65, end: 69 }, { start: 80, end: 84 }]);
  assert.deepEqual(rebased.map((e) => [e.start, e.end]), [[0, 4], [15, 19]]);
  assert.deepEqual(rebaseEntries([]), []);
});
