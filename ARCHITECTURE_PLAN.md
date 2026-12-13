# Midnight Commits - Target Architecture Plan

Status: **Stages 1-5 implemented**; Stage 6 (AWS) is not started. `ARCHITECTURE.md` describes the system as it runs today.

## Goals and constraints

- Keep the architecture simple: few services, easy to explain.
- Keep Kafka (learning and showing data engineering patterns).
- Run locally with Docker Compose now, host on AWS later.
- Cheap enough to leave running.
- **Scope: backend and analysis only.** Capture every public GitHub event and enrich it with fields a dashboard can chart. The frontend is out of scope for now.
- **Enrichment stays simple:** rules and lookups only (Tier 1). No LLM, no ML models, no stateful scoring.

Kafka is more than this data volume needs (a few events per second; Postgres alone with `LISTEN/NOTIFY` could serve it). It stays because it decouples ingest from consumers and its retained log allows replay.

## Known issues in the current system

| # | Issue | Effect | Status |
|---|---|---|---|
| 1 | `schema.sql` and `indexer.py` define different `commits` tables. Docker creates the `schema.sql` one first (integer `id`, no `event_type` / `ref_type` / `description`), so the indexer's `CREATE TABLE IF NOT EXISTS` does nothing. | Every insert fails (`column "event_type" does not exist`); GitHub event IDs also overflow `integer`. No history is stored and `/stats/*` returns empty data. | Fixed (`5e9ea88`); `schema.sql` is now the only schema definition. |
| 2 | GitHub's public `/events` feed delivers `PushEvent`, `CreateEvent` and `DeleteEvent` about 18 hours late (median), other types about 6 minutes. | `STALE_EVENT_THRESHOLD = 10000` drops almost every event. | Fixed: threshold is 2 days. |
| 3 | `PushEvent` payloads no longer include `commits` (GitHub change, rollout planned Oct 2025). | Panic tag only fires for deletes; `message_length` is always 0. | Fixed: head commit fetched per push. |
| 4 | UI charts use hard-coded, randomly incremented data. `App.js` never calls `/stats/*`; `Dashboard.js` is not imported; `socket.io-client` is unused. | Only the globe and release ticker show real data. | Open, frontend (out of scope). |
| 5 | One `/users/{name}` call per event, no cache; `/events` polled every 5 s. | Can exhaust the 5,000/hour token limit in under 15 minutes. | Fixed: user cache, 60 s `X-Poll-Interval`, ETag. |
| 6 | Each browser tab creates its own Kafka consumer in `/ws`. | Broker load grows with viewers. | Fixed: `api.py` runs one shared reader for all clients. |
| 7 | Only `PushEvent`, `CreateEvent` and `DeleteEvent` are kept, and any event without a matched location is dropped before Kafka. | About two-thirds of the feed is never captured; dropped events can't be recovered. | Fixed (Stage 2): every event is captured; location is `null` when unknown. |
| 8 | Panic keywords match substrings (`fix` matches "prefix", `bug` matches "debug"). | False panic tags. | Fixed (Stage 3): whole-word matching. |

### Feed facts (sample of 297 events, 2026-12-13)

| Fact | Value |
|---|---|
| Event types seen | 13. Push 27%, PullRequest 21%, Issues + IssueComment 28%, reviews 7%, Create/Delete 7%, other (Watch, Release, Fork, Member, Public) 10% |
| Delay | Push / Create / Delete ~18 h; all other types ~6 min |
| Bot actors (`[bot]` suffix) | 24% |
| `pull_request` object in `PullRequestEvent` | Trimmed to `base`, `head`, `id`, `number`, `url` (no title or size) |
| Poll limits | Up to 100 events per page; `X-Poll-Interval` 60 s |

## Target design

Kafka plus Postgres (TimescaleDB) on one machine. Capture and enrichment are separate processes.

```
                                       EC2 (Docker Compose)
 ──────────────────────────────────────────────────────────────────────────────────────────────────────
  poller.py ──► topic: github.raw ──► enricher.py ──► topic: midnight-commits ──┬──► indexer.py ──► TimescaleDB
               (every event type,     (Tier 1         (enriched events,         │                      │
                unchanged, 7 days)     features)       all types)               └──► api.py ◄──────────┘
                                                                                       │ /ws  /stats
 ──────────────────────────────────────────────────────────────────────────────────────┼──────────────
                                                                                       ▼
                                                                                 clients (frontend later)
```

| Piece | Job | Reads from | Writes to |
|---|---|---|---|
| `poller.py` | Fetch every event, publish it unchanged. No API lookups, no filtering. | GitHub `/events` | `github.raw` |
| Kafka (KRaft mode, 1 node, no ZooKeeper) | Durable shared log | - | - |
| `enricher.py` | Tier 1 features; cached user / commit / repo lookups within the rate-limit budget | `github.raw` | `midnight-commits` |
| `indexer.py` | Save enriched events | `midnight-commits` | TimescaleDB `events` table |
| `api.py` | Live stream and stats | `midnight-commits`, TimescaleDB | Clients |
| TimescaleDB | Recent history plus continuous aggregates | - | - |

### Changes compared with today

| Today | Target |
|---|---|
| Zookeeper + Kafka | Kafka in KRaft mode (one container) |
| Postgres | Postgres with the TimescaleDB image (same container count) |
| `producer.py` fetches, filters and enriches before Kafka | `poller.py` publishes every event unchanged to `github.raw`; `enricher.py` adds features |
| Only Push / Create / Delete; events without a location dropped | Every event type kept; missing location stored as `null` |
| `commits` table, push-shaped | `events` table: common columns plus a `features jsonb` column for type-specific fields |
| One Kafka consumer per WebSocket | One consumer in `api.py`, broadcast to all clients |
| `GROUP BY` over the full table per request | Continuous aggregates (pre-computed, updated in background) |
| Two schema definitions | One migration file as the single source |
| 7 things to run | 6 long-running containers |

## Key ideas

- **The log is the source of truth.** Kafka's `github.raw` topic holds the raw facts for its retention period (e.g. 7 days). Database tables and the UI buffer are views that can be rebuilt from it within that window.
- **Two topics, two purposes.** `github.raw` = unchanged facts from GitHub. `midnight-commits` = our interpretation (location, local time, panic, commit type). Interpretation can have bugs; keeping raw data allows re-processing.
- **Capture never waits on enrichment.** The poller makes one API call per minute and nothing else, so slow or skipped lookups never cost an event.
- **Enrichment is best effort; capture is not.** Every event is stored. A lookup the budget can't afford leaves its fields `null` instead of dropping the event.
- **Deterministic, versioned enrichment.** Every feature is a rule or a lookup, so replaying the same event gives the same result. Each enriched event carries `enrichment_version`.
- **Event time vs ingest time.** Every message carries `event_time` (when it happened) and `ingest_time` (when we saw it). The difference is *freshness* and should be shown on the dashboard.
- **Idempotent writes.** GitHub's event `id` is the primary key; `ON CONFLICT (id) DO NOTHING` drops repeats from overlapping polls.

## Enrichment (Tier 1)

Rules and cached lookups only. Most fields come from the event itself or from API responses the pipeline already fetches.

### Features by source

**1. From the event itself (no API call)**

| Field | Rule | Applies to |
|---|---|---|
| `event_time`, `ingest_time`, `delay_s` | `created_at`; time seen; difference | all |
| `event_type`, `action` | `type`, `payload.action` (e.g. `opened`, `merged`, `closed`, `started`) | all |
| `actor`, `repo`, `org`, `has_org` | top-level fields | all |
| `is_bot` | login ends in `[bot]` (confirmed by user `type == "Bot"` when the user is looked up) | all |
| `branch`, `branch_prefix` | `ref` without `refs/heads/`; text before the first `/` (`hotfix`, `feature`, `dependabot`…) | Push, Create, Delete |
| `pushed_to_default_branch` | branch equals the repo's `default_branch` (needs repo lookup; else `main` / `master`) | Push |
| `pr_number`, `pr_merged` | `number`; `action == "merged"` | PullRequest |
| `issue_labels`, `is_bug_label`, `issue_state`, `comment_count`, `reaction_count` | issue object | Issues, IssueComment |
| `time_open_h` | `closed_at - created_at` | Issues (closed) |
| `review_state` | `approved` / `changes_requested` / `commented` | PullRequestReview |
| `release_tag`, `semver_major/minor/patch`, `is_prerelease`, `is_draft`, `asset_count` | release object; semver parsed from `tag_name` | Release |
| `ref_type` | `branch` / `tag` / `repository` | Create, Delete |

**2. From commit message text (rules)**

| Field | Rule |
|---|---|
| `commit_type` | [Conventional Commits](https://www.conventionalcommits.org/) prefix: `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `ci`, `build`, `perf`, `style`, `revert`; else `other` |
| `is_breaking` | `!` after the type, or a `BREAKING CHANGE:` footer |
| `is_merge`, `is_revert`, `is_wip` | "Merge pull request…" / commit has 2+ parents; "Revert …"; `wip` as a whole word |
| `issue_refs`, `co_author_count` | `#123` references; `Co-authored-by:` trailers |
| `subject_length`, `body_length` | first line; the rest |
| `is_panic` | whole-word match on `fix|bug|hotfix|urgent|critical|broken|oops|revert`, or `is_revert`, or `branch_prefix == "hotfix"` |

**3. From `/repos/{repo}/commits/{sha}` (already fetched for pushes)**

| Field | Rule |
|---|---|
| `additions`, `deletions`, `files_changed`, `size_bucket` | `stats`, `files`; S < 10 lines, M < 100, L < 1000, else XL |
| `touches_tests`, `docs_only`, `deps_bump`, `ci_change` | file paths: `test`/`spec`; only `.md`/`docs/`; lockfiles and manifests; `.github/workflows/` |
| `file_languages` | file extensions mapped to languages |
| `is_signed` | `commit.verification.verified` |

**4. From `/users/{login}` (already fetched, cached per user)**

| Field | Rule |
|---|---|
| `location_raw` | profile `location` |
| `account_age_days`, `is_newcomer` | from `created_at`; newcomer < 90 days |
| `followers`, `public_repos`, `has_company` | profile fields |

**5. From `/repos/{repo}` (new call, cached per repo)**

| Field | Rule |
|---|---|
| `repo_language`, `repo_topics`, `repo_license` | repo fields |
| `repo_stars`, `repo_forks`, `repo_is_fork`, `repo_age_days`, `default_branch` | repo fields |

**6. Location and local time (local data, no API call)**

| Field | Rule |
|---|---|
| `city`, `country_code`, `lat`, `lon`, `timezone` | Match `location_raw` against geonamescache cities: whole words only, also `alternatenames`, ties broken by population, trailing country name honoured. Country-only text falls back to the country. |
| `location_confidence` | `city` / `country` / `none` |
| `local_hour`, `local_weekday`, `is_weekend`, `is_after_hours` | `event_time` converted with `zoneinfo` and the city's `timezone`; after-hours = outside 09:00-18:00 local |
| `day_night` | sunrise / sunset at `lat`, `lon` (existing `astral` code) |

**7. Bookkeeping**

| Field | Meaning |
|---|---|
| `enrichment_version` | Bumped whenever a rule changes; tells old rows from new after a replay |
| `source` | `api` |
| `lookups_skipped` | Which lookups the budget skipped (`user`, `commit`, `repo`) |

### API budget

The token allows 5,000 calls per hour. At up to 100 events per poll, enrichment can want more than that, so the enricher spends calls in priority order and stops before the limit:

| Call | When | Priority |
|---|---|---|
| `/events` (poller) | once a minute (~60/h) | always |
| `/users/{login}` | first time a human actor is seen (cached) | 1 |
| `/repos/{repo}/commits/{sha}` | each human push | 2 |
| `/repos/{repo}` | first time a repo is seen (cached) | 3 |

- Bots are never looked up.
- The enricher reads `X-RateLimit-Remaining` from each response and skips lookups (fields `null`, `lookups_skipped` set) while it is below a reserve, e.g. 300.
- Cache hit rates rise as the process runs, so the skip rate should fall over time.

### Not in scope

LLM labels, ML classifiers, stateful stream features (panic score from push timing, sessions, trending repos) and external geocoders.

## Worked example

- **Event A:** `octo-dev` in Berlin pushes at 02:10 UTC, message "hotfix: null pointer in login".
- **Event B:** `sakura-k` in Tokyo opens a pull request at 19:04 UTC.

Because of GitHub's delays, both appear in the API at about 19:10 UTC: Event A about 17 hours late, Event B about 6 minutes late.

### 1. Poller publishes each event unchanged (19:10:05)

Raw, keyed by repo:

```
topic: github.raw   key: "octo-dev/api"
{"id":"52819374651","type":"PushEvent","actor":{"login":"octo-dev"},
 "repo":{"name":"octo-dev/api"},"payload":{"ref":"refs/heads/main","head":"9f3c…",...},
 "created_at":"2026-12-13T02:10:00Z"}
```

### 2. Enricher adds Tier 1 features (19:10:06)

User cached (Berlin, account 6 years old), one commit call (2 files, 8 lines), repo cached (Go, default branch `main`):

```
topic: midnight-commits   key: "octo-dev/api"
{"id":"52819374651","event_type":"PushEvent","actor":"octo-dev","repo":"octo-dev/api","is_bot":false,
 "city":"Berlin","country_code":"DE","location_confidence":"city","local_hour":3,"local_weekday":"Sun",
 "day_night":"NIGHT","is_after_hours":true,
 "commit_type":"other","is_panic":true,"branch":"main","pushed_to_default_branch":true,
 "files_changed":2,"size_bucket":"S","touches_tests":false,"repo_language":"Go",
 "event_time":"2026-12-13T02:10:00Z","ingest_time":"2026-12-13T19:10:05Z","delay_s":61205,
 "enrichment_version":1,"lookups_skipped":[]}
```

Event B: `"event_type":"PullRequestEvent"`, `"action":"opened"`, Tokyo, `"local_hour":4`, `"day_night":"NIGHT"`, `"delay_s":365`. No commit call (not a push).

### 3. Kafka stores them

```
midnight-commits
  partition 0: ... [1041] sakura-k/app
  partition 1: ... [1042] octo-dev/api      ← offset = position in the partition
```

Each consumer group has its own saved position:

| Consumer group | Topic | Position | Meaning |
|---|---|---|---|
| `enricher` | `github.raw` | where it last stopped | Works through raw events at the pace the budget allows |
| `indexer-group` | `midnight-commits` | 1041 | Event A is next |
| `api-live` | `midnight-commits` | end of log | Only new messages |

Retention (e.g. 7 days) keeps messages whether or not anyone has read them.

### 4a. Live path (about 10 ms later)

`api.py` runs one consumer and sends each message to every connected client. Clients can label late events, e.g. "seen 19:10, happened 02:10".

### 4b. History path (a few ms later)

`indexer.py` inserts into `events` with `ON CONFLICT (id) DO NOTHING`. A continuous aggregate maintains the stats:

```sql
CREATE MATERIALIZED VIEW activity_hourly WITH (timescaledb.continuous) AS
SELECT time_bucket('1 hour', event_time) AS bucket, event_type, country_code, day_night,
       count(*) AS events, count(*) FILTER (WHERE is_panic) AS panic
FROM events GROUP BY bucket, event_type, country_code, day_night;
```

Event A lands in the 02:00-03:00 DE NIGHT bucket even though it arrived 17 hours late, because the view groups by `event_time` and its refresh policy re-checks the last 3 days.

```
GET /stats/hourly?country=DE
→ [{"bucket":"2026-12-13T02:00Z","event_type":"PushEvent","day_night":"NIGHT","events":14,"panic":3}, ...]
```

## Failure handling

| Scenario | What happens | Why it's safe |
|---|---|---|
| Indexer down for 2 hours | Messages wait in Kafka; on restart it continues from its saved offset. | Retention plus saved position. |
| Enricher down or slow | Raw events wait in `github.raw`; the poller keeps capturing. | Capture and enrichment are separate. |
| Rate limit nearly used up | Enricher skips lookups and stores `null` fields with `lookups_skipped` set. | Events are never dropped for budget. |
| API restarts | Clients reconnect after 3 s and get new messages. | Live view only needs new data. |
| Same event fetched twice | Kafka has 2 copies; Postgres keeps 1; clients dedupe by `id`. | Dedup at cheap, reliable points. |
| Enrichment rule bug found | Fix code, bump `enrichment_version`, reset the `enricher` group's offset on `github.raw`, re-enrich the last 7 days. | Raw facts never overwritten; older rows keep the old enrichment. |
| EC2 machine lost | Kafka log and database history are gone; collection restarts from empty. | Not covered: there is no off-machine copy. EBS snapshots of the data volume are the simple fix if history matters. |

## AWS deployment

```
Route 53 (domain)
   ├── app.example.com ──► CloudFront ──► S3 bucket (React build, when the frontend is in scope)
   └── api.example.com ──► EC2 t4g.small, Elastic IP, Security Group: only 443 open
                              └── docker compose:
                                    caddy (HTTPS on 443, forwards /ws and /stats)
                                    kafka, timescaledb   ← never exposed to the internet
                                    poller, enricher, indexer, api
   Secrets: GITHUB_TOKEN, DB password in SSM Parameter Store
   Permissions: EC2 role may only read its SSM parameters
```

Caddy is needed because a page served over HTTPS can only open `wss://` connections, so the API needs a TLS certificate (Caddy gets one from Let's Encrypt automatically).

### Prepare now so the move is painless

1. **Two Kafka listeners:** internal `kafka:9092` for containers, external `127.0.0.1:9092` for host tools. Today there is only the external one.
2. **No hard-coded URLs in the UI** (frontend, later): read the API and WebSocket URLs from `REACT_APP_API_URL` instead of `http://localhost:8000`.
3. **Every process in a container:** add poller, enricher, indexer and API to `docker-compose.yml`; deploy = `git pull` + `docker compose up -d`.
4. **Secrets out of `.env` in production:** SSM Parameter Store.
5. **One schema source:** a single migration file (finishes issue 1).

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
| 1. Correctness | ~~Fix schema mismatch; accept late events; cache user locations; fetch commit message for panic tag.~~ Done in `5e9ea88`; the duplicate `CREATE TABLE` is gone too. | Making the existing pipeline honest |
| 2. Capture everything | `poller.py` publishes every event type unchanged to `github.raw` (`per_page=100`); no lookups in the poller. Done. | Raw topic, decoupling |
| 3. Tier 1 enricher | `enricher.py` reads `github.raw`, adds the features above within the API budget, publishes to `midnight-commits`; `events` table replaces `commits`. Done. | Feature engineering, rate-limit budgeting, replay by resetting offsets |
| 4. Simplify infra | Kafka in KRaft mode; two listeners; all processes in Compose; one shared WebSocket consumer. Done. | Kafka listeners, containerized deploys |
| 5. History | TimescaleDB image, continuous aggregates, `/stats/*` endpoints for the new fields, freshness metric. Done: PostgreSQL 17 + TimescaleDB 2.32, `activity_hourly` aggregate, `/stats/timeline`, `/stats/types`, `/stats/freshness`. | Event time, materialized views |
| 6. AWS | EC2 + Caddy + SSM (S3/CloudFront once there is a frontend). | Deployment, security groups, IAM |

## Open questions

- Run 24/7, or only for demos? (Demo-only makes option B affordable.)
- Main goal: learning Kafka itself, or AWS data services experience? (Kafka points to A; AWS data services point to C.)
- Keep the full raw payload in Postgres (an `events_raw` table with `jsonb`) so replay works beyond Kafka's 7-day retention?
