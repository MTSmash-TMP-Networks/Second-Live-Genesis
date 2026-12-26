"""Integration of persistent village fires with both real roof monitors."""
import math
import tempfile
import unittest

import house_fire
from fire_service import JET_RANGE, nozzle, obstruction, spray, targets
from free_world import FreeWorld


class HouseDispatchTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now = 100.
        self.world = w = FreeWorld(tmp.name, lambda: self.now, wall=lambda: 0.)
        self.addCleanup(w.stop_simulation)
        w._simulation_active = True
        self.crew = w.traffic.cars['fire-engine-1']
        self.engine = w.traffic.cars['fire-engine-2']

    def ignite(self, key):
        # Launches at the back wall must still be reachable from the road.
        row = self.world.village.structure.rows[key]
        (x, y, z), (width, _, depth) = row['bounds']
        back = x if row['door']['side'] == 1 else x+width
        self.assertTrue(house_fire.ignite(self.world, key, [back, y+1., z+depth/2], self.now))
        return self.world.house_fires[key]

    def test_crew_reaches_all_four_houses_and_returns(self):
        w, c = self.world, self.crew
        # Freeze civilian traffic off the route. Exercise every real road
        # segment, collision check, line of sight, spray and docking step.
        w.traffic.cars = {k:v for k,v in w.traffic.cars.items() if v.get('fireEngine')}
        w.village.npcs.clear()
        houses = [r['id'] for r in w.village.structure.rows.values() if r['kind']=='house']
        self.assertEqual(len(houses), 4)
        for key in houses:
            with self.subTest(key=key):
                fire = self.ignite(key)
                phases = []
                for _ in range(1300):
                    self.now += .05
                    house_fire.tick(w, self.now)
                    parts = w.traffic.static(w)
                    w.traffic.fire_service.tick(w, self.now, .05, parts)
                    phase = c['fireDuty']
                    if not phases or phases[-1] != phase:
                        phases.append(phase)
                        if phase == 'spraying':
                            self.assertIn(c['waterTarget'], fire['fronts'])
                            self.assertLessEqual(math.dist(nozzle(c), c['waterTarget']), JET_RANGE)
                            self.assertGreaterEqual(obstruction(nozzle(c), c['waterTarget'], parts), .998)
                        if phase == 'returning':
                            self.assertNotIn(key, w.house_fires)
                            self.assertLess(self.now-fire['started'], 30.)
                        if phase == 'standby':
                            break
                self.assertEqual(phases, ['responding', 'spraying', 'returning', 'standby'])
                self.assertLess(math.dist(c['home'], c['position']), .16)

    def test_minor_bump_does_not_permanently_abandon_the_crew(self):
        w, c = self.world, self.crew
        self.ignite('building-0-0')
        c.update(parked=False, fireDuty='responding', contactVelocity=[.1, 0.])
        parts = w.traffic.static(w)
        w.traffic.passive_contact(w, c, .05, parts, self.now)
        self.assertNotIn('contactVelocity', c)
        self.assertTrue(c['npc'])
        w.traffic.fire_service.tick(w, self.now+1., .05, parts)
        self.assertEqual(w.traffic.fire_service.job, 'building-0-0')
        self.assertTrue(c['siren'])

    def test_manual_jet_requires_continuous_exposed_contact(self):
        w, c = self.world, self.engine
        key = 'building-0-0'
        fire = self.ignite(key)
        self.now += house_fire.STAGES[-1]
        house_fire.tick(w, self.now)
        row = w.village.structure.rows[key]
        damage = dict(row['damage'])
        self.assertTrue(damage)
        x, _, z = fire['fronts'][0]
        c.update(position=[x+10., .085, z], yaw=math.pi/2)
        wall = [{'bounds': [[x+5., 0., z-12.], [.25, 6., 24.]]}]
        parts = w.traffic.static(w)
        fires = dict(targets(w, self.now))

        def pulse(scene):
            self.now += .1
            return spray(w, c, fires, self.now, .1, scene, manual=True)

        self.assertTrue(pulse(parts))
        self.assertEqual(c['waterTarget'], fire['fronts'][0])
        self.assertFalse(pulse(wall))
        self.assertAlmostEqual(c['waterTarget'][0], x+5.25)
        c['yaw'] = -math.pi/2
        self.assertFalse(pulse(parts))
        c['yaw'] = math.pi/2
        for _ in range(69):
            self.assertTrue(pulse(parts))
        self.assertIn(key, w.house_fires)
        self.assertTrue(pulse(parts))
        self.assertNotIn(key, w.house_fires)
        self.assertNotIn(key, fires)
        self.assertNotIn(key, house_fire.restore(w))
        self.assertEqual(row['damage'], damage)
