# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

React on Vite, replacing the Create React App UI in `midnight-commit-ui/`. Talks to the FastAPI service in `api.py` (REST `/stats/*`, WebSocket `/ws`).

## Users

Portfolio visitors: recruiters, hiring managers and other developers who open the dashboard once, from a link on a CV or profile. They don't know the project's internal vocabulary and decide within seconds whether it is interesting.

## Product Purpose

Midnight Commits streams public GitHub events, works out where and at what local time each one happened, and keeps the history for aggregate stats. The dashboard turns that into plain questions about how the world writes code (who is coding now, whether people code after dark, when and where) and answers each with data.

Success: a visitor scrolls through, understands every answer without help, and remembers one finding.

## Positioning

Most "live GitHub" demos plot activity as if it is happening now. This one knows each event's local time and day or night at the developer's location, and is honest about how late GitHub delivers events (pushes, branch creations and deletions arrive about 17 hours late).

## Operating Context

Viewed on desktop and mobile, usually once, with no login. Data comes from the running pipeline: live events over `/ws`, and windowed aggregates over `/stats/*?hours=N`.

## Capabilities and Constraints

- Available data: event-type mix with located, night and after-hours counts; events by local hour; top cities; fix-style pushes vs others; hourly timeline by type and day/night (filterable by country); delivery delay per type; totals; the live enriched event stream.
- Only events whose actor location was matched have a place, local hour and day/night. Answers about place or time of day must say they cover located events.
- Pushes, branch creations and deletions arrive about 17 hours after they happen; every other type arrives about 5 minutes late, because GitHub's public feed runs that far behind. Anything presented as "now" uses event time, not arrival time.
- Aggregates refresh every 15 minutes; polling faster than about once a minute adds nothing.
- The pipeline samples GitHub's public feed, not all of GitHub. Prefer shares and ratios over raw totals.

## Evidence on Hand

Real data only, from the running API. No screenshots, logos or copy assets exist yet. Do not invent numbers for production; demonstration data during design must be labelled as such.

## Product Principles

1. Ask a question, then answer it with a visual. Each section is one question and one answer.
2. Show data, not internal jargon. Labels like "panic", "PushEvent" or "located" become plain language.
3. Be honest about the data: say what share is covered, and never present late events as live.
4. Minimal: one visual per question, no decoration that carries no data.
