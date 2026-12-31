"""Bulk contacts must preserve each triangle, including at the coast."""
import math
import unittest
from unittest.mock import patch

import free_terrain as grid
import free_traffic as traffic


@unittest.skipUnless(hasattr(traffic._kernels, 'ground_profile'), 'optional ground kernel not built')
class GroundProfileTests(unittest.TestCase):
    def test_exact_profiles_across_seams_and_updated_cells(self):
        for storage in (list, bytearray):
            heights = storage((i * 43) % 251 for i in range(grid.N * 8))
            terrain = grid.HeightField(heights)
            terrain.doc = {'frontier': {}}
            for x in (-151., -150., -147., 0., 149.9, 150., 153.):
                for yaw in (0., .723, -2.04, math.pi):
                    for z in (-153., -147.5, -144., -134.):
                        pos = [x, 1., z]
                        car = {'collisionShape': {'size': [2.4, 2.5, 6.9]}}
                        with patch.object(grid, '_kernels', None):
                            expected = traffic.vehicle_ground(terrain, pos, yaw, car)[:3]
                        self.assertEqual(expected, traffic.ground_profile(terrain, pos, yaw, car))
                        heights[grid.N * 3 + grid.N//2] ^= 127

    def test_custom_terrain_preserves_every_sample(self):
        class Custom(grid.HeightField):
            def height(self, x, z):
                calls.append((x, z))
                return x + z * .5

        calls = []
        heights = [0] * (grid.N * 2)
        custom = Custom(heights)
        override = grid.HeightField(heights)
        override.height = custom.height
        for terrain in (custom, override):
            calls.clear()
            args = (terrain, [0., 0., 0.], .34)
            expected = traffic.vehicle_ground(*args)[:3]
            self.assertEqual(expected, traffic.ground_profile(*args))
            self.assertEqual(len(calls), 10)
            self.assertEqual(calls[:5], calls[5:])

    def test_invalid_grid_cannot_read_beyond_storage(self):
        profile = traffic._kernels.ground_profile
        for heights in ([], bytearray(3), None):
            with self.assertRaises(ValueError):
                profile(heights, 2, 2, 0., 0., False, 1., 2., 1., 1., 1., 0.)
        with self.assertRaises(ValueError):
            profile([0]*4, 2, 2, 0., 0., False, 1., math.nan, 1., 1., 1., 0.)
        with self.assertRaises(TypeError):
            profile([None]*4, 2, 2, 0., 0., False, 1., 2., 1., 1., 1., 0.)
