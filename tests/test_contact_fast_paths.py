"""Optimised paths must match a full projection of the original prisms."""
import math
import random
from types import SimpleNamespace
import unittest

import free_traffic as traffic
from village import construction_tiles_at


def outline(count, radius=1.):
    return [[radius*math.cos(i*math.tau/count), 2*radius*math.sin(i*math.tau/count)]
            for i in range(count)]


def full_sat(a, b):
    # Independent reference, projecting all top and bottom vertices.
    def points(frame):
        p, (right, up, forward), hull, base, height = frame
        return [tuple(p[i]+x*right[i]+y*up[i]+z*forward[i] for i in range(3))
                for x, z in hull for y in (base, base+height)]

    left, right = points(a), points(b)
    ae, be = traffic.frame_edges(a), traffic.frame_edges(b)
    axes = list(traffic.WORLD_AXES)
    for edges in (ae, be):
        axes.append(edges[0])
        axes.extend(traffic.cross3(edges[0], e) for e in edges[1:])
    axes.extend(traffic.cross3(u, v) for u in ae for v in be)
    for axis in axes:
        length = math.hypot(*axis)
        if length < 1e-8:
            continue
        pa = [traffic.dot3(axis, p) for p in left]
        pb = [traffic.dot3(axis, p) for p in right]
        if min(max(pa)-min(pb), max(pb)-min(pa)) <= 1e-8*length:
            return False
    return True


class ContactFastPaths(unittest.TestCase):
    def test_tilted_contacts_match_all_vertices_and_axes(self):
        r = random.Random(201901)
        def pose():
            return traffic.chassis_axes(r.uniform(-math.pi, math.pi), dict(
                bodyPhysics=True, pitch=r.uniform(-1.6, 1.6), roll=r.uniform(-1.6, 1.6)))

        hits = 0
        for i in range(300):
            a = ([0., 0., 0.], pose(), outline(r.choice((11, 16, 23))), -.08, 1.45)
            hull = outline(r.choice((9, 14, 21)), r.uniform(.4, 1.3))
            if i % 2:
                hull.reverse()
            b = ([r.uniform(-3, 3), r.uniform(-2, 2), r.uniform(-3, 3)], pose(), hull, .03, 1.6)
            if i % 7 == 0:
                b = traffic.box_frame((b[0], [.35, 2.4, 1.]))
            expected = full_sat(a, b)
            hits += expected
            self.assertEqual(expected, traffic.chassis_overlap(a, b), i)
            self.assertEqual(expected, traffic.chassis_overlap(b, a), i)
        self.assertGreater(hits, 30)
        self.assertLess(hits, 270)

    def test_grazing_contact_and_mutation_do_not_reuse_an_old_pose(self):
        a = ([0., 0., 0.], traffic.WORLD_AXES, outline(32), 0., 1.)
        position = [2., 0., 0.]
        hull = outline(32)
        b = (position, traffic.WORLD_AXES, hull, 0., 1.)
        for x in (2., 2.-1e-10, 2.-1e-7, 1.95, 2.01):
            position[0] = x
            self.assertEqual(traffic.chassis_overlap(a, b), full_sat(a, b))
        position[0] = 1.75
        self.assertTrue(traffic.chassis_overlap(a, b))
        hull[:] = outline(32, .5)
        self.assertFalse(traffic.chassis_overlap(a, b))

    def test_tiles_keep_edges_damage_order_and_new_lists(self):
        tile = dict(bounds=[[-5., 0., -1.], [1., .2, 1.]], constructionTile=True, hp=2)
        site = SimpleNamespace(construction={'colliders': [tile]})
        self.assertEqual(construction_tiles_at(site, -3.993, .007), [tile])
        tile['hp'] = 0
        self.assertEqual(construction_tiles_at(site, -4.1, -.1)[0]['hp'], 0)
        new = dict(tile, hp=3)
        site.construction['colliders'].append(new)
        self.assertEqual(construction_tiles_at(site, -4.1, -.1), [tile, new])
        site.construction['colliders'] = [new, tile]
        self.assertEqual(construction_tiles_at(site, -4.1, -.1), [new, tile])
        self.assertFalse(construction_tiles_at(site, 30., 0.))
