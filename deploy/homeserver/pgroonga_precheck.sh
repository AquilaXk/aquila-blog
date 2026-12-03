#!/usr/bin/env bash

set -euo pipefail

# Prevent child commands from consuming the parent ssh heredoc stdin.
exec </dev/null

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE_FILE="${SCRIPT_DIR}/docker-compose.prod.yml"
ENV_FILE="${SCRIPT_DIR}/.env.prod"
TARGET_DB_NAME="unknown"
# Arbitrary operator-tuned readiness wait (1..300s) for db_1 container recreate during DB_IMAGE rollout.
DB_READY_ATTEMPTS="${AQUILA_PGROONGA_PRECHECK_DB_READY_ATTEMPTS:-30}"
MAX_DB_READY_ATTEMPTS=300
SERVICE_ENV_MATERIALIZED="false"

compose() {
  if [[ "${SERVICE_ENV_MATERIALIZED}" != "true" ]]; then
    bash "${SCRIPT_DIR}/materialize_service_env.sh" "${ENV_FILE}"
    SERVICE_ENV_MATERIALIZED="true"
  fi
  BACK_BLUE_IMAGE="${STAGED_BACK_IMAGE}" \
    BACK_GREEN_IMAGE="${STAGED_BACK_IMAGE}" \
    BACK_READ_IMAGE="${STAGED_BACK_IMAGE}" \
    BACK_ADMIN_IMAGE="${STAGED_BACK_IMAGE}" \
    BACK_WORKER_IMAGE="${STAGED_BACK_IMAGE}" \
    docker compose --env-file "${ENV_FILE}" -f "${COMPOSE_FILE}" "$@"
}

env_value() {
  local key="$1"
  awk -F= -v key="${key}" '
    $1 == key {
      value = substr($0, index($0, "=") + 1)
      gsub(/\r/, "", value)
      print value
    }
  ' "${ENV_FILE}" | tail -n 1
}

trim_quotes() {
  local value="$1"
  value="${value%\"}"
  value="${value#\"}"
  value="${value%\'}"
  value="${value#\'}"
  echo "${value}"
}

one_line_file() {
  local path="$1"
  tr '\r\n' ' ' < "${path}" | xargs || true
}

require_digest_image_value() {
  local key="$1"
  local value="$2"
  if [[ -z "${value}" ]]; then
    pgroonga_precheck_fail "staged_back_image_missing" "required image value is missing: ${key}"
  fi
  if [[ "${value}" == *":latest" || "${value}" == *":latest@"* ]]; then
    pgroonga_precheck_fail "staged_back_image_latest_forbidden" "latest tag is not allowed for ${key}: ${value}"
  fi
  if [[ ! "${value}" =~ ^[^[:space:]@]+@sha256:[a-fA-F0-9]{64}$ ]]; then
    pgroonga_precheck_fail "staged_back_image_not_digest" "STAGED_BACK_IMAGE must be pinned by sha256 digest value=${value}"
  fi
}

require_staged_back_image() {
  require_digest_image_value "STAGED_BACK_IMAGE" "${STAGED_BACK_IMAGE:-}"
}

resolve_target_db_name() {
  local db_name
  local db_base_name

  db_name="$(trim_quotes "$(env_value "CUSTOM_PROD_DBNAME")")"
  if [[ -n "${db_name}" ]]; then
    echo "${db_name}"
    return
  fi

  db_base_name="$(trim_quotes "$(env_value "DB_BASE_NAME")")"
  if [[ -n "${db_base_name}" ]]; then
    echo "${db_base_name}_prod"
    return
  fi

  echo "blog_prod"
}

pgroonga_precheck_fail() {
  local code="$1"
  local detail="$2"
  echo "::error title=PGroonga precheck failed::[PGROONGA_PRECHECK_FAILED] code=${code} db=${TARGET_DB_NAME} detail=${detail}"
  echo "[PGROONGA_PRECHECK_FAILED] code=${code} db=${TARGET_DB_NAME} detail=${detail}" >&2
  exit 1
}

run_pgroonga_query() {
  local out_var="$1"
  local sql="$2"
  local stdout_file
  local stderr_file
  local stdout_one_line
  local stderr_one_line
  local normalized_output

  stdout_file="$(mktemp)"
  stderr_file="$(mktemp)"

  if ! compose exec -T db_1 sh -lc 'psql -U postgres -d "$1" -tAc "$2"' _ "${TARGET_DB_NAME}" "${sql}" >"${stdout_file}" 2>"${stderr_file}"; then
    stdout_one_line="$(one_line_file "${stdout_file}")"
    stderr_one_line="$(one_line_file "${stderr_file}")"
    echo "[PGROONGA_QUERY_EXEC_FAILED] db=${TARGET_DB_NAME} sql=${sql} stdout=${stdout_one_line:-empty} stderr=${stderr_one_line:-empty}" >&2
    rm -f "${stdout_file}" "${stderr_file}"
    return 1
  fi

  # Accept only boolean tokens. Ignore any accidental stdout pollution from helpers.
  normalized_output="$(
    tr -d '\r' < "${stdout_file}" \
      | awk '/^[[:space:]]*[tf][[:space:]]*$/ { gsub(/[[:space:]]/, ""); value=$0 } END { print value }'
  )"
  rm -f "${stdout_file}" "${stderr_file}"
  printf -v "${out_var}" '%s' "${normalized_output}"
  return 0
}

wait_for_db_ready() {
  local attempt
  for (( attempt = 1; attempt <= DB_READY_ATTEMPTS; attempt++ )); do
    if compose exec -T db_1 sh -lc 'pg_isready -h 127.0.0.1 -p 5432 -U postgres -d "$1" >/dev/null 2>&1 && psql -U postgres -d "$1" -v ON_ERROR_STOP=1 -tAc "SELECT 1;" >/dev/null 2>&1' _ "${TARGET_DB_NAME}"; then
      return 0
    fi
    if (( attempt < DB_READY_ATTEMPTS )); then
      sleep 1
    fi
  done
  return 1
}

main() {
  local startup_stderr
  local startup_stderr_one_line

  if [[ ! -f "${ENV_FILE}" ]]; then
    pgroonga_precheck_fail "env_file_missing" "missing env file=${ENV_FILE}"
  fi

  TARGET_DB_NAME="$(resolve_target_db_name)"
  if [[ ! "${TARGET_DB_NAME}" =~ ^[A-Za-z_][A-Za-z0-9_]{0,62}$ ]]; then
    pgroonga_precheck_fail "invalid_target_db_name" "unsafe_target_db_name"
  fi
  require_staged_back_image
  if [[ ! "${DB_READY_ATTEMPTS}" =~ ^[1-9][0-9]*$ ]] || (( DB_READY_ATTEMPTS > MAX_DB_READY_ATTEMPTS )); then
    pgroonga_precheck_fail "invalid_db_ready_attempts" "invalid_attempts=${DB_READY_ATTEMPTS}"
  fi

  echo "pgroonga precheck target db=${TARGET_DB_NAME}"
  startup_stderr="$(mktemp)"
  if ! compose up -d db_1 >/dev/null 2>"${startup_stderr}"; then
    startup_stderr_one_line="$(one_line_file "${startup_stderr}")"
    rm -f "${startup_stderr}"
    pgroonga_precheck_fail "db_start_failed" "compose_up_failed stderr=${startup_stderr_one_line:-empty}"
  fi
  rm -f "${startup_stderr}"

  if ! wait_for_db_ready; then
    pgroonga_precheck_fail "db_not_ready" "postgres_not_ready_after_${DB_READY_ATTEMPTS}s"
  fi

  echo "pgroonga install attempt"
  if ! compose exec -T db_1 sh -lc 'psql -U postgres -d "$1" -v ON_ERROR_STOP=1 -c "CREATE EXTENSION IF NOT EXISTS pgroonga;"' _ "${TARGET_DB_NAME}"; then
    pgroonga_precheck_fail "install_failed" "create_extension_failed"
  fi

  PGROONGA_EXT_OK=""
  if ! run_pgroonga_query PGROONGA_EXT_OK "SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname='pgroonga');"; then
    pgroonga_precheck_fail "extension_check_exec_failed" "query_exec_failed"
  fi
  echo "pgroonga extension check result: ${PGROONGA_EXT_OK:-empty}"
  if [[ "${PGROONGA_EXT_OK}" != "t" ]]; then
    pgroonga_precheck_fail "extension_missing" "pg_extension_not_found value=${PGROONGA_EXT_OK:-empty}"
  fi

  PGROONGA_OP_OK=""
  if ! run_pgroonga_query PGROONGA_OP_OK "SELECT (ARRAY['ping'::text, 'pong'::text] &@~ 'ping');"; then
    pgroonga_precheck_fail "operator_check_exec_failed" "query_exec_failed"
  fi
  echo "pgroonga operator check result: ${PGROONGA_OP_OK:-empty}"
  if [[ "${PGROONGA_OP_OK}" != "t" ]]; then
    pgroonga_precheck_fail "operator_failed" "andatilde_operator_check_failed value=${PGROONGA_OP_OK:-empty}"
  fi

  echo "pgroonga precheck passed"
}

main "$@"
