"""Verify the painted spaces against the actual village and vehicle geometry."""
import math
import tempfile
import unittest

from free_world import FreeWorld
from residential_parking import growth_bay, residential_bays
from test_house_routes import route_houses
from town_growth import LOTS, intersects_area, road_box
from village import ROADS


class ResidentialParkingTests(unittest.TestCase):
    def world(self, native=False):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        models = {'village': route_houses()} if native else {}
        world = FreeWorld(tmp.name, lambda: 100., wall=lambda: 0., native_buildings=models)
        self.addCleanup(world.stop_simulation)
        return world

    def test_house_frontages_and_actual_commuter_anchors(self):
        for native in (False, True):
            with self.subTest(native=native):
                w = self.world(native)
                city = w.city_life
                rows = residential_bays(w)
                village_rows=[r for r in rows if r['kind'] in ('home','work')]
                self.assertEqual(len(village_rows), 6)
                self.assertEqual(len([r for r in rows if r['kind']=='shop']),len(city.harbor_parking)-len(city.visitors))
                self.assertEqual(len([r for r in rows if r['kind']=='hotel']), 2)
                self.assertEqual(w.residential_parking, rows)
                self.assertEqual(len(city.trips), 2)
                homes = {r['id'] for r in w.village.rows.values() if r['kind'] == 'house'}
                self.assertEqual({r['house'] for r in rows if r['kind'] == 'home'}, homes)
                static = w.traffic.static(w)
                for i, row in enumerate(village_rows):
                    box = row['bounds']
                    x, _, z = row['position']
                    self.assertEqual(w.traffic.tire_surfaces.at(x, z), 'parking')
                    self.assertFalse(any(intersects_area(box, b['bounds']) for b in village_rows[:i]))
                    self.assertFalse(any(intersects_area(box, road_box(r)) for r in ROADS))
                    self.assertFalse(any(intersects_area(box, b['bounds']) for b in static))
                    for resident in w.village.residents.values():
                        path = next(iter(resident.paths.values()), None)
                        if path:
                            a, b = resident.lane, path[0]
                            path_box = [[min(x, y) for x, y in zip(a, b)],
                                        [abs(x-y) for x, y in zip(a, b)]]
                            self.assertFalse(intersects_area(box, path_box, .4))
                for slot, trip in list(city.trips.items()):
                    for kind in ('home', 'work'):
                        row, = [r for r in rows if r.get('commuterSlot') == slot and r['kind'] == kind]
                        x, y, z = row['position']
                        self.assertEqual([x, y+row['size'][1], z], trip[kind]['p'])
                        self.assertEqual(row['yaw'], trip[kind]['yaw'])
                    city.vehicle_taken(trip['car'])
                self.assertFalse(city.trips)
                self.assertEqual(residential_bays(w), rows)

    def test_new_bays_open_at_handover_beside_gardens(self):
        w = self.world()
        growth = w.growth
        rows = residential_bays(w)
        for key in LOTS:
            p = growth.plan(key)
            growth.projects[key] = p
            p.update(phase='roof', roadCount=len(p['roads']))
            self.assertEqual(residential_bays(w), rows)
            bay = growth_bay(key)
            box = bay['bounds']
            self.assertAlmostEqual(bay['size'][2], 5.4)
            self.assertAlmostEqual(abs(bay['yaw']), math.pi/2)
            self.assertFalse(any(intersects_area(box, r['bounds']) for r in rows))
            for other in growth.projects.values():
                for road in other['roads']:
                    self.assertFalse(intersects_area(box, road_box(road), -1e-6))
            self.assertTrue(any(intersects_area(box, road_box(r), .01) for r in p['roads']))
            front, z, *_ = LOTS[key]
            garden = [[min(front, front+5*p['side']), 0., z-5.], [5., 1., 10.]]
            self.assertFalse(intersects_area(box, garden))
            # Existing saves have already cleared the house and its road.
            removed = {tree['id'] for tree in growth.standing(p)}
            self.assertFalse(any(intersects_area(box, tree['bounds']) for tree in w.village.rows.values()
                                 if tree['kind'] == 'tree' and tree['id'] not in removed))
            growth.advance(p, 'garden')
            rows.append(bay)
            self.assertEqual(w.residential_parking, rows)
            x, _, z = bay['position']
            self.assertEqual(w.traffic.tire_surfaces.at(x, z), 'parking')
            self.assertIn(bay, w.traffic.service.parking)
            growth.advance(p, 'done')
            self.assertEqual(w.residential_parking, rows)
