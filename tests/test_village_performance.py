"""NPC work stays local while authored routes and live door geometry stay exact."""
import math
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from medical_service import MedicalService
from village import Village, building_walk_cell
from village_structure import construction_support


def slab(x, y=0., z=0.):
    bounds = [[x, y, z], [.5, .15, .5]]
    return {'bounds': bounds, 'pieces': [{'bounds': bounds}], 'hp': 100}


class VillagePerformanceTests(unittest.TestCase):
    def test_visit_plans_are_staggered_even_in_heavy_snow(self):
        with tempfile.TemporaryDirectory() as tmp:
            village = Village(Path(tmp)/'v.sqlite3', [], lambda: 0.)
            village.weather = {'snow': 1., 'cover': 1.}
            observer = {'player': {'position': [-65., .075, -30.]}}
            planned = []

            def plan(npc):
                planned.append(npc['slot'])
                return None, []

            def tick(now):
                village.tick(now, observer, lambda p: False, None, lambda: (), None, [0.]*3)

            with patch.object(village, 'visit_route', plan):
                tick(.05)
                self.assertEqual(planned, [])
                first = village.npcs[0]
                first['visit_elapsed'] = first['visit_after'] - .05
                tick(.10)
                self.assertEqual(planned, [first['slot']])
                self.assertGreaterEqual(first['visit_elapsed'], first['visit_after'])

    def test_building_cells_keep_boundary_support_and_refresh_after_damage(self):
        floor = slab(2.05)
        row = {'id': 'house', 'bounds': [[0.,0.,0.], [8.,6.,8.]],
               'fit': {'nativeAccess': True}, 'door': {'floor': .15}}
        village = Village.__new__(Village)
        village.terrain = None
        distant = [slab(6., 0., 6.) for _ in range(500)]
        village.structure = SimpleNamespace(rows={'house': row}, colliders={'house': [floor, *distant]})
        # The centre lies in another bin, but the toes still overlap this floor.
        self.assertEqual(building_walk_cell(village, row, 1.99, .2), [floor])
        self.assertEqual(village.walk_height(1.99, .2, 0.), .15)
        village.structure.colliders['house'] = [slab(4.), *distant]
        self.assertEqual(village.walk_height(1.99, .2, 0.), 0.)
        self.assertEqual(village.walk_height(4.2, .2, 0.), .15)

    def test_hospital_support_keeps_both_door_poses_and_live_damage(self):
        service = MedicalService.__new__(MedicalService)
        service.station = {'parts': [], 'bounds': [[-20.,0.,-20.], [40.,20.,40.]]}
        service.interior_static = [slab(-.2)]
        service.world = SimpleNamespace(players={}, village=SimpleNamespace(npcs=[]), revision=0,
                                        traffic=SimpleNamespace(build_blocked=lambda *args: False))
        leaf = dict(slab(-.2, 2.), id='leaf', doorLeaf=True)
        door = {'open': False, 'triggers': [[[4.1, 0., 0.], [.2, 2., .2]]]}
        current = {'id': 'new', 'door': door, 'parts': [leaf]}
        legacy = {'id': 'old', 'door': {'open': False, 'triggers': [[[4.1, 3., 0.], [.2, 2., .2]]]}}
        service.interior = [current, legacy]
        service.interior_states = {
            'new': {'static': [], 'objects': {'leaf': {'closed': slab(-.2, 2.), 'open': slab(6., 2.)}}},
            'old': {'closed': [slab(-.2, 3.)], 'open': [slab(6., 3.)]}}
        service.prepare_walking_index()

        def compare():
            for x in (-.208, 0., .3, 5.995, 6.2):
                for ceiling in (1., 2.5, 4.):
                    exact = max((construction_support(p, x, .2, ceiling)
                                 for p in service.interior_solids()), default=-math.inf)
                    self.assertEqual(service.interior_support(x, .2, ceiling), exact)

        with patch.object(service, 'prepare_walking_index', side_effect=AssertionError('reindexed all floors')):
            compare()
            service.open_interior_near([3.2, 0., .1])
            self.assertTrue(door['open'])
            self.assertFalse(legacy['door']['open'])
            compare()
            service.open_interior_near([3.2, 3., .1])
            self.assertTrue(legacy['door']['open'])
            compare()
            leaf['hp'] = 0
            service.interior_static[0]['hp'] = 0
            compare()
            leaf['hp'] = 100
            self.assertTrue(service.set_interior_door(current, False))
            compare()
        service.interior_static = [slab(8.)]
        self.assertEqual(service.interior_support(8.1, .2, 1.), .15)
