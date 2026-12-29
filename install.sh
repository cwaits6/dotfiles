#!/usr/bin/env bash
# Bootstrap these dotfiles on macOS or Ubuntu/Debian. Safe to re-run.
# Keep compatible with macOS's /bin/bash 3.2.
set -euo pipefail

DOTFILES="$(cd "$(dirname "$0")" && pwd)"
ZSH_CUSTOM="${ZSH_CUSTOM:-$HOME/.oh-my-zsh/custom}"
SKIPPED=()
EXCLUDE_FILE="${DOTFILES_EXCLUDE_FILE:-${XDG_CONFIG_HOME:-$HOME/.config}/dotfiles/exclude}"
SKILLS_SOURCE="$DOTFILES/skills"
SKILLS_ROOT="${XDG_DATA_HOME:-$HOME/.local/share}/dotfiles/skills"
CLAUDE_DIR="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
EXCLUDED_TOOLS=""

if [ -f "$EXCLUDE_FILE" ]; then
  EXCLUDED_TOOLS="$(sed 's/^[[:space:]]*//; s/[[:space:]]*$//; /^#/d; /^$/d' "$EXCLUDE_FILE")"
elif [ ! -d "$CLAUDE_DIR" ]; then
  EXCLUDED_TOOLS=claude
fi

excluded() {
  case $'\n'"$EXCLUDED_TOOLS"$'\n' in
    *$'\n'"$1"$'\n'*) return 0 ;;
    *) return 1 ;;
  esac
}

tool_name() {
  case "${1##*/}" in
    claude-code|claude-code@latest) printf '%s\n' claude ;;
    neovim) printf '%s\n' nvim ;;
    *) printf '%s\n' "${1##*/}" ;;
  esac
}

available_tools() {
  {
    printf '%s\n' zsh stow git curl zoxide fzf oh-my-zsh powerlevel10k \
      zsh-autosuggestions zsh-syntax-highlighting
    while IFS= read -r package; do tool_name "$package"; done < <(
      sed -nE 's/^(brew|cask) "([^"]+)".*/\2/p' "$DOTFILES/Brewfile"
    )
  } | sort -u
}

configure() {
  local selection tool normalized
  local -a chosen
  printf 'Tools managed by this installer:\n'
  available_tools | paste - - -
  printf '\nCurrently excluded: %s\n' "${EXCLUDED_TOOLS//$'\n'/ }"
  printf 'Exclude tools (space-separated names; Enter keeps current; "none" enables all): '
  IFS= read -r selection || return 1
  selection="${selection:-${EXCLUDED_TOOLS//$'\n'/ }}"
  [ "$selection" != none ] || selection=""
  normalized=""
  if [ -n "$selection" ]; then
    read -r -a chosen <<< "$selection"
    for tool in "${chosen[@]}"; do
      tool="$(tool_name "$tool")"
      if ! grep -Fxq -- "$tool" < <(available_tools); then
        printf 'Unknown tool: %s\n' "$tool" >&2
        return 1
      fi
      normalized="${normalized}${tool}"$'\n'
    done
  fi
  mkdir -p "$(dirname "$EXCLUDE_FILE")"
  printf '%s' "$normalized" > "$EXCLUDE_FILE"
  printf 'Saved %s. Run ./install.sh to apply.\n' "$EXCLUDE_FILE"
}

DRY_RUN=false
SKILLS_ONLY=false
CONFIGURE=false
for option in "$@"; do
  case "$option" in
    --configure) CONFIGURE=true ;;
    --skills-only) SKILLS_ONLY=true ;;
    --dry-run) DRY_RUN=true; SKILLS_ONLY=true ;;
    --help)
      printf 'Usage: %s [--configure | --skills-only [--dry-run]]\n' "$0"
      exit 0 ;;
    *) printf 'Unknown option: %s\n' "$option" >&2; exit 1 ;;
  esac
done
if "$CONFIGURE"; then
  if "$SKILLS_ONLY"; then
    printf '%s\n' '--configure cannot be combined with --skills-only or --dry-run' >&2
    exit 1
  fi
  configure
  exit $?
fi

log()  { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m!!\033[0m %s\n' "$*" >&2; }

# Run a step, but keep going if it fails (some tools are blocked on work machines).
try() {
  local name="$1"; shift
  if excluded "$name"; then log "excluded: $name"; return 0; fi
  "$@" || { warn "$name failed, skipping"; SKIPPED+=("$name"); }
}

# Clone a repo once; later runs fast-forward it.
clone() {
  if [ -d "$2/.git" ]; then git -C "$2" pull --ff-only -q
  else git clone --depth 1 -q "$1" "$2"; fi
}

# Move real files (not symlinks) aside so stow doesn't refuse to link over them.
backup_conflicts() {
  local src target
  for src in "$DOTFILES/$1"/.[!.]* "$DOTFILES/$1"/*; do
    [ -f "$src" ] || continue
    target="$HOME/$(basename "$src")"
    if [ -f "$target" ] && [ ! -L "$target" ]; then
      warn "backing up $target"
      mv "$target" "$target.bak.$(date +%Y%m%d%H%M%S)"
    fi
  done
}

# stow_pkg <package> [extra stow flags]
stow_pkg() {
  excluded "$1" && return 0
  backup_conflicts "$1"
  stow --dir "$DOTFILES" --target "$HOME" "${@:2}" --restow "$1"
}

install_fzf() {
  # apt's fzf is too old for `fzf --zsh`
  clone https://github.com/junegunn/fzf.git "$HOME/.fzf" &&
    "$HOME/.fzf/install" --bin >/dev/null 2>&1 &&
    mkdir -p "$HOME/.local/bin" &&
    ln -sf "$HOME/.fzf/bin/fzf" "$HOME/.local/bin/fzf"
}

# Keep the link targets stable when the checkout moves.
skill_change() {
  if "$DRY_RUN"; then printf 'Would run:'; printf ' %q' "$@"; printf '\n'
  else "$@"; fi
}

sync_skills() {
  local tool base destination source name link linked root_ready=false failed=0
  while IFS='|' read -r tool base; do
    [ -d "$base" ] || continue
    destination="$base/skills"
    if [ -L "$destination" ]; then
      warn "leaving symlinked skills directory unchanged: $destination"
      continue
    fi
    if [ -e "$destination" ] && [ ! -d "$destination" ]; then
      warn "not a skills directory: $destination"
      failed=1
      continue
    fi
    for link in "$destination"/*; do
      [ -L "$link" ] || continue
      name="$(basename "$link")"
      [ "$(readlink "$link")" = "$SKILLS_ROOT/$name" ] || continue
      if excluded "$tool" || [ ! -f "$SKILLS_SOURCE/$name/SKILL.md" ]; then
        skill_change rm "$link" || return 1
      fi
    done
    excluded "$tool" && continue
    for source in "$SKILLS_SOURCE"/*; do
      [ -d "$source" ] && [ ! -L "$source" ] && [ -f "$source/SKILL.md" ] || continue
      name="$(basename "$source")"
      link="$destination/$name"
      if [ -L "$link" ]; then
        linked="$(readlink "$link")"
        if [ "$linked" != "$SKILLS_ROOT/$name" ]; then
          warn "leaving existing skill unchanged: $link"
          failed=1
          continue
        fi
      elif [ -e "$link" ]; then
        warn "leaving existing skill unchanged: $link"
        failed=1
        continue
      fi
      if ! "$root_ready"; then
        if [ -e "$SKILLS_ROOT" ] && [ ! -L "$SKILLS_ROOT" ]; then
          warn "leaving existing skills source unchanged: $SKILLS_ROOT"
          return 1
        fi
        if [ ! -L "$SKILLS_ROOT" ] || [ "$(readlink "$SKILLS_ROOT")" != "$SKILLS_SOURCE" ]; then
          skill_change mkdir -p "$(dirname "$SKILLS_ROOT")" || return 1
          skill_change ln -sfn "$SKILLS_SOURCE" "$SKILLS_ROOT" || return 1
        fi
        root_ready=true
      fi
      if [ ! -L "$link" ]; then
        skill_change mkdir -p "$destination" || return 1
        skill_change ln -s "$SKILLS_ROOT/$name" "$link" || return 1
      fi
    done
  done <<EOF
codex|${CODEX_HOME:-$HOME/.codex}
opencode|${XDG_CONFIG_HOME:-$HOME/.config}/opencode
claude|$CLAUDE_DIR
EOF
  return "$failed"
}

brew_bundle() {
  local line package entry='^(brew|cask) "([^"]+)"'
  while IFS= read -r line || [ -n "$line" ]; do
    if [[ "$line" =~ $entry ]]; then
      package="$(tool_name "${BASH_REMATCH[2]}")"
      excluded "$package" && continue
    fi
    printf '%s\n' "$line"
  done < "$DOTFILES/Brewfile" | brew bundle --file=-
}

if "$SKILLS_ONLY"; then sync_skills; exit $?; fi

case "$(uname -s)" in
  Darwin)
    log "Homebrew packages"
    if command -v brew >/dev/null 2>&1; then
      try "brew bundle" brew_bundle
    else
      warn "Homebrew not found (https://brew.sh), skipping Brewfile"
      SKIPPED+=("brew bundle")
    fi
    PACKAGES="zsh nvim ghostty"
    ;;
  Linux)
    log "apt packages"
    if command -v sudo >/dev/null 2>&1 && sudo -v; then
      APT_PACKAGES=()
      for package in zsh stow git curl zoxide; do
        excluded "$package" || APT_PACKAGES+=("$package")
      done
      if [ "${#APT_PACKAGES[@]}" -gt 0 ]; then
        try "apt update" sudo apt-get update -qq
        try "apt packages" sudo apt-get install -y -qq "${APT_PACKAGES[@]}"
      fi
    else
      warn "no sudo, skipping apt (zsh and stow must already be installed)"
      SKIPPED+=("apt packages")
    fi
    log "fzf"
    try fzf install_fzf
    PACKAGES="zsh"
    ;;
  *)
    warn "unsupported OS: $(uname -s)"
    exit 1
    ;;
esac

if ! excluded zsh && ! excluded oh-my-zsh; then
  log "oh-my-zsh, theme, plugins"
  try oh-my-zsh               clone https://github.com/ohmyzsh/ohmyzsh.git                   "$HOME/.oh-my-zsh"
  try powerlevel10k           clone https://github.com/romkatv/powerlevel10k.git             "$ZSH_CUSTOM/themes/powerlevel10k"
  try zsh-autosuggestions     clone https://github.com/zsh-users/zsh-autosuggestions.git     "$ZSH_CUSTOM/plugins/zsh-autosuggestions"
  try zsh-syntax-highlighting clone https://github.com/zsh-users/zsh-syntax-highlighting.git "$ZSH_CUSTOM/plugins/zsh-syntax-highlighting"
fi

log "dotfiles"
if command -v stow >/dev/null 2>&1; then
  for pkg in $PACKAGES; do try "stow $pkg" stow_pkg "$pkg"; done
  [ "$(uname -s)" = Darwin ] && try "stow herdr" stow_pkg herdr --no-folding
  if [ -d "$CLAUDE_DIR" ] && ! excluded claude; then
    try "stow claude" stow --dir "$DOTFILES/claude" --target "$CLAUDE_DIR" --no-folding --restow .claude
  fi
else
  warn "stow not found, skipping dotfile links"
  SKIPPED+=(stow)
fi

try skills sync_skills

if ! excluded zsh && command -v zsh >/dev/null 2>&1 && [ "$(basename "${SHELL:-}")" != zsh ]; then
  log "default shell -> zsh"
  try chsh chsh -s "$(command -v zsh)"
fi

if [ "${#SKIPPED[@]}" -gt 0 ]; then
  warn "finished with skipped steps: ${SKIPPED[*]}"
else
  log "done"
fi
log "run: exec zsh"
