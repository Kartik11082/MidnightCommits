# Midnight Commits - Target Architecture Plan

Status: **Stages 1-6 implemented**; the AWS deployment is live at https://dr1j0koth1jr9.cloudfront.net/. `ARCHITECTURE.md` describes the system as it runs today.

## Goals and constraints

- Keep the architecture simple: few services, easy to explain.
- Keep Kafka (learning and showing data engineering patterns).
- Run locally with Docker Compose; host on AWS.
- Cheap enough to leave running.
- **Scope:** capture every public GitHub event, enrich it with fields a dashboard can chart, and show them in the dashboard in `dashboard/` (a static Vite app).
- **Enrichment stays simple:** rules and lookups only (Tier 1). No LLM, no ML models, no stateful scoring.

Kafka is more than this data volume needs (a few events per second; Postgres alone with `LISTEN/NOTIFY` could serve it). It stays because it decouples ingest from consumers and its retained log allows replay.

## Known issues in the current system

| # | Issue | Effect | Status |
|---|---|---|---|
| 1 | `schema.sql` and `indexer.py` define different `commits` tables. Docker creates the `schema.sql` one first (integer `id`, no `event_type` / `ref_type` / `description`), so the indexer's `CREATE TABLE IF NOT EXISTS` does nothing. | Every insert fails (`column "event_type" does not exist`); GitHub event IDs also overflow `integer`. No history is stored and `/stats/*` returns empty data. | Fixed (`5e9ea88`); `schema.sql` is now the only schema definition. |
| 2 | GitHub's public `/events` feed delivers `PushEvent`, `CreateEvent` and `DeleteEvent` about 18 hours late (median), other types about 6 minutes. | `STALE_EVENT_THRESHOLD = 10000` drops almost every event. | Fixed: threshold is 2 days. |
| 3 | `PushEvent` payloads no longer include `commits` (GitHub change, rollout planned Oct 2025). | Panic tag only fires for deletes; `message_length` is always 0. | Fixed: head commit fetched per push. |
| 4 | UI charts use hard-coded, randomly incremented data. `App.js` never calls `/stats/*`; `Dashboard.js` is not imported; `socket.io-client` is unused. | Only the globe and release ticker show real data. | Replaced: the Vite app in `dashboard/` reads `/stats/*` and `/ws` (`d11eb2a`, `9d29c3a`); `midnight-commit-ui/` is no longer used. |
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
                                                                                 browser (dashboard/)
```

| Piece | Job | Reads from | Writes to |
|---|---|---|---|
| `poller.py` | Fetch every event, publish it unchanged. No API lookups, no filtering. | GitHub `/events` | `github.raw` |
| Kafka (KRaft mode, 1 node, no ZooKeeper) | Durable shared log | - | - |
| `enricher.py` | Tier 1 features; cached user / commit / repo lookups within the rate-limit budget | `github.raw` | `midnight-commits` |
| `indexer.py` | Save enriched events | `midnight-commits` | TimescaleDB `events` table |
| `api.py` | Live stream and stats | `midnight-commits`, TimescaleDB | Clients |
| TimescaleDB | Recent history plus continuous aggregates | - | - |

### Changes compared with the original system

| Before | Now |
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
- **Capture never waits on enrichment.** The poller reads three pages of the feed per poll and nothing else, so slow or skipped lookups never cost an event.
- **Enrichment is best effort; capture is not.** Every event is stored. A lookup the budget can't afford leaves its fields `null` instead of dropping the event.
- **Deterministic, versioned enrichment.** Every feature is a rule or a lookup, so replaying the same event gives the same result. Each enriched event carries `enrichment_version`.
- **Event time vs ingest time.** Every message carries `event_time` (when it happened) and `ingest_time` (when we saw it). The difference is *freshness* and should be shown on the dashboard.
- **Idempotent writes.** The primary key is GitHub's event `id` plus `event_time`; `ON CONFLICT (id, event_time) DO NOTHING` drops repeats from overlapping polls.

## Enrichment (Tier 1)

Rules and cached lookups only. Most fields come from the event itself or from API responses the pipeline already fetches.

### Features by source

**1. From the event itself (no API call)**

| Field | Rule | Applies to |
|---|---|---|
| `event_time`, `ingest_time`, `delay_s` | `created_at`; time seen; difference | all |
| `event_type`, `action` | `type`, `payload.action` (e.g. `opened`, `merged`, `closed`, `started`) | all |
| `actor`, `repo`, `org` | top-level fields | all |
| `is_bot` | login ends in `[bot]` (confirmed by user `type == "Bot"` when the user is looked up) | all |
| `branch`, `branch_prefix` | `ref` without `refs/heads/`; text before the first `/` (`hotfix`, `feature`, `dependabot`…) | Push, Create, Delete |
| `pushed_to_default_branch` | branch equals the repo's `default_branch` (needs repo lookup; else `main` / `master`) | Push |
| `pr_number`, `pr_merged` | `number`; `action == "merged"` | PullRequest |
| `issue_number`, `issue_labels`, `is_bug_label`, `issue_state`, `comment_count`, `reaction_count`, `on_pull_request` | issue object | Issues, IssueComment |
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
| `touches_tests`, `docs_only`, `deps_bump`, `ci_change` | file paths: `test`/`spec`; only `.md`/`.rst`/`docs/`; lockfiles and manifests; `.github/workflows/` |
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
| `repo_language`, `repo_topics`, `repo_stars`, `default_branch` | repo fields |

**6. Location and local time (local data, no API call)**

| Field | Rule |
|---|---|
| `city`, `country_code`, `latitude`, `longitude`, `timezone` | Match `location_raw` against geonamescache cities: whole words only, also `alternatenames`, ties broken by population, trailing country name honoured. Country-only text falls back to the country. |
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
| `/events` (poller) | 3 pages a minute (up to 180/h; unchanged pages are free) | always |
| `/users/{login}` | first time a human actor is seen (cached) | 1 |
| `/repos/{repo}/commits/{sha}` | each human push | 2 |
| `/repos/{repo}` | first time a repo is seen (cached) | 3 |

- Bots are never looked up.
- The enricher reads `X-RateLimit-Remaining` from each response and skips lookups (fields `null`, `lookups_skipped` set) while it is at or below that lookup's reserve: 900 for repos, 600 for commits, 300 for users.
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
{"id":52819374651,"event_type":"PushEvent","actor":"octo-dev","repo":"octo-dev/api","is_bot":false,
 "city":"Berlin","country_code":"DE","location_confidence":"city","local_hour":3,"local_weekday":7,
 "day_night":"NIGHT","is_after_hours":true,"is_panic":true,"repo_language":"Go",
 "event_time":"2026-12-13T02:10:00Z","ingest_time":"2026-12-13T19:10:05Z","delay_s":61205,
 "features":{"commit_type":"other","branch":"main","pushed_to_default_branch":true,
             "files_changed":2,"size_bucket":"S","touches_tests":false,"lookups_skipped":[]},
 "enrichment_version":6}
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
| none (`api.py` has no group) | `midnight-commits` | end of log | Only new messages |

Retention (e.g. 7 days) keeps messages whether or not anyone has read them.

### 4a. Live path (about 10 ms later)

`api.py` runs one consumer and sends each message to every connected client. Clients can label late events, e.g. "seen 19:10, happened 02:10".

### 4b. History path (a few ms later)

`indexer.py` inserts into `events` with `ON CONFLICT (id, event_time) DO NOTHING`. A continuous aggregate maintains the stats:

```sql
CREATE MATERIALIZED VIEW activity_hourly
WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
SELECT time_bucket('1 hour', event_time) AS bucket,
       event_type, is_bot, country_code, city, local_hour, day_night, is_after_hours,
       count(*) AS events, count(*) FILTER (WHERE is_panic) AS panic
FROM events
GROUP BY bucket, event_type, is_bot, country_code, city, local_hour, day_night, is_after_hours;
```

Event A lands in the 02:00-03:00 DE NIGHT bucket even though it arrived 17 hours late, because the view groups by `event_time` and its refresh policy re-checks the last 30 days.

```
GET /stats/timeline?country=DE
→ [{"bucket":"2026-12-13T02:00:00Z","event_type":"PushEvent","day_night":"NIGHT","events":14,"panic":3}, ...]
```

## Failure handling

| Scenario | What happens | Why it's safe |
|---|---|---|
| Indexer down for 2 hours | Messages wait in Kafka; on restart it continues from its saved offset. | Retention plus saved position. |
| Enricher down or slow | Raw events wait in `github.raw`; the poller keeps capturing. | Capture and enrichment are separate. |
| Rate limit nearly used up | Enricher skips lookups and stores `null` fields with `lookups_skipped` set. | Events are never dropped for budget. |
| API restarts | Clients reconnect (after 1 s, doubling up to 30 s) and get new messages. | Live view only needs new data. |
| Same event fetched twice | Kafka has 2 copies; Postgres keeps 1; clients dedupe by `id`. | Dedup at cheap, reliable points. |
| Enrichment rule bug found | Fix code, bump `enrichment_version`, delete the affected rows from `events` (the indexer skips ids it already has), reset the `enricher` group's offset on `github.raw`, re-enrich the last 7 days. | Raw facts never overwritten; rows outside the replay keep the old enrichment. |
| EC2 machine lost | Kafka log and database history are gone; collection restarts from empty. | Not covered: there is no off-machine copy. EBS snapshots of the data volume are the simple fix if history matters. |
| EC2 stopped or API down | The dashboard still loads from S3 through CloudFront; panels say the API can't be reached and the live stream retries. | Static files and the API are separate origins behind one address. |

## AWS deployment

No domain is needed: CloudFront gives the distribution a free HTTPS address (`https://dxxxx.cloudfront.net`), and one address serves both the dashboard and the API.

```
Browser ──HTTPS──► CloudFront  (https://dxxxx.cloudfront.net, CloudFront's own certificate)
                     ├─ /*                ──► S3 bucket: dashboard build (private, Origin Access Control)
                     ├─ /stats/*          ──► EC2 :8000 over HTTP, cached 60 s
                     └─ /ws               ──► EC2 :8000 over HTTP, WebSocket, not cached

EC2 t4g (Elastic IP), Security Group: inbound 8000 from CloudFront only
   └── docker compose:
         api (port 8000)
         kafka, timescaledb   ← never exposed to the internet
         poller, enricher, indexer
Secrets: GITHUB_TOKEN, DB password in SSM Parameter Store
Shell access: SSM Session Manager (no SSH, no port 22)
```

**Why this shape:**
- **HTTPS ends at CloudFront.** A page served over HTTPS can only open `wss://` connections and call `https://` APIs. CloudFront provides that with its own certificate, so the EC2 needs no certificate, no Caddy and no domain.
- **One address, no CORS.** The dashboard calls `/stats/*` and `/ws` on the address it was loaded from; CloudFront routes them by path.
- **Only CloudFront reaches the EC2.** The security group allows port 8000 only from AWS's managed prefix list `com.amazonaws.global.cloudfront.origin-facing`.
- **The API is protected by the cache.** `/stats/*` is cached for 60 s with `hours` in the cache key, so the database answers each query about once a minute however many people are watching. This matches the dashboard's own once-a-minute polling, so visitors see nothing staler than they do today.
- **Trade-off:** the CloudFront-to-EC2 hop is plain HTTP. Acceptable for public GitHub statistics; private data would need HTTPS to the origin, which means a certificate on the EC2 again.

**Request paths:**

| Path | Origin | Cache policy | Origin request policy |
|---|---|---|---|
| `/*` (default) | S3 | Managed `CachingOptimized` | none |
| `/stats/*` | EC2 | Custom: 60 s TTL, query strings `hours` and `country` in the key (and forwarded) | none needed |
| `/ws` | EC2 | Managed `CachingDisabled` | Managed `AllViewerExceptHostHeader` (forwards the WebSocket upgrade headers) |

### Infrastructure as code: Terraform

Every AWS resource above is created by Terraform, not by clicking in the console. The whole setup can then be reviewed in git, rebuilt from scratch, and torn down with one command (`terraform destroy`), which matters if it only runs for demos.

**Three jobs, three tools.** Terraform creates the machine, the bucket, the CDN and everything around them. Docker Compose runs the pipeline on the machine, as it does locally. The AWS CLI uploads dashboard builds. Terraform does not deploy code changes.

| Job | Tool | When |
|---|---|---|
| Create, change or destroy AWS resources | `terraform apply` / `terraform destroy` | Rarely: first setup, infrastructure changes |
| First start of the pipeline on a new instance | EC2 `user_data` (cloud-init script, defined in Terraform) | Once, when the instance is created |
| Deploy a new version of the pipeline or API | `git pull` and `docker compose ... up -d --build` on the instance, over SSM Session Manager (steps in `terraform/README.md`) | Every backend release |
| Deploy a new version of the dashboard | `npm run build`, `aws s3 sync dist/ s3://<bucket> --delete`, then `aws cloudfront create-invalidation --paths /index.html` | Every dashboard release |

Only `index.html` needs invalidating: Vite gives every JS and CSS file a content hash in its name, so a new build has new file names and old cached copies are never asked for.

**What Terraform manages** (one root configuration in `terraform/`; no custom modules until something repeats):

| Resource | Notes |
|---|---|
| `aws_instance` (t4g.small, Amazon Linux 2023, 30 GB gp3 root volume) | `lifecycle { ignore_changes = [ami, user_data] }`, so a newer AMI or an edited script doesn't replace the instance and wipe the Kafka log and database on its disk. See the memory check below before settling the size |
| `aws_eip` | Fixed public IP. Its public DNS name (`ec2-….compute.amazonaws.com`) is CloudFront's origin address; CloudFront needs a DNS name, not an IP |
| `aws_security_group` | Inbound: port 8000 from the CloudFront prefix list only (looked up with `data "aws_ec2_managed_prefix_list"`). No port 22. Outbound: all, so the poller and enricher can reach GitHub. The prefix list counts as about 55 of a security group's 60 rules, so keep other inbound rules out of this group |
| `aws_iam_role` + `aws_iam_instance_profile` | `AmazonSSMManagedInstanceCore` (Session Manager), plus read access to `/midnight-commits/*` parameters only |
| SSM parameters (SecureString) for `GITHUB_TOKEN` and the DB password | **Not** managed by Terraform: created once with `aws ssm put-parameter` (see `terraform/README.md`). A parameter Terraform manages is read back into the state file on every refresh, secret value included, even with `ignore_changes`. Terraform only grants the instance role read access to `/midnight-commits/*` |
| `aws_s3_bucket` + `aws_s3_bucket_public_access_block` + `aws_s3_bucket_policy` | The dashboard build. All public access blocked; the policy lets only this distribution read it (`cloudfront.amazonaws.com` with an `AWS:SourceArn` condition) |
| `aws_cloudfront_origin_access_control` | Signs CloudFront's requests to the bucket |
| `aws_cloudfront_distribution` | Two origins (S3, EC2 on HTTP port 8000) and the three path behaviours above; `default_root_object = "index.html"`; `viewer_certificate { cloudfront_default_certificate = true }`; `price_class = "PriceClass_100"` (North America and Europe edges, the cheapest) |
| `aws_cloudfront_cache_policy` | The 60 s policy for `/stats/*`. The managed policies are looked up with `data` sources |
| Outputs | Dashboard URL, bucket name, distribution id, instance id, origin DNS name |

**`user_data` script:** add 1 GB of swap, install Docker with the Compose and Buildx plugins, clone the repo, read the SSM parameters into `.env`, and run `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d`.

**State:** Terraform's record of what it created lives in an S3 bucket with versioning, not on a laptop. It uses S3's native state locking (`use_lockfile = true`, Terraform 1.10 or later), so no DynamoDB table is needed. That bucket is the one thing created by hand, once, before the first `terraform init`.

**Rough cost** (us-east-2 Ohio, on-demand, from memory; check current pricing): EC2 t4g.small ~$12/month (t4g.medium ~$24), public IPv4 address ~$3.60, 30 GB gp3 ~$2.40. CloudFront, S3 and Parameter Store cost close to nothing at portfolio traffic. About $18/month in total.

**Before the first apply:**
- ~~**Memory:**~~ Measured locally: about 1 GB in total, of which Kafka ~600 MB with a 1 GB heap reserved, enricher ~140 MB, Postgres ~130 MB, the other three under 60 MB each. `docker-compose.prod.yml` caps Kafka's heap at 512 MB, so a t4g.small (2 GB) fits with room for the OS.
- ~~**ARM images:**~~ Checked: `confluentinc/cp-kafka:7.4.0`, `timescale/timescaledb:2.32.3-pg17`, `python:3.13-slim` and `ghcr.io/astral-sh/uv:0.11.4` all publish `linux/arm64` builds.
- ~~**Production Compose settings:**~~ Done: `docker-compose.prod.yml` publishes the API on `0.0.0.0:8000` (the security group limits who reaches it), publishes neither Kafka nor Postgres, takes the Postgres password from `.env`, restarts Kafka and Postgres after a reboot, and caps container log files. Needs Compose 2.24 or later for `!reset` / `!override`.
- **Disk:** about 150,000 events a day at about 1.2 KB each in Postgres is roughly 5 GB a month. The volume is 30 GB (done). Still open, not blocking the first apply: a TimescaleDB retention policy on raw `events` (longer than the aggregate's 30-day refresh window, e.g. 45 days), needed within about four months.
- ~~**Dashboard API address:**~~ Done: a production build calls the address the page was loaded from (`window.location.origin`), and `live.js` turns it into `wss://`.
- ~~**Version pins:**~~ Done: Terraform `>= 1.10` and AWS provider `~> 6.0` in `versions.tf`, `.terraform.lock.hcl` committed, state and `.terraform/` gitignored.

**A domain later** changes only the edge: an ACM certificate in us-east-1, an alias on the distribution and one DNS record. Nothing behind CloudFront changes.

### Prepare now so the move is painless

1. ~~**Two Kafka listeners:** internal `kafka:9092` for containers, external `127.0.0.1:9092` for host tools.~~ Done (Stage 4).
2. ~~**No hard-coded URLs in the UI:**~~ Done: `VITE_API_BASE`, and the same-origin default in production builds.
3. ~~**Every process in a container:** poller, enricher, indexer and API in `docker-compose.yml`; deploy = `git pull` + `docker compose up -d`.~~ Done (Stage 4).
4. ~~**Secrets out of `.env` in production:**~~ Done in `terraform/`: SSM Parameter Store, created with the AWS CLI; the instance writes `.env` from them on first start.
5. ~~**One schema source:** a single schema file (finishes issue 1).~~ Done (Stage 5): `schema.sql`.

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
| 6. AWS | Terraform (`terraform/`, state in S3) creates EC2, Elastic IP, security group, IAM role, the dashboard bucket and one CloudFront distribution in front of both; `user_data` starts the Compose stack. The SSM parameters are created by hand. No domain needed. Done. | Infrastructure as code (Terraform), CDN and origins, deployment, security groups, IAM |

## Open questions

- Run 24/7, or only for demos? (Demo-only makes option B affordable.)
- Buy a domain for a nicer URL? Optional: it can be added to the distribution later without changing anything behind it.
- Main goal: learning Kafka itself, or AWS data services experience? (Kafka points to A; AWS data services point to C.)
- Keep the full raw payload in Postgres (an `events_raw` table with `jsonb`) so replay works beyond Kafka's 7-day retention?
