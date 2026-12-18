import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_PROXY_BODY_BYTES, validateProxyBody } from '../lib/proxy-validation.mjs';

test('translation accepts the clip input and discards unlisted fields', () => {
  assert.deepEqual(validateProxyBody('sign/translations', {
    input: { url: 'https://clips.example.org/sign.mp4' },
    model: 'client-controlled-model',
    extra: 'discard this',
  }), { value: { input: { url: 'https://clips.example.org/sign.mp4' } } });
});

test('translation rejects missing, malformed, and non-http clip URLs', () => {
  assert.equal(validateProxyBody('sign/translations', {}).error, 'A valid clip URL is required.');
  assert.equal(validateProxyBody('sign/translations', { input: { url: 'javascript:alert(1)' } }).error, 'A valid clip URL is required.');
});

test('each API route applies its own allowlist and required fields', () => {
  assert.deepEqual(validateProxyBody('sign/generations', { text: 'Hello', model: 'ignored', url: 'ignored' }), { value: { text: 'Hello' } });
  assert.equal(validateProxyBody('sign/generations', { text: '  ' }).error, 'Text is required.');
  assert.equal(validateProxyBody('unknown', {}).error, 'Unknown API route.');
});

test('proxy request body has a fixed byte cap', () => assert.equal(MAX_PROXY_BODY_BYTES, 16 * 1024));
