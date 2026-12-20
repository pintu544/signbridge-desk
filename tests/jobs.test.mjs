import test from 'node:test';
import assert from 'node:assert/strict';
import { extractJobId, extractJobResult, isTerminalJobStatus, jobResourcePath, normalizeJobStatus, pollDelay, validJobId } from '../lib/jobs.mjs';

test('job id accepts body fields or a verified Location resource path', () => {
  assert.equal(extractJobId({ id: 'slrtx_1' }), 'slrtx_1');
  assert.equal(extractJobId({}, 'https://api.sign-speak.com/v1/sign/translations/slrtx_1'), 'slrtx_1');
  assert.equal(extractJobId({}, '/bad/path/id'), null);
  assert.equal(validJobId('../x'), false);
});
test('status normalization and terminal states', () => {
  assert.equal(normalizeJobStatus('in_progress'), 'processing');
  assert.equal(isTerminalJobStatus('failed'), true);
  assert.equal(isTerminalJobStatus('queued'), false);
});
test('resource path is allowlisted and results are tolerant', () => {
  assert.equal(jobResourcePath('sign-generate', 'sg_1'), 'sign/generations/sg_1');
  assert.equal(jobResourcePath('unknown', 'sg_1'), null);
  assert.deepEqual(extractJobResult({ text: 'hello', segments: [{ start: 0 }], output: { url: 'https://cdn.test/a.mp4' } }), { text: 'hello', segments: [{ start: 0 }], videoUrl: 'https://cdn.test/a.mp4', error: null });
});
test('poll delay backs off and caps at ten seconds', () => {
  assert.deepEqual([0, 1, 2, 3, 10].map(pollDelay), [2000, 4000, 8000, 10000, 10000]);
});

test('terminal failure synonyms are not misreported as timeouts', () => {
  assert.equal(normalizeJobStatus('cancelled'), 'canceled');
  assert.equal(isTerminalJobStatus('cancelled'), true);
  assert.equal(normalizeJobStatus('error'), 'failed');
  assert.equal(normalizeJobStatus('expired'), 'failed');
});

test('completed job text is found in every expected shape, whitespace is no text', () => {
  assert.equal(extractJobResult({ status: 'completed', output: { text: ' Hello ' } }).text, 'Hello');
  assert.equal(extractJobResult({ translation: { output: { translation: 'Hola' } } }).text, 'Hola');
  assert.equal(extractJobResult({ text: '   ' }).text, null);
});

test('video URL must be https and is found at item level too', () => {
  assert.equal(extractJobResult({ output: { url: 'http://cdn.test/a.mp4' } }).videoUrl, null);
  assert.equal(extractJobResult({ url: 'https://cdn.test/a.mp4' }).videoUrl, 'https://cdn.test/a.mp4');
});
