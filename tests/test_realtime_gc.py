import unittest
from threading import RLock
from unittest.mock import Mock, patch
from server import RealtimeGC


class RealtimeGCTest(unittest.TestCase):
    def test_world_warmup_precedes_full_collection_and_policy_baseline(self):
        events = []
        world = Mock(lock=RLock())
        world.collision_solids.side_effect = lambda: events.append('collision')
        world.scene_packet.return_value = b'scene'
        world.freeze_transport_snapshot.side_effect = lambda data: events.append('snapshot')
        with patch('server.gc.collect', side_effect=lambda gen: events.append(gen)), \
                patch.object(RealtimeGC, '__init__', side_effect=lambda: events.append('policy')):
            RealtimeGC.for_world(world)
        self.assertEqual(events, ['collision', 'snapshot', 2, 'policy'])
        world.freeze_transport_snapshot.assert_called_once_with({
            'sceneCollision': b'scene', 'hospital': world.medical.station,
            'serviceStation': world.traffic.service.station,
        })

    def test_idle_only_full_collection_and_pressure_escape(self):
        time = [0.]
        blocks = [1000]
        rss = [100*1024*1024]
        emergency = [False]
        collector = Mock()
        collector.get_threshold.return_value = (700, 10, 10)
        collector.collect.return_value = 0
        with patch('builtins.print'):
            policy = RealtimeGC(lambda: time[0], lambda: blocks[0], collector,
                                rss=lambda: rss[0], limit_pressure=lambda: emergency[0])
            collector.set_threshold.assert_called_once_with(700, 10, 1_000_000_000)
            time[0] = 100.
            self.assertIsNone(policy.maybe_collect(False))
            collector.collect.assert_not_called()
            time[0] = 106.
            self.assertEqual(policy.maybe_collect(True), 'idle')
            collector.collect.assert_called_once_with(2)
            time[0] = 110.
            self.assertIsNone(policy.maybe_collect(True))
            time[0] = 170.
            blocks[0] += 1_000_000
            self.assertIsNone(policy.maybe_collect(False))
            # Allocated blocks alone (live collision caches) are no longer
            # enough to trigger a full GC in the middle of gameplay.
            time[0] = 230.
            self.assertIsNone(policy.maybe_collect(False))
            rss[0] += 400*1024*1024
            time[0] = 235.
            self.assertIsNone(policy.maybe_collect(False))
            time[0] = 240.
            self.assertIsNone(policy.maybe_collect(False))
            time[0] = 245.
            self.assertEqual(policy.maybe_collect(False), 'allocation-pressure')
            self.assertEqual(collector.collect.call_count, 2)
            time[0] = 310.
            emergency[0] = True
            self.assertEqual(policy.maybe_collect(False), 'allocation-pressure')
            self.assertEqual(collector.collect.call_count, 3)
            policy.close()
            collector.set_threshold.assert_called_with(700, 10, 10)


if __name__ == '__main__':
    unittest.main()
