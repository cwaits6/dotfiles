# dotfiles

![macOS](https://img.shields.io/badge/platform-macOS-lightgrey?logo=apple)
![Linux](https://img.shields.io/badge/platform-Ubuntu%20%7C%20Debian-orange?logo=ubuntu)
![Managed with Stow](https://img.shields.io/badge/managed_with-GNU_Stow-blue)

Personal configuration for Zsh, Neovim, Ghostty, Claude Code, and Herdr.
[GNU Stow](https://www.gnu.org/software/stow/) manages configuration links.
Self-maintained skills can be linked into Codex, OpenCode, Claude Code, and
additional agent directories without copying their contents.

**Normal setup applies configuration only.** It does not install packages, update
Git repositories, download shell dependencies, or change the login shell.
Python 3.9+ and GNU Stow must already be available through an approved source.
No Python packages are required.

## First setup

```sh
git clone https://github.com/cwaits6/dotfiles ~/repos/dotfiles
cd ~/repos/dotfiles
./install.sh --configure
./install.sh --dry-run
./install.sh
```

The wizard asks for work or personal defaults, configuration packages, a Brewfile,
excluded tools, and permission for external shell/plugin downloads. It saves data
only; it does not install software. Work defaults select Zsh configuration,
disable downloads, exclude Claude, and select a local Brewfile. Personal defaults
select this repository's Brewfile explicitly, but installation still requires a
separate option. Switching from personal to work resets these defaults.

Normal updates apply the checked-out files with `./install.sh` or `dots` in a
configured shell. `dots --dry-run` previews without pulling Git changes or
reloading the shell. Failed setup returns a nonzero status and does not reload
Zsh. Pull repository changes explicitly when wanted.

## Private, version-controlled machine files

Local data lives in `${XDG_CONFIG_HOME:-$HOME/.config}/dotfiles`:

```text
~/.config/dotfiles/
  settings.json       # selected profile and sources
  exclude             # excluded tool names, one per line
  Brewfile            # optional complete approved package list
  skills/             # private or personal self-maintained skills
    my-skill/
      SKILL.md
      references/
```

This directory is outside the public checkout. You can initialize it as a local
Git repository or clone a private repository there before running the wizard:

```sh
git -C ~/.config/dotfiles init
git -C ~/.config/dotfiles status
# Review, commit, and push changes to your chosen private remote.
```

For another checkout location, keep `DOTFILES_LOCAL_DIR` exported in your local
environment, or symlink `~/.config/dotfiles` to that checkout. The installer never copies these files into the public repository,
creates remotes, or commits or pushes them. Git history in each source repository
records changes; skill links expose edits immediately without another copy.
Setup does not verify a remote's visibility or control a coding tool's model
provider. Use the intended private remote and approved coding tools.

A minimal work `settings.json` is:

```json
{
  "profile": "work",
  "packages": ["zsh"],
  "brewfile": "Brewfile",
  "apt_packages": [],
  "allow_downloads": false,
  "skill_sources": [],
  "skill_targets": {},
  "skill_binaries": {}
}
```

Edit it directly or rerun `--configure`. Reapply configuration after changing
settings so shell policy matches the saved choices. Unknown keys and invalid
values fail rather than silently enabling defaults.

## Approved packages and explicit installation

A local Brewfile **replaces** the personal list. It is not merged with it.
Select only company-approved formulae, casks, and taps on work machines.

Brewfile selection, from highest precedence:

1. `--brewfile /path/to/Brewfile`
2. `HOMEBREW_BUNDLE_FILE`
3. `settings.json`'s `brewfile`

Relative paths are relative to the local machine directory. `~` expands normally.
`@dotfiles/Brewfile` explicitly selects this public repository's personal list.
`null` disables the saved manifest. A missing selected file stops installation;
there is no fallback to the personal list. Work profiles also reject manifests
inside this public checkout, including a personal manifest inherited through an
environment override.

```sh
./install.sh --dry-run --install-packages
./install.sh --install-packages

# Upgrades require a different, explicit request:
./install.sh --dry-run --upgrade-packages
./install.sh --upgrade-packages
```

Normal installs pass `--no-upgrade`. Homebrew auto-update and install cleanup are
disabled for these invocations. Exclusions use Homebrew's native skip variables;
`nvim` also excludes `neovim`, and `claude` also excludes Claude cask names.
Exclusions do not remove declared taps or block transitive dependencies.
An approved Brewfile is a selection mechanism, not a replacement for corporate
package controls. Homebrew resolves dependencies and executes Brewfile Ruby.
The preview prints the selected file as text without evaluating it; it does not
calculate a resolved dependency graph. Preview output includes the selected
Brewfile and local paths; keep that output private when the manifest is private.

On Ubuntu/Debian, `--install-packages` uses only the explicit `apt_packages` list
in local settings. No default apt list or GitHub fzf installer runs. Use the
approved system updater for Linux upgrades.

## Other downloads and shell changes

External shell setup requires both `allow_downloads: true` and an explicit option:

```sh
./install.sh --dry-run --shell-setup
./install.sh --shell-setup
./install.sh --dry-run --set-shell
./install.sh --set-shell
```

`--shell-setup` clones or fast-forwards Oh My Zsh, Powerlevel10k, and selected Zsh
plugins. Ordinary setup never runs it. Oh My Zsh's automatic update checks are
disabled in the managed shell configuration.

When downloads are disabled, managed Zsh does not load Powerlevel10k or its
instant-prompt cache, and managed Neovim uses its built-in configuration instead
of bootstrapping LazyVim. Enabling downloads opts into the editor's plugin
bootstrap and update behavior. The Claude editor integration also requires an
installed Claude CLI and must not be excluded. Existing third-party tools outside
this configuration retain their own update settings.

Herdr's `hu` / `herdr-sync` helper also requires applied download permission and
an enabled Herdr tool. With permission, it can install/upgrade Herdr and refresh
plugins/integrations; `--no-upgrade` skips the Herdr upgrade, not plugin updates.
The main installer does not run this helper.

## Configuration safety

Choose Stow packages in `settings.json`'s `packages`: `zsh`, `nvim`, `ghostty`,
`herdr`, or `claude`. Excluded configurations are skipped. Claude configuration
is linked only when its binary is installed and its configured agent directory
already exists.

Existing top-level regular files receive uniquely named backups before Stow.
If Stow fails, those originals are restored. Conflicting unrelated links and
nested configuration files are left for you to resolve; they are not overwritten.
Package installation cannot be rolled back by this installer. Required failures
stop setup and return a nonzero status.

`--dry-run` previews all requested package commands, the selected Brewfile,
external downloads, configuration backups/links, login-shell changes, and skill
links without executing commands or writing files. Combine it with the same
options you intend to apply. No installation options means configuration only.

## Skills across coding tools

Only explicitly approved public skills belong in this repository's `skills/`.
Work skills remain in the private directory's `skills/` or another explicitly
selected source. Downloaded plugin skills remain managed by their original tools.
No existing local skills are imported automatically. Create new skills in the
private directory's `skills/` regardless of which coding tool helps write them.
Start a new agent session or use its reload command to discover newly linked skills.

All skill sources are linked directly; none is copied. Add additional versioned
sources using `skill_sources`, with paths relative to the local directory or
absolute paths. Missing explicit sources and duplicate skill names stop setup.

Setup requires both an installed binary and an existing configuration root:

| Agent | Binary on PATH | Configuration root |
| --- | --- | --- |
| Codex | `codex` | `${CODEX_HOME:-$HOME/.codex}` |
| OpenCode | `opencode` | `${XDG_CONFIG_HOME:-$HOME/.config}/opencode` |
| Claude Code | `claude` | `${CLAUDE_CONFIG_DIR:-$HOME/.claude}` |

Absent, excluded, or uninstalled agents receive no links. Setup does not install
coding tools or clone harness/skill repositories while linking skills. Launch a
newly installed tool once to create its configuration directory, then rerun setup.

`skill_targets` can add or override destinations, for example
`{"another-agent": "~/.another/skills"}`. The parent directory must already exist,
and the tool name defaults to its binary name. `skill_binaries` can override that,
for example `{"another-agent": "/approved/tools/another-cli"}`. Binary paths can
be absolute, start with `~`, or be relative to the private machine directory.
Detection checks executable availability without running the binary.

```sh
./install.sh --skills-only --dry-run
./install.sh --skills-only
```

Existing local skills and unrelated links are preserved and reported as conflicts.
Compare them manually before migrating. Ownership records under
`${XDG_STATE_HOME:-$HOME/.local/state}/dotfiles` let setup repair links after a
source checkout moves and remove only its own unchanged links when a source skill
is removed or an agent is excluded/uninstalled. Review history stays outside skill packages.

## Validation

```sh
bash -n install.sh
zsh -n zsh/.zshrc
zsh -n zsh/.zprofile
zsh -n herdr/.local/bin/herdr-sync
python3 -m unittest discover -s tests
```

Tests intercept subprocess calls in Python and prohibit process creation. They
never execute package managers, shell downloads, or temporary executable stubs.
