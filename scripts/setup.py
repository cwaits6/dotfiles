#!/usr/bin/env python3
"""Apply selected dotfiles without implicitly installing software."""

import argparse
import json
import os
from pathlib import Path
import platform
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import uuid


ROOT = Path(__file__).resolve().parents[1]
PACKAGES = ("zsh", "nvim", "ghostty", "herdr", "claude")
SETTINGS_KEYS = {"profile", "packages", "brewfile", "apt_packages", "allow_downloads",
                 "skill_sources", "skill_targets", "skill_binaries"}


def read_json(path, default):
    return json.loads(path.read_text()) if path.exists() else default


def private_path(value):
    path = Path(value).expanduser().resolve()
    if path == ROOT or ROOT in path.parents:
        raise ValueError("Local settings and state must be outside this public checkout")
    return path


def atomic_write(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as output:
        temporary = Path(output.name)
        try:
            output.write(content)
            output.close()
            os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)


def check_skill_link(destination, source, owned):
    directory = destination.parent
    if not directory.parent.is_dir() or directory.is_symlink() or (directory.exists() and not directory.is_dir()):
        raise ValueError(f"Skill target changed or is not a directory: {directory}")
    if destination.is_symlink():
        if os.readlink(destination) not in (source, owned):
            raise ValueError(f"Unrelated skill link preserved: {destination}")
    elif destination.exists():
        raise ValueError(f"Local skill preserved; compare it before migrating: {destination}")


class Setup:
    def __init__(self, args):
        self.args = args
        config_home = Path(os.environ.get("XDG_CONFIG_HOME", str(Path.home() / ".config")))
        self.local = private_path(os.environ.get("DOTFILES_LOCAL_DIR", str(config_home / "dotfiles")))
        self.settings_file = self.local / "settings.json"
        self.exclude_file = private_path(self.path(os.environ.get("DOTFILES_EXCLUDE_FILE", "exclude")))
        self.state_dir = private_path(Path(os.environ.get("XDG_STATE_HOME", str(Path.home() / ".local/state"))) / "dotfiles")
        self.state_file = self.state_dir / "skill-links.json"
        self.settings = read_json(self.settings_file, {})
        self.validate_settings()
        self.excluded = set()
        if self.exclude_file.exists():
            self.excluded = {line.strip() for line in self.exclude_file.read_text().splitlines()
                             if line.strip() and not line.lstrip().startswith("#")}
        self.downloads = self.settings.get("allow_downloads", False)

    def validate_settings(self):
        config = self.settings
        if not isinstance(config, dict) or config.keys() - SETTINGS_KEYS:
            raise ValueError("settings.json contains unsupported settings")
        if config.get("profile", "work") not in ("work", "personal"):
            raise ValueError("profile must be work or personal")
        for field in ("packages", "apt_packages", "skill_sources"):
            if not isinstance(config.get(field, []), list) or not all(
                    isinstance(item, str) and item for item in config.get(field, [])):
                raise ValueError(f"{field} must be a list of nonempty strings")
        if set(config.get("packages", [])) - set(PACKAGES):
            raise ValueError("Unknown configuration package")
        if not isinstance(config.get("allow_downloads", False), bool):
            raise ValueError("allow_downloads must be true or false")
        if config.get("brewfile") is not None and not isinstance(config["brewfile"], str):
            raise ValueError("brewfile must be a path or null")
        for field in ("skill_targets", "skill_binaries"):
            values = config.get(field, {})
            if not isinstance(values, dict) or not all(isinstance(k, str) and k and
                                                      isinstance(v, str) and v for k, v in values.items()):
                raise ValueError(f"{field} must map agent names to nonempty strings")
        for package in config.get("apt_packages", []):
            if not re.fullmatch(r"[a-z0-9][a-z0-9+.-]*(?::[a-z0-9]+)?(?:=[A-Za-z0-9.+:~_-]+)?", package):
                raise ValueError(f"Invalid apt package: {package}")

    def path(self, value):
        if value.startswith("@dotfiles/"):
            return ROOT / value[len("@dotfiles/"):]
        result = Path(value).expanduser()
        return result if result.is_absolute() else self.local / result

    def binary(self, tool):
        command = self.settings.get("skill_binaries", {}).get(tool, tool)
        if "/" in command:
            command = str(self.path(command))
        return shutil.which(command)

    def configure(self):
        profile = input(f"Machine type [work/personal] ({self.settings.get('profile', 'work')}): ").strip()
        profile = profile or self.settings.get("profile", "work")
        if profile not in ("work", "personal"):
            raise ValueError("Choose work or personal")
        same_profile = profile == self.settings.get("profile", profile)
        default_packages = self.settings.get("packages", ["zsh"]) if same_profile else ["zsh"]
        print("Configuration packages: " + " ".join(PACKAGES))
        selected = input(f"Configure ({' '.join(default_packages)}; 'none' for skills only): ").strip()
        packages = [] if selected == "none" else selected.split() if selected else default_packages
        default_brewfile = "@dotfiles/Brewfile" if profile == "personal" else "Brewfile"
        if same_profile and "brewfile" in self.settings:
            default_brewfile = self.settings["brewfile"]
        default_brewfile = "none" if default_brewfile is None else default_brewfile
        brewfile = input(f"Brewfile path ({default_brewfile}; 'none' to disable): ").strip() or default_brewfile
        default_excluded = " ".join(sorted(self.excluded)) if self.exclude_file.exists() else ("claude" if profile == "work" else "")
        if not same_profile and profile == "work":
            default_excluded = " ".join(sorted(self.excluded | {"claude"}))
        exclude = input(f"Exclude tools ({default_excluded}; 'none' for no exclusions): ").strip() or default_excluded
        default_downloads = self.settings.get("allow_downloads", False) if same_profile else False
        answer = input(f"Allow external shell/plugin downloads? [{'Y/n' if default_downloads else 'y/N'}]: ").strip().lower()
        if answer not in ("", "y", "yes", "n", "no"):
            raise ValueError("Answer yes or no")
        updated = dict(self.settings, profile=profile, packages=packages,
                       brewfile=None if brewfile == "none" else brewfile,
                       allow_downloads=answer in ("y", "yes") if answer else default_downloads)
        self.settings = updated
        self.validate_settings()
        exclusions = [] if exclude == "none" else exclude.split()
        if any(not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9@+._/-]*", tool) for tool in exclusions):
            raise ValueError("Invalid tool name in exclusions")
        atomic_write(self.settings_file, json.dumps(updated, indent=2) + "\n")
        atomic_write(self.exclude_file, "".join(tool + "\n" for tool in sorted(set(exclusions))))
        (self.local / "skills").mkdir(exist_ok=True)
        print(f"Saved local choices in {self.local}. No software installed.")
        print("Review ./install.sh --dry-run, then run ./install.sh to apply configuration.")

    def run(self, command, env=None):
        shown = ([f"{key}={value}" for key, value in (env or {}).items()] + [str(x) for x in command])
        print("$ " + shlex.join(shown), flush=True)
        if not self.args.dry_run:
            subprocess.run([str(x) for x in command], env=dict(os.environ, **(env or {})), check=True)

    def write(self, path, content):
        print(f"Write {path}")
        if not self.args.dry_run:
            atomic_write(path, content)

    def brewfile(self):
        value = (self.args.brewfile if self.args.brewfile is not None else
                 os.environ.get("HOMEBREW_BUNDLE_FILE", self.settings.get("brewfile")))
        if not value:
            raise ValueError("Package installation requires an explicitly selected Brewfile")
        result = self.path(value).resolve()
        if not result.is_file():
            raise ValueError(f"Selected Brewfile is missing: {result}; no fallback will be used")
        if self.settings.get("profile", "work") == "work" and (result == ROOT or ROOT in result.parents):
            raise ValueError("Work profile requires a Brewfile outside the public checkout")
        return result

    def brew_environment(self):
        skipped = set(self.excluded)
        if "claude" in skipped:
            skipped.update(("claude-code", "claude-code@latest"))
        if "nvim" in skipped:
            skipped.add("neovim")
        result = {"HOMEBREW_NO_AUTO_UPDATE": "1", "HOMEBREW_NO_INSTALL_CLEANUP": "1"}
        for kind in ("BREW", "CASK"):
            key = f"HOMEBREW_BUNDLE_{kind}_SKIP"
            result[key] = " ".join(sorted(skipped | set(os.environ.get(key, "").split())))
        return result

    def install_packages(self, system, manifest):
        if not (self.args.install_packages or self.args.upgrade_packages):
            print("Package installation/upgrades: disabled")
            return
        if system == "Darwin":
            print(f"Selected Brewfile: {manifest}\n---\n{manifest.read_text()}---")
            print("Homebrew resolves dependencies; this is a declared manifest, not a dependency-policy audit.")
            command = ["brew", "bundle", "install", f"--file={manifest}"]
            if not self.args.upgrade_packages:
                command.append("--no-upgrade")
            self.run(command, self.brew_environment())
        elif system == "Linux":
            if self.args.upgrade_packages:
                raise ValueError("Use your approved system updater for Linux upgrades")
            aliases = {"neovim": "nvim"}
            packages = []
            for package in self.settings.get("apt_packages", []):
                name = package.split("=", 1)[0].split(":", 1)[0]
                if name not in self.excluded and aliases.get(name, name) not in self.excluded:
                    packages.append(package)
            if not packages:
                raise ValueError("No approved apt_packages selected in settings.json")
            prefix = [] if os.geteuid() == 0 else ["sudo"]
            self.run(prefix + ["apt-get", "update"])
            self.run(prefix + ["apt-get", "install", "-y", "--no-upgrade"] + packages)
        else:
            raise ValueError(f"Unsupported package platform: {system}")

    def shell_setup(self):
        if not self.args.shell_setup:
            print("External shell downloads/updates: disabled")
            return
        sources = {
            "oh-my-zsh": ("https://github.com/ohmyzsh/ohmyzsh.git", Path.home() / ".oh-my-zsh"),
            "powerlevel10k": ("https://github.com/romkatv/powerlevel10k.git", "themes/powerlevel10k"),
            "zsh-autosuggestions": ("https://github.com/zsh-users/zsh-autosuggestions.git", "plugins/zsh-autosuggestions"),
            "zsh-syntax-highlighting": ("https://github.com/zsh-users/zsh-syntax-highlighting.git", "plugins/zsh-syntax-highlighting"),
        }
        if {"zsh", "oh-my-zsh"} & self.excluded:
            return
        custom = Path(os.environ.get("ZSH_CUSTOM", str(Path.home() / ".oh-my-zsh/custom")))
        for name, (url, location) in sources.items():
            if name in self.excluded:
                continue
            target = location if isinstance(location, Path) else custom / location
            if (target / ".git").exists():
                self.run(["git", "-C", target, "pull", "--ff-only"])
            elif target.exists():
                raise ValueError(f"Refusing to replace existing non-Git shell directory: {target}")
            else:
                self.run(["git", "clone", "--depth", "1", url, target])

    def skill_plan(self):
        sources = [ROOT / "skills", self.local / "skills"]
        for value in self.settings.get("skill_sources", []):
            source = self.path(value).resolve()
            if not source.is_dir():
                raise ValueError(f"Explicit skill source missing: {source}")
            sources.append(source)
        skills = {}
        for source in sources:
            if not source.is_dir():
                continue
            print(f"Skill source (linked, never copied): {source}")
            for skill in sorted(source.iterdir()):
                if skill.name.startswith(".") or skill.is_symlink() or not (skill / "SKILL.md").is_file():
                    continue
                target = str(skill.resolve())
                if skill.name in skills and skills[skill.name] != target:
                    raise ValueError(f"Duplicate skill name across sources: {skill.name}")
                skills[skill.name] = target
        targets = {
            "codex": Path(os.environ.get("CODEX_HOME", str(Path.home() / ".codex"))) / "skills",
            "opencode": Path(os.environ.get("XDG_CONFIG_HOME", str(Path.home() / ".config"))) / "opencode/skills",
            "claude": Path(os.environ.get("CLAUDE_CONFIG_DIR", str(Path.home() / ".claude"))) / "skills",
        }
        targets.update({name: self.path(value) for name, value in self.settings.get("skill_targets", {}).items()})
        previous = read_json(self.state_file, {})
        if not isinstance(previous, dict) or not all(
                isinstance(k, str) and isinstance(v, str) and Path(k).is_absolute() and Path(v).is_absolute()
                for k, v in previous.items()):
            raise ValueError("Invalid skill link ownership record")
        if not skills and not previous:
            return {}, {}
        desired = {}
        for tool, directory in targets.items():
            if tool in self.excluded or not self.binary(tool) or not directory.parent.is_dir():
                print(f"Skill target skipped (excluded, binary missing, or configuration absent): {tool}")
                continue
            if directory.is_symlink() or (directory.exists() and not directory.is_dir()):
                raise ValueError(f"Refusing to modify non-directory or symlinked skills directory: {directory}")
            if directory.resolve() == ROOT or ROOT in directory.resolve().parents:
                raise ValueError("Skill destinations must be outside the public checkout")
            for name, source in skills.items():
                destination = directory / name
                check_skill_link(destination, source, previous.get(str(destination)))
                desired[str(destination)] = source
        return previous, desired

    def sync_skills(self, previous, desired):
        for value, source in desired.items():
            check_skill_link(Path(value), source, previous.get(value))
        for value, source in previous.items():
            destination = Path(value)
            if (value not in desired and not destination.parent.is_symlink() and destination.is_symlink()
                    and os.readlink(destination) == source):
                print(f"Remove managed link: {destination} -> {source}")
                if not self.args.dry_run:
                    destination.unlink()
        updated = {value: source for value, source in previous.items() if value in desired}
        for value, source in desired.items():
            destination = Path(value)
            if not destination.is_symlink() or os.readlink(destination) != source:
                print(f"Link {destination} -> {source}")
                if not self.args.dry_run:
                    destination.parent.mkdir(parents=True, exist_ok=True)
                    check_skill_link(destination, source, previous.get(value))
                    if destination.is_symlink():
                        temporary = destination.with_name(destination.name + ".tmp." + uuid.uuid4().hex)
                        try:
                            temporary.symlink_to(source, target_is_directory=True)
                            check_skill_link(destination, source, previous.get(value))
                            os.replace(temporary, destination)
                        finally:
                            temporary.unlink(missing_ok=True)
                    else:
                        destination.symlink_to(source, target_is_directory=True)
            updated[value] = source
        if updated != previous:
            self.write(self.state_file, json.dumps(updated, indent=2) + "\n")

    def stow_package(self, name):
        if name in self.excluded:
            print(f"Configuration excluded: {name}")
            return
        if name == "claude":
            directory = ROOT / "claude"
            target = Path(os.environ.get("CLAUDE_CONFIG_DIR", str(Path.home() / ".claude")))
            package = ".claude"
            if not self.binary("claude") or not target.is_dir():
                print("Claude configuration skipped: installed binary and agent directory are both required")
                return
        else:
            directory, target, package = ROOT, Path.home(), name
        command = ["stow", "--dir", directory, "--target", target, "--no-folding", "--restow", package]
        backups = []
        try:
            for source in sorted((directory / package).iterdir()):
                destination = target / source.name
                if source.is_file() and destination.is_file() and not destination.is_symlink():
                    backup = destination.with_name(destination.name + ".bak." + uuid.uuid4().hex[:12])
                    print(f"Back up {destination} -> {backup}")
                    if not self.args.dry_run:
                        destination.rename(backup)
                        backups.append((destination, backup, source))
            self.run(command)
        except (OSError, subprocess.CalledProcessError):
            for destination, backup, source in reversed(backups):
                if destination.is_symlink() and destination.resolve() == source.resolve():
                    destination.unlink()
                if destination.exists() or destination.is_symlink():
                    print(f"Cannot restore over changed path; original remains at {backup}", file=sys.stderr)
                else:
                    backup.rename(destination)
            raise

    def apply(self):
        if not self.args.skills_only and not self.settings_file.exists():
            raise ValueError("Run ./install.sh --configure first, or use --skills-only")
        if self.args.shell_setup and not self.downloads:
            raise ValueError("External downloads are disabled in local settings; no changes made")
        if self.args.set_shell and "zsh" in self.excluded:
            raise ValueError("Cannot set the login shell while zsh is excluded")
        system = platform.system()
        manifest = self.brewfile() if system == "Darwin" and (
            self.args.install_packages or self.args.upgrade_packages) else None
        previous, desired = self.skill_plan()
        print(f"Profile: {self.settings.get('profile', 'work')}; local files: {self.local}")
        print(f"Automatic tool/plugin downloads allowed: {self.downloads}")
        print(f"Excluded tools: {' '.join(sorted(self.excluded)) or '(none)'}")
        if not self.args.skills_only:
            self.install_packages(system, manifest)
            self.shell_setup()
            runtime = ("export DOTFILES_LOCAL_DIR=" + shlex.quote(str(self.local)) + "\n" +
                       "export DOTFILES_ALLOW_DOWNLOADS=" + ("1" if self.downloads else "0") + "\n" +
                       "export DOTFILES_EXCLUDED_TOOLS=" + shlex.quote(" ".join(sorted(self.excluded))) + "\n" +
                       "export DOTFILES_EXCLUDE_FILE=" + shlex.quote(str(self.exclude_file.resolve())) + "\n" +
                       "export DOTFILES_REPO=" + shlex.quote(str(ROOT)) + "\n")
            self.write(self.state_dir / "runtime.zsh", runtime)
            for package in self.settings.get("packages", []):
                self.stow_package(package)
            if self.args.set_shell:
                zsh = shutil.which("zsh")
                if not zsh:
                    raise ValueError("zsh is not installed")
                self.run(["chsh", "-s", zsh])
            else:
                print("Login shell change: disabled")
        self.sync_skills(previous, desired)


def main():
    if sys.version_info < (3, 9):
        print("Python 3.9+ is required; no setup changes made", file=sys.stderr)
        return 1
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--configure", action="store_true", help="Save local settings; do not install anything")
    parser.add_argument("--dry-run", action="store_true", help="Preview every requested action without executing commands")
    parser.add_argument("--skills-only", action="store_true", help="Link skills only")
    installation = parser.add_mutually_exclusive_group()
    installation.add_argument("--install-packages", action="store_true", help="Install the selected manifest without upgrades")
    installation.add_argument("--upgrade-packages", action="store_true", help="Explicitly allow upgrades in the selected Brewfile")
    parser.add_argument("--brewfile", help="Replace the selected Brewfile; never merge with the personal list")
    parser.add_argument("--shell-setup", action="store_true", help="Explicitly clone/update approved shell dependencies")
    parser.add_argument("--set-shell", action="store_true", help="Explicitly select zsh as the login shell")
    args = parser.parse_args()
    if args.configure and any((args.dry_run, args.skills_only, args.install_packages,
                               args.upgrade_packages, args.brewfile, args.shell_setup, args.set_shell)):
        parser.error("--configure must run by itself")
    if args.skills_only and any((args.install_packages, args.upgrade_packages, args.brewfile,
                                args.shell_setup, args.set_shell)):
        parser.error("--skills-only cannot install software or change the shell")
    try:
        setup = Setup(args)
        if args.configure:
            setup.configure()
        else:
            setup.apply()
    except (ValueError, OSError, EOFError, subprocess.CalledProcessError) as error:
        print(f"Setup failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
