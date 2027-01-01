"""Marked SUVs retain their roles, driver identities and independent switches."""
import math
import tempfile
import unittest

from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR
from world_capture import CaptureError
from world_sync import WorldInterest, WorldSyncChannel, _apply


class PoliceVehicleTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now=100.
        self.w=w=FreeWorld(tmp.name,lambda:self.now,wall=lambda:0.)
        self.addCleanup(w.stop_simulation)
        w._simulation_active=True
        for slot,player in enumerate(('first','second','rider')):
            w.enter(player,dict(slot=slot,nickname=player,avatar=DEFAULT_AVATAR))
        self.t=w.traffic
        self.fleet=[self.t.cars[f'police-station-{i}'] for i in (1,2)]
        self.patrols=[self.t.cars[f'police-patrol-{i}'] for i in (1,2)]

    def request(self,player,action,**kw):
        row=self.w.players[player]
        return self.w.request(player,dict(lease=row['lease'],life=row['life'],
                              revision=self.w.revision,action=action,**kw))

    def enter(self,player,c,ride=False):
        pos=self.t.safe_exit(self.w,c,player)
        self.assertIsNotNone(pos)
        self.w.players[player]['position']=pos
        result=self.request(player,'vehicle_ride' if ride else 'vehicle_enter',id=c['id'])
        self.assertEqual(result['vehicle'],c['id'])
        self.assertEqual(result['vehicleRole'],'passenger' if ride else 'driver')

    def switch(self,player,c,signal,enabled=True):
        return self.request(player,'vehicle_signal',vehicle=c['id'],signal=signal,enabled=enabled)

    def advance(self,n):
        for _ in range(n):
            self.now+=.05
            self.t.tick(self.w,self.now)

    def test_patrols_use_real_lanes_and_parked_cars_can_leave_the_apron(self):
        self.assertEqual(len({c['route'] for c in self.patrols}),2)
        for car in self.fleet+self.patrols:
            self.assertTrue(car['police'])
            self.assertFalse(self.w.village.event.eligible_car(car))
            self.assertIsNone(self.t.manual_service(car['id']))
        start=[c['position'][:] for c in self.patrols]
        self.advance(20)
        for p,c in zip(start,self.patrols):
            self.assertGreater(math.dist(p,c['position']),.5)
            x,z,yaw=self.t.routes[c['route']].sample(c['d'])
            self.assertEqual((c['position'][0],c['position'][2],c['yaw']),(x,z,yaw))
        for player,c,bay in zip(('first','second'),self.fleet,self.w.police_station['parking']):
            self.assertFalse(c['npc'])
            self.assertEqual(c['position'],bay['position'])
            self.enter(player,c)
            self.request(player,'update',drive=[1.,0.])
        self.advance(13)
        for c in self.fleet:
            self.assertGreater(c['position'][0],c['home'][0]+.1)
            self.assertEqual(c['hp'],100)

    def test_signals_are_per_driver_and_observed_through_deltas(self):
        a,b=self.fleet
        self.enter('first',a)
        self.enter('second',b)
        self.enter('rider',a,True)
        interest=WorldInterest()
        channel=WorldSyncChannel(trail_deltas=True)
        def observe():
            state=self.w.freeze_transport_snapshot(self.request('rider','observe'))
            return channel.encode(interest.filter(state,self.now),channel.sequence,detached=True)
        base=observe()['full']
        self.switch('first',a,'blueLight')
        self.switch('second',b,'siren')
        for person in ('second','rider'):
            with self.assertRaises(CaptureError):self.switch(person,a,'siren')
        shared=_apply(base,observe()['delta'])
        signals={c['id']:(c['blueLight'],c['siren']) for c in shared['vehicles'] if c.get('police')}
        self.assertEqual(signals[a['id']],(True,False))
        self.assertEqual(signals[b['id']],(False,True))
        self.request('rider','vehicle_exit')
        self.assertTrue(a['blueLight'])
        self.request('first','vehicle_exit')
        self.assertFalse(a['blueLight'])
        self.assertTrue(b['siren'])
        self.request('second','abandon')
        self.assertFalse(b['siren'])
        self.enter('first',self.t.cars['car-1'])
        with self.assertRaises(CaptureError):self.switch('first',self.t.cars['car-1'],'siren')

    def test_patrol_takeover_preserves_officers_and_civilian_identities(self):
        self.enter('first',self.t.cars['car-1'])
        self.now+=2.3
        self.request('first','vehicle_exit')
        for player,c in zip(('first','second'),self.patrols):
            self.enter(player,c)
            self.switch(player,c,'blueLight')
            self.switch(player,c,'siren')
            self.now+=2.3
            self.request(player,'vehicle_exit')
            self.assertFalse(c['siren'] or c['blueLight'])
        drivers=[n for n in self.w.village.snapshot() if n['driverCar']]
        self.assertEqual(len({n['slot'] for n in drivers}),3)
        self.assertEqual(sum(n['staffRole']=='police' for n in drivers),2)
        # Reassignment is delayed until the original officer and all
        # players are safely out of the way.
        for n in drivers:self.assertNotIn(n['slot'],(-620,-621))
        for p in self.w.players.values():p['position']=[0.,0.,146.]
        for npc in self.w.village.npcs:
            if npc.get('driverCar'):npc['position']=[0.,0.,134.]
        # No invisible reset when the player leaves. Both abandoned
        # patrols must pass through recovery before receiving a new driver.
        self.t.cars={c['id']:c for c in self.patrols}
        self.now+=36.
        self.advance(1)
        tow=self.t.service
        self.assertEqual({c['id'] for c in tow.eligible(self.now)},set(self.t.cars))
        self.assertFalse(any(c['npc'] for c in self.patrols))
        parts=self.t.static(self.w)
        collected=set()
        for _ in range(2000):
            self.now+=.2
            tow.tick(self.w,self.now,.2,parts)
            for c in self.patrols:
                if c.get('towed'):collected.add(c['id'])
                tow.repair_tick(self.w,c,self.now)
                if c.get('serviceState')=='departing':tow.depart(self.w,c,.2,parts)
            if all(c['npc'] and not c.get('serviceState') for c in self.patrols):break
        self.assertEqual(collected,set(self.t.cars))
        for c in self.patrols:
            self.assertTrue(c['npc'])
            self.assertGreater(c['driverGeneration'],0)
            self.assertFalse(c['driverAway'])

    def test_vehicle_damage_and_recovery_keep_the_correct_assignment(self):
        c=self.fleet[0]
        self.enter('first',c)
        self.switch('first',c,'siren')
        self.t.hurt(c,0,90,self.now)
        state=next(v for v in self.t.snapshot(self.w.players) if v['id']==c['id'])
        self.assertFalse(state['siren'])
        with self.assertRaises(CaptureError):self.switch('first',c,'blueLight')
        self.t.explode(self.w,c,self.now)
        self.now+=14.
        self.t.last=self.now
        self.w.players['first']['position']=self.t.safe_exit(self.w,c,'first')
        self.request('first','vehicle_repair',id=c['id'])
        self.assertEqual(c['hp'],100)
        self.assertFalse(c['npc'])
        self.w.players['first']['position']=[0.,0.,146.]
        tow=self.t.service
        c.update(position=tow.station['bay'][:],serviceState='repairing',serviceUntil=self.now,hp=0)
        tow.repair_tick(self.w,c,self.now)
        self.assertTrue(c['parkAfterService'])
        plan=tow.departure_plan(self.w,c,self.t.static(self.w))
        self.assertTrue(plan['goals'])
        self.assertTrue(all(goal[2]==c['home'] for goal in plan['goals'].values()))
        while not plan['search'].done:plan['search'].advance(72)
        self.assertTrue(plan['search'].path)
