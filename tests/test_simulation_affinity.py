"""OS affinity must be optional, reversible and scoped to the calling thread."""
import os
import unittest
from types import SimpleNamespace
from unittest.mock import patch, call

from village_maintenance import (NavigationWorkers, _worker_affinity,
                                 simulation_affinity, simulation_cpu)


class SimulationCPUTests(unittest.TestCase):
    def test_quota_sparse_mask_and_opt_out(self):
        allowed = {2, 4, 6, 8}
        self.assertEqual(simulation_cpu(allowed, 4, 'auto'), 8)
        self.assertEqual(simulation_cpu(allowed, 2, '4'), 4)
        for setting in ('off', '-1', '3', 'invalid'):
            self.assertIsNone(simulation_cpu(allowed, 4, setting))
        self.assertIsNone(simulation_cpu(allowed, 3, 'auto'))
        self.assertIsNone(simulation_cpu({2}, 4, '2'))

    def test_other_platforms_do_not_request_binding(self):
        with patch('village_maintenance.os', SimpleNamespace()):
            pool = NavigationWorkers(0)
            with simulation_affinity(pool) as core:
                self.assertIsNone(core)
            pool.close()

    def test_cleanup_even_if_simulation_raises(self):
        with patch.object(os, 'sched_getaffinity', return_value={1, 3, 5, 6}, create=True), \
                patch.object(os, 'sched_setaffinity', create=True) as bind:
            with self.assertRaises(RuntimeError):
                with simulation_affinity(SimpleNamespace(simulation_cpu=5)) as core:
                    self.assertEqual(core, 5)
                    raise RuntimeError('test')
            self.assertEqual(bind.call_args_list, [call(0, {5}), call(0, {1, 3, 5, 6})])

    def test_restricted_container_falls_back_to_os_scheduler(self):
        with patch.object(os, 'sched_getaffinity', return_value={1, 3, 5, 6}, create=True), \
                patch.object(os, 'sched_setaffinity', side_effect=PermissionError, create=True), \
                self.assertLogs(level='WARNING'):
            with simulation_affinity(SimpleNamespace(simulation_cpu=5)) as core:
                self.assertIsNone(core)
            _worker_affinity({1, 3, 6})

    def test_lazy_navigation_workers_receive_the_other_cores(self):
        with patch.object(os, 'sched_getaffinity', return_value={1, 3, 5, 6}, create=True), \
                patch.object(os, 'sched_setaffinity', create=True) as bind, \
                patch.dict(os.environ, {'SECOND_LIVE_SIMULATION_CPU': 'auto'}), \
                patch('village_maintenance.available_cpu_count', return_value=4), \
                patch('village_maintenance.ProcessPoolExecutor') as executor:
            pool = NavigationWorkers(2)
            self.assertEqual(pool.simulation_cpu, 6)
            kwargs = executor.call_args.kwargs
            bind.assert_not_called()
            kwargs['initializer'](*kwargs['initargs'])
            bind.assert_called_once_with(0, {1, 3, 5})
            pool.close()
