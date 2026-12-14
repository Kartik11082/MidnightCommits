import { useEffect, useState } from 'react';

// Where api.py runs. In development (npm run dev) that's localhost:8000. A
// production build calls the address the page was loaded from: on AWS,
// CloudFront serves the page and forwards /stats/* and /ws to the API.
// Set VITE_API_BASE in dashboard/.env.local to override either.
export const API_BASE =
  import.meta.env.VITE_API_BASE ??
  (import.meta.env.DEV ? 'http://localhost:8000' : window.location.origin);

// The aggregates refresh every 15 minutes (schema.sql), so once a minute is
// plenty; faster polling would only re-read the same numbers.
const REFRESH_MS = 60_000;

async function getJson(path, hours) {
  const response = await fetch(`${API_BASE}${path}?hours=${hours}`);
  if (!response.ok) throw new Error(`${path} answered ${response.status}`);
  return response.json();
}

// All the stats the page needs for one time window, reshaped for the
// sections. status: 'loading' until the first answer, then 'ready' or
// 'error'. A failed refresh keeps the last good data on screen. Pass null
// for hours to fetch nothing (sample mode).
export function useStats(hours) {
  // The state remembers which window it belongs to, so switching windows
  // shows loading until the new window's numbers arrive.
  const [state, setState] = useState({ hours, status: 'loading', data: null });

  useEffect(() => {
    if (hours === null) return;
    let cancelled = false;

    async function load() {
      try {
        const [localHours, types, leaderboard, timeline, freshness, places] = await Promise.all([
          getJson('/stats/local-hours', hours),
          getJson('/stats/types', hours),
          getJson('/stats/leaderboard', hours),
          getJson('/stats/timeline', hours),
          getJson('/stats/freshness', hours),
          getJson('/stats/places', hours),
        ]);
        if (cancelled) return;
        setState({
          hours,
          status: 'ready',
          data: {
            localHours: allHours(localHours),
            eventTypes: types,
            leaderboard,
            fixesByDaylight: fixesByDaylight(timeline),
            freshness,
            places: places.map(toMapPlace),
          },
        });
      } catch (error) {
        if (cancelled) return;
        console.error('Stats request failed', error);
        setState((prev) =>
          prev.hours === hours && prev.data ? prev : { hours, status: 'error', data: null },
        );
      }
    }

    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [hours]);

  return state.hours === hours ? state : { status: 'loading', data: null };
}

// The API leaves out hours with no events; the charts need all 24.
function allHours(rows) {
  if (rows.length === 0) return [];
  const byHour = new Map(rows.map((r) => [r.hour, r]));
  return Array.from({ length: 24 }, (_, hour) => byHour.get(hour) ?? { hour, count: 0, night: 0 });
}

// The map's shape for a place: a name (the country code when no city was
// matched), a point, a count, and whether the match was a city or only a
// country. A country-only match sits on the country's biggest city
// (location.py), so the globe draws it differently.
function toMapPlace(row) {
  return {
    city: row.city ?? row.country_code,
    lat: row.lat,
    lon: row.lon,
    count: row.count,
    level: row.city ? 'city' : 'country',
  };
}

// Pushes and fixes ("panic" pushes in the API) by day and night, from the
// hourly timeline. Rows with an unknown location have no day_night and are
// left out.
function fixesByDaylight(timeline) {
  const totals = { day: { pushes: 0, fixes: 0 }, night: { pushes: 0, fixes: 0 } };
  for (const row of timeline) {
    if (row.event_type !== 'PushEvent' || !row.day_night) continue;
    const side = row.day_night === 'NIGHT' ? totals.night : totals.day;
    side.pushes += row.events;
    side.fixes += row.panic;
  }
  return totals;
}
