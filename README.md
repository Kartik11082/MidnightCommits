# Midnight Commits
A streaming pipeline that pulls live GitHub events, tags each one as day or night at the developer's location, and shows them on a day/night globe.

**Live:** https://dr1j0koth1jr9.cloudfront.net/

**Context:** Personal project · **Stack:** Python, Apache Kafka, PostgreSQL + TimescaleDB, FastAPI (REST + WebSocket), Docker Compose, astral, geonamescache, React, Vite, d3-geo, Terraform, AWS (EC2, S3, CloudFront), uv

## Summary
- GitHub's public events feed shows activity from around the world, but not where or at what local time it happens.
- Turn that feed into a live map of activity, tag each event with local day or night, and keep history for aggregate stats.
- Built a Kafka pipeline. A poller captures every public GitHub event unchanged; an enricher adds rule-based features (location and local time from the actor's profile, commit message and size, repo language) within the API rate limit. Kafka feeds two consumers: a FastAPI WebSocket bridge for the live globe, and an indexer that writes to PostgreSQL with TimescaleDB, where a continuous aggregate keeps hourly counts up to date for the stats served over REST.
- A React dashboard shows a turning globe with the night side shaded, a dot for each active place and pulses for live events, then answers six questions: what time developers work, whether they code after dark, how often a push is a fix, which cities are busiest, what people are doing, and how late GitHub delivers events.

## How it works
```
GitHub /events -> poller.py -> "github.raw" -> enricher.py -> "midnight-commits" -> indexer.py -> TimescaleDB events table
                                                                     |                                  |  -> activity_hourly
                                                                     +-------> api.py (/ws, /stats) <---+
                                                                                        |
                                                                                        v
                                                                                    dashboard/
```
- `poller.py` fetches all 3 pages of `https://api.github.com/events` at GitHub's poll interval and publishes every event unchanged, keyed by repo.
- `enricher.py` adds features from the event itself and from cached `/users`, `/repos/{repo}/commits/{sha}` and `/repos/{repo}` lookups, skipping lower-priority lookups as the rate limit runs low.
- `location.py` matches the profile location to a city or country (geonamescache, offline); local time comes from its timezone and DAY or NIGHT from the sun's elevation there (`astral`).
- A push is tagged "panic" if its head commit message has a whole-word panic word (fix, bug, hotfix, urgent, revert...), is a revert, or went to a `hotfix/` branch.
- `events` is a TimescaleDB hypertable, stored in 7-day chunks of event time. `activity_hourly`, a continuous aggregate, keeps event counts per hour, type, place, local hour and day/night. TimescaleDB refreshes it every 15 minutes, re-checking the last 30 days because pushes arrive about 16 to 18 hours late. Events from the last hour or so are counted straight from `events`. A late event in an older, already-summarised hour is counted at the next refresh, so pushes, branch creations and deletions can lag by up to 15 minutes.
- `api.py` runs one Kafka reader on `midnight-commits` and sends each enriched event, unchanged, to every WebSocket client on `/ws`. It also serves stats over a window of `?hours=N` (default 24), mostly from `activity_hourly`: `/stats/leaderboard` (top cities), `/stats/places` (events per place with coordinates, for the map), `/stats/panic` (panic vs. normal pushes by people), `/stats/local-hours` (events by local hour, with night counts), `/stats/timeline` (events per UTC hour by type and day/night, `?country=DE` to filter), `/stats/types` (event-type mix with night and after-hours counts), `/stats/freshness` (median and 90th-percentile delivery delay per type) and `/stats/total`.
- `dashboard/` reads `/stats/*` once a minute, for the last 24 hours or 7 days, and listens on `/ws`. A live event pulses on the globe only if it happened within the last 15 minutes, so pushes, branch creations and deletions, which usually arrive hours late, rarely do.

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
docker-compose.prod.yml  overrides for the AWS instance
dashboard/             React + Vite dashboard (see dashboard/README.md)
terraform/             AWS setup (see terraform/README.md)
midnight-commit-ui/    old React UI, replaced by dashboard/ and no longer used
Expirements/           early data-collection script and a sample CSV
ARCHITECTURE.md        component and endpoint reference
ARCHITECTURE_PLAN.md   plan, known issues and the reasoning behind them
PRODUCT.md             who the dashboard is for and what it must show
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

Then start the dashboard:
```bash
cd dashboard
npm install
npm run dev                       # http://localhost:5173
```
`http://localhost:5173/?sample` shows it with made-up data, without the pipeline.

To run one script on your machine instead (e.g. while changing it), stop its container first so the two don't both run:
```bash
docker compose stop enricher
uv sync
uv run python enricher.py
```

## Deploy
The live site runs on AWS: CloudFront serves the dashboard from S3 and forwards `/stats/*` and `/ws` to one EC2 instance running the Compose stack. `terraform/README.md` has the setup, server update and dashboard upload steps.
