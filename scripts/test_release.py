"""Exercise release.py against a disposable local remote without contacting GitHub."""
import json
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch

import release


class ReleaseTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name)
        root = base / "checkout with spaces"
        for name in (*release.FILES, "scripts/package.py"):
            (root / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(release.ROOT / name, root / name)
        self.root = root
        old = json.loads((root / "package.json").read_bytes())["version"]
        self.old = "v" + old
        self.new = "v" + release.patch(old)
        self.enterContext(patch.object(release, "ROOT", root))
        self.enterContext(patch.object(release, "WEB", (base / "local.git").as_posix()))
        self.enterContext(patch.object(release.time, "sleep"))
        self.read = self.enterContext(patch.object(release, "read_ci", return_value=self.run_result()))
        git = release.git
        git("init", "--quiet", "-b", "main")
        git("config", "user.name", "Release test")
        git("config", "user.email", "test@example.invalid")
        git("config", "commit.gpgsign", "false")
        git("config", "tag.gpgsign", "false")
        git("config", "core.hooksPath", (base / "no-hooks").as_posix())
        git("init", "--quiet", "--bare", release.WEB)
        git("remote", "add", "origin", release.WEB)
        git("add", ".")
        git("commit", "-qm", "Initial")
        git("tag", "-a", self.old, "-m", self.old)
        git("commit", "-q", "--allow-empty", "-m", "New feature")
        git("push", "-q", "origin", "main", self.old)
        self.start = release.clean()

    @staticmethod
    def run_result(conclusion="success"):
        return dict(status="completed", conclusion=conclusion, id=1, html_url="local CI")

    def test_patch_and_tag(self):
        self.assertEqual(release.patch("1.5.9"), "1.5.10")
        release.release(dry_run=True)
        self.assertEqual(release.clean(), self.start)
        self.assertNotIn("refs/tags/" + self.new, release.remote_refs())
        self.read.reset_mock()
        release.release(dry_run=False)
        head = release.clean()
        self.assertNotEqual(head, self.start)
        self.assertEqual([call.args[0] for call in self.read.call_args_list], [self.start, head])
        refs = release.remote_refs()
        self.assertEqual(refs["refs/heads/main"], head)
        self.assertEqual(refs["refs/tags/" + self.new + "^{}"], head)
        self.assertEqual(set(release.git("diff", "--name-only", self.start, head).splitlines()),
                         set(release.FILES))
        with self.assertRaises(RuntimeError):
            release.release(dry_run=False)
        self.assertEqual(head, release.clean())

    def test_failure_after_bump_can_resume(self):
        self.read.side_effect = [self.run_result(), self.run_result("failure"), self.run_result()]
        with self.assertRaises(RuntimeError):
            release.release(dry_run=False)
        head = release.clean()
        self.assertNotIn("refs/tags/" + self.new, release.remote_refs())
        release.release(dry_run=False)
        self.assertEqual(head, release.clean())
        self.assertEqual(release.remote_refs()["refs/tags/" + self.new + "^{}"], head)

    def test_rejects_an_unpushed_commit(self):
        release.git("commit", "-q", "--allow-empty", "-m", "Unpushed work")
        with self.assertRaises(RuntimeError):
            release.release(dry_run=False)
        self.read.assert_not_called()
        self.assertEqual(release.remote_refs()["refs/heads/main"], self.start)

    def test_wrong_branch_or_remote(self):
        release.git("switch", "-q", "-c", "experiment")
        with self.assertRaises(RuntimeError):
            release.release(dry_run=False)
        release.git("switch", "-q", "main")
        release.git("remote", "set-url", "--push", "origin", "another-repository")
        with self.assertRaises(RuntimeError):
            release.release(dry_run=False)
        self.read.assert_not_called()
        self.assertEqual(release.clean(), self.start)

    def test_stops_before_writing(self):
        self.read.return_value = self.run_result("failure")
        with self.assertRaises(RuntimeError):
            release.release(dry_run=False)
        self.assertEqual(release.clean(), self.start)
        (self.root / "unfinished.txt").write_text("unfinished", encoding="utf-8")
        with self.assertRaises(RuntimeError):
            release.release(dry_run=False)
        self.assertEqual(release.remote_refs()["refs/heads/main"], self.start)
        self.assertEqual(self.read.call_count, 1)


if __name__ == "__main__":
    unittest.main()
