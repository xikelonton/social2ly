# syntax=docker/dockerfile:1
FROM python:3.12-slim AS base
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1 MEDIA_DIR=/data/media
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core && rm -rf /var/lib/apt/lists/*  && groupadd --system --gid 10001 hub && useradd --system --uid 10001 --gid hub --home /app hub  && mkdir -p /data/media && chown hub:hub /data/media
COPY requirements.txt .
RUN pip install -r requirements.txt

FROM base AS runtime
COPY alembic.ini ./
COPY alembic ./alembic
COPY app ./app
USER hub
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips=*", "--no-server-header"]

# Test image: same code + dev deps + tests (used by compose.test.yaml / CI only).
FROM runtime AS test
USER root
COPY requirements-dev.txt .
RUN pip install -r requirements-dev.txt
COPY pyproject.toml ./
COPY tests ./tests
COPY scripts ./scripts
USER hub
CMD ["python", "-m", "pytest", "-p", "no:logging", "-p", "no:cacheprovider"]
