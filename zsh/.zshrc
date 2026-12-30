# ----- local machine policy ----- #

[[ -r "${XDG_STATE_HOME:-$HOME/.local/state}/dotfiles/runtime.zsh" ]] && source "${XDG_STATE_HOME:-$HOME/.local/state}/dotfiles/runtime.zsh"

# --- p10k instant prompt --- #
#
if [[ "${DOTFILES_ALLOW_DOWNLOADS:-0}" == 1 && " ${DOTFILES_EXCLUDED_TOOLS:-} " != *" powerlevel10k "* ]]; then
  if [[ -r "${XDG_CACHE_HOME:-$HOME/.cache}/p10k-instant-prompt-${(%):-%n}.zsh" ]]; then
    source "${XDG_CACHE_HOME:-$HOME/.cache}/p10k-instant-prompt-${(%):-%n}.zsh"
  fi
  [[ -r "$HOME/.p10k.zsh" ]] && source "$HOME/.p10k.zsh"
fi

# -------- oh-my-zsh ------- #

export ZSH="$HOME/.oh-my-zsh"
if [[ -f "$ZSH/oh-my-zsh.sh" ]]; then
  zstyle ':omz:update' mode disabled
  ZSH_THEME=""
  if [[ "${DOTFILES_ALLOW_DOWNLOADS:-0}" == 1 && " ${DOTFILES_EXCLUDED_TOOLS:-} " != *" powerlevel10k "* && -r "${ZSH_CUSTOM:-$ZSH/custom}/themes/powerlevel10k/powerlevel10k.zsh-theme" ]]; then
    ZSH_THEME="powerlevel10k/powerlevel10k"
  fi
  plugins=(
    aws
    git
    helm
    history
    k9s
    kubectl
    terraform
    uv
    web-search
  )
  for plugin in zsh-autosuggestions zsh-syntax-highlighting; do
    if [[ " ${DOTFILES_EXCLUDED_TOOLS:-} " != *" $plugin "* && -r "${ZSH_CUSTOM:-$ZSH/custom}/plugins/$plugin/$plugin.plugin.zsh" ]]; then
      plugins+=("$plugin")
    fi
  done
  command -v brew >/dev/null 2>&1 && plugins+=(brew)
  source "$ZSH/oh-my-zsh.sh"
fi

# ------- vim keybindings ----- #

bindkey -v

# ----------- gpg ---------- #

export GPG_TTY="$(tty)"

# ------ private zshrc ----- #

[[ -r "$HOME/.zshrc.private" ]] && source "$HOME/.zshrc.private"

# ----- docker desktop ----- #

[[ -r "$HOME/.docker/init-zsh.sh" ]] && source "$HOME/.docker/init-zsh.sh"

# -------------------------- #
#        Autocomplete
# -------------------------- #

# ----------- bun ---------- #

[[ -s "$BUN_INSTALL/_bun" ]] && source "$BUN_INSTALL/_bun"

# -------- terraform ------- #

if command -v terraform >/dev/null 2>&1; then
  autoload -U +X bashcompinit && bashcompinit
  complete -o nospace -C "$(command -v terraform)" terraform 2>/dev/null
fi

# -------------------------- #
#           Aliases
# -------------------------- #

# ------- lazy tools ------- #

alias lg='lazygit'
alias lzd='lazydocker'

# ---------- krew ---------- #

alias krew='kubectl krew'
alias stern='kubectl stern'

# --------- neovim --------- #

if command -v nvim >/dev/null 2>&1; then
  alias n='nvim'
  alias nv='nvim'
  alias vim='nvim'
fi

# --------- claude --------- #

if command -v claude >/dev/null 2>&1 && [[ " ${DOTFILES_EXCLUDED_TOOLS:-} " != *" claude "* ]]; then
  alias cc='claude'
fi

# -------- zsh files ------- #

alias nz='nvim ~/.zshrc'
alias sz='source ~/.zshrc'
alias nzp='nvim ~/.zprofile'
alias szp='source ~/.zprofile'

# ---------- herdr --------- #

if [[ -x "$HOME/.local/bin/herdr-sync" && " ${DOTFILES_EXCLUDED_TOOLS:-} " != *" herdr "* ]]; then
  alias hu='"$HOME/.local/bin/herdr-sync"'
fi

# ------- dotfiles ------- #

# Apply checked-out configuration; Git updates and installs remain explicit.
dots() {
  local checkout="${DOTFILES_REPO:-$HOME/.dotfiles}" argument
  "$checkout/install.sh" "$@" || return
  for argument in "$@"; do
    case "$argument" in
      --dry-run|--configure|--skills-only) return ;;
    esac
  done
  exec zsh
}

# ----------- fzf ---------- #

bindkey '\ef' fzf-history-widget

# ---------- shell --------- #

alias e='exit'
alias q='exit'
alias c='clear'

# pbcopy on macOS; OSC 52 elsewhere, which reaches the local clipboard over SSH
if command -v pbcopy >/dev/null 2>&1; then
  alias cpwd='pwd | pbcopy'
else
  cpwd() { printf '\e]52;c;%s\a' "$(pwd | tr -d '\n' | base64 | tr -d '\n')"; }
fi

# -------------------------- #
#          Functions
# -------------------------- #

# --------- aws sso -------- #

al() {
  if [[ -z "$1" ]]; then
    echo "Usage: al <profile>"
    return 1
  fi

  local profile="$1"

  # Prefer OMZ aws plugin helper if present
  if whence -w asp >/dev/null 2>&1; then
    asp "$profile" login || return 1
  else
    aws sso login --profile "$profile" || return 1
    export AWS_PROFILE="$profile"
    export AWS_DEFAULT_PROFILE="$profile"
  fi

  # Set region if not already set (uses profile config)
  if [[ -z "${AWS_REGION:-}" && -z "${AWS_DEFAULT_REGION:-}" ]]; then
    local region
    region="$(aws configure get region --profile "$profile" 2>/dev/null)"
    [[ -n "$region" ]] && export AWS_REGION="$region" AWS_DEFAULT_REGION="$region"
  fi

  export AWS_ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text 2>/dev/null)"
  local arn
  arn="$(aws sts get-caller-identity --query Arn --output text 2>/dev/null)"

  echo "Logged in. profile='$profile' account='${AWS_ACCOUNT_ID:-?}' region='${AWS_REGION:-${AWS_DEFAULT_REGION:-?}}'"
  [[ -n "$arn" ]] && echo "Caller: $arn"
}

# ----------- fzf ---------- #

if command -v fzf >/dev/null 2>&1; then
  # fzf < 0.48 (e.g. Ubuntu's apt package) has no --zsh flag
  source <(fzf --zsh 2>/dev/null)
fi

# ---------- evals --------- #

if command -v uv >/dev/null 2>&1; then
  eval "$(uv generate-shell-completion zsh)"
fi

if command -v zoxide >/dev/null 2>&1; then
  eval "$(zoxide init zsh)"
fi

if command -v wt >/dev/null 2>&1; then
  eval "$(wt config shell init zsh)"
fi
