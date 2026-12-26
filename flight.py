"""Small shared aircraft fleet. Clients send axes, never a pose or a time step."""
import math

from free_traffic import nearby_collision_volume, need
from village_structure import prism_overlap

MAX_ALTITUDE = 46.
STEP = .05


def reset(home):
    return dict(id=home['kind'], kind=home['kind'], position=home['position'][:],
                yaw=home['yaw'], speed=0., climb=0., bank=0., pitch=0., power=0.,
                grounded=True, driverSlot=None, controls=(0., 0., 0.), inputAt=0.)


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
        if world.blocked([nx,y,nz], airborne=True):
            nx, nz = x, z
        floor = world.terrain.height(nx, nz)
        water = world.terrain.water(nx, nz)
        if water > 0:
            floor = max(floor, water-.62)
        ny = max(floor, y-chute['sink']*dt)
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
            ny, landed = high, True
        row.update(position=[nx,ny,nz], move_at=now)
        if landed:
            row.pop('parachute')
            row['vehicleNotice'] = 'Sicher gelandet'
            return


def flight_controls(row, plane, data, now):
    seq = data.get('driveSeq')
    if (type(seq) is not int or not 0 <= seq <= 9007199254740991 or seq <= row.get('driveSeq', -1)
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
        return [{**{k: v for k,v in c.items() if k not in ('controls','inputAt','tickAt')}, 'position': c['position'][:]}
                for c in self.fleet.values()]

    def board(self, world, row, kind, now):
        c = self.fleet[kind]
        need(c['driverSlot'] is None and c['grounded'] and abs(c['speed']) < .2, 'Fluggerät belegt')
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

    def release(self, row):
        key = row.get('vehicle')
        if self.pilots.get(key) is not row:
            return
        del self.pilots[key]
        c = self.fleet[key]
        if not c['grounded'] or abs(c['speed']) > .5:
            self.fleet[key] = reset(self.home[key])
        else:
            c.update(speed=0., power=0., controls=(0.,0.,0.), driverSlot=None)
        row.update(vehicle=None)
        row.pop('vehicleRole', None)

    def exit(self, world, row, now):
        c = self.fleet[row['vehicle']]
        x, y, z = c['position']
        if not c['grounded']:
            # Release the seat once, using the existing recovery path for
            # unattended aircraft. The pilot stays at the actual jump height.
            self.release(row)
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
            self.release(row)
            row.update(position=p, move_at=now)
            return 'Ausgestiegen'
        need(False, 'Kein freier Platz zum Aussteigen')

    def tick(self, world, now):
        for row in world.players.values():
            if row.get('parachute'):
                descend(world, row, now)
        for kind, row in self.pilots.items():
            c = self.fleet[kind]
            elapsed = min(.25, max(0., now-c['tickAt']))
            c['tickAt'] = now
            while elapsed > 1e-8:
                dt = min(STEP, elapsed)
                elapsed -= dt
                if not self.advance(world, c, dt, now):
                    # Recover the pilot and craft together, without a free walk
                    # update ever being able to teleport to a chosen position.
                    c = self.fleet[kind] = reset(self.home[kind])
                    c.update(driverSlot=row['slot'], tickAt=now)
                    row['vehicleNotice'] = 'Notbergung zum Flugplatz'
                    break
            row.update(position=c['position'][:], yaw=c['yaw'], move_at=now)

    def advance(self, world, c, dt, now):
        thrust, turn, lift = c['controls'] if now-c['inputAt'] < .55 else (0.,0.,0.)
        x, y, z = c['position']
        plane, ground = c['kind'] == 'plane', c['grounded']
        if plane:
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
        if not (-144 <= nx <= self.east-6 and abs(nz) <= 144):
            # At the ice boundary allow turning back without leaving the map.
            nx, nz, speed = x, z, 0.
        floor = world.terrain.height(nx, nz)
        if world.terrain.water(nx,nz) and ny < world.terrain.water(nx,nz)+.05:
            return False
        on_ground = ny <= floor+.001
        if on_ground:
            if floor-ny > .42:
                return False
            ny, climb = floor, 0.
            if not plane:speed = 0.
        if ny >= MAX_ALTITUDE:climb = min(climb, 0.)
        # Oriented wing and fuselage samples bound the swept distance even
        # on a delayed tick. Query the existing local collision index only.
        if ny < 32:
            cs, sn = math.cos(yaw), math.sin(yaw)
            samples = ((0,0,.2),(0,-2.4,.4),(0,2.4,.5),(-2.2,0,1.9),(2.2,0,1.9),
                       (-4.55,0,1.9),(4.55,0,1.9)) if plane else ((0,0,.15),(0,-1.7,.5),(0,1.7,.5),(0,4.1,1.5),(0,6.8,1.5))
            obstacles = world.collision_solids()
            for u, v, h in samples:
                px, pz = nx+u*cs+v*sn, nz-u*sn+v*cs
                b, s = [px-.78, ny+h, pz-.78], [1.56, .38 if h>1 else 2., 1.56]
                if (world.terrain.height(px,pz) > ny+h or
                        any(prism_overlap(b,s,o) for o in nearby_collision_volume(obstacles,b,s)) or
                        any(body_contact(o,[px,ny+h,pz],s[1]) for o in self.fleet.values() if o is not c) or
                        world.traffic.walk_blocked([px,ny+h,pz],s[1])):
                    if not ground or abs(speed)>5:return False
                    c.update(speed=0., climb=0.)
                    return True
        c.update(position=[nx,ny,nz], yaw=yaw, grounded=on_ground, speed=speed, climb=climb,
                 power=approach(c['power'], .4+abs(speed)/40 if plane else 1., dt*1.5),
                 bank=approach(c['bank'], 0. if on_ground else -rate*(.42 if plane else .16), dt*1.25),
                 pitch=approach(c['pitch'], 0. if on_ground else climb*.041 if plane else -speed*.012, dt*.75))
        return True
