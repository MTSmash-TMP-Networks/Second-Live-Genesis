"""Time the 20 Hz server scheduler on a native rain and snow drive.

python scripts/world_paced_benchmark.py --assets .sl-native/assets/polyhaven --require-under-ms 50

The scheduler sleeps in real time. Only game and weather timestamps are
scripted so the same road, controls and conditions can be replayed. Each
sample starts at wake-up and ends on entry to the next wait, including lock
waits, phase yields and housekeeping. Driver input and sleep are separate.
"""
import argparse
import gc
import json
import math
from pathlib import Path
import random
import statistics
import sys
import tempfile
import threading
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR
from server import NavigationWorkers, RealtimeGC, report_slow_gc
from village_structure import load_native_buildings


def timings(samples):
    ordered = sorted(samples)
    return {
        'meanMs': round(statistics.mean(ordered), 3),
        **{f'p{k}Ms': round(ordered[math.ceil(k * len(ordered) / 100) - 1], 3)
           for k in (50, 95, 99)},
        'maxMs': round(ordered[-1], 3),
        'atOrAbove50Ms': sum(t >= 50 for t in samples),
    }


def controls(traffic, car, route, distance):
    """Follow the local lane tangent with ordinary steering and throttle."""
    pos = car['position']
    distance = min((distance + i * .2 for i in range(-4, 10)),
                   key=lambda d: math.dist(route.sample(d)[:2], (pos[0], pos[2])))
    x, z, _ = route.sample(distance + 5.)
    angle = car['yaw'] - math.atan2(pos[0] - x, pos[2] - z)
    steer = 2.3 * math.atan2(math.sin(angle), math.cos(angle))
    u, v = math.sin(car['yaw']), math.cos(car['yaw'])
    target = 6.5
    for other in traffic.cars.values():
        if other is car:
            continue
        dx, dz = other['position'][0] - pos[0], other['position'][2] - pos[2]
        gap = -dx * u - dz * v
        if 0 < gap < 18 and abs(dx * v - dz * u) < 2.1:
            target = min(target, max(0., (gap - 6.) * .83))
    gas = (target - car['speed']) * .65
    return distance, [min(1., max(-1., a)) for a in (gas, steer)]


class ReplayClock:
    """All services, including those keeping the original clock, see the same step."""
    step = 0

    def __call__(self):
        return 100. + .05 * self.step


class PacedDrive(threading.Event):
    """Submit one acknowledged control between consecutive scheduler ticks."""

    def __init__(self, world, policy, mode, ticks):
        super().__init__()
        self.world, self.policy, self.mode, self.ticks = world, policy, mode, ticks
        self.samples, self.inputs = [], []
        self.meters = 0.
        player = world.players['p']
        car = self.car = world.traffic.cars['car-2']
        player['position'] = world.traffic.safe_exit(world, car, 'p')
        if player['position'] is None:
            raise RuntimeError('No valid driving entry point')
        world.traffic.enter(world, 'p', player, {'id': car['id']}, world.clock())
        self.position = car['position'][:]
        self.route = world.traffic.routes[car['route']]
        self.distance = car['d']
        self.packet = dict(action='drive_input', vehicleId=car['id'], queueDrive=True,
                           lease=player['lease'], life=player['life'], handbrake=False)

    def record(self, wall_ms, cpu_ms):
        world, car = self.world, self.car
        info = world.simulation_timing
        if info['ticks'] != len(self.inputs) or info['tickHz'] != 20:
            raise RuntimeError(f'Missing or out-of-order scheduler step {len(self.inputs)}')
        if car['owner'] != 'p' or car['hp'] <= 0:
            raise RuntimeError('Driver lost the test vehicle')
        traffic = world.traffic
        pos = car['position']
        self.meters += math.dist(pos, self.position)
        self.position = pos[:]
        nearby = [(math.dist(pos, n['position']), n['slot']) for n in world.village.npcs
                  if n['hp'] > 0 and not n.get('medicalInCar')]
        nearest, slot = min(nearby)
        self.samples.append(dict(
            **info, wallMs=wall_ms, threadCpuMs=cpu_ms, speed=car['speed'],
            precipitation=traffic.weather[self.mode], grip=car['weatherGrip'],
            nearestNpc=slot, nearestMeters=round(nearest, 2),
            npcsWithin30m=sum(d < 30 for d, _ in nearby),
            carsWithin30m=sum(other is not car and math.dist(pos, other['position']) < 30
                              for other in traffic.cars.values())))

    def wait(self, timeout):
        end = time.perf_counter_ns()
        if self.inputs:
            self.record((end - self.start_ns) / 1e6, (time.thread_time_ns() - self.cpu_ns) / 1e6)
            if len(self.samples) == self.ticks:
                return True
            if len(self.samples) % 10 == 0:
                self.policy.maybe_collect(False)
        self.distance, drive = controls(self.world.traffic, self.car, self.route, self.distance)
        seq = len(self.inputs) + 1
        self.world.clock.step = seq
        start = time.perf_counter_ns()
        reply = self.world.drive_request('p', dict(self.packet, driveSeq=seq, drive=drive))
        self.inputs.append((time.perf_counter_ns() - start) / 1e6)
        if not reply['applied'] or reply['driveAck'] != seq:
            raise RuntimeError(f'Drive command {seq} was not acknowledged')
        # Charge the driver and measurement overhead against available sleep.
        if super().wait(max(0., timeout - (time.perf_counter_ns() - end) / 1e9)):
            return True
        self.cpu_ns = time.thread_time_ns()
        self.start_ns = time.perf_counter_ns()
        return False

    def results(self, limit):
        rows = self.samples
        if len(rows) != self.ticks or len(self.inputs) != self.ticks:
            raise RuntimeError(f'Incomplete {self.mode} drive ({len(rows)}/{self.ticks})')
        moving_near = [r['wallMs'] for r in rows if r['speed'] > .5 and r['npcsWithin30m'] >= 2]
        if self.meters <= min(40, self.ticks * .06) or not moving_near or not any(
                r['carsWithin30m'] for r in rows):
            raise RuntimeError('Drive did not reach moving traffic near multiple NPCs')
        if not all(r['precipitation'] > .5 and r['grip'] < 1 for r in rows):
            raise RuntimeError('Weather or vehicle grip outside test conditions')
        wall = [r['wallMs'] for r in rows]
        return dict(
            weather=self.mode, ticks=len(rows), meters=round(self.meters, 1),
            workers=self.world.navigation_workers.count, simulationCpu=rows[-1].get('simulationCpu'),
            vehicles=len(self.world.traffic.cars),
            npcs=len(self.world.village.npcs), peakNpcsWithin30m=max(r['npcsWithin30m'] for r in rows),
            minNpcsWithin30m=min(r['npcsWithin30m'] for r in rows),
            movingNearNpcs=len(moving_near), movingNearWall=timings(moving_near),
            peakCarsWithin30m=max(r['carsWithin30m'] for r in rows),
            minPrecipitation=min(r['precipitation'] for r in rows), maxGrip=max(r['grip'] for r in rows),
            wall=timings(wall), threadCpu=timings([r['threadCpuMs'] for r in rows]),
            control=timings(self.inputs), schedulerOverruns=self.world._tick_overruns,
            deferredDrives=sum(r.get('deferredDrives', 0) for r in rows),
            slowest=sorted(rows, key=lambda r: -r['wallMs'])[:3], limitMs=limit,
            missedLimit=sum(t >= limit for t in wall) if limit is not None else None)


def run(profiles, pool, mode, ticks, limit):
    random.seed(1818)
    offset = 270. if mode == 'rain' else 631.
    with tempfile.TemporaryDirectory(prefix='second-live-paced-') as tmp:
        clock = ReplayClock()
        world = FreeWorld(tmp, clock, wall=lambda: offset + clock.step * .05,
                          native_buildings=profiles)
        world._simulation_active = True
        world.navigation_workers = world.village.navigation_workers = pool
        policy = RealtimeGC.for_world(world)
        try:
            world.enter('p', dict(slot=0, nickname='P', avatar=DEFAULT_AVATAR))
            drive = PacedDrive(world, policy, mode, ticks)
            world._simulation_stop = drive
            world._simulation_loop()
            if pool.unavailable or pool.failed:
                raise RuntimeError('Navigation workers unavailable or failed')
            return drive.results(limit)
        finally:
            world.stop_simulation()
            policy.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--assets', type=Path, default=Path('.sl-native/assets/polyhaven'))
    parser.add_argument('--weather', choices=('rain', 'snow', 'both'), default='both')
    parser.add_argument('--ticks', type=int, default=400, help='20 to 1200 per weather')
    parser.add_argument('--require-under-ms', type=float, help='Fail if any wall sample reaches this limit')
    args = parser.parse_args()
    if not 20 <= args.ticks <= 1200:
        parser.error('Choose 20 to 1200 ticks per weather')
    limit = args.require_under_ms
    if limit is not None and not (math.isfinite(limit) and limit > 0):
        parser.error('Use a positive finite wall-time limit')
    profiles = load_native_buildings(args.assets)
    if not (profiles.get('village') and profiles.get('vehicles') and profiles.get('service', {}).get('hospital')):
        parser.error('Native village, vehicle and hospital models are required')
    callback = report_slow_gc()
    pool = NavigationWorkers(2)
    gc.callbacks.append(callback)
    try:
        missed = 0
        for mode in ('rain', 'snow') if args.weather == 'both' else (args.weather,):
            result = run(profiles, pool, mode, args.ticks, limit)
            print(json.dumps(result, allow_nan=False), flush=True)
            missed += result['missedLimit'] or 0
        if missed:
            raise SystemExit(f'{missed} scheduler steps at or above {limit:g} ms')
    finally:
        pool.close()
        gc.callbacks.remove(callback)


if __name__ == '__main__':
    main()
