import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]


class InstallerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name).resolve()
        self.home = self.base / "home"
        self.home.mkdir()
        self.repo = self.base / "dotfiles checkout"
        self.repo.mkdir()
        for name in ("install.sh", "Brewfile"):
            shutil.copy2(ROOT / name, self.repo / name)
        skill = self.repo / "skills/example"
        skill.mkdir(parents=True)
        (skill / "SKILL.md").write_text("---\nname: example\ndescription: Test fixture\n---\n")
        self.env = os.environ.copy()
        for key in ("CODEX_HOME", "CLAUDE_CONFIG_DIR", "XDG_CONFIG_HOME", "XDG_DATA_HOME",
                    "DOTFILES_EXCLUDE_FILE", "ZSH_CUSTOM", "BASH_ENV", "ENV"):
            self.env.pop(key, None)
        self.bin = self.base / "bin"
        self.bin.mkdir()
        self.env.update(HOME=str(self.home), PATH=f"{self.bin}:/usr/bin:/bin", SHELL="/bin/zsh",
                        TEST_LOG=str(self.base / "commands"),
                        TEST_BREWFILE=str(self.base / "filtered-brewfile"))
        self.exclude_file = self.home / ".config/dotfiles/exclude"
        self.pointer = self.home / ".local/share/dotfiles/skills"

    def run_installer(self, *args, input=None, ok=True):
        result = subprocess.run(["/bin/bash", str(self.repo / "install.sh"), *args],
                                env=self.env, input=input, text=True, capture_output=True)
        if ok:
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        else:
            self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        return result

    def exclude(self, text):
        self.exclude_file.parent.mkdir(parents=True, exist_ok=True)
        self.exclude_file.write_text(text)

    def stub(self, name, body):
        path = self.bin / name
        path.write_text("#!/bin/bash\nset -eu\n" + body + "\n")
        path.chmod(0o755)

    def mock_macos_install(self):
        self.stub("uname", "echo Darwin")
        self.stub("brew", 'cat > "$TEST_BREWFILE"')
        self.stub("stow", 'printf "%s\n" "$*" >> "$TEST_LOG"')
        self.stub("git", 'printf "git %s\\n" "$*" >> "$TEST_LOG"')
        self.stub("chsh", 'printf "chsh %s\\n" "$*" >> "$TEST_LOG"')

    def test_absent_agents_are_not_created(self):
        self.run_installer("--skills-only")
        self.assertEqual(list(self.home.iterdir()), [])

    def test_links_existing_agents_and_is_idempotent(self):
        for directory in (".codex", ".config/opencode", ".claude"):
            (self.home / directory).mkdir(parents=True)
        self.run_installer("--skills-only")
        link = self.home / ".codex/skills/example"
        first_stat = link.lstat()
        for directory in (".codex", ".config/opencode", ".claude"):
            self.assertEqual((self.home / directory / "skills/example").resolve(),
                             self.repo / "skills/example")
        self.run_installer("--skills-only")
        self.assertEqual(link.lstat().st_ino, first_stat.st_ino)

    def test_dry_run_does_not_write(self):
        (self.home / ".codex").mkdir()
        result = self.run_installer("--dry-run")
        self.assertIn("Would run:", result.stdout)
        self.assertEqual(list((self.home / ".codex").iterdir()), [])
        self.assertFalse((self.home / ".local").exists())

    def test_conflicts_preserve_files_and_unrelated_links(self):
        destination = self.home / ".codex/skills"
        destination.mkdir(parents=True)
        local = destination / "example"
        local.mkdir()
        (local / "SKILL.md").write_text("private skill")
        self.run_installer("--skills-only", ok=False)
        self.assertEqual((local / "SKILL.md").read_text(), "private skill")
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
        result = self.run_installer("--skills-only")
        self.assertIn("symlinked skills directory", result.stderr)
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

    def test_checkout_move_repairs_existing_links(self):
        (self.home / ".codex").mkdir()
        self.run_installer("--skills-only")
        moved = self.base / "moved checkout"
        self.repo.rename(moved)
        self.repo = moved
        self.run_installer("--skills-only")
        self.assertEqual((self.home / ".codex/skills/example").resolve(),
                         self.repo / "skills/example")

    def test_real_directory_at_managed_pointer_is_preserved(self):
        (self.home / ".codex").mkdir()
        self.pointer.mkdir(parents=True)
        marker = self.pointer / "private"
        marker.write_text("keep")
        self.run_installer("--skills-only", ok=False)
        self.assertEqual(marker.read_text(), "keep")

    def test_custom_agent_directories(self):
        codex = self.base / "custom codex"
        opencode = self.base / "config/opencode"
        claude = self.base / "custom claude"
        for directory in (codex, opencode, claude):
            directory.mkdir(parents=True)
        self.env.update(CODEX_HOME=str(codex), XDG_CONFIG_HOME=str(opencode.parent),
                        CLAUDE_CONFIG_DIR=str(claude), XDG_DATA_HOME=str(self.base / "data"))
        self.run_installer("--skills-only")
        for directory in (codex, opencode, claude):
            self.assertEqual((directory / "skills/example").resolve(), self.repo / "skills/example")
        self.assertFalse((self.home / ".codex").exists())

    def test_wizard_saves_only_local_configuration(self):
        self.run_installer("--configure", input="claude neovim archon\n")
        self.assertEqual(self.exclude_file.read_text(), "claude\nnvim\narchon\n")
        self.assertFalse(self.pointer.exists())
        self.assertFalse((self.base / "commands").exists())
        self.run_installer("--configure", input="\n")
        self.assertEqual(self.exclude_file.read_text(), "claude\nnvim\narchon\n")
        self.run_installer("--configure", input="none\n")
        self.assertEqual(self.exclude_file.read_text(), "")

    def test_wizard_rejects_invalid_input_without_overwriting(self):
        self.exclude("claude\n")
        self.run_installer("--configure", input="not-a-managed-tool\n", ok=False)
        self.assertEqual(self.exclude_file.read_text(), "claude\n")

    def test_configure_cannot_override_dry_run(self):
        self.run_installer("--dry-run", "--configure", input="none\n", ok=False)
        self.assertFalse(self.exclude_file.exists())

    def test_exclusions_apply_to_installs_stow_and_skills(self):
        self.mock_macos_install()
        (self.home / ".claude").mkdir()
        (self.home / ".codex").mkdir()
        self.exclude("claude\nnvim\narchon\nzsh\n")
        self.run_installer()
        brewfile = (self.base / "filtered-brewfile").read_text()
        self.assertNotIn('cask "claude-code@latest"', brewfile)
        self.assertNotIn('brew "neovim"', brewfile)
        self.assertNotIn('brew "coleam00/archon/archon"', brewfile)
        self.assertIn('cask "codex"', brewfile)
        commands = (self.base / "commands").read_text()
        for package in ("claude", "nvim", "zsh"):
            self.assertNotIn("--restow " + package, commands)
        self.assertNotIn("git clone", commands)
        self.assertEqual(list((self.home / ".claude").iterdir()), [])
        self.assertTrue((self.home / ".codex/skills/example").is_symlink())

    def test_linux_exclusions_apply_to_apt_and_shell_setup(self):
        self.stub("uname", "echo Linux")
        self.stub("sudo", 'printf "sudo %s\\n" "$*" >> "$TEST_LOG"')
        self.stub("stow", 'printf "stow %s\\n" "$*" >> "$TEST_LOG"')
        self.stub("git", 'printf "git %s\\n" "$*" >> "$TEST_LOG"')
        self.exclude("zsh\nfzf\nzoxide\n")
        self.run_installer()
        commands = (self.base / "commands").read_text()
        self.assertIn("apt-get install -y -qq stow git curl", commands)
        self.assertNotIn("zoxide", commands)
        self.assertNotIn("git clone", commands)
        self.assertNotIn("--restow zsh", commands)

    def test_custom_claude_root_applies_to_full_install(self):
        self.mock_macos_install()
        claude = self.base / "custom claude"
        claude.mkdir()
        self.env["CLAUDE_CONFIG_DIR"] = str(claude)
        self.run_installer()
        commands = (self.base / "commands").read_text()
        self.assertIn(f"--target {claude} --no-folding --restow .claude", commands)
        self.assertFalse((self.home / ".claude").exists())

    def test_excluding_oh_my_zsh_skips_plugins(self):
        self.mock_macos_install()
        self.exclude("oh-my-zsh\n")
        self.run_installer()
        commands = (self.base / "commands").read_text()
        self.assertNotIn("git clone", commands)

    def test_default_install_does_not_add_absent_claude(self):
        self.mock_macos_install()
        self.run_installer()
        self.assertNotIn('cask "claude-code@latest"',
                         (self.base / "filtered-brewfile").read_text())
        self.assertFalse((self.home / ".claude").exists())


if __name__ == "__main__":
    unittest.main()
