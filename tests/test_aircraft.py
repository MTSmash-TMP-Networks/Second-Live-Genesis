"""Authenticated flight inputs, shared occupancy and physical airfield operations."""
import math
import tempfile
import unittest

from flight import MAX_ALTITUDE, STEP, WRECK_SECONDS, PILOT_RECOVERY_SECONDS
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

    def tick_for(self, seconds):
        # Keep active fixture sessions alive, as actual periodic polls do.
        for _ in range(math.ceil(seconds/STEP)):
            self.now += STEP
            for row in self.world.players.values():row['seen']=self.now
            self.field.tick(self.world,self.now)

    def await_wreck(self, kind):
        for _ in range(math.ceil(15/STEP)):
            if self.field.fleet[kind]['condition']=='exploded':break
            self.tick_for(STEP)
        craft=self.field.fleet[kind]
        self.assertEqual(craft['condition'],'exploded')
        self.assertGreater(craft['explosionSeq'],0)
        return craft

    def await_respawn(self, kind):
        old=self.field.fleet[kind]
        for _ in range(math.ceil((WRECK_SECONDS+5)/STEP)):
            if self.field.fleet[kind] is not old:break
            self.tick_for(STEP)
        craft=self.field.fleet[kind]
        self.assertIsNot(craft,old)
        self.assertEqual(craft['condition'],'normal')
        self.assertEqual(craft['position'],self.field.home[kind]['position'])
        self.assertEqual(craft['explosionSeq'],old['explosionSeq'])
        self.assertEqual(craft['spawnSeq'],old['spawnSeq']+1)
        return craft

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
                self.assertIs(self.field.fleet[kind],craft)
                self.assertFalse(craft['grounded'])
                self.assertEqual(craft['condition'],'uncontrolled')
                self.assertEqual(craft['position'][1],altitude)
                self.assertIsNone(craft['driverSlot'])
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
                wreck=self.await_wreck(kind)
                # A hovering helicopter may strike its actual home pad.
                # It must still be a wreck rather than the respawned aircraft.
                self.assertIs(wreck,craft)
                self.assertEqual(wreck['spawnSeq'],0)
                self.assertEqual(wreck['explosionSeq'],1)
                self.assertEqual(self.request('observe')['aircraft'],self.request('observe','observer')['aircraft'])

    def test_southern_flight_and_tall_roof(self):
        heli = self.board('helicopter')
        heli.update(position=[0.,MAX_ALTITUDE,144.], grounded=False, yaw=math.pi)
        self.fly(40, throttle=1.)
        self.assertGreater(heli['position'][2],150.)
        heli.update(position=[0.,MAX_ALTITUDE,443.])
        self.fly(8, throttle=1.)
        self.assertLessEqual(heli['position'][2],self.world.terrain.doc['south']-6.)
        tower = max(self.world.terrain.doc['harbor']['buildings'],key=lambda b:b['h'])
        x,z,h = (tower[k] for k in ('x','z','h'))
        self.assertGreater(MAX_ALTITUDE,h+6.)
        heli.update(position=[x,h-2.,z], speed=0., yaw=0.)
        self.assertFalse(self.field.advance(self.world,heli,STEP,self.now))
        heli.update(position=[x,h+1.,z])
        self.assertIsNotNone(self.request('vehicle_exit')['parachute'])
        for _ in range(math.ceil((h+8.)/(2.*STEP))):
            self.tick_for(STEP)
            if not self.pilot.get('parachute'):break
        self.assertNotIn('parachute',self.pilot)
        self.assertLessEqual(self.pilot['position'][1],22.4)
        self.assertFalse(self.world.blocked(self.pilot['position']))

    def test_high_jump_water_roof_and_low_exit(self):
        for x,y,z in [(185.,MAX_ALTITUDE,0.),(-42.,7.,-116.),(4.,.25,-136.)]:
            with self.subTest(origin=[x,y,z]):
                heli=self.board('helicopter')
                heli.update(position=[x,y,z],yaw=0.,grounded=False)
                self.assertIsNotNone(self.request('vehicle_exit')['parachute'])
                for i in range(math.ceil((MAX_ALTITUDE+5.)/(2.*STEP))):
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
                # A long glide from the ceiling can outlast the wreck timer.
                if self.field.fleet['helicopter'] is heli:
                    self.await_wreck('helicopter')
                    self.await_respawn('helicopter')
                else:
                    self.assertEqual(heli['condition'],'exploded')
                    self.assertEqual(self.field.fleet['helicopter']['spawnSeq'],heli['spawnSeq']+1)

    def test_dropped_input_expires_and_disconnect_crashes_unattended_craft(self):
        c = self.board('helicopter')
        self.fly(8, lift=1.)
        for _ in range(40):
            self.now += STEP
            self.field.tick(self.world, self.now)
        self.assertAlmostEqual(c['climb'], 0.)
        self.assertFalse(c['grounded'])
        self.fly(math.ceil((MAX_ALTITUDE/5.8+1.)/STEP), lift=1.)
        self.assertAlmostEqual(c['position'][1], MAX_ALTITUDE)
        position=c['position'][:]
        self.world.disconnect('pilot')
        self.assertFalse(self.field.pilots)
        self.assertIs(self.field.fleet['helicopter'],c)
        self.assertEqual(c['position'],position)
        self.assertEqual(c['condition'],'uncontrolled')
        self.assertIsNone(c['driverSlot'])
        self.tick_for(.4)
        self.assertNotEqual(c['position'],position)
        wreck=self.await_wreck('helicopter')
        self.assertIs(wreck,c)
        self.assertEqual(wreck['explosionSeq'],1)
        self.enter('guest',2)
        returned=self.await_respawn('helicopter')
        self.board('helicopter','guest')
        self.now += 20.
        self.world.prune(self.now)
        self.assertFalse(self.field.pilots)
        self.assertIsNone(returned['driverSlot'])
        self.assertEqual(returned['condition'],'normal','parked craft stays intact on release')

    def test_water_and_tower_impact_show_wreck_then_recover_pilot(self):
        self.enter('observer',2)
        for p, speed, climb in (([185., .2, 0.], 0., -3.), ([-4., 1.6, -110.], 15., 0.)):
            c = self.board('helicopter')
            before_seq=c['explosionSeq']
            life=self.pilot['life']
            c.update(position=p, speed=speed, climb=climb, grounded=False)
            self.pilot['position'] = p[:]
            self.fly(1)
            state = self.request('observe')
            self.assertEqual(c['condition'],'exploded')
            self.assertEqual(state['life'],life)
            self.assertIs(self.field.fleet['helicopter'],c)
            self.assertNotEqual(c['position'],self.field.home['helicopter']['position'])
            self.assertEqual(c['explosionSeq'],before_seq+1)
            self.assertEqual(state['aircraft'], self.request('observe','observer')['aircraft'])
            self.assertFalse(self.request('drive_input', vehicleId='helicopter', driveSeq=10000, drive=[1.,1.],lift=1.)['applied'])
            self.tick_for(PILOT_RECOVERY_SECONDS+.1)
            state=self.request('observe')
            self.assertIn('abgestürzt',state['notice'])
            self.assertEqual(state['life'],life+1)
            self.assertEqual(state['position'],self.world.vehicle_explosion_spawn())
            self.assertIsNone(state['vehicle'])
            self.assertIsNone(c['driverSlot'])
            self.assertEqual(c['explosionSeq'],before_seq+1)
            self.tick_for(1)
            self.assertEqual(self.pilot['life'],life+1)
            self.assertTrue(c['grounded'])
            self.assertFalse(self.field.pilots)
            self.assertIs(self.field.fleet['helicopter'],c)
            self.await_respawn('helicopter')

    def test_wreck_stays_until_home_pad_is_clear_and_cannot_be_boarded(self):
        observer=self.enter('observer',2)
        c=self.board('plane')
        c.update(position=[0.,15.,-136.],grounded=False,speed=17.,climb=-1.)
        self.pilot['position']=c['position'][:]
        self.request('vehicle_exit')
        wreck=self.await_wreck('plane')
        self.tick_for(4)
        self.assertTrue(wreck['grounded'])
        observer['position']=wreck['position'][:]
        with self.assertRaises(CaptureError):
            self.request('vehicle_enter','observer',id='plane')
        observer['position']=self.field.home['plane']['position'][:]
        self.tick_for(WRECK_SECONDS+2)
        self.assertIs(self.field.fleet['plane'],wreck)
        observer['position']=[0.,0.,0.]
        self.await_respawn('plane')

    def test_piloted_plane_impact_uses_same_wreck_and_life_cycle(self):
        c=self.board('plane')
        c.update(position=[185.,.2,0.], speed=17., climb=-3., grounded=False)
        self.pilot['position']=c['position'][:]
        self.fly(1)
        self.assertEqual(c['condition'],'exploded')
        self.assertEqual(c['explosionSeq'],1)
        life=self.pilot['life']
        self.tick_for(PILOT_RECOVERY_SECONDS+.1)
        self.assertIsNone(self.pilot['vehicle'])
        self.assertEqual(self.pilot['life'],life+1)
        self.assertEqual(c['explosionSeq'],1)
        self.assertIs(self.field.fleet['plane'],c)


class IdleAircraftTests(unittest.TestCase):
    def test_idle_scheduler_keeps_unoccupied_craft_falling(self):
        import time
        with tempfile.TemporaryDirectory() as root:
            world=FreeWorld(root)
            try:
                world.start_simulation()
                with world.lock:
                    craft=world.airfield.fleet['helicopter']
                    craft.update(position=[12.,.7,-117.],grounded=False,
                                 condition='uncontrolled',climb=-1.,tickAt=world.clock())
                deadline=time.monotonic()+3.
                while time.monotonic()<deadline:
                    with world.lock:
                        if craft['condition']=='exploded':break
                    time.sleep(.025)
                with world.lock:
                    self.assertFalse(world.players)
                    self.assertEqual(craft['condition'],'exploded')
                    self.assertEqual(craft['explosionSeq'],1)
                    self.assertTrue(world.airfield.has_pending())
            finally:world.stop_simulation()
