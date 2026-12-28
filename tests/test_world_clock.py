"""One real-time clock for the hotel, Free World and authoritative weather."""
import math
import tempfile
import unittest

from free_world import FreeWorld, L, SharedDay
from world_weather import WEATHER_SECONDS, weather_conditions


class WorldClockTests(unittest.TestCase):
    def test_day_advances_at_one_hour_per_day(self):
        day = SharedDay(wall=lambda: 0.)
        self.assertEqual(L['daySeconds'], 3600)
        self.assertEqual(day.phase(900), .25)
        self.assertEqual(day.phase(1800), .5)
        self.assertEqual(day.phase(2700), .75)
        self.assertEqual(day.phase(3600), 0.)
        # Five minutes of real time advance two game hours, even after
        # midnight and with a previously saved sleep offset.
        shifted = SharedDay(wall=lambda: 0., offset=300.)
        self.assertAlmostEqual((shifted.phase(3750)-shifted.phase(3450)) % 1, 2/24)

    def test_hotel_sleep_keeps_weather_and_persists_day_offset(self):
        with tempfile.TemporaryDirectory() as directory:
            clock = [100.]
            wall = [3300.]
            world = FreeWorld(directory, clock=lambda: clock[0], wall=lambda: wall[0])
            self.addCleanup(world.stop_simulation)
            self.assertEqual(world.village.day_seconds, L['daySeconds'])
            before = world.traffic.weather.copy()
            self.assertTrue(world.day.night())
            first = world.day.poll('guest', True, set())
            self.assertFalse(first['skipped'])
            self.assertEqual(first['weatherTime'], wall[0])
            clock[0] += 2.1
            wall[0] += 2.1
            second = world.day.poll('guest', True, set())
            self.assertTrue(second['skipped'])
            self.assertAlmostEqual(second['dayPhase'], 7/24)
            self.assertEqual(second['weatherTime'], wall[0])
            world.update_weather()
            expected = weather_conditions(wall[0])
            self.assertEqual(world.traffic.weather, expected)
            self.assertIs(world.village.weather, world.traffic.weather)
            self.assertLess(max(abs(before[k]-expected[k]) for k in before), .1)
            restarted = FreeWorld(directory, clock=lambda: clock[0], wall=lambda: wall[0])
            self.addCleanup(restarted.stop_simulation)
            self.assertAlmostEqual(restarted.day.phase(), 7/24)
            self.assertEqual(restarted.traffic.weather, expected)

    def test_weather_fronts_hold_and_change_gradually(self):
        self.assertEqual(WEATHER_SECONDS, 4800)
        self.assertAlmostEqual(weather_conditions(420)['cloud'], .16)
        self.assertAlmostEqual(weather_conditions(1560)['cloud'], (.32+.74)/2)
        self.assertEqual(weather_conditions(1620)['rain'], 0)
        self.assertAlmostEqual(weather_conditions(1710)['rain'], .55)
        self.assertAlmostEqual(weather_conditions(1810)['rain'], .78)
        self.assertEqual(weather_conditions(1860)['storm'], 1)
        self.assertGreater(weather_conditions(1920)['storm'], .8)
        self.assertEqual(weather_conditions(2040)['rain'], 0)
        self.assertGreater(weather_conditions(2040)['wetness'], .8)
        self.assertEqual(weather_conditions(2400)['wetness'], 0)
        self.assertEqual(weather_conditions(3800)['rain'], 0)
        self.assertGreater(weather_conditions(3800)['snow'], .7)
        self.assertGreater(weather_conditions(3940)['cover'], .6)
        self.assertEqual(weather_conditions(4320)['cover'], 0)

    def test_weather_favours_long_clear_and_dry_periods(self):
        def clear(w):
            return (w['cloud'] <= .5 and w['storm'] <= .28
                    and max(w['rain'], w['snow']) <= .035
                    and not (w['cover'] > .04 and w['temperature'] > 0))

        for cycle in range(3):
            start = cycle*WEATHER_SECONDS
            samples = [weather_conditions(start+t) for t in range(int(WEATHER_SECONDS))]
            dry = sum(max(w['rain'], w['snow']) <= .035 for w in samples)
            sunny = sum(clear(w) for w in samples)
            rain = sum(w['rain'] > .035 for w in samples)
            snow = sum(w['snow'] > .035 for w in samples)
            self.assertGreaterEqual(dry, .84*WEATHER_SECONDS)
            self.assertGreaterEqual(sunny, .75*WEATHER_SECONDS)
            self.assertTrue(60 < rain < 8*60)
            self.assertTrue(60 < snow < 6*60)
            # At least 33 uninterrupted clear minutes spanning the seam.
            self.assertTrue(all(clear(weather_conditions(start+t))
                                for t in range(4320, 6301)))

    def test_cycle_is_finite_and_continuous_across_midnight_and_seams(self):
        for end in (-4800, 0, 4800, 9600, 3600):
            before, after = weather_conditions(end-.0001), weather_conditions(end+.0001)
            for k, v in before.items():
                self.assertTrue(math.isfinite(v))
                self.assertAlmostEqual(v, after[k], places=4, msg=k)
        self.assertEqual(weather_conditions(float('nan')), weather_conditions(0))


if __name__ == '__main__':
    unittest.main()
