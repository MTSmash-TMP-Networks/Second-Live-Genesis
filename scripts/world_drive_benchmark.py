"""Measure server thread CPU in a repeatable, congested drive, including sync.

First entry is warmed separately. The 20 Hz simulation clock is controlled
and the 10 Hz observer uses the same acknowledgement and immutable snapshots
as the browser. Times exclude queueing, network and client work.
"""
import argparse
import gzip
import json
from pathlib import Path
import tempfile
import time

from world_tick_benchmark import FreeWorld, DEFAULT_AVATAR, cluster_traffic, load_native_buildings, timings, weather_start
from server import RealtimeGC
from world_weather import weather_conditions
from world_sync import WorldInterest, WorldSyncChannel


def run(assets, weather, frames):
    native = load_native_buildings(assets) if assets else None
    if assets and not (native.get('village') and native.get('service', {}).get('hospital')):
        raise ValueError('Missing native village or hospital profiles')
    now = [100.]
    start = weather_start(weather)
    with tempfile.TemporaryDirectory(prefix='second-live-drive-') as tmp:
        world = FreeWorld(tmp, lambda: now[0], native_buildings=native, wall=lambda: start + (now[0]-100.))
        world._simulation_active = True
        policy = RealtimeGC.for_world(world)
        try:
            for slot, uid in enumerate(('walker', 'driver')):
                world.enter(uid, dict(slot=slot, nickname=uid, avatar=DEFAULT_AVATAR))
            walker, driver = world.players['walker'], world.players['driver']
            walker['position'] = [-60.43, .075, -40.]
            car = world.traffic.cars['car-1']
            car.update(owner='driver', ownerLife=driver['life'], seatSlot=driver['slot'],
                       npc=False, parked=False, input=[0., 0.], inputAt=now[0])
            driver.update(vehicle=car['id'], vehicleRole='driver', position=car['position'][:])
            cluster = cluster_traffic(world, car, driver)
            home = next(r for r in world.village.structure.rows.values() if r['kind'] == 'house')
            channel, interest = WorldSyncChannel(trail_deltas=True), WorldInterest()
            cpu = time.thread_time
            ticks, elapsed, polls, holds, sizes, geometry, phases = [], [], [], [], [], [], []
            for i in range(frames+1):
                now[0] += .05
                walker['seen'] = now[0]
                reply = world.request('driver', dict(lease=driver['lease'], action='drive_input',
                    life=driver['life'], drive=[1., 0.], handbrake=False, vehicleId=car['id'], driveSeq=i))
                if not reply['applied']:
                    raise RuntimeError('Drive rejected')
                started = time.perf_counter()
                t = cpu()
                world.tick_village(now[0])
                if i:
                    ticks.append((cpu()-t)*1000)
                    elapsed.append((time.perf_counter()-started)*1000)
                    phases.append((elapsed[-1],i,ticks[-1],dict(world.simulation_timing)))
                if i % 10 == 0:
                    policy.maybe_collect(False)
                if i % 2:
                    continue
                if i and i % 20 == 0:
                    if world.village.set_door(home, not home['door']['open'], now[0], world.players,
                                              world.solid_rows, world.body_box):
                        world.revision += 1
                t = cpu()
                with world.lock:
                    result = world.request('driver', dict(action='observe', lease=driver['lease'], **channel.hints))
                    frozen = world.freeze_transport_snapshot(result)
                released = cpu()
                packet = channel.encode(interest.filter(frozen, now[0]), ack=channel.sequence, detached=True)
                encoded = cpu()
                raw = json.dumps(packet, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()
                size = len(gzip.compress(raw, compresslevel=1))
                if i:
                    polls.append((cpu()-t)*1000)
                    holds.append((released-t)*1000)
                    sizes.append(size)
                    if 'sceneCollision' in result:
                        geometry.append((encoded-released)*1000)
            return dict(weather=weather, weatherConditions=weather_conditions(start), nativeProfiles=bool(native), frames=frames, players=len(world.players), npcs=len(world.village.npcs),
                        vehicles=len(world.traffic.cars), cluster=cluster, tick=timings(ticks),
                        tickWall=timings(elapsed), ticksOver50Ms=sum(ms > 50 for ms in elapsed),
                        cpuTicksOver50Ms=sum(ms > 50 for ms in ticks),
                        slowestTicks=[dict(frame=i, wallMs=round(wall,3), cpuMs=round(cpu_ms,3), **phase)
                                      for wall,i,cpu_ms,phase in sorted(phases,reverse=True)[:5]],
                        responses=len(polls), responseCpu=timings(polls), lockedCpu=timings(holds),
                        geometryChanges=len(geometry), geometryDeltaCpu=timings(geometry) if geometry else None,
                        meanGzipBytes=round(sum(sizes)/len(sizes)))
        finally:
            world.stop_simulation()
            policy.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--assets', type=Path, help='Use generated native collision profiles; omit for the built-in world fixture')
    parser.add_argument('--frames', type=int, default=300)
    parser.add_argument('--weather', choices=('rain', 'snow', 'clear'), default='rain')
    args = parser.parse_args()
    if not 20 <= args.frames <= 1200:
        parser.error('Choose 20 to 1200 frames')
    print(json.dumps(run(args.assets, args.weather, args.frames), indent=2))
