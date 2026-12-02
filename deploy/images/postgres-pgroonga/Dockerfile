# syntax=docker/dockerfile:1
# First-party PostgreSQL 18 + PGroonga runtime image for Aquila Blog Platform.
# Keeps Debian 13 (trixie) glibc collation and PG_MAJOR=18 / PGDATA=/var/lib/postgresql/18/docker
# parity with the live homeserver data volume while removing PostGIS/MeCab bloat and stale Go gosu.
# Upstream references:
# - https://github.com/docker-library/postgres (PostgreSQL License / MIT)
# - https://packages.groonga.org/debian/ (PostgreSQL License / LGPL-2.1)
FROM postgres:18@sha256:64c8b0d31e4ab6ea665e8426ea406a94bf52de3c05b3a4a8bf713704eefa9328

SHELL ["/bin/bash", "-o", "pipefail", "-c"]

ARG PGROONGA_VERSION=4.1.0-1
ARG GROONGA_APT_SOURCE_SHA256=3406de4b8965c44a0e793090efbb0996a1802930159e7aa3f31c97dbef127c34
ARG ARROW_APT_SOURCE_SHA256=4a83b9916a242e0267848f29bbb81303dac7ef1f2de654bf997194aefe693aaf

ENV PGROONGA_VERSION=${PGROONGA_VERSION} \
    POSTGRESQL_VERSION=18

RUN set -eux; \
    export DEBIAN_FRONTEND=noninteractive; \
    apt-get update; \
    apt-get upgrade -y --no-install-recommends; \
    apt-get install -y --no-install-recommends ca-certificates curl; \
    curl -fsSL --retry 5 --retry-all-errors --retry-max-time 120 \
      "https://packages.groonga.org/debian/groonga-apt-source-latest-trixie.deb" -o /tmp/groonga-apt-source.deb; \
    printf '%s  %s\n' "${GROONGA_APT_SOURCE_SHA256}" /tmp/groonga-apt-source.deb | sha256sum --check -; \
    curl -fsSL --retry 5 --retry-all-errors --retry-max-time 120 \
      "https://packages.apache.org/artifactory/arrow/debian/apache-arrow-apt-source-latest-trixie.deb" -o /tmp/arrow-apt-source.deb; \
    printf '%s  %s\n' "${ARROW_APT_SOURCE_SHA256}" /tmp/arrow-apt-source.deb | sha256sum --check -; \
    apt-get install -y --no-install-recommends /tmp/groonga-apt-source.deb /tmp/arrow-apt-source.deb; \
    rm -f /tmp/groonga-apt-source.deb /tmp/arrow-apt-source.deb; \
    apt-get update; \
    apt-get install -y --no-install-recommends \
      "postgresql-18-pgdg-pgroonga=${PGROONGA_VERSION}" \
      groonga-token-filter-stem; \
    apt-get purge -y --auto-remove curl; \
    rm -rf /var/lib/apt/lists/*; \
    rm -f /usr/local/bin/gosu

COPY --chmod=0755 gosu-setpriv.sh /usr/local/bin/gosu
COPY --chmod=0755 00-create-extra-databases.sh /docker-entrypoint-initdb.d/00-create-extra-databases.sh

LABEL org.opencontainers.image.title="Aquila Blog PostgreSQL 18 + PGroonga" \
      org.opencontainers.image.description="First-party PostgreSQL 18 (Debian trixie) runtime image with PGroonga full-text search and pg_stat_statements." \
      org.opencontainers.image.source="https://github.com/AquilaXk/aquila-blog" \
      org.opencontainers.image.licenses="PostgreSQL"

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD pg_isready -h 127.0.0.1 -p 5432 -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-postgres}" || exit 1

CMD ["postgres", "-c", "shared_preload_libraries=pg_stat_statements,auto_explain", "-c", "auto_explain.log_min_duration=1000"]
