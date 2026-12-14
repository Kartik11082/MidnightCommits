# Midnight Commits
A streaming pipeline that pulls live GitHub events, tags each one as day or night at the developer's location, and plots them on a 3D globe as they arrive.

**Context:** Personal project · **Stack:** Python, Apache Kafka, PostgreSQL + TimescaleDB, FastAPI (REST + WebSocket), Docker Compose, astral, geonamescache, React, react-globe.gl, Recharts, uv

## Summary
- GitHub's public events feed shows activity from around the world, but not where or at what local time it happens.
- Turn that feed into a live map of activity, tag each event with local day or night, and keep history for aggregate stats.
- Built a Kafka pipeline. A poller captures every public GitHub event unchanged; an enricher adds rule-based features (location and local time from the actor's profile, commit message and size, repo language) within the API rate limit. Kafka feeds two consumers: a FastAPI WebSocket bridge for the live globe, and an indexer that writes to PostgreSQL with TimescaleDB, where a continuous aggregate keeps hourly counts up to date for the stats served over REST.
- A React globe that plots each event as it arrives, colored by type (push, new branch or repo, release tag, deletion), with the sun's current position marked and a live ticker of release tags. The API also serves top cities, "panic" vs. normal pushes, activity by local hour, an hourly timeline, the event-type mix with night and after-hours counts, and how late GitHub delivers each event type.

## How it works
```
GitHub /events -> poller.py -> "github.raw" -> enricher.py -> "midnight-commits" -> indexer.py -> TimescaleDB events table
                                                                     |                                  |  -> activity_hourly
                                                                     +-------> api.py (/ws, /stats) <---+
```
- `poller.py` fetches all 3 pages of `https://api.github.com/events` at GitHub's poll interval and publishes every event unchanged, keyed by repo.
- `enricher.py` adds features from the event itself and from cached `/users`, `/repos/{repo}/commits/{sha}` and `/repos/{repo}` lookups, skipping lower-priority lookups as the rate limit runs low.
- `location.py` matches the profile location to a city or country (geonamescache, offline); local time comes from its timezone and DAY or NIGHT from the sun's elevation there (`astral`).
- A push is tagged "panic" if its head commit message has a whole-word panic word (fix, bug, hotfix, urgent, revert...), is a revert, or went to a `hotfix/` branch.
- `events` is a TimescaleDB hypertable, stored in 7-day chunks of event time. `activity_hourly`, a continuous aggregate, keeps event counts per hour, type, place, local hour and day/night. TimescaleDB refreshes it every 15 minutes, re-checking the last 30 days because pushes arrive about 18 hours late. Events from the last hour or so are counted straight from `events`. A late event in an older, already-summarised hour is counted at the next refresh, so pushes, branch creations and deletions can lag by up to 15 minutes.
- `api.py` runs one Kafka reader on `midnight-commits` and sends each enriched event, unchanged, to every WebSocket client on `/ws`. It also serves stats over a window of `?hours=N` (default 24), mostly from `activity_hourly`: `/stats/leaderboard` (top cities), `/stats/places` (events per place with coordinates, for the map), `/stats/panic` (panic vs. normal pushes by people), `/stats/local-hours` (events by local hour, with night counts), `/stats/timeline` (events per UTC hour by type and day/night, `?country=DE` to filter), `/stats/types` (event-type mix with night and after-hours counts), `/stats/freshness` (median and 90th-percentile delivery delay per type) and `/stats/total`.
- The React UI still expects the old message shape (`type`, `ref_type`, `description`, `lat`, `lon`), so it doesn't show the new events until it is rebuilt.

## Layout
```
poller.py              GitHub events -> Kafka "github.raw", unchanged
enricher.py            "github.raw" -> features -> Kafka "midnight-commits"
location.py            profile location -> city/country, local time, day/night
indexer.py             "midnight-commits" -> events table
api.py                 FastAPI: /ws live stream and /stats REST endpoints (port 8000)
schema.sql             events hypertable, activity_hourly aggregate and its refresh policy (run when the database volume is new)
docker-compose.yml     Kafka in KRaft mode (127.0.0.1:9092), TimescaleDB (5432), poller, enricher, indexer, api (127.0.0.1:8000)
Dockerfile             one image for the poller, enricher, indexer and api containers
midnight-commit-ui/    React app: globe with sun position, charts, release ticker
Expirements/           early data-collection script and a sample CSV
ARCHITECTURE.md        component and endpoint reference
```

## Run it
Create `.env` in the repo root:
```
GITHUB_TOKEN=your_github_token
KAFKA_BOOTSTRAP_SERVERS=127.0.0.1:9092
DB_HOST=localhost
DB_PORT=5432
DB_NAME=midnight_db
DB_USER=admin
DB_PASS=your_db_password
```
`DB_USER`, `DB_PASS` and `DB_NAME` must match the Postgres settings in `docker-compose.yml`.
The containers read the same `.env`, but `docker-compose.yml` points them at `kafka:9092` and `postgres` instead.

```bash
docker compose up -d --build      # Kafka, TimescaleDB, poller, enricher, indexer, api
docker compose logs -f poller enricher indexer api
curl http://127.0.0.1:8000/stats/total
```

To run one script on your machine instead (e.g. while changing it), stop its container first so the two don't both run:
```bash
docker compose stop enricher
uv sync
uv run python enricher.py
```
