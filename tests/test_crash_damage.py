"""Collision features, driver prediction and safe repair in Free World."""
import math
from types import SimpleNamespace
import unittest

from free_traffic import FIRE_HP, Traffic, engine_wear, local_point, record_crash
from vehicle_handling import profile, reset_motion
from vehicle_prediction import prediction_packet


class CrashTests(unittest.TestCase):
    def setUp(self):
        terrain = SimpleNamespace(doc={}, height=lambda x, z: 0., water=lambda x, z: 0.)
        self.traffic = Traffic(terrain, lambda: 10.)
        self.world = SimpleNamespace(players={}, village=SimpleNamespace(npcs=[]))
        self.car = self.add('one', 0., 0.)

    def add(self, name, x, z):
        car = dict(id=name, assetModel='grand-tourer', kind='sedan', color='#fff',
                   position=[x, .085, z], speed=0., yaw=0., owner=None, npc=False,
                   parked=True, brake=False, steer=0., indicator=0, spawnSeq=0,
                   damage=[0]*4, hp=100, impactAt=-math.inf, input=[0., 0.])
        reset_motion(car)
        self.traffic.cars[name] = car
        return car

    def hit_pole(self, offset, now=10., speed=15.):
        car = self.car
        probe = local_point(car['position'], car['yaw'], 0., -.2)
        x, _, z = local_point(probe, car['yaw'], offset, -2.44)
        pole = {'kind':'tree', 'bounds': [[x-.1, 0., z-.1], [.2, 4., .2]]}
        return self.traffic.collision(self.world, car, probe, car['yaw'], speed, [pole], now)

    def test_same_normal_distinguishes_headlight_from_radiator(self):
        car = self.car
        for yaw in (0., math.pi/2, -math.pi/2):
            car['yaw'] = yaw
            for offset in (-.77, 0., .77):
                self.traffic.reset_damage(car)
                self.assertNotIn('crash', self.traffic.snapshot({})[0])
                self.assertGreater(self.hit_pole(offset), 32)
                crash = car['crash']
                self.assertAlmostEqual(crash['x'], offset/.975, places=3)
                self.assertLess(crash['z'], -.95)
                self.assertGreater(car['damage'][0], 0)
                self.assertLessEqual(crash['power'], 1.)
                if offset == 0.:
                    self.assertGreater(crash['coolant'], .5)
                    self.assertGreater(crash['oil'], 0.)
                else:
                    self.assertLess(crash['coolant'], .5)
                before = self.traffic.snapshot({})[0]['crash']
                self.assertIsNot(before, crash)
                self.assertIsNone(self.hit_pole(offset, 10.1))
                self.assertEqual(before, car['crash'])

    def test_narrow_post_fully_inside_one_sweep_step(self):
        pole = {'kind':'street-furniture', 'bounds': [[.62, 0., -2.52], [.06, 3., .06]]}
        self.traffic.collision(self.world, self.car, [0., .085, -.25], 0., 14., [pole], 10.)
        self.assertAlmostEqual(self.car['crash']['x'], .65/.975, places=3)
        self.assertAlmostEqual(self.car['impactPosition'][0], .65)
        self.assertAlmostEqual(self.car['impactPosition'][2], -2.49)

    def test_both_vehicles_see_same_off_center_impact(self):
        other = self.add('two', 1., -4.9)
        self.traffic.collision(self.world, self.car, [0., .085, -.2], 0., 12., [], 10.)
        a, b = self.car['crash'], other['crash']
        self.assertAlmostEqual(a['x'], -b['x'])
        self.assertGreater(a['x'], .45)
        self.assertLess(a['z'], -.9)
        self.assertGreater(b['z'], .9)
        self.assertEqual(b['oil'], 0.)

    def test_loaded_engine_wears_and_repair_restores_prediction_tuning(self):
        c = self.car
        pristine = profile(c)
        self.hit_pole(0.)
        c['owner'] = 'driver'
        self.assertLess(profile(c)[0], pristine[0])
        self.assertLess(profile(c)[1], pristine[1])
        self.assertEqual(prediction_packet(c, 1, 10.)['profile'], list(profile(c)))
        hp = c['hp']
        for _ in range(300):
            engine_wear(c, .05, 11.)
        self.assertEqual(c['hp'], hp)
        c['engineLoad'] = 1.
        for _ in range(300):
            engine_wear(c, .05, 12.)
        self.assertLess(c['hp'], hp)
        c.update(hp=FIRE_HP+1, engineWear=.999)
        engine_wear(c, .05, 13.)
        self.assertEqual(c['fireAt'], 13.)
        self.traffic.reset_damage(c)
        self.assertEqual(profile(c), pristine)
        self.assertNotIn('crash', c)
        self.assertNotIn('engineWear', c)
        self.assertIsNone(c['fireAt'])

    def test_mid_engine_rear_hit_and_radiator_have_separate_faults(self):
        c = self.car
        c['assetModel'] = 'mid-engine-supercar'
        record_crash(c, c['position'], 0., [0., 0., -2.4], 55)
        self.assertGreater(c['crash']['coolant'], 0.)
        self.assertEqual(c['crash']['oil'], 0.)
        c.update(hp=FIRE_HP+1, engineLoad=1., engineWear=.999)
        engine_wear(c, .05, 20.)
        self.assertEqual(c['hp'], FIRE_HP+1)
        record_crash(c, c['position'], 0., [0., 0., 2.4], 55)
        self.assertGreater(c['crash']['oil'], 0.)
        self.assertGreater(c['crash']['coolant'], 0.)
        self.assertEqual(c['crash']['seq'], 2)

    def test_blast_kick_uses_swept_contacts_once_and_respects_tow(self):
        other = self.add('two', 3., 0.)
        far = self.add('far', 0., 8.)
        towed = self.add('towed', -3., 0.)
        towed['towed'] = True
        self.traffic.explode(self.world, self.car, 10.)
        self.traffic.explode(self.world, self.car, 10.1)
        self.assertEqual(other['hp'], 75)
        self.assertEqual(other['crash']['seq'], 1)
        self.assertEqual(other['crash']['x'], -1.)
        self.assertEqual(other['crash']['z'], 0.)
        self.assertGreater(other['contactVelocity'][0], 1.)
        self.assertNotIn('contactVelocity', towed)
        self.assertNotIn('contactVelocity', far)
        self.assertEqual(towed['hp'], 100)
        self.assertEqual(far['hp'], 100)
        wall = [[4.5, 0., -4.], [.2, 3., 8.]]
        for i in range(10):
            self.traffic.passive_contact(self.world, other, .05, [wall], 10.1+i*.05)
        self.assertGreater(other['position'][0], 3.)
        self.assertLessEqual(other['position'][0]+.975, 4.5)
