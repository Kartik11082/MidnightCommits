"""
Midnight Commits - Kafka Indexer
Consumes enriched events from Kafka and saves them to the PostgreSQL events table.
"""

import os
import json
import psycopg2
from psycopg2.extras import Json
from kafka import KafkaConsumer
from dotenv import load_dotenv

load_dotenv()

# Columns of the events table filled from each enriched message, by the
# message's key of the same name. delay_s isn't listed: Postgres computes it.
COLUMNS = [
    "id", "event_time", "ingest_time", "event_type", "action",
    "actor", "is_bot", "repo", "repo_language", "org",
    "city", "country_code", "latitude", "longitude", "timezone", "location_confidence",
    "local_hour", "local_weekday", "is_weekend", "is_after_hours", "day_night",
    "is_panic", "features", "enrichment_version", "source",
]

# The key includes event_time (see schema.sql), so the conflict target must too.
# A repeat of an event (overlapping polls, a replay) is skipped.
INSERT_SQL = f"""
    INSERT INTO events ({", ".join(COLUMNS)})
    VALUES ({", ".join(["%s"] * len(COLUMNS))})
    ON CONFLICT (id, event_time) DO NOTHING
"""


def get_db_connection():
    """Create a PostgreSQL database connection."""
    return psycopg2.connect(
        host=os.getenv("DB_HOST", "localhost"),
        port=os.getenv("DB_PORT", "5432"),
        database=os.getenv("DB_NAME", "midnight_db"),
        user=os.getenv("DB_USER", "admin"),
        password=os.getenv("DB_PASS", "password123"),
    )


def main():
    print("💾 Indexer Started - Consuming from Kafka...")

    consumer = KafkaConsumer(
        "midnight-commits",
        bootstrap_servers=os.getenv("KAFKA_BOOTSTRAP_SERVERS", "localhost:9092"),
        value_deserializer=lambda x: json.loads(x.decode("utf-8")),
        auto_offset_reset="earliest",
        group_id="indexer-group",
    )

    # The events table is created by schema.sql (loaded by the Postgres container).
    conn = get_db_connection()
    cursor = conn.cursor()

    try:
        for msg in consumer:
            data = msg.value

            try:
                # features is a dict; Json() sends it as a JSONB value
                values = [Json(data[c]) if c == "features" else data.get(c) for c in COLUMNS]
                cursor.execute(INSERT_SQL, values)
                conn.commit()
                print(f"💾 Indexed: {data.get('event_type')} by {data.get('actor')} ({data.get('city')})")

            except Exception as e:
                print(f"❌ DB Insert Error: {e}")
                conn.rollback()

    except KeyboardInterrupt:
        print("\n🛑 Indexer stopped.")
    finally:
        cursor.close()
        conn.close()
        consumer.close()


if __name__ == "__main__":
    main()
