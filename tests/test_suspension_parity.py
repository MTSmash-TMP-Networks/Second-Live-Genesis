"""Exact native/Python parity, including the terrain samples taken on rollback."""
import math
import unittest
from unittest.mock import patch

import vehicle_dynamics as vd


class Surface:
    def __init__(self):
        self.paving_bounds = (-1., -2., 1., 2.)
        self.doc = {'drivePaving': [[-1., -2., 2., 4.]]}
        self.calls = []
        self.bump = 0.

    def height(self, x, z):
        self.calls.append((x, z))
        return .01*math.sin(x) + .008*math.cos(z) + self.bump


@unittest.skipIf(vd._spring_step is None, 'optional server suspension kernel not built')
class SuspensionParity(unittest.TestCase):
    def compare(self, car, surface, pos, dt=.05):
        native = vd._spring_step
        attempts = []

        def observe(*args):
            result = native(*args)
            attempts.append(result is not None)
            return result

        args = (car, surface, pos, .4, -.31, .29, dt, 3.92, -4.55)
        surface.calls.clear()
        with patch.object(vd, '_spring_step', None):
            reference = vd.suspension_step(*args)
        samples = surface.calls[:]
        surface.calls.clear()
        with patch.object(vd, '_spring_step', observe):
            actual = vd.suspension_step(*args)
        self.assertEqual(samples, surface.calls)
        self.assertEqual(reference, actual)
        return attempts

    def test_all_profiles_and_live_ground(self):
        surface = Surface()
        for model in vd.HANDLING:
            with self.subTest(model=model):
                car = {'assetModel': model, 'yaw': -.22}
                surface.bump = 0.
                self.assertEqual(self.compare(car, surface, [0., vd.RIDE, 0.]), [True])
                car.update(bodyPhysics=True, pitch=.016, roll=-.022, verticalSpeed=-.4,
                           collisionShape={'size': [2., 1.8, 4.6],
                                           'wheelPoints': [[-.77, -1.3], [.8, -1.29],
                                                           [-.8, 1.4], [.81, 1.4]]})
                for y, dt in ((.17, .01), (.48, .025), (-.12, .05)):
                    surface.bump += .01
                    self.assertEqual(self.compare(car, surface, [.22, y, .12], dt), [True])

    def test_angle_crossing_replays_projected_contacts(self):
        car = {'assetModel': 'grand-tourer', 'bodyPhysics': True, 'pitch': .115, 'pitchRate': 2.2}
        surface = Surface()
        self.assertEqual(self.compare(car, surface, [0., 5., 0.]), [False])
        self.assertGreater(len(surface.calls), 14)
        car['pitch'] = .13
        self.assertEqual(self.compare(car, surface, [0., 5., 0.]), [])

    def test_crater_lip_replays_actual_bounce_probe(self):
        car = {'assetModel': 'grand-tourer', 'bodyPhysics': True, 'verticalSpeed': -5.}
        surface = Surface()
        surface.craters = Surface()
        surface.craters.bump = .18
        self.assertEqual(self.compare(car, surface, [0., 5., 0.]), [True])
        self.assertFalse(surface.craters.calls)
        self.assertEqual(self.compare(car, surface, [0., -.7, 0.]), [False])
        self.assertEqual(surface.craters.calls, [(.4, -.31)]*2)
