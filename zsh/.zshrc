# --- p10k instant prompt --- #
#
if [[ -r "${XDG_CACHE_HOME:-$HOME/.cache}/p10k-instant-prompt-${(%):-%n}.zsh" ]]; then
  source "${XDG_CACHE_HOME:-$HOME/.cache}/p10k-instant-prompt-${(%):-%n}.zsh"
fi

# ------- p10k theme ------- #

[[ -r "$HOME/.p10k.zsh" ]] && source "$HOME/.p10k.zsh"

# -------- oh-my-zsh ------- #

export ZSH="$HOME/.oh-my-zsh"
if [[ -f "$ZSH/oh-my-zsh.sh" ]]; then
  ZSH_THEME="powerlevel10k/powerlevel10k"
  plugins=(
    aws
    brew
    git
    helm
    history
    k9s
    kubectl
    terraform
    uv
    web-search
    zsh-autosuggestions
    zsh-syntax-highlighting
  )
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

alias n='nvim'
alias nv='nvim'
alias vim='nvim'

# --------- claude --------- #

alias cc='claude'

# -------- zsh files ------- #

alias nz='nvim ~/.zshrc'
alias sz='source ~/.zshrc'
alias nzp='nvim ~/.zprofile'
alias szp='source ~/.zprofile'

# ---------- herdr --------- #

if [[ -x "$HOME/.local/bin/herdr-sync" ]]; then
  alias hu='"$HOME/.local/bin/herdr-sync"'
fi

# ----------- fzf ---------- #

bindkey '\ef' fzf-history-widget

# ---------- shell --------- #

alias e='exit'
alias q='exit'
alias c='clear'
alias cpwd='pwd | pbcopy'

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

# ---------- herdr --------- #

# Upgrade herdr, refresh any outdated agent integrations, update plugins.
herdr-up() {
  brew upgrade herdr || return 1

  # Integrations: reinstall whichever ones `status` reports as outdated.
  # Line format: "<name>[ (experimental)]: <state> (...)"
  local -a outdated
  outdated=(${(f)"$(herdr integration status 2>&1 | awk -F': ' '$2 ~ /^outdated/ { split($1, a, " "); print a[1] }')"})

  if (( ${#outdated} )); then
    local name
    for name in $outdated; do
      echo "==> Updating herdr integration: $name"
      herdr integration install "$name" || echo "!! failed: $name"
    done
  else
    echo "==> herdr integrations: all current"
  fi

  echo "==> Updating herdr plugins"
  herdr plugin update --yes

  # Flag if the running server still needs a restart to pick up the new binary.
  herdr status 2>&1 | grep -E 'restart_needed|server_binary_stale'
}

# ----------- fzf ---------- #

if command -v fzf >/dev/null 2>&1; then
  source <(fzf --zsh)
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
