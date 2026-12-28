"""One shared beach rally, using the existing guests and pedestrian budget."""
import math

from village import face_pedestrian_goal
from village_maintenance import pedestrian_step


class BeachMatch:
    def __init__(self, public, court):
        self.public = public
        self.x, self.z = court['x'], court['z']
        self.players = []
        self.after = public.world.village.last_tick + 16.
        self.turn = 0

    def spot(self, side, offset=0.):
        x, z = self.x + offset, self.z + side*3.2
        return [x, self.public.world.village.walk_height(x, z), z]

    def depart(self, n, now):
        """Walk out on the same side of the net, then back to the row."""
        n.pop('volleyBall', None)
        if n.get('activity') in ('volleyHit', 'volleyReady', 'volleyMove'):
            n['activity'] = None
        v = n['volley']
        gap = self.public.visitors[n['slot']][2][2]
        x = self.public.shore(gap)-v['lane']
        goal = [x, self.public.world.village.walk_height(x, gap), gap]
        v.update(returning=True, path=self.public.coastal_path(n, goal, v['lane']), end=now+65., stuck=0.)
        v.pop('contact', None)
        n.update(publicRestAfter=now, publicPath=[], publicChoice=None)

    def finish(self, now):
        for n in self.players:
            if n.get('volley'):
                self.depart(n, now)
        self.players = []
        self.after = now+36.

    def interrupt(self, n, now):
        n.pop('volleyBall', None)
        if n['hp'] <= 0:
            n.pop('volley', None)
        if any(other is n for other in self.players):
            self.finish(now)
        elif n.get('volley'):
            # A sprint can last many ticks. Fit the detour once at its end.
            n['volley']['replan'] = True

    def begin(self, guests, now):
        self.after = now+3.
        if len(guests) < 2:
            return
        w = self.public.world
        guests.sort(key=lambda n: (n.get('lastMatch', -math.inf), abs(n['position'][2]-self.z)))
        for side, n in zip((-1, 1), guests):
            goal = self.spot(side)
            if w.blocked(goal) or not w.stand_resident(n, now):
                self.finish(now)
                return
            lane = 1.14 if side < 0 else 2.09
            path = self.public.coastal_path(n, goal, lane)
            n.update(volley=dict(side=side, lane=lane, path=path, goal=goal, stuck=0., end=now+62.),
                     publicPath=[], publicChoice=None, publicCover=False)
            self.players.append(n)
        self.turn = 0
        self.contact = None

    @staticmethod
    def contact_point(n):
        v = n['volley']
        x, y, z = v['goal']
        return [x, y+1.14, z-v['side']*.56]

    def strike(self, now):
        # The receiver has time to sidestep and face the net before contact.
        # Send one immutable arc per hit. No per-frame ball physics on the host.
        hitter = self.players[self.turn % 2]
        receiver = self.players[1-self.turn % 2]
        v = hitter['volley']
        if math.dist(hitter['position'], v['goal']) > .09 or self.turn >= 26:
            self.finish(now)
            return
        start = self.contact
        duration = (1.60, 1.75, 1.65, 1.70)[self.turn % 4]
        other = receiver['volley']
        other.update(goal=self.spot(other['side'], .76*math.sin(1.11*self.turn+.82)),
                     contact=start+duration)
        self.players[0]['volleyBall'] = {
            'start': start, 'from': self.contact_point(hitter), 'to': self.contact_point(receiver),
            'duration': duration, 'rise': 9.81*duration**2/8.
        }
        self.turn += 1
        self.contact += duration

    def update(self, now, hours, observers, showers, evading):
        if not self.players and now < self.after:
            return
        w = self.public.world
        weather = w.village.weather
        playable = (w.village.park_parts['beach-east:volley-net']['hp'] > 0
                    and 8 <= weather.get('temperature', 15.) < 19 and 8 <= hours % 24 < 18.5
                    and showers < .08 and weather.get('storm', 0.) < .1
                    and weather.get('cover', 0.) < .08 and weather.get('wetness', 0.) < .5
                    and any(math.hypot(p['position'][0]-self.x, p['position'][2]-self.z) < 65
                            for p in observers.values()))
        if not self.players:
            self.after = now+2.
            if playable:
                self.begin([n for n in w.village.npcs if n.get('seat') and n['slot'] not in evading
                            and n['avatar'].get('beachOutfit') and self.public.manages(n)
                            and not n.get('publicDrink') and not n.get('socialPartner')
                            and not n.get('injured_legs') and not n.get('target')
                            and n['hp'] > 0 and now >= n.get('_seatUnsafeUntil', 0.)], now)
            return
        for n in self.players:
            if n['hp'] <= 0 or n['slot'] in evading or n.get('target') or n.get('vehicleDownAt') is not None:
                self.interrupt(n, now)
                return
        if not playable or any(now >= n['volley']['end'] for n in self.players):
            self.finish(now)
        elif self.contact is None:
            if all(n['volley'].get('ready') for n in self.players):
                self.contact = now+1.
                self.players[0]['volley']['contact'] = self.contact
                for n in self.players:
                    n['lastMatch'] = now
                    n['volley']['end'] = now+48.
        elif now >= self.contact:
            self.strike(now)

    def step(self, n, now, dt):
        w = self.public.world
        v = n['volley']
        if v.pop('replan', False):
            self.depart(n, now)
        path = v['path']
        while path and math.dist(n['position'], path[0]) < .05:
            path.pop(0)
        if v.get('returning') and (not path or now >= v['end']):
            n.pop('volley')
            return
        goal = path[0] if path else v['goal']
        if math.dist(n['position'], goal) > .05:
            moved = pedestrian_step(w, n, goal, dt, now, w.village.walking_pace(n) if path else 2.6,
                                    avoid_npcs=True, search_budget=0)
            if not path and moved:
                n['activity'] = 'volleyMove'
                n['yaw'] = 0. if v['side'] > 0 else math.pi
            v['stuck'] = 0. if moved else v['stuck']+dt
            if v['stuck'] > 1.5:
                if v.get('returning'):
                    n.pop('volley')
                else:
                    self.finish(now)
            return
        face_pedestrian_goal(n, 0., -v['side'], dt)
        v['ready'] = True
        n['activity'] = 'volleyHit' if abs(now-v.get('contact', -math.inf)) <= .4 else 'volleyReady'
