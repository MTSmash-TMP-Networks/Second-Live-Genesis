"""Small shared aircraft fleet. Clients send axes, never a pose or a time step."""
import math

from free_traffic import nearby_collision_volume, need
from village_structure import prism_overlap

MAX_ALTITUDE = 120.
MAX_LANDING = 22.4  # 24 m walking ceiling minus standing height.
STEP = .05
WRECK_SECONDS = 24.
PILOT_RECOVERY_SECONDS = 1.4


def reset(home, explosion_seq=0, spawn_seq=0):
    return dict(id=home['kind'], kind=home['kind'], position=home['position'][:],
                yaw=home['yaw'], speed=0., climb=0., bank=0., pitch=0., power=0.,
                grounded=True, driverSlot=None, controls=(0., 0., 0.), inputAt=0.,
                condition='normal', explosionSeq=explosion_seq, spawnSeq=spawn_seq)


def approach(current, goal, step):
    return current + max(-step, min(step, goal-current))


def parachute_pose(row):
    chute = row.get('parachute')
    if not chute:
        return None
    return {'age': round(chute['age'], 3), 'turn': round(chute['turn'], 3)}


def glide_controls(row, data, now):
    # Never accept a position, deployment height or elapsed time from a client.
    axes = data.get('glide', [0., 0.])
    need(isinstance(axes, list) and len(axes) == 2 and
         all(type(v) in (float, int) and -1 <= v <= 1 for v in axes), 'Ungültige Schirmsteuerung', 400)
    row['parachute'].update(controls=tuple(axes), inputAt=now)


def roof_clearance(world, x, y, z, nx, nz, dt):
    """Steer towards the nearest edge before crossing a non-walkable roof."""
    # The city blocks are in the same broad phase as the rest of the scenery.
    # A player gliding into a tower face still goes through normal wall checks.
    b, s = [nx-.3,y-12.,nz-.3], [.6,12.01,.6]
    for part in nearby_collision_volume(world.collision_solids(),b,s):
        if part.get('kind') not in ('harbor','power'):
            continue
        if part.get('kind')=='power' and part.get('roundTower'):
            # A chute beside the narrowing tower can meet a lower ledge.
            # Push radially off its actual profile, never a square corner.
            for ring in reversed(part['pieces']):
                base,size = ring['bounds']
                top = base[1]+size[1]
                if MAX_LANDING < top <= y+.01 and prism_overlap(b,s,ring):
                    dx,dz = x-base[0]-size[0]/2,z-base[2]-size[2]/2
                    if not dx and not dz:dx=1.
                    step = 4*dt/math.hypot(dx,dz)
                    return x+dx*step, z+dz*step, min(y,top+.1)
            continue
        (a,h,c),(w,height,d) = part['bounds']
        top = h+height
        if not (MAX_LANDING < top <= y+.01 and y-12. < top and
                a-.3 < nx < a+w+.3 and c-.3 < nz < c+d+.3):
            continue
        _,dx,dz = min((x-a,-1,0),(a+w-x,1,0),(z-c,0,-1),(c+d-z,0,1))
        # A low jump directly over a roof may need a moment of extra lift.
        return x+dx*4*dt, z+dz*4*dt, min(y,top+.1)
    return nx, nz, 0.


def descend(world, row, now):
    chute = row['parachute']
    if chute['life'] != row['life']:
        row.pop('parachute', None)
        return
    elapsed = min(.25, max(0., now-chute['tickAt']))
    chute['tickAt'] = now
    thrust, turn = chute['controls'] if now-chute['inputAt'] < .55 else (0., 0.)
    while elapsed > 1e-8:
        dt = min(.025, elapsed)
        elapsed -= dt
        chute['age'] += dt
        opened = min(1., chute['age']/.6)
        chute['turn'] = approach(chute['turn'], turn, dt*3.)
        row['yaw'] = math.remainder(row['yaw']-chute['turn']*dt*1.65*opened, math.tau)
        chute['speed'] = approach(chute['speed'], 2.8+2.5*thrust, dt*7.)
        # A brief drop loads the lines, then the inflated wing brakes the fall.
        chute['sink'] = approach(chute['sink'], 5.2-(2.5-.55*thrust)*opened, dt*9.81)
        x, y, z = row['position']
        d = chute['speed']*dt
        nx, nz = x-math.sin(row['yaw'])*d, z-math.cos(row['yaw'])*d
        clearance = 0.
        if y > MAX_LANDING and nz > 125:
            nx,nz,clearance = roof_clearance(world,x,y,z,nx,nz,dt)
        if world.blocked([nx,y,nz], airborne=True):
            nx, nz = x, z
        floor = world.swim_floor(nx, nz)
        ny = max(floor, y-chute['sink']*dt)
        if clearance:
            ny = max(ny,clearance)
        landed = ny <= floor
        if world.blocked([nx,ny,nz], airborne=True):
            # Stop on the first supporting roof, paving or terrain contact.
            # Keep the last clear side of the sweep, including on thin roofs.
            low, high = ny, y
            for _ in range(7):
                mid = (low+high)*.5
                if world.blocked([nx,mid,nz], airborne=True):
                    low = mid
                else:
                    high = mid
            ny, landed = high, high <= MAX_LANDING
        row.update(position=[nx,ny,nz], move_at=now)
        if landed:
            row.pop('parachute')
            row['vehicleNotice'] = 'Sicher gelandet'
            return


def flight_controls(row, plane, data, now):
    seq = data.get('driveSeq')
    if (plane['condition'] != 'normal' or type(seq) is not int or not 0 <= seq <= 9007199254740991 or seq <= row.get('driveSeq', -1)
            or data.get('vehicleId') != plane['id'] or row['slot'] != plane['driverSlot']):
        return False
    axes = data.get('drive')
    need(isinstance(axes, list) and len(axes) == 2, 'Ungültige Flugsteuerung', 400)
    values = (*axes, data.get('lift', 0))
    need(all(type(v) in (float, int) and -1 <= v <= 1 for v in values), 'Ungültige Flugsteuerung', 400)
    plane.update(inputAt=now, controls=values)
    row['driveSeq'] = seq
    return True


def body_contact(craft, p, height):
    x, y, z = craft['position']
    if y > p[1]+height or y+2.35 < p[1] or abs(p[0]-x)>8 or abs(p[2]-z)>8:
        return False
    cs, sn = math.cos(craft['yaw']), math.sin(craft['yaw'])
    side = abs((p[0]-x)*cs - (p[2]-z)*sn)
    along = (p[0]-x)*sn + (p[2]-z)*cs
    if craft['kind'] == 'plane':
        return side < .94 and abs(along) < 3.65
    return (side < 1.22 and abs(along) < 2.7 or
            side < .49 and 2.7 <= along < 7.8 and p[1]+height > y+1.38)


class Airfield:
    def __init__(self, frontier):
        self.home = {c['kind']: c for c in frontier['sites'].get('airport', {}).get('aircraft', [])}
        self.fleet = {key: reset(c) for key, c in self.home.items()}
        self.pilots = {}
        self.east = frontier['east']
        self.now = 0.

    def blocks(self, p, height):
        return any(body_contact(c,p,height) for c in self.fleet.values())

    def vehicle_contact(self, p, yaw, vehicle):
        from free_traffic import intersects
        for c in self.fleet.values():
            x,y,z = c['position']
            if abs(p[0]-x)>13 or abs(p[2]-z)>13 or abs(p[1]-y)>5:continue
            for d in (-1.6,0.,1.6):
                b=[x-.8+d*math.sin(c['yaw']),y,z-.8+d*math.cos(c['yaw'])]
                if intersects(p,yaw,(b,[1.6,2.,1.6]),vehicle):return True
        return False

    def snapshot(self):
        rows = []
        for c in self.fleet.values():
            row = {k:v for k,v in c.items() if k not in
                   ('controls','inputAt','tickAt','explodedAt','retryAt','abandonedAt')}
            row['position'] = c['position'][:]
            if c['condition'] == 'exploded':
                row['explosionPosition'] = c['explosionPosition'][:]
                row['explosionAge'] = max(0., self.now-c['explodedAt'])
            rows.append(row)
        return rows

    def has_pending(self):
        return any(c['condition'] != 'normal' for c in self.fleet.values())

    def board(self, world, row, kind, now):
        c = self.fleet[kind]
        need(c['condition'] == 'normal' and c['driverSlot'] is None and c['grounded'] and abs(c['speed']) < .2, 'Fluggerät belegt oder nicht einsatzbereit')
        need(math.dist(row['position'], c['position']) <= 3.8, 'Bitte zur Kabine gehen')
        # A nearby wall or a fenced-off landing must not allow boarding through it.
        p = row['position']
        for k in range(1, 8):
            b = [v+(w-v)*k/8 for v, w in zip(p, c['position'])]
            b[1] += 1
            if any(prism_overlap(b, [.05]*3, o)
                   for o in nearby_collision_volume(world.collision_solids(), b, [.05]*3)):
                need(False, 'Zugang zur Kabine blockiert')
        self.pilots[kind] = row
        c.update(driverSlot=row['slot'], inputAt=now, controls=(0.,0.,0.), tickAt=now)
        row.update(vehicle=kind, vehicleRole='pilot', position=c['position'][:], yaw=c['yaw'],
                   weapon=None, stance='walk', move_at=now)
        return 'Flugzeug bereit' if kind == 'plane' else 'Helikopter bereit'

    def release(self, row, now=None):
        key = row.get('vehicle')
        if self.pilots.get(key) is not row:
            return
        del self.pilots[key]
        c = self.fleet[key]
        if now is None:
            now = c.get('tickAt', self.now)
        c.update(controls=(0.,0.,0.), driverSlot=None, tickAt=now)
        # Losing the pilot must never move the aircraft to its home pad.
        # A rolling ground vehicle stops; a flying one keeps its momentum.
        if c['condition'] == 'normal':
            if not c['grounded']:
                c.update(condition='uncontrolled', abandonedAt=now)
            else:
                c.update(speed=0., climb=0., power=0.)
        row.update(vehicle=None)
        row.pop('vehicleRole', None)

    def exit(self, world, row, now):
        c = self.fleet[row['vehicle']]
        x, y, z = c['position']
        need(c['condition'] == 'normal', 'Fluggerät zerstört – Bergung läuft')
        if not c['grounded']:
            # Detach at the jump height; the aircraft continues independently.
            self.release(row, now)
            for side in (2., -2., 0.):
                p = [x+side*math.cos(c['yaw']), y, z-side*math.sin(c['yaw'])]
                if not world.blocked(p, airborne=True):
                    break
            row.pop('_walk_budget', None)
            row.pop('jumpTime', None)
            row.update(position=p, move_at=now, yaw=c['yaw'], weapon=None, stance='walk',
                       parachute=dict(tickAt=now, age=0., life=row['life'], turn=0.,
                                      speed=min(8., max(0., c['speed'])), sink=max(0., -c['climb']),
                                      inputAt=now, controls=(0.,0.)))
            return 'Fallschirm geöffnet'
        need(abs(c['speed']) < .5, 'Erst anhalten')
        for offset in (2., -2., 2.8, -2.8):
            a, b = x + offset*math.cos(c['yaw']), z - offset*math.sin(c['yaw'])
            p = [a, world.terrain.height(a,b), b]
            if (abs(p[1]-y) > .5 or world.terrain.water(a,b) or world.blocked(p) or
                    any(math.dist(p,r['position']) < .7 for r in world.players.values() if r is not row)):
                continue
            self.release(row, now)
            row.update(position=p, move_at=now)
            return 'Ausgestiegen'
        need(False, 'Kein freier Platz zum Aussteigen')

    def explode(self, c, now):
        if c['condition'] == 'exploded':
            return
        c.update(condition='exploded', explodedAt=now, explosionPosition=c['position'][:],
                 explosionSeq=c['explosionSeq']+1, speed=0., power=0.,
                 climb=0. if c['grounded'] else min(0., c['climb']),
                 bank=.58 if c['kind'] == 'plane' else -.83, pitch=-.16,
                 controls=(0.,0.,0.))

    def recover_pilot(self, world, row, now):
        # Like a destroyed car, advance life once and discard stale movement.
        self.release(row, now)
        row.update(hp=100, life=row['life']+1, position=world.vehicle_explosion_spawn(),
                   yaw=0., move_at=now, shield=now+3, seat=None, seat_return=None,
                   weapon=None, stance='walk', hitSeq=0, hitAt=None, hitZone=None,
                   wounds=[], vehicleNotice='Fluggerät abgestürzt')
        for transient in ('_impact','_push','_pushPending','jumpTime','_walk_budget','_fireUntil','parachute'):
            row.pop(transient, None)

    def settle_wreck(self, world, c, dt):
        # A collision above terrain leaves a falling wreck, not a hovering
        # object. The small vertical body sweep also stops on a roof.
        if c['grounded']:
            return
        x,y,z = c['position']
        floor = world.terrain.height(x,z)
        water = world.terrain.water(x,z)
        if water:floor = max(floor, water)
        climb = max(-20., c['climb']-9.81*dt)
        ny = min(y, max(floor, y+climb*dt))
        b, size = [x-.75,ny,z-.75], [1.5,max(.01,y-ny+.01),1.5]
        for o in nearby_collision_volume(world.collision_solids(),b,size):
            top=o['bounds'][0][1]+o['bounds'][1][1]
            if ny<=top<=y+.01 and prism_overlap(b,size,o):
                ny=max(ny,min(y,top));floor=max(floor,top)
        c.update(position=[x,ny,z], grounded=ny<=floor+.01, climb=climb)
        if c['grounded']:c['climb']=0.

    def pad_clear(self, world, kind):
        home=self.home[kind]
        p=home['position']
        if any(math.dist(p,row['position'])<4. for row in world.players.values()):
            return False
        if world.traffic.walk_blocked(p,2.35):
            return False
        if any(body_contact(other,p,2.35) for key,other in self.fleet.items() if key!=kind):
            return False
        b,size=[p[0]-.9,p[1]+.05,p[2]-1.5],[1.8,2.2,3.]
        return not any(prism_overlap(b,size,o) for o in nearby_collision_volume(world.collision_solids(),b,size))

    def tick(self, world, now):
        self.now = now
        for row in world.players.values():
            if row.get('parachute'):
                descend(world, row, now)
        for kind, c in self.fleet.items():
            row = self.pilots.get(kind)
            if row is None and c['condition'] == 'normal':
                continue
            elapsed = min(.25, max(0., now-c.get('tickAt',now)))
            c['tickAt'] = now
            while elapsed > 1e-8:
                dt = min(STEP, elapsed)
                elapsed -= dt
                if c['condition'] == 'exploded':
                    self.settle_wreck(world,c,dt)
                elif not self.advance(world,c,dt,now):
                    self.explode(c,now)
            if row is not None:
                row.update(position=c['position'][:], yaw=c['yaw'], move_at=now)
                if c['condition']=='exploded' and now-c['explodedAt']>=PILOT_RECOVERY_SECONDS:
                    self.recover_pilot(world,row,now)
            if (c['condition']=='exploded' and c['grounded'] and kind not in self.pilots and
                    now-c['explodedAt']>=WRECK_SECONDS and now>=c.get('retryAt',0.)):
                c['retryAt']=now+1.
                if self.pad_clear(world,kind):
                    # Monotonic sequences let all renderers distinguish a
                    # new explosion from a late snapshot and a pad respawn.
                    self.fleet[kind]=reset(self.home[kind],c['explosionSeq'],c['spawnSeq']+1)

    def advance(self, world, c, dt, now):
        thrust, turn, lift = c['controls'] if now-c['inputAt'] < .55 else (0.,0.,0.)
        x, y, z = c['position']
        plane, ground = c['kind'] == 'plane', c['grounded']
        abandoned = c['condition'] == 'uncontrolled'
        if abandoned:
            # Arcade motion: a plane retains forward momentum and loses lift;
            # an unpowered helicopter drops faster and gradually slows.
            speed = approach(c['speed'], 4. if plane else 0., dt*(1.9 if plane else 2.5))
            vertical = max(-15. if plane else -20., c['climb']-dt*(3.2 if plane else 7.8))
            rate = .36 if plane else -.52
        elif plane:
            # 11 m/s rotation speed. In flight, throttle changes the trimmed
            # speed. Holding the brake bleeds lift and then brakes the wheels.
            speed = approach(c['speed'], 23. if thrust > 0 else 0. if thrust < 0 or ground else 14.,
                             dt*(7*thrust if thrust > 0 else 10 if thrust < 0 else 2.4))
            vertical = lift*4.5 if speed >= 11 else min(0., lift*4.5, (speed-9)*.48)
            rate = turn*min(1.15, .55+speed*.27) if ground else turn*1.14
        else:
            speed = approach(c['speed'], thrust*(17 if thrust > 0 else 7) if not ground else 0., dt*8)
            vertical, rate = lift*5.8, turn*1.55
        climb = approach(c['climb'], vertical, dt*9.)
        yaw = math.remainder(c['yaw']-rate*dt, math.tau)
        nx, nz = x-speed*dt*math.sin(yaw), z-speed*dt*math.cos(yaw)
        ny = min(MAX_ALTITUDE, y+climb*dt)
        if not (-144 <= nx <= self.east-6 and -144 <= nz <= world.terrain.doc.get('south',150.)-6):
            # At the ice boundary allow turning back without leaving the map.
            nx, nz, speed = x, z, 0.
        floor = world.terrain.height(nx, nz)
        water = world.terrain.water(nx,nz)
        if water and ny < water+.05:
            c.update(position=[nx,water,nz], yaw=yaw, grounded=True)
            return False
        on_ground = ny <= floor+.001
        if on_ground:
            if abandoned or floor-ny > .42 or (not ground and abs(c['bank'])>.30 and climb < -3.2 and abs(speed)>12):
                c.update(position=[nx,floor,nz], yaw=yaw, grounded=True)
                return False
            ny, climb = floor, 0.
            if not plane:speed = 0.
        if ny >= MAX_ALTITUDE:climb = min(climb, 0.)
        # Oriented wing and fuselage samples bound the swept distance even
        # on a delayed tick. Query the existing local collision index only.
        cs, sn = math.cos(yaw), math.sin(yaw)
        samples = ((0,0,.2),(0,-2.4,.4),(0,2.4,.5),(-2.2,0,1.9),(2.2,0,1.9),
                   (-4.55,0,1.9),(4.55,0,1.9)) if plane else ((0,0,.15),(0,-1.7,.5),(0,1.7,.5),(0,4.1,1.5),(0,6.8,1.5))
        obstacles = world.collision_solids()
        for u, v, h in samples:
            px, pz = nx+u*cs+v*sn, nz-u*sn+v*cs
            b, s = [px-.78, ny+h, pz-.78], [1.56, .38 if h>1 else 2., 1.56]
            if ((ny < 32 and world.terrain.height(px,pz) > ny+h) or
                    any(prism_overlap(b,s,o) for o in nearby_collision_volume(obstacles,b,s)) or
                    any(body_contact(o,[px,ny+h,pz],s[1]) for o in self.fleet.values() if o is not c) or
                    (ny < 32 and world.traffic.walk_blocked([px,ny+h,pz],s[1]))):
                if abandoned or not ground or abs(speed)>5:return False
                c.update(speed=0., climb=0.)
                return True
        c.update(position=[nx,ny,nz], yaw=yaw, grounded=on_ground, speed=speed, climb=climb,
                 power=approach(c['power'],0. if abandoned else (.4+abs(speed)/40 if plane else 1.),dt*1.5),
                 bank=approach(c['bank'], (.65 if plane else -.72) if abandoned else (0. if on_ground else -rate*(.42 if plane else .16)),dt*1.25),
                 pitch=approach(c['pitch'], max(-.65,climb*.045) if abandoned else (0. if on_ground else climb*.041 if plane else -speed*.012),dt*.75))
        return True
