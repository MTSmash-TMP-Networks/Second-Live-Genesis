"""Round scenery impacts, physical breaches and saved local surface damage."""
import copy
import math
import sqlite3
import tempfile
import unittest

from free_world import FreeWorld, ray_box
from frontier import SITES, solids
from harbor_fracture import fragments, round_breach
from village_structure import prism_ray
from world_damage import envelope
from round_hit import CATALOG, configure, ray


class RoundWorldImpacts(unittest.TestCase):
    def test_round_fixture_corner_and_hollow_canvas(self):
        p = configure({},0,0,0,CATALOG['harbor']['bin'])
        self.assertAlmostEqual(ray([0,.5,-2],[0,0,1],p,10,ray_box),1.755)
        self.assertTrue(math.isinf(ray([.29,.5,-2],[0,0,1],p,10,ray_box)))
        u = CATALOG['umbrella']
        p = configure({},0,0,0,u['solid'],u['shell'])
        # At the outer canvas edge the shot has an actual sloped contact.
        self.assertAlmostEqual(ray([.8,4,0],[0,-1,0],p,10,ray_box),
                               4-(2+(.88-.8)*.38/(.88-.054)))
        self.assertTrue(math.isinf(ray([.8,1.5,-2],[0,0,1],p,8,ray_box)))
        self.assertTrue(math.isinf(ray([1.1,4,0],[0,-1,0],p,8,ray_box)))

    def test_radar_old_layout_and_real_curved_remainders(self):
        base=copy.deepcopy(SITES['base'])
        base.pop('roundProfiles')
        row=next(p for p in solids({'sites':{'base':base},'bridge':{'parts':[]}}) if ':radar:' in p['id'])
        self.assertTrue(row['roundTower'])
        self.assertTrue(math.isinf(prism_ray([53.4,4,131],[0,0,1],row,10)))
        origin=[51.,3.,130.]
        distance=prism_ray(origin,[0,0,1],row,10)
        point=[51.,3.,130+distance]
        cuts=round_breach(envelope([row]),point,130,[],row['roundProfile'])
        self.assertEqual(len(cuts),5)
        active=list(fragments(row,cuts))
        self.assertEqual(len(active),1)
        self.assertGreater(prism_ray(origin,[0,0,1],active[0],10),distance+.8)
        self.assertAlmostEqual(prism_ray([51,5.8,130],[0,0,1],row,10),
                         prism_ray([51,5.8,130],[0,0,1],active[0],10))

    def test_snapshot_reload_and_repair_of_surface_damage(self):
        with tempfile.TemporaryDirectory() as root:
            w=FreeWorld(root,lambda:100.,wall=lambda:0.)
            try:
                # The round hit point flows through the normal server trace,
                # not a client-supplied shape or contact.
                bin_id='harbor-street:5'
                p=w.world_damage.groups[bin_id]['parts'][0]
                x,z=-7,255.4
                point=[x,.5,z-.245]
                self.assertTrue(math.isfinite(ray([x,.5,z-2],[0,0,1],p,10,ray_box)))
                old=w.world_damage.breach_epoch
                key,hp=w.world_damage.hit(p,14,'pistol',100.,point=point)
                self.assertEqual(key,bin_id)
                self.assertEqual(w.world_damage.breach_epoch,old)
                self.assertEqual(w.world_fracture_snapshot()[key],{'point':point,'cuts':[]})
                lamp=next(iter(w.street_furniture.values()))
                lid=lamp['id'];pos=lamp['position'];hit=[pos[0],pos[1]+1.6,pos[2]-.12]
                w.damage_street_furniture(lid,15,point=hit)
                self.assertEqual(w.world_fracture_snapshot()[lid]['cuts'],[])
                radar=next(g for g in w.world_damage.groups.values() if ':radar:' in g['id'])
                rid=radar['id'];rp=radar['parts'][0]
                point=[51,3,133]
                w.world_damage.hit(rp,130,'launcher',100.,point=point)
                self.assertEqual(radar['hp'],59)
                self.assertEqual(len(w.world_fracture_snapshot()[rid]['cuts']),5)
                persisted=w.world_fracture_snapshot()
            finally:w.stop_simulation()
            again=FreeWorld(root,lambda:100.,wall=lambda:0.)
            try:
                self.assertEqual(again.world_fracture_snapshot(),persisted)
                self.assertTrue(again.world_damage.repair(bin_id))
                self.assertTrue(again.repair_street_furniture(lid))
                self.assertTrue(again.world_damage.repair(rid))
                self.assertFalse(again.world_fracture_snapshot())
            finally:again.stop_simulation()
