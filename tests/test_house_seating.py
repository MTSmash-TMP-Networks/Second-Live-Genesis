"""Use the same furniture IDs and storey geometry as the playable houses."""
import math
import tempfile
import unittest
from unittest.mock import patch

from free_world import FreeWorld, chair_pose
from free_traffic import SolidIndex
from test_house_furnishings import houses
from village_structure import furniture_parts
from world_capture import CaptureError


class HouseSeatingTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.w=w=FreeWorld(tmp.name,lambda:100.,wall=lambda:0.,native_buildings={'village':houses()})
        self.addCleanup(w.stop_simulation)
        w._simulation_active=True
        w.traffic.cars.clear()
        w.village.npcs.clear()
        self.parts=[part for row in w.village.structure.rows.values() if row['kind']=='house'
                    for part in furniture_parts(row) if part['type'] in ('sofa','bed','chair','toilet')]

    def approach(self,part,slot):
        """A walkable approach on the requested side, independent of sit()."""
        seat=chair_pose(part,slot)
        x,y,z=seat['position']
        for r in (.60,.85,1.10,1.40,1.65,1.90,2.1):
            for i in range(16):
                angle=i*math.pi/8
                p=[x+r*math.cos(angle),y,z+r*math.sin(angle)]
                if seat['capacity']==2 and (p[2]-z)*(2*slot-1)<-.001:continue
                if abs(self.w.village.walk_height(p[0],p[2],y)-y)>.005:continue
                if self.w.seat_space_clear(None,p) and self.w.seat_path_clear(None,p,[x,y,z],part['id']):
                    return p
        self.fail(('No walkable approach',part['id'],slot))

    def test_all_slots_on_both_floors_orientations_and_shared_beds(self):
        w=self.w
        count=0
        for part in self.parts:
            w.players.clear()
            b,s=part['bounds']
            kind=part['type']
            capacity=2 if kind=='sofa' or (kind=='bed' and s[2]>1.30) else 1
            for slot in reversed(range(capacity)):
                with self.subTest(id=part['id'],kind=kind,slot=slot):
                    start=self.approach(part,slot)
                    player=w.players[slot]={'position':start[:],'yaw':.24,'weapon':'pistol'}
                    # Client pose fields cannot steal the other half or displace anyone.
                    w.sit(player,{'id':part['id'],'slot':1-slot,'position':[0,0,0]},100.)
                    seat=player['seat']
                    self.assertEqual((seat['slot'],seat['capacity'],seat['type']),(slot,capacity,kind))
                    self.assertEqual(seat['kind'],'lie' if kind=='bed' else 'sit')
                    self.assertIsNone(player['weapon'])
                    self.assertEqual(seat['position'],player['position'])
                    self.assertAlmostEqual(seat['position'][1],b[1])
                    self.assertAlmostEqual(-math.sin(seat['yaw']),part['side']*(-1 if part['flip'] else 1))
                    if kind=='bed':
                        head=seat['position'][0]
                        self.assertAlmostEqual(head,b[0]+s[0]*(.5+.28*math.sin(seat['yaw'])))
                        self.assertLess(seat['eye'],1.)
                    count+=1
            w.release_invalid_seats(101.)
            with self.assertRaises(CaptureError):
                w.sit({'position':start,'yaw':0.},{'id':part['id']},101.)
            for player in w.players.values():
                back=player['seat_return']['position'][:]
                w.stand(player,102.)
                self.assertIsNone(player['seat'])
                self.assertEqual(player['position'],back)
                self.assertFalse(w.blocked(player['position']))
        self.assertEqual(count,36)

    def test_no_access_through_partition_from_another_level_or_past_an_npc(self):
        w=self.w
        part=next(p for p in self.parts if p['type']=='toilet')
        seat=chair_pose(part)
        start=self.approach(part,0)
        actor=w.players['a']={'position':start[:],'yaw':0.}
        target={'id':part['id']}
        actor['position'][1]+=2.75
        with self.assertRaises(CaptureError):w.sit(actor,target,100.)
        actor['position']=start[:]
        x,y,z=[(p+q)/2 for p,q in zip(start,seat['position'])]
        wall=SolidIndex([{'id':'wall','bounds':[[x-.05,y,z-.05],[.10,2.,.10]]}])
        with patch.object(w,'collision_solids',return_value=wall):
            with self.assertRaises(CaptureError):w.sit(actor,target,101.)
        w.village.npcs.append({'position':seat['position'],'hp':100})
        with self.assertRaises(CaptureError):w.sit(actor,target,102.)
        self.assertFalse(actor.get('seat'))
        self.assertEqual(actor['position'],start)

    def test_blocked_return_and_removed_support_release_safely(self):
        w=self.w
        part=next(p for p in self.parts if p['type']=='bed' and p['bounds'][1][2]>1.30)
        start=self.approach(part,0)
        actor=w.players['a']={'position':start[:],'yaw':0.}
        w.sit(actor,{'id':part['id']},100.)
        w.village.npcs.append({'position':start[:],'hp':100})
        w.stand(actor,101.)
        self.assertNotEqual(actor['position'],start)
        self.assertAlmostEqual(actor['position'][1],start[1])
        self.assertFalse(w.blocked(actor['position']))
        w.village.npcs.clear()
        actor['position']=start[:]
        w.sit(actor,{'id':part['id']},102.)
        w.village.structure.damage(w.village.structure.parts[part['id']],4)
        w.revision+=1
        w.release_invalid_seats(103.)
        self.assertIsNone(actor['seat'])
        self.assertEqual(actor['position'],start)
        with self.assertRaises(CaptureError):w.sit(actor,{'id':part['id']},104.)
