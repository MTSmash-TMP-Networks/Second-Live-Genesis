"""Fit the beach kiosk beside the sun beds without altering saved builds."""
import math

from frontier import interpolate
from game_accounts import DEFAULT_AVATAR
from park_life import box, intersects
from vehicle_service import CELL


BAR_ID = 'beach-east:bar'
BAR_SLOT = -1410
# Midway between counter and shelf. This 57 cm gap must admit the 55 cm
# medical corridor as well as an ordinary pedestrian walking along Z.
STAFF_X = -.365
ORDERS = ('Ein Kokoswasser, bitte!', 'Eine Kokosnuss für mich, bitte.',
          'Könnte ich ein Kokoswasser bekommen?', 'Einmal Kokoswasser, bitte.')


def install_beach_bar(public):
    row = public.sites.get('beach-east')
    if not row:
        return
    w = public.world
    v = w.village
    if BAR_ID in v.park_parts or any(n['slot'] == BAR_SLOT for n in v.npcs):
        return
    site = choose_site(w, row)
    if not site:
        return
    x, y, z, area = site
    parts = bar_parts(x, y, z)
    row['colliders'].extend(parts)
    row['paths'].append(area)
    v.park_parts.update((part['id'], part) for part in parts)
    home = [x+STAFF_X, v.walk_height(x+STAFF_X, z), z]
    staff = bartender(home, v.last_tick)
    v.npcs.append(staff)
    return BeachBar(public, staff)


def choose_site(w, row):
    from free_world import block_bounds
    # Keep even damaged builds and any future construction or tree regrowth
    # clear. Standard collision checks only include objects currently intact.
    blocked = [block_bounds(b) for b in w.blocks.values()]
    blocked.extend(r['bounds'] for r in w.village.rows.values())
    blocked.extend(r['bounds'] for r in w.street_furniture.values())
    blocked.extend(w.growth.reserved)
    shore = w.terrain.doc['frontier']['shore']
    b, size = row['bounds']
    # Alternate between the two ends of the beach. Never route bathers
    # through the counter or reserve the sea in front of their loungers.
    high, low = b[2]+size[2]+3.2, b[2]-3.5
    for z in (high, low, high+4., low-4.):
        # A stretcher follows a straight segment from a rescue grid point.
        # Align the gap with a grid line so the counter never blocks pickup.
        staff_x = round((interpolate(shore, z)-5.5+STAFF_X)/CELL)*CELL
        x = staff_x-STAFF_X
        area = box(x-1.6, z-2., x+2.2, z+2., 4.)
        if any(intersects(area, other, .15) for other in blocked) or w.traffic.build_blocked(*area):
            continue
        # Anchor the level mesh to the downhill edge of its supports. The
        # server keeps using the actual sand slope for everyone on foot.
        heights = [w.terrain.height(x+dx, z+dz)
                   for dx in (-.82, STAFF_X, .69) for dz in (-1.37, 0., 1.37)]
        y = min(heights)
        if y < .15 or max(heights)-y > .3:
            continue
        if any(w.terrain.water(x+dx, z+dz) or
               w.blocked([x+dx, w.village.walk_height(x+dx, z+dz), z+dz])
               for dx, dz in ((STAFF_X, 0.), (1., 0.), (1.8, 0.))):
            continue
        return x, y, z, area


def bar_parts(x, y, z):
    def part(suffix, dx, dy, dz, width, height, depth, **extra):
        return dict(id=BAR_ID+suffix, kind='park-part', hp=100, solid=True,
                    type='bar-frame' if suffix else 'beach-bar', theme='beach',
                    bounds=[[x+dx, y+dy, z+dz], [width, height, depth]], **extra)
    return [
        part('', -.08, 0., -1.28, .6, 1.08, 2.56, furniture=True),
        part(':back', -.81, 0., -1.28, .16, 1.8, 2.56),
        part(':roof', -1.33, 2.1, -1.75, 2.54, 1.21, 3.5),
        *(part(':post-'+str(i), dx-.07, 0., dz-.07, .14, 2.5, .14)
          for i, (dx, dz) in enumerate(((-.75, -1.3), (-.75, 1.3), (.62, -1.3), (.62, 1.3))))
    ]


def bartender(home, now):
    return dict(slot=BAR_SLOT, nickname='Barkeeper',
                avatar={**DEFAULT_AVATAR, 'model': 11, 'beard': 0, 'topColor': 5},
                staffRole='beach', staffStation=BAR_ID, staffActivity='barista',
                position=home[:], home=home, yaw=-math.pi/2, counterYaw=-math.pi/2,
                stance='walk', weapon=None, hp=100, life=1, score=0, target=None,
                velocity=[0., 0., 0.], moving=False, trail=[], route=0, patrol_turn_until=0.,
                next_action=now, respawn=0., dead_at=None, shot_seq=0, shot=None,
                hit_seq=0, hit_zone=None, hit_at=None, injured_legs=[], stagger_until=0.,
                visit_building='beach-east', visit_elapsed=0., visit_after=math.inf,
                visit_index=-1, visit_wait=0., activity='barista')


class BeachBar:
    """One guest at the counter. Beds stay available until someone sits down."""

    def __init__(self, public, staff):
        self.public = public
        self.staff = staff
        x, _, z = staff['home']
        self.counter = self.point(x+1.36, z)
        self.customer = None
        self.free_at = 0.

    def point(self, x, z):
        return [x, self.public.world.village.walk_height(x, z), z]

    def in_front(self, x, z):
        return x > self.staff['home'][0]+.85 and abs(z-self.counter[2]) < 2.2

    def open(self, now):
        staff = self.staff
        return (staff['hp'] > 0 and not staff.get('medicalState') and not staff.get('vehicleEvadeReturn')
                and staff['activity'] in ('barista', 'wave', 'serveDrink')
                and now >= staff['stagger_until'] and math.dist(staff['home'], staff['position']) < .2
                and self.public.world.village.park_parts[BAR_ID]['hp'] > 0)

    def visit(self, npc, now):
        """Keep resting until the previous guest has stepped away."""
        w = self.public.world
        if not self.open(now):
            return False
        if self.customer is not None and now >= self.customer.get('publicDrink', {}).get('end', 0.):
            self.cancel(self.customer, now)
        if self.customer is not None or now < self.free_at:
            npc['publicRestUntil'] = now + 2. + .37*npc['avatar']['beachOutfit']
            return True
        if w.blocked(self.counter) or any(math.dist(self.counter, p['position']) < .68 for p in w.players.values()):
            return False
        if w.stand_resident(npc, now):
            self.customer = npc
            trip = dict(phase='approach', path=self.public.coastal_path(npc, self.counter, 1.16), end=now+36., stuck=0.)
            npc.update(publicDrink=trip, publicPath=[], publicChoice=None, publicCover=False)
        return True

    def cancel(self, npc, now):
        if self.customer is npc:
            self.customer = None
        npc.pop('publicDrink', None)
        npc.pop('drinkStart', None)
        npc.update(publicPath=[], publicChoice=None, drinkAfter=max(npc.get('drinkAfter', 0.), now+23.))
        if npc.get('activity') in ('orderDrink', 'takeDrink', 'carryDrink', 'sipDrink'):
            npc.update(activity=None, dialogue=None)

    def serve(self, dt):
        from village import face_pedestrian_goal
        guest = self.customer
        if not guest or guest.get('activity') not in ('orderDrink', 'takeDrink'):
            return False
        staff = self.staff
        face_pedestrian_goal(staff, 1., 0., dt)
        staff['dialogue'] = None
        if guest['activity'] == 'takeDrink':
            staff.update(activity='serveDrink', dialogue='Bitte schön!', drinkStart=guest['drinkStart'])
        return True

    def step(self, npc, now, dt, allowed):
        """Return False to use the normal walk-to-bed and seat checks."""
        from village import face_pedestrian_goal
        from village_maintenance import pedestrian_step
        w = self.public.world
        trip = npc['publicDrink']
        phase = trip['phase']
        if not allowed or now >= trip['end'] or ('sip' in trip and not npc.get('seat')):
            self.cancel(npc, now)
            return False
        if phase == 'carryDrink':
            if npc.get('seat'):
                if now >= trip['sip']:
                    npc.update(activity='sipDrink', drinkStart=trip['sip'])
                else:
                    npc['activity'] = 'carryDrink'
                return True
            npc['activity'] = 'carryDrink'
            if now < trip['leave']:
                npc['dialogue'] = 'Danke!'
                return True
            return False
        if not self.open(now):
            self.cancel(npc, now)
            return False
        path = trip['path']
        while path and math.dist(npc['position'], path[0]) < .045:
            path.pop(0)
        if path:
            pace = w.village.walking_pace(npc)
            moved = pedestrian_step(w, npc, path[0], dt, now, pace, avoid_npcs=True, search_budget=0)
            trip['stuck'] = 0. if moved else trip['stuck']+dt
            if trip['stuck'] > 1.2:
                self.cancel(npc, now)
            return True
        if math.dist(npc['position'], self.counter) > .12:
            self.cancel(npc, now)
            return False
        face_pedestrian_goal(npc, -1., 0., dt)
        if phase == 'approach':
            trip.update(phase='orderDrink', until=now+1.65)
        elif now >= trip['until']:
            if phase == 'orderDrink':
                trip.update(phase='takeDrink', until=now+1.6)
            elif self.staff.get('drinkStart') != npc.get('drinkStart'):
                # Only complete a handover the bartender actually performed.
                self.cancel(npc, now)
                return False
            else:
                self.customer = None
                self.free_at = now+3.
                trip.update(phase='carryDrink', leave=now+.7, end=now+45.)
                npc.update(publicRestAfter=now, publicPause=now)
        if phase != trip['phase']:
            npc['drinkStart'] = now
        npc['activity'] = trip['phase']
        if trip['phase'] == 'orderDrink':
            npc['dialogue'] = ORDERS[npc['avatar']['beachOutfit']-1]
        elif trip['phase'] == 'carryDrink':
            npc['dialogue'] = 'Danke!'
        return True
