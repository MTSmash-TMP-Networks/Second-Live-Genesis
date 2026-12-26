"""Server-owned Free World attacks. Positions and damage are never client claims."""
import math
from typing import NamedTuple

from free_traffic import car_bounds, nearby_collision_volume, vehicle_ray, vehicle_zone
from village_structure import prism_ray
from world_capture import CaptureError

MELEE = {'punch': .38, 'kick': .72}
# Shots per uninterrupted burst, minimum spacing, reload pause.
MAGAZINES = {'shotgun': (6, .72, 2.), 'launcher': (1, 1.8, 2.5)}
DAMAGE = {'punch': (16, 0, 0), 'kick': (27, 0, 0), 'shotgun': (55, 2, 2), 'launcher': (130, 4, 4)}
RADIUS = 5.


class Contact(NamedTuple):
    kind: str
    entity: object = None
    detail: object = None


def accept_attack(row, weapon, now):
    """Keep weapon switching from bypassing a swing or a magazine cooldown."""
    if now < row.get('attackReady', -math.inf) - 1e-6:
        raise CaptureError('Aktion noch nicht beendet', 429)
    if weapon in MELEE:
        row.update(attackReady=now+MELEE[weapon], melee=weapon, meleeAt=now,
                   meleeSeq=row.get('meleeSeq', 0)+1)
    elif weapon in MAGAZINES:
        count, spacing, reload_time = MAGAZINES[weapon]
        magazines = row.setdefault('magazines', {})
        last, used = magazines.get(weapon, (-math.inf, 0))
        if now-last >= reload_time-1e-6:
            used = 0
        if used >= count:
            raise CaptureError('Wird nachgeladen', 429)
        magazines[weapon] = (now, used+1)
        row['attackReady'] = now+spacing


def melee_pose(row, now):
    attack = row.get('melee')
    if not attack or row.get('weapon') or row.get('vehicle') or row.get('seat'):
        return {}
    age = max(0., now-row['meleeAt'])
    if age > (.40 if attack == 'punch' else .75):
        return {}
    return {'melee': attack, 'meleeAge': age, 'meleeSeq': row['meleeSeq']}


def melee_direction(world, row, origin, facing, reach):
    """Aim a narrow forward swing at one nearby torso. The subsequent
    authoritative scene ray still has to clear every intervening obstacle.
    """
    best = math.inf
    result = facing
    for actor in (*world.village.npcs, *world.players.values()):
        if actor is row or actor['hp'] <= 0 or actor.get('vehicle') or actor.get('medicalInCar'):
            continue
        x,y,z = actor['position']
        if abs(row['position'][1]-y) > .65:
            continue
        height = min(origin[1]-row['position'][1], .85 if actor.get('stance') == 'crouch' else 1.28)
        delta = (x-origin[0], y+height-origin[1], z-origin[2])
        distance = math.hypot(*delta)
        if not .01 < distance <= reach+.24:
            continue
        aim = [v/distance for v in delta]
        alignment = sum(a*b for a,b in zip(aim,facing))
        rank = distance+(1-alignment)*2.
        if alignment >= .82 and rank < best:
            best, result = rank, aim
    return result


def spread(direction):
    """One reproducible six-point ring around the central arcade shot."""
    x,y,z = direction
    horizontal = math.hypot(x,z)
    right = (-z/horizontal, 0., x/horizontal) if horizontal else (1., 0., 0.)
    a,_,c = right
    up = (-y*c, x*c-z*a, y*a)
    for i in range(6):
        angle = i*math.pi/3
        dx,dy = math.cos(angle)*.072, math.sin(angle)*.072
        v = [d+r*dx+u*dy for d,r,u in zip(direction,right,up)]
        length = math.hypot(*v)
        yield [n/length for n in v]


def scatter_contacts(world, player, shot):
    """Reuse the simulation's indexed scene for the six extra avatar rays.

    Only the central trace needs editable part IDs, tire slots or damage
    metadata. Short segments bound interior queries to the visible rooms.
    """
    from free_world import L, npc_game_hit, ray_box, shot_boundary
    origin, reach = shot['origin'], L['weaponReach']['shotgun']
    static = world.collision_solids()
    npcs = [n for n in world.village.npcs if n['hp']>0 and not n.get('medicalInCar')
            and math.dist(n['position'],origin)<reach+3.]
    peers = [(p,world.body_box(p['position'],1.12 if p['stance']=='crouch' else 1.6))
             for key,p in world.players.items() if key!=player and not p.get('vehicle')]
    cars = [c for c in world.traffic.cars.values() if not c.get('towed')
            and math.dist(c['position'],origin)<reach+9.]
    services = [s.bounds() for s in world.service_damage.services() if not getattr(s,'manualCar',None)]
    for ray in spread(shot['direction']):
        stop = shot_boundary(origin,ray,reach)
        stop = min(stop,world.terrain.ray(origin,ray,stop))
        for car in cars:
            stop = min(stop,vehicle_ray(car,origin,ray,stop,ray_box))
        for bounds in services:
            stop = min(stop,ray_box(origin,ray,*bounds,stop))
        contact = Contact('world')
        for npc in npcs:
            t,zone = npc_game_hit(origin,ray,npc,stop)
            if t < stop:
                stop,contact = t,Contact('npc',npc,zone)
        for peer,box in peers:
            t = ray_box(origin,ray,*box,stop)
            if t < stop:
                stop,contact = t,Contact('player',peer)
        start,lo = 0.,origin
        while start < stop:
            end = min(start+5.,stop)
            hi = [o+d*end for o,d in zip(origin,ray)]
            box = [min(a,b) for a,b in zip(lo,hi)]
            size = [abs(a-b) for a,b in zip(lo,hi)]
            for part in nearby_collision_volume(static,box,size,.001):
                t = prism_ray(origin,ray,part,stop)
                if t <= stop:
                    stop,contact = t,Contact('world')
            start,lo = end,hi
        yield {'origin':origin,'direction':ray,'distance':stop,'impact':stop<reach},contact


def shotgun(world, player, row, shot, center, now):
    # Trace the complete pattern before mutating anything. A pane destroyed
    # by the central contact still blocks every pellet in this same shot.
    samples = [(shot, center)]
    samples.extend(scatter_contacts(world,player,shot))
    shot['pellets'] = [{k: s[k] for k in ('direction', 'distance', 'impact')} for s,_ in samples]
    groups = {}
    for sample, contact in samples:
        if contact.kind not in ('npc', 'player'):
            continue
        group = groups.setdefault((contact.kind, contact.entity['slot']), [sample, contact, 0])
        group[2] += 1
    # Limit durable scenery edits to one per trigger and coalesce all
    # contacts on each avatar into a single reaction, score and health event.
    notice = 'Kein Spieltreffer'
    if center.kind not in ('npc', 'player'):
        notice,_ = world._apply_contact(player, row, 'shotgun', shot, center, now)
    victims = []
    for sample, contact, count in groups.values():
        reply,detail = world._apply_contact(player, row, 'shotgun', sample, contact, now, min(98, count*16))
        key = 'npcHit' if contact.kind == 'npc' else 'playerHit'
        if key in detail:
            hit = detail[key]
            if not victims:
                notice = reply
                shot['target'] = 'avatar'
                shot['hitZone'] = hit['zone']
            shot.setdefault(key, hit)
            point = [a+b*sample['distance'] for a,b in zip(sample['origin'],sample['direction'])]
            victims.append({'kind':contact.kind,'point':point,
                            **{name: hit[name] for name in ('slot','zone','hp','defeated')}})
        elif not victims:
            notice = reply
    if victims:
        shot['victims'] = victims
        shot['impact'] = True
    return notice,shot


def launch(world, player, row, shot, contact, now):
    # The client's tracer and the simulation use the same host-selected
    # destination and arrival time. No client timer or claimed radius is used.
    point = [a+b*shot['distance'] for a,b in zip(shot['origin'], shot['direction'])]
    flight = min(1.25, max(.08, shot['distance']/88.))
    shot.update(flight=flight, explosion={'point':point,'radius':RADIUS}, impact=True)
    # Only a single pending entry per player is possible before reloading.
    # Retain neither live actors nor mutable scene objects during flight.
    surface = None
    if contact.kind in ('scenery', 'construction', 'street', 'block', 'service'):
        surface = (contact.kind, contact.entity['id'])
    world.pending_blasts[player] = (now+flight, row['lease'], row['life'], tuple(point),
                                    tuple(shot['origin']), tuple(shot['direction']), surface)
    return 'Projektil unterwegs', shot


def settle_blasts(world, now):
    # Keep crowd bursts bounded; all work runs under the existing world lock.
    served = 0
    for player, event in tuple(world.pending_blasts.items()):
        due, lease, life, point, origin, ray, surface = event
        if now < due:
            continue
        del world.pending_blasts[player]
        owner = world.players.get(player)
        if not owner or owner['lease'] != lease or owner['life'] != life:
            continue
        _blast(world, player, owner, point, origin, ray, surface, now)
        served += 1
        if served == 4:
            break


def _blast(world, player, owner, point, origin, ray, surface, now):
    from free_world import ray_box
    # Start just outside the struck wall. Its far side remains shielded,
    # even if this same event removes the wall at the end of the step.
    source = [v-d*.045 for v,d in zip(point,ray)]
    static = world.collision_solids()
    cars = [c for c in world.traffic.cars.values() if not c.get('towed') and
            math.dist(c['position'],source) < RADIUS+9.]
    services = [s for s in world.service_damage.services() if not getattr(s,'manualCar',None)]

    def exposed(dest, vehicle=None):
        delta = [v-a for a,v in zip(source,dest)]
        distance = math.hypot(*delta)
        if distance >= RADIUS:
            return None
        direction = [v/distance for v in delta] if distance > .001 else list(ray)
        until = max(0.,distance-.01)
        lo = [min(a,b) for a,b in zip(source,dest)]
        extent = [abs(v) for v in delta]
        if (world.terrain.ray(source,direction,until) < until or
                any(prism_ray(source,direction,p,until) < until
                    for p in nearby_collision_volume(static,lo,extent,.001)) or
                any(c is not vehicle and vehicle_ray(c,source,direction,until,ray_box) < until for c in cars) or
                any(s is not vehicle and ray_box(source,direction,*s.bounds(),until) < until for s in services)):
            return None
        amount = max(1, round(DAMAGE['launcher'][0]*(1-distance/RADIUS)))
        return amount, direction, distance

    for kind, actors in (('npc',world.village.npcs), ('player',world.players.values())):
        for actor in actors:
            if actor['hp'] <= 0 or actor.get('vehicle') or actor.get('medicalInCar') or now < actor.get('shield',0.):
                continue
            x,y,z = actor['position']
            result = exposed([x,y+(.7 if actor.get('stance')=='crouch' else 1.),z])
            if not result:
                continue
            damage, direction, distance = result
            shot = {'origin':source,'direction':direction,'distance':max(0.,distance-.22),'impact':True}
            world._apply_contact(player,owner,'launcher',shot,Contact(kind, actor, 'torso'),now,damage)

    for vehicle in (*cars, *services):
        car = isinstance(vehicle, dict)
        b,s = car_bounds(vehicle['position'],vehicle['yaw'],vehicle) if car else vehicle.bounds()
        dest = [min(x+d,max(x,v)) for x,d,v in zip(b,s,source)]
        result = exposed(dest,vehicle)
        if result:
            if car:
                world.traffic.hurt(vehicle,vehicle_zone(vehicle,point),result[0],now)
            else:
                world.service_damage.hit_vehicle(vehicle,result[0],now,list(point))
    if surface:
        # A door or a moved block can change during flight. Never corrupt
        # stale geometry or transfer damage to a newly exposed object.
        shot, contact = world._trace_shot(player,'launcher',list(origin),list(ray))
        if (contact.kind == surface[0] and contact.entity['id'] == surface[1] and
                abs(shot['distance']-math.dist(origin,point)) <= .02):
            world._apply_contact(player,owner,'launcher',shot,contact,now)
