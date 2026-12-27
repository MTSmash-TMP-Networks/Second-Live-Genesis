"""West-country road clearance and migration of a completed neighbourhood."""
from contextlib import closing
import json
import math
import sqlite3
import tempfile
import unittest

from free_terrain import ROAD_LAYOUT_VERSION, ROAD_SHOULDER, distance_rect, road_points
from free_traffic import (STEP, MAX_DRIVE_GRADE, MAX_DRIVE_CROSS_GRADE,
                          MAX_DRIVE_ROUGHNESS, car_bounds, nearby_collision_volume,
                          road_car, routes, vehicle_ground, vehicle_solid_intersects)
from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR
from town_growth import LOTS

# This is the exact road shipped in roadVersion 3, not an invented obstacle.
OLD_WEST = [[-65,-70],[-86,-72],[-104,-63],[-119,-47],[-125,-25],
            [-123,0],[-112,21],[-91,37],[-65,49],[-40,57],[-20,62],[0,62]]
HOUSE = 'building-0-4'
# Native house size is capped by building_model_smoke.mjs at 12 metres
# along X (source depth) and 14 along Z (source width). Test the entire
# maximum approved envelope, not just the more compact fallback house.
MAX_HOUSE = {'id': HOUSE, 'bounds': [[-113.,0.,7.5],[12.,12.12,14.]]}
WIDE_CAR = {'collisionShape': {'base': .08, 'size': [2.15,1.9,5.25],
                               'hull': [[-1.075,-2.625],[1.075,-2.625],
                                        [1.075,2.625],[-1.075,2.625]]}}

def stations(route,spacing=.25):
    return [i*spacing for i in range(math.ceil(route.length/spacing))]

def pose(world,route,d):
    x,z,yaw=route.sample(d)
    return [x,world.terrain.height(x,z)+.085,z],yaw

def west_road(doc):
    return next(r for r in doc['roads'] if r['id']=='west-country')

class RoadClearanceTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.directory=tmp.name
        original=FreeWorld(tmp.name,clock=lambda:100.,wall=lambda:200.)
        for key in LOTS:
            row=original.growth.plan(key)
            row.update(phase='done',roadCount=len(row['roads']),wood=0)
            original.growth.save(row)
        self.old_house=original.growth.plan(HOUSE)['bounds']
        with closing(sqlite3.connect(original.path)) as db,db:
            self.old=json.loads(db.execute('SELECT data FROM free_terrain WHERE id=1').fetchone()[0])
            self.old['roadVersion']=3
            west_road(self.old)['points']=road_points(OLD_WEST)
            db.execute('UPDATE free_terrain SET data=? WHERE id=1',(json.dumps(self.old),))
            db.execute('INSERT INTO village_parts VALUES (?,?,?)',(HOUSE,0,1))
            # A user-created block on distant flat ground, with saved damage
            # and revision. The road migration must never remove or move it.
            db.execute('INSERT INTO blocks(owner,slot,cell,dims,hp,version) VALUES (?,?,?,?,?,?)',
                       ('fixture',0,'[48,0,180]','[2,2,2]',75,7))
            self.projects_before=db.execute('SELECT id,state FROM town_projects ORDER BY id').fetchall()
            self.block_before=db.execute('SELECT * FROM blocks').fetchall()
            self.parts_before=db.execute('SELECT * FROM village_parts').fetchall()
        self.world=FreeWorld(tmp.name,clock=lambda:100.,wall=lambda:200.)
        self.addCleanup(self.world.stop_simulation)

    def test_existing_world_migrates_without_moving_house_or_player_objects(self):
        w=self.world
        with closing(sqlite3.connect(w.path)) as db:
            persisted=json.loads(db.execute('SELECT data FROM free_terrain WHERE id=1').fetchone()[0])
            self.assertEqual(persisted['roadVersion'],ROAD_LAYOUT_VERSION)
            self.assertEqual(db.execute('SELECT id,state FROM town_projects ORDER BY id').fetchall(),self.projects_before)
            self.assertEqual(db.execute('SELECT * FROM blocks').fetchall(),self.block_before)
            self.assertEqual(db.execute('SELECT * FROM village_parts').fetchall(),self.parts_before)
        self.assertEqual(persisted['heights'],self.old['heights'])
        self.assertEqual(persisted['lakes'],self.old['lakes'])
        self.assertEqual(persisted['paths'],self.old['paths'])
        self.assertEqual(persisted['roadJunctions'],self.old['roadJunctions'])
        self.assertEqual([r for r in persisted['roads'] if r['id']!='west-country'],
                         [r for r in self.old['roads'] if r['id']!='west-country'])
        self.assertNotEqual(west_road(persisted)['points'],west_road(self.old)['points'])
        self.assertEqual(w.growth.projects[HOUSE]['bounds'],self.old_house)
        self.assertEqual(w.village.structure.rows[HOUSE]['bounds'],self.old_house)
        self.assertEqual(w.village.structure.rows[HOUSE]['damage']['0'],1)
        self.assertTrue(all(p['phase']=='done' for p in w.growth.projects.values()))
        # Migration is idempotent on a second real startup.
        again=FreeWorld(self.directory,clock=lambda:100.,wall=lambda:200.)
        self.assertEqual(again.terrain.doc['roads'],w.terrain.doc['roads'])

    def test_old_road_reproduces_house_contact_and_new_road_clears_all_routes(self):
        w=self.world;solid=w.collision_solids()
        old_route=routes(self.old)[3]
        house_parts=[p for p in solid if p.get('building')==HOUSE]
        self.assertTrue(house_parts)
        self.assertTrue(any(vehicle_solid_intersects(*pose(w,old_route,d),part)
                            for d in stations(old_route) for part in house_parts),
                        'Legacy right-hand lane must reproduce the real house collision')
        # Clearance between the physical road/verge and the largest native
        # house permitted by the build pipeline. Sampling at 0.1 m leaves
        # well over one metre of extra margin.
        road=west_road(w.terrain.doc)
        box=MAX_HOUSE['bounds']
        clearance=math.inf
        for a,b in zip(road['points'],road['points'][1:]):
            n=max(1,math.ceil(math.dist(a,b)/.1))
            for i in range(n+1):
                q=[a[k]+(b[k]-a[k])*i/n for k in range(2)]
                clearance=min(clearance,distance_rect(*q,*box))
        self.assertGreater(clearance,road['width']/2+ROAD_SHOULDER+1.)
        for shape in ({},WIDE_CAR):
            for index,route in enumerate(w.traffic.routes):
                for d in stations(route):
                    p,yaw=pose(w,route,d)
                    for part in nearby_collision_volume(solid,*car_bounds(p,yaw,shape),.01):
                        self.assertFalse(vehicle_solid_intersects(p,yaw,part,shape),
                                         (index,d,part.get('id')))
                    self.assertFalse(vehicle_solid_intersects(p,yaw,MAX_HOUSE,shape),(index,d))
                    grade,cross,rough,_=vehicle_ground(w.terrain,p,yaw,shape)
                    self.assertLessEqual(abs(grade),MAX_DRIVE_GRADE)
                    self.assertLessEqual(abs(cross),MAX_DRIVE_CROSS_GRADE)
                    self.assertLessEqual(rough,MAX_DRIVE_ROUGHNESS)
                    self.assertLessEqual(w.terrain.water(p[0],p[2]),p[1]+.1)

    def test_two_npc_cars_cross_the_corrected_curve_in_rain(self):
        w=self.world;t=w.traffic;t.weather={'rain':1.,'wetness':1.,'temperature':11.}
        # Keep the actual scenery, service colliders, lane following, tire
        # grip, suspension and vehicle-to-vehicle checks. Remove unrelated
        # pedestrians/traffic so the test isolates this fixed road geometry.
        w.village.npcs=[];w.players={}
        static=w.collision_solids()
        cars=[];segments=[]
        for index,targets in ((2,((-126,0),(-94,39))),(3,((-94,39),(-126,0)))):
            route=t.routes[index];steps=stations(route,.2)
            start,end=[min(steps,key=lambda d:math.dist(route.center(d),p)) for p in targets]
            p,yaw=pose(w,route,start)
            car=road_car('probe-'+str(index),'sedan','grand-tourer','#fff',p,yaw,index,
                         start,6.6,DEFAULT_AVATAR,100.,WIDE_CAR['collisionShape'])
            cars.append(car);segments.append((start,end,route.length))
        t.cars={c['id']:c for c in cars}
        for tick in range(600):
            now=100.+STEP*(tick+1);t.last=now;t.flow.begin_tick(w)
            for car in cars:
                t.flow.npc_step(w,car,STEP,static,now)
            if all((c['d']-a)%length>=(b-a)%length for c,(a,b,length) in zip(cars,segments)):
                break
        else:self.fail('NPC traffic failed to cross the corrected curve within 30 seconds')
        for c in cars:
            self.assertEqual(c['hp'],100)
            self.assertGreater(c['speed'],1.)
            self.assertIsNone(c['fireAt'])

if __name__=='__main__':
    unittest.main()
