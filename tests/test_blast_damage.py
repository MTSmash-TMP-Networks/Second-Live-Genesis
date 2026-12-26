"""Free World splash damage, cover and persistence use live world geometry."""
import tempfile
import unittest

import free_combat
import house_fire
from free_traffic import HospitalSolidIndex
from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR


class BlastDamageTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = tmp.name
        self.w = w = self.world()
        w._simulation_active = True
        w.enter('a', {'slot':0,'nickname':'a','avatar':DEFAULT_AVATAR})
        w.village.npcs.clear()
        w.traffic.cars.clear()
        self.actor = w.players['a']
        self.actor.update(shield=0.,position=[0.,0.,0.],weapon='launcher')

    def world(self):
        world = FreeWorld(self.path,lambda:100.,wall=lambda:200.)
        self.addCleanup(world.stop_simulation)
        return world

    def launch(self,origin,direction):
        self.actor['position'] = [origin[0],origin[1]-1.58,origin[2]]
        shot,contact = self.w._trace_shot('a','launcher',origin,direction)
        free_combat.launch(self.w,'a',self.actor,shot,contact,110.)
        return contact

    def test_direct_and_adjacent_blocks_once_behind_wall_protected(self):
        for i,cell in enumerate(([6,0,-1],[6,0,1],[9,0,-1],[6,0,12])):
            self.w.build('a',self.actor,{'cell':cell,'dims':[1,4,2]},100.+i)
        self.assertEqual(self.launch([0.,1.58,0.],[1.,0.,0.]).kind,'block')
        self.assertTrue(all(b['hp']==100 for b in self.w.blocks.values()))
        free_combat.settle_blasts(self.w,112.)
        self.assertEqual([(b['hp'],b['version']) for b in self.w.blocks.values()],
                         [(0,1),(0,1),(100,0),(100,0)])

    def test_moved_direct_target_cannot_receive_stale_contact(self):
        self.w.build('a',self.actor,{'cell':[6,0,-1],'dims':[1,4,2]},100.)
        block = self.launch([0.,1.58,0.],[1.,0.,0.]).entity
        self.w.relocate('a',self.actor,{'id':block['id'],'version':0,'cell':[6,0,3],'dims':[1,4,2]},110.01)
        free_combat.settle_blasts(self.w,112.)
        self.assertEqual((block['hp'],block['version']),(100,1))

    def test_facade_local_falloff_and_saved_damage(self):
        row = next(iter(self.w.village.structure.rows.values()))
        b,s = row['bounds']
        direct = self.launch([b[0]-7.,1.58,b[2]+s[2]*.4],[1.,0.,0.])
        self.assertEqual(direct.kind,'scenery')
        free_combat.settle_blasts(self.w,112.)
        self.assertLessEqual(len(row['damage']),25)
        self.assertEqual(row['damage'][str(direct.entity['index'])],4)
        self.assertTrue(any(0<stage<4 for stage in row['damage'].values()))
        self.assertTrue(all(p['hp']==100 for p in self.w.village.structure.by_building[row['id']]
                            if p.get('furniture')))
        self.assertIn(row['id'],self.w.maintenance.quiet)
        self.assertEqual(self.world().village.structure.rows[row['id']]['damage'],row['damage'])

    def test_service_cells_save_and_schedule_repairs_without_penetration(self):
        parts = {p['id']:p for p in self.w.medical.station['parts']}
        previous = self.w.hospital_collision_index()
        b,_ = parts['hospital:back']['bounds']
        self.launch([b[0]+1.5,1.58,b[2]-7.],[0.,0.,1.])
        free_combat.settle_blasts(self.w,112.)
        self.assertEqual(parts['hospital:back']['hp'],0)
        roof = parts['hospital:roof']
        self.assertTrue(0<roof['hp']<100)
        self.assertIn(roof['id'],self.w.service_damage.repair_due)
        self.assertEqual(parts['hospital:side--1']['hp'],100)
        self.assertEqual(self.w._hospital_index_key,self.w._hospital_collision_epoch)
        after = self.w.hospital_collision_index()
        self.assertIn('hospital:back',previous._order)
        self.assertNotIn('hospital:back',after._order)
        saved = next(p for p in self.world().medical.station['parts'] if p['id']==roof['id'])
        self.assertEqual(saved['hp'],roof['hp'])
        self.assertIn('hospital',self.w.house_fires)
        self.assertFalse(self.w.service_damage.repair_parts(self.w.medical,[parts['hospital:back']]))
        house_fire.extinguish(self.w,'hospital',113.)
        self.assertTrue(self.w.service_damage.repair_parts(self.w.medical,[parts['hospital:back']]))
        self.assertIn('hospital:back',self.w.hospital_collision_index()._order)
        self.assertNotIn('hospital:back',after._order)

    def test_removed_cells_preserve_order_and_future_door_motion(self):
        rows = [dict(id=str(i),hp=100,bounds=[[i*2.,i*1.,0.],[3.,5.,1.]]) for i in range(12)]
        door = rows[6]
        door['doorLeaf'] = True
        original = HospitalSolidIndex(rows)
        previous_bins = {cell:ids[:] for cell,ids in original.volume_bins.items()}
        destroyed = [rows[1],rows[3],rows[9]]
        for part in destroyed:part['hp']=0
        self.assertIsNone(original.without_destroyed([dict(rows[1])]))
        self.assertIsNone(original.without_destroyed([door]))
        compact = original.without_destroyed(destroyed)
        self.assertEqual(original.volume_bins,previous_bins)
        self.assertIn('1',original.bins[(0,0)])
        expected = HospitalSolidIndex([p for p in rows if p['hp']])
        self.assertEqual(compact.bins,expected.bins)
        self.assertEqual(compact.volume_bins,expected.volume_bins)
        self.assertEqual(compact._order,expected._order)
        door['bounds'] = [[0.,1.,0.],[2.,2.,1.]]
        moved = compact.moved_doors(['6'])
        self.assertEqual(moved.nearby_volume([0.,1.,0.],[1.,1.,1.]),[rows[0],door])
        self.assertEqual(compact.nearby_volume([0.,1.,0.],[1.,1.,1.]),[rows[0]])

    def test_airburst_hits_nearby_tree_and_lamp_without_direct_scenery_hit(self):
        lamp = next(iter(self.w.street_furniture.values()))
        tree = next(p for p in self.w.village.rows.values() if p['kind']=='tree')
        lamp['bounds'] = [[0.,0.,.75],[.2,3.,.2]]
        tree['bounds'] = [[0.,0.,-3.],[.3,4.,.3]]
        self.w.revision+=1
        self.actor['position'] = [-8.,0.,0.]
        free_combat._blast(self.w,'a',self.actor,[0.,1.58,0.],[-8.,1.58,0.],[1.,0.,0.],None,111.)
        self.assertEqual(lamp['hp'],0)
        self.assertTrue(0<tree['hp']<100)
        saved = self.world()
        self.assertEqual(saved.street_furniture[lamp['id']]['hp'],0)
        self.assertEqual(saved.village.rows[tree['id']]['hp'],tree['hp'])

    def test_group_gap_and_polygon_use_actual_surfaces(self):
        group = {'pieces':[{'bounds':[[-4,0,0],[1,1,1]]},{'bounds':[[2,0,0],[1,1,1]]}]}
        self.assertEqual(free_combat._surface_point([0,.5,0],group),[2,.5,0])
        triangle = {'bounds':[[0,0,0],[2,2,1]],'axes':[0,1,2],'poly':[(0,0),(2,0),(0,2)]}
        self.assertEqual(free_combat._surface_point([2,2,-1],triangle),[1,1,0])
        self.assertEqual(free_combat._surface_point([.5,.5,-1],triangle),[.5,.5,0])
