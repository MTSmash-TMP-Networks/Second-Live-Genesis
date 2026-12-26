"""The entrance, public lobby and offices are part of the shared Free World."""
import tempfile
import unittest

from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR
from police_station import choose_police_station
from world_capture import CaptureError


class PoliceStationTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now=100.
        self.world=w=FreeWorld(tmp.name,lambda:self.now,wall=lambda:0.)
        self.addCleanup(w.stop_simulation)
        w._simulation_active=True
        self.site=w.police_station
        self.x,_,self.z=self.site['entrance']

    def test_enter_both_offices_and_exit_on_foot(self):
        w=self.world
        start=w.enter('visitor',dict(slot=0,nickname='Visitor',avatar=DEFAULT_AVATAR))
        self.assertEqual(start['terrain']['policeStation'],self.site)
        parts=[p for p in start['sceneCollision']['buildings'] if p.get('kind')=='police-station']
        self.assertEqual(parts,w.police_parts)
        apron=next(p for p in parts if p.get('vehicleSurface'))
        self.assertEqual(self.site['apron'],apron['bounds'])
        self.assertEqual(w.village.police_apron,self.site['apron'])
        row=w.players['visitor']
        row['position']=[-3.,0.,self.z]
        # Enter from the road between the two police vehicles. Every transition
        # must pass ordinary server walk validation without jumping.
        for x,z in [(-17,0),(-17,4.5),(-22,4.5),(-17,4.5),(-17,-4.5),(-22,-4.5),(-17,-4.5),(-17,0),(-3,0)]:
            old=row['position']
            for i in range(1,51):
                px=old[0]+(x-old[0])*i/50
                pz=old[2]+(self.z+z-old[2])*i/50
                p=[px,w.village.walk_height(px,pz),pz]
                self.now+=.08
                self.assertFalse(w.update(row,dict(life=row['life'],position=p,yaw=0.),self.now),p)
        self.assertEqual(row['position'],[-3.,0.,self.z])

    def test_walls_windows_furniture_and_placement(self):
        w=self.world
        for role in ('rear','glass','wall','desk','counter','bench','lockers'):
            part=next(p for p in w.police_parts if p['id'].startswith('police:'+role+':'))
            b,s=part['bounds']
            self.assertTrue(w.blocked([b[0]+s[0]/2,.06,b[2]+s[2]/2]),role)
        hit,contact=w._trace_shot('visitor','rifle',[self.x+2,1.3,self.z+3],[-1.,0.,0.])
        self.assertEqual(contact.kind,'world')
        self.assertAlmostEqual(hit['distance'],2.05)
        # Keep the entrance free even when the automatic doors are open.
        with self.assertRaisesRegex(CaptureError,'Polizei'):
            w.validate_placement({'position':[self.x,.06,self.z]},[int(self.x*2),1,int(self.z*2)],[1,1,1],None)

    def test_saved_builds_are_never_overwritten(self):
        other=choose_police_station(self.world,[self.site['bounds']])
        self.assertIsNotNone(other)
        self.assertNotEqual(other['origin'],self.site['origin'])
        self.assertEqual(len(other['parking']),2)
        self.assertIsNone(choose_police_station(self.world,[[[-31.,0.,70.],[31.,7.,80.]]]))
