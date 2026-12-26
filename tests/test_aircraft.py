"""Authenticated flight inputs, shared occupancy and physical airfield operations."""
import math
import tempfile
import unittest

from flight import MAX_ALTITUDE, STEP
from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR
from world_capture import CaptureError


class AircraftTests(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.now = 100.
        self.world = FreeWorld(root.name, lambda: self.now, wall=lambda: 0.)
        self.addCleanup(self.world.stop_simulation)
        self.world._simulation_active = True
        self.field = self.world.airfield
        self.pilot = self.enter('pilot', 1)

    def enter(self, player, slot):
        self.world.enter(player, dict(slot=slot, nickname=player, avatar=DEFAULT_AVATAR))
        return self.world.players[player]

    def request(self, action, player='pilot', **data):
        row = self.world.players[player]
        packet = dict(action=action, life=row['life'], lease=row['lease'], revision=self.world.revision)
        packet.update(data)
        return self.world.drive_request(player, packet)

    def board(self, kind, player='pilot'):
        p = self.field.fleet[kind]['position']
        self.world.players[player]['position'] = [p[0], p[1], p[2]+2.]
        state = self.request('vehicle_enter', player, id=kind)
        self.assertEqual((state['vehicle'], state['vehicleRole']), (kind, 'pilot'))
        self.assertIsNone(state['drivePrediction'])
        return self.field.fleet[kind]

    def fly(self, ticks, throttle=0., turn=0., lift=0.):
        """Manually advance just the aircraft phase at the production cadence."""
        for n in range(ticks):
            if n % 4 == 0:
                reply = self.request('drive_input', vehicleId=self.pilot['vehicle'],
                                     driveSeq=self.pilot.get('driveSeq', -1)+1,
                                     drive=[throttle, turn], lift=lift, queueDrive=True)
                self.assertTrue(reply['applied'])
            self.now += STEP
            self.field.tick(self.world, self.now)
            self.assertEqual(self.pilot['position'], self.field.fleet[self.pilot['vehicle']]['position'])

    def test_distance_occupancy_and_shared_snapshots(self):
        other = self.enter('guest', 2)
        with self.assertRaises(CaptureError):
            self.request('vehicle_enter', id='plane')
        plane = self.board('plane')
        other['position'] = self.pilot['position'][:]
        other['position'][2] -= 2.
        with self.assertRaises(CaptureError):
            self.request('vehicle_enter', 'guest', id='plane')
        heli = self.board('helicopter', 'guest')
        self.assertEqual(heli['driverSlot'], 2)
        self.assertEqual(plane['driverSlot'], 1)
        self.fly(6, throttle=1.)
        mine = self.request('observe')
        theirs = self.request('observe', 'guest')
        self.assertEqual(mine['aircraft'], theirs['aircraft'])
        self.assertEqual(theirs['peers'][0]['vehicle'], 'plane')
        self.assertEqual(theirs['peers'][0]['position'], plane['position'])
        self.assertEqual({c['id'] for c in mine['aircraft']}, {'plane', 'helicopter'})
        for c in mine['aircraft']:
            self.assertTrue({'controls', 'tickAt', 'inputAt'}.isdisjoint(c))
        old = next(c for c in mine['aircraft'] if c['id'] == 'plane')
        old['position'][0] = 900.
        self.assertNotEqual(old['position'], plane['position'])

    def test_parked_aircraft_blocks_walkers_cars_and_boarding_through_wall(self):
        c = self.field.fleet['helicopter']
        car = self.world.traffic.cars['car-1']
        spot = c['position'][:]
        self.assertTrue(self.world.blocked(spot))
        self.assertTrue(self.field.vehicle_contact(spot, 0., car))
        c['position'] = [spot[0], 10., spot[2]]
        self.assertFalse(self.world.blocked(spot))
        self.assertFalse(self.field.vehicle_contact(spot, 0., car))
        # Two metres apart, on opposite sides of the south hangar wall.
        c['position'] = [-42., 0., -109.6]
        self.pilot['position'] = [-42., 0., -107.6]
        with self.assertRaises(CaptureError):
            self.request('vehicle_enter', id='helicopter')
        self.assertFalse(self.field.pilots)
        self.assertIsNone(self.pilot['vehicle'])

    def test_only_current_pilot_can_apply_new_valid_commands(self):
        self.enter('guest', 2)
        c = self.board('helicopter')
        command = dict(vehicleId='helicopter', driveSeq=8, drive=[0., 0.], lift=1.)
        self.assertFalse(self.request('drive_input', 'guest', **command)['applied'])
        with self.assertRaises(CaptureError):
            self.request('drive_input', **command, lease='expired')
        self.assertTrue(self.request('drive_input', **command)['applied'])
        for change in (dict(driveSeq=7), dict(driveSeq=8), dict(driveSeq=9, life=0),
                       dict(driveSeq=9, vehicleId='plane')):
            reply = self.request('drive_input', **{**command, 'lift': -1., **change})
            self.assertFalse(reply['applied'])
            self.assertEqual(reply['driveAck'], 8)
        for change in (dict(lift=2), dict(lift=True), dict(drive=[1]), dict(drive=[0, math.nan])):
            with self.assertRaises(CaptureError):
                self.request('drive_input', **{**command, 'driveSeq': 9, **change})
        self.assertEqual(c['controls'], (0., 0., 1.))
        self.assertEqual(self.pilot['driveSeq'], 8)
        self.assertTrue(self.request('walk_sync', position=[0., 36., 0.])['resync'])
        self.now += STEP
        self.world.tick_village(self.now)
        self.assertGreater(c['position'][1], 0.)
        self.assertEqual(self.pilot['position'], c['position'])

    def test_plane_takeoff_landing_and_braking_on_runway(self):
        plane = self.board('plane')
        self.fly(18, throttle=1., lift=1.)
        self.assertTrue(plane['grounded'])
        with self.assertRaises(CaptureError):
            self.request('vehicle_exit')
        self.fly(33, throttle=1., lift=1.)
        self.assertFalse(plane['grounded'])
        self.assertGreater(plane['position'][1], 2.)
        self.assertGreater(plane['position'][0], self.field.home['plane']['position'][0]+15)
        self.fly(40, lift=-1.)
        self.assertTrue(plane['grounded'])
        self.fly(40, throttle=-1.)
        self.assertAlmostEqual(plane['speed'], 0.)
        self.assertTrue(-45. < plane['position'][0] < 56.)
        self.assertAlmostEqual(plane['position'][2], -136.)
        self.assertNotIn('vehicleNotice', self.pilot)
        state = self.request('vehicle_exit')
        self.assertIsNone(state['vehicle'])
        self.assertFalse(self.world.blocked(state['position']))
        self.assertIsNone(plane['driverSlot'])
        self.assertNotIn('plane', self.field.pilots)

    def test_helicopter_hover_turn_translate_and_land(self):
        c = self.board('helicopter')
        self.fly(30, lift=1.)
        self.assertGreater(c['position'][1], 5.)
        self.fly(20, throttle=.7, turn=.32)
        self.assertGreater(abs(c['bank']), .01)
        self.assertLess(c['position'][0], self.field.home['helicopter']['position'][0]-3)
        self.fly(30)
        self.assertAlmostEqual(c['speed'], 0.)
        self.assertFalse(c['grounded'])
        self.fly(55, lift=-1.)
        self.assertTrue(c['grounded'])
        self.assertNotIn('vehicleNotice', self.pilot)
        self.request('vehicle_exit')
        self.assertIsNone(c['driverSlot'])
        self.assertNotEqual(c['position'], self.field.home['helicopter']['position'])

    def test_in_flight_exit_deploys_for_pilot_and_peer_then_returns_to_walking(self):
        self.enter('observer', 2)
        for kind in ('plane','helicopter'):
            with self.subTest(kind=kind):
                craft = self.board(kind)
                self.fly(64, throttle=1 if kind=='plane' else 0, lift=1)
                altitude = craft['position'][1]
                self.assertGreater(altitude, 5.)
                state = self.request('vehicle_exit')
                self.assertIsNone(state['vehicle'])
                self.assertIsNone(state['vehicleRole'])
                self.assertEqual(state['position'][1], altitude)
                self.assertEqual(state['parachute'], {'age':0.,'turn':0.})
                self.assertNotIn(kind, self.field.pilots)
                self.assertTrue(self.field.fleet[kind]['grounded'])
                self.assertIsNone(self.field.fleet[kind]['driverSlot'])
                self.assertEqual(self.request('observe','observer')['peers'][0]['parachute'],state['parachute'])
                self.assertTrue(self.request('walk_sync',position=[0,0,0])['resync'])
                with self.assertRaises(CaptureError):
                    self.request('vehicle_enter',id=kind)
                with self.assertRaises(CaptureError):
                    self.request('update',glide=[0.,math.nan])
                with self.assertRaises(CaptureError):
                    self.request('update',glide=[True,0.])
                self.request('update',glide=[-1.,1.],position=[120.,0.,120.])
                self.assertEqual(state['position'],self.pilot['position'])
                for _ in range(10):
                    self.now += STEP
                    self.field.tick(self.world,self.now)
                self.assertGreater(self.pilot['parachute']['turn'],.5)
                self.assertLess(self.pilot['position'][1],altitude)
                self.assertGreater(self.pilot['position'][1],altitude-3.)
                for _ in range(180):
                    self.now += STEP
                    self.field.tick(self.world,self.now)
                    if not self.pilot.get('parachute'):break
                self.assertNotIn('parachute',self.pilot)
                self.assertIsNone(self.request('observe','observer')['peers'][0]['parachute'])
                self.assertFalse(self.world.blocked(self.pilot['position']))
                self.assertFalse(self.request('walk_sync',position=self.pilot['position'],yaw=0.)['corrected'])

    def test_high_jump_water_roof_and_low_exit(self):
        for x,y,z in [(185.,MAX_ALTITUDE,0.),(-42.,7.,-116.),(4.,.25,-136.)]:
            with self.subTest(origin=[x,y,z]):
                heli=self.board('helicopter')
                heli.update(position=[x,y,z],yaw=0.,grounded=False)
                self.assertIsNotNone(self.request('vehicle_exit')['parachute'])
                for i in range(500):
                    if i%5==0:self.request('update',glide=[-1.,0.])
                    self.now+=STEP
                    self.field.tick(self.world,self.now)
                    if not self.pilot.get('parachute'):break
                self.assertNotIn('parachute',self.pilot)
                a,h,b=self.pilot['position']
                if x==185.:
                    self.assertGreater(i,200)
                    self.assertAlmostEqual(h,self.world.terrain.water(a,b)-1.37)
                    self.assertTrue(self.request('observe')['swimming'])
                elif x==-42.:
                    self.assertAlmostEqual(h,6.03,delta=.03)
                self.assertFalse(self.world.blocked(self.pilot['position']))

    def test_dropped_input_expires_and_disconnect_returns_craft(self):
        c = self.board('helicopter')
        self.fly(8, lift=1.)
        for _ in range(40):
            self.now += STEP
            self.field.tick(self.world, self.now)
        self.assertAlmostEqual(c['climb'], 0.)
        self.assertFalse(c['grounded'])
        self.fly(180, lift=1.)
        self.assertAlmostEqual(c['position'][1], MAX_ALTITUDE)
        self.world.disconnect('pilot')
        self.assertFalse(self.field.pilots)
        returned = self.field.fleet['helicopter']
        self.assertEqual(returned['position'], self.field.home['helicopter']['position'])
        self.assertIsNone(returned['driverSlot'])
        self.enter('guest', 2)
        self.board('helicopter', 'guest')
        self.now += 20.
        self.world.prune(self.now)
        self.assertFalse(self.field.pilots)
        self.assertIsNone(returned['driverSlot'])

    def test_water_and_tower_impact_recover_pilot_and_aircraft_together(self):
        self.board('helicopter')
        for p, speed, climb in (([185., .2, 0.], 0., -3.), ([-4., 1.6, -110.], 15., 0.)):
            c = self.field.fleet['helicopter']
            c.update(position=p, speed=speed, climb=climb, grounded=False)
            self.pilot['position'] = p[:]
            self.fly(1)
            state = self.request('observe')
            self.assertIn('Notbergung', state['notice'])
            self.assertEqual(state['position'], self.field.home['helicopter']['position'])
            returned = self.field.fleet['helicopter']
            self.assertTrue(returned['grounded'])
            self.assertEqual(returned['driverSlot'], 1)
            self.assertEqual(returned['speed'], 0.)
            self.assertIs(self.field.pilots['helicopter'], self.pilot)
