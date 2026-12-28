"""Real workshop dispatch, on-foot reconstruction and persistent residential plots."""
import tempfile
import unittest

import house_fire
from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR
from test_house_routes import route_houses
from town_growth import LOTS
from village_maintenance import NavigationWorkers


class NpcRebuildTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = directory.name
        self.now = 100.
        self.load()

    def load(self):
        if hasattr(self, 'world'):
            self.world.stop_simulation()
        self.world = w = FreeWorld(self.directory, lambda: self.now, wall=lambda: 0.,
                                   native_buildings={'village': route_houses()})
        self.addCleanup(w.stop_simulation)
        w._simulation_active = True
        w.enter('witness', dict(slot=0, nickname='Witness', avatar=DEFAULT_AVATAR))
        self.witness = w.players['witness']
        self.witness['position'] = [90., 0., 90.]
        w.maintenance.tick(self.now)

    def layout(self, key):
        structure = self.world.village.structure
        row = structure.rows[key]
        return len(row['rooms']), set(row.get('roomDoors', ())), len(structure.colliders[key])

    def burn(self, keys):
        w = self.world
        self.layouts = {}
        for key in keys:
            row = w.village.structure.rows[key]
            self.layouts[key] = self.layout(key)
            b, s = row['bounds']
            self.assertTrue(house_fire.ignite(w, key, [b[0]+s[0]/2, b[1]+1., b[2]], self.now), key)
        self.assertFalse(any(t['building'] in keys for t in w.maintenance.targets()))
        self.now += house_fire.COLLAPSE
        house_fire.tick(w, self.now)
        # Isolate the residential queue from any secondary shop fires.
        for key in list(w.house_fires):
            house_fire.extinguish(w, key, self.now)
        for key in keys:
            self.assertFalse(w.village.structure.rows[key]['hp'])
            self.assertFalse(w.village.structure.colliders[key])
        self.assertCountEqual([t['building'] for t in w.maintenance.targets()
                               if t['building'] in keys], keys)

    def crew_steps(self, seconds):
        # Keep the actual 20 Hz navigation, vehicle and worker schedules. No
        # manual dispatch, position changes, repair() calls or simulated jobs.
        w = self.world
        crew = w.maintenance
        for _ in range(seconds*20):
            self.now += .05
            self.witness['seen'] = self.now
            crew.tick(self.now)
            for worker in crew.transport.members:
                if worker in w.village.npcs:
                    crew.step(worker, self.now, .05)
            yield crew.snapshot()

    def test_workshop_rebuilds_every_saved_home_in_stages(self):
        # Load all three completed expansion lots as in an existing save.
        growth = self.world.growth
        for key in LOTS:
            lot = growth.plan(key)
            lot.update(phase='done', roadCount=len(lot['roads']))
            growth.save(lot)
        self.load()
        w = self.world
        houses = {k: row for k, row in w.village.structure.rows.items() if row['kind'] == 'house'}
        self.assertEqual(len(houses), 4 + len(LOTS))
        self.assertTrue(set(LOTS) <= houses.keys())
        self.burn(houses)
        phases = {key: [] for key in houses}
        worked = {key: 0 for key in houses}
        for status in self.crew_steps(1050):
            site = status.get('rebuild')
            if site:
                key, phase = site['id'], site['phase']
                row = houses[key]
                lead = w.maintenance.transport.members[0]
                self.assertIn(lead, w.village.npcs)
                self.assertEqual(lead['activity'], 'repair')
                self.assertEqual(lead.get('rebuildPhase'), phase)
                self.assertEqual(site['bounds'], row['bounds'])
                self.assertEqual((site['side'], site['entryZ']), (row['door']['side'], row['door']['z']))
                self.assertFalse(row['hp'])
                if not phases[key] or phases[key][-1] != phase:
                    phases[key].append(phase)
                    van = w.maintenance.transport
                    self.assertTrue(van.off_road(van.car['position']), key)
                    if phase != 'clear':
                        b, s = row['bounds']
                        self.assertTrue(w.blocked([b[0]+s[0]/2, b[1], b[2]+s[2]/2]), (key, phase))
                worked[key] += 1
            if all(row['hp'] for row in houses.values()):
                break
        self.assertFalse([k for k, r in houses.items() if not r['hp']], status)
        self.assertFalse(status.get('rebuild'))
        for key, sequence in phases.items():
            self.assertEqual(sequence, ['clear', 'foundation', 'frame', 'roof'], key)
            self.assertGreater(worked[key], 20*20, key)
        self.assert_restored(houses)
        self.load()
        self.assert_restored(houses)

    def assert_restored(self, keys):
        structure = self.world.village.structure
        self.assertFalse(self.world.growth.colliders)
        self.assertFalse(any(t['building'] in keys for t in self.world.maintenance.targets()))
        for key in keys:
            row = structure.rows[key]
            self.assertEqual(row['hp'], 100, key)
            self.assertFalse(row['damage'], key)
            self.assertTrue(structure.colliders[key], key)
            self.assertTrue(row['rooms'], key)
            self.assertEqual(self.layout(key), self.layouts[key], key)
            self.assertTrue(all(p['hp'] for p in structure.by_building[key]), key)

    def test_new_home_burns_without_restart_and_occupied_door_delays_completion(self):
        w = self.world
        growth = w.growth
        for _ in range(750*20):
            self.now += .05
            growth.tick(self.now, .05)
            for worker in growth.workers.values():
                growth.step(worker, self.now, .05)
            if growth.active is None and len(growth.projects) == len(LOTS):
                break
        self.assertTrue(all(growth.projects[key]['phase'] == 'done' for key in LOTS))
        for key in LOTS:
            self.assertIs(w.fire_sites.get(key), w.village.structure.rows[key], key)
        key = next(iter(LOTS))
        row = w.village.structure.rows[key]
        self.burn([key])
        for status in self.crew_steps(150):
            if (status.get('rebuild') or {}).get('phase') == 'clear':
                break
        else:
            self.fail('crew never started clearing the site')
        # Enter the future doorway before the first solid foundation appears.
        door = row['door']
        self.witness['position'] = [door['front'], 0., door['z']]
        for _ in self.crew_steps(35):
            self.assertFalse(row['hp'])
            self.assertFalse(w.village.structure.colliders[key])
            self.assertFalse(w.growth.colliders)
        self.witness['position'] = [90., 0., 90.]
        for _ in self.crew_steps(220):
            if row['hp']:
                break
        self.assert_restored([key])

    def wait_for_frame(self, key):
        for status in self.crew_steps(190):
            if (status.get('rebuild') or {}).get('phase') == 'frame':
                self.assertEqual(status['rebuild']['id'], key)
                self.assertTrue(self.world.maintenance.rebuild_solid)
                self.assertEqual(self.world.window_snapshot()['maintenance']['rebuild'], status['rebuild'])
                return
        self.fail('crew never started the frame')

    def test_interrupted_rebuild_starts_again_from_saved_ruin(self):
        key = 'building-0-0'
        self.burn([key])
        self.wait_for_frame(key)
        self.load()
        self.assertFalse(self.world.village.structure.rows[key]['hp'])
        self.assertFalse(self.world.growth.colliders)
        phases = []
        for status in self.crew_steps(200):
            if status.get('rebuild'):
                phases.append(status['rebuild']['phase'])
            if self.world.village.structure.rows[key]['hp']:
                break
        self.assertTrue(phases)
        self.assertEqual(phases[0], 'clear')
        self.assert_restored([key])

    def test_detached_route_leaves_worker_outside_the_future_wall(self):
        key = 'building-0-0'
        self.burn([key])
        w = self.world
        job = next(t for t in w.maintenance.targets() if t['building'] == key)
        front, side, entry = job['rebuild']
        # Approach from inside the empty footprint. A normal door repair
        # would stop on the wrong side of the future wall. Exercise the
        # same detached route payload as the asynchronous solver.
        pool = NavigationWorkers(0)
        pool.submit = lambda solve, inputs: solve(*inputs())
        result = pool.foot(w, [front - side, 0., entry],
                           {'part': w.maintenance.navigation_part(job)})
        self.assertTrue(result['path'])
        end = result['path'][-1]
        self.assertGreater((end[0] - front) * side, .7)
        self.assertTrue(w.maintenance.can_work({'position': end}, job))

    def test_player_rebuild_during_work_removes_temporary_geometry(self):
        key = 'building-0-0'
        self.burn([key])
        self.wait_for_frame(key)
        w = self.world
        self.assertTrue(house_fire.rebuild(w, key))
        self.assertNotIn('rebuild', w.maintenance.snapshot())
        self.assertFalse(any(n.get('rebuildPhase') for n in w.maintenance.transport.members))
        for status in self.crew_steps(2):
            self.assertNotIn('rebuild', status)
        self.assert_restored([key])

    def test_returning_helper_walks_to_free_cab_entry_when_car_blocks_old_one(self):
        # Traffic stopped directly in front of the passenger door on the
        # road near the first new home. The whole repair queue used to stop.
        w = self.world
        van = w.maintenance.transport
        van.phase = 'boarding'
        van.car.update(position=[-38.98, .085, 33.02], yaw=-.5095)
        lead, helper = van.members
        w.village.npcs.extend(van.members)
        lead.update(position=[-39.83, 0., 30.81], home=[-39.83, 0., 30.81])
        helper.update(position=[-35.8, 0., 30.5], home=[-36.65, 0., 32.58])
        w.traffic.cars['car-7'].update(position=[-34.92, .085, 33.4], yaw=1.172, speed=0.)
        self.assertTrue(w.blocked(helper['home']))
        self.assertFalse(w.blocked(helper['position']))
        self.assertFalse(van.board(self.now))
        self.assertFalse(w.blocked(helper['home']))
        self.assertIn(helper, w.village.npcs)
        for _ in self.crew_steps(10):
            self.assertFalse(w.blocked(helper['position']))
            if van.aboard():
                break
        self.assertTrue(van.aboard())
        self.assertTrue(van.returning)
