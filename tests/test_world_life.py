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


if __name__=='__main__':unittest.main()
