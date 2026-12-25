"""Wet and snowy vehicle handling, driver prediction and local traffic."""
import json
from pathlib import Path
import shutil
import subprocess
from types import SimpleNamespace
import unittest

from free_traffic import Traffic
from traffic_flow import TrafficFlow
from vehicle_handling import PROFILES, drive_step, reset_motion, weather_grip
from vehicle_prediction import prediction_packet

ROOT = Path(__file__).resolve().parents[1]
WET = {'rain': 1., 'wetness': 1., 'temperature': 9.}
SNOW = {'snow': 1., 'cover': 1., 'temperature': -4.}


def car(model='grand-tourer', speed=0., weather=None):
    row = dict(id='car-1', assetModel=model, hp=100, owner='driver', ownerLife=1,
               position=[0., .085, 0.], yaw=0., speed=speed, steer=0., npc=False,
               input=[1., 0.], inputAt=0., weatherGrip=weather_grip(weather))
    reset_motion(row)
    return row


def flat_world():
    doc = {'roads': [{'id': 'test', 'points': [[0., -100.], [0., 100.]]}]}
    terrain = SimpleNamespace(doc=doc, height=lambda x, z: 0., water=lambda x, z: 0.)
    return SimpleNamespace(traffic=Traffic(terrain, lambda: 0.), terrain=terrain,
                           players={}, revision=0, solid_rows=lambda: [],
                           village=SimpleNamespace(npcs=[]))


def advance(c, throttle, turn=0.):
    speed, yaw, _, dz, _ = drive_step(c, throttle, turn, False, .05)
    c.update(speed=speed, yaw=yaw)
    return -dz


class WeatherDrivingTests(unittest.TestCase):
    def test_accumulation_freezing_and_recovery(self):
        self.assertEqual(weather_grip({'temperature': -10.}), 1.)
        self.assertLess(weather_grip({'rain': 1.}), 1.)
        self.assertLess(weather_grip({'snow': 1.}), weather_grip({'rain': 1.}))
        self.assertLess(weather_grip({'wetness': 1., 'temperature': -3.}), weather_grip(WET))
        world = flat_world()
        traffic = world.traffic
        c = car()
        traffic.cars[c['id']] = c
        world.players['driver'] = dict(vehicle=c['id'], life=1, position=c['position'])
        for i, weather in enumerate((WET, SNOW, {'cover': .6}, {'wetness': .4}, None), 1):
            traffic.weather = weather
            traffic.tick(world, .05*i)
            self.assertEqual(c['weatherGrip'], weather_grip(weather))
            self.assertEqual(c['wheelSurface'], ['asphalt']*4)
            self.assertGreater(c['speed'], 0.)
        self.assertEqual(prediction_packet(c, 0, 0.)['profile'], list(PROFILES[c['assetModel']]))

    def test_braking_launch_and_cornering_including_service_vehicles(self):
        for model in PROFILES:
            with self.subTest(model=model):
                stops, launches, turns = [], [], []
                for weather in (None, WET, SNOW):
                    c = car(model, 14., weather)
                    distance = 0.
                    for _ in range(160):
                        distance += advance(c, -1.)
                        if c['speed'] < .1:break
                    self.assertLess(c['speed'], .1)
                    stops.append(distance)
                    c = car(model, 0., weather)
                    for _ in range(20):advance(c, 1.)
                    launches.append(c['speed'])
                    c = car(model, 14., weather)
                    for _ in range(14):advance(c, .1, 1.)
                    turns.append(abs(c['yaw']))
                self.assertTrue(0. < stops[0] < stops[1] < stops[2])
                self.assertTrue(launches[0] > launches[1] > launches[2] > 0.)
                self.assertTrue(turns[0] > turns[1] > turns[2] > 0.)

    @unittest.skipUnless(shutil.which('node'), 'Node needed for prediction parity')
    def test_wet_and_snowy_driver_packets_match_browser_solver(self):
        rows = []
        for model in PROFILES:
            for weather in (WET, SNOW):
                for throttle in (1., -1.):
                    c = car(model, 10., weather)
                    c['crash'] = {'oil': .2, 'coolant': .3}
                    packet = prediction_packet(c, 0, 0.)
                    args = [throttle, .8, False, .05]
                    options = {'surfaces': ['asphalt', 'gravel', 'asphalt', 'grass']}
                    result = drive_step(c, *args, **options)
                    rows.append(dict(name=f'{model}/{weather}/{throttle}', args=args,
                                     state=packet['state'], profile=packet['profile'],
                                     handling=packet['handling'], options=options, result=result,
                                     expected=prediction_packet(c, 0, 0.)['state']))
        result = subprocess.run(['node', 'scripts/vehicle_prediction_smoke.mjs', '--parity'],
                                cwd=ROOT, input=json.dumps({'drive': rows, 'body': []}),
                                text=True, capture_output=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stdout+result.stderr)

    def test_queue_gaps_pedestrian_warning_and_cruise_speed(self):
        world = flat_world()
        traffic = world.traffic
        traffic.routes = [SimpleNamespace(length=200., sample=lambda d: (0., -d, 0.))]
        flow = TrafficFlow(traffic, {})
        speeds, following, yielding = [], [], []
        for weather in (None, WET, SNOW):
            traffic.weather = weather
            c = car()
            c.update(owner=None, npc=True, parked=False, route=0, d=0., cruise=6.25)
            traffic.cars = {c['id']: c}
            world.village.npcs = []
            for i in range(60):
                flow.npc_step(world, c, .05, [], i*.05)
            speeds.append(c['speed'])
            z = c['position'][2]
            leader = car(speed=2.)
            leader.update(id='car-2', position=[0., .085, z-12.])
            traffic.cars[leader['id']] = leader
            following.append(flow.follow_speed(c, 6.25))
            leader['position'][0] = 3.1
            self.assertEqual(flow.follow_speed(c, 6.25), 6.25)
            world.village.npcs = [dict(position=[0., 0., z-9.], hp=100)]
            yielding.append(traffic.pedestrian_caution(world, c, 6.25))
        for values in (speeds, following, yielding):
            self.assertTrue(6.25 >= values[0] > values[1] > values[2] > 0., values)

    def test_driver_anticipates_a_crossing_but_not_someone_walking_away(self):
        world = flat_world()
        c = car(speed=6.)
        walker = dict(position=[2., 0., -7.], hp=100, velocity=[-1.6, 0., 0.])
        world.village.npcs = [walker]
        self.assertLess(world.traffic.pedestrian_caution(world, c, 6.), 6.)
        walker['velocity'][0] = 1.6
        self.assertEqual(world.traffic.pedestrian_caution(world, c, 6.), 6.)
