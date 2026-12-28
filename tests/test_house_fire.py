"""From authoritative rocket contact to suppression or a persistent ruin."""
import tempfile
import unittest

import free_combat as combat
import house_fire
from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR
from test_house_routes import route_houses
from world_capture import CaptureError


class HouseFireTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.directory = tmp.name
        self.now = 100.
        self.key = 'building-0-0'
        self.w = w = self.world()
        w._simulation_active = True
        w.enter('p', dict(slot=0, nickname='P', avatar=DEFAULT_AVATAR))
        self.actor = w.players['p']
        self.row = w.village.structure.rows[self.key]
        self.actor.update(shield=0., position=[-65., .075, -49.], weapon='launcher')
        w.traffic.cars.clear()
        w.village.npcs.clear()

    def world(self):
        w = FreeWorld(self.directory, lambda: self.now, wall=lambda: 0.,
                      native_buildings={'village':route_houses()})
        self.addCleanup(w.stop_simulation)
        return w

    def launch(self, z=-49.):
        shot, contact = self.w._trace_shot('p','launcher',[-65., 1.58, z],[-1., 0., 0.])
        self.assertEqual(contact.kind, 'scenery')
        combat.launch(self.w,'p',self.actor,shot,contact,self.now)
        self.now += shot['flight']
        return contact.entity

    def start(self):
        part = self.launch()
        self.assertEqual(part['building'],self.key)
        combat.settle_blasts(self.w, self.now)
        self.assertIn(self.key,self.w.house_fires)
        self.assertFalse(self.w.blast_fires)
        return part

    def test_arrival_shared_snapshot_progress_and_persistent_collapse(self):
        w = self.w
        self.launch()
        combat.settle_blasts(w, self.now-.001)
        self.assertFalse(w.house_fires)
        combat.settle_blasts(w, self.now)
        start = self.now
        untouched = w.village.structure.rows['building-1-0']
        size = len(self.row['damage'])
        for stage, age in enumerate(house_fire.STAGES):
            self.now = start+age
            combat.tick_fires(w, self.now)
            result = w.snapshot('p',self.actor,w.revision)
            self.assertEqual(result['houseFires'],w.window_snapshot(w.revision)['houseFires'])
            fire, = result['houseFires']
            self.assertEqual((fire['id'],fire['stage'],fire['age']), (self.key,stage,age))
            if stage:
                self.assertGreater(len(self.row['damage']),size)
                size = len(self.row['damage'])
            self.assertTrue(self.row['hp'])
            self.assertFalse(untouched['damage'])
            self.assertFalse(list(w.maintenance.targets()))
        previous = w.scene_packet()
        self.now = start + house_fire.COLLAPSE
        combat.tick_fires(w,self.now)
        self.assertFalse(w.house_fires)
        self.assertFalse(combat.active_fires(w,self.now))
        self.assertFalse(self.row['hp'])
        self.assertFalse(self.row['roomDoors'])
        self.assertFalse(self.row['rooms'])
        self.assertFalse(w.village.structure.colliders[self.key])
        self.assertTrue(all(not p['hp'] for p in w.village.structure.by_building[self.key]))
        scene = w.scene_packet()
        self.assertGreater(scene['epoch'], previous['epoch'])
        self.assertFalse(any(p.get('building')==self.key and p['hp'] for p in scene['buildings']))
        fresh = self.world()
        self.assertFalse(fresh.house_fires)
        self.assertEqual(self.row['damage'],fresh.village.structure.rows[self.key]['damage'])
        self.assertFalse(fresh.village.structure.colliders[self.key])
        self.assertFalse(fresh.village.sheltered([-79.,0.,-49.]))

    def test_second_hit_does_not_restart_or_duplicate_and_water_stops_damage(self):
        self.start()
        self.now += 16.
        combat.tick_fires(self.w,self.now)
        incident = dict(self.w.house_fires[self.key])
        self.launch(-51.5)
        combat.settle_blasts(self.w,self.now)
        self.assertEqual(self.w.house_fires, {self.key:incident})
        self.assertFalse(self.w.blast_fires)
        self.assertEqual(self.world().house_fires[self.key]['stage'],1)
        damage = dict(self.row['damage'])
        house_fire.extinguish(self.w,self.key,self.now)
        self.assertFalse(self.world().house_fires)
        combat.tick_fires(self.w,self.now+200.)
        self.assertEqual(self.row['damage'],damage)
        self.assertTrue(self.row['hp'])
        self.assertTrue(list(self.w.maintenance.targets()))

    def test_stale_surface_is_rejected_and_confirmed_shop_hit_ignites(self):
        part = self.launch()
        self.w.village.structure.damage(part,4)
        combat.settle_blasts(self.w,self.now)
        self.assertFalse(self.w.house_fires)
        self.assertEqual(self.launch(-30.)['building'],'building-0-1')
        combat.settle_blasts(self.w,self.now)
        self.assertEqual(list(self.w.house_fires), ['building-0-1'])

    def test_concurrent_houses_have_independent_deadlines(self):
        self.start()
        self.now += 20.
        other = self.launch(-11.)['building']
        combat.settle_blasts(self.w,self.now)
        self.assertEqual(len(self.w.house_fires),2)
        combat.tick_fires(self.w,self.now+92.)
        self.assertEqual(list(self.w.house_fires),[other])
        self.assertFalse(self.row['hp'])
        house_fire.extinguish(self.w,other,self.now+93.)
        combat.tick_fires(self.w,self.now+200.)
        self.assertTrue(self.w.village.structure.rows[other]['hp'])

    def test_manual_and_crew_rebuild_cannot_bypass_fire_or_occupants(self):
        w = self.w
        part = self.start()
        self.actor['position'] = [-73.,0.,-49.]
        request = dict(id=part['id'],whole=True)
        with self.assertRaisesRegex(CaptureError,'brennt'):
            w.repair('p',self.actor,request,self.now)
        self.now += house_fire.COLLAPSE
        combat.tick_fires(w,self.now)
        job, = w.maintenance.targets()
        transport = w.maintenance.transport
        transport.target = job
        self.assertFalse(transport.parking_clear([-80.,0.,-49.],part['bounds'][0]))
        # The cab would protrude into the lane even though the truck's
        # centre is on paving. There is room beyond the front corner.
        self.assertEqual(w.traffic.tire_surfaces.at(-67.5,-49.), 'street')
        self.assertFalse(transport.parking_clear([-70.,0.,-49.],part['bounds'][0]))
        self.assertTrue(transport.parking_clear([-72.,0.,-30.],part['bounds'][0]))
        self.assertFalse(w.maintenance.ready(job,self.now))
        self.now += 10.
        self.assertTrue(w.maintenance.ready(job,self.now))
        self.actor['position'] = [-75.,0.,-49.]
        self.assertFalse(w.maintenance.repair(job))
        with self.assertRaisesRegex(CaptureError,'blockiert'):
            w.repair('p',self.actor,request,self.now)
        self.actor['position'] = [-73.,0.,-49.]
        with self.assertRaisesRegex(CaptureError,'Ruine'):
            w.repair('p',self.actor,dict(id=part['id']),self.now)
        w.repair('p',self.actor,request,self.now)
        self.assertFalse(self.row['damage'])
        self.assertTrue(w.village.structure.colliders[self.key])
        w.village.structure.burn_down(self.key)
        self.assertTrue(w.maintenance.repair(job))
        self.assertFalse(self.world().village.structure.rows[self.key]['damage'])

    def test_flames_harm_nearby_players_and_stop_immediately_after_water(self):
        self.start()
        self.now += 16.
        self.actor['position'] = [-74.60, .12, -49.]
        combat.tick_fires(self.w,self.now)
        self.assertEqual(self.actor['hp'],100-combat.FIRE_DAMAGE)
        house_fire.extinguish(self.w,self.key,self.now)
        self.assertFalse(combat.active_fires(self.w,self.now))
        combat.tick_fires(self.w,self.now+1.)
        self.assertEqual(self.actor['hp'],100-combat.FIRE_DAMAGE)
