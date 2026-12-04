"""Bounded server CPU benchmark using real simulation and input handlers.

Run: python scripts/world_tick_benchmark.py --frames 120 --profile
The source fixture has eight NPCs, twelve vehicles and two players: one walks
near the village NPCs, one drives. No assets, browser, network or GPU are timed.
Times are observations, not CI thresholds. --fresh-solids disables cross-tick
reuse for a deterministic state comparison; it does not change physics steps.
"""
import argparse
import cProfile
import hashlib
import io
import json
import math
from pathlib import Path
import pstats
import statistics
import sys
import tempfile
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR


def timings(values):
    ordered = sorted(values)
    return {'meanMs': round(statistics.mean(values), 3),
            'p95Ms': round(ordered[math.ceil(.95 * len(ordered)) - 1], 3),
            'maxMs': round(max(values), 3)}


def run(frames=120, fresh_solids=False, profile=False):
    if not 2 <= frames <= 600:
        raise ValueError('frames must be between 2 and 600')
    with tempfile.TemporaryDirectory(prefix='second-live-simulation-') as tmp:
        now = [100.]
        world = FreeWorld(tmp, lambda: now[0])
        for slot, player in enumerate(('walker', 'driver')):
            world.enter(player, {'slot': slot, 'nickname': player, 'avatar': DEFAULT_AVATAR})
        walker, driver = world.players['walker'], world.players['driver']
        walker['position'] = [-60.43, .075, -40.]
        car = world.traffic.cars['car-1']
        car.update(owner='driver', ownerLife=driver['life'], seatSlot=driver['slot'],
                   npc=False, parked=False, input=[0., 0.], inputAt=now[0])
        driver.update(vehicle=car['id'], vehicleRole='driver', position=car['position'][:])
        start = car['position'][:]
        # Exercise scheduled-world cache ownership with a controlled clock;
        # do not start a competing real-time thread in this measurement.
        world._simulation_active = not fresh_solids
        ticks, walks, controls, corrections = [], [], [], 0
        profiler = cProfile.Profile() if profile else None
        if profiler:profiler.enable()
        for index in range(frames):
            now[0] = 100. + (index + 1) * .05
            walker['seen'] = driver['seen'] = now[0]
            started = time.perf_counter()
            world.traffic.control('driver', driver, {'drive': [1., 0.], 'handbrake': False,
                'vehicleId': car['id'], 'driveSeq': index}, now[0])
            controls.append((time.perf_counter() - started) * 1000)
            started = time.perf_counter()
            world.tick_village(now[0])
            ticks.append((time.perf_counter() - started) * 1000)
            old = walker['position'][:]
            position = [old[0], old[1], old[2] + (.10 if index % 120 < 60 else -.10)]
            started = time.perf_counter()
            corrections += bool(world.update(walker, {'position': position, 'yaw': 0.,
                'life': walker['life'], 'stance': 'walk', 'walkTrail': [old, position]}, now[0]))
            walks.append((time.perf_counter() - started) * 1000)
        if profiler:profiler.disable()
        # A digest covers actual resulting motion/health. Cache-enabled and
        # fresh runs should agree without timing-dependent diagnostic fields.
        state = {'npcs': world.village.snapshot(), 'cars': world.traffic.snapshot(world.players),
                 'players': [{key: row.get(key) for key in ('position', 'yaw', 'hp', 'life', 'vehicle')}
                             for row in (walker, driver)]}
        encoded = json.dumps(state, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
        result = {'fixture': {'frames': frames, 'stepSeconds': .05, 'npcs': len(world.village.npcs),
                             'vehicles': len(world.traffic.cars), 'players': 2,
                             'persistentStaticIndex': not fresh_solids},
                  'tick': timings(ticks), 'walkInput': timings(walks), 'driveInput': timings(controls),
                  'walkCorrections': corrections,
                  'vehicleDisplacementMeters': round(math.dist(start, car['position']), 3),
                  'stateSha256': hashlib.sha256(encoded).hexdigest()}
        if profiler:
            stream = io.StringIO()
            pstats.Stats(profiler, stream=stream).strip_dirs().sort_stats('cumulative').print_stats(18)
            result['profile'] = stream.getvalue()
        world._simulation_active = False
        return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--frames', type=int, default=120)
    parser.add_argument('--fresh-solids', action='store_true')
    parser.add_argument('--profile', action='store_true')
    args = parser.parse_args()
    if not 2 <= args.frames <= 600:parser.error('--frames must be between 2 and 600')
    result = run(args.frames, args.fresh_solids, args.profile)
    profile_text = result.pop('profile', None)
    print(json.dumps(result, indent=2))
    if profile_text:print(profile_text)
