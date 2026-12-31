import copy
import tempfile
import unittest
from pathlib import Path
from free_world import FreeWorld
from residential_expansion import load_profiles
from village_structure import BURNED_OUT, DOOR_INDEX, prism_overlap
from park_life import intersects

class ResidentialExpansionTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root=Path(__file__).resolve().parents[1]
        self.profiles=load_profiles(self.root/'optional-residential')
        self.assertEqual(len(self.profiles),4)
        self.load()

    def load(self):
        self.world=FreeWorld(self.temp.name,native_buildings={'village':self.profiles})
        self.structure=self.world.village.structure
        self.houses=[r for r in self.structure.rows.values() if r.get('fit',{}).get('expansion')]

    def test_sites_and_shared_interaction_damage_repair(self):
        self.assertEqual(len(self.houses),3)
        field=self.world.village.rows['football-field']
        self.assertGreater(len(field['colliders']),4)
        for row in self.houses:
            self.assertTrue(row['door']['usable'])
            self.assertTrue(row['door']['enabled'])
            self.assertGreater(len(row['interior']),5)
            self.assertTrue(row['rooms'])
            self.assertTrue(self.structure.toggle_light(row,row['rooms'][0]))
            ident=row['id']
            row['door']['open']=True
            door=row['door']
            # Centre of player crosses the actual opened doorway, not
            # just the entrance sign or an unrelated front wall.
            end=door['bounds'][0][0]+door['bounds'][1][0]+.55
            for i in range(13):
                x=door['front']-.75+(end-door['front']+.75)*i/12
                self.assertFalse(any(prism_overlap([x-.20,door['floor']+.015,door['z']-.20],[.40,1.58,.40],p)
                                     for p in self.structure.colliders[ident]),(ident,x))
            part=self.structure.parts[ident+':'+str(DOOR_INDEX)]
            self.structure.damage(part,4)
            self.assertTrue(row['door']['open'])
            self.assertEqual(self.structure.parts[part['id']]['hp'],0)
            self.assertTrue(any(p['id']==part['id'] for p in self.structure.by_building[ident]))
        self.load()
        for row in self.houses:
            self.assertTrue(row['roomLights']['0'])
            self.assertEqual(self.structure.parts[row['id']+':'+str(DOOR_INDEX)]['hp'],0)
            self.structure.repair(self.structure.parts[row['id']+':'+str(DOOR_INDEX)],whole=True)
            self.assertEqual(self.structure.parts[row['id']+':'+str(DOOR_INDEX)]['hp'],100)
        self.assertTrue(all(not intersects(a['bounds'],b['bounds']) for a in self.houses for b in self.houses if a is not b))
        # Field geometry only: no collider covers the playing area as a slab.
        mid=field['position']
        self.assertFalse(any(prism_overlap([mid[0]-.2,.15,mid[2]-.2],[.4,1.6,.4],p) for p in field['colliders']))
        self.assertTrue(all(p['id'] in self.world.world_damage.groups for p in field['colliders']))

if __name__=='__main__':unittest.main()
