"""
Midnight Commits - Enricher
Reads raw GitHub events from Kafka, adds features, and publishes the
enriched events. This version adds only the fields that need no lookups.
"""

import datetime
import json
import os

from dotenv import load_dotenv
from kafka import KafkaConsumer, KafkaProducer

load_dotenv()

RAW_TOPIC = "github.raw"
# A new topic while producer.py still writes the old message shape to
# "midnight-commits"; the indexer and API move over when producer.py retires.
ENRICHED_TOPIC = "github.enriched"
# Bump whenever an enrichment rule changes, so rows from old and new rules
# can be told apart after a replay.
ENRICHMENT_VERSION = 1

BOOTSTRAP_SERVERS = os.getenv("KAFKA_BOOTSTRAP_SERVERS", "localhost:9092")


def to_iso(dt):
    return dt.isoformat().replace("+00:00", "Z")


def enrich(event, ingest_time):
    """Turn one raw GitHub event into an enriched event (a flat dict)."""
    event_time = datetime.datetime.fromisoformat(
        event["created_at"].replace("Z", "+00:00")
    )
    actor = event["actor"]["login"]
    org = event.get("org")

    return {
        "id": int(event["id"]),
        "event_time": to_iso(event_time),
        "ingest_time": to_iso(ingest_time),
        "delay_s": int((ingest_time - event_time).total_seconds()),
        "event_type": event["type"],
        "action": event["payload"].get("action"),  # None for push/create/delete
        "actor": actor,
        "is_bot": actor.endswith("[bot]"),
        "repo": event["repo"]["name"],
        "org": org["login"] if org else None,
        "features": {},
        "enrichment_version": ENRICHMENT_VERSION,
        "source": "api",
    }


def main():
    print(f"🧪 Enricher starting... {RAW_TOPIC} -> {ENRICHED_TOPIC}")

    # Offsets are committed by hand, only after the enriched events are
    # safely in Kafka. If the enricher crashes in between, it re-reads those
    # events on restart (a duplicate, removed later by event id) instead of
    # skipping them.
    consumer = KafkaConsumer(
        RAW_TOPIC,
        bootstrap_servers=BOOTSTRAP_SERVERS,
        group_id="enricher",
        auto_offset_reset="earliest",
        enable_auto_commit=False,
        value_deserializer=lambda value: json.loads(value.decode("utf-8")),
    )
    producer = KafkaProducer(
        bootstrap_servers=BOOTSTRAP_SERVERS,
        key_serializer=lambda key: key.encode("utf-8"),
        value_serializer=lambda value: json.dumps(value).encode("utf-8"),
    )

    try:
        while True:
            batches = consumer.poll(timeout_ms=1000)
            if not batches:
                continue

            count = 0
            bots = 0
            for records in batches.values():
                for msg in records:
                    # Kafka's message timestamp is when the poller saw the event
                    ingest_time = datetime.datetime.fromtimestamp(
                        msg.timestamp / 1000, tz=datetime.timezone.utc
                    )
                    enriched = enrich(msg.value, ingest_time)
                    producer.send(ENRICHED_TOPIC, key=enriched["repo"], value=enriched)
                    count += 1
                    bots += enriched["is_bot"]

            producer.flush()
            consumer.commit()
            print(f"✨ Enriched {count} events ({bots} by bots)")

    except KeyboardInterrupt:
        print("\n🛑 Enricher stopped.")
    finally:
        consumer.close()
        producer.close()


if __name__ == "__main__":
    main()
