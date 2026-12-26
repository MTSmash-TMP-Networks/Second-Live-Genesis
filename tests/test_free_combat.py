"""Gameplay rules for the two unarmed attacks and new Free World equipment."""
import math
import tempfile
import unittest

import free_combat
from free_world import FreeWorld, CaptureError, ray_box
from game_accounts import DEFAULT_AVATAR
from village_structure import prism_ray


class FreeCombatTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now=100.
        self.world=w=FreeWorld(tmp.name,lambda:self.now,wall=lambda:200.)
        self.addCleanup(w.stop_simulation)
        w._simulation_active=True
        for slot,name in enumerate(('a','b')):
            w.enter(name,{'slot':slot,'nickname':name,'avatar':DEFAULT_AVATAR})
        self.actor,self.other=w.players.values()
        self.actor.update(shield=0.,position=[0.,0.,0.])
        self.other.update(shield=0.,position=[-10.,0.,0.])
        self.npc,self.extra=w.village.npcs[:2]
        w.village.npcs=[self.npc]
        self.npc.update(position=[1.25,0.,0.],home=[1.25,0.,0.],yaw=0.)

    def fire(self,weapon,direction=(1.,0.,0.),**extra):
        r=self.actor
        data=dict(action='pulse',lease=r['lease'],life=r['life'],position=r['position'][:],
                  yaw=-math.pi/2,syncMove=True,weapon=weapon,direction=list(direction),fast=True)
        return self.world.request('a',{**data,**extra})['shot']

    def wall(self,x):
        self.world.build('a',self.actor,{'cell':[int(x*2),0,-2],'dims':[1,4,4]},self.now)
        return next(iter(self.world.blocks.values()))

    def test_punch_kick_relay_cooldown_and_counterattack(self):
        w=self.world
        shot=self.fire('punch',damage=1000,slot=self.other['slot'])
        self.assertEqual(shot['melee'],'punch')
        self.assertIsNone(self.actor['weapon'])
        self.assertEqual(self.npc['hp'],84)
        self.assertEqual(shot['npcHit']['wounds'][0]['kind'],'bruise')
        peer=w.peer_snapshot('b')[0]
        self.assertEqual((peer['melee'],peer['meleeSeq'],peer['meleeAge']),('punch',1,0.))
        self.assertEqual(w.peer_snapshot('b',compact=True)[0]['melee'],'punch')
        self.assertEqual(w.compact_shot_events(self.other,0,self.now)['shotEvents'][0]['shot']['melee'],'punch')
        with self.assertRaises(CaptureError) as err:
            self.fire('kick')
        self.assertEqual(err.exception.status,429)
        self.assertEqual(w.shot_sequence,1)
        for i in range(26):
            self.now+=.05
            w.tick_village(self.now)
        self.assertNotIn('melee',w.peer_snapshot('b')[0])
        self.assertIsNone(self.npc['weapon'])
        self.assertEqual(self.npc['shot_seq'],0)
        self.assertEqual(w.village.snapshot()[0]['melee'],'punch')
        self.assertEqual(self.actor['wounds'][-1]['kind'],'bruise')
        self.assertEqual(self.fire('kick')['npcHit']['hp'],57)
        self.assertEqual(self.npc['injured_legs'],[])

    def test_wall_rider_range_and_shield(self):
        self.npc['position']=[1.8,0.,0.]
        wall=self.wall(.5)
        self.assertEqual(self.fire('kick')['target'],'world')
        self.assertEqual(wall['hp'],100)
        self.assertEqual(self.npc['hp'],100)
        self.actor['vehicle']='car-1'
        with self.assertRaises(CaptureError):
            self.fire('punch')
        self.actor.update(vehicle=None,weapon='pistol')
        with self.assertRaises(CaptureError):
            self.fire('punch',syncMove=False)
        self.now+=1.
        self.other.update(position=[-1.1,0.,0.],shield=self.now+1.)
        self.assertNotIn('playerHit',self.fire('kick',(-1.,0.,0.)))
        self.now+=1.
        self.other.update(position=[-2.6,0.,0.])
        self.assertNotIn('playerHit',self.fire('punch',(-1.,0.,0.),reach=500))
        self.other.update(position=[-1.,0.,0.])
        self.now+=1.
        self.assertEqual(self.fire('kick',(-1.,0.,0.))['playerHit']['hp'],73)
        self.assertEqual(self.other['wounds'][0]['weapon'],'kick')
        self.assertEqual(self.actor['score'],0)

    def test_spread_batches_reactions_and_cannot_bypass_reload(self):
        self.npc['position']=[2.,0.,0.]
        shot=self.fire('shotgun',pellets=[{}]*100)
        self.assertEqual(len(shot['pellets']),7)
        self.assertTrue(all(math.isclose(math.hypot(*p['direction']),1.) for p in shot['pellets']))
        self.assertEqual(self.npc['hit_seq'],1)
        self.assertEqual(len(self.npc['wounds']),1)
        self.assertEqual(self.npc['hp'],2)
        self.assertEqual(len(shot['victims']),1)
        self.assertEqual(self.world.shot_events[-1]['shot']['pellets'],shot['pellets'])
        with self.assertRaises(CaptureError):
            self.fire('shotgun')
        for _ in range(5):
            self.now+=.72
            self.fire('shotgun')
        self.assertEqual(self.actor['score'],1)
        self.now+=.72
        with self.assertRaises(CaptureError):
            self.fire('shotgun',ammo=6)
        self.now+=1.28
        self.fire('shotgun')
        self.assertEqual(self.world.shot_sequence,7)

    def test_ring_contacts_have_distinct_points_and_do_not_pass_cover(self):
        self.npc['position']=[6.,0.,.49]
        self.extra.update(position=[6.,0.,-.49],yaw=0.)
        self.world.village.npcs.append(self.extra)
        shot=self.fire('shotgun')
        self.assertEqual(len(shot['victims']),2)
        self.assertEqual(shot['npcHit']['kind'],'shot')
        self.assertEqual(self.world.shot_events[-1]['shot']['victims'],shot['victims'])
        self.assertEqual({round(v['point'][2],1) for v in shot['victims']},{.4,-.4})
        self.assertEqual([self.npc['hp'],self.extra['hp']],[84,84])
        self.now+=1.
        self.wall(2.)
        self.assertNotIn('victims',self.fire('shotgun'))
        self.assertEqual([self.npc['hp'],self.extra['hp']],[84,84])

    def test_launcher_resolves_at_arrival_and_respects_cover(self):
        self.npc['position']=[5.,0.,0.]
        self.extra.update(position=[3.5,0.,1.4],home=[3.5,0.,1.4])
        self.world.village.npcs.append(self.extra)
        self.other.update(position=[3.5,0.,-1.4],shield=self.now+1.)
        wall=self.wall(4.)
        shot=self.fire('launcher',radius=99,flight=0)
        self.assertAlmostEqual(shot['distance'],4.)
        self.assertEqual(shot['explosion']['radius'],5.)
        self.assertEqual(self.world.shot_events[-1]['shot']['flight'],shot['flight'])
        self.assertEqual(self.extra['hp'],100)
        free_combat.settle_blasts(self.world,self.now+shot['flight']-.001)
        self.assertEqual(wall['hp'],100)
        self.now+=shot['flight']+.001
        self.world.tick_village(self.now)
        self.assertEqual(self.world.pending_blasts,{})
        self.assertLess(self.extra['hp'],100)
        self.assertEqual(self.extra['wounds'][-1]['kind'],'blast')
        self.assertEqual(self.other['hp'],100)
        self.assertEqual(self.npc['hp'],100)
        self.assertEqual(wall['hp'],0)
        self.assertLess(self.actor['hp'],100)
        self.assertEqual(self.actor['score'],0)
        self.now+=2.
        with self.assertRaises(CaptureError):
            self.fire('launcher')
        self.now+=.5
        self.fire('launcher')
        self.assertEqual(self.world.shot_sequence,2)

    def test_launcher_does_not_follow_moving_target_or_reuse_stale_life(self):
        self.npc['position']=[12.,0.,0.]
        shot=self.fire('launcher')
        self.assertTrue(.08<shot['flight']<=1.25)
        self.npc['position']=[12.,0.,6.]
        self.extra['position']=[12.,0.,1.]
        self.world.village.npcs.append(self.extra)
        free_combat.settle_blasts(self.world,self.now+1.5)
        self.assertEqual(self.npc['hp'],100)
        self.assertLess(self.extra['hp'],100)
        self.now+=3.
        self.npc['position']=[12.,0.,0.]
        self.fire('launcher')
        self.actor['life']+=1
        free_combat.settle_blasts(self.world,self.now+1.5)
        self.assertEqual(self.npc['hp'],100)
        self.assertFalse(self.world.pending_blasts)

    def test_service_rays_match_exhaustive_geometry_at_grid_boundaries(self):
        damage=self.world.service_damage
        # A long grouped wall encloses empty space, then a later part
        # wins the exact hit at a cell edge. Original tie order must survive.
        def part(name,x,y):
            return dict(id=name,solid=True,hp=100,bounds=[[x,y,-1.],[.25,2.,2.]])
        parts=[dict(id='hollow',solid=True,hp=100,bounds=[[2.,0.,-1.],[20.,4.,2.]],
                    pieces=[part('left',2.,2.),part('right',20.,0.)]),
               part('first',8.,0.),part('second',8.,0.),part('upper',16.,4.)]
        self.world.medical.station['parts']=parts
        for origin,direction,limit in [
                ([0.,1.,0.],[1.,0.,0.],8.), ([0.,1.,0.],[1.,0.,0.],100.),
                ([0.,1.,0.],[1.,0.,0.],math.inf), ([8.,1.,0.],[1.,0.,0.],0.),
                ([16.,20.,0.],[0.,-1.,0.],30.), ([25.,1.,0.],[-1.,0.,0.],28.),
                ([0.,1.,0.],[.8,0.,.6],300.)]:
            expected=(math.inf,None,None,None)
            for service,p in damage.parts():
                t=prism_ray(origin,direction,p,limit)
                if t<expected[0]:expected=(t,'part',service,p)
            for service in damage.services():
                t=ray_box(origin,direction,*service.bounds(),limit)
                if t<expected[0]:expected=(t,'vehicle',service,None)
            self.assertEqual(damage.hit_test(origin,direction,limit,ray_box),expected)
