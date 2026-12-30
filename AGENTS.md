# Working preferences

Public dotfiles for macOS and Ubuntu/Debian, managed with GNU Stow.

## Configuration

- Maintain configuration manually. Integrate installer-added snippets into the
  appropriate existing sections and remove their generated blocks.
- Put shell environment variables and PATH configuration in `zsh/.zprofile`.
  Put interactive behavior, aliases, functions, and completions in `zsh/.zshrc`.
- Match existing section headers and keep related settings together.
- Support both work and home computers: use `$HOME` instead of user-specific
  absolute paths, preserve custom environment values with sensible defaults,
  and guard optional tools and completion files before using them.
- Edit repository files behind Stow-managed symlinks. Preserve the package layout
  and follow the README for Stow usage.

## Validation

- For shell changes, run `zsh -n` on each changed shell file.
- Check changes with `git diff --check` before committing.
- Validate syntax without sourcing the full interactive shell configuration.

## Commits and scopes

Use [Conventional Commits](https://www.conventionalcommits.org/) with a required
scope from the table below. Keep each commit focused on one logical change and
stage only its changes, preserving unrelated work.

Choose the scope by the primary purpose of the change, not the number or location
of files touched. Supporting aliases, scripts, and documentation inherit the scope
of the tool or workflow they serve, even when they live in another package or the
root README.

| Scope | Responsibility |
| --- | --- |
| `zsh` | Shell startup, environment variables, PATH, aliases, functions, completions, and prompt |
| `nvim` | Neovim configuration, plugins, keymaps, and plugin lockfile |
| `ghostty` | Ghostty terminal configuration and keybindings |
| `herdr` | Herdr configuration, navigation, setup, plugins, integrations, and updates |
| `claude` | Claude Code configuration, agents, and skills |
| `skills` | Self-maintained skills shared between coding agents and their installation |
| `repo` | Shared repository instructions, general repository documentation, Stow rules, and repository-wide tooling |

Before committing, review the staged diff and apply these rules in order:

1. If the change primarily serves one tool, use that tool's scope for the entire
   logical change, including supporting configuration in other packages.
2. Use `zsh` for shell behavior or environment changes whose primary purpose is
   shell configuration. Supporting shell entries for another tool inherit that
   tool's scope.
3. Split independent changes to different tools into separate commits, each with
   its own scope.
4. Use `repo` only when the purpose is shared repository maintenance or an
   indivisible change across tools with no single primary tool. Touching multiple
   packages or the root README alone does not justify `repo`.

Define a new scope here when adding a new configuration package. Resolve routine
scope choices using these rules without asking for confirmation.

## Installation

- `install.sh` launches the standard-library Python installer in `scripts/setup.py`.
  Keep the wrapper compatible with macOS Bash 3.2; support Python 3.9+.
- Default setup is configuration only. Packages, upgrades, shell downloads, Git
  updates, and login-shell changes must not happen implicitly.
- Local settings, approved package manifests, and private skills live outside the
  public checkout under `DOTFILES_LOCAL_DIR` (default `~/.config/dotfiles`).
- Respect explicit manifest selection without merging or falling back to the
  personal Brewfile. Keep README setup examples consistent with behavior.
- Preview mode must not execute commands, download software, or write files.
- Required failures return nonzero. Restore moved configuration files after Stow
  failure, and preserve unrelated user files and links.
- Never execute package managers or executable command stubs during tests on work
  devices. Intercept subprocess calls in memory and prohibit process creation.
- Keep private configuration in local files; never commit credentials, internal
  infrastructure details, private skills, or review records to this public repo.

## Shared skills

- Add a skill to `skills/` only with explicit approval to publish that skill.
  Self-maintenance or generic examples do not establish permission to publish.
  Leave work-specific skills, review history, and downloaded plugin skills outside
  this public repository. Do not import local skills automatically.
- Link skills only when an enabled agent's binary is available and its configured
  root already exists. Do not execute binaries to detect them or create roots for
  absent agents. Support private executable/path overrides for custom harnesses.
- Machine exclusions live in the private local directory's `exclude` file;
  preserve explicitly empty choices and custom paths on updates.
- Run `python3 -m unittest discover -s tests` for installer or skill-link changes.
