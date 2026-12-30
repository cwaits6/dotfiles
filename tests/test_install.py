import contextlib
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("dotfiles_setup", ROOT / "scripts/setup.py")
SETUP = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(SETUP)


class InstallerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name).resolve()
        self.home = self.base / "home"
        self.home.mkdir()
        self.repo = self.base / "dotfiles checkout"
        self.repo.mkdir()
        shutil.copy2(ROOT / "Brewfile", self.repo / "Brewfile")
        for name in SETUP.PACKAGES:
            (self.repo / name).mkdir()
        (self.repo / "zsh/.zshrc").write_text("managed shell")
        claude = self.repo / "claude/.claude"
        claude.mkdir()
        (claude / "settings.json").write_text("{}")
        skill = self.repo / "skills/example"
        skill.mkdir(parents=True)
        (skill / "SKILL.md").write_text("---\nname: example\ndescription: Test fixture\n---\n")
        self.env = os.environ.copy()
        for key in ("CODEX_HOME", "CLAUDE_CONFIG_DIR", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME",
                    "DOTFILES_LOCAL_DIR", "DOTFILES_EXCLUDE_FILE", "HOMEBREW_BUNDLE_FILE", "ZSH_CUSTOM"):
            self.env.pop(key, None)
        self.env.update(HOME=str(self.home), PATH="/usr/bin:/bin", SHELL="/bin/zsh",
                        )
        self.local = self.home / ".config/dotfiles"
        self.state = self.home / ".local/state/dotfiles/skill-links.json"
        self.system = "Darwin"
        self.configure()
        self.effects = {}
        self.binaries = {name: f"/approved/bin/{name}" for name in ("codex", "opencode", "claude", "another", "zsh")}

    def configure(self, **values):
        self.local.mkdir(parents=True, exist_ok=True)
        settings = dict(profile="work", packages=[], brewfile="Brewfile", allow_downloads=False)
        settings.update(values)
        (self.local / "settings.json").write_text(json.dumps(settings))
        return settings

    def run_installer(self, *args, input=None, ok=True):
        stdout, stderr = io.StringIO(), io.StringIO()
        answers = iter((input or "").splitlines())
        with patch.dict(os.environ, self.env, clear=True), patch.object(SETUP, "ROOT", self.repo), \
                patch.object(SETUP.platform, "system", return_value=self.system), \
                patch.object(SETUP.os, "geteuid", return_value=501), \
                patch.object(SETUP.shutil, "which", side_effect=lambda name: self.binaries.get(name)), \
                patch.object(SETUP.subprocess, "run", side_effect=self.mock_command), \
                patch("subprocess.Popen", side_effect=AssertionError("External processes are forbidden in tests")), \
                patch("sys.argv", ["install.sh", *args]), \
                patch("builtins.input", side_effect=lambda prompt: next(answers)), \
                contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            try:
                status = SETUP.main()
            except SystemExit as error:
                status = error.code
        result = subprocess.CompletedProcess(args, status, stdout.getvalue(), stderr.getvalue())
        if ok:
            self.assertEqual(status, 0, result.stdout + result.stderr)
        else:
            self.assertNotEqual(status, 0, result.stdout + result.stderr)
        return result

    def exclude(self, text):
        (self.local / "exclude").write_text(text)

    def mock_command(self, command, env=None, check=True):
        command = [str(value) for value in command]
        name = Path(command[0]).name
        self.assertIn(name, ("brew", "git", "stow", "chsh", "sudo", "apt-get"), "Unexpected external command")
        effect = self.effects.get(name, "")
        if effect == 2:
            raise subprocess.CalledProcessError(2, command)
        if callable(effect):
            effect(command)
        log = self.base / "commands"
        with log.open("a") as output:
            output.write(" ".join(command) + "\n")
            if name == "brew":
                manifest = next(arg[len("--file="):] for arg in command if arg.startswith("--file="))
                (self.base / "selected-brewfile").write_text(Path(manifest).read_text())
                output.write("skips " + env.get("HOMEBREW_BUNDLE_BREW_SKIP", "") + " " +
                             env.get("HOMEBREW_BUNDLE_CASK_SKIP", "") + "\n")
        if name == "stow":
            directory = Path(command[command.index("--dir") + 1])
            target = Path(command[command.index("--target") + 1])
            package = directory / command[-1]
            files = [source for source in package.rglob("*") if source.is_file()]
            for source in files:
                destination = target / source.relative_to(package)
                if (destination.exists() or destination.is_symlink()) and not (
                        destination.is_symlink() and destination.resolve() == source.resolve()):
                    raise subprocess.CalledProcessError(2, command)
            for source in files:
                destination = target / source.relative_to(package)
                destination.parent.mkdir(parents=True, exist_ok=True)
                if not destination.is_symlink():
                    destination.symlink_to(source)
        return subprocess.CompletedProcess(command, 0)

    def test_default_never_installs_downloads_or_changes_shell(self):
        self.configure(packages=["zsh"])
        self.run_installer()
        commands = (self.base / "commands").read_text()
        self.assertIn("stow", commands)
        for command in ("brew", "sudo", "git", "chsh"):
            self.assertNotIn(command + " ", commands)

    def test_unconfigured_machine_stops_without_changes(self):
        (self.local / "settings.json").unlink()
        result = self.run_installer(ok=False)
        self.assertIn("--configure", result.stderr)
        self.assertFalse((self.base / "commands").exists())

    def test_absent_agents_are_not_created(self):
        self.run_installer("--skills-only")
        for name in (".codex", ".claude", ".config/opencode"):
            self.assertFalse((self.home / name).exists())
        self.assertFalse(self.state.exists())

    def test_links_existing_agents_and_is_idempotent(self):
        for directory in (".codex", ".config/opencode", ".claude"):
            (self.home / directory).mkdir(parents=True)
        self.run_installer("--skills-only")
        link = self.home / ".codex/skills/example"
        first_stat = link.lstat()
        for directory in (".codex", ".config/opencode", ".claude"):
            self.assertEqual((self.home / directory / "skills/example").resolve(), self.repo / "skills/example")
        self.run_installer("--skills-only")
        self.assertEqual(link.lstat().st_ino, first_stat.st_ino)

    def test_full_dry_run_shows_requested_actions_without_writes_or_commands(self):
        self.configure(packages=["zsh"], allow_downloads=True)
        self.exclude("claude\n")
        (self.local / "Brewfile").write_text('tap "approved/tools"\nbrew "stow"\n')
        (self.home / ".codex").mkdir()
        result = self.run_installer("--dry-run", "--install-packages", "--shell-setup", "--set-shell")
        for expected in ("approved/tools", "--no-upgrade", "git clone", "stow", "chsh", "Link "):
            self.assertIn(expected, result.stdout)
        self.assertFalse((self.base / "commands").exists())
        self.assertFalse((self.home / ".local").exists())
        self.assertFalse((self.home / ".codex/skills").exists())

    def test_conflicts_preserve_files_and_unrelated_links_before_install(self):
        (self.local / "Brewfile").write_text('brew "stow"\n')
        destination = self.home / ".codex/skills"
        destination.mkdir(parents=True)
        local = destination / "example"
        local.mkdir()
        (local / "SKILL.md").write_text("private skill")
        self.run_installer("--install-packages", ok=False)
        self.assertEqual((local / "SKILL.md").read_text(), "private skill")
        self.assertFalse((self.base / "commands").exists())
        shutil.rmtree(local)
        local.symlink_to(self.base / "missing-private-skill")
        self.run_installer("--skills-only", ok=False)
        self.assertEqual(os.readlink(local), str(self.base / "missing-private-skill"))

    def test_symlinked_skills_directory_is_untouched(self):
        destination = self.home / ".codex"
        destination.mkdir()
        external = self.base / "plugin-skills"
        external.mkdir()
        (destination / "skills").symlink_to(external)
        self.run_installer("--skills-only", ok=False)
        self.assertEqual(list(external.iterdir()), [])

    def test_exclusion_removes_only_managed_links(self):
        (self.home / ".codex").mkdir()
        self.run_installer("--skills-only")
        local = self.home / ".codex/skills/private"
        local.mkdir()
        (local / "SKILL.md").write_text("local")
        self.exclude("# Local choices\ncodex\n")
        self.run_installer("--skills-only")
        self.assertFalse((local.parent / "example").is_symlink())
        self.assertEqual((local / "SKILL.md").read_text(), "local")

    def test_deleted_skill_removes_only_its_managed_link(self):
        (self.home / ".codex").mkdir()
        self.run_installer("--skills-only")
        shutil.rmtree(self.repo / "skills/example")
        self.run_installer("--skills-only")
        self.assertFalse((self.home / ".codex/skills/example").is_symlink())

    def test_changed_unrelated_link_is_not_pruned(self):
        (self.home / ".codex").mkdir()
        self.run_installer("--skills-only")
        link = self.home / ".codex/skills/example"
        link.unlink()
        link.symlink_to(self.base / "private-local-skill")
        shutil.rmtree(self.repo / "skills/example")
        self.run_installer("--skills-only")
        self.assertEqual(os.readlink(link), str(self.base / "private-local-skill"))

    def test_checkout_move_repairs_existing_links(self):
        (self.home / ".codex").mkdir()
        self.run_installer("--skills-only")
        moved = self.base / "moved checkout"
        self.repo.rename(moved)
        self.repo = moved
        self.run_installer("--skills-only")
        self.assertEqual((self.home / ".codex/skills/example").resolve(), self.repo / "skills/example")

    def test_private_skills_link_without_copying_into_public_checkout(self):
        (self.home / ".config/opencode").mkdir(parents=True)
        private = self.local / "skills/work-review"
        private.mkdir(parents=True)
        (private / "SKILL.md").write_text("private instructions")
        self.run_installer("--skills-only")
        self.assertEqual((self.home / ".config/opencode/skills/work-review").resolve(), private)
        self.assertFalse((self.repo / "skills/work-review").exists())
        (private / "SKILL.md").write_text("edited once")
        self.assertEqual((self.home / ".config/opencode/skills/work-review/SKILL.md").read_text(), "edited once")

    def test_duplicate_skill_names_fail_before_any_changes(self):
        private = self.local / "skills/example"
        private.mkdir(parents=True)
        (private / "SKILL.md").write_text("private")
        (self.home / ".codex").mkdir()
        self.run_installer("--skills-only", ok=False)
        self.assertFalse(self.state.exists())

    def test_missing_explicit_skill_source_does_not_prune_existing_links(self):
        (self.home / ".codex").mkdir()
        self.run_installer("--skills-only")
        self.configure(skill_sources=["missing private checkout"])
        self.run_installer("--skills-only", ok=False)
        self.assertTrue((self.home / ".codex/skills/example").is_symlink())

    def test_custom_private_repo_and_agent_directories(self):
        private_repo = self.base / "private settings repo"
        shutil.move(self.local, private_repo)
        self.local = private_repo
        self.env["DOTFILES_LOCAL_DIR"] = str(private_repo)
        codex = self.base / "custom codex"
        opencode = self.base / "config/opencode"
        claude = self.base / "custom claude"
        extra = self.base / "another-agent"
        for directory in (codex, opencode, claude, extra):
            directory.mkdir(parents=True)
        self.env.update(CODEX_HOME=str(codex), XDG_CONFIG_HOME=str(opencode.parent),
                        CLAUDE_CONFIG_DIR=str(claude))
        self.configure(skill_targets={"another": str(extra / "skills")})
        self.run_installer("--skills-only")
        for directory in (codex, opencode, claude, extra):
            self.assertEqual((directory / "skills/example").resolve(), self.repo / "skills/example")
        self.assertFalse((self.home / ".codex").exists())

    def test_approved_brewfile_replaces_personal_and_has_no_implicit_upgrade(self):
        approved = self.local / "company Brewfile"
        approved.write_text('brew "stow"\n')
        self.env["HOMEBREW_BUNDLE_FILE"] = str(approved)
        self.run_installer("--install-packages")
        self.assertEqual((self.base / "selected-brewfile").read_text(), 'brew "stow"\n')
        self.assertIn("--no-upgrade", (self.base / "commands").read_text())

    def test_cli_brewfile_override_wins_over_environment(self):
        approved = self.local / "Brewfile"
        approved.write_text('brew "stow"\n')
        self.env["HOMEBREW_BUNDLE_FILE"] = str(self.base / "missing")
        self.run_installer("--install-packages", "--brewfile", str(approved))
        self.assertEqual((self.base / "selected-brewfile").read_text(), approved.read_text())

    def test_missing_selected_brewfile_has_no_fallback_or_changes(self):
        self.configure(packages=["zsh"])
        self.env["HOMEBREW_BUNDLE_FILE"] = str(self.base / "missing")
        self.run_installer("--install-packages", ok=False)
        self.assertFalse((self.base / "commands").exists())
        self.assertFalse((self.home / ".local").exists())

    def test_personal_brewfile_requires_explicit_selection_and_install(self):
        self.configure(profile="personal", brewfile="@dotfiles/Brewfile")
        self.run_installer()
        self.assertFalse((self.base / "selected-brewfile").exists())
        self.run_installer("--install-packages")
        self.assertEqual((self.base / "selected-brewfile").read_text(), (self.repo / "Brewfile").read_text())

    def test_brew_failure_is_nonzero_and_stops_configuration(self):
        self.configure(packages=["zsh"])
        (self.local / "Brewfile").write_text('brew "stow"\n')
        self.effects["brew"] = 2
        self.run_installer("--install-packages", ok=False)
        self.assertFalse((self.base / "commands").exists())
        self.assertFalse((self.home / ".local").exists())

    def test_stow_failure_restores_original_shell_files(self):
        self.configure(packages=["zsh"])
        original = self.home / ".zshrc"
        original.write_text("corporate shell configuration")
        self.effects["stow"] = 2
        self.run_installer(ok=False)
        self.assertEqual(original.read_text(), "corporate shell configuration")
        self.assertEqual(list(self.home.glob(".zshrc.bak.*")), [])

    def test_stow_conflict_restores_original(self):
        self.configure(packages=["zsh"])
        original = self.home / ".zshrc"
        original.write_text("corporate shell configuration")
        (self.repo / "zsh/.zprofile").write_text("new profile")
        (self.home / ".zprofile").symlink_to(self.base / "unrelated-profile")
        self.run_installer(ok=False)
        self.assertEqual(original.read_text(), "corporate shell configuration")
        self.assertTrue((self.home / ".zprofile").is_symlink())

    def test_custom_claude_root_and_repeat_install(self):
        self.configure(packages=["claude"])
        custom = self.base / "custom claude"
        custom.mkdir()
        self.env["CLAUDE_CONFIG_DIR"] = str(custom)
        self.run_installer()
        self.run_installer()
        self.assertEqual((custom / "settings.json").resolve(), self.repo / "claude/.claude/settings.json")
        self.assertFalse((self.home / ".claude").exists())

    def test_exclusions_apply_to_native_brew_and_configuration(self):
        self.configure(packages=["claude", "nvim", "zsh"])
        (self.local / "Brewfile").write_text('brew "neovim"\ncask "claude-code@latest"\n')
        self.exclude("claude\nnvim\nzsh\n")
        self.run_installer("--install-packages")
        commands = (self.base / "commands").read_text()
        self.assertIn("neovim", commands)
        self.assertIn("claude-code@latest", commands)
        self.assertNotIn("stow ", commands)

    def test_shell_downloads_require_explicit_option_and_local_permission(self):
        self.run_installer("--shell-setup", ok=False)
        self.assertFalse((self.base / "commands").exists())
        self.configure(allow_downloads=True)
        self.run_installer()
        self.assertFalse((self.base / "commands").exists())
        self.run_installer("--shell-setup")
        self.assertIn("git clone", (self.base / "commands").read_text())

    def test_linux_uses_only_local_approved_apt_packages(self):
        self.system = "Linux"
        self.configure(apt_packages=["stow", "git"])
        self.run_installer()
        self.assertFalse((self.base / "commands").exists())
        self.run_installer("--install-packages")
        commands = (self.base / "commands").read_text()
        self.assertIn("apt-get install -y --no-upgrade stow git", commands)
        self.assertNotIn("fzf", commands)
        self.assertNotIn("git clone", commands)

    def test_linux_missing_approved_packages_fails_before_commands(self):
        self.system = "Linux"
        self.run_installer("--install-packages", ok=False)
        self.assertFalse((self.base / "commands").exists())

    def test_wizard_saves_only_private_configuration_and_preserves_extras(self):
        self.configure(skill_sources=["~/private-skills"])
        self.run_installer("--configure", input="work\nzsh\nBrewfile\nclaude\nno\n")
        settings = json.loads((self.local / "settings.json").read_text())
        self.assertEqual(settings["profile"], "work")
        self.assertEqual(settings["skill_sources"], ["~/private-skills"])
        self.assertEqual((self.local / "exclude").read_text(), "claude\n")
        self.assertTrue((self.local / "skills").is_dir())
        self.assertFalse((self.base / "commands").exists())
        self.assertFalse((self.repo / "settings.json").exists())

    def test_wizard_invalid_selection_preserves_settings(self):
        before = (self.local / "settings.json").read_text()
        self.run_installer("--configure", input="work\nnot-a-package\nBrewfile\nclaude\nno\n", ok=False)
        self.assertEqual((self.local / "settings.json").read_text(), before)

    def test_conflicting_modes_do_not_write(self):
        before = (self.local / "settings.json").read_text()
        self.run_installer("--dry-run", "--configure", ok=False)
        self.assertEqual((self.local / "settings.json").read_text(), before)
        self.run_installer("--skills-only", "--install-packages", ok=False)

    def test_private_settings_cannot_be_placed_in_public_checkout(self):
        self.env["DOTFILES_LOCAL_DIR"] = str(self.repo / "local")
        self.run_installer("--configure", ok=False)
        self.assertFalse((self.repo / "local").exists())

    def test_upgrade_requires_its_own_option(self):
        (self.local / "Brewfile").write_text('brew "stow"\n')
        self.run_installer("--upgrade-packages")
        self.assertNotIn("--no-upgrade", (self.base / "commands").read_text())

    def test_linux_exclusions_normalize_aliases_architectures_and_versions(self):
        self.system = "Linux"
        self.configure(apt_packages=["neovim:arm64=0.11.2-1~deb12", "git:arm64", "stow"])
        self.exclude("nvim\ngit\n")
        self.run_installer("--install-packages")
        commands = (self.base / "commands").read_text()
        self.assertIn("apt-get install -y --no-upgrade stow", commands)
        self.assertNotIn("neovim", commands)
        self.assertNotIn("git:arm64", commands)

    def test_wizard_preserves_disabled_brewfile_and_empty_exclusions(self):
        self.configure(brewfile=None)
        self.exclude("")
        self.run_installer("--configure", input="\n" * 5)
        self.assertIsNone(json.loads((self.local / "settings.json").read_text())["brewfile"])
        self.assertEqual((self.local / "exclude").read_text(), "")

    def test_switching_personal_to_work_resets_download_and_manifest_defaults(self):
        self.configure(profile="personal", packages=["nvim"],
                       brewfile="@dotfiles/Brewfile", allow_downloads=True)
        self.exclude("")
        self.run_installer("--configure", input="work\n\n\n\n\n")
        settings = json.loads((self.local / "settings.json").read_text())
        self.assertEqual(settings["brewfile"], "Brewfile")
        self.assertFalse(settings["allow_downloads"])
        self.assertEqual(settings["packages"], ["zsh"])
        self.assertEqual((self.local / "exclude").read_text(), "claude\n")

    def test_runtime_preserves_custom_exclusion_file_and_checkout(self):
        custom = self.base / "custom excluded tools"
        custom.write_text("claude\n")
        self.env["DOTFILES_EXCLUDE_FILE"] = str(custom)
        self.run_installer()
        runtime = (self.home / ".local/state/dotfiles/runtime.zsh").read_text()
        import shlex
        values = dict(shlex.split(line[len("export "):])[0].split("=", 1)
                      for line in runtime.splitlines())
        self.assertEqual(values["DOTFILES_EXCLUDE_FILE"], str(custom))
        self.assertEqual(values["DOTFILES_EXCLUDED_TOOLS"], "claude")
        self.assertEqual(values["DOTFILES_REPO"], str(self.repo))

    def test_pruning_does_not_follow_replaced_skills_directory(self):
        (self.home / ".codex").mkdir()
        self.run_installer("--skills-only")
        directory = self.home / ".codex/skills"
        outside = self.base / "external plugin directory"
        directory.rename(outside)
        directory.symlink_to(outside)
        self.exclude("codex\n")
        self.run_installer("--skills-only")
        self.assertTrue((outside / "example").is_symlink())

    def test_failed_atomic_skill_update_preserves_previous_link(self):
        (self.home / ".codex").mkdir()
        self.run_installer("--skills-only")
        link = self.home / ".codex/skills/example"
        previous = os.readlink(link)
        moved = self.base / "moved checkout"
        self.repo.rename(moved)
        self.repo = moved
        with patch.object(SETUP.os, "replace", side_effect=OSError("injected failure")):
            self.run_installer("--skills-only", ok=False)
        self.assertEqual(os.readlink(link), previous)

    def test_file_created_during_stow_is_not_overwritten_by_skill_link(self):
        self.configure(packages=["zsh"])
        (self.home / ".codex").mkdir()
        destination = self.home / ".codex/skills/example"
        def create_file(command):
            destination.parent.mkdir(parents=True)
            destination.write_text("created by another tool")
        self.effects["stow"] = create_file
        self.run_installer(ok=False)
        self.assertEqual(destination.read_text(), "created by another tool")
        self.assertFalse(self.state.exists())

    def test_link_created_during_stow_is_not_overwritten_by_skill_link(self):
        self.configure(packages=["zsh"])
        (self.home / ".codex").mkdir()
        destination = self.home / ".codex/skills/example"
        external = self.base / "unrelated private skill"
        def create_link(command):
            destination.parent.mkdir(parents=True)
            destination.symlink_to(external)
        self.effects["stow"] = create_link
        self.run_installer(ok=False)
        self.assertEqual(os.readlink(destination), str(external))
        self.assertFalse(self.state.exists())

    def test_skill_targets_cannot_publish_private_links_in_public_checkout(self):
        self.configure(skill_targets={"another": str(self.repo / "new-skills")})
        self.run_installer("--skills-only", ok=False)
        self.assertFalse((self.repo / "new-skills").exists())

    def test_excluded_login_shell_fails_before_configuration_or_installs(self):
        self.configure(packages=["zsh"])
        self.exclude("zsh\n")
        self.run_installer("--set-shell", ok=False)
        self.assertFalse((self.base / "commands").exists())
        self.assertFalse((self.home / ".local").exists())

    def test_relative_exclusion_path_is_relative_to_private_directory(self):
        self.env["DOTFILES_EXCLUDE_FILE"] = "machine-exclude"
        self.run_installer("--configure", input="work\nnone\nnone\nclaude\nno\n")
        self.assertEqual((self.local / "machine-exclude").read_text(), "claude\n")
        self.assertFalse((self.repo / "machine-exclude").exists())

    def test_private_exclusion_and_state_cannot_be_written_in_public_checkout(self):
        self.env["DOTFILES_EXCLUDE_FILE"] = str(self.repo / "exclude")
        self.run_installer("--configure", ok=False)
        self.assertFalse((self.repo / "exclude").exists())
        self.env.pop("DOTFILES_EXCLUDE_FILE")
        self.env["XDG_STATE_HOME"] = str(self.repo / "state")
        self.run_installer(ok=False)
        self.assertFalse((self.repo / "state").exists())

    def test_empty_sources_do_not_interfere_with_existing_plugin_directory(self):
        shutil.rmtree(self.repo / "skills/example")
        destination = self.home / ".codex"
        destination.mkdir()
        external = self.base / "existing plugin skills"
        external.mkdir()
        (destination / "skills").symlink_to(external)
        self.run_installer("--skills-only")
        self.assertEqual(list(external.iterdir()), [])
        self.assertFalse(self.state.exists())

    def test_existing_directories_without_binaries_receive_no_skills(self):
        for directory in (".codex", ".config/opencode", ".claude"):
            (self.home / directory).mkdir(parents=True)
        self.binaries.clear()
        self.run_installer("--skills-only")
        for directory in (".codex", ".config/opencode", ".claude"):
            self.assertEqual(list((self.home / directory).iterdir()), [])
        self.assertFalse(self.state.exists())

    def test_only_installed_enabled_harness_receives_skills(self):
        for directory in (".codex", ".config/opencode", ".claude"):
            (self.home / directory).mkdir(parents=True)
        self.binaries = {"opencode": "/approved/bin/opencode"}
        self.run_installer("--skills-only")
        self.assertTrue((self.home / ".config/opencode/skills/example").is_symlink())
        self.assertEqual(list((self.home / ".codex").iterdir()), [])
        self.assertEqual(list((self.home / ".claude").iterdir()), [])

    def test_removed_binary_prunes_only_installer_owned_links(self):
        (self.home / ".codex").mkdir()
        self.run_installer("--skills-only")
        private = self.home / ".codex/skills/other-local"
        private.mkdir()
        self.binaries.pop("codex")
        self.run_installer("--skills-only")
        self.assertFalse((private.parent / "example").is_symlink())
        self.assertTrue(private.is_dir())

    def test_claude_stow_requires_installed_binary(self):
        self.configure(packages=["claude"])
        (self.home / ".claude").mkdir()
        self.binaries.pop("claude")
        self.run_installer()
        self.assertFalse((self.base / "commands").exists())
        self.assertEqual(list((self.home / ".claude").iterdir()), [])

    def test_custom_harness_binary_and_path_overrides(self):
        destination = self.base / "another harness"
        destination.mkdir()
        self.configure(skill_targets={"custom": str(destination / "skills")},
                       skill_binaries={"custom": "tools/custom-cli"})
        self.binaries = {str(self.local / "tools/custom-cli"): "/approved/bin/custom-cli"}
        self.run_installer("--skills-only")
        self.assertTrue((destination / "skills/example").is_symlink())

    def test_work_profile_rejects_saved_personal_brewfile_before_commands(self):
        self.configure(brewfile="@dotfiles/Brewfile")
        self.run_installer("--install-packages", ok=False)
        self.assertFalse((self.base / "commands").exists())
        self.assertFalse((self.home / ".local").exists())

    def test_work_profile_rejects_inherited_personal_brewfile(self):
        (self.local / "Brewfile").write_text('brew "stow"\n')
        self.env["HOMEBREW_BUNDLE_FILE"] = str(self.repo / "Brewfile")
        self.run_installer("--dry-run", "--install-packages", ok=False)
        self.assertFalse((self.base / "commands").exists())


if __name__ == "__main__":
    unittest.main()
