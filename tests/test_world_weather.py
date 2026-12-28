"""The weather is sampled from server time, never from an individual client."""
import tempfile
import unittest

from free_world import FreeWorld
from world_weather import weather_conditions, weather_schedule, WEATHER_SECONDS


class WeatherTests(unittest.TestCase):
    def test_surface_memory_and_precipitation(self):
        # Front timing and strength now vary by season and block. Check a
        # real rain, storm and snow front at the same relative stages.
        for block,kind in ((-1,'rain'),(2,'storm'),(181,'snow')):
            epoch=block*WEATHER_SECONDS
            event,=weather_schedule(block)[2]
            self.assertEqual(event[0],kind)
            _,start,duration=event
            def sample(fraction):
                return weather_conditions(epoch+start+fraction*duration)
            self.assertEqual(sample(0)['wetness']+sample(0)['cover'],0)
            if kind=='snow':
                self.assertLess(sample(.46)['temperature'],0)
                self.assertGreater(sample(.46)['snow'],.5)
                self.assertEqual(sample(.66)['snow'],0)
                self.assertGreater(sample(.66)['cover'],.4)
                self.assertLess(sample(.88)['cover'],sample(.66)['cover'])
                self.assertGreater(sample(.88)['wetness'],.2)
            else:
                self.assertGreater(sample(.43)['rain'],.5)
                if kind=='storm':
                    self.assertGreater(sample(.4)['storm'],.9)
                self.assertEqual(sample(.73)['rain'],0)
                self.assertGreater(sample(.73)['wetness'],.4)
                self.assertLess(sample(.88)['wetness'],sample(.73)['wetness'])
            self.assertEqual(sample(1)['wetness']+sample(1)['cover'],0)
            # Adjacent blocks share a continuous climate, not a repeating day.
            boundary=epoch+WEATHER_SECONDS
            for key,value in weather_conditions(boundary).items():
                self.assertAlmostEqual(weather_conditions(boundary-.001)[key],value,places=6)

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
