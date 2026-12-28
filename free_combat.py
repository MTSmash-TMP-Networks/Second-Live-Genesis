"""Server-owned Free World attacks. Positions and damage are never client claims."""
import math
import json
from pathlib import Path
import house_fire
import fire_sites
from typing import NamedTuple

from free_traffic import car_bounds, nearby_collision_volume, vehicle_ray
from village_structure import prism_overlap, prism_ray
from world_capture import CaptureError

MELEE = {'punch': .38, 'kick': .72}
# Shots per uninterrupted burst, minimum spacing, reload pause.
MAGAZINES = {'shotgun': (6, .72, 2.), 'launcher': (1, 1.8, 2.5)}
DAMAGE = {'punch': (16, 0, 0), 'kick': (27, 0, 0), 'shotgun': (55, 2, 2), 'launcher': (130, 4, 4)}
# The four additional props are Free World only. All values in this catalog
# are fictional game balance values, shared with the browser.
EXTRA_WEAPONS = json.loads((Path(__file__).resolve().parent/'web/engine/weapon_pack.json').read_text('utf8'))
MAGAZINES.update({key:(spec['clip'],spec['interval'],spec['reload']) for key,spec in EXTRA_WEAPONS.items()})
DAMAGE.update({key:tuple(spec['damage']) for key,spec in EXTRA_WEAPONS.items()})
RADIUS = 5.
FIRE_LIFETIME = 12.
# Matches the visible flame phase in BlastFires. Embers and smoke are harmless.
FIRE_START, FIRE_END = .32, 9.
FIRE_INTERVAL, FIRE_DAMAGE = .5, 8
# Arcade reaction amplitude and maximum grounded travel, in world units.
IMPULSES = {'pistol': (.24,.16), 'm16': (.37,.24), 'rifle': (.65,.52),
            'shotgun': (.76,.67), 'launcher': (1.,2.15)}
IMPULSES.update({key:tuple(spec['impulse']) for key,spec in EXTRA_WEAPONS.items()})


def hit_fields(actor, now):
    """Only expose the impact belonging to this life and this exact hit.

    Vehicle damage, respawns and scripted NPC removal must not inherit
    a previous firearm reaction, even while older wound decals are visible.
    """
    sequence = actor.get('hit_seq',actor.get('hitSeq',0))
    when = actor.get('hit_at',actor.get('hitAt'))
    fields = {'hitSeq':sequence,'hitZone':actor.get('hit_zone',actor.get('hitZone')),
              'hitAge':max(0.,now-when) if when is not None else None}
    impact = actor.get('_impact')
    if impact and impact[0]==actor['life'] and impact[1]==sequence:
        fields.update(impact[2])
    return fields


def _sweep(world, actor, direction, travel):
    """Sweep the normal walking capsule over supported ground only."""
    origin = actor['position']
    dx,_,dz = direction
    horizontal = math.hypot(dx,dz)
    if (horizontal < .001 or travel < .01 or actor.get('vehicle') or actor.get('seat')
            or actor.get('medicalInCar') or actor.get('vehicleDownAt') is not None):
        return origin
    height = 1.12 if actor.get('stance')=='crouch' else 1.6
    # Never snap an airborne player down, or move someone off a raised
    # platform whose support isn't represented in the walking height map.
    x,y,z = origin
    if abs(world.village.walk_height(x,z,y)-y)>.12:
        return origin
    rows = world.walk_solids()
    nearby = [a['position'] for a in (*world.village.npcs,*world.players.values())
              if a is not actor and a['hp']>0 and not a.get('vehicle') and not a.get('medicalInCar')
              and math.hypot(a['position'][0]-x,a['position'][2]-z)<travel+.75]
    steps = math.ceil(travel/.10)
    last = origin
    for i in range(1,steps+1):
        scale = i*travel/(steps*horizontal)
        px,pz = x+dx*scale,z+dz*scale
        py = world.village.walk_height(px,pz,last[1])
        dest = [px,py,pz]
        if (abs(py-last[1])>.12 or world.terrain.water(px,pz)>max(0.,py+.025) or
                world.blocked(dest,height,rows) or
                any(abs(px-a)<.5 and abs(pz-c)<.5 and abs(py-b)<1.6 for a,b,c in nearby)):
            break
        last = dest
    return last


def apply_impact(world, actor, weapon, direction, damage, now):
    """Use only the resolved server contact and actual damage falloff."""
    actor.pop('_impact',None)
    if weapon=='fire':
        seq=actor['hit_seq'] if 'hit_seq' in actor else actor['hitSeq']
        fields={'hitWeapon':'fire'}
        if not actor['hp']:fields['fatalHit']=True
        actor['_impact']=(actor['life'],seq,fields)
        return
    if not direction or not weapon:
        return
    dead = actor['hp']==0
    power,travel = IMPULSES.get(weapon,(.12 if weapon=='punch' else .2,0.))
    if weapon in ('shotgun','launcher'):
        # Launcher damage already includes distance/cover. The shotgun
        # delivers one combined event per victim, scaled by pellet hits.
        factor = min(1.,damage/(DAMAGE['launcher'][0] if weapon=='launcher' else 98.))
        power *= factor
        travel *= factor
    origin = actor['position']
    if world is not None and travel:
        actor['position'] = _sweep(world,actor,direction,travel*(1.18 if dead else 1.))
    delta = [v-u for u,v in zip(origin,actor['position'])]
    seq = actor['hit_seq'] if 'hit_seq' in actor else actor['hitSeq']
    fields = {'hitWeapon':weapon,'hitStrength':round(power,4),
              'hitDirection':list(direction),'hitDisplacement':delta}
    if dead and weapon in IMPULSES:
        fields['fatalHit'] = True
    actor['_impact'] = (actor['life'],seq,fields)
    if not any(delta):
        return
    if 'hit_seq' in actor:
        actor.update(trail=[],motionReset=actor.get('motionReset',0)+1,
                     navSafe=actor['position'][:],velocity=[0.,0.,0.],moving=False,activity=None)
        actor.pop('navPlan',None)
        if actor.get('staffRole'):actor['vehicleEvadeReturn']=True
    elif not dead:
        actor.update(move_at=now,_push=(actor['life'],seq,now),_pushPending=True)
        actor.pop('_walk_budget',None)
        actor.pop('jumpTime',None)


def correction_pending(row, data=None, now=None):
    """A late walk/pulse packet must not undo an authoritative impact.

    The sequence acknowledges the new origin only. It never grants any
    extra travel or bypasses normal movement and geometry validation.
    """
    push = row.get('_push')
    if not push:
        return False
    life,seq,when = push
    if life!=row['life'] or row.get('seat') or row.get('vehicle'):
        row.pop('_push',None)
        row.pop('_pushPending',None)
        return False
    pending = row.get('_pushPending',False)
    if data is None:
        return pending
    if 'hitAck' in data:
        ack = data['hitAck']
        if type(ack) is not int or not seq<=ack<=row['hitSeq']:
            return True
    elif pending:
        # Older clients lack sequence echoes. Correct their first packet
        # and drain concurrent samples briefly before accepting motion.
        if pending is True:
            row['_pushPending']='sent'
            return True
        if now-when<.30:
            return True
    row.pop('_pushPending',None)
    return False


def hit_result(target,zone,now):
    dead = target['hp']==0
    result = {'slot':target['slot'],'life':target['life'],'zone':zone,'hp':target['hp'],
              'dead':dead,'defeated':dead,'position':target['position'][:],
              **hit_fields(target,now)}
    if 'hit_seq' in target:
        result['motionReset']=target.get('motionReset',0)
    if dead:result['deadAge']=0.
    return result


def report_injury(world, attacker, victim, before, after, now, *, vehicle=False):
    """Only resolved damage is evidence. Use the hit HP before a PvP respawn."""
    law=getattr(world,'law',None)
    if law is None or attacker is None or attacker is victim or after>=before:return
    # Intervening against the armed visitor during their attack is allowed.
    # Arrival alone is not hostility. The server increments shot_seq only
    # once the visitor actually fires, and keeps it even on a lethal hit.
    if victim.get('eventRole') and victim.get('shot_seq',0)>0:
        event=getattr(getattr(world,'village',None),'event',None)
        if getattr(event,'actor',None) is victim and getattr(event,'phase',None)=='approach':return
    reason='Tötungsdelikt' if after==0 else 'Körperverletzung'
    law.report(attacker,'Gefährlicher Unfall' if vehicle else reason,now)


def hurt_player(world, target, point, direction, zone, weapon, damage, now, spawn):
    """Share the same response for direct attacks, NPCs and delayed blasts."""
    from free_world import FreeWorld
    target.update(hitSeq=target.get('hitSeq',0)+1,hitAt=now,hitZone=zone)
    if weapon!='fire':
        FreeWorld.record_avatar_wound(target,point,direction,zone,target['hitSeq'],weapon)
    target['hp']=max(0,target['hp']-damage)
    apply_impact(world,target,weapon,direction,damage,now)
    result=hit_result(target,zone,now)
    if target['hp']>0:
        return result
    if world is not None:
        # A detached body, never another target. Capture the old life,
        # after displacement, before respawning the controlling player.
        if not hasattr(world,'_player_defeats'):world._player_defeats={}
        world._player_defeats[target['slot']]={
            **{k:target[k] for k in ('nickname','avatar','yaw','stance','life')},
            **hit_fields(target,now),'slot':10000+target['slot'],'position':target['position'][:],
            'hp':0,'weapon':None,'dead':True,'deadAt':now,'wounds':list(target.get('wounds',()))}
        if target.get('vehicle'):
            key=next((k for k,r in world.players.items() if r is target),None)
            world.traffic.release(key,target,now)
    target.update(hp=100,life=target['life']+1,position=list(spawn),yaw=0.,move_at=now,
                  shield=now+3,seat=None,seat_return=None,hitSeq=0,hitAt=None,hitZone=None,wounds=[])
    for transient in ('_impact','_push','_pushPending','jumpTime','_walk_budget','_fireUntil','parachute'):
        target.pop(transient,None)
    return result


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


def _actor_center(actor,standing_height):
    """Aim at the occupied part of a cushion or mattress, not above it."""
    x,y,z=actor['position']
    seat=actor.get('seat')
    if isinstance(seat,dict) and seat.get('kind')=='lie':
        return [x-.48*math.sin(seat['yaw']),y+.94,z]
    if isinstance(seat,dict) and seat.get('kind')=='sit':
        return [x,y+seat['hip']+.38,z]
    return [x,y+standing_height,z]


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
        center = _actor_center(actor,height)
        delta = (center[0]-origin[0], center[1]-origin[1], center[2]-origin[2])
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
    peers = [(p,world.player_hit_box(p))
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
                            **{name:value for name,value in hit.items() if name not in ('kind','wounds')}})
        elif not victims:
            notice = reply
    if victims:
        shot['victims'] = victims
        shot['impact'] = True
    return notice,shot


def material_at(contact, world_damage):
    """Only public fixture IDs or material names are sent to listeners."""
    part = contact.entity
    if not part:
        return 'terrain'
    if contact.kind=='prop':
        material = world_damage.groups.get(world_damage.key(part),{}).get('material')
        if material in ('tree','concrete','masonry','metal','wood'):
            return material
    if contact.kind in ('street','prop','construction','station'):
        return str(part['id'])
    if part.get('kind')=='tree':
        return 'tree'
    kind = str(part.get('type') or part.get('asset') or '')
    if 'window' in kind or 'glass' in kind:
        return 'glass'
    if part.get('furniture') or 'door' in kind:
        return 'wood'
    if part.get('vehicleSurface') or part.get('kind')=='service-station':
        return 'metal'
    return 'concrete'


def launch(world, player, row, shot, contact, now):
    # The client's tracer and the simulation use the same host-selected
    # destination and arrival time. No client timer or claimed radius is used.
    point = [a+b*shot['distance'] for a,b in zip(shot['origin'], shot['direction'])]
    flight = min(1.25, .16 + shot['distance']/78.)
    shot.update(flight=flight, explosion={'point':point,'radius':RADIUS}, impact=True)
    if shot.get('surface'):shot['explosion']['surface']=shot['surface']
    # Only a single pending entry per player is possible before reloading.
    # Retain neither live actors nor mutable scene objects during flight.
    surface = None
    if contact.kind in ('scenery', 'construction', 'street', 'prop', 'block', 'service', 'partition', 'station', 'hospitalShell'):
        surface = (contact.kind, contact.entity['id'])
    world.pending_blasts[player] = (now+flight, row['lease'], row['life'], tuple(point),
                                    tuple(shot['origin']), tuple(shot['direction']), surface, contact.kind)
    return 'Projektil unterwegs', shot


def settle_blasts(world, now):
    # Keep crowd bursts bounded; all work runs under the existing world lock.
    served = 0
    for player, event in tuple(world.pending_blasts.items()):
        due, lease, life, point, origin, ray, surface, kind = event
        if now < due:
            continue
        del world.pending_blasts[player]
        owner = world.players.get(player)
        if not owner or owner['lease'] != lease or owner['life'] != life:
            continue
        direct = _blast(world, player, owner, point, origin, ray, surface, now)
        # Revalidated building hits own a single persistent incident. A
        # secondary ground fire here would draw the nozzle away from it.
        building = direct and house_fire.ignite(world, fire_sites.owner(world,surface), point, now)
        if not building and now-due<FIRE_LIFETIME and kind!='air' and (not surface or direct):
            _residual_fire(world,point,kind,due)
        served += 1
        if served == 4:
            break


def _residual_fire(world,point,kind,due):
    """Only real rocket arrivals leave a short-lived fire."""
    from free_world import L
    x,y,z=point
    if abs(x)>=L['half']-.001 or not -L['half']+.001<z<L['south']-.001 or world.terrain.water(x,z)>0:return
    # Resolve support after terrain deformation, including upstairs floors.
    floor=world.village.walk_height(x,z,y)
    mobile=kind in ('vehicle','serviceVehicle','player','npc','driver')
    ground=-.3<=y-floor<=(2.1 if mobile else .9)
    if ground:
        point=(x,floor,z)
    else:
        # A destroyed panel, a moving vehicle or a miss cannot support
        # flames in mid-air. Only accept geometry still at the impact.
        if mobile:return
        b=[a-.035 for a in point];s=[.07]*3
        if not any(prism_overlap(b,s,p) for p in nearby_collision_volume(world.collision_solids(),b,s)):
            return
    world.blast_fire_sequence+=1
    world.blast_fires.append((world.blast_fire_sequence,due,point,ground))


class FireArea(NamedTuple):
    id: int | str
    x: float
    y: float
    z: float
    radius: float
    ground: bool


def active_fires(world,now):
    """Share one bounded hazard list across damage and pedestrian decisions."""
    sites=getattr(world,'blast_fires',())
    houses=getattr(world,'house_fires',None)
    if not sites and not houses:return ()
    cached=getattr(world,'_active_fires',None)
    key=(now,len(sites),sites[-1][0] if sites else None)
    if cached and cached[0]==key:return cached[1]
    fires=tuple(FireArea(i,x,y,z,1.55 if ground else .52,ground)
                for i,due,(x,y,z),ground in sites if due+FIRE_START<=now<due+FIRE_END)
    if houses:fires+=tuple(house_fire.heat_sources(world,now,FireArea))
    world._active_fires=(key,fires)
    return fires


def fire_reaches(fire,position):
    # Ground flames rise from the crater floor up over the lip. For a flame
    # on a wall also check for contact at torso height.
    dy=position[1]-fire.y
    return (-.65 if fire.ground else -1.60)<=dy<=(1.15 if fire.ground else .85)


def fire_exposed(world,fire,position,solids=None,*,seat=None):
    """Short ray from the pedestrian towards the flame, ending at its face."""
    x,y,z=position
    source=(x,y+.55,z)
    delta=(fire.x-x,fire.y+(.45 if fire.ground else 0.)-source[1],fire.z-z)
    distance=math.hypot(*delta)
    if distance<=.025:return True
    ray=[d/distance for d in delta]
    lo=[a+min(0.,d) for a,d in zip(source,delta)]
    if solids is None:solids=world.collision_solids()
    limit=distance-.02
    # A seated contact starts inside the furniture's broad collision box.
    # Only skip that support. All other walls and props still block heat.
    return not any((not seat or p.get('id')!=seat.get('id')) and prism_ray(source,ray,p,limit)<limit
                   for p in nearby_collision_volume(solids,lo,list(map(abs,delta)),.001))


def near_fire(world,position,seat,fires,margin=0.):
    """Use the same floor, range and wall checks for heat and early warning."""
    for fire in fires:
        x,y,z=position
        if seat and seat.get('kind')=='lie':
            # The network anchor is the pillow. Check down to the feet.
            feet=x-1.30*math.sin(seat['yaw'])
            x=min(max(x,feet),max(min(x,feet),fire.x))
        if ((x-fire.x)**2+(z-fire.z)**2<=(fire.radius+margin)**2 and
                fire_reaches(fire,(x,y,z)) and fire_exposed(world,fire,(x,y,z),seat=seat)):
            return True
    return False


def _burn(world,actor,now,npc):
    # One cooldown per actor even in overlapping fires. Never replay missed
    # damage after a slow tick, a network burst or a trip through the menu.
    actor['_fireUntil']=now+FIRE_INTERVAL
    if npc:
        world.village.damage_npc(actor,None,FIRE_DAMAGE,now,'fire',weapon='fire')
    else:
        from free_world import SPAWN
        hurt_player(world,actor,None,None,'fire','fire',FIRE_DAMAGE,now,SPAWN)


def _protected(actor,now):
    return (actor['hp']<=0 or actor.get('vehicle') or actor.get('medicalInCar')
            or now<actor.get('shield',0.) or now<actor.get('_fireUntil',0.))


def tick_fires(world,now):
    sites=getattr(world,'blast_fires',None)
    if getattr(world,'house_fires',None):
        house_fire.tick(world,now)
    elif not sites:return
    if sites and all(now>=s[1]+FIRE_LIFETIME for s in sites):
        sites.clear();world._active_fires=None
    fires=active_fires(world,now)
    if not fires:return
    for npc,actors in ((False,world.players.values()),(True,world.village.npcs)):
        for actor in actors:
            if _protected(actor,now):continue
            p=actor['position']
            seat=actor.get('seat')
            if not isinstance(seat,dict):seat=None
            if near_fire(world,p,seat,fires):
                _burn(world,actor,now,npc)


def burn_on_walk(world,row,now,origin,path,solids):
    """A delayed walking packet may cross an entire fire between two ticks.

    Only inspect the accepted polyline. A rejected suffix or the straight
    chord across a validated detour cannot hurt the player.
    """
    if _protected(row,now):return
    fires=active_fires(world,now)
    if not fires:return
    a=origin
    for b in path:
        dx,dz=b[0]-a[0],b[2]-a[2]
        length2=dx*dx+dz*dz
        for f in fires:
            t=max(0.,min(1.,((f.x-a[0])*dx+(f.z-a[2])*dz)/length2)) if length2 else 1.
            x,z=a[0]+t*dx,a[2]+t*dz
            if (x-f.x)**2+(z-f.z)**2>f.radius*f.radius:continue
            p=[x,a[1]+t*(b[1]-a[1]),z]
            if fire_reaches(f,p) and fire_exposed(world,f,p,solids):
                if row['hp']<=FIRE_DAMAGE:row['position']=p
                _burn(world,row,now,False)
                return
        a=b


def _surface_point(source, part):
    """Closest point on a solid piece, including the clipped wall polygons."""
    if 'pieces' in part:
        return min((v for p in part['pieces'] if (v := _surface_point(source,p)) is not None),
                   key=lambda v:math.dist(source,v),default=None)
    b,s = part['bounds']
    point = [min(x+d,max(x,v)) for x,d,v in zip(b,s,source)]
    poly = part.get('poly')
    if not poly:
        return point
    u,v,_ = part['axes']
    x,y = source[u],source[v]
    best,outside = math.inf,False
    for i,(a,c) in enumerate(poly):
        j,k = poly[(i+1)%len(poly)]
        dx,dy = j-a,k-c
        length2 = dx*dx+dy*dy
        if length2 < 1e-14:
            continue
        if (x-a)*dy > (y-c)*dx:
            outside = True
        t = min(1.,max(0.,((x-a)*dx+(y-c)*dy)/length2))
        p,q = a+dx*t,c+dy*t
        d = (p-x)**2+(q-y)**2
        if d < best:
            best,point[u],point[v] = d,p,q
    if not outside:
        point[u],point[v] = x,y
    return point


def _blast_contacts(world, static, source, surface, exposed):
    """Resolve cover against the intact scene before removing any pieces."""
    from free_world import distance_to_box
    candidates = []
    # A hangar or pizzeria has multiple physical meshes but one structure.
    # Avoid counting the direct hit again through its adjacent colliders.
    direct_group = world.world_damage.key({'id':surface[1]}) if surface else None
    if surface and surface[0]=='construction':
        direct_group=world.world_damage.owners.get(':'.join(surface[1].split(':')[:2]))
    def consider(part,contact):
        if surface == (contact.kind,part['id']):
            return  # the original direct hit is revalidated separately
        distance = distance_to_box(source,*part['bounds'])
        if distance < RADIUS:
            candidates.append((distance,part,contact))

    # Undamaged houses use merged collision walls. Enumerate their actual
    # breakable cells, then use the same local solid index as the actor rays.
    for part in world.village.structure.targets(source,RADIUS):
        consider(part,Contact('scenery',part))
    for part in nearby_collision_volume(static,[v-RADIUS for v in source],[2*RADIUS]*3):
        kind = part.get('kind')
        if kind == 'tree':
            consider(part,Contact('scenery',part))
        elif kind == 'street-furniture':
            consider(part,Contact('street',part))
        elif (key:=world.world_damage.key(part)):
            if key!=direct_group:consider(part,Contact('prop',part,key))
        elif kind == 'construction-part' and not part.get('constructionTile'):
            consider(part,Contact('construction',part))
        elif kind in ('hospital-part','service-station') or part.get('hospitalDamage'):
            service = world.traffic.service if kind=='service-station' else world.medical
            consider(part,Contact('service',part,service))
        elif part['id'] in world.blocks:
            consider(part,Contact('block',world.blocks[part['id']]))

    # Cap exact geometry checks and writes even on a dense hospital floor.
    # Player-built models have their own placement/transaction per impact.
    hits,seen,blocks = [],set(),0
    candidates.sort(key=lambda c:c[0])
    for _,part,contact in candidates[:48]:
        ident=contact.detail if contact.kind=='prop' else part['id']
        if ident in seen or (contact.kind=='block' and blocks>=4):
            continue
        dest = _surface_point(source,part)
        result = exposed(dest) if dest is not None else None
        if result:
            seen.add(ident)
            blocks += contact.kind=='block'
            hits.append((contact,dest,*result))
            if len(hits)>=24:
                break
    return hits


def _damage_surroundings(world, player, owner, source, hits, now):
    # Use the normal breakage, persistence and repair paths. Group large
    # sets of cells so each hit does not reopen SQLite and rebuild a facade.
    broken,services,trees,street = [],[],[],[]
    props=set()
    walls = {4:[],2:[],1:[]}
    for contact,dest,amount,direction,distance in hits:
        part = contact.entity
        if contact.kind=='service':
            if world.service_damage.hit_part(contact.detail,part,amount,now,dest,direction,
                                             persist=False,clear_marks=False):
                services.append((contact.detail,part))
                if not part['hp']:broken.append(part['id'])
        elif contact.kind=='scenery' and part['kind']=='building-part':
            walls[4 if amount>=75 else 2 if amount>=35 else 1].append(part)
        elif contact.kind=='scenery':
            yaw = math.atan2(-direction[0],-direction[2])
            world.village.damage_tree(part,amount,yaw,persist=False)
            trees.append(part)
            if not part['hp']:broken.append(part['id'])
        elif contact.kind=='prop':
            world.world_damage.hit(part,amount,'launcher',now,pending=props,point=dest)
        elif contact.kind=='street':
            if world.damage_street_furniture(part['id'],amount,persist=False,point=dest):
                street.append(part)
        else:
            shot = {'origin':source,'direction':direction,'distance':distance,'impact':True}
            world._apply_contact(player,owner,'launcher',shot,contact,now,amount)
    if services:world.service_damage.save_many(services)
    if street:world.persist_street_damage(street)
    if props:world.world_damage.save(props)
    if trees:world.village.persist_tree_damage(trees)
    changed = [p for step,parts in walls.items() if parts
               for p in world.village.structure.damage_many(parts,step)]
    for building in {p['building'] for p in changed}:
        world.maintenance.damaged(building,now)
    broken.extend(p['id'] for p in changed if not p['hp'])
    if broken:world.clear_impacts(broken)
    if changed or trees:world.revision+=1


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

    hits = _blast_contacts(world,static,source,surface,exposed)
    for kind, actors in (('npc',world.village.npcs), ('player',world.players.values())):
        for actor in actors:
            if actor['hp'] <= 0 or actor.get('vehicle') or actor.get('medicalInCar') or now < actor.get('shield',0.):
                continue
            result = exposed(_actor_center(actor,.7 if actor.get('stance')=='crouch' else 1.))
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
                world.traffic.blast_car(vehicle,point,ray,result[0],1.-result[2]/RADIUS,now)
            else:
                world.service_damage.hit_vehicle(vehicle,result[0],now,list(point))
    hospital=[c.entity for c,*_ in hits if c.kind=='service' and c.detail is world.medical]
    direct=False
    if surface:
        # A door or a moved block can change during flight. Never corrupt
        # stale geometry or transfer damage to a newly exposed object.
        shot, contact = world._trace_shot(player,'launcher',list(origin),list(ray))
        if (contact.kind == surface[0] and contact.entity['id'] == surface[1] and
                abs(shot['distance']-math.dist(origin,point)) <= .02):
            direct=True
            if contact.kind not in ('partition','hospitalShell'):
                world._apply_contact(player,owner,'launcher',shot,contact,now)
            if contact.kind=='service' and contact.detail is world.medical:
                hospital.append(contact.entity)
    _damage_surroundings(world,player,owner,source,hits,now)
    if hospital:world.prune_hospital_collision_index([p for p in hospital if p['hp']<=0])
    world.blast_ground(point)
    return direct
