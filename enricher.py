"""
Midnight Commits - Enricher
Reads raw GitHub events from Kafka, adds features, and publishes the
enriched events. Features come from the event itself and from cached
GitHub API lookups (the actor's profile, a push's head commit, the repo).
"""

import datetime
import functools
import json
import os
import re
import time

import requests
from dotenv import load_dotenv
from kafka import KafkaConsumer, KafkaProducer

from location import local_time_features, match_location

load_dotenv()

RAW_TOPIC = "github.raw"
# A new topic while producer.py still writes the old message shape to
# "midnight-commits"; the indexer and API move over when producer.py retires.
ENRICHED_TOPIC = "github.enriched"
# Bump whenever an enrichment rule changes, so rows from old and new rules
# can be told apart after a replay.
ENRICHMENT_VERSION = 6

BOOTSTRAP_SERVERS = os.getenv("KAFKA_BOOTSTRAP_SERVERS", "localhost:9092")

# One connection pool for every API call. The timeout matters: without one,
# a hung request would stall the enricher forever.
github = requests.Session()
github.headers["Authorization"] = f"token {os.getenv('GITHUB_TOKEN')}"
API_TIMEOUT_S = 10
# Lookup caches are capped so a long run can't grow memory without bound
CACHE_SIZE = 50_000

# API budget. The token allows 5,000 calls an hour, shared with the poller.
# Each kind of lookup stops while fewer calls than its reserve are left, so
# as the budget runs down repo lookups stop first, then commits, then users,
# and the last 300 calls stay free for the poller.
RESERVE = {"user": 300, "commit": 600, "repo": 900}
# What GitHub's X-RateLimit headers said on the last response
rate_limit = {"remaining": None, "reset": 0.0}

SEMVER = re.compile(r"^v?(\d+)\.(\d+)\.(\d+)")  # v1.2.3 or 1.2.3, suffixes ignored
BUG_LABEL = re.compile(r"\bbug\b", re.IGNORECASE)  # "bug", "type: bug", not "debug"

# Commit message rules
COMMIT_TYPES = {"feat", "fix", "docs", "refactor", "test", "chore", "ci", "build", "perf", "style", "revert"}
CONVENTIONAL = re.compile(r"^(\w+)(\([^)]*\))?(!)?: ")  # "feat(api)!: ..." -> feat, (api), !
BREAKING_FOOTER = re.compile(r"^BREAKING[ -]CHANGE:", re.MULTILINE)
WIP = re.compile(r"\bwip\b", re.IGNORECASE)
ISSUE_REF = re.compile(r"(?<![\w/])#(\d+)\b")  # "#123", not "owner/repo#123" or "a#1"
CO_AUTHOR = re.compile(r"^co-authored-by:", re.IGNORECASE | re.MULTILINE)
# Whole words (and their plain inflections) only: "fixed" and "bugs" count,
# "prefix" and "debug" don't (issue 8)
PANIC = re.compile(
    r"\b(fix(es|ed)?|bugs?|hotfix(es)?|urgent|critical|broken|oops|revert(s|ed)?)\b",
    re.IGNORECASE,
)
NEWCOMER_DAYS = 90

# Commit file rules (paths are lowercased first)
TEST_PATH = re.compile(r"(^|[/_.-])(tests?|specs?)([/_.-]|$)")  # tests/, test_x.py, x.spec.ts
DEPENDENCY_FILES = {
    "package.json", "package-lock.json", "yarn.lock", "pnpm-lock.yaml",
    "requirements.txt", "pyproject.toml", "poetry.lock", "pipfile.lock", "uv.lock",
    "go.mod", "go.sum", "cargo.toml", "cargo.lock", "gemfile", "gemfile.lock",
    "composer.json", "composer.lock", "pom.xml", "build.gradle", "build.gradle.kts",
}
LANGUAGES = {
    "py": "Python", "js": "JavaScript", "jsx": "JavaScript", "mjs": "JavaScript",
    "ts": "TypeScript", "tsx": "TypeScript", "go": "Go", "rs": "Rust", "java": "Java",
    "kt": "Kotlin", "swift": "Swift", "c": "C", "h": "C", "cpp": "C++", "cc": "C++",
    "hpp": "C++", "cs": "C#", "rb": "Ruby", "php": "PHP", "scala": "Scala",
    "dart": "Dart", "lua": "Lua", "r": "R", "jl": "Julia", "ex": "Elixir",
    "hs": "Haskell", "sh": "Shell", "sql": "SQL", "html": "HTML", "css": "CSS",
    "scss": "CSS", "vue": "Vue", "svelte": "Svelte", "ipynb": "Jupyter Notebook",
}


# --- GitHub API lookups ---


class LookupSkipped(Exception):
    """A lookup the budget couldn't afford."""


def can_afford(kind):
    # Once the hour window has reset, the last count is stale: allow the
    # call, and its response tells us the new count. Without this, skipping
    # every call would mean never seeing a fresh count, and skipping forever.
    if rate_limit["remaining"] is None or time.time() >= rate_limit["reset"]:
        return True
    return rate_limit["remaining"] > RESERVE[kind]


def github_get(path, kind):
    """GET an API path for a kind of lookup (user, commit, repo). Returns the
    JSON body, or None on 404 (deleted user, private or removed repo). Raises
    LookupSkipped if the budget can't afford it; other errors raise too."""
    if not can_afford(kind):
        raise LookupSkipped(kind)
    resp = github.get(f"https://api.github.com{path}", timeout=API_TIMEOUT_S)
    if "X-RateLimit-Remaining" in resp.headers:
        rate_limit["remaining"] = int(resp.headers["X-RateLimit-Remaining"])
        rate_limit["reset"] = float(resp.headers["X-RateLimit-Reset"])
    if resp.status_code == 404:
        return None
    resp.raise_for_status()
    return resp.json()


@functools.lru_cache(maxsize=CACHE_SIZE)
def get_user(login):
    """The parts of a profile the enricher uses, or None if the account is
    gone. Cached per user, "no location" included: one call per user, not per
    event. Errors and budget skips raise, and lru_cache doesn't cache them,
    so they're retried the next time the user appears. A cache hit costs no
    call, so it's served even when the budget is low."""
    user = github_get(f"/users/{login}", "user")
    if user is None:
        return None
    return {
        key: user.get(key)
        for key in ("type", "location", "created_at", "followers", "public_repos", "company")
    }


def get_commit(repo, sha):
    """The parts of a commit the enricher uses, or None if it's gone. Push
    payloads no longer list commits, only the head SHA, so this is one call
    per push. Not cached: every push has a new SHA."""
    commit = github_get(f"/repos/{repo}/commits/{sha}", "commit")
    if commit is None:
        return None
    return {
        "message": commit["commit"]["message"],
        "parent_count": len(commit.get("parents") or []),
        "additions": commit["stats"]["additions"],
        "deletions": commit["stats"]["deletions"],
        # GitHub lists at most 300 files per commit page
        "files": [file["filename"] for file in commit.get("files") or []],
        "verified": commit["commit"].get("verification", {}).get("verified"),
    }


@functools.lru_cache(maxsize=CACHE_SIZE)
def get_repo(repo):
    """The parts of a repository the enricher uses, or None if it's private
    or gone. Cached per repo."""
    data = github_get(f"/repos/{repo}", "repo")
    if data is None:
        return None
    return {
        "language": data.get("language"),
        "topics": data.get("topics") or [],
        "stars": data.get("stargazers_count"),
        "default_branch": data.get("default_branch"),
    }


def lookup(lookups, kind, get, *args):
    """Run one lookup into lookups[kind]. A budget skip is recorded in
    lookups["skipped"]; a failed call is logged. Either way the field stays None."""
    try:
        lookups[kind] = get(*args)
    except LookupSkipped:
        lookups["skipped"].append(kind)
    except requests.RequestException as e:
        print(f"⚠️ {kind} lookup failed for {args}: {e}")


def fetch_lookups(event):
    """Make the API calls this event needs, in priority order: user, commit,
    repo. Bots are never looked up."""
    lookups = {"user": None, "commit": None, "repo": None, "skipped": []}
    if event["actor"]["login"].endswith("[bot]"):
        return lookups
    repo = event["repo"]["name"]
    lookup(lookups, "user", get_user, event["actor"]["login"])
    head = event["payload"].get("head") if event["type"] == "PushEvent" else None
    if head:
        lookup(lookups, "commit", get_commit, repo, head)
    lookup(lookups, "repo", get_repo, repo)
    return lookups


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
    # A guess; enrich() replaces it with the real answer when the repo was looked up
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


# --- Lookup feature rules: each takes an API response, returns a dict ---


def user_features(user, event_time):
    created = parse_time(user["created_at"])
    age_days = (event_time - created).days  # age when the event happened
    return {
        "account_age_days": age_days,
        "is_newcomer": age_days < NEWCOMER_DAYS,
        "followers": user["followers"],
        "public_repos": user["public_repos"],
        "has_company": bool(user["company"]),
    }


def message_features(message):
    """Rules on the commit message: Conventional Commit type, merge, revert,
    WIP, issue references and co-authors."""
    subject, _, body = message.partition("\n")
    conventional = CONVENTIONAL.match(subject.lower())
    commit_type = conventional.group(1) if conventional else None
    is_revert = subject.startswith("Revert ") or commit_type == "revert"
    return {
        "commit_type": commit_type if commit_type in COMMIT_TYPES else "other",
        "is_breaking": bool(conventional and conventional.group(3)) or bool(BREAKING_FOOTER.search(body)),
        "is_revert": is_revert,
        "is_wip": bool(WIP.search(subject)),
        "issue_refs": sorted({int(number) for number in ISSUE_REF.findall(message)}),
        "co_author_count": len(CO_AUTHOR.findall(body)),
        "subject_length": len(subject),
        "body_length": len(body.strip()),
        "has_panic_word": bool(PANIC.search(message)),
    }


def size_bucket(lines):
    if lines < 10:
        return "S"
    if lines < 100:
        return "M"
    if lines < 1000:
        return "L"
    return "XL"


def commit_features(commit):
    """Rules on the head commit: message, size, which kinds of files it touches."""
    paths = [path.lower() for path in commit["files"]]
    names = [path.rsplit("/", 1)[-1] for path in paths]
    extensions = [name.rsplit(".", 1)[-1] for name in names if "." in name]
    features = message_features(commit["message"])
    features["is_merge"] = commit["parent_count"] >= 2 or commit["message"].startswith("Merge ")
    features.update({
        "additions": commit["additions"],
        "deletions": commit["deletions"],
        "files_changed": len(paths),  # at most 300
        "size_bucket": size_bucket(commit["additions"] + commit["deletions"]),
        "touches_tests": any(TEST_PATH.search(path) for path in paths),
        "docs_only": bool(paths) and all(
            path.endswith((".md", ".rst")) or path.startswith("docs/") or "/docs/" in path
            for path in paths
        ),
        "deps_bump": any(name in DEPENDENCY_FILES for name in names),  # a dependency file changed
        "ci_change": any(path.startswith(".github/workflows/") for path in paths),
        "file_languages": sorted({LANGUAGES[ext] for ext in extensions if ext in LANGUAGES}),
        "is_signed": commit["verified"],
    })
    return features


def panic(features):
    """A push is panic if its message has a panic word, it's a revert, or it
    went to a hotfix/ branch. None when the commit couldn't be fetched and
    the branch doesn't settle it."""
    if features.get("branch_prefix") == "hotfix":
        return True
    if "has_panic_word" not in features:
        return None
    return features["has_panic_word"] or features["is_revert"]


def enrich(event, ingest_time, lookups):
    """Turn one raw GitHub event plus its API lookups into an enriched event
    (a flat dict). Pure: the same inputs always give the same output."""
    event_time = parse_time(event["created_at"])
    actor = event["actor"]["login"]
    org = event.get("org")
    user = lookups["user"]
    is_push = event["type"] == "PushEvent"

    location_raw = user["location"] if user else None
    location = match_location(location_raw)
    features = type_features(event)
    features["location_raw"] = location_raw
    features["lookups_skipped"] = lookups["skipped"]
    if user:
        features.update(user_features(user, event_time))
    if lookups["commit"]:
        features.update(commit_features(lookups["commit"]))
    repo = lookups["repo"]
    if repo:
        features["repo_topics"] = repo["topics"]
        features["repo_stars"] = repo["stars"]
        features["default_branch"] = repo["default_branch"]
        if "pushed_to_default_branch" in features:
            features["pushed_to_default_branch"] = features["branch"] == repo["default_branch"]

    return {
        "id": int(event["id"]),
        "event_time": to_iso(event_time),
        "ingest_time": to_iso(ingest_time),
        "delay_s": int((ingest_time - event_time).total_seconds()),
        "event_type": event["type"],
        "action": event["payload"].get("action"),  # None for push/create/delete
        "actor": actor,
        # The profile's type confirms bots without the [bot] suffix
        "is_bot": actor.endswith("[bot]") or bool(user and user["type"] == "Bot"),
        "repo": event["repo"]["name"],
        "repo_language": repo["language"] if repo else None,
        "org": org["login"] if org else None,
        **location,
        **local_time_features(event_time, location),
        "is_panic": panic(features) if is_push else None,
        "features": features,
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
        # Each event can now wait on API calls. Small batches keep one batch
        # well inside max_poll_interval_ms (5 min); past that Kafka assumes
        # the enricher died, and the batch is re-read and re-looked-up.
        max_poll_records=50,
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
            located = 0
            skipped = 0
            for records in batches.values():
                for msg in records:
                    # Kafka's message timestamp is when the poller saw the event
                    ingest_time = datetime.datetime.fromtimestamp(
                        msg.timestamp / 1000, tz=datetime.timezone.utc
                    )
                    enriched = enrich(msg.value, ingest_time, fetch_lookups(msg.value))
                    producer.send(ENRICHED_TOPIC, key=enriched["repo"], value=enriched)
                    count += 1
                    bots += enriched["is_bot"]
                    located += enriched["location_confidence"] != "none"
                    skipped += bool(enriched["features"]["lookups_skipped"])

            producer.flush()
            consumer.commit()
            print(
                f"✨ Enriched {count} events ({bots} by bots, {located} located, "
                f"{skipped} with lookups skipped; rate limit left: {rate_limit['remaining']})"
            )

    except KeyboardInterrupt:
        print("\n🛑 Enricher stopped.")
    finally:
        consumer.close()
        producer.close()


if __name__ == "__main__":
    main()
