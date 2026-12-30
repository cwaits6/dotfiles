#!/usr/bin/env bash
set -euo pipefail
DOTFILES="$(cd "$(dirname "$0")" && pwd)"
if ! command -v python3 >/dev/null 2>&1; then
  printf '%s\n' 'Python 3.9+ is required. Install it through your approved package source.' >&2
  exit 1
fi
exec python3 "$DOTFILES/scripts/setup.py" "$@"
