"""Playable interactions use real house layouts, including the upper floor."""
import math
import tempfile
import unittest
from unittest.mock import patch

from free_traffic import SolidIndex
from free_world import FreeWorld, HOUSE_ACTIVITIES, chair_pose, prism_ray
from game_accounts import DEFAULT_AVATAR
from test_house_furnishings import houses
from world_capture import CaptureError


def aim(eye,part):
    b,s=part['bounds']
    delta=[a+w*.5-v for a,w,v in zip(b,s,eye)]
    return [v/math.hypot(*delta) for v in delta]


class HouseActions(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now=100.
        self.w=w=FreeWorld(tmp.name,lambda:self.now,wall=lambda:0.,native_buildings={'village':houses()})
        self.addCleanup(w.stop_simulation)
        w._simulation_active=True
        w.enter('p',dict(slot=0,nickname='A',avatar=DEFAULT_AVATAR))
        self.actor=w.players['p']
        w.traffic.cars.clear()
        w.village.npcs.clear()
        self.homes=[[p for p in parts if p.get('theme')=='home']
                    for parts in w.village.structure.by_building.values()
                    if any(p.get('theme')=='home' for p in parts)]
        self.assertEqual(len(self.homes),4)

    def approach(self,part):
        b,s=part['bounds']
        solids=self.w.collision_solids()
        for radius in (.8,1.2,1.6,1.9):
            for i in range(16):
                x=b[0]+s[0]*.5+radius*math.cos(i*math.pi/8)
                z=b[2]+s[2]*.5+radius*math.sin(i*math.pi/8)
                y=b[1]
                if abs(self.w.village.walk_height(x,z,y)-y)>.005:continue
                if not self.w.seat_space_clear(self.actor,[x,y,z],solids=solids):continue
                eye=[x,y+1.65,z]
                ray=aim(eye,part)
                distance=prism_ray(eye,ray,part,2.5)
                if math.isfinite(distance) and not any(o.get('id')!=part['id'] and
                        prism_ray(eye,ray,o,distance)<distance-.01 for o in solids):
                    self.actor.update(position=[x,y,z],seat=None)
                    return dict(id=part['id'],direction=ray)
        self.fail(('No clear approach',part['id'],part['type']))

    def use(self,part):
        self.now+=.25
        return self.w.use_house_item(self.actor,self.approach(part),self.now)

    def test_household_switches_activities_and_expiry(self):
        kinds=set()
        for home in self.homes:
            for part in home:
                kind=part['type']
                if kind not in ('coffee','bookcase','basin','plant','dresser','desk','media','lamp'):continue
                kinds.add(kind)
                self.use(part)
                self.assertEqual(self.w.furniture_snapshot(self.now),[dict(id=part['id'],type=kind,age=0.)])
                self.use(part)
                self.assertFalse(self.w.house_actions)
                if kind in HOUSE_ACTIVITIES:
                    self.use(part)
                    self.now+=HOUSE_ACTIVITIES[kind][0]
                    self.assertFalse(self.w.furniture_snapshot(self.now))
        self.assertTrue({'coffee','bookcase','basin','plant','dresser','desk','media'}<=kinds)

    def test_server_controls_range_visibility_life_and_shared_state(self):
        tv=next(p for p in self.homes[0] if p['type']=='media')
        data=dict(self.approach(tv),action='furniture',lease=self.actor['lease'],life=1)
        w=self.w
        with self.assertRaises(CaptureError):w.request('p',dict(data,life=0))
        with self.assertRaises(CaptureError):w.request('p',dict(data,direction=[0,0,0]))
        x,y,z=self.actor['position']
        for pos in ([x+10,y,z],[x,y-2.75,z]):
            self.actor['position']=pos
            eye=[pos[0],pos[1]+1.65,pos[2]]
            with self.assertRaises(CaptureError):w.request('p',dict(data,direction=aim(eye,tv)))
        self.actor['position']=[x,y,z]
        dx,_,dz=data['direction']
        wall=SolidIndex([{'id':'wall','bounds':[[x+dx*.2-.08,y,z+dz*.2-.08],[.16,2.,.16]]}])
        with patch.object(w,'collision_solids',return_value=wall):
            with self.assertRaises(CaptureError):w.request('p',data)
        self.assertFalse(w.house_actions)
        snapshot=w.request('p',data)
        self.assertEqual(snapshot['houseActions'][0]['type'],'media')
        self.assertEqual(snapshot['houseActions'],w.window_snapshot()['houseActions'])
        with self.assertRaises(CaptureError):w.request('p',data)
        tv['hp']=0
        self.now+=1
        self.assertFalse(w.furniture_snapshot(self.now))
        with self.assertRaises(CaptureError):w.request('p',data)

    def test_sofas_and_desk_chairs_face_usable_devices(self):
        used=0
        for home in self.homes:
            for part in home:
                if part['type'] not in ('sofa','chair'):continue
                for slot in range(chair_pose(part)['capacity']):
                    seat=chair_pose(part,slot)
                    x,y,z=seat['position']
                    if part['type']=='chair' and y<1.:continue
                    kind='media' if part['type']=='sofa' else 'desk'
                    eye=[x,y+seat['eye'],z]
                    device=min((p for p in home if p['type']==kind),key=lambda p:math.dist(p['bounds'][0],eye))
                    direction=aim(eye,device)
                    self.assertGreater(-math.sin(seat['yaw'])*direction[0],0.)
                    self.actor.update(position=seat['position'],seat=seat)
                    self.now+=1.
                    self.w.use_house_item(self.actor,dict(id=device['id'],direction=direction),self.now)
                    used+=1
        self.assertEqual(used,14)

    def test_coffee_reachable_over_cushions_but_not_through_other_objects(self):
        for home in self.homes:
            table=next(p for p in home if p['type']=='coffee')
            sofa=next(p for p in home if p['type']=='sofa')
            for slot in (0,1):
                seat=chair_pose(sofa,slot)
                x,y,z=seat['position']
                eye=[x,y+seat['eye'],z]
                data=dict(id=table['id'],direction=aim(eye,table))
                self.actor.update(position=seat['position'],seat=seat)
                self.now+=1
                dx,_,dz=data['direction']
                wall=SolidIndex([sofa,{'id':'wall','bounds':[[x+dx*.5-.08,y,z+dz*.5-.08],[.16,2.,.16]]}])
                with patch.object(self.w,'collision_solids',return_value=wall):
                    with self.assertRaises(CaptureError):self.w.use_house_item(self.actor,data,self.now)
                self.w.use_house_item(self.actor,data,self.now)
                self.assertEqual(table['id'] in self.w.house_actions,slot==0)

    def test_one_meal_per_house_with_and_without_table(self):
        for home in self.homes:
            kitchen=next(p for p in home if p['type']=='kitchen')
            place=next((p for p in home if p['type']=='dining'),kitchen)
            self.actor.update(hp=85,nextMeal=0)
            self.use(kitchen)
            self.assertIn('gleich fertig',self.use(place))
            self.assertEqual(self.actor['hp'],85)
            self.now+=5
            ready=self.w.furniture_snapshot(self.now)
            self.assertEqual([p['id'] for p in ready],[place['id']])
            if place is kitchen:self.assertTrue(ready[0]['ready'])
            self.assertIn('+10 HP',self.use(place))
            if place is kitchen:
                self.assertFalse(self.w.house_actions)
                self.use(kitchen)
            else:
                self.assertEqual(self.w.furniture_snapshot(self.now)[0]['portions'],1)
            self.now+=6.
            with self.assertRaises(CaptureError):self.use(place)
            self.assertEqual(self.actor['hp'],95)
            self.now+=61.
            self.assertFalse(self.w.furniture_snapshot(self.now))
            self.use(kitchen)
            self.now+=5
            self.use(place)
            self.assertEqual(self.actor['hp'],100)
            self.now+=46.
            self.assertFalse(self.w.furniture_snapshot(self.now))

    def test_two_diners_receive_one_serving_each(self):
        for home in self.homes:
            table=next((p for p in home if p['type']=='dining'),None)
            if not table:continue
            kitchen=next(p for p in home if p['type']=='kitchen')
            self.use(kitchen)
            self.now+=5
            for index,chair in enumerate(p for p in home if p['type']=='chair' and p['bounds'][0][1]<1.):
                seat=chair_pose(chair)
                x,y,z=seat['position']
                visitor=dict(seat=seat,position=seat['position'],hp=50,edit_at=0.)
                data=dict(id=table['id'],direction=aim([x,y+seat['eye'],z],table),health=100)
                self.assertEqual(self.w.furniture_snapshot(self.now)[0]['portions'],2-index)
                self.w.use_house_item(visitor,data,self.now)
                self.assertEqual(visitor['hp'],60)
                with self.assertRaises(CaptureError):self.w.use_house_item(visitor,data,self.now+.2)
                self.assertEqual(visitor['hp'],60)
            self.assertFalse(self.w.house_actions)

    def test_reclining_hit_volume_follows_each_pillow(self):
        for home in self.homes:
            for bed in (p for p in home if p['type']=='bed'):
                seat=chair_pose(bed)
                x,y,z=seat['position']
                self.actor.update(position=seat['position'],seat=seat)
                part={'bounds':self.w.player_hit_box(self.actor)}
                self.assertFalse(math.isfinite(prism_ray([x,y+1.4,z-1],[0,0,1],part,2)))
                self.assertTrue(math.isfinite(prism_ray([x-math.sin(seat['yaw']),y+.8,z-1],[0,0,1],part,2)))
