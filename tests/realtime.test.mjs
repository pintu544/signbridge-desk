import test from 'node:test';
import assert from 'node:assert/strict';
import { appendTranscriptOnce, parseRealtimeEvent, reduceCaption, validateClientSecretResponse } from '../lib/realtime.mjs';

test('validates and minimizes the client secret response', () => {
  const result = validateClientSecretResponse({
    id: 'private-upstream-id', object: 'realtime.client_secret', session: {},
    client_secret: { value: 'short-lived', expires_at: 123 },
    ice_servers: [{ urls: ['stun:example.test', 'turn:example.test'], username: 'u', credential: 'c' }],
  });
  assert.deepEqual(result, { client_secret: 'short-lived', expires_at: 123, ice_servers: [{ urls: ['stun:example.test', 'turn:example.test'], username: 'u', credential: 'c' }] });
  assert.deepEqual(validateClientSecretResponse({ client_secret: { value: 's' }, ice_servers: [] }), { client_secret: 's', ice_servers: [] });
  assert.equal(validateClientSecretResponse({ client_secret: { value: '' }, ice_servers: [] }), null);
  assert.equal(validateClientSecretResponse({ client_secret: { value: 's' }, ice_servers: [{ urls: [] }] }), null);
  assert.equal(validateClientSecretResponse({ client_secret: { value: 's' }, ice_servers: [{ urls: ['stun:x', 4] }] }), null);
});

test('parses JSON events and tolerates unknown fields', () => {
  assert.deepEqual(parseRealtimeEvent('{"type":"session.created","extra":true}'), { type: 'session.created', extra: true });
  assert.equal(parseRealtimeEvent('{'), null);
  assert.equal(parseRealtimeEvent('[]'), null);
  assert.equal(parseRealtimeEvent({ text: 'missing type' }), null);
});

test('caption reducer replaces deltas and promotes done text', () => {
  const initial = { interim: '', final: '', itemId: null };
  const delta = reduceCaption(initial, { type: 'slr.transcript.delta', item_id: 'item-1', text: 'Hello' });
  assert.deepEqual(delta, { interim: 'Hello', final: '', itemId: 'item-1' });
  const done = reduceCaption(delta, { type: 'slr.transcript.done', item_id: 'item-1', text: 'Hello there' });
  assert.deepEqual(done, { interim: '', final: 'Hello there', itemId: 'item-1' });
  assert.equal(reduceCaption(done, { type: 'error' }), done);
});

test('appends final transcript once by item id or event id', () => {
  const event = { type: 'slr.transcript.done', item_id: 'item-1', event_id: 'evt-1', text: 'Hello' };
  const first = appendTranscriptOnce([], event);
  assert.equal(first.added, true);
  assert.equal(first.entries.length, 1);
  assert.equal(appendTranscriptOnce(first.entries, { ...event, event_id: 'evt-2' }).added, false);
  assert.equal(appendTranscriptOnce(first.entries, { ...event, item_id: 'item-2' }).added, false);
  assert.equal(appendTranscriptOnce(first.entries, { ...event, item_id: 'item-2', event_id: 'evt-2' }).entries.length, 2);
});
