"""Integration with the fixed-step village, patrol fleet and authoritative requests."""
import math
import tempfile
import unittest

from free_world import FreeWorld, SPAWN, ray_box
from free_traffic import local_point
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

    def test_simultaneous_reports_take_priority_over_assisting(self):
        first,second=self.law.patrols
        second.update(position=self.position(30.),yaw=first['yaw'])
        other=self.w.players['witness']
        for player,offset in ((self.actor,9.),(other,21.)):
            player['position']=self.position(offset)
            for car in self.law.patrols:self.assertTrue(self.law.visible(car,player))
            self.law.report(player,'Tötungsdelikt',self.now)
        self.advance(13)
        for player,car in ((self.actor,first),(other,second)):
            self.assertEqual(self.law.public(player,self.now)['patrolCount'],1)
            self.assertIs(self.law.cases[id(player)].patrol,car)
            self.assertEqual(car['patrolTarget'],player['position'])

    def test_speed_check_is_single_until_an_offence_and_loss_of_lead_is_local(self):
        first,second=self.law.patrols
        second.update(position=self.position(-10.),yaw=first['yaw'])
        car=self.drive(20.)
        self.advance(32)
        self.assertEqual(self.phase(),'stop')
        self.assertTrue(first['blueLight'])
        self.assertFalse(second['blueLight'])
        self.law.report(self.actor,'Körperverletzung',self.now)
        self.advance(15)
        self.assertEqual(self.law.public(self.actor,self.now)['patrolCount'],2)
        first['hp']=0
        self.advance(15)
        self.assertEqual(self.law.public(self.actor,self.now)['patrolCount'],1)
        self.assertIs(self.law.cases[id(self.actor)].patrol,second)
        self.assertTrue(second['siren'])
        self.assertEqual(second['patrolTarget'],car['position'])
        self.assertNotIn('patrolTarget',first)

    def test_dismounted_crew_runs_after_wreck_and_hands_over_to_live_patrol(self):
        lead,backup=self.law.patrols
        lead['speed']=0.
        self.actor.update(position=self.position(12.),stance='sprint')
        self.law.report(self.actor,'Körperverletzung',self.now)
        self.advance(1)
        case=self.law.cases[id(self.actor)]
        crew=case.officer,case.cover
        start=[math.dist(n['position'],self.actor['position']) for n in crew]
        self.w.traffic.hurt(lead,0,100,self.now)
        self.advance(20)
        self.assertIs(case.patrol,backup)
        self.assertFalse(lead.get('patrolTarget') or lead['blueLight'] or lead['siren'])
        for n,gap in zip(crew,start):
            self.assertTrue(n['patrolOfficer'] and n['moving'])
            self.assertLess(math.dist(n['position'],self.actor['position']),gap-3.)
        self.advance(80,until='arrest')
        self.assertTrue(self.actor.get('detained'))
        self.assertIn(case.guard,crew)
        self.assertEqual(self.law.public(self.actor,self.now)['stage'],'pickup')
        self.assertFalse(lead.get('passenger') or lead.get('custodySide'))
        backup.update(position=self.position(19.),speed=0.,yaw=lead['yaw'])
        for _ in range(250):
            self.advance(1)
            if self.actor.get('vehicle'):break
        self.assertEqual(self.actor.get('vehicle'),backup['id'])
        self.assertEqual(backup['passenger'],'driver')
        self.assertFalse(case.foot or case.guard)
        self.assertTrue(self.actor['detained'])

    def test_foot_sightings_search_and_escape_without_a_working_car(self):
        self.law.patrols[1]['hp']=0
        self.actor['position']=self.position(11.)
        self.law.report(self.actor,'Körperverletzung',self.now)
        self.advance(1)
        case=self.law.cases[id(self.actor)]
        case.backup_at=math.inf
        self.w.traffic.hurt(self.c,0,100,self.now)
        self.actor['position']=self.position(28.)
        self.advance(48)
        self.assertFalse(case.units or case.searching)
        self.assertEqual(case.last_known,self.actor['position'])
        self.actor['position']=[100.,0.,-100.]
        self.advance(50)
        self.assertTrue(case.searching)
        self.assertEqual(case.last_known,self.position(28.))
        self.assertFalse(self.actor.get('detained'))
        self.now=case.expires
        self.advance(2)
        self.assertTrue(self.law.public(self.actor,self.now)['escaped'])
        self.assertFalse(case.foot)

    def test_explosion_before_law_tick_reuses_both_seats_and_no_repair_clone(self):
        self.drive(16.)
        self.law.report(self.actor,'Tötungsdelikt',self.now)
        self.advance(1)
        c=self.c
        key=c['id']
        self.w.traffic.explode(self.w,c,self.now)
        self.advance(20,traffic=True)
        case=self.law.cases[id(self.actor)]
        expected={self.law.officers[key]['slot'],self.law.drivers[key]['slot']}
        self.assertEqual({f.officer['slot'] for f in case.foot},expected)
        self.assertFalse(self.actor.get('detained'))
        walking=[n['slot'] for n in self.w.village.npcs if n.get('patrolUnit')==key or n.get('driverCar')==key]
        self.assertCountEqual(walking,expected)
        service=self.w.traffic.service
        self.assertTrue(service.ready(c,self.now+25.))
        c.update(serviceState='repairing',serviceUntil=self.now)
        service.repair_tick(self.w,c,self.now)
        service.departures[key]=dict(search=None,path=[],goal=(c['route'],c['d'],self.position(45.),c['yaw']),blocked=0)
        service.depart(self.w,c,.05,self.w.traffic.static(self.w))
        self.assertTrue(c['npc'])
        row=next(o for o in self.w.traffic.snapshot(self.w.players) if o['id']==key)
        self.assertNotIn(row.get('patrolDriverSlot'),expected)
        self.assertNotIn(c,self.law.available())

    def test_blast_waits_for_landing_and_both_officers_get_around_wreck(self):
        self.drive(16.)
        self.law.report(self.actor,'Tötungsdelikt',self.now)
        self.advance(1)
        case=self.law.cases[id(self.actor)]
        c=self.c
        self.w.traffic.release('driver',self.actor,self.now)
        self.actor['position']=local_point(c['position'],c['yaw'],-18.,0.)
        point=local_point(c['position'],c['yaw'],-1.,0.)
        self.w.traffic.blast_car(c,point,[math.cos(c['yaw']),0.,-math.sin(c['yaw'])],130,1.,self.now)
        self.advance(1,traffic=True)
        self.assertTrue(c.get('contactVelocity'))
        self.assertFalse(case.foot)
        for _ in range(90):
            self.advance(1,traffic=True)
            if case.foot:break
        self.assertFalse(c.get('airborne') or c.get('contactVelocity'))
        self.assertEqual(len(case.foot),2)
        before={f.officer['slot']:math.dist(f.officer['position'],self.actor['position']) for f in case.foot}
        self.advance(90,traffic=True)
        self.assertEqual(len(case.foot),2)
        for f in case.foot:
            gap=math.dist(f.officer['position'],self.actor['position'])
            self.assertLess(gap,before[f.officer['slot']]-4.)

    def test_guard_lost_after_safe_exit_and_no_unbounded_pickup(self):
        car=self.drive(16.)
        self.law.report(self.actor,'Tötungsdelikt',self.now)
        self.advance(1)
        self.w.traffic.hurt(self.c,0,100,self.now)
        self.advance(1)
        case=self.law.cases[id(self.actor)]
        guard,other=(f.officer for f in case.foot)
        guard['position']=local_point(car['position'],car['yaw'],2.,0.)
        self.advance(12)
        self.assertFalse(case.guard or self.actor.get('detained'))
        car['speed']=0.
        self.advance(14)
        self.assertIs(case.guard,guard)
        self.assertFalse(self.actor.get('vehicle'))
        self.w.village.damage_npc(guard,None,100,self.now)
        self.advance(1)
        self.assertFalse(case.guard or self.actor.get('detained'))
        self.assertEqual([f.officer for f in case.foot],[other])
        other['position']=self.actor['position'][:]
        self.advance(12)
        self.assertIs(case.guard,other)
        self.now=case.pickup_until
        self.advance(1)
        self.assertFalse(self.actor.get('detained'))
        self.assertEqual(self.phase(),'released')

    def test_no_transport_available_does_not_leave_player_locked(self):
        self.law.patrols[1]['hp']=0
        for team in self.law.reserve.teams:team.car['hp']=0
        self.actor['position']=self.position(8.)
        self.law.report(self.actor,'Körperverletzung',self.now)
        self.advance(1)
        self.w.traffic.hurt(self.c,0,100,self.now)
        self.advance(90,until='arrest')
        self.assertTrue(self.actor.get('detained'))
        self.advance(100,until='released')
        self.assertEqual(self.phase(),'released')
        self.assertFalse(self.actor.get('detained') or self.actor.get('vehicle'))

    def test_two_dismounted_crews_do_not_pool_contact_time_or_double_book(self):
        first,second=self.law.patrols
        second.update(position=self.position(21.),yaw=first['yaw'])
        self.actor['position']=self.position(10.)
        self.law.report(self.actor,'Körperverletzung',self.now)
        self.advance(1)
        case=self.law.cases[id(self.actor)]
        self.assertEqual(len(case.units),2)
        crew={n['slot'] for u in case.units for n in (u.officer,u.cover)}
        self.assertEqual(len(crew),4)
        # Both reach the same suspect from opposite directions on one tick.
        for unit,offset in zip(case.units,(9.,11.)):
            unit.officer['position']=self.position(offset)
        self.advance(8)
        self.assertEqual(self.phase(),'wanted')
        self.advance(2)
        self.assertEqual(self.phase(),'arrest')
        self.assertEqual(len(case.units),1)
        self.assertIs(case.patrol,first)
        self.assertFalse(second['blueLight'] or second['siren'])
        self.assertIn(second['id'],self.law.returning)
        self.assertNotIn('patrolCount',self.law.public(self.actor,self.now))
        self.w.disconnect('driver')
        self.advance(180)
        self.assertEqual(self.w.cell_locks,0)
        self.assertFalse(self.law.returning)
        self.assertFalse(crew.intersection(n['slot'] for n in self.w.village.npcs))
        for car in (first,second):self.assertIn(car,self.law.available())

    def test_two_patrols_cannot_replenish_officers_while_patients_wait(self):
        v=self.w.village
        initial={n['slot'] for n in v.npcs}
        pairs=list(zip(self.w.players.values(),self.law.patrols))
        self.assertEqual(len(pairs),2)
        for actor,car in pairs:
            route=self.w.traffic.routes[car['route']]
            x,z,_=route.sample(car['d']+6.)
            actor['position']=[x,0.,z]
            self.law.report(actor,'Körperverletzung',self.now)
        self.advance(1)
        crew=set()
        for actor,car in pairs:
            case=self.law.cases[id(actor)]
            self.assertIs(case.patrol,car)
            self.assertIsNotNone(case.officer)
            self.assertIsNotNone(case.cover)
            self.assertIsNot(case.cover,case.officer)
            crew.update([case.officer['slot'],case.cover['slot']])
        self.assertEqual(len(crew),4)
        self.assertTrue(crew.isdisjoint(initial))
        # A new report outlasts the one-second exit delay. The original
        # bug allocated a new fallback slot on each pass through this loop.
        for _ in range(6):
            for key,actor in self.w.players.items():
                case=self.law.cases.get(id(actor))
                if case and case.officer:
                    self.assertTrue(v.damage_npc(case.officer,key,100,self.now))
                self.law.report(actor,'Körperverletzung',self.now)
            self.advance(24)
        self.assertCountEqual([n['slot'] for n in v.npcs],initial|crew)
        self.assertCountEqual([n['slot'] for n in v.corpses(self.now) if n['staffRole']=='police'],crew)
        self.assertFalse(any(n.get('patrolOfficer') for n in v.npcs))
        self.assertFalse(any(c.get('patrolPartner') for c in self.law.patrols))
        self.assertTrue(all(n.get('medicalState') for n in v.npcs if n['slot'] in crew))

    def _single_officer_response(self,down):
        w,c,a=self.w,self.c,self.actor
        def snapshot():
            return next(car for car in w.traffic.snapshot(w.players,self.now) if car['id']==c['id'])

        a.update(position=self.position(8.),weapon='pistol',shield=0.)
        self.law.report(a,'Körperverletzung',self.now)
        self.advance(1)
        case=self.law.cases[id(a)]
        origin=c['position'][:]
        officer,driver=case.officer,case.cover
        self.assertIsNotNone(driver)
        self.assertGreater(math.dist(officer['position'],driver['position']),2.)
        for n in (officer,driver):
            self.assertIn(n,w.village.npcs)
            self.assertEqual(n['weapon'],'pistol')
        empty=snapshot()
        self.assertTrue(empty['blueLight'])
        self.assertFalse(empty['npc'] or empty['avatar'] or empty['passengerAvatar'])
        self.assertFalse(w.traffic.hit_driver(w,c,100,self.now))
        self.assertEqual(c.get('driverHp',100),100)
        victim=getattr(case,down)
        survivor=driver if victim is officer else officer
        gap=math.dist(survivor['position'],a['position'])
        # Use the actual trigger, not a direct HP edit. This also runs
        # hit detection, crime reporting and civilian gunfire evasion.
        delta=[v-p for v,p in zip(victim['position'],a['position'])]
        length=math.hypot(*delta)
        shot=self.request('pulse',weapon='pistol',direction=[d/length for d in delta],fast=True)['shot']
        self.assertEqual(shot['npcHit']['slot'],victim['slot'])
        self.assertTrue(shot['npcHit']['defeated'])
        self.assertNotIn('gunfire',survivor)
        self.advance(20,True)
        self.assertNotEqual(survivor['activity'],'flee')
        self.assertIsNone(survivor['target'])
        self.assertIs(case.patrol,c)
        self.assertIs(case.officer,survivor)
        self.assertIsNone(case.cover)
        self.assertEqual(self.phase(),'wanted')
        self.assertGreaterEqual(case.stars,4)
        self.assertLess(math.dist(origin,c['position']),.05)
        self.assertLess(math.dist(survivor['position'],a['position']),gap)
        self.assertNotIn(c,self.law.available())
        self.assertTrue(victim.get('medicalState'))
        self.assertFalse(victim['patrolOfficer'])
        # The same survivor escorts, drives and books. No ghost escort
        # may be created in the passenger seat to replace the casualty.
        stages=[]
        for _ in range(1100):
            self.advance(1,True)
            status=self.law.public(a,self.now)
            stage=status.get('stage') or status['phase']
            if stage in stages:continue
            stages.append(stage)
            if stage=='drive':
                seated=snapshot()
                self.assertEqual(seated['avatar'],survivor['avatar'])
                self.assertEqual(seated['passengerSlot'],a['slot'])
                self.assertFalse(seated.get('escortAvatar'))
                self.assertNotIn(survivor,w.village.npcs)
            if stage=='intake':
                self.assertIs(case.officer,survivor)
                self.assertFalse(snapshot()['avatar'])
            if stage=='cell':
                self.assertTrue(w.cell_locks)
                break
        self.assertEqual(stages,['wanted','escort','boarding','drive','arrival','intake','booking','cell'])

    def test_driver_continues_after_partner_is_shot(self):
        self._single_officer_response('officer')

    def test_partner_continues_after_driver_is_shot(self):
        self._single_officer_response('cover')

    def test_aborted_dispatches_preserve_injuries_and_identity(self):
        v=self.w.village
        original=None
        for i in range(5):
            key=('driver','witness')[i%2]
            actor=self.w.players[key]
            actor['position']=self.position(6.+i)
            self.law.report(actor,'Körperverletzung',self.now)
            self.advance(1)
            case=self.law.cases[id(actor)]
            self.assertIs(case.patrol,self.c)
            n=case.officer
            self.assertIsNotNone(n)
            if original is None:
                original=n
                identity=(n['slot'],n['life'])
            self.assertIs(n,original)
            self.assertEqual((n['slot'],n['life']),identity)
            self.assertEqual(n['hp'],100-i*12)
            self.assertEqual(sum(r['slot']==n['slot'] for r in v.snapshot()),1)
            self.assertFalse(v.damage_npc(n,key,12,self.now))
            if i==0:
                # Abort the first arrest during boarding, the rest on foot.
                # Only one representation of the officer may be visible.
                for _ in range(260):
                    self.advance(1)
                    if self.c.get('custodySide'):break
                self.assertEqual(actor.get('vehicle'),self.c['id'])
                self.assertIs(case.transport.seat_officer,n)
                self.assertNotIn(n['slot'],{r['slot'] for r in v.snapshot()})
            self.law.forget(actor,self.now)
            self.advance(12)
            self.assertNotIn(self.c['id'],self.law.returning)
            self.assertFalse(self.c.get('patrolTarget'))
            self.assertFalse(self.c.get('custodySide') or self.c.get('passenger'))
            self.assertNotIn(n['slot'],{r['slot'] for r in v.snapshot()})

    def test_short_traffic_pauses_keep_the_same_officer_in_the_passenger_seat(self):
        def passenger_slot():
            cars=self.w.traffic.snapshot(self.w.players,self.now)
            return next(c['passengerSlot'] for c in cars if c['id']==self.c['id'])
        car=self.drive(8.)
        self.law.report(self.actor,'Körperverletzung',self.now)
        case=self.law.cases[id(self.actor)]
        for i in range(6):
            car['speed']=3.
            self.advance(1)
            if not i:
                slot=passenger_slot()
                self.assertIsNotNone(slot)
            car['speed']=0.
            self.advance(8)
            self.assertIsNone(case.officer)
            self.assertEqual(passenger_slot(),slot)
            self.assertNotIn(slot,{n['slot'] for n in self.w.village.snapshot()})
        self.advance(16)
        self.assertIsNone(passenger_slot())
        self.assertEqual(case.officer['slot'],slot)
        self.assertEqual(sum(n['slot']==slot for n in self.w.village.snapshot()),1)
        # The driver pulls away before contact and stops again nearby.
        original=case.officer
        car['speed']=3.
        car['position']=self.actor['position']=self.position(12.)
        self.advance(30)
        self.assertIsNone(case.officer)
        self.assertEqual(passenger_slot(),slot)
        car['speed']=0.
        self.advance(19)
        self.assertIs(case.officer,original)
        self.assertIsNone(passenger_slot())
        self.assertEqual(sum(n['slot']==slot for n in self.w.village.snapshot()),1)

    def test_officer_becomes_available_only_after_finishing_medical_return(self):
        n=self.recall_injured_officer()
        self.law.patrols[1]['owner']='witness'
        self.actor['position']=self.position(7.)
        slot,life=n['slot'],n['life']
        self.w.medical.restore_patient(n,n['home'][:],self.now)
        self.assertEqual(n['medicalState'],'returning')
        self.law.report(self.actor,'Körperverletzung',self.now)
        self.advance(24)
        self.assertFalse(any(r.get('patrolOfficer') for r in self.w.village.npcs))
        self.assertFalse(self.c.get('patrolPartner'))
        self.law.forget(self.actor,self.now)
        n['medicalPath']=[n['home'][:]]
        self.advance(2,True)
        self.assertFalse(n.get('medicalState'))
        self.c['speed']=0.
        self.law.report(self.actor,'Körperverletzung',self.now)
        self.advance(1)
        self.assertIs(self.law.cases[id(self.actor)].officer,n)
        self.assertEqual((n['slot'],n['life'],n['hp']),(slot,life+1,100))
        self.assertEqual(sum(r['slot']==slot for r in self.w.village.snapshot()),1)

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
        self.assertIs(case.officer,n)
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
        self.assertFalse(any(n.get('patrolOfficer') for n in self.w.village.npcs))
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
        # The two patrols now cover different districts. Put the measured
        # civilian on the active patrol's lane, not at an unrelated spawn.
        d=self.c['d']+15.
        x,z,yaw=self.route.sample(d)
        car.update(route=self.c['route'],d=d,position=[x,.085,z],yaw=yaw,speed=18.)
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

    def test_wanted_levels_are_private_and_group_simultaneous_reports(self):
        a=self.actor
        def state():return self.law.public(a,self.now)
        self.drive()
        self.advance(24)
        self.assertEqual(self.request('observe')['policeCase']['stars'],1)
        for reason,expected in [('Gefährlicher Unfall',2),('Körperverletzung',3),
                                ('Tötungsdelikt',4),('Körperverletzung',4)]:
            self.law.report(a,reason,self.now)
            self.assertEqual(state()['stars'],expected)
        self.assertEqual(state()['reason'],'Tötungsdelikt')
        self.assertNotIn('speed',state())
        self.now+=4.
        for _ in range(10):self.law.report(a,'Körperverletzung',self.now)
        self.assertEqual(state()['stars'],5)
        self.assertIsNone(self.law.public(self.w.players['witness'],self.now))
        a['life']+=1
        self.assertIsNone(state())
        self.law.report(a,'Gefährlicher Unfall',self.now)
        self.assertEqual(state()['stars'],2)

    def test_search_uses_last_sighting_and_loses_one_star_at_a_time(self):
        a=self.actor
        car=self.drive(25.)
        self.law.report(a,'Körperverletzung',self.now)
        self.advance(3)
        case=self.law.cases[id(a)]
        patrol=case.patrol
        last=car['position'][:]
        def state():return self.law.public(a,self.now)
        def move(p):
            car['position']=p
            a['position']=p[:]
        # No movement of the car here. Drive the real tracking logic while
        # crossing the patrol's visibility limit, then reacquire the suspect.
        move([last[0]+100,0.,last[2]])
        self.advance(60)
        self.assertTrue(state()['searching'])
        self.assertEqual(patrol['patrolTarget'],last)
        self.assertFalse(patrol['siren'])
        self.assertEqual(state()['stars'],3)
        self.assertIn(state()['remaining'],(44,45))
        self.now+=15.
        self.advance(1)
        self.assertEqual(state()['stars'],2)
        move(last)
        self.advance(15)
        self.assertFalse(state().get('searching'))
        self.assertTrue(patrol['siren'])
        self.assertEqual(state()['stars'],2)
        # Staying in sight keeps the chase alive beyond the previous deadline.
        self.now+=29.
        self.advance(1)
        self.assertEqual(state()['phase'],'wanted')
        move([last[0]+100,0.,last[2]])
        self.now+=18.
        self.advance(1)
        self.assertEqual(state()['stars'],1)
        self.now+=15.
        self.advance(1)
        self.assertEqual(state()['phase'],'released')
        self.assertTrue(state()['escaped'])
        self.assertEqual(state()['stars'],0)
        self.assertNotIn('patrolTarget',patrol)
        self.assertFalse(patrol['siren'] or patrol['blueLight'])
        self.advance(62)
        self.assertIsNone(state())

    def test_wanted_without_available_patrol_expires(self):
        for p in self.law.patrols:p['owner']='witness'
        self.law.report(self.actor,'Gefährlicher Unfall',self.now)
        self.advance(46)
        state=self.request('observe')['policeCase']
        self.assertTrue(state['searching'])
        self.assertEqual(state['stars'],2)
        self.assertLessEqual(state['remaining'],30)
        self.now+=31.
        self.advance(1)
        self.assertEqual(self.phase(),'released')
        self.law.report(self.actor,'Körperverletzung',self.now)
        self.assertEqual(self.law.public(self.actor,self.now)['stars'],3)

    def sample(self, ticks):
        self.advance(ticks)
        return self.law.public(self.actor, self.now)

    def assert_wanted_units(self, status, count):
        self.assertEqual(status['phase'], 'wanted')
        self.assertEqual(status['stars'], 3)
        self.assertEqual(status['patrolCount'], count)

    def start_search(self):
        self.w.village.event.next_at = math.inf
        first = self.law.patrols[1]
        x, z, _ = self.w.traffic.routes[first['route']].sample(first['d']+24.)
        self.actor['position'] = [x, 0., z]
        self.law.report(self.actor, 'Körperverletzung', self.now)
        self.advance(2)
        self.assertTrue(first['blueLight'])
        self.assertFalse(self.c['blueLight'])
        # Clear road, just beyond the second patrol's sight range.
        self.actor['position'] = self.position(68.)
        self.assertGreater(math.dist(self.c['position'], self.actor['position']), 65.)
        self.assertTrue(self.law.visible(self.c, self.actor))
        self.assertTrue(self.sample(50)['searching'])
        self.assertFalse(self.c['blueLight'])
        return first

    def test_idle_crew_must_actually_see_the_fugitive(self):
        first = self.start_search()
        p = self.actor['position'] = self.position(9.)
        self.assertGreater(math.dist(first['position'], p), 65.)
        # A player-built wall crosses the ray halfway to the nearer patrol.
        x, _, z = [math.floor(a+b) for a, b in zip(self.c['position'], p)]
        self.w.blocks[999] = dict(id=999, cell=[x, 0, z-2], dims=[1, 5, 4], hp=100)
        self.w.revision += 1
        self.assertFalse(self.law.visible(self.c, self.actor))
        hidden = self.sample(24)
        self.assertTrue(hidden['searching'])
        self.assertFalse(self.c['blueLight'])
        del self.w.blocks[999]
        self.w.revision += 1
        self.assertTrue(self.law.visible(self.c, self.actor))
        found = self.sample(20)
        self.assertFalse(found.get('searching'))
        self.assert_wanted_units(hidden, 1)
        self.assert_wanted_units(found, 2)
        self.assertTrue(self.c['blueLight'])
        self.assertTrue(any(n.get('patrolUnit') == self.c['id'] and n.get('patrolOfficer')
                            for n in self.w.village.npcs))

    def test_an_active_pursuit_can_gain_a_second_unit_and_disconnect_frees_both(self):
        car = self.drive(9.)
        car['speed'] = 12.
        self.law.report(self.actor, 'Körperverletzung', self.now)
        first = self.law.patrols[1]
        initial = self.sample(16)
        self.assertTrue(self.c['blueLight'])
        self.assertFalse(first['blueLight'])
        # A second unit enters the same road. The original pursuit never
        # loses sight, so checking only while searching would miss it.
        first.update(position=self.position(-24.), yaw=self.c['yaw'])
        self.assertTrue(self.law.visible(first, car))
        pursuit = self.sample(20)
        self.assertFalse(pursuit.get('searching'))
        for c in self.law.patrols:
            self.assertTrue(c['blueLight'] and c['siren'])
            self.assertEqual(c['patrolTarget'], car['position'])
        self.assert_wanted_units(initial, 1)
        self.assert_wanted_units(pursuit, 2)
        self.w.disconnect('driver')
        for c in self.law.patrols:
            self.assertFalse(c['blueLight'] or c['siren'])
            self.assertNotIn('patrolTarget', c)
            self.assertIn(c, self.law.available())

    def test_shared_last_sighting_and_expiry_release_both_patrols(self):
        self.start_search()
        car = self.drive(9.)
        seen = car['position'][:]
        self.assert_wanted_units(self.sample(20), 2)
        car['position'] = self.actor['position'] = self.position(68.)
        hidden = self.sample(50)
        self.assertTrue(hidden['searching'])
        self.assert_wanted_units(hidden, 2)
        for patrol in self.law.patrols:
            self.assertEqual(patrol['patrolTarget'], seen)
            self.assertFalse(patrol['siren'])
        self.now += hidden['remaining']
        self.assertTrue(self.sample(1)['escaped'])
        for patrol in self.law.patrols:
            self.assertFalse(patrol['blueLight'] or patrol['siren'])
            self.assertNotIn('patrolTarget', patrol)
            self.assertIn(patrol, self.law.available())

    def test_second_sighting_leads_to_one_arrest_one_transport_and_one_cell(self):
        first = self.start_search()
        w, a = self.w, self.actor
        car = self.drive(9.)
        car['speed'] = 12.
        status = self.sample(20)
        self.assertFalse(status.get('searching'))
        self.assert_wanted_units(status, 2)
        for c in self.law.patrols:
            self.assertTrue(c['blueLight'] and c['siren'])
            self.assertEqual(c['patrolTarget'], car['position'])
        self.assertFalse(a.get('detained'))
        car['speed'] = 0.
        stages = []
        for _ in range(1600):
            self.now += .05
            a['seen'] = self.now
            w._tick_count += 1
            w.tick_village(self.now)
            status = self.law.public(a, self.now)
            stage = status.get('stage') or status['phase']
            if stage != 'wanted':
                self.assertNotIn('patrolCount', status)
                self.assertEqual(status['stars'], 0)
                self.assertFalse(first['blueLight'] or first['siren'])
                self.assertNotIn('patrolTarget', first)
                self.assertNotIn('passenger', first)
            if stage in ('boarding', 'drive', 'arrival'):
                self.assertEqual((a['vehicle'], a['vehicleRole']), (self.c['id'], 'passenger'))
                self.assertEqual(self.c['passenger'], 'driver')
            if not stages or stages[-1] != stage:
                stages.append(stage)
            if stage == 'cell':
                break
        self.assertEqual(stages, ['wanted', 'escort', 'boarding', 'drive', 'arrival', 'intake', 'booking', 'cell'])
        self.assertEqual(w.cell_locks, 1)
        self.assertLess(math.dist(a['position'], cell_route(w.police_station, 0)[-1]), .2)
        self.assertIn(first, self.law.available())
        self.assertFalse(any(c.get('passenger') for c in self.law.patrols))
