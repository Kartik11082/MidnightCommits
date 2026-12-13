# Midnight Commits - Target Architecture Plan

Status: **plan only, not implemented.** `ARCHITECTURE.md` describes the system as it runs today.

## Goals and constraints

- Keep the architecture simple: few services, easy to explain.
- Keep Kafka (learning and showing data engineering patterns).
- Run locally with Docker Compose now, host on AWS later.
- Cheap enough to leave running.

Kafka is more than this data volume needs (a few events per second; Postgres alone with `LISTEN/NOTIFY` could serve it). It stays because it decouples ingest from consumers and its retained log allows replay.

## Known issues in the current system

These come first, before any architecture change.

| # | Issue | Effect |
|---|---|---|
| 1 | `schema.sql` and `indexer.py` define different `commits` tables. Docker creates the `schema.sql` one first (integer `id`, no `event_type` / `ref_type` / `description`), so the indexer's `CREATE TABLE IF NOT EXISTS` does nothing. | Every insert fails (`column "event_type" does not exist`); GitHub event IDs also overflow `integer`. No history is stored and `/stats/*` returns empty data. |
| 2 | GitHub's public `/events` feed delivers `PushEvent`, `CreateEvent` and `DeleteEvent` about 17 hours late (median), other types about 5 minutes. | `STALE_EVENT_THRESHOLD = 10000` drops almost every event. |
| 3 | `PushEvent` payloads no longer include `commits` (GitHub change, rollout planned Oct 2025). | Panic tag only fires for deletes; `message_length` is always 0. |
| 4 | UI charts use hard-coded, randomly incremented data. `App.js` never calls `/stats/*`; `Dashboard.js` is not imported; `socket.io-client` is unused. | Only the globe and release ticker show real data. |
| 5 | One `/users/{name}` call per event, no cache. | Can exhaust the 5,000/hour token limit in under 15 minutes. |
| 6 | Each browser tab creates its own Kafka consumer in `/ws`. | Broker load grows with viewers. |

## Target design

Kafka plus Postgres (TimescaleDB) on one machine, raw events archived to S3.

```
┌──────────────────────────── EC2 (Docker Compose) ─────────────────────────────┐
│                                                                                │
│  producer.py ──┬──► topic: github.raw ──────────────────► archiver (hourly) ───┼──► S3 ──► Athena
│                │                                                                │
│                └──► topic: midnight-commits (enriched) ─┬─► indexer.py ──► TimescaleDB
│                                                         │                      │      │
│                                                         └─► api.py ◄───────────┼──────┘
│                                                              │ /ws  /stats      │
└──────────────────────────────────────────────────────────────┼─────────────────┘
                                                               ▼
                                          React build on S3 + CloudFront (browser)
```

| Piece | Job | Reads from | Writes to |
|---|---|---|---|
| `producer.py` | Fetch, enrich, publish | GitHub API | 2 Kafka topics |
| Kafka (KRaft mode, 1 node, no ZooKeeper) | Durable shared log | - | - |
| `indexer.py` | Save enriched events | `midnight-commits` | TimescaleDB |
| `api.py` | Live stream and stats | `midnight-commits`, TimescaleDB | Browsers |
| `archiver` | Hourly batch job, not a long-running service | `github.raw` | S3 |
| TimescaleDB | Recent history plus continuous aggregates | - | - |
| S3 + Athena | Permanent raw archive, SQL with no server | - | - |

### Changes compared with today

| Today | Target |
|---|---|
| Zookeeper + Kafka | Kafka in KRaft mode (one container) |
| Postgres | Postgres with the TimescaleDB image (same container count) |
| Producer publishes enriched events only | Producer also publishes the unchanged event to `github.raw` |
| No location cache | User → location cache (dict or small table) |
| One Kafka consumer per WebSocket | One consumer in `api.py`, broadcast to all clients |
| `GROUP BY` over the full table per request | Continuous aggregates (pre-computed, updated in background) |
| Stale events dropped at 10,000 s | Accept late events (e.g. up to 2 days); aggregate by event time |
| Two schema definitions | One migration file as the single source |
| 7 things to run | 5 long-running containers + hourly archiver |

## Key ideas

- **The log is the source of truth.** Kafka (short term) and S3 (long term) hold the raw facts. Database tables and the UI buffer are views that can be rebuilt.
- **Two topics, two purposes.** `github.raw` = unchanged facts from GitHub. `midnight-commits` = our interpretation (geocoding, day/night, panic). Interpretation can have bugs; keeping raw data allows re-processing.
- **Event time vs ingest time.** Every message carries `event_time` (when it happened) and `ingest_time` (when we saw it). The difference is *freshness* and should be shown on the dashboard.
- **Hot path vs cold path.** Kafka → TimescaleDB is fast, recent, keeps ~30 days. S3 → Athena is slow, permanent, very cheap.
- **Idempotent writes.** GitHub's event `id` is the primary key; `ON CONFLICT (id) DO NOTHING` drops repeats from overlapping polls.

## Worked example

- **Event A:** `octo-dev` in Berlin pushes at 02:10 UTC, message "hotfix: null pointer in login".
- **Event B:** `sakura-k` in Tokyo creates tag `v2.0` at 19:05 UTC.

Because of GitHub's delay, both appear in the API at about 19:10 UTC.

### 1. Producer publishes each event twice (19:10:05)

Raw, unchanged, keyed by user:

```
topic: github.raw   key: "octo-dev"
{"id":"52819374651","type":"PushEvent","actor":{"login":"octo-dev"},
 "repo":{"name":"octo-dev/api"},"payload":{...},"created_at":"2026-12-13T02:10:00Z"}
```

Enriched (location from cache, Berlin 52.52 / 13.40, sun calculation gives NIGHT, "hotfix" gives panic):

```
topic: midnight-commits   key: "octo-dev"
{"id":"52819374651","user":"octo-dev","city":"Berlin","lat":52.52,"lon":13.40,
 "status":"NIGHT","is_panic":true,"type":"PushEvent",
 "event_time":"2026-12-13T02:10:00Z","ingest_time":"2026-12-13T19:10:05Z"}
```

Event B: Tokyo, `"status":"NIGHT"` (04:05 local), `"type":"CreateEvent"`, `"ref_type":"tag"`.

Note: since `PushEvent` no longer includes commits, the panic check needs one extra call (`GET /repos/{repo}/commits/{head}`) per push.

### 2. Kafka stores them

```
midnight-commits
  partition 0: ... [1041] sakura-k
  partition 1: ... [1042] octo-dev      ← offset = position in the partition
```

Each consumer group has its own saved position:

| Consumer group | Position | Meaning |
|---|---|---|
| `indexer-group` | 1041 | Event A is next |
| `api-live` | end of log | Only new messages |
| `archiver` (on `github.raw`) | where its last hourly run stopped | Batch reader |

Retention (e.g. 7 days) keeps messages whether or not anyone has read them.

### 3a. Live path (about 10 ms later)

`api.py` runs one consumer and sends each message to every connected browser. Event A appears as a panic point over Berlin; Event B as a large white point over Tokyo and in the release ticker. The UI can label late events, e.g. "seen 19:10, happened 02:10".

### 3b. History path (a few ms later)

`indexer.py` inserts with `ON CONFLICT (id) DO NOTHING`. A continuous aggregate maintains the stats:

```sql
CREATE MATERIALIZED VIEW activity_hourly WITH (timescaledb.continuous) AS
SELECT time_bucket('1 hour', event_time) AS bucket, city, status,
       count(*) AS events, count(*) FILTER (WHERE is_panic) AS panic
FROM commits GROUP BY bucket, city, status;
```

Event A lands in the 02:00-03:00 Berlin NIGHT bucket even though it arrived 17 hours late, because the view groups by `event_time` and its refresh policy re-checks the last 3 days.

```
GET /stats/hourly?city=Berlin
→ [{"bucket":"2026-12-13T02:00Z","status":"NIGHT","events":14,"panic":3}, ...]
```

### 4. Cold path (20:00)

The hourly `archiver` reads new messages on `github.raw`, writes one compressed file, uploads it, and only then saves its position:

```
s3://midnight-commits-raw/github_events/dt=2026-12-13/hour=19/part-000.json.gz
```

Files are partitioned by **ingest** time (append-only, never rewritten); queries filter by **event** time. Athena reads only the `dt=` folders in the query's range:

```sql
SELECT city_from_profile, count(*) AS night_pushes
FROM github_events
WHERE dt BETWEEN '2026-10-01' AND '2026-12-31' AND type = 'PushEvent'
GROUP BY 1 ORDER BY 2 DESC LIMIT 10;
```

## Failure handling

| Scenario | What happens | Why it's safe |
|---|---|---|
| Indexer down for 2 hours | Messages wait in Kafka; on restart it continues from its saved offset. | Retention plus saved position. |
| API restarts | Browsers reconnect after 3 s and get new messages. | Live view only needs new data. |
| Same event fetched twice | Kafka has 2 copies; Postgres keeps 1; UI dedupes by `id`. | Dedup at cheap, reliable points. |
| Geocoding bug found | Fix code, re-enrich from `github.raw` (7 days) or S3 (all), rebuild table. | Raw facts never overwritten. |
| Archiver fails mid-upload | Position not saved, so next run re-reads the same batch. | Save position only after upload; at worst a duplicate batch (Athena can dedupe on `id`). |
| EC2 machine lost | Live data and recent history gone until rebuilt; S3 archive untouched; reload DB from it. | S3 is the long-term backup. |

## AWS deployment

```
Route 53 (domain)
   ├── app.example.com ──► CloudFront ──► S3 bucket (React build)
   └── api.example.com ──► EC2 t4g.small, Elastic IP, Security Group: only 443 open
                              └── docker compose:
                                    caddy (HTTPS on 443, forwards /ws and /stats)
                                    kafka, timescaledb   ← never exposed to the internet
                                    producer, indexer, api
                                    archiver (cron) ──► S3 bucket (raw archive) ──► Athena
   Secrets: GITHUB_TOKEN, DB password in SSM Parameter Store
   Permissions: EC2 role may write only to the raw-archive bucket
```

Caddy is needed because a page served over HTTPS can only open `wss://` connections, so the API needs a TLS certificate (Caddy gets one from Let's Encrypt automatically).

### Prepare now so the move is painless

1. **Two Kafka listeners:** internal `kafka:9092` for containers, external `127.0.0.1:9092` for host tools. Today there is only the external one.
2. **No hard-coded URLs in the UI:** read the API and WebSocket URLs from `REACT_APP_API_URL` instead of `http://localhost:8000`.
3. **Every process in a container:** add producer, indexer and API to `docker-compose.yml`; deploy = `git pull` + `docker compose up -d`.
4. **Secrets out of `.env` in production:** SSM Parameter Store.
5. **One schema source:** a single migration file (fixes issue 1).

## Alternatives considered

| | A. Kafka on one EC2 (chosen) | B. Managed (MSK + RDS + ECS) | C. AWS-native (Kinesis + Lambda + Firehose + Athena) |
|---|---|---|---|
| You operate | Kafka and Postgres on one box | Nothing at infra level | Nothing |
| Rough cost* | ~$15-35/month | $100s/month (MSK Serverless ~$0.75/hour alone) | ~$15-40/month |
| Learning value | Real Kafka: topics, offsets, groups, listeners | Managed AWS story | AWS data lake (Parquet, Athena, Glue) |
| Simplicity | Best | Many moving parts | Many small managed pieces |

\*Approximate, from memory; check current AWS pricing. Option B becomes affordable if run only for demos and torn down afterwards. Moving only Postgres to RDS later is a small config change because settings come from environment variables.

## Suggested order of work

| Stage | Change | Learn |
|---|---|---|
| 1. Correctness | Fix schema mismatch; accept late events; cache user locations; fetch commit message for panic tag; wire charts to `/stats/*`. | Making the existing pipeline honest |
| 2. Simplify infra | Kafka in KRaft mode; two listeners; all processes in Compose; one shared WebSocket consumer; UI URLs from env. | Kafka listeners, containerized deploys |
| 3. History | TimescaleDB image, `event_time` / `ingest_time` columns, continuous aggregates, freshness on dashboard. | Event time, materialized views |
| 4. Raw + archive | `github.raw` topic; hourly archiver to S3; Athena table. | Replay, hot/cold split, data lake basics |
| 5. AWS | EC2 + Caddy + S3/CloudFront + SSM. | Deployment, security groups, IAM |

## Open questions

- Run 24/7, or only for demos? (Demo-only makes option B affordable.)
- Main goal: learning Kafka itself, or AWS data services experience? (Kafka points to A; AWS data services point to C, or A plus the S3/Athena path.)
