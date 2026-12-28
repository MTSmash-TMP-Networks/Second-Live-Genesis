"""Marked parking spaces follow the selected parcels, never their driveways."""
import math
import tempfile
import unittest
from types import SimpleNamespace

from free_traffic import vehicle_dimensions
from free_world import FreeWorld
from medical_service import hospital_at
from public_parking import public_bays
from vehicle_service import PICKUP_WAIT, parked_in, station_at
from village_structure import BUILDING_LAYOUT


def inside(bay, point):
    x, _, z = (p-b for p, b in zip(point, bay['position']))
    c, s = math.cos(bay['yaw']), math.sin(bay['yaw'])
    return abs(c*x-s*z) <= bay['size'][0]/2 and abs(s*x+c*z) <= bay['size'][2]/2


class PublicParkingTests(unittest.TestCase):
    def test_reserved_cars_fit_markings_but_not_entrances_or_approaches(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        world = FreeWorld(tmp.name, lambda: 100., wall=lambda: 0.)
        self.addCleanup(world.stop_simulation)
        rows = public_bays(world)
        bays = {r['id']: r for r in rows}
        self.assertEqual(len(bays), 10)
        self.assertEqual(len(rows), len(bays))
        for key in ('police-station-1', 'police-station-2', 'fire-engine-1',
                    'fire-engine-2', 'workshop-taxi'):
            car = world.traffic.cars['car-11' if key == 'workshop-taxi' else key]
            bay = bays[key]
            self.assertEqual(bay['yaw'], car['yaw'])
            width, _, length = vehicle_dimensions(car)
            self.assertGreaterEqual(bay['size'][0], width)
            self.assertGreaterEqual(bay['size'][2], length+2*abs(bay['position'][0]-car['position'][0]))
            self.assertIs(parked_in(car, rows), bay)
        shop = world.traffic.service.station
        taxi = shop['taxiParking']
        points = [world.medical.station['exit'], shop['driveway'], taxi['entry'],
                  [taxi['entry'][0]+7., 0., taxi['position'][2]]]
        for station in (world.police_station, world.fire_station):
            points.extend((station['entrance'], [-9., 0., station['entrance'][2]]))
        for point in points:
            self.assertFalse(any(inside(bay, point) for bay in rows), point)

    def test_relocated_or_absent_facilities(self):
        tow = SimpleNamespace(station=None)
        world = SimpleNamespace(traffic=SimpleNamespace(service=tow), medical=None,
                                police_station=None, fire_station=None)
        self.assertEqual(public_bays(world), [])
        tow.station = station_at(23., 86.)
        world.medical = SimpleNamespace(station=hospital_at(-18., -45.))
        bays = public_bays(world)
        self.assertEqual(len(bays), 5)
        for i in range(4):
            self.assertTrue(inside(bays[i], [23.-12.1, 0., 86.-8.2+2.7*(i+.5)]))
        self.assertTrue(inside(bays[4], [-18., 0., -45.+7.2]))
        self.assertFalse(inside(bays[4], [-16., 0., -45.+7.2]))

    def test_full_workshop_parking_keeps_the_recovery_lane_open(self):
        for driveable in (None, True, False):
            with self.subTest(driveable=driveable), tempfile.TemporaryDirectory() as tmp:
                native = {}
                if driveable is not None:
                    workshop = {**BUILDING_LAYOUT['service']['workshop'], 'nativeOnly': True,
                                'size': [14.5, 4.54, 15.], 'center': [9.95, 0., 9.05],
                                'driveable': driveable, 'bayX': 9.2, 'bayZ': 8.9}
                    native = {'service': {'workshop': workshop}}
                self.now = 100.
                world = FreeWorld(tmp, lambda: self.now, native_buildings=native, wall=lambda: 0.)
                try:
                    self._recover_with_full_parking(world)
                finally:
                    world.stop_simulation()

    def _recover_with_full_parking(self, world):
        traffic = world.traffic
        tow = traffic.service
        world.village.npcs = []
        parts = traffic.static(world)
        bays = public_bays(world)
        spaces = {r['id']: r for r in bays}
        # Keep the actual taxi in place and fill every customer space.
        for i in range(1, 5):
            bay = spaces[f'workshop-{i}']
            x, _, z = bay['position']
            p = [x, .085, z]
            car = traffic.cars[f'car-{i}']
            self.assertFalse(traffic.occupied(world, car, p, bay['yaw'], parts, walkers=False))
            car.update(position=p, yaw=bay['yaw'], speed=0., npc=False, parked=True, driverAway=True)
            self.assertIs(parked_in(car, bays), bay)
        wreck = traffic.cars['car-8']
        wreck.update(position=[0., .085, tow.station['driveway'][2]+2.], yaw=0., speed=0.,
                     hp=0, damage=[100]*4, fireAt=94., explodedAt=self.now, wreckedAt=self.now,
                     npc=False, driverAway=True)
        self.now += PICKUP_WAIT
        phases = set()
        for _ in range(480):
            self.now += .25
            tow.tick(world, self.now, .25, parts)
            phases.add(tow.phase)
            tow.repair_tick(world, wreck, self.now)
            if wreck.get('serviceState') == 'departing':
                tow.depart(world, wreck, .25, parts)
            if wreck['hp'] == 100 and not wreck.get('serviceState') and tow.phase == 'idle':
                break
        else:
            self.fail((tow.phase, tow.reason, wreck['serviceState']))
        self.assertTrue({'pickup', 'loading', 'haul', 'unloading', 'return'} <= phases)
        self.assertTrue(wreck['npc'])
        self.assertIs(parked_in(traffic.cars['car-11'], bays), spaces['workshop-taxi'])
