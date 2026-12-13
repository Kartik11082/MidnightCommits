-- Midnight Commits Database Schema

CREATE TABLE IF NOT EXISTS commits (
    id BIGINT PRIMARY KEY,  -- GitHub event id (too large for INT)
    github_user VARCHAR(255) NOT NULL,
    repo_name VARCHAR(255),
    language VARCHAR(100),
    city VARCHAR(255),
    country VARCHAR(255),
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    status VARCHAR(50),  -- 'DAY' or 'NIGHT'
    message_length INT,
    is_panic BOOLEAN DEFAULT FALSE,
    committed_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    event_type VARCHAR(50),  -- PushEvent, CreateEvent, DeleteEvent
    ref_type VARCHAR(50),    -- branch, tag, repository
    description TEXT
);

-- Indices for fast queries
CREATE INDEX IF NOT EXISTS idx_commits_city ON commits(city);
CREATE INDEX IF NOT EXISTS idx_commits_language ON commits(language);
CREATE INDEX IF NOT EXISTS idx_commits_time ON commits(committed_at);
CREATE INDEX IF NOT EXISTS idx_commits_panic ON commits(is_panic);


-- Every GitHub event type, enriched by enricher.py (replaces commits once
-- producer.py is retired). Fields that apply to every event are columns, so
-- they're easy to filter and group by; type-specific fields (commit_type,
-- pr_merged, issue_labels, size_bucket...) go in the features JSON.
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
    -- event_time is part of the key because TimescaleDB (planned) requires
    -- the time column in every unique index. An event's time never changes,
    -- so this still means one row per event.
    PRIMARY KEY (id, event_time)
);

CREATE INDEX IF NOT EXISTS idx_events_time ON events(event_time);
CREATE INDEX IF NOT EXISTS idx_events_type_time ON events(event_type, event_time);
CREATE INDEX IF NOT EXISTS idx_events_country ON events(country_code);
