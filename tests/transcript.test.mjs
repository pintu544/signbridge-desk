import test from 'node:test';
import assert from 'node:assert/strict';
import { formatTranscript } from '../lib/transcript.mjs';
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
