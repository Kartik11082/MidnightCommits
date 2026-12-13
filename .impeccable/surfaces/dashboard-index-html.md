---
version: 1
slug: "dashboard-index-html"
primary_target: "dashboard/index.html"
related_targets: []
---

# Dashboard surface brief

## Scope and mode

- Target: the Vite app in `dashboard/` (single page). `midnight-commit-ui/` stays untouched until the new app replaces it.
- Mode: Operate-leaning Persuade. It is a data dashboard first: every panel must be readable at a glance. A portfolio visitor should still leave remembering one finding and understanding how the pipeline produced it.

## Structure

A header with the 24h / 7d switch, then a board of panels. The globe hero is full width; smaller panels pair up two to a row on wide screens and stack below 1000px. Each panel: the question as a small title, one answer sentence with the key number, one visual, a note on what the data covers, and "How it's computed".

| Order | Question | Answer line (example shape) | Visual | Source |
|---|---|---|---|---|
| Hero | Who's coding right now? | "N new events in the last minute" | Rotating orthographic globe: land, the night half shaded, a dot per place (area by count; hollow ring for country-only matches), coral pulses for live events. Beside it: window totals, located share, places, busiest city, latest-events feed | `/stats/places`, `/stats/types`, `/stats/leaderboard`, `/ws` |
| 1 | What time do developers actually work? | "Busiest at HH:00 local, quietest at HH:00" | 24 bars by local hour split day / night, live events as coral marks on their hour's bar, high / low / after-18:00 table | `/stats/local-hours`, `/ws` |
| 2 | Does the world code after dark? | "X% of activity happened after sunset" | One bar split day / night | `/stats/types` |
| 3 | How often is a push a fix? | "About 1 in N pushes fixes something" | Two 100-square grids, day vs night | `/stats/timeline` |
| 4 | Which cities are busiest? | "Most active: City, then A and B" | Top 5 ranking with bars | `/stats/leaderboard` |
| 5 | What are people doing? | "Mostly pushed code: X%" | Ranked rows by event type, plain names | `/stats/types` |
| 6 | How late does GitHub tell us? | "Pushes reach us about Nh after they happen" | Median bar and p90 tick per type on a 0-24 h axis | `/stats/freshness` |

## States and ranges

- Loading: each panel shows its question immediately; the answer fills in. The globe draws land and night before the places arrive.
- Empty window (pipeline just started): say how much data exists rather than drawing empty charts.
- API or socket down: the page still renders past data; the hero says the stream is offline.
- Located share is often well below half of events; answers about place or time of day say they cover located events.
- `/stats/places` returns at most 500 places; a full answer shows as "500+".

## Constraints

- Live pulses and marks use only events that reached the pipeline within 15 minutes of happening, so late pushes never appear as live.
- Repeated stream events (same id) are skipped before counting.
- Read the `/ws` shape directly (`event_type`, `latitude`, `longitude`, `local_hour`, `timezone`, `delay_s`). Plain `WebSocket`, not socket.io.
- Poll `/stats/*` about once a minute; live counters come from `/ws`.
- No internal jargon in answers and visuals (panic, PushEvent, located, ingest). Internal names appear only in the "How it's computed" data path, and must match the code.
- The globe animates on a canvas outside React state. With `prefers-reduced-motion` it stands still over the busiest place.

## Direction contract

THESIS: Coding follows the sun. The globe shows where it is happening and which half of the world is in the dark right now; the panels below answer when, how often and how late, each with the method beside the number.

OWN-WORLD: A dark monitoring board. Page #0B0F14, panels #121820 with 1px hairline borders and 6px radius, text #E6EDF3 and #8B98A5. Data blue #4C9BE8 for daytime and the main series, violet #8B7CF6 for night and highlights, coral #F0734F only for "live now". Globe: ocean #0D131A, land #2B3A4B, night as a 45% black overlay. Tabular figures; no shadows, glow or gradients.

STORY: The visitor sees events pulse on the turning globe, notices the night side is still busy, reads the panels for when, where and how late, and leaves remembering one number (the night share, or pushes arriving 17 hours late) plus a sense of the Kafka-to-TimescaleDB pipeline behind it.

FIRST VIEWPORT: "Who's coding right now?" top left, the live count top right. The globe fills the left of the hero panel; window totals and the latest-events feed sit to its right. The 24h / 7d switch is in the sticky header.

## Open decisions

- Typeface: still the system UI stack; a workhorse face with tabular figures could replace it.
- Leaderboard groups by city name only, so same-named cities in different countries merge.
