import pickle
import unittest
from concurrent.futures import Future
from types import SimpleNamespace
from unittest.mock import patch

from vehicle_service import RecoveryGrid
from village_maintenance import DeferredRecoverySearch, DeferredRepairPlan, solve_recovery_grid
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


if __name__ == '__main__':
    unittest.main()
