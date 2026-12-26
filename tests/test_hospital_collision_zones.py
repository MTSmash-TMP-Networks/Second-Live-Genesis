import unittest
from types import SimpleNamespace
from unittest.mock import Mock

from free_traffic import SolidIndex, ZonedSolidIndex, HospitalSolidIndex, nearby_solids, nearby_collision_volume
from free_world import FreeWorld


def row(ident, x, y, z, size=(2., 2., 2.)):
    return {'id': ident, 'bounds': [[x, y, z], list(size)], 'hp': 100}


class HospitalCollisionZoneTest(unittest.TestCase):
    def test_open_door_moves_between_cells_and_bands_without_rebuilding_six_floors(self):
        door=dict(row('door',1.,1.,1.),doorLeaf=True)
        other=row('other',1.,1.,1.)
        world=FreeWorld.__new__(FreeWorld)
        world.medical=SimpleNamespace(solids=Mock(return_value=[door,other]))
        before=world.hospital_collision_index()
        self.assertEqual(before.nearby(1.,1.,2.,2.),[door,other])
        self.assertEqual(before.nearby_volume([1.,1.,1.],[1.,1.,1.]),[door,other])
        door['bounds']=[[9.,5.,1.],[2.,2.,2.]]
        world.invalidate_station_snapshot(world.medical,['door'],'ward')
        after=world.hospital_collision_index()
        self.assertEqual(world.medical.solids.call_count,1)
        self.assertEqual(after.nearby(1.,1.,2.,2.),[other])
        self.assertEqual(after.nearby_volume([9.,5.,1.],[1.,1.,1.]),[door])
        self.assertEqual(after.nearby_volume([9.,1.,1.],[1.,1.,1.]),[])
        self.assertEqual(after.nearby(0.,0.,12.,4.),[door,other])
        self.assertEqual(before.bins[(0,0)],['door','other'])
        self.assertEqual(before.volume_bins[(0,0,0)],[0,1])
        self.assertIsNone(after.moved_doors(['other']))

    def test_hot_cells_still_filter_exact_bounds_after_motion_and_rebuild(self):
        a,b,c=row('z',1.,.1,1.),row('a',4.,.1,1.),row('b',1.,2.6,1.)
        for index in (SolidIndex([a,b,c]),HospitalSolidIndex([a,b,c])):
            self.assertEqual(index.nearby(1.,1.,2.,2.),[a,c])
            self.assertEqual(index.nearby(4.,1.,5.,2.),[b])
            self.assertEqual(index.nearby(1.,1.,5.,2.),[a,b,c])
            if isinstance(index,HospitalSolidIndex):
                self.assertEqual(index.nearby_volume([1.,1.,1.],[1.,.5,1.]),[a])
                self.assertEqual(index.nearby_volume([1.,2.7,1.],[1.,.5,1.]),[c])
            index[0]=row('z',-28.,0.,1.)
            self.assertEqual(index.nearby(1.,1.,2.,2.),[c])
            if isinstance(index,HospitalSolidIndex):
                self.assertEqual(index.nearby_volume([1.,1.,1.],[1.,.5,1.]),[])
                self.assertEqual(index.nearby_volume([-28.,1.,1.],[1.,.5,1.]),[index[0]])

    def test_hospital_shots_use_shared_polygons_and_preserve_legacy_ids(self):
        import math
        from hospital_damage import partition_facade, split_structure_cells
        from service_damage import ServiceDamage
        from village_structure import prism_ray, walker_overlap, construction_support

        wall={**row('hospital:shell-1:storey-1',0.,0.,0.,(3.,2.,.2)),
              'nativeShell':True,'solid':True,'constructionTile':True,'cabinTile':True}
        parts=split_structure_cells([wall])
        ids=[p['id'] for p in parts]
        partition_facade(parts)
        self.assertEqual([p['id'] for p in parts],ids)
        self.assertTrue(all(p['legacyDamageId']==wall['id'] for p in parts))
        self.assertTrue(all(3<=len(p['pieces'][0]['poly'])<=12 for p in parts))
        service=SimpleNamespace(station={'parts':parts},manualCar=True)
        damage=ServiceDamage.__new__(ServiceDamage)
        damage.world=SimpleNamespace(traffic=SimpleNamespace(service=None),medical=service,
                                     revision=0,visual_revision=Mock(),clear_impacts=Mock())
        damage._hit_topology=None
        damage.repair_due={}
        direction=[0.,0.,-1.]
        def shoot(x,y):
            return damage.hit_test([x,y,1.],direction,2.,None)[3]
        counts=set()
        samples={}
        for i in range(30):
            for j in range(20):
                x,y=i*.1+.05,j*.1+.05
                hit=[p for p in parts if math.isfinite(prism_ray([x,y,1.],direction,p,2.))]
                self.assertEqual(len(hit),1)
                self.assertIs(shoot(x,y),hit[0])
                samples[hit[0]['id']]=(x,y)
                if i==9:counts.add(hit[0]['id'])
        self.assertGreater(len(counts),2)  # boundaries are not a square grid
        self.assertIsNone(shoot(3.1,.5))
        target=shoot(.5,.5)
        for hp in (75,50,25,0):
            damage.hit_part(service,target,25,1.,persist=False)
            self.assertEqual(target['hp'],hp)
            self.assertIs(shoot(.5,.5),target if hp else None)
        for p in parts:
            if p is not target:self.assertIs(shoot(*samples[p['id']]),p)
        target['hp']=100
        self.assertIs(shoot(.5,.5),target)
        self.assertTrue(walker_overlap([.45,.4,.05],[.1,.3,.1],target))
        self.assertGreater(construction_support(target,.5,.1,3.),.4)
        self.assertEqual(construction_support(target,3.2,.1,3.),-math.inf)

    def test_exact_queries_preserve_order_across_zone_boundaries(self):
        outside = [row('lamp', 0., 0., 0.), row('road-edge', 30., 0., 0.)]
        hospital = [row('wall', 30., 0., 0.), row('upper-floor', 30., 9., 0.)]
        reference = SolidIndex(outside + hospital)
        zones = ZonedSolidIndex(SolidIndex(outside), SolidIndex(hospital))
        self.assertEqual(list(zones), list(reference))
        for query in [(-1., -1., 4., 4.), (29., -1., 33., 3.),
                      (-150., -150., 150., 150.), (80., 80., 90., 90.)]:
            self.assertEqual(zones.nearby(*query), reference.nearby(*query))
        self.assertEqual(nearby_solids(zones, [29., 0., -1.], [4., 1., 4.]),
                         nearby_solids(reference, [29., 0., -1.], [4., 1., 4.]))

    def test_height_bands_keep_cross_floor_parts_and_exact_contacts(self):
        from village_structure import walker_overlap
        outside = [row('street', 30., 0., 0.)]
        clinic = [row('ground', 30., 0., 0.), row('upper', 30., 9., 0.),
                  row('stairs', 30., 2., 0., (2., 8., 2.))]
        ref = SolidIndex(outside + clinic)
        zones = ZonedSolidIndex(SolidIndex(outside), HospitalSolidIndex(clinic))
        for y in (0., 2., 3.9, 4., 7., 9., 12.):
            b, d = [30.5, y, .5], [.5, 1.6, .5]
            expected = [p for p in nearby_solids(ref, b, d, .001) if walker_overlap(b, d, p)]
            candidates = nearby_collision_volume(zones, b, d, .001)
            self.assertEqual([p for p in candidates if walker_overlap(b, d, p)], expected)
        self.assertNotIn(clinic[1], nearby_collision_volume(zones, [30., 0., 0.], [2., 2., 2.]))
        self.assertIn(clinic[2], nearby_collision_volume(zones, [30., 7., 0.], [2., 2., 2.]))

    def test_hospital_index_not_rebuilt_by_exterior_revision(self):
        world = FreeWorld.__new__(FreeWorld)
        world._simulation_active = True
        world.revision = 1
        world.village = SimpleNamespace(door_revision=0)
        world.clock = lambda: 0.
        clinic = [row('hospital:wall', 30., 0., 0.)]
        street = [row('lamp', 0., 0., 0.)]
        world.medical = SimpleNamespace(solids=Mock(side_effect=lambda: list(clinic)))
        world.exterior_solid_rows = lambda: iter(street)
        first = world.collision_solids()
        street.clear()
        world.revision += 1
        second = world.collision_solids()
        self.assertIs(first.zones[1], second.zones[1])
        self.assertEqual(world.medical.solids.call_count, 1)
        self.assertEqual(second.nearby(-1., -1., 3., 3.), [])
        self.assertEqual(second.nearby(29., -1., 34., 3.), clinic)

        world.invalidate_station_snapshot(world.medical, ['hospital:wall'], collision=False)
        world.revision += 1
        self.assertIs(world.collision_solids().zones[1], second.zones[1])

        clinic.clear()
        world.invalidate_station_snapshot(world.medical, ['hospital:wall'])
        world.revision += 1
        third = world.collision_solids()
        self.assertIsNot(third.zones[1], second.zones[1])
        self.assertEqual(third.nearby(29., -1., 34., 3.), [])
        self.assertEqual(world.medical.solids.call_count, 2)

    def test_navigation_reuses_hospital_bytes_after_exterior_change(self):
        from village_maintenance import FootSnapshotPreparation
        part = row('hospital:floor', 30., 0., 0.)
        index = HospitalSolidIndex([part])
        medical = SimpleNamespace(station={'bounds': part['bounds'], 'parts': []},
                                  interior=[{}], interior_solids=Mock(return_value=[part]))
        world = SimpleNamespace(medical=medical, revision=1,
            hospital_collision_index=lambda: index, exterior_solid_rows=lambda: iter(()),
            village=SimpleNamespace(door_revision=0, structure=SimpleNamespace(rows={}, colliders={}),
                                    construction_solids=lambda: iter(())),
            terrain=SimpleNamespace(doc={'heights': [0]}))
        def prepare(destination):
            prep = FootSnapshotPreparation(world, destination, {'destination': destination})
            for _ in range(100):
                prep.advance(.1)
                if prep.done:
                    break
            self.assertTrue(prep.done)
            return prep.value
        first = prepare([30., 0., 0.])
        world.revision += 1
        second = prepare([30., 0., 0.])
        self.assertEqual(len(first[2]), 2)
        self.assertIs(first[2][0][2], second[2][0][2])
        self.assertIs(first[2][1][2], second[2][1][2])
        self.assertEqual(medical.interior_solids.call_count, 1)
        distant = prepare([-140., 0., 0.])
        self.assertEqual(distant[2], ())

    def test_route_reads_cached_membership_in_order_without_a_full_hospital_query(self):
        import pickle
        from village_maintenance import FootSnapshotPreparation
        parts = [row('ward'+str(i), float(i), 0., 0.) for i in range(120)]
        hospital = HospitalSolidIndex(parts)
        hospital.nearby = Mock(side_effect=AssertionError('unbounded room sort'))
        exterior = SolidIndex([row('lamp', 4., 0., 2.)])
        world = SimpleNamespace(medical=SimpleNamespace(station=None), revision=1,
            hospital_collision_index=lambda: hospital,
            exterior_solid_rows=Mock(return_value=[row('replacement', 4., 0., 2.)]),
            _solid_key=(1, 0), _solid_index=ZonedSolidIndex(exterior, hospital),
            village=SimpleNamespace(door_revision=0, structure=SimpleNamespace(rows={}, colliders={}),
                                    construction_solids=lambda: iter(())),
            terrain=SimpleNamespace(doc={'heights': [0]}))
        def ids():
            prep=FootSnapshotPreparation(world,[0.,0.,0.],{})
            while not prep.done:prep.advance(.1)
            batches=[pickle.loads(data) for _,_,data in prep.value[2]]
            self.assertLessEqual(max(map(len,batches)),32)
            return [r['id'] for batch in batches for r in batch]
        selected=[p['id'] for p in parts[:87]]
        self.assertEqual(ids(),['lamp',*selected])
        world.exterior_solid_rows.assert_not_called()
        world.village.door_revision += 1
        self.assertEqual(ids(),['replacement',*selected])
        world.exterior_solid_rows.assert_called_once()

    def test_refresh_updates_current_ids_and_preserves_old_zone(self):
        clinic = SolidIndex([row('hospital:door', 30., 0., 0.)])
        current = ZonedSolidIndex(SolidIndex([row('lamp', 0., 0., 0.)]), clinic)
        replacement = ZonedSolidIndex(SolidIndex([row('fence', 6., 0., 0.)]), clinic)
        current.replace_from(replacement)
        self.assertEqual(current.nearby(-1., -1., 3., 3.), [])
        self.assertEqual([r['id'] for r in current.nearby(5., -1., 9., 3.)], ['fence'])
        self.assertIs(current.zones[1], clinic)


if __name__ == '__main__':
    unittest.main()
