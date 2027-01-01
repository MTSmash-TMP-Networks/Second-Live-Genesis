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

    def test_villa_gates_real_driveway_and_parking(self):
        import math
        from free_traffic import vehicle_solid_intersects
        from vehicle_service import parked_in
        from free_world import CaptureError
        w=self.world
        villa=next(r for r in self.houses if r['modelKey']=='residence-concept')
        b,size=villa['bounds'];cx=b[0]+size[0]/2;cz=b[2]+size[2]/2
        gates=list(villa['roomDoors'])
        self.assertEqual(len(gates),2)
        car=next(c for c in w.traffic.cars.values() if c['kind']=='sedan')
        bays=[p for p in w.residential_parking if p['kind']=='garage']
        self.assertEqual(len(bays),2)
        self.assertTrue(all(bay in w.traffic.service.parking for bay in bays))
        local=lambda x,z:[cx-z,cz+x]
        point=lambda x,z:[x,w.terrain.height(x,z)+.085,z]
        actor={'edit_at':0.,'position':[0,0,0]}
        for key,bay,lx in zip(gates,bays,(-2.044,2.039)):
            door=villa['roomDoors'][key];closed=door['bounds']
            x,z=local(lx,-15.35);at_gate=point(x,z)
            self.assertTrue(vehicle_solid_intersects(at_gate,math.pi/2,door,car))
            actor['position']=[x-2.,w.terrain.height(x-2.,z),z]
            self.assertEqual(w.toggle_village_door(actor,{'id':key},1.+actor['edit_at']),'Garagentor geoeffnet')
            leaf=villa['roomDoors'][key];self.assertTrue(leaf['open'])
            self.assertFalse(vehicle_solid_intersects(at_gate,math.pi/2,leaf,car))
            self.assertGreater(closed[1][1],2.)
            # Other gate remains independent.
            if key==gates[0]:self.assertFalse(villa['roomDoors'][gates[1]]['open'])
            # Closing while a vehicle is in the aperture must be rejected.
            previous=car['position'][:];previous_yaw=car['yaw']
            car.update(position=at_gate,yaw=math.pi/2)
            with self.assertRaisesRegex(CaptureError,'Garagentor durch Fahrzeug blockiert'):
                w.toggle_village_door(actor,{'id':key},1.+actor['edit_at'])
            self.assertTrue(villa['roomDoors'][key]['open'])
            # Closed with vehicle wholly inside: legal parking, no collision.
            car.update(position=point(bay['position'][0],bay['position'][2]),yaw=math.pi/2)
            self.assertIs(parked_in(car,w.traffic.service.parking),bay)
            self.assertEqual(w.toggle_village_door(actor,{'id':key},1.+actor['edit_at']),'Garagentor geschlossen')
            self.assertFalse(vehicle_solid_intersects(car['position'],car['yaw'],villa['roomDoors'][key],car))
            car.update(position=previous,yaw=previous_yaw)
            self.assertEqual(w.toggle_village_door(actor,{'id':key},1.+actor['edit_at']),'Garagentor geoeffnet')
        # Actual default sedan can traverse the complete road connector,
        # original uphill drive, courtyard and both independently opened bays.
        static=list(w.traffic.static(w))
        approach=villa['estatePaths'][0]['points']+[local(*p) for p in
                    [(-12.15,16),(-12.,-6.5),(-11.5,-8.5),(-10.,-10.),(-8.,-10.5),(-5.4,-10.5)]]
        for lx in (-2.044,2.039):
            route=approach+[local(lx-1.6,-10.9),local(lx,-12.5),local(lx,-18.19)]
            for a,c in zip(route,route[1:]):
                dist=math.dist(a,c);n=math.ceil(dist/.25);yaw=math.atan2(c[0]-a[0],c[1]-a[1])
                last=None
                for i in range(n+1):
                    x,z=[a[j]+(c[j]-a[j])*i/n for j in range(2)];pos=point(x,z)
                    if last is not None:self.assertLessEqual(abs(pos[1]-last),dist/n*.60+.015,(a,c,i))
                    last=pos[1]
                    self.assertFalse([p['id'] for p in static if vehicle_solid_intersects(pos,yaw,p,car)],(a,c,i))
        self.assertEqual(sum(pair[0].get('garage',False) for pair in self.structure.room_doors.values()),2)

    def test_sites_and_shared_interaction_damage_repair(self):
        self.assertEqual(len(self.houses),3)
        field=self.world.village.rows['football-field']
        self.assertGreater(len(field['colliders']),4)
        self.assertTrue(field.get('sign'))
        self.assertTrue(field.get('paths'))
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
            world=self.world;h=b[1]+profile['base']
            row['door']['open']=True
            for key in row.get('roomDoors',{}):self.structure.pose_room_door(key,True)
            for a,c in zip(profile['approach'],profile['approach'][1:]):
                for i in range(11):
                    lx,lz=[a[k]+(c[k]-a[k])*i/10 for k in range(2)]
                    x,z=cx+side*lz,cz-side*lx
                    self.assertFalse(world.blocked([x,h,z]),(row['id'],'approach',lx,lz,h))
            route=profile['route']
            for i,(lx,lz) in enumerate(route):
                x=cx+side*lz;z=cz-side*lx
                y=world.village.walk_height(x,z,h)
                expected=profile['base'] if i==0 else profile['steps'][i-1][-1] if i<=len(profile['steps']) else profile['upper']
                self.assertAlmostEqual(y,b[1]+expected,places=3,msg=row['id'])
                self.assertFalse(world.blocked([x,y,z]),(row['id'],lx,lz,y))
                h=y
            self.assertAlmostEqual(h,b[1]+profile['upper'])
            for lx,lz in reversed(route):
                x=cx+side*lz;z=cz-side*lx
                h=world.village.walk_height(x,z,h)
                self.assertFalse(world.blocked([x,h,z]),(row['id'],lx,lz,h))
            self.assertAlmostEqual(h,b[1]+profile['base'])
            for room_route in row['fit'].get('roomAccessRoutes',[]):
                for a,c in zip(room_route['points'],room_route['points'][1:]):
                    for i in range(21):
                        lx,lz=[a[k]+(c[k]-a[k])*i/20 for k in range(2)]
                        x,z=cx+side*lz,cz-side*lx
                        y=b[1]+room_route['floor']
                        self.assertFalse(world.blocked([x,y,z]),(row['id'],'room access',lx,lz,y))
                        self.assertAlmostEqual(world.village.walk_height(x,z,y),y,places=3)
            # Every upper-floor patch has physical support; no invisible
            # rectangular slab extends across the real staircase.
            for x0,z0,x1,z1 in profile['patches']:
                x=cx+side*(z0+z1)/2;z=cz-side*(x0+x1)/2
                self.assertAlmostEqual(world.village.walk_height(x,z,b[1]+profile['upper']),b[1]+profile['upper'],places=3)

    def test_visual_footprints_tree_clearance_and_paths(self):
        from residential_expansion import path_bounds,closest_point
        from town_growth import reserved_lots,intersects_area
        reserved=list(reserved_lots(self.profiles))
        trees=[r['bounds'] for r in self.world.village.rows.values() if r['kind']=='tree']
        walks=[p for r in self.houses for p in r['estatePaths'] if p['kind']=='sidewalk']
        self.assertEqual(len(walks),1)
        self.assertGreater(len(walks[0]['points']),3)
        for row in self.houses:
            visual=row['visualBounds']
            self.assertTrue(all(not intersects_area(visual,b,1.49) for b in reserved))
            self.assertFalse(any(intersects_area(b,t) for b in row['estateClearance'] for t in trees))
            other=[r['visualBounds'] for r in self.houses if r is not row]
            self.assertFalse(any(intersects_area(visual,b,1.49) for b in other))
            path=next(p for p in row['estatePaths'] if p['kind']=='entrance')
            self.assertFalse(any(intersects_area(path_bounds(path),b) for b in reserved+other))
            if row['fit'].get('estateFeatures'):
                features=row['fit']['estateFeatures'];self.assertIn('Mesh223',features);self.assertIn('Mesh224',features);self.assertIn('Mesh680',features)
                self.assertTrue(any(p['kind']=='driveway' for p in row['estatePaths']))
                grade=self.world.terrain.doc['estateGrade'];self.assertGreater(max(grade['heights']),500)
                self.assertEqual(len(grade['heights']),grade['size'][0]*grade['size'][1])
                continue
            self.assertAlmostEqual(path['points'][-1][1],row['door']['z'],places=4)
            self.assertLess(__import__('math').dist(path['points'][0],closest_point(path['points'][0],walks[0]['points'])),.01)
            self.assertGreaterEqual(path['width'],1.6)
            # A normal walking avatar can traverse the outdoor connector.
            for a,b in zip(path['points'],path['points'][1:]):
                for i in range(10):
                    x,z=(a[j]+(b[j]-a[j])*i/10 for j in range(2))
                    self.assertLess(abs(self.world.terrain.height(x,z)),.08)
        field=self.world.village.rows['football-field']
        self.assertFalse(any(intersects_area(b,t) for b in field['estateClearance'] for t in trees))

    def test_football_map_marker_from_authoritative_site(self):
        field=self.world.village.rows['football-field']
        location=self.world.terrain.doc['footballField']
        self.assertEqual(location['position'],field['position'])
        self.assertEqual(location['bounds'],field['bounds'])
        snapshot=self.world.window_snapshot(-1)
        self.assertEqual(snapshot['terrain']['footballField'],location)
        self.assertTrue(any(r['id']=='football-field' for r in snapshot['scenery']))
        self.load()
        self.assertEqual(self.world.terrain.doc['footballField'],location)

    def test_incomplete_estate_manifest_does_not_abort_world_start(self):
        import json
        root=Path(self.temp.name)/'optional-residential';root.mkdir()
        original=self.root/'optional-residential'
        data=json.loads((original/'manifest.json').read_text())
        record=next(r for r in data['files'] if r['file']=='residence-concept-png.glb')
        record.pop('estateGrade');record.pop('features')
        for r in data['files']:(root/r['file']).symlink_to(original/r['file'])
        (root/'manifest.json').write_text(json.dumps(data))
        profiles=load_profiles(root)
        self.assertNotIn('residence-concept',profiles)
        self.assertIn('residence-terrace',profiles)
        self.assertIn('football-field',profiles)

    def test_existing_npc_neighbourhood_preserved(self):
        import json
        from town_growth import LOTS,house,intersects_area
        # Reproduce a legacy save: all houses already built and one newly
        # imported residence was placed through the third NPC building.
        prior={k:house(self.world,k)['bounds'] for k in LOTS}
        conflict=prior['building-0-4']
        with sqlite3.connect(self.world.path) as db:
            for k in LOTS:
                project=self.world.growth.plan(k)
                state={'phase':'done','roadCount':len(project['roads']),'wood':2,'cargo':{},'work':0.}
                db.execute('INSERT OR REPLACE INTO town_projects VALUES(?,?)',(k,json.dumps(state)))
            db.execute("INSERT OR REPLACE INTO residential_sites VALUES('building-extension-1',?,?)",
                       (conflict[0][0],conflict[0][2]+conflict[1][2]/2))
        self.load()
        self.assertEqual(len(self.houses),3)
        for k,b in prior.items():
            self.assertEqual(self.world.growth.projects[k]['phase'],'done')
            self.assertEqual(self.world.village.rows[k]['bounds'],b)
            self.assertFalse(any(intersects_area(r['visualBounds'],b,1.49) for r in self.houses))
        relocated={r['id']:r['bounds'] for r in self.houses}
        self.load()
        self.assertEqual(relocated,{r['id']:r['bounds'] for r in self.houses})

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
