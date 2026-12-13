// SAMPLE DATA, not from the pipeline. Each export has the shape a section
// needs; the comment names the endpoint that will replace it.

// /stats/local-hours: events by the actor's local hour, and how many at night.
export const localHours = [
  { hour: 0, count: 520, night: 520 },
  { hour: 1, count: 410, night: 410 },
  { hour: 2, count: 330, night: 330 },
  { hour: 3, count: 260, night: 260 },
  { hour: 4, count: 215, night: 215 },
  { hour: 5, count: 230, night: 228 },
  { hour: 6, count: 310, night: 250 },
  { hour: 7, count: 470, night: 240 },
  { hour: 8, count: 690, night: 110 },
  { hour: 9, count: 910, night: 40 },
  { hour: 10, count: 1080, night: 10 },
  { hour: 11, count: 1150, night: 0 },
  { hour: 12, count: 1090, night: 0 },
  { hour: 13, count: 1170, night: 0 },
  { hour: 14, count: 1240, night: 0 },
  { hour: 15, count: 1210, night: 10 },
  { hour: 16, count: 1130, night: 70 },
  { hour: 17, count: 1010, night: 280 },
  { hour: 18, count: 880, night: 540 },
  { hour: 19, count: 820, night: 700 },
  { hour: 20, count: 860, night: 840 },
  { hour: 21, count: 900, night: 900 },
  { hour: 22, count: 830, night: 830 },
  { hour: 23, count: 690, night: 690 },
];

// /stats/types: per event type, all events, located ones, and night ones.
export const eventTypes = [
  { event_type: 'PushEvent', events: 9840, located: 3510, night: 1290 },
  { event_type: 'CreateEvent', events: 2310, located: 820, night: 300 },
  { event_type: 'PullRequestEvent', events: 1460, located: 560, night: 180 },
  { event_type: 'IssueCommentEvent', events: 980, located: 360, night: 120 },
  { event_type: 'WatchEvent', events: 870, located: 300, night: 140 },
  { event_type: 'DeleteEvent', events: 520, located: 190, night: 60 },
  { event_type: 'IssuesEvent', events: 310, located: 110, night: 40 },
  { event_type: 'ForkEvent', events: 240, located: 80, night: 30 },
  { event_type: 'ReleaseEvent', events: 120, located: 40, night: 10 },
];

// /stats/leaderboard gives city and count; coordinates will come from the
// live events, which carry latitude and longitude.
export const cities = [
  { city: 'Bengaluru', lat: 12.97, lon: 77.59, count: 410 },
  { city: 'San Francisco', lat: 37.77, lon: -122.42, count: 352 },
  { city: 'Berlin', lat: 52.52, lon: 13.4, count: 298 },
  { city: 'London', lat: 51.51, lon: -0.13, count: 276 },
  { city: 'Beijing', lat: 39.9, lon: 116.4, count: 251 },
  { city: 'New York', lat: 40.71, lon: -74.01, count: 214 },
  { city: 'São Paulo', lat: -23.55, lon: -46.63, count: 188 },
  { city: 'Tokyo', lat: 35.68, lon: 139.69, count: 171 },
  { city: 'Paris', lat: 48.86, lon: 2.35, count: 150 },
  { city: 'Seoul', lat: 37.57, lon: 126.98, count: 132 },
  { city: 'Toronto', lat: 43.65, lon: -79.38, count: 118 },
  { city: 'Moscow', lat: 55.76, lon: 37.62, count: 104 },
  { city: 'Shanghai', lat: 31.23, lon: 121.47, count: 97 },
  { city: 'Seattle', lat: 47.61, lon: -122.33, count: 92 },
  { city: 'Amsterdam', lat: 52.37, lon: 4.9, count: 86 },
  { city: 'Pune', lat: 18.52, lon: 73.86, count: 81 },
  { city: 'Lagos', lat: 6.52, lon: 3.38, count: 64 },
  { city: 'Sydney', lat: -33.87, lon: 151.21, count: 58 },
  { city: 'Warsaw', lat: 52.23, lon: 21.01, count: 55 },
  { city: 'Mexico City', lat: 19.43, lon: -99.13, count: 49 },
  { city: 'Jakarta', lat: -6.21, lon: 106.85, count: 44 },
  { city: 'Nairobi', lat: -1.29, lon: 36.82, count: 31 },
  { city: 'Buenos Aires', lat: -34.6, lon: -58.38, count: 29 },
  { city: 'Cape Town', lat: -33.92, lon: 18.42, count: 17 },
];

// /stats/timeline summed by day_night, pushes only: how many were fixes.
export const fixesByDaylight = {
  day: { pushes: 2220, fixes: 262 },
  night: { pushes: 1290, fixes: 188 },
};

// /stats/freshness: delay from when it happened to when we saw it.
export const freshness = [
  { event_type: 'PushEvent', median_delay_s: 63600, p90_delay_s: 75600 },
  { event_type: 'CreateEvent', median_delay_s: 62900, p90_delay_s: 74800 },
  { event_type: 'DeleteEvent', median_delay_s: 61800, p90_delay_s: 73900 },
  { event_type: 'PullRequestEvent', median_delay_s: 4, p90_delay_s: 9 },
  { event_type: 'IssueCommentEvent', median_delay_s: 3, p90_delay_s: 8 },
  { event_type: 'WatchEvent', median_delay_s: 3, p90_delay_s: 7 },
  { event_type: 'ReleaseEvent', median_delay_s: 3, p90_delay_s: 7 },
];
