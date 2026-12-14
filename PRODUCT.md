# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

React on Vite, in `dashboard/`. It replaced the Create React App UI in `midnight-commit-ui/`. Talks to the FastAPI service in `api.py` (REST `/stats/*`, WebSocket `/ws`).

## Users

Portfolio visitors: recruiters, hiring managers and other developers who open the dashboard once, from a link on a CV or profile. They don't know the project's internal vocabulary and decide within seconds whether it is interesting.

## Product Purpose

Midnight Commits streams public GitHub events, works out where and at what local time each one happened, and keeps the history for aggregate stats. The dashboard turns that into plain questions about how the world writes code (who is coding now, whether people code after dark, when and where) and answers each with data.

Success: a visitor scrolls through, understands every answer without help, and remembers one finding.

## Positioning

Most "live GitHub" demos plot activity as if it is happening now. This one knows each event's local time and day or night at the developer's location, and is honest about how late GitHub delivers events (pushes, branch creations and deletions arrive about 16 to 18 hours late). Every answer also says how it was computed, in plain words and in the pipeline's own terms, so the page doubles as a walkthrough of the data engineering behind it.

## Operating Context

Live at https://dr1j0koth1jr9.cloudfront.net/. Viewed on desktop and mobile, usually once, with no login. Data comes from the running pipeline: live events over `/ws`, and windowed aggregates over `/stats/*?hours=N`.

## Capabilities and Constraints

- Available data: event-type mix with located, night and after-hours counts; events by local hour; top cities; events per place with coordinates (`/stats/places`, top 500 places); fix-style pushes vs others; hourly timeline by type and day/night (filterable by country); delivery delay per type; totals; the live enriched event stream.
- A country-only location is placed on the country's biggest city on its main time zone, so it shares that city's point on a map. The page draws it as a hollow ring.
- The live stream can deliver the same event twice, about a minute apart (the poller's pages overlap). The database drops the copy; the page skips repeated ids itself.
- Only events whose actor location was matched have a place, local hour and day/night. Answers about place or time of day must say they cover located events.
- Pushes, branch creations and deletions arrive about 16 to 18 hours after they happen; every other type arrives about 5 minutes late, because GitHub's public feed runs that far behind. Anything presented as "now" uses event time, not arrival time.
- Aggregates refresh every 15 minutes; polling faster than about once a minute adds nothing.
- The pipeline samples GitHub's public feed, not all of GitHub. Prefer shares and ratios over raw totals.

## Evidence on Hand

Real data only, from the running API. No screenshots, logos or copy assets exist yet. Do not invent numbers for production; demonstration data during design must be labelled as such.

## Product Principles

1. Ask a question, then answer it with a visual. Each panel is one question and one answer.
2. Show data, not internal jargon. Labels like "panic", "PushEvent" or "located" become plain language in answers and visuals.
3. Explain the method. Each panel ends with "How it's computed": one or two plain sentences, then the data path in pipeline terms (tables, columns, functions). This is the one place internal names appear, and each line must match the actual SQL and enricher code.
4. Be honest about the data: say what share is covered, call a lower bound a lower bound, and never present late events as live.
5. A dashboard, not a poster: dark panels with hairline borders and small radii, tabular figures, no shadows or glow. One visual per dataset; no decoration that carries no data.
