"""Civilian daily schedules and furnished-home routines in the shared world."""
import math
from house_routes import house_routes, nearby_doors
from village_maintenance import pedestrian_step
from village import face_pedestrian_goal
from world_capture import CaptureError
from city_life import weekday, shop_open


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


def residents(world, assignments=None):
    """Prepare immutable waypoint lists at load time, never in the driving loop."""
    village = world.village
    homes = {}
    for npc in village.npcs:
        building = village.structure.rows.get(assignments.get(npc['slot']) if assignments is not None else npc.get('visit_building'))
        if not building or building['kind'] != 'house' or npc.get('staffRole'):
            continue
        paths = house_routes(village, building)
        if paths:
            homes[npc['slot']] = Resident(world, npc, building, paths, len(homes))
    for r in homes.values():
        r.housemates = tuple(other for other in homes.values() if other is not r and other.building is r.building)
    return homes


class Resident:
    def __init__(self, world, npc, building, paths, index):
        self.world = world
        self.actor = npc
        self.housemates = ()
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
        # A lamp detour is a corner, not the general sidewalk. A loose
        # arrival tolerance here cuts across the very post we routed around.
        self.lane_tolerance = .10 if z != building['door']['z'] else .80
        self.path = []
        self.pending = []
        self.state = self.job = self.last = self.destination = None
        self.tv = self.meal = None
        self.shared_meal = None
        self.retry = self.until = self.blocked = 0.
        self.visits = 0

    def part(self, key):
        p = self.world.village.structure.parts.get(key)
        return p if p and p['hp'] > 0 else None

    def available(self, kind):
        return [k for k in self.items.get(kind, ()) if k in self.paths and self.part(k)]

    def fixture(self, kind):
        return next((k for k in self.items.get(kind, ()) if self.part(k)), None)

    def kitchen_busy(self, job):
        if not job or job[0] not in ('breakfast','lunch','dinner'):return False
        # An upstairs sleeper needs several seconds to reach the foyer.
        # They can start downstairs as the cook heads out. Someone entering
        # from outside instead waits until the doorway has cleared.
        upstairs = self.state=='sleeping'
        for r in self.housemates:
            if r.job==job:return True
            if not upstairs and r.state=='walk' and r.destination is None:return True
        return False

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

    def retreat(self, npc, now, dt):
        """Use the room's measured way out instead of cutting through furniture."""
        alarm = npc['gunfire']
        if self.state in ('sleeping','watchingTV','relaxing'):
            self.stop_tv(npc)
            # Take cover on this floor. A second person on the same sofa
            # follows to a nearer point, so they can both turn back safely.
            following = any(r.destination == self.destination and r.state == 'walk'
                            and r.actor.get('gunfire') for r in self.housemates)
            distance = 1.1 if following else 4.
            path = self.path
            turn = len(path)-1
            while turn>2 and distance>0 and abs(path[turn-1][1]-path[turn][1])<.3:
                distance -= math.dist(path[turn],path[turn-1])
                turn -= 1
            self.pending = [(q, False) for q in reversed(path[turn:-1])]
            self.pending.extend((q, True) for q in path[turn+1:])
            self.state, self.until, self.blocked = 'walk', now, 0.
            alarm['cover'] = True
        elif self.state in ('cooking','eating'):
            self.go(npc, None, now)
        if self.destination and (not self.pending or alarm.get('cover') and self.pending[0][1]):
            # Hold at the last safe turn before retracing the approach.
            self.until = max(self.until, npc['_seatUnsafeUntil'])
            return
        self.walk(npc, now, dt)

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
        reached = math.hypot(p[0]-q[0],p[2]-q[2]) <= (self.lane_tolerance if q == self.lane else .035)
        # After an evacuation, housemates can queue at the same lamp.
        # A resident already on the house side of that corner can proceed
        # without backing into the person occupying the pavement waypoint.
        if (not reached and q == self.lane and abs(p[2]-q[2]) <= .10
                and 0. < (q[0]-p[0])*self.building['door']['side'] < .85):
            reached = any(r.actor['hp'] > 0 and math.dist(r.actor['position'], q) < .55
                          for r in self.housemates)
        if reached and abs(p[1]-q[1]) <= .15:
            self.pending.pop(0)
            if forward:
                self.path.append(q)
            elif forward is False:
                self.path.pop()
            self.blocked = 0.
            return
        if self.blocked and now < self.retry:
            return
        if abs(q[1]-p[1])>2.:
            # The stairs turn back on themselves at a narrow landing.
            # Wait at the foot until a housemate ahead has cleared it.
            for r in self.housemates:
                other=r.actor
                if other['hp']<=0 or r.state!='walk' or not r.pending:continue
                if r.pending[0][0]==q and math.dist(other['position'],q)<math.dist(p,q):return
                if r.path and r.path[-1]==q and math.dist(other['position'],q)<1.6:return
        for key in nearby_doors(self.building, p):
            if key == self.building['id']:
                village.set_door(self.building, True, now, world.players, world.solid_rows, world.body_box)
            elif key in village.structure.room_doors:
                village.set_room_door(key, True, now, world.players, world.solid_rows, world.body_box, automatic=True)
        # Reuse the normal pedestrian solver on the pavement. Inside, keep
        # the measured corridor and stair sequence even if a player blocks it.
        if self.path:
            npc['navRetry'] = now + .5
        if daily_walk(world,npc,q,dt,now):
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
            # Housemates can get up together. Prefer distinct beds before
            # entering the stairwell. Only the actual sit() reserves a place.
            heading_to = {r.destination for r in self.housemates if r.state=='walk' and r.destination}
            choices.sort(key=lambda k: k in heading_to or any((p.get('seat') or {}).get('id') == k
                                           for p in (*self.world.players.values(), *self.world.village.npcs)))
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
            # A second portion can be shared only while the identical dish
            # from a housemate remains on the table. Leave player meals alone.
            dish = self.world.house_actions.get(place)
            if dish and any(r.shared_meal is dish for r in self.housemates):
                self.meal = place, dish.start
                self.state, self.until = 'cooking', now
                return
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
                    self.state, self.until = 'relaxing', math.inf if self.job[0]=='sleep' else now + 21. + 5.*self.index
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
        elif kind=='chair' and self.meal and self.meal[0] in self.paths:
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

    def step(self, npc, now, dt, hours, near, showers, *, planned=False, due=None):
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
        if not planned:
            due = timetable(hours, self.index)
        elif self.state == 'walk' and self.destination and self.job != due:
            # Finish returning through the measured corridor before a commute.
            self.go(npc, None, now)
            if self.path:
                self.pending.insert(0, (self.path[-1], None))
        if self.state is None:
            if now < self.retry or not near and not (due and due[0]=='sleep'):
                return False
            if due:
                if due == self.last:
                    return False
                if self.kitchen_busy(due):
                    self.retry = now+1.
                    return False
            else:
                if planned:
                    return False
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
            if npc.get('seat') and self.part(self.destination) and self.kitchen_busy(due):
                return True
        elif self.state in ('watchingTV','relaxing'):
            tv_on = self.fixture('media') in self.world.house_actions
            self.state = npc['activity'] = 'watchingTV' if tv_on else 'relaxing'
            if (npc.get('seat') and self.part(self.destination) and now < self.until
                    and (due == self.job if planned else not due or due == self.job)
                    and (self.job[0]!='evening' or due == self.job)):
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
                    if self.use(npc,place,now):
                        self.shared_meal = self.world.house_actions.get(place)
        self.finish(npc, now, due)
        return True


# Stable households reuse the existing seven pedestrians. Service employees,
# emergency responders, construction crews and displaced drivers keep their
# specialised behaviour and are not recruited into the civilian timetable.
HOUSEHOLDS = {
    -100: ('building-0-0', 'building-0-1', 'stock'),
    -101: ('building-1-0', 'building-1-1', 'cafe'),
    -102: ('building-0-2', 'building-0-1', 'frontage'),
    -103: ('building-1-2', 'building-1-1', 'frontage'),
    -104: ('building-0-2', 'building-0-1', 'frontage'),
    -105: ('building-1-0', 'building-1-1', 'frontage'),
    -108: ('building-0-0', 'building-0-1', 'frontage'),
}
HOUSEHOLD_INDEX = {slot:i for i,slot in enumerate(HOUSEHOLDS)}
HOME_ACTIVITIES = frozenset(('sleep', 'breakfast', 'dinner', 'evening'))


def daily_routine(hours, index, showers=0.):
    """Stable, staggered local-time agenda; day identity survives midnight.

    Work takes place in two shifts, with a lunch break. Errands and leisure
    use the existing shopping and social animations. Rain/snow suppress
    outdoor leisure, not necessary travel or essential services.
    """
    shift = (0., .45, .90, .22, .72, 1.10, .58)[index % 7]
    day, hour = divmod(hours - shift, 24.)
    # Weekend shifts are shorter; residents have later breakfasts and
    # more leisure. A small subset of retail helpers still works.
    weekend = weekday(day*24.) >= 5
    wake = 7.5 if weekend else 6.
    if hour < wake or hour >= 22.:
        return 'sleep', int(day - (hour < wake)), 0
    if weekend:
        duty = index % 3 == int(day) % 3
        for end, kind in ((9.5,'breakfast'),(12.,'work' if duty else 'leisure'),
                          (13.5,'lunch'),(15.5,'work' if duty else 'shopping'),
                          (18.,'leisure'),(20.5,'dinner'),(22.,'evening')):
            if hour < end:
                return ('evening' if kind=='leisure' and showers>=.45 else kind), int(day), int(hour>=13.5)

    for end, kind, period in (
        (7.5, 'breakfast', 0), (11.5, 'work', 0),
        (13., 'lunch', 0), (16.5, 'work', 1),
        (18., 'shopping', 0), (19.5, 'leisure', 0),
        (20.5, 'dinner', 0), (22., 'evening', 0),
    ):
        if hour < end:
            if kind == 'leisure' and showers >= .45:
                kind = 'evening'
            return kind, int(day), period
    raise AssertionError('Invalid day schedule')


def daily_walk(world,npc,goal,dt,now):
    village=world.village
    pace=village.walking_pace(npc,npc.get('activity')=='flee')
    p=npc['position']
    life=getattr(village,'life',None)
    budget=life.nav_budget(npc) if life else 36
    if life and npc.get('homeRoutine') and life.village.sheltered(p):
        # Measured interior corridors are reversible. Keep an existing
        # resident route intact rather than launching A* around a housemate.
        budget=0
        npc.pop('navPlan',None)
    lane=min((-69.57,-60.43),key=lambda x:abs(p[0]-x))
    dz=goal[2]-p[2]
    # Walk on the right-hand half of the same sidewalk during long
    # longitudinal trips. Bring people back to the exact entrance only
    # at arrival, so opposite-direction commuters do not deadlock.
    if abs(p[0]-lane)<2.2 and abs(goal[0]-lane)<2.2 and abs(dz)>1.15:
        track=lane+math.copysign(.58,dz)
        if abs(p[0]-track)>.17:
            x,z=track,p[2]+math.copysign(min(.75,abs(dz)-.65),dz)
        else:
            x,z=track,goal[2]-math.copysign(.65,dz)
        q=(x,village.walk_height(x,z,p[1]),z)
        return pedestrian_step(world,npc,q,dt,now,pace,avoid_npcs=True,
                               search_budget=budget)
    return pedestrian_step(world,npc,goal,dt,now,pace,avoid_npcs=True,
                           search_budget=budget)


class DailyJourney:
    """One bounded waypoint sequence, no teleport and no unbounded searches."""
    def __init__(self):
        self.agenda = None
        self.done = None
        self.route = ()
        self.index = 0
        self.outbound = True
        self.hold = None
        self.actions = {}
        self.building = None
        self.until = 0.
        self.wait_at = -1
        self.loop = False
        self.indoor = False
        self.cancelled = False
        self.park = None
        self.retry = 0.
        self.progress = math.inf
        self.progress_at = 0.
        self.distant_pose = None
        self.decision_at = -math.inf
        self.life = None
        self.recheck = False
        self.waiting = None

    def clear(self, npc):
        self.route = ()
        self.waiting = None
        self.index = 0
        self.hold = self.building = None
        self.actions = {}
        self.outbound = True
        self.until = 0.
        self.wait_at = -1
        self.loop = False
        self.indoor = False
        self.cancelled = False
        self.park = None
        self.progress = math.inf
        self.distant_pose = None
        npc.update(visit_index=-1, visit_wait=0., activity=None)
        npc.pop('navPlan', None)
        npc.update(navBlocked=0., navFailures=0.)

    def leave(self, npc):
        if not self.route or not self.outbound or self.cancelled:
            return
        if self.loop:
            self.clear(npc)
            return
        if self.hold is None and self.actions and self.index>max(self.actions):
            # Already on the exit part of a round trip: keep walking out.
            self.cancelled = True
            return
        # The current segment may have been interrupted halfway. Retrace
        # the last reached waypoint; only then retreat to the entrance.
        self.index = max(0, self.index - 1)
        self.outbound = False
        self.wait_at = -1
        self.until = 0.
        npc.pop('navPlan', None)
        npc.update(navBlocked=0., navFailures=0., activity=None)


class WorldLife:
    """Civilian schedules on the existing authoritative simulation clock.

    Expensive geometry work is done once during world preparation. Decisions
    are sampled once per second per actor; only nearby actors invoke the
    normal 20 Hz pedestrian solver. The household register attaches newcomers
    incrementally to the same schedule and route-search budget.
    """
    RADIUS = 65.
    VISIBLE_RADIUS = 120.  # Match the largest normal browser NPC radius.
    def __init__(self, world):
        self.world = world
        self.village = world.village
        self.journeys = {n['slot']: DailyJourney() for n in self.village.npcs
                         if n['slot'] in HOUSEHOLDS}
        self.actors = {n['slot']:n for n in self.village.npcs if n['slot'] in self.journeys}
        self.slots = tuple(self.journeys)
        self.slot_index = {slot:i for i,slot in enumerate(self.slots)}
        self.nav_turn = -1
        # Never modify the founding assignments shared between worlds.
        self.assignments = HOUSEHOLDS.copy()
        self.schedule = HOUSEHOLD_INDEX.copy()
        self.homes = {slot: HOUSEHOLDS[slot][0] for slot in self.journeys}
        self.routes = {}
        self.home_stops = {}
        self.workposts = {}
        self.promenades = {}
        for key in dict.fromkeys(k for slot in self.journeys for k in HOUSEHOLDS[slot][:2]):
            b = self.village.structure.rows.get(key)
            if not b:
                continue
            lane = -69.57 if b['door']['side']==1 else -60.43
            probe = {'home':[lane,0.,b['door']['z']], 'visit_building':key, 'visit_index':-1, 'dailyRouteProbe':True}
            _, path = self.village.visit_route(probe)
            if path:
                self.routes[key] = (tuple(tuple(q) for q in path), dict(probe['visitActions']))
                if b['kind']=='house' and not b.get('fit',{}).get('nativeAccess'):
                    # Basic houses have just one visit marker. Let a second
                    # occupant use the other side of the hall. Furnished kits
                    # already have individual beds and seats in Resident.
                    occupants = [slot for slot,home in self.homes.items() if home==key]
                    if len(occupants)>1:
                        x,_,z = path[3]
                        z = 2*b['door']['z']-z
                        q = (x,self.village.walk_height(x,z),z)
                        if not world.blocked(q):self.home_stops[occupants[1]]=q
        entrances = [route[0][2] for route,_ in self.routes.values()]
        for slot in self.journeys:
            # Give each pedestrian a stretch of their own sidewalk. Rest
            # on its outer edge and keep the shop/home entrances clear.
            lane,_,z0 = self.actors[slot]['home']
            edge = lane + math.copysign(.69,lane+65.)
            stops = []
            neighbors = [other['home'][2]-z0 for other in self.actors.values()
                         if other['slot']!=slot and other['home'][0]==lane]
            for dz in (-4.2,4.2,-6.2,6.2,-3.5,3.5,-2.6,2.6,-8.,8.):
                z = z0+dz
                if not -56 < z < -3 or any(abs(z-entry)<1.6 for entry in entrances):
                    continue
                if stops and abs(z-stops[0][2])<4.:
                    continue
                if any(dz*d>0 and abs(dz)>.5*abs(d)-.8 for d in neighbors):
                    continue
                q = (edge,self.village.walk_height(edge,z),z)
                if not world.blocked(q):
                    stops.append(q)
                    if len(stops)==2:break
            if len(stops)==2:self.promenades[slot]=tuple(stops)
            key = HOUSEHOLDS[slot][1]
            b = self.village.structure.rows.get(key)
            if not b:
                continue
            door = b['door']
            lane = -69.57 if door['side']==1 else -60.43
            # Work rounds go from the shop to a nearby house on the same
            # sidewalk. Pause beside the garden, clear of doors, parking
            # spaces and the point where a commuter gets out of the car.
            post = {-102:-3.2, -103:-3.2, -104:3.2, -105:3.2, -108:7.6}.get(slot,-1.6)
            front = next((r['door'] for r in self.village.structure.rows.values()
                          if r['kind']=='house' and r['door']['side']==door['side']
                          and (r['door']['z']-door['z'])*post>0), None)
            if not front:continue
            garden = front['z'] + (3. if post < 0 or slot==-108 else -3.)
            points=[]
            for z in (door['z']+post,garden):
                for offset in (1.07,.84,.64):
                    x = lane-door['side']*offset
                    q = (x,self.village.walk_height(x,z),z)
                    if not world.blocked(q):
                        points.append(q)
                        break
            if len(points)==2:
                self.workposts[slot]=tuple(points)

    def move_in(self, npc, home, second):
        """Join a finished plot using its actual door, frontage and furniture."""
        key,door = home['id'],home['door']
        slot = npc['slot']
        lane = npc['home'][0]
        z = door['z']
        side = -1 if second else 1
        shop = 'building-0-1' if lane < -65 else 'building-1-1'
        if key not in self.routes:
            probe = dict(home=npc['home'], visit_building=key, visit_index=-1, dailyRouteProbe=True)
            _, route = self.village.visit_route(probe)
            if not route:return False
            self.routes[key] = (tuple(tuple(q) for q in route), dict(probe['visitActions']))
        # Each partner has a distinct position beside the entrance. During
        # leisure they can meet face to face, clear of the doorway itself.
        edge = home['bounds'][0][2]+home['bounds'][1][2]*.5
        points = []
        for offset in (.84, 3.8):
            at = edge + offset*side
            q = (lane,self.village.walk_height(lane,at),at)
            if not self.world.blocked(q):points.append(q)
        if len(points)<2:return False
        self.workposts[slot] = self.promenades[slot] = tuple(points)
        self.assignments[slot] = key,shop,'garden'
        self.schedule[slot] = abs(slot)%7
        self.homes[slot] = key
        self.actors[slot] = npc
        self.journeys[slot] = DailyJourney()
        self.slot_index[slot] = len(self.slots)
        self.slots += (slot,)
        self.village.npcs.append(npc)
        paths = house_routes(self.village,home)
        if paths:
            self.village.residents[slot] = Resident(self.world,npc,home,paths,int(second))
            self.link_housemates(home)
        elif second:
            x,_,at = self.routes[key][0][3]
            alt = 2*z-at
            q = (x,self.village.walk_height(x,alt),alt)
            if not self.world.blocked(q):self.home_stops[slot]=q
        return True

    def link_housemates(self, home):
        group = [r for r in self.village.residents.values() if r.building is home]
        for r in group:r.housemates = tuple(m for m in group if m is not r)

    def suspend(self, npc):
        """Release an off-screen, idle actor. Its household stays in the ledger."""
        slot = npc['slot']
        self.village.npcs.remove(npc)
        resident = self.village.residents.pop(slot,None)
        if resident:self.link_housemates(resident.building)
        for table in (self.actors,self.assignments,self.schedule,self.homes,self.journeys,
                      self.promenades,self.workposts,self.home_stops):
            table.pop(slot,None)
        self.slots = tuple(self.journeys)
        self.slot_index = {s:i for i,s in enumerate(self.slots)}
        self.nav_turn %= len(self.slots) or 1

    def begin_step(self):
        if self.slots:
            self.nav_turn = (self.nav_turn+1)%len(self.slots)

    def nav_budget(self, npc):
        # Walking still runs at 20 Hz; only route search work is rotated.
        # With seven civilians there is at most one eight-node expansion
        # batch (or one worker poll) in a world tick.
        return 8 if self.slots and self.slots[self.nav_turn]==npc['slot'] else 0

    def manages(self, npc):
        return npc['slot'] in self.journeys

    def can_social(self, npc):
        j = self.journeys.get(npc['slot'])
        available = j is None or j.agenda is not None and (j.agenda[0]=='leisure' or j.done==j.agenda or j.loop)
        return available and not npc.get('homeRoutine') and not npc.get('seat')

    def usable(self, key):
        b = self.village.structure.rows.get(key)
        return bool(b and b['hp'] and key not in self.world.house_fires and b['door'].get('usable',True))

    def pause(self, npc, now):
        j = self.journeys.get(npc['slot'])
        if j:
            j.recheck = True
            j.retry = now + 2.
            j.leave(npc)

    def decision(self, npc, j, now, hours, showers):
        # Even the off-screen actors age with the same shared clock. A
        # discontinuity (sleep vote / restart) takes effect within one second.
        slot = npc['slot']
        if j.life != npc['life']:
            j.clear(npc)
            j.life = npc['life']
            j.agenda = j.done = None
            j.decision_at = -math.inf
        if j.recheck or now >= j.decision_at:
            agenda = daily_routine(hours, self.schedule[slot], showers)
            city = getattr(self.world,'city_life',None)
            if city:agenda = city.shared_agenda(slot,agenda,hours,showers,now)
            parks=getattr(self.world,'park_life',None)
            if parks and slot==-103 and agenda[0] in ('leisure','evening'):
                original=daily_routine(hours,HOUSEHOLD_INDEX[slot]) if showers>=.45 else agenda
                agenda=parks.cafe_agenda(slot,agenda,original,hours,showers)
            if agenda[0] in ('work','shopping','lunch','cafe') and not shop_open(self.assignments[slot][1],hours):
                agenda = ('evening' if showers>=.45 else 'leisure',agenda[1],agenda[2])
            j.decision_at = now + .85 + (abs(slot)%5)*.045
            if agenda != j.agenda or j.recheck:
                j.leave(npc)
                if not j.route:
                    j.clear(npc)
                j.agenda = agenda
                j.done = None
            j.recheck = False
        npc['dailyRoutine'] = j.agenda[0]
        return j.agenda

    def shop_busy(self, key, slot):
        # The original entrances and register lanes are narrow. Only one
        # scheduled customer/helper is inside at once. The existing cashier
        # and barista are independent and are never displaced.
        return any(other != slot and visit.indoor and visit.building==key
                   and visit.route and self.actors[other]['hp']>0
                   and not self.actors[other].get('medicalState')
                   for other,visit in self.journeys.items())

    def start(self, npc, j, agenda, now):
        slot = npc['slot']
        j.waiting = None
        home, workplace, role = self.assignments[slot]
        kind = agenda[0]
        garden = kind=='work' and role=='garden'
        key = home if garden or kind in HOME_ACTIVITIES else workplace
        npc['dailyPlace'] = key
        parks=getattr(self.world,'park_life',None)
        if kind=='leisure' and parks and parks.visit(npc,j,agenda):
            j.index=0;j.outbound=True;j.building=None;j.wait_at=-1;j.until=0.
            npc.update(visit_building=home,visit_index=0,navBlocked=0.,navFailures=0.)
            npc.pop('navPlan',None)
            return
        if not self.usable(key):
            j.retry = now + 8.
            return
        route, actions = self.routes.get(key, ((), {}))
        # One indoor helper per shop. Other shifts use separate frontage
        # posts, not the cashier station or the NPC customer queue.
        busy = key==workplace and self.shop_busy(key,slot)
        if kind in ('shopping','lunch','cafe') and busy:
            # Approach separate frontage positions, never queue in the
            # entrance or freeze wherever the previous activity ended.
            if slot in self.workposts:j.waiting = self.workposts[slot][0]
            j.retry = now+1.5+(abs(slot)%7)*.15
            return
        if garden:
            j.route = self.workposts[slot]
            j.loop = True
            door = self.village.structure.rows[home]['door']
            j.actions = {i:('plant',(door['front'],q[2])) for i,q in enumerate(j.route)}
        elif kind == 'work' and (role == 'frontage' or not route or busy):
            points = self.workposts.get(slot)
            if points:
                j.route = points
                j.loop = True
                door=self.village.structure.rows[key]['door']
                j.actions = {0: ('cafe' if key=='building-1-1' else 'browse',(door['front'],door['z'])),
                             1: ('visit',(door['front'],points[1][2]))}
        elif kind in ('shopping', 'lunch','cafe'):
            j.route = route
            stop = 'cafe' if workplace=='building-1-1' else 'browse'
            j.actions = {i: (stop, face) if a=='visit' else (a,face) for i,(a,face) in actions.items()}
            j.indoor = bool(route)
        elif kind == 'work' or kind in HOME_ACTIVITIES:
            if route:
                stop = min(actions) if actions else 3
                # Let the shop helper actually walk back out after each
                # task. This also frees the single-customer aisle at lunch.
                j.route = route if kind=='work' else route[:stop+1]
                if kind in HOME_ACTIVITIES and slot in self.home_stops:
                    j.route = (*j.route[:-1],self.home_stops[slot])
                j.indoor = True
                j.hold = None if kind=='work' else stop
                j.actions = {stop: ('browse' if role=='stock' and kind=='work' else
                                     'cafe' if role=='cafe' and kind=='work' else 'visit',
                                     actions.get(stop,(None,None))[1])}
        else:
            j.done = agenda
            return
        if not j.route:
            j.retry = now + 8.
            return
        j.index = 0
        j.outbound = True
        j.building = key
        j.wait_at = -1
        j.progress = math.inf
        j.until = 0.
        npc.update(visit_building=key or home, visit_index=0, navBlocked=0., navFailures=0.)
        npc.pop('navPlan', None)

    def stroll(self, npc, j, now, dt):
        # A completed purchase releases the reservation immediately. Walk
        # clear of the doorway and take varied short breaks, without buying
        # the same items again or keeping the next customer outside.
        stops = self.promenades.get(npc['slot'])
        if not stops:return
        npc['dailyPlace']='sidewalk'
        p=npc['position'];q=stops[j.index]
        if math.dist(p,q)<.16:
            if j.wait_at!=j.index:
                j.wait_at=j.index
                j.until=now+4.+(int(now)+abs(npc['slot']))%6
            npc.update(activity='visit',visit_index=-1)
            face_pedestrian_goal(npc,-65.-p[0],stops[1-j.index][2]-p[2],dt)
            if now<j.until:return
        else:
            npc['visit_index']=j.index
            daily_walk(self.world,npc,q,dt,now)
            if not self.stalled(npc,j,q,now) and npc.get('navBlocked',0.)<2. and not npc.get('navFailures'):return
        j.index=1-j.index
        j.progress=math.inf
        j.wait_at=-1
        npc.pop('navPlan',None)
        npc.update(navBlocked=0.,navFailures=0)

    @staticmethod
    def stalled(npc,j,q,now):
        # Two walkers sidestepping each other can both report movement
        # without getting nearer. Do not keep such an optional stop forever.
        distance=math.dist(npc['position'],q)
        if distance<j.progress-.25:
            j.progress,j.progress_at=distance,now
        return now-j.progress_at>4.

    def walk(self, npc, j, now, dt):
        if j.park and npc.get('seat'):
            # A change in weather or schedule cancels the rest, but the
            # resident must stand via the saved approach before walking.
            if j.outbound and not j.cancelled and now<j.until:
                npc['activity']='rest'
                return
            if not self.world.stand_resident(npc,now):return
        q = j.route[j.index]
        p = npc['position']
        at_lane = (j.indoor or j.park) and (j.index==0 or j.hold is None and j.index==len(j.route)-1)
        if math.hypot(q[0]-p[0], q[2]-p[2]) <= (.80 if at_lane else .055 if j.hold==j.index else .036 if j.indoor else .055) and abs(q[1]-p[1]) < .30:
            action = j.actions.get(j.index) if j.outbound and not j.cancelled else None
            if j.loop:
                if j.wait_at != j.index:
                    j.wait_at = j.index
                    j.until = now+3.+(abs(npc['slot'])+int(now))%5
                if action:
                    npc.update(activity=action[0],visit_index=-1)
                    face_pedestrian_goal(npc,action[1][0]-p[0],action[1][1]-p[2],dt)
                if now >= j.until:
                    if j.index==1:
                        j.clear(npc)
                    else:
                        j.index = 1
                        j.wait_at = -1
                        j.progress = math.inf
                        npc['visit_index'] = j.index
                return
            if action and action[0]=='park-chat':
                if j.wait_at!=j.index:
                    j.wait_at=j.index
                    j.met_at=now
                    other=self.journeys.get(action[1])
                    j.until=now+(22. if other and other.park==j.park and other.outbound else 3.)
                # Existing nearby conversation system handles reciprocal
                # dialogue and facing, only while both actors are available.
                npc['visit_index']=-1
                npc['activity']='visit'
                face_pedestrian_goal(npc,j.route[1][0]-p[0],j.route[1][2]-p[2],dt)
                if now<j.until and npc.get('socialStart',-math.inf)<j.met_at:return
                npc['visit_index']=j.index
                action=None
            if action and action[0]=='park-rest':
                if j.wait_at!=j.index:
                    j.wait_at=j.index;j.until=now+18.+abs(npc['slot'])%7
                    part=self.world.village.park_parts.get(action[1])
                    if not part or not self.world.seat_resident(npc,part,now):
                        j.until=now
                    else:npc['activity']='rest'
                if now<j.until:return
                action=None
            if action:
                activity, face = action
                if face:
                    face_pedestrian_goal(npc,face[0]-p[0],face[1]-p[2],dt)
                npc['activity'] = activity
                if activity=='purchase':
                    npc['dialogue'] = 'Das ist alles, danke!'
                if j.hold == j.index:
                    return
                if j.wait_at != j.index:
                    j.wait_at = j.index
                    j.until = now+(4.5 if activity=='purchase' else
                                   11.+abs(npc['slot'])%3 if j.agenda[0]=='work' else 9.)
                if now < j.until:
                    return
            if j.outbound and j.hold == j.index:
                return
            nxt = j.index + (1 if j.outbound else -1)
            if not 0 <= nxt < len(j.route):
                if j.outbound and not j.cancelled and j.agenda[0]!='work':
                    j.done = j.agenda
                j.clear(npc)
                return
            j.index = nxt
            npc['visit_index'] = nxt
            return
        # Auto-opening is part of pedestrian_step's live door solver. The
        # existing movement cap and collision checks also apply to commutes.
        if now < j.retry:
            return
        daily_walk(self.world,npc,q,dt,now)
        if j.loop and self.stalled(npc,j,q,now):
            j.index=1-j.index
            j.progress=math.inf
            j.wait_at=-1
            npc.pop('navPlan',None)
            npc.update(visit_index=j.index,navFailures=0,navBlocked=0.)
            return
        if npc.get('navFailures',0)>=2 and not npc.get('navPlan'):
            # Stale/blocked destinations are never permission to teleport.
            # Retreat if possible, otherwise wait and retry a bounded search.
            if j.outbound and j.index>0:
                j.leave(npc)
            npc.update(navFailures=0,navBlocked=0.,navRetry=now+3.)
            j.retry = now + 3.

    def step(self, npc, now, dt, hours, players, showers):
        slot = npc['slot']
        j = self.journeys[slot]
        agenda = self.decision(npc,j,now,hours,showers)
        p = npc['position']
        distance = min(((p[0]-r['position'][0])**2+(p[2]-r['position'][2])**2
                        for r in players.values()), default=math.inf)
        if distance >= self.VISIBLE_RADIUS**2:
            j.distant_pose = None
            return True
        if distance < self.RADIUS**2:
            j.distant_pose = None
            return self.follow(npc,j,agenda,now,dt,hours,showers)
        # Across the road residents are still visible. Stagger their steps
        # using the existing navigation rotation so each keeps their own
        # search turn. Preserve gait and gestures on the intervening sample.
        age = now-j.distant_pose[0] if j.distant_pose else math.inf
        skip = (self.nav_turn-self.slot_index[slot])%len(self.slots)%2
        if skip and age < .09:
            _,moving,velocity,activity = j.distant_pose
            npc.update(moving=moving,velocity=velocity,activity=activity)
            return True
        elapsed = min(.1,max(dt,age)) if age<.15 else dt
        self.follow(npc,j,agenda,now,elapsed,hours,showers)
        j.distant_pose = (now,npc['moving'],npc['velocity'],npc['activity'])
        return True

    def follow(self, npc, j, agenda, now, dt, hours, showers):
        home, workplace, _ = self.assignments[npc['slot']]
        resident = self.village.residents.get(npc['slot'])
        p = npc['position']
        due = agenda[:2] if agenda[0] in HOME_ACTIVITIES else None
        if resident and resident.state:
            npc['dailyPlace'] = home
            if resident.step(npc,now,dt,hours,True,showers,planned=True,due=due):
                return True
        if j.route:
            if j.building == workplace and not shop_open(workplace,hours):
                j.leave(npc)
                if not j.route:return True
            if j.building and not self.usable(j.building):
                b = self.village.structure.rows.get(j.building)
                if not b or not all(b['bounds'][0][i]-.25<=p[i]<=b['bounds'][0][i]+b['bounds'][1][i]+.25 for i in (0,2)):
                    j.clear(npc)
                    j.retry = now+8.
                    return True
                j.leave(npc)
            self.walk(npc,j,now,dt)
            return True
        city=getattr(self.world,'city_life',None)
        if city and city.before_walk(npc,j,agenda,now,dt):
            return True
        if resident and due and self.usable(home):
            npc.update(visit_building=home,dailyPlace=home)
            if resident.step(npc,now,dt,hours,True,showers,planned=True,due=due):
                return True
            # Keep the household exit clear while a second resident eats.
            if due[0] in ('breakfast','dinner') and resident.last==due:
                self.stroll(npc,j,now,dt)
            return True
        if j.done == agenda:
            self.stroll(npc,j,now,dt)
            return True
        if now < j.retry:
            if j.waiting:
                if math.dist(p,j.waiting)>.15:
                    daily_walk(self.world,npc,j.waiting,dt,now)
                else:
                    door=self.village.structure.rows[workplace]['door']
                    face_pedestrian_goal(npc,door['front']-p[0],door['z']-p[2],dt)
                    npc['activity']='browse'
            else:
                self.stroll(npc,j,now,dt)
            return True
        self.start(npc,j,agenda,now)
        return True
