export function validateClientSecretResponse(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const clientSecret = value.client_secret;
  if (!clientSecret || typeof clientSecret !== 'object' || Array.isArray(clientSecret) || typeof clientSecret.value !== 'string' || !clientSecret.value.trim()) return null;
  if (clientSecret.expires_at !== undefined && (!Number.isInteger(clientSecret.expires_at) || clientSecret.expires_at <= 0)) return null;
  if (!Array.isArray(value.ice_servers)) return null;
  const iceServers = [];
  for (const server of value.ice_servers) {
    if (!server || typeof server !== 'object' || Array.isArray(server)) return null;
    const urlsValid = typeof server.urls === 'string' && server.urls.length > 0
      || Array.isArray(server.urls) && server.urls.length > 0 && server.urls.every((url) => typeof url === 'string' && url.length > 0);
    if (!urlsValid) return null;
    if (server.username !== undefined && typeof server.username !== 'string') return null;
    if (server.credential !== undefined && typeof server.credential !== 'string') return null;
    iceServers.push({ urls: server.urls, ...(server.username === undefined ? {} : { username: server.username }), ...(server.credential === undefined ? {} : { credential: server.credential }) });
  }
  return { client_secret: clientSecret.value, ice_servers: iceServers, ...(clientSecret.expires_at === undefined ? {} : { expires_at: clientSecret.expires_at }) };
}

export function parseRealtimeEvent(raw) {
  let event = raw;
  if (typeof raw === 'string') {
    try { event = JSON.parse(raw); } catch { return null; }
  }
  return event && typeof event === 'object' && !Array.isArray(event) && typeof event.type === 'string' ? event : null;
}

export function reduceCaption(state, event) {
  if (event?.type === 'slr.transcript.delta' && typeof event.text === 'string') {
    return { ...state, interim: event.text, itemId: typeof event.item_id === 'string' ? event.item_id : state.itemId };
  }
  if (event?.type === 'slr.transcript.done' && typeof event.text === 'string') {
    return { interim: '', final: event.text, itemId: typeof event.item_id === 'string' ? event.item_id : null };
  }
  return state;
}

export function appendTranscriptOnce(entries, event) {
  if (event?.type !== 'slr.transcript.done' || typeof event.text !== 'string' || !event.text.trim()) return { entries, added: false };
  const itemId = typeof event.item_id === 'string' && event.item_id ? event.item_id : null;
  const eventId = typeof event.event_id === 'string' && event.event_id ? event.event_id : null;
  if ((itemId && entries.some((entry) => entry.itemId === itemId)) || (eventId && entries.some((entry) => entry.eventId === eventId))) return { entries, added: false };
  return { entries: [...entries, { itemId, eventId, text: event.text.trim() }], added: true };
}
