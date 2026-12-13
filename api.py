"""
Midnight Commits - API
/ws:      live enriched events. One shared Kafka reader sends every message
          from "midnight-commits" to every connected WebSocket client.
/stats/*: aggregates over the PostgreSQL events table.

Run: uvicorn api:app --host 0.0.0.0 --port 8000
"""

import asyncio
import os
from contextlib import asynccontextmanager

import psycopg2
from aiokafka import AIOKafkaConsumer
from dotenv import load_dotenv
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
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


def query(sql):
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
            cur.execute(sql)
            return cur.fetchall()
    finally:
        conn.close()


@app.get("/stats/leaderboard")
def leaderboard():
    """Top 5 cities by number of events."""
    return query("""
        SELECT city, COUNT(*) AS count
        FROM events
        WHERE city IS NOT NULL
        GROUP BY city
        ORDER BY count DESC
        LIMIT 5
    """)


@app.get("/stats/panic")
def panic():
    """Panic vs normal pushes by people (not bots), with the average length
    of the head commit's subject line."""
    return query("""
        SELECT is_panic,
               COUNT(*) AS count,
               ROUND(AVG((features->>'subject_length')::int), 1)::float AS avg_subject_length
        FROM events
        WHERE event_type = 'PushEvent' AND NOT is_bot
        GROUP BY is_panic
        ORDER BY is_panic
    """)


@app.get("/stats/hourly")
def hourly():
    """Events by the actor's local hour (0-23). Only events with a matched
    location have a local hour."""
    return query("""
        SELECT local_hour AS hour, COUNT(*) AS count
        FROM events
        WHERE local_hour IS NOT NULL
        GROUP BY local_hour
        ORDER BY local_hour
    """)


@app.get("/stats/total")
def total():
    """Overall counts."""
    return query("""
        SELECT COUNT(*) AS total_events,
               COUNT(DISTINCT actor) AS unique_actors,
               COUNT(DISTINCT city) AS unique_cities,
               COUNT(*) FILTER (WHERE is_panic) AS panic_pushes
        FROM events
    """)[0]
