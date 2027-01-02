"""Family identity, housing demand and furnished routines in a real FreeWorld."""
import math
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from free_world import FreeWorld, SPAWN, ray_box
from game_accounts import DEFAULT_AVATAR
from household_life import FIRST_BIRTH, GENERATION_INTERVAL, GROW_UP, ARRIVAL_INTERVAL
from test_house_routes import route_houses


class HouseholdTests(unittest.TestCase):
    def setUp(self):
        self.data = tempfile.TemporaryDirectory()
        self.addCleanup(self.data.cleanup)
        self.now = 100.
        self.hour = 10.

    def load(self, native=False):
        w = FreeWorld(self.data.name,lambda:self.now,wall=lambda:self.hour*150.,
                      native_buildings={'village':route_houses()} if native else None)
        self.addCleanup(w.stop_simulation)
        w.enter('observer',{'slot':1,'nickname':'observer','avatar':DEFAULT_AVATAR},deferred_snapshot=True)
        w.players['observer']['position'] = [-71.,.075,20.]
        w._simulating = w._simulation_active = True
        return w

    def advance(self, h, seconds):
        # The planner admits a single arrival, birth or move per 5s pass.
        for _ in range(seconds//5):
            self.now+=5.
            h.tick(self.now,5.)

    def handover(self, w, key='building-0-3'):
        g=w.growth
        p=g.plan(key)
        for tree in g.standing(p):
            w.village.damage_tree(tree,100)
        p.update(phase='done',roadCount=len(p['roads']))
        g.projects[key]=p
        g.install(key)
        g.save(p)
        g.refresh()
        w.revision+=1
        return w.village.structure.rows[key]

    def test_calendar_pauses_and_children_keep_identity_when_moving_out(self):
        w=self.load()
        h=w.households
        before=h.public
        self.assertEqual((before['residents'],before['households']),(7,4))
        w.players.clear()
        h.tick(90000.,90000.)
        self.assertEqual(h.state['seconds'],0)
        self.assertFalse(h.needs_home())
        w.players['observer']={'position':[-71.,.075,20.]}
        h.tick(90005.,FIRST_BIRTH)
        self.assertEqual(h.public['births'],1)
        self.assertEqual(before['children'],0)
        self.assertEqual(h.public['families'][0]['stages'],['Baby'])
        born=h.families['building-0-0']['children'][0]
        self.assertEqual(born['parents'],[-100,-108])
        self.assertNotIn(born['slot'],w.village.life.actors)
        self.assertTrue(h.needs_home())
        w.stop_simulation()
        self.now+=50000.
        w=self.load()
        h=w.households
        self.assertEqual(h.public['births'],1)
        self.assertEqual(h.state['seconds'],FIRST_BIRTH)
        h.tick(self.now,GROW_UP/2)
        self.assertEqual(h.public['families'][0]['stages'],['Kind'])
        h.tick(self.now,GROW_UP/4)
        self.assertEqual(h.public['families'][0]['stages'],['Jugendlich'])
        h.tick(self.now,GROW_UP/4)
        self.assertEqual(h.home(born['slot']),'building-0-0')
        self.assertNotIn(born['slot'],w.village.life.actors)
        home=self.handover(w)
        h.tick(self.now,5.)
        self.assertEqual(h.home(born['slot']),home['id'])
        self.assertEqual(h.occupancy('building-0-0'),2)
        self.assertEqual(h.occupancy(home['id']),1)
        self.assertEqual(h.families[home['id']]['adults'][0],born)
        self.assertEqual(h.actors[born['slot']]['nickname'],born['name']+' Brandt')
        self.assertEqual(w.window_snapshot()['population'],h.public)
        w.stop_simulation()
        w=self.load()
        h=w.households
        h.tick(self.now,5.)
        self.assertEqual(h.public['moves'],1)
        self.assertEqual(h.home(born['slot']),home['id'])
        self.assertEqual(sum(r['slot']==born['slot'] for r in w.village.snapshot()),1)

    def test_only_safe_finished_homes_support_the_next_generation(self):
        w=self.load()
        h=w.households
        home=self.handover(w)
        p=w.growth.projects[home['id']]
        p['phase']='garden'
        h.tick(100.,ARRIVAL_INTERVAL)
        self.assertFalse(h.actors)
        p['phase']='done'
        w.house_fires[home['id']]={}
        h.tick(105.,5.)
        self.assertFalse(h.actors)
        w.house_fires.clear()
        h.tick(110.,5.)
        self.assertEqual(len(h.actors),1)
        self.advance(h,120)
        self.assertEqual(len(h.actors),2)
        key='building-0-0'
        self.assertEqual(h.occupancy(key),3)
        w.house_fires[key]={}
        with patch.object(w.renovations,'extra_capacity',return_value=1):
            self.advance(h,1200)
            self.assertEqual(h.occupancy(key),3)
            w.house_fires.clear()
            h.tick(305.,5.)
            self.assertEqual(h.occupancy(key),4)
            self.assertEqual(h.public['families'][0]['capacity'],4)
        self.assertGreater(h.public['births'],3)
        self.assertEqual(h.partner(h.partner(-100)),-100)
        self.assertEqual(sum(len(f['members']) for f in h.public['families']),h.public['residents'])

    def test_neighbours_converse_in_turn_and_sleep_in_distinct_real_beds(self):
        w=self.load(native=True)
        h=w.households
        home=self.handover(w)
        h.tick(self.now,ARRIVAL_INTERVAL)
        self.advance(h,120)
        v=w.village
        self.assertEqual(len(h.actors),2)
        pair=set(h.actors)
        self.assertEqual({h.partner(s) for s in pair},pair)
        v.weather.update(rain=0.,snow=0.)
        v.event.next_at=math.inf
        w.growth.remaining=math.inf
        spoken=set()
        for _ in range(160):
            self.now+=.05
            v._step(self.now,.05,w.players,w.blocked,ray_box,w.solid_rows,w.body_box,SPAWN)
            talk=[s for s,n in h.actors.items() if n.get('dialogue')]
            self.assertLessEqual(len(talk),1)
            if talk:
                slot=talk[0]
                self.assertEqual(h.actors[slot]['socialPartner'],h.partner(slot))
                spoken.add(slot)
        self.assertEqual(spoken,pair)
        self.hour=23.75
        for _ in range(800):
            self.now+=.05
            v.life.begin_step()
            for n in h.actors.values():
                before=n['position'][:]
                n.update(moving=False,activity=None)
                v.life.step(n,self.now,.05,self.hour,w.players,0.)
                if not n.get('seat'):
                    # Stair treads lift the feet independently of the stride.
                    self.assertLess(math.dist(before[::2],n['position'][::2]),.19)
                    self.assertLess(abs(before[1]-n['position'][1]),.31)
            if all(n['activity']=='sleeping' for n in h.actors.values()):break
        self.assertTrue(all(n['activity']=='sleeping' for n in h.actors.values()))
        beds={n['seat']['id'] for n in h.actors.values()}
        self.assertEqual(len(beds),2)
        self.assertTrue(all(s.startswith(home['id']+':') for s in beds))
        self.assertTrue(all(n['position'][1]>2. for n in h.actors.values()))

    def test_actor_budget_does_not_limit_resident_register_or_remove_visible_people(self):
        w=self.load()
        h=w.households
        self.handover(w)
        self.handover(w,'building-1-3')
        with patch('household_life.MAX_NEIGHBOURS',1):
            h.tick(300.,ARRIVAL_INTERVAL)
            first=next(iter(h.actors))
            self.advance(h,1000)
            self.assertEqual(set(h.actors),{first})
            self.assertGreater(h.public['residents'],h.public['active'])
            self.assertEqual(h.occupancy('building-1-3'),3)
            w.players['observer']['position']=[82.,0.,17.]
            h.tick(905.,5.)
            self.assertIn(first,h.homes)
            self.assertNotIn(first,w.village.life.actors)
            self.assertEqual(len(h.actors),1)
            self.assertEqual(len(w.village.life.slots),8)

    def test_occupied_world_retries_a_busy_write_without_replaying_birth(self):
        w=self.load()
        h=w.households
        db=sqlite3.connect(w.path)
        try:
            db.execute('BEGIN IMMEDIATE')
            h.tick(self.now,FIRST_BIRTH)
            self.assertTrue(h.retry_save)
            self.assertEqual(h.public['births'],1)
        finally:
            db.close()
        h.tick(self.now,5.)
        self.assertFalse(h.retry_save)
        self.assertEqual(h.saved_at,FIRST_BIRTH+5.)
        self.assertEqual(h.public['births'],1)

    def test_succession_waits_for_privacy_and_an_end_to_active_interactions(self):
        w=self.load()
        h=w.households
        key=self.handover(w)['id']
        self.advance(h,3000)
        f=h.families[key]
        parents=[p['slot'] for p in f['adults']]
        heir=f['children'][0]
        self.assertEqual(heir['parents'],parents)
        self.assertNotIn(heir['slot'],h.actors)
        h.tick(self.now,GENERATION_INTERVAL)
        self.assertEqual(h.public['successions'],0)
        self.assertEqual(set(h.actors),set(parents))
        w.players['observer']['position']=[120.,0.,145.]
        h.actors[parents[0]]['medicalState']='waiting'
        self.advance(h,5)
        self.assertEqual(h.public['successions'],0)
        h.actors[parents[0]].pop('medicalState')
        self.advance(h,5)
        self.assertFalse(h.actors)
        self.assertEqual(h.public['successions'],1)
        self.assertEqual(f['adults'],[heir])
        self.assertEqual(h.partner(-100),-108)
        for s in parents:
            self.assertNotIn(s,h.homes)
            self.assertNotIn(s,w.village.life.journeys)
        w.stop_simulation()
        w=self.load()
        h=w.households
        self.advance(h,125)
        self.assertEqual(h.public['successions'],1)
        self.assertEqual(h.home(heir['slot']),key)
        self.assertIn(heir['slot'],h.actors)
        self.assertIn(h.partner(heir['slot']),h.actors)
        self.assertNotIn(h.partner(heir['slot']),parents)
        self.advance(h,555)
        self.assertIn(heir['slot'],h.families[key]['children'][0]['parents'])

    def test_sibling_waiting_for_a_home_is_not_mistaken_for_the_next_generation(self):
        w=self.load()
        h=w.households
        key=self.handover(w)['id']
        w.players['observer']['position']=[120.,0.,145.]
        with patch.object(w.renovations,'extra_capacity',return_value=1):
            self.advance(h,4500)
            f=h.families[key]
            heir,sibling=f['children']
            h.tick(self.now,GENERATION_INTERVAL)
            self.assertEqual(f['adults'],[heir])
            self.advance(h,2800)
            self.assertEqual(f['children'][0],sibling)
            child=f['children'][1]
            self.assertIn(heir['slot'],child['parents'])
            h.tick(self.now,GENERATION_INTERVAL)
            self.assertEqual(f['adults'],[child])
            self.assertEqual(f['children'],[sibling])
            self.assertEqual(h.public['successions'],2)
