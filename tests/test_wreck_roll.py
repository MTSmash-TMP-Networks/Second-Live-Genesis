"""Exploded car snapshots, collision prism and recovery share one pose."""
import math
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from free_traffic import car_bounds, intersects, SolidIndex
from free_world import FreeWorld


class WreckRollTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.world=w=FreeWorld(tmp.name,lambda:100.,wall=lambda:200.)
        self.addCleanup(w.stop_simulation)
        self.traffic=t=w.traffic
        t.service=t.medical=None
        w.village.npcs=[]
        self.car=c=t.cars['car-1']
        t.cars={c['id']:c}
        t.terrain=SimpleNamespace(height=lambda x,z:0.,water=lambda x,z:0.)
        c.update(position=[0.,.085,0.],yaw=.4,assetModel='grand-tourer',npc=False,parked=False)
        self.origin=c['position'][:]
        self.static=SolidIndex([])
        t.explode(w,c,100.)

    def advance(self,n):
        with patch.object(self.traffic,'static',return_value=self.static):
            for _ in range(n):
                self.traffic.tick(self.world,self.traffic.last+.05)

    def test_roll_is_physical_and_repair_resets_origin(self):
        t,c=self.traffic,self.car
        self.advance(10)
        state=t.snapshot({})[0]
        self.assertTrue(state['wreckPhysics'] and state['bodyPhysics'] and state['airborne'])
        self.assertGreater(abs(state['roll']),1.2)
        self.assertFalse(intersects(state['position'],state['yaw'],([-.15,.1,-.15],[.3,.4,.3]),c))
        self.advance(50)
        self.assertTrue(c['_wreckRoll']['rest'])
        self.assertAlmostEqual(abs(c['roll']),math.pi)
        self.assertAlmostEqual(car_bounds(c['position'],c['yaw'],c)[0][1],.025)
        self.assertTrue(intersects(c['position'],c['yaw'],([-.15,.1,-.15],[.3,.4,.3]),c))
        self.assertFalse(c['airborne'])
        self.advance(210)
        with patch.object(t,'static',return_value=self.static):
            t.repair(self.world,dict(position=[2.6,.085,0.]),dict(id=c['id']))
        self.assertEqual(c['position'],self.origin)
        self.assertNotIn('_wreckRoll',c)
        self.assertNotIn('wreckPhysics',t.snapshot({})[0])
        self.assertEqual(c['roll'],0.)

    def test_low_ceiling_or_close_wall_vetoes_launch(self):
        for bounds in (([-3.,2.15,-3.],[6.,.015,6.]),([1.13,.1,-3.],[.05,4.,6.])):
            self.car['_wreckLaunch']=True
            self.static=SolidIndex([dict(bounds=bounds)])
            self.advance(2)
            self.assertNotIn('_wreckRoll',self.car)
            self.assertTrue(self.traffic.snapshot({})[0]['wreckPhysics'])
            self.assertEqual(self.car['roll'],0.)
