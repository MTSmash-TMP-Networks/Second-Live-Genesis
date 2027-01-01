"""Server-authoritative hidden village and destructible scenery for the shared game."""
import math
import random
import sqlite3
import time
from contextlib import closing
from collections import deque
from functools import cache
from village_structure import VillageStructure, prism_ray, prism_overlap, walker_overlap, native_support, construction_support, DOOR_INDEX, BUILDING_LAYOUT
from village_maintenance import pedestrian_step, recover_pedestrian, fire_step
from gunfire_evasion import alert as alert_bystanders, gunfire_step
from free_combat import MELEE, melee_pose, apply_impact, hit_fields, hurt_player, active_fires, near_fire

TREE_REGROW_SECONDS=24*60*60
NPC_STEP=.05
NPC_WALK_SPEED=1.35
NPC_CHASE_SPEED=2.2
NPC_TRAIL_LENGTH=32
NPC_TURN_SECONDS=.65
NPC_CORPSE_SECONDS=10.
GREETINGS=(('Hallo! Wie geht es dir?', 'Gut, danke! Bis später.'),
           ('Kommst du nachher ins Café?', 'Ja, bis gleich!'),
           ('Schön, dich zu sehen!', 'Dich auch! Mach’s gut.'))

def ensure_driver_roam(npc,now):
    """Keep an existing walk in progress when a driver's state is incomplete."""
    npc.setdefault('roamYaw',npc['yaw'])
    npc.setdefault('roamTurnAt',now+5.)
    npc.setdefault('roamTurns',0)

def face_pedestrian_goal(npc,dx,dz,dt):
    """Turn on the spot at a bounded speed, independent of the client frame rate."""
    if abs(dx)+abs(dz)<.001:return
    yaw=npc['yaw'];delta=math.atan2(-dx,-dz)-yaw
    delta=math.atan2(math.sin(delta),math.cos(delta))
    limit=dt*(5.3+.23*(abs(npc['slot'])%5))
    yaw+=max(-limit,min(limit,delta))
    npc['yaw']=math.atan2(math.sin(yaw),math.cos(yaw))

CENTER=(-65.,-30.)
FOREST_ROADS=[
    {'x':-65,'z':-30,'w':7,'d':57,'kind':'street'},
    {'x':-65,'z':-1,'w':3,'d':18,'kind':'path'},
    {'x':-65,'z':-59,'w':3,'d':14,'kind':'path'},
    *[{'x':x,'z':-30,'w':1.8,'d':57,'kind':'walk'} for x in (-70,-60)],
    *[{'x':x,'z':z,'w':5,'d':1.8,'kind':'walk'} for x in (-73,-57) for z in (-49,-30,-11)],
    {'x':-65,'z':-28,'w':24,'d':4,'kind':'walk'},
]
# Keep the original deterministic forest generation, including tree IDs, stable.
# Only the visible village road layout changes.
ROADS=[
    {'x':-65,'z':-30,'w':7,'d':57,'kind':'street'},
    {'x':-65,'z':-1,'w':3,'d':18,'kind':'path'},
    {'x':-65,'z':-59,'w':3,'d':14,'kind':'path'},
    *[{'x':x,'z':-30,'w':2.0,'d':57,'kind':'walk'} for x in (-69.57,-60.43)],
    *[{'x':x,'z':z,'w':4.60,'d':1.8,'kind':'walk'} for x in (-72.87,-57.13) for z in (-49,-30,-11)],
    {'x':-65,'z':-28,'w':7,'d':3.1,'kind':'crosswalk'},
]

# The two continuous sidewalks are derived from the actual village road plan.
NPC_SIDEWALKS=tuple(sorted((r for r in ROADS if r['kind']=='walk' and r['d']>r['w']),key=lambda r:r['x']))
NPC_PATROL_SEEDS=((0,-48.),(1,-33.),(0,-18.),(1,-8.),(0,-30.),(1,-49.),(0,-39.))
NPC_MODELS=(1,2,3,4,13,18,18)
NPC_BUILDINGS=('building-0-0','building-1-1','building-0-2','building-1-2','building-0-1','building-1-0','building-0-1')
SIDEWALK_Y=.075
# Stable staff slots are additional to the six existing training/visitor NPCs.
STAFF_STATIONS=(
    (-106,'market','building-0-1','checkout','checkout',{'model':14,'body':3,'hair':2,'top':2,'topColor':3,'trousers':1,'trousersColor':3,'shoes':1,'beard':0,'height':1}),
    (-107,'cafe','building-1-1','cafe-counter','barista',{'model':5,'body':1,'hair':1,'top':2,'topColor':0,'trousers':1,'trousersColor':3,'shoes':1,'beard':0,'height':1}),
)

def staff_anchor(building,counter,solids=(),blocks=()):
    """Use the original checkout chair/register, not the legacy room centre."""
    b,s=building['bounds'];p,d=counter['bounds'];side=building['door']['side']
    if counter.get('asset') or counter.get('nativeNode'):
        cx,cz=p[0]+d[0]/2,p[2]+d[2]/2
        target=counter.get('staffTarget',[cx,p[1],cz])
        register=counter.get('registerTarget',[cx,p[1],cz])
        candidates=[]
        # Stay just outside the original prop's collision footprint, as its
        # chair is part of the GLB. No standing inside the belt or shelves.
        for axis in (0,2):
            across=2 if axis==0 else 0
            for sign in (-1,1):
                edge=p[axis] if sign<0 else p[axis]+d[axis]
                for offset in (0.,-.25,.25,-.50,.50,-.85,.85):
                    q=[cx,p[1],cz]
                    q[axis]=edge+sign*.31
                    q[across]=max(p[across]+.10,min(p[across]+d[across]-.10,target[across]+offset))
                    box=([q[0]-.25,q[1]+.015,q[2]-.25],[.5,1.585,.5])
                    if not (b[0]+.28<q[0]<b[0]+s[0]-.28 and b[2]+.28<q[2]<b[2]+s[2]-.28):continue
                    if any(prism_overlap(*box,o) for o in solids) or any(overlap(*box,*o) for o in blocks):continue
                    candidates.append((math.hypot(q[0]-target[0],q[2]-target[2]),q))
        if not candidates:return None,None
        _,q=min(candidates,key=lambda v:v[0])
        return q,math.atan2(q[0]-register[0],q[2]-register[2])
    inner_wall=b[0]+s[0]*(.085 if side==1 else .915)
    back_edge=p[0] if side==1 else p[0]+d[0]
    x=(inner_wall+back_edge)/2
    z=p[2]+d[2]*(.5-.28*side)
    return [x,p[1],z],-side*math.pi/2

_WALKS=tuple((r['x'],r['z'],r['w']/2,r['d']/2) for r in ROADS if r['kind']=='walk')

def sidewalk_height(x,z):
    for cx,cz,rx,rz in _WALKS:
        if abs(x-cx)<=rx and abs(z-cz)<=rz:return SIDEWALK_Y
    return 0.

def construction_tiles_at(village,x,z):
    """Keep live references so a destroyed or repaired tile is effective immediately."""
    site=getattr(village,'construction',None)
    if not site:return ()
    rows=site.get('colliders',())
    if getattr(village,'world_damage',None):rows=village.world_damage.construction_rows(rows)
    cache=getattr(village,'_walk_tiles',None)
    # Cabin door motion replaces the list, a fallen fence appends to it.
    # Store its identity, not just id(), and retain authored order in each bin.
    if cache is None or rows is not cache[0] or len(rows)!=cache[1]:
        cells={}
        for part in rows:
            if not part.get('constructionTile'):continue
            b,s=part['bounds']
            for i in range(math.floor((b[0]-.008)/4),math.floor((b[0]+s[0]+.008)/4)+1):
                for j in range(math.floor((b[2]-.008)/4),math.floor((b[2]+s[2]+.008)/4)+1):
                    cells.setdefault((i,j),[]).append(part)
        village._walk_tiles=cache=(rows,len(rows),cells)
    return cache[2].get((math.floor(x/4),math.floor(z/4)),())

def building_walk_cell(village,row,x,z):
    """Shared by live pedestrians and the isolated navigation worker."""
    key=row['id'];rows=village.structure.colliders[key]
    index=getattr(village,'_walk_buildings',None)
    if index is None:index=village._walk_buildings={}
    cached=index.get(key)
    # VillageStructure.refresh replaces a building's collider list after
    # damage or repair. Keep other buildings and both sidewalk lanes hot.
    if cached is None or cached[0] is not rows or cached[1]!=len(rows):
        cells={}
        for part in rows:
            b,s=part['bounds']
            # Include the full foot rectangle, including across bin edges.
            for i in range(math.floor((b[0]-.25)/2),math.floor((b[0]+s[0]+.25)/2)+1):
                for j in range(math.floor((b[2]-.25)/2),math.floor((b[2]+s[2]+.25)/2)+1):
                    cells.setdefault((i,j),[]).append(part)
        index[key]=cached=(rows,len(rows),cells)
    return cached[2].get((math.floor(x/2),math.floor(z/2)),())

def local_solids(solid_rows,x0,z0,x1,z1):
    """Use the current simulation index for local doors and sight rays."""
    world=getattr(solid_rows,'__self__',None)
    if (getattr(world,'_simulating',False) or getattr(world,'_simulation_active',False)) and solid_rows==getattr(world,'solid_rows',None):
        return world.collision_solids().nearby(x0-.001,z0-.001,x1+.001,z1+.001)
    return solid_rows()

def overlap(a,s,b,t):
    return all(x<y+v and x+u>y for x,u,y,v in zip(a,s,b,t))

def make_scenery(terrain=None,native_profiles=None,blocks=(),saved_sites=None):
    native_profiles=native_profiles or {}
    rows=[]
    for side,x in enumerate((-80,-50)):
        for i,z in enumerate((-49,-30,-11)):
            kind='shop' if i==1 else 'house'
            variant=side*3+i
            key=kind+'-'+('a' if variant<3 else 'b')
            fit=native_profiles.get(key,BUILDING_LAYOUT['village'][key])
            size=list(fit['size'])
            # Preserve the street-facing property line and the saved building
            # IDs. The opposite edge follows the model's real depth.
            left=(-75.-size[0] if side==0 else -55.) if fit.get('nativeOnly') else x-size[0]/2
            rows.append({'id':f'building-{side}-{i}','kind':kind,'variant':variant,'modelKey':key,'fit':dict(fit),
                         'label':('MARKT' if side==0 else 'CAFE') if kind=='shop' else '',
                         'bounds':[[left,0,z-size[2]/2],size],'hp':100})
    from residential_expansion import house_rows, pitch_row, clear_plot, residential_paths, install_estate_grade
    from town_growth import reserved_lots
    if terrain is not None:terrain.doc.pop('estateGrade',None)
    additions=list(house_rows(native_profiles,terrain,[r['bounds'] for r in rows]+list(blocks)+list(reserved_lots(native_profiles)),saved_sites))
    residential_paths(additions,terrain)
    install_estate_grade(additions,terrain,native_profiles)
    rng=random.Random(41927)
    def tree(x,z):
        height=round(rng.uniform(7,12),2);width=round(rng.uniform(.65,1.15),2)
        rows.append({'id':f'tree-{len(rows):03d}','kind':'tree','variant':rng.randrange(3),'height':height,
                     'bounds':[[round(x-width/2,2),0,round(z-width/2,2)],[width,round(height*.65,2),width]],'hp':100})
    # Dense irregular ring; the access path bends through the tree line.
    for ix in range(-112,-17,6):
        for iz in range(-78,25,6):
            x=ix+rng.uniform(-1.7,1.7);z=iz+rng.uniform(-1.7,1.7)
            if -89<x<-41 and -59<z<0:continue
            if abs(x+65)<2.8 and (-68<z<-57 or -3<z<9):continue
            if any(abs(x-r['x'])<r['w']/2+1.1 and abs(z-r['z'])<r['d']/2+1.1 for r in FOREST_ROADS):continue
            tree(x,z)
    for x,z in [(20,110),(-28,116),(-57,91),(72,100),(105,60),(126,18),(88,-20),(55,-72),(93,-105),(10,-115),(-35,-126),(-105,-119),(-132,-40),(-122,53),(-88,75),(32,53),(112,125),(-120,119),(125,-125),(23,-32)]:
        tree(x,z)
    if terrain is not None:
        from free_terrain import CONFIG, trail_distance, lake_radius
        # Preserve all old tree IDs and XZ coordinates. Additional trees are
        # on a separate deterministic grid around the new natural features.
        existing=[(r['bounds'][0][0]+r['bounds'][1][0]/2,r['bounds'][0][2]+r['bounds'][1][2]/2) for r in rows if r['kind']=='tree']
        extra=random.Random(987311)
        for ix in range(-138,141,7):
            for iz in range(-138,141,7):
                x=ix+extra.uniform(-2.,2.);z=iz+extra.uniform(-2.,2.)
                if not any(math.hypot((x-cx)/rx,(z-cz)/rz)<1.12 for cx,cz,rx,rz,peak in CONFIG['hills']) and not any(lake_radius(x,z,l)<1.8 for l in terrain.doc['lakes']):continue
                if abs(x)>142 or abs(z)>142 or trail_distance(x,z)<2.4:continue
                if any(lake_radius(x,z,l)<1.10 for l in terrain.doc['lakes']):continue
                if any((x-a)**2+(z-b)**2<4.0**2 for a,b in existing):continue
                if extra.random()<.15:continue
                h=round(extra.uniform(7.5,15.),2);w=round(extra.uniform(.48,.93),2)
                rows.append({'id':f'nature-tree-{ix+150}-{iz+150}','kind':'tree','variant':extra.randrange(3),'height':h,
                             'bounds':[[round(x-w/2,2),0,round(z-w/2,2)],[w,round(h*.65,2),w]],'hp':100})
                existing.append((x,z))
        # Seed the new ridge separately so original tree IDs, widths and
        # saved damage never shift. Village applies road clearance below.
        if terrain.doc.get('harbor'):
            grove=random.Random(741009)
            for x0 in range(-138,129,12):
                for z0 in range(162,terrain.doc['south']-6,12):
                    x,z=x0+grove.uniform(-4,4),z0+grove.uniform(-4,4)
                    if -87<x<121 and 235<z<384:continue
                    if grove.random()>(.75 if x<-80 or z>396 else .39):continue
                    tree(x,z)
        for row in rows:
            if row['kind']!='tree':continue
            b,s=row['bounds'];b[1]=round(terrain.height(b[0]+s[0]/2,b[2]+s[2]/2),4)
    # Do not renumber any trees when a native building has a deeper plot.
    # Only suppress scenery intersecting the actual native parcel.
    rows.extend(additions)
    if native_profiles:
        occupied=[r['bounds'] for r in rows if r['kind']!='tree']+[b for r in additions for b in r.get('estateClearance',[])]
        pitch=pitch_row(native_profiles)
        if pitch and clear_plot(terrain,pitch['bounds']):occupied.append([pitch['bounds'][0],[pitch['bounds'][1][0],20.,pitch['bounds'][1][2]]])
        rows=[r for r in rows if r['kind']!='tree' or not any(overlap(*r['bounds'],*box) for box in occupied)]
    return rows

class Village:
    def __init__(self,path,blocks,clock,wall_clock=time.time,terrain=None,native_profiles=None):
        self.terrain=terrain
        self.weather={}
        self.path=path
        self.rows={}
        self.clock=clock
        self.last_tick=clock();self.motion_time=self.last_tick;self.motion_accumulator=0.
        self.wall_clock=wall_clock;self.next_regrow_check=0.
        self.tree_revision=0
        self.regrow_at={}
        with closing(sqlite3.connect(path)) as db,db:
            db.execute('CREATE TABLE IF NOT EXISTS village_state(id TEXT PRIMARY KEY,hp INTEGER NOT NULL)')
            if 'regrow_at' not in {r[1] for r in db.execute('PRAGMA table_info(village_state)')}:
                db.execute('ALTER TABLE village_state ADD COLUMN regrow_at REAL')
            saved={i:(hp,due) for i,hp,due in db.execute('SELECT id,hp,regrow_at FROM village_state')}
            wall_now=self.wall_clock()
            from free_terrain import clear_road_tree
            db.execute('CREATE TABLE IF NOT EXISTS residential_sites(id TEXT PRIMARY KEY,x REAL NOT NULL,z REAL NOT NULL)')
            sites={i:(x,z) for i,x,z in db.execute('SELECT id,x,z FROM residential_sites')}
            for row in make_scenery(terrain,native_profiles,blocks,sites):
                # Roadside clearance is deterministic and does not delete or
                # reset the saved damage/regrowth data of existing tree IDs.
                if terrain is not None and clear_road_tree(terrain.doc,row):continue
                key=row['id'];b,s=row['bounds']
                if row.get('fit',{}).get('nativeOnly') and not row['fit'].get('expansion'):
                    # Do not put an enlarged original building through an
                    # existing user construction outside the previous parcel.
                    side=int(key.split('-')[1]);center_z=b[2]+s[2]/2
                    old=[-85. if side==0 else -55.,0.,center_z-5.]
                    old_size=BUILDING_LAYOUT['village'][row['modelKey']]['size']
                    if any(overlap(b,s,*box) and not overlap(old,old_size,*box) for box in blocks):
                        print('Native building plot occupied; preserving player construction:',key,flush=True)
                        continue
                # Never overwrite existing player builds during migration.
                if key not in saved:
                    hp=-1 if any(overlap(b,s,*box) for box in blocks) else row['hp']
                    db.execute('INSERT INTO village_state(id,hp) VALUES(?,?)',(key,hp))
                else:hp=saved[key][0]
                if row.get('fit',{}).get('expansion'):
                    # A blocked preferred plot in earlier versions stored -1
                    # forever. Preserve damage, but activate the new clear plot.
                    if hp<0:hp=100;db.execute('UPDATE village_state SET hp=100 WHERE id=?',(key,))
                    db.execute('INSERT OR REPLACE INTO residential_sites VALUES(?,?,?)',(key,b[0],b[2]+s[2]/2))
                if hp>=0:
                    row['hp']=hp;self.rows[key]=row
                    if row['kind']=='tree' and hp==0:
                        due=saved.get(key,(0,None))[1]
                        if due is None:
                            due=wall_now+TREE_REGROW_SECONDS
                            db.execute('UPDATE village_state SET regrow_at=? WHERE id=?',(due,key))
                        self.regrow_at[key]=due
        self.structure=VillageStructure(path,self.rows.values(),blocks)
        self.door_revision=0;self.door_hold={}
        self.residents={}
        self.npcs=[]
        for i,(side,z) in enumerate(NPC_PATROL_SEEDS):
            lane=NPC_SIDEWALKS[side];x=lane['x']
            # Move only along the sidewalk if the preferred spawn is occupied.
            # Leave sufficient room for the full ten-metre patrol.
            candidates=([x,SIDEWALK_Y,z+dz] for dz in (0,1,-1,2,-2,3,-3)
                        if abs(z+dz-lane['z'])<=lane['d']/2-5.4)
            home=next((p for p in candidates if not any(overlap([p[0]-.3,p[1],p[2]-.3],[.6,1.6,.6],*box) for box in blocks)),None)
            if home is None:continue
            addon=i==6
            self.npcs.append({'slot':-108 if addon else -100-i,'nickname':'Blonde Confidence' if addon else f'Test-NPC {i+1}','avatar':{'model':NPC_MODELS[i],'height':1,'beard':0 if i>=4 else 1,**({'npcAddon':26,'body':3,'hair':2,'hairColor':3,'top':0,'topColor':7,'trousersColor':0} if addon else {})},
                'position':home[:],'home':home,'yaw':0.,'stance':'walk','weapon':None,'hp':100,'life':1,'score':0,
                'target':None,'velocity':[0.,0.,0.],'moving':False,'trail':[],'route':i%2,'patrol_turn_until':0.,'next_action':self.last_tick,'respawn':0.,'dead_at':None,'shot_seq':0,'shot':None,'hit_seq':0,'hit_zone':None,'hit_at':None,'injured_legs':[],'stagger_until':0.,'visit_building':NPC_BUILDINGS[i],'visit_elapsed':0.,'visit_after':12.+i*4.,'visit_index':-1,'visit_wait':0.,'activity':None})
        for slot,role,building_id,kind,activity,avatar in STAFF_STATIONS:
            building=self.structure.rows.get(building_id)
            if not building:continue
            counter=next((p for p in self.structure.by_building[building_id] if p.get('type')==kind),None)
            if not counter:continue
            home,yaw=staff_anchor(building,counter,tuple(self.structure.solids()),blocks)
            if home is None:
                print('Checkout station has no clear staff standing point:',counter['id'],flush=True)
                continue
            box=([home[0]-.25,home[1]+.015,home[2]-.25],[.5,1.585,.5])
            npc={'slot':slot,'nickname':'Markt-Mitarbeiterin' if role=='market' else 'Cafe-Mitarbeiter',
                 'avatar':dict(avatar),'staffRole':role,'staffStation':counter['id'],'staffActivity':activity,
                 'position':home[:],'home':home,'yaw':yaw,'counterYaw':yaw,'stance':'walk','weapon':None,'hp':100,'life':1,'score':0,
                 'target':None,'velocity':[0.,0.,0.],'moving':False,'trail':[],'route':0,'patrol_turn_until':0.,
                 'next_action':self.last_tick,'respawn':0.,'dead_at':None,'shot_seq':0,'shot':None,
                 'hit_seq':0,'hit_zone':None,'hit_at':None,'injured_legs':[],'stagger_until':0.,
                 'visit_building':building_id,'visit_elapsed':0.,'visit_after':math.inf,'visit_index':-1,'visit_wait':0.,'activity':activity}
            if not self.staff_station_open(npc) or any(overlap(*box,*p) for p in blocks) or any(prism_overlap(*box,p) for p in self.structure.solids()):
                npc['hp']=0
            self.npcs.append(npc)
    def add_driver(self,car,position,yaw,now):
        world=getattr(getattr(self,'event',None),'world',None)
        if (car.get('stationDuty') or car.get('patrolUrgency')) and world and not car.get('patrolDriverOut'):
            # Fire evacuation and EMS must use the dispatch roster too.
            officer=world.law.drivers[car['id']]
            if officer not in self.npcs:
                world.reset_resident_motion(officer)
                officer.update(position=position[:],navSafe=position[:],yaw=yaw,
                               stationOfficer=bool(car.get('stationDuty')),patrolOfficer=bool(car.get('patrol')))
                if car.get('patrol'):officer['home']=position[:]
                self.npcs.append(officer)
            return officer
        city=getattr(world,'city_life',None)
        if city:
            driver=city.displaced_driver(car,position,yaw,now)
            if driver is not None:return driver
        # Each original or reserve driver has a stable walking identity.
        # Police and civilian vehicle numbers overlap, their slots do not.
        from vehicle_service import driver_index
        slot=-200-driver_index(car)-11*car.get('driverGeneration',0)
        existing=next((n for n in self.npcs if n['slot']==slot),None)
        if existing is not None:return existing
        npc={'slot':slot,'nickname':'Fahrer','avatar':dict(car['avatar']),'driverCar':car['id'],
             'position':position[:],'home':position[:],'yaw':yaw,'stance':'walk','weapon':None,'hp':100,'life':1,'score':0,
             'target':None,'velocity':[0.,0.,0.],'moving':False,'trail':[],'route':0,'patrol_turn_until':0.,
             'next_action':now,'respawn':0.,'dead_at':None,'shot_seq':0,'shot':None,
             'hit_seq':0,'hit_zone':None,'hit_at':None,'injured_legs':[],'stagger_until':0.,
             'visit_building':None,'visit_elapsed':0.,'visit_after':math.inf,'visit_index':-1,'visit_wait':0.,'activity':None}
        ensure_driver_roam(npc,now)
        if car.get('police'):npc.update(police=True,nickname='Polizei')
        self.npcs.append(npc)
        return npc

    def sheltered(self,position):
        # A cheap floor-to-roof check for village visits. No raycasts or
        # per-actor collider rebuilds in the 20 Hz simulation.
        x,y,z=position
        for building in self.structure.rows.values():
            if not building['hp']:continue
            b,s=building['bounds']
            if b[0]<=x<=b[0]+s[0] and b[2]<=z<=b[2]+s[2] and b[1]<=y+1.5<b[1]+s[1]:return True
        return False

    def walking_pace(self,npc,chasing=False):
        legs=npc['injured_legs']
        pace=NPC_CHASE_SPEED if chasing else NPC_WALK_SPEED
        # Preserve combat timing and the existing injury-specific gait.
        if legs:return pace*(.65 if len(legs)==1 else .48)
        if chasing:return pace
        w=self.weather
        rain=w.get('rain',0.)
        slick=max(w.get('cover',0.),w.get('snow',0.)*.65)
        wet=w.get('wetness',0.)
        if not (rain or slick or wet) or self.sheltered(npc['position']):return pace
        # Individuals hurry to shelter in rain but take smaller, more
        # careful steps on slippery paths. Injuries always take priority.
        hurry=(.12+.02*(abs(npc['slot'])%5))*rain*(1-slick)
        return pace*(1+hurry-.21*slick-.035*wet)

    def roam_driver(self,npc,now,dt,players,blocked):
        p=npc['position'];npc.update(target=None,weapon=None,stance='walk',activity=None,velocity=[0.,0.,0.],moving=False)
        if now<npc['stagger_until']:return
        # Sleeping simulation outside every player's render neighbourhood
        # does not despawn the identity or change its position.
        if not any(math.hypot(p[0]-r['position'][0],p[2]-r['position'][2])<125 for r in players.values()):return
        if 'roamTurnAt' not in npc or 'roamYaw' not in npc or 'roamTurns' not in npc:
            ensure_driver_roam(npc,now)
        if now>=npc['roamTurnAt']:
            n=npc['roamTurns']+1;npc['roamTurns']=n
            npc['roamYaw']+=math.sin(n*2.39+abs(npc['slot']))*.85
            npc['roamTurnAt']=now+8.+(n%5)
        pace=self.walking_pace(npc)
        heading=npc['roamYaw']
        world=getattr(getattr(self,'event',None),'world',None)
        south=getattr(self.terrain,'doc',{}).get('south',150.)
        # Forward movement, local obstacle avoidance, no teleporting or
        # oscillation from alternating failed forward/backward steps.
        for offset in (0.,.75,-.75,1.55,-1.55,2.4,-2.4,math.pi):
            yaw=heading+offset;x=p[0]-math.sin(yaw)*pace*dt;z=p[2]-math.cos(yaw)*pace*dt
            q=[x,self.walk_height(x,z,p[1]),z]
            if abs(q[1]-p[1])>.301 or abs(x)>148.5 or not -148.5<=z<=south-1.5:continue
            if self.terrain is not None and self.terrain.water(x,z)>max(0.,q[1]+.05):continue
            if any(not r.get('vehicle') and math.hypot(x-r['position'][0],z-r['position'][2])<.65 for r in players.values()):continue
            if blocked(q):continue
            if getattr(world,'blast_fires',None) or getattr(world,'house_fires',None):
                goal=[p[0]-math.sin(yaw)*6.,p[1],p[2]-math.cos(yaw)*6.]
                if fire_step(world,npc,now,dt,goal,pace) is not None:return
            npc.update(position=q,yaw=math.atan2(math.sin(yaw),math.cos(yaw)),roamYaw=yaw,
                       velocity=[(q[i]-p[i])/dt for i in range(3)],moving=True)
            if offset:npc['roamTurnAt']=now+4.
            return
        npc['roamYaw']=heading+1.3;npc['roamTurnAt']=now+2.

    def hit_by_vehicle(self,npc,player,damage,now):
        if npc['hp']<=0 or now<npc.get('vehicleDownUntil',0.):return False
        defeated=self.damage_npc(npc,player,damage,now,'vehicle')
        npc.update(target=None,weapon=None,velocity=[0.,0.,0.],moving=False,activity=None,
                   vehicleDownAt=now,vehicleDownUntil=now+3.)
        return defeated

    def leave_shop(self,world,npc,now,dt):
        # Alarm overrides checkout, shopping and social routines. Keep the
        # employees at the assembly point until their workplace is usable.
        staff=npc.get('staffRole')
        workplace=npc.get('visit_building')
        if not getattr(world,'house_fires',None) and not npc.get('shopExit'):return False
        key=npc.get('shopExit') or workplace
        row=self.structure.rows.get(key)
        if not row or row['kind']!='shop':return False
        if key not in world.house_fires and (not npc.get('shopExit') or not staff or self.staff_station_open(npc)):
            npc.pop('shopExit',None)
            return False
        if not npc['hp']:return bool(staff and key in world.house_fires)
        door=row['door']
        x,y,z=npc['position']
        b,s=row['bounds']
        inside=b[0]-.25<=x<=b[0]+s[0]+.25 and b[2]-.25<=z<=b[2]+s[2]+.25
        if not staff and not inside and not npc.get('shopExit'):return False
        if staff:
            npc['vehicleEvadeReturn']=True
        npc.update(shopExit=key,visit_index=-1,visit_elapsed=0.,activity=None,dialogue=None,
                   socialUntil=0.,moving=False,velocity=[0.,0.,0.])
        side=door['side']
        if inside and row['hp']:
            self.set_door(row,True,now,world.players,world.solid_rows,world.body_box)
            goal=[door['front']+side*.85,0.,door['z']]
        else:
            lane=-69.7 if side==1 else -60.3
            goal=[lane,SIDEWALK_Y,door['z']+(3. if staff else -3.)]
            if not staff and math.hypot(x-lane,z-goal[2])<.7:
                npc.pop('shopExit',None)
                return False
        goal[1]=self.walk_height(goal[0],goal[2],y)
        pedestrian_step(world,npc,goal,dt,now,2.2,stop=.12,avoid_npcs=True)
        return True

    def staff_station_open(self,npc):
        counter=(self.park_parts if npc['staffRole']=='beach' else self.structure.parts).get(npc['staffStation'])
        x,y,z=npc['home']
        return bool(counter and counter['hp']>0 and self.walk_height(x,z)>=y-.005)

    def serve_customer(self,npc,players,solid_rows,now,dt):
        """Acknowledge one visible customer. Do not track players through walls."""
        yaw=npc['counterYaw']
        x,y,z=npc['position']
        npc['dialogue']=None
        if not npc.get('activity'):
            npc.pop('customer',None)
            return
        if now>=npc.get('lookForCustomer',0.):
            npc['lookForCustomer']=now+.4
            nearest=3.1
            customer=None
            for other in (*players.values(),*self.npcs):
                if (other is npc or other.get('hp',100)<=0 or other.get('vehicle') or
                        other.get('medicalInCar') or other.get('seat') or
                        other.get('slot',0)<0 and other.get('activity') not in ('purchase','cafe')):continue
                px,py,pz=other['position']
                dx,dz=px-x,pz-z
                if abs(py-y)>.4 or abs(dx)>nearest or abs(dz)>nearest:continue
                d=math.hypot(dx,dz)
                if d<.45 or d>=nearest or -dx*math.sin(yaw)-dz*math.cos(yaw)<.25*d:continue
                origin=(x,y+1.48,z)
                ray=(dx/d,(py-y)/d,dz/d)
                parts=local_solids(solid_rows,min(x,px),min(z,pz),max(x,px),max(z,pz))
                if any(prism_ray(origin,ray,part,d)<d-.12 for part in parts):continue
                customer=other.get('slot')
                npc['customerYaw']=math.atan2(-dx,-dz)
                nearest=d
            if customer!=npc.get('customer'):
                npc['customer']=customer
                if customer is not None and now>=npc.get('greetAfter',0.):
                    npc.update(greetAt=now,greetAfter=now+12.)
                else:npc.pop('greetAt',None)
        if npc.get('customer') is not None:
            yaw=npc['customerYaw']
            age=now-npc.get('greetAt',-math.inf)
            if .2<=age<2.1:
                npc['dialogue']={'beach':'Eine frische Kokosnuss?', 'cafe':'Was darf es sein?'}.get(npc['staffRole'],'Guten Tag!')
                if age<1.15:npc['activity']='wave'
        face_pedestrian_goal(npc,-math.sin(yaw),-math.cos(yaw),dt)

    def leave_unsafe_seat(self,world,npc,now,corridors,fires):
        seat=npc['seat']
        if not near_fire(world,npc['position'],seat,fires,.85):
            # A car passing outside a house must not wake its residents.
            if seat['id'] not in self.park_parts:return False
            traffic=world.traffic
            if not any(traffic.pedestrian_danger(npc['position'],c) is not None
                       and traffic.pedestrian_notice(world,npc,c,now) for c in corridors):return False
        if not world.stand_resident(npc,now):return False
        npc.update(activity='evade',socialUntil=0.,socialPartner=None,dialogue=None,
                   _seatUnsafeUntil=now+12.,publicRestAfter=now+12.)
        for field in ('publicChoice','publicPath','publicPause'):npc.pop(field,None)
        return True
    def door_clear(self,row,players,solid_rows,body_box):
        b,s=row['door']['bounds'];b=[b[0]-.25,b[1],b[2]];s=[s[0]+.5,s[1],s[2]]
        if getattr(self,'vehicle_blocked',lambda *_:False)(b,s):return False
        if any(overlap(b,s,*body_box(p['position'])) for p in [*players.values(),*(n for n in self.npcs if n['hp']>0)]):return False
        candidates=local_solids(solid_rows,b[0],b[2],b[0]+s[0],b[2]+s[2])
        return not any(not obj.get('kind') and overlap(b,s,*obj['bounds']) for obj in candidates)
    def set_door(self,row,opened,now,players,solid_rows,body_box):
        if row['door'].get('enabled') is False:
            return bool(opened and row['door'].get('openOnly'))
        if row['damage'].get(str(DOOR_INDEX),0)>=4:return opened
        if not opened and not self.door_clear(row,players,solid_rows,body_box):return False
        if row['door']['open']!=opened:
            row['door']['open']=opened;self.door_revision+=1
        if opened:self.door_hold[row['id']]=now+7.
        else:self.door_hold.pop(row['id'],None)
        return True
    def set_room_door(self,key,opened,now,players,solid_rows,body_box,*,automatic=False):
        part=self.structure.room_doors[key][opened]
        if self.structure.rows[part['building']]['roomDoors'][key] is part:return True
        b,s=part['bounds']
        if any(overlap(b,s,*body_box(a['position'])) for a in (*players.values(),*self.npcs)
               if not a.get('vehicle') and a.get('hp',100)>0):return False
        candidates=local_solids(solid_rows,b[0],b[2],b[0]+s[0],b[2]+s[2])
        if any((not obj.get('kind') or obj.get('furniture')) and overlap(b,s,*obj['bounds']) for obj in candidates):return False
        self.structure.pose_room_door(key,opened)
        self.door_revision+=1
        # A player can leave a room open. Only NPCs close behind themselves.
        if automatic and opened:self.door_hold[key]=now+7.
        else:self.door_hold.pop(key,None)
        return True
    def close_doors(self,now,players,solid_rows,body_box):
        for key,due in list(self.door_hold.items()):
            if key in self.structure.room_doors:
                if now>=due and not self.set_room_door(key,False,now,players,solid_rows,body_box):
                    self.door_hold[key]=now+1.
                continue
            row=self.structure.rows.get(key)
            if not row or row['damage'].get(str(DOOR_INDEX),0)>=4:
                self.door_hold.pop(key,None);continue
            if now>=due:
                if not self.set_door(row,False,now,players,solid_rows,body_box):self.door_hold[key]=now+1.
    def walk_height(self,x,z,reference=None):
        height=self.terrain.height(x,z) if self.terrain is not None else 0.
        for apron in (getattr(self,'police_apron',None),getattr(self,'fire_apron',None)):
            if not apron:continue
            b,s=apron
            if b[0]-.25<x<b[0]+s[0]+.25 and b[2]-.25<z<b[2]+s[2]+.25:
                height=max(height,b[1]+s[1])
        walk=sidewalk_height(x,z)
        if walk:height=max(walk,height)
        for row in self.structure.rows.values():
            b,s=row['bounds']
            if not b[0]-.25<=x<=b[0]+s[0]+.25 or not b[2]-.25<=z<=b[2]+s[2]+.25:continue
            top=row['door']['floor'] if row.get('fit',{}).get('nativeAccess') else b[1]+s[1]*.025
            candidates=building_walk_cell(self,row,x,z)
            for p in candidates:
                if p['bounds'][0][1]+p['bounds'][1][1]<=top+1e-7 and prism_overlap([x-.25,0.,z-.25],[.5,top,.5],p):
                    height=max(height,top);break
            if reference is not None:
                for p in candidates:
                    if p.get('nativeFloor') or 'stairAxis' in p:
                        height=max(height,native_support(p,x,z,reference+.30))
        for p in construction_tiles_at(self,x,z):
            if p.get('hp',100)>0:
                height=max(height,construction_support(p,x,z,(reference if reference is not None else height)+.30))
        medical=getattr(self,'medical',None)
        if medical and reference is not None:
            height=max(height,medical.interior_support(x,z,reference+.30))
        return height
    def market_walk_plan(self,building,entry):
        # Plan once per native market layout. Browse an actual intact shelf
        # and then stand on the CUSTOMER side of the real cashier station.
        floor=building['door']['floor'];b,size=building['bounds']
        colliders=self.structure.colliders[building['id']]
        # A single search samples thousands of positions at one floor.
        # Bin the measured fixtures by XZ and expand by the walker's half
        # width. Only this plan owns the bins, so edits cannot leave stale
        # shelves or door positions in a later route.
        cells={}
        for part in colliders:
            p,d=part['bounds']
            if p[1]>=floor+1.6+1e-8 or p[1]+d[1]<=floor+.015-1e-8:continue
            for i in range(math.floor(p[0]-.25),math.floor(p[0]+d[0]+.25)+1):
                for j in range(math.floor(p[2]-.25),math.floor(p[2]+d[2]+.25)+1):
                    cells.setdefault((i,j),[]).append(part)
        # Cache only for this search. Revisited edge samples and shelf
        # and register searches share the exact same fixed floor layout.
        @cache
        def clear(p):
            x,z=p
            if not b[0]+.36<x<b[0]+size[0]-.36 or not b[2]+.36<z<b[2]+size[2]-.36:return False
            parts=cells.get((math.floor(x),math.floor(z)),())
            for part in parts:
                lo,d=part['bounds']
                if x+.25<lo[0] or x-.25>lo[0]+d[0] or z+.25<lo[2] or z-.25>lo[2]+d[2]:continue
                if prism_overlap((x-.25,floor+.015,z-.25),(.5,1.585,.5),part):return False
            return True
        @cache
        def segment(a,c):
            # The source is reachable. Reject a blocked endpoint before
            # sampling the edge, including repeated approaches to shelves.
            if not clear(c):return False
            n=max(1,math.ceil(math.dist(a,c)/.14))
            for i in range(1,n):
                if not clear((a[0]+(c[0]-a[0])*i/n,a[1]+(c[1]-a[1])*i/n)):return False
            return True
        step=.45
        @cache
        def point(q):return (entry[0]+q[0]*step,entry[2]+q[1]*step)
        start=(0,0);prev={start:None};queue=deque([start])
        if not clear(point(start)):return None
        while queue and len(prev)<3200:
            node=queue.popleft()
            for dx,dz in ((1,0),(-1,0),(0,1),(0,-1)):
                nxt=(node[0]+dx,node[1]+dz)
                if nxt not in prev and segment(point(node),point(nxt)):
                    prev[nxt]=node;queue.append(nxt)
        def path(a,c):
            # A bounded second BFS from the previous stop; all nodes belong
            # to the same connected physical walkable component.
            seen={a:None};todo=deque([a])
            while todo and c not in seen:
                node=todo.popleft()
                for dx,dz in ((1,0),(-1,0),(0,1),(0,-1)):
                    q=node[0]+dx,node[1]+dz
                    if q in prev and q not in seen and segment(point(node),point(q)):
                        seen[q]=node;todo.append(q)
            if c not in seen:return []
            route=[c]
            while route[-1]!=a:route.append(seen[route[-1]])
            route.reverse()
            out=[]
            for q in route[1:]:
                v=point(q);out.append([v[0],floor,v[1]])
            return out
        reachable=[(node,*point(node)) for node in prev]
        def target(parts,customer=False):
            choices=[]
            for part in parts:
                p,d=part['bounds'];center=(p[0]+d[0]/2,p[2]+d[2]/2)
                staff=part.get('staffTarget')
                for node,x,z in reachable:
                    if x<p[0]-1 or x>p[0]+d[0]+1 or z<p[2]-1 or z>p[2]+d[2]+1:continue
                    gap=math.hypot(max(p[0]-x,0.,x-p[0]-d[0]),max(p[2]-z,0.,z-p[2]-d[2]))
                    if not .40<=gap<=.95:continue
                    if customer and staff and (x-center[0])*(staff[0]-center[0])+(z-center[1])*(staff[2]-center[1])>=0:continue
                    if customer and staff and math.hypot(x-staff[0],z-staff[2])<1.10:continue
                    cost=math.hypot(x-entry[0],z-entry[2])
                    choices.append((cost,node,center))
            return min(choices,default=None)
        parts=[p for p in self.structure.by_building[building['id']] if p.get('furniture') and p['hp']>0]
        browse=target([p for p in parts if p['type'] in ('shelf','chiller')])
        checkout=target([p for p in parts if p['type']=='checkout'],True)
        if not browse or not checkout:return None
        _,shop,face=browse;_,pay,register=checkout
        a=path(start,shop);bpath=path(shop,pay);back=path(pay,start)
        if not a or not bpath or not back:return None
        return (a,bpath,back,face,register)

    def native_visit_route(self,building,lane,*,commute=False):
        # Derive a round trip from the measured actual entrance and an
        # accessible ground-floor point, rather than a guessed room center.
        d=building['door'];side=d['side'];front=d['front'];z=d['z']
        leaf=d['bounds'][0][0]+d['bounds'][1][0]/2
        outside=[front+side*1.1,0.,z]
        def ground(x,z):return [x,self.walk_height(x,z,d['floor']),z]
        outside=ground(outside[0],z)
        def clear(p,radius=.25):
            x,y,z=p
            if abs(y-d['floor'])>=.30:return False
            # Scheduled round trips must also clear the return corner after
            # the arrival tolerance. Test a wider footprint and denser samples
            # once at load time; keep the original occasional visits unchanged.
            body=[x-radius,y+.015,z-radius]
            for part in building_walk_cell(self,building,x,z):
                b,s=part['bounds']
                if x+radius<b[0] or x-radius>b[0]+s[0] or z+radius<b[2] or z-radius>b[2]+s[2]:continue
                if walker_overlap(body,(2*radius,1.585,2*radius),part):return False
            return True
        def segment(a,b,radius=.25):
            count=max(1,math.ceil(math.hypot(a[0]-b[0],a[2]-b[2])/(.04 if commute else .10)))
            return all(clear(ground(a[0]+(b[0]-a[0])*i/count,a[2]+(b[2]-a[2])*i/count),radius) for i in range(count+1))
        inside=next((q for depth in (.85,.65,.45) if segment(outside,q:=ground(leaf-side*depth,z))),None)
        if inside is None:return []
        b,s=building['bounds']
        # The route always used only the first valid candidate. Stop here
        # rather than tracing up to 19 unused paths under the world lock.
        for depth in (1.7,1.4,1.1,.85):
            for dz in (0.,.55,-.55,1.,-1.):
                q=ground(leaf-side*depth,z+dz)
                if b[0]+.35<=q[0]<=b[0]+s[0]-.35 and b[2]+.35<=q[2]<=b[2]+s[2]-.35 and segment(inside,q,.275 if commute else .25):
                    at=ground(lane,z)
                    return [at,outside,inside,q,inside,outside,at]
        if commute:
            # There is a verified entrance but no roomy interior stop.
            # Visit the foyer (a short reversible trip); the market still
            # replaces this with the authored shelf/register plan.
            at=ground(lane,z)
            return [at,outside,inside,inside,inside,outside,at]
        return []

    def visit_route(self,npc):
        building=self.structure.rows.get(npc['visit_building'])
        if not building or building['door'].get('usable') is False:return None,[]
        world=getattr(getattr(self,'event',None),'world',None)
        if not building['hp'] or building['id'] in getattr(world,'house_fires',()):
            npc.update(visit_index=-1,visit_elapsed=0.,visit_wait=0.)
            return None,[]
        d=building['door'];x,z,side=d['front'],d['z'],d['side'];lane=npc['home'][0]
        basic=[[lane,0.,z],[x+side*1.8,0.,z],[x-side*2.,0.,z],[x-side*2.8,0.,z+1.2],[x-side*2.,0.,z],[x+side*1.8,0.,z],[lane,0.,z]]
        if building.get('fit',{}).get('nativeAccess'):
            cached=npc.get('nativeVisitPlan')
            stamp=tuple(sorted(building['damage'].items()))
            if cached is None or (npc['visit_index']<0 and npc.get('nativeVisitStamp')!=stamp):
                cached=self.native_visit_route(building,lane,commute=npc.get('dailyRouteProbe',False));npc['nativeVisitPlan']=cached;npc['nativeVisitStamp']=stamp
            basic=cached
            if not basic:return building,[]
        if building.get('modelKey')=='shop-a' and building.get('fit',{}).get('nativeAccess'):
            # Retain this plan for an entire visit to keep waypoint indices
            # stable even if somebody damages a fixture during shopping.
            cache=npc.get('marketPlan')
            if cache is None:
                entry=basic[2]
                pool=getattr(self,'navigation_workers',None)
                if pool and pool.count and not pool.unavailable:
                    stamp=(building['id'],tuple(entry),tuple(sorted(building['damage'].items())))
                    pending=npc.get('marketSearch')
                    if pending and pending[0]!=stamp:
                        pending[1].cancel();npc.pop('marketSearch',None);pending=None
                    if pending is None:
                        future=pool.market(self,building,entry)
                        if future is None:
                            return building,[]
                        npc['marketSearch']=(stamp,future)
                        return building,[]
                    if not pending[1].done():return building,[]
                    npc.pop('marketSearch',None)
                    try:plan=pending[1].result()['path']
                    except Exception:
                        pool.fallbacks+=1;plan=None
                else:plan=self.market_walk_plan(building,entry)
                if plan:
                    a,c,back,face,register=plan
                    route=basic[:3]+a+c+back+basic[-2:]
                    cache=(route,{2+len(a):('browse',face),2+len(a)+len(c):('purchase',register)},(2,len(route)-2))
                else:cache=(basic,{3:('browse',None)},(2,5))
                npc['marketPlan']=cache
            npc['visitActions']=cache[1];npc['visitDoors']=cache[2]
            return building,cache[0]
        npc['visitActions']={3:('visit',None)};npc['visitDoors']=(2,5)
        return building,basic

    def social_step(self,now,players,solid_rows):
        # Only the authored live world uses the social schedule. No new
        # avatar instances, network services or external AI dependency.
        civilians=[n for n in self.npcs if n['hp']>0 and not any(n.get(k) for k in ('staffRole','builderRole','hospitalRole','driverCar','patrolOfficer','stationOfficer','eventRole','maintenanceRole','busGuest','medicalState','repairJob','target','weapon','vehicleDownAt','publicChoice','publicSwim','publicDrink','volley','gunfire'))
                   and (not getattr(self,'life',None) or self.life.can_social(n))
                   and now>=n.get('vehicleEvadeUntil',0.) and n.get('vehicleEvadingAt')!=now and n.get('fireEvadingAt')!=now and n.get('visit_index',-1)<0 and any(math.dist(n['position'],p['position'])<30 for p in players.values())]
        by_slot={n['slot']:n for n in civilians}
        for n in self.npcs:
            mate=by_slot.get(n.get('socialPartner'))
            if n.get('socialPartner') is not None and (n['slot'] not in by_slot or not mate or mate.get('socialPartner')!=n['slot'] or now>=n.get('socialUntil',0.) or math.dist(n['position'],mate['position'])>3.):
                n.update(socialPartner=None,socialUntil=0.,socialNext=now+28.+abs(n['slot'])%11,dialogue=None)
        # Finish a conversation already in progress, but in heavy weather
        # people keep walking rather than stopping out in the open.
        showers=max(self.weather.get('rain',0.),self.weather.get('snow',0.))
        available=[n for n in civilians if n.get('socialPartner') is None and now>=n.get('socialNext',0.)
                   and (showers<.55 or self.sheltered(n['position']))]
        solids=None
        for i,a in enumerate(available):
            if a.get('socialPartner') is not None:continue
            for b in available[i+1:]:
                if b.get('socialPartner') is not None:continue
                d=math.dist(a['position'],b['position'])
                if not 1.05<d<2.6 or abs(a['position'][1]-b['position'][1])>.30:continue
                origin=[a['position'][0],a['position'][1]+1.3,a['position'][2]]
                direction=[(b['position'][j]-a['position'][j])/d for j in range(3)]
                world=getattr(getattr(self,'event',None),'world',None)
                if solids is None:
                    solids=world.collision_solids() if world is not None else list(solid_rows())
                # Short conversations only need solids along the sight ray,
                # not every room, building and floor in the world.
                end=[origin[k]+direction[k]*d for k in range(3)]
                candidates=(solids.nearby(min(origin[0],end[0])-.001,min(origin[2],end[2])-.001,
                                          max(origin[0],end[0])+.001,max(origin[2],end[2])+.001)
                            if hasattr(solids,'nearby') else solids)
                if any(prism_ray(origin,direction,o,d)<d-.15 for o in candidates):continue
                parks=getattr(world,'park_life',None)
                together=parks and a.get('dailyPlace') in parks.parks and a.get('dailyPlace')==b.get('dailyPlace')
                lines=(('Wie ist das Wasser heute?', 'Die Wellen sind schön ruhig.') if together and a['dailyPlace']=='beach-east' else
                       ('Schön, dich im Park zu sehen!', 'Ja, lass uns eine Runde gehen.') if together and parks.friend(a['slot'],b['slot']) else
                       ('Ein schöner Platz für eine Pause.', 'Hier ist es wirklich angenehm.') if together else
                       GREETINGS[(int(now//11)+a['slot']+b['slot'])%len(GREETINGS)])
                a.update(socialPartner=b['slot'],socialUntil=now+5.5,socialStart=now,socialLeader=True,socialLine=lines[0])
                b.update(socialPartner=a['slot'],socialUntil=now+5.5,socialStart=now,socialLeader=False,socialLine=lines[1])
                break
    def install_construction(self,profiles,occupied=()):
        """Choose a flat roadside parcel without modifying user builds or terrain."""
        self.construction=None;self._cabin_states=None
        required={'construction-frame','construction-excavator','construction-fence','construction-cabin'}
        if self.terrain is None or not profiles or set(profiles)!=required:return
        # The parcel lies on the village's east side, just south of the
        # country road. Alternative parcels preserve pre-existing builds.
        taken=list(occupied)+[r['bounds'] for r in self.structure.rows.values()]
        for x,z in ((-30.,-66.),(-17.,-66.),(-3.,-66.),(-30.,-26.),(-15.,-26.),(0.,-26.)):
            bounds=[[x,0.,z],[46.,24.,36.]]
            b,d=bounds
            if any(overlap(b,d,*box) for box in taken):continue
            if self.terrain.max_height(b,d)>.025:continue
            if any(self.terrain.water(xx,zz)>0 for xx in (x,x+23,x+46) for zz in (z,z+18,z+36)):continue
            # Do not place a construction parcel on the asphalt or sidewalk.
            road_hit=False
            for road in self.terrain.doc.get('roads',()):
                margin=road['width']/2+.8
                for a,c in zip(road['points'],road['points'][1:]):
                    n=max(1,math.ceil(math.dist(a,c)))
                    if any(x-margin<a[0]+(c[0]-a[0])*i/n<x+46+margin and z-margin<a[1]+(c[1]-a[1])*i/n<z+36+margin for i in range(n+1)):
                        road_hit=True;break
                if road_hit:break
            if road_hit:continue
            if any(r['x']-r['w']/2<x+46 and x<r['x']+r['w']/2 and z<r['z']+r['d']/2 and z+36>r['z']-r['d']/2 for r in ROADS):continue
            # Check hiking trails as well, so the existing path remains open.
            from free_terrain import trail_distance
            if any(trail_distance(xx,zz)<2.2 for xx in (x,x+23,x+46) for zz in (z,z+18,z+36)):continue
            parts=[]
            def part(asset,cx,cz,yaw=0.):
                spec=profiles[asset];w,h,l=spec['size']
                # Uniform scale measured from the exact authored GLB.
                c,si=abs(math.cos(yaw)),abs(math.sin(yaw))
                width=c*w+si*l;depth=si*w+c*l
                pos=[cx,.015,cz]
                box=[[cx-width/2,pos[1],cz-depth/2],[width,h,depth]]
                parts.append({'id':'construction:'+str(len(parts)),'asset':asset,'position':pos,'yaw':yaw,
                              'scale':spec['scale'],'hash':spec['nativeHash'],'bounds':box,'hp':100})
            part('construction-frame',x+16.3,z+15.0)
            part('construction-excavator',x+36.3,z+14.5,0.)
            part('construction-cabin',x+36.0,z+29.5)
            # Authored modular mesh panels share one asset. Distribute panels
            # continuously and leave a truck-width opening toward the road.
            fence=profiles['construction-fence']['size'][0]
            def line(length,cx,cz,yaw,gap=None):
                n=max(1,math.ceil(length/max(.1,fence-.12)))
                for i in range(n):
                    offset=-length/2+(i+.5)*length/n
                    if gap is not None and abs(offset-gap)<3.8+fence/2:continue
                    part('construction-fence',cx+math.cos(yaw)*offset,cz-math.sin(yaw)*offset,yaw)
            # North gate aligned with the clear machine lane east of the frame.
            # Additional east opening leaves another access/exit route.
            line(44.,x+23.,z+1.,gap=13.5,yaw=0.)
            line(44.,x+23.,z+35.,yaw=0.)
            line(34.,x+1.,z+18.,yaw=math.pi/2)
            line(34.,x+45.,z+18.,gap=3.5,yaw=math.pi/2)
            if any(any(p['bounds'][0][i]<b[i]-.10 or p['bounds'][0][i]+p['bounds'][1][i]>b[i]+d[i]+.10 for i in range(3)) for p in parts):continue
            # Preserve saved tree health in SQLite. Only the current plot's
            # tree presentation/obstruction is suppressed on this instance.
            for key,row in list(self.rows.items()):
                if row['kind']=='tree' and overlap(*row['bounds'],*bounds):
                    self.rows.pop(key);self.regrow_at.pop(key,None)
            excavator=next(p for p in parts if p['asset']=='construction-excavator')
            parts=[p for p in parts if p is not excavator]
            colliders=[];cabin_doors=None
            for p in parts:
                profile=profiles['construction-cabin'].get('cabinProfile') if p['asset']=='construction-cabin' else None
                if profile:
                    origin=p['position']
                    def move(box):
                        b,d=box
                        return [[round(b[i]+origin[i],5) for i in range(3)],d[:]]
                    def tiles(groups):
                        return [{'id':p['id']+':cabin:'+str(i),'kind':'construction-part','asset':p['asset'],
                                 'hp':100,'constructionTile':True,'cabinTile':True,'bounds':move(g['bounds']),
                                 'pieces':[{'bounds':move(piece['bounds']),**{key:True for key in ('cabinTread','cabinWalk') if piece.get(key)}} for piece in g['pieces']]}
                                for i,g in enumerate(groups)]
                    states=[profile['closed'],profile['opened']]
                    if profile.get('upper'):states.extend([profile['upperOpened'],profile['bothOpened']])
                    self._cabin_states=tuple(tiles(state) for state in states)
                    colliders.extend(self._cabin_states[0])
                    cabin_doors={}
                    for key,door in [('lower',profile)]+([('upper',profile['upper'])] if profile.get('upper') else []):
                        triggers=[]
                        for box in door['bounds']:
                            b,d=move(box)
                            triggers.append([[v-.12 for v in b],[v+.24 for v in d]])
                        cabin_doors[key]={'enabled':True,'open':False,'bounds':triggers[0],'triggers':triggers,
                                         'axis':door['axis'],'side':door['side'],'motion':door['motion'],
                                         'names':door.get('names',['door_lower']),'repairs':door.get('repairs',[]),
                                         'elevated':key=='upper','label':'Container Obergeschoss' if key=='upper' else 'Container Erdgeschoss'}
                    p['cabinDoor']=True
                    continue
                if p['asset']!='construction-frame':
                    colliders.append({'id':p['id'],'kind':'construction-part','asset':p['asset'],'bounds':p['bounds'],'hp':100});continue
                origin=p['position']
                def moved(box):
                    b,d=box
                    return [[round(b[i]+origin[i],5) for i in range(3)],d[:]]
                # Frame is authored upright at yaw=0. Only its physical tiles
                # collide, so the open bays remain genuinely traversable.
                for i,group in enumerate(profiles['construction-frame']['collisionGroups']):
                    colliders.append({'id':p['id']+':tile:'+str(i),'kind':'construction-part','hp':100,'constructionTile':True,
                                      'bounds':moved(group['bounds']),
                                      'pieces':[{'bounds':moved(piece['bounds'])} for piece in group['pieces']]})
            self.construction={'id':'village-construction','kind':'construction-site','bounds':bounds,'hp':100,
                               'parts':parts,'excavator':excavator,'colliders':colliders,'gates':[[x+36.5,0.,z+1.],[x+45.,0.,z+14.5]],'label':'Baustelle'}
            if cabin_doors:
                self.construction['doors']=cabin_doors
                self.construction['door']=cabin_doors['lower'] # backward-compatible lower entrance
            self.rows[self.construction['id']]=self.construction
            print('Original construction site placed:',x,z,len(parts),'parts',flush=True)
            return
        print('Construction site not placed: no free level roadside parcel; existing builds preserved',flush=True)

    def fall_fence(self,p,sign):
        if p.get('fallSign'):return
        sign=1 if sign>=0 else -1
        p['fallSign']=sign
        x,y,z=p['position'];angle=p['yaw'];b,d=p['bounds']
        co,si=abs(math.cos(angle)),abs(math.sin(angle))
        width=d[0] if co>=si else d[2]
        depth=d[1]
        cx=x+math.sin(angle)*sign*depth/2;cz=z+math.cos(angle)*sign*depth/2
        w=co*width+si*depth;l=si*width+co*depth
        box=[[cx-w/2,y,cz-l/2],[w,.12,l]]
        # Low, traversable contact surface; no active rigid-body budget.
        self.construction['colliders'].append({'id':p['id']+':fallen','kind':'construction-part',
            'asset':'construction-fence','fallenFence':True,'hp':100,'constructionTile':True,
            'bounds':box,'pieces':[{'bounds':box}]})

    def cabin_colliders(self,opened,which='lower'):
        if not self._cabin_states:return []
        doors=self.construction.get('doors',{})
        lower=opened if which=='lower' else doors.get('lower',self.construction.get('door',{})).get('open',False)
        upper=opened if which=='upper' else doors.get('upper',{}).get('open',False)
        return self._cabin_states[int(lower)+2*int(upper)]

    def set_cabin_door(self,opened,which='lower'):
        site=self.construction
        site['colliders']=[p for p in site['colliders'] if not (p.get('asset')=='construction-cabin' and p.get('constructionTile'))]+self.cabin_colliders(opened,which)
        doors=site.get('doors',{'lower':site['door']})
        doors={**doors,which:{**doors[which],'open':opened}}
        site['doors']=doors;site['door']=doors['lower']
        self.door_revision+=1

    def construction_solids(self):
        rows=(getattr(self,'construction',None) or {}).get('colliders',())
        if getattr(self,'world_damage',None):rows=self.world_damage.construction_rows(rows)
        yield from (p for p in rows if p['hp']>0)

    def solids(self):
        yield from (row for row in self.rows.values() if row['kind']=='tree' and row['hp']>0)
        yield from self.structure.solids()
        yield from self.construction_solids()
        park=self.world_damage.park_solids() if getattr(self,'world_damage',None) else getattr(self,'park_parts',{}).values()
        yield from (p for p in park if p['hp']>0)
    def targets(self,origin,reach):
        yield from (row for row in self.rows.values() if row['kind']=='tree' and row['hp']>0)
        yield from self.structure.targets(origin,reach)
    def snapshot(self):
        server_time=max(self.motion_time,self.clock())
        return [{**{k:r[k] for k in ('slot','nickname','avatar','position','yaw','stance','weapon','hp','life','score','shot_seq','shot','velocity','moving')},'motionTime':self.motion_time,'serverTime':server_time,'motionTrail':list(r['trail']),'motionReset':r.get('motionReset',0),'eventRole':r.get('eventRole'),'maintenanceRole':r.get('maintenanceRole'),**({'builderRole':r['builderRole']} if r.get('builderRole') else {}),
                 **({'rebuildPhase':r['rebuildPhase']} if r.get('rebuildPhase') and r.get('activity')=='repair' else {}),
                 **({'roadRepair':True} if r.get('roadRepair') and r.get('activity')=='repair' else {}),
                 **melee_pose(r,server_time),**hit_fields(r,server_time),'wounds':list(r.get('wounds',[])),
                 **({'seat':r['seat']} if r.get('seat') else {}),
                 **({'swimming':True} if r.get('swimming') else {}),
                 **({'volleyBall':r['volleyBall']} if 'volleyBall' in r else {}),
                 **({'volleyContact':r['volley']['contact']} if r['activity']=='volleyHit' and 'volley' in r else {}),
                 **({'drinkStart':r['drinkStart']} if 'drinkStart' in r and (r.get('publicDrink') or r['activity']=='serveDrink') else {}),
                 **({'dailyRoutine':r['dailyRoutine'],'dailyPlace':r.get('dailyPlace')} if 'dailyRoutine' in r else {}),
                 'injuredLegs':list(r['injured_legs']),'activity':r['activity'],'dialogue':r.get('dialogue'),'staffRole':'police' if r.get('police') else r.get('staffRole'),'hospitalRole':r.get('hospitalRole'),'driverCar':r.get('driverCar'),'medicalState':r.get('medicalState'),
                 'vehicleEvadeAge':max(0.,server_time-r['vehicleEvadeAt']) if r.get('activity')=='evade' and r.get('vehicleEvadeAt') is not None else None,
                 'vehicleDownAge':max(0.,server_time-r['vehicleDownAt']) if r.get('vehicleDownAt') is not None and server_time<r.get('vehicleDownUntil',0.) else None,
                 **({'driverEjection':{**{k:v for k,v in r['driverEjection'].items() if k!='at'},'age':max(0.,server_time-r['driverEjection']['at'])}}
                    if r.get('driverEjection') and server_time<r['driverEjection']['at']+r['driverEjection']['duration'] else {}),
                 'vehicleDownRemaining':max(0.,r.get('vehicleDownUntil',0.)-server_time)} for r in self.npcs if r['hp']>0]
    def corpses(self,now):
        medical=getattr(self,'medical',None)
        return [{**{k:r[k] for k in ('slot','nickname','avatar','position','yaw','stance','hp','life')},
                 'position':medical.carry_pose(r,now) or r['position'] if medical else r['position'],
                 'yaw':medical.load_yaw if medical and medical.carry_pose(r,now) is not None else r['yaw'],
                 'weapon':None,'dead':True,'deadAge':max(0.,now-r['dead_at']),**hit_fields(r,now),'wounds':list(r.get('wounds',[])),'staffRole':'police' if r.get('police') else r.get('staffRole'),'hospitalRole':r.get('hospitalRole'),'driverCar':r.get('driverCar'),'medicalState':r.get('medicalState'),'eventRole':r.get('eventRole'),'maintenanceRole':r.get('maintenanceRole'),**({'builderRole':r['builderRole']} if r.get('builderRole') else {})}
                for r in self.npcs if r['hp']<=0 and r['dead_at'] is not None and not r.get('medicalInCar') and (r.get('medicalState') in ('waiting','loading','onsite') or not r.get('medicalState') and now-r['dead_at']<NPC_CORPSE_SECONDS)]
    def persist_tree_damage(self,rows):
        # Vehicle contact can damage several trees in a single simulation
        # step. Batch their already-calculated RAM states into one transaction.
        updates=[(r['hp'],self.regrow_at.get(r['id']),r['id']) for r in rows]
        if not updates:return
        with closing(sqlite3.connect(self.path)) as db,db:
            db.executemany('UPDATE village_state SET hp=?,regrow_at=? WHERE id=?',updates)

    def damage_tree(self,row,damage,fall_yaw=None,*,persist=True):
        if row['kind']!='tree':return 'Gebaeude'
        hp=max(0,row['hp']-damage)
        due=self.regrow_at.get(row['id']) if hp==0 and row['hp']==0 else self.wall_clock()+TREE_REGROW_SECONDS if hp==0 else None
        if persist:
            with closing(sqlite3.connect(self.path)) as db,db:
                db.execute('UPDATE village_state SET hp=?,regrow_at=? WHERE id=?',(hp,due,row['id']))
        if hp==0 and row['hp']>0:
            # Both shots and vehicle impacts share the same falling event.
            self.tree_revision+=1
            row['fallYaw']=math.remainder(fall_yaw,2*math.pi) if isinstance(fall_yaw,(int,float)) and math.isfinite(fall_yaw) else 0.
            row['fallAt']=self.clock()
        row['hp']=hp
        if due is not None:self.regrow_at[row['id']]=due
        return 'Baum gefaellt' if not hp else 'Baum beschaedigt'
    def regrow(self,occupied):
        """Use persistent real-world time, checking only once per second.
        A due tree waits until its original trunk volume is empty."""
        now=self.wall_clock()
        if now<self.next_regrow_check:return False
        self.next_regrow_check=now+1
        due=[key for key,when in self.regrow_at.items() if when<=now and not self.rows[key].get('clearStump')]
        if not due:return False
        boxes=list(occupied)
        ready=[key for key in due if not any(overlap(*self.rows[key]['bounds'],*box) for box in boxes)]
        if not ready:return False
        with closing(sqlite3.connect(self.path)) as db,db:
            db.executemany('UPDATE village_state SET hp=100,regrow_at=NULL WHERE id=?',((key,) for key in ready))
        for key in ready:
            self.rows[key]['hp']=100;self.rows[key].pop('fallYaw',None);self.rows[key].pop('fallAt',None)
            del self.regrow_at[key]
        self.tree_revision+=1
        return True
    def damage_npc(self,npc,player,damage,now,zone='torso',*,weapon=None,direction=None):
        # Gameplay-only damage states and animation triggers.
        if npc['hp']<=0:return False
        world=getattr(getattr(self,'event',None),'world',None)
        resident=self.residents.get(npc['slot'])
        if getattr(self,'life',None):self.life.pause(npc,now)
        if resident and resident.state:resident.interrupt(npc,now)
        elif world is not None and npc.get('seat'):world.stand_resident(npc,now,forced=True)
        npc['hit_seq']+=1;npc['hit_zone']=zone;npc['hit_at']=now
        unarmed=weapon in MELEE
        critical=zone=='head' and not unarmed and weapon!='shotgun'
        npc['hp']=0 if critical else max(0,npc['hp']-damage)
        if not unarmed and zone in ('left-leg','right-leg') and zone not in npc['injured_legs']:
            npc['injured_legs'].append(zone)
        if weapon!='fire':npc['stagger_until']=now+(.43 if weapon=='kick' else .24)
        apply_impact(world,npc,weapon,direction,damage,now)
        public=getattr(world,'public_life',None)
        if public and npc.get('volley'):public.match.interrupt(npc,now)
        if public and npc.get('publicDrink'):public.bar.cancel(npc,now)
        wet=bool(public and public.in_water(npc))
        if public and npc.get('publicSwim') and (not wet or not npc['hp']):
            public.stop_swim(npc)
        if not npc['hp']:
            for key in ('publicPath','publicChoice','publicPause','publicStandAt','publicCover'):
                npc.pop(key,None)
            npc.update(target=None,weapon=None,respawn=now+15,dead_at=now,shot=None,velocity=[0.,0.,0.],moving=False)
            medical=getattr(self,'medical',None)
            if npc.get('eventRole'):npc['respawn']=math.inf
            # The ambulance only has land routes. A casualty offshore uses
            # the ordinary timed respawn at their dry home point.
            elif medical and not wet:medical.enqueue(npc,now)
            return True
        # A burn must not arm a bystander or interrupt escape with a stagger.
        if weapon=='fire' or wet:return False
        # Civilian employees stay unarmed and do not become training opponents.
        if npc.get('builderRole') or npc.get('staffRole') or npc.get('hospitalRole') or npc.get('driverCar') or npc.get('patrolOfficer') or npc.get('stationOfficer') or npc.get('eventRole') or npc.get('maintenanceRole') or zone=='vehicle':return False
        if npc['target']!=player:npc['next_action']=now+1.0
        # An unarmed exchange should not conjure a firearm. Civilians above
        # stay out of combat, others disengage after a short chase.
        if unarmed and not npc.get('weapon'):
            npc.update(target=player,weapon=None,retaliateUntil=now+7.)
        else:
            npc.pop('retaliateUntil',None)
            npc.update(target=player,weapon='pistol')
        return False
    def tick(self,now,players,blocked,ray_box,solid_rows,body_box,spawn):
        # Requests may arrive in bursts; advance NPC simulation at a stable 20 Hz.
        elapsed=max(0.,min(1.,now-self.last_tick));self.last_tick=now
        # The scheduled 20 Hz server must never do a full second of old
        # pathfinding/recovery while it holds the global control lock.
        # In normal operation this still advances exactly one 50 ms step.
        # Only after an overload do we drop stale simulation debt; nearby
        # clients interpolate from the latest authoritative pose.
        world=getattr(getattr(self,'event',None),'world',None)
        realtime=bool(getattr(world,'_simulation_active',False))
        max_steps=2 if realtime else 21
        self.motion_accumulator=min(NPC_STEP*max_steps if realtime else 1.05,
                                    self.motion_accumulator+elapsed)
        count=0
        while self.motion_accumulator+1e-8>=NPC_STEP and count<max_steps:
            self.motion_accumulator=max(0.,self.motion_accumulator-NPC_STEP)
            self.motion_time=max(self.motion_time,now-self.motion_accumulator)
            self._step(self.motion_time,NPC_STEP,players,blocked,ray_box,solid_rows,body_box,spawn)
            self.close_doors(self.motion_time,players,solid_rows,body_box)
            # Keep the authoritative short trajectory, including turns and stops.
            # Clients can recover missing intermediate positions from the next poll.
            for npc in self.npcs:
                if npc['hp']<=0:continue
                p=npc['position'];speed=math.hypot(npc['velocity'][0],npc['velocity'][2])
                sample=[self.motion_time,*p,npc['yaw'],speed]
                npc['trail'].append(sample)
                if len(npc['trail'])>NPC_TRAIL_LENGTH:del npc['trail'][:-NPC_TRAIL_LENGTH]
            count+=1
    def _step(self,now,dt,players,blocked,ray_box,solid_rows,body_box,spawn):
        world=getattr(getattr(self,'event',None),'world',None)
        showers=max(self.weather.get('rain',0.),self.weather.get('snow',0.))
        evading=set()
        life=getattr(self,'life',None)
        if life:life.begin_step()
        hours=(world.day.wall()+world.day.offset)*24/self.day_seconds if world is not None and (self.residents or life) else 0.
        city=getattr(world,'city_life',None)
        public=getattr(world,'public_life',None)
        shuttle=getattr(getattr(world,'public_transit',None),'express',None)
        if shuttle and shuttle.guests:shuttle.guests.tick(now)
        if city:
            city.refresh(now,hours)
            city.visit_tick(now)
        if world is not None:
            # At most two new expensive avoidance plans per fixed NPC step;
            # existing movement, perception and contacts are never skipped.
            world.traffic._evadePlanBudget=2
            corridors=world.traffic.moving_vehicle_corridors()
            fires=active_fires(world,now)
            for n in self.npcs:
                if n.get('driverEjection') and now<n.get('vehicleDownUntil',0.):continue
                # The swim route owns both the shallows and deep water.
                # Land avoidance and recovery must never select the seabed.
                if public and public.in_water(n):
                    # The existing swim route owns the entire return to shore.
                    if n.get('gunfire'):
                        n['publicSwim']['path'].clear()
                        if now>=n['gunfire']['until']:n.pop('gunfire')
                    continue
                if n.get('seat') and self.leave_unsafe_seat(world,n,now,corridors,fires):
                    evading.add(n['slot'])
                if n.get('seat'):
                    if not n.get('gunfire'):continue
                    if not gunfire_step(world,n,now,dt):continue
                    evading.add(n['slot'])
                elif (corridors or n.get('vehicleEvadeGoal') is not None) and world.traffic.pedestrian_evade(world,n,now,dt,corridors):
                    evading.add(n['slot'])
                elif fires and fire_step(world,n,now,dt) is not None:
                    evading.add(n['slot'])
                elif n.get('gunfire') and gunfire_step(world,n,now,dt):
                    evading.add(n['slot'])
                elif n.get('busYield') and world.public_transit.pedestrian_yield(n,now,dt):
                    evading.add(n['slot'])
                if n['slot'] in evading:
                    fleeing=n.get('activity')=='flee'
                    if public and n.get('publicSwim'):public.stop_swim(n)
                    if public and n.get('volley'):public.match.interrupt(n,now)
                    if public and n.get('publicDrink'):public.bar.cancel(n,now)
                    resident=self.residents.get(n['slot'])
                    if resident and resident.state and not (fleeing and resident.path):
                        resident.interrupt(n,now)
                    if life:life.pause(n,now)
                    if fleeing:n['activity']='flee'
        # Audit all live pedestrians, even stationary staff, patients and
        # encounter NPCs whose behaviour bypasses the normal patrol step.
        # Stagger the check across fixed ticks to bound server load.
        if world is not None:
            eligible=[n for n in self.npcs
                      if n['slot'] not in evading and n['hp']>0 and not n.get('medicalInCar') and not n.get('seat')
                      and not (public and public.in_water(n))
                      and n.get('vehicleDownAt') is None and now>=n.get('navAuditAt',-math.inf)]
            # Oldest due first: do not let an entire crowd run expensive
            # wall recovery in one authoritative tick. Deferred NPCs keep
            # their deadline and are serviced fairly on later steps.
            realtime=getattr(world,'_simulation_active',False)
            if realtime:
                eligible.sort(key=lambda n:(n.get('navAuditAt',-math.inf),n['slot']))
                eligible=eligible[:2]
            for n in eligible:
                n['navAuditAt']=now+.35+(abs(n['slot'])%3)*.05
                if recover_pedestrian(world,n,now) and getattr(self,'maintenance',None):
                    job=self.maintenance.job
                    if job and job['slot']==n['slot']:self.maintenance.cancel(now)
        if public and public.match:public.match.update(now,hours,players,showers,evading)
        if getattr(self,'growth',None):self.growth.tick(now,dt)
        if getattr(self,'site_work',None):self.site_work.tick(now,dt)
        if getattr(world,'law',None):world.law.tick(now,dt,evading)
        if getattr(self,'event',None):self.event.step(now,dt)
        if any(r.get('fit',{}).get('nativeAccess') for r in self.structure.rows.values()) or (life and any(j.park or j.done for j in life.journeys.values())):self.social_step(now,players,solid_rows)
        for npc in list(self.npcs):
            if npc.get('eventRole') or npc['slot'] in evading:continue
            medical=getattr(self,'medical',None)
            if npc['hp']<=0 and npc.get('medicalState'):continue
            staff=npc.get('staffRole')
            if (world is not None and not npc.get('medicalState') and not npc.get('seat') and not npc.get('driverEjection')
                    and self.leave_shop(world,npc,now,dt)):
                if life:life.pause(npc,now)
                continue
            if staff and not self.staff_station_open(npc):
                if npc['hp']>0:
                    npc.update(hp=0,dead_at=None,respawn=now,trail=[],activity=None,velocity=[0.,0.,0.],moving=False)
                continue
            if npc['hp']<=0:
                if npc.get('driverCar') and now>=npc['respawn'] and blocked(npc['home']):
                    # If the former exit point is occupied, find a nearby free
                    # standing point before the normal respawn.
                    home=npc['home'];free=None
                    for radius in (2.,4.,8.,12.):
                        for i in range(8):
                            a=i*math.pi/4;x=home[0]+radius*math.cos(a);z=home[2]+radius*math.sin(a)
                            q=[x,self.walk_height(x,z),z]
                            if not blocked(q) and (self.terrain is None or self.terrain.water(x,z)<=max(0.,q[1]+.05)):free=q;break
                        if free is not None:break
                    if free is not None:npc['home']=free
                if staff and now>=npc['respawn'] and (blocked(npc['home']) or any(overlap(*body_box(npc['home']),*body_box(p['position'])) for p in players.values())):
                    npc['respawn']=now+.5
                if now>=npc['respawn'] and not blocked(npc['home']):
                    npc.pop('navPlan',None);npc.pop('navSafe',None);npc.pop('driverEjection',None);npc['navBlocked']=0.
                    npc.update(hp=100,life=npc['life']+1,position=npc['home'][:],target=None,weapon=None,shot=None,velocity=[0.,0.,0.],moving=False,dead_at=None,patrol_turn_until=0.,trail=[],hit_seq=0,hit_zone=None,hit_at=None,wounds=[],injured_legs=[],stagger_until=0.,visit_elapsed=0.,visit_index=-1,visit_wait=0.,activity=None,vehicleDownAt=None,vehicleDownUntil=0.)
                else:continue
            if npc.get('vehicleDownAt') is not None:
                if now<npc.get('vehicleDownUntil',0.):
                    npc.update(velocity=[0.,0.,0.],moving=False,activity=None);continue
                if blocked(npc['position']) and world is not None and world.traffic.walk_blocked(npc['position']):
                    # The normal contact path already owns this index. Do
                    # not rebuild every hospital floor for one fallen NPC.
                    world.traffic.separate_pedestrian(world,npc,static=world.collision_solids())
                if blocked(npc['position']):
                    npc['vehicleDownUntil']=now+.3
                    npc.update(velocity=[0.,0.,0.],moving=False,activity=None);continue
                npc.update(vehicleDownAt=None,vehicleDownUntil=0.)
                npc.pop('driverEjection',None)
            if now<npc['stagger_until'] and npc.get('_impact'):
                npc.update(velocity=[0.,0.,0.],moving=False,activity=None)
                continue
            if medical and medical.walk_step(npc,now,dt,blocked,players):continue
            if medical and medical.staff_step(npc,now,dt,players):continue
            if npc.get('patrolOfficer') or npc.get('stationOfficer'):continue
            if npc.get('builderRole'):
                crew=self.site_work if npc.get('siteWorker') else self.growth
                crew.step(npc,now,dt);continue
            if getattr(self,'maintenance',None) and self.maintenance.step(npc,now,dt):continue
            if npc.get('busGuest') and shuttle and shuttle.guests:
                shuttle.guests.walk(npc,now,dt);continue
            if npc.get('driverCar'):
                if city and city.visit_walk(npc,now,dt):continue
                self.roam_driver(npc,now,dt,players,blocked);continue
            if staff:
                if npc.get('vehicleEvadeReturn') and world is not None and math.dist(npc['position'],npc['home'])>.065:
                    npc.update(target=None,weapon=None,stance='walk',activity=None)
                    pedestrian_step(world,npc,npc['home'],dt,now,NPC_WALK_SPEED)
                    continue
                npc.pop('vehicleEvadeReturn',None)
                if not blocked(npc['home']):
                    npc.update(position=npc['home'][:],target=None,weapon=None,stance='walk',velocity=[0.,0.,0.],moving=False,activity=npc['staffActivity'] if not city or city.open(npc.get('visit_building')) else None)
                    if staff=='beach' and public and public.bar and public.bar.serve(dt):continue
                    self.serve_customer(npc,players,solid_rows,now,dt)
                else:npc.update(target=None,weapon=None,velocity=[0.,0.,0.],moving=False,activity=None,dialogue=None)
                continue
            p=npc['position'];home=npc['home'];before=p[:]
            npc.update(velocity=[0.,0.,0.],moving=False,activity=None,dialogue=None)
            partner=npc.get('socialPartner')
            mate=next((n for n in self.npcs if n['slot']==partner and n['hp']>0),None) if partner is not None else None
            if mate and now<npc.get('socialUntil',0.) and not npc.get('target'):
                dx,dz=mate['position'][0]-p[0],mate['position'][2]-p[2]
                face_pedestrian_goal(npc,dx,dz,dt)
                age=now-npc['socialStart'];leader=npc.get('socialLeader')
                # One gestures and speaks while the other listens. Let them
                # turn towards one another before the greeting and reply.
                speaking=(.35<=age<2.6) if leader else (2.8<=age<5.35)
                wave=(.35<=age<1.4) if leader else (4.4<=age<5.35)
                npc['activity']='wave' if wave else 'talk' if speaking else 'visit'
                if speaking:npc['dialogue']=npc.get('socialLine')
                continue
            near=any(math.hypot(r['position'][0]-home[0],r['position'][2]-home[2])<38 for r in players.values())
            resident=self.residents.get(npc['slot'])
            local_visitor=public and public.manages(npc)
            if not near and not resident and not (life and life.manages(npc)) and not local_visitor:
                npc.update(target=None,weapon=None,stance='walk');continue
            target=players.get(npc['target'])
            unarmed=npc.get('retaliateUntil') is not None
            if unarmed and (not target or now>=npc['retaliateUntil'] or target.get('vehicle')):
                npc.pop('retaliateUntil',None);target=None
            if target and math.hypot(target['position'][0]-home[0],target['position'][2]-home[2])>25:target=None
            stop_at=1.10 if unarmed else 4.
            visiting=False
            if not target:
                npc.update(target=None,weapon=None,stance='walk')
                if local_visitor:
                    if now>=max(npc['stagger_until'],npc['patrol_turn_until']):
                        public.step(npc,now,dt,hours,players,showers)
                    continue
                if life and life.manages(npc):
                    if now>=max(npc['stagger_until'],npc['patrol_turn_until']):
                        life.step(npc,now,dt,hours,players,showers)
                    continue
                if resident:
                    if resident.step(npc,now,dt,hours,near,showers) or not near:continue
                elif npc['visit_index']<0:
                    urgency=showers*(1.3+.25*(abs(npc['slot'])%5)) if showers and not self.sheltered(p) else 0.
                    npc['visit_elapsed']+=dt*(1+urgency)
                # The visit timers already differ per pedestrian. Prepare
                # each route shortly before it is needed instead of solving
                # all six interiors in the driver's first village frame.
                path=None
                if not resident and (npc['visit_index']>=0 or npc['visit_elapsed']+3.>=npc['visit_after']):
                    building,path=self.visit_route(npc)
                    if path and npc['visit_index']<0 and npc['visit_elapsed']>=npc['visit_after']:
                        npc.update(visit_index=0,visit_wait=0.)
                if path and 0<=npc['visit_index']<len(path):
                    visiting=True;goal=path[npc['visit_index']]
                    if npc['visit_index'] in npc.get('visitDoors',(2,5)):
                        self.set_door(building,True,now,players,solid_rows,body_box)
                else:goal=[home[0],home[1],home[2]+(5 if npc['route']==0 else -5)]
            else:
                goal=target['position'];npc['stance']='walk';npc['weapon']=None if unarmed else 'pistol'
            dx,dz=goal[0]-p[0],goal[2]-p[2];dist=math.hypot(dx,dz)
            # A blocked patrol pauses rather than switching direction each tick.
            # Reverse only at a reached waypoint, with a stationary turning phase.
            if visiting and dist<=.06:
                i=npc['visit_index']
                action=npc.get('visitActions',{3:('visit',None)}).get(i)
                if action:
                    if npc['visit_wait']==0.:
                        linger=showers*9 if showers and self.sheltered(p) else 0.
                        npc['visit_wait']=now+(4.5 if action[0]=='purchase' else 8.+(abs(npc['slot'])%3)*2.+linger)
                    # Face a nearby intact fixture while browsing/visiting.
                    choices=[] if action[1] else [part for part in self.structure.by_building[building['id']] if part.get('furniture') and part['hp']>0 and part['type'] in ('sofa','bookcase','shelf','chiller','cafe-table')]
                    if choices:
                        item=min(choices,key=lambda q:math.hypot(q['bounds'][0][0]+q['bounds'][1][0]/2-p[0],q['bounds'][0][2]+q['bounds'][1][2]/2-p[2]))
                        b,size=item['bounds'];face_pedestrian_goal(npc,b[0]+size[0]/2-p[0],b[2]+size[2]/2-p[2],dt)
                        npc['activity']='browse' if item['theme']=='market' else 'cafe' if item['theme']=='cafe' else 'visit'
                    if action[1]:
                        x,z=action[1];face_pedestrian_goal(npc,x-p[0],z-p[2],dt);npc['activity']=action[0]
                    if action[0]=='purchase':npc.update(activity='purchase',dialogue='Das ist alles, danke!')
                if now>=npc['visit_wait']:
                    if i+1<len(path):
                        # Each stop owns its wait. An expired browsing timer
                        # must not skip the exchange at the register.
                        npc.update(visit_index=i+1,visit_wait=0.)
                        if i+1 in npc.get('visitDoors',(2,5)):self.set_door(building,True,now,players,solid_rows,body_box)
                    else:
                        npc.update(visit_index=-1,visit_elapsed=0.,visit_after=22.+(abs(npc['slot'])%6)*3.,visit_wait=0.);npc.pop('marketPlan',None);npc.pop('nativeVisitPlan',None)
                # Advance on the next fixed step; never interpolate across a corner.
                continue
            if not target and dist<=.06:
                npc['route']=1-npc['route']
                npc['patrol_turn_until']=now+NPC_TURN_SECONDS+.05*((abs(npc['slot'])%4)-1)
                goal=[home[0],home[1],home[2]+(5 if npc['route']==0 else -5)]
                dx,dz=goal[0]-p[0],goal[2]-p[2];dist=math.hypot(dx,dz)
            if dist>.06:
                if not target and now<npc['patrol_turn_until']:face_pedestrian_goal(npc,dx,dz,dt)
                elif not npc.get('navPlan'):npc['yaw']=math.atan2(-dx,-dz)
                if now>=npc['stagger_until'] and (target and dist>stop_at or not target and now>=npc['patrol_turn_until']):
                    pace=self.walking_pace(npc,bool(target))
                    world=getattr(getattr(self,'event',None),'world',None)
                    if world is not None:
                        pedestrian_step(world,npc,goal,dt,now,pace,stop_at if target else 0.)
                        p=npc['position']
                        # If an edited scene makes an old visit waypoint
                        # unreachable, return to patrol instead of idling at a wall.
                        if visiting and (npc.get('navBlocked',0.)>3. or npc.get('navFailures',0)>=2) and not npc.get('navPlan'):
                            npc.update(visit_index=-1,visit_elapsed=0.,visit_after=35.,visit_wait=0.,navBlocked=0.)
                            npc.pop('marketPlan',None);npc.pop('nativeVisitPlan',None)
                            npc.update(navFailures=0,navRetry=now+.8)
                    else:
                        step=min(max(0.,dist-(stop_at if target else 0.)),dt*pace)
                        x=p[0]+dx/dist*step;z=p[2]+dz/dist*step
                        q=[x,self.walk_height(x,z,p[1]),z]
                        if abs(q[1]-p[1])<=.301 and not blocked(q):npc['position']=q;p=q
            velocity=[(p[i]-before[i])/dt for i in range(3)]
            npc.update(velocity=velocity,moving=math.hypot(velocity[0],velocity[2])>.04)
            if not target or now<npc['next_action'] or (unarmed and now<npc['stagger_until']):continue
            npc['next_action']=now+1.0
            if now<target['shield']:continue
            origin=[p[0],p[1]+1.4,p[2]];aim=[target['position'][0],target['position'][1]+1.,target['position'][2]]
            delta=[b-a for a,b in zip(origin,aim)];distance=math.sqrt(sum(v*v for v in delta))
            if not .3<distance<=(1.68 if unarmed else 8.):continue
            direction=[v/distance for v in delta]
            occluders=local_solids(solid_rows,min(origin[0],aim[0]),min(origin[2],aim[2]),
                                   max(origin[0],aim[0]),max(origin[2],aim[2]))
            if any(prism_ray(origin,direction,o,distance)<distance-.05 for o in occluders):continue
            if any(ray_box(origin,direction,*body_box(r['position']),distance)<distance-.35 for r in players.values() if r is not target):continue
            if unarmed:
                if world is not None:
                    from free_traffic import vehicle_ray
                    if any(vehicle_ray(c,origin,direction,distance,ray_box)<distance
                           for c in world.traffic.nearby_cars(p,2.)):continue
                npc.update(melee='punch',meleeAt=now,meleeSeq=npc.get('meleeSeq',0)+1)
            else:
                npc['shot_seq']+=1;npc['shot']={'origin':origin,'direction':direction,'distance':distance,
                                                'impact':True,'target':'avatar','hitZone':'torso'}
                if world is not None:alert_bystanders(world,origin,'pistol',now,npc)
            # Use the same bounded cosmetic hit records as PvP. The NPC
            # already aims at the torso; place the mark on the hit volume.
            contact=ray_box(origin,direction,*body_box(target['position']),distance)
            contact=contact if math.isfinite(contact) and 0<=contact<=distance else distance
            point=[o+d*contact for o,d in zip(origin,direction)]
            hit=hurt_player(world,target,point,direction,'torso','punch' if unarmed else 'pistol',12,now,spawn)
            if hit['defeated']:
                npc.update(target=None,weapon=None)
