#!/usr/bin/env bash
set -euo pipefail

repo_root="$(git rev-parse --show-toplevel)"
cd "${repo_root}"

guard="tools/guards/check-forbidden-tracked-files.sh"
readme_blob="$(git rev-parse HEAD:README.md)"
git_common_objects="$(cd "$(git rev-parse --git-common-dir)" && pwd)/objects"
tmp_objects_dir="$(mktemp -d)"
guard_output="$(mktemp)"
trap 'rm -rf "${guard_output}" "${tmp_objects_dir}"' EXIT

create_temp_blob() {
  printf '%s\n' "$1" | GIT_OBJECT_DIRECTORY="${tmp_objects_dir}" git hash-object -w --stdin
}

run_with_temp_index() {
  local command="$1"
  local tmp_index
  tmp_index="$(mktemp)"
  GIT_INDEX_FILE="${tmp_index}" git read-tree HEAD
  GIT_INDEX_FILE="${tmp_index}" git rm -r --cached --ignore-unmatch front >/dev/null
  GIT_INDEX_FILE="${tmp_index}" git rm -r --cached --ignore-unmatch docs/legal >/dev/null
  GIT_INDEX_FILE="${tmp_index}" git rm -r --cached --ignore-unmatch infra >/dev/null
  GIT_INDEX_FILE="${tmp_index}" git rm -r --cached --ignore-unmatch .github/pull_request_template.md tools/templates >/dev/null
  set +e
  GIT_INDEX_FILE="${tmp_index}" \
    GIT_OBJECT_DIRECTORY="${tmp_objects_dir}" \
    GIT_ALTERNATE_OBJECT_DIRECTORIES="${git_common_objects}" \
    bash -c "${command}"
  local status=$?
  set -e
  rm -f "${tmp_index}"
  return "${status}"
}

if ! bash "${guard}"; then
  echo "[test] expected current tracked files to pass forbidden-doc guard" >&2
  exit 1
fi

if run_with_temp_index "git update-index --add --cacheinfo 100644 '${readme_blob}' docs/leak.md && bash '${guard}' >'${guard_output}' 2>&1"; then
  echo "[test] expected tracked docs/leak.md to be rejected" >&2
  exit 1
fi

if ! run_with_temp_index "git update-index --add --cacheinfo 100644 '${readme_blob}' docs/design/contract.md && bash '${guard}' >'${guard_output}' 2>&1"; then
  echo "[test] expected tracked docs/design/contract.md to be allowed" >&2
  exit 1
fi

if ! run_with_temp_index "git update-index --add --cacheinfo 100644 '${readme_blob}' docs/ops/security-incident-runbook.md && bash '${guard}' >'${guard_output}' 2>&1"; then
  echo "[test] expected tracked docs/ops/security-incident-runbook.md to be allowed" >&2
  exit 1
fi

if ! run_with_temp_index "git update-index --add --cacheinfo 100644 '${readme_blob}' docs/ops/cloud-transfer-limits-and-recovery.md && bash '${guard}' >'${guard_output}' 2>&1"; then
  echo "[test] expected tracked docs/ops/cloud-transfer-limits-and-recovery.md to be allowed" >&2
  exit 1
fi

if run_with_temp_index "git update-index --add --cacheinfo 100644 '${readme_blob}' back/new-report.md && bash '${guard}' >'${guard_output}' 2>&1"; then
  echo "[test] expected tracked back/new-report.md to be rejected" >&2
  exit 1
fi

if run_with_temp_index "git update-index --add --cacheinfo 100644 '${readme_blob}' docs/leak.md && bash '${guard}' --staged >'${guard_output}' 2>&1"; then
  echo "[test] expected staged docs/leak.md to be rejected" >&2
  exit 1
fi

if ! run_with_temp_index "git update-index --add --cacheinfo 100644 '${readme_blob}' docs/design/contract.md && bash '${guard}' --staged >'${guard_output}' 2>&1"; then
  echo "[test] expected staged docs/design/contract.md to be allowed" >&2
  exit 1
fi

if run_with_temp_index "git update-index --add --cacheinfo 100644 '${readme_blob}' front/docs/design/contract.md && bash '${guard}' --staged >'${guard_output}' 2>&1"; then
  echo "[test] expected staged front/docs/design/contract.md to be rejected" >&2
  exit 1
fi

if run_with_temp_index "git update-index --add --cacheinfo 100644 '${readme_blob}' front/docs/design/nested/contract.md && bash '${guard}' --staged >'${guard_output}' 2>&1"; then
  echo "[test] expected staged nested front/docs/design markdown to be rejected" >&2
  exit 1
fi

if ! run_with_temp_index "git update-index --add --cacheinfo 100644 '${readme_blob}' docs/ops/security-incident-runbook.md && bash '${guard}' --staged >'${guard_output}' 2>&1"; then
  echo "[test] expected staged docs/ops/security-incident-runbook.md to be allowed" >&2
  exit 1
fi

if ! run_with_temp_index "git update-index --add --cacheinfo 100644 '${readme_blob}' docs/ops/cloud-transfer-limits-and-recovery.md && bash '${guard}' --staged >'${guard_output}' 2>&1"; then
  echo "[test] expected staged docs/ops/cloud-transfer-limits-and-recovery.md to be allowed" >&2
  exit 1
fi

if ! run_with_temp_index "git update-index --add --cacheinfo 100644 '${readme_blob}' TODO.md && bash '${guard}' --staged >'${guard_output}' 2>&1"; then
  echo "[test] expected staged TODO.md to be allowed" >&2
  exit 1
fi

if ! run_with_temp_index "git update-index --add --cacheinfo 100644 '${readme_blob}' THIRD_PARTY_NOTICES.md && bash '${guard}' >'${guard_output}' 2>&1"; then
  echo "[test] expected tracked THIRD_PARTY_NOTICES.md to be allowed" >&2
  exit 1
fi

if ! run_with_temp_index "git update-index --add --cacheinfo 100644 '${readme_blob}' THIRD_PARTY_NOTICES.md && bash '${guard}' --staged >'${guard_output}' 2>&1"; then
  echo "[test] expected staged THIRD_PARTY_NOTICES.md to be allowed" >&2
  exit 1
fi

for forbidden_path in \
  ".agents/rules/domain.md" \
  ".agents/hooks.json" \
  ".gemini/GEMINI.md" \
  ".gemini/settings.json" \
  ".coderabbit.yaml" \
  "docs/design/obsidian-notes.md" \
  "docs/design/CLAUDE.md" \
  "back/.coderabbit.yaml" \
  "back/.claude/settings.json"
do
  if run_with_temp_index "git update-index --add --cacheinfo 100644 '${readme_blob}' '${forbidden_path}' && bash '${guard}' >'${guard_output}' 2>&1"; then
    echo "[test] expected tracked ${forbidden_path} to be rejected" >&2
    exit 1
  fi
  if run_with_temp_index "git update-index --add --cacheinfo 100644 '${readme_blob}' '${forbidden_path}' && bash '${guard}' --staged >'${guard_output}' 2>&1"; then
    echo "[test] expected staged ${forbidden_path} to be rejected" >&2
    exit 1
  fi
done

if run_with_temp_index "git update-index --add --cacheinfo 100644 '${readme_blob}' 'docs/obsidian-notes.md' && bash '${guard}' >'${guard_output}' 2>&1"; then
  echo "[test] expected docs/obsidian-notes.md to be rejected" >&2
  exit 1
fi
dup_count="$(grep -cF ' - docs/obsidian-notes.md' "${guard_output}" || true)"
if [[ "${dup_count}" -ne 1 ]]; then
  echo "[test] expected docs/obsidian-notes.md to be reported once, got ${dup_count}" >&2
  cat "${guard_output}" >&2
  exit 1
fi

commercial_app_blob="$(create_temp_blob "Styled after Obsidian Live Preview.")"
commercial_korean_blob="$(create_temp_blob "Obsidian에서 참고한 편집기 동작과 CodeRabbit을 통한 리뷰.")"
commercial_url_blob="$(create_temp_blob "See https://www.notion.so/example for reference.")"
ai_trailer_blob="$(create_temp_blob "Co-Authored-By: Claude <noreply@example.com>")"
ai_tool_blob="$(create_temp_blob "Verified with CodeRabbit review.")"
ai_bare_url_blob="$(create_temp_blob "Draft link: https://claude.ai")"
clean_doc_blob="$(create_temp_blob "CommonMark and GFM specification notes.")"

for bad_blob in "${commercial_app_blob}" "${commercial_korean_blob}" "${commercial_url_blob}" "${ai_trailer_blob}" "${ai_tool_blob}" "${ai_bare_url_blob}"; do
  if run_with_temp_index "git update-index --add --cacheinfo 100644 '${bad_blob}' docs/design/hygiene-check.md && LC_ALL=en_US.UTF-8 bash '${guard}' >'${guard_output}' 2>&1"; then
    echo "[test] expected tracked hygiene violation blob ${bad_blob} to be rejected" >&2
    exit 1
  fi
  if run_with_temp_index "git update-index --add --cacheinfo 100644 '${bad_blob}' docs/design/hygiene-check.md && LC_ALL=en_US.UTF-8 bash '${guard}' --staged >'${guard_output}' 2>&1"; then
    echo "[test] expected staged hygiene violation blob ${bad_blob} to be rejected" >&2
    exit 1
  fi
done

if ! run_with_temp_index "git update-index --add --cacheinfo 100644 '${clean_doc_blob}' 'docs/design/note[1].md' && bash '${guard}' --staged >'${guard_output}' 2>&1"; then
  echo "[test] expected clean staged glob-character filename to be allowed" >&2
  cat "${guard_output}" >&2
  exit 1
fi

if run_with_temp_index "git update-index --add --cacheinfo 100644 '${commercial_korean_blob}' 'docs/design/note[1].md' && bash '${guard}' --staged >'${guard_output}' 2>&1"; then
  echo "[test] expected bad content in glob-character filename to be rejected" >&2
  exit 1
fi

if run_with_temp_index "git update-index --add --cacheinfo 100644 '${clean_doc_blob}' ':(exclude)README.md' && bash '${guard}' --staged >'${guard_output}' 2>&1"; then
  echo "[test] expected non-allowlisted :(exclude)README.md to be rejected by markdown policy" >&2
  exit 1
fi
if grep -qF 'CHANGELOG.md' "${guard_output}" || grep -qF 'check-forbidden-tracked-files.sh' "${guard_output}"; then
  echo "[test] staged literal pathspec must not leak into exempt repository files" >&2
  cat "${guard_output}" >&2
  exit 1
fi

if ! run_with_temp_index "git update-index --add --cacheinfo 100644 '${clean_doc_blob}' docs/design/hygiene-check.md && bash '${guard}' >'${guard_output}' 2>&1"; then
  echo "[test] expected clean tracked docs/design/hygiene-check.md to be allowed" >&2
  cat "${guard_output}" >&2
  exit 1
fi

if ! run_with_temp_index "git update-index --add --cacheinfo 100644 '${clean_doc_blob}' docs/design/hygiene-check.md && bash '${guard}' --staged >'${guard_output}' 2>&1"; then
  echo "[test] expected clean staged docs/design/hygiene-check.md to be allowed" >&2
  cat "${guard_output}" >&2
  exit 1
fi

if ! run_with_temp_index "git update-index --add --cacheinfo 100644 '${commercial_app_blob}' THIRD_PARTY_NOTICES.md && bash '${guard}' >'${guard_output}' 2>&1"; then
  echo "[test] expected THIRD_PARTY_NOTICES.md to stay exempt from content hygiene scan (tracked)" >&2
  cat "${guard_output}" >&2
  exit 1
fi

if ! run_with_temp_index "git update-index --add --cacheinfo 100644 '${commercial_app_blob}' THIRD_PARTY_NOTICES.md && bash '${guard}' --staged >'${guard_output}' 2>&1"; then
  echo "[test] expected THIRD_PARTY_NOTICES.md to stay exempt from content hygiene scan (--staged)" >&2
  cat "${guard_output}" >&2
  exit 1
fi

echo "[test] forbidden tracked docs guard passed"
