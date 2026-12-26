import gc
import unittest
import weakref
from types import SimpleNamespace

from free_terrain import CONFIG, N
from village_maintenance import FootSnapshotPreparation, solve_foot_snapshot


class TrackedDict(dict):
    """A terrain document or collider we can observe without keeping it alive."""


class NavigationLifetimeTests(unittest.TestCase):
    def setUp(self):
        # A collection during the assertion would hide a reference cycle.
        if gc.isenabled():
            self.addCleanup(gc.enable)
            gc.disable()

    def test_worker_releases_terrain_when_route_returns(self):
        terrain = TrackedDict(version=CONFIG['version'], heights=[0] * (N * N), lakes=[])
        ref = weakref.ref(terrain)
        goal = [1.2, 0., 0.]
        result = solve_foot_snapshot(
            dict(terrain=terrain, rows={}, colliders={}, construction=[], solids=[]),
            [0., 0., 0.], dict(destination=goal, exact=True))
        del terrain
        self.assertEqual(result['path'][-1], goal)
        self.assertTrue(ref() is None, 'Worker retained the terrain after returning the path')

    def test_cancel_after_first_batch_releases_snapshot_and_old_rows(self):
        rows = [TrackedDict(id=str(i), bounds=[[0., 0., 0.], [1., 1., 1.]]) for i in range(64)]
        village = SimpleNamespace(structure=SimpleNamespace(rows={}, colliders={}),
                                  construction_solids=lambda: ())
        world = SimpleNamespace(village=village, revision=1, solid_rows=lambda: iter(rows),
                                terrain=SimpleNamespace(doc={'heights': [0]}))
        prep = FootSnapshotPreparation(world, [0., 0., 0.], {})
        while not prep.chunks:
            next(prep.iterator)
        old_row = weakref.ref(rows[-1])
        pending = weakref.ref(prep)
        rows.clear()  # The live scene changed while the snapshot was suspended.
        self.assertIsNotNone(old_row())
        del prep
        self.assertIsNone(pending())
        self.assertIsNone(old_row())
