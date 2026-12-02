#!/bin/sh
# Minimal POSIX drop-user wrapper replacing the stale Go gosu binary with
# Debian's native util-linux setpriv. Supports the "user", "user:group",
# and ":group" forms used by official gosu and postgres docker-entrypoint.sh.
set -eu

if [ "$#" -lt 2 ]; then
  echo "usage: gosu user[:group] command [args...]" >&2
  exit 2
fi

user_spec="$1"
shift

if [ -z "${user_spec}" ] || [ "${user_spec}" = ":" ]; then
  echo "gosu: user specification must not be empty" >&2
  exit 2
fi

user_part="${user_spec%%:*}"
if [ "${user_spec}" != "${user_part}" ]; then
  group_part="${user_spec#*:}"
else
  group_part=""
fi

resolve_uid() {
  case "$1" in
    *[!0-9]*|"") id -u -- "$1" ;;
    *) printf '%s\n' "$1" ;;
  esac
}

resolve_gid() {
  case "$1" in
    *[!0-9]*|"") getent group -- "$1" | cut -d: -f3 ;;
    *) printf '%s\n' "$1" ;;
  esac
}

if [ -n "${user_part}" ]; then
  uid="$(resolve_uid "${user_part}")"
else
  uid="$(id -u)"
fi

if [ -n "${group_part}" ]; then
  gid="$(resolve_gid "${group_part}")"
  if [ -z "${gid}" ]; then
    echo "gosu: unknown group: ${group_part}" >&2
    exit 1
  fi
  init_groups_flag="--clear-groups"
else
  case "${user_part}" in
    *[!0-9]*|"")
      gid="$(id -g -- "${user_part}")"
      init_groups_flag="--init-groups"
      ;;
    *)
      gid="$(getent passwd -- "${uid}" | cut -d: -f4 || true)"
      if [ -n "${gid}" ]; then
        init_groups_flag="--init-groups"
      else
        gid="$(id -g)"
        init_groups_flag="--clear-groups"
      fi
      ;;
  esac
fi

passwd_entry="$(getent passwd -- "${uid}" || true)"
home_dir=""
if [ -n "${passwd_entry}" ]; then
  home_dir="$(printf '%s\n' "${passwd_entry}" | cut -d: -f6)"
fi
if [ -n "${home_dir}" ]; then
  export HOME="${home_dir}"
else
  export HOME="/"
fi

exec setpriv --reuid="${uid}" --regid="${gid}" "${init_groups_flag}" -- "$@"
