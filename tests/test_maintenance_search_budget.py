import pickle
import unittest
from concurrent.futures import Future
from types import SimpleNamespace
from unittest.mock import patch

from vehicle_service import RecoveryGrid
from village_maintenance import DeferredRecoverySearch, DeferredRepairPlan, LocalRepairPlan, solve_recovery_grid
from free_terrain import CONFIG, N, Terrain


class FlatTerrain:
    def height(self, x, z):
        return 0.

    def water(self, x, z):
        return 0.


class MaintenanceSearchBudgetTests(unittest.TestCase):
    def make_grid(self):
        return RecoveryGrid(SimpleNamespace(terrain=FlatTerrain()), [])

    def test_budget_keeps_search_and_exact_path(self):
        grid = self.make_grid()
        start, goals = [0., .085, 0.], [(8, 0)]
        reference = grid.plan(start, goals)
        while not reference.done:
            reference.advance()
        search = grid.plan(start, goals)
        with patch('vehicle_service.time.perf_counter', side_effect=[0., .01]):
            search.advance(80, time_budget=.006)
        self.assertEqual(search.expanded, 1)
        self.assertFalse(search.done)
        while not search.done:
            search.advance()
        self.assertEqual(search.path, reference.path)

    def test_local_repair_goals_are_resumable_and_keep_order(self):
        from vehicle_service import yaw_to
        import math
        grid=self.make_grid()
        traffic=SimpleNamespace(occupied=lambda *args,**kwargs:False,static=lambda w:[])
        world=SimpleNamespace(terrain=grid.terrain,traffic=traffic)
        dest=[24.,.085,0.]
        start=[0.,.085,0.]
        t=SimpleNamespace(world=world,car={'position':start},parking_reject=set(),
                          parking_clear=lambda *a:True,exits=lambda *a:[1,2])
        goals=[]
        for node in grid.nodes(dest,6):
            p=grid.point(node)
            if not 4.<=math.hypot(p[0]-dest[0],p[2]-dest[2])<=18.:continue
            if grid.clear(p,yaw_to(p,dest)):goals.append(node)
            if len(goals)>=18:break
        ref=grid.plan(start,goals)
        while not ref.done:ref.advance()
        plan=LocalRepairPlan(t,self.make_grid(),dest,False)
        plan.advance(budget=1,time_budget=1.)
        self.assertFalse(plan.done)
        self.assertEqual(plan.stage,'goals')
        for _ in range(400):
            plan.advance(budget=2,time_budget=1.)
            if plan.done:break
        self.assertTrue(plan.done)
        self.assertEqual(plan.goals,goals)
        self.assertEqual(plan.path,ref.path)

    def test_worker_result_matches_local_and_pending_never_waits(self):
        grid = self.make_grid()
        start, goals = [0., .085, 0.], [(8, 0)]
        reference = grid.plan(start, goals)
        while not reference.done:
            reference.advance()
        future = Future()
        search = DeferredRecoverySearch(future, grid, start, goals)
        search.advance(time_budget=.006)
        self.assertFalse(search.done)
        future.set_result(solve_recovery_grid(pickle.dumps(grid), start, goals))
        search.advance(time_budget=.006)
        self.assertTrue(search.done)
        self.assertEqual(search.path, reference.path)

    def test_worker_failure_falls_back_to_incremental_search(self):
        grid = self.make_grid()
        future = Future()
        future.set_exception(RuntimeError('worker failure'))
        search = DeferredRecoverySearch(future, grid, [0., .085, 0.], [(8, 0)])
        while not search.done:
            search.advance(1, time_budget=.006)
        self.assertIsNotNone(search.path)
        self.assertEqual(search.path[-1], [24., .085, 0.])

    def test_production_plan_submits_detached_grid_inputs_and_waits(self):
        terrain = Terrain({'version': CONFIG['version'], 'heights': [0]*(N*N), 'lakes': []})
        traffic = SimpleNamespace(occupied=lambda *args, **kwargs: False, static=lambda w: [])
        world = SimpleNamespace(terrain=terrain, traffic=traffic)
        transport = SimpleNamespace(world=world, car={'position': [0., .085, 0.]},
                                    parking_reject=set(), obstacles=lambda: [])
        pending = Future()
        submitted = []
        def submit(job, args):
            submitted.append((job, args()))
            return pending
        pool = SimpleNamespace(unavailable=False, closed=False, submit=submit)
        search = DeferredRepairPlan(transport, pool, [24., .085, 0.], (2.5, 2.65, 6.6), True)
        for _ in range(10):
            search.advance(time_budget=.1)
            if search.stage == 'worker':
                break
        self.assertEqual(search.stage, 'worker')
        self.assertEqual(len(submitted), 1)
        search.advance(time_budget=.006)
        self.assertFalse(search.done)
        job, args = submitted[0]
        self.assertIsInstance(args[0], bytes)
        pending.set_result(job(*args))
        search.advance(time_budget=.006)
        self.assertTrue(search.done)
        self.assertEqual(search.path[-1], [24., .085, 0.])

    def test_production_plan_failed_future_does_not_run_inline_solver(self):
        transport = SimpleNamespace(world=SimpleNamespace(), car={'position': [0., .085, 0.]},
                                    parking_reject=set())
        search = DeferredRepairPlan(transport, SimpleNamespace(), [24., .085, 0.],
                                    (2.5, 2.65, 6.6), True)
        search.stage = 'worker'
        search.future = Future()
        search.future.set_exception(RuntimeError('worker failure'))
        search.advance(time_budget=.006)
        self.assertTrue(search.done)
        self.assertIsNone(search.path)
        self.assertEqual(search.error, 'RuntimeError')

    def test_goal_only_matches_original_exact_bins_and_goal(self):
        from free_traffic import SolidIndex
        from village_maintenance import FootRoute
        parts = [
            {'id': 'wall', 'bounds': [[3.9, 0., -.2], [.2, 2., .4]]},
            {'id': 'door', 'bounds': [[1.8, 0., 0.], [.2, 2., 1.]], 'doorLeaf': True},
            {'id': 'far', 'bounds': [[90., 0., 90.], [1., 2., 1.]]},
        ]
        index = SolidIndex(parts)
        world = SimpleNamespace(terrain=FlatTerrain(), solid_rows=lambda: iter(parts),
                                collision_solids=lambda: index,
                                body_box=lambda p: ([p[0]-.25, p[1]+.015, p[2]-.25], [.5, 1.585, .5]))
        target = {'id': 'target', 'bounds': [[4.8, 0., 0.], [.3, 1., .3]], 'furniture': True}
        old = FootRoute(world, [4., 0., 1.], part=target, allow_doors=False)
        new = FootRoute(world, [4., 0., 1.], part=target, allow_doors=False, goal_only=True)
        for p in ([3.9, 0., 0.], [4., 0., 1.], [4.1, 0., .1], [1.9, 0., .5]):
            self.assertEqual(old.nearby(p), new.nearby(p))
            self.assertEqual(old.goal(p), new.goal(p))

    def test_scheduled_local_detour_visits_each_bin_once_without_full_world_scan(self):
        from free_traffic import HospitalSolidIndex, SolidIndex, ZonedSolidIndex
        from village_maintenance import FootRoute
        wall = {'id': 'wall', 'bounds': [[-.65, 0., -.1], [1.3, 2., .2]]}
        door = {'id': 'door', 'bounds': [[-2., 0., 1.], [4., 2., .1]], 'doorLeaf': True}
        distant = {'id': 'room', 'bounds': [[95., 0., 95.], [1., 3., 1.]]}
        index = ZonedSolidIndex(SolidIndex([wall]), HospitalSolidIndex([door, distant]))
        world = SimpleNamespace(terrain=FlatTerrain(), solid_rows=lambda: iter(index),
                                collision_solids=lambda: index,
                                village=SimpleNamespace(walk_height=lambda x,z,y: 0.),
                                body_box=lambda p: ([p[0]-.25, .015, p[2]-.25], [.5, 1.585, .5]))
        def detour():
            route = FootRoute(world, [.25, 0., -2.5], destination=[.25, 0., 2.5], exact=True)
            while not route.done:
                route.advance(8)
            return route

        reference = detour()
        self.assertTrue(reference.path)
        world._simulation_active = True
        with patch.object(world, 'solid_rows', side_effect=AssertionError('full scan')), \
                patch.object(index, 'nearby', wraps=index.nearby) as nearby:
            local = detour()
            self.assertEqual(local.path, reference.path)
            self.assertEqual(local.expanded, reference.expanded)
            for point in local.path:
                self.assertEqual(local.nearby(point), reference.nearby(point))
            self.assertGreater(nearby.call_count, 0)
            self.assertEqual(nearby.call_count, len(local.bins))
            self.assertLess(nearby.call_count, local.expanded)

    def test_budgeted_foot_snapshot_matches_original_and_detaches(self):
        from village_maintenance import FootSnapshotPreparation, navigation_snapshot
        part = {'id': 'wall', 'bounds': [[2., 0., 0.], [1., 2., 1.]],
                'pieces': [{'bounds': [[2., 0., 0.], [1., 2., 1.]]}]}
        structure = SimpleNamespace(rows={}, colliders={})
        village = SimpleNamespace(structure=structure, door_revision=0,
                                  construction_solids=lambda: iter(()))
        world = SimpleNamespace(village=village, revision=1,
                                terrain=SimpleNamespace(doc={'heights': [0]}),
                                solid_rows=lambda: iter([part]), _tick_count=1)
        opts = {'destination': [3., 0., 0.]}
        expected = pickle.loads(navigation_snapshot(world, [0., 0., 0.], opts)[0])
        prep = FootSnapshotPreparation(world, [0., 0., 0.], opts)
        for i in range(100):
            world._tick_count += 1
            prep.advance()
            if prep.done:
                break
        self.assertTrue(prep.done)
        marker, header, chunks = prep.value
        self.assertEqual(marker, 'foot-v2')
        result = pickle.loads(header)
        for field, ident, data in chunks:
            result[field].extend(pickle.loads(data))
        self.assertEqual(result, expected)
        part['pieces'][0]['bounds'][0][0] = 99.
        self.assertEqual(pickle.loads(chunks[-1][2])[0]['pieces'][0]['bounds'][0][0], 2.)

    def test_foot_snapshot_budget_shared_per_tick(self):
        from village_maintenance import FootSnapshotPreparation
        world = SimpleNamespace(_tick_count=7, _foot_budget_tick=7, _foot_budget_used=.005)
        prep = FootSnapshotPreparation(world, [0., 0., 0.], {})
        prep.advance()
        self.assertFalse(prep.done)
        self.assertIsNone(prep.header)

    def test_foot_snapshot_batches_rows_and_reuses_visual_only_epoch(self):
        from village_maintenance import FootSnapshotPreparation
        rows = [{'id': str(i), 'bounds': [[float(i)/10, 0., 0.], [1., 2., 1.]]}
                for i in range(100)]
        village = SimpleNamespace(structure=SimpleNamespace(rows={}, colliders={}),
                                  door_revision=0, construction_solids=lambda: iter(()))
        world = SimpleNamespace(village=village, revision=1, _scene_revision=1,
                                _scene_epoch=4, _scene_packet={},
                                terrain=SimpleNamespace(doc={'heights': [0]}),
                                solid_rows=lambda: iter(rows))
        opts = {'destination': [3., 0., 0.]}
        def prepare():
            prep = FootSnapshotPreparation(world, [0., 0., 0.], opts)
            for _ in range(100):
                prep.advance(.1)
                if prep.done:
                    break
            self.assertTrue(prep.done)
            return prep
        first = prepare()
        self.assertEqual(len(first.value[2]), 4)
        self.assertEqual([row for _, _, data in first.value[2] for row in pickle.loads(data)], rows)
        world.revision = world._scene_revision = 2
        second = prepare()
        self.assertIs(second.value, first.value)
        world._scene_epoch = 5
        rows[0]['bounds'][0][0] = 99.
        third = prepare()
        self.assertIsNot(third.value, first.value)
        self.assertEqual(pickle.loads(first.value[2][0][2])[0]['bounds'][0][0], 0.)


if __name__ == '__main__':
    unittest.main()
