"""Offline native-agent transaction tests: no sudo, network, Docker or live state."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("native_updater", ROOT / "scripts/native_updater.py")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
from updater_api import UpdateBridge

OLD = "a" * 40
NEW = "b" * 40


class NativeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.native = self.root / ".sl-native"
        self.runtime = self.native / "runtime"
        self.data = self.native / "data"
        self.runtime.mkdir(parents=True)
        self.data.mkdir()
        (self.runtime / "server.py").write_text("old")
        (self.data / "accounts.sqlite3").write_bytes(b"old-data")
        (self.native / "runtime.env").write_text('SECOND_LIVE_TOKEN="private"\nSECOND_LIVE_PORT="8765"\nSECOND_LIVE_REVISION="' + OLD + '"\n')
        self.agent = mod.NativeUpdater(self.root)
        self.agent.publish()
        self.calls = []
        self.agent.systemctl = self.calls.append
        self.agent.wait_health = lambda port, revision: {"revision": revision}
        self.candidate = self.native / "test-candidate"
        self.candidate.mkdir()
        (self.candidate / "server.py").write_text("new")

    def test_local_harbor_model_survives_candidate_checkout(self):
        source = self.root / "optional-harbor"
        source.mkdir()
        name = "city_props_collection_volume_1.glb"
        (source / name).write_bytes(b"pack")
        (source / "other").write_bytes(b"extra")
        self.agent.run = lambda *args, cwd, **kw: (cwd / ".sl-native/runtime").mkdir()
        for case in ("regular", "link"):
            folder = self.native / case
            dest = folder / "optional-harbor"
            dest.mkdir(parents=True)
            if case == "link":
                (source / name).unlink()
                (source / name).symlink_to(source / "other")
            self.agent.build(folder)
            self.assertFalse((dest / "other").exists())
            if case == "regular":
                self.assertEqual((dest / name).read_bytes(), b"pack")
            else:
                self.assertFalse((dest / name).exists())

    def test_revision_and_existing_config(self):
        mod.set_revision(self.agent.env, NEW)
        self.assertEqual(self.agent.config_revision(), NEW)
        self.assertIn('SECOND_LIVE_TOKEN="private"', self.agent.env.read_text())

    def test_reviewed_request_and_success(self):
        self.agent.current_health = lambda: OLD
        self.agent.remote_head = lambda: NEW
        bridge = UpdateBridge(self.agent.work, "")
        bridge.submit({"action": "check"})
        self.agent.process()
        self.assertEqual(bridge.status()["state"], "available")
        with self.assertRaises(RuntimeError):
            bridge.submit({"action": "install", "revision": "c" * 40})
        self.agent.checkout = lambda folder, sha: self.assertEqual(sha, NEW)
        self.agent.build = lambda folder: self.candidate
        self.agent.preflight = lambda *a: self.assertEqual(self.calls, [])
        bridge.submit({"action": "install", "revision": NEW})
        self.agent.process()
        self.assertEqual(bridge.status()["state"], "success")
        self.assertEqual(self.calls, ["stop", "start"])
        self.assertEqual((self.runtime / "server.py").read_text(), "new")
        self.assertEqual((self.data / "accounts.sqlite3").read_bytes(), b"old-data")
        self.assertEqual((self.agent.last_good / "runtime/server.py").read_text(), "old")
        self.assertEqual(self.agent.config_revision(), NEW)
        self.assertFalse((self.agent.requests / "request.json").exists())

    def test_check_result_does_not_drop_the_next_request(self):
        bridge = UpdateBridge(self.agent.work, "")
        self.agent.current_health = lambda: OLD
        self.agent.remote_head = lambda: NEW
        check = self.agent.check
        def during_check():
            check()
            self.assertEqual(bridge.status()["state"], "queued")
            with self.assertRaises(RuntimeError):
                bridge.submit({"action": "install", "revision": NEW})
        self.agent.check = during_check
        bridge.submit({"action": "check"})
        self.agent.process()
        self.assertEqual(bridge.status()["state"], "available")
        bridge.submit({"action": "install", "revision": NEW})
        self.assertTrue((self.agent.requests / "request.json").exists())

    def test_failed_build_leaves_live_data(self):
        self.agent.current_health = lambda: OLD
        self.agent.remote_head = lambda: NEW
        self.agent.check()
        self.agent.checkout = lambda *a: None
        def fail(*a):
            raise mod.UpdateError("build failed")
        self.agent.build = fail
        bridge = UpdateBridge(self.agent.work, "")
        bridge.submit({"action": "install", "revision": NEW})
        self.agent.process()
        self.assertEqual(bridge.status()["state"], "error")
        self.assertEqual(self.calls, [])
        self.assertEqual((self.runtime / "server.py").read_text(), "old")
        self.assertEqual(self.agent.config_revision(), OLD)

    def test_failed_production_health_restores_runtime_and_data(self):
        def health(port, revision):
            if revision == NEW:
                (self.data / "accounts.sqlite3").write_bytes(b"migrated")
                raise mod.UpdateError("bad health")
            return {"revision": revision}
        self.agent.wait_health = health
        with self.assertRaises(mod.UpdateError):
            self.agent.switch(self.candidate, OLD, NEW)
        self.assertTrue(self.agent.recover())
        self.assertEqual(self.calls, ["stop", "start", "stop", "start"])
        self.assertEqual((self.runtime / "server.py").read_text(), "old")
        self.assertEqual((self.data / "accounts.sqlite3").read_bytes(), b"old-data")
        self.assertEqual(self.agent.config_revision(), OLD)
        self.assertEqual(self.agent.state["state"], "rolled_back")

    def test_interruption_after_runtime_rename(self):
        txn = self.agent.transaction
        txn.mkdir()
        self.agent.journal("prepared", OLD, NEW)
        mod.shutil.copytree(self.data, txn / "data")
        mod.shutil.copy2(self.agent.env, txn / "runtime.env")
        self.agent.journal("backed_up", OLD, NEW)
        self.runtime.rename(txn / "runtime")
        restarted = mod.NativeUpdater(self.root)
        restarted.systemctl = self.calls.append
        restarted.wait_health = lambda *a: {}
        restarted.recover()
        self.assertEqual((self.runtime / "server.py").read_text(), "old")
        self.assertEqual((self.data / "accounts.sqlite3").read_bytes(), b"old-data")
        self.assertEqual(restarted.state["state"], "rolled_back")

    def test_interruption_during_backup_never_restores_partial_data(self):
        self.agent.transaction.mkdir()
        self.agent.journal("prepared", OLD, NEW)
        partial = self.agent.transaction / "data"
        partial.mkdir()
        (partial / "accounts.sqlite3").write_bytes(b"truncated")
        self.agent.recover()
        self.assertEqual((self.data / "accounts.sqlite3").read_bytes(), b"old-data")
        self.assertEqual((self.runtime / "server.py").read_text(), "old")

    def test_busy_manual_build_excludes_updater(self):
        with self.agent.lock():
            with self.assertRaises(mod.UpdateError):
                with self.agent.lock():
                    pass

    def test_invalid_or_auto_requests_rejected(self):
        for request in ({"action":"auto_enable","revision":None},
                        {"action":"install","revision":"; touch /tmp/no"},
                        {"action":"check","revision":None,"command":"sh"}):
            with self.subTest(request=request):
                (self.agent.requests / "request.json").write_text(json.dumps(request))
                self.agent.process()
                self.assertEqual(self.agent.state["state"], "error")
                self.assertEqual(self.calls, [])

    def test_github_head_parser(self):
        self.agent.run = lambda *a, **k: NEW + "\t" + mod.REF
        self.assertEqual(self.agent.remote_head(), NEW)
        self.agent.run = lambda *a, **k: NEW + "\trefs/heads/not-main"
        with self.assertRaises(mod.UpdateError):
            self.agent.remote_head()


if __name__ == "__main__":
    unittest.main()
