-- Midnight Commits Database Schema (PostgreSQL + TimescaleDB)
-- The single schema source. The database container runs it once, when it
-- creates a new, empty data volume.

CREATE EXTENSION IF NOT EXISTS timescaledb;

-- Every GitHub event type, enriched by enricher.py. Fields that apply to
-- every event are columns, so they're easy to filter and group by;
-- type-specific fields (commit_type, pr_merged, issue_labels, size_bucket...)
-- go in the features JSON.
CREATE TABLE IF NOT EXISTS events (
    id BIGINT NOT NULL,                     -- GitHub event id
    event_time TIMESTAMPTZ NOT NULL,        -- when it happened (created_at)
    ingest_time TIMESTAMPTZ NOT NULL,       -- when we saw it (Kafka timestamp)
    delay_s INT GENERATED ALWAYS AS (EXTRACT(EPOCH FROM ingest_time - event_time)::INT) STORED,
    event_type VARCHAR(50) NOT NULL,        -- PushEvent, PullRequestEvent, ...
    action VARCHAR(50),                     -- opened, merged, closed, started, ...
    actor VARCHAR(255) NOT NULL,
    is_bot BOOLEAN NOT NULL DEFAULT FALSE,
    repo VARCHAR(255) NOT NULL,
    repo_language VARCHAR(100),
    org VARCHAR(255),
    -- Location and local time (NULL when the actor's location is unknown)
    city VARCHAR(255),
    country_code CHAR(2),
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    timezone VARCHAR(64),
    location_confidence VARCHAR(10),        -- city, country, none
    local_hour SMALLINT,                    -- 0-23
    local_weekday SMALLINT,                 -- ISO: 1 = Monday ... 7 = Sunday
    is_weekend BOOLEAN,
    is_after_hours BOOLEAN,                 -- outside 09:00-18:00 local
    day_night VARCHAR(5),                   -- DAY, NIGHT
    is_panic BOOLEAN,                       -- pushes only
    features JSONB NOT NULL DEFAULT '{}',
    enrichment_version SMALLINT NOT NULL,
    source VARCHAR(10) NOT NULL DEFAULT 'api',
    -- event_time is part of the key because TimescaleDB requires the time
    -- column in every unique index. An event's time never changes, so this
    -- still means one row per event.
    PRIMARY KEY (id, event_time)
);

-- Hypertable: TimescaleDB stores events in chunks of 7 days of event_time,
-- so a query for recent events only reads the newest chunks. This also
-- creates an index on event_time.
SELECT create_hypertable('events', by_range('event_time'), if_not_exists => TRUE);

CREATE INDEX IF NOT EXISTS idx_events_type_time ON events(event_type, event_time);
CREATE INDEX IF NOT EXISTS idx_events_country ON events(country_code);

-- Continuous aggregate: event counts per hour of event_time, kept up to
-- date in the background, so /stats reads a few rows per hour instead of
-- every event. Bucketing by event_time puts a late event (pushes arrive
-- ~18 h late) in the hour it happened, not the hour it arrived.
-- materialized_only = false: queries also count the newest raw rows that
-- the background refresh hasn't summarised yet.
CREATE MATERIALIZED VIEW IF NOT EXISTS activity_hourly
WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
SELECT time_bucket('1 hour', event_time) AS bucket,
       event_type,
       is_bot,
       country_code,
       city,
       local_hour,
       day_night,
       is_after_hours,
       count(*) AS events,
       count(*) FILTER (WHERE is_panic) AS panic
FROM events
GROUP BY bucket, event_type, is_bot, country_code, city, local_hour, day_night, is_after_hours
WITH NO DATA;

-- Every 15 minutes, refresh the buckets from 30 days ago to 1 hour ago.
-- A refresh only recomputes buckets that got new rows since the last one,
-- so a wide window is cheap. It needs to be wide: pushes arrive ~18 h late
-- and about 1 event in 500 arrives more than 3 days late. An event more
-- than 30 days late is only counted after a manual
-- CALL refresh_continuous_aggregate('activity_hourly', NULL, NULL).
-- The last hour is served from raw rows by the setting above.
SELECT add_continuous_aggregate_policy('activity_hourly',
    start_offset => INTERVAL '30 days',
    end_offset => INTERVAL '1 hour',
    schedule_interval => INTERVAL '15 minutes',
    if_not_exists => TRUE);
