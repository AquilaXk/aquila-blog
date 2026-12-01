#!/usr/bin/env bash
set -euo pipefail

repo_root="$(git rev-parse --show-toplevel)"
cd "${repo_root}"

mode="${1:-tracked}"
if [[ "${mode}" != "tracked" && "${mode}" != "--staged" ]]; then
  echo "usage: $0 [tracked|--staged]" >&2
  exit 2
fi

is_allowed_markdown() {
  case "$1" in
    README.md|\
    CHANGELOG.md|\
    TODO.md|\
    SECURITY.md|\
    THIRD_PARTY_NOTICES.md|\
    back/PERF_SANITY_REPORT.md|\
    back/README.md|\
    back/REFACTORING_ROADMAP.md|\
    deploy/homeserver/HARDENING.md|\
    docs/README.md|\
    perf/k6/README.md|\
    perf/k6/cloud-launch-criteria.md|\
    docs/design/*.md|\
    docs/ops/*.md)
      return 0
      ;;
  esac

  return 1
}

is_content_scan_exempt() {
  case "$1" in
    THIRD_PARTY_NOTICES.md|\
    CHANGELOG.md|\
    tools/guards/check-forbidden-tracked-files.sh|\
    tools/test/check-forbidden-tracked-files.test.sh)
      return 0
      ;;
  esac

  return 1
}

is_forbidden_agent_path() {
  local file="$1"
  local base="${file##*/}"
  local matched=1
  shopt -s nocasematch
  case "${base}" in
    AGENTS.md|CLAUDE.md|GEMINI.md|CURSOR.md|COPILOT.md|.coderabbit.yaml|.coderabbit.yml|.aider*)
      matched=0
      ;;
  esac
  if [[ "${matched}" -ne 0 ]]; then
    case "/${file}/" in
      */.agents/*|*/.gemini/*|*/.cursor/*|*/.claude/*|*/.aider/*|*/.windsurf/*|*/.codex/*|*/.ai/*)
        matched=0
        ;;
    esac
  fi
  shopt -u nocasematch
  return "${matched}"
}

has_forbidden_commercial_path_token() {
  local matched=1
  shopt -s nocasematch
  case "$1" in
    *obsidian*|*notion*|*velog*|*tistory*|*evernote*|*typora*)
      matched=0
      ;;
  esac
  shopt -u nocasematch
  return "${matched}"
}

declare -a targets=()
declare -a content_targets=()
while IFS= read -r -d '' file; do
  path_forbidden=0
  if is_forbidden_agent_path "${file}"; then
    path_forbidden=1
  else
    case "${file}" in
      docs/*|*.md)
        if ! is_allowed_markdown "${file}"; then
          path_forbidden=1
        fi
        ;;
    esac
  fi

  if ! is_content_scan_exempt "${file}"; then
    if [[ "${path_forbidden}" -eq 0 ]] && has_forbidden_commercial_path_token "${file}"; then
      path_forbidden=1
    fi
    content_targets+=("${file}")
  fi

  if [[ "${path_forbidden}" -eq 1 ]]; then
    targets+=("${file}")
  fi
done < <(
  if [[ "${mode}" == "--staged" ]]; then
    git diff --cached --name-only --diff-filter=ACMR -z
  else
    git ls-files -z
  fi
)

# Run git grep under LC_ALL=C so Hangul particles (e.g. Obsidian에서) act as ASCII non-word boundaries.
# Split fixed-string word matches (-w -F) from regex rules (-E) to keep full-repo scans fast (~0.15s).
declare -a fixed_word_patterns=(
  -e "obsidian"
  -e "notion.so"
  -e "medium.com"
  -e "evernote"
  -e "typora"
  -e "velog"
  -e "tistory"
  -e "coderabbit"
  -e "chatgpt"
  -e "antigravity"
)
declare -a regex_patterns=(
  -e '(^|[^A-Za-z0-9_])codex[[:space:]]+cli([^A-Za-z0-9_]|$)'
  -e 'co[- ]authored[- ]by[[:space:]]*:.*(claude|anthropic|openai|codex|gemini|copilot|cursor|aider|chatgpt|windsurf)'
  -e '(generated|assisted)[- ]+(with|by)[[:space:]:]+.*(claude|anthropic|openai|codex|gemini|copilot|cursor|aider|chatgpt|windsurf)'
  -e 'https?://(chatgpt\.com|claude\.ai|gemini\.google\.com)(/|[^A-Za-z0-9_.-]|$)'
)

content_hits=""
grep_status=1

append_grep_result() {
  local run_status="$1"
  local run_hits="$2"
  if [[ "${run_status}" -gt 1 ]]; then
    content_hits="${run_hits}"
    grep_status="${run_status}"
    return 1
  fi
  if [[ "${run_status}" -eq 0 ]]; then
    grep_status=0
    if [[ -n "${content_hits}" ]]; then
      content_hits="${content_hits}"$'\n'"${run_hits}"
    else
      content_hits="${run_hits}"
    fi
  fi
  return 0
}

run_content_grep() {
  local literal_mode="$1"
  shift
  local hits status
  set +e
  if [[ "${literal_mode}" == "literal" ]]; then
    hits="$(LC_ALL=C git --literal-pathspecs grep --cached -I -i -n -w -F "${fixed_word_patterns[@]}" -- "$@" 2>&1)"
  else
    hits="$(LC_ALL=C git grep "$@" -I -i -n -w -F "${fixed_word_patterns[@]}" -- . \
      ':!THIRD_PARTY_NOTICES.md' \
      ':!CHANGELOG.md' \
      ':!tools/guards/check-forbidden-tracked-files.sh' \
      ':!tools/test/check-forbidden-tracked-files.test.sh' 2>&1)"
  fi
  status=$?
  set -e
  if ! append_grep_result "${status}" "${hits}"; then
    return 1
  fi

  set +e
  if [[ "${literal_mode}" == "literal" ]]; then
    hits="$(LC_ALL=C git --literal-pathspecs grep --cached -I -i -n -E "${regex_patterns[@]}" -- "$@" 2>&1)"
  else
    hits="$(LC_ALL=C git grep "$@" -I -i -n -E "${regex_patterns[@]}" -- . \
      ':!THIRD_PARTY_NOTICES.md' \
      ':!CHANGELOG.md' \
      ':!tools/guards/check-forbidden-tracked-files.sh' \
      ':!tools/test/check-forbidden-tracked-files.test.sh' 2>&1)"
  fi
  status=$?
  set -e
  append_grep_result "${status}" "${hits}"
}

if [[ "${mode}" == "--staged" ]]; then
  total_targets="${#content_targets[@]}"
  batch_size=200
  offset=0
  while [[ "${offset}" -lt "${total_targets}" ]]; do
    declare -a batch=("${content_targets[@]:offset:batch_size}")
    if ! run_content_grep literal "${batch[@]}"; then
      break
    fi
    offset=$((offset + batch_size))
  done
else
  if [[ -n "${GIT_INDEX_FILE:-}" ]]; then
    run_content_grep repo --cached || true
  else
    run_content_grep repo || true
  fi
fi

if [[ "${grep_status}" -gt 1 ]]; then
  echo "[guard] 본문 위생 검사 실행에 실패했습니다 (exit=${grep_status}):" >&2
  printf '%s\n' "${content_hits}" >&2
  exit 1
fi

if [[ "${#targets[@]}" -eq 0 && "${grep_status}" -eq 1 ]]; then
  exit 0
fi

if [[ "${#targets[@]}" -gt 0 ]]; then
  echo "[guard] 비허용 문서/AI tool metadata/상용 서비스명 파일이 감지되어 중단합니다." >&2
  for file in "${targets[@]}"; do
    echo " - ${file}" >&2
  done
  echo >&2
  echo "해결 방법:" >&2
  echo " 1) 추적 해제 또는 개명: git rm --cached <파일>" >&2
  echo " 2) ignore 반영 확인 후 다시 커밋" >&2
fi

if [[ "${grep_status}" -eq 0 ]]; then
  echo "[guard] 본문에 비허용 타 상용 서비스명 또는 AI 흔적이 감지되어 중단합니다." >&2
  printf '%s\n' "${content_hits}" >&2
fi

exit 1
