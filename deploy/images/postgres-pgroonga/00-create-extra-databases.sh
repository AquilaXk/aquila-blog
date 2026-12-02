#!/usr/bin/env bash
# Creates comma-separated extra databases listed in POSTGRES_DATABASES during
# official PostgreSQL initdb so docker-compose.prod.yml stays compatible with
# the previous third-party image without a racy background subshell.
set -euo pipefail

if [[ -z "${POSTGRES_DATABASES:-}" ]]; then
  exit 0
fi

if [[ "${POSTGRES_DATABASES}" == *$'\n'* || "${POSTGRES_DATABASES}" == *$'\r'* ]]; then
  echo "[postgres-pgroonga] POSTGRES_DATABASES must be a single-line comma-separated list" >&2
  exit 1
fi

IFS=',' read -r -a requested_databases <<< "${POSTGRES_DATABASES}"
validated_databases=()
for raw_db in "${requested_databases[@]}"; do
  db="${raw_db#"${raw_db%%[![:space:]]*}"}"
  db="${db%"${db##*[![:space:]]}"}"
  if [[ -z "${db}" ]]; then
    continue
  fi
  if [[ ! "${db}" =~ ^[A-Za-z_][A-Za-z0-9_]{0,62}$ ]]; then
    echo "[postgres-pgroonga] invalid database name in POSTGRES_DATABASES: ${db}" >&2
    exit 1
  fi
  if [[ "${db}" == "postgres" || "${db}" == "${POSTGRES_DB:-}" ]]; then
    continue
  fi
  validated_databases+=("${db}")
done

if [[ "${#validated_databases[@]}" -eq 0 ]]; then
  exit 0
fi

for db in "${validated_databases[@]}"; do
  exists="$(
    psql -v ON_ERROR_STOP=1 --username "${POSTGRES_USER:-postgres}" --dbname postgres -tAc \
      "SELECT 1 FROM pg_database WHERE datname = '${db}';"
  )"
  if [[ "${exists}" != "1" ]]; then
    psql -v ON_ERROR_STOP=1 --username "${POSTGRES_USER:-postgres}" --dbname postgres -c \
      "CREATE DATABASE \"${db}\";"
  fi
done
