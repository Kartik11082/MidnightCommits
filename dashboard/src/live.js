import { useEffect, useState } from 'react';
import { API_BASE } from './api';

// An event counts as happening "now" if it reached the pipeline within 15
// minutes. GitHub's feed runs ~5 minutes behind for most types (/stats/
// freshness), while pushes arrive ~17 hours late, so they never count.
const RECENT_DELAY_S = 900;
const COUNT_WINDOW_MS = 60_000;
const TICK_VISIBLE_MS = 4000;
const MAX_RETRY_MS = 30_000;

// The live event stream from /ws.
//   status:    'connecting' | 'open' | 'offline' | 'sample'
//   perMinute: events that happened in the last minute
//   ticks:     the newest of those with a known location, for the tide curve
//   places:    every located event seen since the page opened, by city
// With sample set, a generator invents events instead of opening a socket.
export function useLiveEvents({ sample, sampleHours, sampleCities }) {
  const [state, setState] = useState({
    status: sample ? 'sample' : 'connecting',
    recent: [],
    places: sample ? sampleCities : [],
  });

  useEffect(() => {
    if (sample) return startSample(sampleHours, (event) => setState((s) => addRecent(s, event)));

    let socket;
    let retryTimer;
    let retryMs = 1000;
    let stopped = false;

    function connect() {
      socket = new WebSocket(`${API_BASE.replace(/^http/, 'ws')}/ws`);
      socket.onopen = () => {
        retryMs = 1000;
        setState((s) => ({ ...s, status: 'open' }));
      };
      socket.onmessage = (message) => {
        const event = JSON.parse(message.data);
        setState((s) => addPlace(addRecentIfNow(s, event), event));
      };
      // Reconnect with growing pauses (1 s, 2 s, 4 s ... 30 s) so a stopped
      // API isn't hammered with retries.
      socket.onclose = () => {
        if (stopped) return;
        setState((s) => ({ ...s, status: 'offline' }));
        retryTimer = setTimeout(connect, retryMs);
        retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
      };
    }

    connect();
    return () => {
      stopped = true;
      clearTimeout(retryTimer);
      socket.close();
    };
  }, [sample, sampleHours]);

  // Drop events older than a minute even when nothing new arrives, so the
  // count falls to zero instead of freezing.
  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      setState((s) => ({ ...s, recent: s.recent.filter((e) => now - e.at < COUNT_WINDOW_MS) }));
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  const newest = state.recent.at(-1)?.at ?? 0;
  return {
    status: state.status,
    perMinute: state.recent.length,
    ticks: state.recent.filter((e) => e.hour !== null && newest - e.at < TICK_VISIBLE_MS),
    places: state.places,
  };
}

function addRecentIfNow(state, event) {
  if (event.delay_s > RECENT_DELAY_S) return state;
  return addRecent(state, { id: event.id, at: Date.now(), hour: localHour(event) });
}

// Keep only the last minute of recent events.
function addRecent(state, entry) {
  const recent = state.recent.filter((e) => entry.at - e.at < COUNT_WINDOW_MS);
  return { ...state, recent: [...recent, entry] };
}

// Count located events per city (or per country when only the country is
// known), with a position to plot.
function addPlace(state, event) {
  if (event.latitude == null) return state;
  const name = event.city ?? event.country_code;
  const found = state.places.find((p) => p.city === name);
  const places = found
    ? state.places.map((p) => (p === found ? { ...p, count: p.count + 1 } : p))
    : [...state.places, { city: name, lat: event.latitude, lon: event.longitude, count: 1 }];
  return { ...state, places };
}

// The event's local time as a fraction of the day's hours, e.g. 14.5 for
// 14:30. The API gives the whole hour; the minutes come from the timezone.
const minuteFormats = new Map();
function localHour(event) {
  if (event.local_hour == null || !event.timezone) return null;
  if (!minuteFormats.has(event.timezone)) {
    minuteFormats.set(event.timezone, new Intl.DateTimeFormat('en-GB', { timeZone: event.timezone, minute: 'numeric' }));
  }
  const minute = Number(minuteFormats.get(event.timezone).format(new Date(event.event_time)));
  return event.local_hour + minute / 60;
}

// SAMPLE: invents an event every 350 ms at a local hour weighted by the
// sample curve. Returns the cleanup function.
function startSample(hours, onEvent) {
  const total = hours.reduce((sum, h) => sum + h.count, 0);
  let nextId = 0;
  const timer = setInterval(() => {
    let pick = Math.random() * total;
    const hour = hours.find((h) => (pick -= h.count) < 0)?.hour ?? 0;
    onEvent({ id: nextId++, at: Date.now(), hour: hour + Math.random() });
  }, 350);
  return () => clearInterval(timer);
}
