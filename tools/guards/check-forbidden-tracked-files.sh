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

has_forbidden_commercial_path_token() {
  local lower_path
  lower_path="$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')"
  case "${lower_path}" in
    *obsidian*|*notion*|*velog*|*tistory*|*evernote*|*typora*)
      return 0
      ;;
  esac
  return 1
}

declare -a targets=()
declare -a content_targets=()
while IFS= read -r -d '' file; do
  case "${file}" in
    docs/*)
      if ! is_allowed_markdown "${file}"; then
        targets+=("${file}")
      fi
      ;;
    AGENTS.md|CLAUDE.md|GEMINI.md|CURSOR.md|COPILOT.md|.agents|.agents/*|.gemini|.gemini/*|.cursor/*|.claude/*|.aider/*|.aider*|.windsurf/*|.codex/*|.ai/*|.coderabbit.yaml|.coderabbit.yml)
      targets+=("${file}")
      ;;
    *.md)
      if ! is_allowed_markdown "${file}"; then
        targets+=("${file}")
      fi
      ;;
  esac

  if ! is_content_scan_exempt "${file}"; then
    if has_forbidden_commercial_path_token "${file}"; then
      targets+=("${file}")
    fi
    content_targets+=("${file}")
  fi
done < <(
  if [[ "${mode}" == "--staged" ]]; then
    git diff --cached --name-only --diff-filter=ACMR -z
  else
    git ls-files -z
  fi
)

content_pattern='(^|[^[:alnum:]_])(obsidian|notion\.so|medium\.com|evernote|typora|velog|tistory|coderabbit|codex[[:space:]]+cli|chatgpt|antigravity)([^[:alnum:]_]|$)|co[- ]authored[- ]by[[:space:]]*:.*(claude|anthropic|openai|codex|gemini|copilot|cursor|aider|chatgpt|windsurf)|(generated|assisted)[- ]+(with|by)[[:space:]:]+.*(claude|anthropic|openai|codex|gemini|copilot|cursor|aider|chatgpt|windsurf)|https?://(chatgpt\.com|claude\.ai|gemini\.google\.com)/'

content_hits=""
grep_status=1
if [[ "${mode}" == "--staged" ]]; then
  if [[ "${#content_targets[@]}" -gt 0 ]]; then
    set +e
    content_hits="$(git grep --cached -I -i -n -E -e "${content_pattern}" -- "${content_targets[@]}" 2>&1)"
    grep_status=$?
    set -e
  fi
else
  declare -a grep_args=(-I -i -n -E -e "${content_pattern}")
  if [[ -n "${GIT_INDEX_FILE:-}" ]]; then
    grep_args=(--cached "${grep_args[@]}")
  fi
  set +e
  content_hits="$(git grep "${grep_args[@]}" -- . \
    ':!THIRD_PARTY_NOTICES.md' \
    ':!CHANGELOG.md' \
    ':!tools/guards/check-forbidden-tracked-files.sh' \
    ':!tools/test/check-forbidden-tracked-files.test.sh' 2>&1)"
  grep_status=$?
  set -e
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
