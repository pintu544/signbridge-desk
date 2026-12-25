# SignBridge Desk

**Live demo:** https://signbridge-desk.vercel.app

A one-screen counter conversation MVP for Deaf visitors and service staff. It provides a camera preview with explicit consent, typed and quick-phrase visitor messages, sign clip URL translation, a staff text reply surface, a browser-only transcript, and SRT/VTT/TXT export. When no `SIGN_SPEAK_API_KEY` is set, the app clearly remains in demo mode; typed conversation and sample transcript remain usable.

## Run

- Node.js 20.9 or newer
- `npm install`
- `npm run dev` and open http://localhost:3000
- `npm test` runs the helper and validation tests (28 tests).
- `npm run typecheck` runs `tsc --noEmit`.
- `npm run build` creates the production build; `npm start` serves it.

Create `.env.local` with `SIGN_SPEAK_API_KEY=...` to enable server-side calls. Optional `SIGN_SPEAK_MODEL` overrides `iris.5.glance`. The key is only read by route handlers and is never sent to the browser. Never commit the key.

## API routes

- `POST /api/sign-translate` proxies `{ "input": { "url": "https://…" } }` to `/v1/sign/translations` and supplies the model server-side.
- `POST /api/sign-generate` accepts `text` and proxies to `/v1/sign/generations`.
- `POST /api/speech` accepts `text` and proxies to `/v1/audio/speech`.
- `POST /api/transcribe` accepts `url` and proxies to `/v1/audio/transcriptions`.
- `GET /api/job?kind=sign-translate|sign-generate|transcribe&id=…` polls an allowlisted job resource. The UI polls 202/queued jobs with backoff up to 3 minutes; polling can be canceled while the Sign-Speak job itself may continue.
- `POST /api/realtime-session` accepts no browser configuration, mints a fixed SLR session server-side, and returns only the short-lived client secret, ICE servers, and optional expiry. The browser uses these for direct WebRTC signaling to Sign-Speak. The realtime model defaults to `iris.5.glance` (overridable via `SIGN_SPEAK_MODEL`, which also sets the translation/generation model); interim captions use a fixed `iris.5.glimpse` model at 2 Hz.

Routes accept only JSON fields that are actually forwarded upstream and reject bodies larger than 16 KiB. Translation accepts `input.url`; generation accepts `text`; speech accepts `text` and `voice`; transcription accepts `url` and `language`. Plausible-but-unforwarded fields (`sign_language`, `language` on translation/generation, `response_format`, `speed`, `prompt`) are rejected with HTTP 400 instead of being silently dropped, so a request for a different language or speed never returns default output as if it had been honoured. With no key, routes return HTTP 503 and `{ mode: "demo", error: ... }` (`GET /api/status` reports `{ configured }` so the UI shows demo mode before any camera prompt); exhausted credits return 402 and upstream error bodies are not exposed. A 60-second upstream timeout maps to HTTP 504 `{ mode: "upstream_timeout" }` because the job may still be processing and charged; other network errors map to HTTP 502. A validated upstream `Location` header is forwarded so header-only job IDs can be polled. See [API notes](docs/API-NOTES.md) for verified job and realtime shapes.

The judge site is intentionally open with no authentication. Same-origin checks (POSTs without an Origin header are rejected, so plain curl cannot spend the server-side key), security headers (frame-ancestors 'none', camera Permissions-Policy), bounded in-memory rate buckets, and request caps reduce accidental and abusive credit use. Rate buckets are per-instance and are not a substitute for an account spend cap. Rate limits use separate per-scope buckets so one surface cannot exhaust another: realtime session minting is capped at 3 requests per minute per IP with a 500-IP bucket ceiling; proxy routes allow 20 requests per minute with a 5,000-IP ceiling; job polling allows 60 requests per minute with a 5,000-IP ceiling. Limits reset on process restart and are not a substitute for authentication or a distributed rate limiter.

## Privacy and limitations

SignBridge does not save camera video or transcripts to a server. Local preview has its own consent; that consent alone does not send video to Sign-Speak. Live translation has a separate explicit consent; when active, camera video is sent directly to Sign-Speak over WebRTC. Stop live translation or withdraw live consent to end camera upload. Clip URLs are sent to Sign-Speak for translation. Transcript content remains in page memory until the visitor exports it; staff reply text is sent to Sign-Speak only when a signing video is requested. Sample rows are labelled and excluded from exports, machine-translated rows are labelled in the transcript and exports, export times are elapsed session time re-based to 0:00 with approximate entry durations, and refresh clears the conversation. Do not treat any sample or API output as a guarantee of ASL fluency or accuracy.

Live translation can be exercised locally with a configured `SIGN_SPEAK_API_KEY`: accept the separate live-video consent, start translation, wait for the `LIVE` state, sign, then stop to finish the utterance and close the session. Verified live 19 Dec 2026: realtime session mint returned 200 (client secret + ICE servers), sign-generate completed with an avatar video, and that clip fed to sign-translate completed with text close to the input; job polling worked end-to-end. A real camera live-caption session has NOT yet been verified — that remains the open test, and it may use account credits.

The app is designed for large readable controls, keyboard operation, non-audio status, and responsive counter/tablet layouts. Do not deploy without adding the personal Sign-Speak key through the hosting provider's secret manager; verify the hosting account owner before any Vercel or Render deployment, and never deploy this personal project with a company account/key.
