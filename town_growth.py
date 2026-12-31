"""Small, persistent neighbourhood built by the village work crew.

All distances are in world metres. Advance work only at a physical work spot
and only on fixed NPC steps. Idle servers never accrue construction time.
"""
from contextlib import closing
import json
import math
import sqlite3

from residential_parking import growth_bay
from village import ROADS, TREE_REGROW_SECONDS, face_pedestrian_goal, overlap
from village_maintenance import pedestrian_step
from village_structure import BUILDING_LAYOUT, VillageStructure, door_definition

# Fixed frontage and curb locations keep all streets on level, dry ground.
# The last lane branches off the first, so it cannot start in isolation.
LOTS = {
    'building-0-3': (-80., 18., -72., -65., 24., None),
    'building-1-3': (-31., 17., -39., -65., 23., None),
    'building-0-4': (-101., 14.5, -93., -74.6, 21., 'building-0-3'),
}
BUILDERS = (-141, -142)
NEXT = {'foundation': 'frame', 'frame': 'roof', 'roof': 'garden', 'garden': 'done'}
# Person-seconds of work. Travel, hauling, traffic and hazards add to this.
WORK = {'road': 9., 'foundation': 14., 'frame': 24., 'roof': 18., 'garden': 20.}
MIN_TIMBER = 2
TREE_CLEARANCE = .4


def street(x1, z1, x2, z2):
    return dict(x=(x1+x2)/2, z=(z1+z2)/2, w=abs(x2-x1), d=abs(z2-z1), kind='street')


def roads_for(key):
    front, z, lane, start, end, _ = LOTS[key]
    corner = lane+math.copysign(2.6, lane-start)
    count = math.ceil(abs(corner-start)/10.)
    step = (corner-start)/count
    roads = [street(start+i*step, 3.4, start+(i+1)*step, 8.6) for i in range(count)]
    mid = (8.6+end)/2
    return roads+[street(lane-2.6, a, lane+2.6, b) for a,b in ((8.6,mid),(mid,end))]


def house(world, key):
    return house_from_profiles(world.native_buildings.get('village',{}),key)

def house_from_profiles(profiles,key):
    front, z, *_ = LOTS[key]
    east = front > -65
    model = 'house-b' if east else 'house-a'
    profile = profiles.get(model, BUILDING_LAYOUT['village'][model])
    size = list(profile['size'])
    return dict(id=key, kind='house', modelKey=model, variant=3 if east else 0,
                fit=dict(profile), hp=100, label='', bounds=[
                    [front if east else front-size[0], 0., z-size[2]/2], size])


def road_box(r):
    return [[r['x']-r['w']/2, 0., r['z']-r['d']/2], [r['w'], 3., r['d']]]


def footprints(row):
    # Reserve the larger of the original and the lightweight model footprints,
    # including the garden. Switching asset packs must not evict a player.
    x,z,lane,*_ = LOTS[row['id']]
    yield [[x-10 if x<lane else x-5.4, 0., z-5], [15.4, 8., 10.]]
    yield growth_bay(row['id'])['bounds']
    for r in row['roads']:
        yield road_box(r)


def reserved_lots(profiles):
    # The village is initialized BEFORE saved NPC projects are restored.
    # Reserve completed, active and prospective plots, including their
    # actual shell footprints and access roads. No NPC save is moved/reset.
    for key in LOTS:
        row=house_from_profiles(profiles,key)
        yield row['bounds']
        yield from footprints({**row,'roads':roads_for(key)})


def intersects_area(box, other, margin=0.):
    b,s = box
    a,t = other
    return b[0]-margin<a[0]+t[0] and a[0]-margin<b[0]+s[0] and b[2]-margin<a[2]+t[2] and a[2]-margin<b[2]+s[2]


def trees_in_areas(rows, areas, margin=0., *, standing=False):
    """Exact X/Z overlaps in source order; never retain mutable tree bounds."""
    boxes=[(a[0]-margin,a[2]-margin,a[0]+t[0],a[2]+t[2]) for a,t in areas]
    if not boxes:return
    left=min(a[0] for a in boxes);near=min(a[1] for a in boxes)
    right=max(a[2] for a in boxes);far=max(a[3] for a in boxes)
    for r in rows:
        if r['kind']!='tree' or standing and r['hp']<=0:continue
        b,s=r['bounds']
        x,z=b[0]-margin,b[2]-margin
        x1,z1=b[0]+s[0],b[2]+s[2]
        if x>=right or z>=far or x1<=left or z1<=near:continue
        for l,n,h,f in boxes:
            if x<h and l<x1 and z<f and n<z1:
                yield r;break


def worker(index, p, now):
    return dict(slot=BUILDERS[index], builderRole='builder', nickname=('Alex','Mira')[index],
                avatar=dict(model=(4,13)[index], height=1, beard=0, top=0, topColor=5, trousersColor=1, shoes=1), position=p[:], home=p[:],
                yaw=math.pi, stance='walk', weapon=None, hp=100, life=1, score=0, target=None,
                velocity=[0.,0.,0.], moving=False, trail=[], route=index, patrol_turn_until=0.,
                next_action=now, respawn=0., dead_at=None, shot_seq=0, shot=None, hit_seq=0,
                hit_zone=None, hit_at=None, injured_legs=[], stagger_until=0., visit_building=None,
                visit_elapsed=0., visit_after=math.inf, visit_index=-1, visit_wait=0., activity=None)


class TownGrowth:
    def __init__(self, world, block_bounds):
        self.world = world
        self.block_bounds = block_bounds
        self.projects = {}
        self.active = None
        self.workers = {}
        self.tasks = {}
        self.remaining = 15.
        self.next_spawn = 0.
        self._project_colliders = []
        with closing(sqlite3.connect(world.path)) as db, db:
            db.execute('CREATE TABLE IF NOT EXISTS town_projects (id TEXT PRIMARY KEY, state TEXT NOT NULL)')
            saved = dict(db.execute('SELECT id,state FROM town_projects'))
        for key in LOTS:
            if key not in saved:
                continue
            row = self.plan(key)
            row.update(json.loads(saved[key]))
            self.projects[key] = row
            if row['phase'] in ('garden', 'done'):
                self.install(key)
            if row['phase'] != 'done':
                self.active = row
        self.refresh()
        self.cleared_ids = set()
        self.mark_clearing([road_box(r) for r in ROADS] + self.clearance)
        if world.blocks:
            self.update_build_sites()

    def mark_clearing(self, areas):
        # Keep each permanent tree slot for collision deltas and falling trunks.
        # Reconstruct the cleared plots from the town plan on legacy saves too.
        for tree in trees_in_areas(self.world.village.rows.values(),areas):
            self.cleared_ids.add(tree['id'])
            tree['clearStump'] = True

    def update_build_sites(self, *changed):
        # Player blocks can move. Only test fallen trees at placement/removal,
        # never scan the build list on each frame or regrowth tick.
        village = self.world.village
        boxes = None
        for key in village.regrow_at:
            if key in self.cleared_ids:
                continue
            tree = village.rows[key]
            b,s = tree['bounds']
            stump = (b, [s[0],.42,s[2]])
            if changed and not any(overlap(*stump,*box) for box in changed):
                continue
            if boxes is None:
                boxes = [self.block_bounds(b) for b in self.world.blocks.values()]
            if any(overlap(*stump,*box) for box in boxes):
                tree['clearStump'] = True
            else:
                tree.pop('clearStump',None)

    def plan(self, key):
        shell = house(self.world, key)
        door = door_definition(shell)
        return dict(id=key, phase='clear', bounds=shell['bounds'], side=door['side'],
                    entryZ=door['z'], roads=roads_for(key), roadCount=0, wood=0, cargo={}, work=0.)

    def save(self, row, tree=None):
        # The log and the tree belong to the same transaction. An interrupted
        # harvest can never yield duplicate timber after a server restart.
        state = {k: row[k] for k in ('phase','roadCount','wood','cargo','work')}
        if 'integrity' in row:state['integrity']=row['integrity']
        with closing(sqlite3.connect(self.world.path)) as db, db:
            db.execute('INSERT OR REPLACE INTO town_projects VALUES (?,?)', (row['id'], json.dumps(state)))
            if tree:
                db.execute('UPDATE village_state SET hp=0,regrow_at=? WHERE id=?',
                           (self.world.village.wall_clock()+TREE_REGROW_SECONDS, tree['id']))

    def install(self, key):
        village = self.world.village
        # Retain all live doors, lights, damage and indexes of existing homes.
        extra = VillageStructure(self.world.path, [house(self.world, key)])
        village.rows.update(extra.rows)
        # At startup register() runs after saved projects are installed.
        # A live handover must also expose the house to fire and spread
        # immediately, without resetting existing fires and ruins.
        if hasattr(self.world, 'fire_sites'):
            self.world.fire_sites.update(extra.rows)
        for name in ('rows', 'by_building', 'colliders', 'parts', 'room_doors'):
            getattr(village.structure, name).update(getattr(extra, name))

    @property
    def colliders(self):
        # Both kinds of worksite use the same server and browser collision
        # channel. A rebuilding crew never replaces a live expansion lot.
        site = self.world.maintenance.rebuild_solid
        return self._project_colliders + [site] if site else self._project_colliders

    def refresh(self):
        if hasattr(self.world,'city_life'):self.world.refresh_parking()
        self.world.traffic.tire_surfaces.set_town_roads(
            r for p in self.projects.values() for r in p['roads'][:p['roadCount']])
        self._project_colliders = []
        row = self.active
        if row and row.get('integrity',100)>0 and row['phase'] in ('foundation','frame','roof'):
            b,s = row['bounds']
            h = {'foundation':.32, 'frame':3., 'roof':s[1]}[row['phase']]
            self._project_colliders = [dict(id='worksite:'+row['id'], kind='worksite', hp=row.get('integrity',100),
                                   bounds=[b[:],[s[0],h,s[2]]])]
        self.reserved = [box for p in self.projects.values() for box in footprints(p)]
        # Keep exactly the same trunk clearance during regrowth as at harvest.
        m=TREE_CLEARANCE
        self.clearance = [([x-m,y,z-m],[w+2*m,h,d+2*m])
                          for (x,y,z),(w,h,d) in self.reserved]
        self.trees = self.standing(row) if row and row['phase']=='clear' else []
        self.publish()

    def publish(self):
        row=self.active
        self.public = [{k: p[k] for k in ('id','phase','bounds','side','entryZ','roads','roadCount','wood')}
                       | {'treesLeft':len(self.trees) if p is row else 0} for p in self.projects.values()]

    def standing(self, row):
        return list(trees_in_areas(self.world.village.rows.values(),footprints(row),TREE_CLEARANCE,standing=True))

    def replacement(self, p):
        # If someone else felled the last on-site trees, collect only the
        # missing logs from the nearest edge of the forest.
        x,z,lane,*_ = LOTS[p['id']]
        choices=[]
        for r in self.world.village.rows.values():
            if r['kind']!='tree' or r['hp']<=0:
                continue
            b,s=r['bounds']
            dist=math.hypot(b[0]+s[0]/2-lane,b[2]+s[2]/2-z)
            if dist<=22:
                choices.append((dist,r['id'],r))
        return [r for _,_,r in sorted(choices)[:MIN_TIMBER-p['wood']]]

    def occupied(self, box, *, ruin=False, allow_lift=False):
        w = self.world
        if w.traffic.build_blocked(*box, allow_lift=allow_lift):
            return True
        if any(intersects_area(box, self.block_bounds(b)) for b in w.blocks.values() if not ruin or b['hp']>0):
            return True
        if any(overlap(*box, *w.body_box(a['position'])) for a in (*w.players.values(), *w.village.npcs)
               if a.get('hp',100)>0):
            return True
        for c in w.airfield.fleet.values():
            x,y,z = c['position']
            if overlap(*box, [x-5,y,z-5],[10,3,10]):
                return True
        return False

    def choose(self):
        w = self.world
        fixed = [self.block_bounds(b) for b in w.blocks.values()]
        fixed.extend(b['bounds'] for b in w.village.structure.rows.values())
        fixed.extend(b['visualBounds'] for b in w.village.structure.rows.values() if b.get('visualBounds'))
        from residential_expansion import path_segments
        fixed.extend(box for b in w.village.rows.values() for p in b.get('estatePaths',[]) for box in path_segments(p))
        fixed.extend(b['bounds'] for b in [w.medical.station, w.village.construction, w.police_station,
                    w.fire_station, w.traffic.service.station if w.traffic.service else None] if b)
        for key, spec in LOTS.items():
            parent = spec[-1]
            if key in self.projects or (parent and parent not in self.projects):
                continue
            p = self.plan(key)
            if any(intersects_area(box,b) for box in footprints(p) for b in fixed):
                continue
            if len(self.standing(p)) < MIN_TIMBER:
                continue
            self.save(p)
            self.active = self.projects[key] = p
            self.refresh()
            self.mark_clearing(self.clearance)
            w.visual_revision()
            return
        self.remaining = 60.

    @staticmethod
    def say(n, now, line):
        # The existing proximity dialogue is only shown within 4.5 metres.
        if now>=n.get('nextRemark',0.):
            n.update(dialogue=line,remarkUntil=now+3.,nextRemark=now+16.)

    def tick(self, now, dt):
        for n in self.workers.values():
            if n.get('dialogue') and (now>=n['remarkUntil'] or n['hp']<=0 or n.get('medicalState')):
                n['dialogue']=None
        if not self.world.players:
            return
        if self.active is None and len(self.projects)<len(LOTS):
            self.remaining -= dt
            if self.remaining <= 0:
                self.choose()
        if self.tasks:
            for slot,n in self.workers.items():
                if n['hp']<=0 or n.get('medicalState'):
                    self.tasks.pop(str(slot),None)
        if not self.projects or len(self.workers)==2 or now < self.next_spawn:
            return
        self.next_spawn = now+2.
        for i,slot in enumerate(BUILDERS):
            if slot in self.workers:
                continue
            for z in (-2.5,-4.,-6.,-8.,-10.):
                x = (-69.57,-60.43)[i]
                p = [x,self.world.village.walk_height(x,z),z]
                if not self.world.blocked(p) and not self.occupied(self.world.body_box(p)):
                    n = worker(i,p,now)
                    self.workers[slot] = n
                    self.world.village.npcs.append(n)
                    break

    def walk(self, n, goal, activity, now, dt, stop=.16):
        p = n['position']
        if math.hypot(goal[0]-p[0],goal[2]-p[2]) <= stop+.04 and abs(goal[1]-p[1])<.31:
            n.pop('navPlan',None)
            return True
        n['activity'] = activity
        pedestrian_step(self.world,n,goal,dt,now,1.9,stop)
        return False

    def clear(self, n, i, p, now, dt):
        slot = str(n['slot'])
        x,z,lane,*_ = LOTS[p['id']]
        if slot in p['cargo']:
            store = z+math.copysign(p['bounds'][1][2]/2-1.08,z-p['entryZ'])
            goal = [x+4.9*p['side'],0.,store+1.35*(2*i-1)]
            if self.walk(n,goal,'haul',now,dt,.48):
                del p['cargo'][slot]
                p['wood'] += 1
                self.save(p)
                self.publish()
                self.world.visual_revision()
            return
        task = self.tasks.get(slot)
        if task and task['tree']['hp']<=0:
            self.tasks.pop(slot)
            task = None
        if not task:
            self.trees = [t for t in self.trees if t['hp']>0]
            reserved = {a['tree']['id'] for a in self.tasks.values()}
            def distance(tree):
                b,s = tree['bounds']
                return math.hypot(b[0]+s[0]/2-n['position'][0],b[2]+s[2]/2-n['position'][2])
            tree = min((t for t in self.trees if t['id'] not in reserved),key=distance,default=None)
            if tree:
                self.tasks[slot] = task = {'tree':tree,'work':0.}
            elif not self.trees and not p['cargo'] and not self.tasks:
                if p['wood']>=MIN_TIMBER:
                    self.advance(p,'road')
                else:
                    if now>=p.get('retry',0):
                        self.trees=self.standing(p) or self.replacement(p)
                        p['retry']=0. if self.trees else now+10.
                return
            else:
                return
        tree = task['tree']
        b,s = tree['bounds']
        tx,tz = b[0]+s[0]/2,b[2]+s[2]/2
        q = n['position']
        angle = math.atan2(q[2]-tz,q[0]-tx)
        r = s[0]*.71+.46
        goal = [tx+r*math.cos(angle), b[1], tz+r*math.sin(angle)]
        if not self.walk(n,goal,'buildWalk',now,dt,.17):
            return
        face_pedestrian_goal(n,tx-q[0],tz-q[2],dt)
        n['activity']='chop'
        if not task['work']:
            self.say(n,now,'Vorsicht, der Baum fällt gleich!')
        task['work']+=dt
        if task['work']<4.:
            return
        self.tasks.pop(slot)
        p['cargo'][slot]=tree['id']
        self.save(p, tree)
        self.world.village.damage_tree(tree,100,n['yaw'],persist=False)
        self.trees.remove(tree)
        self.publish()
        self.world.revision+=1

    def advance(self, p, phase):
        p.pop('integrity',None)
        p.update(phase=phase,work=0.)
        self.save(p)
        if phase=='garden':
            self.install(p['id'])
        if phase=='done':
            self.active=None
            self.remaining=45.
        self.refresh()
        self.world.revision+=1

    @staticmethod
    def flower_bed(p, i):
        # The front path can be offset to one side on the native models.
        x,z,*_ = LOTS[p['id']]
        depth=p['bounds'][1][2]
        inner=p['entryZ']-1.14
        span=inner-(z-depth/2+.15)
        if span>=3.3:
            center=inner-(i+.5)*span/2
        else:
            center=z+(-1 if i else 1)*(depth*.25+.5)
        return [x+3.94*p['side'],0.,center]

    def step(self, n, now, dt):
        i=BUILDERS.index(n['slot'])
        n.update(activity=None, moving=False, velocity=[0.,0.,0.])
        if not self.world.players:
            return
        p = self.active
        if not p:
            gardens = list(self.projects.values())
            garden = gardens[(int(now//65)+i)%len(gardens)]
            goal = self.flower_bed(garden,i)
            if self.walk(n,goal,'buildWalk',now,dt):
                face_pedestrian_goal(n,-garden['side'],0.,dt)
                n['activity']='plant'
            return
        phase=p['phase']
        if phase=='clear':
            self.clear(n,i,p,now,dt)
            return
        x,z,lane,*_ = LOTS[p['id']]
        side=p['side']
        if phase=='road':
            road=p['roads'][p['roadCount']]
            dx,dz=(0.,1.4) if road['w']>=road['d'] else (1.4,0.)
            goal=[road['x']+dx*(2*i-1),0.,road['z']+dz*(2*i-1)]
            aim=[road['x'],road['z']]
        else:
            dz=(2*i-1)*min(2.5,p['bounds'][1][2]*.34)
            goal=self.flower_bed(p,i) if phase=='garden' else [x+side*.61,0.,z+dz]
            aim=[goal[0]-side*.9,goal[2]]
        if not self.walk(n,goal,'buildWalk',now,dt):
            return
        face_pedestrian_goal(n,aim[0]-n['position'][0],aim[1]-n['position'][2],dt)
        n['activity']={'garden':'plant','road':'pave'}.get(phase,'hammer')
        if now<p.get('retry',0.):
            return
        if not p['work']:
            self.say(n,now,{
                'road':'Hier kommt die neue Zufahrt hin.',
                'foundation':'Das Fundament muss gerade sein.',
                'frame':'Hältst du den Balken kurz fest?',
                'roof':'Noch die Ziegel, dann ist das Haus dicht.',
                'garden':'Die Tomaten kommen ins sonnige Beet.',
            }[phase])
        p['work']+=dt
        if p['work']<WORK[phase]:
            return
        # Wait for the workshop to fill a crater before sealing it in.
        if phase!='garden' and self.world.ground_blasts['marks']:
            box=road_box(road) if phase=='road' else p['bounds']
            for bx,bz,r,*_ in self.world.ground_blasts['marks']:
                if intersects_area(box,([bx-r,0,bz-r],[2*r,1,2*r])):
                    self.say(n,now,'Hier muss erst der Krater verfüllt werden.')
                    p['retry']=now+1.
                    return
        if phase=='road' and p['roadCount']+1<len(p['roads']):
            p.update(roadCount=p['roadCount']+1, work=0.)
            self.save(p)
            self.refresh()
            self.world.visual_revision()
            return
        # Never materialize walls on an actor or a parked vehicle.
        if phase!='garden' and self.occupied(p['bounds']):
            self.say(n,now,'Bitte den Bauplatz frei machen!')
            p['retry']=now+1.
            return
        if p.get('integrity') == 0:
            # Keep the harvested resources and completed roads. Builders
            # must clear the footprint before restarting the foundation.
            self.advance(p,'foundation')
        elif phase=='road':
            p['roadCount']+=1
            p['wood']-=MIN_TIMBER
            self.advance(p,'foundation')
        else:
            self.advance(p,NEXT[phase])
