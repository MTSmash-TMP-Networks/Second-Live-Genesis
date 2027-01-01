"""Initial world work and changes to a door must not interrupt live drivers."""
import sqlite3
import tempfile
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR


class WorldStartupTests(unittest.TestCase):
    def test_hospital_door_reuses_only_current_exterior(self):
        leaf = dict(id='leaf', bounds=[[0., 0., 0.], [1., 2., 1.]], doorLeaf=True)
        road = [dict(id='tree', bounds=[[5., 0., 5.], [1., 2., 1.]])]
        world = FreeWorld.__new__(FreeWorld)
        world.medical = SimpleNamespace(solids=Mock(return_value=[leaf]))
        world.exterior_solid_rows = Mock(side_effect=lambda: iter(road))
        world.village = SimpleNamespace(door_revision=0)
        world._simulation_active = True
        world.revision = 1
        world.clock = lambda: 10.
        old = world.collision_solids()
        for i in range(1, 4):
            leaf['bounds'] = [[10.*i, 0., 0.], [1., 2., 1.]]
            world.invalidate_station_snapshot(world.medical, ['leaf'], 'ward')
            world.hospital_door_revision()
            moved = world.collision_solids()
            self.assertIs(moved.zones[0], old.zones[0])
            self.assertIsNot(moved.zones[1], old.zones[1])
            self.assertEqual(moved.nearby(10.*i, 0., 10.*i+1, 1.), [leaf])
            self.assertEqual(moved.nearby(0., 0., 1., 1.), [])
        self.assertEqual(world.exterior_solid_rows.call_count, 1)
        road.clear()
        world.revision += 1
        world.invalidate_station_snapshot(world.medical, ['leaf'], 'ward')
        world.hospital_door_revision()
        self.assertEqual(world.collision_solids().nearby(5., 5., 6., 6.), [])
        self.assertEqual(world.exterior_solid_rows.call_count, 2)

    def test_repair_depot_checks_local_geometry_only(self):
        from vehicle_service import RecoveryGrid
        with tempfile.TemporaryDirectory() as tmp:
            world = FreeWorld(tmp, lambda: 100., wall=lambda: 0.)
            transport = world.maintenance.transport
            static = world.collision_solids()
            # Simulate another building well outside the workshop search.
            from free_traffic import SolidIndex
            distant = dict(id='remote', bounds=[[148., 0., 148.], [1., 3., 1.]])
            index = SolidIndex([*static, distant])
            with patch.object(world.traffic, 'static', return_value=index), \
                    patch('vehicle_service.RecoveryGrid', wraps=RecoveryGrid) as grid:
                self.assertTrue(transport.install(100.))
                self.assertNotIn(distant, grid.call_args.args[1])
                local_home = transport.home[:]
                del world.traffic.cars[transport.car['id']]
                with patch.object(index, 'nearby', return_value=list(index)):
                    self.assertTrue(transport.install(100.))
                self.assertEqual(local_home, transport.home)

    def test_world_wal_survives_short_writers_without_holding_a_transaction(self):
        with tempfile.TemporaryDirectory() as tmp:
            world = FreeWorld(tmp, lambda: 100., wall=lambda: 650.)
            wal = Path(str(world.path) + '-wal')
            try:
                # The HTTP thread can open the world and the main thread
                # later shuts it down. Writers retain private connections.
                with ThreadPoolExecutor(max_workers=1) as pool:
                    pool.submit(world.enter, 'guest', dict(slot=0, nickname='Test', avatar=DEFAULT_AVATAR)).result()
                keeper = world._wal_keeper
                self.assertFalse(keeper.in_transaction)
                key = next(iter(world.street_furniture))
                for hp in (94, 88):
                    self.assertTrue(world.damage_street_furniture(key, 6))
                    self.assertGreater(wal.stat().st_size, 0)
                    with closing(sqlite3.connect(world.path)) as db:
                        self.assertEqual(db.execute('SELECT hp FROM street_furniture WHERE id=?', (key,)).fetchone(), (hp,))
                with closing(sqlite3.connect(world.path)) as db:
                    self.assertEqual(db.execute('PRAGMA wal_checkpoint(TRUNCATE)').fetchone(), (0, 0, 0))
                world.save_day_offset(123.)
            finally:
                world.stop_simulation()
            world.stop_simulation()
            self.assertIsNone(world._wal_keeper)
            with self.assertRaises(sqlite3.ProgrammingError):
                keeper.execute('SELECT 1')
            with closing(sqlite3.connect(world.path)) as db:
                self.assertEqual(db.execute('SELECT day_offset FROM world_clock WHERE id=1').fetchone(), (123.,))

    def test_live_join_uses_scheduler_and_idle_join_catches_up(self):
        with tempfile.TemporaryDirectory() as tmp:
            world = FreeWorld(tmp, lambda: 100., wall=lambda: 650.)
            with patch('free_world.threading.Thread.start'):
                world.start_simulation()
            # No real thread runs in this controlled scheduler fixture.
            world._simulation_thread = None
            self.assertTrue(world._solid_index)
            self.assertIsNotNone(world._scene_packet)
            with patch.object(world, 'tick_village', wraps=world.tick_village) as tick:
                for slot in (0, 1):
                    snap = world.enter(str(slot), dict(slot=slot, nickname='Test', avatar=DEFAULT_AVATAR))
                    self.assertEqual(snap['online'], slot+1)
                    self.assertEqual(snap['weatherTime'], 650.)
                self.assertEqual(tick.call_count, 1)
                world.players.clear()
                world.enter('2', dict(slot=2, nickname='Test', avatar=DEFAULT_AVATAR))
                self.assertEqual(tick.call_count, 2)
            world.stop_simulation()
