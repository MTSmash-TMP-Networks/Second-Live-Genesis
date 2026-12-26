"""Both engines use the real traffic, suppression and signal paths."""
import math
import tempfile
import unittest

from free_combat import active_fires
from free_traffic import recovery_at, vehicle_dimensions
from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR
from world_capture import CaptureError


class FireServiceTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now=100.
        self.w=w=FreeWorld(tmp.name,lambda:self.now,wall=lambda:0.)
        self.addCleanup(w.stop_simulation)
        w._simulation_active=True
        self.t=w.traffic
        self.crew=self.t.cars['fire-engine-1']
        self.engine=self.t.cars['fire-engine-2']
        self.parts=self.t.static(w)
        w.enter('a',dict(slot=0,nickname='A',avatar=DEFAULT_AVATAR))
        self.driver=w.players['a']
        self.driver['position']=self.t.safe_exit(w,self.engine,'a')

    def request(self,action,**kw):
        return self.w.request('a',dict(action=action,lease=self.driver['lease'],
                                      life=self.driver['life'],revision=self.w.revision,**kw))

    def advance(self,steps,traffic=False):
        for _ in range(steps):
            self.now+=.05
            if traffic:self.t.tick(self.w,self.now)
            else:self.t.fire_service.tick(self.w,self.now,.05,self.parts)

    def vehicle(self,c):
        return next(v for v in self.t.snapshot(self.w.players,self.now) if v['id']==c['id'])

    def test_driver_input_reservation_and_release(self):
        engine=self.engine
        self.assertEqual(vehicle_dimensions(engine),(2.5,3.15,7.15))
        self.assertTrue(self.vehicle(self.crew)['passengerAvatar'])
        self.assertFalse(self.w.village.event.eligible_car(self.crew))
        with self.assertRaisesRegex(CaptureError,'reserviert'):
            self.request('vehicle_enter',id=self.crew['id'])
        packet=self.request('vehicle_enter',id=engine['id'])
        self.assertEqual(packet['drivePrediction']['state']['assetModel'],'fire-engine')
        for signal in ('siren','blueLight'):
            self.request('vehicle_signal',vehicle=engine['id'],signal=signal,enabled=True)
        def drive(seq,water):
            return self.request('drive_input',vehicleId=engine['id'],driveSeq=seq,
                                drive=[.5,0.],horn=True,water=water)
        self.assertTrue(drive(1,True)['applied'])
        self.advance(8,traffic=True)
        active=self.vehicle(engine)
        self.assertTrue(active['horn'] and active['siren'] and active['blueLight'])
        self.assertIsNotNone(active['waterTarget'])
        self.assertGreater(active['position'][0],engine['home'][0])
        self.assertFalse(drive(1,False)['applied'])
        self.assertIsNotNone(self.vehicle(engine)['waterTarget'])
        with self.assertRaises(CaptureError):drive(2,'yes')
        self.advance(10,traffic=True)
        self.assertIsNone(self.vehicle(engine)['waterTarget'])
        self.assertTrue(drive(3,True)['applied'])
        self.advance(1,traffic=True)
        self.request('vehicle_exit')
        row=self.vehicle(engine)
        self.assertFalse(row['siren'] or row['blueLight'] or row['horn'] or row['waterTarget'])

    def test_player_quenches_actual_hazard_with_no_client_target(self):
        self.request('vehicle_enter',id=self.engine['id'])
        x,_,z=self.engine['position']
        self.w.blast_fires.append((1,self.now-.4,(x+13.,0.,z),True))
        self.assertEqual(len(active_fires(self.w,self.now)),1)
        for seq in (1,2):
            self.request('drive_input',vehicleId=self.engine['id'],driveSeq=seq,
                         drive=[0.,0.],water=True,waterTarget=[200.,12.,-300.])
            self.advance(9 if seq==1 else 8,traffic=True)
            self.assertEqual(self.vehicle(self.engine)['waterTarget'],[x+13.,.42,z])
        self.assertFalse(self.w.blast_fires)
        self.assertFalse(active_fires(self.w,self.now))
        self.assertEqual(self.w.blast_fire_snapshot(self.now),[])

    def test_no_extinguishing_through_walls_or_with_a_short_pulse(self):
        e=self.engine
        self.request('vehicle_enter',id=e['id'])
        self.t.cars.pop(self.crew['id'])
        x,_,z=e['position']
        self.w.blast_fires.append((2,self.now,(x+14.,0.,z),True))
        original=self.parts
        self.parts=[{'bounds':[[x+5.,0.,z-5.],[.2,5.,10.]]}]
        for seq in (1,2,3):
            self.request('drive_input',vehicleId=e['id'],driveSeq=seq,drive=[0.,0.],water=True)
            self.advance(10)
            self.assertAlmostEqual(e['waterTarget'][0],x+5.)
        self.parts=original
        self.advance(4)
        self.request('drive_input',vehicleId=e['id'],driveSeq=4,drive=[0.,0.],water=False)
        self.assertTrue(self.w.blast_fires)
        self.assertIsNone(self.vehicle(e)['waterTarget'])

    def test_crew_reaches_street_fire_and_returns_to_apron(self):
        c=self.crew
        self.w.blast_fires.append((1,self.now,(0.,0.,46.),True))
        stages=[]
        for _ in range(600):
            self.advance(1)
            phase=c['fireDuty']
            if stages and phase==stages[-1]:continue
            stages.append(phase)
            state=self.vehicle(c)
            if phase=='responding':
                self.assertTrue(state['siren'] and state['blueLight'])
            elif phase=='spraying':
                self.assertFalse(state['siren'])
                self.assertTrue(state['blueLight'])
                self.assertGreater(math.dist(c['home'],c['position']),30.)
                self.assertEqual(state['waterTarget'],[0.,.42,46.])
            elif phase=='standby':break
        self.assertEqual(stages,['responding','spraying','returning','standby'])
        self.assertFalse(self.w.blast_fires)
        self.assertFalse(c['blueLight'] or c['siren'])
        self.assertLess(math.dist(c['home'],c['position']),.16)
        self.assertAlmostEqual(c['yaw'],c['homeYaw'])

    def test_vehicle_cooling_preserves_damage_and_wreck_identity(self):
        car=self.t.cars['car-1']
        car.update(position=[5.,.085,self.crew['home'][2]],parked=True,npc=False)
        self.t.hurt(car,0,90,self.now)
        self.advance(55)
        self.assertIsNone(car['fireAt'])
        self.assertEqual(car['hp'],10)
        self.t.hurt(car,0,10,self.now)
        self.assertIsNotNone(car['fireAt'])
        self.t.explode(self.w,car,self.now)
        self.advance(55)
        state=self.vehicle(car)
        self.assertEqual(state['condition'],'exploded')
        self.assertTrue(state['extinguished'])
        self.assertEqual(state['explosionSeq'],1)
        self.assertEqual(state['hp'],0)
        self.assertIsNotNone(recovery_at(car))

    def test_crew_recovery_requires_clear_unseen_bay(self):
        truck=self.crew
        truck.update(hp=0,explodedAt=self.now,npc=False,driverAway=True)
        self.assertIsNone(recovery_at(truck))
        self.advance(1)
        self.now+=41.
        self.advance(1)
        self.assertEqual(truck['hp'],0)
        self.driver['position']=[0.,0.,0.]
        self.advance(1)
        self.assertEqual(truck['hp'],100)
        self.assertEqual(truck['fireDuty'],'standby')
        self.assertTrue(truck['npc'] and truck['parked'])


if __name__=='__main__':unittest.main()
