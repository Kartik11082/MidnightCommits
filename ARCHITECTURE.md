# Midnight Commits - Architecture

Component and endpoint reference for the system as it runs today. `ARCHITECTURE_PLAN.md` holds the plan, open issues and the reasoning behind it.

## Data flow

```
GitHub /events ─► poller.py ─► Kafka "github.raw" ─► enricher.py ─► Kafka "midnight-commits" ─┬─► indexer.py ─► events (TimescaleDB)
                                                                                               │                    │
                                                                                               │             activity_hourly
                                                                                               │                    │
                                                                                               └─► api.py ◄─────────┘
                                                                                                    /ws    /stats/*
                                                                                                        │
                                                                                                        ▼
                                                                                                    dashboard/
```

## Containers (`docker-compose.yml`)

| Service | Runs | Reads | Writes |
|---|---|---|---|
| `kafka` | Kafka 7.4 (Confluent image) in KRaft mode, one node | - | - |
| `postgres` | PostgreSQL 17 + TimescaleDB 2.32 | - | - |
| `poller` | `poller.py` | GitHub `/events` (3 pages, at GitHub's poll interval) | `github.raw`, every event unchanged, keyed by repo |
| `enricher` | `enricher.py` | `github.raw` (group `enricher`) | `midnight-commits`, flat enriched events |
| `indexer` | `indexer.py` | `midnight-commits` (group `indexer-group`) | `events` table, `ON CONFLICT DO NOTHING` |
| `api` | `uvicorn api:app` | `midnight-commits` (no group, newest messages only), `events`, `activity_hourly` | WebSocket clients, REST |

All four Python services use one image (`Dockerfile`). They load `.env`, and compose overrides two settings: `KAFKA_BOOTSTRAP_SERVERS=kafka:9092` and `DB_HOST=postgres`. They restart on failure, which also covers starting before Kafka is ready.

### Kafka listeners

| Listener | Inside the container | Advertised as | Used by |
|---|---|---|---|
| `INTERNAL` | `:9092` | `kafka:9092` | containers |
| `HOST` | `:19092` | `127.0.0.1:9092` (published on 127.0.0.1 only) | tools on this machine |
| `CONTROLLER` | `:9093` | - | KRaft coordination |

Kafka has no named volume, so its messages are lost when the container is recreated. History is kept in Postgres.

## Database (`schema.sql`)

`schema.sql` is the only schema definition. The database container runs it once, when the data volume (`timescale_data`) is new. A change to an existing database has to be applied by hand.

- **`events`**: one row per GitHub event. Common fields are columns: time, type, actor, repo, location, local time, day/night and the panic flag. Type-specific fields are in `features` (JSONB). The primary key is `(id, event_time)`. `delay_s` is computed by Postgres as `ingest_time - event_time`.
- **Hypertable**: `events` is stored in 7-day chunks of `event_time`, so queries over recent time only read recent chunks.
- **`activity_hourly`**: a continuous aggregate with one row per hour × event type × bot × country × city × local hour × day/night × after-hours. It holds `events` and `panic` counts.
  - It is grouped by `event_time`, so a late event is counted in the hour it happened.
  - A policy refreshes it every 15 minutes for the window from 30 days ago to 1 hour ago. Only hours that got new rows are recomputed.
  - Real-time aggregation is on (`materialized_only = false`): newer rows are counted from `events` at query time.
  - A late event in an hour that is already summarised is counted at the next refresh, up to 15 minutes later. An event more than 30 days late needs `CALL refresh_continuous_aggregate('activity_hourly', NULL, NULL)`.

## API (`api.py`, port 8000)

| Endpoint | Source | Returns |
|---|---|---|
| `GET /` | - | status, topic, number of open WebSocket clients |
| `WS /ws` | Kafka | every new enriched event, as JSON, to every client |
| `GET /stats/leaderboard` | aggregate | top 5 `{city, count}` |
| `GET /stats/places` | `events` | top 500 places `{city, country_code, lat, lon, count}`; `city` is null for country-only matches |
| `GET /stats/panic` | `events` | panic vs. normal pushes by people: `count`, `avg_subject_length` |
| `GET /stats/local-hours` | aggregate | per local hour 0-23: `count`, `night` |
| `GET /stats/timeline` | aggregate | per UTC hour, type and day/night: `events`, `panic`; `?country=DE` filters |
| `GET /stats/types` | aggregate | per type: `events`, `located`, `night`, `after_hours` |
| `GET /stats/freshness` | `events` | per type: `events`, `median_delay_s`, `p90_delay_s` for events that arrived in the window |
| `GET /stats/total` | both | `total_events`, `unique_cities`, `panic_pushes`, `unique_actors` |

Every `/stats` endpoint takes `?hours=N` (1-2160, default 24). Stats from the aggregate count whole hours of event time. `/stats/freshness` uses arrival time instead.

## Dashboard (`dashboard/`)

A static React app built with Vite; it is not part of Compose. It polls `/stats/*` once a minute for the last 24 hours or 7 days and keeps one `/ws` connection open. It skips repeated event ids, and reconnects after 1 s, doubling up to 30 s. `dashboard/README.md` covers its files. It replaces `midnight-commit-ui/`, which is no longer used.

## On AWS

Live at https://dr1j0koth1jr9.cloudfront.net/, set up by `terraform/`:

- One CloudFront distribution serves the dashboard from a private S3 bucket and forwards `/stats/*` (cached 60 s) and `/ws` to the API.
- One EC2 instance (`t4g.small`) runs the Compose stack with `docker-compose.prod.yml` on top: the API listens on every interface, Kafka and Postgres publish no ports, Kafka's heap is capped at 512 MB and container logs are capped.
- The instance accepts port 8000 from CloudFront only. Shell access is SSM Session Manager, and the two secrets are in SSM Parameter Store.

`terraform/README.md` has the setup and deploy steps.

## Running locally

See the README: create `.env`, run `docker compose up -d --build`, then start the dashboard with `npm run dev` in `dashboard/`.
