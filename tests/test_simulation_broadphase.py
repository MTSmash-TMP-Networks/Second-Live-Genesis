"""Static broad-phase reuse must preserve edits and moving vehicle collisions."""
import pickle
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from free_world import FreeWorld
from village_maintenance import navigation_snapshot
from village_structure import door_part
from scripts.world_tick_benchmark import run


class SimulationBroadphaseTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.now = 100.
        self.world = FreeWorld(self.directory.name, lambda: self.now)
        self.addCleanup(self.world.stop_simulation)

    def test_npc_vehicle_snapshots_read_only_ram(self):
        # NPC and vehicle transient state must not depend on database latency.
        world=self.world
        with patch('sqlite3.connect',side_effect=AssertionError('No SQL in NPC/car snapshot')):
            npcs=world.village.snapshot()
            cars=world.traffic.snapshot(world.players)
        self.assertIsInstance(npcs,list)
        self.assertIsInstance(cars,list)

    def test_car_fells_tree_without_renumbering_buildings_or_stale_walking_obstacles(self):
        world=self.world
        world._simulation_active=True
        tree=next(p for p in world.village.rows.values() if p['kind']=='tree' and p['hp']==100)
        b,s=tree['bounds']
        pos=[b[0]+s[0]/2,b[1]+.085,b[2]+s[2]/2]
        scene=world.scene_packet()
        self.assertEqual(scene['treeSlots'],sum(p['kind']=='tree' for p in world.village.rows.values()))

        def check(live):
            self.assertIs(world.scene_packet(),scene)
            self.assertEqual(any(p.get('id')==tree['id'] for p in world.collision_solids()),live)
            static,_=navigation_snapshot(world,pos)
            self.assertEqual(any(p['bounds']==tree['bounds'] for p in pickle.loads(static)['solids']),live)

        check(True)
        self.assertTrue(world.vehicle_damage_trees(pos,0.,10.))
        self.assertEqual(tree['hp'],0)
        check(False)
        world.village.regrow_at[tree['id']]=0
        world.village.next_regrow_check=0
        self.assertTrue(world.village.regrow([]))
        world.revision+=1
        check(True)

    def test_moving_doors_match_full_grid_and_preserve_old_transport_packet(self):
        world=self.world
        world._simulation_active=True
        leaf={'id':'synthetic-door','doorLeaf':True,'bounds':[[1.,0.,1.],[.25,2.,1.]],'hp':100}
        door=next(row for row in world.village.structure.rows.values()
                  if not row['door']['open'] and row['door'].get('enabled',True))
        with patch.object(world.medical,'solids',return_value=[leaf]):
            scene=world.scene_packet()
            old=world.freeze_transport_snapshot({'sceneCollision':scene})['sceneCollision']
            slot=world._scene_slots[leaf['id']]
            village_slot=world._scene_slots[door_part(door)['id']]
            self.assertTrue(world.village.set_door(door,True,self.now,world.players,world.solid_rows,world.body_box))
            leaf['bounds']=[[16.1,0.,1.],[.25,2.,1.]]
            world.invalidate_station_snapshot(world.medical,[leaf['id']],'ward')
            world.revision+=1
            with patch.object(world.village.structure,'solids',side_effect=AssertionError('full rebuild')):
                current=world.scene_packet()
                frozen=world.freeze_transport_snapshot({'sceneCollision':current})['sceneCollision']
            self.assertEqual(old['buildings'][slot]['bounds'][0][0],1.)
            self.assertEqual(old['buildings'][village_slot]['hp'],100)
            self.assertTrue(frozen['buildings'][village_slot]['collisionInactive'])
            self.assertEqual(frozen['buildings'][slot]['bounds'],leaf['bounds'])
            self.assertNotEqual(old['cells'],frozen['cells'])
            world._scene_key=None
            world.revision+=1
            rebuilt=world.scene_packet()
            self.assertEqual(frozen['buildings'],rebuilt['buildings'])
            self.assertEqual(frozen['cells'],rebuilt['cells'])

    def test_vehicle_contacts_batch_tree_and_street_damage_durably(self):
        world=self.world
        trees=[p for p in world.village.rows.values() if p['kind']=='tree' and p['hp']==100][:2]
        lamps=[p for p in world.street_furniture.values() if p['hp']==100][:2]
        self.assertEqual(len(trees),2)
        self.assertEqual(len(lamps),2)
        ids={p['id'] for p in (*trees,*lamps)}
        with patch('free_world.vehicle_solid_intersects',side_effect=lambda pos,yaw,p,vehicle:p['id'] in ids), \
             patch.object(world.village,'persist_tree_damage',wraps=world.village.persist_tree_damage) as tree_write, \
             patch.object(world,'persist_street_damage',wraps=world.persist_street_damage) as lamp_write:
            self.assertTrue(world.vehicle_damage_trees([0,0,0],0,4))
            self.assertTrue(world.vehicle_damage_street([0,0,0],0,4))
        self.assertEqual(tree_write.call_count,1)
        self.assertEqual(lamp_write.call_count,1)
        with sqlite3.connect(world.path) as db:
            for p in trees:
                self.assertEqual(p['hp'],40)
                self.assertEqual(db.execute('SELECT hp FROM village_state WHERE id=?',(p['id'],)).fetchone()[0],40)
            for p in lamps:
                self.assertEqual(p['hp'],40)
                self.assertEqual(db.execute('SELECT hp FROM street_furniture WHERE id=?',(p['id'],)).fetchone()[0],40)

    def test_vehicle_hits_on_multiple_service_parts_batch_persistence(self):
        world=self.world
        damage=world.service_damage
        parts=[(service,p) for service,p in damage.parts() if p.get('hp',100)==100][:2]
        self.assertEqual(len(parts),2)
        ids={p['id'] for _,p in parts}
        # Supply two nearby candidate rows; this test targets batching,
        # while the separate spatial-index test checks candidate rejection.
        candidates=[{'bounds':p['bounds'],'service':service,'part':p} for service,p in parts]
        with patch.object(damage._hit_index,'nearby',return_value=candidates), \
             patch('free_traffic.vehicle_solid_intersects',side_effect=lambda pos,yaw,p,vehicle:p['id'] in ids), \
             patch('free_traffic.service_contact',return_value=False), \
             patch.object(damage,'save_many',wraps=damage.save_many) as writes:
            self.assertTrue(damage.collision([0,0,0],0,25,self.now))
        self.assertEqual(writes.call_count,1)
        with sqlite3.connect(world.path) as db:
            for service,p in parts:
                self.assertEqual(p['hp'],75)
                self.assertEqual(db.execute('SELECT hp FROM service_parts WHERE id=?',(damage.key(service,p),)).fetchone()[0],75)

    def test_vehicle_fence_contacts_batch_persisted_damage(self):
        world=self.world
        parts=[{'id':'unit-fence-a','asset':'construction-fence','hp':100,'yaw':0.},
               {'id':'unit-fence-b','asset':'construction-fence','hp':100,'yaw':0.}]
        world.village.construction={'parts':parts,'colliders':[dict(p) for p in parts]}
        world.construction_key='unit-test'
        with sqlite3.connect(world.path) as db:
            db.execute('CREATE TABLE IF NOT EXISTS construction_damage(site TEXT,id TEXT,hp INTEGER,PRIMARY KEY(site,id))')
            db.execute('CREATE TABLE IF NOT EXISTS construction_fall(site TEXT,id TEXT,sign INTEGER,PRIMARY KEY(site,id))')
        with patch('free_world.vehicle_solid_intersects',return_value=True), \
             patch.object(world.maintenance,'damaged'), \
             patch.object(world,'persist_construction_damage',wraps=world.persist_construction_damage) as write:
            self.assertTrue(world.vehicle_damage_construction([0,0,0],0.,3.))
        self.assertEqual(write.call_count,1)
        with sqlite3.connect(world.path) as db:
            for p in parts:
                self.assertEqual(p['hp'],40)
                self.assertEqual(db.execute('SELECT hp FROM construction_damage WHERE site=? AND id=?',
                                            ('unit-test',p['id'])).fetchone()[0],40)

    def test_hospital_door_pose_invalidates_shared_vehicle_hit_index(self):
        world=self.world
        medical=world.medical
        damage=world.service_damage
        self.assertIsNotNone(damage._hit_topology)
        fixture={'id':'index-test-door','door':{'open':False},'parts':[]}
        medical.interior_states[fixture['id']]={'closed':[],'open':[]}
        self.assertTrue(medical.set_interior_door(fixture,True))
        self.assertIsNone(damage._hit_topology)
        with patch('free_traffic.service_contact',return_value=False):
            self.assertFalse(damage.collision([1000.,0.,1000.],0.,25,self.now))
        self.assertIsNotNone(damage._hit_topology)

    def test_distant_car_does_not_scan_unrelated_hospital_parts(self):
        damage=self.world.service_damage
        # The existing index should reject the entire hospital, so the exact
        # (costly) collision test must never run for a distant vehicle.
        with patch('free_traffic.vehicle_solid_intersects',
                   side_effect=AssertionError('Distant car scanned hospital geometry')), \
             patch('free_traffic.service_contact',return_value=False):
            self.assertFalse(damage.collision([1000.,0.,1000.],0.,25,self.now))

    def test_shot_occluders_preserve_doors_without_scanning_damage_cells(self):
        medical=self.world.medical
        bounds=lambda x: [[x,0.,0.],[.5,2.,.5]]
        damage=[{'id':'damage-'+str(i),'bounds':bounds(i*.1),
                 'hp':100,'hospitalDamage':True} for i in range(2500)]
        permanent={'id':'permanent','bounds':bounds(5.),'hp':100}
        furniture={'id':'furniture','bounds':bounds(7.),'hp':100}
        swing={'id':'swing','bounds':bounds(8.),'hp':100}
        medical.interior_static=damage+[permanent]
        medical.interior=[
            {'id':'damaged','parts':[furniture],'door':{'open':False}},
            {'id':'swing-door','door':{'open':False}},
        ]
        medical.interior_states={
            'damaged':{'static':damage},
            'swing-door':{'closed':[swing],'open':[]},
        }
        medical.prepare_shot_occluders()
        def old():return [p['id'] for p in medical.interior_solids()
                           if not p.get('hospitalDamage')]
        def new():return [p['id'] for p in medical.shot_occluders()]
        self.assertEqual(new(),old())
        self.assertEqual(new(),['permanent','furniture','swing'])
        self.assertEqual(len(medical._shot_occluder_architecture),1)
        medical.interior[1]['door']['open']=True
        self.assertEqual(new(),old())
        self.assertEqual(new(),['permanent','furniture'])
        furniture['hp']=0
        self.assertEqual(new(),old())
        self.assertEqual(new(),['permanent'])

    def test_cosmetic_bullet_hits_preserve_scene_packet_until_real_destruction(self):
        world=self.world
        scene=world.scene_packet()
        epoch=scene['epoch']
        shot={'origin':[0.,1.58,0.],'direction':[0.,0.,-1.],'distance':2.}
        world.record_impact('terrain','terrain','terrain',shot,1)
        self.assertIs(world.scene_packet(),scene,
                      'A mark alone must never reassemble all hospital collision bins')
        self.assertEqual(world._scene_epoch,epoch)
        service,part=next((service,part) for service,part in world.service_damage.parts()
                          if part.get('hp',100)==100)
        world.service_damage.hit_part(service,part,25,self.now)
        self.assertEqual(part['hp'],75)
        self.assertIs(world.scene_packet(),scene,
                      'A surviving wall retains the same physical collision volumes')
        world.service_damage.hit_part(service,part,100,self.now)
        self.assertEqual(part['hp'],0)
        changed=world.scene_packet()
        self.assertIsNot(changed,scene,
                         'Actual structural destruction must invalidate the collision grid')
        self.assertGreater(changed['epoch'],epoch)

    def test_scheduled_ticks_and_walk_share_static_index(self):
        world = self.world
        world._simulation_active = True
        with patch.object(world, 'exterior_solid_rows', wraps=world.exterior_solid_rows) as rows:
            first = world.collision_solids()
            for _ in range(3):
                self.now += .05
                world.tick_village(self.now)
                self.assertIs(world.walk_solids(), first)
            self.assertEqual(rows.call_count, 1, 'unchanged geometry must not be reindexed each tick/input')

    def test_door_and_damage_invalidate_immediately(self):
        world = self.world
        world._simulation_active = True
        first = world.collision_solids()
        building = next(iter(world.village.structure.rows.values()))
        self.assertTrue(world.village.set_door(building, True, self.now, world.players,
                                              world.solid_rows, world.body_box))
        opened = world.walk_solids()
        self.assertIsNot(opened, first)
        self.assertFalse(any(row.get('doorLeaf') and row.get('building') == building['id'] for row in opened))
        fixture = next(iter(world.street_furniture.values()))
        self.assertTrue(world.damage_street_furniture(fixture['id'], 100))
        damaged = world.collision_solids()
        self.assertIsNot(damaged, opened)
        self.assertNotIn(fixture, damaged)

    def test_publishing_already_indexed_door_does_not_rebuild_or_hide_stale_geometry(self):
        world=self.world
        world._simulation_active=True
        first=world.collision_solids()
        row=next(iter(world.village.structure.rows.values()))
        self.assertTrue(world.village.set_door(row,True,self.now,world.players,world.solid_rows,world.body_box))
        opened=world.collision_solids()
        self.assertIsNot(first,opened)
        with patch.object(world,'exterior_solid_rows',side_effect=AssertionError('redundant rebuild')):
            world.publish_village_door_revision()
            self.assertIs(world.collision_solids(),opened)
        # An index from before a door change must still be invalidated.
        world.village.door_revision+=1
        world.publish_village_door_revision()
        self.assertIsNot(world.collision_solids(),opened)

    def test_destructive_vehicle_contact_does_not_rebuild_full_scene_twice(self):
        # A lamp crash historically rebuilt the six-floor world index via
        # collision_solids(), then invoked SolidIndex.__setitem__ on a slice
        # and rebuilt it a second time before the car was allowed to move.
        from free_traffic import SolidIndex
        world = self.world
        world._simulation_active = True
        traffic = world.traffic
        car = next(iter(traffic.cars.values()))
        car['owner'] = 'collision-test'
        lamp = next(iter(world.street_furniture.values()))
        static = world.collision_solids()
        count = [0]
        original_rebuild = SolidIndex.rebuild

        def counted(index,previous=None):
            count[0] += 1
            return original_rebuild(index,previous)

        def knock(*_args):
            return world.damage_street_furniture(lamp['id'], 100)

        with patch.object(SolidIndex, 'rebuild', counted), \
             patch.object(traffic, 'collision', return_value=25), \
             patch.object(traffic, 'occupied', return_value=False), \
             patch.object(traffic, 'pedestrian_contact', return_value=6.), \
             patch.object(world, 'vehicle_damage_structure', return_value=False), \
             patch.object(world, 'vehicle_damage_trees', return_value=False), \
             patch.object(world, 'vehicle_damage_construction', return_value=False), \
             patch.object(world, 'vehicle_damage_street', side_effect=knock):
            allowed, speed = traffic.player_impact(world, car, car['position'], car['yaw'], 6., static, self.now)

        self.assertTrue(allowed)
        self.assertGreater(speed, 0)
        self.assertEqual(count[0], 1, 'A broken lamp must not rebuild the hospital index twice')
        self.assertNotIn(lamp, static, 'The same simulation tick must see fallen furniture collision removed')
        self.assertEqual(static.zones, world.collision_solids().zones)
        for zone,expected in zip(static.zones,world.collision_solids().zones):
            self.assertIs(zone,expected)
            self.assertEqual(zone.bounds,expected.bounds)

    def test_manual_world_edits_stay_fresh(self):
        world = self.world
        first = world.collision_solids()
        part = next(iter(world.street_furniture.values()))
        part['hp'] = 0  # Direct fixtures intentionally do not emit a revision.
        self.assertNotIn(part, world.walk_solids())
        self.assertIsNot(first, world.collision_solids())

    def test_moving_services_remain_live_with_unchanged_static_index(self):
        world = self.world
        world._simulation_active = True
        first = world.collision_solids()
        for service in (world.traffic.service, world.medical):
            position = service.position[:]
            self.assertTrue(world.traffic.walk_blocked(position))
            service.position = [position[0] + 20., position[1], position[2] + 20.]
            self.assertFalse(service.blocks(*world.body_box(position)))
            self.assertTrue(service.blocks(*world.body_box(service.position)))
            self.assertIs(world.collision_solids(), first)
            service.position = position

    def test_clustered_traffic_keeps_live_behaviour_with_fresh_index(self):
        for weather in ('rain', 'snow'):
            with self.subTest(weather=weather):
                args = dict(frames=40, clustered=True, weather=weather)
                cached, fresh = run(**args), run(fresh_solids=True, **args)
                self.assertEqual(cached['stateSha256'], fresh['stateSha256'])
                self.assertGreaterEqual(cached['fixture']['weatherConditions'][weather],.3)
                self.assertLessEqual(cached['cpuTick']['p99Ms'],cached['cpuTick']['maxMs'])
                self.assertLessEqual(cached['tick']['p95Ms'], cached['tick']['p99Ms'])
                self.assertLessEqual(cached['tick']['p99Ms'], cached['tick']['maxMs'])

    def test_cached_and_fresh_movement_have_identical_result(self):
        cached, fresh = run(40), run(40, fresh_solids=True)
        self.assertEqual(cached['stateSha256'], fresh['stateSha256'])
        self.assertEqual(cached['walkCorrections'], 0)
        self.assertGreater(cached['vehicleDisplacementMeters'], 1.)
        # Hafenblick adds four guests waiting in the village (the other
        # two start indoors) and one coach for the second bus line.
        self.assertEqual(cached['fixture']['npcs'], 25)
        # This fixture loads no optional vehicle pack or parked Titan.
        self.assertEqual(cached['fixture']['vehicles'], 22)
        self.assertEqual(cached['fixture']['fireEngines'], 2)
        self.assertEqual(cached['fixture']['policeVehicles'], 4)


if __name__ == '__main__':unittest.main()
