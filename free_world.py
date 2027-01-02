"""Shared, bounded creative world. Account IDs and private room state never leave the server."""
import hashlib,json,math,secrets,sqlite3,threading,time,logging,traceback
from contextlib import closing
from collections import deque, namedtuple
from world_impact_store import ImpactPersistence
from world_sync import WorldSnapshotCache
from drive_input import DriveBuffer
from pathlib import Path
from world_capture import CaptureError
from room_models import image_size, MAX_FILE, validate_glb
from village import Village, ROADS
from village_event import VillageEvent
from gunfire_evasion import alert as alert_bystanders
from house_routines import residents, WorldLife
from village_structure import door_part, prism_overlap, prism_ray, walker_overlap
from free_terrain import load_terrain,coastal_district,H as TERRAIN_HALF,STEP as TERRAIN_STEP,N as TERRAIN_N
from free_traffic import Traffic, SolidIndex, ZonedSolidIndex, HospitalSolidIndex, nearby_solids, nearby_collision_volume, vehicle_ray, vehicle_zone, vehicle_solid_intersects, driver_game_ray, vehicle_tire_ray
from village_maintenance import RepairCrew
from medical_service import MedicalService
from police_station import choose_police_station, police_solids
from police_duty import PoliceDuty
from fire_station import choose_fire_station, fire_solids, load_reservation, save_reservation
from service_damage import ServiceDamage
from vehicle_prediction import prediction_packet
from world_weather import weather_conditions
import frontier
import round_hit
from flight import Airfield, glide_controls, parachute_pose
from town_growth import TownGrowth
from construction_work import ConstructionWork
import free_combat as combat
import house_fire
import world_rubble
import fire_sites
from free_combat import Contact

L=json.loads((Path(__file__).resolve().parent/'web/engine/free_world_layout.json').read_text('utf8'))
HALF=int(L['half']/L['grid']);HEIGHT=int(L['height']/L['grid'])
SIZES=tuple(L['sizes'])
SPAWN=L['spawn']
# Keep the original construction grid independent of travel limits.
EAST=L['east']
SOUTH=L['south']
CRATER_QUIET=15.  # Allow the 12 s impact fire to die down before dispatch.
MAX_GROUND_BLASTS=32
# Session-local appliance switches and brief, shared household activities.
# The client sends a target, never a duration, action type or health value.
HouseAction=namedtuple('HouseAction','kind start portions',defaults=(0,))
HOUSE_SWITCHES={'media':('Fernseher eingeschaltet','Fernseher ausgeschaltet'),
                'desk':('Computer eingeschaltet','Computer ausgeschaltet'),
                'dresser':('Schublade geöffnet','Schublade geschlossen'),
                'lamp':('Stehlampe eingeschaltet','Stehlampe ausgeschaltet')}
HOUSE_ACTIVITIES={'bookcase':(18.,'Dorfchronik · Als der See zufror, kamen die ersten Gäste zu Fuß übers Eis.'),
                  'basin':(4.,'Hände gewaschen'),
                  'coffee':(12.,'Kaffee eingeschenkt'),
                  'plant':(4.,'Pflanze gegossen'),
                  'kitchen':(5.,'Essen wird zubereitet'),
                  'dining':(45.,'Essen steht bereit')}
GAME_PROPS=frozenset(('pistol','rifle','m16',*combat.MAGAZINES))
SWIM=L['swim']
WALK_SPEED_LIMIT=6.4
WALK_HEIGHT_LIMIT=9.
WALK_BURST_SECONDS=1.5
WALK_MARGIN=(.48,.5)

def need(ok,message,status=400):
    if not ok:raise CaptureError(message,status)

def spend_fire_credit(row,weapon,now):
    # A two-shot jitter buffer with the same long-run authoritative rate.
    # This prevents 429s when valid 80ms M16 packets are received together,
    # without letting clients bypass ammunition or damage validation.
    interval={'pistol':.24,'rifle':.45,'m16':.08}[weapon]
    last=row.get('fire_credit_at',row.get('pulse_at',now))
    credits=min(2.,row.get('fire_credits',1.)+max(0.,now-last)/interval)
    need(credits>=1.,'Feuerrate begrenzt',429)
    row['fire_credits']=credits-1.
    row['fire_credit_at']=now


def numeric(v):
    return type(v) in (int,float) and abs(v)<=1000000 and math.isfinite(v)

def vec(v,n=3):
    need(isinstance(v,list) and len(v)==n and all(numeric(x) for x in v),'Ungueltiger Vektor')
    return v

def grid_box(cell,dims):
    need(isinstance(cell,list) and len(cell)==3 and all(type(x) is int for x in cell),'Ungueltiges Bauraster')
    need(isinstance(dims,list) and len(dims)==3 and all(type(x) is int and 1<=x<=max(SIZES) for x in dims),'Ungueltige Blockgroesse')
    need(all(lo<=c and c+d<=hi for c,d,lo,hi in zip(cell,dims,[-HALF,0,-HALF],[HALF,HEIGHT,HALF])),'Block ausserhalb der Free World')
    # Keep the entrance and respawn area permanently unobstructed.
    need(not overlap(cell,dims,[-6,0,HALF-12],[12,HEIGHT,12]),'Eingang und Spawn bleiben frei')
    return cell,dims

def overlap(a,s,b,t):
    return all(x<y+v and x+u>y for x,u,y,v in zip(a,s,b,t))

def block_bounds(row):
    pose=row.get('pose')
    if pose:
        x,y,z=pose['p'];e=pose['extent']
        return [x-e/2,y,z-e/2],[e,e,e]
    return [x*L['grid'] for x in row['cell']],[x*L['grid'] for x in row['dims']]

def model_pose(data):
    need(isinstance(data,dict),'Ungueltige Modellposition')
    p=vec(data.get('p'));e=data.get('extent');rotation=data.get('rotation',0)
    need(numeric(e) and .1<=e<=4 and type(rotation) is int and rotation in (0,90,180,270),'Ungueltige Modellgroesse oder Drehung')
    p=[round(v,4) for v in p];e=round(e,2)
    pose={'p':p,'extent':e,'rotation':rotation}
    b,s=block_bounds({'pose':pose})
    need(all(lo-.000001<=x and x+d<=hi+.000001 for x,d,lo,hi in zip(b,s,[-L['half'],0,-L['half']],[L['half'],L['height'],L['half']])),'Modell ausserhalb der Free World')
    need(not overlap(b,s,[-3,0,L['half']-6],[6,L['height'],6]),'Eingang und Spawn bleiben frei')
    return pose

def placement_geometry(data,is_model):
    raw=data.get('pose')
    if raw is not None:
        need(is_model,'Nur Modelle haben freie Groesse')
        pose=model_pose(raw);b,s=block_bounds({'pose':pose})
        cell=[math.floor(v/L['grid']+1e-8) for v in b]
        dims=[math.ceil((v+d)/L['grid']-1e-8)-c for v,d,c in zip(b,s,cell)]
        return cell,dims,pose
    cell,dims=grid_box(data.get('cell'),data.get('dims'))
    if is_model:need(len(set(dims))==1,'Ungueltiger Modellbau')
    return cell,dims,None

def distance_to_box(p,b,s):
    return math.sqrt(sum(max(x-y-v,y-x,0)**2 for x,y,v in zip(p,b,s)))

def ray_box(origin,direction,b,s,limit):
    lo=0.;hi=limit
    for o,d,x,w in zip(origin,direction,b,s):
        if abs(d)<1e-9:
            if not x<=o<=x+w:return math.inf
        else:
            a=(x-o)/d;z=(x+w-o)/d
            lo=max(lo,min(a,z));hi=min(hi,max(a,z))
            if lo>hi:return math.inf
    return lo

def chair_pose(part,slot=0):
    """Anchor a seated pelvis or a reclining head on the authored cushions.
    All kits face along world X. Slot zero is always the lower world Z."""
    b,s=part['bounds']
    forward=part['side']*(-1 if part.get('flip') else 1)
    kind=part.get('type','chair')
    offset,spacing,eye,hip={
        'chair':(0.,0.,1.20,.69),
        'sofa':(.14*s[0],.19*s[2],1.17,.66),
        'toilet':(.065,0.,1.11,.60),
        'bed':(-.28*s[0],.23*s[2] if s[2]>=1.30 else 0.,.94,.76),
    }[kind]
    if part.get('model')=='park-bench':
        # 45 cm seat above the 3.75 cm slab, 3 cm below the other park benches.
        eye,hip=1.14,.63
    return {'id':part['id'],'type':kind,'kind':'lie' if kind=='bed' else 'sit','slot':slot,'capacity':2 if spacing else 1,
            'position':[b[0]+s[0]/2+forward*offset,b[1],b[2]+s[2]/2+(2*slot-1)*spacing],
            'yaw':-forward*math.pi/2,'eye':eye,'hip':hip}

def shot_boundary(origin,direction,limit):
    """Stop the fictional ray at the playable terrain or ice border."""
    for i in (0,2):
        if abs(direction[i])>1e-9:
            plane=(EAST if i==0 else SOUTH) if direction[i]>0 else -L['half']
            distance=(plane-origin[i])/direction[i]
            if distance>=0:limit=min(limit,distance)
    # The terrain ray below resolves the actual floor, including excavation
    # and crater bottoms below the original zero plane.
    return limit

def npc_game_hit(origin,direction,npc,limit):
    """Arcade hit volumes, aligned to the avatar's facing direction.
    These are fictional animation triggers, not anatomical or physical models."""
    seat=npc.get('seat')
    yaw=seat['yaw'] if seat else npc['yaw']
    x,y,z=npc['position'];c=math.cos(yaw);s=math.sin(yaw)
    ox,oy,oz=origin[0]-x,origin[1]-y,origin[2]-z
    local=[c*ox-s*oz,oy,s*ox+c*oz]
    ray=[c*direction[0]-s*direction[2],direction[1],s*direction[0]+c*direction[2]]
    # Match the arcade knockdown animation with a broad ground-level volume.
    if npc.get('vehicleDownAt') is not None:
        side=1 if npc['slot']%2==0 else -1
        low_z=0. if side>0 else -1.8
        t=ray_box(local,ray,[-.32,.015,low_z],[.64,.52,1.8],limit)
        return t,'torso' if math.isfinite(t) else None
    # Local -Z points towards the feet on a bed or the knees on a chair.
    # Keep hits on a reclining resident below the empty air over the pillow.
    if seat and seat['kind']=='lie':
        zones=(('head',[-.17,.65,-.18],[.34,.34,.36]),
               ('torso',[-.30,.61,-.77],[.60,.36,.59]),
               ('left-leg',[-.25,.61,-1.47],[.25,.42,.70]),
               ('right-leg',[0.,.61,-1.47],[.25,.42,.70]))
    elif seat:
        hip=seat['hip']
        zones=(('head',[-.17,hip+.55,-.17],[.34,.33,.34]),
               ('torso',[-.30,hip-.08,-.22],[.60,.63,.44]),
               ('left-leg',[-.25,0.,-.57],[.25,hip,.36]),
               ('right-leg',[0.,0.,-.57],[.25,hip,.36]))
    else:
        zones=(('head',[-.17,1.52,-.17],[.34,.30,.34]),
               ('torso',[-.30,.85,-.22],[.60,.67,.44]),
               ('left-leg',[-.25,0.,-.18],[.25,.85,.36]),
               ('right-leg',[0.,0.,-.18],[.25,.85,.36]))
    nearest,zone=math.inf,None
    for name,bounds,size in zones:
        t=ray_box(local,ray,bounds,size,limit)
        if t<nearest:nearest,zone=t,name
    return nearest,zone

SCENE_CELL=8

def scene_bins(bounds):
    """Conservative XZ broad phase; exact prism tests remain unchanged."""
    cells={}
    for i,(b,size) in enumerate(bounds):
        for x in range(math.floor(b[0]/SCENE_CELL),math.floor((b[0]+size[0])/SCENE_CELL)+1):
            for z in range(math.floor(b[2]/SCENE_CELL),math.floor((b[2]+size[2])/SCENE_CELL)+1):
                cells.setdefault(f'{x}:{z}',[]).append(i)
    return cells

def scene_span(bounds):
    b,size=bounds
    return (math.floor(b[0]/SCENE_CELL),math.floor((b[0]+size[0])/SCENE_CELL),
            math.floor(b[2]/SCENE_CELL),math.floor((b[2]+size[2])/SCENE_CELL))

def update_scene_bins(bounds, previous_spans=(), previous_cells=None):
    """Update only the X/Z cells whose index membership changed.

    Bounds remain exact; index spans contain integers and old cell arrays
    are never mutated after publication to another connection.
    """
    spans=tuple(map(scene_span,bounds))
    if previous_cells is None:
        return spans,scene_bins(bounds)
    if spans==previous_spans:
        return spans,previous_cells
    indices=range(max(len(spans),len(previous_spans)))
    return spans,patch_scene_cells(previous_cells,previous_spans,spans,indices)

def patch_scene_cells(previous_cells,previous_spans,spans,indices):
    changed={}
    def change(span,index,add):
        x0,x1,z0,z1=span
        for x in range(x0,x1+1):
            for z in range(z0,z1+1):
                key=f'{x}:{z}'
                if key not in changed:changed[key]=set(previous_cells.get(key,()))
                if add:changed[key].add(index)
                else:changed[key].discard(index)
    for i in indices:
        old=previous_spans[i] if i<len(previous_spans) else None
        new=spans[i] if i<len(spans) else None
        if old==new:continue
        if old is not None:change(old,i,False)
        if new is not None:change(new,i,True)
    if not changed:return previous_cells
    result=previous_cells.copy()
    for key,indices in changed.items():
        if indices:result[key]=sorted(indices)
        else:result.pop(key,None)
    return result


class SharedDay:
    """Server clock and one sleep vote per active authenticated account."""
    def __init__(self,clock=time.monotonic,wall=None,offset=0.,save=None):
        self.clock=clock;self.wall=wall if wall is not None else lambda:time.time();self.offset=offset;self.save=save
        self.rooms={};self.ready_since=None;self.generation=0

    def phase(self,wall_time=None):
        return (((self.wall() if wall_time is None else wall_time)+self.offset)%L['daySeconds'])/L['daySeconds']

    def night(self):
        p=self.phase()
        return p>=.75 or p<.25

    def forget(self,player):
        if self.rooms.pop(player,None) is not None:self.ready_since=None

    def prune(self,now):
        for player,row in list(self.rooms.items()):
            if now-row['seen']>=L['leaseSeconds']:self.forget(player)

    def observe_room(self,player,awake):
        now=self.clock();self.prune(now)
        if player in awake:return
        row=self.rooms.get(player)
        if row is None:
            self.rooms[player]={'seen':now,'sleeping':False};self.ready_since=None
        elif not row['sleeping']:
            row['seen']=now
        # A regular room GET cannot prolong an old sleeping vote.

    def poll(self,player,sleeping,awake):
        now=self.clock();self.prune(now)
        for other in awake:self.forget(other)
        need(player not in awake,'Bitte zuerst ins eigene Hotelzimmer zurueckkehren',409)
        # New participants reset the unanimity timer.
        if player not in self.rooms:self.ready_since=None
        self.rooms[player]={'seen':now,'sleeping':bool(sleeping and self.night())}
        active=set(self.rooms)|set(awake)
        count=sum(bool(r['sleeping']) for r in self.rooms.values())
        skipped=False
        if self.night() and active and count==len(active):
            if self.ready_since is None:self.ready_since=now
            elif now-self.ready_since>=2.:
                offset=self.offset+((7./24-self.phase())%1)*L['daySeconds']
                if self.save:self.save(offset)
                self.offset=offset;self.generation+=1;skipped=True
                self.ready_since=None
                for r in self.rooms.values():r['sleeping']=False
        else:self.ready_since=None
        if not self.night():
            for r in self.rooms.values():r['sleeping']=False
        wall_time=self.wall();phase=self.phase(wall_time)
        return {'dayPhase':phase,'weatherTime':wall_time,'night':phase>=.75 or phase<.25,
                'sleeping':bool(self.rooms[player]['sleeping']),
                'sleepCount':sum(bool(r['sleeping']) for r in self.rooms.values()),
                'online':len(active),'sleepGeneration':self.generation,'skipped':skipped}


class FreeWorld:
    def __init__(self,path,clock=time.monotonic,damage_profiles=None,model_library=None,native_buildings=None,*,wall=None):
        self.path=Path(path)/'free_world.sqlite3';self.clock=clock
        self.lock=threading.RLock();self.players={};self.blocks={};self.revision=0
        self.drive_buffer=DriveBuffer()
        self.shot_events=deque(maxlen=256);self.shot_sequence=0
        self._simulation_active=False;self._simulation_thread=None
        self._simulation_requested=False;self._simulation_restart_after=0.
        self._last_request_breakdown={}
        self._simulation_stop=threading.Event()
        self._wal_keeper=None
        self._tick_overruns=0;self._tick_late_ms=0.;self._tick_count=0
        self._texture_snapshot_cache={}
        self.damage_profiles={'pistol':(25,1,1),'m16':(40,2,2),'rifle':(90,4,4),**(damage_profiles or {}),**combat.DAMAGE}
        self.pending_blasts={}
        self.blast_fires=deque(maxlen=6)
        self.blast_fire_sequence=0
        self.house_actions={}
        self.model_library=model_library;self.models={}
        self.native_buildings=native_buildings or {}
        self.upload_slots=threading.BoundedSemaphore(2)
        with closing(sqlite3.connect(self.path)) as db,db:
            # Persistent journal mode is shared by every short-lived connection.
            # Readers of world assets and impacts no longer block a writer's commit.
            db.execute('PRAGMA journal_mode=WAL')
            db.execute('CREATE TABLE IF NOT EXISTS world_clock(id INTEGER PRIMARY KEY CHECK(id=1),day_offset REAL NOT NULL)')
            row=db.execute('SELECT day_offset FROM world_clock WHERE id=1').fetchone()
            offset=float(row[0]) if row and math.isfinite(row[0]) else 0.
            self.day=SharedDay(clock=clock,wall=wall,offset=offset,save=self.save_day_offset)
            self.preview_tick_at=-float('inf')
            db.execute('CREATE TABLE IF NOT EXISTS blocks(id INTEGER PRIMARY KEY AUTOINCREMENT,owner TEXT NOT NULL,slot INTEGER NOT NULL,cell TEXT NOT NULL,dims TEXT NOT NULL,texture TEXT)')
            db.execute('CREATE TABLE IF NOT EXISTS textures(id TEXT PRIMARY KEY,owner TEXT NOT NULL,name TEXT NOT NULL,data BLOB NOT NULL)')
            columns={r[1] for r in db.execute('PRAGMA table_info(blocks)')}
            if 'hp' not in columns:db.execute('ALTER TABLE blocks ADD COLUMN hp INTEGER NOT NULL DEFAULT 100')
            if 'model' not in columns:db.execute('ALTER TABLE blocks ADD COLUMN model TEXT')
            if 'pose' not in columns:db.execute('ALTER TABLE blocks ADD COLUMN pose TEXT')
            if 'version' not in columns:db.execute('ALTER TABLE blocks ADD COLUMN version INTEGER NOT NULL DEFAULT 0')
            db.execute('CREATE TABLE IF NOT EXISTS shared_models(id TEXT PRIMARY KEY,owner TEXT NOT NULL,name TEXT NOT NULL,bytes INTEGER NOT NULL,data BLOB NOT NULL)')
            for i,owner,name,n in db.execute('SELECT id,owner,name,bytes FROM shared_models'):
                self.models[i]={'owner':owner,'name':name,'bytes':n}
            for i,owner,slot,cell,dims,texture,hp,model,pose,version in db.execute('SELECT id,owner,slot,cell,dims,texture,hp,model,pose,version FROM blocks'):
                self.blocks[i]={'id':i,'owner':owner,'ownerSlot':slot,'cell':json.loads(cell),'dims':json.loads(dims),'texture':texture,'hp':hp,'model':model,'pose':json.loads(pose) if pose else None,'version':version}
            db.execute('CREATE TABLE IF NOT EXISTS free_impacts(id INTEGER PRIMARY KEY AUTOINCREMENT,target TEXT NOT NULL,mark TEXT NOT NULL)')
            db.execute('CREATE INDEX IF NOT EXISTS free_impacts_target ON free_impacts(target,id)')
            # Loaded once on startup; snapshots use RAM instead of a DB query.
            # Keep retired plot decals in old saves, but never project them
            # into empty space or onto new player constructions.
            self._impact_marks=[{'id':i,**json.loads(mark)} for i,mark in db.execute("""
                SELECT id,mark FROM free_impacts
                WHERE target NOT GLOB 'building-extension-[012]:*'
                  AND target NOT GLOB 'football:*'
                ORDER BY id""")]
            # Keep monotonic cosmetic IDs even when older marks were pruned.
            used=db.execute("SELECT seq FROM sqlite_sequence WHERE name='free_impacts'").fetchone()
            self._impact_next_id=max((m['id'] for m in self._impact_marks),default=0)
            if used:self._impact_next_id=max(self._impact_next_id,int(used[0]))
            self._impact_writer=None
            # Persist the migrated terrain once; subsequent player builds do
            # not move hills, lakes or trees on a server restart.
            legacy_boxes=[block_bounds(b) for b in self.blocks.values()]
            self.terrain=coastal_district(load_terrain(db,legacy_boxes).doc,SOUTH,legacy_boxes)
            fire_reservation=load_reservation(db)
        self.village=Village(self.path,legacy_boxes,self.clock,terrain=self.terrain,native_profiles=self.native_buildings.get('village'))
        self.house_fires={};self.building_ruins={}
        self.traffic=Traffic(self.terrain,self.clock,self.native_buildings.get('vehicles'))
        self._coast_parts=list(frontier.solids(self.terrain.doc['frontier']))
        self.harbor_parts=list(frontier.harbor_solids(self.terrain.doc['harbor']))
        self.frontier_parts=self._coast_parts+self.harbor_parts
        self.active_frontier=self.frontier_parts
        self.active_coast=self._coast_parts
        self.airfield=self.traffic.airfield=Airfield(self.terrain.doc['frontier'])
        self.update_weather()
        self.init_street_furniture()
        self._reserved_fire_station=choose_fire_station(self,legacy_boxes,fire_reservation,only_preferred=True) if fire_reservation else None
        from vehicle_handling import TireSurface
        self.traffic.tire_surfaces=TireSurface(self.terrain.doc,ROADS)
        self.village.vehicle_blocked=self.traffic.build_blocked
        self.traffic.place_initial(self)
        self.medical=MedicalService(self)
        self.traffic.medical=self.medical;self.village.medical=self.medical
        paving=(self.medical.station or {}).get('drivePaving',[])
        if paving:
            self.terrain.doc['drivePaving']=paving
            self.terrain.paving_bounds=(min(r[0] for r in paving),min(r[1] for r in paving),
                                        max(r[0]+r[2] for r in paving),max(r[1]+r[3] for r in paving))
            for rect in paving:self.traffic.tire_surfaces.add_rect(*rect,'yard')
        for service in (self.traffic.service,self.medical):
            for part in (service.station or {}).get('parts',[]) if service else ():
                if part.get('id','').endswith(':forecourt'):
                    b,s=part['bounds'];self.traffic.tire_surfaces.add_rect(b[0],b[2],s[0],s[2],'yard')
        from free_traffic import car_bounds
        occupied=list(legacy_boxes)+[car_bounds(c['position'],c['yaw'],c) for c in self.traffic.cars.values()]
        if self.traffic.service and self.traffic.service.station:occupied.append(self.traffic.service.station['bounds'])
        taxi_parking=(self.traffic.service.station or {}).get('taxiParking') if self.traffic.service else None
        if taxi_parking:occupied.append(taxi_parking['bounds'])
        if self.medical.station:occupied.append(self.medical.station['bounds'])
        municipal_occupied=occupied+([self._reserved_fire_station['bounds']] if self._reserved_fire_station else [])
        self.village.install_construction(self.native_buildings.get('construction'),municipal_occupied)
        self.service_damage=ServiceDamage(self)
        self.traffic.install_excavator(self)
        self.load_construction_edits()
        self.load_blasts()
        self.police_station=choose_police_station(self,municipal_occupied)
        self.police_parts=list(police_solids(self.police_station))
        self.cell_locks=0
        if self.police_station:
            self.terrain.doc['policeStation']=self.police_station
            apron=self.police_parts[0]['bounds']
            self.police_station['apron']=apron
            self.village.police_apron=apron
            b,s=apron
            self.traffic.tire_surfaces.add_rect(b[0],b[2],s[0],s[2],'yard')
        self.fire_station=choose_fire_station(self,occupied,self._reserved_fire_station)
        self.fire_parts=list(fire_solids(self.fire_station))
        if self.fire_station:
            with closing(sqlite3.connect(self.path)) as db,db:save_reservation(db,self.fire_station)
            self.terrain.doc['fireStation']=self.fire_station
            apron=self.fire_parts[0]['bounds']
            self.fire_station['apron']=apron
            self.village.fire_apron=apron
            b,s=apron
            self.traffic.tire_surfaces.add_rect(b[0],b[2],s[0],s[2],'yard')
        else:
            print('SL-WORLD Feuerwehr: kein freies, ebenes und erreichbares Grundstück; vorhandene Bauten bleiben erhalten.',flush=True)
        self.traffic.install_police(self)
        self.traffic.install_fire_service(self)
        vehicles=frontier.ENGINE.parent/'assets'/'polyhaven'/'vehicles'
        if all((vehicles/f'titan-lod{lod}.glb').is_file() for lod in (0,1)):
            self.traffic.install_titan(self)
        self.revision=1
        self.maintenance=RepairCrew(self);self.village.maintenance=self.maintenance
        self.village.event=VillageEvent(self)
        self.law=PoliceDuty(self)
        self.growth=self.village.growth=TownGrowth(self,block_bounds)
        self.add_country_street_lamps()
        self.site_work=self.village.site_work=ConstructionWork(self)
        self.village.life=WorldLife(self)
        self.village.residents=residents(self,self.village.life.homes)
        self.village.day_seconds=L['daySeconds']
        self.medical.install_interior_staff(self.clock())
        self._scene_revision=-1;self._scene_key=None;self._scene_packet=None;self._scene_epoch=0
        self._scene_slots=None
        self._moved_leaves=None
        self._transport_snapshots=WorldSnapshotCache()
        fire_sites.register(self)
        self.house_fires=house_fire.restore(self)
        # Prepare the multi-storey broad phase during world loading. Building
        # it under the first driver's simulation lock can take several ticks.
        if self.native_buildings.get('service') and self.medical.station:
            self._hospital_layout = self.hospital_collision_index()
        from city_life import CityLife
        self.city_life=CityLife(self)
        from public_parking import public_bays
        self.public_parking=public_bays(self)
        self.refresh_parking()
        from park_life import ParkLife
        self.park_life=ParkLife(self)
        from public_life import PublicLife
        self.public_life=PublicLife(self)
        from public_transit import PublicTransit
        self.public_transit=PublicTransit(self)
        from world_damage import WorldDamage
        self.world_damage=WorldDamage(self)
        from home_extensions import HomeExtensions
        from household_life import HouseholdLife
        self.renovations=HomeExtensions(self)
        self.households=HouseholdLife(self)

    def refresh_parking(self):
        from residential_parking import residential_bays
        bays=residential_bays(self)
        if bays==getattr(self,'residential_parking',None):return
        self.residential_parking=bays
        self.traffic.tire_surfaces.set_parking(bays)
        if self.traffic.service:
            self.traffic.service.parking=self.public_parking+bays

    def invalidate_station_snapshot(self,service,parts=(),module=None,*,collision=True):
        if collision and service is self.medical:
            previous=getattr(self,'_hospital_collision_epoch',0)
            self._hospital_collision_epoch=previous+1
            moved=None
            if module and getattr(self,'_hospital_index_key',None)==previous:
                # A native door changes only the bounds of its live leaves.
                # Other edits retain normal invalidation and full rebuilding.
                parts=tuple(parts)
                updated=self._hospital_index.moved_doors(parts)
                if updated is not None:
                    self._hospital_index=updated
                    self._hospital_index_key=self._hospital_collision_epoch
                    moved=parts
            if moved is None:self._moved_leaves=None
            elif getattr(self,'_moved_leaves',None) is not None:self._moved_leaves.update(moved)
        cache=getattr(self,'_transport_snapshots',None)
        if cache is not None:
            cache.invalidate_station('hospital' if service is self.medical else 'serviceStation',parts,module)

    def publish_village_door_revision(self):
        # A local navigation/query can already have rebuilt the exterior
        # using the new door epoch before the public revision is published.
        # Keep that exact index; never relabel one from an earlier epoch.
        current=(self.revision,self.village.door_revision)
        cached=getattr(self,'_solid_index',None) is not None and getattr(self,'_solid_key',None)==current
        self.revision+=1
        if cached:self._solid_key=(self.revision,current[1])

    def hospital_door_revision(self):
        """Keep the outdoor index across a change confined to hospital doors."""
        previous=getattr(self,'_solid_index',None)
        current=getattr(self,'_solid_key',None)==(self.revision,self.village.door_revision)
        self.revision+=1
        # Layout edits, broken leaves and unindexed fixtures must take the
        # full rebuild path. Never make an already-stale exterior look fresh.
        if (current and isinstance(previous,ZonedSolidIndex)
            and getattr(self,'_hospital_index_key',None)==getattr(self,'_hospital_collision_epoch',0)):
            self._solid_index=ZonedSolidIndex(previous.zones[0],self._hospital_index)
            self._solid_key=(self.revision,self.village.door_revision)

    def freeze_transport_snapshot(self,snapshot):
        # Called under the world lock. All clients share immutable sparse
        # references; only dirty rows and compact live state are detached.
        frozen=self._transport_snapshots.capture(snapshot)
        # Input posted during capture can be applied before releasing the
        # world lock. Its acknowledgement belongs to the next snapshot.
        self.drive_buffer.consume(self,self.clock())
        return frozen

    def save_day_offset(self,offset):
        with closing(sqlite3.connect(self.path)) as db,db:
            db.execute('INSERT INTO world_clock(id,day_offset) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET day_offset=excluded.day_offset',(offset,))

    def hotel_poll(self,player,sleeping,lobby_players,preview=False,revision=-1):
        with self.lock:
            now=self.clock();self.prune(now)
            result=self.day.poll(player,sleeping,set(lobby_players)|set(self.players))
            if preview:
                if not self.players and now-self.preview_tick_at>=.5:
                    self.tick_village(now);self.preview_tick_at=now
                result['view']=self.window_snapshot(revision)
            return result

    def hotel_preview(self,player,lobby_players,revision=-1):
        """Public snapshot only; never register or renew a sleep vote."""
        with self.lock:
            now=self.clock();self.prune(now);self.day.prune(now)
            need(player not in lobby_players and player not in self.players,'Fenster nur im Hotelzimmer',409)
            need(player in self.day.rooms,'Hotelzimmer-Sitzung fehlt',409)
            if not self.players and now-self.preview_tick_at>=.5:
                self.tick_village(now);self.preview_tick_at=now
            return self.window_snapshot(revision)

    def load_blasts(self):
        # The overlay is independent of excavator edits and the persisted
        # baseline. Only the repair deadline crosses clock domains on restart.
        with closing(sqlite3.connect(self.path)) as db,db:
            db.execute('CREATE TABLE IF NOT EXISTS ground_blasts (id INTEGER PRIMARY KEY,x REAL,z REAL,r REAL,depth REAL,changes TEXT,surface TEXT,ready_at REAL)')
            columns={r[1] for r in db.execute('PRAGMA table_info(ground_blasts)')}
            if 'surface' not in columns:db.execute('ALTER TABLE ground_blasts ADD COLUMN surface TEXT')
            if 'ready_at' not in columns:db.execute('ALTER TABLE ground_blasts ADD COLUMN ready_at REAL')
            now=self.clock();wall=self.day.wall()
            self._blasts={}
            for ident,x,z,r,d,changes,surface,deadline in db.execute(
                    'SELECT id,x,z,r,depth,changes,surface,ready_at FROM ground_blasts ORDER BY id'):
                # Legacy rows already contain their original deformation.
                # Never turn an old scorch mark into a hole during migration.
                surface=surface or self._blast_surface(x,z)
                delay=min(CRATER_QUIET,max(0.,(deadline or wall)-wall))
                self._blasts[ident]=([x,z,r,d,surface],json.loads(changes),now+delay)
        self._next_blast=max(self._blasts,default=0)+1
        self.ground_blasts={'serial':0,'marks':[],'vertices':[]}
        self.terrain.set_blast_vertices([])
        if self._blasts:self._install_blasts()

    def _install_blasts(self):
        terrain=self.terrain
        # Apply the deepest cut in overlaps. A crew repairing one site
        # must preserve the newer, intersecting hole and the original slope.
        for k,base,_ in self.ground_blasts['vertices']:terrain.heights[k]=base
        vertices={}
        site=terrain.doc['frontier']['sites'].get('power')
        for _,changes,_ in self._blasts.values():
            for k,drop in changes:
                if not 0<=k<len(terrain.heights) or not 1<=drop<=78:continue
                if site:
                    # Preserve old blast records but keep the new apron flush.
                    j,i=divmod(k,TERRAIN_N)
                    x,z=i*TERRAIN_STEP-TERRAIN_HALF,j*TERRAIN_STEP-TERRAIN_HALF
                    b,s=site['bounds']
                    if b[0]<=x<=b[0]+s[0] and b[2]<=z<=b[2]+s[2]:continue
                vertices[k]=max(drop,vertices.get(k,0))
        edits=[]
        for k,drop in vertices.items():
            base=terrain.heights[k]
            terrain.heights[k]=base-drop
            edits.append([k,base,base-drop])
        self.ground_blasts={'serial':self.ground_blasts['serial']+1,
                            'marks':[mark for mark,_,_ in self._blasts.values()],'vertices':edits}
        terrain.set_blast_vertices(edits)

    def _refresh_blasts(self):
        # Preserve grounded figures on the old surface when an overlay is
        # replaced. Live human players descend via the normal gravity path.
        terrain=self.terrain
        anchors=[]
        for a in (*self.village.npcs,*getattr(self,'_player_defeats',{}).values()):
            px,py,pz=a['position']
            if abs(py-terrain.height(px,pz))<.035:anchors.append((a,px,pz))
        self._install_blasts()
        for a,px,pz in anchors:
            h=terrain.height(px,pz)
            if abs(a['position'][1]-h)<.001:continue
            a['position']=[px,h,pz]
            if 'hit_seq' in a:
                a.update(trail=[],motionReset=a.get('motionReset',0)+1)
        self.visual_revision()

    def _blast_surface(self,x,z):
        return 'asphalt' if self.traffic.tire_surfaces.at(x,z) in ('street','asphalt') else 'grass'

    def crater_job(self,ident):
        site=self._blasts.get(ident)
        if not site:return None
        (x,z,r,depth,surface),_,ready=site
        return {'id':ident,'x':x,'z':z,'radius':r,'surface':surface,'depth':depth,'ready':ready}

    def crater_jobs(self):
        for ident in self._blasts:
            yield self.crater_job(ident)

    def crater_clear(self,ident,*,dispatch=False):
        site=self._blasts.get(ident)
        if not site:return False
        x,z,r,_,_=site[0]
        if any(math.hypot(f.x-x,f.z-z)<=r+f.radius and combat.fire_reaches(f,[x,self.terrain.height(x,z),z])
               for f in combat.active_fires(self,self.clock())):return False
        # Check the whole vehicle, including a bumper already over the lip.
        # Avoid live mesh work for distant vehicles.
        def overlaps(bounds):
            b,s=bounds
            return math.hypot(max(0.,b[0]-x,x-b[0]-s[0]),max(0.,b[2]-z,z-b[2]-s[2]))<=r+.25
        from free_traffic import car_bounds
        for c in self.traffic.cars.values():
            if c.get('towed'):continue
            # A passing NPC will have cleared the road by the time the crew
            # arrives. Never waive the live check while actually working.
            if dispatch and (c is self.maintenance.transport.car or
                    (c.get('npc') and c.get('owner') is None and not c.get('parked')
                     and c.get('hp',0)>0 and abs(c.get('speed',0.))>1.)):continue
            p=c['position']
            if abs(x-p[0])<r+10 and abs(z-p[2])<r+10 and overlaps(car_bounds(p,c['yaw'],c)):return False
        if any(not getattr(s,'manualCar',None) and overlaps(s.bounds()) for s in self.service_damage.services()):return False
        for actor in (*self.players.values(),*self.village.npcs):
            if actor.get('vehicle') or actor.get('medicalInCar') or actor.get('maintenanceRole'):continue
            px,_,pz=actor['position']
            if math.hypot(px-x,pz-z)<r+.3:return False
        return True

    def repair_crater(self,ident):
        # Revalidate at completion, not just when dispatching the truck.
        site=self._blasts.get(ident)
        if not site or self.clock()<site[2] or not self.crater_clear(ident):return False
        # Repeated shots down the same hole are a single job. Only remove
        # matching centres and radii, never a neighbouring overlapping cut.
        completed=[key for key,(mark,_,_) in self._blasts.items() if mark[:3]==site[0][:3]]
        with closing(sqlite3.connect(self.path)) as db,db:
            db.executemany('DELETE FROM ground_blasts WHERE id=?',((key,) for key in completed))
        for key in completed:del self._blasts[key]
        self._refresh_blasts()
        return True

    def blast_ground(self,point):
        x,y,z=point
        terrain=self.terrain
        height=terrain.height(x,z)
        if abs(y-height)>1.35 or abs(x)>TERRAIN_HALF-2 or not -TERRAIN_HALF+2<=z<=SOUTH-2 or terrain.water(x,z)>0:return
        if math.hypot(x-SPAWN[0],z-SPAWN[2])<5:return
        surfaces=self.traffic.tire_surfaces
        surface=self._blast_surface(x,z)
        fixed=[r['bounds'] for r in self.village.structure.rows.values()]
        fixed.extend(r['bounds'] for r in (self.medical.station,self.traffic.service.station if self.traffic.service else None,
                                            self.village.construction,self.police_station,self.fire_station) if r)
        fixed.extend(block_bounds(b) for b in self.blocks.values())
        if z>TERRAIN_HALF:fixed.extend(r['bounds'] for r in self.harbor_parts)
        else:
            # A crater under a fixed support used to relocate the beach bar
            # after restart and discard its saved holes as a relocated asset.
            fixed.extend(self.world_damage.groups[k]['bounds'] for k in self.world_damage.shells
                         if k.startswith(('base:','airport:','beach-')) and k in self.world_damage.groups)
        fixed.extend(r['bounds'] for r in self.village.rows.values() if r['kind']=='tree' and r['hp']>0 and
                     abs(r['bounds'][0][0]-x)<8 and abs(r['bounds'][0][2]-z)<8)
        # Each vertex affects the four neighbouring 2 m cells. Protect even
        # narrow sidewalks which could fall between discrete ground samples.
        fixed.extend(([r['x']-r['w']/2,0,r['z']-r['d']/2],[r['w'],0,r['d']])
                     for r in ROADS if r['kind']=='walk')
        def protected(px,pz,margin):
            return any(b[0]-margin<=px<=b[0]+s[0]+margin and b[2]-margin<=pz<=b[2]+s[2]+margin for b,s in fixed)
        def deformable(px,pz):
            return (surfaces.at(px,pz) in ('grass','asphalt','street','gravel','dirt') and
                    all(math.hypot((px-l['x'])/l['rx'],(pz-l['z'])/l['rz'])>1.03 for l in terrain.doc['lakes']))
        strength=1.-.52*max(0.,y-height)
        radius=3.65
        depth=60 if surface=='asphalt' else 78
        changes=[]
        if deformable(x,z) and not protected(x,z,0):
            ci,cj=round((x+TERRAIN_HALF)/TERRAIN_STEP),round((z+TERRAIN_HALF)/TERRAIN_STEP)
            for i in range(max(1,ci-2),min(TERRAIN_N-1,ci+3)):
                for j in range(max(1,cj-2),min(terrain.rows-1,cj+3)):
                    px,pz=i*TERRAIN_STEP-TERRAIN_HALF,j*TERRAIN_STEP-TERRAIN_HALF
                    t=math.hypot(px-x,pz-z)/radius
                    if t>=1 or protected(px,pz,TERRAIN_STEP+.05):continue
                    if math.hypot(px-SPAWN[0],pz-SPAWN[2])<5:continue
                    if not all(deformable(px+a,pz+b) for a in (-2,0,2) for b in (-2,0,2)):continue
                    drop=round(depth*strength*(1-t*t)**2)
                    if drop>0:changes.append([j*TERRAIN_N+i,drop])
        mark=[round(x,3),round(z,3),radius if changes else 2.45,max((v for _,v in changes),default=0),surface]
        ident=self._next_blast
        # Use stable job IDs, even if a repair removed the last row. A
        # subsequent hit resets the quiet time at overlapping work sites.
        nearby=[key for key,([px,pz,r,*_],_,_) in self._blasts.items() if math.hypot(px-x,pz-z)<r+mark[2]]
        ready=self.clock()+CRATER_QUIET
        deadline=self.day.wall()+CRATER_QUIET
        oldest=None
        if len(self._blasts)>=MAX_GROUND_BLASTS:
            # At the history limit avoid lifting the ground under a car.
            oldest=next((key for key in self._blasts if self.crater_clear(key)),next(iter(self._blasts)))
        with closing(sqlite3.connect(self.path)) as db,db:
            db.execute('INSERT INTO ground_blasts(id,x,z,r,depth,surface,changes,ready_at) VALUES(?,?,?,?,?,?,?,?)',
                       (ident,*mark,json.dumps(changes,separators=(',',':')),deadline))
            db.executemany('UPDATE ground_blasts SET ready_at=? WHERE id=?',((deadline,key) for key in nearby))
            if oldest is not None:db.execute('DELETE FROM ground_blasts WHERE id=?',(oldest,))
        self._next_blast+=1
        for key in nearby:
            old,edits,_=self._blasts[key]
            self._blasts[key]=(old,edits,ready)
        if oldest is not None:del self._blasts[oldest]
        self._blasts[ident]=(mark,changes,ready)
        self._refresh_blasts()

    def load_construction_edits(self):
        self.earth_edits={};self.construction_key=None
        site=self.village.construction
        if not site:return
        self.construction_key=json.dumps(site['bounds'][0],separators=(',',':'))
        with closing(sqlite3.connect(self.path)) as db,db:
            db.execute('CREATE TABLE IF NOT EXISTS construction_earth(site TEXT NOT NULL,idx INTEGER NOT NULL,height INTEGER NOT NULL,PRIMARY KEY(site,idx))')
            db.execute('CREATE TABLE IF NOT EXISTS construction_damage(site TEXT NOT NULL,id TEXT NOT NULL,hp INTEGER NOT NULL,PRIMARY KEY(site,id))')
            db.execute('CREATE TABLE IF NOT EXISTS construction_fall(site TEXT NOT NULL,id TEXT NOT NULL,sign INTEGER NOT NULL,PRIMARY KEY(site,id))')
            falls=dict(db.execute('SELECT id,sign FROM construction_fall WHERE site=?',(self.construction_key,)))
            for i,height in db.execute('SELECT idx,height FROM construction_earth WHERE site=?',(self.construction_key,)):
                if 0<=i<len(self.terrain.heights) and -80<=height<=80:
                    self.terrain.heights[i]=height;self.earth_edits[i]=height
            damage=dict(db.execute('SELECT id,hp FROM construction_damage WHERE site=?',(self.construction_key,)))
        for p in site['parts']+site['colliders']:
            if p['id'] in damage and not p.get('constructionTile'):p['hp']=max(0,min(100,damage[p['id']]))
        for p in site['parts']:
            if p['asset']=='construction-fence' and p['hp']==0:self.village.fall_fence(p,falls.get(p['id'],1))
        self.terrain._visual_packet=None
    def persist_construction_damage(self,parts):
        rows=[(self.construction_key,p['id'],p['hp']) for p in parts]
        fallen=[(self.construction_key,p['id'],p['fallSign']) for p in parts if p.get('fallSign')]
        if not rows:return
        with closing(sqlite3.connect(self.path)) as db,db:
            db.executemany('INSERT OR REPLACE INTO construction_damage VALUES(?,?,?)',rows)
            if fallen:db.executemany('INSERT OR REPLACE INTO construction_fall VALUES(?,?,?)',fallen)

    def damage_construction(self,identifier,amount,fall_sign=1,*,persist=True):
        site=self.village.construction
        if not site or amount<=0:return False
        p=next((p for p in site['parts'] if p['id']==identifier and p['asset'] in ('construction-fence','construction-cabin') and p['hp']>0),None)
        if p is None:return False
        p['hp']=max(0,p['hp']-amount)
        for part in site['colliders']:
            if part['id']==identifier:part['hp']=p['hp']
        if p['hp']==0 and p['asset']=='construction-fence':self.village.fall_fence(p,fall_sign)
        if persist:self.persist_construction_damage([p])
        if p['asset']=='construction-fence' and getattr(self,'maintenance',None):
            self.maintenance.damaged('construction:'+identifier,self.clock())
        if p['hp']>0:self.visual_revision()
        else:self.revision+=1
        return True

    def construction_fence(self,identifier):
        site=self.village.construction
        return next((p for p in (site or {}).get('parts',())
                     if p['id']==identifier and p['asset']=='construction-fence'),None)

    def repair_construction_fence(self,identifier):
        """Restore a fallen original panel without trapping an actor or car."""
        part=self.construction_fence(identifier)
        if part is None or part['hp']>=100 or not self.construction_key:return False
        # The standing shape, not the low fallen surface, is the volume that
        # becomes solid again. Share the live service restoration guard.
        if not self.service_damage.clear_for_repair([part]):return False
        with closing(sqlite3.connect(self.path)) as db,db:
            db.execute('INSERT OR REPLACE INTO construction_damage VALUES(?,?,?)',(self.construction_key,identifier,100))
            db.execute('DELETE FROM construction_fall WHERE site=? AND id=?',(self.construction_key,identifier))
        part['hp']=100;part.pop('fallSign',None)
        site=self.village.construction
        site['colliders']=[p for p in site['colliders'] if p['id']!=identifier+':fallen']
        for collider in site['colliders']:
            if collider['id']==identifier:collider['hp']=100
        self.clear_impacts([identifier]);self.revision+=1
        return True
    def excavate(self,c,tip,action):
        site=self.village.construction
        if not site or not self.construction_key:return False
        x,y,z=tip;b,s=site['bounds']
        if not(b[0]+1<x<b[0]+s[0]-1 and b[2]+1<z<b[2]+s[2]-1):return False
        if action=='interact':
            box=[x-.45,y-.45,z-.45];size=[.9,.9,.9]
            for part in site['colliders']:
                if part['hp']>0 and not part.get('constructionTile') and prism_overlap(box,size,part):
                    return self.damage_construction(part['id'],35)
            return False
        ground=self.terrain.height(x,z)
        if not ground-.24<=y<=ground+(.55 if action=='dig' else 1.65):return False
        i=round((x+TERRAIN_HALF)/TERRAIN_STEP);j=round((z+TERRAIN_HALF)/TERRAIN_STEP)
        if not(1<=i<TERRAIN_N-1 and 1<=j<self.terrain.rows-1):return False
        gx=i*TERRAIN_STEP-TERRAIN_HALF;gz=j*TERRAIN_STEP-TERRAIN_HALF;k=j*TERRAIN_N+i
        # The changed vertex influences its four adjacent heightfield cells.
        # Keep that complete footprint inside the site and away from every
        # permanent building, fence foundation, road and player-built object.
        margin=TERRAIN_STEP+.18
        if not(b[0]+margin<=gx<=b[0]+s[0]-margin and b[2]+margin<=gz<=b[2]+s[2]-margin):return False
        def close(box):
            p,d=box
            return p[0]-margin<=gx<=p[0]+d[0]+margin and p[2]-margin<=gz<=p[2]+d[2]+margin
        if any(close(p['bounds']) for p in site['parts']) or any(close(block_bounds(p)) for p in self.blocks.values()):return False
        for other in self.traffic.cars.values():
            if abs(other['position'][0]-gx)<2.7 and abs(other['position'][2]-gz)<2.7:return False
        if any(abs(p['position'][0]-gx)<2.5 and abs(p['position'][2]-gz)<2.5 for p in self.players.values() if p.get('vehicle')!=c['id']):return False
        old=self.terrain.heights[k];load=c.get('bucketSoil',0)
        if action=='dig':amount=min(12,80+old,48-load);new=old-amount;load+=amount
        elif action=='dump':amount=min(12,80-old,load);new=old+amount;load-=amount
        else:return False
        if amount<=0:return False
        with closing(sqlite3.connect(self.path)) as db,db:
            db.execute('INSERT OR REPLACE INTO construction_earth VALUES(?,?,?)',(self.construction_key,k,new))
        self.terrain.heights[k]=new;self.earth_edits[k]=new;c['bucketSoil']=load
        self.terrain._visual_packet=None
        return True

    @staticmethod
    def record_avatar_wound(target,point,direction,zone,sequence,weapon='pistol'):
        x,y,z=(point[i]-target['position'][i] for i in range(3));c=math.cos(target['yaw']);s=math.sin(target['yaw'])
        dx,dy,dz=direction
        kind='bruise' if weapon in combat.MELEE else 'blast' if weapon=='launcher' else 'shot'
        wound={'id':sequence,'zone':zone,'kind':kind,'weapon':weapon,'point':[round(c*x-s*z,3),round(y,3),round(s*x+c*z,3)],
               'direction':[round(c*dx-s*dz,4),round(dy,4),round(s*dx+c*dz,4)]}
        target['wounds']=(target.get('wounds',[])+[wound])[-6:]

    def peer_hit_fields(self,row,now):
        return {**combat.melee_pose(row,now),**combat.hit_fields(row,now),'wounds':list(row.get('wounds',[]))}

    def player_defeats(self,now):
        rows=getattr(self,'_player_defeats',{})
        for slot,body in list(rows.items()):
            if now-body['deadAt']>=2.8:rows.pop(slot,None)
        return [{**{k:v for k,v in body.items() if k!='deadAt'},'deadAge':max(0.,now-body['deadAt']),'hitAge':max(0.,now-body['deadAt'])}
                for body in rows.values()]

    def blast_fire_snapshot(self,now):
        return [{'id':ident,'point':list(point),'ground':ground,'age':now-due}
                for ident,due,point,ground in self.blast_fires if 0<=now-due<combat.FIRE_LIFETIME]

    def furniture_snapshot(self,now):
        # A late join sees the same open drawers, screens and remaining time.
        # Removed items cannot retain a state when eventually repaired.
        if not self.house_actions:return []
        items=[]
        for key,(kind,start,portions) in tuple(self.house_actions.items()):
            part=self.village.structure.parts.get(key)
            ttl=HOUSE_ACTIVITIES.get(kind)
            counter=kind=='dining' and part and part.get('type')=='kitchen'
            if not part or part['hp']<=0 or (ttl and now>=start+ttl[0]):
                del self.house_actions[key]
            elif counter:
                items.append({'id':key,'type':'kitchen','ready':now>=start,
                              'age':round(now-start+HOUSE_ACTIVITIES['kitchen'][0],2)})
            elif now>=start:
                event={'id':key,'type':kind,'age':round(now-start,2)}
                if portions:event['portions']=portions
                items.append(event)
        return items

    def asset_plan_snapshot(self):
        """Only the public inputs used by worldAssetNeeds and buildWorldAssetPlan."""
        def station(controller):
            site = controller.station if controller else None
            if not site:
                return None
            return {'origin': site.get('origin'),
                    'parts': [{'bounds': p['bounds']} for p in site['parts']]}

        def vehicle(controller):
            if not controller or not controller.station:
                return None
            return {'position': controller.position[:]}

        service = self.traffic.service
        vehicle_keys = ('kind', 'assetModel', 'position', 'publicBus', 'serviceMachine', 'fireEngine')
        # Send only the selected plots and model hints, never the collision
        # geometry. The compact and full plans should request the same files.
        sites = []
        for row in self.village.rows.values():
            if row.get('kind') == 'park':
                hints = [{k: p[k] for k in ('type', 'model') if k in p}
                         for p in row['colliders']
                         if p.get('model') == 'park-bench' or p.get('type') in ('rowan', 'picnic-table')]
                sites.append({'kind': 'park', 'id': row['id'], 'colliders': hints})
            elif row.get('kind') == 'transit-stop' and row.get('platform', {}).get('shelter'):
                sites.append({'kind': 'transit-stop', 'platform': {'shelter': True}})
        return {
            'assetPlan': True, 'revision': self.revision,
            'siteScenery': sites,
            'powerSite': bool(self.terrain.doc.get('frontier', {}).get('sites', {}).get('power')),
            'terrain': {'harbor': {'models': self.terrain.doc.get('harbor', {}).get('models', [])}},
            'scenery': [{k: row[k] for k in ('kind', 'modelKey', 'bounds') if k in row}
                        for row in self.village.rows.values() if row.get('modelKey') or row.get('kind') == 'beach'],
            'villageRoads': ROADS,
            'trafficSignals': self.traffic.flow.snapshot(),
            'serviceStation': station(service), 'hospital': station(self.medical),
            'towTruck': vehicle(service), 'ambulance': vehicle(self.medical),
            'vehicles': [{k: car[k] for k in vehicle_keys if k in car}
                         for car in self.traffic.cars.values()],
        }

    def window_snapshot(self,revision=-1):
        # Read-only public geometry and actors, without a Free World lease.
        if type(revision) is not int:revision=-1
        service=self.traffic.service
        wall_time=self.day.wall()
        event_now=self.clock()
        result={'revision':self.revision,'dayPhase':self.day.phase(wall_time),'weatherTime':wall_time,
                'aircraft':self.airfield.snapshot(),
                'vehicles':self.traffic.snapshot(self.players,event_now),'trafficTime':self.traffic.simulation_time(),
                'trafficSignals':self.traffic.flow.snapshot(),'streetFurniture':self.street_damage_snapshot(),
                'worldFractures':self.world_fracture_snapshot(),'towTruck':service.snapshot(event_now) if service else None,
                'ambulance':self.medical.snapshot(event_now),'npcs':self.village.snapshot(),
                'cityLife':self.city_life.snapshot(),
                'corpses':self.village.corpses(self.clock())+self.player_defeats(self.clock()),
                'peers':[{**{k:r[k] for k in ('slot','nickname','avatar','position','yaw','stance','hp','life','score','weapon')},**self.peer_hit_fields(r,self.clock()),
                          'seat':r.get('seat'),'vehicle':r.get('vehicle'),'parachute':parachute_pose(r)} for r in self.players.values()]}
        if revision!=self.revision:
            result.update(serviceStation=service.station if service else None,hospital=self.medical.station,
                streetObjects=list(self.street_furniture.values()),
                scenery=[{**r,**({'damage':dict(r['damage']),'door':dict(r['door'])} if 'damage' in r else {}),
                          **({'fallAge':max(0.,self.clock()-r['fallAt'])} if r.get('fallAt') is not None else {})} for r in self.village.rows.values()],
                villageRoads=ROADS,townGrowth=self.growth.public,residentialParking=self.residential_parking,
                blocks=[{**{k:v for k,v in b.items() if k!='owner'},**({'modelName':self.models[b['model']]['name'],'modelBytes':self.models[b['model']]['bytes']} if b['model'] in self.models else {})} for b in self.blocks.values()])
        result['population']=self.households.public
        if revision!=self.revision:result['annexes']=self.renovations.public
        result['terrainEdits']=list(self.earth_edits.items())
        result['groundBlasts']=self.ground_blasts
        result['maintenance']=self.maintenance.snapshot()
        if self.site_work.site:result['constructionWork']=self.site_work.public
        result['cellLocks']=self.cell_locks
        result['blastFires']=self.blast_fire_snapshot(event_now)
        result['houseFires']=house_fire.snapshot(self,event_now)
        result['buildingRuins']=house_fire.ruins(self)
        result['settledDebris']=world_rubble.settled(self)
        result['buildingScars']=list(self.building_scars.values())
        result['houseActions']=self.furniture_snapshot(self.clock())
        if revision<0:result.update(terrain=self.terrain.doc,terrainVisual=self.terrain.visual_packet())
        return result

    def room_can_read_asset(self,player,identifier,kind):
        self.day.prune(self.clock())
        return player in self.day.rooms and any(b.get(kind)==identifier and b.get('hp',0)>0 for b in self.blocks.values())

    def patch_scene_doors(self,doors):
        """Publish only changed door rows when every other slot is stable."""
        if self._scene_slots is None or self._moved_leaves is None:return False
        previous=self._scene_packet
        changes={ident:self._hospital_index._by_id[ident] for ident in self._moved_leaves}
        for ident,opened in doors.items():
            if self._scene_key[1][ident]==opened:continue
            if ident.startswith('police:cellGate:'):
                if self.world_damage.fractures.get('police',{}).get('cuts'):return False
                changes[ident]=self.police_parts[int(ident.rsplit(':',1)[1])]
                continue
            if ident in self.village.structure.room_doors:
                changes[ident]=self.village.structure.room_doors[ident][opened]
                continue
            part=door_part(self.village.structure.rows[ident])
            if opened or part['hp']<=0:
                part={'id':part['id'],'bounds':part['bounds'],'hp':0,'collisionInactive':True}
            changes[part['id']]=part
        if not changes or not changes.keys()<=self._scene_slots.keys():return False
        rows=previous['buildings'][:]
        offset=previous['count']-len(rows)
        spans=list(self._scene_spans)
        indices=[]
        for ident,part in changes.items():
            index=self._scene_slots[ident]
            rows[index]=part
            spans[offset+index]=scene_span(part['bounds'])
            indices.append(offset+index)
        cells=patch_scene_cells(previous['cells'],self._scene_spans,spans,indices)
        self._scene_spans=tuple(spans)
        self._scene_epoch+=1
        self._scene_packet={**previous,'epoch':self._scene_epoch,'buildings':rows,'cells':cells}
        self._transport_snapshots.patch_scene(previous,self._scene_packet,self._scene_slots,changes)
        return True

    def scene_packet(self):
        # The server already has exact Voronoi/prism colliders. Reuse them
        # and build the spatial index once for all connected browsers.
        if self._scene_revision==self.revision and self._scene_packet is not None:return self._scene_packet
        blocks=list(self.blocks.values())
        # A tree and its stump share a permanent slot. Only the scenery row
        # changes on impact or regrowth. The browser excludes inactive trunks
        # from exact tests, so no building or hospital cell needs renumbering.
        trees=[r for r in self.village.rows.values() if r['kind']=='tree']
        buildings=self.village.structure.rows.values()
        scheduled=getattr(self,'_simulation_active',False)
        doors={r['id']:r['door']['open'] for r in buildings}
        doors.update((key,leaf['open']) for r in buildings for key,leaf in r.get('roomDoors',{}).items())
        if self.police_station and 'police' not in self.building_ruins:
            for index,i in enumerate(self.police_station['cells']):
                doors[self.police_parts[i]['id']]=not self.cell_locks & (1<<index)
        layout=(scheduled,tuple((b['id'],b['hp']>0,tuple(map(tuple,block_bounds(b)))) for b in blocks),
             tuple((r['id'],tuple(map(tuple,r['bounds']))) for r in trees),
             tuple((r['id'],tuple(sorted(r.get('damage',{}).items())),tuple(sorted(r.get('openWindows',{}).items()))) for r in buildings),
             tuple((p['id'],tuple(map(tuple,p['bounds']))) for p in self.village.construction_solids()),
             tuple((k,bool(d.get('open'))) for k,d in sorted((getattr(self.village,'construction',None) or {}).get('doors',{}).items())),
             bool((getattr(self.village,'construction',None) or {}).get('door',{}).get('open')),
             self.service_damage.scene_key(exclude_hospital=True) if scheduled else self.service_damage.scene_key(),
             tuple((p['id'],p['bounds'][1][1]) for p in self.growth.colliders),
             tuple(p['id'] for p in self.renovations.colliders),
             tuple(p['id'] for p in self.street_solids()),
             frozenset(self.world_damage.removed),self.world_damage.breach_epoch,
             tuple(p['id'] for p in world_rubble.settled(self) if 'rubbleFor' not in p),
             tuple(k for k in ('police','firehouse') if k in self.building_ruins))
        inactive=self.service_damage.inactive_groups()
        key=(layout,doors,getattr(self,'_hospital_collision_epoch',0) if scheduled else self.medical.interior_scene_key(),
             tuple(inactive))
        if scheduled and self._scene_packet is not None and self._scene_key is not None and key!=self._scene_key:
            if self._scene_key[:3]==key[:3] and self._scene_slots is not None:
                # Only a service mask changed. Reuse all hospital cells and
                # the original static index, including on a delayed client.
                previous=self._scene_packet
                self._scene_epoch+=1
                self._scene_packet={**previous,'epoch':self._scene_epoch}
                if inactive:self._scene_packet['inactiveServices']=inactive
                else:self._scene_packet.pop('inactiveServices',None)
                self._transport_snapshots.patch_scene(previous,self._scene_packet,self._scene_slots,{})
                self._scene_key=key
            elif self._scene_key[0]==layout and self._scene_key[3]==key[3] and self.patch_scene_doors(doors):
                self._scene_key=key
        if key!=self._scene_key or self._scene_packet is None:
            # Keep destroyed player blocks in the index for repair selection.
            # The client still applies its own includeDestroyed/hp policy.
            colliders=list(self.village.structure.solids())+list(self.village.construction_solids())+self.medical.scene_solids(scheduled)
            if self.traffic.service:colliders+=self.traffic.service.solids(include_ruins=True)
            colliders+=self.world_damage.station_rows('police',self.police_parts)
            colliders+=self.world_damage.station_rows('firehouse',self.fire_parts)
            colliders.extend(p for p in self.active_frontier if p['hp']>0)
            colliders.extend(world_rubble.static_slots(self))
            colliders+=self.growth.colliders
            colliders+=self.renovations.colliders
            colliders.extend(self.street_solids())
            colliders.extend(p for p in self.world_damage.park_solids() if p['hp']>0)
            # Native collision IDs are stable. Keep their slot numbers stable
            # too: opening one door must not shift thousands of subsequent
            # hospital parts and invalidate every spatial bin on the wire.
            # Inactive slots carry no physical geometry and can be reactivated
            # in place when a door closes or a repair restores a part.
            ids=[p.get('id') for p in colliders]
            self._scene_slots=None
            previous=(self._scene_packet or {}).get('buildings',())
            old_ids=[p.get('id') for p in previous]
            if (all(isinstance(i,str) for i in ids+old_ids)
                    and len(set(ids))==len(ids) and len(set(old_ids))==len(old_ids)):
                active=dict(zip(ids,colliders))
                stable=[]
                for part in previous:
                    ident=part['id']
                    live=active.pop(ident,None)
                    if live is not None:stable.append(live)
                    elif part.get('collisionInactive'):stable.append(part)
                    else:stable.append({'id':ident,'bounds':part['bounds'],'hp':0,'collisionInactive':True})
                stable.extend(active.values())
                colliders=stable
                if scheduled:self._scene_slots={p['id']:i for i,p in enumerate(colliders)}
            bounds=[block_bounds(b) for b in blocks]+[r['bounds'] for r in trees]+[r['bounds'] for r in colliders]
            self._scene_epoch+=1
            previous_cells=(self._scene_packet or {}).get('cells')
            self._scene_spans,cells=update_scene_bins(bounds,getattr(self,'_scene_spans',()),previous_cells)
            self._scene_packet={'version':1,'epoch':self._scene_epoch,'cellSize':SCENE_CELL,
                                'count':len(bounds),'treeSlots':len(trees),'buildings':colliders,'cells':cells}
            if inactive:self._scene_packet['inactiveServices']=inactive
            self._scene_key=key
        self._moved_leaves=set()
        self._scene_revision=self.revision
        return self._scene_packet

    def visual_revision(self):
        # A bullet hole or non-destroying wall hit changes presentation HP
        # and persisted marks, not walk/vehicle collision. Preserve the
        # shared six-floor collider packet and spatial bins if still fresh.
        # If any unrelated structural change already made the packet stale,
        # do not advance its revision: the next snapshot must rebuild it.
        cached=self._scene_packet is not None and self._scene_revision==self.revision
        solid_key=(self.revision,self.village.door_revision)
        solid_cached=getattr(self,'_solid_key',None)==solid_key and getattr(self,'_solid_index',None) is not None
        self.revision+=1
        if cached:self._scene_revision=self.revision
        if solid_cached:self._solid_key=(self.revision,self.village.door_revision)

    def _ensure_impact_writer(self):
        # Only production FreeWorld instances have the initialized ID counter.
        # Minimal test doubles preserve their existing synchronous SQL behavior.
        if not hasattr(self,'_impact_next_id'):return None
        if self._impact_writer is None:
            self._impact_writer=ImpactPersistence(self.path,self._impact_marks)
        return self._impact_writer

    def clear_impacts(self,targets):
        # Materialize generators before executing SQL and update the cache only
        # after a successful transaction. The authoritative world lock protects
        # all normal game mutations.
        targets=set(targets)
        if not targets:return
        with self.lock:
            writer=self._ensure_impact_writer()
            if writer is None:
                with closing(sqlite3.connect(self.path)) as db,db:
                    db.executemany('DELETE FROM free_impacts WHERE target=?',((t,) for t in targets))
            self._impact_marks=[m for m in self._impact_marks if m['target'] not in targets]
            if writer is not None:writer.update(self._impact_marks)
    def record_impact(self,target,kind,object_id,shot,severity):
        # Server-derived game ray only. Shared cosmetic marks have a strict
        # budget, retained in SQLite and mirrored in RAM for fast snapshots.
        mark={'target':target,'kind':kind,'object':object_id,'origin':shot['origin'],'direction':shot['direction'],
              'distance':shot['distance'],'severity':max(1,min(6,int(severity)))}
        with self.lock:
            # Preserve the last 12 marks per target and last 384 overall.
            existing=self._impact_marks
            target_ids=[m['id'] for m in existing if m['target']==target]
            writer=self._ensure_impact_writer()
            if writer is None:
                # Legacy standalone test stores still persist immediately.
                with closing(sqlite3.connect(self.path)) as db,db:
                    ident=db.execute('INSERT INTO free_impacts(target,mark) VALUES(?,?)',
                                     (target,json.dumps(mark,separators=(',',':')))).lastrowid
            else:
                self._impact_next_id+=1
                ident=self._impact_next_id
            removed=set(target_ids[:-11]) if len(target_ids)>=12 else set()
            survivors=[m for m in existing if m['id'] not in removed]
            if len(survivors)>=384:
                removed.update(m['id'] for m in survivors[:len(survivors)-383])
            if writer is None and removed:
                with closing(sqlite3.connect(self.path)) as db,db:
                    db.executemany('DELETE FROM free_impacts WHERE id=?',((i,) for i in removed))
            self._impact_marks=[m for m in existing if m['id'] not in removed]
            saved={'id':ident,**mark}
            self._impact_marks.append(saved)
            if writer is not None:writer.update(self._impact_marks)
            self.visual_revision()
            return saved
    def impact_snapshot(self):
        # A detached list prevents accidental callers from changing cache state.
        with self.lock:
            return [dict(mark) for mark in self._impact_marks]
    def init_street_furniture(self):
        # The village layout and the signal controller are the authoritative
        # site sources. IDs are deterministic for the built-in layout.
        self.street_furniture={}
        self.street_fractures={}
        def add(key,kind,position,yaw):
            x,y,z=position
            self.street_furniture[key]={'id':key,'kind':'street-furniture','asset':kind,
                'position':list(position),'yaw':yaw,'hp':100,'solid':True,
                'bounds':[[x-.12,y,z-.12],[.24,4. if kind=='street-lamp' else 3.6,.24]]}
        index=0
        for r in ROADS:
            if r['kind']!='street':continue
            for side in (-1,1):
                z=r['z']-r['d']/2+(5 if side<0 else 11)
                while z<r['z']+r['d']/2-1:
                    add('lamp:'+str(index),'street-lamp',[r['x']+side*(r['w']/2+2.10),0.,z],-side*math.pi/2)
                    index+=1;z+=14
        for j in self.traffic.flow.junctions:
            if j['virtual']:continue
            for a in j['arms']:
                add('signal:'+j['id']+':'+a['id'],'traffic-light',a['position'],a['yaw'])
        with closing(sqlite3.connect(self.path)) as db,db:
            db.execute('CREATE TABLE IF NOT EXISTS street_furniture(id TEXT PRIMARY KEY,hp INTEGER NOT NULL,impact TEXT)')
            if 'impact' not in {r[1] for r in db.execute('PRAGMA table_info(street_furniture)')}:
                db.execute('ALTER TABLE street_furniture ADD COLUMN impact TEXT')
            for key,hp,impact in db.execute('SELECT id,hp,impact FROM street_furniture'):
                if key in self.street_furniture:self.street_furniture[key]['hp']=max(0,min(100,hp))
                if 0<hp<100 and impact:
                    import harbor_fracture
                    try:record=json.loads(impact)
                    except ValueError:continue
                    if harbor_fracture.valid(record) and not record['cuts']:self.street_fractures[key]=record
        self.traffic.flow.street_furniture=self.street_furniture

    def add_country_street_lamps(self):
        """Stagger lights outside the paved shoulder, never inside a traffic lane.
        Keep existing lamp IDs intact, and use route/station IDs for new posts.
        The same rows already drive collision, damage, repair and client sync.
        """
        from free_terrain import distance_rect, ROAD_SHOULDER
        from town_growth import LOTS, house, footprints, roads_for
        roads=self.terrain.doc.get('roads', [])
        segments=[(a,b,r['width']/2+ROAD_SHOULDER) for r in roads
                  for a,b in zip(r['points'],r['points'][1:]) if math.dist(a,b)>1e-6]
        def gap(x,z,a,b):
            dx=b[0]-a[0];dz=b[1]-a[1]
            t=max(0.,min(1.,((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz)))
            return math.hypot(x-a[0]-t*dx,z-a[1]-t*dz)
        # Entire reserved lots and yards, including unfinished future houses.
        reserved=[p['bounds'] for p in self.village.rows.values() if 'bounds' in p]
        reserved.extend(block_bounds(b) for b in self.blocks.values())
        reserved.extend(p['bounds'] for p in self.harbor_parts)
        reserved.extend(p['bounds'] for p in self.street_furniture.values())
        reserved.extend(p['bounds'] for p in self.terrain.doc['frontier']['sites'].values())
        for row in (self.village.construction,self.police_station,self.fire_station,
                    self.medical.station,self.traffic.service.station if self.traffic.service else None):
            if row:
                reserved.append(row['bounds'])
                for name in ('apron','approach'):
                    if row.get(name):reserved.append(row[name])
                if row.get('taxiParking'):reserved.append(row['taxiParking']['bounds'])
        reserved.extend(self.growth.reserved)
        for key in LOTS:
            future=house(self,key);reserved.append(future["bounds"])
            reserved.extend(footprints({**future,"roads":roads_for(key)}))
        added=[]
        for r in roads:
            points=r['points']
            lengths=[math.dist(a,b) for a,b in zip(points,points[1:])]
            total=sum(lengths)
            # One pole every 13m, alternating road sides. Leave junction ends free.
            spacing=26 if r['id'].startswith('harbor-') else 13
            for i,station in enumerate(range(7,int(total-4),spacing)):
                remain=station
                for a,b,length in zip(points,points[1:],lengths):
                    if length>0 and remain<=length:break
                    remain-=length
                else:continue
                dx=(b[0]-a[0])/length;dz=(b[1]-a[1])/length
                cx=a[0]+dx*remain;cz=a[1]+dz*remain
                for side in (1 if i%2==0 else -1,-1 if i%2==0 else 1):
                    offset=r['width']/2+ROAD_SHOULDER+.65
                    x=round(cx-side*dz*offset,4);z=round(cz+side*dx*offset,4)
                    y=self.terrain.height(x,z)
                    if abs(x)>TERRAIN_HALF-1 or not -TERRAIN_HALF+1<=z<=SOUTH-1:continue
                    if self.terrain.water(x,z)>y+.025:continue
                    if any(gap(x,z,a,b)<width+.40 for a,b,width in segments):continue
                    if any(distance_rect(x,z,*box)<.55 for box in reserved):continue
                    if any(math.hypot(x-p['position'][0],z-p['position'][2])<5. for p in added):continue
                    key='lamp:road:'+r['id']+':'+str(i)+':'+str(side)
                    # Original lamp arm points along local +Z, back toward the road.
                    yaw=math.atan2(cx-x,cz-z)
                    part={'id':key,'kind':'street-furniture','asset':'street-lamp',
                          'position':[x,y,z],'yaw':yaw,'hp':100,'solid':True,
                          'bounds':[[x-.12,y,z-.12],[.24,4.,.24]]}
                    self.street_furniture[key]=part;added.append(part)
                    break
        with closing(sqlite3.connect(self.path)) as db:
            for key,hp in db.execute('SELECT id,hp FROM street_furniture'):
                if key.startswith('lamp:road:') and key in self.street_furniture:
                    self.street_furniture[key]['hp']=max(0,min(100,hp))

    def street_solids(self):
        return (p for p in getattr(self,'street_furniture',{}).values() if p['hp']>0)

    def street_damage_snapshot(self):
        out={key:p['hp'] for key,p in self.street_furniture.items() if p['hp']<100}
        out.update(self.world_damage.packet())
        return out

    def world_fracture_snapshot(self):
        # Sparse records only. Street and grouped scenery share the existing
        # wire format, but only real cuts can change a collision epoch.
        return {**self.world_damage.fractures,**self.street_fractures}

    def persist_street_damage(self,parts):
        rows=[(p['id'],p['hp'],json.dumps(self.street_fractures[p['id']]) if p['id'] in self.street_fractures else None) for p in parts]
        if not rows:return
        with closing(sqlite3.connect(self.path)) as db,db:
            db.executemany('INSERT OR REPLACE INTO street_furniture(id,hp,impact) VALUES(?,?,?)',rows)

    def damage_street_furniture(self,key,amount,*,persist=True,point=None):
        p=self.street_furniture.get(key)
        if not p or not p['hp'] or amount<=0:return False
        hp=max(0,p['hp']-int(amount))
        if hp==p['hp']:return False
        if not hp:
            self.street_fractures.pop(key,None)
        elif point is not None:
            self.street_fractures[key]={'point':[round(x,3) for x in point],'cuts':[]}
        p['hp']=hp
        if persist:self.persist_street_damage([p])
        maintenance=getattr(self,'maintenance',None)
        if maintenance:maintenance.damaged('street:'+key,self.clock())
        if hp>0:self.visual_revision()
        else:self.revision+=1
        return True

    def repair_street_furniture(self,key):
        """Restore the original upright fixture after checking its actual site."""
        part=self.street_furniture.get(key)
        if not part or part['hp']>=100:return False
        # A fallen lamp/signal has left the collision scene, but rebuilding it
        # must still reserve its original upright volume. Share the same live
        # occupancy guard as hospital furnishings and service structures.
        if not self.service_damage.clear_for_repair([part]):return False
        with closing(sqlite3.connect(self.path)) as db,db:
            db.execute('INSERT OR REPLACE INTO street_furniture(id,hp) VALUES(?,?)',(key,100))
        self.street_fractures.pop(key,None)
        part.update(hp=100,stage=0,solid=True)
        self.clear_impacts([key]);self.revision+=1
        return True

    def vehicle_damage_street(self,position,yaw,speed,vehicle=None):
        if abs(speed)<2.8:return False
        hits=[p for p in self.street_solids() if vehicle_solid_intersects(position,yaw,p,vehicle)]
        changed=[]
        for p in hits:
            if self.damage_street_furniture(p['id'],min(100,max(25,round(abs(speed)*15))),persist=False):
                changed.append(p)
        if changed:self.persist_street_damage(changed)
        return self.world_damage.vehicle_impact(position,yaw,speed,vehicle) or bool(changed)

    def exterior_solid_rows(self):
        for b in self.blocks.values():
            if b['hp']>0:yield {'id':b['id'],'bounds':block_bounds(b)}
        yield from self.village.solids()
        yield from self.street_solids()
        yield from world_rubble.settled(self)
        if hasattr(self,'world_damage'):
            yield from self.world_damage.station_rows('police',self.police_parts)
            yield from self.world_damage.station_rows('firehouse',self.fire_parts)
        else:
            yield from getattr(self,'police_parts',())
            yield from getattr(self,'fire_parts',())
        yield from (p for p in getattr(self,'active_frontier',()) if p['hp']>0)
        if hasattr(self,'growth'):yield from self.growth.colliders
        if hasattr(self,'renovations'):yield from self.renovations.colliders
        if getattr(self,'traffic',None) and self.traffic.service:yield from self.traffic.service.solids()
    def solid_rows(self):
        yield from self.exterior_solid_rows()
        if getattr(self,'medical',None):yield from self.medical.solids()

    def hospital_collision_index(self):
        if 'hospital' in getattr(self,'building_ruins',()):
            # Do not delete and re-bin every hospital floor for a global
            # mask. The dormant index still tracks its exact damage epoch.
            if not hasattr(self,'_empty_hospital'):self._empty_hospital=HospitalSolidIndex([])
            return self._empty_hospital
        key=getattr(self,'_hospital_collision_epoch',0)
        if getattr(self,'_hospital_index_key',None)!=key or getattr(self,'_hospital_index',None) is None:
            self._hospital_index=HospitalSolidIndex(self.medical.solids(),previous=getattr(self,'_hospital_index',None))
            self._hospital_index_key=key
        return self._hospital_index

    def restore_hospital_layout(self):
        """Reuse the prebuilt floor bins on a complete hospital rebuild.

        Damage removes cells from the live index. The load-time layout is
        safe only when exactly the same geometry has returned in order.
        Native door leaves may have moved during evacuation.
        """
        template = getattr(self,'_hospital_layout',None)
        if not template:return
        rows = self.medical.solids(include_ruins=True)
        if len(rows) != len(template):return
        moved = []
        for i,row in enumerate(rows):
            if row is not template[i]:return
            (x,y,z),(w,h,d) = row['bounds']
            if (x,z,x+w,z+d) != template.bounds[i] or (y,y+h) != template.heights[i]:
                if not row.get('doorLeaf'):return
                moved.append(row['id'])
        updated = template.moved_doors(moved) if moved else template
        if updated is not None:
            self._hospital_index = updated
            self._hospital_index_key = getattr(self,'_hospital_collision_epoch',0)

    def prune_hospital_collision_index(self,parts):
        # Under the world lock each destroyed part advances the epoch once.
        # Any additional change (repair, layout, door) requires a fresh build.
        epoch=getattr(self,'_hospital_collision_epoch',0)
        if not parts or getattr(self,'_hospital_index_key',None)!=epoch-len(parts):
            return
        updated=self._hospital_index.without_destroyed(parts)
        if updated is not None:
            self._hospital_index=updated
            self._hospital_index_key=epoch

    def collision_solids(self):
        # Scheduled ticks and walking packets share the unchanged static
        # scene. Doors and geometry edits invalidate it by revision; live
        # vehicles/services remain separate collision queries. Request-only
        # worlds keep fresh views for direct/manual fixture edits.
        if not (getattr(self,'_simulation_active',False) or getattr(self,'_simulating',False)):
            return SolidIndex(self.solid_rows())
        key=(self.revision,self.village.door_revision)
        if getattr(self,'_solid_key',None)!=key or getattr(self,'_solid_index',None) is None:
            began=time.perf_counter()
            prior=getattr(self,'_solid_index',None)
            exterior=SolidIndex(self.exterior_solid_rows(),previous=prior.zones[0] if isinstance(prior,ZonedSolidIndex) else None)
            self._solid_index=ZonedSolidIndex(exterior,self.hospital_collision_index())
            self._solid_key=key
            elapsed=(time.perf_counter()-began)*1000.
            if elapsed>=75 and self.clock()-getattr(self,'_last_slow_index_log',-math.inf)>2.:
                self._last_slow_index_log=self.clock()
                print('SL-WORLD '+json.dumps({'transport':'simulation',
                    'event':'slow-solid-index','ms':round(elapsed,1),
                    'rows':len(self._solid_index),
                    'stableIds':self._solid_index._stable,
                    'changedCells':self._solid_index._changed_cells},
                    separators=(',',':')),flush=True)
        return self._solid_index
    def solid_boxes(self):
        for b in self.solid_rows():yield b['bounds']
    def placement_actors(self):
        # Same order and live-resident rule as the network snapshot. Under
        # the world lock, placement only reads positions and stances.
        yield from self.players.values()
        for npc in self.village.npcs:
            if npc['hp']>0:yield npc
    def regrow_village(self):
        def occupied():
            for b in self.blocks.values():yield block_bounds(b)
            for r in self.placement_actors():
                yield self.body_box(r['position'])
            yield from self.growth.clearance
            yield from self.renovations.reserved
            for b in self.village.structure.solids():yield b['bounds']
            from free_traffic import car_bounds
            for c in self.traffic.cars.values():
                if not c.get('towed'):yield car_bounds(c['position'],c['yaw'],c)
            if self.traffic.service and self.traffic.service.station:yield self.traffic.service.bounds()
            if self.medical.station:
                yield self.medical.station['bounds'];yield self.medical.bounds()
        if self.village.regrow(occupied()):self.revision+=1
    def vehicle_damage_construction(self,position,yaw,speed,vehicle=None):
        """Apply vehicle contact damage to individual temporary fence panels."""
        if abs(speed)<2.8:return False
        site=self.village.construction
        if not site:return False
        fence_ids={p['id'] for p in site['parts'] if p['asset']=='construction-fence' and p['hp']>0}
        hits=[p for p in self.village.construction_solids()
              if p['id'] in fence_ids and vehicle_solid_intersects(position,yaw,p,vehicle)]
        changed=[]
        panels={p['id']:p for p in site['parts'] if p['id'] in fence_ids}
        for part in hits:
            panel=panels[part['id']]
            normal=-(math.cos(yaw-panel['yaw']))*speed
            sign=1 if normal>=0 else -1
            if self.damage_construction(part['id'],min(100,max(25,round(abs(speed)*20))),sign,persist=False):
                changed.append(panel)
        if changed:self.persist_construction_damage(changed)
        return bool(changed)

    def vehicle_damage_trees(self,position,yaw,speed,vehicle=None):
        if abs(speed)<3.2:return False
        changed=[];destroyed=[]
        # Reuse the same exterior candidates as the contact solver when
        # available. An earlier hit during this sweep may have edited them.
        index=getattr(self,'_solid_index',None)
        if isinstance(index,ZonedSolidIndex) and self._solid_key==(self.revision,self.village.door_revision):
            from free_traffic import car_bounds
            b,d=car_bounds(position,yaw,vehicle)
            rows=index.zones[0].nearby(b[0]-.001,b[2]-.001,b[0]+d[0]+.001,b[2]+d[2]+.001)
        else:rows=self.village.rows.values()
        for row in rows:
            if row.get('kind')!='tree' or row['hp']<=0 or not vehicle_solid_intersects(position,yaw,row,vehicle):continue
            # Keep live HP, falling and regrowth clocks in server RAM.
            # Persist all trees struck by this vehicle in one transaction.
            damage=min(100,max(12,round(abs(speed)*15)))
            self.village.damage_tree(row,damage,yaw if speed>=0 else yaw+math.pi,persist=False)
            changed.append(row)
            if row['hp']==0:destroyed.append(row['id'])
        if changed:
            self.village.persist_tree_damage(changed)
            if destroyed:
                self.clear_impacts(destroyed);self.revision+=1
            else:self.visual_revision()
        return bool(changed)
    def vehicle_damage_structure(self,position,yaw,speed,vehicle=None):
        # Fictional arcade destruction: only the contacted wall/door/furniture
        # cells, never an entire building. The saved damage and colliders use
        # the same Voronoi pieces as ordinary building damage.
        if abs(speed)<3.2:return False
        strong=abs(speed)>=6.0
        probes=[position]
        if strong and not (vehicle and vehicle.get('collisionShape')):
            sign=1 if speed>=0 else -1
            probes.append([position[0]-math.sin(yaw)*sign*.65,position[1],position[2]-math.cos(yaw)*sign*.65])
        structure=self.village.structure
        candidates=[]
        for part in structure.targets(position,5.):
            if part.get('axes',[0,0,0])[2]==1 and not part.get('furniture'):continue
            if any(vehicle_solid_intersects(q,yaw,part,vehicle) for q in probes):
                candidates.append(part)
        service_changed=self.service_damage.collision(position,yaw,100 if strong else 35,self.clock(),vehicle)
        if not candidates:return service_changed
        # Stable, bounded transaction: prefer cells closest to the contact.
        candidates.sort(key=lambda part:distance_to_box(position,*part['bounds']))
        changed=structure.damage_many(candidates[:32],4 if strong else 2)
        if not changed:return service_changed
        destroyed=[p['id'] for p in changed if p['hp']<=0]
        if destroyed:self.clear_impacts(destroyed)
        for building in {p['building'] for p in changed}:self.maintenance.damaged(building,self.clock())
        self.revision+=1
        return True

    @staticmethod
    def vehicle_explosion_spawn():
        return list(SPAWN)

    def _keep_wal_open(self):
        # Called under the world lock. If every short-lived writer is the
        # last connection, SQLite checkpoints and removes the WAL on each
        # collision or town update. Keep one idle connection between writes.
        # No open transaction, shared cursors or changes to commit durability.
        if self._wal_keeper is not None:
            return
        db = sqlite3.connect(self.path, isolation_level=None, check_same_thread=False)
        try:
            db.execute('SELECT day_offset FROM world_clock WHERE id=1').fetchone()
        except BaseException:
            db.close()
            raise
        self._wal_keeper = db

    def start_simulation(self):
        """Real server cadence; independent of the number of HTTP requests.

        The original fixed traffic/NPC integration steps remain authoritative.
        This thread owns no parallel world state and does not change physics
        accuracy. The lock still serializes ticks, controls and world edits.
        Tests using a synthetic clock can retain explicit request-driven ticks.
        """
        with self.lock:
            if self._simulation_active:return
            self._keep_wal_open()
            self._solid_index=None;self._solid_key=None
            self._simulation_requested=True
            self._simulation_stop.clear();self._simulation_active=True
            thread=threading.Thread(target=self._simulation_loop,name='second-live-world-tick',daemon=True)
            self._simulation_thread=thread
            try:
                # Prepare the immutable collision packet before accepting
                # controls. Restarts with players keep the normal lazy path.
                if not self.players:
                    self.collision_solids()
                    self.scene_packet()
                thread.start()
            except BaseException:
                self._simulation_active=False;self._simulation_thread=None;raise

    def stop_simulation(self):
        self._simulation_requested=False
        self._simulation_stop.set()
        thread=self._simulation_thread
        if thread is not None and thread is not threading.current_thread():thread.join()
        self._simulation_thread=None
        self._simulation_active=False
        writer=getattr(self,'_impact_writer',None)
        if writer is not None:
            writer.close()
            self._impact_writer=None
        with self.lock:
            if hasattr(self,'households'):
                self.households.flush()
                self.renovations.flush()
                self.growth.flush()
            if self._wal_keeper is not None:
                self._wal_keeper.close()
                self._wal_keeper=None

    def _simulation_loop(self):
        # Match the existing vehicle integration step (20 Hz), but never hold
        # the authoritative world lock across the complete NPC + traffic +
        # hospital + pedestrian cycle. Each phase is still serialized and
        # authoritative; releasing between phases lets steering/walk/shots run
        # before a slow background phase can add a full second of input delay.
        period=.05
        deadline=time.monotonic()+period
        phase_name='startup'
        try:
            while not self._simulation_stop.wait(max(0.,deadline-time.monotonic())):
                started=time.monotonic();phase_start=time.perf_counter();cpu_start=time.thread_time()
                lock_wait=0.
                active=False;now=None
                phase_name='regrow'
                lock_started=time.perf_counter()
                with self.lock:
                    lock_wait+=time.perf_counter()-lock_started
                    if self._simulation_stop.is_set():break
                    now=self.clock();self.prune(now)
                    active=bool(self.players)
                    if active:
                        self._tick_late_ms=round(max(0.,time.monotonic()-deadline)*1000,2)
                        self._simulating=True
                        phase=time.perf_counter()
                        self.update_weather()
                        if getattr(self,'pending_blasts',None):combat.settle_blasts(self,now)
                        combat.tick_fires(self,now)
                        self.regrow_village()
                        npc_phases={'regrowMs':round((time.perf_counter()-phase)*1000,1)}
                    elif self.airfield.has_pending():
                        # An abandoned aircraft keeps falling even if the
                        # last pilot disconnects. Do not wake NPC simulation.
                        self._simulating=True
                        try:self.airfield.tick(self,now)
                        finally:self._simulating=False
                if active:
                    time.sleep(0)
                    lock_started=time.perf_counter()
                    with self.lock:
                        lock_wait+=time.perf_counter()-lock_started
                        phase=time.perf_counter()
                        phase_name='serviceDamage'
                        if self.players:self.service_damage.tick(now)
                        npc_phases['serviceDamageMs']=round((time.perf_counter()-phase)*1000,1)
                    time.sleep(0)
                    lock_started=time.perf_counter()
                    with self.lock:
                        lock_wait+=time.perf_counter()-lock_started
                        phase=time.perf_counter();cpu=time.thread_time()
                        phase_name='maintenance'
                        if self.players:self.maintenance.tick(now)
                        npc_phases['maintenanceMs']=round((time.perf_counter()-phase)*1000,1)
                        npc_phases['maintenanceCpuMs']=round((time.thread_time()-cpu)*1000,1)
                    time.sleep(0)
                    lock_started=time.perf_counter()
                    with self.lock:
                        lock_wait+=time.perf_counter()-lock_started
                        phase=time.perf_counter()
                        phase_name='village'
                        before=self.village.door_revision
                        if self.players:self.village.tick(now,self.players,self.blocked,ray_box,self.solid_rows,self.body_box,SPAWN)
                        if before!=self.village.door_revision:self.publish_village_door_revision()
                        npc_phases['villageMs']=round((time.perf_counter()-phase)*1000,1)
                if active:
                    npc_done=time.perf_counter();time.sleep(0)
                    lock_started=time.perf_counter()
                    with self.lock:
                        lock_wait+=time.perf_counter()-lock_started
                        phase_name='traffic'
                        if self.players:
                            self.drive_buffer.consume(self,self.clock())
                            self.traffic.tick(self,now)
                            self.airfield.tick(self,now)
                            self.drive_buffer.consume(self,self.clock())
                    traffic_done=time.perf_counter();time.sleep(0)
                    lock_started=time.perf_counter()
                    with self.lock:
                        lock_wait+=time.perf_counter()-lock_started
                        phase_name='medical'
                        if self.players:self.medical.tick(now)
                    medical_done=time.perf_counter();time.sleep(0)
                    lock_started=time.perf_counter()
                    with self.lock:
                        lock_wait+=time.perf_counter()-lock_started
                        phase_name='separation'
                        if self.players:self.traffic.separate_pedestrians(self)
                        tick_done=time.perf_counter()
                        self._tick_count+=1
                        self.simulation_timing={'totalMs':round((tick_done-phase_start)*1000,2),
                            'cpuMs':round((time.thread_time()-cpu_start)*1000,2),'lockWaitMs':round(lock_wait*1000,2),
                            'npcMs':round((npc_done-phase_start)*1000,2),
                            'trafficMs':round((traffic_done-npc_done)*1000,2),
                            'medicalMs':round((medical_done-traffic_done)*1000,2),
                            'separationMs':round((tick_done-medical_done)*1000,2),
                            'clock':'fixed','tickHz':20,'lateMs':self._tick_late_ms,
                            'overruns':self._tick_overruns,'ticks':self._tick_count}
                        if tick_done-phase_start>.050 and now-getattr(self,'_last_slow_tick_log',-math.inf)>2.:
                            self._last_slow_tick_log=now
                            print('SL-WORLD '+json.dumps({
                                'transport':'simulation','event':'slow-tick',
                                'totalMs':round((tick_done-phase_start)*1000,1),
                                'cpuMs':self.simulation_timing['cpuMs'],'lockWaitMs':self.simulation_timing['lockWaitMs'],
                                'npcPhaseMs':round((npc_done-phase_start)*1000,1),
                                'npcSubphasesMs':npc_phases,
                                'maintenancePhase':self.maintenance.transport.phase,
                                'maintenanceSearch':type(self.maintenance.transport.search).__name__ if self.maintenance.transport.search else None,
                                'maintenanceSearchStage':getattr(self.maintenance.transport.search,'stage',None),
                                'trafficPhaseMs':round((traffic_done-npc_done)*1000,1),
                                'medicalPhaseMs':round((medical_done-traffic_done)*1000,1),
                                'separationPhaseMs':round((tick_done-medical_done)*1000,1),
                                'npcs':len(self.village.npcs),'cars':len(self.traffic.cars)
                            },separators=(',',':')),flush=True)
                        self._simulating=False
                finished=time.monotonic()
                if finished>deadline+period:
                    self._tick_overruns+=1
                    deadline=finished+.005
                else:deadline+=period
        except Exception as exc:
            # Never silently turn a failed background tick into a full
            # synchronous simulation inside a driver's network request.
            print('SL-WORLD '+json.dumps({'transport':'simulation','event':'simulation-crash',
                'exception':type(exc).__name__,'phase':phase_name,
                'frames':[{'file':Path(f.filename).name,'line':f.lineno,'function':f.name}
                          for f in traceback.extract_tb(exc.__traceback__)[-8:]]},separators=(',',':')),flush=True)
            logging.exception('Free World scheduled simulation failed')
        finally:
            with self.lock:self._simulating=False
            self._simulation_active=False

    def update_weather(self):
        # Keep the scheduled simulation and synchronous previews on the same
        # server clock as weatherTime. Daylight offsets never skip weather.
        self.village.weather=self.traffic.weather=weather_conditions(self.day.wall())

    def tick_village(self,now):
        start=time.perf_counter();self._simulating=True
        if not self._simulation_active:self._solid_index=None;self._solid_key=None
        try:
            self.update_weather()
            if getattr(self,'pending_blasts',None):combat.settle_blasts(self,now)
            combat.tick_fires(self,now)
            self.regrow_village()
            self.service_damage.tick(now)
            services_done=time.perf_counter()
            self.maintenance.tick(now)
            maintenance_done=time.perf_counter()
            before=self.village.door_revision
            self.village.tick(now,self.players,self.blocked,ray_box,self.solid_rows,self.body_box,SPAWN)
            if before!=self.village.door_revision:self.publish_village_door_revision()
            npc_done=time.perf_counter()
            self.drive_buffer.consume(self,now)
            self.traffic.tick(self,now)
            self.airfield.tick(self,now)
            traffic_done=time.perf_counter()
            self.medical.tick(now)
            medical_done=time.perf_counter()
            self.traffic.separate_pedestrians(self)
            tick_done=time.perf_counter()
            self.simulation_timing={'totalMs':round((tick_done-start)*1000,2),
                'npcMs':round((npc_done-start)*1000,2),'trafficMs':round((traffic_done-npc_done)*1000,2),
                'worldServicesMs':round((services_done-start)*1000,2),
                'maintenanceMs':round((maintenance_done-services_done)*1000,2),
                'villageMs':round((npc_done-maintenance_done)*1000,2),
                'medicalMs':round((medical_done-traffic_done)*1000,2),
                'separationMs':round((tick_done-medical_done)*1000,2),
                'clock':'fixed' if self._simulation_active else 'request',
                'tickHz':20 if self._simulation_active else None,
                'lateMs':self._tick_late_ms,'overruns':self._tick_overruns,'ticks':self._tick_count}
            # Sparse timing for field debugging without per-frame log spam.
            if tick_done-start>.100 and now-getattr(self,'_last_slow_tick_log',-math.inf)>5.:
                self._last_slow_tick_log=now
                logging.warning('Slow world tick: total_ms=%.1f npc_ms=%.1f traffic_ms=%.1f medical_ms=%.1f pedestrian_ms=%.1f npcs=%d cars=%d',
                                (tick_done-start)*1000,(npc_done-start)*1000,(traffic_done-npc_done)*1000,
                                (medical_done-traffic_done)*1000,(tick_done-medical_done)*1000,
                                len(self.village.npcs),len(self.traffic.cars))
        finally:
            self._simulating=False
            if not self._simulation_active:self._solid_index=None;self._solid_key=None
    @staticmethod
    def presence_active(row,now):
        return now-row['seen']<L['leaseSeconds'] or now<row.get('entry_until',-math.inf)

    def prune(self,now):
        for player,row in list(self.players.items()):
            if not self.presence_active(row,now):
                self.law.forget(row,now)
                self.traffic.release(player,row,now);self.players.pop(player,None)
                if not self.players:self.households.flush(background=True)
                self.drive_buffer.forget(player)
                self._texture_snapshot_cache.pop(player,None)
    def disconnect(self,player):
        with self.lock:
            row=self.players.get(player)
            if row:
                now=self.clock()
                self.law.forget(row,now)
                self.traffic.release(player,row,now)
            self.players.pop(player,None)
            if row and not self.players:
                self.households.flush()
                self.renovations.flush()
                self.growth.flush()
            self.drive_buffer.forget(player)
            self._texture_snapshot_cache.pop(player,None)
            self.day.forget(player)
    def member(self,player,lease=None,require_lease=True):
        self.prune(self.clock());row=self.players.get(player)
        need(row is not None,'Free-World-Sitzung abgelaufen',409)
        if require_lease:
            need(isinstance(lease,str) and len(lease)<=64 and secrets.compare_digest(row['lease'],lease),'Free-World-Sitzung abgelaufen',409)
        return row
    def own_textures(self,player):
        with closing(sqlite3.connect(self.path)) as db:
            return [{'id':i,'name':n} for i,n in db.execute('SELECT id,name FROM textures WHERE owner=? ORDER BY rowid',(player,))]
    def snapshot_textures(self,player):
        # The player's immutable texture listing changes only on upload,
        # deletion or a new session. Avoid opening SQLite on every drive poll.
        if player not in self._texture_snapshot_cache:
            self._texture_snapshot_cache[player]=self.own_textures(player)
        return self._texture_snapshot_cache[player]

    def compact_shot_events(self,row,cursor,now):
        # The existing 20 Hz walk/drive lane also carries recent damage for
        # nearby observers. No new polling loop or persistent DB reads.
        if type(cursor) is not int or cursor<0:cursor=self.shot_sequence
        events=[]
        for event in self.shot_events:
            if event['seq']<=cursor or event['slot']==row['slot'] or now-event['at']>1.5:continue
            if math.dist(event['shot']['origin'],row['position'])>180.:continue
            events.append({**event,'age':max(0.,now-event['at'])})
            if len(events)>=24:break
        return {'shotEvents':events,
                'shotCursor':events[-1]['seq'] if len(events)>=24 else self.shot_sequence}

    def peer_snapshot(self,player,compact=False):
        now=self.clock()
        if compact:
            return [{**{k:r[k] for k in ('slot','position','yaw','stance','life')},
                     **combat.melee_pose(r,now),
                     **(combat.hit_fields(r,now) if r.get('hitAt') is not None and now-r['hitAt']<1.5 else {}),
                     'seat':r.get('seat'),'vehicle':r.get('vehicle'),'parachute':parachute_pose(r),'swimming':self.swimming(r),
                     'jumpTime':r.get('jumpTime',0.),'motionTime':r['move_at'],'serverTime':now} for key,r in self.players.items() if key!=player]
        return [{**{k:r[k] for k in ('slot','nickname','avatar','position','yaw','stance','hp','life','score','weapon')},
                 **self.peer_hit_fields(r,now),'seat':r.get('seat'),'vehicle':r.get('vehicle'),'parachute':parachute_pose(r),'swimming':self.swimming(r),
                 'jumpTime':r.get('jumpTime',0.),'motionTime':r['move_at'],'serverTime':now} for key,r in self.players.items() if key!=player]

    def snapshot(self,player,row,revision=-1,corrected=False,notice='',scene_epoch=None):
        snapshot_start=time.perf_counter()
        # Revision is an optional cache hint, not a prerequisite for any
        # action. Missing, null and non-integer values request a full snapshot.
        # Normalize before any ordering or equality comparison (bool is not
        # a valid revision even though Python treats it as an int subclass).
        if type(revision) is not int:revision=-1
        self.release_invalid_seats(self.clock())
        vehicle_notice=row.pop('vehicleNotice','')
        if not notice:notice=vehicle_notice
        wall_time=self.day.wall()
        peers=self.peer_snapshot(player)
        corrected=corrected or bool(row.pop('vehiclePushed',False))
        if combat.correction_pending(row):
            corrected=True
            row['correctionReason']='hit-impulse'
        out={'slot':row['slot'],'hp':row['hp'],'life':row['life'],'score':row['score'],'position':row['position'],'yaw':row['yaw'],'corrected':corrected,'peers':peers,'online':len(self.players),'revision':self.revision,'notice':notice,'seat':row.get('seat'),'textures':self.snapshot_textures(player),'dayPhase':self.day.phase(wall_time),'weatherTime':wall_time}
        out['positionSyncTime']=self.clock()
        out['policeCase']=self.law.public(row,out['positionSyncTime'])
        if row.get('detained'):out['corrected']=True
        if corrected:out['correctionReason']=row.get('correctionReason','authoritative-state')
        if revision<0:
            out['terrain']=self.terrain.doc
            out['terrainVisual']=self.terrain.visual_packet()
        # Short-lived authoritative audiovisual events. No identity data,
        # no audio upload and no replay after initial connection.
        event_now=self.clock()
        out['shotCursor']=self.shot_sequence
        out['shotEvents']=[{**event,'age':max(0.,event_now-event['at'])}
                           for event in self.shot_events
                           if event_now-event['at']<=1.5 and event['slot']!=row['slot']
                           and math.dist(event['shot']['origin'],row['position'])<=180.]
        out.update(combat.hit_fields(row,event_now))
        out['wounds']=list(row.get('wounds',[]))
        out['terrainEdits']=list(self.earth_edits.items())
        out['groundBlasts']=self.ground_blasts
        out['blastFires']=self.blast_fire_snapshot(event_now)
        out['houseFires']=house_fire.snapshot(self,event_now)
        out['buildingRuins']=house_fire.ruins(self)
        out['settledDebris']=world_rubble.settled(self)
        out['buildingScars']=list(self.building_scars.values())
        out['houseActions']=self.furniture_snapshot(event_now)
        out['vehicle']=row.get('vehicle')
        out['vehicleRole']=row.get('vehicleRole','driver') if row.get('vehicle') else None
        out['driveAck']=row.get('driveSeq',-1)
        if self._simulation_active:
            self.drive_buffer.bind(player,row,self.traffic.get(row))
        out['drivePrediction']=(prediction_packet(self.traffic.get(row),out['driveAck'],self.traffic.simulation_time())
                                if row.get('vehicle') and row.get('vehicleRole','driver')=='driver' else None)
        out['aircraft']=self.airfield.snapshot()
        out['parachute']=parachute_pose(row)
        out['swimming']=self.swimming(row)
        out['vehicles']=self.traffic.snapshot(self.players,event_now)
        out['trafficTime']=self.traffic.simulation_time()
        out['simulationTiming']=getattr(self,'simulation_timing',{})
        workers=getattr(self,'navigation_workers',None)
        if workers:out['navigationWorkers']=workers.stats()
        out['trafficSignals']=self.traffic.flow.snapshot()
        out['streetFurniture']=self.street_damage_snapshot()
        out['worldFractures']=self.world_fracture_snapshot()
        if revision!=self.revision:out['streetObjects']=list(self.street_furniture.values())
        # Former drivers now arrive in npcs/corpses, not a second render list.
        out['departedDrivers']=[]
        service=self.traffic.service
        out['towTruck']=service.snapshot(event_now) if service else None
        if revision!=self.revision:out['serviceStation']=service.station if service else None
        if revision!=self.revision:out['hospital']=self.medical.station
        out['ambulance']=self.medical.snapshot(event_now)
        out['maintenance']=self.maintenance.snapshot()
        if self.site_work.site:out['constructionWork']=self.site_work.public
        out['cellLocks']=self.cell_locks
        out['cityLife']=self.city_life.snapshot()
        out['population']=self.households.public
        out['npcs']=self.village.snapshot()
        out['corpses']=self.village.corpses(self.clock())+self.player_defeats(self.clock())
        # A client can request a lost index even when its world revision is
        # current. -1 explicitly requests resynchronization; legacy clients
        # without an epoch keep their previous incremental protocol.
        if revision!=self.revision or type(scene_epoch) is int:
            scene=self.scene_packet()
            out['sceneEpoch']=scene['epoch']
            if revision<0 or type(scene_epoch) is not int or scene_epoch!=scene['epoch']:
                out['sceneCollision']=scene
        if revision!=self.revision:
            out['impacts']=self.impact_snapshot()
            out['scenery']=[{**r,**({'damage':dict(r['damage']),'door':dict(r['door'])} if 'damage' in r else {}),
                            **({'fallAge':max(0.,self.clock()-r['fallAt'])} if r.get('fallAt') is not None else {})} for r in self.village.rows.values()]
            out['villageRoads']=ROADS
            out['townGrowth']=self.growth.public
            out['annexes']=self.renovations.public
            out['residentialParking']=self.residential_parking
            out['blocks']=[{**{k:v for k,v in b.items() if k!='owner'},**({'modelName':self.models[b['model']]['name'],'modelBytes':self.models[b['model']]['bytes']} if b['model'] in self.models else {})} for b in self.blocks.values()]
        out['snapshotMs']=round((time.perf_counter()-snapshot_start)*1000,2)
        return out
    def hotel_arrival(self):
        """Find a free spot on the pavement just outside the north-facing hotel."""
        hotel=next(b for b in self.terrain.doc['harbor']['buildings'] if b.get('role')=='hotel')
        front=hotel['z']-hotel['d']/2
        solids=self.collision_solids()
        fires=combat.active_fires(self,self.clock())
        # Prefer the doorway, then alternate sides. Keep the last row back
        # from the kerb, even if an entire party leaves the lobby together.
        for setback in (2,3,1,4):
            z=front-setback
            for step in range(int(hotel['w']/2)):
                for dx in ((step,-step) if step else (0,)):
                    x=hotel['x']+dx
                    p=[x,self.terrain.height(x,z),z]
                    if self.airfield.blocks(p,1.6) or combat.near_fire(self,p,None,fires,.5):continue
                    if self.seat_space_clear(None,p,solids=solids):return p
        raise CaptureError('Hotelvorplatz belegt. Bitte kurz warten.',409)

    def enter(self,player,profile,*,deferred_snapshot=False,arrival=None):
        with self.lock:
            # Request-driven hosts can also run without the scheduler.
            self._keep_wal_open()
            now=self.clock();self.prune(now);self.day.forget(player)
            self.drive_buffer.forget(player)
            first=not self.players
            if player in self.players:
                self.law.forget(self.players[player],now)
                self.traffic.release(player,self.players[player],now)
            position=list(SPAWN if arrival is None else arrival)
            row={'slot':profile['slot'],'nickname':profile['nickname'],'avatar':profile['avatar'],'lease':secrets.token_urlsafe(24),'seen':now,'move_at':now,'edit_at':-100.,'pulse_at':-100.,'position':position,'yaw':0.,'stance':'walk','weapon':None,'seat':None,'seat_return':None,'vehicle':None,'hp':100,'life':1,'score':0,'shield':now+3}
            self.players[player]=row
            self._texture_snapshot_cache.pop(player,None)
            # Catch up once after idle. A new client joining a live world
            # must not run a second full tick inside the scheduler's phases.
            if first or not self._simulation_active:self.tick_village(now)
            if deferred_snapshot:
                # The initial full snapshot has a separate bounded transfer.
                # Keep the new lease alive until the first normal game poll,
                # even if decoding or transferring the snapshot takes >15s.
                row['seen']=self.clock()
                row['entry_until']=row['seen']+150.
                return {'entryProtocol':'deferred-v1','lease':row['lease']}
            return {**self.snapshot(player,row),'lease':row['lease']}
    def body_box(self,p,height=1.6):
        return [p[0]-.25,p[1]+.015,p[2]-.25],[.5,height-.015,.5]
    def player_hit_box(self,row):
        # A reclining player is anchored at the pillow. The old standing
        # box otherwise occupied empty space above the headboard.
        seat=row.get('seat')
        if seat and seat.get('kind')=='lie':
            x,y,z=row['position']
            feet=-1.35*math.sin(seat['yaw'])
            return [x+min(0.,feet)-.18,y+.63,z-.23],[1.71,.42,.46]
        height=seat['eye']+.12 if seat else 1.12 if row['stance']=='crouch' else 1.6
        return self.body_box(row['position'],height)
    def seat_space_clear(self,row,position,ignore=None,height=1.6,solids=None):
        if not -L['half']+.28<=position[0]<=EAST-.28 or not -L['half']+.28<=position[2]<=SOUTH-.28 or position[1]<0 or position[1]+height>L['height']:return False
        if self.traffic.walk_blocked(position,height):return False
        box=self.body_box(position,height)
        if solids is None:solids=self.collision_solids()
        if any((ignore is None or o.get('id')!=ignore) and prism_overlap(*box,o)
               for o in nearby_collision_volume(solids,*box,.001)):return False
        for other in (*self.players.values(),*self.village.npcs):
            if other is row or other.get('hp',100)<=0 or other.get('medicalInCar'):continue
            # A seat path is sampled every 10 cm. Skip other storeys and
            # distant actors before building a box for each sample.
            x,y,z=other['position']
            if abs(position[2]-z)>.50 or abs(position[1]-y)>1.60 or abs(position[0]-x)>1.81:continue
            b,s=self.body_box(other['position'])
            seat=other.get('seat')
            if seat and seat.get('kind')=='lie':
                # The network position follows the pillow. Occupy the rest
                # of the sleeper too when another person enters or leaves.
                b[0]+=min(0.,-1.30*math.sin(seat['yaw']));s[0]+=1.30
            if overlap(*box,b,s):return False
        return True
    def seat_path_clear(self,row,origin,position,ignore,solids=None):
        if solids is None:solids=self.collision_solids()
        n=max(1,math.ceil(math.dist(origin,position)/.10))
        for i in range(1,n+1):
            p=[a+(b-a)*i/n for a,b in zip(origin,position)]
            if abs(self.village.walk_height(p[0],p[2],p[1])-p[1])>.22:return False
            if not self.seat_space_clear(row,p,ignore,solids=solids):return False
        return True
    def furniture_part(self,key):
        return self.village.structure.parts.get(key) or self.village.park_parts.get(key)

    def sit(self,row,data,now):
        need(not row.get('seat'),'Bitte zuerst aufstehen',409)
        key=data.get('id');need(isinstance(key,str),'Ungueltiger Sitzplatz')
        part=self.furniture_part(key)
        need(part and part.get('furniture') and part['hp']>0 and part['type'] in ('chair','sofa','bed','toilet'),
             'Platz nicht verfügbar',409)
        old=row['position'];b,s=part['bounds']
        need(distance_to_box([old[0],old[1]+1.4,old[2]],b,s)<=2.5 and abs(old[1]-b[1])<=.22,
             'Platz außer Reichweite',409)
        # A reservation exists only as long as a live occupant holds the
        # seat. Players and residents claim a free slot under the same lock.
        used={p['seat'].get('slot',0) for p in (*self.players.values(),*self.village.npcs)
              if p.get('seat') and p.get('hp',100)>0 and p['seat']['id']==key}
        first=chair_pose(part)
        choices=[(first if not i else chair_pose(part,i)) for i in range(first['capacity']) if i not in used]
        need(choices,'Platz ist besetzt',409)
        solids=self.collision_solids()
        # A returning housemate can reach the front cushion even when
        # someone already occupies the far one. Players keep nearest-first.
        make_room=bool(row.get('homeRoutine') and part.get('theme')=='home' and part['type']=='sofa')
        for seat in sorted(choices,key=lambda pose:math.dist(old,pose['position']),reverse=make_room):
            x,y,z=position=seat['position']
            if row.get('slot',0)<0 and combat.near_fire(self,position,seat,combat.active_fires(self,now),.85):continue
            if abs(self.village.walk_height(x,z,y)-y)>.005:continue
            if not self.seat_path_clear(row,old,position,key,solids):continue
            if seat['kind']=='lie':
                feet=[x-1.30*math.sin(seat['yaw']),y,z]
                if not self.seat_path_clear(row,position,feet,key,solids):continue
            row.update(seat=seat,seat_return={'position':old[:],'yaw':row['yaw']},position=position[:],
                       yaw=seat['yaw'],stance='walk',weapon=None,move_at=now)
            return 'Hinlegen' if seat['kind']=='lie' else 'Hinsetzen'
        raise CaptureError('Platz nicht frei erreichbar',409)
    @staticmethod
    def reset_resident_motion(npc):
        # Do not let an old navigation path or network trail move a sitter
        # back to the aisle, or a newly standing pedestrian to the cushion.
        npc.update(velocity=[0.,0.,0.],moving=False,trail=[],motionReset=npc.get('motionReset',0)+1,
                   navBlocked=0.,navFailures=0)
        for field in ('navPlan','navRetry','_recoverySearch','_recoveryCursor','_standRetry','_standCursor'):
            npc.pop(field,None)
    def seat_resident(self,npc,part,now):
        if (npc.get('seat') or npc['hp']<=0 or npc.get('vehicle') or npc.get('medicalInCar')
                or now<npc.get('_seatUnsafeUntil',0.)
                or npc.get('vehicleDownAt') is not None or npc.get('target') or npc.get('weapon')):
            return False
        # Save only a walkable approach, never an overlapping stair, a
        # newly closed door or a point now occupied by the player.
        x,y,z=npc['position']
        if (abs(self.village.walk_height(x,z,y)-y)>.005 or
                not self.seat_space_clear(npc,npc['position'])):return False
        try:self.sit(npc,{'id':part['id']},now)
        except CaptureError:return False
        npc['navSafe']=npc['seat_return']['position'][:]
        self.reset_resident_motion(npc)
        return True
    def stand_resident(self,npc,now,forced=False,*,departure=None):
        if not npc.get('seat'):return True
        if not forced and now<npc.get('_standRetry',0.):return False
        try:self.stand(npc,now,forced,resident=True,departure=departure)
        except CaptureError:
            npc['_standRetry']=now+.25
            return False
        self.reset_resident_motion(npc)
        npc['activity']=None
        npc['navAuditAt']=now
        return True
    def stand(self,row,now,forced=False,*,resident=False,departure=None):
        seat=row.get('seat')
        need(seat is not None,'Du stehst bereits',409)
        x,y,z=seat['position'];origin=row['position'];key=seat['id']
        back=row.get('seat_return') or {}
        def candidates():
            if back.get('position'):yield back['position']
            radii=(.65,.85,1.1,1.4,1.8,2.1)
            # A blocked resident waits for a gap. Bound alternate exits per
            # attempt and check the original way out first on every retry.
            total=len(radii)*16
            start=row.get('_standCursor',0) if resident else 0
            count=(16 if forced else 8) if resident else total
            if resident:row['_standCursor']=(start+count)%total
            for i in range(start,start+count):
                radius=radii[(i%total)//16]
                angle=(i*(5 if resident else 1)%16)*math.pi/8
                px=x+radius*math.cos(angle);pz=z+radius*math.sin(angle)
                yield [px,self.village.walk_height(px,pz,y),pz]
        solids=self.collision_solids()
        def reachable(p):
            if (abs(p[1]-y)>.22 or not self.seat_space_clear(row,p,solids=solids) or
                    abs(self.village.walk_height(p[0],p[2],y)-p[1])>.005 or
                    not self.seat_path_clear(row,origin,p,key,solids)):return False
            # Do not strand a resident on the far side of the table or bed
            # if a visitor currently blocks the saved approach.
            return (departure is None or p is back.get('position') or
                    self.seat_path_clear(row,p,departure,None,solids))
        place=next((p for p in candidates() if reachable(p)),None)
        if place is None:
            need(forced,'Kein freier Platz zum Aufstehen',409)
            # An interrupted resident boxed in on all sides is released
            # in place. The normal bounded recovery audit has navSafe and
            # will try again when there is room, never warp to the hotel.
            place=origin if resident else list(SPAWN)
        elif resident:row['navSafe']=place[:]
        row.update(seat=None,seat_return=None,position=place[:],stance='walk',weapon=None,move_at=now)
        return 'Aufgestanden'
    def release_invalid_seats(self,now):
        for row in self.players.values():
            seat=row.get('seat')
            if not seat:continue
            p=self.furniture_part(seat['id']);x,y,z=seat['position']
            if not p or p['hp']<=0 or abs(self.village.walk_height(x,z,y)-y)>.005:
                self.stand(row,now,True)
        # Snapshots are per connection. Only recheck resident support on
        # geometry changes, not for each client's movement update.
        if getattr(self,'_resident_support_revision',None)==self.revision:return
        self._resident_support_revision=self.revision
        for npc in self.village.npcs:
            seat=npc.get('seat')
            if not seat:continue
            p=self.furniture_part(seat['id']);x,y,z=seat['position']
            if not p or p['hp']<=0 or abs(self.village.walk_height(x,z,y)-y)>.005:
                self.stand_resident(npc,now,forced=True)
    def blocked(self,p,height=1.6,solids=None,*,airborne=False):
        if not -L['half']+.28<=p[0]<=EAST-.28 or not -L['half']+.28<=p[2]<=SOUTH-.28 or p[1]<self.terrain.height(p[0],p[2])-.025:return True
        if not airborne and p[1]+height>L['height']+.001:return True
        b,s=self.body_box(p,height)
        if self.traffic.walk_blocked(p,height):return True
        if getattr(self,'airfield',None) and self.airfield.blocks(p,height):return True
        rows=solids if solids is not None else self.collision_solids() if (getattr(self,'_simulation_active',False) or getattr(self,'_simulating',False)) else self.solid_rows()
        return any(walker_overlap(b,s,o) for o in nearby_collision_volume(rows,b,s,.001))
    def swim_floor(self,x,z):
        bed=self.terrain.height(x,z)
        level=self.terrain.water(x,z)
        return max(bed,level-SWIM['draft']) if level else bed

    def swimming(self,row):
        # Foot origin shared by camera, collisions and remote avatars. A deck,
        # seat or a jump above a deep basin must not start a swimming pose.
        x,y,z=row['position']
        if y>=0 or row.get('vehicle') or row.get('seat') or row.get('parachute'):return False
        level=self.terrain.water(x,z)
        return bool(level and level-y>=SWIM['threshold']-.0001)

    def walk_solids(self):
        return self.collision_solids()

    @staticmethod
    def validated_walk_trail(old,p,trail,elapsed,allowances=None):
        # The browser already checks short X/Z/vertical steps. Validate the
        # actual route, rather than cutting a diagonal chord through a corner.
        if not isinstance(trail,list) or not 2<=len(trail)<=64:return None
        if not all(isinstance(q,list) and len(q)==3 and all(numeric(v) for v in q) for q in trail):return None
        if math.dist(old,trail[0])>.002 or math.dist(p,trail[-1])>.002:return None
        points=[old,*trail[1:-1],p]
        horizontal=vertical=0.
        for a,b in zip(points,points[1:]):
            d=math.hypot(b[0]-a[0],b[2]-a[2]);dy=abs(b[1]-a[1])
            if d>.24 or dy>.36:return None
            horizontal+=d;vertical+=dy
        limits=allowances if allowances is not None else (elapsed*WALK_SPEED_LIMIT+WALK_MARGIN[0],elapsed*WALK_HEIGHT_LIMIT+WALK_MARGIN[1])
        if horizontal>math.sqrt(2)*limits[0]+.02 or vertical>2*limits[1]:return None
        return points[1:]

    def update(self,row,data,now):
        row.pop('correctionReason',None)
        def reject(reason):
            row['correctionReason']=reason
            return True
        row.pop('jumpTime',None)
        if row.pop('vehiclePushed',False):return reject('vehicle-contact')
        if type(data.get('life')) is not int or data['life']!=row['life']:return reject('life')
        if row.get('detained'):return reject('police')
        if row.get('parachute'):
            glide_controls(row,data,now)
            return False
        if 'glide' in data:return reject('landed')
        if row.get('vehicle'):
            player=next((key for key,r in self.players.items() if r is row),None)
            if row.get('vehicleRole')=='passenger':
                c=self.traffic.get(row)
                if c and c.get('passenger')==player:row.update(position=c['position'][:],yaw=c['yaw'],weapon=None,move_at=now)
                return False
            self.traffic.control(player,row,data,now)
            return False
        p=vec(data.get('position'));yaw=data.get('yaw');stance=data.get('stance','walk')
        need(numeric(yaw) and stance in ('walk','sprint','crouch'),'Ungueltige Bewegung')
        weapon=data.get('weapon')
        need(weapon is None or isinstance(weapon,str) and weapon in GAME_PROPS,'Unbekannte Spielwaffe')
        if row.get('seat'):
            # A client cannot walk, jump or equip an item while seated.
            row.update(yaw=math.remainder(yaw,2*math.pi),weapon=None,stance='walk',move_at=now)
            return math.dist(p,row['position'])>.005
        afloat=self.swimming(row)
        row['weapon']=None if afloat else weapon
        if combat.correction_pending(row,data,now):return reject('hit-impulse')
        elapsed=min(WALK_BURST_SECONDS,max(.05,now-row['move_at']));old=row['position']
        budget=row.get('_walk_budget')
        # A late, old sample must not consume the whole elapsed-time window:
        # the next ordered sample may already contain the movement made while
        # a scenery reply held the connection/world lock. Accrue allowance on
        # the server clock and spend only accepted travel. Never trust a client
        # timestamp or refresh horizontal tolerance for every packet.
        # Restrict sustained travel in deep water on the same host clock
        # and jitter budget as walking. Keep a shore transition free to
        # include both the last stroke and the first running step.
        water=self.terrain.water(p[0],p[2]) if p[1]<0 or afloat else 0.
        afloat_end=bool(water and water-p[1]>=SWIM['threshold']-.0001)
        if water:
            floor=max(self.terrain.height(p[0],p[2]),water-SWIM['draft'])
            if p[1]<floor-.002 or afloat and p[1]>max(old[1],floor)+.002:
                return reject('swim-height')
        if afloat_end and stance=='crouch':stance='walk'
        speed=SWIM['fast']+.1 if afloat and afloat_end else WALK_SPEED_LIMIT
        rates=(speed,WALK_HEIGHT_LIMIT)
        if (budget and budget['at']==row['move_at'] and budget['life']==row['life']
                and budget['position']==tuple(old)):
            delta=max(0.,now-budget['at'])
            limits=tuple(min(rate*WALK_BURST_SECONDS+margin,left+rate*delta)
                         for rate,margin,left in zip(rates,WALK_MARGIN,budget['remaining']))
            # Gravity can already exceed 9 m/s within the existing per-packet
            # vertical tolerance. Keep that accepted fall behaviour while
            # carrying unused vertical time across a delayed response too.
            limits=(limits[0],max(limits[1],WALK_HEIGHT_LIMIT*elapsed+WALK_MARGIN[1]))
        else:
            # Spawn, seats, vehicles and other authoritative repositioning
            # establish a new origin. Retain the previous initial tolerance.
            limits=tuple(rate*elapsed+margin for rate,margin in zip(rates,WALK_MARGIN))
        def accept(position,path_horizontal=0.,path_vertical=0.,path=None):
            # Client X/Z stepping can represent a diagonal as two short axis
            # steps; use the same sqrt(2)/2 bounds as trail validation.
            spent=(max(math.hypot(position[0]-old[0],position[2]-old[2]),path_horizontal/math.sqrt(2)),
                   max(abs(position[1]-old[1]),path_vertical/2))
            row.update(position=[round(x,4) for x in position],yaw=math.remainder(yaw,2*math.pi),stance=stance,move_at=now)
            # Cosmetic phase only. Never grant movement credit or bypass
            # a collision on the basis of an animation supplied by a peer.
            jump=data.get('jumpTime')
            if self.swimming(row):
                row['weapon']=None
                if row['stance']=='crouch':row['stance']='walk'
            elif position==p and numeric(jump) and -.24<=jump<=.84:row['jumpTime']=round(jump,3)
            row['_walk_budget']={'at':now,'life':row['life'],'position':tuple(row['position']),
                                 'remaining':tuple(max(0.,limit-distance) for limit,distance in zip(limits,spent))}
            if getattr(self,'blast_fires',None) or getattr(self,'house_fires',None):
                combat.burn_on_walk(self,row,now,old,path if path is not None else (position,),solids)
        height=1.12 if stance=='crouch' else 1.6
        if math.hypot(p[0]-old[0],p[2]-old[2])>limits[0] or abs(p[1]-old[1])>limits[1]:return reject('movement-limit')
        # Reuse the same solid list for the endpoint and swept path, rather
        # than rebuilding building collision rows for every 20 cm sample.
        solids=self.walk_solids()
        trail=self.validated_walk_trail(old,p,data.get('walkTrail'),elapsed,limits)
        if trail is not None:
            accepted=old;path_horizontal=path_vertical=0.
            for index,q in enumerate(trail):
                if self.blocked(q,height,solids):
                    # Retain all verified progress before the actual contact.
                    # Never move through the rejected sample.
                    accept(accepted,path_horizontal,path_vertical,trail[:index])
                    return reject('walk-contact')
                path_horizontal+=math.hypot(q[0]-accepted[0],q[2]-accepted[2]);path_vertical+=abs(q[1]-accepted[1])
                accepted=q
            accept(p,path_horizontal,path_vertical,trail)
            return reject('life') if data['life']!=row['life'] else False
        # Older clients or a lost trail retain the conservative legacy check.
        if self.blocked(p,height,solids):return reject('endpoint-collision')
        # Client locomotion, bounded on the host; sample the swept path as well.
        steps=max(1,min(48,math.ceil(math.dist(old,p)/.20)))
        if abs(old[1]-p[1])<.025:
            for i in range(1,steps):
                q=[a+(b-a)*i/steps for a,b in zip(old,p)]
                ground=self.terrain.height(q[0],q[2])
                if ground-q[1]>.20:return reject('terrain-step')
                q[1]=max(q[1],ground)
                if self.blocked(q,height,solids):return reject('path-collision')
        accept(p)
        return reject('life') if data['life']!=row['life'] else False
    def validate_placement(self,row,cell,dims,pose,exclude=None):
        b,s=block_bounds({'cell':cell,'dims':dims,'pose':pose})
        need(distance_to_box([row['position'][0],row['position'][1]+1.4,row['position'][2]],b,s)<=L['reach'],'Objekt ausser Reichweite')
        need(not any(x['id']!=exclude and overlap(b,s,*block_bounds(x)) for x in self.blocks.values()),'Stellplatz belegt',409)
        need(b[1]+.002>=self.terrain.max_height(b,s),'Bauobjekt ragt in das Gelaende',409)
        need(not any(prism_overlap(b,s,o) for o in self.village.solids()),'Baum oder Gebaeude im Stellplatz',409)
        need(not any(overlap(b,s,*p['bounds']) for p in self.street_solids()),'Strassenlaterne oder Ampel im Stellplatz',409)
        need(not self.village.construction or not overlap(b,s,*self.village.construction['bounds']),'Baustellenflaeche reserviert',409)
        need(not self.traffic.service or not self.traffic.service.reserved(b,s),'Stellplatz der Tankstelle reserviert',409)
        need(not self.medical.reserved(b,s),'Stellplatz des Krankenhauses reserviert',409)
        need(not self.police_station or not overlap(b,s,*self.police_station['bounds']),'Gelände der Polizei reserviert',409)
        need(not self.fire_station or not overlap(b,s,*self.fire_station['bounds']),'Gelände der Feuerwehr reserviert',409)
        if 'power' in self.terrain.doc['frontier']['sites']:
            need(not frontier.power_reserved((b,s)),'Kraftwerksgelände und Zufahrt freihalten',409)
        need(not any(overlap(b,s,*site['bounds']) for site in self.terrain.doc['frontier']['sites'].values()),
             'Flugplatz und Militärbasis bleiben frei',409)
        approach=self.terrain.doc['frontier']['sites'].get('base',{}).get('approach')
        need(not approach or not overlap(b,s,*approach),'Zufahrt zur Militärbasis freihalten',409)
        need(not any(overlap(b,s,*part['bounds']) for part in self.frontier_parts),'Bauwerk im Stellplatz',409)
        need(not any(overlap(b,s,*box) for box in self.renovations.reserved),'Hausanbau und Zugang freihalten',409)
        need(not any(overlap(b,s,*box) for box in self.growth.reserved),'Bauplatz oder Zufahrt der Stadt reserviert',409)
        need(not any(overlap(b,s,*bay['bounds']) for bay in self.residential_parking),'Stellplatz reserviert',409)
        need(not self.park_life.reserved(b,s),'Öffentlicher Freizeitbereich oder Fußweg bleibt frei',409)
        need(not any(overlap(b,s,*area) for area in self.public_transit.reserved),'Bushaltestelle und Zufahrt bleiben frei',409)
        need(not self.traffic.build_blocked(b,s),'Fahrzeug im Stellplatz',409)
        for other in self.placement_actors():
            need(not overlap(b,s,*self.body_box(other['position'],1.6)),'Spieler im Stellplatz',409)

    def build(self,player,row,data,now):
        need(now-row['edit_at']>=.12,'Bitte kurz warten',429)
        cell,dims,pose=placement_geometry(data,data.get('sourceModel') is not None)
        self.validate_placement(row,cell,dims,pose)
        need(len(self.blocks)<L['maxBlocks'] and sum(x['owner']==player for x in self.blocks.values())<L['maxOwned'],'Blocklimit erreicht',409)
        texture=data.get('texture');source=data.get('sourceModel');model=None;asset=None
        if source is not None:
            need(self.model_library is not None and isinstance(source,str) and len(source)==32 and texture is None,'Ungueltiger Modellbau')
            need(sum(bool(b['model']) for b in self.blocks.values())<L['maxModels'] and sum(bool(b['model']) and b['owner']==player for b in self.blocks.values())<L['maxOwnModels'],'Modelllimit erreicht',409)
            private=next((r for r in self.model_library.list(player)['models'] if r['id']==source),None)
            need(private is not None,'Eigenes Modell nicht gefunden',404)
            blob=self.model_library.get(player,source)
            model=hashlib.sha256(player.encode()+source.encode()+blob).hexdigest()[:32]
            if model not in self.models:
                need(0<len(blob)<=MAX_FILE and sum(m['bytes'] for m in self.models.values())+len(blob)<=L['maxModelBytes'],'Gemeinsamer Modellspeicher voll',413)
                validate_glb(blob)
                asset={'owner':player,'name':private['name'],'bytes':len(blob)}
        else:
            need(texture is None or isinstance(texture,str) and len(texture)==32 and any(t['id']==texture for t in self.own_textures(player)),'Textur nicht verfuegbar')
        with closing(sqlite3.connect(self.path)) as db,db:
            if asset:db.execute('INSERT INTO shared_models(id,owner,name,bytes,data) VALUES(?,?,?,?,?)',(model,player,asset['name'],asset['bytes'],blob))
            i=db.execute('INSERT INTO blocks(owner,slot,cell,dims,texture,model,hp,pose,version) VALUES(?,?,?,?,?,?,100,?,0)',(player,row['slot'],json.dumps(cell),json.dumps(dims),texture,model,json.dumps(pose) if pose else None)).lastrowid
        if asset:self.models[model]=asset
        self.block_groups_dirty=True
        self.blocks[i]={'id':i,'owner':player,'ownerSlot':row['slot'],'cell':cell,'dims':dims,'texture':texture,'model':model,'hp':100,'pose':pose,'version':0}
        self.growth.update_build_sites(block_bounds(self.blocks[i]))
        self.revision+=1;row['edit_at']=now
        return 'Modell freigegeben und platziert' if model else 'Block gesetzt'
    def relocate(self,player,row,data,now):
        need(now-row['edit_at']>=.12,'Bitte kurz warten',429)
        i=data.get('id');need(type(i) is int and i in self.blocks,'Objekt nicht vorhanden',404)
        old=self.blocks[i]
        need(not fire_sites.locked(self,i),'Erst den Brand löschen oder die Ruine wiederaufbauen',409)
        need(old['owner']==player,'Nur eigene Objekte aufnehmen',403)
        need(type(data.get('version')) is int and data['version']==old['version'] and old['hp']>0,'Objekt inzwischen veraendert',409)
        need(distance_to_box([row['position'][0],row['position'][1]+1.4,row['position'][2]],*block_bounds(old))<=L['reach'],'Objekt ausser Reichweite')
        cell,dims,pose=placement_geometry(data,bool(old['model']))
        if old['model']:need(pose is not None,'Modellposition fehlt')
        self.validate_placement(row,cell,dims,pose,i)
        texture=data.get('texture',old['texture'])
        if old['model']:need(texture is None,'Modelltextur bleibt erhalten')
        else:need(texture is None or isinstance(texture,str) and len(texture)==32 and any(t['id']==texture for t in self.own_textures(player)),'Textur nicht verfuegbar')
        with closing(sqlite3.connect(self.path)) as db,db:
            db.execute('UPDATE blocks SET cell=?,dims=?,pose=?,texture=?,version=version+1 WHERE id=? AND owner=?',(json.dumps(cell),json.dumps(dims),json.dumps(pose) if pose else None,texture,i,player))
        self.block_groups_dirty=True
        previous=block_bounds(old)
        old.update(cell=cell,dims=dims,pose=pose,texture=texture,version=old['version']+1)
        self.growth.update_build_sites(previous,block_bounds(old))
        self.clear_impacts(['block:'+str(i)])
        self.revision+=1;row['edit_at']=now
        return 'Objekt abgestellt und gespeichert'

    def remove(self,player,row,data,now):
        need(now-row['edit_at']>=.12,'Bitte kurz warten',429)
        i=data.get('id');need(type(i) is int and i in self.blocks,'Block nicht vorhanden',404)
        block=self.blocks[i]
        need(not fire_sites.locked(self,i),'Erst den Brand löschen oder die Ruine wiederaufbauen',409)
        need(block['owner']==player,'Nur eigene Bloecke koennen entfernt werden',403)
        need(distance_to_box([row['position'][0],row['position'][1]+1.4,row['position'][2]],*block_bounds(block))<=L['reach'],'Block ausser Reichweite')
        if 'version' in data:need(type(data['version']) is int and data['version']==block['version'],'Objekt inzwischen veraendert',409)
        model=block['model'];last=bool(model) and not any(b['id']!=i and b['model']==model for b in self.blocks.values())
        with closing(sqlite3.connect(self.path)) as db,db:
            db.execute('DELETE FROM blocks WHERE id=? AND owner=?',(i,player))
            if last:db.execute('DELETE FROM shared_models WHERE id=?',(model,))
        if last:self.models.pop(model,None)
        self.clear_impacts(['block:'+str(i)])
        self.block_groups_dirty=True
        del self.blocks[i];self.revision+=1;row['edit_at']=now
        self.growth.update_build_sites(block_bounds(block))
        return 'Block entfernt'
    def require_asset_reader(self,player,identifier,kind,preparing=False):
        # preparing is set only by the HTTP handler after validating the
        # current corridor lease under world_transition. It grants no inventory
        # access: only a live, publicly placed block may reference these bytes.
        if preparing:
            need(any(b.get(kind)==identifier and b.get('hp',0)>0 for b in self.blocks.values()),'Welt-Asset nicht veroeffentlicht',404)
        elif not self.room_can_read_asset(player,identifier,kind):
            self.member(player,require_lease=False)

    def model(self,player,identifier,preparing=False):
        with self.lock:
            self.require_asset_reader(player,identifier,'model',preparing)
            need(identifier in self.models,'Modell nicht gefunden',404)
            with closing(sqlite3.connect(self.path)) as db:
                row=db.execute('SELECT data FROM shared_models WHERE id=?',(identifier,)).fetchone()
            need(row is not None,'Modell nicht gefunden',404)
            return row[0]

    def use_house_item(self,row,data,now):
        key=data.get('id')
        part=self.furniture_part(key) if isinstance(key,str) else None
        bar=bool(part and part.get('type')=='beach-bar' and part.get('theme')=='beach')
        need(part and part.get('furniture') and (bar or part.get('theme')=='home') and part['hp']>0,
             'Möbelstück nicht verfügbar',409)
        kind=part['type']
        need(bar or kind in HOUSE_SWITCHES or kind in HOUSE_ACTIVITIES,'Hier ist eine andere Aktion nötig')
        need(now-row['edit_at']>=.18,'Bitte kurz warten',429)
        seat=row.get('seat')
        if seat:
            need(seat.get('type') in ('chair','sofa') and kind in ('media','desk','coffee','dining','lamp'),
                 'Bitte zuerst aufstehen',409)
        need(not row.get('vehicle'),'Bitte zuerst aussteigen',409)
        # Check the aimed face, not the centre of an adjacent cabinet behind
        # a wall. Only a TV can be controlled from the sofa across the room.
        ray=vec(data.get('direction'))
        length=math.hypot(*ray)
        need(.99<=length<=1.01,'Ungültige Blickrichtung')
        ray=[d/length for d in ray]
        x,y,z=row['position']
        eye=[x,y+(seat['eye'] if seat else 1.1 if row['stance']=='crouch' else 1.65),z]
        reach=4.5 if seat and kind=='media' else 2.5
        distance=prism_ray(eye,ray,part,reach)
        need(abs(y-part['bounds'][0][1])<=.32 and math.isfinite(distance),
             'Möbelstück außer Reichweite',409)
        delta=[d*distance for d in ray]
        lo=[a+min(0.,d) for a,d in zip(eye,delta)]
        nearby=nearby_collision_volume(self.collision_solids(),lo,list(map(abs,delta)),.001)
        # The full-height sofa box also covers the open space above the
        # cushions. The backrest still occludes targets behind the sitter.
        ignore=seat['id'] if seat and -math.sin(seat['yaw'])*ray[0]>0 else key
        need(not any(o.get('id') not in (key,ignore) and prism_ray(eye,ray,o,distance)<distance-.01 for o in nearby),
             'Möbelstück verdeckt',409)
        if bar:
            need(x>=part['bounds'][0][0]+part['bounds'][1][0],'Bitte vor den Tresen treten',409)
            need(any(n.get('staffStation')==key and n['hp']>0 and not n.get('medicalState')
                     and math.dist(n['home'],n['position'])<.2 for n in self.village.npcs),
                 'Die Strandbar ist gerade unbesetzt',409)
            need(now>=row.get('nextCoconut',0.),'Du hast gerade etwas getrunken',409)
            row.update(edit_at=now,nextCoconut=now+30.)
            restored=min(5,100-row['hp'])
            row['hp']+=restored
            return 'Kokoswasser getrunken'+(' · +%d HP'%restored if restored else '')
        self.furniture_snapshot(now)
        actions=self.house_actions
        row['edit_at']=now
        if kind in HOUSE_SWITCHES:
            if actions.pop(key,None):return HOUSE_SWITCHES[kind][1]
            actions[key]=HouseAction(kind,now)
            return HOUSE_SWITCHES[kind][0]
        if kind in ('kitchen','dining'):
            # One meal per kitchen. Use the table if the house has one.
            table=next((p for p in self.village.structure.by_building[part['building']]
                        if p.get('type')=='dining' and p['hp']>0),None)
            place=table['id'] if table else key
            ready=actions.get(place)
            if ready and ready.kind=='dining':
                if now<ready.start:return 'Das Essen ist gleich fertig'
                if place!=key:return 'Das Essen steht auf dem Esstisch'
                need(now>=row.get('nextMeal',0.),'Du bist noch satt',409)
                if ready.portions>1:actions[place]=ready._replace(portions=ready.portions-1)
                else:del actions[place]
                restored=min(10,100-row['hp'])
                row['hp']+=restored
                row['nextMeal']=now+60.
                return 'Gegessen'+(' · +%d HP'%restored if restored else '')
            need(kind=='kitchen','Bereite erst in der Küche Essen zu',409)
            if table:actions[key]=HouseAction('kitchen',now)
            actions[place]=HouseAction('dining',now+HOUSE_ACTIVITIES['kitchen'][0],2 if table else 1)
            return 'Essen wird zubereitet · in 5 s '+('am Esstisch' if table else 'in der Küche')
        if key in actions:
            del actions[key]
            return {'basin':'Wasser abgestellt','bookcase':'Buch geschlossen',
                    'coffee':'Kaffee getrunken','plant':'Gießen beendet'}[kind]
        actions[key]=HouseAction(kind,now)
        return HOUSE_ACTIVITIES[kind][1]

    def toggle_village_light(self,row,data,now):
        identifier=data.get('id')
        need(isinstance(identifier,str) and ':light:' in identifier,'Lichtschalter nicht vorhanden',404)
        building=self.village.structure.rows.get(identifier.rsplit(':light:',1)[0])
        room=next((r for r in (building or {}).get('rooms',[]) if r['id']==identifier),None)
        need(room is not None,'Lichtschalter nicht vorhanden',404)
        need(now-row['edit_at']>=.12,'Bitte kurz warten',429)
        pos=row['position'];eye=[pos[0],pos[1]+(1.02 if row['stance']=='crouch' else 1.4),pos[2]]
        need(abs(pos[1]-room['floor'])<=.55 and distance_to_box(eye,*room['bounds'])<=2.8,'Lichtschalter ausser Reichweite')
        p,s=room['bounds'];center=[v+w/2 for v,w in zip(p,s)]
        need(sum((v-c)*n for v,c,n in zip(eye,center,room['normal']))>=-.025,'Lichtschalter von der Raumseite bedienen')
        distance=math.dist(eye,center)
        if distance>.08:
            direction=[(v-o)/distance for v,o in zip(center,eye)]
            need(not any(prism_ray(eye,direction,o,distance)<distance-.06 for o in self.solid_rows()),'Lichtschalter verdeckt')
        on=self.village.structure.toggle_light(building,room)
        self.revision+=1;row['edit_at']=now
        return 'Licht eingeschaltet' if on else 'Licht ausgeschaltet'

    def toggle_village_window(self,row,data,now):
        from village_structure import window_swing
        key=data.get('id');part=self.village.structure.parts.get(key) if isinstance(key,str) else None
        need(part and part.get('windowPane') and part['hp']>0,'Fenster nicht vorhanden oder zerstoert',409)
        need(now-row['edit_at']>=.12,'Bitte kurz warten',429)
        building=self.village.structure.rows[part['building']]
        pane=next(p for p in building['windows'] if p['index']==part['index'])
        eye=[row['position'][0],row['position'][1]+1.4,row['position'][2]]
        need(min(distance_to_box(eye,*pane['bounds']),distance_to_box(eye,*part['bounds']))<=3.2,'Fenster ausser Reichweite')
        bounds=pane['bounds'] if part['open'] else window_swing(pane)
        for actor in [*self.players.values(),*self.village.npcs]:
            if actor.get('vehicle') or actor.get('hp',100)<=0:continue
            need(not overlap(*bounds,*self.body_box(actor['position'],1.12 if actor.get('stance')=='crouch' else 1.6)),'Fenster blockiert',409)
        opened=self.village.structure.toggle_window(building,pane)
        self.revision+=1;row['edit_at']=now
        return 'Fenster geoeffnet' if opened else 'Fenster geschlossen'

    def toggle_village_door(self,row,data,now):
        key=data.get('id')
        if isinstance(key,str) and key.startswith('hospital-module:'):
            return self.medical.toggle_interior_door(row,key,now)
        if isinstance(key,str) and key in self.village.structure.room_doors:
            owner=self.village.structure.room_doors[key][0]['building']
            leaf=self.village.structure.rows[owner]['roomDoors'][key]
            need(now-row['edit_at']>=.12,'Bitte kurz warten',429)
            eye=[row['position'][0],row['position'][1]+1.4,row['position'][2]]
            need(abs(row['position'][1]-leaf.get('floor',leaf['bounds'][0][1]))<=.55,'Bitte auf der richtigen Etage zur Tuer gehen')
            need(any(distance_to_box(eye,*b)<=3.2 for b in leaf.get('triggers',[leaf['bounds']])),'Tuer ausser Reichweite')
            opened=not leaf['open']
            if leaf.get('garage'):
                target=self.village.structure.room_doors[key][opened]
                need(not any(vehicle_solid_intersects(c['position'],c['yaw'],target,c)
                             for c in self.traffic.cars.values() if not c.get('towed')),'Garagentor durch Fahrzeug blockiert',409)
            need(self.village.set_room_door(key,opened,now,self.players,self.solid_rows,self.body_box),'Tuerdurchgang blockiert',409)
            self.revision+=1;row['edit_at']=now
            name='Garagentor' if leaf.get('garage') else 'Zimmertuer'
            return name+(' geoeffnet' if opened else ' geschlossen')
        site=self.village.construction
        if site and isinstance(key,str) and key in (site['id'],site['id']+':upper') and site.get('door'):
            need('cabin' not in self.building_ruins,'Container abgebrannt',409)
            which='upper' if key.endswith(':upper') else 'lower'
            door=site.get('doors',{'lower':site['door']}).get(which)
            need(door is not None,'Containertuer nicht vorhanden',404)
            opened=not door['open']
            need(now-row['edit_at']>=.12,'Bitte kurz warten',429)
            eye=[row['position'][0],row['position'][1]+1.4,row['position'][2]]
            need(any(distance_to_box(eye,*b)<=3.2 for b in door['triggers']),'Tuer ausser Reichweite')
            floor=door['bounds'][0][1]+.12
            need(abs(row['position'][1]-floor)<=.85,'Bitte auf der richtigen Etage zur Tuer gehen')
            tiles=self.village.cabin_colliders(opened,which)
            for actor in [*self.players.values(),*self.village.npcs]:
                if actor.get('vehicle') or actor.get('hp',100)<=0:continue
                b,d=self.body_box(actor['position'])
                need(not any(walker_overlap(b,d,t) for t in tiles),'Tuerdurchgang blockiert',409)
            for car in self.traffic.cars.values():
                if car.get('towed'):continue
                need(not any(vehicle_solid_intersects(car['position'],car['yaw'],t,car) for t in tiles),'Tuerdurchgang blockiert',409)
            self.village.set_cabin_door(opened,which)
            self.revision+=1;row['edit_at']=now
            return 'Tuer geoeffnet' if opened else 'Tuer geschlossen'
        need(isinstance(key,str) and key in self.village.structure.rows,'Tuer nicht vorhanden',404)
        building=self.village.structure.rows[key];door=building['door']
        need(door.get('enabled',True),'Originalmodell hat keine separat bedienbare Tuer',409)
        need(building['damage'].get('448',0)<4,'Tuer ist zerstoert',409)
        need(now-row['edit_at']>=.12,'Bitte kurz warten',429)
        eye=[row['position'][0],row['position'][1]+1.4,row['position'][2]]
        need(distance_to_box(eye,*door['bounds'])<=3.2,'Tuer ausser Reichweite')
        opened=not door['open']
        need(self.village.set_door(building,opened,now,self.players,self.solid_rows,self.body_box),'Tuerdurchgang blockiert',409)
        self.revision+=1;row['edit_at']=now
        return 'Tuer geoeffnet' if opened else 'Tuer geschlossen'

    def repair(self,player,row,data,now):
        i=data.get('id')
        if isinstance(i,str):
            if i.startswith('ruin:'):
                key=i[5:]
                site=self.building_ruins.get(key) or self.building_scars.get(key)
                need(site is not None,'Ruine nicht vorhanden',404)
                need(data.get('whole') is True,'Ruine vollständig wiederaufbauen',409)
                need(now-row['edit_at']>=.12,'Bitte kurz warten',429)
                need(distance_to_box(row['position'],*site['bounds'])<=L['reach'],'Ruine außer Reichweite')
                if site.get('kind')=='blocks':
                    need(site['parts'][0]['owner']==player,'Nur eigene Gebäude wiederaufbauen',403)
                need(fire_sites.rebuild(self,key,now,player),'Wiederaufbau blockiert. Grundstück freihalten.',409)
                row['edit_at']=now
                return 'Gebäude wiederaufgebaut'
            fence=self.construction_fence(i)
            if fence is not None:
                eye=[row['position'][0],row['position'][1]+1.4,row['position'][2]]
                shapes=[fence]+[p for p in self.village.construction['colliders'] if p['id']==i+':fallen']
                need(min(distance_to_box(eye,*p['bounds']) for p in shapes)<=L['reach'],'Zaun ausser Reichweite')
                need(now-row['edit_at']>=.12,'Bitte kurz warten',429)
                need(fence['hp']<100,'Zaun bereits intakt',409)
                need(self.repair_construction_fence(i),'Wiederaufbau blockiert',409)
                row['edit_at']=now
                return 'Zaun repariert'
            key=self.world_damage.owners.get(i,i)
            group=self.world_damage.damaged.get(key)
            if group:
                eye=[row['position'][0],row['position'][1]+1.4,row['position'][2]]
                need(any(distance_to_box(eye,*p['bounds'])<=L['reach'] for p in group['parts']),'Objekt außer Reichweite')
                need(now-row['edit_at']>=.12,'Bitte kurz warten',429)
                need(self.world_damage.repair(key),'Wiederaufbau blockiert',409)
                row['edit_at']=now
                return 'Objekt repariert'
            street=self.street_furniture.get(i)
            if street is not None:
                eye=[row['position'][0],row['position'][1]+1.4,row['position'][2]]
                need(distance_to_box(eye,*street['bounds'])<=L['reach'],'Strassenobjekt ausser Reichweite')
                need(now-row['edit_at']>=.12,'Bitte kurz warten',429)
                need(street['hp']<100,'Strassenobjekt bereits intakt',409)
                need(self.repair_street_furniture(i),'Wiederaufbau blockiert',409)
                row['edit_at']=now
                return 'Laterne repariert' if street['asset']=='street-lamp' else 'Ampel repariert'
            notice=self.service_damage.repair_request(row,i,data.get('whole') is True,now,L['reach'],distance_to_box,need)
            if notice:return notice
            notice=self.service_damage.repair_vehicle(row,i,now,L['reach'],distance_to_box,need)
            if notice:return notice
            part=self.village.structure.parts.get(i)
            need(part is not None,'Gebaeudeteil nicht vorhanden',404)
            whole=data.get('whole') is True
            structure=self.village.structure
            need(distance_to_box([row['position'][0],row['position'][1]+1.4,row['position'][2]],*part['bounds'])<=L['reach'],'Gebaeudeteil ausser Reichweite')
            need(now-row['edit_at']>=.12,'Bitte kurz warten',429)
            key=part['building']
            need(key not in self.house_fires,'Das Haus brennt noch. Erst löschen!',409)
            if structure.rows[key]['hp']==0:
                need(whole,'Die Ruine muss vollständig wiederaufgebaut werden',409)
                need(house_fire.rebuild(self,key),'Wiederaufbau blockiert. Grundstück freihalten.',409)
                row['edit_at']=now
                return 'Gebäude wiederaufgebaut'
            repairs=structure.by_building[key] if whole else [part]
            need(any(p['stage']>0 for p in repairs),'Gebaeudeteil bereits intakt',409)
            occupied=[block_bounds(b) for b in self.blocks.values()]
            occupied += [self.body_box(r['position'],1.12 if r.get('stance')=='crouch' else 1.6) for r in self.placement_actors()]
            need(not any(prism_overlap(*box,p) for p in repairs if p['stage']>=4 for box in occupied),'Wiederaufbau blockiert: Spieler oder Bauobjekt im Gebaeudeteil',409)
            need(not any(self.traffic.build_blocked(*p['bounds']) for p in repairs if p['stage']>=4),'Wiederaufbau blockiert: Fahrzeug im Gebaeudeteil',409)
            notice=structure.repair(part,whole)
            self.clear_impacts(p['id'] for p in repairs)
            self.revision+=1;row['edit_at']=now
            return notice
        need(type(i) is int and i in self.blocks,'Objekt nicht vorhanden',404)
        b=self.blocks[i];need(b['owner']==player,'Nur eigene Objekte reparieren',403)
        need(not fire_sites.locked(self,i),'Erst den Brand löschen oder die Ruine wiederaufbauen',409)
        p,s=block_bounds(b)
        need(distance_to_box(row['position'],p,s)<=L['reach'],'Objekt ausser Reichweite')
        need(not any(overlap(p,s,*self.body_box(r['position'])) for r in self.players.values()),'Spieler im Bauplatz',409)
        need(not self.traffic.build_blocked(p,s),'Fahrzeug im Bauplatz',409)
        with closing(sqlite3.connect(self.path)) as db,db:db.execute('UPDATE blocks SET hp=100,version=version+1 WHERE id=?',(i,))
        b['hp']=100;b['version']+=1;self.clear_impacts(['block:'+str(i)]);self.revision+=1
        return 'Objekt repariert'

    def damage_block(self,b,direction,damage):
        hp=max(0,b['hp']-damage);cell=b['cell'][:];dims=b['dims'][:];pose=b.get('pose')
        # Preserve existing shared grid displacement, including free-size models.
        if b['model'] and hp>0:
            axis=0 if abs(direction[0])>=abs(direction[2]) else 2
            if abs(direction[axis])>.2:
                sign=1 if direction[axis]>0 else -1
                try:
                    if pose:
                        moved={**pose,'p':pose['p'][:]}
                        moved['p'][axis]+=sign*L['grid']
                        tc,td,tp=placement_geometry({'pose':moved},True)
                    else:
                        tc=cell[:];tc[axis]+=sign;td=dims[:];tp=None
                        grid_box(tc,td)
                    pos,size=block_bounds({'cell':tc,'dims':td,'pose':tp})
                    occupied=any(o['id']!=b['id'] and overlap(pos,size,*block_bounds(o)) for o in self.blocks.values())
                    terrain_top=self.terrain.max_height(pos,size)
                    supported=abs(pos[1]-terrain_top)<.025
                    for o in self.blocks.values():
                        if o['id']==b['id'] or o['hp']<=0:continue
                        op,os=block_bounds(o)
                        if abs(op[1]+os[1]-pos[1])<.0001 and all(pos[j]<op[j]+os[j] and pos[j]+size[j]>op[j] for j in (0,2)):supported=True
                    if not occupied and supported and pos[1]+.002>=terrain_top and not any(prism_overlap(pos,size,o) for o in self.village.solids()) and not any(overlap(pos,size,*self.body_box(r['position'])) for r in self.placement_actors()):cell,dims,pose=tc,td,tp
                except CaptureError:pass
        with closing(sqlite3.connect(self.path)) as db,db:db.execute('UPDATE blocks SET hp=?,cell=?,dims=?,pose=?,version=version+1 WHERE id=?',(hp,json.dumps(cell),json.dumps(dims),json.dumps(pose) if pose else None,b['id']))
        previous=block_bounds(b)
        b.update(hp=hp,cell=cell,dims=dims,pose=pose,version=b['version']+1);self.revision+=1
        if previous!=block_bounds(b):self.growth.update_build_sites(previous,block_bounds(b))
        return 'Objekt zerstoert' if not hp else 'Objekt beschaedigt'

    def pulse(self,player,row,data,now):
        # Total hit cost includes raycasts, damage logic and durable HP writes.
        started=time.perf_counter()
        notice,shot=self._pulse_target(player,row,data,now)
        # Broadcast one sound per accepted trigger, including missed shots,
        # never once per pellet, damage event or network acknowledgement.
        if data['weapon'] not in combat.MELEE:
            alert_bystanders(self,shot['origin'],data['weapon'],now,row)
        shot['serverMs']=round((time.perf_counter()-started)*1000,2)
        return notice,shot

    def _pulse_target(self,player,row,data,now):
        need(not self.swimming(row),'Beim Schwimmen sind beide Hände beschäftigt',409)
        weapon=data.get('weapon')
        need(isinstance(weapon,str),'Unbekannte Aktion')
        melee=weapon in combat.MELEE
        need(row['weapon'] is None if melee else weapon in GAME_PROPS and weapon==row['weapon'],
             'Bitte zuerst die Waffe weglegen' if melee else 'Bitte eine Spielwaffe auswaehlen')
        direction=vec(data.get('direction'));norm=math.sqrt(sum(x*x for x in direction))
        need(.99<=norm<=1.01,'Ungueltige Blickrichtung')
        combat.accept_attack(row,weapon,now)
        if not melee and weapon not in combat.MAGAZINES:spend_fire_credit(row,weapon,now)
        direction=[x/norm for x in direction];row['pulse_at']=now
        p=row['position'];height=1.02 if row['stance']=='crouch' else 1.58
        if melee:height=min(height,1.28 if weapon=='punch' else .74)
        origin=[p[0],p[1]+height,p[2]]
        if melee:direction=combat.melee_direction(self,row,origin,direction,L['weaponReach'][weapon])
        shot,contact=self._trace_shot(player,weapon,origin,direction)
        if melee:shot['melee']=weapon
        if now<row['shield']:
            shot.pop('target',None)
            return 'Spawn-Schutz aktiv',shot
        if melee and contact.kind not in ('npc','player'):return 'Kein Spieltreffer',shot
        if weapon=='launcher':return combat.launch(self,player,row,shot,contact,now)
        if weapon=='shotgun':return combat.shotgun(self,player,row,shot,contact,now)
        return self._apply_contact(player,row,weapon,shot,contact,now)

    def _trace_shot(self,player,weapon,origin,direction):
        """Read-only trace shared by the trigger, spread and delayed contacts."""
        ray_started=time.perf_counter()
        reach=L['weaponReach'][weapon];stop=shot_boundary(origin,direction,reach)
        stop=min(stop,self.terrain.ray(origin,direction,stop));boundary_hit=stop<reach
        rubble_hit=None
        for piece in world_rubble.settled(self):
            t=ray_box(origin,direction,*piece['bounds'],stop)
            if t<stop:
                stop=rubble_hit=t
                boundary_hit=True
        # Shots in the original town cannot touch the southern blocks.
        parts=self.active_frontier if origin[2]+max(0.,direction[2]*stop)>TERRAIN_HALF else self.active_coast
        prop_hit=None
        for part in (*parts,*self.growth.colliders,*self.world_damage.park_solids()):
            if part['hp']<=0:continue
            if part.get('hitRound'):
                t=round_hit.ray(origin,direction,part,stop,ray_box)
            else:
                t=prism_ray(origin,direction,part,stop) if part.get('roundTower') else ray_box(origin,direction,*part['bounds'],stop)
            if t<stop:stop=t;boundary_hit=True;prop_hit=(t,part)
        construction_hit=station_hit=None
        for key,station,parts in (('police',self.police_station,self.police_parts),('firehouse',self.fire_station,self.fire_parts)):
            if not station or not math.isfinite(ray_box(origin,direction,*station['bounds'],stop)):continue
            for part in self.world_damage.station_rows(key,parts):
                t=ray_box(origin,direction,*part['bounds'],stop)
                if t<stop:
                    stop=t;boundary_hit=True
                    if not part.get('vehicleSurface'):
                        station_hit=(t,'station' if weapon=='launcher' else 'world',part)
        for part in self.village.construction_solids():
            t=prism_ray(origin,direction,part,stop)
            if t<stop:stop=t;boundary_hit=True;construction_hit=(t,part)
        # Damagable hospital surfaces are already in ServiceDamage's
        # broad-phase index below. Scanning every six-floor native collider
        # again for each impact made M16 rounds slower than missed shots.
        # Undamageable doors/geometry still occlude exactly as before.
        occluder_bounds=getattr(self.medical,'_shot_occluder_bounds',None)
        if occluder_bounds and math.isfinite(ray_box(origin,direction,*occluder_bounds,stop)):
            for part in self.medical.shot_occluders():
                t=prism_ray(origin,direction,part,stop)
                if t<stop:
                    stop=t;boundary_hit=True
                    if weapon=='launcher':station_hit=(t,'hospitalShell',part)
        partition_hit=None
        # Partition walls, swinging leaves and the upper floor are measured
        # collision shapes separate from the destructible exterior surfaces.
        for key,building in self.village.structure.rows.items():
            if not building.get('roomDoors') or not math.isfinite(ray_box(origin,direction,*building['bounds'],stop)):continue
            for part in self.village.structure.colliders[key]:
                if not (part.get('nativeInterior') or part.get('nativeFloor') or 'stairAxis' in part):continue
                t=prism_ray(origin,direction,part,stop)
                if t<stop:
                    stop=t;boundary_hit=True
                    if weapon=='launcher':partition_hit=(t,part)
        service_hit=self.service_damage.hit_test(origin,direction,stop,ray_box)
        if service_hit[0]<stop:stop=service_hit[0];boundary_hit=True
        target_block=None
        for b in self.blocks.values():
            if b['hp']<=0:continue
            t=ray_box(origin,direction,*block_bounds(b),reach)
            if t<stop:stop=t;target_block=b
        target=None;target_scenery=None;target_npc=None;target_zone=None
        for b in self.village.targets(origin,reach):
            t=prism_ray(origin,direction,b,reach)
            if t<stop:stop=t;target_block=None;target_scenery=b
        for npc in self.village.npcs:
            if npc['hp']<=0 or npc.get('medicalInCar'):continue
            t,zone=npc_game_hit(origin,direction,npc,stop)
            if t<stop:stop=t;target_block=None;target_scenery=None;target_npc=npc;target_zone=zone
        target_vehicle=None;target_driver=None;tire_slot=None;vehicle_entry=math.inf;scene_limit=stop
        for car in self.traffic.cars.values():
            if car.get('towed'):continue
            body_t=vehicle_ray(car,origin,direction,stop,ray_box)
            tire_t,slot=(math.inf,None) if weapon in combat.MELEE or weapon=='launcher' else vehicle_tire_ray(car,origin,direction,stop,ray_box)
            # Permit recessed original wheels behind the conservative body
            # envelope, but never a hit through a closer scene obstruction.
            wheel_hit=slot is not None and tire_t<=body_t+.30
            t=tire_t if wheel_hit else body_t
            if t<stop:
                # Preserve the nearest vehicle as the occluder. Only that
                # vehicle's seated game avatar can receive the cabin hit.
                stop=t;vehicle_entry=t;target_vehicle=car;target_driver=None;tire_slot=slot if wheel_hit else None;target_block=None;target_scenery=None;target_npc=None
        for key,other in self.players.items():
            if key==player or other.get('vehicle'):continue
            box,size=self.player_hit_box(other)
            t=ray_box(origin,direction,box,size,reach)
            if t<stop:stop=t;target=other;target_block=None;target_scenery=None;target_npc=None;target_vehicle=None
        if target_vehicle is not None and tire_slot is None and weapon not in combat.MELEE and weapon!='launcher':
            # Cabin targeting is an arcade rule, not a penetration model.
            # Do not let a target behind the nearest car absorb the shot.
            t=driver_game_ray(target_vehicle,origin,direction,min(scene_limit,reach,vehicle_entry+2.6),ray_box)
            if math.isfinite(t):target_driver=target_vehicle;stop=t
        street_hit=None
        for part in self.street_solids():
            t=ray_box(origin,direction,*part['bounds'],stop)
            if t<stop:stop=t;street_hit=part
        shot={'origin':origin,'direction':direction,'distance':stop,
              'rayMs':round((time.perf_counter()-ray_started)*1000,2),
              'impact':street_hit is not None or boundary_hit or any(x is not None for x in (target,target_block,target_scenery,target_npc,target_vehicle))}
        if street_hit is not None:contact=Contact('street',street_hit)
        elif target is not None:contact=Contact('player',target)
        elif target_npc is not None:contact=Contact('npc',target_npc,target_zone)
        elif target_driver is not None:contact=Contact('driver',target_driver)
        elif target_vehicle is not None:contact=Contact('vehicle',target_vehicle,tire_slot)
        elif target_block is not None:contact=Contact('block',target_block)
        elif target_scenery is not None:contact=Contact('scenery',target_scenery)
        elif prop_hit and prop_hit[0]==stop:contact=Contact('prop',prop_hit[1])
        elif partition_hit and partition_hit[0]==stop:contact=Contact('partition',partition_hit[1])
        elif station_hit and station_hit[0]==stop:contact=Contact(*station_hit[1:])
        elif construction_hit and construction_hit[0]==stop:contact=Contact('construction',construction_hit[1])
        elif service_hit[0]==stop:
            _,kind,service,part=service_hit
            contact=Contact('service' if kind=='part' else 'serviceVehicle',part,service)
        else:contact=Contact('world' if boundary_hit else 'air')
        if contact.kind in ('npc','player','driver'):shot['target']='avatar'
        elif contact.kind in ('vehicle','serviceVehicle'):
            shot['target']=shot['surface']='vehicle'
        elif shot['impact']:
            shot['target']='world'
            shot['surface']='concrete' if rubble_hit==stop else combat.material_at(contact,self.world_damage)
        return shot,contact

    def _apply_contact(self,player,row,weapon,shot,contact,now,damage=None):
        origin,direction,stop=shot['origin'],shot['direction'],shot['distance']
        if damage is None:damage=self.damage_profiles[weapon][0]
        if (contact.entity and contact.kind in ('prop','station','construction','world')
                and self.world_damage.key(contact.entity)):
            point=[a+d*stop for a,d in zip(origin,direction)]
            hit=self.world_damage.hit(contact.entity,damage,weapon,now,point=point)
            if hit:
                key,hp=hit
                shot['worldDamage']=self.world_damage.feedback(key,hp)
                return ('Objekt zerstört' if not hp else 'Objekt beschädigt'),shot
        if contact.kind=='street':
            street_hit=contact.entity
            self.damage_street_furniture(street_hit['id'],damage,point=[a+d*stop for a,d in zip(origin,direction)])
            shot['streetHit']={'id':street_hit['id'],'hp':street_hit['hp']}
            shot['worldDamage']={'kind':'street','id':street_hit['id'],'hp':street_hit['hp']}
            if street_hit['id'] in self.street_fractures:shot['worldDamage']['fracture']=self.street_fractures[street_hit['id']]
            return ('Strassenobjekt zerstoert' if not street_hit['hp'] else 'Strassenobjekt beschaedigt'),shot
        if contact.kind=='construction':
            part=contact.entity
            if self.damage_construction(part['id'],damage):
                shot['constructionHit']={'id':part['id'],'hp':part['hp']}
                shot['worldDamage']={'kind':'construction','id':part['id'],'hp':part['hp'],'fallSign':part.get('fallSign',0)}
                return ('Baustellenteil zerstoert' if not part['hp'] else 'Baustellenteil beschaedigt'),shot
        if contact.kind in ('service','serviceVehicle'):
            service,part=contact.detail,contact.entity
            point=[v+d*stop for v,d in zip(origin,direction)]
            if contact.kind=='service':
                # The hotel uses fracture steps 1/2/4 for pistol/M16/rifle.
                # Apply those same steps to a local hospital surface cell;
                # authored furniture and doors retain their ordinary HP.
                structural=(service is self.medical and not part.get('asset') and
                            not part.get('furniture') and not part.get('doorLeaf'))
                amount=self.damage_profiles[weapon][1]*25 if structural else damage
                self.service_damage.hit_part(service,part,amount,now,point,direction)
                if part['hp']>0:shot['impactMark']=self.record_impact(part['id'],'service',part['id'],shot,part['stage'])
                else:shot['clearImpactTarget']=part['id']
                shot['serviceHit']={'id':part['id'],'hp':part['hp']}
                shot['worldDamage']={'kind':'service','id':part['id'],'service':'hospital' if service is self.medical else 'workshop',
                                     'hp':part['hp'],'stage':part['stage'],'impact':part.get('impact')}
                return ('Serviceteil zerstoert' if not part['hp'] else 'Serviceteil beschaedigt'),shot
            self.service_damage.hit_vehicle(service,max(1,round(damage*.5)),now,point)
            shot['serviceHit']={'id':'ambulance' if service is self.medical else 'tow-service','hp':service.hp}
            shot['worldDamage']={'kind':'serviceVehicle','id':shot['serviceHit']['id'],'hp':service.hp}
            return ('Einsatzfahrzeug ausgefallen' if not service.hp else 'Einsatzfahrzeug beschaedigt'),shot
        if contact.kind=='driver':
            target_driver=contact.entity
            before=target_driver.get('driverHp',100)
            defeated=self.traffic.hit_driver(self,target_driver,damage,now)
            combat.report_injury(self,row,target_driver,before,target_driver.get('driverHp',100),now)
            if defeated:row['score']+=1
            shot['driverHit']={'id':target_driver['id'],'hp':target_driver.get('driverHp',100),'defeated':defeated}
            return ('Fahrer besiegt' if defeated else 'Fahrer getroffen'),shot
        if contact.kind=='vehicle':
            target_vehicle,tire_slot=contact.entity,contact.detail
            if tire_slot is not None:
                burst=target_vehicle.setdefault('wheelBurst',[False]*4)
                fresh=not burst[tire_slot]
                if fresh:
                    burst[tire_slot]=True;target_vehicle['tireBurstSeq']=target_vehicle.get('tireBurstSeq',0)+1
                shot['tireHit']={'id':target_vehicle['id'],'wheel':tire_slot,'burst':True}
                return ('Reifen geplatzt' if fresh else 'Reifen bereits beschaedigt'),shot
            point=[v+d*stop for v,d in zip(origin,direction)]
            zone=vehicle_zone(target_vehicle,point)
            self.traffic.hurt(target_vehicle,zone,max(1,round(damage*.5)),now)
            shot['vehicleHit']={'id':target_vehicle['id'],'zone':zone,'hp':target_vehicle['hp']}
            shot['worldDamage']={'kind':'vehicle','id':target_vehicle['id'],'hp':target_vehicle['hp'],'damage':target_vehicle['damage'][:]}
            return ('Fahrzeug brennt!' if target_vehicle.get('fireAt') is not None and target_vehicle.get('explodedAt') is None else 'Fahrzeug fahruntuechtig' if target_vehicle['hp']==0 else 'Fahrzeug beschaedigt'),shot
        if contact.kind=='block':
            target_block=contact.entity
            before=block_bounds(target_block);notice=self.damage_block(target_block,direction,damage)
            key='block:'+str(target_block['id'])
            if target_block['hp']<=0 or block_bounds(target_block)!=before:
                self.clear_impacts([key]);shot['clearImpactTarget']=key
            else:shot['impactMark']=self.record_impact(key,'block',target_block['id'],shot,self.damage_profiles[weapon][2])
            shot['worldDamage']={'kind':'block','id':target_block['id'],'hp':target_block['hp'],
                                 'cell':target_block['cell'][:],'dims':target_block['dims'][:],
                                 'pose':target_block.get('pose'),'version':target_block['version']}
            return notice,shot
        if contact.kind=='scenery':
            target_scenery=contact.entity
            key=target_scenery['id']
            if target_scenery['kind']=='building-part':
                notice=self.village.structure.damage(target_scenery,self.damage_profiles[weapon][1])
                self.maintenance.damaged(target_scenery['building'],now)
                part=self.village.structure.parts[key]
                if part['hp']<=0:self.clear_impacts([key]);shot['clearImpactTarget']=key
                else:shot['impactMark']=self.record_impact(key,'building',part['building'],shot,part['stage'])
                building=self.village.structure.rows[part['building']]
                shot['worldDamage']={'kind':'building','id':part['building'],'index':part['index'],
                                     'stage':part['stage'],'doorOpen':building['door']['open']}
            else:
                fall_yaw=math.atan2(-direction[0],-direction[2]) if math.hypot(direction[0],direction[2])>.01 else row['yaw']
                notice=self.village.damage_tree(target_scenery,damage,fall_yaw)
                if target_scenery['hp']<=0:self.clear_impacts([key]);shot['clearImpactTarget']=key
                else:shot['impactMark']=self.record_impact(key,'tree',key,shot,self.damage_profiles[weapon][2])
                shot['worldDamage']={'kind':'tree','id':key,'hp':target_scenery['hp'],
                                     'fallYaw':target_scenery.get('fallYaw'),'fallAge':0. if target_scenery['hp']<=0 else None}
            self.revision+=1
            return notice,shot
        if contact.kind=='npc':
            target_npc,target_zone=contact.entity,contact.detail
            shot['hitZone']=target_zone
            point=[o+d*stop for o,d in zip(origin,direction)]
            self.record_avatar_wound(target_npc,point,direction,target_zone,target_npc['hit_seq']+1,weapon)
            before=target_npc['hp']
            defeated=self.village.damage_npc(target_npc,player,damage,now,target_zone,weapon=weapon,direction=direction)
            combat.report_injury(self,row,target_npc,before,target_npc['hp'],now)
            staff=target_npc.get('staffRole') or target_npc.get('hospitalRole')
            if defeated and not staff:row['score']+=1
            shot['npcHit']={**combat.hit_result(target_npc,target_zone,now),
                             'kind':target_npc['wounds'][-1]['kind'],'wounds':list(target_npc['wounds'])}
            label='Krankenhaus-NPC' if target_npc.get('hospitalRole') else 'Mitarbeiter' if staff else 'Trainings-NPC'
            notice=label+(' besiegt' if defeated else ' verletzt')
            return ('Kopftreffer - '+notice if target_zone=='head' else notice),shot
        if contact.kind!='player':
            if contact.kind=='world':
                shot['impactMark']=self.record_impact('terrain','terrain','terrain',shot,self.damage_profiles[weapon][2])
                return 'Oberflaechentreffer',shot
            return 'Kein Spieltreffer',shot
        target=contact.entity
        if now<target['shield']:
            shot.pop('target',None)
            return 'Spawn-Schutz aktiv',shot
        # Replicate a short arcade animation event on the existing hit
        # volume. Keep health, spawn protection and scoring unchanged.
        point=[o+d*stop for o,d in zip(origin,direction)]
        seat=target.get('seat')
        if seat and seat.get('kind')=='lie':
            rel=1.+(point[0]-target['position'][0])*math.sin(seat['yaw'])/1.6
        else:
            height=seat['eye']+.12 if seat else 1.12 if target['stance']=='crouch' else 1.6
            rel=(point[1]-target['position'][1])/height
        local_x=math.cos(target['yaw'])*(point[0]-target['position'][0])-math.sin(target['yaw'])*(point[2]-target['position'][2])
        zone='head' if rel>.82 else ('left-leg' if local_x<0 else 'right-leg') if rel<.48 else 'torso'
        shot['target']='avatar';shot['hitZone']=zone
        before=target['hp']
        shot['playerHit']=combat.hurt_player(self,target,point,direction,zone,weapon,damage,now,SPAWN)
        combat.report_injury(self,row,target,before,shot['playerHit']['hp'],now)
        if shot['playerHit']['defeated']:
            if row is target:return 'Eigener Explosionstreffer',shot
            row['score']+=1
            return 'Spielpunkt +1',shot
        return 'Spieltreffer',shot
    def drive_request(self,player,data):
        """Fast socket/HTTP path for ordinary cars, with an explicit queued reply."""
        if (self._simulation_active and data.get('action')=='drive_input' and
                data.get('queueDrive') is True):
            if self.lock.acquire(blocking=False):
                try:return self.request(player,data)
                finally:self.lock.release()
            queued=self.drive_buffer.post(player,data,self.clock())
            if queued is not None:return queued
        return self.request(player,data)

    def request(self,player,data):
        with self.lock:
            now=self.clock();row=self.member(player,data.get('lease'));op=data.get('action')
            if 'entry_until' in row and not (op=='observe' and data.get('initialEntry') is True):
                row.pop('entry_until');row['seen']=now
            if getattr(self,"drive_buffer",None):self.drive_buffer.consume(self,now)
            # When the production scheduler crashes, repair it independently
            # instead of doing a full (possibly 500ms+) world tick inside
            # this very player's steering/observe/update request. Isolated
            # explicit-clock worlds still use their original request ticks.
            phases={}
            self._last_request_breakdown=phases
            if not self._simulation_active:
                if self._simulation_requested:
                    if now>=self._simulation_restart_after:
                        self._simulation_restart_after=now+2.
                        self.start_simulation()
                    phases['schedulerRestart']=True
                else:
                    fallback_started=time.perf_counter()
                    self.tick_village(now)
                    phases['requestTickMs']=round((time.perf_counter()-fallback_started)*1000,1)
            if op=='drive_input':
                need(type(data.get('driveSeq')) is int and 0<=data['driveSeq']<=9007199254740991,'Ungueltige Steuersequenz')
                if (type(data.get('life')) is not int or data['life']!=row['life'] or
                    not row.get('vehicle') or row.get('vehicleRole')=='passenger' or data.get('vehicleId')!=row['vehicle']):
                    return {'applied':False,'driveAck':row.get('driveSeq',-1),
                            **self.compact_shot_events(row,data.get('shotCursor'),now)}
                applied=self.traffic.control(player,row,data,now)
                if self._simulation_active:self.drive_buffer.bind(player,row,self.traffic.get(row))
                row['seen']=now
                return {'applied':bool(applied),'driveAck':row.get('driveSeq',-1),
                        **self.compact_shot_events(row,data.get('shotCursor'),now)}
            if op in ('leave','abandon'):
                self.law.forget(row,now)
                self.traffic.release(player,row,now)
                self.drive_buffer.forget(player)
                self._texture_snapshot_cache.pop(player,None)
                del self.players[player];return {'left':True}
            if row.get('detained'):
                if op=='walk_sync':return {'resync':True}
                need(op in ('update','observe'),'In Polizeigewahrsam',409)
            if op=='texture_delete':
                i=data.get('id');need(isinstance(i,str),'Ungueltige Textur')
                need(not any(x['texture']==i for x in self.blocks.values()),'Textur wird noch verwendet',409)
                with closing(sqlite3.connect(self.path)) as db,db:
                    need(db.execute('DELETE FROM textures WHERE id=? AND owner=?',(i,player)).rowcount==1,'Textur nicht vorhanden',404)
                self._texture_snapshot_cache.pop(player,None)
                row['seen']=now;return self.snapshot(player,row,data.get('revision'),scene_epoch=data.get('sceneEpoch'))
            if op=='walk_sync':
                if row.get('vehicle') or row.get('seat') or row.get('parachute'):return {'resync':True}
                corrected=self.update(row,data,now);row['seen']=now
                return {'position':row['position'][:],'yaw':row['yaw'],'life':row['life'],'corrected':corrected,
                        'swimming':self.swimming(row),'positionSyncTime':now,'correctionReason':row.get('correctionReason') if corrected else None,
                        'online':len(self.players),'peers':self.peer_snapshot(player,compact=True),
                        **combat.hit_fields(row,now),
                        **self.compact_shot_events(row,data.get('shotCursor'),now)}
            if op=='observe':
                # The fast walking lane is the only writer during multiplayer
                # locomotion. A slow scenery reply must not apply an old input.
                row['seen']=now
                result=self.snapshot(player,row,data.get('revision'),scene_epoch=data.get('sceneEpoch'))
                phases['snapshotMs']=result.get('snapshotMs',0.)
                return result
            if op=='update':
                movement_started=time.perf_counter()
                corrected=self.update(row,data,now);row['seen']=now
                phases['movementMs']=round((time.perf_counter()-movement_started)*1000,1)
                result=self.snapshot(player,row,data.get('revision'),corrected,scene_epoch=data.get('sceneEpoch'))
                phases['snapshotMs']=result.get('snapshotMs',0.)
                return result
            need(type(data.get('life')) is int and data['life']==row['life'],'Spieler wurde neu gespawnt',409)
            if row.get('seat') and op not in ('stand','furniture'):raise CaptureError('Bitte zuerst aufstehen',409)
            if row.get('parachute'):raise CaptureError('Bitte zuerst mit dem Fallschirm landen',409)
            if row.get('vehicleRole')=='pilot' and op!='vehicle_exit':raise CaptureError('Bitte zuerst aussteigen',409)
            if row.get('vehicle') and op not in ('vehicle_exit','taxi_destination','vehicle_signal'):raise CaptureError('Bitte zuerst aussteigen',409)
            if op=='vehicle_enter':notice=self.traffic.enter(self,player,row,data,now)
            elif op=='vehicle_exit':notice=self.traffic.exit(self,player,row,now)
            elif op=='vehicle_signal':notice=self.traffic.set_service_signal(player,row,data)
            elif op=='vehicle_ride':notice=self.traffic.ride(self,player,row,data,now)
            elif op=='taxi_destination':notice=self.traffic.taxi_destination(self,player,row,data,now)
            elif op=='vehicle_repair':notice=self.traffic.repair(self,row,data)
            elif op=='sit':notice=self.sit(row,data,now)
            elif op=='furniture':notice=self.use_house_item(row,data,now)
            elif op=='stand':notice=self.stand(row,now)
            elif op=='place':notice=self.build(player,row,data,now)
            elif op=='relocate':notice=self.relocate(player,row,data,now)
            elif op=='remove':notice=self.remove(player,row,data,now)
            elif op=='repair':notice=self.repair(player,row,data,now)
            elif op=='door':notice=self.toggle_village_door(row,data,now)
            elif op=='light':notice=self.toggle_village_light(row,data,now)
            elif op=='window':notice=self.toggle_village_window(row,data,now)
            elif op=='pulse':
                # Movement and game action in one validated request.
                movement={**data,'weapon':None} if data.get('weapon') in ('punch','kick') else data
                corrected=self.update(row,movement,now) if data.get('syncMove') is True else False
                need(data['life']==row['life'],'Spieler wurde neu gespawnt',409)
                notice,shot=self.pulse(player,row,data,now);row['seen']=now
                # The fast lane carries the server-confirmed visual change.
                # Rendering must not wait for the next heavy scenery snapshot.
                shot['worldRevision']=self.revision
                # A valid trigger is audible even if spawn protection prevents damage.
                self.shot_sequence+=1
                shot['eventSequence']=self.shot_sequence
                self.shot_events.append({'seq':self.shot_sequence,'slot':row['slot'],'weapon':data['weapon'],
                                         'shot':{k:shot[k] for k in ('origin','direction','distance','impact','melee',
                                                'target','surface','hitZone','flight','explosion','pellets','victims') if k in shot},
                                         'damage':{k:shot[k] for k in ('worldDamage','impactMark','clearImpactTarget','npcHit','worldRevision','eventSequence') if k in shot},
                                         'at':now})
                # High-frequency input uses a compact acknowledgement. All
                # damage and hit events remain authoritative; the next normal
                # observe carries any changed world revision and visual deltas.
                if data.get('fast') is True:
                    return {'shot':shot,'position':row['position'][:],
                            'positionSyncTime':now,'life':row['life'],**combat.hit_fields(row,now),
                            'corrected':corrected,
                            'correctionReason':row.get('correctionReason') if corrected else None,
                            'score':row['score'],'notice':notice}
                return {**self.snapshot(player,row,data.get('revision'),corrected=corrected,notice=notice,scene_epoch=data.get('sceneEpoch')),'shot':shot}
            else:raise CaptureError('Unbekannte Free-World-Aktion',400)
            row['seen']=now
            return self.snapshot(player,row,data.get('revision'),notice=notice,scene_epoch=data.get('sceneEpoch'))
    def add_texture(self,player,lease,name,blob):
        need(0<len(blob)<=L['textureBytes'] and blob[:2]==b'\xff\xd8' and blob[-2:]==b'\xff\xd9','JPEG-Textur erwartet')
        w,h=image_size(blob,'image/jpeg')
        need(1<=w<=L['textureSize'] and 1<=h<=L['textureSize'],'Textur maximal 512 x 512 Pixel')
        name=''.join(c for c in str(name) if c.isprintable()).strip()[:64] or 'Bild'
        i=hashlib.sha256(player.encode()+b'\0'+blob).hexdigest()[:32]
        with self.lock:
            row=self.member(player,lease)
            with closing(sqlite3.connect(self.path)) as db,db:
                if not db.execute('SELECT 1 FROM textures WHERE id=? AND owner=?',(i,player)).fetchone():
                    need(db.execute('SELECT COUNT(*) FROM textures').fetchone()[0]<L['maxTextures'] and db.execute('SELECT COUNT(*) FROM textures WHERE owner=?',(player,)).fetchone()[0]<L['maxOwnTextures'],'Texturlimit erreicht',409)
                    db.execute('INSERT INTO textures(id,owner,name,data) VALUES(?,?,?,?)',(i,player,name,blob))
            row['seen']=self.clock()
            self._texture_snapshot_cache.pop(player,None)
            return {'added':i,'textures':self.snapshot_textures(player)}
    def texture(self,player,i,preparing=False):
        with self.lock:
            self.require_asset_reader(player,i,'texture',preparing)
            with closing(sqlite3.connect(self.path)) as db:
                row=db.execute('SELECT data FROM textures WHERE id=?',(i,)).fetchone()
            need(row is not None,'Textur nicht vorhanden',404)
            return row[0]
