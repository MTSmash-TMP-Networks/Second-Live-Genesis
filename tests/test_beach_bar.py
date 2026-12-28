"""Exercise the beach kiosk in a real world, including existing saves."""
import json
import math
import sqlite3
import tempfile
import unittest
from contextlib import closing

from beach_bar import BAR_ID, install_beach_bar
from free_world import FreeWorld, L, SPAWN, block_bounds, ray_box
from game_accounts import DEFAULT_AVATAR
from park_life import intersects
from world_capture import CaptureError


class BeachBarTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.now = 100.
        self.w = self.start_world()

    def start_world(self):
        w = FreeWorld(self.tmp.name, clock=lambda: self.now, wall=lambda: 12.*150.)
        self.addCleanup(w.stop_simulation)
        w._simulating = True
        w.village.event.next_at = math.inf
        return w

    def test_solid_bar_with_clear_staff_and_customer_access(self):
        w = self.w
        beach = w.public_life.sites['beach-east']
        install_beach_bar(w.public_life)  # Repeated setup must not duplicate the kiosk.
        parts = [p for p in beach['colliders'] if p['id'].startswith(BAR_ID)]
        self.assertEqual(len(parts), 7)
        self.assertEqual(sum(p['type'] == 'bar-frame' for p in parts), 6)
        counter = w.furniture_part(BAR_ID)
        self.assertTrue(counter['furniture'])
        self.assertEqual((counter['type'], counter['theme']), ('beach-bar', 'beach'))
        for part in parts:
            self.assertIs(w.village.park_parts[part['id']], part)
            self.assertIn(part, w.collision_solids())
            self.assertTrue(w.park_life.reserved(*part['bounds']))
            self.assertFalse(intersects(part['bounds'], beach['bounds']))
            b, s = part['bounds']
            self.assertTrue(w.blocked([b[i]+s[i]/2 for i in range(3)]))

        b, s = counter['bounds']
        x, z = b[0]+s[0]/2-.22, b[2]+s[2]/2
        # A walking capsule must fit down both sides, including beneath
        # the eaves. Allow visitors to pass each other around the front.
        for dx in (-.365, 1.05, 1.8):
            for step in range(-10, 11):
                px, pz = x+dx, z+step*.2
                p = [px, w.village.walk_height(px, pz), pz]
                self.assertEqual(w.terrain.water(px, pz), 0.)
                self.assertFalse(w.blocked(p), p)
        self.assertEqual(len([n for n in w.village.npcs if n.get('staffStation') == BAR_ID]), 1)

    def test_bartender_serves_from_behind_counter_only(self):
        w = self.w
        v = w.village
        staff = next(n for n in v.npcs if n.get('staffStation') == BAR_ID)
        self.assertFalse(w.public_life.manages(staff))
        self.assertTrue(v.staff_station_open(staff))
        w.enter('guest', {'slot': 1, 'nickname': 'Gast', 'avatar': DEFAULT_AVATAR},
                deferred_snapshot=True)
        x, y, z = staff['home']
        def watch(dx):
            p = [x+dx, v.walk_height(x+dx, z), z]
            self.assertFalse(w.blocked(p))
            w.players['guest']['position'] = p
            for _ in range(20):
                self.now += .05
                v.tick(self.now, w.players, w.blocked, ray_box, w.solid_rows, w.body_box, SPAWN)
            return next(n for n in v.snapshot() if n['slot'] == staff['slot'])

        back = watch(-1.6)
        self.assertFalse(back['dialogue'])
        self.assertEqual(back['activity'], 'barista')
        front = watch(1.6)
        self.assertEqual((front['staffRole'], front['activity']), ('beach', 'wave'))
        self.assertTrue(front['dialogue'])
        self.assertEqual(front['position'], staff['home'])
        self.assertAlmostEqual(front['yaw'], -math.pi/2)

    def test_paramedics_can_reach_bartender_through_side_gap(self):
        w = self.w
        staff = next(n for n in w.village.npcs if n.get('staffStation') == BAR_ID)
        w.village.damage_npc(staff, None, 100, self.now)
        self.assertEqual(staff['medicalState'], 'waiting')
        ambulance = w.medical
        ambulance.patient = staff
        ambulance.phase = 'pickup'
        ambulance.plan(self.now)
        ambulance.search.advance(10000)
        self.assertTrue(ambulance.search.path)
        self.assertTrue(ambulance.pickup_clear(ambulance.search.path[-1],
                                              staff['position'], w.collision_solids()))

    def test_drink_requires_bartender_aim_reach_and_cooldown(self):
        w = self.w
        w._simulation_active = True
        w.enter('guest', {'slot': 1, 'nickname': 'Gast', 'avatar': DEFAULT_AVATAR},
                deferred_snapshot=True)
        actor = w.players['guest']
        actor['hp'] = 93
        b, size = w.furniture_part(BAR_ID)['bounds']
        target = [a+s*.5 for a, s in zip(b, size)]
        staff = next(n for n in w.village.npcs if n.get('staffStation') == BAR_ID)

        def drink(dx=1.3, reverse=False):
            x, z = target[0]+dx, target[2]
            y = w.village.walk_height(x, z)
            actor['position'] = [x, y, z]
            self.assertFalse(w.blocked(actor['position']))
            delta = [t-v for t, v in zip(target, (x, y+1.65, z))]
            scale = (-1 if reverse else 1)/math.hypot(*delta)
            return w.request('guest', dict(action='furniture', id=BAR_ID, life=actor['life'],
                             lease=actor['lease'], direction=[d*scale for d in delta]))

        with self.assertRaises(CaptureError):
            drink(3.)
        with self.assertRaises(CaptureError):
            drink(reverse=True)
        staff['hp'] = 0
        with self.assertRaisesRegex(CaptureError, 'unbesetzt'):
            drink()
        staff['hp'] = 100
        self.assertEqual(actor['hp'], 93)
        self.assertIn('+5 HP', drink()['notice'])
        self.assertEqual(actor['hp'], 98)
        start = self.now
        for offset in (10., 20.):
            self.now = start+offset
            w.request('guest', dict(action='observe', lease=actor['lease']))
        self.now = start+29.99
        with self.assertRaisesRegex(CaptureError, 'getrunken'):
            drink()
        self.assertEqual(actor['hp'], 98)
        self.now = start+30.
        self.assertIn('+2 HP', drink()['notice'])
        self.assertEqual(actor['hp'], 100)

    def test_existing_build_moves_only_the_kiosk(self):
        w = self.w
        beach = w.public_life.sites['beach-east']
        original = w.furniture_part(BAR_ID)['bounds']
        b, s = original
        # Simulate a pre-update save with a player block on the preferred
        # plot. New placements would already be rejected by the reservation.
        cell = [math.floor((b[i]+s[i]/2)/L['grid']) for i in range(3)]
        with closing(sqlite3.connect(w.path)) as db, db:
            key = db.execute('INSERT INTO blocks(owner,slot,cell,dims) VALUES(?,?,?,?)',
                             ('guest', 1, json.dumps(cell), '[1,1,1]')).lastrowid
        w.stop_simulation()
        loaded = self.start_world()
        block = loaded.blocks[key]
        self.assertEqual(block['cell'], cell)
        self.assertEqual(block['hp'], 100)
        self.assertTrue(intersects(original, block_bounds(block)))
        self.assertFalse(loaded.park_life.reserved(*block_bounds(block)))
        self.assertNotEqual(loaded.furniture_part(BAR_ID)['bounds'], original)
        self.assertEqual(loaded.public_life.sites['beach-east']['bounds'], beach['bounds'])
        bartender = next(n for n in loaded.village.npcs if n.get('staffStation') == BAR_ID)
        self.assertFalse(loaded.blocked(bartender['home']))

    def test_no_kiosk_when_both_ends_of_the_beach_are_built_up(self):
        # Occupy both ends without touching the actual beds. Even damaged
        # player builds need to remain repairable in their original place.
        with closing(sqlite3.connect(self.w.path)) as db, db:
            db.executemany('INSERT INTO blocks(owner,slot,cell,dims,hp) VALUES(?,?,?,?,?)', [
                ('guest', 1, '[266,2,70]', '[2,2,12]', 100),
                ('guest', 1, '[270,2,126]', '[2,2,12]', 0),
            ])
        self.w.stop_simulation()
        loaded = self.start_world()
        self.assertEqual(len(loaded.blocks), 2)
        self.assertIsNone(loaded.furniture_part(BAR_ID))
        self.assertFalse(any(n.get('staffStation') == BAR_ID for n in loaded.village.npcs))
        beach = loaded.public_life.sites['beach-east']
        self.assertEqual(sum(p['type'] == 'bed' for p in beach['colliders']), 8)


if __name__ == '__main__':
    unittest.main()
