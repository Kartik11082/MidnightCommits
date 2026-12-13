# Midnight Commits
A streaming pipeline that pulls live GitHub events, tags each one as day or night at the developer's location, and plots them on a 3D globe as they arrive.

**Context:** Personal project · **Stack:** Python, Apache Kafka, PostgreSQL, FastAPI (REST + WebSocket), Docker Compose, astral, geonamescache, React, react-globe.gl, Recharts, uv

## Summary
- GitHub's public events feed shows activity from around the world, but not where or at what local time it happens.
- Turn that feed into a live map of activity, tag each event with local day or night, and keep history for aggregate stats.
- Built a Kafka pipeline. A producer polls the GitHub events API, looks up each user's profile location, matches it to a city, and computes sunrise and sunset for that point. Kafka feeds two consumers: a FastAPI WebSocket bridge for the live globe, and an indexer that writes to PostgreSQL for SQL aggregations served over REST.
- A React globe that plots each event as it arrives, colored by type (push, new branch or repo, release tag, deletion), with the sun's current position marked and a live ticker of release tags. The backend also serves top cities, "panic" vs. normal commits, commits by hour and totals from PostgreSQL.

## How it works
```
GitHub /events -> producer.py -> Kafka topic "midnight-commits" -> backend.py /ws -> React globe
                                                                -> indexer.py -> PostgreSQL -> backend.py /stats/*
```
- `producer.py` polls `https://api.github.com/events` every 5 seconds and drops stale events. It handles PushEvent, CreateEvent and DeleteEvent.
- Location comes from the actor's GitHub profile and is matched against the geonamescache city list for coordinates. `astral` gives sunrise and sunset at that point, which sets DAY or NIGHT.
- A push is tagged "panic" if its first commit message contains words such as fix, bug, hotfix, urgent or revert. Deletions are also tagged.
- `backend.py` streams Kafka messages to the browser over WebSocket and serves `/stats/leaderboard`, `/stats/panic`, `/stats/hourly` and `/stats/total` from PostgreSQL.

## Layout
```
producer.py            GitHub events -> geocode -> day/night -> Kafka
indexer.py             Kafka -> PostgreSQL
backend.py             FastAPI: /ws stream and /stats REST endpoints (port 8000)
schema.sql             commits table and indexes (loaded by the Postgres container)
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
uv run python producer.py         # terminal 1
uv run python indexer.py          # terminal 2
uv run python backend.py          # terminal 3, http://localhost:8000
cd midnight-commit-ui && npm install && npm start   # terminal 4, http://localhost:3000
```
