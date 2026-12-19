import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_PROXY_BODY_BYTES, buildUpstreamPayload, validateProxyBody } from '../lib/proxy-validation.mjs';

test('upstream generation payload wraps text and supplies the server-side model and avatar', () => {
  assert.deepEqual(buildUpstreamPayload('sign/generations', { text: 'Hello' }, {}), {
    model: 'slg.3.md', input: { text: 'Hello' }, avatar: 'default-female',
  });
  assert.equal(buildUpstreamPayload('sign/generations', { text: 'Hello' }, { SIGN_SPEAK_GENERATION_MODEL: 'custom' }).model, 'custom');
});

test('upstream translation payload contains only the model and validated input', () => {
  assert.deepEqual(buildUpstreamPayload('sign/translations', {
    input: { url: 'https://clips.example.org/sign.mp4' }, language: 'ignored', sign_language: 'ignored',
  }, {}), {
    model: 'iris.5.glance', input: { url: 'https://clips.example.org/sign.mp4' },
  });
  assert.equal(buildUpstreamPayload('sign/translations', { input: {} }, { SIGN_SPEAK_MODEL: 'custom' }).model, 'custom');
});

test('upstream speech and transcription payloads use their documented shapes', () => {
  assert.deepEqual(buildUpstreamPayload('audio/speech', { text: 'Hello', voice: 'custom', speed: 1.5 }, {}), {
    model: 'tts.1', input: 'Hello', voice: 'custom',
  });
  assert.deepEqual(buildUpstreamPayload('audio/speech', { text: 'Hello' }, {}), {
    model: 'tts.1', input: 'Hello', voice: 'default-female',
  });
  assert.deepEqual(buildUpstreamPayload('audio/transcriptions', { url: 'https://audio.example.org/clip.wav', language: 'en' }, {}), {
    model: 'asr.1', input: { url: 'https://audio.example.org/clip.wav' }, language: 'en',
  });
  assert.deepEqual(buildUpstreamPayload('audio/transcriptions', { url: 'https://audio.example.org/clip.wav' }, {}), {
    model: 'asr.1', input: { url: 'https://audio.example.org/clip.wav' },
  });
});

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
