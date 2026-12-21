# dotfiles

![macOS](https://img.shields.io/badge/platform-macOS-lightgrey?logo=apple)
![Neovim](https://img.shields.io/badge/Neovim-0.11+-green?logo=neovim)
![Managed with Stow](https://img.shields.io/badge/managed_with-GNU_Stow-blue)

My dotfiles I utilize as a Platform Engineer

Managed with [GNU Stow](https://www.gnu.org/software/stow/).

## Contents

- **nvim** — Neovim config built on LazyVim
- **ghostty** — Ghostty terminal config
- **claude** — Claude Code custom agents and skills
- **zsh** — zsh with oh-my-zsh and Powerlevel10k
- **archon** — Archon workflows that add local and PR CodeRabbit reviews to a shipped PR
- **herdr** — Herdr terminal multiplexer config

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
cd ~/.dotfiles

# Apply all configs
stow nvim ghostty claude zsh
stow --no-folding herdr archon

# Or pick individual ones
stow nvim
stow zsh
stow ghostty
stow claude
stow --no-folding herdr
stow --no-folding archon
```

`archon` needs `--no-folding`: `~/.archon` also holds credentials, the database and logs, so only these files should be linked into it.

## Archon workflows

`ship-coderabbit` and `coderabbit-review-loop` work in any repo. For the local CodeRabbit review to run before the PR review, a repo needs a `skip-review` label and this in its `.coderabbit.yaml`:

```yaml
reviews:
  auto_review:
    labels: ["!skip-review"]
```

Without it, CodeRabbit reviews the PR the first time it is marked ready.

### The `pipeline` pack

`archon/.archon/workflows/pipeline/` turns an idea into a Linear ticket (`shape`). The
`/idea` Claude skill (`claude/.claude/skills/idea/`) is its front door: it sizes the idea,
runs a thinking session when one is needed, writes a decision record to
`~/.archon/ideas/`, and starts `shape`.

Set up once per Mac:

```bash
# Secrets come from Proton Pass through a Proton Pass agent: a login that reads
# only the items granted to it, expires, and logs every read.
pass-cli login                                     # your account, only for this setup
pass-cli agent create archon --expiration 1y       # prints the agent token
security add-generic-password -a "$USER" -s archon-proton-agent -w   # paste it
pass-cli agent access grant archon --vault-name "<vault>" --item-title "<Linear key item>"
pass-cli logout                                    # leave only the agent logged in
# ~/.archon/pass-refs.json (chmod 600), the item's own share, as the agent sees it:
#   { "linear": "pass://<item share id>/<item id>/<field>" }
# Audit: pass-cli agent monitor archon. Renew before it expires: pass-cli agent renew archon
```

Set up once per repo:

```bash
# .archon/packs/pipeline.yaml on the repo's main branch. Only linear_team is required;
# every other setting is optional and empty by default (see .pack/pack.yaml).
#   settings:
#     linear_team: <KEY>
#     ticket_rules: <file with the ticket template and writing rules>
#     vocabulary: <file with the product's words>
#     design_doc: <file with the design system>
#     review_state: <team state for tickets that need a mockup first>
#     launch_labels: <comma-separated labels that start a build>
#     migrations_dir: <folder of database migrations>
archon pack bindings pipeline --repo github.com/<owner>/<repo> \
  --run-as "$(archon trigger whoami --json | jq -r .runAsUserId)" --apply
```

The binding starts `shape` again when its questions are answered.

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
