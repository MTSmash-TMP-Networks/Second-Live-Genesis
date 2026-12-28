"""Civilian life shares the authoritative day, identity and movement solver."""
import math
import tempfile
import unittest
from unittest.mock import patch

from free_world import FreeWorld, SPAWN, ray_box
from game_accounts import DEFAULT_AVATAR
from house_routines import HOME_ACTIVITIES, HOUSEHOLDS, daily_routine


class WorldLifeTests(unittest.TestCase):
    def make_world(self, hour=10.):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        clock = [100.]
        wall = [hour*150.]
        world = FreeWorld(tmp.name, clock=lambda:clock[0], wall=lambda:wall[0])
        self.addCleanup(world.stop_simulation)
        world.enter('observer', {'slot':1,'nickname':'observer','avatar':DEFAULT_AVATAR},
                    deferred_snapshot=True)
        world.players['observer']['position'] = [-65., .075, -27.]
        world._simulating = True
        world._simulation_active = True
        self.addCleanup(setattr,world,'_simulation_active',False)
        return world, clock, wall

    def advance(self, world, clock, seconds):
        v = world.village
        moved = set()
        for _ in range(round(seconds/.05)):
            before = {n['slot']:n['position'][:] for n in v.npcs if v.life.manages(n)}
            clock[0] += .05
            v.tick(clock[0], world.players, world.blocked, ray_box, world.solid_rows, world.body_box, SPAWN)
            for n in v.npcs:
                if n['slot'] not in before:continue
                dist = math.dist(before[n['slot']],n['position'])
                # Ordinary movement is capped; no distant routine teleport.
                self.assertLess(dist,.19)
                if dist>.01:moved.add(n['slot'])
        return moved

    def test_calendar_and_individual_offsets(self):
        for hour,label in ((0,'sleep'),(6.5,'breakfast'),(8,'work'),(12,'lunch'),
                           (15,'work'),(17,'shopping'),(19,'leisure'),(20,'dinner'),
                           (21,'evening'),(23,'sleep')):
            self.assertEqual(daily_routine(hour,0)[0],label)
        self.assertEqual(daily_routine(23,0),daily_routine(24,0))
        self.assertNotEqual(daily_routine(7.6,0),daily_routine(7.6,1))
        self.assertEqual(daily_routine(19,0,.7)[0],'evening')
        self.assertEqual(daily_routine(8,0,.9)[0],'work')
        self.assertEqual(daily_routine(15,0)[2],1)

    def test_nearby_civilians_commute_and_return_after_clock_change(self):
        w,clock,wall = self.make_world()
        v=w.village
        actors = v.life.actors
        self.assertEqual(set(actors),set(HOUSEHOLDS))
        homes_before={slot:n['home'][:] for slot,n in actors.items()}
        self.assertTrue(all(not v.life.manages(n) for n in v.npcs if n.get('staffRole')))
        moved=self.advance(w,clock,45)
        self.assertGreaterEqual(len(moved),6)
        self.assertEqual({n['dailyRoutine'] for n in actors.values()},{'work'})
        self.assertGreaterEqual(sum(n.get('activity') in ('browse','cafe','visit') for n in actors.values()),4)
        # Shared hotel sleep offset is also the civilian time source; a clock
        # jump replaces intentions rather than teleporting sleeping actors.
        w.day.offset=13.7*150.
        before={slot:n['position'][:] for slot,n in actors.items()}
        moved=self.advance(w,clock,55)
        self.assertGreaterEqual(len(moved),5)
        self.assertEqual({n['dailyRoutine'] for n in actors.values()},{'sleep'})
        self.assertTrue(all(n['home']==homes_before[slot] for slot,n in actors.items()))
        self.assertGreaterEqual(sum(math.dist(before[slot],n['position'])>3 for slot,n in actors.items()),5)
        self.assertEqual(set(actors)|set(w.public_life.visitors),{n['slot'] for n in v.snapshot() if 'dailyRoutine' in n})

    def test_offscreen_decisions_no_walking_or_pathfinding(self):
        w,clock,wall=self.make_world()
        v=w.village
        players={'far':{'position':[130.,0.,130.]}}
        before={slot:n['position'][:] for slot,n in v.life.actors.items()}
        with patch('house_routines.daily_walk') as walk, patch('house_routines.daily_routine', wraps=daily_routine) as decide:
            for i in range(120):
                t=clock[0]+i*.05
                v.life.begin_step()
                for n in v.life.actors.values():
                    v.life.step(n,t,.05,10 if i<60 else 23.8,players,0.)
            walk.assert_not_called()
            self.assertLessEqual(decide.call_count,7*9)
        self.assertEqual(before,{slot:n['position'] for slot,n in v.life.actors.items()})
        self.assertTrue(all(n['dailyRoutine']=='sleep' for n in v.life.actors.values()))

    def test_work_rounds_continue_past_arrival_without_blocking_parked_cars(self):
        w,clock,_ = self.make_world()
        v = w.village
        v.event.next_at = math.inf
        actors = v.life.actors
        # Sample after the initial walk from each spawn has already ended.
        self.advance(w,clock,42.)
        samples = {slot:[] for slot in actors}
        actions = {slot:set() for slot in actors}
        for _ in range(60):
            self.advance(w,clock,1.)
            for slot,n in actors.items():
                samples[slot].append(n['position'][:])
                if n.get('activity'):actions[slot].add(n['activity'])
        for slot,points in samples.items():
            outside = HOUSEHOLDS[slot][2]=='frontage'
            span = max(math.dist(a,b) for a in points for b in points)
            self.assertGreater(span,9. if outside else 6.,slot)
            self.assertTrue(actions[slot] & {'browse','cafe'},slot)
            if outside:self.assertIn('visit',actions[slot],slot)
            for point in v.life.workposts[slot]:
                for bay in w.residential_parking:
                    p,s = bay['bounds']
                    self.assertFalse(all(p[i]-.3<point[i]<p[i]+s[i]+.3 for i in (0,2)),(slot,point))

    def test_still_visible_across_the_main_road_with_staggered_walking(self):
        w,clock,_ = self.make_world()
        life = w.village.life
        w.players['observer']['position'] = [15.,0.,-27.]
        with patch.object(life,'follow',wraps=life.follow) as follow:
            movers = self.advance(w,clock,5.)
        self.assertEqual(movers,set(HOUSEHOLDS))
        self.assertLess(follow.call_count,100*len(movers)*.65)

    def test_walk_away_from_a_blocked_work_stop(self):
        w,clock,_ = self.make_world()
        life=w.village.life
        n=life.actors[-102]
        j=life.journeys[n['slot']]
        # Occupy a stop without trapping the pedestrian against a wall.
        goal,other=life.workposts[n['slot']]
        w.players['observer']['position']=list(goal)
        n['position']=[goal[0],goal[1],goal[2]-1.]
        self.advance(w,clock,10.)
        self.assertEqual(j.index,1)
        self.assertLess(math.dist(n['position'],other),math.dist(goal,other)-4.)

    def test_shared_homes_without_native_furniture_have_distinct_destinations(self):
        w,clock,_=self.make_world(23.8)
        self.advance(w,clock,55.)
        for slot,j in w.village.life.journeys.items():
            n=w.village.life.actors[slot]
            self.assertEqual(n['activity'],'visit',slot)
            self.assertLess(math.dist(n['position'],j.route[j.hold]),.25,slot)

    def test_route_budget_is_shared_and_fair(self):
        w,_,_=self.make_world()
        life=w.village.life
        visits=[]
        for _ in life.slots:
            life.begin_step()
            budgets={slot:life.nav_budget(n) for slot,n in life.actors.items()}
            self.assertEqual(sum(budgets.values()),8)
            visits.extend(slot for slot,b in budgets.items() if b)
        self.assertEqual(set(visits),set(life.slots))

    def test_shop_capacity_damage_and_medical_return(self):
        w,clock,_=self.make_world()
        life=w.village.life
        n=life.actors[-100];j=life.journeys[-100]
        kind=('shopping',0,0)
        j.agenda=kind
        life.start(n,j,kind,clock[0])
        self.assertTrue(j.indoor)
        self.assertTrue(life.shop_busy('building-0-1',-102))
        other=life.actors[-102];other_j=life.journeys[-102]
        life.start(other,other_j,kind,clock[0])
        self.assertFalse(other_j.route)
        # A deceased/medical actor never owns an indoor reservation.
        n['medicalState']='returning'
        self.assertFalse(life.shop_busy('building-0-1',-102))
        n.pop('medicalState')
        pos=n['position'][:]
        life.pause(n,clock[0])
        self.assertEqual(n['position'],pos)
        self.assertFalse(j.outbound)
        n['life']+=1
        life.decision(n,j,clock[0]+3,23.8,0)
        self.assertFalse(j.route)
        w.house_fires['building-0-1']={}
        life.start(other,other_j,kind,clock[0]+3)
        self.assertFalse(other_j.route)

    def test_all_shoppers_clear_the_entrance_and_move_on(self):
        w,clock,wall=self.make_world(17.65)
        v=w.village
        v.weather.update(rain=0.,snow=0.)
        v.event.next_at=math.inf
        # All seven residents need the two single-customer businesses.
        # Neither an earlier buyer nor the queue should block their exit.
        self.assertEqual(self.advance(w,clock,150),set(HOUSEHOLDS))
        for slot,j in v.life.journeys.items():
            self.assertEqual(j.done,('shopping',0,0),slot)
            self.assertFalse(j.route)
            self.assertIsNone(j.waiting)
        self.assertEqual(self.advance(w,clock,25),set(HOUSEHOLDS))
        # Change intentions during the return leg of a stroll.
        n=v.life.actors[-100];j=v.life.journeys[-100]
        j.index=1
        wall[0]+=24*150.
        v.life.step(n,clock[0]+2,.05,wall[0]/150.,w.players,0.)
        self.assertEqual(j.agenda,('shopping',1,0))
        self.assertEqual(j.index,0)
        self.assertTrue(j.indoor)

    def test_friends_greet_listen_then_rest_on_the_benches(self):
        w,clock,_=self.make_world(19.15)
        v=w.village
        v.event.next_at=math.inf
        v.weather.update(rain=0.,snow=0.)
        w.players['observer']['position']=[-69.57,.075,-5.]
        friends=[v.life.actors[k] for k in (-102,-104)]
        gestures=set();speakers=set();rested=set()
        for _ in range(1500):
            clock[0]+=.05
            v.tick(clock[0],w.players,w.blocked,ray_box,w.solid_rows,w.body_box,SPAWN)
            for n,mate in (friends,friends[::-1]):
                if n.get('socialPartner')==mate['slot']:
                    if n['activity']=='wave':gestures.add(n['slot'])
                    if n.get('dialogue'):
                        self.assertFalse(mate.get('dialogue'))
                        self.assertEqual(mate['activity'],'visit')
                        speakers.add(n['slot'])
                if n.get('seat') and n['activity']=='rest':
                    self.assertFalse(n['moving'])
                    rested.add(n['slot'])
        for actors in (gestures,speakers,rested):
            self.assertEqual(actors,{-102,-104})

    def test_shared_homes_with_commuter_cars_use_all_sofas_and_bedrooms(self):
        from test_house_routes import route_houses
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        clock=[100.];wall=[21.7*150.]
        w=FreeWorld(tmp.name,clock=lambda:clock[0],wall=lambda:wall[0],
                    native_buildings={'village':route_houses()})
        self.addCleanup(w.stop_simulation)
        w.enter('observer',{'slot':1,'nickname':'observer','avatar':DEFAULT_AVATAR},deferred_snapshot=True)
        w.players['observer']['position']=[-65.,.075,-27.]
        w._simulating=True;w._simulation_active=True
        self.addCleanup(setattr,w,'_simulation_active',False)
        v=w.village
        v.event.next_at=math.inf
        v.weather.update(rain=0.,snow=0.)
        self.assertEqual(len(w.city_life.trips),2)
        for hour,activity,kind in ((21.7,'watchingTV','sit'),(23.5,'sleeping','lie')):
            wall[0]=hour*150.
            for _ in range(850):
                clock[0]+=.05
                v.tick(clock[0],w.players,w.blocked,ray_box,w.solid_rows,w.body_box,SPAWN)
            seats=set()
            for n in v.life.actors.values():
                self.assertEqual(n['activity'],activity,n['slot'])
                self.assertEqual(n['seat']['kind'],kind)
                seats.add((n['seat']['id'],n['seat']['slot']))
            self.assertEqual(len(seats),7)
        # A shared wake-up must not send both residents through the
        # narrow kitchen in opposite directions or block the front door.
        wall[0]=31.25*150.
        ate=set()
        for i in range(2100):
            clock[0]+=.05
            v.tick(clock[0],w.players,w.blocked,ray_box,w.solid_rows,w.body_box,SPAWN)
            if not i%5:w.furniture_snapshot(clock[0])
            ate.update(k for k,n in v.life.actors.items() if n['activity']=='eating')
        self.assertEqual(ate,set(HOUSEHOLDS))
        self.assertTrue(all(n.get('nextMeal') for n in v.life.actors.values()))
        self.assertTrue(all(not n.get('seat') and not n.get('homeRoutine') for n in v.life.actors.values()))


if __name__=='__main__':unittest.main()
