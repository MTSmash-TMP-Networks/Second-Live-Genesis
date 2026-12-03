import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from distributed_world import Authority, instance_mode, validate_world, MAX_CHECKPOINT


class DistributedWorldTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.now = 100.0
        self.path = Path(self.tmp.name) / "authority.sqlite"
        self.a = Authority(self.path, lambda: self.now)
        self.a.approve("amsterdam")
        self.a.approve("new-york")

    def test_modes_fail_closed(self):
        self.assertEqual(instance_mode(), "solo")
        for mode in ("private", "mesh"):
            self.assertEqual(instance_mode(mode), mode)
        with self.assertRaises(ValueError):
            instance_mode("automatic-public")

    def test_unapproved_and_revoked(self):
        with self.assertRaises(PermissionError):
            self.a.acquire("city", "north", "unknown")
        epoch = self.a.acquire("city", "north", "amsterdam")
        self.a.revoke("amsterdam")
        with self.assertRaises(PermissionError):
            self.a.renew("city", "north", "amsterdam", epoch)
        self.assertEqual(self.a.acquire("city", "north", "new-york"), epoch+1)

    def test_takeover_checkpoint_fencing_persists(self):
        epoch = self.a.acquire("city", "north", "amsterdam", ttl=5)
        self.a.checkpoint("city", "north", "amsterdam", epoch, b"saved")
        with self.assertRaises(RuntimeError):
            self.a.acquire("city", "north", "new-york")
        self.now += 5
        a = Authority(self.path, lambda: self.now)
        next_epoch = a.acquire("city", "north", "new-york")
        self.assertEqual(next_epoch, epoch+1)
        self.assertEqual(a.restore("city", "north", "new-york", next_epoch), b"saved")
        with self.assertRaises(PermissionError):
            a.checkpoint("city", "north", "amsterdam", epoch, b"stale")
        self.assertEqual(a.restore("city", "north", "new-york", next_epoch), b"saved")
        with self.assertRaises(ValueError):
            a.checkpoint("city", "north", "new-york", next_epoch, b"x"*(MAX_CHECKPOINT+1))

    def test_renewal_and_world_isolation(self):
        epoch = self.a.acquire("city", "north", "amsterdam", ttl=5)
        self.now += 4
        self.a.renew("city", "north", "amsterdam", epoch, ttl=5)
        self.now += 2
        with self.assertRaises(RuntimeError):
            self.a.acquire("city", "north", "new-york")
        self.assertEqual(self.a.acquire("other", "north", "new-york"), 1)

    def test_concurrent_acquisition(self):
        def acquire(node):
            try:
                return self.a.acquire("city", "south", node)
            except RuntimeError:
                return None
        with ThreadPoolExecutor(max_workers=2) as pool:
            result = list(pool.map(acquire, ("amsterdam", "new-york")))
        self.assertEqual(result.count(1), 1)
        self.assertEqual(result.count(None), 1)

    def draft(self, tiles):
        return {"schema": 1, "world": "community-city", "name": "City", "spawn": [15, 29], "tiles": tiles}

    def test_world_draft(self):
        a = {"x": 4, "z": 5, "kind": "residential", "asset": "house-a", "rotation": 90}
        b = {"x": 15, "z": 29, "kind": "road"}
        self.assertEqual(validate_world(self.draft([b,a])), validate_world(self.draft([a,b])))
        for tiles in ([a,a], [{"x":30,"z":1,"kind":"road"}],
                      [{"x":15,"z":29,"kind":"water"}],
                      [{**a,"asset":"https://evil.invalid/model.glb"}],
                      [{**a,"script":"alert(1)"}],
                      [{**a,"x":True}], [{**a,"rotation":45}]):
            with self.subTest(tiles=tiles), self.assertRaises(ValueError):
                validate_world(self.draft(tiles))


if __name__ == "__main__":
    unittest.main()
