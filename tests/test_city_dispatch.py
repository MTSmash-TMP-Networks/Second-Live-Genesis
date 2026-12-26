"""Dispatch across non-residential plots, competing alarms and blocked facades."""
import math
import tempfile
import unittest

import house_fire
from fire_service import JET_RANGE, nozzle, obstruction, spray, targets
from free_traffic import SolidIndex
from free_world import FreeWorld


class CityDispatchTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now = 100.
        self.w = w = FreeWorld(tmp.name, lambda: self.now, wall=lambda: 0.)
        self.addCleanup(w.stop_simulation)
        w._simulation_active = True
        w.traffic.cars = {k:v for k,v in w.traffic.cars.items() if v.get('fireEngine')}
        w.village.npcs.clear()
        self.crew = w.traffic.cars['fire-engine-1']
        self.service = w.traffic.fire_service

    def ignite(self, key):
        (x,y,z), (width,height,_) = self.w.fire_sites[key]['bounds']
        self.assertTrue(house_fire.ignite(self.w, key, [x+width/2,y+height/2,z], self.now))

    def run_route(self, expected):
        w, c = self.w, self.crew
        seen = set()
        for _ in range(1800):
            self.now += .05
            house_fire.tick(w, self.now)
            parts = w.traffic.static(w)
            self.service.tick(w,self.now,.05,parts)
            if c.get('soaking') and c['soaking'] not in seen:
                seen.add(c['soaking'])
                self.assertIn(c['waterTarget'],w.house_fires[c['soaking']]['fronts'])
                self.assertLessEqual(math.dist(nozzle(c),c['waterTarget']),JET_RANGE)
                self.assertGreaterEqual(obstruction(nozzle(c),c['waterTarget'],parts),.998)
            if c['fireDuty'] == 'standby':
                break
        self.assertEqual(seen, set(expected))
        self.assertFalse(w.house_fires)
        self.assertFalse(w.building_ruins)
        self.assertEqual(c['fireDuty'], 'standby')
        self.assertLess(math.dist(c['home'],c['position']),.16)

    def test_public_buildings_and_both_shops(self):
        for key in ('firehouse','police','hospital','workshop','fuel','building-0-1','building-1-1'):
            with self.subTest(key=key):
                self.ignite(key)
                self.run_route([key])

    def test_crew_extinguishes_both_sides_of_a_real_transfer(self):
        self.ignite('fuel')
        self.now += house_fire.STAGES[2]
        house_fire.tick(self.w,self.now)
        self.assertIn('workshop',self.w.house_fires)
        self.run_route(['fuel','workshop'])

    def test_no_return_to_base_between_neighbouring_buildings(self):
        keys = list(self.w.village.structure.rows)
        for key in keys:
            self.ignite(key)
        self.run_route(keys)

    def test_enclosed_first_alarm_does_not_starve_accessible_neighbourhood(self):
        w = self.w
        self.ignite('police')
        self.ignite('building-0-1')
        # A taller outer shell leaves no clear water jet to police HQ.
        (x,_,z),(width,height,depth) = w.fire_sites['police']['bounds']
        shell = {'bounds': [[x-1,0.,z-1],[width+2,height+3,depth+2]]}
        parts = SolidIndex([*w.traffic.static(w), shell])
        for i in range(800):
            self.now += .05
            self.service.tick(w,self.now,.05,parts)
            if i == 0:
                self.assertEqual(self.service.job, 'police')
            if 'building-0-1' not in w.house_fires:
                break
        self.assertEqual(set(w.house_fires),{'police'})
        self.run_route(['police'])

    def test_new_nearer_flames_do_not_reset_an_ongoing_jet(self):
        w, truck = self.w, self.crew
        self.ignite('fuel')
        x,_,z = w.house_fires['fuel']['fronts'][2]
        truck.update(position=[x,.085,z+18.],yaw=0.)
        parts = w.traffic.static(w)
        for i in range(30):
            if i == 20:
                self.ignite('workshop')
                self.assertLess(min(math.dist(nozzle(truck),p) for p in w.house_fires['workshop']['fronts']),
                                math.dist(nozzle(truck),truck['waterTarget']))
            self.now += .1
            self.assertTrue(spray(w,truck,dict(targets(w,self.now)),self.now,.1,parts))
        self.assertEqual(set(w.house_fires),{'workshop'})

    def test_repair_van_recalled_if_workshop_catches_fire_during_dispatch(self):
        w = self.w
        van = w.maintenance.transport
        self.assertTrue(van.install(self.now))
        panel = w.fire_sites['workshop']['parts'][0]
        self.assertTrue(w.service_damage.hit_part(w.traffic.service,panel,30,self.now))
        job = next(t for t in w.maintenance.targets() if t['source']=='service')
        van.dispatch(job,self.now)
        self.assertEqual(van.phase,'planning')
        self.ignite('workshop')
        van.tick(self.now+.05)
        self.assertTrue(van.returning)
        self.assertIsNone(van.target)
        self.assertEqual(panel['hp'],70)

    def test_construction_access_uses_both_gates_and_reserves_both_footprints(self):
        # A stock installation has no optional construction GLBs. Recreate
        # the two parcels and access openings independently of the meshes.
        w = self.w
        gates = [[6.5,0.,-65.],[15.,0.,-51.5]]
        w.village.construction = {'gates':gates}
        sites = {'construction':dict(kind='construction',bounds=[[-28,0,-61],[29,21,20]]),
                 'cabin':dict(kind='construction',bounds=[[1,0,-38],[10,5,4]])}
        w.fire_sites.update(sites)
        w.building_ruins.update(sites)
        van = w.maintenance.transport
        jobs = {t['building']:t for t in w.maintenance.targets() if t['source']=='ruin'}
        for key,gate in zip(sites,gates):
            van.target = jobs[key]
            self.assertEqual(van.destination(van.target),gate)
            self.assertFalse(van.parking_clear([-10.,0.,-50.],gate))
            self.assertFalse(van.parking_clear([6.,0.,-36.],gate))
            self.assertTrue(van.parking_clear([12.,0.,-57.],gate))
