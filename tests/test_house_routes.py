"""Replay the complete kit routes using the server's actual walking bounds."""
import math
import tempfile
import unittest

from free_world import FreeWorld
from house_routes import house_routes, nearby_doors
from test_house_furnishings import houses


def route_houses():
    """Use installed profiles, or simple flights with a 25 mm landing seam."""
    profiles=houses()
    for kit,entry,x,start,end in (('house-a',-2.2,-2.938,2.316,-.7),
                                  ('house-b',1.735,2.338,-1.505,1.505)):
        fit=profiles[kit]
        walk=fit['nativeWalk']
        if len(walk['steps'])>1:continue
        fit['entrance']['x']=entry
        rise=(walk['upper']-walk['base'])/14
        points=[start+(end-start)*i/13 for i in range(14)]
        walk['steps']=[[x-.37,min(a,b),x+.37,max(a,b),walk['base']+(i+1)*rise]
                       for i,(a,b) in enumerate(zip(points,points[1:]))]
        walk['axis']=1
        walk['triangles']=[]
        width,_,depth=fit['size']
        lo,hi=sorted((start,end+math.copysign(.025,end-start)))
        for l,b,r,t in ((-depth/2,-width/2,x-.46,width/2),
                        (x+.46,-width/2,depth/2,width/2),
                        (x-.46,-width/2,x+.46,lo),(x-.46,hi,x+.46,width/2)):
            walk['triangles'].extend([[[l,b],[r,b],[r,t]],[[l,b],[r,t],[l,t]]])
    return profiles


class HouseRouteTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.w=w=FreeWorld(tmp.name,lambda:100.,wall=lambda:0.,native_buildings={'village':route_houses()})
        self.addCleanup(w.stop_simulation)
        w._simulation_active=True
        w.traffic.cars.clear()
        w.village.npcs.clear()
        self.homes=[r for r in w.village.structure.rows.values() if r['kind']=='house']
        self.assertEqual(len(self.homes),4)

    def test_round_trips_with_closed_doors_and_shared_seat_checks(self):
        from village_maintenance import pedestrian_step
        w=self.w
        village=w.village
        actor=dict(slot=-501,hp=100,position=[0,0,0],yaw=0.)
        village.npcs.append(actor)
        now=100.
        for row in self.homes:
            paths=house_routes(village,row)
            self.assertIs(paths,house_routes(village,row))
            kinds=[village.structure.parts[key]['type'] for key in paths]
            self.assertIn('kitchen',kinds)
            self.assertIn('sofa',kinds)
            self.assertEqual(kinds.count('bed'),2 if row['modelKey']=='house-a' else 3)
            if row['modelKey']=='house-a':
                self.assertIn('chair',kinds)
                self.assertIn('dining',kinds)
            for key,route in paths.items():
                part=village.structure.parts[key]
                actor.update(position=route[0][:],navRetry=math.inf)
                for returning in (False,True):
                    # An occupied room can have closed again before departure.
                    village.set_door(row,False,now,{},w.solid_rows,w.body_box)
                    for door in row.get('roomDoors',{}):
                        village.set_room_door(door,False,now,{},w.solid_rows,w.body_box)
                    points=route[::-1] if returning else route
                    for goal in points[1:]:
                        for step in range(160):
                            pos=actor['position']
                            if math.dist(pos,goal)<=.035:break
                            dt=(.051,.077,.064)[step%3]
                            now+=dt
                            for door in nearby_doors(row,pos):
                                if door==row['id']:
                                    village.set_door(row,True,now,{},w.solid_rows,w.body_box)
                                else:
                                    village.set_room_door(door,True,now,{},w.solid_rows,w.body_box,automatic=True)
                            self.assertTrue(pedestrian_step(w,actor,goal,dt,now,1.35,avoid_npcs=True),
                                            (key,returning,pos,goal))
                        self.assertLessEqual(math.dist(actor['position'],goal),.035)
                    if not returning and part['type'] in ('sofa','bed','chair'):
                        start=actor['position'][:]
                        self.assertTrue(w.seat_resident(actor,part,now),key)
                        self.assertTrue(w.stand_resident(actor,now+1),key)
                        self.assertEqual(actor['position'],start)

    def test_last_tread_support_across_gap_in_both_directions(self):
        for row in self.homes:
            steps=next(p for p in self.w.village.structure.colliders[row['id']] if 'stairAxis' in p)
            b,s=steps['pieces'][-1]['bounds']
            up=1 if b[0]>steps['pieces'][0]['bounds'][0][0] else -1
            x=b[0]+(s[0] if up>0 else 0)
            z=b[2]+s[2]*.5
            top=b[1]+s[1]
            floor=row['fit']['nativeWalk']['upper']
            for start,finish,order in ((top,floor,range(-10,51)),(floor,top,range(50,-11,-1))):
                y=start
                for mm in order:
                    xx=x+up*mm*.001
                    h=self.w.village.walk_height(xx,z,y)
                    self.assertLessEqual(abs(h-y),.301,(row['id'],mm,y,h))
                    self.assertFalse(self.w.blocked([xx,h,z]))
                    y=h
                self.assertAlmostEqual(y,finish)
            self.assertLess(self.w.village.walk_height(x+.012*up,z,.12),top-.5)
