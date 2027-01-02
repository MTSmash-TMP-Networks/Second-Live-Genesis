"""The existing two builders also enlarge occupied homes between new builds.

Each annex has its own exterior entrance. Local +Z points away from the
shared wall. The same transform drives the server solids and the GLBs.
"""
from contextlib import closing
import sqlite3

from town_growth import (BUILDERS, corridors, dry_plot, footprints, intersects_area,
                         survey_obstacles, trees_in_areas)
from village import face_pedestrian_goal

PHASES = ('base', 'walls', 'roof', 'done')
LABOUR = {'base': 14., 'walls': 28., 'roof': 18.}
REMARKS = {'base': 'Hier kommt das neue Zimmer hin.',
           'walls': 'Ich halte den Fensterrahmen. Schraubst du ihn fest?',
           'roof': 'Noch das Dach abdichten, dann können sie einziehen.'}


def point(row, u, v, y=0.):
    x, z = row['center']
    dx, dz = row['out']
    return [x+dz*u+dx*v, y, z-dx*u+dz*v]


def box(row, u, v, width, depth, y, height):
    x, _, z = point(row, u, v)
    if row['out'][0]:
        width, depth = depth, width
    return [[x-width/2, y, z-depth/2], [width, height, depth]]


def design(home, out, phase):
    (x, _, z), (w, _, d) = home['bounds']
    dx, dz = out
    # Embed the back wall slightly under the eaves. Keep the entrance
    # and the work positions outside the garden of the existing house.
    row = dict(id='annex:'+home['id'], home=home['id'], kind='annex',
               center=[x+w/2+dx*(w/2+1.94), z+d/2+dz*(d/2+1.94)],
               out=list(out), phase=phase)
    row['bounds'] = box(row, 0, 0, 4.9, 4.72, 0., 4.86)
    row['entry'] = point(row, 1, 2.85)
    return row


def parts(row):
    """Match the .90 m door opening and the inward swung green door."""
    def part(name, *dims):
        return dict(id=row['id']+':'+name, kind='annex', hp=100,
                    bounds=box(row,*dims))
    if row['phase'] != 'done':
        yield part('work-'+row['phase'],0,0,4.32,4.32,0.,
                   {'base':2.2,'walls':2.86,'roof':4.86}[row['phase']])
        return
    yield part('back', 0,-2,4.24,.24,0,2.85)
    for sign in (-1,1):
        yield part('side'+str(sign),2*sign,0,.26,4.24,0,2.85)
    yield part('window',-.785,2,2.67,.26,0,2.85)
    yield part('jamb',1.785,2,.67,.26,0,2.85)
    yield part('lintel',1,2,.9,.26,2.1,.75)
    yield part('leaf',.55,1.6,.09,.9,0,2.13)
    yield part('bed',-1.24,-.58,1.01,2.01,0,.93)
    yield part('shelf',.84,-1.7,.94,.33,0,1.92)
    for i,(width,y,h) in enumerate(((4.9,2.53,.61),(3.75,3.14,.86),(2.,4.,.87))):
        yield part('roof'+str(i),0,0,width,4.68,y,h)


class HomeExtensions:
    def __init__(self, world):
        self.world = world
        self.growth = world.growth
        self.rows = {}
        self.active = None
        self.work = self.stalled = self.retry = 0.
        self.delay = 12.
        self.reserved = []
        self.colliders = []
        self.public = []
        self.survey = None
        with closing(sqlite3.connect(world.path)) as db,db:
            db.execute('CREATE TABLE IF NOT EXISTS home_extensions '
                       '(home TEXT PRIMARY KEY, dx INTEGER, dz INTEGER, phase TEXT, work REAL)')
            saved = list(db.execute('SELECT * FROM home_extensions ORDER BY rowid'))
        for key,dx,dz,phase,work in saved:
            home = world.village.structure.rows.get(key)
            if not home or phase not in PHASES or (dx,dz) not in ((1,0),(-1,0),(0,1),(0,-1)):
                continue
            row = design(home,(dx,dz),phase)
            # If a different asset pack moved a wall onto a saved player
            # build, keep the player's parcel intact.
            if any(intersects_area(row['bounds'],self.growth.block_bounds(b)) for b in world.blocks.values()):
                continue
            self.rows[key] = row
            if phase != 'done':
                self.active, self.work = row, work
        self.refresh()
        self.growth.idle_tick = self.tick
        self.growth.idle_step = self.step

    def extra_capacity(self,key):
        return int(self.rows.get(key,{}).get('phase') == 'done' and key not in self.world.building_ruins)

    def save(self, row):
        with closing(sqlite3.connect(self.world.path)) as db,db:
            db.execute('INSERT OR REPLACE INTO home_extensions VALUES(?,?,?,?,?)',
                       (row['home'],*row['out'],row['phase'],self.work))

    def flush(self):
        if self.active:
            self.save(self.active)

    def refresh(self):
        self.public = list(self.rows.values())
        self.reserved = [box(r,0,.48,5.,5.72,0.,5.) for r in self.public]
        self.colliders = [p for r in self.public for p in parts(r)]
        if self.reserved:
            self.growth.mark_clearing(self.reserved)

    def options(self):
        w = self.world
        homes = w.village.structure.rows
        families = getattr(w,'households',None)
        candidates = [k for k,h in homes.items() if h['kind']=='house' and k not in self.rows
                      and k not in w.house_fires and k not in w.building_ruins]
        candidates.sort(key=lambda k: (-(families.occupancy(k) if families else 0),
                                       k not in self.growth.projects,k))
        for key in candidates:
            h = homes[key]
            for out in ((-h['door']['side'],0),(0,1),(0,-1)):
                yield design(h,out,'base')

    def allowed(self,row):
        w = self.world
        home = w.village.structure.rows[row['home']]
        lot = box(row,0,.57,5.,5.45,0.,5.)
        if not dry_plot(w.terrain,[lot]):
            return False
        for other in survey_obstacles(w):
            if other is home['bounds'] or other is home.get('visualBounds'):
                continue
            if intersects_area(lot,other,.08):
                return False
        if any(intersects_area(lot,b,.05) for _,b in corridors(w.terrain)):
            return False
        for key,project in self.growth.projects.items():
            if key!=row['home'] and any(intersects_area(lot,b) for b in footprints(project)):
                return False
        if any(intersects_area(lot,b) for b in self.reserved):
            return False
        if next(trees_in_areas(w.village.rows.values(),[lot],.22,standing=True),None):
            return False
        if self.growth.occupied(lot):
            return False
        return not any(intersects_area(lot,([x-r,0,z-r],[2*r,1,2*r]))
                       for x,z,r,*_ in w.ground_blasts['marks'])

    def tick(self,now,dt):
        if not self.world.players:
            return False
        if self.active:
            self.stalled += dt
            if self.stalled > 120 or self.active['home'] in self.world.building_ruins:
                # A permanently blocked approach must not freeze all town
                # growth. Reclaim the unfinished kit, never a finished home.
                key = self.active['home']
                with closing(sqlite3.connect(self.world.path)) as db,db:
                    db.execute('DELETE FROM home_extensions WHERE home=?',(key,))
                del self.rows[key]
                self.active = None
                self.delay = 160.
                self.refresh()
                self.world.revision += 1
                return False
            return True
        if len(self.growth.projects)<3:
            return False
        self.delay -= dt
        if self.delay>0:
            return False
        # Test at most one candidate per simulation step, never a global
        # search through every house while a player is driving.
        if self.survey is None:
            self.survey = self.options()
        row = next(self.survey,None)
        if not row:
            self.survey = None
            self.delay = 145.
            return False
        if not self.allowed(row):
            return True
        self.survey = None
        self.active = self.rows[row['home']] = row
        self.work = self.stalled = self.retry = 0.
        self.save(row)
        self.refresh()
        self.world.revision += 1
        return True

    def step(self,n,now,dt):
        r = self.active
        if r is None:
            return False
        if r['home'] in self.world.house_fires:
            return True
        u = 1.24 if n['slot']==BUILDERS[0] else -1.24
        goal = point(r,u,2.95)
        if not self.growth.walk(n,goal,'buildWalk',now,dt):
            return True
        dx,dz = r['out']
        face_pedestrian_goal(n,-dx,-dz,dt)
        n['activity']='hammer'
        if now < self.retry:
            return True
        if not self.work:
            self.growth.say(n,now,REMARKS[r['phase']])
        self.work += dt
        self.stalled = 0.
        if self.work < LABOUR[r['phase']]:
            return True
        if self.growth.occupied(r['bounds']):
            self.retry = now+2.
            self.growth.say(n,now,'Bitte die Baustelle freihalten!')
            return True
        self.work = 0.
        row = dict(r,phase=PHASES[PHASES.index(r['phase'])+1])
        self.rows[row['home']] = row
        self.active = None if row['phase']=='done' else row
        self.delay = 180.
        self.save(row)
        self.refresh()
        self.world.revision += 1
        return True
