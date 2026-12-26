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
        self.w=w=FreeWorld(tmp.name,lambda:100.,wall=lambda:0.)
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

    def assert_lights(self,snapshot,ambulance,tow):
        cars={c['id']:c for c in snapshot['vehicles']}
        for field,expected in (('ambulance',ambulance),('towTruck',tow)):
            vehicle=snapshot[field]
            self.assertIs(vehicle['blueLight'],expected[0])
            self.assertIs(vehicle['siren'],expected[1])
            if vehicle['phase']=='manual':
                car=cars[vehicle['id']]
                self.assertIs(car['blueLight'],expected[0])
                self.assertIs(car['siren'],expected[1])
            else:
                self.assertNotIn(vehicle['id'],cars)

    def test_independent_lights_and_sirens_survive_observer_delta(self):
        interest=WorldInterest()
        channel=WorldSyncChannel(trail_deltas=True)
        def observe():
            snapshot=self.w.freeze_transport_snapshot(self.request('observer','observe'))
            return channel.encode(interest.filter(snapshot,100.),channel.sequence,detached=True)
        base=observe()['full']
        self.assert_lights(base,(False,False),(False,False))
        for _ in range(2):  # Retrying the same command must not invert the signal.
            self.assert_lights(self.switch('medic','blueLight'),(True,False),(False,False))
        self.switch('mechanic','siren')
        self.assert_lights(_apply(base,observe()['delta']),(True,False),(False,True))
        self.switch('mechanic','blueLight')
        self.switch('medic','siren')
        self.assert_lights(self.w.window_snapshot(),(True,True),(True,True))
        self.switch('medic','blueLight',False)
        self.assert_lights(self.switch('mechanic','siren',False),(False,True),(True,False))

    def test_driver_only_valid_signal_and_current_life(self):
        for player,kw in (('observer',{'vehicle':'ambulance'}),('medic',{'vehicle':'tow-service'}),
                          ('mechanic',{'vehicle':'car-1'}),('medic',{'life':0})):
            with self.assertRaises(CaptureError):self.switch(player,'siren',**kw)
        for signal,value in (('owner',True),([],True),('siren',1),('blueLight','true')):
            with self.assertRaises(CaptureError) as error:self.switch('medic',signal,value)
            self.assertEqual(error.exception.status,400)
        self.w.players['medic']['vehicleRole']='passenger'
        with self.assertRaises(CaptureError):self.switch('medic','blueLight')
        self.assert_lights(self.w.window_snapshot(),(False,False),(False,False))

    def test_exit_disconnect_and_reentry_clear_only_that_vehicle(self):
        for driver in ('medic','mechanic'):
            self.switch(driver,'blueLight')
            self.switch(driver,'siren')
        self.assert_lights(self.request('medic','vehicle_exit'),(False,False),(True,True))
        self.assert_lights(self.request('medic','vehicle_enter',id='ambulance'),(False,False),(True,True))
        self.request('mechanic','abandon')
        self.assert_lights(self.w.window_snapshot(),(False,False),(False,False))

    def test_fire_and_destruction_override_driver(self):
        self.switch('medic','blueLight')
        self.switch('medic','siren')
        self.switch('mechanic','blueLight')
        car=self.w.traffic.cars['ambulance']
        car['fireAt']=100.
        with self.assertRaises(CaptureError):self.switch('medic','siren')
        self.assert_lights(self.w.window_snapshot(),(False,False),(True,False))
        self.w.traffic.explode(self.w,car,106.)
        self.assert_lights(self.w.window_snapshot(),(False,False),(True,False))
        self.assertIsNone(self.w.players['medic']['vehicle'])
