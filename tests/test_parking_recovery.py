"""Occupied seats, real parking footprints and the physical flatbed lifecycle."""
import math
import tempfile
import unittest

from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR
from vehicle_service import PARKING_GRACE, PICKUP_WAIT, parked_in
from world_sync import WorldSyncChannel


class ParkingRecoveryTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now = 100.
        self.world = w = FreeWorld(tmp.name, lambda: self.now, wall=lambda: 0.)
        self.addCleanup(w.stop_simulation)
        w._simulation_active = True
        self.t = w.traffic
        self.truck = self.t.service
        self.car = self.t.cars['car-1']
        self.parts = self.t.static(w)
        w.enter('player',dict(slot=1,nickname='Driver',avatar=DEFAULT_AVATAR))
        self.actor = w.players['player']

    def enter(self):
        self.actor['position'] = self.t.safe_exit(self.world,self.car,'player')
        self.assertIsNotNone(self.actor['position'])
        self.t.enter(self.world,'player',self.actor,{'id':self.car['id']},self.now)
        self.now=max(self.now,self.car.get('takeoverUntil',0.))+.01

    def leave(self):
        self.enter()
        return self.t.exit(self.world,'player',self.actor,self.now)

    def on_bay(self,bay):
        x,y,z = bay['position']
        self.car.update(position=[x,y+.085,z],yaw=bay['yaw']+math.pi,speed=0.)

    def tick(self,dt=.1):
        self.now += dt
        self.truck.tick(self.world,self.now,dt,self.parts)

    def test_exit_then_full_flatbed_and_workshop_parking(self):
        c = self.car
        c.update(position=[0.,.085,104.],speed=0.,yaw=0.)
        self.assertIn('35 Sekunden',self.leave())
        self.actor['position'] = [0.,0.,146.]
        original = c['position'][:]
        self.assertNotIn(c,self.truck.eligible(self.now+PARKING_GRACE-.1))
        self.now += PARKING_GRACE+.1
        self.t.tick(self.world,self.now)
        self.assertEqual(self.truck.target,c['id'])
        self.assertEqual(c['position'],original)
        seen = set()
        for _ in range(1600):
            self.tick()
            seen.add(self.truck.phase)
            if c['serviceState']=='towing':
                self.assertEqual(c['position'],self.truck.bed())
            self.truck.repair_tick(self.world,c,self.now)
            if c['serviceState']=='departing':
                self.truck.depart(self.world,c,.1,self.parts)
            if c['parked'] and self.truck.phase=='idle':break
        self.assertTrue({'loading','haul','unloading','return'}<=seen)
        self.assertTrue(c['parked'])
        self.assertFalse(c['npc'] or c['towed'] or c['serviceState'])
        self.assertTrue(parked_in(c,self.truck.parking)['id'].startswith('workshop-'))
        self.assertNotIn(c,self.truck.eligible(self.now+180.))
        self.enter()
        self.assertEqual(c['owner'],'player')

    def release_from_busy_workshop(self, free_slot):
        self.actor['position'] = [0.,0.,146.]
        for i in range(1,5):
            slot = f'workshop-{i}'
            if slot == free_slot:
                continue
            bay = next(b for b in self.truck.parking if b['id']==slot)
            x,y,z = bay['position']
            self.t.cars[f'car-{i+1}'].update(position=[x,y+.085,z],yaw=bay['yaw'],
                                            speed=0.,npc=False,parked=True,driverAway=True)
        c = self.car
        c.update(position=self.truck.station['bay'][:],speed=0.,yaw=math.pi/2,owner=None,
                 npc=False,driverAway=True,serviceState='repairing',serviceUntil=self.now,parkingPickup=True)
        self.truck.repair_tick(self.world,c,self.now)
        for _ in range(600):
            self.now += .1
            self.truck.depart(self.world,c,.1,self.parts)
            if not c['serviceState']:
                break
        self.assertIsNone(c['serviceState'])
        self.assertNotIn(c,self.truck.eligible(self.now+90.))

    def test_workshop_parks_between_occupied_bays(self):
        self.release_from_busy_workshop('workshop-2')
        self.assertEqual(parked_in(self.car,self.truck.parking)['id'],'workshop-2')
        self.assertTrue(self.car['parked'])
        self.assertFalse(self.car['npc'])

    def test_full_workshop_returns_collected_car_to_traffic(self):
        self.release_from_busy_workshop(None)
        self.assertTrue(self.car['npc'])
        self.assertFalse(self.car['parked'] or self.car['driverAway'])
        self.assertIsNone(parked_in(self.car,self.truck.parking))

    def test_driver_return_cancels_dispatch_before_winch(self):
        c = self.car
        self.leave()
        self.now += PARKING_GRACE+1.
        self.assertTrue(self.truck.dispatch(self.world,self.now))
        self.assertEqual(self.truck.target,c['id'])
        self.enter()
        self.tick()
        self.assertNotEqual(self.truck.target,c['id'])
        self.assertFalse(c['towed'])
        self.t.exit(self.world,'player',self.actor,self.now)
        self.assertNotIn(c,self.truck.eligible(self.now+.6))
        self.assertIn(c,self.truck.eligible(self.now+PARKING_GRACE+1.))

    def test_no_loading_if_car_reaches_a_bay_or_passenger_boards(self):
        c = self.car
        self.leave()
        self.now += PARKING_GRACE+1.
        self.assertTrue(self.truck.dispatch(self.world,self.now))
        self.truck.phase = 'ready-load'
        c['passenger'] = 'guest'
        self.tick()
        self.assertIsNone(self.truck.target)
        self.assertFalse(c['towed'])
        del c['passenger']
        self.now += PARKING_GRACE+1.
        self.assertTrue(self.truck.dispatch(self.world,self.now))
        self.on_bay(self.world.residential_parking[0])
        self.truck.phase = 'ready-load'
        self.tick()
        self.assertFalse(c['towed'])
        self.assertIsNone(self.truck.target)

    def test_parked_flags_do_not_override_the_actual_footprint(self):
        c = self.car
        self.on_bay(self.world.residential_parking[-1])
        self.assertIn('Stellplatz geparkt',self.leave())
        self.actor['position'] = [0.,0.,146.]
        before = c['position'][:]
        self.now += 90.
        self.t.tick(self.world,self.now)
        self.assertEqual(c['position'],before)
        self.assertFalse(c['npc'])
        self.assertFalse(self.truck.eligible(self.now))
        c.update(parked=True,yaw=c['yaw']+math.pi/2)
        self.assertIsNone(parked_in(c,self.truck.parking))
        self.assertFalse(self.truck.eligible(self.now+1.))
        self.assertIn(c,self.truck.eligible(self.now+PARKING_GRACE+1.))
        self.on_bay(self.world.residential_parking[-1])
        c['position'][0] += 1.3
        self.assertIsNone(parked_in(c,self.truck.parking))

    def test_wreck_first_and_no_occupied_or_working_vehicles(self):
        c = self.car
        c.update(npc=False,abandoned=self.now-PARKING_GRACE,speed=0.,parked=True)
        for key,value in (('passenger','rider'),('owner','driver'),('npc',True),('patrolDriverOut',True),
                          ('patrolTarget',[1,0,1]),('custodySlot',0),('trafficStop',True),
                          ('speed',1.),('contactVelocity',[2.,0.]),('airborne',True),('sinkingAt',0.),
                          ('maintenanceService',True),('publicBus',True),('constructionMachine',True),
                          ('serviceMachine',True),('fireEngine',True),('serviceState','departing')):
            old = c.get(key)
            c[key] = value
            self.now += 1.
            self.assertNotIn(c,self.truck.eligible(self.now),key)
            c[key] = old
        wreck = self.t.cars['car-2']
        wreck.update(npc=False,hp=0,explodedAt=self.now-PICKUP_WAIT,speed=0.)
        self.assertEqual([v['id'] for v in self.truck.eligible(self.now+1.)],[wreck['id'],c['id']])

    def test_parking_matches_revision_packets_and_server_grip(self):
        w = self.world
        channel = WorldSyncChannel()
        state = w.snapshot('player', self.actor)
        bays = state['residentialParking']
        self.assertEqual(len(bays),14)
        self.assertEqual(len({b['id'] for b in bays}),14)
        for kind,count in (('home',4),('work',2),('hotel',2),('shop',6)):
            self.assertEqual(sum(b['kind']==kind for b in bays),count)
        for b in bays:
            x,_,z = b['position']
            self.assertEqual(self.t.tire_surfaces.at(x,z),'parking')
        full = channel.encode(state,0)
        self.assertEqual(full['full']['residentialParking'],bays)
        tick = w.snapshot('player',self.actor,w.revision)
        self.assertNotIn('residentialParking',tick)
        update = channel.encode(tick,channel.sequence)
        self.assertNotIn('residentialParking',str(update['delta']))
        self.assertEqual(w.residential_parking,bays)
