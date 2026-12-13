# One image for the pipeline; docker-compose.yml picks which script each
# container runs (poller.py, enricher.py, indexer.py or the api.py server).
FROM python:3.13-slim

# uv, pinned to the version used locally.
COPY --from=ghcr.io/astral-sh/uv:0.11.4 /uv /bin/uv

WORKDIR /app

# Install dependencies first, from the lockfile only. This layer is cached
# and only rebuilt when pyproject.toml or uv.lock change.
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev --no-install-project

COPY poller.py enricher.py indexer.py location.py api.py ./

# Use the project's virtualenv; print logs straight away instead of buffering.
ENV PATH="/app/.venv/bin:$PATH" \
    PYTHONUNBUFFERED=1
