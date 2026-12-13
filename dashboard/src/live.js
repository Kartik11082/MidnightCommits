import { useEffect, useState } from 'react';
import { API_BASE } from './api';

// An event counts as happening "now" if it reached the pipeline within 15
// minutes. GitHub's feed runs ~5 minutes behind for most types (/stats/
// freshness), while pushes arrive ~17 hours late, so they never count.
const RECENT_DELAY_S = 900;
const COUNT_WINDOW_MS = 60_000;
const TICK_VISIBLE_MS = 4000;
const MAX_RETRY_MS = 30_000;
const SEEN_IDS = 5000;

// The live event stream from /ws.
//   status:    'connecting' | 'open' | 'offline' | 'sample'
//   perMinute: events that happened in the last minute
//   ticks:     the newest of those with a local hour, for marks on the hour bars
//   located:   all of the last minute's events with a known place, oldest
//              first, for the globe's pulses and the live feed
// With sample set, a generator invents events instead of opening a socket.
export function useLiveEvents({ sample, sampleHours, sampleCities }) {
  const [state, setState] = useState({
    status: sample ? 'sample' : 'connecting',
    recent: [],
  });

  useEffect(() => {
    if (sample) {
      return startSample(sampleHours, sampleCities, (event) => setState((s) => addRecent(s, event)));
    }

    let socket;
    let retryTimer;
    let retryMs = 1000;
    let stopped = false;
    // The stream can deliver the same GitHub event twice: the poller re-reads
    // pages that overlap the previous poll, about a minute later. The
    // database drops the copy (ON CONFLICT in indexer.py); here the last few
    // thousand ids are remembered so a copy isn't counted or pulsed again.
    const seen = new Set();

    function connect() {
      socket = new WebSocket(`${API_BASE.replace(/^http/, 'ws')}/ws`);
      socket.onopen = () => {
        retryMs = 1000;
        setState((s) => ({ ...s, status: 'open' }));
      };
      socket.onmessage = (message) => {
        const event = JSON.parse(message.data);
        if (seen.has(event.id)) return;
        seen.add(event.id);
        // A Set iterates oldest first, so this forgets the oldest id.
        if (seen.size > SEEN_IDS) seen.delete(seen.values().next().value);
        setState((s) => addRecentIfNow(s, event));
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
  }, [sample, sampleHours, sampleCities]);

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
    located: state.recent.filter((e) => e.lat != null),
  };
}

function addRecentIfNow(state, event) {
  if (event.delay_s > RECENT_DELAY_S) return state;
  return addRecent(state, {
    id: event.id,
    at: Date.now(),
    hour: localHour(event),
    lat: event.latitude ?? null,
    lon: event.longitude ?? null,
    place: event.city ?? event.country_code ?? null,
    type: event.event_type,
  });
}

// Keep only the last minute of recent events.
function addRecent(state, entry) {
  const recent = state.recent.filter((e) => entry.at - e.at < COUNT_WINDOW_MS);
  return { ...state, recent: [...recent, entry] };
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

// SAMPLE: invents an event every 350 ms, at a local hour weighted by the
// sample curve and in a city weighted by the sample counts. Returns the
// cleanup function.
const SAMPLE_TYPES = ['PushEvent', 'PushEvent', 'PullRequestEvent', 'IssueCommentEvent', 'WatchEvent'];

function startSample(hours, cities, onEvent) {
  let nextId = 0;
  const timer = setInterval(() => {
    const hour = pickWeighted(hours).hour;
    const city = pickWeighted(cities);
    onEvent({
      id: nextId++,
      at: Date.now(),
      hour: hour + Math.random(),
      lat: city.lat,
      lon: city.lon,
      place: city.city,
      type: SAMPLE_TYPES[nextId % SAMPLE_TYPES.length],
    });
  }, 350);
  return () => clearInterval(timer);
}

// One item, chosen with probability proportional to its count.
function pickWeighted(items) {
  let pick = Math.random() * items.reduce((sum, item) => sum + item.count, 0);
  return items.find((item) => (pick -= item.count) < 0) ?? items[0];
}
