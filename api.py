"""
Midnight Commits - API
/ws:      live enriched events. One shared Kafka reader sends every message
          from "midnight-commits" to every connected WebSocket client.
/stats/*: aggregates over the events table, mostly read from the
          activity_hourly continuous aggregate (TimescaleDB).

Run: uvicorn api:app --host 0.0.0.0 --port 8000
"""

import asyncio
import os
from contextlib import asynccontextmanager
from typing import Annotated

import psycopg2
from aiokafka import AIOKafkaConsumer
from dotenv import load_dotenv
from fastapi import FastAPI, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from psycopg2.extras import RealDictCursor

load_dotenv()

TOPIC = "midnight-commits"

# Every open /ws connection. The Kafka reader sends each message to all of them.
clients = set()


async def broadcast(consumer):
    """Send every new Kafka message to every connected client."""
    async for msg in consumer:
        text = msg.value.decode("utf-8")  # already JSON; forward it unchanged
        # list(): a client can connect or disconnect while we await a send
        for ws in list(clients):
            try:
                await ws.send_text(text)
            except Exception:
                # Closed sockets raise several exception types; drop the client
                clients.discard(ws)


@asynccontextmanager
async def lifespan(app):
    # No group_id: the API saves no position in Kafka, so it always starts at
    # the end of the log ("latest") and only sends new events. A group would
    # replay a backlog after a restart, and two API instances in one group
    # would split the messages between them.
    consumer = AIOKafkaConsumer(
        TOPIC,
        bootstrap_servers=os.getenv("KAFKA_BOOTSTRAP_SERVERS", "127.0.0.1:9092"),
        group_id=None,
        auto_offset_reset="latest",
    )
    await consumer.start()  # fails if Kafka is down; the container restarts
    task = asyncio.create_task(broadcast(consumer))
    print(f"📡 Reading {TOPIC}, sending to WebSocket clients")
    yield
    task.cancel()
    await consumer.stop()


app = FastAPI(title="Midnight Commits API", lifespan=lifespan)

# Allow the React dev server (another origin) to call the API.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
def root():
    return {"status": "running", "topic": TOPIC, "clients": len(clients)}


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    clients.add(websocket)
    print(f"🔌 Client connected ({len(clients)} open)")
    try:
        # Clients don't send anything; waiting for input keeps the connection
        # open and tells us when the client goes away.
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        clients.discard(websocket)
        print(f"🔌 Client disconnected ({len(clients)} open)")


# --- Stats ---
# The handlers are plain `def`, not `async def`: psycopg2 blocks while it
# waits for Postgres, and FastAPI runs plain `def` handlers in a thread pool
# so the blocking call doesn't stall the WebSocket broadcast.
#
# Most stats read activity_hourly, the continuous aggregate in schema.sql
# (event counts per hour, kept up to date by TimescaleDB), instead of every
# event. Every endpoint takes ?hours=N (default 24): the window of
# event_time to cover (of arrival time for /stats/freshness).
# Aggregate-based stats count whole hours, so the
# window can start up to an hour later than "now minus N hours".

# FastAPI checks the value and answers 422 if it's out of range.
Hours = Annotated[int, Query(ge=1, le=24 * 90, description="Window size in hours")]


def query(sql, params=None):
    """Run one SELECT and return its rows as a list of dicts."""
    conn = psycopg2.connect(
        host=os.getenv("DB_HOST", "localhost"),
        port=os.getenv("DB_PORT", "5432"),
        database=os.getenv("DB_NAME", "midnight_db"),
        user=os.getenv("DB_USER", "admin"),
        password=os.getenv("DB_PASS", "password123"),
    )
    try:
        with conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(sql, params)
            return cur.fetchall()
    finally:
        conn.close()


@app.get("/stats/leaderboard")
def leaderboard(hours: Hours = 24):
    """Top 5 cities by number of events."""
    return query("""
        SELECT city, SUM(events)::int AS count
        FROM activity_hourly
        WHERE bucket >= now() - make_interval(hours => %(hours)s)
          AND city IS NOT NULL
        GROUP BY city
        ORDER BY count DESC
        LIMIT 5
    """, {"hours": hours})


@app.get("/stats/places")
def places(hours: Hours = 24):
    """Events per place, with coordinates for the map. A place is a city, or
    a country when only the country was matched (city is null then). Reads
    raw events: the aggregate doesn't keep coordinates. The geocoder gives
    each place one fixed point, so grouping by the coordinates doesn't split
    a place. Top 500 places, which keeps the 7-day answer small."""
    return query("""
        SELECT city, country_code, latitude AS lat, longitude AS lon,
               COUNT(*)::int AS count
        FROM events
        WHERE event_time >= now() - make_interval(hours => %(hours)s)
          AND latitude IS NOT NULL
        GROUP BY city, country_code, latitude, longitude
        ORDER BY count DESC
        LIMIT 500
    """, {"hours": hours})


@app.get("/stats/panic")
def panic(hours: Hours = 24):
    """Panic vs normal pushes by people (not bots), with the average length
    of the head commit's subject line. Reads raw events: the subject length
    is in the features JSON, which the aggregate doesn't keep."""
    return query("""
        SELECT is_panic,
               COUNT(*) AS count,
               ROUND(AVG((features->>'subject_length')::int), 1)::float AS avg_subject_length
        FROM events
        WHERE event_time >= now() - make_interval(hours => %(hours)s)
          AND event_type = 'PushEvent' AND NOT is_bot
        GROUP BY is_panic
        ORDER BY is_panic
    """, {"hours": hours})


@app.get("/stats/local-hours")
def local_hours(hours: Hours = 24):
    """Events by the actor's local hour (0-23), and how many of them were
    at night (sun below the horizon). Only events with a matched location
    have a local hour."""
    return query("""
        SELECT local_hour AS hour,
               SUM(events)::int AS count,
               COALESCE(SUM(events) FILTER (WHERE day_night = 'NIGHT'), 0)::int AS night
        FROM activity_hourly
        WHERE bucket >= now() - make_interval(hours => %(hours)s)
          AND local_hour IS NOT NULL
        GROUP BY local_hour
        ORDER BY local_hour
    """, {"hours": hours})


@app.get("/stats/timeline")
def timeline(hours: Hours = 24, country: str | None = None):
    """Events per UTC hour, by event type and day/night (day_night is null
    when the location is unknown). ?country=DE limits it to one country."""
    return query("""
        SELECT bucket, event_type, day_night,
               SUM(events)::int AS events,
               SUM(panic)::int AS panic
        FROM activity_hourly
        WHERE bucket >= now() - make_interval(hours => %(hours)s)
          AND (%(country)s::text IS NULL OR country_code = upper(%(country)s))
        GROUP BY bucket, event_type, day_night
        ORDER BY bucket, event_type, day_night
    """, {"hours": hours, "country": country})


@app.get("/stats/types")
def types(hours: Hours = 24):
    """Per event type: all events, those with a known location, and how
    many of those happened at night or outside 09:00-18:00 local time."""
    return query("""
        SELECT event_type,
               SUM(events)::int AS events,
               COALESCE(SUM(events) FILTER (WHERE day_night IS NOT NULL), 0)::int AS located,
               COALESCE(SUM(events) FILTER (WHERE day_night = 'NIGHT'), 0)::int AS night,
               COALESCE(SUM(events) FILTER (WHERE is_after_hours), 0)::int AS after_hours
        FROM activity_hourly
        WHERE bucket >= now() - make_interval(hours => %(hours)s)
        GROUP BY event_type
        ORDER BY events DESC
    """, {"hours": hours})


@app.get("/stats/freshness")
def freshness(hours: Hours = 24):
    """How late GitHub delivers each event type: median and 90th-percentile
    delay (seconds from event_time to when we saw it) for events that
    arrived in the window. Reads raw events: percentiles can't be built
    from hourly counts."""
    return query("""
        SELECT event_type,
               COUNT(*) AS events,
               percentile_cont(0.5) WITHIN GROUP (ORDER BY delay_s)::int AS median_delay_s,
               percentile_cont(0.9) WITHIN GROUP (ORDER BY delay_s)::int AS p90_delay_s
        FROM events
        WHERE ingest_time >= now() - make_interval(hours => %(hours)s)
        GROUP BY event_type
        ORDER BY events DESC
    """, {"hours": hours})


@app.get("/stats/total")
def total(hours: Hours = 24):
    """Overall counts. Unique actors come from raw events, because distinct
    counts can't be added up across hourly rows."""
    totals = query("""
        SELECT COALESCE(SUM(events), 0)::int AS total_events,
               COUNT(DISTINCT city) AS unique_cities,
               COALESCE(SUM(panic), 0)::int AS panic_pushes
        FROM activity_hourly
        WHERE bucket >= now() - make_interval(hours => %(hours)s)
    """, {"hours": hours})[0]
    actors = query("""
        SELECT COUNT(DISTINCT actor) AS unique_actors
        FROM events
        WHERE event_time >= now() - make_interval(hours => %(hours)s)
    """, {"hours": hours})[0]
    return {**totals, **actors}
