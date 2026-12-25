'use client';
import { useEffect, useRef, useState } from 'react';
import { appendEntry, formatTranscript, rebaseEntries } from '../lib/transcript.mjs';
import { extractJobId, extractJobResult, isTerminalJobStatus, normalizeJobStatus, pollDelay } from '../lib/jobs.mjs';
import { appendTranscriptOnce, parseRealtimeEvent, reduceCaption } from '../lib/realtime.mjs';

type Entry = { start: number; end: number; speaker: string; text: string; sample?: boolean; source?: 'typed' | 'phrase' | 'clip-mt' | 'live-mt' | 'staff' };
type ApiData = { mode?: string; error?: string; status?: string; id?: string; job_id?: string; text?: unknown; translation?: unknown; url?: unknown; video_url?: unknown; output?: unknown; result?: unknown; segments?: unknown };
type LiveEntry = { itemId: string | null; eventId: string | null; text: string };
type LiveSession = { pc: RTCPeerConnection; channel: RTCDataChannel; clientSecret: string; callUrl: string | null; ownedStream: MediaStream | null; pending: (RTCIceCandidate | null)[]; patchChain: Promise<void>; closed: boolean };
const phrases = ['I need help with my appointment', 'Where can I pay?', 'I need an interpreter', 'This is an emergency'];
const examples: Entry[] = [{ start: 0, end: 4, speaker: 'You', text: 'Hello. I’m here for my appointment.', sample: true }, { start: 5, end: 8, speaker: 'Staff', text: 'Of course. May I see your ID?', sample: true }];

function responseMessage(data: ApiData, status: number) {
  if (data.mode === 'demo') return 'Demo mode · Sign-Speak is not configured';
  if (data.mode === 'upstream_timeout' || status === 504) return 'Request timed out · it may still be processing upstream, retrying may use extra credits';
  if (data.mode === 'credit_exhausted' || status === 402) return 'Sign-Speak credits exhausted · continue by typing';
  if (data.mode === 'api_down' || status === 502 || status >= 500) return 'Sign-Speak unavailable · try again later';
  if (data.mode === 'rate_limited' || status === 429) return 'Too many requests · wait a minute and retry';
  return data.error || 'Sign-Speak could not complete the request';
}

function translationText(data: ApiData): string | null {
  const candidates = [data.text, data.translation, (data.output as ApiData | undefined)?.text, (data.output as ApiData | undefined)?.translation, (data.result as ApiData | undefined)?.text, (data.result as ApiData | undefined)?.translation];
  return candidates.find((candidate): candidate is string => typeof candidate === 'string' && Boolean(candidate.trim()))?.trim() ?? null;
}

function videoUrl(data: ApiData): string | null {
  const output = data.output as ApiData | undefined;
  const result = data.result as ApiData | undefined;
  const candidate = [data.video_url, data.url, output?.video_url, output?.url, result?.video_url, result?.url].find((item) => typeof item === 'string');
  if (typeof candidate !== 'string') return null;
  try {
    const url = new URL(candidate);
    return url.protocol === 'https:' ? url.href : null;
  } catch { return null; }
}

export default function Home() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [message, setMessage] = useState('');
  const [clipUrl, setClipUrl] = useState('');
  const [staffReply, setStaffReply] = useState('');
  const [status, setStatus] = useState('Ready · conversation starts empty');
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [consent, setConsent] = useState(false);
  const [liveConsent, setLiveConsent] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [cameraOn, setCameraOn] = useState(false);
  const [realtimeState, setRealtimeState] = useState<'ended' | 'connecting' | 'live' | 'stopping' | 'error'>('ended');
  const [caption, setCaption] = useState({ interim: '', final: '', itemId: null as string | null });
  const [liveError, setLiveError] = useState('');
  const [startingLive, setStartingLive] = useState(false);
  const [working, setWorking] = useState(false);
  const [polling, setPolling] = useState(false);
  const pollCancel = useRef(false);
  const pollAbort = useRef<AbortController | null>(null);
  const pollJob = useRef<string | null>(null);
  const mounted = useRef(true);
  const [avatar, setAvatar] = useState<{ url: string; forText: string } | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const liveSession = useRef<LiveSession | null>(null);
  const liveEntries = useRef<LiveEntry[]>([]);
  const startingLiveRef = useRef(false);
  const cancelLiveStart = useRef(false);
  const sessionStart = useRef(Date.now());
  const elapsed = () => (Date.now() - sessionStart.current) / 1000;
  const realtimeStateRef = useRef(realtimeState);
  realtimeStateRef.current = realtimeState;
  useEffect(() => {
    fetch('/api/status').then((r) => r.json()).then((d) => {
      if (d && typeof d.configured === 'boolean') setConfigured(d.configured);
      if (d && d.configured === false) setStatus('Demo mode · Sign-Speak is not configured · typing still works');
    }).catch(() => {});
  }, []);
  useEffect(() => () => {
    mounted.current = false; cancelLiveStart.current = true; pollCancel.current = true; pollAbort.current?.abort();
    const session = liveSession.current;
    if (session) {
      session.closed = true;
      session.channel.close();
      session.pc.close();
      if (session.callUrl) void hangup(session);
      session.ownedStream?.getTracks().forEach((track) => track.stop());
    }
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
  }, []);
  useEffect(() => {
    const onPageHide = () => { const session = liveSession.current; if (session?.callUrl) { try { void fetch(session.callUrl, { method: 'DELETE', headers: { Authorization: `Bearer ${session.clientSecret}` }, keepalive: true }); } catch {} } };
    window.addEventListener('pagehide', onPageHide);
    return () => window.removeEventListener('pagehide', onPageHide);
  }, []);
  async function hangup(session: LiveSession) {
    if (!session.callUrl || new URL(session.callUrl).origin !== 'https://api.sign-speak.com') return;
    try { const response = await fetch(session.callUrl, { method: 'DELETE', headers: { Authorization: `Bearer ${session.clientSecret}` } }); if (!response.ok) console.warn('Sign-Speak hangup failed', response.status); }
    catch (error) { console.warn('Sign-Speak hangup failed', error); }
  }

  async function startCamera() {
    if (!consent) { setCameraError('Please review and accept the camera consent first.'); return; }
    try {
      if (stream.current) return;
      stream.current = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      if (video.current) video.current.srcObject = stream.current;
      setCameraOn(true); setCameraError(''); setStatus('Camera preview on · no translation is running');
    } catch { setCameraError('Camera access is unavailable. Check browser permission or continue by typing.'); }
  }
  function stopCamera() {
    if (liveSession.current || startingLiveRef.current) return;
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
    setCameraOn(false);
  }
  function finishLive(nextState: 'ended' | 'error', message?: string) {
    const session = liveSession.current;
    liveSession.current = null;
    if (session && !session.closed) {
      session.closed = true;
      session.channel.close();
      session.pc.close();
      if (session.callUrl) void hangup(session);
      if (session.ownedStream) {
        session.ownedStream.getTracks().forEach((track) => track.stop());
        if (stream.current === session.ownedStream) stream.current = null;
        if (video.current) video.current.srcObject = null;
        setCameraOn(false);
      }
    }
    setCaption((current) => ({ ...current, interim: '' }));
    setRealtimeState(nextState);
    if (message) { setLiveError(message); setStatus(message); }
    else if (nextState === 'ended') setStatus('Live translation ended · camera upload stopped');
  }
  function sendClientEvent(session: LiveSession, type: string) {
    if (session.channel.readyState === 'open') session.channel.send(JSON.stringify({ type, event_id: crypto.randomUUID() }));
  }
  function queueIce(session: LiveSession, candidate: RTCIceCandidate | null) {
    session.pending.push(candidate);
    if (!session.callUrl) return;
    flushIce(session);
  }
  function flushIce(session: LiveSession) {
    if (!session.callUrl) return;
    const batch = session.pending.splice(0);
    const byMid = new Map<string, string[]>();
    let complete = false;
    for (const item of batch) {
      if (!item) { complete = true; continue; }
      let mid = item.sdpMid;
      if (mid == null && item.sdpMLineIndex != null) mid = session.pc.getTransceivers()[item.sdpMLineIndex]?.mid ?? null;
      if (mid == null) continue;
      const lines = byMid.get(mid) ?? [];
      lines.push(`a=${item.candidate}`);
      byMid.set(mid, lines);
    }
    if (complete && byMid.size === 0) {
      for (const transceiver of session.pc.getTransceivers()) if (transceiver.mid) byMid.set(transceiver.mid, []);
    }
    if (!byMid.size) return;
    const fragments: string[] = [];
    for (const [mid, candidates] of byMid) {
      const kind = session.pc.getTransceivers().find((transceiver) => transceiver.mid === mid)?.receiver.track.kind ?? 'audio';
      fragments.push(`m=${kind} 9 UDP/TLS/RTP/SAVPF 0`, `a=mid:${mid}`, ...candidates, ...(complete ? ['a=end-of-candidates'] : []));
    }
    const body = `${fragments.join('\r\n')}\r\n`;
    session.patchChain = session.patchChain.then(async () => {
      if (session.closed || !session.callUrl) return;
      const response = await fetch(session.callUrl, { method: 'PATCH', headers: { Authorization: `Bearer ${session.clientSecret}`, 'Content-Type': 'application/trickle-ice-sdpfrag' }, body });
      if (!response.ok && !session.closed) finishLive('error', 'Sign-Speak could not connect the camera stream. Stop and retry, or continue by typing.');
    }).catch(() => { if (!session.closed) finishLive('error', 'Sign-Speak could not connect the camera stream. Stop and retry, or continue by typing.'); });
  }
  async function startLive() {
    if (startingLiveRef.current || liveSession.current) return;
    if (!liveConsent) { setLiveError('Please consent to sending camera video to Sign-Speak before starting live translation.'); return; }
    cancelLiveStart.current = false; liveEntries.current = []; startingLiveRef.current = true; setStartingLive(true); setRealtimeState('connecting'); setLiveError(''); setCaption({ interim: '', final: '', itemId: null }); setStatus('Requesting camera access for live translation…');
    let ownedStream: MediaStream | null = null;
    let session: LiveSession | null = null;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access is unavailable in this browser. Check browser permission or continue by typing.');
      let media: MediaStream;
      try { media = stream.current ?? await navigator.mediaDevices.getUserMedia({ video: true, audio: false }); }
      catch { throw new Error('Camera access was denied or unavailable. Check browser permission or continue by typing.'); }
      if (cancelLiveStart.current) { if (media !== stream.current) media.getTracks().forEach((track) => track.stop()); throw new Error('Live translation start canceled.'); }
      if (!stream.current) { ownedStream = media; stream.current = media; }
      if (video.current) video.current.srcObject = media;
      if (video.current) void video.current.play().catch(() => {});
      setCameraOn(true); setCameraError('');
      const response = await fetch('/api/realtime-session', { method: 'POST', signal: AbortSignal.timeout(30000) });
      if (cancelLiveStart.current) throw new Error('Live translation start canceled.');
      const result = await response.json().catch(() => ({})) as ApiData & { client_secret?: string; ice_servers?: RTCIceServer[]; expires_at?: number };
      if (!response.ok) throw new Error(responseMessage(result, response.status));
      if (typeof result.client_secret !== 'string' || !Array.isArray(result.ice_servers)) throw new Error('Sign-Speak returned an invalid live session response.');
      const pc = new RTCPeerConnection({ iceServers: result.ice_servers });
      pc.addTransceiver('audio');
      media.getVideoTracks().forEach((track) => pc.addTrack(track, media));
      const channel = pc.createDataChannel('sign-speak-events');
      session = { pc, channel, clientSecret: result.client_secret, callUrl: null, ownedStream, pending: [], patchChain: Promise.resolve(), closed: false };
      liveSession.current = session;
      channel.onmessage = (messageEvent) => {
        const event = parseRealtimeEvent(messageEvent.data);
        if (!event) { console.debug('Ignored malformed Sign-Speak realtime event'); return; }
        if (event.type === 'slr.transcript.delta' || event.type === 'slr.transcript.done') {
          setCaption((current) => reduceCaption(current, event));
          if (event.type === 'slr.transcript.done') {
            const result = appendTranscriptOnce(liveEntries.current, event);
            if (result.added) {
              liveEntries.current = result.entries;
              setEntries((current) => appendEntry(current, { speaker: 'You', text: event.text.trim(), source: 'live-mt' }, elapsed()));
            }
          }
        } else if (event.type === 'session.waiting') {
          setStatus('Live session waiting for Sign-Speak capacity…');
        } else if (event.type === 'session.admitted') {
          sendClientEvent(session!, 'slr.start');
          setRealtimeState('live'); setStatus('LIVE · camera video is being sent to Sign-Speak');
        } else if (event.type === 'slr.started') {
          setStatus('LIVE · camera video is being sent to Sign-Speak');
        } else if (event.type === 'error') {
          const errorEvent = event as { fatal?: boolean; error?: { code?: string } };
          const message = errorEvent.error?.code === 'quota_exceeded' ? 'Sign-Speak live session quota reached. Stop and retry later.' : 'Sign-Speak reported a live session error. You can stop or retry.';
          if (errorEvent.fatal) finishLive('error', message); else { setLiveError(message); setStatus(message); }
        } else if (event.type === 'session.ended') {
          const ended = event as { reason?: string };
          finishLive(ended.reason && ended.reason !== 'hung_up' ? 'error' : 'ended', ended.reason && ended.reason !== 'hung_up' ? `Live translation ended (${ended.reason}). You can retry or continue by typing.` : undefined);
        } else if (!['session.created', 'slr.started', 'slr.stopped'].includes(event.type)) {
          console.debug('Ignored unknown Sign-Speak realtime event', event.type);
        }
      };
      channel.onopen = () => setStatus('Connected · waiting for Sign-Speak to admit the live session…');
      channel.onclose = () => { if (liveSession.current === session) finishLive('error', 'Live event channel closed. Camera upload stopped.'); };
      media.getVideoTracks().forEach((track) => { track.onended = () => { if (liveSession.current === session && realtimeStateRef.current !== 'stopping') finishLive('error', 'Camera track ended. Live translation stopped.'); }; });
      pc.onicecandidate = ({ candidate }) => { if (liveSession.current === session) queueIce(session!, candidate); };
      pc.onconnectionstatechange = () => {
        if (['failed', 'disconnected', 'closed'].includes(pc.connectionState) && liveSession.current === session) finishLive('error', `Live connection ${pc.connectionState}. Camera upload stopped.`);
      };
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const call = await fetch('https://api.sign-speak.com/v1/realtime/calls', { method: 'POST', headers: { Authorization: `Bearer ${result.client_secret}`, 'Content-Type': 'application/sdp' }, body: pc.localDescription?.sdp, signal: AbortSignal.timeout(30000) });
      if (cancelLiveStart.current || !mounted.current) {
        const orphanLocation = call.headers.get('Location');
        if (call.ok && orphanLocation) { session.callUrl = new URL(orphanLocation, 'https://api.sign-speak.com').href; await hangup(session); }
        throw new Error('Live translation start canceled.');
      }
      if (!call.ok) throw new Error(call.status === 402 ? 'Sign-Speak credits are exhausted. Continue by typing.' : call.status === 429 ? 'Sign-Speak is rate limiting live sessions. Wait and retry.' : call.status === 503 ? 'Sign-Speak live service is busy. Wait and retry.' : 'Sign-Speak could not open the live session. Check account access and retry.');
      const location = call.headers.get('Location');
      if (!location) throw new Error('Sign-Speak did not return the live call location. Retry later.');
      session.callUrl = new URL(location, 'https://api.sign-speak.com').href;
      if (new URL(session.callUrl).origin !== 'https://api.sign-speak.com') throw new Error('Sign-Speak returned an invalid call location.');
      if (cancelLiveStart.current || !mounted.current) { await hangup(session); throw new Error('Live translation start canceled.'); }
      await pc.setRemoteDescription({ type: 'answer', sdp: await call.text() });
      if (session.pending.length) flushIce(session);
      setStatus('Connecting to Sign-Speak live translation…');
    } catch (error) {
      if (cancelLiveStart.current) {
        if (session && liveSession.current === session) finishLive('ended');
        else {
          ownedStream?.getTracks().forEach((track) => track.stop());
          if (ownedStream && stream.current === ownedStream) { stream.current = null; if (video.current) video.current.srcObject = null; setCameraOn(false); }
          setRealtimeState('ended'); setStatus('Live translation start canceled');
        }
        return;
      }
      if (session && liveSession.current === session) finishLive('error', error instanceof Error ? error.message : 'Live translation could not start. Continue by typing.');
      else {
        ownedStream?.getTracks().forEach((track) => track.stop());
        if (ownedStream && stream.current === ownedStream) { stream.current = null; if (video.current) video.current.srcObject = null; setCameraOn(false); }
        setRealtimeState('error');
        const message = error instanceof Error ? error.message : 'Live translation could not start. Continue by typing.';
        setLiveError(message); setStatus(message);
      }
    } finally { startingLiveRef.current = false; setStartingLive(false); }
  }
  function stopLive() {
    if (startingLiveRef.current) cancelLiveStart.current = true;
    const session = liveSession.current;
    if (session && realtimeState === 'live' && session.channel.readyState === 'open') {
      session.pc.getSenders().filter((sender) => sender.track?.kind === 'video').forEach((sender) => { void sender.replaceTrack(null).catch(() => {}); });
      if (session.ownedStream) {
        session.ownedStream.getTracks().forEach((track) => track.stop());
        if (stream.current === session.ownedStream) stream.current = null;
        if (video.current) video.current.srcObject = null;
        setCameraOn(false);
      }
      sendClientEvent(session, 'slr.stop');
      setRealtimeState('stopping');
      setStatus('Camera upload stopped · finishing the current caption…');
      window.setTimeout(() => { if (liveSession.current === session) finishLive('ended'); }, 5000);
      return;
    }
    finishLive('ended');
  }
  function addEntry(speaker: string, text: string, source?: Entry['source']) {
    setEntries((current) => appendEntry(current, { speaker, text, source }, elapsed()));
  }
  function addLocalMessage(text: string) {
    addEntry('You', text, 'typed');
    setMessage('');
    setStatus('Typed message added · no translation was performed');
  }
  async function waitForJob(kind: 'sign-translate' | 'sign-generate', data: ApiData, response: Response) {
    const id = extractJobId(data, response.headers.get('Location'));
    if (!id) return null;
    if (pollJob.current === id) throw new Error('This job is already being polled.');
    pollJob.current = id; pollCancel.current = false; const controller = new AbortController(); pollAbort.current = controller; setPolling(true);
    const began = Date.now(); let attempt = 0;
    try {
      while (!pollCancel.current && Date.now() - began < 180_000) {
        await new Promise<void>((resolve) => { const timer = setTimeout(resolve, pollDelay(attempt++)); controller.signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true }); });
        if (pollCancel.current) throw new Error('Polling canceled · job may still be running upstream');
        const response = await fetch(`/api/job?kind=${kind}&id=${encodeURIComponent(id)}`, { signal: controller.signal });
        const fresh = await response.json().catch(() => ({})) as ApiData;
        if (!response.ok && [429, 502, 503].includes(response.status)) {
          setStatus(`Retrying status check (${response.status === 429 ? 'rate limited' : 'Sign-Speak unavailable'}) · ${Math.floor((Date.now() - began) / 1000)}s elapsed`);
          continue;
        }
        setStatus(`Job ${normalizeJobStatus(fresh.status)} · ${Math.floor((Date.now() - began) / 1000)}s elapsed · polling Sign-Speak`);
        if (!response.ok) throw new Error(fresh.error || responseMessage(fresh, response.status));
        const state = normalizeJobStatus(fresh.status);
        if (isTerminalJobStatus(state)) {
          if (state !== 'completed') throw new Error(`Sign-Speak job ${state}.`);
          return extractJobResult(fresh);
        }
      }
      if (pollCancel.current) throw new Error('Polling canceled. The Sign-Speak job may still be running.');
      throw new Error('Sign-Speak job timed out after 3 minutes. It may still finish upstream; resubmitting may use extra credits. Continue by typing or wait before retrying.');
    } finally { pollJob.current = null; pollAbort.current = null; setPolling(false); }
  }
  async function submitSign(e: React.FormEvent) {
    e.preventDefault(); const text = message.trim(); if (!text) return;
    addLocalMessage(text);
  }
  async function submitClip(e: React.FormEvent) {
    e.preventDefault(); const url = clipUrl.trim(); if (!url) return;
    try { const parsed = new URL(url); if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error(); }
    catch { setStatus('Enter a complete HTTP or HTTPS clip URL'); return; }
    pollCancel.current = false;
    setWorking(true); setStatus('Sending sign clip to Sign-Speak…');
    try {
      const response = await fetch('/api/sign-translate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input: { url } }) });
      const data = await response.json().catch(() => ({})) as ApiData;
      if (!response.ok) setStatus(responseMessage(data, response.status));
      else {
        const queued = response.status === 202 || ['queued', 'in_progress', 'processing'].includes(data.status || '');
        const result = queued ? await waitForJob('sign-translate', data, response) : null;
        if (queued && !result) { setClipUrl(''); setStatus('Clip accepted but the job cannot be tracked · do not resubmit, it may still complete and use credits'); }
        else {
          const translated = result?.text ?? translationText(data);
          if (translated) { addEntry('You', translated, 'clip-mt'); setStatus('Machine translation returned · review it before relying on it'); setClipUrl(''); }
          else setStatus('Job completed but returned no translated text · do not resubmit the same clip');
        }
      }
    } catch (error) { setStatus(pollCancel.current ? 'Polling canceled · job may still be running upstream' : error instanceof Error ? error.message : 'Sign-Speak unavailable · check your connection and retry'); }
    finally { setWorking(false); }
  }
  async function submitReply(e: React.FormEvent) {
    e.preventDefault(); const text = staffReply.trim(); if (!text) return;
    pollCancel.current = false;
    setAvatar(null);
    setWorking(true); setStatus('Sending reply for sign generation…');
    try {
      const response = await fetch('/api/sign-generate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
      const data = await response.json().catch(() => ({})) as ApiData;
      addEntry('Staff', text, 'staff'); setStaffReply('');
      if (!response.ok) setStatus(`${responseMessage(data, response.status)} · reply is in the transcript; requesting again adds a second row`);
      else {
        const queued = response.status === 202 || ['queued', 'in_progress', 'processing'].includes(data.status || '');
        const result = queued ? await waitForJob('sign-generate', data, response) : null;
        if (queued && !result) setStatus('Reply accepted but the job cannot be tracked · do not resubmit, it may still complete and use credits');
        else {
          const url = result?.videoUrl ?? videoUrl(data);
          if (url) { setAvatar({ url, forText: text }); setStatus('Signing video returned by Sign-Speak'); }
          else setStatus('Reply added · Sign-Speak returned no avatar video URL');
        }
      }
    } catch (error) {
      setStatus(pollCancel.current ? 'Polling canceled · job may still be running upstream' : error instanceof Error ? error.message : 'Sign-Speak unavailable · no avatar was returned');
    }
    finally { setWorking(false); }
  }
  function exportFile(kind: 'srt' | 'vtt' | 'txt') {
    const exportEntries = rebaseEntries(entries.filter((entry) => !entry.sample));
    if (!exportEntries.length) return;
    const content = kind === 'vtt' ? `WEBVTT\n\n${formatTranscript(exportEntries, kind)}` : formatTranscript(exportEntries, kind);
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' }); const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `signbridge-transcript.${kind}`; a.click(); URL.revokeObjectURL(url);
  }
  return <main className="shell">
    <header className="topbar"><a className="brand" href="#main" aria-label="SignBridge Desk home"><span className="brand-mark" aria-hidden="true">S</span> SignBridge <span className="brand-light">Desk</span></a><span className="live-status" role="status" aria-live="polite"><i /> {status}</span>{polling && <button type="button" onClick={() => { pollCancel.current = true; pollAbort.current?.abort(); setStatus('Polling canceled · job may still be running upstream'); }}>Cancel polling</button>}</header>
    <section className="intro"><div><h1>Every side of the conversation.</h1><p>A shared space for signing and clear text replies at the counter.</p></div><div className="privacy"><strong>Private by default</strong><span>Transcript is kept in this browser; reply and clip text is sent to Sign-Speak only when you request translation or signing.</span></div></section>
    <section className="judge-guide" aria-labelledby="judge-title"><h2 id="judge-title">Try it in two minutes</h2><ol><li><strong>No camera needed:</strong> tap a quick phrase or type a visitor message — it lands in the shared transcript.</li><li><strong>Staff reply:</strong> type a short reply and request the signing video{configured === false ? ' (demo mode here: Sign-Speak is not configured, so no video will return — the reply still enters the transcript)' : ' from Sign-Speak'}.</li><li><strong>Live signing:</strong> tick both consents, start live translation, wait for LIVE, sign slowly, then stop. Camera video goes to Sign-Speak only after the separate live consent.</li><li><strong>Record:</strong> export the transcript as SRT/VTT/TXT — sample rows are excluded, machine translations stay labelled.</li></ol><p className="field-note">{configured === false ? 'Demo mode: Sign-Speak is not configured on this deployment. Typed conversation, quick phrases, sample and export work; clip translation, signing video and live captions need the API key.' : 'Honest limit: clip translation and signing-avatar generation are verified end-to-end; a real camera live-caption session is implemented with consent gating but is still being verified with real signing — machine translation is not a fluency guarantee.'}</p></section>
    <div className="workspace" id="main">
      <section className="sign-panel" aria-labelledby="sign-title"><div className="section-head"><div><span className="step-label">FOR THE VISITOR</span><h2 id="sign-title">Sign or type</h2></div><span className="camera-tag">{realtimeState === 'live' ? 'LIVE' : cameraOn ? 'CAMERA ON' : 'CAMERA OPTIONAL'}</span></div>
        <div className="preview"><video className={cameraOn ? 'camera-video-on' : undefined} ref={video} autoPlay muted playsInline aria-label="Your camera preview" />{!cameraOn && <div className="preview-empty"><div className="camera-symbol" aria-hidden="true">◉</div><strong>Your signing space</strong><span>Camera preview will appear here</span></div>}<span className="preview-corner">{realtimeState === 'live' ? 'LIVE CAMERA UPLOAD' : 'LOCAL PREVIEW'}</span></div>
        <label className="consent"><input type="checkbox" checked={consent} onChange={(e) => { const checked = e.target.checked; setConsent(checked); if (!checked) { if (liveSession.current || startingLiveRef.current) { setLiveConsent(false); stopLive(); } stopCamera(); setStatus('Local preview consent withdrawn · camera off'); } }} /><span>Local preview consent: I agree to a camera preview on this device. This consent alone does not send video to Sign-Speak. Untick any time to turn the camera off.</span></label>
        <div className="live-consent-block"><label className="consent live-consent"><input type="checkbox" checked={liveConsent} disabled={startingLive} onChange={(e) => { const checked = e.target.checked; setLiveConsent(checked); if (!checked && liveSession.current) finishLive('ended'); }} /><span>Live translation consent: I agree that my camera video will be sent to Sign-Speak for live translation.</span></label><p className="field-note">When live consent is active, camera video is sent to Sign-Speak. Captions return to this browser; the transcript is not saved on a server.</p></div>
        <div className="camera-controls">{cameraOn ? <button type="button" className="button secondary" disabled={Boolean(liveSession.current) || startingLive} onClick={stopCamera}>Turn camera off</button> : <button type="button" className="button secondary" disabled={startingLive} onClick={startCamera}>Turn camera on</button>}<span role="alert">{cameraError}</span></div>
        <section className="realtime-panel" aria-labelledby="realtime-title"><div className="realtime-head"><h3 id="realtime-title">Live sign translation</h3><span className={`connection-state ${realtimeState}`}>{realtimeState === 'live' ? 'LIVE' : realtimeState === 'connecting' ? 'CONNECTING' : realtimeState === 'stopping' ? 'STOPPING' : realtimeState === 'error' ? 'ERROR' : 'ENDED'}</span></div><p className="field-note">{realtimeState === 'live' ? 'Camera video is being sent to Sign-Speak.' : realtimeState === 'connecting' ? 'Setting up a secure live connection…' : realtimeState === 'stopping' ? 'Camera upload has stopped. Finishing the current caption…' : 'Start only after agreeing to send camera video to Sign-Speak.'}</p><div className="realtime-actions">{realtimeState === 'connecting' || realtimeState === 'live' || realtimeState === 'stopping' ? <button type="button" className="button secondary" onClick={stopLive}>{realtimeState === 'stopping' ? 'Finish stopping' : 'Stop live translation'}</button> : <button type="button" className="button primary" disabled={!liveConsent || startingLive} onClick={startLive}>{startingLive ? 'Starting live translation…' : 'Start live translation'} <b aria-hidden="true">↗</b></button>}</div>{liveError && <p className="live-error" role="alert">{liveError}</p>}<div className="caption-box"><p className="caption-final" aria-live="polite">{caption.final || 'Final caption will appear here.'}</p><p className="caption-interim">{caption.interim ? `${caption.interim} · interim` : 'Waiting for signs…'}</p></div></section>
        <form className="message-form" onSubmit={submitSign} aria-labelledby="sign-title"><label htmlFor="visitor-message">Type a message</label><textarea id="visitor-message" name="visitor-message" value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Type what you’d like to say…" rows={2} maxLength={2000} /><button className="button primary" disabled={working || !message.trim()}>Add typed message <b aria-hidden="true">↗</b></button></form>
        <form className="message-form clip-form" onSubmit={submitClip}><label htmlFor="clip-url">Sign clip URL</label><input id="clip-url" name="clip-url" type="url" inputMode="url" autoComplete="url" value={clipUrl} onChange={(e) => setClipUrl(e.target.value)} placeholder="https://example.com/sign-clip.mp4" required /><p className="field-note">The clip URL is sent to Sign-Speak for translation. Camera preview does not submit video.</p><button className="button secondary" disabled={working || !clipUrl.trim()}>Translate clip</button></form>
        <div className="quick"><h3>Quick phrases</h3><div className="phrase-list">{phrases.map((phrase) => <button key={phrase} onClick={() => { addEntry('You', phrase, 'phrase'); setStatus('Quick phrase added · no translation was performed'); }} className="phrase">{phrase}<span aria-hidden="true">+</span></button>)}</div></div>
      </section>
      <div className="spine" aria-hidden="true"><span>↔</span></div>
      <section className="reply-panel" aria-labelledby="reply-title"><div className="section-head"><div><span className="step-label">FOR THE TEAM</span><h2 id="reply-title">Reply clearly</h2></div><span className="reply-tag">TEXT + SIGN</span></div>
        <div className="avatar">{avatar ? <><video className="avatar-video" src={avatar.url} controls playsInline aria-label="Generated signing reply video" /><p className="avatar-caption">Signing for: “{avatar.forText}”</p></> : <><div className="avatar-art" aria-hidden="true"><span /><i /><b /></div><strong>Signing reply</strong><p>{working ? 'Waiting for Sign-Speak response…' : 'No generated signing video yet.'}</p></>}<span className="avatar-note">{avatar ? 'SIGN-SPEAK VIDEO' : 'NO VIDEO RETURNED'}</span></div>
        <form className="message-form staff-form" onSubmit={submitReply} aria-labelledby="reply-title"><label htmlFor="staff-reply">Type a reply for signing</label><textarea id="staff-reply" name="staff-reply" value={staffReply} onChange={(e) => setStaffReply(e.target.value)} placeholder="Type a clear, short reply…" rows={2} maxLength={2000} /><button className="button primary" disabled={working || !staffReply.trim()}>Request signing video <b aria-hidden="true">↗</b></button></form>
        <p className="field-note">Reply text is sent to Sign-Speak to generate the signing video.</p><aside className="staff-tip"><span aria-hidden="true">i</span><p>Short, direct sentences are easier to follow. Keep one idea per reply.</p></aside>
      </section>
    </div>
    <section className="transcript" aria-labelledby="transcript-title"><div className="transcript-head"><div><span className="step-label">SHARED RECORD</span><h2 id="transcript-title">Conversation</h2></div><div className="transcript-actions"><button className="sample-button" onClick={() => { const offset = entries.at(-1)?.end ?? 0; setEntries((current) => [...current, ...examples.map((entry) => ({ ...entry, start: entry.start + offset, end: entry.end + offset }))]); setStatus('Sample conversation loaded · excluded from exports'); }}>Load sample conversation</button><button className="clear-button" onClick={() => { setEntries([]); setStatus('Conversation cleared'); }}>Clear conversation</button><div className="exports"><button disabled={!entries.some((entry) => !entry.sample)} onClick={() => exportFile('srt')}>Export SRT</button><button disabled={!entries.some((entry) => !entry.sample)} onClick={() => exportFile('vtt')}>Export VTT</button><button disabled={!entries.some((entry) => !entry.sample)} onClick={() => exportFile('txt')}>Export TXT</button></div></div></div><ol className="entries" aria-live="polite">{entries.length ? entries.map((entry, i) => <li key={`${i}-${entry.start}`} className={entry.sample ? 'sample-entry' : undefined}><time>{entry.start >= 3600 ? new Date(entry.start * 1000).toISOString().slice(11, 19) : new Date(entry.start * 1000).toISOString().slice(14, 19)}</time><strong>{entry.speaker}{entry.sample && <small> SAMPLE</small>}{entry.source?.endsWith('-mt') && <small> MACHINE TRANSLATION</small>}</strong><p>{entry.text}</p></li>) : <li className="empty-entry"><p>No conversation yet. Type a message, add a quick phrase, or load the sample.</p></li>}</ol><p className="transcript-note">Only your conversation is exported, re-based to start at 0:00. Sample rows are excluded. Times are elapsed session time; each entry's duration is approximate. Machine-translated rows are labelled. Refreshing clears this conversation.</p></section>
    <footer>SignBridge Desk <span>·</span> Designed for conversations with room for everyone.</footer>
  </main>;
}
