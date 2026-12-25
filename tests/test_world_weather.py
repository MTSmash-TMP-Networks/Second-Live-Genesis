"""The weather is sampled from server time, never from an individual client."""
import tempfile
import unittest

from free_world import FreeWorld
from world_weather import weather_conditions, WEATHER_SECONDS


class WeatherTests(unittest.TestCase):
    def test_surface_memory_and_precipitation(self):
        for epoch in (0, 47 * WEATHER_SECONDS, -WEATHER_SECONDS):
            sample = lambda offset: weather_conditions(epoch + offset)
            self.assertEqual(sample(65)['wetness'], 0)
            self.assertEqual(sample(300)['storm'], 1)
            self.assertEqual(sample(420)['rain'], 0)
            self.assertGreater(sample(420)['wetness'], 0.6)
            self.assertGreater(sample(527)['snow'] * sample(527)['rain'], 0)
            self.assertLess(sample(650)['temperature'], 0)
            self.assertGreater(sample(650)['snow'], .8)
            self.assertGreater(sample(763)['cover'], .8)
            self.assertEqual(sample(763)['snow'], 0)
            self.assertLess(sample(835)['cover'], sample(763)['cover'])
            self.assertGreater(sample(835)['wetness'], .5)
            self.assertEqual(sample(943)['wetness'] + sample(943)['cover'], 0)
            self.assertEqual(sample(WEATHER_SECONDS), sample(0))

    def test_bounds_and_continuity(self):
        prev = weather_conditions(-.25)
        for i in range(WEATHER_SECONDS * 4 + 1):
            values = weather_conditions(i / 4)
            self.assertFalse(values['snow'] and values['storm'])
            self.assertLessEqual(values['snow'] + values['rain'], 1.)
            for key, value in values.items():
                if key != 'temperature':
                    self.assertTrue(0 <= value <= 1, (key, value))
                self.assertLess(abs(value - prev[key]), .1 if key == 'temperature' else .02)
            prev = values

    def test_world_weather_uses_shared_wall_clock_even_after_sleep(self):
        with tempfile.TemporaryDirectory() as tmp:
            world = FreeWorld(tmp, lambda: 100.)
            self.addCleanup(world.stop_simulation)
            for i, second in enumerate((300., 650., 763., 835., 950.)):
                world.day.wall = lambda: second
                world.day.offset += 270.
                world.tick_village(100. + .05*i)
                self.assertIs(world.village.weather, world.traffic.weather)
                self.assertEqual(world.traffic.weather, weather_conditions(second))
                self.assertEqual(world.window_snapshot()['weatherTime'], second)
