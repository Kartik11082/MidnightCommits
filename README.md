# Midnight Commits
A streaming pipeline that pulls live GitHub events, tags each one as day or night at the developer's location, and plots them on a 3D globe as they arrive.

**Context:** Personal project · **Stack:** Python, Apache Kafka, PostgreSQL, FastAPI (REST + WebSocket), Docker Compose, astral, geonamescache, React, react-globe.gl, Recharts, uv

## Summary
- GitHub's public events feed shows activity from around the world, but not where or at what local time it happens.
- Turn that feed into a live map of activity, tag each event with local day or night, and keep history for aggregate stats.
- Built a Kafka pipeline. A poller captures every public GitHub event unchanged; an enricher adds rule-based features (location and local time from the actor's profile, commit message and size, repo language) within the API rate limit. Kafka feeds two consumers: a FastAPI WebSocket bridge for the live globe, and an indexer that writes to PostgreSQL for SQL aggregations served over REST.
- A React globe that plots each event as it arrives, colored by type (push, new branch or repo, release tag, deletion), with the sun's current position marked and a live ticker of release tags. The backend also serves top cities, "panic" vs. normal commits, commits by hour and totals from PostgreSQL.

## How it works
```
GitHub /events -> poller.py -> "github.raw" -> enricher.py -> "midnight-commits" -> indexer.py -> PostgreSQL events table
```
- `poller.py` fetches all 3 pages of `https://api.github.com/events` at GitHub's poll interval and publishes every event unchanged, keyed by repo.
- `enricher.py` adds features from the event itself and from cached `/users`, `/repos/{repo}/commits/{sha}` and `/repos/{repo}` lookups, skipping lower-priority lookups as the rate limit runs low.
- `location.py` matches the profile location to a city or country (geonamescache, offline); local time comes from its timezone and DAY or NIGHT from the sun's elevation there (`astral`).
- A push is tagged "panic" if its head commit message has a whole-word panic word (fix, bug, hotfix, urgent, revert...), is a revert, or went to a `hotfix/` branch.
- `backend.py` and the React UI still expect the old message shape and the removed `commits` table, so they don't work until they are rebuilt on the `events` table.
- `backend.py` streams Kafka messages to the browser over WebSocket and serves `/stats/leaderboard`, `/stats/panic`, `/stats/hourly` and `/stats/total` from PostgreSQL.

## Layout
```
poller.py              GitHub events -> Kafka "github.raw", unchanged
enricher.py            "github.raw" -> features -> Kafka "midnight-commits"
location.py            profile location -> city/country, local time, day/night
indexer.py             "midnight-commits" -> PostgreSQL events table
backend.py             FastAPI: /ws stream and /stats REST endpoints (port 8000)
schema.sql             events table and indexes (loaded by the Postgres container)
docker-compose.yml     Zookeeper, Kafka (9092), PostgreSQL (5432)
midnight-commit-ui/    React app: globe with sun position, charts, release ticker
Expirements/           early data-collection script and a sample CSV
ARCHITECTURE.md        component and endpoint reference
```

## Run it
Create `.env` in the repo root:
```
GITHUB_TOKEN=your_github_token
KAFKA_BOOTSTRAP_SERVERS=localhost:9092
DB_HOST=localhost
DB_PORT=5432
DB_NAME=midnight_db
DB_USER=admin
DB_PASS=your_db_password
```
`DB_USER`, `DB_PASS` and `DB_NAME` must match the Postgres settings in `docker-compose.yml`.

```bash
docker-compose up -d              # Kafka, Zookeeper, PostgreSQL
uv sync
uv run python poller.py           # terminal 1
uv run python enricher.py         # terminal 2
uv run python indexer.py          # terminal 3
```
