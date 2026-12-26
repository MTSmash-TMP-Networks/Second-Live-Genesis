import math
import unittest
from unittest.mock import patch

import vehicle_dynamics as dynamics
from vehicle_handling import TireSurface


class WheelBudgetTests(unittest.TestCase):
    def test_surface_precedence_after_incremental_insertions(self):
        atlas = TireSurface({'roads': [{'width': 6., 'points': [(-16., 0.), (16., 0.)]}]})
        atlas.add_rect(-10., -4., 4., 8., 'street', 5)
        self.assertEqual(atlas.at(-8., 0.), 'asphalt')
        self.assertEqual(atlas.at(-8., 3.1), 'street')
        atlas.add_rect(-9., -2., 2., 4., 'paving')
        atlas.add_rect(-8., -2., 2., 4., 'parking')
        self.assertEqual(atlas.at(-8., 0.), 'paving')  # first equal priority wins
        self.assertEqual(atlas.at(-6., 0.), 'parking')
        atlas.add_segment((-8., -3.), (-8., 3.), .5, 'yard', 8)
        self.assertEqual(atlas.at(-8., 0.), 'yard')
        self.assertEqual(atlas.at(-7., 0.), 'paving')
        atlas.add_rect(-5., 5., 3., 3., 'dirt', 0)
        self.assertEqual(atlas.at(-4., 6.), 'grass')

    def test_segment_radius_and_endcaps_keep_inclusive_edges(self):
        atlas = TireSurface({'roads': [{'width': 6., 'points': [(-16., 0.), (16., 0.)]}]})
        for x, z in [(-19., 0.), (-8., 3.), (0., -3.)]:
            self.assertEqual(atlas.at(x, z), 'asphalt')
            outside = (x, math.nextafter(z, 2*z)) if z else (math.nextafter(x, 2*x), z)
            self.assertEqual(atlas.at(*outside), 'gravel')
        # Projection subtracts -16 first. The first representable step past
        # the far end still rounds to a distance of 3 in that local frame.
        end = math.nextafter(19., 20.)
        self.assertEqual(atlas.at(end, 0.), 'asphalt')
        self.assertEqual(atlas.at(math.nextafter(end, 20.), 0.), 'gravel')
        self.assertEqual(atlas.at(0., 3.65), 'gravel')
        self.assertEqual(atlas.at(0., math.nextafter(3.65, 4.)), 'grass')

    def test_tilted_contacts_use_live_water_and_pavement(self):
        class Terrain:
            depth = .025
            def water(self, x, z):
                samples.append((x, z))
                return self.depth
            def height(self, x, z):
                return 0.

        terrain = Terrain()
        car = dict(bodyPhysics=True, pitch=.2, roll=-.1)
        pose = [-4., .1, 0.]
        atlas = TireSurface({})
        samples = []
        self.assertEqual(atlas.wheels(car, terrain, pose, .6), ['grass']*4)
        # Pin the order of operations at wheel contacts close to material edges.
        a, b = math.cos(.6), math.sin(.6)
        cp, sp, cr, sr = math.cos(.2), math.sin(.2), math.cos(-.1), math.sin(-.1)
        expected = [(pose[0]+a*cr*u+b*(sp*sr*u+cp*v), pose[2]-b*cr*u+a*(sp*sr*u+cp*v))
                    for u, v in dynamics.wheel_points(car)]
        self.assertEqual(samples, expected)
        atlas.add_rect(-8., -4., 8., 8.)
        self.assertEqual(atlas.wheels(car, terrain, pose, .6), ['yard']*4)
        terrain.depth = math.nextafter(.025, 1.)
        self.assertEqual(atlas.wheels(car, terrain, pose, .6), ['water']*4)

    def test_suspension_reads_live_shape_profile_and_height_changes(self):
        class Terrain:
            offset = 0.
            def height(self, x, z):
                return self.offset + x*.015 - z*.02

        terrain = Terrain()
        shape = dict(size=[2., 1.5, 4.8], wheelPoints=dynamics.wheel_points({}))
        car = dict(assetModel='grand-tourer', collisionShape=shape, bodyPhysics=True,
                   verticalSpeed=-.25, pitch=.03, roll=.02)
        def step():
            return dynamics.suspension_step(car, terrain, [0., .11, 0.], .2, .1, .1, .05, 2., 1.)

        profile = dynamics.handling(car)
        with patch.dict(profile):
            before = step()
            for obj, key, value in [(shape['wheelPoints'][0], 0, -.99), (shape['size'], 2, 5.),
                                    (profile, 'frequency', 2.45), (profile, 'frontWeight', .47),
                                    (profile, 'damping', .61), (profile, 'mass', 1680)]:
                obj[key] = value
                after = step()
                with patch.object(dynamics, '_spring_setup', dynamics._spring_setup.__wrapped__):
                    self.assertEqual(after, step())
                if key != 'mass':  # mass cancels in the force/acceleration ratio
                    self.assertNotEqual(before, after)
                before = after
            terrain.offset = -.6
            self.assertTrue(step()[1]['airborne'])
