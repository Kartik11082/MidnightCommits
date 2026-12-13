"""
Midnight Commits - Poller
Fetches every public GitHub event and publishes it unchanged to Kafka.
No lookups and no filtering: enrichment happens later, in enricher.py.
"""

import json
import os
import time
from collections import Counter

import requests
from dotenv import load_dotenv
from kafka import KafkaProducer

load_dotenv()

TOPIC_NAME = "github.raw"
EVENTS_URL = "https://api.github.com/events"
GITHUB_TOKEN = os.getenv("GITHUB_TOKEN")
HEADERS = {"Authorization": f"token {GITHUB_TOKEN}"}

# The feed serves at most 300 events: 3 pages of 100. All pages are needed:
# page 1 holds the delayed Push/Create/Delete events, pages 2-3 the
# near-real-time ones (pull requests, issues, reviews, stars...).
PAGES = 3

# Messages are keyed by repo name, so all events for one repo land in the
# same partition, in order. Kafka stamps each message with the time it was
# sent, which serves as the ingest time.
producer = KafkaProducer(
    bootstrap_servers=os.getenv("KAFKA_BOOTSTRAP_SERVERS", "localhost:9092"),
    key_serializer=lambda key: key.encode("utf-8"),
    value_serializer=lambda value: json.dumps(value).encode("utf-8"),
)


def fetch_page(page, etags):
    """Fetch one page of the events feed.

    Returns (events, poll_interval, rate_limit_remaining). events is empty when
    GitHub answers 304 Not Modified: sending back the page's last ETag makes
    that reply free (it doesn't count against the rate limit).
    """
    request_headers = dict(HEADERS)
    if page in etags:
        request_headers["If-None-Match"] = etags[page]
    resp = requests.get(
        EVENTS_URL, headers=request_headers, params={"per_page": 100, "page": page}
    )
    # X-Poll-Interval tells us how many seconds to wait between polls
    poll_interval = int(resp.headers.get("X-Poll-Interval", 60))
    remaining = resp.headers.get("X-RateLimit-Remaining")

    if resp.status_code == 304:
        return [], poll_interval, remaining

    resp.raise_for_status()
    etags[page] = resp.headers.get("ETag")
    return resp.json(), poll_interval, remaining


def main():
    print(f"🚀 Poller starting... publishing every event to topic: {TOPIC_NAME}")

    etags = {}  # page number -> last ETag
    poll_interval = 60

    while True:
        try:
            events = []
            for page in range(1, PAGES + 1):
                page_events, poll_interval, remaining = fetch_page(page, etags)
                events += page_events

            for event in events:
                producer.send(TOPIC_NAME, key=event["repo"]["name"], value=event)
            producer.flush()

            types = Counter(event["type"] for event in events)
            print(
                f"📡 Published {len(events)} events (rate limit left: {remaining}): "
                + ", ".join(f"{t}={n}" for t, n in types.most_common())
            )

        except Exception as e:
            print(f"❌ Error: {e}")

        time.sleep(poll_interval)


if __name__ == "__main__":
    main()
