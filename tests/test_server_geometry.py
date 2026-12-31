"""Accelerated geometry must preserve every original simulation result."""
import math
import random
import unittest
from unittest.mock import patch

import free_terrain as terrain
import free_traffic as traffic
import vehicle_dynamics as dynamics
from tests.test_traffic_performance import flat_world, make_car
from town_growth import trees_in_areas


class TreeQueryTests(unittest.TestCase):
    def test_live_tree_queries_match_brute_force(self):
        rng=random.Random(530)
        rows=[dict(id=i,kind='tree' if i%7 else 'fence',hp=100 if i%3 else 0,
                   bounds=[[rng.uniform(-40,40),0.,rng.uniform(-40,40)],[2.5,8.,1.5]])
              for i in range(500)]
        areas=[([0.,0.,0.],[8.,5.,5.]),([-25.,0.,12.],[6.,5.,8.])]
        for _ in range(3):
            for margin in (0.,.75,2.1):
                for standing in (True,False):
                    expected=[r for r in rows if r['kind']=='tree' and (not standing or r['hp']>0)
                              and any(all(b[i]-margin<a[i]+t[i] and a[i]-margin<b[i]+s[i]
                                          for i in (0,2)) for a,t in areas for b,s in (r['bounds'],))]
                    self.assertEqual(list(trees_in_areas(rows,areas,margin,standing=standing)),expected)
            rows[1]['bounds'][0][:]=[1.,0.,1.]
            rows[2]['bounds'][0][:]=[8.,0.,1.] # Exact touching is not overlap.
            rows[2]['hp']=100-rows[2]['hp']


@unittest.skipIf(traffic._kernels is None,'Native geometry not compiled')
class NativeGeometryTests(unittest.TestCase):
    def test_hull_projection_exact(self):
        kernel=traffic._kernels
        rng=random.Random(803)
        for n in (4,8,24,64):
            hull=tuple((rng.uniform(-10,10),rng.uniform(-15,15)) for _ in range(n))
            for _ in range(50):
                px,pz,yaw=(rng.uniform(-100,100) for _ in range(3))
                nx,nz=math.cos(yaw),math.sin(yaw)
                self.assertEqual(kernel.hull_span(hull,nx,nz),
                                 (min(nx*x+nz*z for x,z in hull),max(nx*x+nz*z for x,z in hull)))
                poly=traffic._project_outline(px,pz,yaw,hull)
                xs,zs=zip(*poly)
                self.assertEqual(kernel.outline_bounds(px,pz,nx,nz,hull),
                                 (min(xs),min(zs),max(xs)-min(xs),max(zs)-min(zs)))

    def test_live_candidates_match_python_in_exact_order(self):
        sim=flat_world().traffic
        rng=random.Random(509)
        cars=[make_car(i,rng.uniform(-12,12),rng.uniform(-12,12)) for i in range(40)]
        for i,c in enumerate(cars):
            if i%3==0:
                c['collisionShape']=dict(size=[2.,2.,7.],base=.1,
                    hull=[[-1.,-3.5],[1.,-3.5],[.9,3.5],[-.9,3.5]])
            elif i%3==1:
                c.update(serviceMachine=True,width=2.,height=3.,length=9.)
        sim.cars={c['id']:c for c in cars}
        for i in range(180):
            c=cars[i%len(cars)]
            c['position'][:]=[rng.uniform(-16,16),.1,rng.uniform(-16,16)]
            c.update(towed=bool(i%7==0),bodyPhysics=bool(i%2),pitch=.19,roll=.1)
            if c.get('collisionShape'):
                c['collisionShape']['size'][2]=rng.uniform(7.,10.)
                c['collisionShape']['hull'][2][1]=rng.uniform(3.,3.5)
            if c.get('serviceMachine'):c['length']=rng.uniform(5.,10.)
            p=[rng.uniform(-15,15),.1,rng.uniform(-15,15)]
            pad=rng.uniform(0.,8.)
            got=(list(sim.nearby_cars(p,pad,c)),list(sim.collision_candidates(p,pad,c)))
            with patch.object(traffic,'_kernels',None):
                expected=(list(sim.nearby_cars(p,pad,c)),list(sim.collision_candidates(p,pad,c)))
            self.assertEqual(got,expected)

    def test_native_full_sat_matches_python(self):
        rng=random.Random(684)
        def hull(n,w,l):
            return tuple((w*.5*math.cos(i*math.tau/n),l*.5*math.sin(i*math.tau/n)) for i in range(n))
        for i in range(160):
            a=make_car('a',0.,0.);b=make_car('b',rng.uniform(-5.,5.),rng.uniform(-5.,5.))
            for c,n in ((a,(4,8,24,64)[i%4]),(b,(4,24,8)[i%3])):
                c.update(bodyPhysics=True,pitch=rng.uniform(-.7,.7),roll=rng.uniform(-.7,.7),
                         yaw=rng.uniform(-math.pi,math.pi),
                         collisionShape=dict(size=(2.,1.7,4.8),base=.12,hull=hull(n,2.,4.8)))
            fa=traffic.chassis_frame(a['position'],a['yaw'],a)
            fb=traffic.chassis_frame(b['position'],b['yaw'],b)
            for frame in (fa,fb):
                bounds=traffic.frame_bounds(frame)
                with patch.object(traffic,'_kernels',None):
                    self.assertEqual(bounds,traffic.frame_bounds(frame))
            traffic._chassis_overlap.cache_clear()
            actual=traffic.chassis_overlap(fa,fb)
            traffic._chassis_overlap.cache_clear()
            with patch.object(traffic,'_kernels',None):
                expected=traffic.chassis_overlap(fa,fb)
            self.assertEqual(actual,expected)

    def test_heightfield_triangles_and_live_changes_match_python(self):
        rng=random.Random(302)
        for grid in ([rng.randrange(2151) for _ in range(terrain.N*4)],
                     bytearray(rng.randrange(256) for _ in range(terrain.N*4))):
            field=terrain.HeightField(grid)
            for i in range(300):
                if i%2:field.doc={'frontier':True}
                else:field.doc={}
                grid[i%len(grid)]=rng.randrange(256)
                x=rng.uniform(-terrain.H-20,terrain.H+20)
                z=-terrain.H+rng.uniform(-10,terrain.STEP*3+10)
                got=field.height(x,z)
                with patch.object(terrain,'_kernels',None):expected=field.height(x,z)
                self.assertEqual(got,expected)

    def test_tilted_car_and_walker_full_sat_parity(self):
        rng=random.Random(44)
        sim=flat_world().traffic
        c=make_car('a',12.,-8.)
        sim.cars={'a':c}
        for i in range(300):
            n=(4,8,24,32)[i%4]
            hull=tuple((math.cos(j*math.tau/n),2.4*math.sin(j*math.tau/n)) for j in range(n))
            c.update(speed=6.,bodyPhysics=True,yaw=rng.uniform(-3.,3.),pitch=rng.uniform(-.7,.7),
                     roll=rng.uniform(-.5,.5),collisionShape=dict(size=(2.,1.7,4.8),base=.12,hull=hull))
            box=([rng.uniform(9.,15.),rng.uniform(-1.,2.),rng.uniform(-11.,-5.)],[.5,1.585,.5])
            def sample():
                traffic._chassis_overlap.cache_clear()
                return (traffic.intersects(c['position'],c['yaw'],box,c),sim.moving_vehicle_corridors())
            actual=sample()
            with patch.object(traffic,'_kernels',None):
                self.assertEqual(actual,sample())

    def test_deterministic_replay_keeps_full_state(self):
        from scripts.world_tick_benchmark import run
        opts=dict(frames=80,clustered=True,weather='rain',damaged_round=True,
                  late_every=20,complex_hulls=True)
        native=run(**opts)
        # Clear caches to exercise the other implementation independently.
        traffic._local_hull_span.cache_clear()
        traffic._outline_bounds.cache_clear()
        traffic._planar_manifold.cache_clear()
        with patch.object(traffic,'_kernels',None),patch.object(terrain,'_kernels',None),patch.object(dynamics,'_spring_step',None):
            reference=run(**opts)
        self.assertEqual(native['stateSha256'],reference['stateSha256'])
        self.assertEqual(native['walkCorrections'],reference['walkCorrections'])
        self.assertEqual(native['vehicleDisplacementMeters'],reference['vehicleDisplacementMeters'])
