"""One structural incident per service building, independent of drive paving."""
import math
import tempfile
import unittest

import fire_sites
import house_fire
from free_world import FreeWorld, ray_box
from service_damage import part_group
from unittest.mock import patch
from world_sync import _apply, _object_delta


class ServiceFireTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.directory = tmp.name
        self.world = self.load()

    def load(self):
        world = FreeWorld(self.directory, lambda:100., wall=lambda:0.)
        self.addCleanup(world.stop_simulation)
        world._simulation_active = True
        world.traffic.cars.clear()
        world.village.npcs.clear()
        return world

    def ignite(self, key):
        w = self.world
        site = w.fire_sites[key]
        self.assertEqual(site['kind'],'service')
        for p in site['parts']:
            self.assertEqual(fire_sites.owner(w,('service',p['id'])),key)
        b,s = site['parts'][0]['bounds']
        point = [a+d/2 for a,d in zip(b,s)]
        self.assertTrue(house_fire.ignite(w,key,point,100.))

    def test_staff_resume_on_narrow_stair_after_midway_extinguishing(self):
        # Sampled from the native ward-4 route after a reversal at t=23s.
        # The stair edge at x=39.5 has less tolerance than a waypoint.
        w = self.world
        start = [39.499631,7.37087,7.630545]
        npc = dict(hospitalRole='ward-4',hospitalEvacuation=True,position=start,hp=100)
        route = [[39.5,7.37087,7.6],[39.5,7.52092,7.5],[39.5,7.52092,7.4]]
        with patch.object(w.medical,'inside_hospital',return_value=True), \
                patch.object(w.medical,'ward_path',return_value=route), \
                patch.object(w.village,'walk_height',return_value=7.52092):
            w.medical.walk_step(npc,123.,.05,lambda q:True,{})
            self.assertEqual(npc['position'],start)
            w.medical.walk_step(npc,123.05,.05,lambda q:q[0]<39.5,{})
            self.assertEqual(npc['position'][:2],[39.5,7.52092])
            self.assertLess(npc['position'][2],start[2])
            self.assertEqual(npc['medicalBlocked'],0.)

    def test_evacuated_staff_merge_at_raised_hospital_entrance(self):
        w = self.world
        w.medical.crossing = (27.,.24,16.1,19.67614)
        route = [[27.3,.24,z] for z in (16.1,15.4,14.2)]
        for x,z in [(26.99,19.8),(27.60,19.83),(26.43,20.04)]:
            w.village.npcs.append(dict(hospitalRole='ward-0',medicalState='returning',
                position=[x,0.,z],hp=100,medicalPath=[[27.3,0.,19.67614]]+route))
        w.village.npcs.append(dict(hospitalRole='ward-0',hospitalEvacuation=True,
                                   position=[26.7,.24,15.4],hp=100))
        with patch.object(w.medical,'inside_hospital',return_value=False), \
                patch.object(w.medical,'ward_path',return_value=route), \
                patch.object(w.village,'walk_height',return_value=.24):
            for i in range(75):
                for npc in w.village.npcs:
                    w.medical.walk_step(npc,123.+i*.05,.05,lambda q:False,{})
        self.assertTrue(all(n['position'][2]<17. for n in w.village.npcs))
        self.assertIsNone(w.village.npcs[-1]['medicalState'])

    def test_workshop_and_fuel_are_independent_but_heat_can_cross_the_gap(self):
        w = self.world
        self.ignite('workshop')
        house_fire.tick(w,115.)
        damaged = [p for p in w.fire_sites['workshop']['parts'] if p['hp']<100]
        self.assertTrue(damaged)
        self.assertTrue(all(p['hp']==100 for p in w.fire_sites['fuel']['parts']))
        self.assertFalse(w.service_damage.repair_parts(w.traffic.service,damaged))
        self.assertFalse(list(w.service_damage.repair_candidates()))
        house_fire.tick(w,135.)
        self.assertEqual(set(w.house_fires),{'workshop','fuel'})
        self.assertEqual(w.house_fires['fuel']['stage'],0)
        house_fire.extinguish(w,'workshop',139.)
        self.assertEqual(list(w.house_fires),['fuel'])
        self.assertTrue(w.service_damage.repair_parts(w.traffic.service,damaged))
        house_fire.tick(w,246.)
        self.assertEqual(list(w.building_ruins),['fuel'])
        self.assertEqual({part_group(p) for p in w.traffic.service.solids()},{'workshop'})
        self.assertTrue(fire_sites.rebuild(w,'fuel',250.))
        self.assertEqual({part_group(p) for p in w.traffic.service.solids()},{'workshop','fuel'})

    def test_hospital_ruin_disables_hits_and_collision_with_one_group_change(self):
        w = self.world
        self.ignite('hospital')
        body = next(p for p in w.medical.solids() if p['id']=='hospital:back')
        b,s = body['bounds']
        eye = [b[0]+1,1.5,b[2]-2.]
        def trace():
            return w.service_damage.hit_test(eye,[0.,0.,1.],4.,ray_box)[0]
        self.assertTrue(math.isfinite(trace()))
        cache = w._transport_snapshots
        old = cache.capture_scene(w.scene_packet())
        old_count = len(w.hospital_collision_index())
        house_fire.tick(w,210.)
        self.assertTrue(math.isinf(trace()))
        self.assertFalse(w.medical.solids())
        self.assertFalse(w.hospital_collision_index())
        self.assertFalse(w.service_damage.hit_part(w.medical,body,40,211.))
        with patch.object(w.medical,'scene_solids',side_effect=AssertionError('rebuilt static geometry')):
            now = cache.capture_scene(w.scene_packet())
        self.assertGreater(now['epoch'],old['epoch'])
        self.assertEqual(now['inactiveServices'],['hospital'])
        self.assertNotIn('inactiveServices',old)
        self.assertIs(old['buildings'],now['buildings'])
        self.assertIs(old['cells'],now['cells'])
        fresh = self.load()
        self.assertFalse(fresh.medical.solids())
        self.assertEqual(fresh.scene_packet()['inactiveServices'],['hospital'])
        w.players['p'] = dict(position=[b[0]+1,0.,b[2]+2.])
        self.assertFalse(fire_sites.rebuild(w,'hospital',218.))
        w.players.clear()
        self.assertTrue(fire_sites.rebuild(w,'hospital',219.))
        self.assertTrue(math.isfinite(trace()))
        self.assertEqual(len(w.hospital_collision_index()),old_count)
        self.assertNotIn('inactiveServices',w.scene_packet())
        self.assertFalse(self.load().building_ruins)

    def test_full_rebuild_reuses_only_an_exact_layout(self):
        w = self.world
        layout = w._hospital_layout = w.hospital_collision_index()
        cell = next(p for p in layout if p['id']=='hospital:back')
        w.service_damage.hit_part(w.medical,cell,150,99.)
        self.assertNotIn(cell,w.hospital_collision_index())
        self.ignite('hospital')
        house_fire.tick(w,210.)
        self.assertTrue(fire_sites.rebuild(w,'hospital',218.))
        self.assertIs(w.hospital_collision_index(),layout)
        # A moved static wall must fall back to a fresh collision index.
        cell['bounds'][0][0] += .5
        w.invalidate_station_snapshot(w.medical)
        w.restore_hospital_layout()
        self.assertIsNot(w.hospital_collision_index(),layout)

    def test_scorched_structure_survives_suppression_and_mask_carries_pending_hp(self):
        w = self.world
        self.ignite('fuel')
        cache = w._transport_snapshots
        initial = cache.capture_scene(w.scene_packet())
        for age in (15.,35.,60.,85.):
            house_fire.tick(w,100.+age)
            if 'workshop' in w.house_fires:
                house_fire.extinguish(w,'workshop',100.+age)
        fuel = w.fire_sites['fuel']['parts']
        self.assertTrue(all(0 < part['hp'] <= 100 for part in fuel if 'pump-' not in part['id']))
        self.assertGreater(len({p['hp'] for p in fuel}),1)
        canopy = next(p for p in fuel if p['id']=='fuel:canopy')
        self.assertLess(canopy['hp'],100)
        house_fire.extinguish(w,'fuel',195.)
        self.assertIn(canopy,w.traffic.service.solids())
        scorched = cache.capture_scene(w.scene_packet())
        wall = next(p for p in w.medical.solids() if p['id']=='hospital:back')
        w.service_damage.hit_part(w.medical,wall,10,199.)
        self.ignite('hospital')
        house_fire.tick(w,210.)
        masked = cache.capture_scene(w.scene_packet())
        self.assertEqual(masked['inactiveServices'],['hospital'])
        self.assertEqual(next(p for p in masked['buildings'] if p['id']==wall['id'])['hp'],90)
        self.assertEqual(next(p for p in initial['buildings'] if p['id']==wall['id'])['hp'],100)
        self.assertTrue(fire_sites.rebuild(w,'hospital',218.))
        repaired = cache.capture_scene(w.scene_packet())
        self.assertNotIn('inactiveServices',repaired)
        for base in (initial,scorched,masked):
            self.assertEqual(_apply(base,_object_delta(base,repaired,True)),repaired)
