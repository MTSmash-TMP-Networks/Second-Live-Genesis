"""Bounded server CPU benchmark using real simulation and input handlers.

Run: python scripts/world_tick_benchmark.py --frames 120 --profile
The fixture reports the actual NPC and vehicle counts and has two players: one walks
near the village NPCs, one drives. No assets, browser, network or GPU are timed.
Times are observations, not CI thresholds. --fresh-solids disables cross-tick
reuse for a deterministic state comparison; it does not change physics steps.
Use --assets PATH to include the generated building, vehicle and hospital
profiles from a runtime's web/assets/polyhaven directory.
"""
import argparse
import cProfile
from contextlib import ExitStack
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
from village_structure import load_native_buildings
from world_weather import WEATHER_SECONDS, weather_schedule, weather_conditions


def timings(values):
    ordered = sorted(values)
    return {'meanMs': round(statistics.mean(values), 3),
            'p95Ms': round(ordered[math.ceil(.95 * len(ordered)) - 1], 3),
            'p99Ms': round(ordered[math.ceil(.99 * len(ordered)) - 1], 3),
            'maxMs': round(max(values), 3)}


def cluster_traffic(world,car,driver):
    """Use actual road geometry and three original cars; reproduce a queue
    with one pedestrian temporarily occupying a car's hull after contact."""
    from free_traffic import car_intersects
    traffic=world.traffic
    queued,stalled=[v for v in traffic.cars.values() if v is not car][:2]
    selected=(car,queued,stalled)
    route_index=car['route'];route=traffic.routes[route_index]
    residents=[n for n in world.village.npcs if n['hp']>0 and not n.get('staffRole') and not n.get('medicalInCar')]
    if not residents:raise RuntimeError('No live NPC for contact benchmark')
    original=traffic.cars
    traffic.cars={k:v for k,v in original.items() if not any(v is c for c in selected)}
    try:
        # Start on real, unoccupied road, near the existing pedestrians.
        candidates=[]
        for d in range(0,int(route.length),4):
            x,z,_=route.sample(d)
            distance=min(math.hypot(n['position'][0]-x,n['position'][2]-z) for n in residents)
            candidates.append((distance,d))
        static=world.collision_solids()
        for _,d in sorted(candidates):
            poses=[]
            for v,offset in zip(selected,(0.,7.,14.)):
                dist=(d+offset)%route.length
                x,z,yaw=route.sample(dist);p=[x,traffic.terrain.height(x,z)+.085,z]
                if traffic.occupied(world,v,p,yaw,static,walkers=False):break
                if any(car_intersects(p,yaw,q,a,v,u) for u,_,q,a in poses):break
                poses.append((v,dist,p,yaw))
            if len(poses)==3:break
        else:raise RuntimeError('No valid three-car road segment for benchmark')
    finally:traffic.cars=original
    for v,d,p,yaw in poses:
        v.update(route=route_index,d=d,position=p,yaw=yaw,speed=0.,steer=0.,parked=False)
    queued.update(npc=True,owner=None,ownerLife=None)
    stalled.update(npc=False,owner=None,ownerLife=None,abandoned=None)
    driver['position']=car['position'][:]
    # The overlap audit is the critical path after a pedestrian/car contact.
    npc=min(residents,key=lambda n:math.dist(n['position'],stalled['position']))
    npc.update(position=stalled['position'][:],home=stalled['position'][:],velocity=[0.,0.,0.],
               moving=False,trail=[],navAuditAt=0.,recoverAt=0.)
    npc.pop('navSafe',None)
    return [v['id'] for v in selected]


def crowd_near_driver(world,car):
    """Put seven real walking residents beside the queue, then leave their
    decisions, movement, contact and navigation entirely to the simulation."""
    walkers=[n for n in world.village.npcs if n['slot'] in range(-108,-99)
             and n['hp']>0 and not n.get('staffRole') and not n.get('vehicle')]
    if len(walkers)<7:raise RuntimeError('Missing active village residents')
    p=car['position'];c=math.cos(car['yaw']);s=math.sin(car['yaw'])
    locations=[]
    solids=world.collision_solids()
    for forward in (3.4,4.6,5.8,7.,8.2,2.,.8,-.4):
        for side in (-1.6,1.6,-2.7,2.7,-3.8,3.8):
            x=p[0]+c*side-s*forward;z=p[2]-s*side-c*forward
            q=[x,world.village.walk_height(x,z,p[1]),z]
            if world.blocked(q,solids=solids) or world.terrain.water(x,z)>q[1]+.05:continue
            if any(math.dist(q,n['position'])<.7 for n in world.village.npcs):continue
            npc=walkers[len(locations)]
            npc.update(position=q,velocity=[0.,0.,0.],moving=False,trail=[],navAuditAt=0.,
                       navSafe=q[:],yaw=math.atan2(x-p[0],z-p[2]))
            locations.append(npc['slot'])
            if len(locations)==7:return locations
    raise RuntimeError('No valid positions for the seven-person crowd')


def weather_start(kind):
    if kind == 'clear':
        return 0.
    # Choose the middle of an actual deterministic seasonal front. Hard-coded
    # offsets from the old weather loop used to exercise dry weather instead.
    for block in range(1000):
        for front, start, duration in weather_schedule(block)[2]:
            if front == kind:
                seconds = block*WEATHER_SECONDS + start + duration*.55
                conditions = weather_conditions(seconds)
                if conditions[kind] >= .3:
                    return seconds
    raise RuntimeError('No suitable weather front')


def run(frames=120, fresh_solids=False, profile=False, clustered=False, assets=None, weather='clear', damaged_round=False, late_every=0, complex_hulls=False, profile_frames=(), runtime_gc=False, nearby_npcs=False):
    if not 2 <= frames <= 600:
        raise ValueError('frames must be between 2 and 600')
    with tempfile.TemporaryDirectory(prefix='second-live-simulation-') as tmp, ExitStack() as cleanup:
        now = [100.]
        native=load_native_buildings(assets) if assets else None
        if assets and not (native.get('village') and native.get('service',{}).get('hospital')):
            raise ValueError('Missing native village or hospital profiles')
        # Replays must see identical road conditions even minutes apart.
        start_time = weather_start(weather)
        world = FreeWorld(tmp, lambda: now[0], native_buildings=native,
                          wall=lambda: start_time + (now[0]-100.))
        cleanup.callback(world.stop_simulation)
        if complex_hulls:
            # Exercise the native collision path without needing the licensed
            # asset downloads. These are synthetic convex test hulls, not an
            # approximation used by the game itself.
            from free_traffic import vehicle_dimensions, vehicle_base
            for car in world.traffic.cars.values():
                w,h,l=vehicle_dimensions(car)
                car['collisionShape']={'size':(w,h,l),'base':vehicle_base(car),
                    'hull':tuple((w*.5*math.cos(i*math.tau/24),l*.5*math.sin(i*math.tau/24)) for i in range(24))}
        if damaged_round:
            # Persistent visual damage on distinct round fixtures, plus a
            # physical breach in the concrete radar; no artificial hot loop.
            for group in world.world_damage.groups.values():
                for part in group['parts']:
                    if part.get('hitRound'):
                        x,z,bands=part['hitRound']
                        lo,r,hi,r2,_=bands[0]
                        world.world_damage.hit(part,8,'pistol',now[0],point=[x,(lo+hi)/2,z-r])
                        break
                if ':radar:' in group['id']:
                    world.world_damage.hit(group['parts'][0],130,'launcher',now[0],point=[51,3,133])
            for part in list(world.street_furniture.values())[:24]:
                x,y,z=part['position']
                world.damage_street_furniture(part['id'],12,point=[x,y+1.6,z-.12])
        for slot, player in enumerate(('walker', 'driver')):
            world.enter(player, {'slot': slot, 'nickname': player, 'avatar': DEFAULT_AVATAR})
        walker, driver = world.players['walker'], world.players['driver']
        walker['position'] = [-60.43, .075, -40.]
        car = world.traffic.cars['car-1']
        car.update(owner='driver', ownerLife=driver['life'], seatSlot=driver['slot'],
                   npc=False, parked=False, input=[0., 0.], inputAt=now[0])
        driver.update(vehicle=car['id'], vehicleRole='driver', position=car['position'][:])
        cluster=cluster_traffic(world,car,driver) if clustered else []
        crowd=crowd_near_driver(world,car) if nearby_npcs else []
        crowd_ticks=0
        start = car['position'][:]
        # Exercise scheduled-world cache ownership with a controlled clock;
        # do not start a competing real-time thread in this measurement.
        world._simulation_active = True
        if runtime_gc:
            from server import RealtimeGC
            policy=RealtimeGC.for_world(world)
            cleanup.callback(policy.close)
        ticks, cpu_ticks, walks, controls, corrections = [], [], [], [], 0
        phases=[]
        profiler = cProfile.Profile() if profile else None
        if profiler and not profile_frames:profiler.enable()
        for index in range(frames):
            now[0] = 100. + (index + 1 + ((index+1)//late_every if late_every else 0)) * .05
            walker['seen'] = driver['seen'] = now[0]
            started = time.perf_counter()
            world.traffic.control('driver', driver, {'drive': [1., 0.], 'handbrake': False,
                'vehicleId': car['id'], 'driveSeq': index}, now[0])
            controls.append((time.perf_counter() - started) * 1000)
            started = time.perf_counter()
            cpu_started = time.thread_time()
            if profiler and index+1 in profile_frames:profiler.enable()
            # Request-driven mode also changes evasive driving. Invalidate
            # just the index so both runs exercise the live traffic code.
            if fresh_solids:
                world._solid_index = world._solid_key = None
            world.tick_village(now[0])
            if profiler and profile_frames:profiler.disable()
            cpu_ticks.append((time.thread_time() - cpu_started) * 1000)
            ticks.append((time.perf_counter() - started) * 1000)
            phases.append({'frame':index+1, 'ms':round(ticks[-1],3),
                           'threadMs':round(cpu_ticks[-1],3), **world.simulation_timing})
            if ticks[-1]>=50 or cpu_ticks[-1]>=50:
                phases[-1].update(npcCount=len(world.village.npcs),
                                  maintenanceCrew=sum(bool(n.get('maintenanceRole')) for n in world.village.npcs))
            if nearby_npcs:
                count=sum(n['hp']>0 and not n.get('medicalInCar') and
                          math.dist(n['position'],car['position'])<=10. for n in world.village.npcs)
                phases[-1]['nearDriver']=count
                crowd_ticks+=count>=4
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
                             'fireEngines': sum(bool(c.get('fireEngine')) for c in world.traffic.cars.values()),
                             'policeVehicles': sum(bool(c.get('police')) for c in world.traffic.cars.values()),
                             'persistentStaticIndex': not fresh_solids,'clusteredCars':cluster,
                             'crowdSlots':crowd,'ticksWithFourNearby':crowd_ticks,
                             'nativeProfiles': bool(native), 'weather': weather, 'weatherConditions': weather_conditions(start_time),
                             'damagedRound': damaged_round, 'lateEvery': late_every,'complexHulls': complex_hulls,'runtimeGc': runtime_gc},
                  'tick': timings(ticks), 'cpuTick': timings(cpu_ticks), 'walkInput': timings(walks), 'driveInput': timings(controls),
                  'ticksOver50Ms': sum(ms >= 50 for ms in ticks), 'cpuTicksOver50Ms': sum(ms >= 50 for ms in cpu_ticks),
                  'budgetMisses': [row for row,ms,cpu in zip(phases,ticks,cpu_ticks) if ms>=50 or cpu>=50],
                  'slowestTicks': sorted(phases,key=lambda row:row['ms'],reverse=True)[:5], 'walkCorrections': corrections,
                  'vehicleDisplacementMeters': round(math.dist(start, car['position']), 3),
                  'stateSha256': hashlib.sha256(encoded).hexdigest()}
        if profiler:
            stream = io.StringIO()
            pstats.Stats(profiler, stream=stream).strip_dirs().sort_stats('cumulative').print_stats(40)
            result['profile'] = stream.getvalue()
        world._simulation_active = False
        return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--frames', type=int, default=120)
    parser.add_argument('--fresh-solids', action='store_true')
    parser.add_argument('--weather', choices=('clear', 'rain', 'snow'), default='clear')
    parser.add_argument('--profile', action='store_true')
    parser.add_argument('--assets',type=Path,help='Directory containing native-buildings.json')
    parser.add_argument('--clustered', action='store_true',help='Three cars queued near NPCs using the real server road geometry')
    parser.add_argument('--nearby-npcs',action='store_true',help='Begin with seven additional residents beside the driver')
    parser.add_argument('--damaged-round', action='store_true',help='Preload round-object hits and a concrete breach')
    parser.add_argument('--late-every', type=int, default=0, help='Simulate one additional 50 ms of elapsed time every N ticks')
    parser.add_argument('--complex-hulls', action='store_true', help='Stress exact native-model SAT with synthetic 24-point convex hulls')
    parser.add_argument('--runtime-gc',action='store_true',help='Warm the same heap and GC policy used by the production server')
    parser.add_argument('--profile-frames', type=int, nargs='+', default=[], help='With --profile, profile only these 1-based simulation ticks')
    args = parser.parse_args()
    if not 2 <= args.frames <= 600:parser.error('--frames must be between 2 and 600')
    result = run(args.frames, args.fresh_solids, args.profile, args.clustered, args.assets, args.weather, args.damaged_round, args.late_every, args.complex_hulls, args.profile_frames, args.runtime_gc, args.nearby_npcs)
    profile_text = result.pop('profile', None)
    print(json.dumps(result, indent=2))
    if profile_text:print(profile_text)
