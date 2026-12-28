"""One real-time clock for the hotel, Free World and authoritative weather."""
import math
import tempfile
import unittest

from free_world import FreeWorld, L, SharedDay
from world_weather import (SEASON_SECONDS, YEAR_SECONDS, WEATHER_SECONDS, season_info,
                           weather_conditions, weather_schedule)

EPOCH = 1798416000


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
            wall = [EPOCH+3300.]
            season = season_info(wall[0])['id']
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
            self.assertEqual(season_info(second['weatherTime'])['id'], season)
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
        examples = {}
        for block in range(EPOCH//WEATHER_SECONDS, (EPOCH+YEAR_SECONDS)//WEATHER_SECONDS):
            _, _, events = weather_schedule(block)
            for kind, start, duration in events:
                examples.setdefault(kind, (block*WEATHER_SECONDS+start, duration))
        self.assertEqual(set(examples), {'cloud', 'rain', 'storm', 'snow'})
        for kind, (start, duration) in examples.items():
            first = weather_conditions(start)
            self.assertAlmostEqual(first['rain'], 0)
            self.assertAlmostEqual(first['snow'], 0)
            last = weather_conditions(start+duration)
            self.assertAlmostEqual(last['wetness'], 0)
            self.assertAlmostEqual(last['cover'], 0)
            self.assertAlmostEqual(last['cloud'], .19)

        start, duration = examples['rain']
        self.assertGreater(weather_conditions(start+.43*duration)['rain'], .5)
        midway = weather_conditions(start+.22*duration)
        self.assertAlmostEqual(midway['rain'],
                               weather_conditions(start+.28*duration)['rain']/2)
        self.assertAlmostEqual(weather_conditions(start+.66*duration)['rain'], 0)
        self.assertGreater(weather_conditions(start+.66*duration)['wetness'], .5)
        start, duration = examples['storm']
        self.assertGreaterEqual(weather_conditions(start+.40*duration)['storm'], .7)
        start, duration = examples['snow']
        self.assertGreater(weather_conditions(start+.46*duration)['snow'], .5)
        self.assertLess(weather_conditions(start+.46*duration)['temperature'], 0)
        self.assertGreater(weather_conditions(start+.72*duration)['cover'], .3)
        self.assertAlmostEqual(weather_conditions(start+.72*duration)['snow'], 0)
        self.assertGreater(weather_conditions(start+.72*duration)['temperature'], 0)

    def test_varied_schedules_have_long_clear_spells_and_rare_snow(self):
        def clear(w):
            return (w['cloud'] <= .5 and w['storm'] <= .28
                    and max(w['rain'], w['snow']) <= .035
                    and not (w['cover'] > .04 and w['temperature'] > 0))

        totals = dict(clear=0, dry=0, snow=0, rain=0, samples=0)
        event_types, starts, lengths, patterns = set(), set(), set(), set()
        snow_blocks = []
        climates = {name: dict(samples=0, temperature=0., snow=0) for name in ('winter', 'spring', 'summer', 'autumn')}
        streak = longest = 0
        # Three successive game years, with distinct hashed weather fronts.
        for group_start in range(EPOCH//WEATHER_SECONDS, (EPOCH+3*YEAR_SECONDS)//WEATHER_SECONDS, YEAR_SECONDS//WEATHER_SECONDS):
            for block in range(group_start, group_start+YEAR_SECONDS//WEATHER_SECONDS):
                frames, strikes, events = weather_schedule(block)
                self.assertEqual(frames[-1][1:], weather_schedule(block+1)[0][0][1:])
                self.assertTrue(all(a[0]<b[0] for a,b in zip(frames,frames[1:])))
                for frame in frames:
                    self.assertTrue(all(0 <= v <= 1 for v in frame[1:-1]))
                patterns.add(tuple(kind for kind, _, _ in events))
                for kind, at, duration in events:
                    event_types.add(kind)
                    starts.add(round(at))
                    lengths.add(round(duration))
                    if kind=='snow':
                        snow_blocks.append(block)
                        season = season_info((block+.5)*WEATHER_SECONDS)
                        self.assertTrue(season['id']=='winter' or
                                        (season['id']=='spring' and season['progress']<.25) or
                                        (season['id']=='autumn' and season['progress']>.75))
                for strike in strikes:
                    self.assertGreater(weather_conditions(block*WEATHER_SECONDS+strike)['storm'], .28)
                block_clear = 0
                for t in range(0, WEATHER_SECONDS, 30):
                    w = weather_conditions(block*WEATHER_SECONDS+t)
                    season = season_info(block*WEATHER_SECONDS+t)['id']
                    sample = climates[season]
                    sample['samples'] += 1
                    sample['temperature'] += w['temperature']
                    sample['snow'] += w['snow'] > .035
                    sunny = clear(w)
                    block_clear += sunny
                    totals['clear'] += sunny
                    totals['dry'] += max(w['rain'], w['snow']) <= .035
                    totals['rain'] += w['rain'] > .035
                    totals['snow'] += w['snow'] > .035
                    totals['samples'] += 1
                    streak = streak+30 if sunny else 0
                    longest = max(longest, streak)
                self.assertGreaterEqual(block_clear, .70*WEATHER_SECONDS/30)
            # Every full six-block group lying entirely in winter has one snow front.
            for first in range(group_start, group_start+YEAR_SECONDS//WEATHER_SECONDS, 6):
                if first%6==0 and all(season_info((b+.5)*WEATHER_SECONDS)['id']=='winter' for b in range(first,first+6)):
                    self.assertEqual(sum(first <= b < first+6 for b in snow_blocks), 1)
            streak = 0
        self.assertTrue(all(b-a>=3 for a,b in zip(snow_blocks,snow_blocks[1:])))
        self.assertEqual(event_types, {'cloud','rain','storm','snow'})
        self.assertIn((), patterns)
        self.assertIn(('rain','rain'), patterns)
        self.assertTrue(('rain','storm') in patterns or ('storm','rain') in patterns)
        self.assertGreater(len(starts), 100)
        self.assertGreater(len(lengths), 60)
        self.assertGreaterEqual(totals['clear']/totals['samples'], .80)
        self.assertGreaterEqual(totals['dry']/totals['samples'], .90)
        self.assertGreater(totals['rain']/totals['samples'], .02)
        self.assertTrue(.001 <= totals['snow']/totals['samples'] <= .01)
        self.assertGreaterEqual(longest, 33*60)
        averages = {s: d['temperature']/d['samples'] for s,d in climates.items()}
        self.assertGreater(averages['summer'], 24)
        self.assertLess(averages['winter'], 8)
        self.assertGreater(averages['summer']-averages['winter'], 18)
        for shoulder in ('spring', 'autumn'):
            self.assertTrue(averages['winter'] < averages[shoulder] < averages['summer'])
        self.assertEqual(climates['summer']['snow'], 0)
        self.assertGreater(climates['winter']['snow'], climates['spring']['snow']+climates['autumn']['snow'])

    def test_calendar_repeats_and_temperature_is_continuous(self):
        self.assertEqual(SEASON_SECONDS, 90*3600)
        self.assertEqual(YEAR_SECONDS, 360*3600)
        names = ('winter', 'spring', 'summer', 'autumn')
        for year in (-1, 0, 1):
            for i, name in enumerate(names):
                start = EPOCH+year*YEAR_SECONDS+i*SEASON_SECONDS
                self.assertEqual(season_info(start)['id'], name)
                self.assertEqual(season_info(start-1)['id'], names[i-1])
                self.assertAlmostEqual(season_info(start+SEASON_SECONDS/2)['progress'], .5)
                before, after = season_info(start-.001), season_info(start+.001)
                self.assertAlmostEqual(before['offset'], after['offset'], places=5)
                for k, v in weather_conditions(start-.001).items():
                    self.assertAlmostEqual(v, weather_conditions(start+.001)[k], places=4)
        self.assertEqual(season_info(float('nan')), season_info(0))

    def test_weather_reconstructs_after_restart_or_out_of_order_queries(self):
        block = 374660
        schedule = weather_schedule(block)
        time = block*WEATHER_SECONDS+1234.5
        weather = weather_conditions(time)
        for other in range(block-50, block+50):
            weather_schedule(other)
        weather_schedule.cache_clear()
        self.assertEqual(weather_schedule(block), schedule)
        self.assertEqual(weather_conditions(time), weather)

    def test_cycle_is_finite_and_continuous_across_midnight_and_seams(self):
        for end in (-4800, 0, 4800, 9600, 3600, 374660*4800):
            before, after = weather_conditions(end-.0001), weather_conditions(end+.0001)
            for k, v in before.items():
                self.assertTrue(math.isfinite(v))
                self.assertAlmostEqual(v, after[k], places=4, msg=k)
        self.assertEqual(weather_conditions(float('nan')), weather_conditions(0))


if __name__ == '__main__':
    unittest.main()
