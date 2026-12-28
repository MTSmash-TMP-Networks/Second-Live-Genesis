"""Public parks, shared seats, leisure cycles and unchanged vehicle routes."""
import math
import tempfile
import unittest

from free_world import FreeWorld, SPAWN, ray_box
from free_traffic import car_bounds
from game_accounts import DEFAULT_AVATAR
from house_routines import daily_routine
from park_life import FRIENDS, intersects


class ParkLifeTests(unittest.TestCase):
    def make_world(self, hours=19.15):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        clock=[100.]; wall=[hours*150.]
        w=FreeWorld(tmp.name,clock=lambda:clock[0],wall=lambda:wall[0])
        self.addCleanup(w.stop_simulation)
        w.enter('observer',{'slot':1,'nickname':'observer','avatar':DEFAULT_AVATAR},deferred_snapshot=True)
        w.players['observer']['position']=[-69.57,.075,-5.]
        w._simulating=True;w._simulation_active=True
        self.addCleanup(setattr,w,'_simulation_active',False)
        w.village.event.next_at=math.inf
        w.village.weather.update(rain=0.,snow=0.)
        return w,clock,wall

    def test_sites_clear_and_snapshot_contains_exact_parts(self):
        w,_,_=self.make_world()
        parks={k:r for k,r in w.park_life.parks.items() if k in ('park-west','park-east')}
        self.assertEqual(set(parks),{'park-west','park-east'})
        self.assertEqual(len(w.city_life.trips),2)
        self.assertEqual(sum(p.startswith(('park-west:','park-east:')) for p in w.village.park_parts),10)
        self.assertEqual(sum(p in ('lamp:park:park-west','lamp:park:park-east') for p in w.street_furniture),2)
        solids=w.collision_solids()
        packet=w.scene_packet()
        for row in parks.values():
            self.assertIs(w.village.rows[row['id']],row)
            self.assertFalse(any(intersects(row['bounds'],b['bounds']) for b in w.village.structure.rows.values()))
            self.assertTrue(w.park_life.reserved(*row['bounds']))
            # The lawn itself does not become an invisible rectangular wall.
            self.assertFalse(w.blocked([row['aisle'],0.,row['center']]))
            for part in row['colliders']:
                self.assertIn(part,solids)
                self.assertIn(part['id'],{p['id'] for p in packet['buildings']})
                b,s=part['bounds']
                self.assertTrue(w.blocked([b[0]+s[0]/2,0.,b[2]+s[2]/2]))
                for trip in w.city_life.trips.values():
                    for bay in (trip['home'],trip['work']):
                        for access in (bay['in'],bay['out']):
                            self.assertFalse(any(intersects(part['bounds'],car_bounds(p,yaw,trip['car'])) for p,yaw in access.points))
        self.assertTrue(all('park' not in n['id'] for n in w.village.structure.rows.values()))

    def test_two_players_share_bench_and_can_stand(self):
        w,clock,_=self.make_world()
        row=w.park_life.parks['park-west'];part=row['colliders'][0]
        w.enter('second',{'slot':2,'nickname':'second','avatar':DEFAULT_AVATAR},deferred_snapshot=True)
        for i,key in enumerate(('observer','second')):
            n=w.players[key];n['position']=[row['aisle'],0.,row['center']-1.5+(i*2-1)*.52]
            self.assertEqual(w.sit(n,{'id':part['id']},clock[0]),'Hinsetzen')
        a,b=[w.players[k] for k in ('observer','second')]
        self.assertNotEqual(a['seat']['slot'],b['seat']['slot'])
        w.release_invalid_seats(clock[0])
        self.assertTrue(a['seat'] and b['seat'])
        for n in (a,b):
            self.assertEqual(w.stand(n,clock[0]+1),'Aufgestanden')
            self.assertFalse(w.blocked(n['position']))

    def test_actual_visits_meeting_and_clean_return_while_traffic_moves(self):
        w,clock,_=self.make_world();v=w.village;t=w.traffic
        actors=v.life.actors
        w.enter('east',{'slot':2,'nickname':'east','avatar':DEFAULT_AVATAR},deferred_snapshot=True)
        w.players['east']['position']=[-52.,0.,-16.5]
        sat=set();talk=set();distance={k:0. for k in t.cars}
        for _ in range(2700):
            before={k:c['position'][:] for k,c in t.cars.items()}
            clock[0]+=.05
            v.tick(clock[0],w.players,w.blocked,ray_box,w.solid_rows,w.body_box,SPAWN)
            t.tick(w,clock[0]);t.separate_pedestrians(w)
            for k,c in t.cars.items():
                distance[k]+=math.dist(before[k],c['position'])
            for slot,npc in actors.items():
                j=v.life.journeys[slot]
                if j.park and npc.get('seat'):sat.add(slot)
                if j.park and npc.get('socialPartner')==FRIENDS.get(slot) and slot in FRIENDS:
                    talk.add(slot)
        self.assertEqual(sat,set(FRIENDS))
        self.assertTrue({-102,-104}.issubset(talk))
        self.assertTrue(all(not v.life.journeys[slot].route and not actors[slot].get('seat') for slot in FRIENDS))
        self.assertGreaterEqual(sum(d>10. for d in distance.values()),8)

    def test_weather_changes_cancel_park_rest_and_cafe_is_open_only(self):
        w,clock,wall=self.make_world()
        v=w.village;n=v.life.actors[-102];j=v.life.journeys[-102]
        j.life=n['life'];j.agenda=('leisure',0,0)
        v.life.start(n,j,j.agenda,clock[0]);self.assertTrue(j.park)
        j.index=3;n['position']=list(j.route[3])
        v.life.walk(n,j,clock[0],.05);self.assertTrue(n['seat'])
        v.life.step(n,clock[0]+2,.05,19.15,w.players,.8)
        self.assertFalse(n.get('seat'))
        self.assertFalse(j.outbound)
        self.assertEqual(n['dailyRoutine'],'evening')
        cafe=v.life.actors[-103];cj=v.life.journeys[-103]
        self.assertEqual(v.life.decision(cafe,cj,clock[0],19.15,.8)[0],'cafe')
        v.life.start(cafe,cj,cj.agenda,clock[0])
        self.assertEqual(cj.building,'building-1-1')
        self.assertTrue(cj.indoor and cj.route)
        self.assertEqual(daily_routine(19,0,.8)[0],'evening')
        old=('leisure',0,0)
        self.assertEqual(w.park_life.cafe_agenda(-103,old,old,22.,.8),old)

    def test_rainy_cafe_visit_completes(self):
        w,clock,_=self.make_world()
        v=w.village;t=w.traffic;n=v.life.actors[-103]
        v.weather.update(rain=.72,snow=0.)
        coffee=False
        for _ in range(1200):
            clock[0]+=.05
            v.tick(clock[0],w.players,w.blocked,ray_box,w.solid_rows,w.body_box,SPAWN)
            t.tick(w,clock[0])
            coffee|=n.get('activity')=='cafe'
        self.assertTrue(coffee)
        self.assertEqual(v.life.journeys[-103].done,('cafe',0,0))
        self.assertFalse(n.get('seat'))

    def test_existing_build_preserved_and_lamp_damage_persists(self):
        w,_,_=self.make_world()
        row=w.park_life.parks['park-west']
        # Existing saves can have player blocks on a planned patch.
        # Run the same planner with an existing user block; never delete it.
        from park_life import ParkLife
        from free_world import L
        w.village.rows.pop('park-west');w.village.rows.pop('park-east')
        for k in list(w.street_furniture):
            if k.startswith('lamp:park:'):w.street_furniture.pop(k)
        b,_=row['bounds']
        cell=[round((b[0]+1)/L['grid']),0,round((b[2]+1)/L['grid'])]
        existing={'id':'existing-player-block','cell':cell,'dims':[2,2,2],'hp':100}
        w.blocks[existing['id']]=existing
        self.assertTrue(w.park_life.reserved(*row['bounds']))
        new=ParkLife(w)
        self.assertIs(w.blocks[existing['id']],existing)
        self.assertNotEqual(new.parks.get('park-west',{}).get('bounds'),row['bounds'])
        key='lamp:park:park-east'
        self.assertIn(key,w.street_furniture)
        w.damage_street_furniture(key,100)
        self.assertEqual(w.street_furniture[key]['hp'],0)
        for k in new.parks:w.village.rows.pop(k)
        for k in list(w.street_furniture):
            if k.startswith('lamp:park:'):w.street_furniture.pop(k)
        self.assertIn('park-east',ParkLife(w).parks)
        self.assertEqual(w.street_furniture[key]['hp'],0)


if __name__=='__main__':unittest.main()
