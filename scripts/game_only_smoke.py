import math
"""Game-only deployment regression: no capture APIs; existing home identity survives."""
import http.cookiejar
import json
import os
import time
from unittest.mock import patch
from updater_api import UpdateBridge, atomic_json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from server import create_server, GameStore, HOTEL_LAYOUT
from world_capture import CaptureStore

from hotel_lobby import HotelLobby, FacadeDirectory, CAPACITY, LEASE, spawn, npc_patrol, NPC_SPEED
from world_capture import CaptureError
from game_accounts import AccountStore, DEFAULT_AVATAR, OPTIONS, password_hash, clean_avatar


def room_model_fixture(change=None):
    """A real embedded, uncompressed GLB 2.0 triangle for private-room tests."""
    import struct
    vertices=struct.pack('<9f',0.,0.,0.,1.,0.,0.,0.,1.,0.)
    g={'asset':{'version':'2.0'},'buffers':[{'byteLength':len(vertices)}],
       'bufferViews':[{'buffer':0,'byteLength':len(vertices)}],
       'accessors':[{'bufferView':0,'componentType':5126,'count':3,'type':'VEC3','min':[0,0,0],'max':[1,1,0]}],
       'meshes':[{'primitives':[{'attributes':{'POSITION':0}}]}],
       'nodes':[{'mesh':0}],'scenes':[{'nodes':[0]}],'scene':0}
    if change:change(g)
    js=json.dumps(g,separators=(',',':')).encode()
    js+=b' '*(-len(js)%4)
    return struct.pack('<IIIII',0x46546c67,2,28+len(js)+len(vertices),len(js),0x4e4f534a)+js+struct.pack('<II',len(vertices),0x004e4942)+vertices


def construction_fence_fixture(world):
    """One original standing/fallen collider on dry, unobstructed terrain."""
    box=[[108.15,0.,49.75],[3.7,2.1,.5]]
    part={'id':'fence:test','asset':'construction-fence','bounds':box,
          'position':[110.,0.,50.],'yaw':0.,'hp':100}
    site={'id':'village-construction','kind':'construction-site','hp':100,
          'bounds':[[100.,0.,40.],[20.,10.,20.]],'parts':[part],
          'colliders':[{'id':part['id'],'kind':'construction-part','asset':part['asset'],'bounds':box,'hp':100}]}
    world.village.construction=site;world.village.rows[site['id']]=site
    world.load_construction_edits()
    return site,part

class GameOnlyTest(unittest.TestCase):
    def test_manual_service_ownership_and_resume(self):
        from free_world import FreeWorld
        from world_capture import CaptureError
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp)
            traffic=world.traffic
            for key in ('tow-service','ambulance'):
                service=traffic.manual_service(key)
                self.assertIsNotNone(service)
                service.phase='idle';service.speed=0.;service.hp=100
                if key=='tow-service':service.target=None
                else:service.patient=None
                car=traffic.manual_service_car(key,service,traffic.last)
                car.update(owner='test',seatSlot=1)
                service.manualCar=car;traffic.cars[key]=car
                self.assertFalse(service.blocks(*service.bounds()))
                with self.assertRaises(CaptureError):traffic.manual_service_car(key,service,traffic.last)
                car['position'][0]+=.5
                traffic.sync_manual_services()
                self.assertEqual(service.position,car['position'])
                self.assertEqual(service.snapshot()['phase'],'manual')
                car['owner']=None
                traffic.sync_manual_services()
                self.assertNotIn(key,traffic.cars)
                self.assertEqual(service.snapshot()['phase'],'idle')
                self.assertIsNone(service.manualCar)

    def test_construction_earth_conservation(self):
        from free_world import FreeWorld
        from free_terrain import H,STEP,N
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp)
            world.village.construction={'bounds':[[0,0,0],[20,10,20]],'parts':[],'colliders':[]}
            world.load_construction_edits()
            world.traffic.cars.clear()
            c={'id':'test-excavator','bucketSoil':0}
            k=round((10+H)/STEP)*N+round((10+H)/STEP)
            world.terrain.heights[k]=0
            self.assertTrue(world.excavate(c,[10,0,10],'dig'))
            self.assertEqual(world.terrain.heights[k],-12)
            self.assertEqual(c['bucketSoil'],12)
            self.assertTrue(world.excavate(c,[10,0,10],'dump'))
            self.assertEqual(world.terrain.heights[k],0)
            self.assertEqual(c['bucketSoil'],0)
            self.assertFalse(world.excavate(c,[.5,0,.5],'dig'))

    def test_shared_day_sleep_consensus_and_room_preview(self):
        from free_world import SharedDay,FreeWorld,L
        now=[0.];wall=[L['daySeconds']*.92];saved=[]
        day=SharedDay(lambda:now[0],lambda:wall[0],save=saved.append)
        day.poll('a',False,set());day.poll('b',False,set())
        self.assertEqual(day.poll('a',True,set())['sleepCount'],1)
        now[0]=3.
        self.assertTrue(day.poll('a',True,set())['night'])
        self.assertTrue(day.poll('b',True,{'c'})['night'])
        now[0]=6.
        self.assertFalse(day.poll('a',True,{'c'})['skipped'])
        day.poll('a',True,set())
        now[0]=9.
        result=day.poll('b',True,set())
        self.assertTrue(result['skipped']);self.assertAlmostEqual(result['dayPhase'],7/24)
        self.assertEqual(result['sleepCount'],0);self.assertEqual(len(saved),1)
        self.assertFalse(day.poll('a',True,set())['skipped'])
        day=SharedDay(lambda:now[0],lambda:wall[0])
        day.poll('a',True,set());now[0]+=3
        self.assertTrue(day.poll('a',True,set())['skipped'])
        day=SharedDay(lambda:now[0],lambda:wall[0])
        day.poll('a',False,set());day.poll('b',False,set());now[0]+=16
        self.assertEqual(day.poll('a',True,set())['online'],1)
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0])
            world.day.wall=lambda:wall[0]
            data=world.hotel_poll('a',False,set(),True)
            self.assertIn('terrain',data['view']);self.assertIn('scenery',data['view'])
            self.assertNotIn('lease',data['view']);self.assertFalse(world.players)
            self.assertNotIn('terrain',world.hotel_poll('a',False,set(),True,data['view']['revision'])['view'])
            clock=world.hotel_poll('a',False,set())
            self.assertNotIn('view',clock)
            seen=world.day.rooms['a']['seen'];generation=world.day.generation
            preview=world.hotel_preview('a',set(),-1)
            self.assertIn('terrain',preview);self.assertNotIn('lease',preview)
            self.assertEqual(preview['dayPhase'],clock['dayPhase'])
            self.assertEqual(world.day.rooms['a']['seen'],seen)
            self.assertEqual(world.day.generation,generation)
            self.assertNotIn('terrain',world.hotel_preview('a',set(),preview['revision']))
            with self.assertRaises(CaptureError):world.hotel_preview('not-present',set(),-1)
            with self.assertRaises(CaptureError):world.hotel_preview('a',{'a'},-1)
            world.enter('b',{'slot':1,'nickname':'Other','avatar':DEFAULT_AVATAR})
            self.assertEqual(world.hotel_poll('a',True,set())['online'],2)
            with self.assertRaises(CaptureError):world.hotel_poll('b',True,set())
            world.disconnect('b');world.hotel_poll('a',True,set());now[0]+=3
            self.assertTrue(world.hotel_poll('a',True,set())['skipped'])
            self.assertAlmostEqual(FreeWorld(tmp,lambda:now[0]).day.offset,world.day.offset)

    def test_traffic_routes_vehicle_ownership_and_driving(self):
        from free_world import FreeWorld
        from free_traffic import car_intersects, car_bounds, local_point, MAX_SPEED
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0])
            a=world.enter('a',{'slot':0,'nickname':'Driver A','avatar':DEFAULT_AVATAR})
            b=world.enter('b',{'slot':1,'nickname':'Driver B','avatar':DEFAULT_AVATAR})
            ordinary=[c for c in a['vehicles'] if not c.get('maintenanceService') and not c.get('police') and not c.get('fireEngine')]
            engines=[c for c in a['vehicles'] if c.get('fireEngine')]
            self.assertEqual({c['id'] for c in engines},{'fire-engine-1','fire-engine-2'})
            self.assertEqual(sum(bool(c['fireDuty']) for c in engines),1)
            self.assertEqual([c['id'] for c in b['vehicles'] if c.get('fireEngine')],[c['id'] for c in engines])
            police=[c for c in a['vehicles'] if c.get('police')]
            self.assertEqual({c['id'] for c in police},{'police-station-1','police-station-2','police-patrol-1','police-patrol-2'})
            self.assertEqual(sum(c['npc'] and c['patrol'] for c in police),2)
            repairs=[c for c in a['vehicles'] if c.get('maintenanceService')]
            self.assertEqual(len(ordinary),15)
            self.assertEqual({c['id'] for c in ordinary},
                             {'car-'+str(i) for i in range(1,12)} | {'bus-1','bus-2','commute-car-1','commute-car-2'})
            self.assertEqual([c['id'] for c in ordinary if c.get('publicBus')],['bus-1','bus-2'])
            self.assertEqual(len(repairs),1)
            repair=repairs[0];transport=world.maintenance.transport
            self.assertEqual((repair['id'],repair['kind'],repair['assetModel']),('car-12','road-truck','road-truck'))
            self.assertEqual(repair['maintenancePhase'],'idle')
            self.assertEqual(repair['maintenanceCrew'],[-620,-621])
            self.assertEqual(repair['passengerSlot'],-621)
            self.assertIs(world.traffic.cars[repair['id']],transport.car)
            self.assertEqual([n['slot'] for n in transport.members],repair['maintenanceCrew'])
            self.assertTrue(transport.aboard())
            self.assertFalse(any(n['slot'] in repair['maintenanceCrew'] for n in world.village.npcs))
            # A second player observes the same convoy, without another car
            # or duplicate on-foot identities beside its seated occupants.
            self.assertEqual([c['id'] for c in b['vehicles'] if c.get('maintenanceService')],[repair['id']])
            self.assertEqual(sum(c['kind']=='taxi' for c in a['vehicles']),3)
            self.assertEqual({c['assetModel'] for c in a['vehicles']},{'boxy-off-roader','grand-tourer','luxury-suv','mid-engine-supercar','muscle-coupe','fire-engine','road-truck','city-shuttle'})
            self.assertTrue(all(c['assetModel']=='luxury-suv' for c in a['vehicles'] if c['kind']=='taxi'))
            self.assertEqual(len(world.traffic.routes),7)
            self.assertTrue(all(r.length>300 for r in world.traffic.routes))
            taxi=world.traffic.cars['car-11']
            self.assertTrue(taxi['parked'])
            self.assertEqual(taxi['kind'],'taxi')
            self.assertFalse(car_intersects([0,0,0],0,[3.1,0,0],math.pi))
            self.assertTrue(car_intersects([0,0,0],0,[1,0,0],math.pi/2))
            self.assertTrue(world.blocked(taxi['position']))
            # Position the authenticated test clients beside the waiting taxi.
            row=world.players['a'];other=world.players['b']
            p=taxi['position'][:];heading=taxi['yaw']
            row['position']=local_point(p,heading,2.,0.);row['position'][1]=0.
            other['position']=local_point(p,heading,2.,1.1);other['position'][1]=0.
            def req(who,session,action,**kw):
                return world.request(who,{'action':action,'lease':session['lease'],'life':world.players[who]['life'],**kw})
            entered=req('a',a,'vehicle_enter',id=taxi['id'])
            self.assertEqual(entered['vehicle'],taxi['id'])
            self.assertEqual(taxi['owner'],'a')
            self.assertFalse(taxi['npc'])
            self.assertFalse(entered['departedDrivers'])
            self.assertTrue(any(n.get('driverCar')==taxi['id'] for n in entered['npcs']))
            self.assertIsNone(row['weapon'])
            with self.assertRaises(CaptureError):req('b',b,'vehicle_enter',id=taxi['id'])
            # The second authenticated player may ride, but cannot steer or
            # replace the driver. Exiting must not release the driver's seat.
            boarded=req('b',b,'vehicle_ride',id=taxi['id'])
            self.assertEqual(boarded['vehicleRole'],'passenger')
            self.assertEqual(taxi['passenger'],'b')
            self.assertEqual(taxi['owner'],'a')
            self.assertEqual(next(x for x in boarded['vehicles'] if x['id']==taxi['id'])['passengerSlot'],1)
            previous=list(taxi['input'])
            rejected=req('b',b,'drive_input',vehicleId=taxi['id'],driveSeq=99,drive=[1,1],horn=True)
            self.assertFalse(rejected['applied']);self.assertEqual(taxi['input'],previous)
            passenger=req('b',b,'update',drive=[1.,1.],horn=True)
            self.assertFalse(next(x for x in passenger['vehicles'] if x['id']==taxi['id'])['horn'])
            self.assertEqual(taxi['input'],previous)
            with self.assertRaises(CaptureError):req('b',b,'taxi_destination',destination=[0,0])
            self.assertIsNone(req('b',b,'vehicle_exit')['vehicle'])
            self.assertIsNone(taxi.get('passenger'));self.assertEqual(taxi['owner'],'a')
            with self.assertRaises(CaptureError):req('a',a,'sit',id='missing')
            with self.assertRaises(CaptureError):req('a',a,'update',drive=[10,0])
            other['position']=[0.,0.,146.]
            req('a',a,'update',drive=[1.,0.])
            for _ in range(6):
                now[0]+=.20;result=req('a',a,'update',drive=[1.,0.])
            self.assertGreater(taxi['speed'],0)
            self.assertLessEqual(taxi['speed'],MAX_SPEED)
            forward=-(taxi['position'][0]-p[0])*math.sin(heading)-(taxi['position'][2]-p[2])*math.cos(heading)
            self.assertGreater(forward,.5)
            self.assertEqual(result['position'],taxi['position'])
            peer=req('b',b,'update',position=other['position'],yaw=0.)
            self.assertEqual(next(x for x in peer['peers'] if x['slot']==0)['vehicle'],taxi['id'])
            self.assertEqual(next(x for x in peer['vehicles'] if x['id']==taxi['id'])['driverSlot'],0)
            req('a',a,'update',drive=[0.,0.],handbrake=True)
            for _ in range(6):
                now[0]+=.20;req('a',a,'update',drive=[0.,0.],handbrake=True)
            exited=req('a',a,'vehicle_exit')
            self.assertIsNone(exited['vehicle'])
            self.assertIsNone(taxi['owner'])
            self.assertFalse(world.blocked(exited['position']))
            req('a',a,'vehicle_enter',id=taxi['id'])
            world.disconnect('a')
            self.assertIsNone(taxi['owner'])
            self.assertEqual(taxi['speed'],0.)
            self.assertNotIn('a',world.players)


    def test_sequenced_drive_commands_and_independent_world_clock(self):
        import time
        from free_world import FreeWorld
        from free_traffic import _chassis_axes,_frame_edges,chassis_frame,frame_edges,chassis_overlap
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0])
            a=world.enter('a',{'slot':0,'nickname':'Driver','avatar':DEFAULT_AVATAR})
            row=world.players['a'];car=world.traffic.cars['car-11']
            p=car['position'][:];row['position']=[p[0]+2.,0.,p[2]]
            def req(action,**extra):
                return world.request('a',{'action':action,'lease':a['lease'],'life':row['life'],**extra})
            req('vehicle_enter',id=car['id'])
            result=req('drive_input',vehicleId=car['id'],driveSeq=3,drive=[1.,1.],handbrake=False)
            self.assertEqual(result,{'applied':True,'driveAck':3,'shotEvents':[],'shotCursor':0})
            self.assertEqual(car['input'],[1.,1.])
            # Full state requests can finish after a more recent command.
            req('update',vehicleId=car['id'],driveSeq=2,drive=[-1.,-1.],handbrake=True)
            self.assertEqual(car['input'],[1.,1.]);self.assertFalse(car['handbrake'])
            observed=req('observe',drive=[0.,0.],handbrake=True,driveSeq=99)
            self.assertEqual(observed['driveAck'],3);self.assertEqual(car['input'],[1.,1.]);self.assertFalse(car['handbrake'])
            self.assertFalse(req('drive_input',vehicleId='other',driveSeq=4,drive=[-1.,0.])['applied'])
            self.assertTrue(req('drive_input',vehicleId=car['id'],driveSeq=4,drive=[0.,0.],handbrake=True)['applied'])
            self.assertEqual(car['input'],[0.,0.]);self.assertTrue(car['handbrake'])
            self.assertEqual(req('update',vehicleId=car['id'],driveSeq=4,drive=[1.,1.])['driveAck'],4)
            self.assertEqual(car['input'],[0.,0.])
            self.assertTrue(req('drive_input',vehicleId=car['id'],driveSeq=5,drive=[1.,0.],handbrake=True)['applied'])
            self.assertEqual(car['input'],[1.,0.]);self.assertTrue(car['handbrake'])
            # Same immutable hull and exact angles reuse collision axes.
            f=chassis_frame([0.,0.,0.],.4,{'bodyPhysics':True,'pitch':.15,'roll':-.10})
            _frame_edges.cache_clear()
            self.assertEqual(frame_edges(f),frame_edges(f))
            self.assertEqual(_frame_edges.cache_info().hits,1)
            self.assertTrue(chassis_overlap(f,f))
            _chassis_axes.cache_clear()
            self.assertEqual(_chassis_axes(.4,.15,-.1),_chassis_axes(.4,.15,-.1))
            self.assertEqual(_chassis_axes.cache_info().hits,1)
        # A real thread advances the game with no HTTP traffic.
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp)
            world.enter('a',{'slot':0,'nickname':'Driver','avatar':DEFAULT_AVATAR})
            initial=world.traffic.simulation_time()
            world.start_simulation()
            try:
                deadline=time.monotonic()+3.
                while world._tick_count<3 and time.monotonic()<deadline:time.sleep(.02)
                self.assertGreaterEqual(world._tick_count,3)
                with world.lock:
                    self.assertGreater(world.traffic.simulation_time(),initial+.09)
                    self.assertEqual(world.simulation_timing['clock'],'fixed')
                    self.assertEqual(world.simulation_timing['tickHz'],20)
            finally:world.stop_simulation()
            self.assertFalse(world._simulation_active)
            self.assertIsNone(world._simulation_thread)

    def test_player_vehicle_enters_water_sinks_and_releases_driver(self):
        from free_world import FreeWorld
        from free_traffic import HEIGHT,recovery_at,vehicle_condition,reset_motion
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0])
            session=world.enter('a',{'slot':0,'nickname':'Lake test','avatar':DEFAULT_AVATAR})
            row=world.players['a'];traffic=world.traffic
            car=traffic.cars['car-11'];lake=world.terrain.doc['lakes'][0]
            self.assertGreater(traffic.water_depth(lake['x'],lake['z']),HEIGHT+.5)
            static=traffic.static(world);start=None
            for sign in (-1,1):
                for axis in (0,2):
                    for j in range(80,35,-1):
                        x,z=lake['x'],lake['z']
                        if axis==0:x+=sign*lake['rx']*j/100
                        else:z+=sign*lake['rz']*j/100
                        depth=traffic.water_depth(x,z)
                        if not .02<depth<.30:continue
                        p=[x,world.terrain.height(x,z)+.085,z]
                        yaw=sign*math.pi/2 if axis==0 else (0. if sign>0 else math.pi)
                        if not traffic.occupied(world,car,p,yaw,static,walkers=False,allow_water=True):
                            start=(p,yaw);break
                    if start:break
                if start:break
            self.assertIsNotNone(start,'actual lake has a clear shallow entry')
            p,yaw=start
            car.update(position=p[:],yaw=yaw,owner='a',ownerLife=row['life'],seatSlot=0,npc=False,parked=False,speed=3.,input=[1.,0.],inputAt=now[0])
            reset_motion(car);car['speed']=3.
            row.update(vehicle=car['id'],position=p[:],yaw=yaw)
            old_life=row['life'];states=[];entry_y=None;notice=[]
            for _ in range(40):
                now[0]+=.20
                result=world.request('a',{'action':'update','lease':session['lease'],'life':row['life'],
                    'drive':[1.,0.],'position':row['position'][:],'yaw':row['yaw'],'stance':'walk','weapon':None})
                state=vehicle_condition(car);states.append(state);notice.append(result['notice'])
                if state=='sinking':
                    entry_y=car['position'][1] if entry_y is None else entry_y
                    self.assertEqual(next(c for c in result['vehicles'] if c['id']==car['id'])['rpm'],0)
                if state in ('submerged','flooded'):break
            self.assertIn('sinking',states)
            self.assertEqual(vehicle_condition(car),'submerged',car)
            self.assertLess(car['position'][1],entry_y-.7)
            self.assertLess(car['position'][1]+HEIGHT,car['sinkLevel'])
            self.assertAlmostEqual(car['position'][1],world.terrain.height(car['position'][0],car['position'][2])+.085)
            self.assertIsNone(row['vehicle']);self.assertGreater(row['life'],old_life)
            self.assertIsNone(recovery_at(car));self.assertIsNone(car['fireAt']);self.assertIsNone(car['explodedAt'])
            self.assertTrue(any('sinkt' in n for n in notice))
            with self.assertRaises(CaptureError):traffic.enter(world,'a',row,{'id':car['id']},now[0])
            with self.assertRaises(CaptureError):traffic.repair(world,row,{'id':car['id']})
            self.assertEqual(car['hp'],0)

    def test_hotel_tv_config(self):
        from server import hotel_tv_config, configured_hotel_tv
        self.assertEqual(hotel_tv_config(' Abc_def-123 ')['youtubeVideoId'],'Abc_def-123')
        for bad in (None,'','https://youtube.com/watch?v=Abc_def-123','abc','Abc_def-123?','<script>','x'*12):
            self.assertIsNone(hotel_tv_config(bad)['youtubeVideoId'])
        rect='[0,0.9,-0.2,0.8,0.45,3.14159]'
        self.assertEqual(hotel_tv_config(None,'https://media.example.invalid/live.webm',rect)['mediaOrigin'],'https://media.example.invalid')
        for bad in ('http://media.example.invalid/live','https://u:p@media.example.invalid/live','https://media.example.invalid/live#x','https://media.example.invalid;evil/live'):
            self.assertIsNone(hotel_tv_config(None,bad,rect)['directMedia'])
        self.assertIsNone(hotel_tv_config(None,'https://media.example.invalid/live','[0,0,0,99,1,0]')['directMedia'])
        self.assertTrue(hotel_tv_config(None,'https://media.example.invalid/live.webm')['autoScreen'])
        from unittest.mock import patch
        with patch.dict(os.environ,{'SECOND_LIVE_TV_MEDIA_URL':'','SECOND_LIVE_TV_SCREEN':''}):
            config=configured_hotel_tv()
            self.assertTrue(config['autoScreen']);self.assertTrue(config['loop'])
            self.assertEqual(config['mediaOrigin'],'https://upload.wikimedia.org')

    def test_arcade_drivetrain_gears_brakes_and_grip(self):
        from vehicle_handling import PROFILES, drive_step, reset_motion, profile, road_grip, road_segments
        def run(c,steps,gas,turn=0.,brake=False,surface=1.):
            gears=[];rpms=[];speeds=[]
            for _ in range(steps):
                v,yaw,dx,dz,_=drive_step(c,gas,turn,brake,.05,surface)
                c.update(speed=v,yaw=yaw)
                self.assertTrue(all(math.isfinite(x) for x in (v,yaw,dx,dz,c['rpm'],c['slip'])))
                gears.append(c['gear']);rpms.append(c['rpm']);speeds.append(v)
            return gears,rpms,speeds
        for model in PROFILES:
            c=dict(assetModel=model,speed=0.,yaw=0.,hp=100,steer=0.,fireAt=None);reset_motion(c)
            gears,rpms,speeds=run(c,600,1.)
            self.assertGreaterEqual(max(gears),4)
            self.assertGreaterEqual(c['shiftSeq'],3)
            self.assertLessEqual(max(speeds),profile(c)[0]+1e-6)
            self.assertTrue(any(rpms[i]<rpms[i-1]-100 and gears[i]>=gears[i-1] for i in range(1,len(rpms))))
            old=c['speed'];run(c,5,0.);self.assertGreater(c['speed'],0.);self.assertLess(c['speed'],old)
            run(c,100,-1.);self.assertLess(c['speed'],0.);self.assertEqual(c['gear'],-1)
            run(c,30,0.,brake=True);self.assertEqual(c['speed'],0.)
        c=dict(assetModel='grand-tourer',speed=0.,yaw=0.,hp=100,steer=0.);reset_motion(c)
        run(c,10,0.,1.);self.assertEqual(c['yaw'],0.)
        run(c,60,1.);run(c,20,1.,1.);self.assertLess(abs(c['yawRate'])*c['speed'],9.)
        road=road_segments({'roads':[{'points':[[0,0],[0,20]],'width':6}]})
        self.assertEqual(road_grip(road,0,10),1.)
        self.assertLess(road_grip(road,10,10),1.)

    def test_tire_adhesion_and_real_skid_states(self):
        from vehicle_handling import PROFILES,drive_step,reset_motion,tire_snapshot
        def car(model,v):
            c=dict(assetModel=model,speed=v,yaw=0.,hp=100,steer=0.)
            reset_motion(c);return c
        def step(c,gas=0.,turn=0.,hand=False,surface=1.,emergency=False):
            v,yaw,dx,dz,brake=drive_step(c,gas,turn,hand,.05,surface,emergency)
            c.update(speed=v,yaw=yaw)
            self.assertTrue(all(math.isfinite(x) for x in (v,yaw,dx,dz,c['slip'],*tire_snapshot(c)['wheelSkid'])))
            return brake
        for model in PROFILES:
            c=car(model,6.)
            # Steering alone, a gentle curve and normal brake lights do not
            # create dark road marks.
            for i in range(20):
                step(c,.25,.35)
                self.assertEqual(tire_snapshot(c)['wheelSkid'],[0.]*4,model)
            self.assertGreater(abs(c['yaw']),.02)
            c=car(model,7.)
            self.assertTrue(step(c,-.12,.15))
            self.assertEqual(c['wheelSkid'],[0.]*4)
            self.assertFalse(c['skidRoad'])
            # Explicit handbrake creates rear lock while the front rolls.
            c=car(model,14.)
            self.assertTrue(step(c,0.,0.,True))
            self.assertEqual(c['wheelSkid'][:2],[0.]*2)
            self.assertGreater(min(c['wheelSkid'][2:]),.20)
            self.assertTrue(c['skidRoad'])
            c=car(model,14.)
            step(c,0.,0.,True,.69)
            self.assertFalse(c['skidRoad'])
            c=car(model,14.)
            c.update(bodyPhysics=True,wheelContact=[True,False,True,False],traction=.5)
            step(c,0.,0.,True)
            self.assertEqual(c['wheelSkid'][1::2],[0.,0.])
            c.update(airborne=True,wheelContact=[False]*4)
            step(c,-1.,1.,True)
            self.assertEqual(tire_snapshot(c)['wheelSkid'],[0.]*4)
            self.assertFalse(tire_snapshot(c)['skidRoad'])
            c=car(model,12.)
            step(c,0.,0.,False,1.,True)
            self.assertEqual(c['wheelSkid'],[0.]*4)
        # High-speed full-lock cornering can actually saturate the tires,
        # unlike the gentle curve. Check loss of lateral grip, not a key.
        c=car('muscle-coupe',22.)
        for _ in range(16):step(c,.5,1.)
        self.assertLessEqual(abs(c['speed']*c['yawRate']),9.0)
        self.assertGreater(c['slip'],.05)

    def test_npc_taxi_destination_and_release(self):
        from free_world import FreeWorld
        from game_accounts import DEFAULT_AVATAR
        with tempfile.TemporaryDirectory() as tmp:
            now=[100.]
            w=FreeWorld(tmp,lambda:now[0])
            session=w.enter('rider',{'slot':0,'nickname':'Rider','avatar':DEFAULT_AVATAR})
            row=w.players['rider'];t=w.traffic
            car=next(c for c in t.cars.values() if t.taxi_available(c))
            car['speed']=0.
            p=t.safe_exit(w,car,'rider');self.assertIsNotNone(p)
            row['position']=p
            t.ride(w,'rider',row,{'id':car['id']},now[0])
            self.assertEqual(row['vehicleRole'],'passenger');self.assertTrue(car['taxiWait']);self.assertTrue(car['npc'])
            route=t.routes[car['route']];x,z,_=route.sample(car['d']+24)
            t.taxi_destination(w,'rider',row,{'destination':[x,z]},now[0])
            self.assertIsNotNone(car.get('taxiDropoffD'));self.assertFalse(car['taxiWait'])
            self.assertLessEqual(math.dist(car['taxiDestination'],[x,z]),55)
            with self.assertRaises(CaptureError):t.taxi_destination(w,'rider',row,{'destination':[151,0]},now[0])
            w.disconnect('rider')
            self.assertIsNone(car.get('passenger'));self.assertIsNone(car.get('taxiDropoffD'));self.assertTrue(car['npc'])

    def test_walk_sync_only_returns_players_and_checks_movement(self):
        from free_world import FreeWorld
        from game_accounts import DEFAULT_AVATAR
        with tempfile.TemporaryDirectory() as tmp:
            now=[100.]
            w=FreeWorld(tmp,lambda:now[0])
            a=w.enter('a',{'slot':0,'nickname':'A','avatar':DEFAULT_AVATAR})
            w.enter('b',{'slot':1,'nickname':'B','avatar':DEFAULT_AVATAR})
            row=w.players['a'];pos=row['position'][:]
            now[0]+=.1
            r=w.request('a',{'action':'walk_sync','lease':a['lease'],'life':row['life'],'position':pos,'yaw':.2,'stance':'walk','weapon':None})
            self.assertFalse(r['corrected']);self.assertEqual(len(r['peers']),1)
            self.assertIn('motionTime',r['peers'][0]);self.assertNotIn('revision',r);self.assertNotIn('vehicles',r)
            r=w.request('a',{'action':'walk_sync','lease':a['lease'],'life':row['life'],'position':[pos[0]+30,pos[1],pos[2]],'yaw':0.,'stance':'walk','weapon':None})
            self.assertTrue(r['corrected']);self.assertEqual(r['position'],pos)
            self.assertNotIn('avatar',r['peers'][0]);self.assertEqual(r['online'],2)
            now[0]+=.05
            next_pos=[pos[0],pos[1],pos[2]-.15]
            r=w.request('a',{'action':'walk_sync','lease':a['lease'],'life':row['life'],'position':next_pos,'yaw':.3,'stance':'walk','weapon':None})
            self.assertFalse(r['corrected']);self.assertEqual(r['position'],next_pos)
            b=w.players['b']
            remote=w.request('b',{'action':'walk_sync','lease':b['lease'],'life':b['life'],'position':b['position'][:],'yaw':0.,'stance':'walk','weapon':None})
            self.assertEqual(remote['peers'][0]['position'],next_pos)
            self.assertEqual(remote['peers'][0]['yaw'],.3)
            now[0]+=.05
            observed=w.request('a',{'action':'observe','lease':a['lease'],'life':row['life'],'position':[pos[0]+30,pos[1],pos[2]],'revision':w.revision})
            self.assertEqual(observed['position'],next_pos);self.assertEqual(row['position'],next_pos)
            self.assertFalse(observed['corrected']);self.assertIn('vehicles',observed)

    def test_walk_trail_validates_actual_corner_and_keeps_safe_progress(self):
        from free_world import FreeWorld
        w=object.__new__(FreeWorld)
        w.walk_solids=lambda:[]
        # An obstacle intersects the diagonal chord, not the sampled route.
        w.blocked=lambda p,height,solids: .08<p[0]<.16 and .08<p[2]<.16
        points=[[0.,0.,0.],[.2,0.,0.],[.2,0.,.2],[.4,0.,.2],[.4,0.,.4]]
        data={'life':1,'position':points[-1],'yaw':0.,'stance':'walk','weapon':None,'walkTrail':points}
        row={'life':1,'move_at':0.,'position':points[0][:]}
        self.assertFalse(w.update(row,data,.15))
        self.assertEqual(row['position'],points[-1])
        w.blocked=lambda p,height,solids:p[0]>.3
        row={'life':1,'move_at':0.,'position':points[0][:]}
        self.assertTrue(w.update(row,data,.15))
        self.assertEqual(row['position'],points[2])
        self.assertEqual(row['correctionReason'],'walk-contact')
        self.assertIsNone(w.validated_walk_trail(points[0],[30.,0.,0.],[points[0],[30.,0.,0.]],.05))
        self.assertIsNone(w.validated_walk_trail(points[0],points[-1],points[1:],.15))

    def test_remote_shot_event_excludes_sender_and_expires(self):
        from free_world import FreeWorld
        from game_accounts import DEFAULT_AVATAR
        with tempfile.TemporaryDirectory() as tmp:
            now=[100.]
            w=FreeWorld(tmp,lambda:now[0])
            a=w.enter('a',{'slot':0,'nickname':'A','avatar':DEFAULT_AVATAR})
            b=w.enter('b',{'slot':1,'nickname':'B','avatar':DEFAULT_AVATAR})
            ra=w.players['a'];rb=w.players['b']
            ra.update(shield=0.,weapon='pistol',pulse_at=0.)
            now[0]+=1.
            result=w.request('a',{'lease':a['lease'],'action':'pulse','life':ra['life'],'weapon':'pistol','direction':[0.,0.,-1.]})
            self.assertEqual(result['shotEvents'],[])
            peer=w.snapshot('b',rb)
            self.assertEqual(peer['shotEvents'][0]['weapon'],'pistol')
            self.assertEqual(peer['shotEvents'][0]['shot'],{k:result['shot'][k] for k in ('origin','direction','distance','impact')})
            self.assertEqual(peer['shotCursor'],1)
            now[0]+=2.
            self.assertEqual(w.snapshot('b',rb)['shotEvents'],[])

    def test_street_furniture_damage_persists(self):
        from free_world import FreeWorld
        import tempfile
        from pathlib import Path
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(Path(tmp))
            lamps=[p for p in world.street_solids() if p['asset']=='street-lamp']
            # The eight original village lights keep their numeric save IDs.
            # The new roads and parks have additional namespaced fixtures.
            original={p['id'] for p in lamps if p['id'].removeprefix('lamp:').isdigit()}
            self.assertEqual(original,{'lamp:'+str(i) for i in range(8)})
            keys=['lamp:0',next(p['id'] for p in lamps if p['id'].startswith('lamp:road:'))]
            for key in keys:
                self.assertTrue(world.damage_street_furniture(key,40))
                self.assertEqual(world.street_damage_snapshot()[key],60)
                self.assertTrue(world.damage_street_furniture(key,60))
                self.assertNotIn(key,{p['id'] for p in world.street_solids()})
                self.assertFalse(world.damage_street_furniture(key,1))
            signal=next(p for p in world.street_solids() if p['asset']=='traffic-light')
            world.damage_street_furniture(signal['id'],100)
            self.assertTrue(any(a['state']=='off' and a['hp']==0 for j in world.traffic.flow.snapshot() for a in j['arms']))
            reopened=FreeWorld(Path(tmp))
            for key in keys:self.assertEqual(reopened.street_damage_snapshot()[key],0)
            self.assertEqual(reopened.street_damage_snapshot()[signal['id']],0)

    def test_street_furniture_repair_restores_function_and_defers_occupied_rebuild(self):
        from free_world import FreeWorld, L
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0])
            world.enter('a',{'slot':0,'nickname':'Repair witness','avatar':DEFAULT_AVATAR})
            row=world.players['a']
            lamp=next(p for p in world.street_solids() if p['asset']=='street-lamp')
            signal=next(p for p in world.street_solids() if p['asset']=='traffic-light')
            initial_epoch=world.scene_packet()['epoch']
            world.damage_street_furniture(lamp['id'],100)
            world.damage_street_furniture(signal['id'],100)
            destroyed_epoch=world.scene_packet()['epoch']
            self.assertGreater(destroyed_epoch,initial_epoch)
            targets={p['id']:p for p in world.snapshot('a',row)['streetObjects']}
            self.assertEqual(targets[lamp['id']]['bounds'],lamp['bounds'])
            self.assertEqual(targets[lamp['id']]['hp'],0,'Destroyed originals must remain aimable with R')
            row['position']=lamp['position'][:]
            self.assertFalse(world.repair_street_furniture(lamp['id']),'Do not rebuild through a live player')
            row['position']=[lamp['position'][0]+1.5,lamp['position'][1],lamp['position'][2]]
            b,s=lamp['bounds']
            blocker={'id':90001,'owner':'builder','cell':[0,0,0],'dims':[1,1,1],
                     'model':'fixture','pose':{'p':[b[0]+s[0]/2,b[1],b[2]+s[2]/2],'extent':1.,'rotation':0},'hp':100}
            world.blocks[blocker['id']]=blocker
            self.assertFalse(world.repair_street_furniture(lamp['id']),'Do not overwrite a player build')
            del world.blocks[blocker['id']]
            car=next(iter(world.traffic.cars.values()))
            old_position=car['position'][:]
            car['position']=lamp['position'][:]
            self.assertFalse(world.repair_street_furniture(lamp['id']),'Do not rebuild through a parked vehicle')
            car['position']=old_position
            world.record_impact(lamp['id'],'street',lamp['id'],{'origin':[0,1.5,0],'direction':[1,0,0],'distance':1.},2)
            now[0]+=1
            self.assertEqual(world.repair('a',row,{'id':lamp['id']},now[0]),'Laterne repariert')
            self.assertEqual(lamp['hp'],100)
            self.assertTrue(lamp['solid'])
            self.assertNotIn(lamp['id'],world.street_damage_snapshot())
            self.assertFalse(any(mark['target']==lamp['id'] for mark in world.impact_snapshot()))
            self.assertGreater(world.scene_packet()['epoch'],destroyed_epoch)
            self.assertIn(lamp['id'],{p['id'] for p in world.street_solids()})
            row['position']=[signal['position'][0]+L['reach']+2,0.,signal['position'][2]]
            with self.assertRaises(CaptureError):world.repair('a',row,{'id':signal['id']},now[0]+1)
            row['position']=[signal['position'][0]+1.5,0.,signal['position'][2]]
            now[0]+=2
            self.assertEqual(world.repair('a',row,{'id':signal['id']},now[0]),'Ampel repariert')
            arms=[arm for junction in world.traffic.flow.snapshot() for arm in junction['arms']]
            self.assertTrue(all(arm['state']!='off' and arm['hp']==100 for arm in arms))
            self.assertFalse(world.repair_street_furniture(lamp['id']))
            reopened=FreeWorld(tmp,lambda:now[0])
            self.assertEqual(reopened.street_furniture[lamp['id']]['hp'],100)
            self.assertEqual(reopened.street_furniture[signal['id']]['hp'],100)
            self.assertNotIn(lamp['id'],reopened.street_damage_snapshot())

    def test_repair_crew_restores_street_objects_after_real_walk_and_safe_retry(self):
        from free_world import FreeWorld
        from village_maintenance import QUIET_SECONDS
        for asset,damage,occupied in [('street-lamp',35,False),('traffic-light',100,False),('street-lamp',100,True)]:
            with self.subTest(asset=asset,damage=damage,occupied=occupied),tempfile.TemporaryDirectory() as tmp:
                now=[100.];world=FreeWorld(tmp,lambda:now[0])
                world.enter('a',{'slot':0,'nickname':'Witness','avatar':DEFAULT_AVATAR})
                part=next(p for p in world.street_furniture.values() if p['asset']==asset)
                b,size=part['bounds'];center=[b[i]+size[i]/2 for i in range(3)]
                worker=world.village.npcs[0];world.village.npcs=[worker]
                approaches=[]
                for i in range(16):
                    angle=i*math.pi/8;x=center[0]+3*math.cos(angle);z=center[2]+3*math.sin(angle)
                    q=[x,world.village.walk_height(x,z),z]
                    if not world.blocked(q):approaches.append(q)
                self.assertTrue(approaches)
                worker.update(position=approaches[0],home=approaches[0][:],target=None)
                start=worker['position'][:];witness=[center[0]+6,0.,center[2]+5]
                world.players['a']['position']=[center[0],world.village.walk_height(center[0],center[2]),center[2]] if occupied else witness
                world.damage_street_furniture(part['id'],damage)
                crew=world.maintenance;crew.schedule(now[0]+QUIET_SECONDS-.1)
                self.assertIsNone(crew.job,'New damage must settle before a visible repair starts')
                now[0]+=QUIET_SECONDS+.1;seen=set();deferred=False
                # This uses actual world collision, vehicle occupancy, worker
                # motion and the real work timer; no path/physics mocks.
                for _ in range(1800):
                    now[0]+=.05;crew.schedule(now[0]);crew.step(worker,now[0],.05)
                    if worker['moving']:seen.add('walking')
                    if worker['activity']=='repair':seen.add('repair')
                    if occupied and part['id'] in crew.retry and not deferred:
                        self.assertEqual(part['hp'],0)
                        deferred=True;world.players['a']['position']=witness
                    if part['hp']==100:break
                self.assertEqual(seen,{'walking','repair'})
                self.assertNotEqual(worker['position'],start)
                self.assertEqual(part['hp'],100,crew.snapshot())
                self.assertEqual(deferred,occupied)
                self.assertEqual(FreeWorld(tmp,lambda:now[0]).street_furniture[part['id']]['hp'],100)

    def test_repair_crew_reaches_distant_signal(self):
        from free_world import FreeWorld
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0])
            world.enter('witness',{'slot':0,'nickname':'Witness','avatar':DEFAULT_AVATAR})
            world.players['witness']['position']=[90.,0.,90.]
            # Exercise the pedestrian planner with the original village
            # residents. Police posted at the new depot would be only 33 m
            # away and would turn this into another local repair test.
            world.village.npcs=[n for n in world.village.npcs if -105<=n['slot']<=-100]
            self.assertEqual(len(world.village.npcs),6)
            part=next(p for p in world.street_furniture.values()
                      if p['asset']=='traffic-light' and p['id'].endswith(':hotel-link'))
            starts={n['slot']:n['position'][:] for n in world.village.npcs}
            world.damage_street_furniture(part['id'],100)
            now[0]+=9.;seen=set();worker=None
            for _ in range(2600):
                now[0]+=.05;world.maintenance.schedule(now[0])
                worker=world.maintenance.worker()
                if worker:
                    world.maintenance.step(worker,now[0],.05)
                    if worker['moving']:seen.add('walking')
                    if worker['activity']=='repair':seen.add('repair')
                if part['hp']==100:break
            self.assertEqual(part['hp'],100,'A fixture outside the old62m scan radius stays broken')
            self.assertEqual(seen,{'walking','repair'})
            self.assertGreater(math.dist(starts[worker['slot']],part['position']),62.)
            self.assertGreater(math.dist(starts[worker['slot']],worker['position']),62.)
            self.assertLess(math.dist(worker['position'],part['position']),4.)
            self.assertEqual(FreeWorld(tmp,lambda:now[0]).street_furniture[part['id']]['hp'],100)

    def test_repair_crew_keeps_roles_and_reassigns_dead_worker(self):
        from free_world import FreeWorld
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0])
            world.enter('witness',{'slot':0,'nickname':'Witness','avatar':DEFAULT_AVATAR})
            part=next(iter(world.street_furniture.values()))
            b,s=part['bounds'];near=[b[0]+1.5,b[1],b[2]]
            base=world.village.npcs[0]
            roles=('staffRole','hospitalRole','driverCar','eventRole','medicalState','medicalInCar','vehicle','seat')
            protected=[{**base,'slot':-900-i,'position':near[:],role:'occupied','activity':'role-work'} for i,role in enumerate(roles)]
            first={**base,'slot':-100,'position':[near[0]+5.,near[1],near[2]],'home':[near[0]+5.,near[1],near[2]]}
            second={**base,'slot':-101,'position':[near[0]+8.,near[1],near[2]],'home':[near[0]+8.,near[1],near[2]]}
            world.village.npcs=protected+[first,second]
            world.damage_street_furniture(part['id'],55);now[0]+=9.
            crew=world.maintenance;crew.schedule(now[0])
            self.assertEqual(crew.worker()['slot'],first['slot'])
            self.assertTrue(all(n['activity']=='role-work' and not n.get('repairJob') for n in protected))
            first['hp']=0;crew.schedule(now[0]+.05)
            self.assertIsNone(crew.job);self.assertNotIn('repairJob',first)
            self.assertEqual(part['hp'],45)
            now[0]+=5.;crew.schedule(now[0])
            self.assertEqual(crew.worker()['slot'],second['slot'])

    def test_hospital_repair_navigation_pool_keeps_upper_floor(self):
        from free_world import FreeWorld
        from village_maintenance import FootRoute,NavigationWorkers,navigation_route
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0]);medical,_=hospital_damage_fixture(world)
            part=next(p for p in medical.interior_parts if p.get('repairFloor')==3 and p.get('furniture'))
            b,s=part['bounds'];start=[b[0]+s[0]/2,part['floorHeight'],b[2]+s[2]+2.]
            self.assertFalse(world.blocked(start))
            world.service_damage.hit_part(medical,part,100,now[0])
            target={'source':'service','part':part,'building':'service:hospital','service':medical}
            options={'part':world.maintenance.navigation_part(target),'precision':.25}
            local=FootRoute(world,start,**options)
            while not local.done:local.advance()
            self.assertTrue(local.path)
            pool=NavigationWorkers(1);world.navigation_workers=pool
            try:
                remote=navigation_route(world,start,**options)
                remote.future.result(timeout=30);remote.advance()
                self.assertEqual(remote.path,local.path)
                self.assertTrue(all(abs(p[1]-part['floorHeight'])<.025 for p in remote.path))
            finally:pool.close()

    def test_handbrake_oversteer_and_recovery(self):
        from vehicle_handling import drive_step, reset_motion
        def car():
            c=dict(assetModel='muscle-coupe',speed=16.,yaw=0.,hp=100,steer=0.)
            reset_motion(c)
            return c
        def run(c,steps,turn,hand,surfaces=None,emergency=False):
            peak=0.
            for _ in range(steps):
                v,yaw,dx,dz,_=drive_step(c,0.,turn,hand,.05,emergency=emergency,surfaces=surfaces)
                c.update(speed=v,yaw=yaw)
                self.assertTrue(all(math.isfinite(x) for x in (v,yaw,dx,dz,c['sideSpeed'],c['yawRate'])))
                peak=max(peak,abs(c['sideSpeed']))
            return peak
        normal=car();run(normal,12,1.,False)
        drift=car();peak=run(drift,12,1.,True)
        self.assertGreater(abs(drift['yaw']),abs(normal['yaw'])+.08)
        self.assertGreater(peak,1.)
        self.assertGreater(drift['wheelLock'][2],.9)
        self.assertEqual(drift['wheelLock'][:2],[0.,0.])
        mirror=car();run(mirror,12,-1.,True)
        self.assertAlmostEqual(mirror['yaw'],-drift['yaw'],places=6)
        straight=car();run(straight,12,0.,True)
        self.assertAlmostEqual(straight['yaw'],0.)
        self.assertAlmostEqual(straight['sideSpeed'],0.)
        release_side=abs(drift['sideSpeed'])
        run(drift,15,0.,False)
        self.assertEqual(drift['wheelLock'],[0.]*4)
        self.assertLess(abs(drift['sideSpeed']),release_side)
        airborne=car();airborne.update(bodyPhysics=True,airborne=True,wheelContact=[False]*4)
        run(airborne,12,1.,True)
        self.assertEqual(airborne['yaw'],0.)

    def test_independent_tire_surfaces_spin_lock_and_launch(self):
        from vehicle_handling import TireSurface,drive_step,reset_motion,tire_snapshot,SURFACE_GRIP
        from types import SimpleNamespace
        atlas=TireSurface({'roads':[{'points':[[0,-20],[0,20]],'width':6}],
                           'paths':[[[10,-20],[10,20]]]},[{'x':20,'z':0,'w':4,'d':6,'kind':'street'}])
        self.assertEqual([atlas.at(x,0) for x in (0,3.3,6,10,20)],['asphalt','gravel','grass','dirt','street'])
        terrain=SimpleNamespace(height=lambda x,z:0.,water=lambda x,z:0.)
        c=dict(assetModel='muscle-coupe',speed=0.,yaw=0.,hp=100,steer=0.)
        reset_motion(c)
        surfaces=atlas.wheels(c,terrain,[2.8,.085,0.],0.)
        self.assertEqual(surfaces,['asphalt','gravel','asphalt','gravel'])
        wet=SimpleNamespace(height=lambda x,z:0.,water=lambda x,z:.5 if x>3 else 0.)
        self.assertEqual(atlas.wheels(c,wet,[2.8,.085,0.],0.),['asphalt','water','asphalt','water'])
        def step(c,gas=1.,hand=False,surfaces=None):
            speed,yaw,*_=drive_step(c,gas,0.,hand,.05,1.,False,0.,surfaces)
            c.update(speed=speed,yaw=yaw)
            return tire_snapshot(c)
        launch=step(c,surfaces=['asphalt']*4)
        self.assertEqual(launch['wheelSpin'][:2],[0.,0.])
        self.assertGreater(max(launch['wheelSpin'][2:]),.05)
        self.assertGreater(launch['wheelRoll'][2],c['speed']+1.)
        reset_motion(c);c['speed']=0.
        loose=step(c,surfaces=['grass']*4)
        self.assertGreater(max(loose['wheelSpin']),max(launch['wheelSpin']))
        self.assertFalse(loose['skidRoad'])
        self.assertEqual(loose['wheelSurface'],['grass']*4)
        reset_motion(c);c['speed']=0.
        split=step(c,surfaces=['asphalt','grass','asphalt','grass'])
        self.assertGreater(split['wheelSpin'][3],split['wheelSpin'][2])
        reset_motion(c);c['speed']=12.
        locked=step(c,0.,True,['asphalt']*4)
        self.assertEqual(locked['wheelLock'][:2],[0.,0.])
        self.assertEqual(locked['wheelLock'][2:],[1.,1.])
        self.assertAlmostEqual(locked['wheelRoll'][2],0.)
        self.assertGreater(locked['wheelRoll'][0],5.)
        c.update(airborne=True,wheelContact=[False]*4)
        self.assertEqual(tire_snapshot(c)['wheelSkid'],[0.]*4)
        self.assertEqual(tire_snapshot(c)['wheelSpin'],[0.]*4)

    def test_tire_burst_heat_puncture_and_repair(self):
        from vehicle_handling import drive_step, reset_motion, update_tire_heat, cool_tires, tire_snapshot
        from vehicle_dynamics import wheel_points
        from free_traffic import vehicle_tire_ray
        from free_world import FreeWorld, ray_box
        c={'assetModel':'muscle-coupe','speed':0.,'yaw':0.,'hp':100,'position':[0.,0.,0.]}
        reset_motion(c)
        for _ in range(200):update_tire_heat(c,[0.,0.,1.,1.],1.,['asphalt']*3+['grass'],.05)
        self.assertEqual(c['wheelBurst'],[False]*4)
        for _ in range(40):update_tire_heat(c,[0.,0.,1.,1.],1.,['asphalt']*3+['grass'],.05)
        self.assertEqual(tire_snapshot(c)['wheelBurst'],[False,False,True,False])
        self.assertEqual(c['tireBurstSeq'],1)
        cool_tires(c,10.)
        self.assertLess(c['wheelHeat'][2],1.)
        self.assertTrue(c['wheelBurst'][2])
        x,z=wheel_points(c)[0]
        t,slot=vehicle_tire_ray(c,[x-2.,.35,z],[1.,0.,0.],5.,ray_box)
        self.assertTrue(math.isfinite(t));self.assertEqual(slot,0)
        self.assertIsNone(vehicle_tire_ray(c,[x-2.,1.3,z],[1.,0.,0.],5.,ray_box)[1])
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:100.)
            car=next(iter(world.traffic.cars.values()))
            car.update(wheelBurst=[False,True,False,False],wheelHeat=[0.,1.,0.,0.],tireBurstSeq=4)
            world.traffic.reset_damage(car)
            self.assertEqual(tire_snapshot(car)['wheelBurst'],[False]*4)
            self.assertEqual(tire_snapshot(car)['tireBurstSeq'],4)
        # Actual drivetrain: stationary intentional rear-drive burnout.
        c={'assetModel':'muscle-coupe','speed':0.,'yaw':0.,'hp':100};reset_motion(c)
        for _ in range(300):
            v,yaw,*_=drive_step(c,1.,0.,True,.05,surfaces=['asphalt']*4);c.update(speed=v,yaw=yaw)
        self.assertEqual(c['wheelBurst'][:2],[False,False])
        self.assertTrue(all(c['wheelBurst'][2:]))
        self.assertLess(abs(c['speed']),1.)
        # All-wheel drive and front-wheel drive must also hold wheelspin
        # while stationary; ordinary braking without throttle never heats.
        from vehicle_dynamics import HANDLING
        for model in HANDLING:
            c={'assetModel':model,'speed':0.,'yaw':0.,'hp':100};reset_motion(c)
            for _ in range(400):
                v,yaw,*_=drive_step(c,1.,0.,True,.05,surfaces=['asphalt']*4);c.update(speed=v,yaw=yaw)
            expected={'rear':[False,False,True,True],'front':[True,True,False,False],'all':[True]*4}[HANDLING[model]['drive']]
            self.assertEqual(c['wheelBurst'],expected,model)
            self.assertEqual(c['tireBurstSeq'],sum(expected))
            self.assertLess(abs(c['speed']),1.)
            self.assertEqual(c['wheelSpin'],[0.]*4)
            self.assertEqual(tire_snapshot(c)['wheelBurst'],expected)
            healthy={'assetModel':model,'speed':0.,'yaw':0.,'hp':100};reset_motion(healthy)
            for _ in range(300):
                v,yaw,*_=drive_step(healthy,0.,0.,True,.05,surfaces=['asphalt']*4);healthy.update(speed=v,yaw=yaw)
            self.assertFalse(any(healthy.get('wheelBurst',[])),model)
            self.assertFalse(any(healthy.get('wheelHeat',[])),model)

    def test_tire_hit_game_request_and_repair_without_body_damage(self):
        from free_world import FreeWorld
        from vehicle_dynamics import wheel_points
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0])
            session=world.enter('a',{'slot':0,'nickname':'Wheel test','avatar':DEFAULT_AVATAR})
            row=world.players['a'];car=world.traffic.cars['car-11']
            world.traffic.cars={car['id']:car};world.village.npcs=[]
            car.update(position=[0.,.085,120.],yaw=0.,speed=0.,npc=False,parked=True,owner=None)
            now[0]+=4.
            row.update(weapon='rifle',stance='walk')
            def fire(slot):
                x,z=wheel_points(car)[slot]
                side=-1 if x<0 else 1
                row['position']=[x+side*2.,0.,120.+z]
                dx=-side*2.;dy=.085+.34-1.58
                n=math.hypot(dx,dy)
                now[0]+=.6
                return world.request('a',{'action':'pulse','lease':session['lease'],'life':row['life'],'weapon':'rifle','direction':[dx/n,dy/n,0.]})
            for slot in (0,0,3):
                shot=fire(slot)
                self.assertEqual(shot['shot']['tireHit']['wheel'],slot)
                self.assertEqual(car['hp'],100)
            self.assertEqual(car['wheelBurst'],[True,False,False,True])
            self.assertEqual(car['tireBurstSeq'],2)
            self.assertEqual(next(v for v in shot['vehicles'] if v['id']==car['id'])['wheelBurst'],car['wheelBurst'])
            world.traffic.reset_damage(car)
            self.assertFalse(any(car.get('wheelBurst',[])))

    def test_vehicle_fence_impact_persistence_and_clearance(self):
        from free_world import FreeWorld
        from free_traffic import vehicle_solid_intersects
        def fixture():
            box=[[-1.85,0.,-.25],[3.7,2.1,.5]]
            part={'id':'fence:test','asset':'construction-fence','bounds':box,'position':[0.,0.,0.],'yaw':0.,'hp':100}
            return {'id':'village-construction','bounds':[[-10.,0.,-10.],[20.,10.,20.]],'parts':[part],
                    'colliders':[{'id':part['id'],'kind':'construction-part','asset':part['asset'],'bounds':box,'hp':100}]}
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:100.)
            site=fixture();world.village.construction=site;world.load_construction_edits()
            self.assertTrue(vehicle_solid_intersects([0.,0.,0.],0.,site['colliders'][0]))
            self.assertTrue(world.vehicle_damage_construction([0.,0.,0.],0.,8.))
            self.assertEqual(site['parts'][0]['hp'],0)
            self.assertEqual(site['parts'][0]['fallSign'],-1)
            fallen=list(world.village.construction_solids())
            self.assertEqual(len(fallen),1);self.assertTrue(fallen[0]['fallenFence'])
            self.assertFalse(vehicle_solid_intersects([0.,0.,0.],0.,fallen[0]))
            self.assertFalse(world.vehicle_damage_construction([0.,0.,0.],0.,8.))
            site=fixture();world.village.construction=site;world.load_construction_edits()
            self.assertEqual(site['parts'][0]['fallSign'],-1)
            self.assertTrue(next(world.village.construction_solids())['fallenFence'])

    def test_fence_repair_restores_original_collision_and_persistence(self):
        from free_world import FreeWorld, L, distance_to_box
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0]);site,part=construction_fence_fixture(world)
            world.enter('witness',{'slot':0,'nickname':'Witness','avatar':DEFAULT_AVATAR})
            row=world.players['witness'];original=world.scene_packet()['epoch']
            self.assertTrue(world.damage_construction(part['id'],100,1))
            fallen=next(p for p in site['colliders'] if p.get('fallenFence'))
            self.assertGreater(world.scene_packet()['epoch'],original)
            row['position']=part['position'][:]
            self.assertFalse(world.repair_construction_fence(part['id']),'Do not rebuild through a live player')
            row['position']=[110.,0.,59.]
            car=next(iter(world.traffic.cars.values()));old=car['position'][:]
            car['position']=part['position'][:]
            self.assertFalse(world.repair_construction_fence(part['id']),'Do not rebuild through a parked vehicle')
            car['position']=old
            worker=world.village.npcs[0];old=worker['position'][:];worker['position']=part['position'][:]
            self.assertFalse(world.repair_construction_fence(part['id']),'Do not rebuild through a live NPC')
            worker['position']=old
            blocker={'id':90001,'owner':'builder','cell':[0,0,0],'dims':[1,1,1],
                     'model':'fixture','pose':{'p':part['position'][:],'extent':1.,'rotation':0},'hp':100}
            world.blocks[blocker['id']]=blocker
            self.assertFalse(world.repair_construction_fence(part['id']),'Do not overwrite a player build')
            del world.blocks[blocker['id']]
            eye=[row['position'][0],row['position'][1]+1.4,row['position'][2]]
            self.assertGreater(distance_to_box(eye,*part['bounds']),L['reach'])
            self.assertLess(distance_to_box(eye,*fallen['bounds']),L['reach'])
            now[0]+=1.;damaged_epoch=world.scene_packet()['epoch']
            self.assertEqual(world.repair('witness',row,{'id':part['id']},now[0]),'Zaun repariert')
            self.assertEqual(part['hp'],100);self.assertNotIn('fallSign',part)
            self.assertEqual([p['id'] for p in world.village.construction_solids()],[part['id']])
            self.assertGreater(world.scene_packet()['epoch'],damaged_epoch)
            snapshot=world.snapshot('witness',row)
            self.assertNotIn('fallSign',next(r for r in snapshot['scenery'] if r['id']==site['id'])['parts'][0])
            fresh=FreeWorld(tmp,lambda:now[0]);saved,saved_part=construction_fence_fixture(fresh)
            self.assertEqual(saved_part['hp'],100);self.assertNotIn('fallSign',saved_part)
            self.assertFalse(any(p.get('fallenFence') for p in saved['colliders']))
            self.assertFalse(world.repair_construction_fence(part['id']))
            # A second collision must topple again, rather than retaining a
            # stale fall flag/collider from the earlier destruction cycle.
            self.assertTrue(world.damage_construction(part['id'],100,-1))
            self.assertEqual(part['fallSign'],-1)
            self.assertEqual(sum(bool(p.get('fallenFence')) for p in site['colliders']),1)

    def test_repair_crew_walks_to_fences_and_defers_occupied_rebuild(self):
        from free_world import FreeWorld
        from village_maintenance import QUIET_SECONDS, WORK_SECONDS
        for damage,occupied in ((35,False),(100,True)):
            with self.subTest(damage=damage,occupied=occupied),tempfile.TemporaryDirectory() as tmp:
                now=[100.];world=FreeWorld(tmp,lambda:now[0]);site,part=construction_fence_fixture(world)
                world.enter('witness',{'slot':0,'nickname':'Witness','avatar':DEFAULT_AVATAR})
                worker=world.village.npcs[0];world.village.npcs=[worker]
                worker.update(position=[110.,0.,46.5],home=[110.,0.,46.5],target=None)
                self.assertFalse(world.blocked(worker['position']))
                witness=world.players['witness'];witness['position']=part['position'][:] if occupied else [116.,0.,56.]
                world.damage_construction(part['id'],damage,1)
                crew=world.maintenance;crew.schedule(now[0]+QUIET_SECONDS-.1)
                self.assertIsNone(crew.job)
                now[0]+=QUIET_SECONDS+.1;seen=set();deferred=False;worked=0.
                for _ in range(1600):
                    now[0]+=.05;crew.schedule(now[0]);crew.step(worker,now[0],.05)
                    if worker['moving']:seen.add('walking')
                    if worker['activity']=='repair':seen.add('repair');worked+=.05
                    if occupied and part['id'] in crew.retry and not deferred:
                        self.assertEqual(part['hp'],0);deferred=True
                        witness['position']=[116.,0.,56.]
                    if part['hp']==100:break
                self.assertEqual(part['hp'],100,crew.snapshot())
                self.assertEqual(seen,{'walking','repair'});self.assertGreaterEqual(worked,WORK_SECONDS)
                self.assertEqual(deferred,occupied)
                self.assertFalse(any(p.get('fallenFence') for p in site['colliders']))
                self.assertNotIn('fallSign',part)
                fresh=FreeWorld(tmp,lambda:now[0]);_,saved=construction_fence_fixture(fresh)
                self.assertEqual(saved['hp'],100);self.assertNotIn('fallSign',saved)

    def test_sprung_vehicle_profiles_jump_land_and_settle(self):
        from vehicle_dynamics import HANDLING,RIDE,suspension_step
        from vehicle_handling import drive_step,reset_motion
        class Flat:
            def height(self,x,z):return 0.
        class Crest:
            def height(self,x,z):return 1.6*max(0.,math.cos(z*math.pi/12))**2 if abs(z)<6 else 0.
        self.assertEqual(len(HANDLING),9)
        self.assertIn('road-truck',HANDLING)
        self.assertIn('fire-engine',HANDLING)
        for key in HANDLING:
            c={'assetModel':key,'yaw':0.,'speed':12.,'hp':100};reset_motion(c)
            p=[0.,RIDE,8.]
            for _ in range(160):
                p,state=suspension_step(c,Flat(),p,p[0],p[2],0.,.025);c.update(state)
            self.assertAlmostEqual(p[1],RIDE,places=7)
            self.assertEqual(c['wheelContact'],[True]*4)
            air=0;gap=0.;land=False
            for _ in range(180):
                p,state=suspension_step(c,Crest(),p,0.,p[2]-.3,0.,.025);c.update(state)
                self.assertTrue(all(math.isfinite(v) for v in (*p,c['pitch'],c['roll'],c['verticalSpeed'])))
                if state['airborne']:
                    air+=1;gap=max(gap,p[1]-Crest().height(p[0],p[2]))
                    self.assertEqual(c['traction'],0.)
                if air and not state['airborne']:land=True
            self.assertGreater(air,3,key+' no ballistic movement')
            self.assertGreater(gap,.35,key+' still glued to road')
            self.assertTrue(land);self.assertAlmostEqual(p[1],RIDE,delta=.03)
            self.assertLess(abs(c['verticalSpeed']),.10)
            # Full brake and steering cannot apply tire force in midair.
            c.update(airborne=True,bodyPhysics=True,speed=12.,yaw=0.,yawRate=0.,sideSpeed=0.)
            speed,yaw,dx,dz,brake=drive_step(c,-1.,1.,True,.05)
            self.assertGreater(speed,11.9);self.assertEqual(yaw,0.)
            self.assertAlmostEqual(dx,0.);self.assertLess(dz,-.59)
        # A separate wheel load and independent roll response on a bank.
        class Bank:
            def height(self,x,z):return .12*x
        c={'assetModel':'luxury-suv','yaw':0.};p=[0.,RIDE,0.]
        p,state=suspension_step(c,Bank(),p,0.,0.,0.,.05)
        self.assertGreater(state['roll'],.05)
        self.assertEqual(len(state['wheelTravel']),4)

    def test_sprung_hill_tree_impact_keeps_attitude_and_contact(self):
        from free_traffic import Traffic,car_bounds,vehicle_solid_intersects
        from vehicle_dynamics import RIDE,suspension_step,save_body,restore_body,wheel_points,heights
        from vehicle_handling import reset_motion
        from types import SimpleNamespace
        class Hill:
            def height(self,x,z):return 10.-z*.82
            def water(self,x,z):return 0.
        terrain=Hill();traffic=Traffic.__new__(Traffic)
        traffic.terrain=terrain;traffic.cars={};traffic.service=None;traffic.medical=None
        world=SimpleNamespace(players={},village=SimpleNamespace(npcs=[]))
        for model in ('luxury-suv','grand-tourer','ambulance'):
            p=[0.,10.+RIDE,0.]
            c=dict(assetModel=model,position=p,yaw=0.,speed=8.,hp=100,steer=0.,owner='a')
            reset_motion(c)
            for _ in range(160):
                p,state=suspension_step(c,terrain,p,p[0],p[2],0.,.025);c.update(state)
            c['position']=p
            self.assertAlmostEqual(c['pitch'],math.atan(.82),delta=.12)
            self.assertEqual(c['wheelContact'],[True]*4)
            self.assertLess(abs(p[1]-terrain.height(p[0],p[2])-RIDE),.18)
            before=save_body(c)
            # Put the trunk just ahead of the actual tilted shell; the
            # rejected probe, rather than a flattened proxy, determines it.
            bounds,_=car_bounds(p,0.,c)
            tree_z=bounds[2]-.07
            tree={'kind':'tree','bounds':[[-.20,terrain.height(0.,tree_z)-.5,tree_z-.40],[.40,6.,.40]]}
            self.assertFalse(vehicle_solid_intersects(p,0.,tree,c))
            probe,state=suspension_step(c,terrain,p,0.,-.23,0.,.05,start_yaw=0.)
            c.update(state)
            self.assertTrue(vehicle_solid_intersects(probe,0.,tree,c))
            manifold=traffic.contact(c,probe,0.,[tree],8.)
            restore_body(c,before)
            q,out=traffic.resolve_contact(world,c,p,probe,0.,8.,[tree],.05,contact=manifold,safe_yaw=0.)
            self.assertLessEqual(out,0.)
            self.assertGreater(c['pitch'],before['pitch']-.13)
            self.assertLessEqual(abs(c['pitch']-before['pitch']),.13)
            self.assertFalse(vehicle_solid_intersects(q,0.,tree,c))
            # The rebound must move along the slope with the correct
            # suspension state, and settle without a stuck airborne rear.
            for _ in range(120):
                q=traffic.settle_body(world,c,q,0.,.025,[tree])
            self.assertEqual(c['wheelContact'],[True]*4,model)
            self.assertFalse(c['airborne'])
            self.assertAlmostEqual(c['pitch'],math.atan(.82),delta=.12)
            self.assertLess(abs(q[1]-terrain.height(q[0],q[2])-RIDE),.18)
            self.assertLess(abs(c['verticalSpeed']),.10)
            ground=heights(terrain,q[0],q[2],0.,wheel_points(c),c['pitch'],c['roll'])
            for (wx,wz),h,travel in zip(wheel_points(c),ground,c['wheelTravel']):
                contact_y=q[1]+math.cos(c['pitch'])*math.sin(c['roll'])*wx-math.sin(c['pitch'])*wz
                contact_y+=(travel-RIDE)*math.cos(c['pitch'])*math.cos(c['roll'])
                self.assertAlmostEqual(contact_y,h,delta=.035)

    def test_three_axis_chassis_collision_and_air_clearance(self):
        from free_traffic import car_bounds,intersects,car_intersects,vehicle_local,chassis_axes
        c={'assetModel':'grand-tourer','position':[0.,2.,0.],'yaw':.2,
           'bodyPhysics':True,'pitch':.24,'roll':.15}
        axes=chassis_axes(c['yaw'],c)
        local=[.1,.8,-1.]
        p=[c['position'][i]+sum(local[k]*axes[k][i] for k in range(3)) for i in range(3)]
        for actual,expected in zip(vehicle_local(c,p),local):self.assertAlmostEqual(actual,expected,places=7)
        self.assertTrue(intersects(c['position'],c['yaw'],([v-.03 for v in p],[.06]*3),c))
        self.assertFalse(intersects(c['position'],c['yaw'],([-2.,0.,-2.],[4.,.20,4.]),c))
        self.assertFalse(car_intersects(c['position'],c['yaw'],[0.,8.,0.],0.,c,c))
        b,s=car_bounds(c['position'],c['yaw'],c)
        self.assertTrue(all(b[i]<=p[i]<=b[i]+s[i] for i in range(3)))

    def test_vehicle_climbs_continuous_grade_without_hitting_a_fake_wall(self):
        from free_traffic import Traffic, vehicle_ground
        from vehicle_handling import drive_step, reset_motion, PROFILES
        from types import SimpleNamespace
        class Hill:
            def height(self,x,z):return 10.-z*.65
            def water(self,x,z):return 0.
        terrain=Hill();traffic=Traffic.__new__(Traffic)
        traffic.terrain=terrain;traffic.cars={};traffic.service=None;traffic.medical=None
        world=SimpleNamespace(players={},village=SimpleNamespace(npcs=[]))
        for model in PROFILES:
            p=[0.,10.085,0.]
            c=dict(assetModel=model,position=p,yaw=0.,speed=0.,hp=100,steer=0.,owner='a')
            reset_motion(c)
            for _ in range(120):
                grade,cross,rough,_=vehicle_ground(terrain,p,c['yaw'])
                self.assertAlmostEqual(grade,.65,places=6)
                self.assertAlmostEqual(rough,0.,places=6)
                speed,yaw,dx,dz,_=drive_step(c,1.,0.,False,.05,.69,False,grade)
                p=[p[0]+dx,0.,p[2]+dz];p[1]=terrain.height(p[0],p[2])+.085
                self.assertFalse(traffic.occupied(world,c,p,yaw,[],walkers=False))
                c.update(position=p,speed=speed,yaw=yaw)
            self.assertGreater(p[1],12.,model+' failed to climb')
            self.assertGreater(c['speed'],0.)
        # A genuine abrupt wall and steep cross-slope remain solid.
        class Cliff(Hill):
            def height(self,x,z):return 8. if z<0 else 0.
        traffic.terrain=Cliff()
        self.assertTrue(traffic.occupied(world,c,[0.,.085,0.],0.,[],walkers=False))
        self.assertTrue(traffic.occupied(world,c,[149.,.085,0.],0.,[],walkers=False))
        traffic.terrain=terrain
        self.assertTrue(traffic.occupied(world,c,[0.,10.085,0.],0.,[{'bounds':[[-1.,9.,-1.],[2.,4.,2.]]}],walkers=False))

    def test_construction_native_site_and_collision_packet(self):
        from free_world import FreeWorld
        from village_structure import load_native_buildings
        from village import overlap
        assets=Path(__file__).resolve().parent/'web/assets/polyhaven'
        if not (assets/'native-buildings.json').is_file():self.skipTest('Original GLB profiles available in Docker build')
        profiles=load_native_buildings(assets)
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:100.,native_buildings=profiles)
            site=world.village.construction
            self.assertIsNotNone(site,'No free flat construction parcel in a fresh world')
            self.assertEqual({p['asset'] for p in site['parts']}|{site['excavator']['asset']},set(profiles['construction']))
            self.assertNotIn('construction-excavator',{p['asset'] for p in site['parts']})
            self.assertFalse(any(p['id']==site['excavator']['id'] for p in site['colliders']))
            self.assertIn('construction-excavator',world.traffic.cars)
            self.assertTrue(all(not overlap(*r['bounds'],*site['bounds']) for r in world.village.rows.values() if r['kind']=='tree'))
            packet=world.scene_packet()['buildings']
            for part in site['colliders']:
                self.assertTrue(any(p['id']==part['id'] and p['bounds']==part['bounds'] for p in packet))
            frame=next(p for p in site['parts'] if p['asset']=='construction-frame')
            self.assertFalse(any(p['id']==frame['id'] for p in packet),'A solid frame envelope would block every opening')
            tiles=[p for p in packet if p['id'].startswith(frame['id']+':tile:')]
            self.assertTrue(tiles and all(p['pieces'] for p in tiles))
            self.assertTrue(site.get('door'),'Original lower cabin door profile missing')
            closed=world.village.cabin_colliders(False);opened=world.village.cabin_colliders(True)
            self.assertNotEqual(closed,opened)
            world.village.set_cabin_door(True);self.assertTrue(site['door']['open'])
            self.assertTrue(all(p in site['colliders'] for p in opened))
            world.village.set_cabin_door(False);self.assertFalse(site['door']['open'])
            self.assertEqual(set(site['doors']),{'lower','upper'})
            lower=site['doors']['lower'];upper=site['doors']['upper']
            self.assertGreater(upper['bounds'][0][1],lower['bounds'][0][1]+1.6)
            upper_only=world.village.cabin_colliders(True,'upper')
            self.assertNotEqual(upper_only,closed);self.assertNotEqual(upper_only,opened)
            world.village.set_cabin_door(True,'upper')
            self.assertTrue(site['doors']['upper']['open']);self.assertFalse(site['door']['open'])
            self.assertTrue(all(p in site['colliders'] for p in upper_only))
            both=world.village.cabin_colliders(True)
            self.assertNotEqual(both,upper_only);self.assertNotEqual(both,opened)
            world.village.set_cabin_door(True);self.assertTrue(site['door']['open']);self.assertTrue(site['doors']['upper']['open'])
            world.village.set_cabin_door(False);self.assertTrue(site['doors']['upper']['open'])
            # Replay the build-measured continuous path through the original
            # external stair and upper doorway using the server collision solver.
            from village_structure import construction_support,walker_overlap
            cabin=next(p for p in site['parts'] if p['asset']=='construction-cabin')
            path=profiles['construction']['construction-cabin']['cabinProfile']['upperPath']
            self.assertGreater(len(path),8)
            ox,oy,oz=cabin['position'];previous=None
            for x,y,z in path:
                p=[x+ox,y+oy,z+oz]
                self.assertFalse(any(walker_overlap(*world.body_box(p),tile) for tile in upper_only),'Upper stair path blocked at '+str(p))
                if previous is not None:
                    self.assertLessEqual(abs(p[1]-previous[1]),.301)
                    self.assertLessEqual(math.hypot(p[0]-previous[0],p[2]-previous[2]),.13)
                    top=max(oy,*(construction_support(tile,p[0],p[2],previous[1]+.30) for tile in upper_only))
                    self.assertAlmostEqual(p[1],top,delta=.003)
                previous=p
            self.assertGreater(previous[1],lower['bounds'][0][1]+1.5)
            world.village.set_cabin_door(False,'upper')
            self.assertFalse(site['doors']['upper']['open']);self.assertFalse(site['door']['open'])
            # Verify a real traversable path from the east-side entrance into
            # the original building, at standing height (not a teleport).
            from collections import deque
            from village_structure import prism_overlap
            b,d=frame['bounds'];site_b,site_d=site['bounds'];gate=site['gates'][1]
            step=.65
            start=(round((gate[0]-site_b[0])/step),round((gate[2]-site_b[2])/step))
            queue=deque([start]);seen={start};reached=False
            while queue:
                ix,iz=queue.popleft();x=site_b[0]+ix*step;z=site_b[2]+iz*step
                if not site_b[0]-.2<=x<=site_b[0]+site_d[0]+.2 or not site_b[2]-.2<=z<=site_b[2]+site_d[2]+.2:continue
                y=world.terrain.height(x,z)
                # Same 30 cm step allowance as the normal browser walker.
                top=y
                for tile in tiles:
                    a,t=tile['bounds']
                    if not (a[0]-.25<=x<=a[0]+t[0]+.25 and a[2]-.25<=z<=a[2]+t[2]+.25):continue
                    for p in tile['pieces']:
                        a,t=p['bounds'];h=a[1]+t[1]
                        if y<=h<=y+.30 and a[0]-.25<=x<=a[0]+t[0]+.25 and a[2]-.25<=z<=a[2]+t[2]+.25:top=max(top,h)
                if world.blocked([x,top,z]):continue
                if b[0]+1.5<x<b[0]+d[0]-1.5 and b[2]+1.5<z<b[2]+d[2]-1.5:reached=True;break
                for dx,dz in ((1,0),(-1,0),(0,1),(0,-1)):
                    q=(ix+dx,iz+dz)
                    if q not in seen:seen.add(q);queue.append(q)
            self.assertTrue(reached,'No walkable path through authored ground-floor frame')
            session=world.enter('a',{'slot':0,'nickname':'Builder','avatar':DEFAULT_AVATAR})
            self.assertIn(site,session['scenery'])
            self.assertIn(site,world.window_snapshot(-1)['scenery'])
            # A saved build reserves the old parcel; never erase it or
            # generate an alternate visual placeholder in its place.
            old=site['bounds']
            world.village.rows.pop(site['id'])
            world.village.install_construction(profiles['construction'],[old])
            if world.village.construction:self.assertFalse(overlap(*world.village.construction['bounds'],*old))

    def test_native_building_fire_transfer_and_reconstruction(self):
        import house_fire, fire_sites, free_combat
        from free_world import FreeWorld
        from village_structure import load_native_buildings
        assets=Path(__file__).resolve().parent/'web/assets/polyhaven'
        if not (assets/'native-buildings.json').is_file():self.skipTest('Original GLB profiles available in Docker build')
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:100.,native_buildings=load_native_buildings(assets))
            world._simulation_active=True
            try:
                world.enter('a',{'slot':0,'nickname':'Builder','avatar':DEFAULT_AVATAR})
                world.traffic.cars.clear()
                clerk=next(n for n in world.village.npcs if n.get('staffRole') and n['visit_building']=='building-0-1')
                shop=world.fire_sites[clerk['visit_building']]
                house_fire.ignite(world,shop['id'],shop['bounds'][0],100.)
                for step in range(250):
                    world.village.leave_shop(world,clerk,100.+step*.05,.05)
                self.assertGreater(clerk['position'][0],shop['door']['front'])
                self.assertIsNone(clerk['activity'])
                house_fire.extinguish(world,shop['id'],112.5)
                world.village.npcs.clear()
                actor=world.players['a']
                actor.update(position=[0.,0.,146.],weapon='launcher',shield=0.)
                # Authentic multi-piece collision tiles, not a ray against a
                # solid box filling the construction frame's open levels.
                now=113.
                for key,other in (('construction','cabin'),('cabin','construction')):
                    site=world.fire_sites[key]
                    (x,y,z),(w,h,d)=site['bounds']
                    origin=[x+w/2,y+h+3.,z+d/2]
                    shot,hit=world._trace_shot('a','launcher',origin,[0.,-1.,0.])
                    self.assertEqual(hit.kind,'construction')
                    self.assertTrue(hit.entity.get('constructionTile'))
                    free_combat.launch(world,'a',actor,shot,hit,now)
                    now+=shot['flight']
                    free_combat.settle_blasts(world,now)
                    self.assertIn(key,world.house_fires)
                    house_fire.tick(world,now+35.)
                    self.assertIn(other,world.house_fires)
                    house_fire.extinguish(world,other,now+40.)
                    now+=110.
                    house_fire.tick(world,now)
                    self.assertIn(key,world.building_ruins)
                    self.assertFalse(site['parts'][0]['hp'])
                    prefix=site['parts'][0]['id']+':'
                    self.assertFalse(any(p['id'].startswith(prefix) for p in world.village.construction_solids()))
                    self.assertTrue(fire_sites.rebuild(world,key,now))
                    self.assertTrue(any(p['id'].startswith(prefix) for p in world.village.construction_solids()))
            finally:
                world.stop_simulation()

    def test_construction_treads_and_upper_floor_support(self):
        from village_structure import construction_support, walker_overlap
        from village import Village
        # Eight 25 cm steps, with the body overhanging the next riser.
        pieces=[{'bounds':[[-.65,0.,-.3*i-.3],[1.3,(i+1)*.25,.3]]} for i in range(8)]
        part={'bounds':[[-.65,0.,-2.4],[1.3,2.,2.4]],'constructionTile':True,'pieces':pieces}
        y=0.
        for i in range(8):
            z=-i*.3-.15
            top=construction_support(part,0.,z,y+.30)
            self.assertGreater(top,y);self.assertLessEqual(top-y,.301)
            self.assertFalse(walker_overlap([-.25,top+.015,z-.25],[.5,1.585,.5],part))
            y=top
        self.assertEqual(y,2.)
        for i in range(7,-1,-1):
            z=-i*.3-.15
            top=construction_support(part,0.,z,y+.30)
            self.assertLessEqual(abs(top-y),.301)
            self.assertFalse(walker_overlap([-.25,top+.015,z-.25],[.5,1.585,.5],part))
            y=top
        part['pieces'].append({'bounds':[[.45,0.,-2.4],[.2,3.,2.4]]});part['bounds'][1][1]=3.
        self.assertTrue(walker_overlap([.18,.265,-.4],[.5,1.585,.5],part))
        self.assertFalse(walker_overlap([-.25,.265,-.4],[.5,1.585,.5],part))

    def test_narrow_cabin_tread_toe_overhang_keeps_walls_solid(self):
        from village_structure import construction_support, walker_overlap
        pieces=[{'bounds':[[-.45,.20*(i+1)-.05,-.16*(i+1)],[.9,.05,.16]],'cabinTread':True}
                for i in range(10)]
        part={'bounds':[[-.45,0.,-1.6],[.9,2.,1.6]],'constructionTile':True,'pieces':pieces}
        y=0.
        for i in range(10):
            z=-.16*i-.08
            top=construction_support(part,0.,z,y+.30)
            self.assertGreater(top,y)
            self.assertLessEqual(top-y,.301)
            self.assertFalse(walker_overlap([-.25,top+.015,z-.25],[.5,1.585,.5],part))
            y=top
        self.assertAlmostEqual(y,2.)
        # Only thin tread geometry is exempt from toe overhang. A wall
        # and a tall unsupported riser must never inherit the exemption.
        wall={'bounds':[[.24,0.,-.5],[.12,2.,.5]]}
        part['pieces'].append(wall)
        self.assertTrue(walker_overlap([-.25,.215,-.33],[.5,1.585,.5],part))
        part['pieces'].pop()
        self.assertTrue(walker_overlap([-.25,.015,-.81],[.5,1.585,.5],part))

    def test_original_excavator_drives_pivots_and_parks_without_joining_traffic(self):
        from free_world import FreeWorld
        from village_structure import load_native_buildings
        from free_traffic import vehicle_dimensions, car_bounds, car_intersects
        from vehicle_handling import drive_step, reset_motion
        assets=Path(__file__).resolve().parent/'web/assets/polyhaven'
        if not (assets/'native-buildings.json').is_file():self.skipTest('Original GLB profiles available in Docker build')
        profiles=load_native_buildings(assets);now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0],native_buildings=profiles)
            site=world.village.construction;c=world.traffic.cars['construction-excavator'];home=c['position'][:]
            w,h,l=vehicle_dimensions(c)
            self.assertEqual(list(vehicle_dimensions(c)),profiles['construction']['construction-excavator']['size'])
            self.assertFalse(c['npc'])
            a=world.enter('a',{'slot':0,'nickname':'Builder','avatar':DEFAULT_AVATAR})
            b=world.enter('b',{'slot':1,'nickname':'Peer','avatar':DEFAULT_AVATAR})
            row=world.players['a'];row['position']=[home[0]+w/2+.72,0.,home[2]]
            world.players['b']['position']=[home[0]+w/2+.72,0.,home[2]+1.0]
            self.assertFalse(world.blocked(row['position']))
            def req(who,session,action,**kw):
                return world.request(who,{'action':action,'lease':session['lease'],'life':world.players[who]['life'],**kw})
            entered=req('a',a,'vehicle_enter',id=c['id']);self.assertEqual(entered['vehicle'],c['id'])
            with self.assertRaises(CaptureError):req('b',b,'vehicle_enter',id=c['id'])
            world.players['b']['position']=[0.,0.,146.]
            def drive(throttle,turn,seconds,brake=False):
                for _ in range(round(seconds/.20)):
                    now[0]+=.20
                    req('a',a,'update',drive=[throttle,turn],handbrake=brake)
            horn=req('a',a,'drive_input',vehicleId=c['id'],driveSeq=1,drive=[0.,0.],horn=True,arm=[0.,.25,0.])
            self.assertTrue(horn['applied'])
            self.assertEqual(c['armInput'],[0.,.25,0.])
            self.assertTrue(next(x for x in req('b',b,'observe')['vehicles'] if x['id']==c['id'])['horn'])
            drive(0.,1.,.8)
            self.assertFalse(next(x for x in req('b',b,'observe')['vehicles'] if x['id']==c['id'])['horn'])
            self.assertLess(c['yaw'],-.18);self.assertLess(math.dist(c['position'],home),.03)
            drive(0.,0.,.6,True)
            # Restore the original heading between separate control tests.
            c['yaw']=c['homeYaw'];row['yaw']=c['yaw'];reset_motion(c)
            drive(-1.,0.,1.4);self.assertGreater(c['position'][2],home[2]+.35)
            drive(0.,0.,.8,True)
            # Keep the second client's lease alive while driving the first.
            for _ in range(6):
                drive(1.,0.,2.)
                req('b',b,'update',position=world.players['b']['position'],yaw=0.)
            self.assertLess(c['position'][2],site['gates'][0][2]-.5,'Excavator cannot pass the north gate')
            self.assertLessEqual(c['speed'],2.4+.001)
            peer=req('b',b,'update',position=world.players['b']['position'],yaw=0.)
            self.assertEqual(next(v for v in peer['vehicles'] if v['id']==c['id'])['driverSlot'],0)
            drive(0.,0.,1.,True)
            result=req('a',a,'vehicle_exit');self.assertIsNone(result['vehicle']);self.assertFalse(world.blocked(result['position']))
            parked=c['position'][:];world.players['a']['position']=[0.,0.,146.]
            now[0]+=40.;world.traffic.tick(world,now[0])
            self.assertEqual(c['position'],parked);self.assertFalse(c['npc'])
            self.assertTrue(car_intersects(parked,c['yaw'],parked,c['yaw'],c,c))
            self.assertGreater(car_bounds(parked,c['yaw'],c)[1][1],3.)

    def test_service_pause_preserves_remaining_time_without_polls(self):
        from free_world import FreeWorld
        from medical_service import LOAD_TIME
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0])
            service=world.medical
            npc=world.village.npcs[0]
            service.phase='loading';service.patient=npc
            service.load_from=[0.,0.,0.];service.load_to=[2.,.6,0.]
            service.until=now[0]+LOAD_TIME
            now[0]+=1.
            pose=service.carry_pose(npc,now[0])
            self.assertTrue(world.service_damage.hit_vehicle(service,100,now[0]))
            now[0]+=40.
            self.assertEqual(service.carry_pose(npc,now[0]),pose)
            world.service_damage.tick(now[0])
            self.assertEqual(service.hp,100)
            self.assertAlmostEqual(service.until-now[0],LOAD_TIME-1.)
            self.assertEqual(service.carry_pose(npc,now[0]),pose)
            tow=world.traffic.service
            tow.phase='unloading';tow.until=now[0]+2.
            self.assertTrue(world.service_damage.hit_vehicle(tow,100,now[0]))
            now[0]+=50.
            world.service_damage.tick(now[0])
            self.assertAlmostEqual(tow.until-now[0],2.)
            self.assertEqual(tow.hp,100)

    def test_service_collision_reports_vehicle_damage(self):
        from free_world import FreeWorld
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:100.)
            service=world.medical
            service.position=[-10.,.085,20.]
            self.assertTrue(world.service_damage.collision(service.position,service.yaw,35,100.))
            self.assertEqual(service.hp,65)

    def test_collision_index_recovery_with_unchanged_revision(self):
        from free_world import FreeWorld
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:100.)
            session=world.enter('a',{'slot':0,'nickname':'Index test','avatar':DEFAULT_AVATAR})
            row=world.players['a'];rev=world.revision;epoch=session['sceneEpoch']
            recovered=world.snapshot('a',row,rev,scene_epoch=-1)
            self.assertEqual(recovered['sceneCollision']['epoch'],epoch)
            self.assertNotIn('scenery',recovered)
            current=world.snapshot('a',row,rev,scene_epoch=epoch)
            self.assertNotIn('sceneCollision',current)
            legacy=world.snapshot('a',row,rev)
            self.assertNotIn('sceneCollision',legacy)

    def test_overtake_blocked_exactly_at_waypoint_retreats(self):
        from traffic_flow import TrafficFlow
        from vehicle_dynamics import RIDE,save_body
        from types import SimpleNamespace
        p=[0.,RIDE,0.]
        # The authoritative pass solver now needs terrain even at a reached
        # waypoint; use real sprung-body physics on a controlled flat road.
        contacts=[]
        def pedestrian_contact(world,car,start,end,yaw,speed,parts,now):
            contacts.append(end[:])
            return speed
        traffic=SimpleNamespace(routes=[SimpleNamespace(length=100.)],last=0.,travel_pace=1.,
                                terrain=SimpleNamespace(height=lambda x,z:0.),
                                occupied=lambda world,car,q,yaw,parts,**kw:q[2]>=0.,
                                pedestrian_contact=pedestrian_contact)
        flow=TrafficFlow(traffic,{})
        c={'assetModel':'grand-tourer','position':p[:],'yaw':0.,'d':20.,'route':0,
           'speed':1.,'passBlocked':4.,'bodyPhysics':True,'verticalSpeed':.1,
           'pitch':.01,'roll':-.02,'pitchRate':.02,'rollRate':-.03,
           'wheelTravel':[0.]*4,'wheelContact':[True]*4,'airborne':False,
           'traction':1.,'landSpeed':0.,
           'passPath':[(20.,p[:],0.,False)],
           'passTrail':[(19.,[0.,RIDE,-1.],0.)]}
        before=save_body(c)
        self.assertTrue(flow.pass_step(None,c,.05,[]))
        self.assertTrue(c['passRetreat'])
        self.assertEqual(c['passPath'][0][1],[0.,RIDE,-1.])
        self.assertEqual(c['passBlocked'],0.)
        self.assertEqual(c['position'],p)
        self.assertEqual(save_body(c),before)
        self.assertEqual(contacts,[])
        # A clear retreat must then move the same sprung chassis and finish
        # the path without phantom collisions or dropping its body state.
        for _ in range(12):
            if not c.get('passPath'):break
            self.assertTrue(flow.pass_step(None,c,.05,[]))
            self.assertTrue(c['bodyPhysics'])
            self.assertEqual(len(c['wheelTravel']),4)
        self.assertFalse(c.get('passPath'))
        self.assertAlmostEqual(c['position'][2],-1.)
        self.assertEqual(c['d'],19.)
        self.assertTrue(contacts)

    def test_service_building_damage_repair_and_vehicle_pause(self):
        from free_world import FreeWorld, ray_box
        from service_damage import BUILDING_REPAIR_DELAY, VEHICLE_REPAIR_DELAY
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0])
            service=world.traffic.service
            self.assertIsNotNone(service.station)
            part=next(p for p in service.station['parts'] if p['id']=='fuel:shop-roof')
            scene=world.scene_packet();epoch=scene['epoch']
            b,s=part['bounds'];point=[b[0]+s[0]/2,b[1]+s[1]+1,b[2]+s[2]/2]
            hit=world.service_damage.hit_test(point,[0.,-1.,0.],3.,ray_box)
            self.assertEqual(hit[3]['id'],part['id'])
            self.assertTrue(world.service_damage.hit_part(service,part,40,now[0]))
            self.assertEqual(part['hp'],60);self.assertGreater(part['stage'],0)
            self.assertTrue(world.service_damage.hit_part(service,part,100,now[0]))
            self.assertEqual(part['hp'],0)
            self.assertNotIn(part['id'],[p.get('id') for p in world.solid_rows()])
            self.assertGreater(world.scene_packet()['epoch'],epoch)
            restored=FreeWorld(tmp,lambda:now[0])
            restored_part=next(p for p in restored.traffic.service.station['parts'] if p['id']==part['id'])
            self.assertEqual(restored_part['hp'],0)
            self.assertTrue(world.service_damage.repair_parts(service,[part]))
            self.assertEqual(part['hp'],100)
            self.assertIn(part['id'],[p.get('id') for p in world.solid_rows()])
            for vehicle in world.service_damage.services():
                original=vehicle.phase
                world.service_damage.hit_vehicle(vehicle,100,now[0])
                self.assertEqual(vehicle.snapshot()['hp'],0)
                self.assertTrue(vehicle.snapshot()['disabled'])
                if vehicle is world.medical:
                    vehicle.tick(now[0]+.25)
                else:
                    vehicle.tick(world,now[0]+.25,.25,list(world.solid_rows()))
                self.assertEqual(vehicle.phase,original)
                self.assertEqual(vehicle.speed,0.)
            now[0]+=VEHICLE_REPAIR_DELAY+1.
            world.service_damage.tick(now[0])
            for vehicle in world.service_damage.services():
                self.assertEqual(vehicle.snapshot()['hp'],100)
                self.assertEqual(vehicle.snapshot()['damage'],[0,0,0,0])

    def test_hospital_original_module_collision_transform(self):
        from medical_service import hospital_module_layout
        from village_structure import walker_overlap
        module={'nativeHash':'a'*64,'doors':[{'name':'door_L','position':[0,0,1],'min':[-.4,0,.9],'max':[.4,2.,1.1]}],
                'closed':[{'bounds':[[-.4,0,.9],[.8,2.,.2]],'pieces':[{'bounds':[[-.4,0,.9],[.8,2.,.2]]}]}],
                'open':[{'bounds':[[.7,0,.9],[.8,2.,.2]],'pieces':[{'bounds':[[.7,0,.9],[.8,2.,.2]]}]}]}
        profile={'modules':{'hospital-ward':module},'layout':{'modules':[{'id':'ward-1','asset':'hospital-ward','position':[2.,3.6,-4.],'quarter':1}]}}
        rows,states=hospital_module_layout({'origin':[10.,0.,20.]},profile)
        row=rows[0];self.assertEqual(row['position'],[12.,3.6,16.])
        self.assertEqual(row['doorNames'],['door_L']);self.assertFalse(row['door']['open'])
        closed=states[row['id']]['closed'][0];opened=states[row['id']]['open'][0]
        self.assertEqual(closed['bounds'],[[12.9,3.6,15.6],[.2,2.,.8]])
        self.assertTrue(walker_overlap([12.75,3.615,15.75],[.5,1.585,.5],closed))
        self.assertFalse(walker_overlap([12.75,3.615,15.75],[.5,1.585,.5],opened))
        self.assertEqual(hospital_module_layout(None,profile),([],{}))

    def test_hospital_measured_shell_replaces_solid_preview(self):
        from medical_service import hospital_at
        from village_structure import BUILDING_LAYOUT,construction_support
        floor={'bounds':[[-2.,3.54,-8.],[4.,.12,4.]]}
        shell={'envelope':[[-20.,.12,-24.],[48.,28.6,34.]],
               'interiorBounds':[[-18.,0.,-22.],[44.,22.,22.]],
               'entrance':{'center':[0.,.12,0.],'min':[-1.3,.12,-.035],'max':[1.3,2.4,.035]},
               'colliders':[{'bounds':floor['bounds'],'pieces':[floor]}]}
        spec={**BUILDING_LAYOUT['service']['hospital'],'size':[48.,28.72,34.],'nativeOnly':True,'shell':shell}
        station=hospital_at(20.,-50.,{'hospital':spec})
        solids=[p for p in station['parts'] if p['solid']]
        self.assertEqual([p['id'] for p in solids],['hospital:shell-0'])
        self.assertEqual(solids[0]['bounds'],[[18.,3.54,-58.],[4.,.12,4.]])
        self.assertAlmostEqual(construction_support(solids[0],20.,-56.,3.7),3.66)
        self.assertGreater(station['home'][2]-2.9,-50.+10.,'Ambulance rear doors overlap original canopy')
        b,s=station['bounds']
        for point in (station['home'],station['exit'],[0.,.12,-74.],[48.,28.72,-40.]):
            self.assertTrue(all(b[i]<=point[i]<=b[i]+s[i] for i in range(3)),point)

    def test_hospital_onsite_recovery_preserves_floor_and_identity(self):
        from free_world import FreeWorld
        from medical_service import PICKUP_DELAY,TREAT_TIME
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0]);med=world.medical
            world.traffic.cars.clear();npc=world.village.npcs[0];world.village.npcs=[npc]
            x,_,z=med.station['origin'];floor=3.66
            route=[[x-.8+i*.2,floor,z] for i in range(9)]
            npc.update(hospitalRole='ward-1',hospitalRoute=route,hospitalIndex=7,hospitalDirection=-1,
                       hospitalWait=0.,position=route[-1][:],home=route[-1][:],weapon=None,target=None)
            med.station['parts']=[]
            med.station['modelFit']['hospital']={**med.station['modelFit']['hospital'],
                'shell':{'interiorBounds':[[-4.,0.,-4.],[8.,8.,8.]]}}
            slab=[[x-3.,floor-.12,z-3.],[6.,.12,6.]]
            med.interior_static=[{'id':'hospital-interior:floor','bounds':slab,'pieces':[{'bounds':slab}],
                                  'hp':100,'solid':True,'constructionTile':True,'cabinTile':True}]
            med.interior=[{'id':'hospital-module:ward-1'}]
            med.interior_states={'hospital-module:ward-1':{'closed':[],'open':None}}
            identity,life=npc['slot'],npc['life']
            world.village.damage_npc(npc,'player',10,now[0])
            self.assertIsNone(npc['weapon'],'Hospital staff must remain civilian after a hit')
            world.village.damage_npc(npc,'player',100,now[0])
            self.assertEqual(npc['medicalState'],'onsite')
            self.assertTrue(any(r['slot']==identity for r in world.village.corpses(now[0])))
            world.players={str(i):{'position':p[:],'hp':100} for i,p in enumerate(route)}
            now[0]+=PICKUP_DELAY+TREAT_TIME+1.;med.tick(now[0])
            self.assertEqual(npc['hp'],0,'Treatment may not place an actor inside another player')
            self.assertEqual(med.phase,'idle');self.assertIsNone(med.patient)
            world.players.clear();now[0]+=.6;med.tick(now[0])
            self.assertEqual((npc['slot'],npc['life'],npc['hp']),(identity,life+1,100))
            self.assertAlmostEqual(npc['position'][1],floor)
            self.assertIsNone(npc['medicalState']);self.assertIsNone(npc['weapon'])
            self.assertFalse(world.blocked(npc['position']))

    def test_hospital_shots_follow_surface_pieces_and_shared_doors(self):
        from free_world import FreeWorld,ray_box
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:100.);med=world.medical
            world.traffic.cars.clear()
            shell={'id':'hospital:shell-test','bounds':[[0.,0.,0.],[6.,8.,6.]],'solid':True,'hp':100,
                   'pieces':[{'bounds':[[0.,0.,0.],[.2,8.,6.]]},{'bounds':[[5.8,0.,0.],[.2,8.,6.]]}]}
            med.station['parts']=[shell]
            self.assertEqual(world.service_damage.hit_test([3.,1.5,-1.],[0.,0.,1.],8.,ray_box)[0],math.inf,
                             'Grouped original shell bounds must not obstruct empty interior')
            hit=world.service_damage.hit_test([-1.,1.5,3.],[1.,0.,0.],8.,ray_box)
            self.assertEqual(hit[3],shell);self.assertAlmostEqual(hit[0],1.)
            world.enter('shooter',{'slot':0,'nickname':'Guest','avatar':DEFAULT_AVATAR})
            row=world.players['shooter'];row.update(position=[30.,0.,-90.],weapon='pistol',shield=0.,pulse_at=0.)
            npc=world.village.npcs[0];world.village.npcs=[npc];npc.update(position=[36.,0.,-90.],hp=100)
            def panel(z):
                box=[[33.,0.,z],[.12,3.,1.4]]
                return {'id':'hospital-module:test:0','bounds':box,'pieces':[{'bounds':box}],
                        'hp':100,'solid':True,'constructionTile':True,'cabinTile':True}
            item={'id':'hospital-module:test','door':{'open':False,'enabled':True,'triggers':[]}}
            med.interior=[item];med.interior_states={item['id']:{'closed':[panel(-90.7)],'open':[panel(-88.)]}}
            # The synthetic test door is at x=33, z=-90, outside the real
            # hospital in the production map. Give the fixture its own
            # surrounding hospital envelope so the optimized broad-phase
            # can reach it without scanning distant real modules.
            med.station['bounds']=[[29.,0.,-92.],[12.,8.,12.]]
            # This synthetic fixture replaces the real authored modules
            # after world construction. Refresh the eagerly prepared hit
            # occluders, just as a newly loaded layout does on startup.
            med.prepare_shot_occluders()
            _,closed=world.pulse('shooter',row,{'weapon':'pistol','direction':[1.,0.,0.]},100.)
            self.assertNotIn('npcHit',closed);self.assertEqual(npc['hp'],100)
            self.assertAlmostEqual(closed['distance'],3.)
            self.assertTrue(med.set_interior_door(item,True))
            _,opened=world.pulse('shooter',row,{'weapon':'pistol','direction':[1.,0.,0.]},101.)
            self.assertIn('npcHit',opened);self.assertLess(npc['hp'],100)
            world.stop_simulation()

    def test_hospital_ambulance_lifecycle(self):
        from free_world import FreeWorld, L
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0])
            service=world.medical
            self.assertIsNotNone(service.station)
            self.assertGreater(L['weaponReach']['m16'],L['weaponReach']['pistol'])
            self.assertTrue(any(p['id'].startswith('hospital:') for p in world.solid_rows() if 'id' in p))
            self.assertTrue(service.reserved(*service.station['bounds']))
            # Remove unrelated moving actors, not scenery or collisions.
            world.traffic.cars.clear()
            npc=world.village.npcs[0];world.village.npcs=[npc]
            x,y,z=service.station['home'];npc.update(position=[x+6.,0.,z],home=[x+7.,0.,z+2.])
            identity=npc['slot'];life=npc['life']
            self.assertTrue(world.village.damage_npc(npc,'test',100,now[0]))
            self.assertEqual(npc['medicalState'],'waiting')
            self.assertEqual(world.village.corpses(now[0]+16.)[0]['slot'],identity)
            phases=set();stages=set();revived=False
            for _ in range(600):
                now[0]+=.25
                service.tick(now[0])
                phases.add(service.phase)
                rescue=service.snapshot().get('rescue')
                if rescue:
                    stages.add(rescue['stage'])
                    self.assertEqual(len(rescue['crew']),2)
                    self.assertTrue(all(math.isfinite(v) for r in rescue['crew'] for v in r['position']))
                    q=rescue['stretcher']
                    self.assertGreaterEqual(q[1]-world.terrain.height(q[0],q[2]),.65-1e-8)
                    self.assertTrue(all(0.<=r['bend']<=1. for r in rescue['crew']))
                    if rescue['stage']=='approach':self.assertIsNone(rescue['patient'])
                    if rescue['stage']=='carry':
                        self.assertEqual(rescue['patient'],rescue['stretcher'])
                        self.assertAlmostEqual(q[1]-world.terrain.height(q[0],q[2]),1.05)
                if npc['hp']>0:
                    if not revived:
                        self.assertLess(math.dist(npc['position'],service.station['exit']),3.)
                        revived=True
                    for i in range(5):service.walk_step(npc,now[0],.05,world.blocked,{})
                    if npc.get('medicalState') is None:break
            self.assertTrue({'pickup','loading','transport','treating'}.issubset(phases),phases)
            self.assertTrue({'exit','approach','lift','carry','load'}.issubset(stages),stages)
            self.assertTrue(revived)
            self.assertEqual(npc['slot'],identity);self.assertEqual(npc['life'],life+1)
            self.assertEqual(npc['hp'],100)
            self.assertIsNone(npc.get('medicalState'))
            self.assertLess(math.dist(npc['position'],npc['home']),.2)

    def test_combined_free_world_move_and_pulse(self):
        from contextlib import ExitStack
        from free_world import FreeWorld
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp, ExitStack() as cleanup:
            world=FreeWorld(tmp,lambda:now[0]);session=world.enter('a',{'slot':0,'nickname':'Guest','avatar':DEFAULT_AVATAR})
            cleanup.callback(world.stop_simulation)
            row=world.players['a'];row['shield']=0.;now[0]+=1.
            data={'action':'pulse','syncMove':True,'lease':session['lease'],'life':row['life'],
                  'weapon':'m16','position':row['position'][:],'yaw':row['yaw'],'stance':'walk','direction':[0.,0.,-1.]}
            result=world.request('a',data)
            self.assertIn('shot',result)
            self.assertEqual(row['weapon'],'m16')
            self.assertEqual(result['shot']['origin'][0],row['position'][0])
            # The server accepts two coalesced packets after idle, then
            # rejects any excess without publishing another shot event.
            second=world.request('a',data)
            self.assertEqual(second['shot']['eventSequence'],result['shot']['eventSequence']+1)
            with self.assertRaises(CaptureError) as err:world.request('a',data)
            self.assertEqual(err.exception.status,429)
            self.assertEqual(world.shot_sequence,second['shot']['eventSequence'])
            now[0]+=.081
            self.assertEqual(world.request('a',data)['shot']['eventSequence'],second['shot']['eventSequence']+1)

    def test_traffic_signal_arbitration(self):
        from free_world import FreeWorld
        from traffic_flow import STOP, CLEAR, GREEN_MAX, YELLOW, ALL_RED
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0]);traffic=world.traffic;flow=traffic.flow
            self.assertEqual(len(flow.junctions),3)
            self.assertTrue(all(len(j['arms'])==3 for j in flow.junctions))
            # The northern junction is isolated from the two close southern ones.
            j=next(j for j in flow.junctions if j['center']==[-65,-70])
            choices=[(i,r) for i,rs in enumerate(flow.routes) for r in rs if r['junction'] is j]
            ai,ar=choices[0];bi,br=next((i,r) for i,r in choices if r['arm']!=ar['arm'])
            a,b=traffic.cars['car-1'],traffic.cars['car-2'];traffic.cars={a['id']:a,b['id']:b}
            for c,i,r in ((a,ai,ar),(b,bi,br)):
                route=traffic.routes[i];d=(r['d']-STOP)%route.length;x,z,yaw=route.sample(d)
                c.update(route=i,d=d,position=[x,world.terrain.height(x,z)+.085,z],yaw=yaw,speed=0.,npc=True,parked=False,owner=None,hp=100)
            j.update(active=next(i for i,arm in enumerate(j['arms']) if arm['id']==ar['arm']),phase='green',since=now[0],holder=None)
            flow.advance(now[0])
            self.assertEqual(flow.limit(a,6.,.05,now[0]),(6.,None))
            self.assertAlmostEqual(flow.limit(b,6.,.05,now[0])[0],0.,places=6)
            self.assertEqual(j['holder'],a['id'])
            a['d']=(ar['d']+CLEAR+1.)%traffic.routes[ai].length
            flow.advance(now[0]+1.)
            self.assertIsNone(j['holder'])
            flow.advance(now[0]+GREEN_MAX+.1)
            self.assertEqual(j['phase'],'yellow')
            flow.advance(now[0]+GREEN_MAX+YELLOW+.2)
            self.assertEqual(j['phase'],'red')
            flow.advance(now[0]+GREEN_MAX+YELLOW+ALL_RED+.3)
            self.assertEqual(j['phase'],'green')
            self.assertEqual(flow.limit(b,6.,.05,now[0]+GREEN_MAX+YELLOW+ALL_RED+.3),(6.,None))
            self.assertEqual(j['holder'],b['id'])
            # A blocked holder releases the intersection rather than keeping it
            # red indefinitely, even when its wheels can no longer advance.
            flow.advance(now[0]+GREEN_MAX+YELLOW+ALL_RED+7.)
            self.assertIsNone(j['holder'])
            self.assertIn(b['id'],j['blocked'])
            for row in flow.snapshot():
                self.assertLessEqual(sum(arm['state']=='green' for arm in row['arms']),1)

    def test_traffic_overtakes_stationary_car_and_yields_to_oncoming(self):
        from types import SimpleNamespace
        from free_world import FreeWorld
        from free_traffic import car_intersects
        from traffic_flow import TrafficFlow
        class Straight:
            length=280.
            def center(self,d):return [0.,100.-d%self.length]
            def sample(self,d):return 1.55,100.-d%self.length,0.
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0]);traffic=world.traffic
            traffic.terrain=SimpleNamespace(height=lambda x,z:0.,water=lambda x,z:0.)
            traffic.routes=[Straight()];traffic.service=None;world.village.npcs=[];world.players.clear()
            c,blocked,oncoming=(traffic.cars[k] for k in ('car-1','car-2','car-3'))
            c.update(route=0,d=30.,position=[1.55,.085,70.],yaw=0.,speed=0.,npc=True,parked=False,owner=None)
            blocked.update(position=[1.55,.085,58.],yaw=0.,speed=0.,npc=False,hp=0)
            oncoming.update(position=[-1.6,.085,48.],yaw=math.pi,speed=5.,npc=True,hp=100)
            traffic.cars={v['id']:v for v in (c,blocked,oncoming)}
            flow=TrafficFlow(traffic,{'roads':[],'roadJunctions':[]})
            self.assertFalse(flow.build_pass(world,c,traffic.routes[0],[],now[0]))
            traffic.cars.pop(oncoming['id'])
            now[0]+=2.
            self.assertTrue(flow.build_pass(world,c,traffic.routes[0],[],now[0]))
            max_offset=0.
            for _ in range(500):
                if not c.get('passPath'):break
                self.assertTrue(flow.pass_step(world,c,.05,[]))
                self.assertFalse(car_intersects(c['position'],c['yaw'],blocked['position'],blocked['yaw']))
                max_offset=max(max_offset,abs(c['position'][0]-1.55))
            self.assertFalse(c.get('passPath'))
            self.assertGreater(max_offset,2.5)
            self.assertGreater(c['d'],42.)
            self.assertAlmostEqual(c['position'][0],1.55,places=5)

    def test_seated_driver_hits_do_not_destroy_vehicle(self):
        from free_world import FreeWorld,ray_box
        from free_traffic import driver_game_ray,recovery_at
        from vehicle_service import PICKUP_WAIT
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0]);session=world.enter('a',{'slot':0,'nickname':'Witness','avatar':DEFAULT_AVATAR})
            row=world.players['a'];traffic=world.traffic;c=traffic.cars['car-11']
            traffic.cars={c['id']:c};world.village.npcs=[]
            c.update(position=[0.,.085,120.],yaw=0.,speed=0.,npc=True,parked=True,owner=None)
            row.update(position=[-4.,0.,120.],weapon='rifle')
            now[0]+=4.
            self.assertTrue(math.isfinite(driver_game_ray(c,[-4.,1.58,120.],[1.,0.,0.],8.,ray_box)))
            self.assertTrue(math.isinf(driver_game_ray(c,[-4.,.35,120.],[1.,0.,0.],8.,ray_box)))
            request={'action':'pulse','lease':session['lease'],'life':row['life'],'weapon':'rifle','direction':[1.,0.,0.]}
            a=world.request('a',request)
            self.assertEqual(a['shot']['driverHit']['hp'],10)
            self.assertEqual(c['hp'],100)
            now[0]+=.6;b=world.request('a',request)
            self.assertTrue(b['shot']['driverHit']['defeated'])
            self.assertEqual(c['hp'],100);self.assertEqual(c['speed'],0.)
            self.assertFalse(c['npc']);self.assertIsNotNone(c['driverDefeatedAt'])
            self.assertTrue(next(v for v in b['vehicles'] if v['id']==c['id'])['driverDefeated'])
            self.assertEqual(recovery_at(c),now[0])
            self.assertEqual(traffic.service.eligible(now[0]+PICKUP_WAIT+.1)[0]['id'],c['id'])
            self.assertTrue(math.isinf(driver_game_ray(c,[-4.,1.58,120.],[1.,0.,0.],8.,ray_box)))

    def test_native_hospital_parking_keeps_columns_but_accepts_driveway(self):
        from free_world import FreeWorld
        from village_structure import load_native_buildings
        from vehicle_handling import reset_motion
        assets=Path(__file__).resolve().parent/'web/assets/polyhaven'
        if not (assets/'native-buildings.json').is_file():self.skipTest('Original GLB profiles available in Docker build')
        profiles=load_native_buildings(assets)
        with tempfile.TemporaryDirectory() as tmp:
            now=[100.]
            world=FreeWorld(tmp,lambda:now[0],native_buildings=profiles)
            world._simulation_active=True
            self.addCleanup(world.stop_simulation)
            world.enter('driver',dict(slot=1,nickname='Driver',avatar=DEFAULT_AVATAR))
            row=world.players['driver']
            t=world.traffic
            car=t.cars['car-1']
            x,_,z=world.medical.station['origin']
            self.assertTrue(world.terrain.doc['drivePaving'])
            # Walk from the parking apron into the lobby and back with a
            # regular 20 Hz walk trail. Start well before the first verified
            # indoor waypoint, where the old padded curb blocked our toes.
            door=next(r for r in world.medical.interior if r['id']=='hospital-module:entry')
            self.assertTrue(world.blocked([x,.24,z]))
            self.assertTrue(world.medical.set_interior_door(door,True))
            self.assertTrue(world.blocked([x-3.27,.24,z+2.9]),'Canopy post must stay solid')
            for offset in (-.3,0.,.3):
                row.update(position=[x+offset,0.,z+6.],move_at=now[0])
                peak=0.
                for i in [*range(1,81),*range(79,-1,-1)]:
                    a=row['position']
                    p=[x+offset,0.,z+6.-i*.1]
                    p[1]=world.village.walk_height(p[0],p[2],a[1])
                    self.assertLessEqual(abs(p[1]-a[1]),.301,(a,p))
                    peak=max(peak,p[1])
                    now[0]+=.05
                    move=dict(life=row['life'],position=p,yaw=0.,walkTrail=[a,p])
                    self.assertFalse(world.update(row,move,now[0]),(a,p,row.get('correctionReason')))
                self.assertAlmostEqual(peak,.24543,delta=.001)
            self.assertTrue(world.medical.set_interior_door(door,False))
            self.assertTrue(world.blocked([x,.24,z]))
            # Cross the east edge of the ambulance bay, parallel to the
            # canopy. Real shell geometry, wheel hulls and steering loop.
            car.update(owner='driver',ownerLife=row['life'],seatSlot=1,npc=False,parked=False)
            row.update(vehicle=car['id'],vehicleRole='driver')
            static=t.static(world)
            for name in ('grand-tourer','muscle-coupe'):
                for weather in (200.,650.):
                    now[0]+=.05
                    t.last=now[0]
                    car.update(assetModel=name,collisionShape=profiles['vehicles'][name],yaw=math.pi/2,
                               position=[x+32.,.085,z+5.9],speed=6.,hp=100)
                    reset_motion(car)
                    world.day.wall=lambda:weather
                    world.update_weather()
                    for i in range(40):
                        now[0]+=.05
                        t.control('driver',row,dict(drive=[.24,0.]),now[0])
                        t.tick(world,now[0])
                        self.assertEqual(car['hp'],100)
                        self.assertFalse(car.get('crash'))
                        if car['position'][0]<x+23.:break
                    self.assertLess(car['position'][0],x+23.)
                    self.assertEqual(car.get('wheelSurface'),['yard']*4)
                    self.assertLess(abs(car['position'][1]-.12),.04)
                    self.assertTrue(t.occupied(world,car,[x+25.,.12,z+7.5],car['yaw'],static,walkers=False))
                    self.assertTrue(t.occupied(world,car,[x+20.,.12,z+1.9],car['yaw'],static,walkers=False))
            self.assertEqual(row['hp'],100)

    def test_vehicle_damage_collision_and_repair(self):
        from free_world import FreeWorld, ray_box
        from free_traffic import vehicle_ray, vehicle_zone, vehicle_dimensions, local_point, vehicle_condition, FIRE_SECONDS, WRECK_FIRE_SECONDS
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0])
            world.enter('a',{'slot':0,'nickname':'Driver A','avatar':DEFAULT_AVATAR})
            traffic=world.traffic
            taxi=traffic.cars['car-11']
            p=taxi['position'][:];heading=taxi['yaw'];width,_,length=vehicle_dimensions(taxi);front=length/2
            self.assertEqual(taxi['hp'],100)
            ray=local_point(p,heading,0.,-front-2.6);ray[1]+=.8
            hit=local_point(p,heading,0.,-front);hit[1]+=.8
            self.assertAlmostEqual(vehicle_ray(taxi,ray,[math.sin(heading),0.,math.cos(heading)],8,ray_box),2.6)
            self.assertEqual(vehicle_zone(taxi,hit),0)
            q=local_point(p,heading,0.,-.5)
            corners=[local_point(p,heading,x,z) for x in (-width/2-1.,width/2+1.) for z in (-front-.7,-front-.4)]
            low=[min(c[i] for c in corners) for i in range(3)]
            wall=[low,[max(c[0] for c in corners)-low[0],3.,max(c[2] for c in corners)-low[2]]]
            traffic.collision(world,taxi,q,heading,10,[wall],now[0])
            self.assertLess(taxi['hp'],100)
            self.assertGreater(taxi['damage'][0],0)
            hp=taxi['hp'];seq=taxi['impactSeq'];traffic.collision(world,taxi,q,heading,10,[wall],now[0]+.1)
            self.assertEqual(taxi['hp'],hp)
            self.assertEqual(taxi['impactSeq'],seq)
            self.assertEqual(taxi['impactMaterial'],'stone')
            self.assertGreater(taxi['impactPower'],.15)
            traffic.reset_damage(taxi)
            traffic.hurt(taxi,0,45,now[0])
            self.assertEqual(vehicle_condition(taxi),'smoke')
            traffic.hurt(taxi,0,25,now[0])
            self.assertEqual(vehicle_condition(taxi),'heavy-smoke')
            traffic.hurt(taxi,1,20,now[0])
            self.assertEqual(vehicle_condition(taxi),'burning')
            fire_at=taxi['fireAt']
            traffic.hurt(taxi,1,100,now[0]+.1)
            self.assertEqual(taxi['fireAt'],fire_at)
            self.assertEqual(taxi['hp'],0)
            self.assertEqual(taxi['speed'],0.)
            row=world.players['a'];row['position']=local_point(p,heading,2.,0.)
            with self.assertRaises(CaptureError):traffic.enter(world,'a',row,{'id':taxi['id']},now[0])
            with self.assertRaises(CaptureError):traffic.repair(world,row,{'id':taxi['id']})
            now[0]+=FIRE_SECONDS+.1;traffic.tick(world,now[0])
            self.assertEqual(vehicle_condition(taxi),'exploded')
            self.assertEqual(taxi['explosionSeq'],1)
            self.assertEqual(taxi['damage'],[100,100,100,100])
            self.assertFalse(taxi['npc'])
            snap=next(v for v in traffic.snapshot(world.players) if v['id']==taxi['id'])
            self.assertEqual(snap['condition'],'exploded')
            self.assertEqual(snap['explosionSeq'],1)
            self.assertIsNotNone(snap['explosionAge'])
            with self.assertRaises(CaptureError):traffic.repair(world,row,{'id':taxi['id']})
            now[0]+=WRECK_FIRE_SECONDS+.1;traffic.tick(world,now[0])
            self.assertEqual(taxi['explosionSeq'],1)
            traffic.repair(world,row,{'id':taxi['id']})
            self.assertEqual(taxi['hp'],100)
            self.assertEqual(taxi['damage'],[0,0,0,0])
            self.assertEqual(vehicle_condition(taxi),'normal')
            self.assertEqual(taxi['explosionSeq'],1)
            self.assertTrue(math.isfinite(world.snapshot('a',row)['trafficTime']))

    def test_pedestrian_detour_avoids_wall(self):
        from types import SimpleNamespace
        from village_maintenance import pedestrian_step
        from village_structure import prism_overlap
        wall={'bounds':[[1.,0.,-1.],[.35,3.,2.]]}
        body=lambda p:([p[0]-.25,p[1]+.015,p[2]-.25],[.5,1.585,.5])
        world=SimpleNamespace(players={},terrain=SimpleNamespace(water=lambda x,z:0.),
            village=SimpleNamespace(walk_height=lambda x,z,*ref:.1,npcs=[]),
            solid_rows=lambda:iter([wall]),body_box=body,
            blocked=lambda p:prism_overlap(*body(p),wall))
        n={'position':[0.,.1,0.],'trail':[]}
        for i in range(360):
            pedestrian_step(world,n,[3.,.1,0.],.05,i*.05,1.6)
            self.assertFalse(world.blocked(n['position']))
            if n['position'][0]>2.85:break
        self.assertGreater(n['position'][0],2.85,'NPC must find a route around the wall')
        self.assertLess(abs(n['position'][2]),.8)
        # A stale overlap can recover to a recent validated safe point, not
        # interpolate through the wall.
        n.update(position=[1.1,.1,0.],navSafe=[.55,.1,0.])
        pedestrian_step(world,n,[3.,.1,0.],.05,20.,1.6)
        self.assertFalse(world.blocked(n['position']))
        self.assertEqual(n['motionReset'],1)

    def test_npc_overlap_recovery_without_cached_safe_point(self):
        from types import SimpleNamespace
        from village_maintenance import recover_pedestrian
        from village_structure import prism_overlap
        wall={'bounds':[[1.,0.,-2.],[.25,3.,4.]]}
        body=lambda p:([p[0]-.25,p[1]+.015,p[2]-.25],[.5,1.585,.5])
        world=SimpleNamespace(players={},terrain=SimpleNamespace(water=lambda x,z:0.),
            village=SimpleNamespace(walk_height=lambda x,z,*ref:.1,npcs=[]),
            solid_rows=lambda:iter([wall]),body_box=body,
            blocked=lambda p:prism_overlap(*body(p),wall))
        for role in ('eventRole','staffRole','driverCar','medicalState'):
            n={'position':[1.125,.1,0.],'hp':100,'trail':[[0,1.125,.1,0,0,0]],role:'returning'}
            world.village.npcs=[n]
            self.assertTrue(world.blocked(n['position']))
            self.assertTrue(recover_pedestrian(world,n,100.))
            self.assertFalse(world.blocked(n['position']))
            self.assertEqual(n['motionReset'],1);self.assertEqual(n['trail'],[])
            self.assertLess(math.dist(n['position'],[1.125,.1,0.]),.75)
            self.assertFalse(recover_pedestrian(world,n,101.))
            self.assertEqual(n['motionReset'],1)

    def test_navigation_process_pool_matches_local_solver(self):
        import os,time
        from types import SimpleNamespace
        from free_terrain import Terrain,CONFIG,N
        from village_maintenance import (FootRoute,NavigationWorkers,DeferredFootRoute,
                                         configured_navigation_workers,navigation_route)
        terrain=Terrain({'version':CONFIG['version'],'heights':[0]*(N*N),'lakes':[]})
        barrier={'bounds':[[6.,0.,4.],[.5,2.,2.]]}
        village=SimpleNamespace(walk_height=lambda x,z,reference=None:terrain.height(x,z),
            structure=SimpleNamespace(rows={},colliders={}),construction_solids=lambda:iter([]))
        world=SimpleNamespace(terrain=terrain,village=village,revision=1,solid_rows=lambda:iter([barrier]),
            body_box=lambda p:([p[0]-.25,p[1]+.015,p[2]-.25],[.5,1.585,.5]))
        self.assertEqual(configured_navigation_workers('auto',16),4)
        self.assertEqual(configured_navigation_workers('auto',1),0)
        self.assertEqual(configured_navigation_workers('8',3),2)
        self.assertEqual(configured_navigation_workers('0',16),0)
        options={'destination':[8.,0.,5.],'precision':.25,'exact':True}
        start=[5.,0.,5.]
        expected=FootRoute(world,start,**options)
        while not expected.done:expected.advance()
        self.assertTrue(expected.path)
        pool=NavigationWorkers(2)
        try:
            world.navigation_workers=pool
            route=navigation_route(world,start,**options)
            self.assertIsInstance(route,DeferredFootRoute)
            result=route.future.result(timeout=30)
            self.assertNotEqual(result['pid'],os.getpid())
            route.advance()
            self.assertTrue(route.done);self.assertEqual(route.path,expected.path)
            self.assertEqual(route.expanded,expected.expanded)
            stats=pool.stats();self.assertEqual(stats['completed'],1)
            self.assertEqual(stats['activeProcesses'],1)
            self.assertEqual(stats['failed'],0)
            # A busy pool defers the work until a slot opens. No local
            # search should run on the gameplay thread while waiting.
            pool.limit=0
            waiting=navigation_route(world,start,**options)
            self.assertIsInstance(waiting,DeferredFootRoute)
            waiting.advance()
            self.assertFalse(waiting.done);self.assertIsNone(waiting.local)
            self.assertIsNone(waiting.future);self.assertEqual(pool.stats()['fallbacks'],0)
            pool.limit=1
            waiting.advance()
            waiting.future.result(timeout=30)
            waiting.advance()
            self.assertTrue(waiting.done);self.assertEqual(waiting.path,expected.path)
            self.assertEqual(waiting.expanded,expected.expanded)
            # A failed pool outside a scheduled tick still uses the local solver.
            pool.unavailable=True
            local=navigation_route(world,start,**options)
            self.assertIsInstance(local,FootRoute)
            while not local.done:local.advance()
            self.assertEqual(local.path,expected.path)
            self.assertEqual(pool.stats()['fallbacks'],1)
        finally:pool.close()

    def test_pedestrian_search_preserves_floor_levels(self):
        from types import SimpleNamespace
        from village_maintenance import FootRoute
        # A synthetic flight rises in small consecutive steps; two positions
        # with identical X/Z can be at different reachable floor heights.
        def height(x,z,reference=None):
            top=.1+.15*max(0,min(8,math.floor((x-1.)/.25)+1))
            return top if reference is None or top<=reference+.301 else .1
        world=SimpleNamespace(terrain=SimpleNamespace(water=lambda x,z:0.),
            village=SimpleNamespace(walk_height=height),
            solid_rows=lambda:iter([]),body_box=lambda p:([p[0]-.25,p[1]+.015,p[2]-.25],[.5,1.585,.5]))
        origin=[0.,.1,0.];goal=[3.25,1.3,0.]
        route=FootRoute(world,origin,destination=goal,precision=.25,exact=True)
        for _ in range(100):
            route.advance()
            if route.done:break
        self.assertTrue(route.done);self.assertTrue(route.path)
        self.assertAlmostEqual(route.path[-1][1],goal[1])
        self.assertLess(math.dist(route.path[-1],goal),.04)
        for a,b in zip([origin]+route.path,route.path):
            self.assertLessEqual(abs(b[1]-a[1]),.301)

    def test_original_native_interior_npc_navigation(self):
        from village_structure import load_native_buildings,walker_overlap
        from free_world import FreeWorld
        from village_maintenance import pedestrian_step
        assets=Path(__file__).resolve().parent/'web/assets/polyhaven'
        if not (assets/'native-buildings.json').is_file():self.skipTest('Original GLB profiles available in Docker build')
        profiles=load_native_buildings(assets)
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:100.,native_buildings=profiles)
            village=world.village
            world.players.clear();world.traffic.cars.clear()
            for row in village.structure.rows.values():
                if row['kind']!='house':continue
                d=row['door'];parts=[p for p in village.structure.colliders[row['id']] if p.get('nativeInterior')]
                self.assertGreaterEqual(len(parts),20)
                packet=world.scene_packet()['buildings']
                self.assertTrue(all(any(q['id']==p['id'] and q['bounds']==p['bounds'] for q in packet) for p in parts))
                walls=[p for p in parts if p['node'].endswith('_End_Wall') and p['bounds'][0][1]<d['floor']+.3 and p['bounds'][1][1]>1.8]
                self.assertTrue(walls)
                for part in walls:
                    b,s=part['bounds'];q=[b[0]+s[0]/2,d['floor'],b[2]+s[2]/2]
                    self.assertTrue(walker_overlap(*world.body_box(q),part));self.assertTrue(world.blocked(q))
                lane=-69.57 if d['side']==1 else -60.43
                path=village.native_visit_route(row,lane)
                self.assertTrue(path,row['id']+' no accessible measured ground-floor visit')
                d['open']=False
                npc={'position':path[1][:],'trail':[]}
                for target in path[2:6]:
                    for i in range(220):
                        pedestrian_step(world,npc,target,.05,100.+i*.05,1.35)
                        self.assertFalse(world.blocked(npc['position']),(row['id'],npc['position']))
                        if math.hypot(npc['position'][0]-target[0],npc['position'][2]-target[2])<.055:break
                    self.assertLess(math.hypot(npc['position'][0]-target[0],npc['position'][2]-target[2]),.06,(row['id'],target))
                self.assertTrue(d['open'])

            # Walk both ways through each real doorway, including upstairs.
            world._simulation_active=True
            self.assertEqual(len(village.structure.room_doors),32)
            for key,(leaf,_) in village.structure.room_doors.items():
                b,s=leaf['bounds'];axis=0 if s[0]<s[2] else 2
                center=[b[0]+s[0]/2,b[1]-.01,b[2]+s[2]/2]
                for sign in (-1,1):
                    start=center[:];start[axis]+=.4*sign
                    target=center[:];target[axis]-=.4*sign
                    npc={'position':start,'trail':[],'hp':100};village.npcs=[npc]
                    self.assertTrue(world.blocked(center),key)
                    for i in range(18):
                        pedestrian_step(world,npc,target,.05,110.+i*.05,1.35)
                        self.assertFalse(world.blocked(npc['position']),key)
                        if math.dist(npc['position'],target)<.06:break
                    self.assertLess(math.dist(npc['position'],target),.06,key)
                    self.assertTrue(village.set_room_door(key,False,112.,world.players,world.solid_rows,world.body_box),key)

    def test_special_npc_taxi_arrival_keeps_driver_and_releases_lane(self):
        from free_world import FreeWorld
        from village_event import EVENT_AVATAR
        from traffic_flow import signed_distance
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0]);event=world.village.event;traffic=world.traffic
            car=next(c for c in traffic.cars.values() if c['kind']=='taxi' and event.eligible_car(c))
            traffic.cars={car['id']:car}
            route=traffic.routes[car['route']]
            # Pick the actual straight road in the village, not a fictional
            # coordinate where the route could not reach the pavement.
            stop=next(d for d in range(int(route.length))
                      if abs(route.sample(d)[0]+65)<2.2 and -43.<route.sample(d)[1]<-37.
                      and abs(math.cos(route.sample(d)[2]))>.96)
            def place(d,speed):
                x,z,yaw=route.sample(d)
                car.update(d=d,position=[x,world.terrain.height(x,z)+.085,z],yaw=yaw,speed=speed)
            place((stop-8.)%route.length,4.)
            original_avatar=dict(car['avatar']);original_generation=car['driverGeneration']
            original_cruise=car['cruise'];original_route=car['route']
            self.assertTrue(event.start(car['position'],now[0],arrival_car=car,dropoff_d=stop))
            actor=event.actor
            self.assertEqual(event.phase,'arrival')
            self.assertNotIn(actor,world.village.npcs)
            self.assertEqual(traffic.snapshot({})[0]['eventPassenger'],EVENT_AVATAR)
            self.assertEqual(traffic.snapshot({})[0]['avatar'],original_avatar)
            self.assertFalse(traffic.snapshot({})[0]['specialDriver'])
            event.step(now[0],.05)
            self.assertEqual(event.phase,'arrival')
            place(stop,0.)
            sidewalk=[-60.43 if math.cos(car['yaw'])>0 else -69.57,.075,car['position'][2]]
            with patch.object(event,'dropoff_ground',return_value=sidewalk):
                event.step(now[0]+2.,.05)
            self.assertEqual(event.phase,'approach')
            self.assertIn(actor,world.village.npcs)
            self.assertEqual(actor['position'],sidewalk)
            self.assertEqual(sum(n is actor for n in world.village.npcs),1)
            self.assertTrue(car['npc']);self.assertFalse(car['driverAway'])
            self.assertEqual(car['avatar'],original_avatar)
            self.assertEqual(car['driverGeneration'],original_generation)
            self.assertEqual(car['route'],original_route);self.assertEqual(car['cruise'],original_cruise)
            self.assertFalse(any(car.get(k) is not None for k in ('eventStop','eventTaxi','eventPassenger','eventDropoffD')))
            self.assertIsNone(traffic.snapshot({})[0]['eventPassenger'])
            self.assertFalse(event.take_car(car,now[0]+2.1),'Special NPC must not steal a taxi after dropoff')
            event.finish(now[0]+3.)
            # When the curb is blocked, the original driver is released
            # after a bounded dwell rather than waiting indefinitely.
            self.assertTrue(event.start(car['position'],now[0]+4.,arrival_car=car,dropoff_d=stop))
            with patch.object(event,'dropoff_ground',return_value=None):
                event.step(now[0]+4.,.05)
                self.assertEqual(event.phase,'arrival')
                event.step(now[0]+7.01,.05)
            self.assertEqual(event.phase,'idle');self.assertIsNone(event.actor)
            self.assertNotIn('eventDropoffD',car)
            self.assertNotIn('eventStop',car)
            self.assertTrue(car['npc']);self.assertEqual(car['avatar'],original_avatar)
            # Route following resumes using the ordinary controller.
            traffic.flow.begin_tick(world)
            with patch.object(traffic.flow,'limit',side_effect=lambda c,target,step,now:(target,None)),patch.object(traffic,'pedestrian_caution',side_effect=lambda world,c,target:target):
                traffic.flow.npc_step(world,car,.05,traffic.static(world),now[0]+7.1)
            self.assertGreater(car['speed'],0.)
            self.assertGreater(signed_distance(route,stop,car['d']),0.)

    def test_occasional_village_encounter_and_car_takeover(self):
        from free_world import FreeWorld
        from village_event import EVENT_SLOT, EVENT_AVATAR
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0]);event=world.village.event
            self.assertIsNone(event.actor)
            self.assertGreater(event.next_at,now[0])
            event.step(now[0],.05)
            self.assertIsNone(event.actor)
            pedestrian=next(n for n in world.village.npcs if not n.get('staffRole'))
            self.assertTrue(event.start(pedestrian['position'][:],now[0]))
            npc=event.actor
            self.assertEqual(npc['slot'],EVENT_SLOT)
            self.assertFalse(event.start(npc['position'],now[0]))
            event.target_slot=pedestrian['slot']
            with patch.object(event,'line_of_sight',return_value={'origin':[0.,1.,0.],'direction':[0.,0.,1.],'distance':2.,'impact':True}):
                with patch.object(world.medical,'enqueue'):
                    for i in range(3):event.attack(now[0]+i*1.2,.05)
            self.assertEqual(pedestrian['hp'],0)
            self.assertEqual(npc['shot_seq'],3)
            self.assertEqual(event.phase,'theft')
            car=next(c for c in world.traffic.cars.values() if event.eligible_car(c))
            world.traffic.cars={car['id']:car}
            npc['position']=[car['position'][0]+3.,car['position'][1]-.085,car['position'][2]]
            car['eventStop']=True;car['speed']=0.
            with patch.object(world.traffic,'safe_exit',return_value=[car['position'][0]-3.,npc['position'][1],car['position'][2]]):
                self.assertTrue(event.take_car(car,now[0]+4.))
            self.assertEqual(event.phase,'escape')
            self.assertNotIn(npc,world.village.npcs)
            self.assertTrue(car['eventDriver'])
            self.assertNotIn('eventStop',car)
            self.assertEqual(world.traffic.snapshot({})[0]['avatar'],EVENT_AVATAR)
            self.assertTrue(any(n.get('driverCar')==car['id'] for n in world.village.npcs))
            self.assertFalse(world.traffic.hit_driver(world,car,20,now[0]+5.))
            self.assertEqual(car['driverHp'],80)
            self.assertFalse(car.get('driverFlee',False))
            event.finish(now[0]+10.)
            self.assertIsNone(event.actor)
            self.assertNotIn('eventDriver',car)
            self.assertNotIn('eventAvatar',car)
            self.assertTrue(car['npc'])
            self.assertFalse(car['driverAway'])
            self.assertGreater(event.next_at,now[0]+10.)

    def test_pedestrians_evade_approaching_vehicle_with_clear_side(self):
        from free_world import FreeWorld
        from types import SimpleNamespace
        from free_traffic import intersects
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0]);traffic=world.traffic
            car=traffic.cars['car-1'];traffic.cars={car['id']:car}
            flat=SimpleNamespace(height=lambda x,z:0.,water=lambda x,z:0.)
            world.terrain=traffic.terrain=flat;traffic.service=None;traffic.medical=None
            npc=world.village.npcs[0];world.village.npcs=[npc];world.players.clear()
            car.update(position=[0.,.085,20.],yaw=0.,speed=5.,npc=False)
            with patch.object(world.village,'walk_height',return_value=0.),patch.object(world,'solid_rows',side_effect=lambda:iter([])):
                npc.update(position=[0.,0.,14.],hp=100,yaw=math.pi,activity=None,dialogue=None)
                corridors=traffic.moving_vehicle_corridors()
                self.assertEqual(len(corridors),1)
                self.assertFalse(traffic.pedestrian_evade(world,npc,now[0],.05,corridors),'No instantaneous reaction')
                self.assertFalse(traffic.pedestrian_evade(world,npc,now[0]+.10,.05,corridors))
                self.assertEqual(npc['position'],[0.,0.,14.])
                reacted=False
                for i in range(3,34):
                    if traffic.pedestrian_evade(world,npc,now[0]+i*.05,.05,corridors) and not reacted:
                        reacted=True
                        self.assertEqual(npc['activity'],'evade')
                        self.assertEqual(npc['stance'],'sprint')
                        self.assertLessEqual(abs(npc['position'][0]),.191)
                self.assertTrue(reacted)
                self.assertGreater(abs(npc['position'][0]),1.65)
                self.assertEqual(npc['hp'],100)
                self.assertFalse(intersects([0.,.085,14.],0.,world.body_box(npc['position']),car))
                npc.update(position=[0.,0.,14.],yaw=math.pi,activity=None,vehicleEvadeGoal=None,vehicleEvadeUntil=0.)
                npc.pop('trafficNotice',None)
                with patch.object(world,'blocked',side_effect=lambda q:abs(q[0])>.26):
                    self.assertFalse(traffic.pedestrian_evade(world,npc,102.,.05,corridors))
                    for i in range(1,15):traffic.pedestrian_evade(world,npc,102.+i*.05,.05,corridors)
                    self.assertEqual(npc['position'],[0.,0.,14.])
                    self.assertEqual(npc['activity'],'watch-traffic')
                for pos in ([0.,0.,27.],[0.,3.2,14.]):
                    npc.update(position=pos,vehicleEvadeGoal=None,vehicleEvadeUntil=0.)
                    self.assertFalse(traffic.pedestrian_evade(world,npc,103.,.05,corridors))

    def test_pedestrian_awareness_and_occlusion(self):
        from free_world import FreeWorld
        from types import SimpleNamespace
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:100.);traffic=world.traffic
            car=traffic.cars['car-1'];traffic.cars={car['id']:car}
            world.terrain=traffic.terrain=SimpleNamespace(height=lambda x,z:0.,water=lambda x,z:0.)
            traffic.service=None;traffic.medical=None
            npc=world.village.npcs[0];world.village.npcs=[npc];world.players.clear()
            car.update(position=[0.,.085,20.],yaw=0.,speed=5.,npc=False)
            wall={'bounds':[[-2.,0.,16.],[4.,3.,.25]]}
            corridors=traffic.moving_vehicle_corridors()
            with patch.object(world.village,'walk_height',return_value=0.),patch.object(world,'solid_rows',side_effect=lambda:iter([])):
                npc.update(position=[0.,0.,14.],hp=100,yaw=0.,activity=None,dialogue=None)
                for i in range(20):
                    self.assertFalse(traffic.pedestrian_evade(world,npc,100.+i*.05,.05,corridors))
                self.assertEqual(npc['position'],[0.,0.,14.])
                npc['yaw']=math.pi
                with patch.object(world,'solid_rows',side_effect=lambda:iter([wall])):
                    for i in range(20):
                        self.assertFalse(traffic.pedestrian_evade(world,npc,102.+i*.05,.05,corridors))
                    self.assertEqual(npc['position'],[0.,0.,14.])
                # Looking toward the vehicle with a clear view starts the
                # normal reaction timer, not a guaranteed instant dodge.
                self.assertFalse(traffic.pedestrian_evade(world,npc,104.,.05,corridors))
                self.assertIsNotNone(npc.get('trafficNotice'))
                for i in range(1,18):
                    if traffic.pedestrian_evade(world,npc,104.+i*.05,.05,corridors):break
                else:self.fail('A visible vehicle was never noticed')
                self.assertEqual(npc['activity'],'evade')

    def test_spatial_collision_index_matches_full_scan(self):
        from free_traffic import SolidIndex,nearby_solids,car_bounds,vehicle_solid_intersects
        from free_world import FreeWorld
        from types import SimpleNamespace
        rows=[{'id':(x,z),'bounds':[[x*8.-.35,0.,z*8.-.35],[.7,3.,.7]]}
              for x in range(-10,11) for z in range(-10,11)]
        index=SolidIndex(rows)
        for x,z in ((0.,0.),(7.75,8.),(-8.1,-.01),(23.8,-25.1),(60.,60.)):
            for yaw in (0.,.65,math.pi/2):
                p=[x,.085,z];b,s=car_bounds(p,yaw)
                candidates=nearby_solids(index,b,s,.001)
                self.assertLess(len(candidates),len(rows)//10)
                expected=[o['id'] for o in rows if vehicle_solid_intersects(p,yaw,o)]
                actual=[o['id'] for o in candidates if vehicle_solid_intersects(p,yaw,o)]
                self.assertEqual(expected,actual)
        # Collision edits replace the active slice without leaving an old
        # spatial bin that could hide a new obstacle.
        index[:]=[{'id':'new','bounds':[[100.,0.,100.],[1.,2.,1.]]}]
        self.assertEqual(index.nearby(-1.,-1.,1.,1.),[])
        self.assertEqual(index.nearby(99.,99.,102.,102.)[0]['id'],'new')
        world=FreeWorld.__new__(FreeWorld)
        world.revision=1;world.village=SimpleNamespace(door_revision=0);world._simulating=True
        world.exterior_solid_rows=lambda:iter(rows)
        world.medical=SimpleNamespace(solids=lambda:[])
        world.clock=lambda:0.
        first=world.collision_solids();self.assertIs(first,world.collision_solids())
        world.village.door_revision+=1
        self.assertIsNot(first,world.collision_solids())
        second=world.collision_solids();world.revision+=1
        self.assertIsNot(second,world.collision_solids())

    def test_vehicle_pedestrians_are_not_rigid_stops(self):
        from free_world import FreeWorld
        from free_traffic import intersects
        from types import SimpleNamespace
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0]);traffic=world.traffic
            world.enter('a',{'slot':0,'nickname':'Driver','avatar':DEFAULT_AVATAR})
            world.enter('b',{'slot':1,'nickname':'Walker','avatar':DEFAULT_AVATAR})
            car=traffic.cars['car-1'];traffic.cars={car['id']:car}
            flat=SimpleNamespace(height=lambda x,z:0.,water=lambda x,z:0.)
            world.terrain=traffic.terrain=flat;traffic.service=None;traffic.medical=None
            npc=world.village.npcs[0];world.village.npcs=[npc]
            row=world.players['a'];other=world.players['b']
            row.update(vehicle=car['id'],position=[0.,.085,20.])
            other.update(position=[10.,0.,10.])
            with patch.object(world.village,'walk_height',return_value=0.),patch.object(world,'solid_rows',side_effect=lambda:iter([])):
                car.update(position=[0.,.085,20.],yaw=0.,speed=1.,npc=False,parked=False,
                           owner='a',ownerLife=row['life'],input=[1.,0.],inputAt=100.)
                npc.update(position=[0.,0.,17.34],hp=100)
                self.assertTrue(traffic.occupied(world,car,[0.,.085,19.94],0.,[]))
                self.assertFalse(traffic.occupied(world,car,[0.,.085,19.94],0.,[],walkers=False))
                with patch.object(world,'blocked',return_value=True):
                    now[0]+=.05;traffic.tick(world,now[0])
                    self.assertLess(car['position'][2],20.)
                    self.assertGreater(car['speed'],0.)
                    self.assertLess(npc['hp'],100)
                    self.assertGreater(npc['vehicleDownUntil'],now[0])
                    hp=npc['hp']
                    now[0]+=.05;traffic.tick(world,now[0])
                    self.assertEqual(npc['hp'],hp,'A fallen actor cannot receive repeated per-tick damage')
                    self.assertLess(car['position'][2],19.94)
                npc['position']=[15.,0.,15.]
                car.update(position=[0.,.085,20.],speed=.3)
                other.update(position=[0.,0.,17.34],hp=100)
                result=traffic.pedestrian_contact(world,car,car['position'],[0.,.085,19.94],0.,.3,[],101.)
                self.assertEqual(result,.3)
                self.assertEqual(other['hp'],100)
                self.assertTrue(other.get('vehiclePushed'))
                self.assertFalse(intersects([0.,.085,19.94],0.,world.body_box(other['position']),car))
                self.assertTrue(world.update(other,{'life':other['life']},101.))
                wall={'bounds':[[-2.,0.,17.20],[4.,3.,.35]]}
                self.assertTrue(traffic.occupied(world,car,[0.,.085,19.94],0.,[wall],walkers=False))

    def test_automatic_service_and_traffic_pass_pedestrians(self):
        from free_world import FreeWorld
        from free_traffic import vehicle_dimensions
        from types import SimpleNamespace
        from traffic_flow import TrafficFlow
        now=[100.]
        class Straight:
            length=280.
            def center(self,d):return [0.,100.-d%self.length]
            def sample(self,d):return 0.,100.-d%self.length,0.
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0]);traffic=world.traffic
            flat=SimpleNamespace(height=lambda x,z:0.,water=lambda x,z:0.)
            world.terrain=traffic.terrain=flat
            tow,medical=traffic.service,traffic.medical
            npc=world.village.npcs[0];world.village.npcs=[npc];world.players.clear()
            car=traffic.cars['car-1']
            with patch.object(world.village,'walk_height',return_value=0.),patch.object(world,'solid_rows',side_effect=lambda:iter([])),patch.object(world,'blocked',return_value=True):
                for service in (tow,medical):
                    traffic.cars.clear()
                    traffic.service=tow if service is tow else None
                    traffic.medical=medical if service is medical else None
                    service.position=[0.,.085,20.];service.yaw=0.;service.path=[[0.,.085,10.]]
                    _,_,length=vehicle_dimensions(service.collision_shape)
                    npc.update(position=[0.,0.,20.-length/2-.26],hp=100,vehicleDownAt=None,vehicleDownUntil=0.,medicalState=None)
                    if service is tow:ok=tow.move(world,.05,[])
                    else:ok=medical.move(.05,[])
                    self.assertTrue(ok)
                    self.assertLess(service.position[2],20.)
                    self.assertLess(npc['hp'],100)
                traffic.service=None;traffic.medical=None
                traffic.cars={car['id']:car};traffic.routes=[Straight()]
                flow=TrafficFlow(traffic,{'roads':[],'roadJunctions':[]})
                car.update(route=0,d=80.,position=[0.,.085,20.],yaw=0.,speed=3.,npc=True,parked=False,owner=None)
                npc.update(position=[0.,0.,17.34],hp=100,vehicleDownAt=None,vehicleDownUntil=0.,medicalState=None)
                flow.npc_step(world,car,.05,[],101.)
                self.assertLess(car['position'][2],20.)
                self.assertGreater(car['speed'],0.)
                self.assertLess(npc['hp'],100)

    def test_pedestrian_vehicle_index_keeps_exact_collision_results(self):
        import random
        import free_traffic as traffic_module
        from free_traffic import Traffic
        traffic=Traffic.__new__(Traffic)
        traffic.service=None;traffic.medical=None
        traffic.cars={}
        rng=random.Random(741)
        for i in range(40):
            car={'id':str(i),'position':[rng.uniform(-100,100),rng.uniform(0,3),rng.uniform(-100,100)],
                 'yaw':rng.uniform(-math.pi,math.pi),'bodyPhysics':True,
                 'pitch':rng.uniform(-.6,.6),'roll':rng.uniform(-.35,.35),'towed':i%9==0}
            if i%2==0:car['collisionShape']={'size':[2.,1.6,4.4],'base':.12,
                'hull':[[-.8,-2.2],[.8,-2.2],[1.,-1.6],[1.,1.6],[.8,2.2],[-.8,2.2],[-1.,1.6],[-1.,-1.6]]}
            traffic.cars[car['id']]=car
        index=traffic.pedestrian_vehicle_index()
        points=[[rng.uniform(-130,130),rng.uniform(-.5,4),rng.uniform(-130,130)] for _ in range(300)]
        for car in traffic.cars.values():
            x,y,z=car['position']
            points.extend([[x+dx,y-.085,z+dz] for dx in (-2.,0.,2.) for dz in (-2.,0.,2.)])
        with patch.object(traffic_module,'intersects',wraps=traffic_module.intersects) as exact:
            # Compare both broad phases against an independent full scan.
            # The live path now filters far cars even without a frozen index.
            reference=[]
            for x,y,z in points:
                body=([x-.25,y+.015,z-.25],[.5,1.6-.015,.5])
                reference.append(any(not c.get('towed') and exact(c['position'],c['yaw'],body,c)
                                     for c in traffic.cars.values()))
            original_count=exact.call_count
            self.assertGreater(sum(reference),0)
            for car_index in (None,index):
                exact.reset_mock()
                self.assertEqual([traffic.walk_blocked(p,car_index=car_index) for p in points],reference)
                self.assertLess(exact.call_count,original_count/4)
        for car in traffic.cars.values():
            p=car['position']
            self.assertEqual(traffic.walk_blocked(p,ignore=car['id']),traffic.walk_blocked(p,ignore=car['id'],car_index=index))

    def test_vehicle_pedestrian_overlap_recovery(self):
        from free_world import FreeWorld
        from free_traffic import intersects
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0])
            traffic=world.traffic;car=traffic.cars['car-11']
            traffic.cars={car['id']:car}
            npc=world.village.npcs[0];world.village.npcs=[npc]
            p=car['position'][:]
            npc.update(position=[p[0],p[1]-.085,p[2]],hp=100,
                       velocity=[1.,0.,0.],moving=True,trail=[[100.,*p,0.,1.]])
            self.assertTrue(traffic.walk_blocked(npc['position']))
            traffic.separate_pedestrians(world)
            self.assertFalse(traffic.walk_blocked(npc['position']))
            self.assertFalse(intersects(car['position'],car['yaw'],world.body_box(npc['position'])))
            self.assertEqual(npc['velocity'],[0.,0.,0.])
            self.assertFalse(npc['trail'])
            self.assertEqual(npc['motionReset'],1)
            traffic.separate_pedestrians(world)
            self.assertEqual(npc['motionReset'],1)

    def test_former_driver_lifetime_and_vehicle_impact(self):
        from free_world import FreeWorld, npc_game_hit
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0])
            world.enter('a',{'slot':0,'nickname':'Driver','avatar':DEFAULT_AVATAR})
            traffic=world.traffic;taxi=traffic.cars['car-11']
            traffic.cars={taxi['id']:taxi}
            row=world.players['a'];p=taxi['position'][:]
            row['position']=[p[0]+2.,p[1],p[2]]
            traffic.enter(world,'a',row,{'id':taxi['id']},now[0])
            driver=next(n for n in world.village.npcs if n.get('driverCar')==taxi['id'])
            self.assertTrue(taxi['driverAway'])
            start=driver['position'][:]
            now[0]+=20.
            with patch.object(world,'blocked',return_value=False):
                world.village.roam_driver(driver,now[0],.05,world.players,world.blocked)
            self.assertIn(driver,world.village.npcs)
            self.assertNotEqual(driver['position'],start)
            self.assertIs(world.village.add_driver(taxi,start,0.,now[0]),driver)
            self.assertEqual(len([n for n in world.village.npcs if n.get('driverCar')==taxi['id']]),1)
            snap=world.snapshot('a',row)
            self.assertFalse(snap['departedDrivers'])
            self.assertTrue(any(n['slot']==driver['slot'] for n in snap['npcs']))
            # A former driver is a normal target in the authoritative game.
            driver.update(position=[0.,0.,0.],yaw=0.)
            self.assertEqual(npc_game_hit([0.,1.1,3.],[0.,0.,-1.],driver,8.)[1],'torso')
            self.assertFalse(world.village.damage_npc(driver,'a',25,now[0]))
            self.assertEqual(driver['hp'],75)
            self.assertIsNone(driver['weapon'])
            # Resolve a vehicle impact on a real NPC with no scenery in its way.
            q=p[:];driver.update(position=[q[0],q[1]-.085,q[2]-1.9],hp=100)
            static=[]
            self.assertTrue(traffic.occupied(world,taxi,q,0.,static))
            allowed,speed=traffic.player_impact(world,taxi,q,0.,5.,static,now[0])
            self.assertTrue(allowed);self.assertLess(speed,5.)
            self.assertEqual(driver['hp'],40)
            self.assertGreater(driver['vehicleDownUntil'],now[0])
            self.assertFalse(traffic.occupied(world,taxi,q,0.,static))
            from free_traffic import intersects
            self.assertFalse(intersects(q,0.,world.body_box(driver['position'])))
            self.assertGreater(driver.get('motionReset',0),0)
            self.assertFalse(driver['trail'])
            hit=next(n for n in world.village.snapshot() if n['slot']==driver['slot'])
            self.assertGreater(hit['vehicleDownRemaining'],0.)
            self.assertFalse(world.village.hit_by_vehicle(driver,'a',100,now[0]+.1))
            self.assertEqual(driver['hp'],40)
            world.village.medical=None  # legacy fallback when no hospital is available
            # Defeat and respawn reuse the same pedestrian identity.
            self.assertTrue(world.village.damage_npc(driver,'a',100,now[0]+.2))
            self.assertTrue(any(n['slot']==driver['slot'] for n in world.village.corpses(now[0]+.2)))
            now[0]+=16.
            with patch.object(world,'blocked',return_value=False):
                world.village._step(now[0],.05,world.players,world.blocked,None,world.solid_rows,world.body_box,[0.,0.,0.])
            self.assertEqual(driver['hp'],100)
            self.assertEqual(driver['life'],2)
            self.assertIsNone(driver['vehicleDownAt'])

    def test_vehicle_breaks_building_collision_and_persists(self):
        from free_world import FreeWorld
        from free_traffic import vehicle_solid_intersects
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0]);structure=world.village.structure
            house=structure.rows['building-0-0'];b,s=house['bounds']
            side=house['door']['side'];yaw=side*math.pi/2
            q=[house['door']['front']+side*2.15,b[1]+.085,b[2]+s[2]*.25]
            def contacts():
                return [p for p in structure.solids() if p['id'].startswith(house['id']+':') and vehicle_solid_intersects(q,yaw,p)]
            self.assertTrue(contacts())
            revision=world.revision
            self.assertFalse(world.vehicle_damage_structure(q,yaw,1.))
            self.assertEqual(world.revision,revision)
            self.assertTrue(world.vehicle_damage_structure(q,yaw,8.))
            self.assertEqual(world.revision,revision+1)
            destroyed=[p for p in structure.by_building[house['id']] if p['stage']==4]
            self.assertTrue(destroyed);self.assertLessEqual(len(destroyed),32)
            self.assertFalse(contacts(),'the destroyed wall must have a real opening')
            again=FreeWorld(tmp,lambda:now[0])
            self.assertTrue(all(again.village.structure.parts[p['id']]['stage']==4 for p in destroyed))

    def test_recovery_truck_workshop_and_return_to_traffic(self):
        from free_world import FreeWorld
        from vehicle_service import PICKUP_WAIT
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0]);traffic=world.traffic;service=traffic.service
            self.assertIsNotNone(service.station)
            self.assertEqual(service.phase,'idle')
            self.assertEqual(service.snapshot()['id'],'tow-service')
            c=traffic.cars['car-11'];traffic.cars={c['id']:c};world.village.npcs=[]
            c.update(position=[0.,world.terrain.height(0.,104.)+.085,104.],yaw=0.,speed=0.,
                     hp=0,damage=[100]*4,fireAt=94.,explodedAt=100.,wreckedAt=100.,
                     npc=False,driverAway=True,owner=None,serviceState=None)
            parts=traffic.static(world);original=c['position'][:]
            service.tick(world,100.+PICKUP_WAIT-.1,.25,parts)
            self.assertEqual(service.phase,'idle')
            seen=set();repaired=False
            for i in range(1200):
                now[0]=100.+PICKUP_WAIT+i*.25
                service.tick(world,now[0],.25,parts)
                seen.add(service.phase)
                if c.get('serviceState')=='towing':
                    for a,b in zip(c['position'],service.bed()):self.assertAlmostEqual(a,b)
                    self.assertTrue(c['towed'])
                if c.get('serviceState')=='repairing':
                    self.assertEqual(c['position'],service.station['bay'])
                    self.assertFalse(c['towed'])
                    self.assertEqual(c['hp'],0)
                    repaired=True
                service.repair_tick(world,c,now[0])
                if c.get('serviceState')=='departing':
                    service.depart(world,c,.25,parts)
                if repaired and c['hp']==100 and c.get('serviceState') is None and service.phase=='idle':break
            self.assertTrue({'pickup','checking-haul','loading','haul','unloading','return'}<=seen)
            self.assertTrue(repaired)
            self.assertEqual(c['hp'],100)
            self.assertEqual(c['damage'],[0]*4)
            self.assertFalse(c['towed'])
            self.assertIsNone(c.get('serviceState'))
            self.assertTrue(c['npc'])
            self.assertEqual(c['driverGeneration'],1)
            self.assertNotEqual(c['position'],original)
            self.assertEqual(service.phase,'idle')
            self.assertTrue(service.reserved(*service.station['bounds']))

    def test_recovery_skips_inaccessible_nearer_wreck(self):
        from types import SimpleNamespace
        from free_world import FreeWorld
        from vehicle_service import PICKUP_WAIT, station_at
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0]);traffic=world.traffic;service=traffic.service
            # Deterministic flat fixture: the nearer car is surrounded by
            # walls; the farther one has an open road and loading approach.
            flat=SimpleNamespace(height=lambda x,z:0.,water=lambda x,z:0.)
            world.terrain=traffic.terrain=flat
            service.station=station_at(18.,78.);service.position=service.station['home'][:]
            service.yaw=math.pi/2
            world.village.npcs=[];world.players.clear()
            open_car=traffic.cars['car-11'];blocked=traffic.cars['car-1']
            for c,p in ((open_car,[0.,.085,104.]),(blocked,[-6.,.085,87.])):
                c.update(position=p,yaw=0.,speed=0.,owner=None,npc=False,hp=0,
                         damage=[100]*4,fireAt=94.,explodedAt=100.,wreckedAt=100.,
                         driverAway=True,towed=False,serviceState=None)
            blocked['explodedAt']=90.
            traffic.cars={c['id']:c for c in (open_car,blocked)}
            obstacles=[{'bounds':[[x,0.,z],size]} for x,z,size in
                       [(-10.,83.,[8.,3.,.4]),(-10.,90.6,[8.,3.,.4]),
                        (-10.,83.,[.4,3.,8.]),(-2.4,83.,[.4,3.,8.])]]
            parts=service.solids()+obstacles
            initial=service.position[:];now[0]+=PICKUP_WAIT
            with patch.object(world,'solid_rows',side_effect=lambda:iter(parts)):
                service.tick(world,now[0],.25,parts)
                self.assertEqual(service.target,blocked['id'])
                for _ in range(20):
                    now[0]+=.25;service.tick(world,now[0],.25,parts)
                    if service.target==open_car['id']:break
                self.assertEqual(service.target,open_car['id'])
                self.assertEqual(service.position,initial)
                self.assertGreater(blocked.get('towRetryAt',0.),now[0])
                for _ in range(1200):
                    now[0]+=.25;service.tick(world,now[0],.25,parts)
                    service.repair_tick(world,open_car,now[0])
                    if open_car.get('serviceState')=='departing':service.depart(world,open_car,.25,parts)
                    if open_car['hp']==100 and open_car.get('serviceState') is None:break
                self.assertEqual(open_car['hp'],100)
                self.assertEqual(blocked['hp'],0)

    def test_country_road_layout_and_terrain_migration(self):
        import sqlite3
        from contextlib import closing
        from free_terrain import Terrain, build_terrain, load_terrain, clear_road_tree, road_layout, lake_radius
        from village import make_scenery, Village
        original=build_terrain()
        # Reproduce a database written by 0.15.19/0.15.20.
        old={k:v for k,v in original.items() if k not in ('roads','roadVersion','roadJunctions')}
        with closing(sqlite3.connect(':memory:')) as db,db:
            db.execute('CREATE TABLE free_terrain (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL)')
            db.execute('INSERT INTO free_terrain VALUES(1,?)',(json.dumps(old),))
            terrain=load_terrain(db,[])
            self.assertEqual({k:terrain.doc[k] for k in old},old)
            self.assertEqual(terrain.doc['roads'],road_layout())
            self.assertEqual(load_terrain(db,[]).doc,terrain.doc)
        roads=terrain.doc['roads']
        self.assertEqual(len(roads),8)
        nodes={}
        for r in roads:
            a,b=tuple(r['points'][0]),tuple(r['points'][-1])
            nodes.setdefault(a,set()).add(b);nodes.setdefault(b,set()).add(a)
        # The two new spurs connect to the interior of existing road segments.
        for point,road_id in [((0,-73.727273),'east-country'),((0,122),'hotel-south')]:
            trunk=next(r for r in roads if r['id']==road_id)['points']
            self.assertTrue(any(math.dist(a,point)+math.dist(point,b)-math.dist(a,b)<.01 for a,b in zip(trunk,trunk[1:])))
            a=tuple(trunk[0]);nodes[a].add(point);nodes[point].add(a)
        # The existing main village street completes the loop.
        a,b=(-65,-58.5),(-65,-1.5)
        nodes[a].add(b);nodes[b].add(a)
        pending=[(0,150)];seen=set()
        while pending:
            n=pending.pop()
            if n in seen:continue
            seen.add(n);pending.extend(nodes[n]-seen)
        self.assertEqual(seen,set(nodes))
        total=0.
        for r in roads:
            self.assertGreaterEqual(r['width'],6)
            for a,b in zip(r['points'],r['points'][1:]):
                length=math.dist(a,b);total+=length
                steps=max(1,math.ceil(length))
                for i in range(steps+1):
                    t=i/steps;x=a[0]+(b[0]-a[0])*t;z=a[1]+(b[1]-a[1])*t
                    self.assertLessEqual(max(abs(x),abs(z)),150)
                    for lake in terrain.doc['lakes']:
                        self.assertGreater(lake_radius(x,z,lake),1+(r['width']/2+.65)/min(lake['rx'],lake['rz']))
                    for hx in (-80,-50):
                        for hz in (-49,-30,-11):
                            self.assertGreater(math.hypot(max(0,abs(x-hx)-5),max(0,abs(z-hz)-5)),r['width']/2+.65)
        # V4 widened the west-country curve around the final town lot.
        self.assertAlmostEqual(total,885.070155,places=5)
        trees=[r for r in make_scenery(terrain) if r['kind']=='tree']
        suppressed=[r for r in trees if clear_road_tree(terrain.doc,r)]
        self.assertTrue(suppressed);self.assertGreater(len(trees)-len(suppressed),150)
        tree=next(r for r in suppressed if not clear_road_tree(old,r))
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/'roads.sqlite3'
            legacy=Village(path,[],lambda:10.,terrain=Terrain(old))
            self.assertIn(tree['id'],legacy.rows)
            with closing(sqlite3.connect(path)) as db,db:
                db.execute('UPDATE village_state SET hp=10 WHERE id=?',(tree['id'],))
            migrated=Village(path,[],lambda:11.,terrain=terrain)
            self.assertNotIn(tree['id'],migrated.rows)
            self.assertEqual(len([r for r in migrated.rows.values() if r['kind']!='tree']),6)
            with closing(sqlite3.connect(path)) as db:
                self.assertEqual(db.execute('SELECT hp FROM village_state WHERE id=?',(tree['id'],)).fetchone()[0],10)

    def test_natural_terrain_persistence_and_migration(self):
        import sqlite3
        from contextlib import closing
        from free_terrain import Terrain, build_terrain, load_terrain, ensure_lake_depth, CONFIG, N
        from village import make_scenery
        t=Terrain(build_terrain());self.assertEqual(len(t.heights),N*N)
        self.assertGreater(max(t.heights),1000);self.assertEqual(len(t.doc['lakes']),2)
        for lake in t.doc['lakes']:
            self.assertGreater(t.water(lake['x'],lake['z'])-t.height(lake['x'],lake['z']),2.5)
        self.assertFalse(ensure_lake_depth(t.doc),'depth migration is idempotent')
        old=make_scenery();new=make_scenery(t)
        self.assertGreater(len(new),len(old));self.assertEqual([r['id'] for r in new[:len(old)]],[r['id'] for r in old])
        for row in new:
            if row['kind']=='tree':
                b,s=row['bounds'];self.assertAlmostEqual(b[1],t.height(b[0]+s[0]/2,b[2]+s[2]/2),places=4)
        x,z,*_=CONFIG['hills'][0];b=[x-2,0,z-2];s=[4,3,4]
        lake=CONFIG['lakes'][0];protected=[(b,s),([lake['x']-1,0,lake['z']-1],[2,3,2])]
        with closing(sqlite3.connect(':memory:')) as db,db:
            migrated=load_terrain(db,protected);self.assertEqual(migrated.max_height(b,s),0)
            self.assertEqual(len(migrated.doc['lakes']),1)
            self.assertEqual(load_terrain(db,[]).doc,migrated.doc)


    def test_account_cookie_survives_restart_and_reauth_preserves_room(self):
        import sqlite3
        from world_capture import digest
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);jar=http.cookiejar.CookieJar()
            opener=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
            def launch(port=0):
                srv=create_server(port=port,data_dir=root,guest_game=True,world_capture=True)
                thread=threading.Thread(target=srv.serve_forever,daemon=True);thread.start()
                return srv,thread
            def stop(srv,thread):
                srv.shutdown();srv.server_close();thread.join(5)
            def req(base,path,data=None,client=opener):
                raw=None if data is None else json.dumps(data).encode()
                request=urllib.request.Request(base+path,data=raw,headers={'Content-Type':'application/json'})
                with client.open(request,timeout=5) as res:
                    self.assertEqual(res.headers['Cache-Control'],'no-store')
                    return json.load(res)
            def expect_session_required(base,path,data=None,client=opener):
                with self.assertRaises(urllib.error.HTTPError) as err:req(base,path,data,client)
                self.assertEqual(err.exception.code,401)
                self.assertEqual(json.load(err.exception)['code'],'session_required')
            srv,thread=launch();base='http://127.0.0.1:'+str(srv.server_port)
            try:
                login={'email':'restart@example.invalid','password':'Restart-password-123'}
                profile=req(base,'/api/account',{'action':'register','nickname':'Restart Guest',**login})
                self.assertEqual(req(base,'/api/account',{'action':'profile'}),profile)
                cookie=next(c for c in jar if c.name=='sl_account')
                self.assertTrue(cookie.has_nonstandard_attr('HttpOnly'))
                self.assertEqual(cookie.get_nonstandard_attr('SameSite'),'Strict')
                custom={**profile['avatar'],'model':1}
                saved=req(base,'/api/account',{'action':'avatar','avatar':custom,'expected_slot':profile['slot']})
                self.assertEqual(saved['avatar'],custom)
                expect_session_required(base,'/api/account',{'action':'avatar','avatar':profile['avatar'],'expected_slot':profile['slot']+1})
                self.assertEqual(req(base,'/api/account',{'action':'profile'}),saved)
                world=req(base,'/api/game',{'action':'toggle_light','id':'surface_switch'})
                before=req(base,'/api/game')
                self.assertEqual(world['lights_on'],before['lights_on'])
                expect_session_required(base,'/api/game',client=urllib.request.build_opener())
            finally:stop(srv,thread)
            # Start a fresh HTTP server against the same persistent volume.
            # Cookies are host scoped, not port scoped.
            srv,thread=launch();base='http://127.0.0.1:'+str(srv.server_port)
            try:
                self.assertEqual(req(base,'/api/account',{'action':'profile'}),saved)
                self.assertEqual(req(base,'/api/game'),before)
                with sqlite3.connect(root/'genesis.sqlite3') as db:
                    db.execute('UPDATE game_account_sessions SET expires=0 WHERE secret=?',(digest(cookie.value),))
                expect_session_required(base,'/api/account',{'action':'profile'})
                expect_session_required(base,'/api/account',{'action':'avatar','avatar':custom})
                expect_session_required(base,'/api/game')
                expect_session_required(base,'/api/game',{'action':'toggle_light','id':'surface_switch'})
                self.assertEqual(req(base,'/api/account',{'action':'login',**login}),saved)
                self.assertEqual(req(base,'/api/game'),before)
                self.assertEqual(req(base,'/api/account',{'action':'profile'}),saved)
                with self.assertRaises(urllib.error.HTTPError) as err:
                    req(base,'/api/account',{'action':'login',**login,'password':'wrong password'})
                self.assertEqual(err.exception.code,401)
                self.assertNotIn('code',json.load(err.exception))
            finally:stop(srv,thread)

    def test_webp_room_models_including_trellis_texture_sources(self):
        import base64, struct
        from room_models import validate_glb, image_size, RoomModelStore
        # Real 17x19 static fixtures, no Pillow or network required at runtime.
        rgb=base64.b64decode('UklGRjYAAABXRUJQVlA4ICoAAADwAgCdASoRABMAPm0ylkekIqIhKAgAgA2JaQAAQnjkAAD++1XfDyAAAAA=')
        rgba=base64.b64decode('UklGRloAAABXRUJQVlA4WAoAAAAQAAAAEAAAEgAAQUxQSAoAAAABB9C9iAhERP8DVlA4ICoAAADwAgCdASoRABMAPm0ylkekIqIhKAgAgA2JaQAAQnjkAAD++1XfDyAAAAA=')
        lossless=base64.b64decode('UklGRiIAAABXRUJQVlA4TBUAAAAvEIAEEAdAIGmLt/0VKEL34oiI/gcA')
        def fixture(image, change=None):
            old=room_model_fixture()
            n=struct.unpack_from('<I',old,12)[0];g=json.loads(old[20:20+n])
            binary=old[28+n:]
            # TRELLIS may count alignment padding as part of the image view.
            image+=b'\0'*(-len(image)%4)
            g['bufferViews'].append({'buffer':0,'byteOffset':len(binary),'byteLength':len(image)})
            binary+=image;g['buffers'][0]['byteLength']=len(binary)
            g['images']=[{'bufferView':1,'mimeType':'image/webp'}]
            g['textures']=[{'extensions':{'EXT_texture_webp':{'source':0}}}]
            g['materials']=[{'pbrMetallicRoughness':{'baseColorTexture':{'index':0}}}]
            g['meshes'][0]['primitives'][0]['material']=0
            g['extensionsUsed']=['EXT_texture_webp'];g['extensionsRequired']=['EXT_texture_webp']
            if change:change(g)
            js=json.dumps(g,separators=(',',':')).encode();js+=b' '*(-len(js)%4)
            return struct.pack('<IIIII',0x46546c67,2,28+len(js)+len(binary),len(js),0x4e4f534a)+js+struct.pack('<II',len(binary),0x004e4942)+binary
        for image in (rgb,rgba,lossless):
            self.assertEqual(image_size(image,'image/webp'),(17,19))
            self.assertEqual(validate_glb(fixture(image)),{'triangles':1,'pixels':323})
            for extra in (b'',b'\0',b'\0\0',b'\0\0\0'):
                self.assertEqual(image_size(image+extra,'image/webp'),(17,19))
        for invalid in (rgb[:-1],rgb+b'\x01',rgb+b'\0'*4,b'not-webp'):
            with self.assertRaises(ValueError):image_size(invalid,'image/webp')
        # Reject an oversized frame, animated extended container and
        # an extended canvas whose dimensions disagree with the frame.
        too_big=bytearray(rgb);struct.pack_into('<H',too_big,26,2049)
        animated=bytearray(rgba);animated[20]|=2
        mismatch=bytearray(rgba);mismatch[24]=40
        for image in (bytes(too_big),bytes(animated),bytes(mismatch)):
            with self.assertRaises(ValueError):validate_glb(fixture(image))
        for change in (
            lambda g:g['textures'][0]['extensions']['EXT_texture_webp'].update(source=99),
            lambda g:g['textures'][0]['extensions']['EXT_texture_webp'].update(source=True),
            lambda g:g['textures'][0].update(source=0),
            lambda g:g['textures'][0].update(extensions={'EXT_texture_webp':None}),
            lambda g:g.update(extensionsRequired=[]),
            lambda g:g.update(extensionsUsed=['KHR_draco_mesh_compression']),
            lambda g:g['images'][0].update(uri='https://example.invalid/texture.webp'),
        ):
            with self.assertRaises(ValueError):validate_glb(fixture(rgb,change))
        with tempfile.TemporaryDirectory() as tmp:
            store=RoomModelStore(tmp);blob=fixture(rgba)
            item=store.add('a','trellis.glb',blob)
            self.assertEqual(store.get('a',item['added']),blob)
            with self.assertRaises(CaptureError):store.get('b',item['added'])

    def test_imported_object_motion_damage_repair_and_migration(self):
        import sqlite3
        from room_models import RoomModelStore
        with tempfile.TemporaryDirectory() as tmp:
            # Simulate a pre-0.12.6 database, without the new columns.
            with sqlite3.connect(Path(tmp)/'room_models.sqlite3') as db:
                db.execute("""CREATE TABLE room_models(id TEXT PRIMARY KEY,owner TEXT NOT NULL,name TEXT NOT NULL,data BLOB NOT NULL,bytes INTEGER NOT NULL,x REAL NOT NULL DEFAULT 0,y REAL NOT NULL DEFAULT 0,z REAL NOT NULL DEFAULT 0,extent REAL NOT NULL DEFAULT .8,rotation REAL NOT NULL DEFAULT 0,solid INTEGER NOT NULL DEFAULT 0,placed INTEGER NOT NULL DEFAULT 0,created REAL NOT NULL)""")
                db.execute('INSERT INTO room_models(id,owner,name,data,bytes,created) VALUES (?,?,?,?,?,?)',('a'*32,'owner','chair.glb',room_model_fixture(),len(room_model_fixture()),0))
            store=RoomModelStore(tmp)
            row=store.list('owner')['models'][0];self.assertEqual(row['hp'],100);self.assertIsNone(row['pose'])
            ident=row['id']
            def act(op,**kwargs):return store.action('owner',{'action':op,'id':ident,**kwargs},GameStore.WEAPON_DAMAGE)['models'][0]
            placed=act('place',x=1,y=0,z=1,extent=.8,rotation=0,solid=True)
            p={'position':[1.2,.5,1.3],'quaternion':[0,0,0,1],'base_y':.1,'revision':placed['revision']}
            moved=act('motion',**p);self.assertEqual(moved['pose']['p'],p['position'])
            with self.assertRaises(CaptureError):act('motion',**p)
            with self.assertRaises(CaptureError):store.action('other',{'action':'repair','id':ident})
            for bad in ({'position':[99,.5,0]},{'quaternion':[0,0,0,0]},{'base_y':-1}):
                with self.assertRaises(ValueError):act('motion',**{**p,'revision':moved['revision'],**bad})
            first=act('hit',weapon='pistol',hp=0,damage=9999);self.assertEqual(first['hp'],75)
            for _ in range(3):last=act('hit',weapon='pistol')
            self.assertEqual(last['hp'],0)
            with self.assertRaises(ValueError):act('motion',**{**p,'revision':last['revision']})
            self.assertEqual(RoomModelStore(tmp).list('owner')['models'][0],last)
            self.assertEqual(store.get('owner',ident),room_model_fixture())
            repaired=act('repair');self.assertEqual(repaired['hp'],100);self.assertEqual(repaired['pose'],moved['pose'])
            hidden=act('hide');self.assertFalse(hidden['placed'])
            self.assertEqual(hidden['hp'],100)

    def test_wall_mount_persistence_release_and_validation(self):
        from room_models import RoomModelStore
        from wall_damage import WALLS, nearest
        with tempfile.TemporaryDirectory() as tmp:
            store=RoomModelStore(tmp)
            added=store.add('a','picture.glb',room_model_fixture())['added']
            row=store.action('a',{'action':'place','id':added,'x':1,'y':0,'z':1,'extent':.8,'rotation':0,'solid':True})['models'][0]
            data={'action':'mount','id':added,'revision':row['revision'],'wall':'surface_3','anchor':[-4.88,1.7,2],'size':[.8,.6,.1],'extent':.8,'solid':True}
            for bad in ({'wall':'surface_0'},{'anchor':[-5.12,1.7,2]},{'anchor':[-4.88,2.95,2]},{'size':[1.1,.6,.1]}):
                with self.assertRaises(ValueError):store.action('a',{**data,**bad},walls={})
            mounted=store.action('a',data,walls={})['models'][0]
            self.assertEqual(mounted['mount']['wall'],'surface_3')
            self.assertAlmostEqual(mounted['pose']['p'][0],-4.818)
            self.assertEqual(mounted['rotation'],90)
            self.assertEqual(RoomModelStore(tmp).list('a')['models'][0],mounted)
            with self.assertRaises(CaptureError):store.action('b',data,walls={})
            w=WALLS['surface_3'];c,r=nearest(w,2-w['p'][2],1.7-w['p'][1])
            store.release_unsupported('a',{'surface_3':[[c,r,3]]})
            self.assertIsNotNone(store.list('a')['models'][0]['mount'])
            store.release_unsupported('a',{'surface_3':[[c,r,4]]})
            loose=store.list('a')['models'][0]
            self.assertIsNone(loose['mount']);self.assertEqual(loose['pose'],mounted['pose'])
            with self.assertRaises(ValueError):store.action('a',{**data,'revision':loose['revision']},walls={'surface_3':[[c,r,4]]})
            again=store.action('a',{**data,'revision':loose['revision']},walls={})['models'][0]
            dropped=store.action('a',{'action':'motion','id':added,'revision':again['revision'],'position':[0,1,0],'quaternion':[0,0,0,1],'base_y':.7})['models'][0]
            self.assertIsNone(dropped['mount'])
            near_wall=store.action('a',{'action':'motion','id':added,'revision':dropped['revision'],'position':[-4.86,.05,2],'quaternion':[0,0,0,1],'base_y':0})['models'][0]
            self.assertEqual(near_wall['pose']['p'],[-4.86,.05,2])
            self.assertIsNone(near_wall['mount'])
            with self.assertRaises(ValueError):
                store.action('a',{'action':'motion','id':added,'revision':near_wall['revision'],'position':[-5.1,.05,2],'quaternion':[0,0,0,1],'base_y':0})
            self.assertEqual(store.get('a',added),room_model_fixture())

    def test_free_world_npc_hit_reactions_and_long_range_game_ray(self):
        from free_world import FreeWorld, L
        from village import NPC_WALK_SPEED
        now=[100.]
        profile={'slot':0,'nickname':'Guest','avatar':DEFAULT_AVATAR}
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0]);world.enter('a',profile)
            row=world.players['a'];row.update(position=[0.,0.,0.],shield=0.)
            npc=world.village.npcs[0];world.village.npcs=[npc]
            npc.update(position=[80.,0.,0.],yaw=0.)
            def pulse(weapon,d):
                now[0]+=1.;row['weapon']=weapon
                length=math.sqrt(sum(x*x for x in d))
                return world.pulse('a',row,{'weapon':weapon,'direction':[x/length for x in d]},now[0])[1]
            with patch.object(world.village,'targets',return_value=[]):
                self.assertEqual(pulse('pistol',[1,0,0])['distance'],L['reach'])
                self.assertEqual(npc['hp'],100)
                row['position']=[38.,0.,0.]
                with patch.object(world.village,'solids',return_value=[]):
                    world.build('a',row,{'cell':[80,0,-1],'dims':[2,4,2]},now[0])
                block=next(iter(world.blocks.values()))
                row['position']=[0.,0.,0.]
                first=pulse('rifle',[1,0,0])
                self.assertAlmostEqual(first['distance'],40.)
                self.assertEqual(npc['hp'],100)
                self.assertEqual(block['hp'],10)
                self.assertEqual(len(world.impact_snapshot()),1)
                pulse('rifle',[1,0,0])
                self.assertEqual(block['hp'],0)
                self.assertEqual(world.impact_snapshot(),[])
                world.village.medical=None  # isolate legacy respawn and hit-zone regression
                hit=pulse('rifle',[1,0,0])
                self.assertGreater(hit['distance'],79.)
                self.assertEqual(hit['npcHit']['zone'],'head')
                self.assertTrue(hit['npcHit']['defeated'])
                self.assertEqual(row['score'],1)
                self.assertEqual(world.village.corpses(now[0])[0]['hitZone'],'head')
                self.assertEqual(len(world.village.corpses(now[0])[0]['wounds']),1)
                now[0]+=16
                world.tick_village(now[0])
                self.assertEqual(npc['hp'],100)
                self.assertEqual(npc['injured_legs'],[])
                self.assertEqual(npc.get('wounds'),[])
                npc.update(position=[80.,0.,0.],yaw=0.)
                row['position']=[79.88,0.,4.]
                hit=pulse('pistol',[0,.42-1.58,-4])
                self.assertEqual(hit['npcHit']['zone'],'left-leg')
                self.assertEqual(npc['hp'],75)
                snap=world.village.snapshot()[0]
                self.assertEqual(snap['injuredLegs'],['left-leg'])
                self.assertEqual(snap['hitSeq'],1)
                self.assertEqual(snap['hitZone'],'left-leg')
                self.assertEqual(len(snap['wounds']),1)
                self.assertEqual(snap['wounds'][0]['zone'],'left-leg')
                self.assertEqual(snap['hitAge'],0.)
                npc.update(position=npc['home'][:],route=0,target=None)
                row['position']=[npc['home'][0]+10,npc['home'][1],npc['home'][2]]
                now[0]+=.1;world.tick_village(now[0])
                self.assertFalse(npc['moving'])
                now[0]+=.5;world.tick_village(now[0])
                self.assertTrue(npc['moving'])
                self.assertAlmostEqual(math.hypot(npc['velocity'][0],npc['velocity'][2]),NPC_WALK_SPEED*.65)

    def test_free_world_shared_impact_marks_persistence_and_repair(self):
        from contextlib import ExitStack
        from free_world import FreeWorld
        now=[100.]
        profile={'slot':0,'nickname':'Builder','avatar':DEFAULT_AVATAR}
        with tempfile.TemporaryDirectory() as tmp, ExitStack() as cleanup:
            world=FreeWorld(tmp,lambda:now[0]);world.enter('a',profile)
            cleanup.callback(world.stop_simulation)
            row=world.players['a'];row.update(position=[0.,0.,.5],shield=0.,weapon='pistol')
            with patch.object(world.village,'solids',return_value=[]):
                world.build('a',row,{'cell':[8,0,0],'dims':[2,4,2]},now[0])
            block=next(iter(world.blocks.values()))
            now[0]+=1.
            with patch.object(world.village,'targets',return_value=[]):
                notice,shot=world.pulse('a',row,{'weapon':'pistol','direction':[1,0,0]},now[0])
            marks=world.impact_snapshot()
            self.assertEqual(len(marks),1)
            self.assertEqual(marks[0]['target'],'block:'+str(block['id']))
            self.assertEqual(marks[0]['object'],block['id'])
            self.assertEqual(marks[0]['distance'],4.)
            self.assertEqual(world.snapshot('a',row)['impacts'],marks)
            # Decals are coalesced by a background writer. Verify both the
            # immediate world state and the committed state after each change.
            self.assertTrue(world._impact_writer.flush())
            self.assertEqual(FreeWorld(tmp,lambda:now[0]).impact_snapshot(),marks)
            world.repair('a',row,{'id':block['id']},now[0]+1.)
            self.assertEqual(world.impact_snapshot(),[])
            self.assertTrue(world._impact_writer.flush())
            self.assertEqual(FreeWorld(tmp,lambda:now[0]).impact_snapshot(),[])
            row['position']=[0.,0.,0.]
            now[0]+=2.
            with patch.object(world.village,'targets',return_value=[]):
                _,ground=world.pulse('a',row,{'weapon':'pistol','direction':[0,-1,0]},now[0])
            self.assertTrue(ground['impact'])
            self.assertEqual(world.impact_snapshot()[0]['kind'],'terrain')
            # Budget limits persist in SQLite, even after restarting the world.
            for i in range(16):world.record_impact('terrain','terrain','terrain',ground,1)
            self.assertEqual(len(world.impact_snapshot()),12)
            for i in range(400):world.record_impact('fixture:'+str(i),'terrain','terrain',ground,1)
            self.assertEqual(len(world.impact_snapshot()),384)
            self.assertTrue(world._impact_writer.flush())
            self.assertEqual(FreeWorld(tmp,lambda:now[0]).impact_snapshot(),world.impact_snapshot())

    def test_free_world_shared_build_pvp_and_persistence(self):
        from free_world import FreeWorld, grid_box, SPAWN, HALF
        from hotel_lobby import HotelLobby
        import base64
        now=[10.]
        profile=lambda slot:{'slot':slot,'nickname':'Guest '+str(slot),'avatar':DEFAULT_AVATAR}
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0]);hall=HotelLobby(lambda:now[0])
            h=hall.request('a',{'action':'enter'},profile(0),[])
            with self.assertRaises(CaptureError):hall.take_free('a','wrong')
            # Move to the portal via the existing hall server's bounded updates.
            hall.players['a']['position']=[0,0,-64.5]
            hall.take_free('a',h['lease']);self.assertNotIn('a',hall.players)
            a=world.enter('a',profile(0));b=world.enter('b',profile(1))
            def req(who,session,op,**kw):
                return world.request(who,{'action':op,'lease':session['lease'],'life':session['life'],**kw})
            with self.assertRaises(CaptureError):req('a',b,'update',position=[0,0,146],yaw=0)
            with self.assertRaises(CaptureError):grid_box([-1,0,HALF-10],[2,2,2])
            with self.assertRaises(CaptureError):grid_box([HALF,0,0],[2,2,2])
            now[0]+=4
            self.assertEqual(SPAWN,[0,0,146]);self.assertEqual(HALF,300)
            self.assertEqual(grid_box([79,0,79],[2,2,2]),([79,0,79],[2,2,2]))
            self.assertEqual(grid_box([-2,0,58],[2,2,2]),([-2,0,58],[2,2,2]))
            with self.assertRaises(CaptureError):req('a',a,'update',position=[0,0,142],yaw=0,weapon='unknown')
            req('a',a,'update',position=[0,0,142],yaw=0,revision=1,weapon='pistol')
            req('b',b,'update',position=[2,0,142],yaw=0,revision=1)
            # Server stores canonical half-metre cells. Another guest sees the
            # same block but may not delete the builder's creation.
            jpeg=base64.b64decode('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAACAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAP/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAABf/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKgEhT//2Q==')
            tex=world.add_texture('a',a['lease'],'Testbild.jpg',jpeg)['added']
            self.assertEqual(world.texture('b',tex),jpeg)
            self.assertEqual(world.add_texture('a',a['lease'],'Same.jpg',jpeg)['added'],tex)
            with self.assertRaises(CaptureError):world.add_texture('b',a['lease'],'bad.jpg',jpeg)
            with self.assertRaises(CaptureError):world.add_texture('a',a['lease'],'bad.jpg',b'not jpeg')
            with self.assertRaises(CaptureError):req('b',b,'place',cell=[-2,0,278],dims=[2,2,2],texture=tex)
            built=req('a',a,'place',cell=[-2,0,278],dims=[2,2,2],texture=tex)
            with self.assertRaises(CaptureError):req('a',a,'texture_delete',id=tex)
            item=built['blocks'][0];self.assertNotIn('owner',item)
            self.assertEqual(req('b',b,'update',position=[2,0,142],yaw=0,revision=1)['blocks'],built['blocks'])
            with self.assertRaises(CaptureError):req('b',b,'remove',id=item['id'])
            now[0]+=.3
            with self.assertRaises(CaptureError):req('b',b,'place',cell=[-2,0,278],dims=[2,2,2],texture=None)
            # Shared construction survives a process restart.
            reopened=FreeWorld(tmp)
            self.assertEqual(len(reopened.blocks),1)
            self.assertEqual(reopened.own_textures('a')[0]['id'],tex)
            # Existing hotel damage profiles apply to the shared scene.
            with self.assertRaises(CaptureError):req('a',a,'pulse',direction=[1,0,0],weapon='unknown')
            with self.assertRaises(CaptureError):req('a',a,'pulse',direction=[1,0,0],weapon='m16')
            for weapon in ('pistol','rifle'):
                now[0]+=.6
                req('a',a,'update',position=[0,0,142],yaw=0,weapon=weapon)
                result=req('a',a,'pulse',direction=[1,0,0],weapon=weapon)
                self.assertTrue(result['shot']['impact'])
                self.assertEqual(result['shot']['playerHit']['slot'],1)
                if weapon=='pistol':
                    peer=next(p for p in result['peers'] if p['slot']==1)
                    self.assertEqual(peer['hitSeq'],1);self.assertEqual(peer['hitAge'],0.)
                    self.assertEqual(len(peer['wounds']),1);self.assertEqual(peer['wounds'][0]['id'],1)
                    self.assertEqual(len(peer['wounds'][0]['point']),3)
                    self.assertEqual(peer['hitZone'],'head');self.assertFalse(result['shot']['playerHit']['defeated'])
            self.assertTrue(result['shot']['playerHit']['defeated'])
            self.assertTrue(any(p['slot']==10001 and p['dead'] and len(p['wounds'])==2 for p in result['corpses']))
            self.assertEqual(next(p for p in result['peers'] if p['slot']==1)['wounds'],[])
            self.assertTrue(0<=result['dayPhase']<1)
            self.assertTrue(abs(result['weatherTime']-time.time())<5)
            self.assertAlmostEqual(result['dayPhase'],(result['weatherTime']%1200)/1200)
            self.assertEqual(result['score'],1)
            respawn=req('b',b,'update',position=[2,0,142],yaw=0,revision=result['revision'])
            self.assertEqual(respawn['life'],2);self.assertEqual(respawn['hp'],100)
            self.assertEqual(respawn['position'],[0,0,146])
            self.assertTrue(respawn['corrected'])
            now[0]+=.3
            req('a',a,'remove',id=item['id'])
            self.assertEqual(len(FreeWorld(tmp).blocks),0)
            req('a',a,'texture_delete',id=tex)
            self.assertEqual(world.own_textures('a'),[])
            req('a',a,'leave')
            returned=hall.return_free('a',profile(0),[])
            self.assertEqual(returned['position'],[0,0,-64.5])
            self.assertNotIn('a',world.players)
            with self.assertRaises(CaptureError):world.texture('a','missing')
            req('b',b,'abandon')
            self.assertEqual(world.players,{})

    def test_free_world_model_sharing_damage_repair_and_migration(self):
        from free_world import FreeWorld
        from room_models import RoomModelStore
        now=[10.]
        profile=lambda slot:{'slot':slot,'nickname':'Guest '+str(slot),'avatar':DEFAULT_AVATAR}
        with tempfile.TemporaryDirectory() as tmp:
            library=RoomModelStore(tmp);blob=room_model_fixture()
            source=library.add('a','model.glb',blob)['added']
            world=FreeWorld(tmp,lambda:now[0],GameStore.WEAPON_DAMAGE,library)
            a=world.enter('a',profile(0));b=world.enter('b',profile(1))
            def req(who,session,op,**kw):
                return world.request(who,{'action':op,'lease':session['lease'],'life':session['life'],**kw})
            now[0]+=4
            req('a',a,'update',position=[0,0,142],yaw=0,weapon='pistol')
            req('b',b,'update',position=[4,0,142],yaw=0)
            with self.assertRaises(CaptureError):
                req('b',b,'place',cell=[-2,0,274],dims=[4,4,4],sourceModel=source)
            made=req('a',a,'place',cell=[-2,0,274],dims=[4,4,4],sourceModel=source)
            item=made['blocks'][0];self.assertEqual(item['hp'],100);self.assertEqual(item['modelBytes'],len(blob))
            self.assertEqual(world.model('b',item['model']),blob)
            with self.assertRaises(CaptureError):world.model('outside',item['model'])
            now[0]+=.6
            hit=req('a',a,'pulse',direction=[0,0,-1],weapon='pistol')
            self.assertEqual(hit['blocks'][0]['hp'],75)
            self.assertEqual(hit['blocks'][0]['cell'],[-2,0,273])
            self.assertTrue(hit['shot']['impact'])
            now[0]+=.6
            req('a',a,'update',position=[0,0,142],yaw=0,weapon='rifle')
            hit=req('a',a,'pulse',direction=[0,0,-1],weapon='rifle')
            self.assertEqual(hit['blocks'][0]['hp'],0)
            with self.assertRaises(CaptureError):req('b',b,'repair',id=item['id'])
            req('a',a,'repair',id=item['id'])
            restored=FreeWorld(tmp,model_library=library)
            self.assertEqual(restored.blocks[item['id']]['hp'],100)
            self.assertEqual(library.get('a',source),blob)
            req('a',a,'remove',id=item['id'])
            self.assertEqual(world.models,{})
            self.assertEqual(library.get('a',source),blob)

    def test_free_world_inventory_metric_model_relocation(self):
        from free_world import FreeWorld, block_bounds
        from room_models import RoomModelStore
        now=[10.]
        profile=lambda slot:{'slot':slot,'nickname':'Guest '+str(slot),'avatar':DEFAULT_AVATAR}
        with tempfile.TemporaryDirectory() as tmp:
            library=RoomModelStore(tmp)
            source=library.add('a','model.glb',room_model_fixture())['added']
            world=FreeWorld(tmp,lambda:now[0],GameStore.WEAPON_DAMAGE,library)
            a=world.enter('a',profile(0));b=world.enter('b',profile(1))
            def req(who,session,op,**kw):
                return world.request(who,{'action':op,'lease':session['lease'],'life':session['life'],**kw})
            now[0]+=4
            req('a',a,'update',position=[0,0,142],yaw=0)
            req('b',b,'update',position=[4,0,142],yaw=0)
            first={'p':[0,0,139],'extent':.9,'rotation':90}
            made=req('a',a,'place',pose=first,sourceModel=source)
            item=made['blocks'][0]
            self.assertEqual(item['pose'],first)
            self.assertEqual(block_bounds(item)[1],[.9,.9,.9])
            self.assertEqual(item['version'],0)
            now[0]+=.6
            second={'p':[1,0,139],'extent':1.3,'rotation':180}
            with self.assertRaises(CaptureError):
                req('b',b,'relocate',id=item['id'],version=0,pose=second)
            moved=req('a',a,'relocate',id=item['id'],version=0,pose=second)
            self.assertEqual(len(moved['blocks']),1)
            self.assertEqual(moved['blocks'][0]['id'],item['id'])
            self.assertEqual(moved['blocks'][0]['model'],item['model'])
            self.assertEqual(moved['blocks'][0]['pose'],second)
            self.assertEqual(moved['blocks'][0]['version'],1)
            now[0]+=.6
            with self.assertRaises(CaptureError):
                req('a',a,'relocate',id=item['id'],version=0,pose=first)
            restored=FreeWorld(tmp,model_library=library)
            self.assertEqual(restored.blocks[item['id']]['pose'],second)
            self.assertEqual(restored.blocks[item['id']]['version'],1)
            self.assertEqual(len(restored.models),1)
            block=req('a',a,'place',cell=[-5,0,277],dims=[3,3,3])
            self.assertEqual(len(block['blocks']),2)
            other=next(r for r in block['blocks'] if r['id']!=item['id'])
            now[0]+=.6
            resized=req('a',a,'relocate',id=other['id'],version=0,cell=[-5,0,277],dims=[4,4,4])
            self.assertEqual(next(r for r in resized['blocks'] if r['id']==other['id'])['dims'],[4,4,4])

    def test_bundled_village_zip(self):
        import hashlib, io, json, zipfile
        from village_assets import VillageAssetStore, KEYS, BUNDLE_NAME, bundle_village_assets
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);source=root/'source';source.mkdir();dest=root/'bundled'
            self.assertEqual(bundle_village_assets(source,dest),[])
            self.assertEqual(json.loads((dest/'manifest.json').read_text()),[])
            models={k:room_model_fixture() for k in KEYS}
            out=io.BytesIO()
            with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
                for k,data in models.items():z.writestr(k+'.glb',data)
                z.writestr('LICENSE-Quaternius.txt','CC0')
                z.writestr('ASSET-REPORT.json','{}')
            blob=out.getvalue();archive=source/BUNDLE_NAME;archive.write_bytes(blob)
            with patch('village_assets.BUNDLE_SHA256',hashlib.sha256(blob).hexdigest()):
                self.assertEqual(bundle_village_assets(source,dest),list(KEYS))
                self.assertEqual(json.loads((dest/'manifest.json').read_text()),list(KEYS))
                self.assertEqual((dest/'LICENSE-Quaternius.txt').read_text(),'CC0')
                self.assertEqual((dest/'ASSET-REPORT.json').read_text(),'{}')
                store=VillageAssetStore(root,dest)
                self.assertEqual(store.manifest(),list(KEYS))
                for k,data in models.items():self.assertEqual(store.get(k),data)
                store.install(blob)
                archive.write_bytes(blob+b'corruption')
                with self.assertRaisesRegex(ValueError,'SHA256 mismatch'):
                    bundle_village_assets(source,dest)
                self.assertEqual(store.manifest(),list(KEYS))
                self.assertEqual((dest/'house-a.glb').read_bytes(),models['house-a'])
            archive.unlink()
            self.assertEqual(bundle_village_assets(source,dest),[])
            # An image without the bundle must never discard the persistent bank.
            self.assertEqual(VillageAssetStore(root,dest).manifest(),list(KEYS))
            (source/'house-a.glb').write_bytes(models['house-a'])
            self.assertEqual(bundle_village_assets(source,dest),['house-a'])
            self.assertEqual(json.loads((dest/'manifest.json').read_text()),['house-a'])

    def test_village_asset_store_atomic_install_and_persistence(self):
        from village_assets import VillageAssetStore, KEYS
        import io, zipfile
        def pack(names, bad=None):
            out=io.BytesIO()
            with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
                for name in names:z.writestr(name,b'bad' if name==bad else room_model_fixture())
            return out.getvalue()
        with tempfile.TemporaryDirectory() as tmp:
            store=VillageAssetStore(tmp,Path(tmp)/'bundled')
            self.assertEqual(store.manifest(),[])
            names=[k+'.glb' for k in KEYS]
            self.assertEqual(store.install(pack(names))['models'],list(KEYS))
            self.assertEqual(store.get('shop-a'),room_model_fixture())
            with self.assertRaises(CaptureError):store.install(pack(names,bad='shop-a.glb'))
            with self.assertRaises(CaptureError):store.install(pack(names+['../outside']))
            with self.assertRaises(CaptureError):store.install(pack(names[:-1]))
            reopened=VillageAssetStore(tmp,Path(tmp)/'bundled')
            self.assertEqual(reopened.manifest(),list(KEYS))
            self.assertEqual(reopened.get('shop-a'),room_model_fixture())
            with self.assertRaises(CaptureError):reopened.get('../outside')

    def test_vehicle_fells_tree_persistently(self):
        from free_world import FreeWorld
        from free_traffic import vehicle_solid_intersects
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0])
            tree=next(r for r in world.village.rows.values() if r['kind']=='tree')
            b,s=tree['bounds'];q=[b[0]+s[0]/2,b[1]+.085,b[2]+s[2]/2]
            self.assertTrue(vehicle_solid_intersects(q,0.,tree))
            self.assertFalse(world.vehicle_damage_trees(q,0.,1.))
            self.assertTrue(world.vehicle_damage_trees(q,0.,8.))
            self.assertEqual(tree['hp'],0)
            self.assertEqual(tree['fallYaw'],0.)
            self.assertNotIn(tree['id'],[r.get('id') for r in world.solid_rows()])
            self.assertIn(tree['id'],world.village.regrow_at)
            reopened=FreeWorld(tmp,lambda:now[0])
            self.assertEqual(reopened.village.rows[tree['id']]['hp'],0)

    def test_repair_crew_walks_works_and_rebuilds(self):
        from free_world import FreeWorld
        from village_structure import part_index
        from village_maintenance import QUIET_SECONDS
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0]);world.enter('a',{'slot':0,'nickname':'Witness','avatar':DEFAULT_AVATAR})
            structure=world.village.structure
            part=structure.parts['building-0-0:'+str(part_index(7,1,1))]
            structure.damage(part,4);part=structure.parts[part['id']]
            b,s=part['bounds'];z=b[2]+s[2]/2
            worker=world.village.npcs[0]
            x=b[0]+s[0]+2.4
            worker.update(position=[x,world.village.walk_height(x,z),z],home=[x,world.village.walk_height(x,z),z],target=None)
            world.village.npcs=[worker]
            world.players['a']['position']=[x+5,0.,z+3]
            crew=world.maintenance;crew.damaged(part['building'],now[0])
            crew.schedule(now[0]+QUIET_SECONDS-.1)
            self.assertIsNone(crew.job)
            now[0]+=QUIET_SECONDS+.1
            origin=worker['position'][:];seen=set()
            with patch.object(world,'blocked',return_value=False),patch.object(world.traffic,'build_blocked',return_value=False):
                for _ in range(600):
                    now[0]+=.05;crew.schedule(now[0])
                    crew.step(worker,now[0],.05)
                    if worker['moving']:seen.add('walking')
                    if worker['activity']=='repair':seen.add('repair')
                    if structure.parts[part['id']]['stage']==0:break
            self.assertEqual(seen,{'walking','repair'})
            self.assertEqual(structure.parts[part['id']]['stage'],0)
            self.assertNotEqual(worker['position'],origin)
            reopened=FreeWorld(tmp,lambda:now[0])
            self.assertEqual(reopened.village.structure.parts[part['id']]['stage'],0)

    def test_village_tree_regrowth_persists_and_respects_builds(self):
        from village import Village, TREE_REGROW_SECONDS
        now=[100000.]
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/'forest.sqlite3'
            village=Village(path,[],lambda:1.,lambda:now[0])
            tree=next(r for r in village.rows.values() if r['kind']=='tree')
            key=tree['id']
            village.damage_tree(tree,100)
            self.assertEqual(tree['hp'],0)
            self.assertEqual(village.regrow_at[key],now[0]+TREE_REGROW_SECONDS)
            now[0]+=TREE_REGROW_SECONDS-1
            village=Village(path,[],lambda:2.,lambda:now[0])
            self.assertFalse(village.regrow([]))
            self.assertEqual(village.rows[key]['hp'],0)
            now[0]+=1
            self.assertFalse(village.regrow([tree['bounds']]))
            now[0]+=1
            self.assertTrue(village.regrow([]))
            self.assertEqual(village.rows[key]['hp'],100)
            self.assertNotIn(key,village.regrow_at)
            again=Village(path,[],lambda:3.,lambda:now[0])
            self.assertEqual(again.rows[key]['hp'],100)
            self.assertNotIn(key,again.regrow_at)

    def test_original_asset_profiles_drive_world_layout(self):
        from village import make_scenery
        from village_structure import door_definition,door_part,colliders_for,prism_overlap,BUILDING_LAYOUT
        from free_world import FreeWorld
        from vehicle_service import station_at
        from medical_service import hospital_at
        native={'nativeOnly':True,'nativeScale':.8,'nativeHash':'a'*64,
                'size':[8.,7.,9.],'entrance':{'usable':True,'enabled':True,'x':1.,'z':4.,'width':1.4,'height':2.35,'floor':.175}}
        profiles={'house-a':native}
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:100.,native_buildings={'village':profiles})
            row=world.village.structure.rows['building-0-0']
            self.assertEqual(row['bounds'],[[-83.,0.,-53.5],[8.,7.,9.]])
            self.assertEqual(row['interior'],[])
            self.assertEqual(row['door']['z'],-50.)
            self.assertEqual(row['door']['width'],1.4)
            self.assertTrue(row['door']['enabled'])
            self.assertTrue(row['fit']['nativeOnly'])
        closed={**native,'entrance':{'usable':False,'enabled':False,'x':0.,'z':4.,'width':0.,'height':.175,'floor':.175}}
        row=next(r for r in make_scenery(native_profiles={'house-a':closed}) if r['id']=='building-0-0')
        row['damage']={};row['door']=door_definition(row);row['interior']=[]
        self.assertFalse(row['door']['usable']);self.assertEqual(door_part(row)['hp'],0)
        self.assertTrue(any(prism_overlap([-75.6,.2,-49.2],[.4,1.6,.4],p) for p in colliders_for(row)))
        work={**BUILDING_LAYOUT['service']['workshop'],'nativeOnly':True,'nativeScale':.7,
              'size':[14.,4.54,14.],'center':[9.7,0.,8.55],'driveable':True,'bayX':9.2,'bayZ':8.9}
        station=station_at(18.,78.,{'workshop':work})
        self.assertEqual(station['bay'],[27.2,.085,86.9])
        self.assertGreaterEqual(station['bounds'][0][0]+station['bounds'][1][0],18.+9.7+7.)
        hospital=hospital_at(-33.,-93.,{'hospital':{**BUILDING_LAYOUT['service']['hospital'],'nativeOnly':True,'size':[18.,11.5,10.]}})
        self.assertFalse(any('bed-' in p['id'] or 'cabinet-' in p['id'] for p in hospital['parts']))

    def test_native_hospital_profile_rejects_mismatched_or_detached_layout(self):
        from copy import deepcopy
        from village_structure import load_native_buildings
        assets=Path(__file__).resolve().parent/'web/assets/polyhaven'
        if not (assets/'hospital-interior-profile.json').is_file():self.skipTest('Original hospital geometry available in full Docker build')
        original=json.loads((assets/'native-buildings.json').read_text('utf8'))
        interior=json.loads((assets/'hospital-interior-profile.json').read_text('utf8'))
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            for folder in ('world-models','service-models','premium-vehicles'):
                path=assets/folder/'manifest.json'
                if path.is_file():
                    (root/folder).mkdir();(root/folder/'manifest.json').write_bytes(path.read_bytes())
            def save(native,hospital):
                (root/'native-buildings.json').write_text(json.dumps(native),'utf8')
                (root/'hospital-interior-profile.json').write_text(json.dumps(hospital),'utf8')
            save(original,interior);self.assertIn('hospitalInterior',load_native_buildings(root))
            for case in ('different-fit','outside-original','missing-terminal-guard','different-shell-node'):
                native,hospital=deepcopy(original),deepcopy(interior)
                shell=native['service']['hospital']['shell']
                if case=='different-fit':shell['anchor'][2]+=1.
                elif case=='outside-original':next(item for item in hospital['layout']['modules'] if item['id']=='ward-1')['position'][0]+=50.
                elif case=='missing-terminal-guard':next(item for item in hospital['layout']['modules'] if item.get('terminal'))['terminal']=False
                else:shell['apertures'][0]['node']='building_1'
                with self.subTest(case=case):
                    save(native,hospital)
                    with self.assertRaises(ValueError):load_native_buildings(root)

    def test_native_hospital_routes_and_shared_doors(self):
        from village_structure import load_native_buildings
        from free_world import FreeWorld
        assets=Path(__file__).resolve().parent/'web/assets/polyhaven'
        if not (assets/'hospital-interior-profile.json').is_file():self.skipTest('Original hospital geometry available in full Docker build')
        profiles=load_native_buildings(assets);now=[100.]
        self.assertIn('hospitalInterior',profiles)
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0],native_buildings=profiles)
            med=world.medical
            self.assertTrue(med.station and med.interior,'No collision-free reserved plot for the complete original hospital')
            layout=profiles['hospitalInterior']['layout'];origin=med.station['origin']
            shell=profiles['service']['hospital']['shell'];b,s=shell['interiorBounds']
            self.assertEqual(len(layout['levels']),6,'Every original hospital storey must be playable')
            self.assertFalse(any(p['id'] in ('hospital:upper-ward','hospital:roof') for p in med.solids()))
            self.assertTrue(any(p.get('nativeShell') for p in med.solids()))
            self.assertGreater(med.station['home'][2]-2.9,origin[2]+sum(shell['envelope'][i][2] for i in (0,1)))
            self.assertTrue(med.clear(med.station['home'],0.,list(world.solid_rows()),walkers=False),'Ambulance bay is obstructed')
            for item in med.interior:
                if item.get('door'):
                    # Check state-key change even with populated rooms.
                    before=med.interior_scene_key()
                    self.assertTrue(med.set_interior_door(item,True),item['id'])
                    self.assertNotEqual(before,med.interior_scene_key())
                for state in ('closed','open'):
                    state_info=med.interior_states[item['id']]
                    state_rows=(state_info['static']+[{**part,**state_info['objects'][part['id']][state]} for part in item.get('parts',[])]) if 'objects' in state_info else state_info[state] or []
                    for part in state_rows:
                        p,d=part['bounds']
                        enclosed=all(origin[i]+b[i]-.35<=p[i] and p[i]+d[i]<=origin[i]+b[i]+s[i]+.35 for i in range(3))
                        if not enclosed and item['id']=='hospital-module:entry' and state=='open':
                            # The public hinged originals swing beneath the
                            # canopy. Only measured open door pieces may use
                            # that narrow exterior aperture, never room walls.
                            shapes=med.interior_states[item['id']]['objects']
                            leaves=[shapes[leaf['id']]['open'] for leaf in item['parts'] if leaf.get('doorLeaf')]
                            self.assertTrue(any(all(piece in leaf['pieces'] for piece in part['pieces']) for leaf in leaves))
                            entrance=shell['entrance']
                            self.assertGreaterEqual(p[0],origin[0]+entrance['min'][0]-.05)
                            self.assertLessEqual(p[0]+d[0],origin[0]+entrance['max'][0]+.05)
                            self.assertGreaterEqual(p[1],origin[1]+entrance['min'][1]-.05)
                            self.assertLessEqual(p[1]+d[1],origin[1]+entrance['max'][1]+.05)
                            self.assertLessEqual(p[2]+d[2],origin[2]+entrance['center'][2]+1.05)
                        else:self.assertTrue(enclosed,item['id'])
            world._simulating=True
            support_cache={};blocked_cache={}
            for key,route in layout['routes'].items():
                path=[[round(v+origin[i],5) for i,v in enumerate(point)] for point in route]
                for sequence in (path,path[::-1]):
                    previous=sequence[0]
                    for point in sequence:
                        query=(point[0],point[2],round(previous[1],5))
                        if query not in support_cache:support_cache[query]=world.village.walk_height(point[0],point[2],previous[1])
                        q=[point[0],support_cache[query],point[2]]
                        self.assertLessEqual(abs(q[1]-previous[1]),.301,(key,'step/drop',previous,q))
                        self.assertAlmostEqual(q[1],point[1],delta=.025,msg=str((key,'lost actual floor support',point,q)))
                        coordinate=tuple(q)
                        if coordinate not in blocked_cache:blocked_cache[coordinate]=world.blocked(q)
                        self.assertFalse(blocked_cache[coordinate],(key,q))
                        previous=q
            staff=[n for n in world.village.npcs if n.get('hospitalRole')]
            for floor,height in enumerate(layout['levels']):
                on_floor=[n for n in staff if abs(n['position'][1]-height)<.3]
                self.assertTrue(any(n['hospitalRole']=='ward-'+str(floor) for n in on_floor),('Missing ward staff',floor))
                self.assertTrue(any(n['hospitalRole']=='theatre-'+str(floor) for n in on_floor),('Missing theatre staff',floor))
            patient=max(staff,key=lambda n:n['position'][1]);identity,life=patient['slot'],patient['life']
            world.village.damage_npc(patient,'test',100,now[0])
            self.assertEqual(patient['medicalState'],'onsite')
            now[0]+=12.;med.tick(now[0])
            self.assertEqual((patient['slot'],patient['life'],patient['hp']),(identity,life+1,100))
            self.assertAlmostEqual(patient['position'][1],layout['levels'][-1],delta=.03)
            self.assertIsNone(patient['medicalState']);self.assertEqual(med.phase,'idle')

            # A returning staff member can be defeated halfway up the actual
            # stairs, where its short home-floor patrol has no recovery point.
            # Treatment must preserve that height and then walk the remaining
            # verified route home instead of waiting forever or skipping floors.
            path=[[round(v+origin[i],5) for i,v in enumerate(p)] for p in layout['routes'][patient['hospitalRole']]]
            index=next(i for i,p in enumerate(path) if layout['levels'][2]+.8<p[1]<layout['levels'][3]-.8)
            casualty=path[index][:];life=patient['life']
            self.assertFalse(any(abs(p[1]-casualty[1])<=.301 for p in patient['hospitalRoute']))
            patient.update(position=casualty[:],medicalState='returning',medicalPath=path[index:],medicalWingExit=False)
            self.assertFalse(world.blocked(patient['position']))
            world.village.damage_npc(patient,'test',100,now[0])
            self.assertEqual(patient['medicalState'],'onsite')
            now[0]+=12.;med.tick(now[0])
            self.assertEqual((patient['slot'],patient['life'],patient['hp']),(identity,life+1,100))
            self.assertLessEqual(math.dist(patient['position'],casualty),.301,'Treatment skipped the actual stair route')
            self.assertEqual(patient['medicalState'],'returning');self.assertFalse(patient['medicalWingExit'])
            self.assertLess(math.dist(patient['medicalPath'][-1],patient['home']),.025)
            for _ in range(1200):
                previous=patient['position'][:];now[0]+=.1
                med.walk_step(patient,now[0],.1,world.blocked,{})
                self.assertLessEqual(abs(patient['position'][1]-previous[1]),.301,'Returning staff skipped a floor or tread')
                self.assertFalse(world.blocked(patient['position']))
                if patient['medicalState'] is None:break
            self.assertIsNone(patient['medicalState'],'Recovered staff did not complete the original stairs')
            self.assertLess(math.dist(patient['position'],patient['home']),.075)
            self.assertEqual(med.phase,'idle');self.assertIsNone(med.patient)

            # The measured route ends on the raised apron. A terrain-only
            # grid starting there used to leave every patient at the door.
            # Exercise the actual handoff to outdoor navigation in both
            # directions while three discharges overlap a staff arrival.
            door=next(r for r in med.interior if r['id']=='hospital-module:entry')
            visitors=world.village.npcs[:3]
            incoming=next(n for n in staff if n['hospitalRole']=='ward-0')
            for n in visitors:n.update(hp=0,medicalState='waiting')
            actors=visitors+[incoming]
            passed=set();shared=False
            for tick in range(3000):
                now[0]+=.05
                if tick in (0,25,50):
                    self.assertTrue(med.discharge(visitors[tick//25],now[0]))
                if tick==60:self.assertTrue(med.set_interior_door(door,False))
                if tick==105:
                    arrival=[origin[0]+.30,0.,origin[2]+5.4]
                    self.assertFalse(world.blocked(arrival))
                    med.restore_patient(incoming,arrival,now[0])
                med.plan_walks(now[0])
                crossing=[]
                for n in actors:
                    if n.get('medicalState')!='returning':continue
                    p=n['position'][:]
                    med.walk_step(n,now[0],.05,world.blocked,{})
                    q=n['position']
                    self.assertLessEqual(math.hypot(q[0]-p[0],q[2]-p[2]),.068)
                    self.assertLessEqual(abs(q[1]-p[1]),.301)
                    if abs(q[0]-origin[0])<1. and abs(q[2]-origin[2])<1.2:
                        self.assertTrue(door['door']['open'])
                        self.assertFalse(world.blocked(q))
                        self.assertTrue(all(math.dist(q,r)>.54 for r in crossing))
                        crossing.append(q);passed.add(n['slot'])
                shared|=len(crossing)>=2
                if tick>105 and not any(n.get('medicalState') for n in actors):break
            self.assertTrue(shared,'No simultaneous doorway crossing exercised')
            self.assertEqual(passed,{n['slot'] for n in actors})
            for n in actors:
                self.assertIsNone(n['medicalState'],('Hospital return stalled',n['slot'],n['position']))
                self.assertLess(math.dist(n['position'],n['home']),.075)

    def test_native_hospital_crew_repairs_top_floor_and_walks_home(self):
        from village_structure import load_native_buildings
        from free_world import FreeWorld
        assets=Path(__file__).resolve().parent/'web/assets/polyhaven'
        if not (assets/'hospital-interior-profile.json').is_file():self.skipTest('Original hospital geometry available in full Docker build')
        profiles=load_native_buildings(assets);now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0],native_buildings=profiles)
            world.enter('witness',{'slot':0,'nickname':'Witness','avatar':DEFAULT_AVATAR})
            world.players['witness']['position']=[100.,0.,100.]
            medical=world.medical
            part=next(p for p in medical.interior_parts if p['id']=='hospital-module:ward-5:bed_1')
            entry=medical.repair_route(part)[0][:]
            worker=world.village.npcs[0];world.village.npcs=[worker]
            worker.update(position=entry[:],home=entry[:],target=None)
            self.assertFalse(world.blocked(entry))
            world.service_damage.hit_part(medical,part,100,now[0]);now[0]+=9.
            crew=world.maintenance;world._simulating=True;seen=set();floors=set();repaired=False
            # The worker's normal1.35m/s gait samples between the coarser
            # generated waypoints. This catches merged risers and narrow
            # landing gaps that endpoint-only route checks cannot detect.
            for _ in range(6500):
                now[0]+=.05;crew.schedule(now[0]);before=worker['position'][:]
                crew.step(worker,now[0],.05)
                self.assertLessEqual(abs(worker['position'][1]-before[1]),.301,'Repair worker skipped a stair/floor')
                self.assertFalse(world.blocked(worker['position']),('Repair worker overlaps original geometry',worker['position']))
                for floor,y in enumerate(profiles['hospitalInterior']['layout']['levels']):
                    if abs(worker['position'][1]-y)<.11:floors.add(floor)
                if worker['moving']:seen.add('walking')
                if worker['activity']=='repair':
                    seen.add('repair')
                    self.assertAlmostEqual(worker['position'][1],part['floorHeight'],delta=.05)
                repaired=repaired or part['hp']==100
                if repaired and crew.job is None:break
            self.assertTrue(repaired,crew.snapshot())
            self.assertEqual(seen,{'walking','repair'})
            self.assertEqual(floors,set(range(6)))
            self.assertFalse(crew.retry)
            self.assertIsNone(crew.job,'Repair worker failed to descend the original stairs')
            self.assertLess(math.dist(worker['position'],entry),.08)

    def test_native_stairs_and_upper_floor(self):
        from village_structure import load_native_buildings
        from free_world import FreeWorld
        assets=Path(__file__).resolve().parent/'web/assets/polyhaven'
        if not (assets/'native-buildings.json').is_file():self.skipTest('Original GLB profiles available in Docker build')
        profiles=load_native_buildings(assets)
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:100.,native_buildings=profiles)
            count=0
            for row in world.village.structure.rows.values():
                profile=row['fit'].get('nativeWalk')
                if not profile:continue
                count+=1
                colliders=world.village.structure.colliders[row['id']]
                stairs=next(p for p in colliders if 'stairAxis' in p)
                floor=next(p for p in colliders if p.get('nativeFloor'))
                axis=stairs['stairAxis']
                def center(p):
                    b,s=p['bounds'];return [b[0]+s[0]/2,b[1]+s[1],b[2]+s[2]/2]
                points=[center(p) for p in stairs['pieces']]
                sign=1 if points[-1][axis]>points[0][axis] else -1
                first=points[0][:];first[axis]-=sign*(stairs['pieces'][0]['bounds'][1][axis]/2+.12)
                last=points[-1][:];last[axis]+=sign*(stairs['pieces'][-1]['bounds'][1][axis]/2+.30)
                first[1]=profile['base'];last[1]=profile['upper']
                y=first[1]
                for a,b in ((first,last),(last,first)):
                    for i in range(151):
                        q=[a[j]+(b[j]-a[j])*i/150 for j in range(3)]
                        q[1]=world.village.walk_height(q[0],q[2],y)
                        self.assertLessEqual(abs(q[1]-y),.301,(row['id'],'step height',q,y))
                        self.assertFalse(world.blocked(q),(row['id'],'stair obstructed',q))
                        y=q[1]
                    self.assertAlmostEqual(y,b[1],places=2,msg=row['id']+' landing')
                self.assertLess(world.village.walk_height(last[0],last[2],profile['base']),profile['upper']-.5)
                packet=world.scene_packet()['buildings']
                self.assertTrue(any(p['id']==stairs['id'] for p in packet))
                self.assertTrue(any(p['id']==floor['id'] for p in packet))
            self.assertEqual(count,4,'both original house types, both copies must support stairs')

    def test_real_vehicle_audio_delivery(self):
        import hashlib,math,struct,wave
        assets=Path(__file__).resolve().parent/'web/assets/vehicle-audio'
        manifest=assets/'manifest.json'
        if not manifest.is_file():
            if Path('/app/web').is_dir():self.fail('Required vehicle-audio manifest missing from image')
            self.skipTest('Recorded audio is available in Docker build')
        doc=json.loads(manifest.read_text())
        self.assertEqual(doc['format'],'vehicle-audio-v2')
        rows={a['name']:a for a in doc['assets']}
        self.assertTrue({'driving','tyre','crash-metal','crash-metal-heavy','crash-wood','crash-glass','crash-fence','crash-stone','crash-tire','crash-air'}<=rows.keys())
        for bank in doc['completeBanks']:
            self.assertTrue({bank+'-'+b for b in ('idle','low','mid','high')}<=rows.keys())
        for name,a in rows.items():
            raw=(assets/a['file']).read_bytes()
            self.assertEqual(hashlib.sha256(raw).hexdigest(),a['sha256'])
            self.assertEqual(a['license'],'CC0-1.0')
            self.assertEqual(len(raw),a['bytes'])
            with wave.open(str(assets/a['file']),'rb') as w:
                self.assertEqual((w.getnchannels(),w.getsampwidth(),w.getframerate()),(1,2,32000))
                n=w.getnframes();self.assertTrue(.25<=n/32000<=6)
                samples=struct.unpack('<%dh'%n,w.readframes(n))
                self.assertGreater(math.sqrt(sum(v*v for v in samples)/n),100)
                self.assertLessEqual(max(abs(v) for v in samples),28200)
                self.assertLess(abs(samples[-1]-samples[0]),6000,'loop boundary '+name)

    def test_independent_native_room_lights(self):
        from village_structure import VillageStructure, load_native_buildings
        from village import make_scenery
        from free_world import FreeWorld
        assets=Path(__file__).resolve().parent/'web/assets/polyhaven'
        if not (assets/'native-buildings.json').is_file():self.skipTest('Original GLB profiles available in Docker build')
        profiles=load_native_buildings(assets)
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:100.,native_buildings=profiles)
            structure=world.village.structure
            for building in structure.rows.values():
                if building['kind']!='house':continue
                rooms=building['rooms'];self.assertGreaterEqual(len(rooms),4)
                self.assertEqual(len({r['id'] for r in rooms}),len(rooms))
                self.assertEqual({r['storey'] for r in rooms},{1,2})
                self.assertFalse(building['roomLights'])
                for room in rooms:
                    x,y,z=room['lamp'];self.assertTrue(any(a<=x<=c and b<=z<=d for a,b,c,d in room['zones']))
                room,other=rooms[:2];p,s=room['bounds'];n=room['normal']
                center=[a+b/2 for a,b in zip(p,s)]
                player={'position':[center[0]+n[0]*.45,room['floor'],center[2]+n[2]*.45],'stance':'walk','edit_at':-100.}
                self.assertEqual(world.toggle_village_light(player,{'id':room['id']},100.),'Licht eingeschaltet')
                self.assertTrue(building['roomLights'][str(room['index'])])
                self.assertFalse(building['roomLights'].get(str(other['index']),False))
                player['position']=[0.,0.,0.]
                with self.assertRaises(Exception):world.toggle_village_light(player,{'id':other['id']},101.)
            restored=VillageStructure(structure.path,[r for r in make_scenery(native_profiles=profiles['village']) if r['kind']=='house'])
            for building in restored.rows.values():
                self.assertEqual(len(building['roomLights']),1)
                room=next(r for r in building['rooms'] if str(r['index']) in building['roomLights'])
                self.assertFalse(restored.toggle_light(building,room))
                self.assertFalse(building['roomLights'])

    def test_independent_native_windows_persist_and_repair(self):
        from village_structure import VillageStructure, prism_ray, load_native_buildings
        from village import make_scenery
        assets=Path(__file__).resolve().parent/'web/assets/polyhaven'
        if not (assets/'native-buildings.json').is_file():self.skipTest('Original GLB profiles available in Docker build')
        profiles=load_native_buildings(assets)['village']
        with tempfile.TemporaryDirectory() as tmp:
            path=str(Path(tmp)/'windows.sqlite')
            houses=[r for r in make_scenery(native_profiles=profiles) if r['kind']=='house']
            structure=VillageStructure(path,houses)
            for row in houses:
                panes=[p for p in structure.by_building[row['id']] if p.get('windowPane')]
                self.assertEqual(len(panes),20 if row['modelKey']=='house-a' else 14)
                for pane in panes:
                    b,s=pane['bounds'];p=[v+w/2 for v,w in zip(b,s)]
                    axis=0 if pane['face']<4 else 2;sign=1 if pane['face'] in (3,5) else -1
                    direction=[0.,0.,0.];direction[axis]=-sign
                    origin=p[:];origin[axis]+=sign*.85
                    targets=list(structure.targets(origin,2.))
                    hits=[(prism_ray(origin,direction,t,1.3),t['id']) for t in targets if t['building']==row['id']]
                    distance,ident=min(hits)
                    self.assertEqual(ident,pane['id'],(row['id'],pane['node'],distance,ident))
                pane,other=panes[:2]
                original=next(p for p in row['windows'] if p['index']==pane['index'])
                self.assertTrue(structure.toggle_window(row,original))
                self.assertTrue(structure.parts[pane['id']]['open'])
                self.assertNotEqual(structure.parts[pane['id']]['bounds'],pane['bounds'])
                self.assertEqual(structure.parts[pane['id']]['hp'],100)
                self.assertFalse(structure.parts[other['id']]['open'])
                self.assertFalse(structure.toggle_window(row,original))
                self.assertEqual(structure.parts[pane['id']]['bounds'],pane['bounds'])
                self.assertTrue(structure.toggle_window(row,original))
                structure.damage(structure.parts[pane['id']],1)
                self.assertEqual(structure.parts[pane['id']]['hp'],0)
                self.assertEqual(structure.parts[other['id']]['hp'],100)
                self.assertFalse(any(p['id']==pane['id'] for p in structure.solids()))
                self.assertTrue(any(p['id']==other['id'] for p in structure.solids()))
            restored=VillageStructure(path,[r for r in make_scenery(native_profiles=profiles) if r['kind']=='house'])
            for row in restored.rows.values():
                pane=next(p for p in restored.by_building[row['id']] if p.get('windowPane') and p['stage']==4)
                self.assertTrue(pane['open'])
                restored.repair(pane)
                self.assertEqual(restored.parts[pane['id']]['hp'],100)
                self.assertTrue(any(p['id']==pane['id'] for p in restored.solids()))

    def test_real_native_building_access_and_cashier(self):
        from village_structure import load_native_buildings
        from free_world import FreeWorld
        from pathlib import Path
        assets=Path(__file__).resolve().parent/'web/assets/polyhaven'
        if not (assets/'native-buildings.json').is_file():self.skipTest('Original GLB profiles available in Docker build')
        profiles=load_native_buildings(assets)
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:100.,native_buildings=profiles)
            for row in world.village.structure.rows.values():
                if not row.get('fit',{}).get('nativeAccess'):continue
                d=row['door'];self.assertTrue(d['usable'] and d['enabled'],row['id'])
                self.assertGreaterEqual(d['width'],.58,row['id'])
                d['open']=False
                center=[d['bounds'][0][0]+d['bounds'][1][0]/2,d['floor'],d['z']]
                self.assertTrue(world.blocked(center),row['id']+' closed door must block')
                d['open']=True
                leaf=d['bounds'][0][0]+d['bounds'][1][0]/2
                # Cover the full recessed approach and continue inside.
                for i in range(31):
                    x=d['front']+d['side']*.65+(leaf-d['side']*.85-(d['front']+d['side']*.65))*i/30
                    y=world.village.walk_height(x,d['z'])
                    self.assertFalse(world.blocked([x,y,d['z']]),(row['id'],x,y,d['z']))
            staff=next((n for n in world.village.npcs if n.get('staffRole')=='market'),None)
            self.assertIsNotNone(staff,'original cashier has no valid station')
            self.assertEqual(staff['hp'],100)
            counter=world.village.structure.parts[staff['staffStation']]
            p,s=counter['bounds'];x,y,z=staff['position']
            distance=math.hypot(max(p[0]-x,0.,x-p[0]-s[0]),max(p[2]-z,0.,z-p[2]-s[2]))
            self.assertLess(distance,.55,'cashier must stand immediately beside the original checkout')
            self.assertFalse(world.blocked(staff['position']))

    def test_original_supermarket_stocked_fixtures_and_aisles(self):
        from village_structure import load_native_buildings, prism_overlap
        from free_world import FreeWorld
        assets=Path(__file__).resolve().parent/'web/assets/polyhaven'
        if not (assets/'native-buildings.json').is_file():self.skipTest('Original GLB profiles available in Docker build')
        profiles=load_native_buildings(assets)
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:100.,native_buildings=profiles)
            markets=[row for row in world.village.structure.rows.values() if row.get('modelKey')=='shop-a']
            self.assertTrue(markets,'Native supermarket not installed')
            for row in markets:
                items=row['interior'];door=row['door'];door['open']=True
                self.assertEqual(len([p for p in items if p.get('asset')=='prop-chiller']),1)
                self.assertEqual(len([p for p in items if p.get('asset')=='prop-fridge-row']),1)
                fridge=next(p for p in items if p.get('asset')=='prop-fridge-row')
                self.assertEqual(fridge['index'],519)
                self.assertTrue(all(abs(v-e)<.20 for v,e in zip(fridge['size'],[3.75,2.1,1.01])))
                self.assertEqual(len([p for p in items if p.get('asset')=='prop-shelf']),4)
                self.assertEqual(len([p for p in items if p.get('nativeNode')=='NativeCheckout']),1)
                # Same physical model positions are delivered in the scene
                # index and used for collision, destruction and repair.
                fixtures=[p for p in items if p.get('asset') in ('prop-chiller','prop-fridge-row','prop-shelf')]
                packet=world.scene_packet()['buildings']
                for item in fixtures:
                    b,sz=item['bounds'];ident=row['id']+':'+str(item['index'])
                    self.assertTrue(any(p['id']==ident and p['bounds']==item['bounds'] for p in packet),(row['id'],ident))
                    self.assertTrue(world.blocked([b[0]+sz[0]/2,b[1],b[2]+sz[2]/2]),ident)
                    for other in items:
                        if other is not item:self.assertFalse(prism_overlap(*item['bounds'],other),(ident,other['index']))
                # The furniture never blocks the original entrance or the
                # central aisle through the retail floor.
                b,sz=row['bounds'];cx=b[0]+sz[0]/2
                for i in range(31):
                    x=door['front']+door['side']*.35+(cx-(door['front']+door['side']*.35))*i/30
                    y=world.village.walk_height(x,door['z'])
                    self.assertFalse(world.blocked([x,y,door['z']]),(row['id'],'blocked supermarket aisle',x))
                self.assertTrue(all(p.get('hash') for p in fixtures))

    def test_measured_vehicle_contact_no_invisible_bumper(self):
        from free_traffic import car_intersects,contact_manifold,vehicle_solid_intersects
        shape={'size':[1.8,1.1,3.8],'base':0.,'hull':[[-.65,-1.9],[.65,-1.9],[.9,-1.5],[.9,1.5],[.65,1.9],[-.65,1.9],[-.9,1.5],[-.9,-1.5]]}
        c={'collisionShape':shape};p=[0.,.085,0.]
        # A half-metre gap formerly intersected the generic 4.8 m box.
        self.assertFalse(car_intersects(p,0.,[0.,.085,-4.3],0.,c,c))
        self.assertIsNone(contact_manifold(p,0.,[0.,.085,-3.81],0.,(1.8,3.8),c,c))
        self.assertTrue(car_intersects(p,0.,[0.,.085,-3.79],0.,c,c))
        depth,n=contact_manifold(p,0.,[0.,.085,-3.79],0.,(1.8,3.8),c,c)
        self.assertAlmostEqual(depth,.01);self.assertAlmostEqual(n[1],1.)
        self.assertFalse(vehicle_solid_intersects(p,0.,{'bounds':[[.86,.2,-1.89],[.02,.5,.02]]},c))
        self.assertTrue(vehicle_solid_intersects(p,0.,{'bounds':[[.6,.2,-1.89],[.02,.5,.02]]},c))

    def test_actual_all_vehicle_outlines_and_push(self):
        from free_world import FreeWorld
        from village_structure import load_native_buildings
        from free_traffic import car_intersects,contact_manifold,vehicle_dimensions,service_contact
        assets=Path(__file__).resolve().parent/'web/assets/polyhaven'
        if not (assets/'native-buildings.json').is_file():self.skipTest('Original GLB profiles available in Docker build')
        profiles=load_native_buildings(assets);bank=profiles['vehicles']
        self.assertEqual(len(bank),7)
        from free_traffic import vehicle_tire_ray
        from free_world import ray_box
        for key,spec in bank.items():
            if key in ('ambulance','tow-truck') and not spec.get('wheelBounds'):continue
            self.assertEqual(len(spec['wheelBounds']),4)
            c={'assetModel':key,'collisionShape':spec,'position':[0.,0.,0.],'yaw':0.}
            for i,group in enumerate(spec['wheelBounds']):
                b,d=group[0];center=[v+w/2 for v,w in zip(b,d)];side=-1 if i%2==0 else 1
                t,slot=vehicle_tire_ray(c,[center[0]+side*2,center[1],center[2]],[-side,0.,0.],6.,ray_box)
                self.assertTrue(math.isfinite(t));self.assertEqual(slot,i,key)
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:100.,native_buildings=profiles);traffic=world.traffic
            for c in traffic.cars.values():
                if c['assetModel'] in bank:self.assertEqual(c['collisionShape'],bank[c['assetModel']])
            services=[traffic.service,world.medical]
            for service in services:
                self.assertEqual(service.collision_shape['collisionShape'],bank[service.collision_shape['assetModel']])
                self.assertIsNotNone(service.station,service.collision_shape['id']+' has no valid plot with original GLBs and street furniture')
                self.assertIsNotNone(service.snapshot(),service.collision_shape['id'])
                self.assertEqual(service.snapshot()['collisionShape'],service.collision_shape['collisionShape'])
                manual=traffic.manual_service_car(service.collision_shape['id'],service,100.)
                self.assertEqual(manual['collisionShape'],service.collision_shape['collisionShape'])
            class Flat:
                def height(self,x,z):return 0.
                def water(self,x,z):return 0.
            traffic.terrain=Flat();world.village.npcs=[];world.players.clear()
            traffic.service=None;traffic.medical=None
            def fixture(key,ident,pos):
                return {'id':ident,'assetModel':key,'collisionShape':bank[key],'position':pos,'yaw':0.,'speed':0.,
                        'hp':100,'owner':None,'npc':False,'parked':True,'towed':False}
            for first in bank:
                for second in bank:
                    # Front-to-rear support planes are separated by a real
                    # 8 cm gap. No collision, impulse or damage before contact.
                    a=min(p[1] for p in bank[first]['hull']);b=max(p[1] for p in bank[second]['hull'])
                    c=fixture(first,'first',[0.,.085,20.]);other=fixture(second,'second',[0.,.085,20.+a-b-.08])
                    traffic.cars={'first':c,'second':other};start=other['position'][:]
                    for i in range(1,5):
                        q=[0.,.085,20.-i*.015]
                        self.assertFalse(car_intersects(q,0.,start,0.,c,other),(first,second,'early contact'))
                        self.assertIsNone(traffic.push_contact(world,c,c['position'],q,0.,.8,[],.05,100.))
                        self.assertEqual(other['position'],start)
                    p=c['position']
                    for i in range(1,45):
                        q=[0.,.085,20.-i*.015]
                        if car_intersects(q,0.,start,0.,c,other):break
                        p=q
                    else:self.fail(str((first,second,'missing true contact')))
                    c['position']=p
                    self.assertIsNotNone(traffic.push_contact(world,c,p,q,0.,.8,[],.05,100.),(first,second))
                    self.assertLess(other['position'][2],start[2])
                    self.assertFalse(car_intersects(q,0.,other['position'],0.,c,other))
                    self.assertEqual(other['hp'],100)
            # Idle, unoccupied services and their manually driven copies
            # must agree on their true geometry, without an extra AABB.
            for service in services:
                traffic.service=service if service is services[0] else None
                traffic.medical=service if service is services[1] else None
                service.position=[0.,.085,15.];service.yaw=0.;service.phase='idle';service.speed=0.
                c=fixture('mid-engine-supercar','first',[0.,.085,20.]);traffic.cars={'first':c}
                a=min(p[1] for p in c['collisionShape']['hull']);b=max(p[1] for p in service.collision_shape['collisionShape']['hull'])
                front=service.position[2]+b-a
                p=[0.,.085,front+.10];c['position']=p
                self.assertFalse(service_contact(c,p,0.,service))
                self.assertIsNone(traffic.push_contact(world,c,p,[0.,.085,front+.04],0.,.8,[],.05,100.))
                for i in range(1,45):
                    q=[0.,.085,front+.10-i*.015]
                    if service_contact(c,q,0.,service):break
                    p=q
                else:self.fail('Missing service contact')
                c['position']=p;old=service.position[:]
                self.assertIsNotNone(traffic.push_contact(world,c,p,q,0.,.8,[],.05,100.))
                self.assertLess(service.position[2],old[2])
                self.assertFalse(service_contact(c,q,0.,service))

    def test_slow_vehicle_push_without_damage_or_overlap(self):
        from free_world import FreeWorld
        from free_traffic import car_intersects, vehicle_solid_intersects
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0]);traffic=world.traffic
            car=traffic.cars['car-1'];other=traffic.cars['car-2']
            traffic.cars={car['id']:car,other['id']:other}
            class Flat:
                def height(self,x,z):return 0.
                def water(self,x,z):return 0.
            traffic.terrain=Flat();traffic.service=None;traffic.medical=None
            world.village.npcs=[];world.players.clear()
            for hp in (100,0):
                car.update(position=[0.,.085,20.],yaw=0.,speed=.8,npc=False)
                other.update(position=[0.,.085,15.2],yaw=0.,speed=0.,npc=False,parked=True,hp=hp)
                other.pop('contactVelocity',None);other.pop('contactSpin',None)
                for i in range(60):
                    p=car['position'];q=[p[0],p[1],p[2]-.04]
                    if traffic.occupied(world,car,q,0.,[]):
                        result=traffic.push_contact(world,car,p,q,0.,.8,[],.05,now[0]+i*.05)
                        self.assertIsNotNone(result,'slow bumper push must not become a static wall')
                        q,speed=result;self.assertGreater(speed,.5)
                    car['position']=q
                    self.assertFalse(car_intersects(q,0.,other['position'],0.,car,other))
                self.assertLess(car['position'][2],18.)
                self.assertLess(other['position'][2],13.3)
                self.assertEqual(car['hp'],100)
                self.assertEqual(other['hp'],hp)
            # A perpendicular contact moves the contacted car sideways.
            car.update(position=[0.,.085,20.],yaw=math.pi/2,speed=.8)
            other.update(position=[-3.375,.085,20.],yaw=0.,hp=100)
            other.pop('contactVelocity',None);other.pop('contactSpin',None)
            p=car['position'];q=[-.04,.085,20.]
            self.assertIsNotNone(traffic.push_contact(world,car,p,q,car['yaw'],.8,[],.05,now[0]))
            self.assertLess(other['position'][0],-3.375)
            self.assertFalse(car_intersects(q,car['yaw'],other['position'],0.,car,other))
            # The entire displacement is rejected against a wall or car.
            car.update(position=[0.,.085,20.],yaw=0.,speed=.8)
            other.update(position=[0.,.085,15.2],yaw=0.)
            # Leave a real 1 cm clearance before pushing, rather than a
            # zero-width contact susceptible to floating-point rounding.
            wall={'bounds':[[-3.,0.,12.49],[6.,3.,.30]]}
            old=other['position'][:];p=car['position'];q=[0.,.085,19.96]
            self.assertFalse(vehicle_solid_intersects(old,0.,wall,other),
                             'fixture must start clear of the wall')
            self.assertTrue(car_intersects(q,0.,old,0.,car,other),
                            'driver probe must contact the other car')
            self.assertTrue(vehicle_solid_intersects([old[0],old[1],old[2]-.04],0.,wall,other),
                            'proposed push must hit the wall')
            self.assertIsNone(traffic.push_contact(world,car,p,q,0.,.8,[wall],.05,now[0]))
            self.assertEqual(other['position'],old)
            self.assertFalse(vehicle_solid_intersects(old,0.,wall,other))

    def test_crash_transfers_momentum_even_to_destroyed_car(self):
        from free_world import FreeWorld
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0]);traffic=world.traffic
            first=traffic.cars['car-1'];other=traffic.cars['car-2']
            traffic.cars={first['id']:first,other['id']:other}
            first.update(position=[0.,.085,20.],yaw=0.,speed=18.,npc=False)
            other.update(position=[0.,.085,15.1],yaw=0.,speed=0.,npc=False,hp=15)
            class Flat:
                def height(self,x,z):return 0.
                def water(self,x,z):return 0.
            traffic.terrain=Flat();traffic.service=None;traffic.medical=None
            world.village.npcs=[]
            q=[0.,.085,19.5]
            damage=traffic.collision(world,first,q,0.,18.,[],now[0])
            self.assertGreater(damage,40);self.assertEqual(other['hp'],0)
            self.assertLess(other['contactVelocity'][1],-5.)
            before=other['position'][:]
            for i in range(20):traffic.passive_contact(world,other,.05,[],now[0]+i*.05)
            self.assertLess(other['position'][2],before[2]-1.5)
            self.assertEqual(other['hp'],0)

    def test_directional_vehicle_contact(self):
        from free_traffic import contact_normal,contact_impulse,planar_velocity
        n=contact_normal([0,0,0],0,[0,0,-2.5],0,(4,.4))
        self.assertIsNotNone(n);self.assertGreater(n[1],.9)
        v,other,strength=contact_impulse((3.,-10.),(0.,0.),n)
        self.assertAlmostEqual(strength,10.);self.assertAlmostEqual(v[0],3.)
        self.assertGreater(v[1],0.)
        a,b,hit=contact_impulse((0.,-10.),(0.,0.),(0.,1.),1.,1.)
        self.assertAlmostEqual(a[1]+b[1],-10.)
        self.assertLess(b[1],-5.)
        self.assertAlmostEqual(contact_impulse((0.,-10.),(0.,-10.),(0.,1.),1.,1.)[2],0.)
        self.assertEqual(planar_velocity(0,5),(0.,-5.))

    def test_metric_village_and_service_layout(self):
        from village import make_scenery
        from village_structure import BUILDING_LAYOUT,door_definition,interior_layout,colliders_for,prism_overlap
        from vehicle_service import station_at
        rows=[r for r in make_scenery() if r['kind']!='tree']
        self.assertEqual(len(rows),6)
        for row in rows:
            profile=BUILDING_LAYOUT['village'][row['modelKey']]
            self.assertEqual(row['bounds'][1],profile['size'])
            row['damage']={};row['door']=door_definition(row);row['interior']=interior_layout(row)
            d=row['door'];floor=d['floor'];s=row['bounds'][1]
            self.assertAlmostEqual(d['height']-floor,profile['doorClearHeight'])
            self.assertEqual(d['width'],profile['doorWidth'])
            self.assertLess(profile['frontTop'],s[1]*.86)
            for item in row['interior']:
                b,size=item['bounds']
                self.assertAlmostEqual(b[1],floor,places=5)
                self.assertLess(b[1]+size[1],profile['frontTop'])
            # Open doorway is clear; both adjacent facade wings remain solid.
            d['open']=True;parts=list(colliders_for(row))
            for dz,blocked in ((0,False),(d['width']/2+.35,True),(-d['width']/2-.35,True)):
                body=([d['front']-d['side']*.4-.20,floor+.015,d['z']+dz-.20],[.40,1.60,.40])
                self.assertEqual(any(prism_overlap(*body,p) for p in parts),blocked)
        station=station_at(18.,78.);fit=station['modelFit']['workshop']
        floor=next(p for p in station['parts'] if p['id']=='fuel:shop-floor')
        fascia=next(p for p in station['parts'] if p['id']=='fuel:shop-fascia')
        roof=next(p for p in station['parts'] if p['id']=='fuel:shop-roof')
        self.assertAlmostEqual(floor['bounds'][0][1]+floor['bounds'][1][1],fit['floor'])
        self.assertAlmostEqual(fascia['bounds'][0][1],fit['openingHeight'])
        self.assertAlmostEqual(roof['bounds'][0][1]+roof['bounds'][1][1],fit['size'][1])
        self.assertGreater(fit['openingHeight'],3.2)

    def test_village_structural_damage_repair_persistence(self):
        from contextlib import ExitStack
        from free_world import FreeWorld
        from village_structure import parts_for, part_index, prism_overlap, prism_ray
        now=[100.]
        profile={'slot':0,'nickname':'Builder','avatar':DEFAULT_AVATAR}
        with tempfile.TemporaryDirectory() as tmp, ExitStack() as cleanup:
            world=FreeWorld(tmp,lambda:now[0])
            cleanup.callback(world.stop_simulation)
            session=world.enter('builder',profile);player=world.players['builder']
            row=world.village.rows['building-0-0']
            structure=world.village.structure
            self.assertEqual(len(list(parts_for(row))),269+len(row['interior']))
            self.assertEqual(len(structure.colliders[row['id']]),6+len(row['interior']))
            parts=list(parts_for(row))
            self.assertEqual(len({p['index'] for p in parts}),269+len(row['interior']))
            self.assertTrue(any(abs(a[0]-b[0])>.01 and abs(a[1]-b[1])>.01 for p in parts if p.get('poly') for a,b in zip(p['poly'],p['poly'][1:]+p['poly'][:1])))
            # Street-facing wall, at the lowest two accessible wall levels.
            part=structure.parts[row['id']+':'+str(part_index(7,1,1))]
            b,s=part['bounds'];z=b[2]+s[2]/2
            player.update(position=[b[0]+s[0]+2.,0.,z],weapon='pistol')
            now[0]+=4
            result=world.request('builder',{'action':'pulse','lease':session['lease'],'life':player['life'],'weapon':'pistol','direction':[-1,0,0]})
            self.assertTrue(result['shot']['impact'])
            # The eye is in the cell above the low wall cell, except in a 7.5m house.
            damaged=[p for p in structure.by_building[row['id']] if p['stage']]
            self.assertEqual(len(damaged),1)
            self.assertEqual(damaged[0]['stage'],1)
            part=damaged[0]
            structure.damage(part,4)
            part=structure.parts[part['id']]
            self.assertEqual(part['hp'],0)
            u,v,n=part['axes'];point=[0.,0.,0.]
            point[u],point[v]=part['site'];point[n]=part['bounds'][0][n]+part['bounds'][1][n]/2
            tiny=[x-.01 for x in point]
            self.assertTrue(prism_overlap(tiny,[.02]*3,part))
            self.assertFalse(any(prism_overlap(tiny,[.02]*3,p) for p in structure.colliders[row['id']]))
            again=FreeWorld(tmp,lambda:now[0])
            self.assertEqual(again.village.structure.parts[part['id']]['stage'],4)
            world.repair('builder',player,{'id':part['id']},now[0])
            self.assertEqual(structure.parts[part['id']]['stage'],0)
            structure.damage(structure.parts[part['id']],4)
            now[0]+=.2
            world.repair('builder',player,{'id':part['id'],'whole':True},now[0])
            self.assertEqual(row['damage'],{})

    def test_village_npc_patrol_no_obstacle_reversal(self):
        from village import Village, NPC_STEP
        now=[10.]
        with tempfile.TemporaryDirectory() as tmp:
            village=Village(Path(tmp)/'patrol.sqlite3',[],lambda:now[0])
            npc=village.npcs[0];x0,_,z0=npc['position']
            players={'observer':{'position':[x0+10,0,z0]}}
            blocked=lambda p: abs(p[0]-x0)<.2 and z0+1<=p[2]<=z0+1.2
            def tick(dt=NPC_STEP,solid=blocked):
                now[0]+=dt
                village.tick(now[0],players,solid,lambda *a:math.inf,lambda:[],lambda p:([0,0,0],[1,1,1]),[0,0,0])
            previous=z0
            for _ in range(80):
                tick();z=npc['position'][2]
                self.assertGreaterEqual(z+1e-9,previous)
                self.assertLessEqual(z,z0+1+1e-8)
                self.assertEqual(npc['route'],0)
                previous=z
            self.assertFalse(npc['moving'])
            self.assertGreater(previous,z0+.9)
            for _ in range(100):
                tick(solid=lambda p:False);z=npc['position'][2]
                if npc['route']==1:break
                self.assertGreaterEqual(z+1e-9,previous);previous=z
            self.assertEqual(npc['route'],1)
            self.assertAlmostEqual(z,z0+5,delta=.07)
            self.assertFalse(npc['moving'])
            for _ in range(7):
                tick(solid=lambda p:False)
                self.assertEqual(npc['position'][2],z)
                self.assertFalse(npc['moving'])
            for _ in range(8):tick(solid=lambda p:False)
            self.assertTrue(npc['moving'])
            self.assertLess(npc['position'][2],z)
            self.assertEqual(npc['route'],1)
            self.assertTrue(village.damage_npc(npc,'observer',100,now[0]))
            self.assertTrue(village.corpses(now[0])[0]['dead'])
            self.assertEqual(village.corpses(now[0]+10),[])
            tick(16.,solid=lambda p:False)
            self.assertEqual(npc['hp'],100)
            self.assertIsNone(npc['dead_at'])

    def test_village_initial_snapshot_after_server_idle(self):
        from free_world import FreeWorld
        now=[10.]
        profile={'slot':0,'nickname':'Guest','avatar':DEFAULT_AVATAR}
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0],wall=lambda:10.*150.)
            now[0]+=3600.
            session=world.enter('a',profile)
            self.assertCountEqual([n['slot'] for n in session['npcs']],
                                  [n['slot'] for n in world.village.npcs if n['hp']>0])
            self.assertEqual(sum(n.get('staffRole')=='police' for n in session['npcs']),5)
            for npc in session['npcs']:
                self.assertEqual(npc['serverTime'],now[0])
                self.assertGreaterEqual(npc['motionTime'],now[0]-.06)
                self.assertTrue(npc['motionTrail'])
                self.assertAlmostEqual(npc['motionTrail'][-1][0],npc['motionTime'])
            row=world.players['a']
            # The first household now commutes by car. Observe an actual
            # pedestrian walking south at the start of the market shift.
            npc=world.village.life.actors[-108]
            x,y,z=npc['position']
            row.update(position=[x+10,y,z])
            for _ in range(12):
                now[0]+=.25
                world.tick_village(now[0])
            fresh=next(n for n in world.village.snapshot() if n['slot']==npc['slot'])
            self.assertEqual(fresh['serverTime'],now[0])
            self.assertGreaterEqual(fresh['motionTime'],now[0]-.06)
            self.assertTrue(fresh['moving'])
            self.assertGreater(fresh['position'][2],z+2.)
            world.village.medical=None  # legacy fallback when no hospital is available
            self.assertTrue(world.village.damage_npc(npc,'a',100,now[0]))
            now[0]+=16.
            world.tick_village(now[0])
            revived=next(n for n in world.village.snapshot() if n['slot']==npc['slot'])
            self.assertEqual(revived['life'],fresh['life']+1)
            self.assertGreaterEqual(revived['motionTime'],now[0]-.06)
            self.assertEqual(revived['serverTime'],now[0])
            self.assertTrue(revived['motionTrail'])

    def test_village_npc_motion_history_and_pace(self):
        from village import Village, NPC_WALK_SPEED, NPC_TRAIL_LENGTH
        now=[10.]
        with tempfile.TemporaryDirectory() as tmp:
            village=Village(Path(tmp)/'patrol-history.sqlite3',[],lambda:now[0])
            npc=village.npcs[0];x0,_,z0=npc['position']
            players={'observer':{'position':[x0+10,0,z0]}}
            for _ in range(10):
                now[0]+=.2
                village.tick(now[0],players,lambda p:False,lambda *a:math.inf,lambda:[],lambda p:([0,0,0],[1,1,1]),[0,0,0])
            row=next(r for r in village.snapshot() if r['slot']==npc['slot'])
            trail=row['motionTrail']
            self.assertEqual(len(trail),NPC_TRAIL_LENGTH)
            self.assertAlmostEqual(NPC_WALK_SPEED,1.35)
            for a,b in zip(trail,trail[1:]):
                self.assertAlmostEqual(b[0]-a[0],.05,places=6)
                self.assertAlmostEqual((b[3]-a[3])/(b[0]-a[0]),NPC_WALK_SPEED,places=6)
                self.assertAlmostEqual(b[5],NPC_WALK_SPEED,places=6)
            self.assertEqual(trail[-1][1:4],row['position'])
            self.assertAlmostEqual(trail[-1][0],row['motionTime'])
            self.assertTrue(row['moving'])

    def test_village_sidewalk_patrols_and_spawn_fallback(self):
        from village import Village, NPC_STEP, NPC_SIDEWALKS, NPC_PATROL_SEEDS, SIDEWALK_Y, sidewalk_height
        from village_structure import prism_overlap
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            village=Village(Path(tmp)/'sidewalk.sqlite3',[],lambda:now[0])
            patrols=[n for n in village.npcs if not n.get('staffRole')]
            self.assertEqual(len(patrols),6)
            players={'observer':{'position':[-65.,0.,-30.]}}
            def body(p):
                return [p[0]-.25,p[1]+.015,p[2]-.25],[.5,1.585,.5]
            def blocked(p):
                return any(prism_overlap(*body(p),o) for o in village.solids())
            for npc in patrols:npc['visit_after']=math.inf
            extremes={n['slot']:[n['position'][2],n['position'][2]] for n in patrols}
            for _ in range(800):
                now[0]+=NPC_STEP
                village.tick(now[0],players,blocked,lambda *a:math.inf,village.solids,body,[0,0,0])
                for j,npc in enumerate(patrols):
                    x,y,z=npc['position'];lane=NPC_SIDEWALKS[NPC_PATROL_SEEDS[j][0]]
                    self.assertAlmostEqual(x,lane['x'])
                    self.assertEqual(y,SIDEWALK_Y)
                    self.assertEqual(sidewalk_height(x,z),y)
                    self.assertLessEqual(abs(z-lane['z']),lane['d']/2-.25)
                    self.assertFalse(blocked(npc['position']))
                    lo,hi=extremes[npc['slot']];extremes[npc['slot']]=[min(lo,z),max(hi,z)]
            self.assertTrue(all(hi-lo>9.8 for lo,hi in extremes.values()))
        with tempfile.TemporaryDirectory() as tmp:
            x=NPC_SIDEWALKS[0]['x'];z=NPC_PATROL_SEEDS[0][1]
            village=Village(Path(tmp)/'blocked.sqlite3',[([x-.5,0,z-.4],[1,2,.8])],lambda:10.)
            self.assertEqual(len([n for n in village.npcs if not n.get('staffRole')]),6)
            self.assertEqual(village.npcs[0]['home'],[x,SIDEWALK_Y,z+1])

    def test_civilian_conversation_has_exclusive_pair_and_cooldown(self):
        from village import Village
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            village=Village(Path(tmp)/'social.sqlite3',[],lambda:now[0])
            a,b=village.npcs[:2]
            a['position']=[0.,0.,0.];b['position']=[0.,0.,1.8]
            players={'observer':{'position':[0.,0.,4.]}}
            village.social_step(now[0],players,lambda:[])
            self.assertEqual(a['socialPartner'],b['slot']);self.assertEqual(b['socialPartner'],a['slot'])
            self.assertEqual(a['socialUntil'],b['socialUntil'])
            now[0]+=6.
            village.social_step(now[0],players,lambda:[])
            self.assertIsNone(a['socialPartner']);self.assertIsNone(b['socialPartner'])
            self.assertGreater(a['socialNext'],now[0])

    def test_village_enterable_buildings_and_npc_visits(self):
        from village import Village,NPC_MODELS
        from village_structure import prism_overlap,prism_ray,DOOR_INDEX
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/'visits.sqlite3'
            village=Village(path,[],lambda:now[0])
            patrols=[n for n in village.npcs if not n.get('staffRole')]
            self.assertEqual([n['avatar']['model'] for n in patrols],list(NPC_MODELS))
            self.assertEqual(len(patrols),7)
            self.assertEqual(sum(n['avatar']['model']>=13 for n in patrols),3)
            players={'observer':{'position':[-65.,0.,-30.]}}
            def body(p):return [p[0]-.25,p[1]+.015,p[2]-.25],[.5,1.585,.5]
            def blocked(p):return any(prism_overlap(*body(p),o) for o in village.solids())
            for row in village.structure.rows.values():
                d=row['door'];x,z,side=d['front'],d['z'],d['side'];floor=row['bounds'][1][1]*.025
                origin=[x+side*1.5,1.5,z];direction=[-side,0,0]
                self.assertTrue(blocked([x-side*.4,floor,z]))
                self.assertTrue(village.set_door(row,True,now[0],players,village.solids,body))
                self.assertFalse(blocked([x-side*.4,floor,z]))
                self.assertFalse(blocked([x-side*2,floor,z]))
                self.assertTrue(blocked([x-side*.4,floor,z+1]))
                self.assertFalse(any(prism_ray(origin,direction,p,3.)<3. for p in village.structure.targets(origin,3.)))
                players['observer']['position']=[x-side*.4,floor,z]
                self.assertFalse(village.set_door(row,False,now[0],players,village.solids,body))
                players['observer']['position']=[-65.,0.,-30.]
                self.assertTrue(village.set_door(row,False,now[0],players,village.solids,body))
            entered=set();returned=set();opened=set();activities=set()
            for _ in range(2200):
                now[0]+=.05
                village.tick(now[0],players,blocked,lambda *a:math.inf,village.solids,body,[0,0,0])
                for npc in patrols:
                    row=village.structure.rows[npc['visit_building']];d=row['door'];x,y,z=npc['position']
                    self.assertFalse(blocked(npc['position']))
                    if (d['front']-x)*d['side']>1.2 and abs(z-d['z'])<3.:entered.add(npc['slot'])
                    elif npc['slot'] in entered and npc['visit_index']==-1:returned.add(npc['slot'])
                    if d['open']:opened.add(row['id'])
                    if npc['activity']:activities.add(npc['activity'])
                if len(returned)==len(patrols) and len(opened)==6:break
            self.assertEqual(len(entered),len(patrols))
            self.assertEqual(len(returned),len(patrols))
            self.assertEqual(len(opened),6)
            self.assertEqual(activities,{'visit','browse','cafe'})
            row=village.structure.rows['building-0-0'];key=row['id']+':'+str(DOOR_INDEX)
            village.structure.damage(village.structure.parts[key],4)
            self.assertTrue(row['door']['open'])
            reopened=Village(path,[],lambda:now[0])
            self.assertTrue(reopened.structure.rows[row['id']]['door']['open'])
            self.assertEqual(reopened.structure.parts[key]['stage'],4)
            reopened.structure.repair(reopened.structure.parts[key])
            self.assertEqual(reopened.structure.parts[key]['hp'],100)

    def test_village_staff_stations_uniforms_and_availability(self):
        from free_world import FreeWorld
        from village import Village
        now=[100.]
        profile={'slot':0,'nickname':'Guest','avatar':DEFAULT_AVATAR}
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0],wall=lambda:10.*150.)
            session=world.enter('a',profile)
            self.assertCountEqual([n['staffRole'] for n in session['npcs'] if n.get('staffRole')],
                                  ['market','cafe','beach',*['police']*5])
            staff=[n for n in world.village.npcs if n.get('staffRole') in ('market','cafe')]
            self.assertEqual(len(session['npcs']),len(world.village.npcs))
            self.assertEqual(len({n['slot'] for n in session['npcs']}),len(session['npcs']))
            self.assertEqual({n['avatar']['model'] for n in staff},{5,14})
            for n in staff:
                self.assertEqual(n['hp'],100)
                self.assertFalse(world.blocked(n['position']))
                counter=world.village.structure.parts[n['staffStation']]
                self.assertTrue(counter['flip'])
                p,s=counter['bounds'];side=counter['side']
                self.assertGreater(side*(p[0]+s[0]/2-n['position'][0]),s[0]/2+.25)
                self.assertAlmostEqual(n['position'][2],p[2]+s[2]*(.5-.28*side))
                self.assertAlmostEqual(math.sin(n['yaw']),-side)
                self.assertEqual(n['avatar']['top'],2)
                self.assertEqual(n['avatar']['trousersColor'],3)
            homes={n['slot']:n['position'][:] for n in staff}
            world.players['a']['position']=[-65.,0.,-30.]
            for _ in range(120):
                now[0]+=.25
                world.tick_village(now[0])
            for n in staff:
                self.assertEqual(n['position'],homes[n['slot']])
                self.assertFalse(n['moving']);self.assertIsNone(n['weapon'])
                self.assertEqual(n['activity'],n['staffActivity'])
                self.assertTrue(n['trail'])
            n=staff[0]
            self.assertFalse(world.village.damage_npc(n,'a',25,now[0]))
            self.assertIsNone(n['target']);self.assertIsNone(n['weapon'])
            world.village.medical=None  # legacy fallback when no hospital is available
            self.assertTrue(world.village.damage_npc(n,'a',100,now[0]))
            self.assertEqual(world.village.corpses(now[0])[0]['staffRole'],n['staffRole'])
            now[0]+=16.;world.tick_village(now[0])
            self.assertEqual(n['hp'],100);self.assertEqual(n['position'],homes[n['slot']])
            station=n['staffStation'];world.village.structure.damage(world.village.structure.parts[station],4)
            now[0]+=.25;world.tick_village(now[0])
            self.assertNotIn(n['slot'],[r['slot'] for r in world.village.snapshot()])
            world.village.structure.repair(world.village.structure.parts[station])
            now[0]+=.25;world.tick_village(now[0])
            self.assertIn(n['slot'],[r['slot'] for r in world.village.snapshot()])
            self.assertFalse(world.blocked(n['position']))
        with tempfile.TemporaryDirectory() as tmp:
            x,y,z=homes[-106]
            village=Village(Path(tmp)/'staff.sqlite3',[([x-.25,y,z-.25],[.5,1.6,.5])],lambda:100.)
            self.assertNotIn(-106,[n['slot'] for n in village.snapshot()])
            self.assertIn(-107,[n['slot'] for n in village.snapshot()])

    def test_village_furniture_layout_and_persistence(self):
        from village import Village
        from village_structure import furniture_parts, prism_overlap, prism_ray
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/'interior.sqlite3'
            village=Village(path,[],lambda:100.)
            self.assertEqual(sum(len(r['interior']) for r in village.structure.rows.values()),80)
            for row in village.structure.rows.values():
                parts=list(furniture_parts(row))
                self.assertEqual(len({p['index'] for p in parts}),len(parts))
                d=row['door'];floor=row['bounds'][1][1]*.025
                for i,p in enumerate(parts):
                    b,s=p['bounds'];origin,size=row['bounds']
                    for axis in (0,2):
                        self.assertGreaterEqual(b[axis],origin[axis]+size[axis]*.085)
                        self.assertLessEqual(b[axis]+s[axis],origin[axis]+size[axis]*.915+1e-6)
                    self.assertAlmostEqual(b[1],floor,places=5)
                    self.assertFalse(any(prism_overlap(*p['bounds'],q) for q in parts[i+1:]))
                    self.assertTrue(any(q['id']==p['id'] for q in village.solids()))
                    # The complete entry and visit path remains free of furniture.
                    for step in range(41):
                        t=step/40;x=d['front']-d['side']*2.8*t;z=d['z']+1.2*max(0.,(t-.70)/.30)
                        self.assertFalse(prism_overlap([x-.25,floor+.015,z-.25],[.5,1.585,.5],p))
            row=village.structure.rows['building-0-0']
            part=next(p for p in furniture_parts(row) if p['type']=='sofa')
            key=part['id'];b,s=part['bounds']
            self.assertLess(prism_ray([b[0]-1,b[1]+.5,b[2]+s[2]/2],[1,0,0],part,4),4)
            village.structure.damage(part,4)
            self.assertFalse(any(p['id']==key for p in village.solids()))
            reopened=Village(path,[],lambda:101.)
            self.assertEqual(reopened.structure.parts[key]['stage'],4)
            reopened.structure.repair(reopened.structure.parts[key])
            self.assertTrue(any(p['id']==key for p in reopened.solids()))
            # Existing constructions inside an already generated building win.
            migrated=Village(path,[part['bounds']],lambda:102.)
            self.assertEqual(migrated.structure.parts[key]['stage'],4)
            self.assertFalse(any(p['id']==key for p in migrated.solids()))

    def test_free_world_server_scene_preparation(self):
        import base64
        from free_world import FreeWorld, scene_bins
        from free_terrain import N
        self.assertEqual(scene_bins([([-1,0,-1],[2,1,2]),([16,0,0],[1,1,1])]),
                         {'-1:-1':[0],'-1:0':[0],'0:-1':[0],'0:0':[0],'2:0':[1]})
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:100.)
            session=world.enter('a',{'slot':0,'nickname':'Guest','avatar':DEFAULT_AVATAR})
            scene=session['sceneCollision']
            self.assertEqual(scene['epoch'],session['sceneEpoch'])
            self.assertEqual(scene['treeSlots'],sum(r['kind']=='tree' for r in session['scenery']))
            self.assertEqual(scene['count'],len(session['blocks'])+scene['treeSlots']+len(scene['buildings']))
            self.assertEqual(set(i for cell in scene['cells'].values() for i in cell),set(range(scene['count'])))
            self.assertTrue(all('bounds' in p for p in scene['buildings']))
            self.assertEqual(len(base64.b64decode(session['terrainVisual']['data'],validate=True)),N*((world.terrain.doc['south']+world.terrain.doc['half'])//world.terrain.doc['step']+1)*5)
            self.assertIs(world.terrain.visual_packet(),world.terrain.visual_packet())
            self.assertIs(scene,world.scene_packet())
            # An impact-only revision keeps the existing collision packet.
            world.revision+=1
            row=world.players['a']
            update=world.snapshot('a',row,session['revision'],scene_epoch=scene['epoch'])
            self.assertNotIn('sceneCollision',update)
            self.assertEqual(update['sceneEpoch'],scene['epoch'])
            self.assertIs(scene,world.scene_packet())
            # A door state change invalidates the shared index.
            building=next(iter(world.village.structure.rows.values()))
            building['door']['open']=not building['door']['open']
            world.revision+=1
            update=world.snapshot('a',row,world.revision-1,scene_epoch=scene['epoch'])
            self.assertGreater(update['sceneEpoch'],scene['epoch'])
            self.assertIn('sceneCollision',update)

    def test_free_world_optional_snapshot_revision(self):
        from free_world import FreeWorld
        profile={'slot':0,'nickname':'Guest','avatar':DEFAULT_AVATAR}
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:100.)
            session=world.enter('a',profile)
            self.assertEqual(session['terrain'],world.terrain.doc)
            request={'action':'update','lease':session['lease'],'life':session['life'],
                     'position':session['position'],'yaw':0.}
            # Old clients and action requests may omit revision entirely.
            for extra in ({},{'revision':None},{'revision':-1},{'revision':True},
                          {'revision':str(world.revision)},{'revision':float(world.revision)},
                          {'revision':[]},{'revision':{}}):
                with self.subTest(extra=extra):
                    result=world.request('a',{**request,**extra})
                    self.assertEqual(result['revision'],world.revision)
                    self.assertEqual(result['terrain'],world.terrain.doc)
                    self.assertIn('blocks',result);self.assertIn('scenery',result)
            current=world.request('a',{**request,'revision':world.revision})
            for key in ('terrain','blocks','scenery','impacts'):
                self.assertNotIn(key,current)
            stale=world.request('a',{**request,'revision':0})
            self.assertIn('blocks',stale);self.assertIn('scenery',stale)
            self.assertNotIn('terrain',stale)

    def test_free_world_shared_weather_clock(self):
        from free_world import FreeWorld,L
        now=[100.]
        profile=lambda slot:{'slot':slot,'nickname':'Guest','avatar':DEFAULT_AVATAR}
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0])
            with patch('free_world.time.time',return_value=1234567.25):
                a=world.enter('a',profile(0));b=world.enter('b',profile(1))
                self.assertEqual(a['weatherTime'],1234567.25)
                self.assertEqual(a['weatherTime'],b['weatherTime'])
                self.assertEqual(a['dayPhase'],b['dayPhase'])
                self.assertAlmostEqual(a['dayPhase'],(a['weatherTime']%L['daySeconds'])/L['daySeconds'])
                c=world.request('a',{'action':'update','lease':a['lease'],'life':a['life'],
                    'position':a['position'],'yaw':0,'revision':world.revision})
                self.assertEqual(c['weatherTime'],a['weatherTime'])
                self.assertNotIn('scenery',c)

    def test_free_world_shared_chair_seating(self):
        from free_world import FreeWorld, chair_pose
        from village_structure import furniture_parts
        now=[100.]
        profile=lambda slot:{'slot':slot,'nickname':'Guest','avatar':DEFAULT_AVATAR}
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0])
            a=world.enter('a',profile(0));b=world.enter('b',profile(1))
            pa,pb=world.players['a'],world.players['b']
            row=world.village.structure.rows['building-0-0']
            chair=next(p for p in furniture_parts(row) if p['type']=='chair')
            seat=chair_pose(chair);x,y,z=seat['position']
            def request(who,session,op,**kw):
                return world.request(who,{'action':op,'lease':session['lease'],'life':world.players[who]['life'],**kw})
            with self.assertRaises(CaptureError):request('a',a,'sit',id=chair['id'])
            pa['position']=[x,y,z+.85]
            pb['position']=[x,y,z-.85]
            now[0]+=1.
            result=request('a',a,'sit',id=chair['id'])
            self.assertEqual(result['seat'],seat)
            self.assertEqual(result['position'],seat['position'])
            self.assertEqual(pa['weapon'],None)
            with self.assertRaises(CaptureError):request('b',b,'sit',id=chair['id'])
            state=request('a',a,'update',position=[x+1,y,z],yaw=.4,stance='sprint',weapon='rifle')
            self.assertTrue(state['corrected'])
            self.assertEqual(state['position'],seat['position'])
            self.assertIsNone(pa['weapon'])
            self.assertEqual(state['seat']['yaw'],seat['yaw'])
            self.assertEqual(world.snapshot('b',pb)['peers'][0]['seat'],seat)
            self.assertNotIn('seat_return',world.snapshot('b',pb)['peers'][0])
            with self.assertRaises(CaptureError):request('a',a,'pulse',weapon='rifle',direction=[1,0,0])
            # A blocked exit leaves the seat occupied; a later valid exit works.
            with patch.object(world,'seat_space_clear',return_value=False):
                with self.assertRaises(CaptureError):request('a',a,'stand')
                self.assertEqual(pa['seat'],seat)
            result=request('a',a,'stand')
            self.assertIsNone(result['seat'])
            self.assertEqual(result['position'],[x,y,z+.85])
            self.assertFalse(world.blocked(result['position']))
            request('b',b,'sit',id=chair['id'])
            world.village.structure.damage(chair,4)
            self.assertIsNone(world.snapshot('b',pb)['seat'])
            self.assertFalse(world.blocked(pb['position']))
            with self.assertRaises(CaptureError):request('a',a,'sit',id=chair['id'])
            world.village.structure.repair(world.village.structure.parts[chair['id']])
            pb['position']=[x,y,z-2.]
            request('a',a,'sit',id=chair['id'])
            request('a',a,'abandon')
            pb['position']=[x,y,z-.85]
            self.assertEqual(request('b',b,'sit',id=chair['id'])['seat']['id'],chair['id'])

    def test_free_world_manual_door_interaction(self):
        from free_world import FreeWorld
        from world_capture import CaptureError
        now=[100.]
        profile={'slot':0,'nickname':'Guest','avatar':DEFAULT_AVATAR}
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0]);session=world.enter('a',profile);p=world.players['a']
            building=world.village.structure.rows['building-0-0'];d=building['door'];x,z,side=d['front'],d['z'],d['side']
            with self.assertRaises(CaptureError):world.toggle_village_door(p,{'id':building['id']},now[0])
            p['position']=[x+side*2,0.,z]
            self.assertIn('geoeffnet',world.toggle_village_door(p,{'id':building['id']},now[0]))
            self.assertTrue(d['open'])
            p['position']=[x-side*.4,building['bounds'][1][1]*.025,z]
            with self.assertRaises(CaptureError):world.toggle_village_door(p,{'id':building['id']},now[0]+1.)
            p['position']=[x-side*2,building['bounds'][1][1]*.025,z]
            self.assertIn('geschlossen',world.toggle_village_door(p,{'id':building['id']},now[0]+2.))
            self.assertFalse(d['open'])

    def test_hidden_village_damage_retaliation_and_migration(self):
        from free_world import FreeWorld
        from village import Village, make_scenery
        now=[10.]
        profile={'slot':0,'nickname':'Guest','avatar':DEFAULT_AVATAR}
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0])
            session=world.enter('a',profile);row=world.players['a']
            trees=[r for r in session['scenery'] if r['kind']=='tree']
            self.assertGreater(len(trees),150)
            self.assertEqual(len([r for r in session['scenery'] if r['kind']!='tree']),6)
            self.assertEqual(len(session['npcs']),8)
            self.assertTrue(session['villageRoads'])
            tree=min(trees,key=lambda r:math.hypot(r['bounds'][0][0]-20,r['bounds'][0][2]-110))
            b,size=tree['bounds'];x=b[0]+size[0]/2;z=b[2]+size[2]/2
            self.assertTrue(world.blocked([x,0,z]))
            now[0]+=4
            row.update(position=[x+3,0,z],weapon='rifle',move_at=now[0])
            def pulse(direction):
                return world.request('a',{'action':'pulse','lease':session['lease'],'life':row['life'],'weapon':'rifle','direction':direction})
            first=pulse([-1,0,0]);self.assertTrue(first['shot']['impact'])
            self.assertEqual(world.village.rows[tree['id']]['hp'],10)
            now[0]+=.6;second=pulse([-1,0,0])
            self.assertTrue(second['shot']['impact'])
            self.assertEqual(world.village.rows[tree['id']]['hp'],0)
            self.assertAlmostEqual(world.village.rows[tree['id']]['fallYaw'],math.pi/2)
            self.assertEqual(world.village.rows[tree['id']]['fallAt'],now[0])
            fallen=next(r for r in second['scenery'] if r['id']==tree['id'])
            self.assertAlmostEqual(fallen['fallAge'],0.)
            self.assertFalse(world.blocked([x,0,z]))
            reopened=FreeWorld(tmp,lambda:now[0])
            self.assertEqual(reopened.village.rows[tree['id']]['hp'],0)
            npc=world.village.npcs[0];p=npc['position']
            row.update(position=[p[0],0,p[2]+3.5],move_at=now[0])
            self.assertTrue(all(n['target'] is None for n in world.village.npcs))
            now[0]+=.6;hit=pulse([0,0,-1])
            self.assertTrue(hit['shot']['impact'])
            self.assertEqual(npc['hp'],10);self.assertEqual(npc['target'],'a')
            self.assertTrue(all(n['target'] is None for n in world.village.npcs[1:]))
            now[0]+=1.1;world.tick_village(now[0])
            self.assertLess(row['hp'],100)
            self.assertGreater(npc['shot_seq'],0)
            self.assertGreater(row['hitSeq'],0)
            self.assertEqual(row['hitZone'],'torso')
            self.assertTrue(row['wounds'])
            self.assertEqual(world.snapshot('a',row)['wounds'],row['wounds'])
            world.village.medical=None  # legacy fallback when no hospital is available
            self.assertTrue(world.village.damage_npc(npc,'a',100,now[0]))
            self.assertNotIn(npc['slot'],[n['slot'] for n in world.village.snapshot()])
            corpse=world.village.corpses(now[0])[0]
            self.assertEqual(corpse['slot'],npc['slot']);self.assertTrue(corpse['dead'])
            self.assertEqual(corpse['deadAge'],0.)
            self.assertEqual(world.village.corpses(now[0]+9.)[0]['deadAge'],9.)
            self.assertEqual(world.village.corpses(now[0]+10.),[])
            now[0]+=16;world.tick_village(now[0])
            self.assertEqual(npc['hp'],100);self.assertIsNone(npc['target'])
        with tempfile.TemporaryDirectory() as tmp:
            old=make_scenery()[0]
            village=Village(Path(tmp)/'test.sqlite3',[old['bounds']],lambda:10.)
            self.assertNotIn(old['id'],village.rows)
            again=Village(Path(tmp)/'test.sqlite3',[],lambda:10.)
            self.assertNotIn(old['id'],again.rows)

    def test_free_world_http_auth_and_transition(self):
        with tempfile.TemporaryDirectory() as tmp:
            srv=create_server(port=0,data_dir=Path(tmp),guest_game=True,world_capture=True)
            thread=threading.Thread(target=srv.serve_forever,daemon=True);thread.start()
            base='http://127.0.0.1:'+str(srv.server_port)
            opener=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
            def req(path,data=None,client=opener):
                request=urllib.request.Request(base+path,data=None if data is None else json.dumps(data).encode(),headers={'Content-Type':'application/json'})
                with client.open(request,timeout=5) as res:return json.load(res)
            try:
                simulation=srv.RequestHandlerClass.free_world_simulation
                self.assertFalse(simulation.players)
                if simulation.native_buildings:
                    self.assertIsNotNone(simulation.terrain._visual_packet)
                    self.assertIsNotNone(simulation._transport_snapshots.scene)
                    self.assertIs(simulation._transport_snapshots.scene_source,simulation.scene_packet())
                self.assertTrue(req('/api/health')['free_world'])
                with self.assertRaises(urllib.error.HTTPError) as err:req('/api/free-world',{'action':'enter','lease':'invalid'},urllib.request.build_opener())
                self.assertEqual(err.exception.code,401)
                profile=req('/api/account',{'action':'register','email':'free@example.invalid','password':'FreeWorld-password-123','nickname':'Builder'})
                with self.assertRaises(urllib.error.HTTPError) as err:req('/api/free-world',{'action':'enter','lease':'invalid'})
                self.assertEqual(err.exception.code,409)
                hall=req('/api/lobby',{'action':'enter'})
                self.assertEqual(profile['slot'],0)
                time.sleep(1)
                req('/api/lobby',{'action':'update','lease':hall['lease'],'position':[0,0,-64.5],'yaw':0})
                prepared=req('/api/free-world/prepare',{'lease':hall['lease']})
                world=req('/api/free-world',{'action':'enter','lease':hall['lease'],'position':[0,0,146]})
                self.assertEqual(world['position'],prepared['spawn'])
                self.assertEqual(world['position'],[1,0,252]);self.assertEqual(world['hp'],100)
                self.assertEqual(world['yaw'],prepared['yaw'])
                self.assertFalse(simulation.blocked(world['position']))
                with self.assertRaises(urllib.error.HTTPError) as err:req('/api/lobby',{'action':'update','lease':hall['lease'],'position':[0,0,-64.5],'yaw':0})
                self.assertEqual(err.exception.code,409)
                back=req('/api/free-world',{'action':'leave','lease':world['lease']})
                self.assertEqual(back['position'],[0,0,-64.5])
                req('/api/lobby',{'action':'update','lease':back['lease'],'position':[0,0,-64.5],'yaw':0})
                with self.assertRaises(urllib.error.HTTPError) as err:req('/api/free-world',{'action':'update','lease':world['lease'],'life':1,'position':world['position'],'yaw':0})
                self.assertEqual(err.exception.code,409)
            finally:srv.shutdown();srv.server_close();thread.join(5)

    def test_private_room_model_validation_and_persistence(self):
        from room_models import RoomModelStore, validate_glb, MAX_MODELS
        blob=room_model_fixture()
        self.assertEqual(validate_glb(blob)['triangles'],1)
        for change in (
            lambda g:g['buffers'][0].update(uri='https://example.invalid/model.bin'),
            lambda g:g['nodes'][0].update(children=[0]),
            lambda g:g['accessors'][0].update(count=999999),
            lambda g:g.update(extensionsRequired=['KHR_draco_mesh_compression']),
            lambda g:g['bufferViews'][0].update(byteLength=99999),
            lambda g:g.update(animations=[{}]),
            lambda g:g.update(images=[{'bufferView':0,'mimeType':'image/svg+xml'}])):
            with self.assertRaises(ValueError):validate_glb(room_model_fixture(change))
        with self.assertRaises(ValueError):validate_glb(blob[:-1])
        with tempfile.TemporaryDirectory() as tmp:
            store=RoomModelStore(tmp)
            self.assertEqual(store.list('a')['models'],[])
            item=store.add('a','chair.glb',blob)
            identifier=item['added']
            self.assertFalse(item['models'][0]['placed'])
            data={'action':'place','id':identifier,'x':1.5,'y':0,'z':1.5,'extent':.8,'rotation':45,'solid':True}
            with self.assertRaises(CaptureError):store.action('b',data)
            with self.assertRaises(CaptureError):store.get('b',identifier)
            for bad in ({'x':4.7},{'extent':100},{'rotation':float('nan')},{'solid':'true'},{'y':2.8}):
                with self.assertRaises(ValueError):store.action('a',{**data,**bad})
            row=store.action('a',data)['models'][0]
            self.assertTrue(row['placed'] and row['solid'])
            self.assertEqual(row['rotation'],45)
            reopened=RoomModelStore(tmp)
            self.assertEqual(reopened.get('a',identifier),blob)
            self.assertEqual(reopened.list('a')['models'],[row])
            self.assertFalse(reopened.action('a',{'action':'hide','id':identifier})['models'][0]['placed'])
            for _ in range(MAX_MODELS-1):store.add('a','chair.glb',blob)
            with self.assertRaises(CaptureError):store.add('a','too-many.glb',blob)
            store.action('a',{'action':'delete','id':identifier})
            self.assertEqual(len(store.list('a')['models']),MAX_MODELS-1)

    def test_update_admin_reserved_and_local_activation(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);capture=CaptureStore(root)
            email='owner@example.invalid';password='Owner-password-123'
            data={'nickname':'Owner','email':email,'password':password}
            accounts=AccountStore(capture,email)
            with self.assertRaises(CaptureError):accounts.register(data,None,'guest')
            self.assertFalse(accounts.admin_account_exists())
            profile,key=accounts.register(data,None,'host',provision_admin=True)
            player=accounts.identify(key)
            self.assertFalse(accounts.is_update_admin(player))
            with self.assertRaises(CaptureError):accounts.activate_update_admin('wrong-password')
            self.assertFalse(accounts.is_update_admin(player))
            self.assertEqual(accounts.activate_update_admin(password),profile)
            self.assertTrue(AccountStore(capture,email.upper()).is_update_admin(player))
            self.assertFalse(AccountStore(capture).is_update_admin(player))
            self.assertFalse(AccountStore(capture,'another@example.invalid').is_update_admin(player))

    def test_only_activated_account_can_use_update_api(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);capture=CaptureStore(root)
            email='owner@example.invalid';password='Owner-password-123'
            # Existing pre-update accounts retain their identities and sessions.
            old=AccountStore(capture)
            profile,key=old.register({'nickname':'Owner','email':email,'password':password},None,'owner')
            _,guest=old.register({'nickname':'Other','email':'other@example.invalid','password':'Other-password-123'},None,'other')
            work=root/'bridge';(work/'status').mkdir(parents=True);(work/'requests').mkdir()
            revision='a'*40
            def status(state='idle'):
                atomic_json(work/'status'/'status.json',{'state':state,'heartbeat':time.time(),'current':'b'*40,'latest':revision})
            status()
            bridge=UpdateBridge(work,'k'*64)
            with patch.dict(os.environ,{'SECOND_LIVE_UPDATE_ADMIN_EMAIL':email}):
                srv=create_server(port=0,data_dir=root,token='test-token',guest_game=False,world_capture=True,updater=bridge)
            thread=threading.Thread(target=srv.serve_forever,daemon=True);thread.start()
            base=f'http://127.0.0.1:{srv.server_port}'
            queue=work/'requests'/'request.json'
            def req(path,key=None,data=None,extra=None,game_token=True):
                headers={'Content-Type':'application/json'}
                if game_token:headers['X-SecondLive-Token']='test-token'
                if key:headers['Cookie']='sl_account='+key
                if extra:headers.update(extra)
                body=None if data is None else json.dumps(data).encode()
                with urllib.request.urlopen(urllib.request.Request(base+path,data=body,headers=headers),timeout=8) as res:
                    return res.status,json.load(res)
            def denied(code,path,key=None,data=None,extra=None,game_token=True):
                with self.assertRaises(urllib.error.HTTPError) as err:req(path,key,data,extra,game_token)
                self.assertEqual(err.exception.code,code)
                self.assertFalse(queue.exists())
            try:
                denied(401,'/api/update/status',extra={'X-SecondLive-Admin':'k'*64})
                denied(401,'/api/update',data={'action':'check'},extra={'X-SecondLive-Admin':'k'*64})
                denied(403,'/api/update/status',guest,extra={'X-SecondLive-Admin':'k'*64})
                denied(403,'/api/update',guest,{'action':'check','email':email,'admin':True})
                denied(403,'/api/update/status',key)
                # An existing email is not enough until the host activates it.
                accounts=AccountStore(capture,email)
                accounts.activate_update_admin(password)
                self.assertEqual(req('/api/update/status',key)[0],200)
                denied(401,'/api/update/status',key,game_token=False)
                denied(403,'/api/update',key,{'action':'check'},extra={'Origin':'https://evil.example.invalid','Sec-Fetch-Site':'cross-site'})
                denied(403,'/api/update',guest,{'action':'check'},extra={'X-SecondLive-Admin':'k'*64})
                self.assertEqual(req('/api/update',key,{'action':'check'})[0],202)
                self.assertEqual(json.loads(queue.read_text()),{'action':'check','revision':None})
                queue.unlink();status('available')
                denied(409,'/api/update',key,{'action':'install','revision':'c'*40})
                self.assertEqual(req('/api/update',key,{'action':'install','revision':revision})[0],202)
                self.assertEqual(json.loads(queue.read_text()),{'action':'install','revision':revision})
                queue.unlink()
                self.assertEqual(req('/api/account',key,{'action':'logout'})[0],200)
                denied(401,'/api/update/status',key)
                self.assertEqual(req('/api/account',guest,{'action':'profile'})[1]['nickname'],'Other')
                self.assertEqual(accounts.profile(old.identify(guest))['nickname'],'Other')
            finally:
                srv.shutdown();srv.server_close();thread.join(timeout=5)


    def test_npc_patrol_and_locomotion(self):
        now=[100.0];lobby=HotelLobby(lambda:now[0])
        profiles=[{'slot':i,'nickname':'Guest '+str(i),'avatar':DEFAULT_AVATAR} for i in range(2)]
        a=lobby.request('a',{'action':'enter'},profiles[0],[])
        b=lobby.request('b',{'action':'enter'},profiles[1],[])
        self.assertEqual(a['npc'],b['npc'])
        self.assertEqual(a['npc'],npc_patrol(0))
        self.assertEqual(a['npc']['position'],[.62,0,-60.0])
        now[0]+=.25
        p=list(a['position']);p[2]+=1.45
        result=lobby.request('a',{'action':'update','lease':a['lease'],'position':p,'yaw':0,'stance':'sprint'},profiles[0],[])
        observed=lobby.observe('b',profiles[1],[])
        self.assertEqual(observed['npc'],result['npc'])
        self.assertEqual(observed['peers'][0]['stance'],'sprint')
        self.assertAlmostEqual(result['npc']['position'][2]-a['npc']['position'][2],NPC_SPEED*.25,delta=.001)
        now[0]+=.25
        result=lobby.request('a',{'action':'update','lease':a['lease'],'position':p,'yaw':0,'stance':'crouch'},profiles[0],[])
        self.assertEqual(lobby.observe('b',profiles[1],[])['peers'][0]['stance'],'crouch')
        for invalid in ('flying',[],True):
            with self.assertRaises(CaptureError):
                lobby.request('a',{'action':'update','lease':a['lease'],'position':p,'yaw':0,'stance':invalid},profiles[0],[])
        for t in range(0,480):
            q=npc_patrol(t)
            self.assertLessEqual(abs(q['position'][2]),64)
            self.assertAlmostEqual(q['position'][0],.62)
            self.assertGreaterEqual(q['yaw'],0)
            self.assertLessEqual(q['yaw'],2*math.pi)
            self.assertEqual(q['phase'],t)
        from hotel_lobby import NPC_TURN, LAYOUT
        turn=(2*(LAYOUT['halfLength']-2)-4)/NPC_SPEED
        self.assertFalse(npc_patrol(turn+NPC_TURN/2)['walking'])
        self.assertAlmostEqual(npc_patrol(turn+NPC_TURN/2)['position'][2],64)
        self.assertAlmostEqual(npc_patrol(turn+NPC_TURN/2)['yaw'],math.pi*1.5,places=3)
        self.assertTrue(npc_patrol(turn+NPC_TURN+.2)['walking'])
        self.assertLess(npc_patrol(turn+NPC_TURN+.2)['position'][2],64)
        self.assertEqual(lobby.observe('b',profiles[1],[])['online'],2)

    def test_lobby_capacity_leases_and_privacy(self):
        now=[100.0];lobby=HotelLobby(lambda:now[0])
        profiles={str(i):{'slot':i,'nickname':'Guest '+str(i),'avatar':DEFAULT_AVATAR} for i in range(CAPACITY)}
        directory=[{'slot':p['slot'],'nickname':p['nickname']} for p in profiles.values()]
        def req(i,data):
            return lobby.request(str(i),data,profiles[str(i)],directory)
        a=req(0,{'action':'enter','slot':9});b=req(1,{'action':'enter'})
        self.assertEqual(a['slot'],0);self.assertEqual(b['slot'],1)
        self.assertEqual(b['peers'],[{'slot':0,'position':a['position'],'yaw':a['yaw'],'nickname':'Guest 0','avatar':DEFAULT_AVATAR,'stance':'walk'}])
        self.assertEqual(b['rooms'],directory)
        with self.assertRaises(CaptureError):req(1,{'action':'leave','lease':a['lease']})
        p=list(a['position']);p[2]+=.3;now[0]+=.25
        update=req(0,{'action':'update','lease':a['lease'],'position':p,'yaw':0,'nickname':'Spoof','avatar':{}})
        self.assertEqual(update['online'],2)
        self.assertEqual(lobby.players['0']['nickname'],'Guest 0')
        self.assertEqual(lobby.players['0']['avatar'],DEFAULT_AVATAR)
        for invalid in ([10,0,0],[0,2,0],[0,0,float('nan')]):
            with self.assertRaises(CaptureError):req(0,{'action':'update','lease':a['lease'],'position':invalid,'yaw':0})
        with self.assertRaises(CaptureError):req(0,{'action':'update','lease':a['lease'],'position':[0,0,20],'yaw':0})
        now[0]+=LEASE+.1
        with self.assertRaises(CaptureError):req(0,{'action':'leave','lease':a['lease']})
        self.assertFalse(lobby.players)
        for i in range(CAPACITY):req(i,{'action':'enter'})
        with self.assertRaises(CaptureError):
            lobby.request('other',{'action':'enter'},profiles['0'],directory)
        replacement=req(0,{'action':'enter'})
        self.assertEqual(replacement['online'],CAPACITY)
        self.assertEqual(replacement['slot'],0)
        self.assertEqual(req(0,{'action':'leave','lease':replacement['lease']}),{'left':True})
        self.assertEqual(req(0,{'action':'enter'})['slot'],0)
        lobby.disconnect('0');self.assertNotIn('0',lobby.players)

    def test_account_migration_hashes_sessions_and_avatar(self):
        with tempfile.TemporaryDirectory() as tmp:
            capture=CaptureStore(tmp);legacy,old_cookie=capture.session()
            home=GameStore(capture.home_path(legacy));home.action({'action':'toggle_light','id':'surface_switch'},None)
            before=home.state();accounts=AccountStore(capture)
            data={'email':'a@example.invalid','nickname':'Guest Alpha','password':'Test-password-123'}
            profile,key=accounts.register(data,old_cookie,'one')
            self.assertEqual(accounts.identify(key),legacy)
            self.assertIsNone(accounts.identify(old_cookie))
            self.assertEqual(profile['slot'],0);self.assertEqual(profile['avatar'],DEFAULT_AVATAR)
            self.assertEqual(GameStore(capture.home_path(legacy)).state(),before)
            with capture.tx(False) as db:
                row=db.execute('SELECT salt,password_hash FROM game_accounts WHERE player=?',(legacy,)).fetchone()
                self.assertEqual(len(row['salt']),16);self.assertEqual(len(row['password_hash']),32)
                self.assertEqual(row['password_hash'],password_hash(data['password'],row['salt']))
                self.assertNotEqual(row['password_hash'],data['password'].encode())
            with self.assertRaises(CaptureError):accounts.register({**data,'email':'A@example.invalid'},None,'one')
            with self.assertRaises(CaptureError):accounts.register({**data,'email':'new@example.invalid','nickname':'guest alpha'},None,'one')
            with self.assertRaises(CaptureError):accounts.login({**data,'password':'wrong-password'},'one')
            avatar={**DEFAULT_AVATAR,'hair':(DEFAULT_AVATAR['hair']+1)%len(OPTIONS['hair']['values'])}
            self.assertEqual(accounts.save_avatar(legacy,avatar)['avatar'],avatar)
            older={k:v for k,v in avatar.items() if k!='model'}
            self.assertEqual(clean_avatar(older),avatar)
            self.assertEqual(accounts.save_avatar(legacy,older)['avatar'],avatar)
            with self.assertRaises(CaptureError):accounts.save_avatar(legacy,{**avatar,'hair':999})
            restored=AccountStore(capture);p2,k2=restored.login({**data,'email':'A@EXAMPLE.INVALID'},'two')
            self.assertEqual(p2['slot'],0);self.assertEqual(p2['avatar'],avatar)
            self.assertEqual(restored.identify(k2),legacy)
            second,k3=restored.register({'email':'b@example.invalid','nickname':'Guest Beta','password':'Other-password-456'},old_cookie,'two')
            self.assertNotEqual(restored.identify(k3),legacy);self.assertEqual(second['slot'],1)
            self.assertEqual(restored.directory(),[{'slot':0,'nickname':'Guest Alpha'},{'slot':1,'nickname':'Guest Beta'}])
            restored.logout(k2);self.assertIsNone(restored.identify(k2));self.assertIsNotNone(restored.identify(key))

    def test_private_sms_account_inbox_and_persistence(self):
        with tempfile.TemporaryDirectory() as tmp:
            capture=CaptureStore(tmp);accounts=AccountStore(capture)
            a,ka=accounts.register({'nickname':'Alpha','email':'a@example.invalid','password':'Test-password-123'},None,'a')
            b,kb=accounts.register({'nickname':'Beta','email':'b@example.invalid','password':'Test-password-456'},None,'b')
            c,kc=accounts.register({'nickname':'Gamma','email':'c@example.invalid','password':'Test-password-789'},None,'c')
            pa,pb,pc=(accounts.identify(k) for k in (ka,kb,kc))
            self.assertEqual(accounts.sms(pb,{'action':'list'})['unread'],0)
            sent=accounts.sms(pa,{'action':'send','slot':b['slot'],'message':'Hallo Beta!'})
            msg=sent['messages'][0];self.assertEqual(msg['from'],a['slot']);self.assertEqual(msg['to'],b['slot'])
            self.assertEqual(msg['message'],'Hallo Beta!');self.assertFalse(msg['read'])
            inbox=accounts.sms(pb,{'action':'list'})
            self.assertEqual(inbox['messages'],[msg]);self.assertEqual(inbox['unread'],1)
            self.assertEqual(inbox['latestIncoming'],msg['id'])
            self.assertEqual(accounts.sms(pc,{'action':'list'})['messages'],[])
            accounts.sms(pc,{'action':'read','slot':a['slot'],'through':msg['id']})
            self.assertEqual(accounts.sms(pb,{'action':'list'})['unread'],1)
            restored=AccountStore(capture)
            self.assertEqual(restored.sms(pb,{'action':'list'})['unread'],1)
            read=restored.sms(pb,{'action':'read','slot':a['slot'],'through':msg['id']})
            self.assertEqual(read['unread'],0);self.assertTrue(read['messages'][0]['read'])
            self.assertTrue(restored.sms(pa,{'action':'list'})['messages'][0]['read'])
            for data in ({'action':'send','slot':b['slot'],'message':' '},{'action':'send','slot':b['slot'],'message':'x'*501},{'action':'send','slot':a['slot'],'message':'self'},{'action':'send','slot':99999,'message':'unknown'}):
                with self.assertRaises(CaptureError):restored.sms(pa,data)
            self.assertNotIn('email',str(inbox));self.assertNotIn(pa,str(inbox));self.assertNotIn(pb,str(inbox))

    def test_facade_directory_existing_openings_and_repairs(self):
        import sqlite3
        with tempfile.TemporaryDirectory() as tmp:
            capture=CaptureStore(Path(tmp));accounts=AccountStore(capture)
            a,ka=accounts.register({'nickname':'Alpha','email':'a@example.invalid','password':'Test-password-123'},None,'a')
            b,kb=accounts.register({'nickname':'Beta','email':'b@example.invalid','password':'Test-password-456'},None,'b')
            room=GameStore(capture.home_path(accounts.identify(ka)))
            GameStore(capture.home_path(accounts.identify(kb)))
            with sqlite3.connect(room.path) as db:
                db.executemany("INSERT INTO wall_cells VALUES (?,?,?,?)",[('surface_8',2,3,4),('surface_9',5,4,3),('surface_10',1,1,4),('surface_6',3,4,4)])
            now=[10.0];directory=FacadeDirectory(accounts,lambda:now[0])
            expected=[{'slot':a['slot'],'walls':{'surface_10':[[1,1,4]],'surface_8':[[2,3,4]]}}]
            self.assertEqual(directory.snapshot(),expected)
            room.action({'action':'repair_surface','id':'surface_8'},None)
            self.assertEqual(directory.snapshot(),expected)
            now[0]+=1.1
            self.assertEqual(directory.snapshot(),[{'slot':a['slot'],'walls':{'surface_10':[[1,1,4]]}}])
            room.action({'action':'repair_surface','id':'surface_10'},None)
            now[0]+=1.1
            self.assertEqual(directory.snapshot(),[])
            # The unrelated side-wall damage and partial damage are unchanged.
            self.assertEqual(room.state()['walls'],{'surface_6':[[3,4,4]],'surface_9':[[5,4,3]]})
            self.assertEqual(accounts.profile(accounts.identify(kb)),b)

    def test_two_players_meet_without_sharing_homes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);capture=CaptureStore(root)
            player_a,key_a=capture.session();player_b,key_b=capture.session()
            game_a=GameStore(capture.home_path(player_a));game_b=GameStore(capture.home_path(player_b))
            game_a.action({'action':'toggle_light','id':'surface_switch'},None)
            before_a,before_b=game_a.state(),game_b.state()
            self.assertNotEqual(before_a['lights_on'],before_b['lights_on'])
            srv=create_server(port=0,data_dir=root,token='test-token',guest_game=True,world_capture=True)
            thread=threading.Thread(target=srv.serve_forever,daemon=True);thread.start()
            base=f'http://127.0.0.1:{srv.server_port}'
            def req(cookie,path,data=None,with_cookie=False):
                headers={'Content-Type':'application/json','Cookie':cookie}
                body=None if data is None else json.dumps(data).encode()
                with urllib.request.urlopen(urllib.request.Request(base+path,data=body,headers=headers),timeout=8) as res:
                    value=json.load(res)
                    return (value,res.headers.get('Set-Cookie','').split(';',1)[0]) if with_cookie else value
            try:
                self.assertTrue(req('','/api/health')['accounts'])
                self.assertTrue(req('','/api/health')['hotel_lobby'])
                with self.assertRaises(urllib.error.HTTPError) as e:req('sl_player='+key_a,'/api/game')
                self.assertEqual(e.exception.code,401)
                with self.assertRaises(urllib.error.HTTPError) as e:req('','/api/lobby',{'action':'enter'})
                self.assertEqual(e.exception.code,401)
                pa,ca=req('sl_player='+key_a,'/api/account',{'action':'register','nickname':'Alpha','email':'a@example.invalid','password':'Test-password-123'},True)
                pb,cb=req('sl_player='+key_b,'/api/account',{'action':'register','nickname':'Beta','email':'b@example.invalid','password':'Test-password-456'},True)
                self.assertTrue(ca.startswith('sl_account='))
                self.assertEqual(set(pa),{'nickname','slot','avatar'});self.assertEqual(pa['slot'],0);self.assertEqual(pb['slot'],1)
                self.assertEqual(req(ca,'/api/account',{'action':'profile'}),pa)
                with self.assertRaises(urllib.error.HTTPError) as e:
                    req('','/api/hotel/world',{'sleeping':False,'preview':False})
                self.assertEqual(e.exception.code,401)
                self.assertEqual(req(cb,'/api/game'),before_b)
                hotel=req(ca,'/api/hotel/world',{'sleeping':False,'preview':True})
                self.assertEqual(hotel['online'],2);self.assertEqual(hotel['sleepCount'],0)
                self.assertIn('terrain',hotel['view']);self.assertIn('scenery',hotel['view'])
                self.assertNotIn('lease',hotel['view'])
                clock=req(ca,'/api/hotel/world',{'sleeping':False,'preview':False})
                self.assertNotIn('view',clock);self.assertIn('dayPhase',clock)
                preview=req(ca,'/api/hotel/preview',{'revision':-1})
                self.assertIn('terrain',preview);self.assertIn('scenery',preview);self.assertNotIn('lease',preview)
                self.assertNotIn('terrain',req(ca,'/api/hotel/preview',{'revision':preview['revision']}))
                with self.assertRaises(urllib.error.HTTPError) as e:req('','/api/hotel/preview',{'revision':-1})
                self.assertEqual(e.exception.code,401)
                with self.assertRaises(urllib.error.HTTPError) as e:req(ca,'/api/hotel/preview',{'revision':True})
                self.assertEqual(e.exception.code,400)
                with self.assertRaises(urllib.error.HTTPError) as e:
                    req(ca,'/api/hotel/world',{'sleeping':'yes'})
                self.assertEqual(e.exception.code,400)
                bad_bed=req(ca,'/api/hotel/world',{'sleeping':True,'position':[99,0,99]})
                self.assertFalse(bad_bed['sleeping'])
                # Real upload and fetch: neither bytes nor metadata cross account boundaries.
                blob=room_model_fixture()
                with self.assertRaises(urllib.error.HTTPError) as e:req('','/api/room-models')
                self.assertEqual(e.exception.code,401)
                def upload(cookie,origin=None):
                    headers={'Cookie':cookie,'Content-Type':'model/gltf-binary'}
                    if origin:headers['Origin']=origin
                    with urllib.request.urlopen(urllib.request.Request(base+'/api/room-models/upload?name=chair.glb',data=blob,headers=headers),timeout=8) as res:return json.load(res)
                with self.assertRaises(urllib.error.HTTPError) as e:upload(ca,'https://example.invalid')
                self.assertEqual(e.exception.code,403)
                model=upload(ca)['added'];self.assertEqual(req(cb,'/api/room-models')['models'],[])
                p={'action':'place','id':model,'x':1.5,'y':0,'z':1.5,'extent':.8,'rotation':90,'solid':False}
                self.assertTrue(req(ca,'/api/room-models',p)['models'][0]['placed'])
                with self.assertRaises(urllib.error.HTTPError) as e:req(cb,'/api/room-models',p)
                self.assertEqual(e.exception.code,404)
                with urllib.request.urlopen(urllib.request.Request(base+'/api/room-models/'+model,headers={'Cookie':ca}),timeout=8) as res:
                    self.assertEqual(res.read(),blob);self.assertEqual(res.headers.get_content_type(),'model/gltf-binary')
                    self.assertEqual(res.headers['Cache-Control'],'no-store')
                with self.assertRaises(urllib.error.HTTPError) as e:req(cb,'/api/room-models/'+model)
                self.assertEqual(e.exception.code,404)
                self.assertEqual(req(ca,'/api/room-models',{'action':'delete','id':model})['models'],[])
                custom={**pb['avatar'],'topColor':(pb['avatar']['topColor']+1)%len(OPTIONS['topColor']['values'])}
                self.assertEqual(req(cb,'/api/account',{'action':'avatar','avatar':custom})['avatar'],custom)
                a=req(ca,'/api/lobby',{'action':'enter'});b=req(cb,'/api/lobby',{'action':'enter'})
                self.assertEqual(b['online'],2)
                with self.assertRaises(urllib.error.HTTPError) as e:req(ca,'/api/hotel/world',{'sleeping':True,'position':[-1.7,0,3.68]})
                self.assertEqual(e.exception.code,409)
                with self.assertRaises(urllib.error.HTTPError) as e:req(ca,'/api/hotel/preview',{'revision':-1})
                self.assertEqual(e.exception.code,409)
                self.assertEqual(b['peers'][0]['slot'],a['slot'])
                self.assertEqual(set(b['peers'][0]),{'slot','position','yaw','nickname','avatar','stance'})
                self.assertEqual(b['peers'][0]['nickname'],'Alpha')
                self.assertEqual(b['rooms'],[{'slot':0,'nickname':'Alpha'},{'slot':1,'nickname':'Beta'}])
                self.assertNotEqual(a['slot'],b['slot'])
                self.assertEqual(req(ca,'/api/game'),before_a);self.assertEqual(req(cb,'/api/game'),before_b)
                remaining=req(ca,'/api/lobby',{'action':'update','lease':a['lease'],'position':a['position'],'yaw':a['yaw']})
                self.assertEqual(remaining['peers'][0]['avatar'],custom)
                req(cb,'/api/account',{'action':'logout'})
                remaining=req(ca,'/api/lobby',{'action':'update','lease':a['lease'],'position':a['position'],'yaw':a['yaw']})
                self.assertEqual(remaining['online'],1);self.assertFalse(remaining['peers'])
                self.assertEqual(remaining['rooms'],b['rooms'])
                with self.assertRaises(urllib.error.HTTPError) as e:req(cb,'/api/game')
                self.assertEqual(e.exception.code,401)
                pb2,cb2=req('','/api/account',{'action':'login','email':'b@example.invalid','password':'Test-password-456'},True)
                self.assertEqual(pb2['slot'],pb['slot']);self.assertEqual(pb2['avatar'],custom)
                self.assertEqual(req(ca,'/api/game'),before_a);self.assertEqual(req(cb2,'/api/game'),before_b)
                # Read-only observation does not create a lobby lease.
                observed=req(cb2,'/api/hotel/view',{'action':'hall'})
                self.assertEqual(observed['online'],1)
                self.assertEqual(observed['peers'][0]['nickname'],'Alpha')
                self.assertNotIn('lease',observed)
                self.assertEqual(observed['facades'],[])
                self.assertEqual(a['facades'],[]);self.assertEqual(b['facades'],[])
                # Only a physical opening in the paired wall permits a snapshot.
                self.assertEqual(req(ca,'/api/hotel/view',{'action':'neighbor'}),{'room':None})
                import sqlite3
                with sqlite3.connect(game_a.path) as db:
                    db.execute("INSERT INTO wall_cells VALUES ('surface_6',4,3,3)")
                self.assertEqual(req(ca,'/api/hotel/view',{'action':'neighbor'}),{'room':None})
                with sqlite3.connect(game_a.path) as db:
                    db.execute("UPDATE wall_cells SET stage=4 WHERE target='surface_6'")
                game_b.action({'action':'place_object','id':'surface_rug','position':[2.95,.009,-2.0],'rotation':90},None)
                view=req(ca,'/api/hotel/view',{'action':'neighbor','slot':23,'player':'ignored'})['room']
                self.assertEqual(set(view),{'placements','rotations','objects','decor','lights_on','curtains_closed','window_open'})
                self.assertEqual(view['placements']['surface_rug'],[2.95,.009,-2.0])
                self.assertEqual(view['rotations']['surface_rug'],90)
                self.assertEqual(view['lights_on'],before_b['lights_on'])
                self.assertEqual(req(cb2,'/api/hotel/view',{'action':'neighbor'}),{'room':None})
                with self.assertRaises(urllib.error.HTTPError) as e:req('','/api/hotel/view',{'action':'neighbor'})
                self.assertEqual(e.exception.code,401)
                game_a.action({'action':'repair_surface','id':'surface_6'},None)
                self.assertEqual(req(ca,'/api/hotel/view',{'action':'neighbor'}),{'room':None})
                with sqlite3.connect(game_a.path) as db:
                    db.execute("INSERT INTO wall_cells VALUES ('surface_9',6,4,4)")
                time.sleep(1.1)
                opening=[{'slot':pa['slot'],'walls':{'surface_9':[[6,4,4]]}}]
                self.assertEqual(req(cb2,'/api/hotel/view',{'action':'hall'})['facades'],opening)
                self.assertEqual(req(ca,'/api/lobby',{'action':'update','lease':a['lease'],'position':a['position'],'yaw':a['yaw']})['facades'],opening)
                game_a.action({'action':'repair_surface','id':'surface_9'},None)
                time.sleep(1.1)
                self.assertEqual(req(cb2,'/api/hotel/view',{'action':'hall'})['facades'],[])
            finally:
                srv.shutdown();srv.server_close();thread.join(timeout=5)

    def test_hotel_windows_open_persist_without_glass_damage(self):
        from server import GameStore
        with tempfile.TemporaryDirectory() as tmp:
            game=GameStore(Path(tmp))
            before=game.state()
            self.assertFalse(before['window_open'])
            opened=game.action({'action':'toggle_window','id':'window'},None)
            self.assertTrue(opened['window_open'])
            self.assertEqual(opened['objects']['window'],before['objects']['window'])
            self.assertEqual(opened['curtains_closed'],before['curtains_closed'])
            self.assertTrue(GameStore(Path(tmp)).state()['window_open'])
            closed=game.action({'action':'toggle_window','id':'window'},None)
            self.assertFalse(closed['window_open'])
            self.assertEqual(closed['objects']['window'],before['objects']['window'])

    def test_curtains_persist_and_preserve_other_state(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            game=GameStore(root)
            # Simulate a pre-update database that has no curtain setting.
            import sqlite3
            with sqlite3.connect(game.path) as db:
                db.execute("DROP TABLE curtain_settings")
            game=GameStore(root)
            before=game.state()
            self.assertFalse(before['curtains_closed'])
            closed=game.action({'action':'toggle_curtains','id':'surface_curtain_l'},None)
            self.assertTrue(closed['curtains_closed'])
            self.assertEqual({k:v for k,v in closed.items() if k!='curtains_closed'},{k:v for k,v in before.items() if k!='curtains_closed'})
            self.assertTrue(GameStore(root).state()['curtains_closed'])
            with self.assertRaises(ValueError):
                game.action({'action':'toggle_curtains','id':'table'},None)
            self.assertFalse(game.action({'action':'toggle_curtains','id':'window'},None)['curtains_closed'])
            with sqlite3.connect(game.path) as db:
                db.execute("INSERT INTO decor_damage(target,stage) VALUES('surface_curtainrod',4)")
            with self.assertRaises(ValueError):
                game.action({'action':'toggle_curtains','id':'surface_curtain_r'},None)
            game.action({'action':'repair_surface','id':'surface_curtainrod'},None)
            self.assertTrue(game.action({'action':'toggle_curtains','id':'surface_curtain_r'},None)['curtains_closed'])

    def test_hotel_default_layout_is_placeable(self):
        with tempfile.TemporaryDirectory() as tmp:
            game=GameStore(Path(tmp))
            for key, spec in HOTEL_LAYOUT.items():
                if 'max' not in spec or key=='window':
                    continue
                result=game.action({'action':'place_object','id':key,'position':spec['p'],'rotation':0},None)
                self.assertEqual(result['placements'][key],spec['p'])
            self.assertEqual(len(game.state()['placements']),len([r for k,r in HOTEL_LAYOUT.items() if 'max' in r and k!='window']))
            # The rug can be placed underneath existing furniture, and turned.
            rug=[2.95,.009,-2.0]
            result=game.action({'action':'place_object','id':'surface_rug','position':rug,'rotation':90},None)
            self.assertEqual(result['placements']['surface_rug'],rug)
            self.assertEqual(GameStore(Path(tmp)).state()['rotations']['surface_rug'],90)
            game.action({'action':'hit','id':'crate'},None)
            hp=game.state()['objects']['crate']
            with self.assertRaises(ValueError):game.action({'action':'reset_hotel_layout'},None)
            result=game.action({'action':'reset_hotel_layout','confirm':True},None)
            self.assertFalse(result['placements']);self.assertFalse(result['rotations']);self.assertEqual(result['objects']['crate'],hp)


    def test_original_hotel_tv_upgrade_preserves_existing_placements(self):
        import sqlite3
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);game=GameStore(root)
            tv=HOTEL_LAYOUT['tv_stand']
            self.assertEqual(game.state()['objects']['tv_stand'],tv['max'])
            self.assertNotIn('tv_stand',game.state()['placements'])
            with sqlite3.connect(game.path) as db:
                db.execute("DELETE FROM objects WHERE id='tv_stand'")
                db.execute("INSERT INTO placements(id,position) VALUES('crate',?) ON CONFLICT(id) DO UPDATE SET position=excluded.position",(json.dumps([tv['p'][0],.45,tv['p'][2]-.2]),))
            old=game.state()['placements']['crate']
            migrated=GameStore(root)
            state=migrated.state()
            self.assertEqual(state['placements']['crate'],old)
            self.assertEqual(state['objects']['tv_stand'],tv['max'])
            self.assertNotEqual(state['placements']['tv_stand'],tv['p'])
            self.assertEqual(GameStore(root).state()['placements'],state['placements'])
            damaged=migrated.action({'action':'hit','id':'tv_stand','weapon':'pistol'},None)
            self.assertLess(damaged['objects']['tv_stand'],tv['max'])
            repaired=migrated.action({'action':'repair','id':'tv_stand'},None)
            self.assertEqual(repaired['objects']['tv_stand'],tv['max'])

    def test_distinct_game_weapon_damage_and_legacy_compatibility(self):
        from wall_damage import WALLS, REMOVED, axes, site
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            results={}
            for weapon in ('pistol','m16','rifle'):
                folder=root/weapon
                folder.mkdir()
                game=GameStore(folder)
                wall='surface_6'
                w=WALLS[wall]
                u,v,b=axes(w)
                point=[0.,0.,0.];point[u],point[v]=site(w,3,4);point[b]=w['s'][b]/2
                normal=[0.,0.,0.];normal[b]=1
                mark={'point':point,'normal':normal}
                hit=game.action({'action':'damage_wall','id':wall,'mark':mark,'weapon':weapon,'damage':999},None)
                stage=hit['wall_result']['stage']
                if weapon=='rifle':self.assertEqual(stage,REMOVED)
                severity=hit['marks'][0]['severity']
                decor=game.action({'action':'damage_decor','id':'surface_picture','mark':{'point':[.1,.1,.1],'normal':[0,0,1]},'weapon':weapon},None)
                obj=game.action({'action':'hit','id':'table','weapon':weapon,'damage':999},None)
                results[weapon]=(stage,severity,decor['decor_result']['stage'],100-obj['objects']['table'])
                self.assertEqual(GameStore(folder).state()['walls'][wall],[[3,4,stage]])
                for _ in range(4):
                    game.action({'action':'damage_wall','id':wall,'mark':mark,'weapon':weapon},None)
                self.assertEqual(game.state()['walls'][wall],[[3,4,REMOVED]])
                game.action({'action':'repair_surface','id':wall},None)
                self.assertNotIn(wall,game.state()['walls'])
                before=game.state()
                for invalid in ('unknown',[],None):
                    with self.assertRaises(ValueError):
                        game.action({'action':'hit','id':'table','weapon':invalid},None)
                self.assertEqual(game.state(),before)
            for a,b in zip(results['pistol'],results['m16']):
                self.assertLess(a,b)
            for a,b in zip(results['m16'],results['rifle']):
                self.assertLess(a,b)
            folder=root/'legacy'
            folder.mkdir()
            legacy=GameStore(folder)
            self.assertEqual(legacy.action({'action':'hit','id':'table'},None)['objects']['table'],75)

    def test_service_models_are_served_via_http(self):
        # The browser must discover these models via the public asset manifest.
        # Test the real GET handler, including MIME type, cache and allowlist.
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);web=root/'web'
            folder=web/'assets'/'polyhaven'/'service-models'
            folder.mkdir(parents=True)
            blob=room_model_fixture()
            files=[{'file':key+'-png.glb','bytes':len(blob)}
                   for key in ('fuel','workshop','hospital','ambulance','tow-truck')]
            manifest={'format':'service-models-v1','files':files}
            (folder/'manifest.json').write_text(json.dumps(manifest),'utf8')
            for entry in files:(folder/entry['file']).write_bytes(blob)
            city=folder.parent/'world-models';city.mkdir()
            (city/'manifest.json').write_text(json.dumps({'format':'world-models-v1','files':[{'file':'house-a-png.glb','bytes':len(blob)}]}),'utf8')
            (city/'house-a-png.glb').write_bytes(blob)
            (folder/'private.json').write_text('private','utf8')
            outside=root/'outside.glb';outside.write_bytes(blob)
            (folder/'outside.glb').symlink_to(outside)
            with patch('server.WEB',web):
                srv=create_server(port=0,data_dir=root/'state',guest_game=True)
                thread=threading.Thread(target=srv.serve_forever,daemon=True);thread.start()
                url=f'http://127.0.0.1:{srv.server_port}/assets/polyhaven/service-models/'
                try:
                    with urllib.request.urlopen(url+'manifest.json',timeout=5) as res:
                        self.assertEqual(res.status,200)
                        self.assertEqual(res.headers.get_content_type(),'application/json')
                        self.assertEqual(res.headers['Cache-Control'],'no-store')
                        self.assertEqual(json.load(res),manifest)
                    for entry in files:
                        with urllib.request.urlopen(url+entry['file'],timeout=5) as res:
                            self.assertEqual(res.headers.get_content_type(),'model/gltf-binary')
                            self.assertEqual(res.read(),blob)
                    city_url=f'http://127.0.0.1:{srv.server_port}/assets/polyhaven/world-models/'
                    with urllib.request.urlopen(city_url+'manifest.json',timeout=5) as res:
                        self.assertEqual(res.headers.get_content_type(),'application/json');self.assertEqual(json.load(res)['format'],'world-models-v1')
                    with urllib.request.urlopen(city_url+'house-a-png.glb',timeout=5) as res:
                        self.assertEqual(res.read(),blob)
                    for name in ('missing.glb','private.json','outside.glb','%2e%2e/%2e%2e/outside.glb'):
                        with self.assertRaises(urllib.error.HTTPError) as err:
                            urllib.request.urlopen(url+name,timeout=5)
                        self.assertEqual(err.exception.code,404,name)
                finally:
                    srv.shutdown();srv.server_close();thread.join(timeout=5)

    def test_avatar_assets_and_health_share_get_handler(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            web = root / 'web'
            assets = web / 'assets' / 'avatars' / 'data'
            assets.mkdir(parents=True)
            (assets / 'skin tone.json').write_bytes(b'{"skin":1}')
            (assets / 'literal%20name.json').write_bytes(b'{"skin":2}')
            (assets.parent / 'secret.json').write_bytes(b'private')
            (assets / 'outside.json').symlink_to(assets.parent / 'secret.json')
            with patch('server.WEB', web):
                srv = create_server(port=0, data_dir=root / 'state', guest_game=True, world_capture=True)
                thread = threading.Thread(target=srv.serve_forever, daemon=True)
                thread.start()
                base = f'http://127.0.0.1:{srv.server_port}'
                try:
                    with urllib.request.urlopen(base + '/api/health', timeout=5) as res:
                        self.assertEqual(res.status, 200)
                        self.assertTrue(json.load(res)['ok'])
                        self.assertNotIn("'unsafe-eval'", res.headers['Content-Security-Policy'])
                    for name, expected in [('skin%20tone.json', b'{"skin":1}'), ('literal%2520name.json', b'{"skin":2}')]:
                        with urllib.request.urlopen(base + '/assets/avatars/data/' + name, timeout=5) as res:
                            self.assertEqual(res.status, 200)
                            self.assertEqual(res.headers.get_content_type(), 'application/json')
                            self.assertEqual(res.read(), expected)
                    for name in ('missing.json', '%2e%2e/secret.json', '%2e%2e%2fsecret.json', 'outside.json', '%00.json', 'folder%5cfile.json'):
                        with self.assertRaises(urllib.error.HTTPError) as e:
                            urllib.request.urlopen(base + '/assets/avatars/data/' + name, timeout=5)
                        self.assertEqual(e.exception.code, 404, name)
                    with urllib.request.urlopen(base + '/api/health', timeout=5) as res:
                        self.assertTrue(json.load(res)['ok'])
                finally:
                    srv.shutdown()
                    srv.server_close()
                    thread.join(timeout=5)

    def test_preserve_home_and_disable_capture(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            old=CaptureStore(root)
            player,key=old.session()
            home=old.home_path(player)
            game=GameStore(home)
            game.action({'action':'toggle_light','id':'surface_switch'},None)
            before=game.state()
            sid=old.reserve(player,'private')['id']
            original=old.files/sid/'frames'/'original.jpg'
            original.write_bytes(b'legacy-photo-must-not-be-deleted')
            srv=create_server(port=0,data_dir=root,token='test-token',guest_game=True,world_capture=True)
            thread=threading.Thread(target=srv.serve_forever,daemon=True);thread.start()
            base=f'http://127.0.0.1:{srv.server_port}'
            headers={'Cookie':'sl_player='+key,'X-SecondLive-Token':'test-token'}
            def req(path,data=None,method=None):
                h=dict(headers)
                body=None if data is None else json.dumps(data).encode()
                if body is not None:h['Content-Type']='application/json'
                with urllib.request.urlopen(urllib.request.Request(base+path,data=body,headers=h,method=method),timeout=5) as res:
                    if path=='/api/account' and data and data.get('action')=='register':
                        headers['Cookie']=res.headers.get('Set-Cookie','').split(';',1)[0]
                    return json.load(res)
            try:
                health=req('/api/health')
                self.assertTrue(health['personal_world']);self.assertFalse(health['world_capture'])
                with self.assertRaises(urllib.error.HTTPError) as e:req('/api/session',{})
                self.assertEqual(e.exception.code,401)
                profile=req('/api/account',{'action':'register','nickname':'Legacy Guest','email':'legacy@example.invalid','password':'Legacy-password-123'})
                self.assertEqual(req('/api/session',{}),profile)
                self.assertEqual(req('/api/game'),before)
                for path in ('/scanner.html','/panorama.html','/app.js','/capture.js','/panorama.js','/api/scans','/api/world','/api/capture/photo/'+sid+'/original','/media/'+sid+'.jpg'):
                    with self.assertRaises(urllib.error.HTTPError) as e:req(path)
                    self.assertEqual(e.exception.code,404,path)
                for path in ('/api/session/pair','/api/capture','/api/capture/locate','/api/scans'):
                    with self.assertRaises(urllib.error.HTTPError) as e:req(path,{})
                    self.assertEqual(e.exception.code,404,path)
                with self.assertRaises(urllib.error.HTTPError) as e:req('/api/scans/'+sid,method='DELETE')
                self.assertEqual(e.exception.code,404)
                with self.assertRaises(urllib.error.HTTPError) as e:req('/api/game',{'action':'unlock'})
                self.assertEqual(e.exception.code,409)
                self.assertEqual(req('/api/game',{'action':'toggle_light','id':'surface_switch'})['lights_on'],not before['lights_on'])
                self.assertEqual(original.read_bytes(),b'legacy-photo-must-not-be-deleted')
                with old.tx(False) as db:
                    self.assertEqual(db.execute('SELECT status FROM scans WHERE id=?',(sid,)).fetchone()['status'],'capturing')
            finally:
                srv.shutdown();srv.server_close();thread.join(timeout=5)


# Compact collision fixture for damage ownership; actual downloaded models
# and their generated ownership profile are checked by the full asset suite.
def hospital_test_box_group(b,s):
    return {'bounds':[b,s],'pieces':[{'bounds':[b[:],s[:]]}]}


def hospital_damage_fixture(world):
    from medical_service import MedicalService
    from service_damage import ServiceDamage
    floor=hospital_test_box_group([-2.8,0.,-2.8],[5.6,.12,5.6])
    wall=hospital_test_box_group([-2.8,.12,-2.8],[.12,2.8,5.6])
    bed=hospital_test_box_group([-.5,.12,-.9],[1.,.9,1.8])
    door=hospital_test_box_group([-.5,.12,2.4],[1.,2.1,.12])
    opened=hospital_test_box_group([-1.55,.12,2.4],[1.,2.1,.12])
    module={'nativeHash':'a'*64,'doors':[{'name':'door_L','position':[0,.12,2.4],
        'min':[-.5,.12,2.4],'max':[.5,2.22,2.52]}],
        'closed':[floor,wall,bed,door],'open':[floor,wall,bed,opened],
        'damage':{'static':[floor,wall],'objects':[
            {'id':'bed_1','nodes':['bed_1_frame'],'kind':'furniture','closed':[bed],'open':[bed]},
            {'id':'door_L','nodes':['door_L_geo'],'kind':'door','closed':[door],'open':[opened]}]}}
    levels=[.12+3.6*i for i in range(6)]
    profile={'modules':{'hospital-ward':module},'layout':{'levels':levels,
        'modules':[{'id':'ward-'+str(i),'asset':'hospital-ward','position':[0,round(3.6*i,5),0],'quarter':i%4} for i in (0,3,5)],
        'architecture':[{'id':'floor-west-3-0-0','bounds':[[-4,10.82,-4],[8,.1,8]],'solid':True,'color':'#ffffff'}],
        'routes':{'ward-'+str(i):[[0,.12,4],[1.9,levels[i],1.9]] for i in (0,3,5)}}}
    station={'id':'medical-hospital','origin':[110.,0.,110.],'bounds':[[106.,0.,106.],[8.,24.,8.]],
             'parts':[],'home':[118.,.085,110.],'exit':[120.,0.,110.]}
    world.native_buildings['hospitalInterior']=profile
    with patch('medical_service.choose_hospital',return_value=station):
        medical=MedicalService(world)
    world.medical=medical;world.traffic.medical=medical;world.village.medical=medical
    world.service_damage=ServiceDamage(world)
    return medical,profile


class HospitalDamageRegression(unittest.TestCase):
    def test_native_shell_storeys_preserve_exact_collision_union(self):
        from copy import deepcopy
        from hospital_damage import split_shell_storeys, repair_metadata, split_structure_cells
        from village_structure import prism_overlap, prism_ray
        group={'id':'hospital:shell-0','nativeShell':True,'solid':True,'hp':100,
               'bounds':[[10.,0.,20.],[4.,11.1,4.]],'pieces':[
                   {'bounds':[[10.,0.,20.],[.2,11.1,4.]]},
                   {'bounds':[[13.8,0.,20.],[.2,11.1,4.]]},
                   {'bounds':[[10.,0.,20.],[4.,.12,4.]]}]}
        profile={'layout':{'levels':[.12,3.72,7.32],
                           'routes':{str(i):[[2.,height,2.]] for i,height in enumerate((.12,3.72,7.32))}}}
        station={'origin':[10.,0.,20.],'parts':[deepcopy(group)]}
        split_shell_storeys(station,profile);parts=station['parts']
        cells=split_structure_cells(parts)
        self.assertTrue(all(max(p['bounds'][1])<=1.00001 for p in cells))
        self.assertEqual(len(parts),3)
        for i,part in enumerate(parts):
            repair_metadata(part,station,profile)
            self.assertEqual((part['repairFloor'],part['floorHeight'],part['repairRoute']),(i,profile['layout']['levels'][i],str(i)))
            self.assertEqual(part['legacyDamageId'],group['id'])
        # Thin actor boxes crossing a new boundary must see exactly the same
        # original surfaces, including every preserved gap between pieces.
        for y in (0.,.11,.13,1.,3.70,3.72,3.74,7.30,7.32,7.34,10.9):
            for x in (9.9,10.05,10.3,12.,13.7,13.95,14.1):
                box=([x,y,21.],[.06,.08,.2])
                self.assertEqual(prism_overlap(*box,group),any(prism_overlap(*box,p) for p in parts),(x,y))
                self.assertEqual(prism_overlap(*box,group),any(prism_overlap(*box,p) for p in cells),(x,y))
            ray=([9.,y,22.],[1.,0.,0.],8.)
            self.assertAlmostEqual(prism_ray(*ray[:2],group,ray[2]),min(prism_ray(*ray[:2],p,ray[2]) for p in parts))
        before=deepcopy(parts);split_shell_storeys(station,profile)
        self.assertEqual(station['parts'],before,'Preparation must not split already-local cells again')

    def test_native_shell_saved_damage_migrates_and_crew_repairs_one_storey(self):
        from copy import deepcopy
        from contextlib import closing
        import sqlite3
        from hospital_damage import split_shell_storeys, repair_metadata, split_structure_cells
        from service_damage import ServiceDamage
        from free_world import FreeWorld
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0]);medical,profile=hospital_damage_fixture(world)
            group={'id':'hospital:shell-legacy','nativeShell':True,'solid':True,'hp':100,
                   'constructionTile':True,'cabinTile':True,
                   'bounds':[[107.2,0.,107.2],[.12,21.72,5.6]],
                   'pieces':[{'bounds':[[107.2,0.,107.2],[.12,21.72,5.6]]}]}
            medical.station['parts']=[deepcopy(group)]
            legacy=world.service_damage.key(medical,group)
            with closing(sqlite3.connect(world.path)) as db,db:
                db.execute('INSERT OR REPLACE INTO service_parts VALUES (?,?)',(legacy,0))
            split_shell_storeys(medical.station,profile)
            for part in medical.station['parts']:repair_metadata(part,medical.station,profile)
            world.service_damage=ServiceDamage(world)
            self.assertEqual([p['hp'] for p in medical.station['parts']],[0]*6)
            part=next(p for p in medical.station['parts'] if p.get('repairFloor')==3)
            crew=world.maintenance;target=next(t for t in crew.targets() if t['part'] is part)
            worker=world.village.npcs[0];world.village.npcs=[worker]
            worker.update(position=[108.8,0.,111.8],target=None)
            self.assertFalse(crew.can_work(worker,target),'A worker below the facade cell cannot repair upstairs')
            start=[108.8,part['floorHeight'],111.8]
            worker.update(position=start[:],home=start[:])
            world.enter('witness',{'slot':0,'nickname':'Witness','avatar':DEFAULT_AVATAR})
            world.players['witness']['position']=[135.,0.,135.]
            self.assertFalse(world.blocked(start))
            # Keep the other migrated cells for the save check; this worker
            # receives the specific upper-floor job for this navigation check.
            crew.job={'slot':worker['slot'],'life':worker['life'],'walked':[start[:]],'completed':7}
            crew.plan_target(crew.job,worker,target,now[0]);seen=set()
            for _ in range(600):
                now[0]+=.05;crew.schedule(now[0]);crew.step(worker,now[0],.05)
                self.assertAlmostEqual(worker['position'][1],part['floorHeight'],delta=.025)
                if worker['moving']:seen.add('walking')
                if worker['activity']=='repair':seen.add('repair')
                if part['hp']==100:break
            self.assertEqual(part['hp'],100,crew.snapshot());self.assertEqual(seen,{'walking','repair'})
            self.assertEqual([p['hp'] for p in medical.station['parts']],[0,0,0,100,0,0])
            # A saved local repair overrides the legacy column damage on the
            # next load, without silently healing any other storey.
            world.service_damage=ServiceDamage(world)
            self.assertEqual([p['hp'] for p in medical.station['parts']],[0,0,0,100,0,0])
            medical.station['parts']=split_structure_cells(medical.station['parts'])
            world.service_damage=ServiceDamage(world)
            repaired=[p for p in medical.station['parts'] if p['repairStorey']==3]
            self.assertTrue(repaired and all(p['hp']==100 for p in repaired))
            self.assertTrue(all(p['hp']==0 for p in medical.station['parts'] if p['repairStorey']!=3))
            world.service_damage.hit_part(medical,repaired[0],25,now[0])
            world.service_damage=ServiceDamage(world)
            self.assertEqual(repaired[0]['hp'],75,'Local damage overrides a repaired storey and legacy column')
            self.assertTrue(all(p['hp']==100 for p in repaired[1:]))

    def test_hospital_authoritative_pulse_and_snapshot(self):
        from free_world import FreeWorld
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:100.);medical,_=hospital_damage_fixture(world)
            world.enter('tester',{'slot':1,'nickname':'Tester','avatar':DEFAULT_AVATAR})
            actor=world.players['tester'];actor.update(weapon='rifle',shield=0.)
            row=next(r for r in medical.interior if r['id']=='hospital-module:ward-5')
            bed=next(p for p in row['parts'] if p.get('furniture'));b,s=bed['bounds']
            actor['position']=[b[0]+s[0]+1.2,b[1],b[2]+s[2]/2]
            origin=[actor['position'][0],actor['position'][1]+1.58,actor['position'][2]]
            target=[b[i]+s[i]/2 for i in range(3)];delta=[a-b for a,b in zip(target,origin)]
            length=math.sqrt(sum(v*v for v in delta));direction=[v/length for v in delta]
            for now in (101.,102.):
                notice,shot=world.pulse('tester',actor,{'weapon':'rifle','direction':direction},now)
                self.assertEqual(shot['serviceHit']['id'],bed['id'])
            self.assertEqual(bed['hp'],0)
            packet=world.snapshot('tester',actor,revision=0)
            state=next(p for r in packet['hospital']['interior'] for p in r.get('parts',[]) if p['id']==bed['id'])
            self.assertEqual(state['hp'],0)
            # Wire IDs keep a stable slot so a single repair cannot invalidate
            # every subsequent spatial bin. Only the live collider disappears.
            slots=world.scene_packet()['buildings']
            index=next(i for i,p in enumerate(slots) if p['id']==bed['id'])
            self.assertTrue(slots[index].get('collisionInactive'))
            self.assertEqual(slots[index]['hp'],0)
            self.assertFalse(any(p['id']==bed['id'] for p in world.collision_solids()))
            self.assertTrue(world.service_damage.repair_parts(medical,[bed]))
            restored=world.scene_packet()['buildings'][index]
            self.assertEqual(restored['id'],bed['id'])
            self.assertFalse(restored.get('collisionInactive'))
            self.assertTrue(any(p['id']==bed['id'] for p in world.collision_solids()))
            # The original room wall still occludes the bed, and now owns
            # the visible local damage instead of swallowing the shot.
            actor['position']=[110.,18.12,114.5]
            origin=[110.,19.7,114.5];delta=[a-b for a,b in zip(target,origin)]
            length=math.sqrt(sum(v*v for v in delta));direction=[v/length for v in delta]
            notice,shot=world.pulse('tester',actor,{'weapon':'rifle','direction':direction},103.)
            wall=next(p for p in row['structureParts'] if p['id']==shot['serviceHit']['id'])
            self.assertEqual(wall['hp'],0,'Hospital rifle uses the hotel fracture stage, not 90 HP')
            self.assertTrue(wall['hospitalStructure'])
            self.assertEqual(wall['impact']['direction'],[round(v,5) for v in direction])
            self.assertEqual(wall['impact']['point'],[round(v+d*shot['distance'],5) for v,d in zip(shot['origin'],direction)])
            self.assertTrue(all(p['hp']==100 for p in row['structureParts'] if p is not wall),'Adjacent original cells remain intact')
            self.assertEqual(bed['hp'],100)
            world.stop_simulation()

    def test_original_hospital_structure_damage_persists_and_restores_exact_pieces(self):
        from free_world import FreeWorld, ray_box
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0]);medical,_=hospital_damage_fixture(world)
            row=next(r for r in medical.interior if r['id']=='hospital-module:ward-5')
            floor=next(p for p in row['structureParts'] if p.get('repairSurface'))
            wall=next(p for p in row['structureParts'] if not p.get('repairSurface'))
            bed=next(p for p in row['parts'] if p.get('furniture'))
            self.assertTrue(floor['repairSurface']);self.assertTrue(wall['hospitalStructure'])
            self.assertEqual((wall['repairFloor'],wall['floorHeight'],wall['repairRoute']),(5,18.12,'ward-5'))
            self.assertIs(floor,medical.interior_states[row['id']]['static'][0])
            self.assertIs(wall,next(p for p in medical.interior_parts if p['id']==wall['id']))
            b,s=floor['bounds'];x,z=b[0]+.5,b[2]+.5
            self.assertAlmostEqual(medical.interior_support(x,z,18.12),18.12)
            hit=world.service_damage.hit_test([x,19.,z],[0.,-1.,0.],3.,ray_box)
            self.assertIs(hit[3],floor)
            before=world.scene_packet()['epoch']
            world.service_damage.hit_part(medical,wall,100,now[0])
            world.service_damage.hit_part(medical,floor,100,now[0])
            self.assertFalse(any(p['id'] in (floor['id'],wall['id']) for p in medical.interior_solids()))
            self.assertLess(medical.interior_support(x,z,18.12),18.)
            self.assertEqual(bed['hp'],100)
            self.assertGreater(world.scene_packet()['epoch'],before)
            now[0]+=3600;world.service_damage.tick(now[0])
            self.assertEqual((wall['hp'],floor['hp']),(0,0),'A timer cannot replace a visible repair crew')
            fresh=FreeWorld(tmp,lambda:now[0]);saved,_=hospital_damage_fixture(fresh)
            saved_row=next(r for r in saved.station['interior'] if r['id']==row['id'])
            self.assertEqual({p['id'] for p in saved_row['structureParts'] if p['hp']==0},{floor['id'],wall['id']})
            self.assertTrue(all(max(p['bounds'][1])<=1.00001 for p in row['structureParts']))
            b,s=wall['bounds'];occupant={'hp':100,'position':[b[0]+s[0]/2,b[1],b[2]+s[2]/2]}
            world.players['occupant']=occupant
            self.assertFalse(world.service_damage.repair_parts(medical,[wall]))
            occupant['position']=[135.,0.,135.]
            self.assertTrue(world.service_damage.repair_parts(medical,[floor,wall]))
            self.assertAlmostEqual(medical.interior_support(x,z,18.12),18.12)
            self.assertTrue(all(p in medical.interior_solids() for p in (floor,wall)))
            self.assertEqual((wall['hp'],wall['stage'],floor['hp'],floor['stage']),(100,0,100,0))

    def test_visible_crew_repairs_original_hospital_structure_on_its_actual_floor(self):
        from free_world import FreeWorld
        from village_maintenance import QUIET_SECONDS
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0]);medical,_=hospital_damage_fixture(world)
            world.enter('witness',{'slot':0,'nickname':'Witness','avatar':DEFAULT_AVATAR})
            world.players['witness']['position']=[130.,0.,130.]
            row=next(r for r in medical.interior if r['id']=='hospital-module:ward-3')
            wall=next(p for p in row['structureParts'] if not p.get('repairSurface') and p['bounds'][0][1]<=row['position'][1]+.2);b,s=wall['bounds']
            worker=world.village.npcs[0];world.village.npcs=[worker]
            start=[108.8,wall['floorHeight'],111.8]
            worker.update(position=start,home=start[:],target=None)
            self.assertFalse(world.blocked(start))
            world.service_damage.hit_part(medical,wall,100,now[0]);now[0]+=QUIET_SECONDS+.1
            seen=set();crew=world.maintenance
            for _ in range(600):
                now[0]+=.05;crew.schedule(now[0]);crew.step(worker,now[0],.05)
                self.assertAlmostEqual(worker['position'][1],wall['floorHeight'],delta=.025)
                self.assertFalse(world.blocked(worker['position']))
                if worker['moving']:seen.add('walking')
                if worker['activity']=='repair':seen.add('repair')
                if wall['hp']==100:break
            self.assertEqual(seen,{'walking','repair'})
            self.assertEqual(wall['hp'],100,crew.snapshot())

    def test_hospital_damage_persistence_replication_and_visible_worker_ownership(self):
        from free_world import FreeWorld, distance_to_box, need
        now=[100.]
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:now[0]);medical,_=hospital_damage_fixture(world)
            row=next(r for r in medical.interior if r['id']=='hospital-module:ward-3')
            bed=next(p for p in row['parts'] if p.get('furniture'))
            peer=next(p for r in medical.interior if r['id']=='hospital-module:ward-5' for p in r['parts'] if p.get('furniture'))
            self.assertEqual((bed['repairFloor'],bed['floorHeight'],bed['repairRoute']),(3,10.92,'ward-3'))
            self.assertEqual(medical.repair_route(bed)[-1],[111.9,10.92,111.9])
            epoch=world.scene_packet()['epoch']
            self.assertTrue(world.service_damage.hit_part(medical,bed,45,now[0]))
            self.assertEqual(bed['hp'],55);self.assertEqual(row['parts'][0]['hp'],55)
            self.assertTrue(world.service_damage.hit_part(medical,bed,100,now[0]))
            self.assertEqual(peer['hp'],100)
            self.assertNotIn(bed['id'],[p['id'] for p in medical.interior_solids()])
            self.assertTrue(medical.interior_states[row['id']]['static'])
            self.assertGreater(world.scene_packet()['epoch'],epoch)
            now[0]+=3600;world.service_damage.tick(now[0])
            self.assertEqual(bed['hp'],0,'Timer cannot silently replace a visible maintenance job')
            fresh=FreeWorld(tmp,lambda:now[0]);restored,_=hospital_damage_fixture(fresh)
            saved=next(p for p in restored.interior_parts if p['id']==bed['id'])
            self.assertEqual(saved['hp'],0);self.assertEqual(saved['stage'],4)
            self.assertIs(saved,next(p for r in restored.station['interior'] for p in r['parts'] if p['id']==bed['id']))
            b,s=bed['bounds']
            player={'position':[b[0]+s[0]/2,b[1],b[2]+s[2]/2],'hp':100,'edit_at':0.}
            world.players['test']=player
            self.assertFalse(world.service_damage.repair_parts(medical,[bed]))
            player['position']=[b[0]-1.,b[1],b[2]+s[2]/2]
            self.assertEqual(world.service_damage.repair_request(player,bed['id'],False,now[0],3.2,distance_to_box,need),'Servicegebaeude repariert')
            self.assertEqual(bed['hp'],100)
            self.assertIn(bed['id'],[p['id'] for p in medical.interior_solids()])

    def test_hospital_door_pose_and_exact_occupied_restoration(self):
        import copy
        from free_world import FreeWorld
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:100.);medical,_=hospital_damage_fixture(world)
            row=medical.interior[0];door=next(p for p in row['parts'] if p.get('doorLeaf'))
            closed=copy.deepcopy(door['bounds'])
            self.assertTrue(medical.set_interior_door(row,True));self.assertNotEqual(door['bounds'],closed)
            opened=copy.deepcopy(door['bounds'])
            self.assertTrue(world.service_damage.hit_part(medical,door,100,100.))
            b,s=opened
            actor={'position':[b[0]+s[0]/2,b[1],b[2]+s[2]/2],'hp':100}
            world.players['occupant']=actor
            self.assertFalse(world.service_damage.repair_parts(medical,[door]))
            actor['position']=[130.,0.,130.]
            self.assertTrue(world.service_damage.repair_parts(medical,[door]))
            self.assertEqual(door['bounds'],opened);self.assertTrue(row['door']['open'])
            self.assertTrue(medical.set_interior_door(row,False));self.assertEqual(door['bounds'],closed)

    def test_hospital_floor_support_and_foot_occupancy(self):
        from free_world import FreeWorld
        with tempfile.TemporaryDirectory() as tmp:
            world=FreeWorld(tmp,lambda:100.);medical,_=hospital_damage_fixture(world)
            x,z=113.5,113.5
            part=next(p for p in medical.interior_static if p['bounds'][0][0]<x<p['bounds'][0][0]+p['bounds'][1][0] and p['bounds'][0][2]<z<p['bounds'][0][2]+p['bounds'][1][2]);self.assertTrue(part['repairSurface'])
            self.assertEqual(part['repairFloor'],3)
            self.assertAlmostEqual(medical.interior_support(x,z,11.),10.92)
            self.assertTrue(world.service_damage.hit_part(medical,part,100,100.))
            self.assertLess(medical.interior_support(x,z,11.),10.9)
            b,s=part['bounds']
            actor={'position':[x,b[1]-.02,z],'hp':100};world.players['occupant']=actor
            self.assertFalse(world.service_damage.repair_parts(medical,[part]))
            actor['position']=[x,b[1]+s[1],z]
            self.assertTrue(world.service_damage.repair_parts(medical,[part]),'Feet above restored support remain safe')
            self.assertAlmostEqual(medical.interior_support(x,z,11.),10.92)


if __name__=='__main__':unittest.main()
