# shellcheck shell=bash

# Merge comma-separated compose profile lists without mutating IFS or globbing.
merge_compose_profiles() {
  local raw="${1:-}"
  local normalized="${raw//$'\r'/}"
  normalized="${normalized//$'\n'/,}"

  local -a raw_profiles=()
  IFS=',' read -r -a raw_profiles <<< "${normalized}"

  local profile out=""
  if (( ${#raw_profiles[@]} > 0 )); then
    for profile in "${raw_profiles[@]}"; do
      profile="${profile//[[:space:]]/}"
      [[ -n "${profile}" ]] || continue
      [[ ",${out}," == *,"${profile}",* ]] && continue
      if [[ -z "${out}" ]]; then
        out="${profile}"
      else
        out="${out},${profile}"
      fi
    done
  fi
  printf '%s\n' "${out}"
}
