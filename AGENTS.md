# Working preferences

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

Scopes identify the configuration affected:

| Scope | Responsibility |
| --- | --- |
| `zsh` | Shell startup, environment variables, PATH, aliases, functions, completions, and prompt |
| `nvim` | Neovim configuration, plugins, keymaps, and plugin lockfile |
| `ghostty` | Ghostty terminal configuration and keybindings |
| `herdr` | Herdr multiplexer configuration and navigation |
| `claude` | Claude Code configuration, agents, and skills |
| `repo` | Shared repository instructions, root documentation, Stow rules, and repository-wide tooling |

Bun and container CLI PATH changes use `zsh`; Neovim plugin lockfile updates use
`nvim`. Documentation about one tool uses that tool's scope. Use `repo` for an
indivisible change spanning multiple configurations; otherwise split independent
changes. Define a new scope here when adding a new configuration package.
