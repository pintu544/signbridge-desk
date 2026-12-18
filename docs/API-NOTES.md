# Sign-Speak API notes — 18 Dec 2026

Sources re-fetched 18 Dec 2026: [Realtime guide](https://docs.sign-speak.com/guides/realtime.md), [OpenAPI](https://docs.sign-speak.com/openapi.json), [Errors guide](https://docs.sign-speak.com/guides/errors.md). No live API calls were made.

## Jobs (verified)

Translation, generation, and transcription return HTTP 202 with the resource body and a `Location` header. The body is documented as the created resource; examples show an `id`. Status values are `queued`, `in_progress`, `completed`, `failed`, and `canceled`; the last three are terminal. GET paths are `/v1/sign/translations/{id}`, `/v1/sign/generations/{id}`, and `/v1/audio/transcriptions/{id}`. Translation/transcription completion includes `text`, `segments`, and `usage`; `caption_file` is included when SRT/VTT is requested. Generation completion includes an `output` video file reference with a short-lived download URL, plus `segments` and `usage`.

## Realtime WebRTC (verified)

Guide and OpenAPI were re-fetched 18 Dec 2026. The guide's interim example varies; OpenAPI and the guide define 2 as the default, so this app pins `rate_hz: 2` explicitly.

### Minting the one-call client secret

Server sends `POST https://api.sign-speak.com/v1/realtime/client_secrets`, `Authorization: Bearer <SIGN_SPEAK_API_KEY>`, `Content-Type: application/json`:

```json
{
  "expires_after_seconds": 60,
  "session": {
    "modalities": ["slr"],
    "slr": {
      "model": "iris.5.glance",
      "interim": { "model": "iris.5.glimpse", "rate_hz": 2 }
    }
  }
}
```

`expires_after_seconds` is an integer from 10 to 600 and defaults to 60. `slr.model` is the final model; `slr.interim` is an object with optional `model` and positive `rate_hz` (maximum 30, default 2). `iris.5.glimpse` is documented as a valid interim model; the final and interim models are billed at the higher rate. The session config is fixed at mint time.

OpenAPI response `201` is a `RealtimeClientSecret` object requiring `id`, `object: "realtime.client_secret"`, `client_secret`, `session`, and `ice_servers`. Nested `client_secret` requires `value` (string) and `expires_at` (integer Unix time); the client accepts omitted expiry for tolerance but validates it when supplied. Each ICE server requires `urls`, either a string or nonempty array of strings; `username` and `credential` are optional strings. `ice_servers` may be empty. The app route returns only `{ client_secret: value, ice_servers, expires_at? }`; it does not return the secret API key, upstream response, id, or session object.

Relevant mint status codes: 201 success; 400 invalid config/model; 401 invalid server API key; 402 insufficient credits/account suspended; 403 can include `realtime_disabled` or beta requirement; 429 rate limit or key credit budget exhausted; 500 upstream failure. App responses must not expose upstream error bodies.

### Opening a WebRTC call and ICE

Create `RTCPeerConnection({ iceServers })` using the returned ICE servers, create data channel `sign-speak-events`, then add an audio track or audio transceiver **before** the video track (the server reads first media section as audio, second as video). An audio transceiver permits video-only capture without requesting microphone access. Add the camera video track, create/set the local offer, and `POST https://api.sign-speak.com/v1/realtime/calls` with `Authorization: Bearer <client_secret.value>`, `Content-Type: application/sdp`, and raw SDP body. Success is HTTP 201 with answer SDP as `application/sdp` and required `Location` header containing `/v1/realtime/calls/{call_id}`. Resolve a relative Location against `https://api.sign-speak.com` before PATCH/DELETE. Calls may start in the waiting room; admission is indicated by a data-channel event.

`PATCH` the call URL with the same client-secret Authorization and `Content-Type: application/trickle-ice-sdpfrag`; body is an SDP fragment (`m=` section, `a=mid`, candidate `a=candidate` lines, plus `a=end-of-candidates` when complete). OpenAPI specifies an SDP fragment per PATCH; success is HTTP 204. Queue candidates emitted before `Location` arrives and send them after it is known. ICE restarts are not supported. The guide also documents waiting for ICE gathering to finish and sending one complete offer as an alternative; this implementation uses documented trickle ICE.

Open call statuses include 201 success; 400 invalid content type/SDP; 401 invalid, expired, or used client secret; 402 credit failure; 403 session disabled; 429 rate/quota failure; 501 model not available for WebRTC; 503 worker overloaded. After the call answers, errors arrive over the data channel.

### Events and captions

Events are JSON objects with `type`; server events include `event_id`. Client events need a unique `event_id`. First server events are `session.created`, then optionally `session.waiting` (with nullable `queue_position`), then `session.admitted`. Recognition is started by sending `{ "type": "slr.start", "event_id": "…" }` after admission and stopped with `slr.stop`. Server replies `slr.started` and `slr.stopped`. The `session.admitted` example includes `session.id`, `session.object: "realtime.session"`, `session.status: "active"`, `session.created_at`, nullable `session.expires_at`, and `session.config.modalities`.

`slr.transcript.delta` carries full interim `text` so far and an `item_id`; `slr.transcript.done` carries final `text`, `segments`, `item_id`, `model`, and `confidence`. Deltas and done share `item_id`. Standard non-continuous results deliver the final utterance after `slr.stop`. A final result should be appended once per `item_id`; use `event_id` as an additional dedupe key when present. Tolerant clients should accept unknown or missing optional fields and ignore unknown event types.

An error event has `type: "error"`, an `error` object with `type`, `code`, `message`, optional `param`, plus a `fatal` flag. `code` is the stable machine field; the upstream message may change and must not be treated as a guaranteed UI string. Fatal error ends the session. `session.ended` includes `reason` (`hung_up`, `expired`, `waiting_timeout`, `quota_exceeded`, or `worker_error`). The guide describes event behavior and examples; OpenAPI does not define the data-channel event schema, so optional event fields are parsed tolerantly.

### Hangup

Send `DELETE` to the call URL with `Authorization: Bearer <client_secret.value>`; OpenAPI documents 200 with a Deleted response. Closing the peer connection also ends the session. UI cleanup should close the data channel and peer connection and stop only media tracks started/owned by the realtime start path (unless the user explicitly chooses to stop the shared camera).

## Slice 3 implementation decisions

- Session config is server-fixed: `modalities: ["slr"]`, `slr.model` from `SIGN_SPEAK_MODEL` or `iris.5.glance`, and interim `iris.5.glimpse` at the documented default `rate_hz: 2`. Browser sends no session config.
- Browser uses an audio transceiver before the camera video track; no microphone capture is requested.
- ICE candidates are trickled using the documented PATCH endpoint, queued until call Location is available.
- Live video upload requires its own explicit checkbox, separate from local-preview consent. Transcript remains in browser memory.
- The real API session, credit usage, and rendered WebRTC experience have not been live-verified.
