"""Build the native south facade one course at a time, in simulation time."""
from contextlib import closing
import math
import sqlite3

from town_growth import TownGrowth, worker
from village import face_pedestrian_goal
from village_maintenance import pedestrian_step

# Measured column centres and slab tops relative to the construction-frame GLB.
# The western stair tower and the second ground-floor bay stay open.
COLUMNS = (-10.94, -5.22, .74, 6.82, 12.65)
LEVELS = (.015, 3.98, 7.44, 11.05, 14.68, 18.12)
SLOTS = (-143, -144)
WORK_SECONDS = 28.  # effective person-seconds per stage, not travel or idle time


def box(x, y, z, w, h, d):
    return [[round(x, 4), round(y, 4), round(z, 4)], [round(w, 4), round(h, 4), round(d, 4)]]


def stages(frame):
    x, y, z = frame['position']
    plan = []
    for floor, (base, top) in enumerate(zip(LEVELS, LEVELS[1:])):
        masonry, glazing = [], []
        for i, (left, right) in enumerate(zip(COLUMNS, COLUMNS[1:])):
            if not floor and i == 1:
                continue
            width = right-left
            masonry.append(('wall', box(x+left, y+base, z+8.32, width, .78, .24)))
            masonry.append(('wall', box(x+left, y+top-.49, z+8.32, width, .49, .24)))
            glazing.append(('window', box(x+left, y+base+.78, z+8.39, width, top-base-1.27, .12)))
        plan.extend((masonry, glazing))
    # Fill the missing eastern roof panel without covering the stair opening.
    plan.append([('roof', box(x+.70, y+18.12, z-3.25, 12.30, .20, 11.95))])
    return plan


def collider(identifier, bounds):
    return dict(id=identifier, kind='construction-part', asset='construction-work', hp=100,
                bounds=bounds, constructionTile=True, pieces=[dict(bounds=bounds)])


class ConstructionWork:
    def __init__(self, world):
        self.world = world
        self.site = site = world.village.construction
        self.workers = {}
        self.stage = 0
        self.effort = self.retry = self.next_spawn = 0.
        self.last_work = -math.inf
        self.active = False
        if not site:
            return
        self.frame = next(p for p in site['parts'] if p['asset']=='construction-frame')
        self.plan = stages(self.frame)
        x, _, z = self.origin = site['bounds'][0]
        self.key = world.construction_key + ':' + self.frame['hash']
        site['equipment'] = [dict(kind=kind, position=[x+u,.018,z+29.7], yaw=math.pi/2)
                             for kind,u in (('crane',10.),('mixer',21.))]
        # Keep the open space between the crane outriggers walkable. Neither
        # vehicle sits in the eastern excavator lane, cabin doors or gates.
        footprints = [
            (6.,28.475,8.,3.2,2.45), (7.39,27.1,.52,.78,5.2), (12.54,27.1,.52,.78,5.2),
            (17.35,28.475,7.3,3.47,2.45), (24.2,28.8,2.2,1.81,1.2),
            (25.8,28.,1.6,.78,1.6), (14.85,27.8,1.25,.84,2.8)]
        site['colliders'] = site['colliders'] + [
            collider('site-equipment:'+str(i), box(x+u,0.,z+v,w,h,d))
            for i,(u,v,w,h,d) in enumerate(footprints)]
        site['workParts'] = []
        with closing(sqlite3.connect(world.path)) as db, db:
            db.execute('CREATE TABLE IF NOT EXISTS construction_progress (site TEXT PRIMARY KEY, stage INTEGER NOT NULL)')
            row = db.execute('SELECT stage FROM construction_progress WHERE site=?', (self.key,)).fetchone()
        for _ in range(min(row[0],len(self.plan)) if row else 0):
            self.install()

    @property
    def public(self):
        if not self.site:
            return None
        return dict(stage=self.stage, total=len(self.plan), active=self.active,
                    progress=round(min(1., self.effort/WORK_SECONDS), 3))

    def install(self):
        components = self.plan[self.stage]
        self.stage += 1
        # Keep completed pieces under the frame ID for burning and
        # reconstruction. Replace both lists, leaving older snapshots intact.
        prefix = self.frame['id']+':work:'+str(self.stage)+':'
        parts = [dict(id=prefix+str(i), stage=self.stage, kind=k, bounds=b)
                 for i,(k,b) in enumerate(components)]
        self.site['workParts'] = self.site['workParts'] + parts
        self.site['colliders'] = self.site['colliders'] + [collider(p['id'],p['bounds']) for p in parts]

    def point(self, x, z):
        x += self.origin[0]
        z += self.origin[2]
        return [x,self.world.village.walk_height(x,z),z]

    def safe(self):
        return (self.frame['hp']>0 and not self.world.world_damage.removed.intersection(
            ('site-equipment:0','site-equipment:3')) and not any(
            key in self.world.house_fires or key in self.world.building_ruins for key in ('construction','cabin')))

    def tick(self, now, dt):
        if not self.site:
            return
        for n in self.workers.values():
            if now>=n.get('remarkUntil',0.) or n['hp']<=0:
                n['dialogue'] = None
        enabled = bool(self.world.players) and self.stage<len(self.plan) and self.safe()
        self.active = enabled and now-self.last_work<.25 and now>=self.retry
        if not enabled or len(self.workers)==2 or now<self.next_spawn:
            return
        self.next_spawn = now+2.
        for i,slot in enumerate(SLOTS):
            if slot in self.workers:
                continue
            p = self.point((14.9,24.7)[i],26.12)
            if self.world.blocked(p) or self.world.growth.occupied(self.world.body_box(p)):
                continue
            n = worker(i,p,now)
            n.update(slot=slot, siteWorker=True, nickname=('Jana','Tom')[i])
            self.workers[slot] = n
            self.world.village.npcs.append(n)

    def step(self, n, now, dt):
        n.update(activity=None, moving=False, velocity=[0.,0.,0.])
        if not self.world.players or n['hp']<=0 or n.get('medicalState') or not self.safe():
            return
        i = SLOTS.index(n['slot'])
        if self.stage==len(self.plan):
            if math.dist(n['position'],n['home'])>.24:
                pedestrian_step(self.world,n,n['home'],dt,now,1.6,.15,avoid_npcs=True)
            return
        task = (self.stage,n['life'])
        if n.get('siteTask')!=task:
            n.update(siteTask=task, supplies=False, handling=0.)
        # A separate lane for each builder keeps access to the open bays.
        carrying = n['supplies']
        if carrying:
            lane = ((8.1,10.05,7.2),(20.3,26.,24.))[i][self.stage%3]
            goal = self.point(lane,24.33)
        else:
            goal = self.point((15.45,26.35)[i],(27.13,27.32)[i])
        if math.dist(n['position'],goal)>.21:
            n['activity'] = 'haul' if carrying else 'buildWalk'
            pedestrian_step(self.world,n,goal,dt,now,1.8,.12,avoid_npcs=True)
            return
        face_pedestrian_goal(n,0.,-1. if carrying else 1.,dt)
        n['activity'] = 'hammer' if carrying or not i else 'pave'
        n['handling'] += dt
        if not carrying:
            if n['handling']>=2.:
                n.update(supplies=True, handling=0.)
            return
        if now<self.retry:
            return
        if not self.effort:
            TownGrowth.say(n,now,('Die Dachplatte kommt als Nächstes!' if self.stage==len(self.plan)-1
                                 else 'Vorsicht mit den Scheiben!' if self.stage%2 else 'Die Schalung sitzt. Beton marsch!'))
        self.last_work = now
        self.effort = min(WORK_SECONDS,self.effort+dt)
        if self.effort<WORK_SECONDS:
            if n['handling']>=8.:
                n.update(supplies=False, handling=0.)
            return
        if any(self.world.growth.occupied(bounds) for _,bounds in self.plan[self.stage]):
            self.retry = now+1.
            TownGrowth.say(n,now,'Bitte den Montagebereich frei machen!')
            return
        with closing(sqlite3.connect(self.world.path)) as db, db:
            db.execute('INSERT OR REPLACE INTO construction_progress VALUES (?,?)', (self.key,self.stage+1))
        self.install()
        self.effort = 0.
        self.last_work = -math.inf
        self.active = False
        self.world.revision += 1
