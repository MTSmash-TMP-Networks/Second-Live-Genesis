"""NPC enforcement uses the existing fixed-step traffic update."""
import math
import tempfile
import unittest

from free_world import FreeWorld
from free_traffic import car_intersects, vehicle_solid_intersects


class PatrolDriveTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now=100.
        self.w=w=FreeWorld(tmp.name,lambda:self.now)
        self.addCleanup(w.stop_simulation)
        w._simulation_active=True
        self.t=t=w.traffic
        self.c=c=t.cars['police-patrol-1']
        self.civilian=t.cars['car-1']
        t.cars={c['id']:c}
        t.service=None
        t.fire_service=None
        self.route=t.routes[c['route']]

    def step(self):
        p=self.c['position'][:]
        self.now+=.05
        self.t.tick(self.w,self.now)
        q=self.c['position']
        self.assertLess(math.hypot(p[0]-q[0],p[2]-q[2]),1.2,'no pursuit or return teleport')
        self.assertEqual(self.c['hp'],100)

    def test_chase_on_lane_brake_and_resume(self):
        c=self.c
        original=c['cruise']
        top=0.
        for i in range(500):
            d=60.+min(23.,i*.17)
            x,z,_=self.route.sample(d)
            c['patrolTarget']=[x,.085,z]
            self.step()
            top=max(top,c['speed'])
            if math.dist(c['position'],c['patrolTarget'])<10.5:
                break
        self.assertGreater(top,original)
        self.assertLess(math.dist(c['position'],c['patrolTarget']),10.5)
        self.assertNotIn(c['id'],self.t._patrol_drives)
        c['patrolHalt']=True
        for _ in range(60):self.step()
        self.assertEqual(c['speed'],0.)
        self.assertTrue(c['brake'])
        self.assertGreater(math.dist(c['position'],c['patrolTarget']),4.)
        c.update(patrolHalt=False,patrolTarget=None)
        for _ in range(40):self.step()
        self.assertGreater(c['speed'],1.)
        self.assertEqual(c['cruise'],original)
        self.assertNotIn('eventStop',c)

    def test_leave_lane_for_incident_and_rejoin(self):
        c=self.c
        c['patrolTarget']=[-1.55,.085,82.]
        for _ in range(800):
            self.step()
            if math.dist(c['position'],c['patrolTarget'])<7.:break
        self.assertLess(math.dist(c['position'],c['patrolTarget']),7.)
        self.assertIn(c['id'],self.t._patrol_drives)
        c['patrolHalt']=True
        for _ in range(40):self.step()
        self.assertEqual(c['speed'],0.)
        c.update(patrolHalt=False,patrolTarget=None)
        for _ in range(900):
            self.step()
            if c['id'] not in self.t._patrol_drives:break
        self.assertNotIn(c['id'],self.t._patrol_drives)
        x,z,a=self.route.sample(c['d'])
        self.assertAlmostEqual(c['position'][0],x,places=3)
        self.assertAlmostEqual(c['position'][2],z,places=3)
        self.assertAlmostEqual(c['yaw'],a,places=3)

    def test_obstacle_behind_and_off_road(self):
        c=self.c
        c['patrolTarget']=[25.,.085,67.]
        barrier=dict(id='test-closure',hp=100,bounds=[[21.,0.,53.],[8.,3.,1.]])
        self.w.frontier_parts.append(barrier)
        self.w.revision+=1
        for _ in range(550):
            self.step()
            self.assertFalse(vehicle_solid_intersects(c['position'],c['yaw'],barrier,c))
            if math.dist(c['position'],c['patrolTarget'])<8.:break
        self.assertLess(math.dist(c['position'],c['patrolTarget']),8.)

    def test_checked_motorist_stops_and_drives_on(self):
        other=self.civilian
        self.t.cars[other['id']]=other
        for _ in range(80):self.step()
        start=other['position'][:]
        previous=other['speed']
        self.assertGreater(previous,3.)
        other['trafficStop']=True
        self.step()
        self.assertGreater(other['speed'],0.)
        self.assertLess(other['speed'],previous)
        for _ in range(40):self.step()
        self.assertTrue(other['brake'])
        self.assertEqual(other['speed'],0.)
        self.assertGreater(math.dist(start,other['position']),.25)
        other.pop('trafficStop')
        for _ in range(30):self.step()
        self.assertGreater(other['speed'],1.)
        self.assertFalse(car_intersects(self.c['position'],self.c['yaw'],other['position'],other['yaw'],self.c,other))
