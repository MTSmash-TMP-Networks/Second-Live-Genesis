"""Debris persists with the source structure and obeys normal collision rules."""
import tempfile
import unittest

import fire_sites
import world_rubble
from free_world import FreeWorld
from free_traffic import vehicle_solid_intersects
from game_accounts import DEFAULT_AVATAR


class RubbleTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = folder.name

    def load(self):
        w = FreeWorld(self.folder, lambda:100., wall=lambda:0.)
        self.addCleanup(w.stop_simulation)
        w._simulation_active = True
        w.enter('p',dict(slot=1,nickname='Witness',avatar=DEFAULT_AVATAR))
        w.players['p']['position'] = [-65., .075, -49.]
        w.traffic.cars.clear()
        w.village.npcs.clear()
        return w

    def test_harbor_barrier_remains_after_restart_until_repaired(self):
        w = self.load()
        self.assertFalse(world_rubble.settled(w))
        epoch = w.scene_packet()['epoch']
        key = 'harbor:0'
        group = w.world_damage.groups[key]
        w.world_damage.hit(group['parts'][0],500,'launcher',100.)
        piles = world_rubble.settled(w)
        self.assertEqual(len(piles),2)
        self.assertEqual(piles,w.window_snapshot()['settledDebris'])
        self.assertNotEqual(epoch,w.scene_packet()['epoch'])
        for p in piles:
            self.assertIn(p,w.scene_packet()['buildings'])
            (x,y,z),(width,h,depth) = p['bounds']
            pos = [x+width/2,y,z+depth/2]
            self.assertTrue(w.blocked(pos))
            self.assertTrue(vehicle_solid_intersects(pos,0,p))
            for weapon in ['rifle','launcher']:
                shot,_ = w._trace_shot('p',weapon,[pos[0],y+h/2,z-1],[0.,0.,1.])
                self.assertAlmostEqual(shot['distance'],1.)
                self.assertEqual(shot['surface'],'concrete')
        (x,y,z),(a,_,b) = group['bounds']
        self.assertFalse(w.blocked([x+a/2,0.,z+b/2]))
        w = self.load()
        self.assertEqual(piles,world_rubble.settled(w))
        self.assertTrue(w.world_damage.repair(key))
        self.assertFalse(world_rubble.settled(w))
        self.assertFalse(any(p['id'].startswith('rubble:'+key+':') and not p.get('collisionInactive')
                             for p in w.scene_packet()['buildings']))

    def test_house_and_firehouse_have_independent_piles(self):
        w = self.load()
        key = next(iter(w.village.structure.rows))
        w.village.structure.burn_down(key)
        w.revision += 1
        fire_sites.collapse(w,'firehouse',100.)
        piles = world_rubble.settled(w)
        self.assertEqual(len(piles),4)
        self.assertEqual(len({p['id'] for p in piles}),4)
        self.assertTrue(fire_sites.rebuild(w,'firehouse',101.))
        self.assertEqual(len(world_rubble.settled(w)),2)
        self.assertTrue(all(p['id'].startswith('rubble:'+key+':') for p in world_rubble.settled(w)))
