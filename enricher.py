"""
Midnight Commits - Enricher
Reads raw GitHub events from Kafka, adds features, and publishes the
enriched events. This version adds only the fields that need no lookups.
"""

import datetime
import json
import os
import re

from dotenv import load_dotenv
from kafka import KafkaConsumer, KafkaProducer

load_dotenv()

RAW_TOPIC = "github.raw"
# A new topic while producer.py still writes the old message shape to
# "midnight-commits"; the indexer and API move over when producer.py retires.
ENRICHED_TOPIC = "github.enriched"
# Bump whenever an enrichment rule changes, so rows from old and new rules
# can be told apart after a replay.
ENRICHMENT_VERSION = 2

BOOTSTRAP_SERVERS = os.getenv("KAFKA_BOOTSTRAP_SERVERS", "localhost:9092")

SEMVER = re.compile(r"^v?(\d+)\.(\d+)\.(\d+)")  # v1.2.3 or 1.2.3, suffixes ignored
BUG_LABEL = re.compile(r"\bbug\b", re.IGNORECASE)  # "bug", "type: bug", not "debug"


def to_iso(dt):
    return dt.isoformat().replace("+00:00", "Z")


def parse_time(text):
    return datetime.datetime.fromisoformat(text.replace("Z", "+00:00"))


# --- Per-type feature rules: each takes the event payload, returns a dict ---


def branch_features(branch):
    """Branch name and its prefix: the text before the first "/" (hotfix, feature, dependabot...)."""
    return {
        "branch": branch,
        "branch_prefix": branch.split("/", 1)[0] if "/" in branch else None,
    }


def push_features(payload):
    ref = payload.get("ref") or ""
    if not ref.startswith("refs/heads/"):
        return {}  # e.g. a push to a tag
    branch = ref.removeprefix("refs/heads/")
    features = branch_features(branch)
    # Best guess until the repo lookup gives each repo's real default branch
    features["pushed_to_default_branch"] = branch in ("main", "master")
    return features


def create_delete_features(payload):
    """What was created or deleted: a branch, a tag, or a whole repository."""
    features = {"ref_type": payload.get("ref_type")}
    if payload.get("ref_type") == "branch" and payload.get("ref"):
        features.update(branch_features(payload["ref"]))
    if payload.get("master_branch"):  # CreateEvent only
        features["default_branch"] = payload["master_branch"]
    return features


def pull_request_features(payload):
    # GitHub trims the pull_request object here to ids, so only these are available
    return {
        "pr_number": payload.get("number"),
        "pr_merged": payload.get("action") == "merged",
    }


def review_features(payload):
    return {
        "pr_number": payload["pull_request"].get("number"),
        "review_state": payload["review"].get("state"),  # approved, changes_requested, commented
    }


def review_comment_features(payload):
    return {"pr_number": payload["pull_request"].get("number")}


def issue_features(payload):
    """IssuesEvent and IssueCommentEvent both carry the full issue."""
    issue = payload["issue"]
    labels = [label["name"] for label in issue.get("labels", [])]
    features = {
        "issue_number": issue.get("number"),
        "issue_state": issue.get("state"),
        "issue_labels": labels,
        "is_bug_label": any(BUG_LABEL.search(name) for name in labels),
        "comment_count": issue.get("comments"),
        "reaction_count": (issue.get("reactions") or {}).get("total_count"),
        # Pull requests are issues too: comments on a PR arrive as IssueCommentEvent
        "on_pull_request": "pull_request" in issue,
    }
    if issue.get("closed_at"):
        open_time = parse_time(issue["closed_at"]) - parse_time(issue["created_at"])
        features["time_open_h"] = round(open_time.total_seconds() / 3600, 2)
    return features


def release_features(payload):
    release = payload["release"]
    tag = release.get("tag_name") or ""
    match = SEMVER.match(tag)
    major, minor, patch = (int(part) for part in match.groups()) if match else (None, None, None)
    return {
        "release_tag": tag,
        "semver_major": major,
        "semver_minor": minor,
        "semver_patch": patch,
        "is_prerelease": release.get("prerelease"),
        "is_draft": release.get("draft"),
        "asset_count": len(release.get("assets") or []),
    }


FEATURE_RULES = {
    "PushEvent": push_features,
    "CreateEvent": create_delete_features,
    "DeleteEvent": create_delete_features,
    "PullRequestEvent": pull_request_features,
    "PullRequestReviewEvent": review_features,
    "PullRequestReviewCommentEvent": review_comment_features,
    "IssuesEvent": issue_features,
    "IssueCommentEvent": issue_features,
    "ReleaseEvent": release_features,
}


def type_features(event):
    """Run the feature rule for this event type. Types without a rule get {}."""
    rule = FEATURE_RULES.get(event["type"])
    if rule is None:
        return {}
    try:
        return rule(event["payload"])
    except Exception as e:
        # One odd payload shouldn't stop the pipeline: keep the event, skip its features
        print(f"⚠️ Feature rule failed for event {event['id']} ({event['type']}): {e}")
        return {}


def enrich(event, ingest_time):
    """Turn one raw GitHub event into an enriched event (a flat dict)."""
    event_time = parse_time(event["created_at"])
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
        "features": type_features(event),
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
