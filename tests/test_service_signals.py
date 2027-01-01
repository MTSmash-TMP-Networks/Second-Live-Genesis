"""Driver-only emergency equipment follows each service vehicle and its lifetime."""
import tempfile
import unittest

from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR
from world_capture import CaptureError
from world_sync import WorldInterest, WorldSyncChannel, _apply


class ServiceSignalTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now=100.
        self.w=w=FreeWorld(tmp.name,lambda:self.now,wall=lambda:0.)
        self.addCleanup(w.stop_simulation)
        w._simulation_active=True
        for slot,player in enumerate(('medic','mechanic','observer')):
            w.enter(player,dict(slot=slot,nickname=player,avatar=DEFAULT_AVATAR))
        for player,key in (('medic','ambulance'),('mechanic','tow-service')):
            w.players[player]['position']=w.traffic.manual_service(key).position[:]
            result=self.request(player,'vehicle_enter',id=key)
            self.assertEqual((result['vehicle'],result['vehicleRole']),(key,'driver'))

    def request(self,player,action,**kw):
        row=self.w.players[player]
        return self.w.request(player,{'lease':row['lease'],'life':row['life'],'revision':self.w.revision,
                                      'action':action,**kw})

    def switch(self,player,signal,enabled=True,**kw):
        return self.request(player,'vehicle_signal',signal=signal,enabled=enabled,
                            vehicle=kw.pop('vehicle',self.w.players[player]['vehicle']),**kw)

    def assert_lights(self,snapshot,ambulance,amber):
        cars={c['id']:c for c in snapshot['vehicles']}
        for field in ('ambulance','towTruck'):
            vehicle=snapshot[field]
            if vehicle['phase']=='manual':
                rows=(vehicle,cars[vehicle['id']])
            else:
                self.assertNotIn(vehicle['id'],cars)
                rows=(vehicle,)
            for row in rows:
                blue,siren=ambulance if field=='ambulance' else (False,False)
                self.assertIs(row['blueLight'],blue)
                self.assertIs(row['siren'],siren)
                if field=='towTruck':self.assertIs(row['amberLight'],amber)

    def test_independent_lights_and_sirens_survive_observer_delta(self):
        interest=WorldInterest()
        channel=WorldSyncChannel(trail_deltas=True)
        def observe():
            snapshot=self.w.freeze_transport_snapshot(self.request('observer','observe'))
            return channel.encode(interest.filter(snapshot,self.now),channel.sequence,detached=True)
        base=observe()['full']
        self.assert_lights(base,(False,False),False)
        for _ in range(2):  # Retrying the same command must not invert the signal.
            self.assert_lights(self.switch('medic','blueLight'),(True,False),False)
        for _ in range(2):
            self.assert_lights(self.switch('mechanic','amberLight'),(True,False),True)
        self.assert_lights(_apply(base,observe()['delta']),(True,False),True)
        self.switch('medic','siren')
        self.assert_lights(self.w.window_snapshot(),(True,True),True)
        self.switch('medic','blueLight',False)
        self.assert_lights(self.switch('mechanic','amberLight',False),(False,True),False)

    def test_tow_truck_rejects_emergency_equipment_even_with_old_switches(self):
        self.switch('mechanic','amberLight')
        for player,signal in [('mechanic','blueLight'),('mechanic','siren'),('medic','amberLight'),
                              ('mechanic','horn'),('medic','horn')]:
            with self.assertRaises(CaptureError) as error:self.switch(player,signal)
            self.assertEqual(error.exception.status,400)
        self.w.traffic.cars['tow-service'].update(blueLight=True,siren=True)
        self.assert_lights(self.w.window_snapshot(),(False,False),True)

    def test_driver_only_valid_signal_and_current_life(self):
        for player,kw in (('observer',{'vehicle':'ambulance'}),('medic',{'vehicle':'tow-service'}),
                          ('mechanic',{'vehicle':'car-1'}),('medic',{'life':0})):
            with self.assertRaises(CaptureError):self.switch(player,'siren',**kw)
        for signal,value in (('owner',True),([],True),('siren',1),('blueLight','true')):
            with self.assertRaises(CaptureError) as error:self.switch('medic',signal,value)
            self.assertEqual(error.exception.status,400)
        self.w.players['medic']['vehicleRole']='passenger'
        with self.assertRaises(CaptureError):self.switch('medic','blueLight')
        self.assert_lights(self.w.window_snapshot(),(False,False),False)

    def test_exit_disconnect_and_reentry_clear_only_that_vehicle(self):
        self.switch('medic','blueLight')
        self.switch('medic','siren')
        self.switch('mechanic','amberLight')
        self.assert_lights(self.request('medic','vehicle_exit'),(False,False),True)
        self.assert_lights(self.request('medic','vehicle_enter',id='ambulance'),(False,False),True)
        self.request('mechanic','abandon')
        self.assert_lights(self.w.window_snapshot(),(False,False),False)

    def test_fire_and_destruction_override_driver(self):
        self.switch('medic','blueLight')
        self.switch('medic','siren')
        self.switch('mechanic','amberLight')
        car=self.w.traffic.cars['ambulance']
        car['fireAt']=100.
        with self.assertRaises(CaptureError):self.switch('medic','siren')
        self.assert_lights(self.w.window_snapshot(),(False,False),True)
        self.w.traffic.explode(self.w,car,106.)
        self.assert_lights(self.w.window_snapshot(),(False,False),True)
        self.assertIsNone(self.w.players['medic']['vehicle'])

    def drive(self,player,seq,**kw):
        return self.request(player,'drive_input',vehicleId=self.w.players[player]['vehicle'],
                            driveSeq=seq,drive=[.5,-.4],**kw)

    def test_horns_remain_independent_of_signals_and_expire_on_input_loss(self):
        self.switch('medic','siren')
        self.switch('mechanic','amberLight')
        channel=WorldSyncChannel(trail_deltas=True)
        interest=WorldInterest()
        def observe():
            snap=self.w.freeze_transport_snapshot(self.request('observer','observe'))
            return channel.encode(interest.filter(snap,self.now),channel.sequence,detached=True)
        def check(snap,a,b):
            self.assert_lights(snap,(False,True),True)
            cars={r['id']:r for r in snap['vehicles']}
            for key,expected in [('ambulance',a),('towTruck',b)]:
                self.assertIs(snap[key]['horn'],expected)
                self.assertIs(cars[snap[key]['id']]['horn'],expected)
        snap=observe()['full']
        check(snap,False,False)
        for driver in ('medic','mechanic'):
            self.assertTrue(self.drive(driver,1,horn=True)['applied'])
        snap=_apply(snap,observe()['delta'])
        check(snap,True,True)
        self.now+=.25
        self.drive('medic',2,horn=True)
        self.drive('medic',3,horn=False)
        self.assertFalse(self.drive('medic',2,horn=True)['applied'])
        check(self.w.window_snapshot(),False,True)
        self.now+=.56
        check(_apply(snap,observe()['delta']),False,False)
        self.drive('medic',4,horn=True)
        self.w.traffic.hurt(self.w.traffic.cars['ambulance'],0,95,self.now)
        self.assertFalse(self.w.window_snapshot()['ambulance']['horn'])
        self.drive('mechanic',2,horn=True)
        self.assertFalse(self.request('mechanic','vehicle_exit')['towTruck']['horn'])
        self.assertFalse(self.request('mechanic','vehicle_enter',id='tow-service')['towTruck']['horn'])

    def test_all_civilian_models_and_police_allow_horn_only_from_driver(self):
        w=self.w
        for seq,key in enumerate(('car-1','car-2','car-3','car-4','car-5','car-11','police-station-1'),1):
            car=w.traffic.cars[key]
            p=w.traffic.safe_exit(w,car,'observer')
            self.assertIsNotNone(p)
            w.players['observer']['position']=p
            self.request('observer','vehicle_enter',id=key)
            # Driving becomes available after the acknowledged NPC exit.
            self.now=max(self.now,car.get('takeoverUntil',0.))+.01
            self.assertTrue(self.drive('observer',seq,horn=True)['applied'])
            self.assertEqual(car['input'],[.5,-.4])
            def sounding():
                return [r['id'] for r in w.window_snapshot()['vehicles'] if r['horn']]
            self.assertEqual(sounding(),[key])
            self.request('observer','vehicle_exit')
            self.assertFalse(sounding())
        self.assertFalse(self.request('observer','drive_input',vehicleId=key,driveSeq=99,
                                      drive=[0.,0.],horn=True)['applied'])
        for value in (1,0,'true',None,[]):
            with self.assertRaises(CaptureError) as error:self.drive('mechanic',12,horn=value)
            self.assertEqual(error.exception.status,400)
        self.assertFalse(sounding())
        self.assertTrue(self.drive('mechanic',12,horn=True)['applied'])
        self.now+=.2
        self.drive('mechanic',13)
        self.assertFalse(sounding())
