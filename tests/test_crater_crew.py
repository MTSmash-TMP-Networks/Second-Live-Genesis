"""Drive the real repair vehicle, two mechanics and terrain restoration."""
import math
import tempfile
import unittest

from free_world import FreeWorld, CRATER_QUIET
from free_traffic import local_point, vehicle_dimensions
from game_accounts import DEFAULT_AVATAR
from village_maintenance import WORK_SECONDS, FootSnapshotPreparation, navigation_snapshot, solve_foot_snapshot


class CraterCrewTests(unittest.TestCase):
    def setUp(self):
        directory=tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.now=100.
        self.world=w=FreeWorld(directory.name,lambda:self.now)
        self.addCleanup(w.stop_simulation)
        w._simulation_active=True
        w.enter('witness',{'slot':0,'nickname':'Witness','avatar':DEFAULT_AVATAR})
        self.witness=w.players['witness']
        self.witness['position']=[90.,0.,90.]
        self.crew=w.maintenance
        self.crew.tick(self.now)
        self.van=self.crew.transport

    def step(self):
        self.now+=.1
        self.crew.tick(self.now)
        for n in self.van.members:
            if n in self.world.village.npcs:
                self.crew.step(n,self.now,.1)

    def blast_dig_site(self):
        # Keep the boom clear of the street lamp at (-4.55, 104).
        # A crater at (0, 106) now requires the crew to work by hand.
        x,z=0.,110.
        self.world.blast_ground([x,self.world.terrain.height(x,z),z])

    def digging(self):
        self.blast_dig_site()
        self.now+=CRATER_QUIET
        for _ in range(250):
            self.step()
            if self.van.car.get('maintenanceDig',{}).get('progress',0.)>.32:return
        self.fail(self.crew.snapshot())

    def test_truck_excavates_then_folds_before_finishing_by_hand(self):
        w=self.world;c=self.van.car
        crawler=next((v for v in w.traffic.cars.values() if v.get('constructionMachine')),None)
        if crawler:parked=crawler['position'][:]
        self.digging()
        self.assertEqual(vehicle_dimensions(c),(2.2,2.85,5.6))
        self.assertTrue(self.van.aboard())
        self.assertEqual(self.crew.snapshot()['phase'],'excavating')
        site=self.crew.road_work(self.now)
        self.assertEqual(site['surface'],'asphalt')
        self.assertTrue(c['parked'] and c['brake'] and not c['speed'])
        row=next(r for r in w.traffic.snapshot(w.players) if r['id']==c['id'])
        dig=row['maintenanceDig']
        self.assertEqual(row['passengerSlot'],-621)
        self.assertTrue(4.5<=dig['z']<=6.4)
        x,_,z=local_point(c['position'],c['yaw'],dig['x'],dig['z'])
        self.assertLess(math.hypot(x-site['x'],z-site['z']),site['radius'])
        self.assertAlmostEqual(dig['y']+c['position'][1],w.terrain.height(x,z),places=2)
        # Stand between the tailgate and the crater but outside the old
        # roadwork radius. The arm must stop even when the hole is empty.
        self.witness['position']=local_point(c['position'],c['yaw'],0.,3.55)
        self.assertTrue(w.crater_clear(site['id']))
        for _ in range(15):self.step()
        self.assertEqual(self.crew.snapshot()['phase'],'waiting')
        self.assertEqual(c['maintenanceDig'],dig)
        self.witness['position']=[90.,0.,90.]
        last=0.;roles=set()
        for _ in range(700):
            self.step()
            status=self.crew.snapshot()
            if status.get('crater'):
                self.assertGreaterEqual(status['aggregate'],last)
                last=status['aggregate']
            if not self.van.aboard():
                self.assertNotIn('maintenanceDig',c)
                if any(n.get('roadRepair') for n in self.van.members):
                    roles.update(r['maintenanceRole'] for r in w.village.snapshot() if r.get('roadRepair'))
            if self.van.phase=='idle':break
        self.assertEqual(roles,{'lead','helper'})
        self.assertGreater(last,.95)
        self.assertEqual(self.van.phase,'idle')
        self.assertTrue(self.van.aboard())
        self.assertFalse(w.ground_blasts['marks'])
        if crawler:self.assertEqual(crawler['position'],parked)

    def test_shallow_patch_skips_digger_but_keeps_closure(self):
        w=self.world
        w.blast_ground([0.,1.15,106.])
        site,=w.crater_jobs()
        self.assertTrue(0<site['depth']<35)
        self.now+=CRATER_QUIET
        closed=False
        for _ in range(500):
            self.step()
            self.assertNotIn('maintenanceDig',self.van.car)
            self.assertNotEqual(self.van.phase,'excavating')
            closed|=self.crew.road_work(self.now)==site
            if not list(w.crater_jobs()):break
        self.assertTrue(closed)
        self.assertFalse(list(w.crater_jobs()))

    def test_blast_and_disablement_clear_live_boom(self):
        self.digging()
        w=self.world
        self.blast_dig_site()
        self.step()
        self.assertNotIn('maintenanceDig',self.van.car)
        self.assertIsNone(self.crew.road_work(self.now))
        self.assertTrue(all(j['ready']>self.now for j in w.crater_jobs()))
        self.assertTrue(self.van.aboard())
        for _ in range(500):
            self.step()
            if self.van.car.get('maintenanceDig'):break
        self.assertIn('maintenanceDig',self.van.car)
        self.van.car.update(hp=0)
        self.step()
        self.assertNotIn('maintenanceDig',self.van.car)
        self.assertEqual(self.van.phase,'recovery')
        self.assertTrue(w.ground_blasts['marks'])

    def test_asphalt_crew_drives_walks_repairs_and_returns(self):
        w=self.world
        # A distant street with waiting pedestrians and stationary traffic
        # between the depot and the work site. Keep all of them in place.
        x,z=-65.,-15.
        original=w.terrain.heights[:]
        w.blast_ground([x,0.,z])
        site,=w.crater_jobs()
        self.assertEqual(site['surface'],'asphalt')
        self.assertLess(w.terrain.height(x,z),0.)
        self.now+=CRATER_QUIET-.5
        self.step()
        self.assertEqual(self.van.phase,'idle')
        seen=set()
        for _ in range(1600):
            self.step()
            seen.add(self.van.phase)
            if self.van.phase=='working':
                lead,helper=self.van.members
                if lead['moving']:seen.add('walking')
                if lead['activity']=='repair':
                    self.assertLess(math.hypot(lead['position'][0]-x,lead['position'][2]-z),site['radius']+1.46)
                    self.assertGreater(math.dist(self.van.home,self.van.car['position']),90.)
                    self.assertNotIn(w.traffic.tire_surfaces.at(*self.van.car['position'][::2]),('asphalt','street'))
                    if helper['activity']=='repair':seen.add('team')
            if self.van.phase=='idle' and not list(w.crater_jobs()):break
        self.assertTrue({'driving','walking','team','returning'}.issubset(seen),seen)
        self.assertEqual(self.van.phase,'idle')
        self.assertTrue(self.van.aboard())
        self.assertLess(math.dist(self.van.home,self.van.car['position']),.1)
        self.assertEqual(w.terrain.heights,original)
        self.assertEqual(w.ground_blasts['marks'],[])

    def test_grass_worker_pauses_for_occupied_site_and_rechecks(self):
        w=self.world
        x,z=38.,66.
        w.blast_ground([x,0.,z])
        self.now+=CRATER_QUIET
        for _ in range(800):
            self.step()
            if self.crew.snapshot()['progress']>.5:break
        self.assertGreater(self.crew.snapshot()['progress'],.5)
        self.witness['position']=[x,w.terrain.height(x,z),z]
        for _ in range(round(WORK_SECONDS*10)+2):
            self.step()
            self.assertNotEqual(self.van.members[0]['activity'],'repair')
            self.assertEqual(w.terrain.height(x,z),-.78)
        self.witness['position']=[90.,0.,90.]
        for _ in range(100):
            self.step()
            if not list(w.crater_jobs()):break
        self.assertEqual(w.terrain.height(x,z),0.)
        self.assertFalse(list(w.crater_jobs()))

    def test_occupied_crater_does_not_starve_other_sites(self):
        w=self.world
        w.blast_ground([0.,0.,106.])
        w.blast_ground([38.,0.,66.])
        road,field=w.crater_jobs()
        self.witness['position']=[0.,w.terrain.height(0.,106.),106.]
        self.now+=CRATER_QUIET
        self.step()
        self.assertEqual(self.van.target['job']['id'],field['id'])
        self.assertFalse(w.crater_clear(road['id']))

    def test_passing_car_allows_dispatch_but_blocks_restoration(self):
        w=self.world
        w.blast_ground([38.,0.,66.])
        w.blast_ground([0.,0.,106.])
        field,road=w.crater_jobs()
        self.witness['position']=[42.8,0.,66.]
        car=w.traffic.cars['car-1']
        car.update(position=[0.,.085,106.],speed=4.,npc=True,parked=False)
        self.now+=CRATER_QUIET
        self.step()
        self.assertEqual(self.van.target['job']['id'],road['id'])
        self.assertFalse(w.repair_crater(road['id']))
        self.assertEqual(w.terrain.height(0.,106.),-.6)
        car['speed']=0.
        self.assertFalse(self.crew.ready(self.van.target,self.now,dispatch=True))

    def active_site(self):
        self.world.blast_ground([0.,0.,106.])
        self.now+=CRATER_QUIET
        for _ in range(600):
            self.step()
            if self.crew.snapshot()['progress']>.4:return self.crew.snapshot()
        self.fail(self.crew.snapshot())

    def test_road_patch_pauses_for_player_then_finishes_in_place(self):
        w=self.world
        active=self.active_site()
        self.assertEqual(active['crater'],dict(x=0.,z=106.,radius=3.65,surface='asphalt'))
        self.assertEqual(w.window_snapshot()['maintenance'],w.snapshot('witness',self.witness)['maintenance'])
        self.witness['position']=[0.,-.6,106.]
        for _ in range(36):self.step()
        paused=self.crew.snapshot()
        self.assertEqual(paused['phase'],'waiting')
        self.assertEqual(paused['progress'],active['progress'])
        self.assertEqual(w.terrain.height(0.,106.),-.6)
        self.witness['position']=[90.,0.,90.]
        for _ in range(20):self.step()
        self.assertFalse(w.ground_blasts['marks'])
        self.assertNotIn('crater',self.crew.snapshot())
        self.assertEqual(w.terrain.height(0.,106.),0.)
        self.assertIsNone(self.crew.road_work(self.now+6.))

    def test_new_impact_invalidates_active_road_patch(self):
        w=self.world
        self.active_site()
        w.blast_ground([0.,w.terrain.height(0.,106.),106.])
        self.step()
        self.assertNotIn('crater',self.crew.snapshot())
        self.assertEqual(self.crew.snapshot()['progress'],0.)
        self.assertTrue(all(j['ready']>self.now for j in w.crater_jobs()))
        self.assertLess(w.terrain.height(0.,106.),0.)

    def test_worker_rejoins_the_same_job_after_dodging_a_car(self):
        active=self.active_site()
        lead=self.van.members[0]
        lead.update(activity='evade',vehicleEvadeUntil=self.now+.45)
        for _ in range(4):self.step()
        self.assertEqual(self.crew.snapshot()['phase'],'waiting')
        self.assertEqual(self.crew.snapshot()['part'],active['part'])
        for _ in range(26):self.step()
        self.assertEqual(self.world.terrain.height(0.,106.),0.)
        self.assertFalse(self.world.ground_blasts['marks'])

    def test_both_worker_snapshots_can_walk_off_the_raised_station_aprons(self):
        w=self.world
        for apron in (w.village.police_apron,w.village.fire_apron):
            (x,y,z),(width,height,depth)=apron
            start=[x+width-1.,y+height,z+2.]
            opts=dict(destination=[x+width+1.,0.,z+2.],exact=True)
            static,parked=navigation_snapshot(w,start,opts)
            prep=FootSnapshotPreparation(w,start,opts)
            for _ in range(100):
                w._tick_count+=1
                prep.advance()
                if prep.done:break
            self.assertTrue(prep.done)
            for snapshot in (static,prep.value):
                path=solve_foot_snapshot((snapshot,parked),start,opts)['path']
                self.assertTrue(path)
                self.assertEqual(path[-1],opts['destination'])
                self.assertEqual(path[0][1],start[1])

    def test_foot_navigation_refreshes_after_impact_and_restoration(self):
        w=self.world
        w.scene_packet()
        start=[38.,0.,66.]
        def caches():
            request=FootSnapshotPreparation(w,start,{})
            for _ in range(50):
                w._tick_count+=1
                request.advance()
                if request.done:break
            self.assertTrue(request.done)
            return request.value,navigation_snapshot(w,start)[0]
        before=caches()
        w.blast_ground(start)
        during=caches()
        self.now+=CRATER_QUIET+1
        self.assertTrue(w.repair_crater(next(w.crater_jobs())['id']))
        after=caches()
        for original,lowered,restored in zip(before,during,after):
            self.assertNotEqual(original,lowered)
            self.assertEqual(original,restored)
