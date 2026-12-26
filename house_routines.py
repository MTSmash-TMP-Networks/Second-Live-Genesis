"""One resident per furnished house. Movement, props and seats use the shared world."""
import math
from house_routes import house_routes, nearby_doors
from village_maintenance import pedestrian_step
from world_capture import CaptureError


def timetable(hours, index):
    """Game hours including the day number, so midnight never ends a sleep."""
    shift = (.0, .38, .82, 1.27)[index % 4]
    day, hour = divmod(hours - shift, 24.)
    if hour >= 21.5 or hour < 6.:
        return 'sleep', day if hour >= 21.5 else day - 1
    for start, label in ((6., 'breakfast'), (11.5, 'lunch'), (17.5, 'dinner')):
        if start <= hour < start + 1.6:
            return label, day
    if 19.1 <= hour < 21.5:
        return 'evening', day
    return None


def residents(world):
    """Prepare immutable waypoint lists at load time, never in the driving loop."""
    village = world.village
    homes = {}
    for npc in village.npcs:
        building = village.structure.rows.get(npc.get('visit_building'))
        if not building or building['kind'] != 'house' or npc.get('staffRole'):
            continue
        paths = house_routes(village, building)
        if paths:
            homes[npc['slot']] = Resident(world, npc, building, paths, len(homes))
    return homes


class Resident:
    def __init__(self, world, npc, building, paths, index):
        self.world = world
        self.building = building
        self.paths = paths
        self.index = index
        self.items = {}
        for part in world.village.structure.by_building[building['id']]:
            if part.get('theme') == 'home':
                self.items.setdefault(part['type'], []).append(part['id'])
        x, z = npc['home'][0], building['door']['z']
        # Step off the pavement beside a lamp, never straight through its
        # post. Keep the same line on the way home and on the way back.
        outside = next(iter(paths.values()))[0][0]
        for prop in world.street_furniture.values():
            px, _, pz = prop['position']
            if min(x, outside) < px < max(x, outside) and abs(z-pz) < .55:
                z = pz + math.copysign(.85, z-pz)
        self.lane = [x, world.village.walk_height(x, z), z]
        self.path = []
        self.pending = []
        self.state = self.job = self.last = self.destination = None
        self.tv = self.meal = None
        self.retry = self.until = self.blocked = 0.
        self.visits = 0

    def part(self, key):
        p = self.world.village.structure.parts.get(key)
        return p if p and p['hp'] > 0 else None

    def available(self, kind):
        return [k for k in self.items.get(kind, ()) if k in self.paths and self.part(k)]

    def fixture(self, kind):
        return next((k for k in self.items.get(kind, ()) if self.part(k)), None)

    def use(self, npc, key, now):
        part = self.part(key)
        if not part:
            return False
        x, y, z = npc['position']
        eye = (x, y + (npc['seat']['eye'] if npc.get('seat') else 1.65), z)
        ray = [a + size*.5 - v for a, size, v in zip(*part['bounds'], eye)]
        distance = math.hypot(*ray)
        if distance < .001:
            return False
        if not npc.get('seat'):
            npc['yaw'] = math.atan2(-ray[0], -ray[2])
        npc.setdefault('edit_at', -100.)
        try:
            self.world.use_house_item(npc, {'id': key, 'direction': [d/distance for d in ray]}, now)
            return True
        except CaptureError:
            # A player may close a door, take the last portion or break a prop.
            return False

    def stop_tv(self, npc):
        if self.tv is not None:
            key, switched = self.tv
            # A switch operated again by a player belongs to that player.
            if (self.world.house_actions.get(key) is switched and
                    not any((p.get('seat') or {}).get('id') == self.destination
                            for p in self.world.players.values())):
                self.world.house_actions.pop(key, None)
            self.tv = None

    def interrupt(self, npc, now):
        self.stop_tv(npc)
        if npc.get('seat'):
            self.world.stand_resident(npc, now, forced=True)
        npc.update(homeRoutine=False, visit_index=-1, visit_elapsed=0., visit_wait=0., activity=None)
        self.state = self.job = self.destination = self.meal = None
        self.pending.clear()
        self.path.clear()
        self.retry = now + 15.

    def go(self, npc, destination, now, pause=0.):
        # Routes have a common entrance. Retrace the old branch only as far
        # as the junction with the next room, including on the way downstairs.
        route = [self.lane]
        if destination:
            route.extend(self.paths[destination])
        shared = 0
        for a,b in zip(self.path, route):
            if a != b:
                break
            shared += 1
        self.pending = [(self.path[i], False) for i in range(len(self.path)-2, shared-2, -1)]
        self.pending.extend((q, True) for q in route[shared:])
        self.destination = destination
        self.state, self.until, self.blocked = 'walk', now + pause, 0.
        npc.pop('navPlan', None)
        npc.update(homeRoutine=True, visit_index=0, visit_wait=0., navBlocked=0., navFailures=0)
        if not destination:
            self.job = self.meal = None

    def walk(self, npc, now, dt):
        if now < self.until:
            return
        if not self.pending:
            if not self.destination:
                self.state = None
                self.path.clear()
                npc.update(homeRoutine=False, visit_index=-1, visit_elapsed=0., visit_after=34.+9.*self.index+5.*(self.visits%3))
                return
            self.arrive(npc, now)
            return
        q, forward = self.pending[0]
        p = npc['position']
        world = self.world
        village = world.village
        # The last few centimetres matter at narrow landings. Do not cut
        # a corner when walking around the bed or onto the highest tread.
        if math.hypot(p[0]-q[0],p[2]-q[2]) <= .035 and abs(p[1]-q[1]) <= .15:
            self.pending.pop(0)
            if forward:
                self.path.append(q)
            elif forward is False:
                self.path.pop()
            self.blocked = 0.
            return
        if self.blocked and now < self.retry:
            return
        for key in nearby_doors(self.building, p):
            if key == self.building['id']:
                village.set_door(self.building, True, now, world.players, world.solid_rows, world.body_box)
            elif key in village.structure.room_doors:
                village.set_room_door(key, True, now, world.players, world.solid_rows, world.body_box, automatic=True)
        # Reuse the normal pedestrian solver on the pavement. Inside, keep
        # the measured corridor and stair sequence even if a player blocks it.
        if self.path:
            npc['navRetry'] = now + .5
        if pedestrian_step(world, npc, q, dt, now, village.walking_pace(npc), avoid_npcs=True):
            self.blocked = 0.
        else:
            if not self.blocked:
                self.blocked = now
            self.retry = now + .25
            if now - self.blocked > 4. and self.destination:
                # A blocked approach does not license a teleport or a blind
                # shortcut. Back out via the last safe waypoint and retry later.
                self.go(npc, None, now, .4)
                if self.path:
                    self.pending.insert(0, (self.path[-1], None))

    def start(self, npc, now, job):
        kind = job[0]
        sofa = self.available('sofa')
        kitchen = self.available('kitchen')
        if kind == 'sleep':
            choices = self.available('bed')
            choices.sort(key=lambda k: any((p.get('seat') or {}).get('id') == k for p in self.world.players.values()))
            dest = choices + sofa
            self.alternatives = dest[1:]
        elif kind in ('breakfast','lunch','dinner'):
            dest = kitchen
        else:
            dest = sofa
        if not dest:
            self.retry = now + 12.
            return False
        self.job = job
        self.visits += 1
        self.go(npc, dest[0], now)
        return True

    def arrive(self, npc, now):
        part = self.part(self.destination)
        kind = part and part['type']
        if kind == 'kitchen':
            self.world.furniture_snapshot(now)
            place = self.fixture('dining') or self.destination
            # Residents cook for themselves. Do not appropriate a player's meal.
            if place not in self.world.house_actions and self.use(npc, self.destination, now):
                dish = self.world.house_actions.get(place)
                if dish and dish.kind == 'dining':
                    self.meal = place, dish.start
                    b,s = part['bounds']
                    npc['yaw'] = math.copysign(math.pi/2, npc['position'][0]-b[0]-s[0]*.5)
                    self.state, self.until = 'cooking', dish.start
                    npc['activity'] = self.state
                    return
        elif kind in ('bed','sofa','chair'):
            if self.world.seat_resident(npc, part, now):
                if kind == 'bed':
                    self.state = 'sleeping'
                elif kind == 'chair':
                    self.state, self.until = 'eating', now + 9. + self.index
                else:
                    self.state, self.until = 'relaxing', now + 21. + 5.*self.index
                    tv = self.fixture('media')
                    if tv and self.job[0] != 'sleep' and (self.job[0]=='evening' or self.visits % 3 != 2):
                        if tv not in self.world.house_actions and self.use(npc, tv, now):
                            self.tv = tv, self.world.house_actions.get(tv)
                        if tv in self.world.house_actions:
                            self.state = 'watchingTV'
                            if self.job[0]=='evening':
                                self.until = math.inf
                npc['activity'] = self.state
                return
        elif kind == 'dining':
            b,s = part['bounds']
            x,_,z = npc['position']
            npc['yaw'] = math.atan2(x-b[0]-s[0]*.5,z-b[2]-s[2]*.5)
            self.state, self.until = 'eating', now + 9.
            npc['activity'] = self.state
            return
        if self.job[0]=='sleep' and self.alternatives:
            self.go(npc, self.alternatives.pop(0), now)
        elif kind=='chair' and self.meal[0] in self.paths:
            self.go(npc, self.meal[0], now)
        else:
            self.retry = now + 12.
            self.go(npc, None, now)

    def finish(self, npc, now, due):
        lying = self.state == 'sleeping'
        departure = self.path[-2] if len(self.path)>1 else None
        if npc.get('seat') and not self.world.stand_resident(npc, now, departure=departure):
            self.until = now + .65
            return
        self.stop_tv(npc)
        self.last = self.job
        self.meal = None
        if due and due != self.last and self.start(npc, now, due):
            self.until = now + (.9 if lying else .6)
        else:
            self.go(npc, None, now, .9 if lying else .6)
        npc['activity'] = None

    def step(self, npc, now, dt, hours, near, showers):
        if not self.building['hp']:
            if self.state:
                self.interrupt(npc, now)
            return False
        if self.building['id'] in self.world.house_fires:
            # Leave the chair/bed and retrace the known stairs and corridors.
            # Do not let a visitor or bedtime schedule draw us back inside.
            if not self.state:
                return False
            if self.destination:
                self.stop_tv(npc)
                if npc.get('seat'):
                    self.world.stand_resident(npc, now, forced=True)
                self.go(npc, None, now)
            self.walk(npc, now, dt)
            return True
        due = timetable(hours, self.index)
        if self.state is None:
            if now < self.retry or not near and not (due and due[0]=='sleep'):
                return False
            if due:
                if due == self.last:
                    return False
            else:
                npc['visit_elapsed'] += dt * (1. + 1.5 * showers)
                if npc['visit_elapsed'] < npc['visit_after']:
                    return False
                due = ('leisure', self.visits)
            return self.start(npc, now, due)
        if self.state == 'walk':
            self.walk(npc, now, dt)
            return True
        npc['activity'] = self.state
        # No movement, collision searches or per-frame device writes while
        # sleeping. Midnight and a hotel sleep vote use the same world clock.
        if self.state == 'sleeping':
            if due == self.job and npc.get('seat') and self.part(self.destination):
                return True
        elif self.state in ('watchingTV','relaxing'):
            tv_on = self.fixture('media') in self.world.house_actions
            self.state = npc['activity'] = 'watchingTV' if tv_on else 'relaxing'
            if (npc.get('seat') and self.part(self.destination) and now < self.until
                    and (not due or due == self.job) and (self.job[0]!='evening' or due == self.job)):
                return True
        else:
            place, start = self.meal
            dish = self.world.house_actions.get(place)
            if self.part(place) and self.part(self.destination) and dish and dish.start == start:
                if now < self.until:
                    return True
                if self.state == 'cooking':
                    if place == self.destination:
                        self.state, self.until = 'eating', now + 8. + self.index
                        npc['activity'] = self.state
                    else:
                        chairs = [k for k in self.available('chair') if
                                  abs(self.part(k)['bounds'][0][1] - self.part(place)['bounds'][0][1]) < .2]
                        if chairs or place in self.paths:
                            self.go(npc, chairs[0] if chairs else place, now)
                        else:
                            self.go(npc, None, now)
                    return True
                self.world.furniture_snapshot(now)
                if self.world.house_actions.get(place) is dish and (self.destination==place or npc.get('seat')):
                    self.use(npc, place, now)
        self.finish(npc, now, due)
        return True
