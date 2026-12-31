import copy
import tempfile
import sqlite3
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

    def test_upper_storeys_walk_with_normal_collision(self):
        for row in self.houses:
            b,s=row['bounds'];cx=b[0]+s[0]/2;cz=b[2]+s[2]/2;side=row['door']['side'];profile=row['fit']['nativeWalk']
            self.assertTrue(any(r['storey']==1 for r in row['rooms']))
            world=self.world;h=profile['base']
            for x0,z0,x1,z1,top in profile['steps']:
                x=cx+side*(z0+z1)/2;z=cz-side*(x0+x1)/2
                y=world.village.walk_height(x,z,h)
                self.assertAlmostEqual(y,top,places=3,msg=row['id'])
                self.assertFalse(world.blocked([x,y,z]),(row['id'],x,y,z))
                h=y
            self.assertAlmostEqual(h,profile['upper'])
            x0,z0,x1,z1,top=profile['steps'][-1]
            for offset in (.05,.15,.25,.35,.45,.6):
                x=cx+side*(z0-offset);z=cz-side*(x0+x1)/2
                self.assertAlmostEqual(world.village.walk_height(x,z,h),profile['upper'],places=3)
                self.assertFalse(world.blocked([x,h,z]),(row['id'],x,h,z))
            for x0,z0,x1,z1,top in reversed(profile['steps']):
                x=cx+side*(z0+z1)/2;z=cz-side*(x0+x1)/2
                h=world.village.walk_height(x,z,h)
                self.assertAlmostEqual(h,top,places=3,msg=row['id'])
                self.assertFalse(world.blocked([x,h,z]),(row['id'],x,h,z))

    def test_regular_server_reads_installed_asset_manifest(self):
        import server
        from unittest.mock import patch
        web=Path(self.temp.name)/'web'
        asset_root=web/'assets'/'polyhaven';asset_root.mkdir(parents=True)
        (asset_root/'residential').symlink_to(self.root/'optional-residential',target_is_directory=True)
        data=Path(self.temp.name)/'server-state';data.mkdir()
        with patch.object(server,'WEB',web):
            srv=server.create_server(port=0,data_dir=data,guest_game=True,world_capture=True)
            try:
                world=srv.RequestHandlerClass.free_world_simulation
                self.assertEqual(len([r for r in world.village.rows.values() if r.get('fit',{}).get('expansion')]),3)
                self.assertIn('football-field',world.village.rows)
            finally:srv.server_close()

    def test_saved_occupied_sites_get_alternatives(self):
        from village import Village
        from residential_expansion import house_rows,available,pitch_row
        from pathlib import Path
        import time
        w=self.world
        preferred=list(house_rows(self.profiles))
        blocker=preferred[0]['bounds']
        path=Path(self.temp.name)/'migration.sqlite'
        with sqlite3.connect(path) as db:
            db.execute('CREATE TABLE village_state(id TEXT PRIMARY KEY,hp INTEGER NOT NULL)')
            db.execute("INSERT INTO village_state VALUES('building-extension-0',-1)")
        village=Village(path,[blocker],time.monotonic,terrain=w.terrain,native_profiles=self.profiles)
        new=village.rows['building-extension-0']
        self.assertEqual(new['hp'],100)
        self.assertNotEqual(new['bounds'],blocker)
        self.assertFalse(intersects(new['bounds'],blocker))
        again=Village(path,[blocker],time.monotonic,terrain=w.terrain,native_profiles=self.profiles)
        self.assertEqual(again.rows['building-extension-0']['bounds'],new['bounds'])
if __name__=='__main__':unittest.main()
