"""Gameplay rules for the two unarmed attacks and new Free World equipment."""
import math
import tempfile
import unittest
from unittest.mock import patch

import free_combat
from free_world import FreeWorld, CaptureError, ray_box
from game_accounts import DEFAULT_AVATAR
from village_structure import prism_ray
from world_sync import WorldSnapshotCache, WorldSyncChannel, _apply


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
        for victim in shot['victims']:
            self.assertEqual(victim['hitWeapon'],'shotgun')
            self.assertGreater(victim['position'][0],6.)
            self.assertAlmostEqual(victim['hitDisplacement'][0],victim['position'][0]-6.)
        self.assertEqual([self.npc['hp'],self.extra['hp']],[84,84])
        self.now+=1.
        self.wall(2.)
        self.assertNotIn('victims',self.fire('shotgun'))
        self.assertEqual([self.npc['hp'],self.extra['hp']],[84,84])

    def test_launcher_resolves_at_arrival_and_respects_cover(self):
        self.npc.update(position=[5.,0.,0.],home=[5.,0.,0.],patrol_turn_until=self.now+1.)
        self.extra.update(position=[3.5,0.,1.4],home=[3.5,0.,1.4])
        self.world.village.npcs.append(self.extra)
        self.other.update(position=[3.5,0.,-1.4],shield=self.now+1.)
        wall=self.wall(4.)
        shot=self.fire('launcher',radius=99,flight=0)
        self.assertAlmostEqual(shot['distance'],4.)
        self.assertAlmostEqual(shot['flight'],.16+4/78.)
        self.assertEqual(shot['explosion']['radius'],5.)
        self.assertEqual(self.world.shot_events[-1]['shot']['flight'],shot['flight'])
        self.assertEqual(self.extra['hp'],100)
        free_combat.settle_blasts(self.world,self.now+shot['flight']-.001)
        self.assertEqual(wall['hp'],100)
        self.now+=shot['flight']+.001
        # Cover blocks the physical impulse. Sample before the pedestrian
        # step so voluntary flight from the sound is tested separately.
        village=self.world.village
        step=village.tick
        def after_impact(*args,**kwargs):
            self.assertEqual(self.world.pending_blasts,{})
            self.assertEqual(self.npc['position'],[5.,0.,0.])
            self.assertEqual(self.npc['hp'],100)
            return step(*args,**kwargs)
        with patch.object(village,'tick',side_effect=after_impact):
            self.world.tick_village(self.now)
        self.assertEqual(self.world.pending_blasts,{})
        self.assertLess(self.extra['hp'],100)
        self.assertEqual(self.extra['wounds'][-1]['kind'],'blast')
        self.assertEqual(self.other['hp'],100)
        self.assertEqual(self.npc['hp'],100)
        self.assertEqual(self.npc['activity'],'flee')
        self.assertGreater(self.npc['position'][0],5.)
        self.assertEqual(self.other['position'],[3.5,0.,-1.4])
        self.assertGreater(self.extra['position'][2],1.4)
        self.assertLess(self.actor['position'][0],0.)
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
        self.assertAlmostEqual(shot['flight'],.16+shot['distance']/78.)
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

    def test_delayed_blast_falloff_displaces_survivors_and_body(self):
        self.npc['position']=[6.,0.,0.]
        self.extra.update(position=[6.,0.,3.4],home=[6.,0.,3.4])
        self.world.village.npcs.append(self.extra)
        shot=self.fire('launcher')
        self.assertTrue(.20<shot['flight']<.26)
        free_combat.settle_blasts(self.world,self.now+shot['flight']-.001)
        self.assertEqual(self.npc['position'],[6.,0.,0.])
        self.assertEqual(self.extra['position'],[6.,0.,3.4])
        self.now+=shot['flight']
        free_combat.settle_blasts(self.world,self.now)
        body=self.world.village.corpses(self.now)[0]
        survivor=self.world.village.snapshot()[0]
        self.assertTrue(body['fatalHit'])
        self.assertNotIn('fatalHit',survivor)
        self.assertEqual((body['hitWeapon'],survivor['hitWeapon']),('launcher','launcher'))
        self.assertGreater(body['position'][0],6.)
        self.assertGreater(survivor['position'][2],3.4)
        self.assertGreater(body['hitStrength'],survivor['hitStrength'])
        self.assertGreater(math.hypot(*body['hitDisplacement']),math.hypot(*survivor['hitDisplacement']))
        self.assertEqual((body['deadAge'],body['hitAge']),(0.,0.))
        self.assertEqual(self.actor['score'],1)
        self.now+=3.
        self.assertEqual(self.fire('launcher',(0.,1.,0.))['flight'],1.25)

    def test_impulse_cannot_cross_wall_ledge_water_vehicle_or_another_actor(self):
        w=self.world
        self.npc['position']=[1.,0.,0.]
        self.wall(1.5)
        hit=self.fire('rifle')['npcHit']
        self.assertGreater(hit['position'][0],1.)
        self.assertLessEqual(hit['position'][0],1.25)
        self.assertFalse(w.blocked(hit['position']))
        self.assertTrue(hit['fatalHit'])
        actor=self.other
        start=actor['position']=[-3.,0.,0.]
        def sweep():
            return free_combat._sweep(w,actor,[1.,0.,0.],2.2)
        with patch.object(w.village,'walk_height',side_effect=lambda x,z,y:0. if x<-2.6 else -3.):
            self.assertLess(sweep()[0],-2.6)
        with patch.object(w.terrain,'water',side_effect=lambda x,z:0. if x<-2.2 else 1.):
            self.assertLess(sweep()[0],-2.2)
        with patch.object(w.traffic,'walk_blocked',side_effect=lambda p,h:p[0]>-2.7):
            self.assertLessEqual(sweep()[0],-2.7)
        self.actor['position']=[-1.7,0.,0.]
        self.assertLessEqual(sweep()[0],-2.2)
        actor.update(seat={'id':'chair'})
        self.assertEqual(sweep(),start)
        actor.update(seat=None,position=[-3.,2.,0.])
        self.assertEqual(sweep(),actor['position'])

    def test_walk_and_pulse_acknowledge_push_without_trusting_client_distance(self):
        w=self.world
        self.npc['position']=[0.,0.,-3.]
        target=self.other
        original=target['position']=[2.,0.,0.]
        shot=self.fire('pistol',hitStrength=50,hitDisplacement=[50.,0.,0.])['playerHit']
        self.assertEqual(shot['hitWeapon'],'pistol')
        self.assertAlmostEqual(shot['position'][0],2.16)
        self.assertEqual(shot['hitDirection'],[1.,0.,0.])
        self.assertAlmostEqual(shot['hitStrength'],.24)
        self.assertNotIn('fatalHit',shot)
        s=w.peer_snapshot('a',compact=True)[0]
        self.assertEqual(s['hitDisplacement'],shot['hitDisplacement'])
        move=dict(action='walk_sync',lease=target['lease'],life=target['life'],position=original,yaw=0.,hitAck=0)
        self.now+=.08
        for command in (dict(move,action='observe',revision=w.revision),move,dict(move,hitAck=True),
                        dict(move,action='pulse',weapon='pistol',direction=[0.,0.,1.],syncMove=True,fast=True)):
            result=w.request('b',command)
            self.assertEqual(result['position'],shot['position'])
            self.assertEqual(result['hitSeq'],1)
            self.assertEqual(result['correctionReason'],'hit-impulse')
            self.assertTrue(result['corrected'])
            self.assertAlmostEqual(result['hitAge'],.08)
        valid=dict(move,position=[2.19,0.,0.],hitAck=1)
        self.assertFalse(w.request('b',valid)['corrected'])
        self.assertEqual(w.request('b',move)['position'],valid['position'])
        self.assertEqual(w.request('b',dict(valid,position=[15.,0.,0.]))['correctionReason'],'movement-limit')
        self.now+=1.
        fatal=self.fire('rifle')['playerHit']
        body=w.player_defeats(self.now+.25)[0]
        self.assertEqual(body['position'],fatal['position'])
        self.assertEqual(body['hitWeapon'],'rifle')
        self.assertEqual((body['hitAge'],body['hitSeq'],body['fatalHit']),(.25,2,True))
        self.assertGreater(body['hitStrength'],shot['hitStrength'])
        fresh=w.request('b',dict(move,life=target['life'],position=target['position']))
        self.assertEqual(fresh['hitSeq'],0)
        self.assertNotIn('hitWeapon',fresh)

    def test_only_the_fatal_source_marks_body_and_new_life_is_clean(self):
        self.npc.update(position=[1.25,0.,0.],hp=30)
        self.fire('pistol',(1/math.hypot(1,.38),-.38/math.hypot(1,.38),0.))
        self.assertEqual(self.npc['hp'],5)
        self.now+=.5
        hit=self.fire('kick')['npcHit']
        self.assertTrue(hit['dead'])
        self.assertNotIn('fatalHit',hit)
        body=self.world.village.corpses(self.now)[0]
        self.assertNotIn('fatalHit',body)
        self.assertEqual(body['hitWeapon'],'kick')
        self.world.medical.restore_patient(self.npc,[1.25,0.,0.],self.now+1.)
        live=self.world.village.snapshot()[0]
        self.assertEqual(live['hitSeq'],0)
        self.assertNotIn('hitWeapon',live)
        self.world.village.damage_npc(self.npc,None,100,self.now+2.,'vehicle')
        body=self.world.village.corpses(self.now+2.)[0]
        self.assertNotIn('fatalHit',body)
        self.assertNotIn('hitDirection',body)

    def test_survivor_motion_reset_and_death_metadata_round_trip_as_deltas(self):
        cache=WorldSnapshotCache()
        channel=WorldSyncChannel(trail_deltas=True)
        village=self.world.village
        def packet():
            state=cache.capture({'npcs':village.snapshot(),'corpses':village.corpses(self.now)})
            return channel.encode(state,channel.sequence,detached=True)
        self.npc['trail']=[[self.now,1.25,0.,0.,0.,0.]]
        first=packet()['full']
        shot=self.fire('pistol',(.96,-.28,0.))['npcHit']
        live=_apply(first,packet()['delta'])
        n=live['npcs'][0]
        self.assertEqual(n['motionReset'],first['npcs'][0]['motionReset']+1)
        self.assertEqual(n['motionTrail'],[])
        self.assertEqual(n['position'],shot['position'])
        self.assertEqual(n['hitDirection'],shot['hitDirection'])
        self.assertEqual(first['npcs'][0]['position'],[1.25,0.,0.])
        self.now+=.5
        shot=self.fire('rifle')['npcHit']
        self.assertTrue(shot['dead'])
        self.assertEqual((shot['hitAge'],shot['deadAge']),(0.,0.))
        self.assertEqual(self.world.shot_events[-1]['damage']['npcHit'],shot)
        self.now+=.25
        final=_apply(live,packet()['delta'])
        self.assertFalse(final['npcs'])
        body=final['corpses'][0]
        self.assertEqual((body['hitAge'],body['deadAge']),(.25,.25))
        for key in ('position','hitDirection','hitDisplacement','hitWeapon','hitStrength','hitSeq','hitZone','fatalHit'):
            self.assertEqual(body[key],shot[key])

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

    def test_melee_and_rejected_shots_do_not_alarm_bystanders(self):
        n=self.npc
        n['position']=[4.,0.,0.]
        self.fire('punch',(0.,1.,0.))
        self.assertNotIn('gunfire',n)
        self.now+=1.
        with self.assertRaises(CaptureError):self.fire('pistol',(0.,0.,0.))
        self.assertNotIn('gunfire',n)

    def test_missed_shot_scatters_nearby_bystanders_but_not_distant_walkers(self):
        w=self.world
        n=self.npc
        w.village.npcs.append(self.extra)
        n.update(position=[4.,0.,0.],home=[4.,0.,0.],socialPartner=-99,socialUntil=self.now+30.)
        self.extra.update(position=[38.,0.,66.],home=[38.,0.,66.])
        self.fire('pistol',(0.,1.,0.))
        self.assertNotIn('gunfire',self.extra)
        self.assertIsNone(self.world.law.public(self.actor,self.now))
        sprinting=False
        for _ in range(35):
            previous=n['position'][:]
            self.now+=.05
            w.tick_village(self.now)
            self.assertLess(math.dist(previous,n['position']),.3)
            self.assertFalse(w.blocked(n['position']))
            if n['activity']=='flee':
                self.assertIsNone(n.get('socialPartner'))
                if n['moving'] and math.hypot(n['velocity'][0],n['velocity'][2])>2.5:
                    sprinting=True
                    row=next(r for r in w.village.snapshot() if r['slot']==n['slot'])
                    self.assertEqual(row['stance'],'sprint')
                    self.assertEqual(row['activity'],'flee')
        self.assertTrue(sprinting)
        self.assertGreater(math.dist(n['position'],self.actor['position']),6.)
        for _ in range(95):
            self.now+=.05
            w.tick_village(self.now)
        self.assertNotIn('gunfire',n)
        self.assertNotEqual(n['activity'],'flee')
        self.assertEqual(n['stance'],'walk')

    def test_visitor_shot_sends_onlooker_running(self):
        w=self.world
        self.extra.update(position=[0.,0.,4.],home=[0.,0.,4.])
        w.village.npcs.append(self.extra)
        event=w.village.event
        self.npc['position']=[4.,0.,0.]
        self.assertTrue(event.start([1.25,0.,0.],self.now))
        event.attack(self.now,.05)
        self.assertEqual(event.actor['shot_seq'],1)
        self.assertFalse(event.actor.get('gunfire'))
        self.assertTrue(self.extra.get('gunfire'))
        for _ in range(18):
            self.now+=.05
            w.tick_village(self.now)
        self.assertEqual(self.extra['activity'],'flee')
        self.assertGreater(self.extra['position'][2],4.)
