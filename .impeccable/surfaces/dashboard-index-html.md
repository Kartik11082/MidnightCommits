---
version: 1
slug: "dashboard-index-html"
primary_target: "dashboard/index.html"
related_targets: []
---

# Dashboard surface brief

## Scope and mode

- Target: the new Vite app in `dashboard/` (single page). `midnight-commit-ui/` stays untouched until the new app replaces it.
- Mode: Persuade-leaning Operate. A portfolio visitor must understand and remember a finding; the page is still a data dashboard, so every visual must be readable at a glance.

## Structure

One scrolling column. Each section = a plain-language question (heading), one answer sentence with the key number, one visual. A single 24h / 7d switch at the top sets `?hours=` for every section.

| # | Question | Answer line (example shape) | Visual | Source |
|---|---|---|---|---|
| 1 | Who's coding right now? | "N events in the last minute" | The 24-hour tide curve (activity by local hour); live events land as ticks at their local hour | `/ws`, `/stats/local-hours` |
| 2 | Does the world code after dark? | "X% of located activity happened at night" | One bar split day / night | `/stats/types` (night / located) |
| 3 | What time do developers actually work? | "Busiest at HH:00 local" | Tide table: high and low water by local hour, night portion as deeper water | `/stats/local-hours` |
| 4 | Where is it happening? | "Most active: City" | Small flat day/night world map beside the top 5 cities table | `/stats/leaderboard`, `/ws` |
| 5 | How often is a push a fix? | "1 in N pushes fixes something" | Small-multiple unit squares, day vs night | `/stats/panic`, `/stats/timeline` (panic / events by day_night) |
| 6 | What are people doing? | "Mostly pushing code" | One bar split by event type, plain-language names | `/stats/types` |
| 7 | How late does GitHub tell us? | "Pushes arrive ~Nh late, the fastest events in ~5 min" | Dot plot, median and p90 delay per type | `/stats/freshness` |

Question 1 is the hero and first viewport.

## States and ranges

- Loading: each section shows its question immediately; the answer fills in.
- Empty window (pipeline just started): say how much data exists rather than drawing empty charts.
- API or socket down: the page still renders past data; the live section says the stream is offline.
- Located share is often well below half of events; answers 1-4 say "of located events" where it applies.

## Constraints

- Live map plots by `event_time` and only recent events, so late pushes never appear as live.
- Read the new `/ws` shape directly (`event_type`, `latitude`, `longitude`, `features.*`). Plain `WebSocket`, not socket.io.
- Poll `/stats/*` about once a minute; live counters come from `/ws`.
- No internal jargon on screen (panic, PushEvent, located, ingest).

## Open decisions

- Typeface (a workhorse UI face with tabular figures), chosen at build time.
- Exact night-water shade and curve smoothing, tuned against real data.

## Direction contract

THESIS: Coding is a tide that rises and falls over the 24 local hours. Every answer is read off a smooth daily curve or a tide table with high and low water marked. Refuses the category default: a glowing globe ringed by KPI cards.

OWN-WORLD: A harbour tide table. Cool pale ground #F4F7F8, sea-ink text #10212B, water blue #2F6E8E for curves and filled areas, a deeper water shade for night hours, and one coral #E2694C reserved only for "live now". Hairline rules, tabular figures, small tick-mark annotations at highs and lows. No cards, shadows or glow.

STORY: The visitor sees the tide moving right now, learns that coding follows the sun, reads seven questions each answered by one curve or table, and leaves remembering one number (the night share, or pushes arriving 17 hours late).

FIRST VIEWPORT: The question "Who's coding right now?" top left, the live count beside it in large tabular figures. Below, a full-width 24-hour tide curve fills about 60% of the viewport height, night hours as deeper water, high and low water annotated with hour and count. Live events land as coral ticks at their local hour. The 24h / 7d switch sits top right.

FORM: Tide Table; my grounded list position 4, chosen from the safer-register round 2; seed key 0b33b802.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
