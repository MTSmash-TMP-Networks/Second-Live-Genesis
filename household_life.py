"""Saved families, housing demand and active civilian neighbours.

The household calendar advances only on occupied, fixed world steps. Children
are members of a household, never scaled-down armed or damageable adults.
Movement, seating, conversations and navigation use the normal village actors.
"""
from contextlib import closing
import json
import math
import sqlite3

from house_routines import HOUSEHOLDS


# Active seconds, independent of wall time, sleep votes and the request rate.
FIRST_BIRTH = 360.
GROW_UP = 1800.
SIBLING_INTERVAL = 960.
ARRIVAL_INTERVAL = 300.
GENERATION_INTERVAL = 7200.
MAX_NEIGHBOURS = 10
# Members of the original shared homes retain their slots, rigs and jobs.
FOUNDERS = (
    ('Brandt', ((-100, 'Jonas'), (-108, 'Nora'))),
    ('Keller', ((-101, 'Elias'), (-105, 'Lena'))),
    ('Yilmaz', ((-102, 'Emir'), (-104, 'Selin'))),
    ('Becker', ((-103, 'Felix'),)),
)
NAMES = (('Mika', 'Theo', 'Nils', 'Luca', 'Amir', 'Julius', 'Tim', 'Ben', 'Oskar', 'Levi'),
         ('Sofia', 'Eva', 'Zoe', 'Hanna', 'Pia', 'Greta', 'Lea', 'Alma', 'Marie', 'Lina'))
SURNAMES = ('Peters', 'Fischer', 'Berg', 'Sommer', 'Hansen', 'Jung', 'Costa',
            'Santos', 'Schmidt', 'Koch', 'Neumann', 'Weber', 'Reuter')
MODELS = ((1, 2, 3, 4), (13, 18))


class HouseholdLife:
    def __init__(self, world):
        self.world = world
        self.life = world.village.life
        self.actors = {}
        self.next_check = 0.
        with closing(sqlite3.connect(world.path)) as db, db:
            db.execute('CREATE TABLE IF NOT EXISTS town_households (id INTEGER PRIMARY KEY, state TEXT NOT NULL)')
            row = db.execute('SELECT state FROM town_households WHERE id=1').fetchone()
        self.state = json.loads(row[0]) if row else dict(
            seconds=0., serial=0, births=0, moves=0, nextArrival=ARRIVAL_INTERVAL, families={}, lastEvent='')
        self.families = self.state['families']
        self.saved_at = self.state['seconds']
        self.retry_save = False
        for index,(surname,owners) in enumerate(FOUNDERS):
            home = HOUSEHOLDS[owners[0][0]][0]
            adults = [dict(slot=s,name=n) for s,n in owners if s in self.life.actors]
            if adults:
                self.families.setdefault(home,dict(name=surname,adults=adults,children=[],
                                                   due=FIRST_BIRTH+index*190.))
            for person in adults:
                self.life.actors[person['slot']]['nickname'] = person['name']+' '+surname
        self.publish()

    def flush(self, *, background=False):
        if self.saved_at == self.state['seconds']:return
        # A concurrent writer must not stall a vehicle tick. Retry the
        # complete, idempotent family ledger on the next planning pass.
        try:
            with closing(sqlite3.connect(self.world.path,timeout=0. if background else 5.)) as db,db:
                db.execute('INSERT OR REPLACE INTO town_households VALUES(1,?)',
                           (json.dumps(self.state,ensure_ascii=False,separators=(',',':')),))
            self.saved_at = self.state['seconds']
            self.retry_save = False
        except sqlite3.OperationalError as exc:
            if not background or (getattr(exc,'sqlite_errorcode',0)&255) not in (sqlite3.SQLITE_BUSY,sqlite3.SQLITE_LOCKED):
                raise
            self.retry_save = True

    def home(self, slot):
        return self.homes.get(slot)

    def partner(self, slot):
        return self.partners.get(slot)

    def occupancy(self, key):
        family = self.families.get(key)
        return len(family['adults'])+len(family['children']) if family else 0

    def needs_home(self):
        return self.demand > 0

    def capacity(self, key):
        remodel = getattr(self.world,'renovations',None)
        return 3 + (remodel.extra_capacity(key) if remodel else 0)

    def ready_homes(self):
        return [key for key,project in self.world.growth.projects.items()
                if project['phase']=='done' and self.life.usable(key)]

    def publish(self):
        # Replace the summary atomically. No family objects or live actor
        # references are shared with an in-flight network snapshot.
        self.homes = {}
        self.partners = {}
        families = []
        children = waiting = 0
        age = self.state['seconds']
        for key,f in self.families.items():
            stages = []
            kids = []
            for child in f['children']:
                elapsed = age-child['born']
                if elapsed>=GROW_UP:
                    waiting += 1
                else:
                    children += 1
                    kids.append(child['name'])
                    stages.append('Baby' if elapsed<GROW_UP/6 else 'Kind' if elapsed<GROW_UP*2/3 else 'Jugendlich')
            if len(f['adults'])==2:
                a,b = (p['slot'] for p in f['adults'])
                self.partners[a],self.partners[b] = b,a
            members = []
            for person in (*f['adults'],*f['children']):
                self.homes[person['slot']] = key
                members.append(person['name']+' '+f['name'])
            families.append(dict(home=key,name=f['name'],members=members,children=kids,stages=stages,
                                 capacity=self.capacity(key)))
        usable = self.ready_homes()
        starting = sum(self.life.usable(HOUSEHOLDS[pair[0][0]][0]) for _,pair in FOUNDERS)
        vacant = sum(key not in self.families for key in usable)
        self.demand = max(0,waiting+int(age>=self.state['nextArrival'])-vacant)
        self.public = dict(families=families,households=len(families),residents=len(self.homes),
                           adults=len(self.homes)-children,children=children,active=len(self.life.actors),
                           homes=len(usable)+starting,demand=self.demand,births=self.state['births'],
                           successions=self.state.get('successions',0),moves=self.state['moves'],
                           lastEvent=self.state['lastEvent'])

    def newcomer(self, adult, *, family=None):
        self.state['serial'] += 1
        i = self.state['serial']
        style = 1-family['adults'][0]['style'] if family and adult else i%2
        names = NAMES[style]
        start = (i*3+i//2)%len(names)
        used = {p['name'] for p in family['adults']+family['children']} if family else set()
        name = next(n for n in names[start:]+names[:start] if n not in used)
        return dict(slot=-10000-i,name=name,style=style,
                    born=self.state['seconds']-(GROW_UP if adult else 0.))

    def nearest(self, position):
        x,_,z = position
        return min(((p['position'][0]-x)**2+(p['position'][2]-z)**2
                    for p in self.world.players.values() if p.get('position')),default=math.inf)

    def can_suspend(self, npc):
        if npc['hp'] != 100 or npc not in self.world.village.npcs or npc.get('vehicleDownAt') is not None:
            return False
        if any(npc.get(k) for k in ('seat','homeRoutine','socialPartner','target','medicalState','weapon',
                                    'gunfire','driverCar','driverEjection','repairJob','vehicleEvadeGoal',
                                    'maintenanceRole','eventRole','patrolOfficer','stationOfficer','busGuest')):
            return False
        return min(self.nearest(npc['position']),self.nearest(npc['home']))>=150**2

    def hand_on(self,key,f,t):
        """Parents move away together once their grown family needs the house.
        No founding residents, occupied seats or live interactions are removed.
        Other siblings keep their place in the queue for new construction.
        """
        if (len(f['adults'])!=2 or not f['children'] or 'since' not in f or
                t-f['since']<GENERATION_INTERVAL or any(t-c['born']<GROW_UP for c in f['children'])):
            return False
        site = getattr(getattr(self.world,'renovations',None),'active',None)
        if site and site['home']==key:return False
        if self.nearest(self.world.village.structure.rows[key]['bounds'][0])<160**2:return False
        parents = [p['slot'] for p in f['adults']]
        # A younger sibling may still be waiting here after the previous
        # handover. Only a child of the departing couple can inherit.
        heir = next((c for c in f['children'] if c['parents']==parents),None)
        if not heir:return False
        if any(s in HOUSEHOLDS or s in self.actors and not self.can_suspend(self.actors[s]) for s in parents):
            return False
        for slot in parents:
            if slot in self.actors:self.life.suspend(self.actors.pop(slot))
        f['children'].remove(heir)
        f.update(adults=[heir],since=t,join=t+120.,due=t+660.)
        self.state['successions'] = self.state.get('successions',0)+1
        self.state['lastEvent'] = heir['name']+' '+f['name']+' übernimmt das Elternhaus. Die Eltern ziehen fort.'
        return True

    def advance(self):
        state = self.state
        t = state['seconds']
        vacant = [key for key in self.ready_homes() if key not in self.families]
        # An adult child has first refusal on a finished plot. The child
        # retains identity and ancestry across moves. With no available home
        # they stay registered at their parents' address and drive demand.
        waiting = [(c['born'],c['slot'],f,c) for f in self.families.values()
                   for c in f['children'] if t-c['born']>=GROW_UP]
        if vacant and (waiting or t>=state['nextArrival']):
            if waiting:
                _,_,source,person = min(waiting)
                source['children'].remove(person)
                name = source['name']
            else:
                person = self.newcomer(True)
                name = SURNAMES[state['moves']%len(SURNAMES)]
                state['nextArrival'] = t+ARRIVAL_INTERVAL
            self.families[vacant[0]] = dict(name=name,adults=[person],children=[],since=t,join=t+120.,due=t+660.)
            state['moves'] += 1
            state['lastEvent'] = person['name']+' '+name+' ist in ein eigenes Haus gezogen.'
            return True

        # Allow at most one event per planning pass. A ruined or burning
        # property keeps its occupants' claim until the crew restores it.
        for key,f in self.families.items():
            if not self.life.usable(key):continue
            adults = f['adults']
            if not vacant and self.hand_on(key,f,t):return True
            if 'join' in f and t>=f['join']:
                person = self.newcomer(True,family=f)
                adults.append(person)
                del f['join']
                state['lastEvent'] = person['name']+' und '+adults[0]['name']+' wohnen jetzt zusammen.'
                return True
            if len(adults)!=2 or t<f['due'] or self.occupancy(key)>=self.capacity(key):continue
            if any(n is not None and (n['hp']<=0 or n.get('medicalState'))
                   for n in (self.life.actors.get(a['slot']) for a in adults)):continue
            baby = self.newcomer(False,family=f)
            baby['parents'] = [p['slot'] for p in adults]
            f['children'].append(baby)
            f['due'] = t+SIBLING_INTERVAL
            state['births'] += 1
            state['lastEvent'] = 'Familie '+f['name']+' hat Nachwuchs. Willkommen, '+baby['name']+'!'
            return True
        return False

    def tick(self, now, dt):
        if not self.world.players or dt<=0:return
        self.state['seconds'] += dt
        if self.state['seconds']+1e-8<self.next_check:return
        self.next_check = self.state['seconds']+5.
        changed = self.advance()
        self.activate()
        self.publish()
        if changed or self.retry_save or self.state['seconds']-self.saved_at>=60.:
            self.flush(background=True)

    def activate(self):
        # Only one arrival per pass, at its own front door. Cold households
        # keep ageing even when their district has no players or is full.
        w = self.world
        candidates = []
        for key,f in self.families.items():
            if not self.life.usable(key):continue
            home = w.village.structure.rows[key]
            for i,adult in enumerate(f['adults']):
                slot = adult['slot']
                if slot in HOUSEHOLDS or slot in self.actors:continue
                distance = self.nearest(home['bounds'][0])
                if distance<self.life.VISIBLE_RADIUS**2:
                    candidates.append((distance,slot,home,i,adult,f['name']))
        if not candidates:return
        if len(self.actors)>=MAX_NEIGHBOURS:
            for slot,npc in self.actors.items():
                if not self.can_suspend(npc):continue
                self.life.suspend(npc)
                del self.actors[slot]
                break
            else:return
        for _,slot,home,i,person,surname in sorted(candidates):
            door = home['door']
            lane = door['front']+4.5*door['side']
            center = home['bounds'][0][2]+home['bounds'][1][2]*.5
            z = center + (-.84 if i else .84)
            position = [lane,w.village.walk_height(lane,z),z]
            if (w.blocked(position) or self.nearest(position)<2.25 or
                    any(math.dist(position,n['position'])<.8 for n in w.village.npcs)):continue
            models = MODELS[person['style']]
            npc = w.public_life.pedestrian(slot,person['name']+' '+surname,models[abs(slot)%len(models)],
                                           abs(slot)%8,position,home['id'])
            npc.update(visit_building=home['id'])
            if self.life.move_in(npc,home,i):
                self.actors[slot] = npc
                return

    def conversation(self, a, b, fallback, now):
        """The normal proximity, weather, line-of-sight and turn-taking rules
        run in Village.social_step. Only choose the lines for this pair."""
        home = self.home(a['slot'])
        if not home or not self.home(b['slot']):return fallback
        f = self.families[home]
        if self.partner(a['slot'])==b['slot']:
            if f['children'] and int(now//45)%3:
                child = f['children'][int(now//45)%len(f['children'])]
                name = child['name']
                age = self.state['seconds']-child['born']
                if age>=GROW_UP:
                    return name+' sucht noch eine Wohnung.', 'Ich frage gleich beim Bauhof nach.'
                if age<GROW_UP/6:
                    return 'Schläft '+name+' schon?', 'Ja, endlich. Ich übernehme nachher.'
                if age>=GROW_UP*2/3:
                    return 'Hat '+name+' schon einen Praktikumsplatz?', 'Ja, ab Montag im Café.'
                return 'Wer holt '+name+' heute ab?', 'Ich bin früher fertig. Ich mache das.'
            if a.get('dailyPlace','') and a['dailyPlace'].startswith('park-'):
                return 'Gehen wir noch bis zum Hafen?', 'Gern. Wir haben noch Zeit.'
            if self.world.growth.active:
                return 'Hast du die neue Baustelle gesehen?', 'Ja. Bald bekommen wir Nachbarn.'
            if int(now//45)%2:
                return 'Was brauchen wir noch zum Abendessen?', 'Nur Brot. Ich gehe gleich zum Markt.'
            return 'Trinken wir nachher einen Kaffee?', 'Gern, ich warte am Café auf dich.'
        if self.world.growth.active and int(now//30)%2:
            return 'Wie läuft es mit dem Neubau?', 'Das Team ist heute wieder vor Ort.'
        return fallback
