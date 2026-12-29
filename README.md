# dotfiles

![macOS](https://img.shields.io/badge/platform-macOS-lightgrey?logo=apple)
![Linux](https://img.shields.io/badge/platform-Ubuntu%20%7C%20Debian-orange?logo=ubuntu)
![Neovim](https://img.shields.io/badge/Neovim-0.11+-green?logo=neovim)
![Managed with Stow](https://img.shields.io/badge/managed_with-GNU_Stow-blue)

My dotfiles I utilize as a Platform Engineer

Managed with [GNU Stow](https://www.gnu.org/software/stow/).

## Contents

- **nvim** — Neovim config built on LazyVim
- **ghostty** — Ghostty terminal config
- **claude** — Claude Code custom agents and skills
- **zsh** — zsh with oh-my-zsh and Powerlevel10k
- **herdr** — Herdr terminal multiplexer config
- **skills** — Self-maintained skills shared by Codex, OpenCode, and Claude Code

## Prerequisites

- [GNU Stow](https://www.gnu.org/software/stow/) — `brew install stow`
- [Neovim](https://neovim.io/) v0.11+ — `brew install neovim`
- [Ghostty](https://ghostty.org/) — terminal emulator
- [oh-my-zsh](https://ohmyz.sh/) — `sh -c "$(curl -fsSL https://raw.githubusercontent.com/ohmyzsh/ohmyzsh/master/tools/install.sh)"`
- [Powerlevel10k](https://github.com/romkatv/powerlevel10k) — `brew install powerlevel10k`
- [Claude Code](https://claude.ai/code) — `curl -fsSL https://claude.ai/install.sh | bash` or `brew install --cask claude-code`
- [Herdr](https://herdr.dev) — terminal agent multiplexer — `brew install herdr`

## Quick Start

```sh
git clone https://github.com/cwaits6/dotfiles ~/.dotfiles
~/.dotfiles/install.sh --configure
~/.dotfiles/install.sh
exec zsh
```

`install.sh` is safe to re-run. It:

- **macOS:** installs enabled tools from the `Brewfile`, then stows enabled configurations for `zsh nvim ghostty herdr`. Claude configuration is stowed only when its configuration directory already exists, using `--no-folding`.
- **Ubuntu/Debian:** installs enabled packages from `zsh stow git curl zoxide` with apt and a current `fzf`, then stows `zsh` unless excluded.
- **Both:** installs enabled shell dependencies, backs up existing shell files it would replace (`*.bak.<timestamp>`), sets zsh as the default shell unless excluded, and synchronizes shared skills.

Steps that fail (for example, a tool blocked on a work machine) are skipped and listed at the end.

After the first install, run `dots` to pull the latest changes, re-run `install.sh` and reload zsh.

## Machine-specific exclusions

`./install.sh --configure` lists the managed tools and saves your exclusions to
`${XDG_CONFIG_HOME:-$HOME/.config}/dotfiles/exclude`. It does not install anything.
The file stays outside this Git checkout, so work and home can have different
choices. Updates reuse it without prompting. Set `DOTFILES_EXCLUDE_FILE` to use
another location.

You can also edit the file directly, with one tool per line:

```text
# Work machine
claude
archon
```

Use the names shown by the wizard. For example, `nvim` controls the Homebrew
`neovim` package and its configuration, and `claude` controls Claude installation,
configuration, and skill links. Exclusions skip direct installation and
configuration; they do not uninstall existing software or prevent another package
from requiring it as a dependency. Homebrew taps remain declared in the Brewfile.
Without a saved file, Claude is excluded when its configuration directory is
absent. The wizard lets you change that default. Direct `brew bundle` and manual
`stow` commands do not apply these exclusions.

## Shared skills

Add a portable skill under `skills/<name>/SKILL.md` only when you explicitly
choose to publish it, with supporting files beside it. This installer does not
import existing local skills. Downloaded plugins stay managed by their original
tools. Work-specific skills and review records stay outside this public repository,
even when their examples or identifiers could be generalized.

The installer links each shared skill into existing, non-excluded agent
configuration directories:

| Agent | Configuration directory |
| --- | --- |
| Codex | `${CODEX_HOME:-$HOME/.codex}` |
| OpenCode | `${XDG_CONFIG_HOME:-$HOME/.config}/opencode` |
| Claude Code | `${CLAUDE_CONFIG_DIR:-$HOME/.claude}` |

Absent agent directories are never created. Individual links preserve unrelated
local skills. Existing files, unrelated links, and symlinked `skills` directories
are left unchanged and reported. Resolve a name conflict manually after comparing
its contents with the shared skill.

Preview or refresh links without installing software:

```sh
./install.sh --dry-run
./install.sh --skills-only
```

Links use `${XDG_DATA_HOME:-$HOME/.local/share}/dotfiles/skills` as a stable pointer
to this checkout. Re-running the script after moving the checkout repairs that
pointer. Excluding an agent or removing a shared skill removes only links managed
by this installer; local and plugin skills are preserved.

## Validation

```sh
bash -n install.sh
zsh -n zsh/.zshrc
zsh -n zsh/.zprofile
python3 -m unittest discover -s tests
```

## Manual stow

```sh
cd ~/.dotfiles
stow nvim ghostty zsh
stow --no-folding herdr
# Only on machines where Claude Code is wanted:
stow --no-folding claude
```

## Herdr

After stowing `herdr` and `zsh`, run `herdr-sync` (alias `hu` in new shells)
for first-time setup or updates. Requires Git, Python 3, and Herdr or Homebrew.
It upgrades Herdr through Homebrew or mise, installs missing Auto Title and
Plugin Manager plugins, updates GitHub-managed plugins, and refreshes Codex and
OpenCode integrations when their CLIs are installed. New Auto Title installs
follow stable releases; existing plugin refs and disabled states are preserved.

Use `hu --no-upgrade` to refresh plugins/integrations only. Direct installs use
Herdr’s native updater when no sessions are running; Nix installs need
their own configuration updated. The command reloads running sessions and restarts
current Auto Title instances without stopping Herdr servers. Restart agent apps
to load changed integrations; an Auto Title upgrade from before 0.8.0 needs one
manual server restart after active work finishes.

Plugin Manager opens with **Hyper+Space**, then **Shift+P**. Keep `--no-folding`
when stowing Herdr so session data and installed plugins stay local to each Mac.
