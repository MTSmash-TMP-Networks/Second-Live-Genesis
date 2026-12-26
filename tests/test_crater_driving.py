"""Drive through the actual damaged and restored roads with the host's 20 Hz solver."""
import copy
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

from free_world import CRATER_QUIET, FreeWorld
from vehicle_prediction import prediction_packet


class CraterDrivingTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now = 100.
        self.world = w = FreeWorld(tmp.name, lambda: self.now, wall=lambda: 200.)
        self.addCleanup(w.stop_simulation)
        self.traffic = t = w.traffic
        self.original = t.cars['car-1']
        w.village.npcs = []
        w.players = {'driver': {'vehicle': self.original['id'], 'life': 1}}
        t.cars = {}
        t.service = t.medical = None

    def drive(self, x, z, speed=12., gas=0., distance=6.):
        t = self.traffic
        c = copy.deepcopy(self.original)
        c.update(position=[x, .085, z+distance], yaw=0., npc=False, parked=False, owner='driver',
                 ownerLife=1, speed=speed, input=[gas, 0.])
        t.cars = {c['id']: c}
        t.last = self.now
        rows = []
        for i in range(120):
            c['inputAt'] = self.now
            seed = prediction_packet(c, i, self.now)
            self.now += .05
            t.tick(self.world, self.now)
            rows.append([seed, {k: c[k] for k in ('position', 'speed', 'pitch', 'roll', 'wheelTravel')}])
            self.assertEqual(c['hp'], 100)
            self.assertNotIn('sinkingAt', c)
            if c['position'][2] < z-12:
                return rows
        self.fail('Could not drive out of the crater')

    def test_asphalt_and_grass_wheel_response_and_repair(self):
        w = self.world
        for x, z in ((0, 106), (20, -54)):
            before = self.drive(x, z)
            w.blast_ground([x, 0., z])
            damaged = self.drive(x, z)
            poses = [p for _, p in damaged]
            self.assertLess(min(p['position'][1] for p in poses), -.12)
            self.assertLess(min(p['pitch'] for p in poses), -.08)
            self.assertGreater(max(p['pitch'] for p in poses), .04)
            self.assertLess(poses[-1]['speed'], before[-1][1]['speed']-.4)
            self.assertLess(max(p['position'][1] for p in poses), .18)
            self.assertTrue(self.drive(x, z, 0., 1., 0.), 'can start inside the crater')
            self.now += CRATER_QUIET
            self.assertTrue(w.repair_crater(next(w.crater_jobs())['id']))
            self.assertIsNone(w.terrain.craters)
            self.assertEqual([p for _, p in before], [p for _, p in self.drive(x, z)])

    @unittest.skipUnless(shutil.which('node'), 'Node required for prediction parity')
    def test_browser_replay_matches_server_on_the_crater_rim(self):
        w = self.world
        samples = []
        for x, z in ((0, 106), (20, -54)):
            w.blast_ground([x, 0., z])
            samples.extend(self.drive(x, z))
        doc = dict(w.terrain.doc, blastVertices=w.ground_blasts['vertices'])
        result = subprocess.run(['node', 'scripts/vehicle_prediction_smoke.mjs', '--craters'],
                                cwd=Path(__file__).resolve().parents[1], input=json.dumps([doc, samples]),
                                text=True, capture_output=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stdout+'\n'+result.stderr)
        self.assertIn('Crater replay passed', result.stdout)
