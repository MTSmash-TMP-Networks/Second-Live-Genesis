"""Street lights remain off the road and preserve repair/damage across starts."""
import math
import sqlite3
import tempfile
import unittest
from contextlib import closing
from free_world import FreeWorld
from free_terrain import ROAD_SHOULDER

def distance(x,z,a,b):
    dx=b[0]-a[0];dz=b[1]-a[1]
    t=max(0,min(1,((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz))) if dx or dz else 0
    return math.hypot(x-a[0]-t*dx,z-a[1]-t*dz)

class NightLighting(unittest.TestCase):
    def test_street_lamps_layout_clearance_and_persistence(self):
        with tempfile.TemporaryDirectory() as d:
            world=FreeWorld(d,clock=lambda:100.,wall=lambda:200.)
            original=[p for p in world.street_furniture.values() if p['id'].removeprefix('lamp:').isdigit()]
            extra=[p for p in world.street_furniture.values() if p['id'].startswith('lamp:road:')]
            self.assertEqual(len(original),8)
            self.assertGreaterEqual(len(extra),50)
            self.assertEqual(len(extra),len({p['id'] for p in extra}))
            for road in ('airport-link','base-link','hotel-south','hotel-link','village-south','east-country','west-country'):
                self.assertTrue(any(p['id'].startswith('lamp:road:'+road+':') for p in extra),road)
            solids=list(world.street_solids())
            for p in extra:
                x,y,z=p['position']
                self.assertAlmostEqual(y,world.terrain.height(x,z))
                self.assertLessEqual(world.terrain.water(x,z),y+.025)
                self.assertIn(p,solids)
                for r in world.terrain.doc['roads']:
                    self.assertGreaterEqual(min(distance(x,z,a,b) for a,b in zip(r['points'],r['points'][1:])),r['width']/2+ROAD_SHOULDER+.399)
            ident=extra[0]['id'];world.damage_street_furniture(ident,100)
            self.assertEqual(world.street_damage_snapshot()[ident],0)
            again=FreeWorld(d,clock=lambda:100.,wall=lambda:200.)
            self.assertEqual(again.street_furniture[ident]['hp'],0)
            self.assertNotIn(ident,{p['id'] for p in again.street_solids()})
            self.assertEqual([(p['id'],p['position']) for p in extra],[(p['id'],p['position']) for p in again.street_furniture.values() if p['id'].startswith('lamp:road:')])

if __name__=='__main__':unittest.main()
