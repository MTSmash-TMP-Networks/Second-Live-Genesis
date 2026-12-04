"""Static broad-phase reuse must preserve edits and moving vehicle collisions."""
import tempfile
import unittest
from unittest.mock import patch

from free_world import FreeWorld
from scripts.world_tick_benchmark import run


class SimulationBroadphaseTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.now = 100.
        self.world = FreeWorld(self.directory.name, lambda: self.now)

    def test_scheduled_ticks_and_walk_share_static_index(self):
        world = self.world
        world._simulation_active = True
        with patch.object(world, 'solid_rows', wraps=world.solid_rows) as rows:
            first = world.collision_solids()
            for _ in range(3):
                self.now += .05
                world.tick_village(self.now)
                self.assertIs(world.walk_solids(), first)
            self.assertEqual(rows.call_count, 1, 'unchanged geometry must not be reindexed each tick/input')

    def test_door_and_damage_invalidate_immediately(self):
        world = self.world
        world._simulation_active = True
        first = world.collision_solids()
        building = next(iter(world.village.structure.rows.values()))
        self.assertTrue(world.village.set_door(building, True, self.now, world.players,
                                              world.solid_rows, world.body_box))
        opened = world.walk_solids()
        self.assertIsNot(opened, first)
        self.assertFalse(any(row.get('doorLeaf') and row.get('building') == building['id'] for row in opened))
        fixture = next(iter(world.street_furniture.values()))
        self.assertTrue(world.damage_street_furniture(fixture['id'], 100))
        damaged = world.collision_solids()
        self.assertIsNot(damaged, opened)
        self.assertNotIn(fixture, damaged)

    def test_destructive_vehicle_contact_does_not_rebuild_full_scene_twice(self):
        # A lamp crash historically rebuilt the six-floor world index via
        # collision_solids(), then invoked SolidIndex.__setitem__ on a slice
        # and rebuilt it a second time before the car was allowed to move.
        from free_traffic import SolidIndex
        world = self.world
        world._simulation_active = True
        traffic = world.traffic
        car = next(iter(traffic.cars.values()))
        car['owner'] = 'collision-test'
        lamp = next(iter(world.street_furniture.values()))
        static = world.collision_solids()
        count = [0]
        original_rebuild = SolidIndex.rebuild

        def counted(index):
            count[0] += 1
            return original_rebuild(index)

        def knock(*_args):
            return world.damage_street_furniture(lamp['id'], 100)

        with patch.object(SolidIndex, 'rebuild', counted), \
             patch.object(traffic, 'collision', return_value=25), \
             patch.object(traffic, 'occupied', return_value=False), \
             patch.object(traffic, 'pedestrian_contact', return_value=6.), \
             patch.object(world, 'vehicle_damage_structure', return_value=False), \
             patch.object(world, 'vehicle_damage_trees', return_value=False), \
             patch.object(world, 'vehicle_damage_construction', return_value=False), \
             patch.object(world, 'vehicle_damage_street', side_effect=knock):
            allowed, speed = traffic.player_impact(world, car, car['position'], car['yaw'], 6., static, self.now)

        self.assertTrue(allowed)
        self.assertGreater(speed, 0)
        self.assertEqual(count[0], 1, 'A broken lamp must not rebuild the hospital index twice')
        self.assertNotIn(lamp, static, 'The same simulation tick must see fallen furniture collision removed')
        self.assertEqual(static.bounds, world.collision_solids().bounds)

    def test_manual_world_edits_stay_fresh(self):
        world = self.world
        first = world.collision_solids()
        part = next(iter(world.street_furniture.values()))
        part['hp'] = 0  # Direct fixtures intentionally do not emit a revision.
        self.assertNotIn(part, world.walk_solids())
        self.assertIsNot(first, world.collision_solids())

    def test_moving_services_remain_live_with_unchanged_static_index(self):
        world = self.world
        world._simulation_active = True
        first = world.collision_solids()
        for service in (world.traffic.service, world.medical):
            position = service.position[:]
            self.assertTrue(world.traffic.walk_blocked(position))
            service.position = [position[0] + 20., position[1], position[2] + 20.]
            self.assertFalse(service.blocks(*world.body_box(position)))
            self.assertTrue(service.blocks(*world.body_box(service.position)))
            self.assertIs(world.collision_solids(), first)
            service.position = position

    def test_cached_and_fresh_movement_have_identical_result(self):
        cached, fresh = run(40), run(40, fresh_solids=True)
        self.assertEqual(cached['stateSha256'], fresh['stateSha256'])
        self.assertEqual(cached['walkCorrections'], 0)
        self.assertGreater(cached['vehicleDisplacementMeters'], 1.)
        self.assertEqual(cached['fixture']['npcs'], 8)
        self.assertEqual(cached['fixture']['vehicles'], 12)


if __name__ == '__main__':unittest.main()
