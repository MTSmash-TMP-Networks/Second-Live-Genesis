"""Dynamic street surfacing and tyre contact at town growth milestones."""
import unittest

from vehicle_handling import TireSurface


class TownStreetTests(unittest.TestCase):
    def test_paved_segments_are_local_and_replaceable(self):
        main = {'width': 7, 'points': [[-65, -1.5], [-65, 9]]}
        doc = {'roads': [main]}
        spur = dict(kind='street', x=-70, z=6, w=10, d=5.2)
        extension = dict(kind='street', x=-72, z=13.6, w=5.2, d=10)
        atlas, remote = TireSurface(doc), TireSurface(doc)
        atlas.add_rect(-75, 15, 2, 1, 'yard')
        original = {key: list(rows) for key, rows in atlas.bins.items()}
        atlas.set_town_roads([spur])
        self.assertEqual(atlas.at(-70, 5), 'asphalt')
        self.assertEqual(atlas.at(-65, 6), 'asphalt')
        self.assertEqual(atlas.at(-72, 10), 'grass')
        self.assertEqual(remote.at(-70, 5), 'grass')
        atlas.set_town_roads([spur, extension])
        self.assertEqual(atlas.at(-72, 10), 'asphalt')
        self.assertEqual(atlas.at(-74, 15), 'yard')
        self.assertEqual(atlas.at(-74.61, 10), 'grass')
        size = sum(map(len, atlas.bins.values()))
        atlas.set_town_roads([dict(spur), dict(extension)])
        self.assertEqual(size, sum(map(len, atlas.bins.values())))
        atlas.set_town_roads([])
        self.assertEqual(atlas.bins, original)

    def test_wheels_use_only_the_completed_footprint(self):
        class Ground:
            def water(self, x, z):
                return .1 if z > 7 else 0.

            def height(self, x, z):
                return 0.

        atlas = TireSurface({})
        atlas.set_town_roads([dict(kind='street', x=-45, z=6, w=10, d=5.2)])
        self.assertEqual(atlas.wheels({}, Ground(), [-40, .085, 6], 0.),
                         ['asphalt', 'grass', 'water', 'water'])
