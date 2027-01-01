"""Occupied-car takeovers have a replicated, non-fatal recovery sequence."""
import tempfile
import unittest
from unittest.mock import patch

from free_world import FreeWorld, SPAWN, ray_box
from free_traffic import EJECTION_SECONDS, TAKEOVER_SECONDS, local_point
from game_accounts import DEFAULT_AVATAR
from world_capture import CaptureError
from world_sync import WorldInterest, WorldSyncChannel, _apply


class DriverEjectionTest(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now=100.
        self.w=w=FreeWorld(tmp.name,lambda:self.now,wall=lambda:0.)
        self.addCleanup(w.stop_simulation)
        w._simulation_active=True
        for slot,name in enumerate(('thief','observer')):
            w.enter(name,{'nickname':name,'slot':slot,'avatar':DEFAULT_AVATAR})
        self.t=w.traffic
        self.c=c=self.t.cars['car-1']
        self.t.cars={c['id']:c};w.village.npcs=[]
        c.update(position=[0.,.085,106.],yaw=0.,speed=0.,parked=True,npc=True,driverHp=81)
        w.players['thief']['position']=[-2.2,0.,106.]
        w.players['observer']['position']=[8.,0.,106.]
    def request(self,name,action,**kw):
        r=self.w.players[name]
        return self.w.request(name,dict(lease=r['lease'],life=r['life'],revision=self.w.revision,action=action,**kw))
    def enter(self):
        return self.request('thief','vehicle_enter',id=self.c['id'])
    def test_takeover_is_replicated_and_driver_cannot_move_early(self):
        interest=WorldInterest();channel=WorldSyncChannel(trail_deltas=True)
        def observe():
            state=self.w.freeze_transport_snapshot(self.request('observer','observe'))
            return channel.encode(interest.filter(state,self.now),channel.sequence,detached=True)
        base=observe()['full']
        state=self.enter()
        self.assertEqual(state['vehicle'],self.c['id'])
        current=_apply(base,observe()['delta'])
        driver=next(n for n in self.w.village.npcs if n.get('driverCar')==self.c['id'])
        self.assertEqual(driver['hp'],81)
        self.assertEqual(driver['avatar'],self.c['avatar'])
        self.assertEqual(driver['score'],0)
        self.assertEqual(driver['vehicleDownUntil'],self.now+EJECTION_SECONDS)
        car=next(r for r in current['vehicles'] if r['id']==self.c['id'])
        npc=next(r for r in current['npcs'] if r['slot']==driver['slot'])
        self.assertEqual(car['takeover']['duration'],TAKEOVER_SECONDS)
        self.assertEqual(npc['driverEjection']['landing'],driver['position'])
        self.assertEqual(car['takeover']['landing'],driver['position'])
        self.assertEqual(npc['driverEjection']['origin'],[0.,.085,106.])
        self.assertFalse(self.w.blocked(driver['position']))
        self.request('thief','update',drive=[1.,1.])
        self.assertEqual(self.c['input'],[0.,0.])
        with self.assertRaises(CaptureError):self.request('thief','vehicle_exit')
        with self.assertRaises(CaptureError):self.request('observer','vehicle_enter',id=self.c['id'])
        for _ in range(10):
            self.now+=.05;self.t.tick(self.w,self.now)
        self.assertAlmostEqual(self.c['speed'],0.)
        self.assertAlmostEqual(self.w.village.snapshot()[-1]['driverEjection']['age'],.5)
        landing=driver['position'][:]
        self.w.village.tick(self.now,self.w.players,self.w.blocked,ray_box,self.w.solid_rows,self.w.body_box,SPAWN)
        self.assertEqual(driver['position'],landing)
        self.assertFalse(driver['moving'])
        self.now=102.3
        self.request('thief','update',drive=[1.,0.])
        self.assertEqual(self.c['input'],[1.,0.])
        self.assertNotIn('takeover',next(r for r in self.t.snapshot(self.w.players,self.now) if r['id']==self.c['id']))
        self.now=103.3
        self.w.village.tick(self.now,self.w.players,self.w.blocked,ray_box,self.w.solid_rows,self.w.body_box,SPAWN)
        self.assertNotIn('driverEjection',self.w.village.snapshot()[-1])
        self.assertNotIn('driverEjection',driver)
        self.assertIsNone(driver['vehicleDownAt'])
    def test_blocked_landing_does_not_change_ownership_or_driver(self):
        with patch.object(self.w,'blocked',return_value=True):
            with self.assertRaisesRegex(CaptureError,'Fahrertuer blockiert'):self.enter()
        self.assertTrue(self.c['npc']);self.assertIsNone(self.c['owner']);self.assertEqual(self.c['driverHp'],81)
        self.assertFalse(self.w.village.npcs)
    def test_right_door_not_used_to_teleport_driver(self):
        self.w.players['thief']['position']=local_point(self.c['position'],self.c['yaw'],2.2,0.)
        with self.assertRaisesRegex(CaptureError,'linke Fahrertuer'):self.enter()
        self.assertTrue(self.c['npc'])
    def test_empty_vehicle_uses_normal_entry(self):
        self.c['npc']=False
        self.enter()
        self.assertNotIn('takeoverAt',self.c)
        self.assertFalse(self.w.village.npcs)
        self.request('thief','update',drive=[1.,0.])
        self.assertEqual(self.c['input'],[1.,0.])
        self.request('thief','vehicle_exit')
    def test_disconnect_releases_takeover_without_duplicate_driver(self):
        self.enter()
        original=self.w.village.npcs[0]
        self.request('thief','abandon')
        self.assertIsNone(self.c['owner'])
        self.assertNotIn('takeoverUntil',self.c)
        self.assertTrue(self.c['driverAway'])
        self.assertEqual(len(self.w.village.npcs),1)
        self.assertIs(self.w.village.npcs[0],original)
        self.assertEqual(original['hp'],81)
        self.now+=4.
        self.w.village.tick(self.now,self.w.players,self.w.blocked,ray_box,self.w.solid_rows,self.w.body_box,SPAWN)
        self.assertNotIn('driverEjection',original)

    def test_vehicle_repair_clears_old_takeover(self):
        self.enter()
        self.t.release('thief',self.w.players['thief'],self.now)
        self.t.reset_damage(self.c)
        self.assertNotIn('takeover',self.t.snapshot(self.w.players,self.now)[0])
        self.assertEqual(len(self.w.village.npcs),1)
