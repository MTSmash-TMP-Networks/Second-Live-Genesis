"""Integration with the fixed-step village, patrol fleet and authoritative requests."""
import math
import tempfile
import unittest

from free_world import FreeWorld, SPAWN, ray_box
from game_accounts import DEFAULT_AVATAR
from police_station import cell_route
from world_capture import CaptureError


class PoliceDutyTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now=100.
        self.w=w=FreeWorld(tmp.name,lambda:self.now,wall=lambda:0.)
        self.addCleanup(w.stop_simulation)
        w._simulation_active=True
        for i,k in enumerate(('driver','witness'),1):
            w.enter(k,dict(slot=i,nickname=k,avatar=DEFAULT_AVATAR))
        self.actor=w.players['driver']
        self.law=w.law
        self.c=self.law.patrols[0]
        self.route=w.traffic.routes[self.c['route']]

    def position(self,offset):
        x,z,_=self.route.sample(self.c['d']+offset)
        return [x,0.,z]

    def drive(self,offset=30):
        car=self.w.traffic.cars['car-1']
        p=self.position(offset)
        car.update(owner='driver',npc=False,ownerLife=1,position=p[:],yaw=self.c['yaw'],speed=20.)
        self.actor.update(vehicle='car-1',vehicleRole='driver',position=p)
        return car

    def phase(self):
        return (self.law.public(self.actor,self.now) or {}).get('phase')

    def request(self,action,**kw):
        return self.w.request('driver',dict(action=action,life=self.actor['life'],
                              lease=self.actor['lease'],revision=self.w.revision,**kw))

    def advance(self,n,traffic=False,until=''):
        w=self.w
        for _ in range(n):
            self.now+=.05
            for actor in w.players.values():actor['seen']=self.now
            if traffic:
                w.village._step(self.now,.05,w.players,w.blocked,ray_box,w.solid_rows,w.body_box,SPAWN)
                w.traffic.tick(w,self.now)
            else:self.law.tick(self.now,.05,set())
            if self.phase()==until:break

    def recall_injured_officer(self):
        a=self.w.players['witness']
        a['position']=self.position(6.)
        self.c['speed']=0.
        self.law.report(a,'Körperverletzung',self.now)
        self.advance(1)
        n=self.law.cases[id(a)].officer
        self.assertIsNotNone(n)
        self.w.village.damage_npc(n,'witness',100,self.now)
        self.advance(1)
        self.law.forget(a,self.now)
        self.advance(1)
        self.assertFalse(n['patrolOfficer'])
        self.assertEqual(n['driverCar'],self.c['id'])
        return n

    def test_treated_officer_keeps_player_and_npc_traffic_running(self):
        w=self.w
        car=w.traffic.cars['police-station-1']
        car.update(position=[0.,.085,106.],yaw=0.,speed=0.,parked=True)
        self.actor['position']=[-2.2,0.,106.]
        self.request('vehicle_enter',id=car['id'])
        self.assertEqual(self.actor['vehicleRole'],'driver')
        n=self.recall_injured_officer()
        w.medical.restore_patient(n,n['home'][:],self.now)
        n['medicalPath']=[n['home'][:]]
        start=car['position'][:]
        others={k:c['position'][:] for k,c in w.traffic.cars.items() if c['npc'] and not c.get('patrol')}
        for seq in range(1,11):
            self.request('drive_input',vehicleId=car['id'],driveSeq=seq,drive=[1,0],handbrake=False)
            self.advance(3,True)
        self.assertFalse(n.get('medicalState'))
        self.assertGreater(math.dist(start,car['position']),1.)
        self.assertTrue(any(math.dist(p,w.traffic.cars[k]['position'])>1. for k,p in others.items()))

    def test_recalled_officer_respawn_and_second_dispatch(self):
        n=self.recall_injured_officer()
        n.update(medicalState=None,respawn=self.now)
        self.advance(2,True)
        self.assertEqual(n['hp'],100)
        self.assertEqual(n['roamTurns'],0)
        a=self.w.players['witness']
        self.c['speed']=0.
        self.law.report(a,'Körperverletzung',self.now)
        self.advance(1)
        case=self.law.cases[id(a)]
        self.assertIs(case.patrol,self.c)
        self.assertIsNotNone(case.officer)
        self.assertIn(n,self.w.village.npcs)
        slots=[r['slot'] for r in self.w.village.snapshot()]
        self.assertEqual(len(slots),len(set(slots)))

    def test_partial_roam_state_preserves_due_turn(self):
        v=self.w.village
        n=v.add_driver(self.w.traffic.cars['car-1'],[0.,0.,106.],.4,self.now)
        self.actor['position']=[3.,0.,106.]
        for k in ('roamYaw','roamTurnAt','roamTurns'):n.pop(k)
        v.roam_driver(n,self.now,.05,self.w.players,lambda p:False)
        self.assertAlmostEqual(n['roamYaw'],.4)
        self.assertEqual(n['roamTurnAt'],self.now+5.)
        n.pop('roamTurns')
        v.roam_driver(n,self.now+5.,.05,self.w.players,lambda p:False)
        self.assertEqual(n['roamTurns'],1)
        self.assertGreater(n['roamTurnAt'],self.now+5.)

    def test_measurement_control_and_warning_only_for_driver(self):
        car=self.drive()
        self.advance(5)
        self.assertIsNone(self.phase(),'a short speed spike')
        car['speed']=54/3.6
        self.advance(24)
        self.assertIsNone(self.phase())
        car['speed']=20.
        self.advance(24)
        state=self.request('observe')['policeCase']
        self.assertEqual((state['phase'],state['speed'],state['limit']),('stop',72,50))
        self.assertIsNone(self.law.public(self.w.players['witness'],self.now))
        patrol=next(r for r in self.w.traffic.snapshot(self.w.players,self.now) if r['id']==self.c['id'])
        self.assertTrue(patrol['siren'] and patrol['blueLight'])
        car['speed']=0.
        self.advance(220,True,'checking')
        self.assertEqual(self.phase(),'checking')
        self.assertLess(math.dist(self.c['position'],car['position']),18.)
        car['speed']=2.
        self.advance(1)
        self.assertEqual(self.phase(),'stop')
        car['speed']=0.
        self.advance(130,True,'released')
        self.assertEqual(self.phase(),'released')
        self.assertFalse(self.c['blueLight'] or self.c['siren'])
        self.assertEqual(self.actor['vehicle'],'car-1')
        self.advance(65)
        self.assertIsNone(self.phase())

    def test_station_custody_and_release(self):
        car=self.drive(9)
        self.law.report(self.actor,'Körperverletzung',self.now)
        self.advance(15,True)
        self.assertEqual(self.phase(),'wanted','no arrest at speed')
        car['speed']=0.
        self.advance(280,True,'arrest')
        self.assertEqual(self.phase(),'arrest')
        self.assertTrue(any(n.get('patrolOfficer') for n in self.w.village.npcs))
        self.assertIsNone(self.actor['vehicle'])
        self.assertIsNone(car['owner'])
        with self.assertRaisesRegex(CaptureError,'Polizeigewahrsam'):self.request('pulse')
        before=self.actor['position'][:]
        self.assertTrue(self.request('update',position=[0,0,0])['corrected'])
        self.assertEqual(before,self.actor['position'])
        self.assertTrue(self.request('walk_sync')['resync'])
        stages=[]
        origin=self.c['position'][:]
        previous=self.actor['position'][:]
        for _ in range(1600):
            self.advance(1,True)
            status=self.law.public(self.actor,self.now)
            stage=status['stage']
            self.assertLess(math.dist(previous,self.actor['position']),2.8,'no teleport to the station')
            previous=self.actor['position'][:]
            if stage not in stages:
                stages.append(stage)
                if stage=='boarding':
                    self.assertLess(math.dist(previous,origin),.12)
                    self.assertEqual(self.actor['vehicleRole'],'passenger')
                    self.assertEqual(self.c['passenger'],'driver')
                    self.assertIn(self.c['custodySide'],(-1,1))
                    with self.assertRaisesRegex(CaptureError,'Polizeigewahrsam'):self.request('vehicle_exit')
                if stage=='drive':
                    packet=self.request('observe')
                    seat=next(c for c in packet['vehicles'] if c['id']==self.c['id'])
                    self.assertEqual(seat['passengerSlot'],self.actor['slot'])
                    self.assertTrue(seat['escortAvatar'])
                    self.assertNotIn('remaining',status)
                if stage=='intake':
                    self.assertIsNone(self.actor['vehicle'])
                    self.assertNotIn('passenger',self.c)
                    self.assertGreater(math.dist(origin,self.c['position']),40)
                    self.assertTrue(any(n.get('patrolOfficer') for n in self.w.village.npcs))
            if stage=='drive':
                self.assertEqual(previous,self.c['position'])
            if stage=='cell':break
        self.assertEqual(stages,['escort','boarding','drive','arrival','intake','booking','cell'])
        self.assertLess(math.dist(previous,cell_route(self.w.police_station,0)[-1]),.2)
        self.assertEqual(self.w.cell_locks,1)
        self.assertFalse(self.w.blocked(self.actor['position']))
        self.assertEqual(status['remaining'],12)
        self.advance(200,True)
        self.assertEqual(self.phase(),'arrest')
        self.advance(45,True,'released')
        self.assertEqual(self.w.cell_locks,0)
        self.assertEqual(self.phase(),'released')
        self.assertFalse(self.actor.get('detained'))
        self.assertNotIn('patrolTarget',self.c)
        self.assertIsNone(self.actor['weapon'])

    def test_speeding_npc_brakes_then_continues(self):
        car=self.w.traffic.cars['car-2']
        car['speed']=18.
        self.advance(26)
        self.assertTrue(car.get('trafficStop'))
        car['speed']=0.
        self.advance(340,True)
        self.assertFalse(car.get('trafficStop'))
        self.assertGreater(car['speed'],0.)

    def test_hostile_visitor_arrest_and_removal(self):
        event=self.w.village.event
        self.assertTrue(event.start(self.position(8),self.now))
        actor=event.actor
        self.law.report(actor,'Körperverletzung',self.now)
        for _ in range(160):
            self.advance(1)
            self.w.traffic.tick(self.w,self.now)
            if actor.get('detained'):break
        self.assertTrue(actor.get('detained'))
        # A visitor is transported too. Leave the first cell to a bystander.
        self.w.players['witness']['position']=cell_route(self.w.police_station,0)[-1]
        stages=[]
        for _ in range(1650):
            self.advance(1)
            self.w.traffic.tick(self.w,self.now)
            if event.actor is None:break
            stage=self.law.public(actor,self.now)['stage']
            if stage not in stages:stages.append(stage)
            if stage=='drive':
                self.assertNotIn(actor,self.w.village.npcs)
                self.assertEqual(self.c['custodySlot'],actor['slot'])
            if stage=='cell':
                self.assertIn(actor,self.w.village.npcs)
                self.assertEqual(self.w.cell_locks,2)
        self.assertEqual(stages,['escort','boarding','drive','arrival','intake','booking','cell'])
        self.assertEqual(self.w.cell_locks,0)
        self.assertIsNone(event.actor)
        self.assertNotIn(actor,self.w.village.npcs)

    def test_abort_transport_without_ghosts_or_teleport(self):
        self.actor['position']=self.position(7.)
        self.law.report(self.actor,'Körperverletzung',self.now)
        for _ in range(450):
            self.advance(1)
            self.w.traffic.tick(self.w,self.now)
            if self.c.get('custodySide'):break
        self.assertEqual(self.actor['vehicle'],self.c['id'])
        self.c['hp']=0
        self.advance(1)
        self.assertFalse(self.actor.get('detained'))
        self.assertFalse(self.actor.get('vehicle'))
        self.assertLess(math.dist(self.actor['position'],self.c['position']),4)
        self.assertFalse(self.w.blocked(self.actor['position']))
        for k in ('patrolPartner','passenger','custodySide','patrolTarget'):
            self.assertNotIn(k,self.c)

    def test_lost_target_and_occupied_patrol(self):
        self.c.update(npc=False,owner='witness',blueLight=True)
        self.law.report(self.actor,'Körperverletzung',self.now)
        self.advance(1)
        self.assertNotIn('patrolTarget',self.c)
        self.assertTrue(self.law.patrols[1]['siren'])
        self.w.disconnect('driver')
        self.advance(1)
        self.assertFalse(self.law.cases)
        self.assertTrue(self.c['blueLight'])
        self.assertFalse(self.law.patrols[1]['siren'])
