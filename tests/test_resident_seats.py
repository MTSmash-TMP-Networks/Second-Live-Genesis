"""One set of furniture slots and physical constraints for residents and players."""
import math
import tempfile
import unittest
from unittest.mock import patch

import free_combat
from free_traffic import SolidIndex
from free_world import FreeWorld, chair_pose, npc_game_hit
from test_house_furnishings import houses
from world_capture import CaptureError


class ResidentSeats(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.w=w=FreeWorld(tmp.name,lambda:100.,wall=lambda:0.,native_buildings={'village':houses()})
        self.addCleanup(w.stop_simulation)
        w._simulation_active=True
        w.traffic.cars.clear()
        self.npc=w.village.npcs[0]
        w.village.npcs[:]=[self.npc]
        self.parts=[p for p in w.village.structure.parts.values() if p.get('theme')=='home']

    def approach(self,part,slot):
        seat=chair_pose(part,slot)
        x,y,z=seat['position']
        for r in (.60,.85,1.10,1.40,1.65,1.90,2.1):
            for i in range(16):
                px,pz=x+r*math.cos(i*math.pi/8),z+r*math.sin(i*math.pi/8)
                if seat['capacity']==2 and (pz-z)*(2*slot-1)<-.001:continue
                q=[px,y,pz]
                if (abs(self.w.village.walk_height(px,pz,y)-y)<.005 and self.w.seat_space_clear(None,q)
                        and self.w.seat_path_clear(None,q,seat['position'],part['id'])):return q
        self.fail((part['id'],slot))

    def test_shared_slots_in_both_arrival_orders(self):
        w,npc=self.w,self.npc
        for part in self.parts:
            if part['type'] not in ('sofa','bed') or chair_pose(part)['capacity']!=2:continue
            for npc_first in (True,False):
                with self.subTest(id=part['id'],npc_first=npc_first):
                    w.players.clear()
                    npc['position']=npc['home'][:]
                    for slot in (1,0):
                        start=self.approach(part,slot)
                        if (slot==1)==npc_first:
                            npc.update(position=start[:],velocity=[1.,0.,0.],moving=True,trail=[[1.]])
                            self.assertTrue(w.seat_resident(npc,part,100.))
                            self.assertFalse(npc['trail'] or npc['moving'] or any(npc['velocity']))
                            self.assertEqual(npc['seat']['slot'],slot)
                        else:
                            player=w.players['p']=dict(position=start[:],yaw=0.)
                            w.sit(player,{'id':part['id']},100.)
                            self.assertEqual(player['seat']['slot'],slot)
                    with self.assertRaisesRegex(CaptureError,'besetzt'):
                        w.sit(dict(position=start[:],yaw=0.),{'id':part['id']},100.)
                    safe=npc['seat_return']['position'][:]
                    self.assertTrue(w.stand_resident(npc,101.))
                    self.assertEqual(npc['position'],safe)
                    self.assertEqual(npc['navSafe'],safe)
                    self.assertIsNotNone(player.get('seat'))
                    w.stand(player,102.)

    def test_occupied_chair_and_blocked_approach(self):
        w,npc=self.w,self.npc
        chair=next(p for p in self.parts if p['type']=='chair')
        start=self.approach(chair,0)
        player=w.players['p']=dict(position=start[:],yaw=0.)
        npc['position']=start[:]
        self.assertFalse(w.seat_resident(npc,chair,100.))
        npc['position']=npc['home'][:]
        w.sit(player,{'id':chair['id']},100.)
        npc['position']=start[:]
        self.assertFalse(w.seat_resident(npc,chair,100.))
        self.assertEqual(npc['position'],start)
        self.assertFalse(npc.get('seat'))
        w.players.clear()
        npc['position'][1]+=.15
        self.assertFalse(w.seat_resident(npc,chair,101.))
        npc['position']=start[:]
        self.assertTrue(w.seat_resident(npc,chair,102.))
        self.assertFalse(w.seat_resident(npc,chair,103.))
        with self.assertRaisesRegex(CaptureError,'besetzt'):
            w.sit(dict(position=start[:],yaw=0.),{'id':chair['id']},104.)

    def test_no_warp_while_blocked_and_release_when_support_is_removed(self):
        w,npc=self.w,self.npc
        bed=next(p for p in self.parts if p['type']=='bed')
        start=self.approach(bed,0)
        npc['position']=start[:]
        self.assertTrue(w.seat_resident(npc,bed,100.))
        x,y,z=npc['position']
        wall=SolidIndex([dict(id='wall',bounds=[[x-3,y,z-3],[6,2.,6]])])
        with patch.object(w,'collision_solids',return_value=wall):
            self.assertFalse(w.stand_resident(npc,101.))
            with patch.object(w,'seat_space_clear',side_effect=AssertionError('retry too soon')):
                self.assertFalse(w.stand_resident(npc,101.05))
            self.assertTrue(w.stand_resident(npc,101.05,forced=True))
            self.assertEqual(npc['position'],[x,y,z])
            self.assertIsNone(npc['seat'])
            self.assertEqual(npc['navSafe'],start)
        npc['position']=start[:]
        self.assertTrue(w.seat_resident(npc,bed,102.))
        w.release_invalid_seats(102.)
        w.village.structure.damage(bed,4)
        w.revision+=1
        w.release_invalid_seats(103.)
        self.assertIsNone(npc['seat'])
        self.assertEqual(npc['position'],start)
        self.assertFalse(w.seat_resident(npc,bed,104.))

    def test_wait_for_a_clear_path_back_to_the_hallway(self):
        w,npc=self.w,self.npc
        sofa=next(p for p in self.parts if p['type']=='sofa')
        start=self.approach(sofa,0)
        npc['position']=start[:]
        self.assertTrue(w.seat_resident(npc,sofa,100.))
        w.players['visitor']=dict(hp=100,position=start[:])
        for i in range(12):
            self.assertFalse(w.stand_resident(npc,101.+.3*i,departure=start))
        w.players.clear()
        self.assertTrue(w.stand_resident(npc,105.,departure=start))
        self.assertEqual(npc['position'],start)

    def test_posture_tracks_both_house_orientations_without_standing_ghost(self):
        for part in self.parts:
            if part['type'] not in ('bed','chair','sofa'):continue
            seat=chair_pose(part)
            # Looking aside does not rotate the entire sleeping or sitting figure.
            npc=dict(position=seat['position'],seat=seat,yaw=.4)
            x,y,z=npc['position']
            def probe(forward,height):
                origin=[x-math.sin(seat['yaw'])*forward,y+height,z-1]
                return npc_game_hit(origin,[0.,0.,1.],npc,2.)[1]
            self.assertIsNone(probe(0.,1.65))
            if seat['kind']=='lie':
                self.assertEqual(probe(0.,.94),'head')
                self.assertEqual(probe(.45,.94),'torso')
                self.assertIn(probe(1.15,.84),('left-leg','right-leg'))
                self.assertIsNone(probe(0.,1.14))
            else:
                self.assertEqual(probe(0.,1.36),'head')
                self.assertEqual(probe(0.,1.05),'torso')
                self.assertIsNone(probe(0.,.21))

    def test_flames_reach_the_other_end_of_the_bed_but_not_through_a_wall(self):
        w,npc=self.w,self.npc
        bed=next(p for p in self.parts if p['type']=='bed')
        npc['position']=self.approach(bed,0)
        self.assertTrue(w.seat_resident(npc,bed,100.))
        x,y,z=npc['position']
        feet=x-1.30*math.sin(npc['seat']['yaw'])
        w.blast_fires.append((1,100.,(feet,y,z+1.),True))
        wall=dict(id='wall',bounds=[[feet-.2,y,z+.45],[.4,2.,.10]])
        with patch.object(w.village,'damage_npc') as damage:
            with patch.object(w,'collision_solids',return_value=SolidIndex([bed,wall])):
                free_combat.tick_fires(w,101.)
                damage.assert_not_called()
            with patch.object(w,'collision_solids',return_value=SolidIndex([bed])):
                free_combat.tick_fires(w,102.)
                damage.assert_called_once_with(npc,None,free_combat.FIRE_DAMAGE,102.,'fire',weapon='fire')
