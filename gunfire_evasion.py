"""Short-lived civilian reactions to audible, server-confirmed shots."""
import math
from itertools import chain

from free_combat import IMPULSES, active_fires, near_fire
from village_maintenance import open_navigation_doors


def civilian(n):
    # driverCar denotes an *on-foot* former driver. Vehicle occupants and
    # patients instead belong to the transport or medical controllers.
    return (n['hp'] > 0 and not n.get('police') and not n.get('patrolOfficer') and not n.get('patrolUnit')
            and n.get('staffRole') != 'police' and not n.get('weapon')
            and not n.get('vehicle') and not n.get('detained')
            and not n.get('medicalInCar') and not n.get('medicalState')
            and n.get('vehicleDownAt') is None
            and not (n.get('eventRole') and n.get('shot_seq')))


def stop(n):
    n.pop('gunfire', None)
    if n.get('activity') == 'flee':
        n.update(activity=None, stance='walk', moving=False, velocity=[0., 0., 0.])


def alert(world, origin, weapon, now, shooter=None):
    """Only mark nearby listeners here. A burst never queues extra routes."""
    if weapon not in IMPULSES:
        return
    x, y, z = origin
    shooter_slot = shooter.get('slot') if isinstance(shooter, dict) else shooter
    for n in world.village.npcs:
        if n['slot'] == shooter_slot or not civilian(n):
            if n.get('gunfire'):
                stop(n)
            continue
        px, py, pz = n['position']
        if (px-x)**2 + (pz-z)**2 + max(0., py-y, y-py-1.6)**2 > 30**2:
            continue
        slot = abs(n['slot'])
        # Stable variation: neighbours fan out instead of running in lockstep.
        until = now + 3.2 + (slot*7 % 11)*.15
        state = n.get('gunfire')
        if not state or state['life'] != n['life'] or now >= state['until']:
            state = n['gunfire'] = dict(life=n['life'], pace=3.7+(slot % 6)*.11,
                                        side=1 if slot % 2 else -1, bias=(slot*5 % 9-4)*.06)
        elif math.hypot(x-state['origin'][0], z-state['origin'][1]) > 2.:
            # Reconsider a previous escape heading if the threat changes sides.
            state.pop('aisle', None)
            state.pop('retry', None)
            state.pop('slide', None)
        state.update(origin=(x, z), until=until)


def headings(n, state, now):
    p = n['position']
    sx, sz = state['origin']
    dx, dz = p[0]-sx, p[2]-sz
    side = state['side']
    if n.get('staffRole'):
        # The narrow counter aisle fits a pedestrian with centimetres to
        # spare. Follow its open axis so the return walk lines up as well.
        if 'aisle' not in state:
            axis = -n.get('counterYaw', n['yaw'])
            state['aisle'] = axis if dx*math.cos(axis)+dz*math.sin(axis) >= 0. else axis+math.pi
        yield state['aisle']
        if math.dist(p, n['home']) < .25:
            yield state['aisle']+math.pi
        return
    away = math.atan2(dz, dx) if abs(dx)+abs(dz) > .001 else n['slot']*2.4
    # Keep a viable sidestep briefly to avoid oscillating along walls.
    if now < state.get('slide', 0.) and math.cos(state['heading']-away) > -.2:
        yield state['heading']
    for turn in (state['bias'], side*.75, -side*.75, side*1.6, -side*1.6, side*1.85, -side*1.85):
        yield away+turn


def escape_step(world, n, state, now, dt):
    """Two swept samples per candidate, no route searches or off-mesh jumps."""
    p = n['position']
    pace = state['pace'] * (.64 if n.get('injured_legs') else 1.)
    step = min(.22, dt*pace)
    nearby = []
    for other in chain(world.players.values(), world.village.npcs):
        if other is n or other.get('vehicle') or other.get('medicalInCar') or other.get('hp', 100) <= 0:
            continue
        x, y, z = other['position']
        if abs(x-p[0]) < .85 and abs(z-p[2]) < .85:
            nearby.append((x, y, z, min(.62**2, (x-p[0])**2 + (z-p[2])**2)))
    fires = active_fires(world, now)
    south = getattr(world.terrain, 'doc', {}).get('south', 150.)
    for index, heading in enumerate(headings(n, state, now)):
        ux, uz = math.cos(heading), math.sin(heading)
        for travel in (.5*step, step):
            x, z = p[0]+ux*travel, p[2]+uz*travel
            if abs(x) > 148.5 or not -148.5 <= z <= south-1.5:
                break
            y = world.village.walk_height(x, z, p[1])
            water = world.terrain.water(x, z)
            if abs(y-p[1]) > .301 or (water and y <= water):
                break
            if any(abs(y-b) < 1.1 and (x-a)**2+(z-c)**2 < clearance for a,b,c,clearance in nearby):
                break
            q = [x, y, z]
            if fires and near_fire(world, q, None, fires, .25):
                break
            if world.blocked(q):
                if now < state.get('doorCheck', 0.):
                    break
                state['doorCheck'] = now+.35
                open_navigation_doors(world, p, q, now)
                if world.blocked(q):
                    break
        else:
            if index:
                state.update(slide=now+.34, heading=heading)
                if 'aisle' in state:
                    state['aisle'] = heading
            n.update(position=q, navSafe=q[:], yaw=math.atan2(-ux, -uz), moving=True,
                     velocity=[(q[i]-p[i])/dt for i in range(3)], navBlocked=0., navFailures=0,
                     stance='sprint', activity='flee')
            if n.get('driverCar'):
                n.update(roamYaw=n['yaw'], roamTurnAt=now+4.)
            return
    state['retry'] = now+.16+(abs(n['slot'])%4)*.035


def gunfire_step(world, n, now, dt):
    """Yield to physical impacts and medical care. Resume ordinary AI on expiry."""
    state = n.get('gunfire')
    if not state:
        return False
    if now >= state['until'] or state['life'] != n['life'] or not civilian(n):
        stop(n)
        return False
    if dt <= 0 or now < n.get('stagger_until', 0.):
        return False
    resident = world.village.residents.get(n['slot'])
    indoors = resident and resident.state and resident.path and resident.building['hp']
    departure = resident.path[-2] if indoors and len(resident.path) > 1 else None
    # Two occupants can share the same approach to a sofa. Wait for the
    # first to clear it rather than stepping into their collision radius.
    if indoors and n.get('seat') and any(math.dist(n['seat_return']['position'], r.actor['position']) < .85
                                         for r in resident.housemates if not r.actor.get('seat') and r.actor['hp'] > 0):
        return False
    if n.get('seat') and not world.stand_resident(n, now, departure=departure):
        # Keep the seat until there is an actual clear exit.
        return False
    if not state.get('started'):
        state['started'] = True
        n.update(socialUntil=0., socialPartner=None, dialogue=None, target=None,
                 visit_index=-1, visit_elapsed=0., visit_wait=0.)
        for key in ('navPlan', 'navRetry', 'publicChoice', 'publicPath', 'publicPause', 'retaliateUntil'):
            n.pop(key, None)
        if n.get('staffRole'):
            n['vehicleEvadeReturn'] = True
    n['_seatUnsafeUntil'] = max(n.get('_seatUnsafeUntil', 0.), state['until']+4.)
    n['publicRestAfter'] = max(n.get('publicRestAfter', 0.), n['_seatUnsafeUntil'])
    n.update(moving=False, velocity=[0., 0., 0.], activity=None, stance='walk')
    if indoors:
        # A straight sprint from a bed can strand the resident behind a
        # wall. Keep both the escape route and its return leg.
        n.update(activity='flee', stance='sprint')
        resident.retreat(n, now, dt)
    elif now >= state.get('retry', 0.):
        escape_step(world, n, state, now, dt)
    return True
