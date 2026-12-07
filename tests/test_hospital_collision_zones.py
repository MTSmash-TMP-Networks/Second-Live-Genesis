import unittest
from types import SimpleNamespace
from unittest.mock import Mock

from free_traffic import SolidIndex, ZonedSolidIndex, HospitalSolidIndex, nearby_solids, nearby_collision_volume
from free_world import FreeWorld


def row(ident, x, y, z, size=(2., 2., 2.)):
    return {'id': ident, 'bounds': [[x, y, z], list(size)], 'hp': 100}


class HospitalCollisionZoneTest(unittest.TestCase):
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
