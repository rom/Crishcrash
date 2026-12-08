#!/usr/bin/env bash
# Fetches and builds every game of the arcade catalog and installs it into
# the games directory, where the launcher finds it (GAMES_DIR/<id>/...).
#
# Usage: scripts/build-games.sh [-c CONFIG] [-o GAMES_DIR] [-w WORK_DIR] [-u] [GAME_ID...]
#   -c CONFIG    arcade configuration with the catalog   (default: configs/arcade.json)
#   -o DIR       install directory                       (default: ./games)
#   -w DIR       where sources are cloned and built      (default: ./build/games-src)
#   -u           update existing checkouts (git fetch) before building
#   GAME_ID...   only these games (default: all games with a "source")
#
# Requirements: git, go (>= the version each game needs; GOTOOLCHAIN=auto
# downloads newer toolchains), make, and node/npm for Wizard Pinball.
# Builds run as the invoking user; never run this script as root.
set -euo pipefail

here=$(cd "$(dirname "$0")/.." && pwd)
config=$here/configs/arcade.json
out=$here/games
work=$here/build/games-src
update=0
while getopts "c:o:w:uh" o; do
  case "$o" in
    c) config=$OPTARG ;;
    o) out=$OPTARG ;;
    w) work=$OPTARG ;;
    u) update=1 ;;
    *) sed -n '2,15p' "$0"; exit 1 ;;
  esac
done
shift $((OPTIND - 1))
[ "$(id -u)" -ne 0 ] || [ "${ALLOW_ROOT:-0}" = 1 ] || { echo "do not build as root (set ALLOW_ROOT=1 in throw-away containers)" >&2; exit 1; }
for c in git go make; do command -v "$c" >/dev/null || { echo "$c is required" >&2; exit 1; }; done

export CGO_ENABLED=0 GOFLAGS=-trimpath GOTOOLCHAIN=${GOTOOLCHAIN:-auto}
mkdir -p "$out" "$work"
out=$(cd "$out" && pwd)
work=$(cd "$work" && pwd)

# The catalog is read by the launcher itself (one source of truth).
table=$(cd "$here" && go run ./cmd/arcade -config "$config" -list-build)

wanted() {
  local id=$1; shift
  [ $# -eq 0 ] && return 0
  for w in "$@"; do [ "$w" = "$id" ] && return 0; done
  return 1
}

failed=()
while IFS=$'\t' read -r id repo ref build install; do
  [ -n "$id" ] || continue
  [ "$ref" = "-" ] && ref=""
  wanted "$id" "$@" || continue
  case "$id" in *[!a-z0-9-]*) echo "bad id $id" >&2; exit 1 ;; esac
  echo "==> $id"
  if [ "$repo" = "." ]; then
    src=$here
  else
    src=$work/$id
    if [ ! -d "$src/.git" ]; then
      args=(clone --quiet --depth 1)
      [ -n "$ref" ] && args+=(--branch "$ref")
      GIT_LFS_SKIP_SMUDGE=1 git "${args[@]}" -- "$repo" "$src"
    elif [ "$update" -eq 1 ]; then
      git -C "$src" fetch --quiet --depth 1 origin "${ref:-HEAD}"
      git -C "$src" checkout --quiet --force FETCH_HEAD
    fi
    echo "    $(git -C "$src" log -1 --format='%h %s')"
  fi

  if ! (cd "$src" && bash -c "$build") > "$work/$id.log" 2>&1; then
    echo "    build FAILED, see $work/$id.log" >&2
    tail -n 15 "$work/$id.log" | sed 's/^/    | /' >&2
    failed+=("$id")
    continue
  fi

  # Install into a fresh directory, then swap it in atomically.
  stage=$(mktemp -d "$out/.$id.XXXXXX")
  ok=1
  for pair in $install; do
    from=${pair%%:*} to=${pair#*:}
    case "$to" in /*|*..*) echo "    refusing install target $to" >&2; ok=0; break ;; esac
    if [ ! -e "$src/$from" ]; then echo "    missing build output $from" >&2; ok=0; break; fi
    mkdir -p "$stage/$(dirname "$to")"
    cp -R -- "$src/$from" "$stage/$to"
  done
  if [ "$ok" -ne 1 ]; then rm -rf "$stage"; failed+=("$id"); continue; fi
  chmod -R u=rwX,go=rX "$stage"
  if [ -d "$out/$id" ]; then mv "$out/$id" "$out/.$id.old"; fi
  mv "$stage" "$out/$id"
  rm -rf "$out/.$id.old"
  echo "    installed to $out/$id"
done <<< "$table"

if [ ${#failed[@]} -gt 0 ]; then
  echo "failed: ${failed[*]}" >&2
  exit 1
fi
echo "all games built"
