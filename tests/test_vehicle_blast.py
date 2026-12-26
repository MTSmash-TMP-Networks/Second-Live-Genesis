"""The rocket impact, vehicle flight and delayed fuel fire are separate events."""
import math
from copy import deepcopy
import tempfile
import unittest
from unittest.mock import patch

import free_combat
from free_traffic import FIRE_SECONDS, SolidIndex, car_bounds, car_intersects
from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR
from vehicle_prediction import prediction_packet


class VehicleBlastTest(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now=100.
        self.world=w=FreeWorld(tmp.name,lambda:self.now,wall=lambda:300.)
        self.addCleanup(w.stop_simulation)
        w._simulation_active=True
        for slot,name in enumerate(('shooter','driver','rider')):
            w.enter(name,{'nickname':name,'slot':slot,'avatar':DEFAULT_AVATAR})
        self.actor=w.players['shooter']
        self.actor.update(position=[-10.,0.,106.],shield=0.,weapon='launcher')
        self.traffic=t=w.traffic
        self.car=c=t.cars['car-1']
        t.cars={c['id']:c};w.village.npcs=[];t.service=t.medical=None
        c.update(position=[0.,.085,106.],yaw=0.,speed=0.,parked=True,npc=False)

    def launch(self):
        direction=[10.,-.78,0.]
        ray=[d/math.hypot(*direction) for d in direction]
        _,shot=self.world.pulse('shooter',self.actor,dict(weapon='launcher',direction=ray),self.now)
        self.assertEqual(shot['target'],'vehicle')
        self.now+=shot['flight']
        free_combat.settle_blasts(self.world,self.now-.001)
        self.assertEqual(self.car['hp'],100)
        self.assertNotIn('contactVelocity',self.car)
        free_combat.settle_blasts(self.world,self.now)
        self.traffic.last=self.now

    def step(self,n):
        for _ in range(n):
            self.now+=.05
            self.traffic.tick(self.world,self.now)

    def test_direct_impact_lifts_and_lands_before_the_separate_vehicle_explosion(self):
        self.launch()
        c=self.car
        self.assertEqual(c['hp'],0)
        self.assertGreater(c['verticalSpeed'],5.)
        self.step(1)
        self.assertTrue(c['airborne'])
        self.assertGreater(c['position'][1],.25)
        self.step(10)
        state=self.traffic.snapshot(self.world.players)[0]
        self.assertTrue(state['airborne'])
        self.assertGreater(state['position'][1],1.5)
        self.assertGreater(state['position'][0],3.)
        self.assertLess(state['roll'],-.2)
        self.assertEqual(state['explosionSeq'],0)
        self.assertIsNone(state['explosionAge'])
        self.step(63)
        self.assertFalse(c['airborne'])
        self.assertAlmostEqual(c['position'][1],.085,places=2)
        self.assertIsNone(c['explodedAt'])
        self.assertNotIn('contactVelocity',c)
        self.now=c['fireAt']+FIRE_SECONDS
        self.step(2)
        self.assertEqual(c['explosionSeq'],1)

    def test_hit_preserves_motion_and_carries_both_occupants(self):
        c=self.car
        driver,rider=(self.world.players[k] for k in ('driver','rider'))
        for person,role in ((driver,'driver'),(rider,'passenger')):
            person.update(position=c['position'][:],vehicle=c['id'],vehicleRole=role)
        c.update(owner='driver',ownerLife=driver['life'],passenger='rider',speed=5.,parked=False)
        self.launch()
        self.step(6)
        self.assertTrue(c['airborne'])
        self.assertLess(c['position'][2],105.)
        self.assertGreater(c['position'][0],1.)
        self.assertEqual(driver['position'],c['position'])
        self.assertEqual(rider['position'],c['position'])
        self.assertIsNone(prediction_packet(c,1,self.now))

    def test_exposed_surviving_car_lifts_and_heavy_car_moves_less(self):
        c=self.car
        # A nearby blast on the open road is far enough away to leave
        # a functional engine. Cover must block both damage and motion.
        origin=[-3.5,.15,106.]
        args=(self.world,'shooter',self.actor,origin,[-10.,1.58,106.],[1.,0.,0.],None,self.now)
        wall=SolidIndex([dict(id='blocking-wall',bounds=[[-2.,0.,103.],[.2,3.,6.]])])
        with patch.object(self.world,'collision_solids',return_value=wall):
            free_combat._blast(*args)
        self.assertEqual(c['hp'],100)
        self.assertNotIn('contactVelocity',c)
        free_combat._blast(*args)
        self.assertGreater(c['hp'],0)
        self.assertIsNone(c['fireAt'])
        self.step(5)
        self.assertTrue(c['airborne'])
        self.assertGreater(c['position'][0],.4)
        self.assertIsNone(c['explodedAt'])
        self.step(65)
        self.assertFalse(c['airborne'])
        lifts=[]
        for model in ('grand-tourer','luxury-suv'):
            test=dict(c,position=[0.,.085,106.],assetModel=model,hp=100,verticalSpeed=0.)
            self.traffic.blast_car(test,[-1.,.8,106.],[1.,0.,0.],80,1.,self.now)
            lifts.append(test['verticalSpeed'])
        self.assertGreater(lifts[0],lifts[1])

    def test_npc_driver_remains_seated_until_landing_and_gets_out(self):
        c=self.car
        c.update(npc=True,parked=False,speed=3.)
        self.traffic.blast_car(c,[-3.,0.,106.],[1.,0.,0.],60,.46,self.now)
        self.step(5)
        self.assertTrue(c['airborne'] and c['npc'])
        self.assertFalse(self.world.village.npcs)
        self.step(65)
        self.assertFalse(c['npc'])
        self.assertTrue(c['driverAway'])
        self.assertEqual([n['driverCar'] for n in self.world.village.npcs],[c['id']])

    def test_launched_vehicle_rebounds_and_lands_beside_parked_car(self):
        c=self.car
        other=deepcopy(c)
        other.update(id='car-2',position=[5.,.085,106.])
        self.traffic.cars[other['id']]=other
        self.launch()
        for _ in range(90):
            self.step(1)
            self.assertFalse(car_intersects(c['position'],c['yaw'],other['position'],other['yaw'],c,other))
        self.assertFalse(c.get('airborne'))
        self.assertLess(c['position'][1],.22)
        self.assertIsNone(c['explodedAt'])
        self.assertLess(other['hp'],100)
        self.assertGreater(other['position'][0],5.)

    def test_swept_flight_cannot_cross_wall_or_thin_roof(self):
        self.launch()
        ceiling=2.25
        static=SolidIndex([dict(bounds=[[-8.,ceiling,100.],[20.,.02,12.]]),
                           dict(bounds=[[2.,0.,100.],[.02,6.,12.]])])
        with patch.object(self.traffic,'static',return_value=static):
            for _ in range(45):
                self.step(1)
                b,d=car_bounds(self.car['position'],self.car['yaw'],self.car)
                self.assertLessEqual(b[1]+d[1],ceiling+.001)
                self.assertLessEqual(b[0]+d[0],2.001)
        self.assertFalse(self.car['airborne'])
