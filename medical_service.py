"""Game-only hospital, ambulance and bounded NPC recovery workflow."""
import math

from vehicle_service import RecoveryGrid, CELL, overlap_box, yaw_to
from service_damage import init_service_health, service_health, station_ready, closed_for_fire
from village_structure import BUILDING_LAYOUT

WIDTH, LENGTH, HEIGHT = 2.25, 4.8, 2.65
PICKUP_DELAY, LOAD_TIME, TREAT_TIME = 3., 2.5, 8.


def hospital_at(x, z, native_profiles=None):
    spec=(native_profiles or {}).get('hospital',BUILDING_LAYOUT['service']['hospital'])
    parts = []
    def add(name, p, s, color, solid=True):
        b = [x+p[0]-s[0]/2, p[1]-s[1]/2, z+p[2]-s[2]/2]
        parts.append({'id':'hospital:'+name,'kind':'hospital-part','bounds':[b,s],
                      'hp':100,'color':color,'solid':solid})
    shell=spec.get('shell') if spec.get('nativeOnly') else None
    if shell:
        # The fitted original shell has its own measured walls and apertures.
        # Legacy roof/upper-ward boxes would fill the playable storeys.
        def world_box(box):
            b,s=box
            return [[round(b[0]+x,5),b[1],round(b[2]+z,5)],s[:]]
        # The lowest exterior layer of the measured forecourt shares
        # collision groups with posts and canopy columns. Keep the slabs
        # for walking, shots and damage, marking only individual paving
        # leaves before storey and damage-cell subdivision.
        paving=[]
        def shell_piece(piece):
            b,d=piece['bounds']
            leaf={**piece,'bounds':world_box(piece['bounds'])}
            if (b[2]>=shell['entrance']['center'][2] and
                    abs(b[1]-shell.get('floor',.12))<.001 and
                    d[1]<=.121 and min(d[0],d[2])>=.55 and not piece.get('poly')):
                leaf['vehicleSurface']=True
                a=leaf['bounds'][0]
                paving.append([a[0],a[2],d[0],d[2]])
            return leaf
        for i,group in enumerate(shell['colliders']):
            pieces=[shell_piece(p) for p in group['pieces']]
            # The original building_2 curb rises 12.543 cm above the fitted
            # shell floor. Rounding up to a second 12 cm voxel creates a
            # 36 cm wall in front of the 30 cm walking step. Trim only the
            # narrow upper strips supported by a measured paving leaf. Keep
            # the saved cell IDs and leave posts, walls and doors untouched.
            slabs=[p['bounds'] for p in pieces if p.get('vehicleSurface')]
            if slabs and shell.get('nativeScale')==.885:
                floor=shell['floor']
                for piece in pieces:
                    b,d=piece['bounds']
                    if (not piece.get('poly') and abs(b[1]-floor-.12)<.001 and
                            abs(d[1]-.12)<.001 and min(d[0],d[2])<=.401 and max(d[0],d[2])>=.55 and
                            any(all(a[j]-.001<=b[j] and b[j]+d[j]<=a[j]+s[j]+.001 for j in (0,2))
                                for a,s in slabs)):
                        d[1]=round(floor+.12543-b[1],5)
                        piece['vehicleSurface']=True
            parts.append({'id':'hospital:shell-'+str(i),'kind':'hospital-part','nativeShell':True,
                          'bounds':world_box(group['bounds']),
                          'pieces':pieces,
                          'constructionTile':True,'cabinTile':True,'hp':100,'color':'#e8e9e5','solid':True})
        b,s=shell['envelope'];entry=shell['entrance']['center']
        # Park beyond the real canopy/forecourt, with room for the ambulance
        # body and its rear-door loading sequence, never inside the shell.
        home=[x+entry[0],.085,z+b[2]+s[2]+4.2]
        apron_rear=min(entry[2]-.8,b[2]+s[2]);apron_front=home[2]-z+4.
        add('forecourt',[entry[0],.025,(apron_rear+apron_front)/2],[12.,.05,apron_front-apron_rear],'#a7adaf',False)
        for i,side in enumerate((-1,1)):
            add('parking-line-'+str(i),[entry[0]+side*1.65,.054,home[2]-z+1.2],[.08,.015,5.8],'#f9f9ee',False)
        for item in spec.get('furniture',[]):
            a,y,c=item['center'];w,h,d=item['size']
            parts.append({**item,'id':'hospital:prop-'+str(item['index']),'kind':'hospital-part',
                          'bounds':[[x+a-w/2,y,z+c-d/2],[w,h,d]],'hp':100,'color':'#888888','solid':True})
        lo=[min(b[0]-.5,entry[0]-6.5),min(0.,b[1]),min(b[2]-.5,apron_rear-.5)]
        hi=[max(b[0]+s[0]+.5,entry[0]+6.5),max(b[1]+s[1],spec['size'][1]),max(b[2]+s[2]+.5,apron_front+.5)]
        return {'id':'medical-hospital','origin':[x,0.,z],
                'bounds':[[x+lo[0],lo[1],z+lo[2]],[hi[i]-lo[i] for i in range(3)]],
                'parts':parts,'home':home,'drivePaving':paving,'exit':[x+entry[0],.12,z+shell['entrance']['max'][2]+.8],
                'modelFit':{'hospital':spec}}
    add('forecourt',[0,.025,0],[22,.05,22],'#a7adaf',False)
    add('floor',[0,.06,-5],[16,.12,9],'#d2d7d9',False)
    add('back',[0,2.1,-9.3],[16,4.2,.35],'#e8e9e5')
    for side in (-1,1):
        add('side-'+str(side),[side*7.85,2.1,-5],[.30,4.2,8.6],'#e8e9e5')
        add('front-'+str(side),[side*4.75,2.1,-.70],[6.5,4.2,.32],'#e8e9e5')
        add('window-'+str(side),[side*4.7,2.35,-.518],[3.6,1.35,.025],'#527784',False)
    add('lintel',[0,3.55,-.7],[3.05,1.3,.32],'#e8e9e5')
    add('roof',[0,4.3,-5],[16.4,.4,9.3],'#75848a')
    # Upper ward is separate from the playable ground-floor entrance.
    add('upper-ward',[0,8.0,-5],[16.,7.,8.6],'#d6dfe2')
    add('canopy',[0,3.15,.85],[5.5,.24,3.0],'#d7e1e3')
    add('sign',[0,3.65,-.50],[4.8,.72,.07],'#a82029',False)
    add('cross-v',[6.5,3.15,-.497],[.32,1.1,.035],'#b9212b',False)
    add('cross-h',[6.5,3.15,-.49],[1.1,.32,.035],'#b9212b',False)
    if not spec.get('nativeOnly'):
        for i, px in enumerate((-5.7,5.7)):
            add('bed-'+str(i),[px,.55,-6.8],[1.1,.85,2.0],'#f4f5f2')
            add('cabinet-'+str(i),[px,.65,-8.4],[.65,1.2,.62],'#aabfc3')
    for i, px in enumerate((-1.65,1.65)):
        add('parking-line-'+str(i),[px,.054,7.2],[.08,.015,5.8],'#f9f9ee',False)
    w,h,d=spec['size']
    if spec.get('nativeOnly'):
        # Match the building envelope to the actual uniformly scaled GLB.
        # The existing ground-floor collision approximation is retained.
        for part in parts:
            if not part['solid']:continue
            b,s=part['bounds']
            b[0]=x+(b[0]-x)*w/16.;s[0]*=w/16.
            b[2]=z-5.+(b[2]-(z-5.))*d/9.;s[2]*=d/9.
    for item in spec.get('furniture',[]):
        a,b,c=item['center'];w0,h0,d0=item['size']
        parts.append({**item,'id':'hospital:prop-'+str(item['index']),'kind':'hospital-part','bounds':[[x+a-w0/2,b,z+c-d0/2],[w0,h0,d0]],'hp':100,'color':'#888888','solid':True})
    half=max(11.,w/2+.5);rear=min(-11.,-5.-d/2-.5)
    return {'id':'medical-hospital','origin':[x,0.,z],
            'bounds':[[x-half,0.,z+rear],[2*half,max(11.5,h),11.-rear]],
            'parts':parts,'home':[x,.085,z+6.],'exit':[x+6.,0.,z+3.],
            'modelFit':{'hospital':spec}}


def hospital_module_layout(station,profile):
    """Transform actual metric module collision tiles to the shared world.

    Modules are installed only after the build provides a verified layout.
    All rotation is exact quarter-turn math; no guessed rotated AABBs.
    """
    from hospital_damage import module_objects,repair_metadata,split_structure_cells
    if not station or not profile:return [],{}
    origin=station['origin'];rows=[];states={}
    for item in profile['layout']['modules']:
        module=profile['modules'][item['asset']];q=item['quarter']
        collision_source=module['terminal'] if item.get('terminal') else module
        c,s=((1,0),(0,1),(-1,0),(0,-1))[q]
        position=[origin[i]+item['position'][i] for i in range(3)]
        ident='hospital-module:'+item['id']
        def point(v):
            return [position[0]+c*v[0]+s*v[2],position[1]+v[1],position[2]-s*v[0]+c*v[2]]
        def box(bounds):
            b,d=bounds
            corners=[point([b[0]+x*d[0],b[1]+y*d[1],b[2]+z*d[2]]) for x in (0,1) for y in (0,1) for z in (0,1)]
            lo=[min(p[i] for p in corners) for i in range(3)]
            hi=[max(p[i] for p in corners) for i in range(3)]
            return [[round(v,5) for v in lo],[round(hi[i]-lo[i],5) for i in range(3)]]
        def collision(state,groups=None):
            return [{'id':ident+':'+str(i),'kind':'hospital-interior','hp':100,'solid':True,'constructionTile':True,'cabinTile':True,
                     'bounds':box(g['bounds']),'pieces':[{**p,'bounds':box(p['bounds'])} for p in g['pieces']]}
                    for i,g in enumerate(collision_source[state] if groups is None else groups)]
        door_names=[d['name'] for d in module.get('doors',[])]
        row={'id':ident,'asset':item['asset'],'hash':module['nativeHash'],'position':position,'yaw':q*math.pi/2,'doorNames':door_names}
        if item.get('terminal'):row['terminal']=True
        if door_names:
            triggers=[]
            for d in module['doors']:
                lo=[d['min'][i]-(.23 if i!=1 else .05) for i in range(3)]
                size=[d['max'][i]-d['min'][i]+(.46 if i!=1 else .10) for i in range(3)]
                triggers.append(box([lo,size]))
            row['door']={'open':False,'enabled':True,'triggers':triggers,'bounds':triggers[0]}
        parts,shapes=module_objects(module,row,box)
        if module.get('damage'):
            row['parts']=parts
            for part in parts:repair_metadata(part,station,profile,item['id'])
            # Use the same measured collision cells for structural damage as
            # for walking. Original floors, walls and stairs retain independent
            # persistent HP; empty space inside a compound tile stays empty.
            # The terminal stair keeps its build-verified landing geometry.
            groups=collision_source['closed'] if item.get('terminal') else module['damage']['static']
            static=collision('closed',groups)
            for i,part in enumerate(static):
                part.update(id=ident+':structure-'+str(i),stage=0,building='hospital',
                            hospitalDamage=True,hospitalStructure=True,hospitalModule=ident)
                if part['bounds'][1][1]<=.31:part['repairSurface']=True
            static=split_structure_cells(static)
            for part in static:
                repair_metadata(part,station,profile,item['id'])
            row['structureParts']=static
            states[ident]={'static':static,'objects':shapes}
        else:
            states[ident]={'closed':collision('closed'),'open':collision('open') if door_names else None}
        rows.append(row)
    return rows,states


def hospital_interior_architecture(station,profile):
    if not station or not profile:return []
    origin=station['origin']
    return [{**a,'id':'hospital-interior:'+a['id'],
             'bounds':[[round(v+origin[i],5) for i,v in enumerate(a['bounds'][0])],a['bounds'][1][:]]}
            for a in profile['layout']['architecture']]


def expand_hospital_plot(station,profile):
    if not profile:return
    b,s=station['bounds'];q,d=profile['layout']['bounds'];origin=station['origin']
    q=[q[i]+origin[i] for i in range(3)]
    lo=[min(b[i],q[i]-(.5 if i!=1 else 0)) for i in range(3)]
    hi=[max(b[i]+s[i],q[i]+d[i]+(.5 if i!=1 else 0)) for i in range(3)]
    station['bounds']=[lo,[hi[i]-lo[i] for i in range(3)]]


def choose_hospital(world):
    from free_world import block_bounds
    occupied = [p['bounds'] for p in world.solid_rows() if p.get('kind')!='street-furniture']
    occupied.extend(p['bounds'] for p in getattr(world,'street_furniture',{}).values())
    occupied.extend(block_bounds(b) for b in world.blocks.values())
    fire=getattr(world,'_reserved_fire_station',None)
    if fire:occupied.append(fire['bounds'])
    occupied.extend(site['bounds'] for site in world.terrain.doc.get('frontier',{}).get('sites',{}).values())
    service = world.traffic.service
    if service and service.station:
        occupied.append(service.station['bounds'])
        if service.station.get('taxiParking'):occupied.append(service.station['taxiParking']['bounds'])
    # Reserve an unused, level site near a road without replacing scenery.
    preferred=((-33.,-93.),(-9.,-93.),(15.,-93.),(-30.,18.),
               (27.,15.),(42.,18.),(18.,-30.),(-24.,84.),(-24.,108.))
    # Keep the old sites first, then test nearby alternatives without
    # overlapping roads, persistent builds, poles or the workshop.
    candidates=list(preferred)
    candidates.extend((x+dx,z+dz) for dx,dz in ((4,0),(-4,0),(0,4),(0,-4),(8,0),(-8,0),(0,8),(0,-8),(8,8),(-8,8),(8,-8),(-8,-8),(0,12),(0,-12)) for x,z in preferred)
    candidates.extend((float(x),float(z)) for z in (-104,-96,-52,-44,-36,-12,4,12,22,82,94,106,118) for x in (-48,-36,-24,-12,12,24,36,48))
    interior=getattr(world,'native_buildings',{}).get('hospitalInterior')
    if interior:
        extra=[(float(x),float(z)) for x in range(-120,110,6) for z in range(-120,121,6)]
        extra.sort(key=lambda p:min(math.dist(p,q) for q in preferred))
        candidates.extend(extra)
    for x,z in candidates:
        station = hospital_at(x,z,getattr(world,'native_buildings',{}).get('service'))
        expand_hospital_plot(station,interior)
        b,s = station['bounds']
        if any(b[i]<-149.5 or b[i]+s[i]>149.5 for i in (0,2)):continue
        if any(overlap_box(b,s,*box) for box in occupied):
            continue
        if any(world.terrain.height(xx,zz)>.08 or world.terrain.water(xx,zz)>0
               for xx in (b[0],x,b[0]+s[0]) for zz in (b[2],z,b[2]+s[2])):
            continue
        # The plot must not overlap pavement or its verge.
        road_hit = False
        for road in world.terrain.doc.get('roads',()):
            margin = road['width']/2+1.
            for a,c in zip(road['points'],road['points'][1:]):
                n=max(1,math.ceil(math.dist(a,c)))
                for i in range(n+1):
                    q=[a[k]+(c[k]-a[k])*i/n for k in range(2)]
                    if b[0]-margin<q[0]<b[0]+s[0]+margin and b[2]-margin<q[1]<b[2]+s[2]+margin:
                        road_hit=True
                        break
                if road_hit:break
            if road_hit:break
        if not road_hit:return station
    return None


class MedicalService:
    def __init__(self,world):
        self.world=world
        from free_traffic import service_vehicle_shape
        self.collision_shape=service_vehicle_shape(world,'ambulance');self.bodyState={}
        init_service_health(self)
        self.station=choose_hospital(world)
        self.interior_profile=getattr(world,'native_buildings',{}).get('hospitalInterior')
        from hospital_damage import split_shell_storeys,split_structure_cells,partition_facade
        split_shell_storeys(self.station,self.interior_profile)
        if self.station:
            self.station['parts']=split_structure_cells(self.station['parts'])
            partition_facade(self.station['parts'])
        self.interior,self.interior_states=hospital_module_layout(self.station,self.interior_profile)
        self.crossing=self.entrance_crossing()
        self.interior_architecture=split_structure_cells(hospital_interior_architecture(self.station,self.interior_profile))
        from hospital_damage import repair_metadata
        self.interior_static=[]
        for part in self.interior_architecture:
            if not part.get('solid'):continue
            part.update(kind='hospital-interior',hp=100,stage=0,building='hospital',hospitalDamage=True,
                        constructionTile=True,cabinTile=True,pieces=[{'bounds':part['bounds']}])
            if part['id'].startswith('hospital-interior:floor-'):part['repairSurface']=True
            repair_metadata(part,self.station,self.interior_profile)
            self.interior_static.append(part)
        self.interior_parts=self.interior_static+[p for row in self.interior
            for p in (*row.get('parts',()),*row.get('structureParts',()))]
        # Prepare before the simulation starts, never during the first footstep.
        if self.interior:self.prepare_walking_index()
        self.prepare_shot_occluders()
        if self.station:
            for part in self.station['parts']:
                if part.get('solid'):repair_metadata(part,self.station,self.interior_profile)
        if self.station and self.interior:
            self.station['interior']=self.interior
            self.station['interiorArchitecture']=self.interior_architecture
        self.position=self.station['home'][:] if self.station else [0.,0.,0.]
        self.yaw=0.;self.speed=0.;self.phase='idle';self.patient=None
        self.path=[];self.search=None;self.walk_search=None;self.walk_patient=None
        self.last=world.clock();self.retry=0.;self.until=0.;self.blocked_for=0.
        self.detours=0;self.backing=0.
        self.pickup_entry=None;self.transfer_search=None;self.transfer_path=None
        self.alternate_bay=False
        self.plan_at=0.;self.walk_at=0.;self.reason='idle';self.job=0
        self.load_from=None;self.load_to=None;self.load_yaw=0.;self.load_duration=None

    def interior_solids(self):
        solids=[p for p in self.interior_static if p.get('hp',100)>0]
        for row in self.interior:
            state=self.interior_states[row['id']]
            if 'static' in state:
                solids.extend(p for p in state['static'] if p.get('hp',100)>0)
                solids.extend(p for p in row['parts'] if p.get('hp',100)>0)
            else:
                solids.extend(state['open' if row.get('door',{}).get('open') else 'closed'])
        return solids

    def prepare_shot_occluders(self):
        # Build at map initialization, never on the first player-triggered
        # shot. Door open/closed state and HP stay live as part references.
        rows=[]
        for row in self.interior:
            state=self.interior_states[row['id']]
            if 'static' in state:
                rows.append((row,tuple(p for p in (*state['static'],*row['parts'])
                                            if not p.get('hospitalDamage')),None))
            else:rows.append((row,(),state))
        self._shot_occluder_rows=rows
        self._shot_occluder_architecture=tuple(p for p in self.interior_static
                                                if not p.get('hospitalDamage'))
        # Broad-phase must include the actual live door geometry, not only
        # the outer hospital station AABB. A modular room may extend beyond
        # the station envelope (also exercised by the door regression test).
        candidates=list(self._shot_occluder_architecture)
        for _,unindexed,state in rows:
            if state is None:candidates.extend(unindexed)
            else:
                candidates.extend(state['closed'])
                candidates.extend(state['open'])
        if candidates:
            lo=[min(part['bounds'][0][axis] for part in candidates) for axis in range(3)]
            hi=[max(part['bounds'][0][axis]+part['bounds'][1][axis] for part in candidates) for axis in range(3)]
            self._shot_occluder_bounds=(lo,[hi[axis]-lo[axis] for axis in range(3)])
        else:
            self._shot_occluder_bounds=None

    def shot_occluders(self):
        """Only native undamageable doors/surfaces obstruct this prepass.
        Destructible hospital surfaces are raycast by ServiceDamage's BVH.
        """
        if self.collapsed():return
        for p in self._shot_occluder_architecture:
            if p.get('hp',100)>0:yield p
        for row,unindexed,state in self._shot_occluder_rows:
            if state is None:
                for p in unindexed:
                    if p.get('hp',100)>0:yield p
            else:
                yield from state['open' if row.get('door',{}).get('open') else 'closed']

    def repair_route(self,part):
        from hospital_damage import measured_repair_route
        return measured_repair_route(part,self.station,self.interior_profile)

    def prepare_walking_index(self):
        # The authored trigger volumes are fixed. Index each door once per
        # cell, keeping module order and a live reference to its state.
        triggers={};supports={}
        def add(part,door=None,opened=None,alternate=None):
            # A moving part may occupy completely different cells after the
            # door opens. Register both footprints, then check its live shape.
            def keys(bounds):
                b,d=bounds
                for cx in range(math.floor((b[0]-.008)/2),math.floor((b[0]+d[0]+.008)/2)+1):
                    for cz in range(math.floor((b[2]-.008)/2),math.floor((b[2]+d[2]+.008)/2)+1):
                        yield cx,cz
            cells=keys(part['bounds'])
            if alternate is not None:
                cells=set(keys(alternate['closed']['bounds']))|set(keys(alternate['open']['bounds']))
            entry=(part,door,opened)
            for cell in cells:supports.setdefault(cell,[]).append(entry)
        for part in self.interior_static:add(part)
        for row in self.interior:
            door=row.get('door')
            if door:
                cells=set()
                for b,d in door.get('triggers',()):
                    for ix in range(math.floor((b[0]-1.1)/4),math.floor((b[0]+d[0]+1.1)/4)+1):
                        for iz in range(math.floor((b[2]-1.1)/4),math.floor((b[2]+d[2]+1.1)/4)+1):
                            cells.add((ix,iz))
                for cell in cells:triggers.setdefault(cell,[]).append(row)
            state=self.interior_states[row['id']]
            if 'static' in state:
                for part in state['static']:add(part)
                for part in row['parts']:add(part,alternate=state['objects'][part['id']])
            else:
                # Legacy banks have separate lists instead of moving pieces.
                for part in state['closed']:add(part,door,False)
                if door:
                    for part in state['open'] or ():add(part,door,True)
        for part in self.station['parts']:
            if part.get('nativeShell'):add(part)
        self._door_cells=triggers
        self._support_cells=supports
        self._walking_layout=(self.interior,self.interior_static,self.station['parts'],self.interior_states)

    def walking_index(self):
        # Loading a new layout replaces the source lists. Damage, repair and
        # door movement mutate records in place and never rebuild six floors.
        layout=getattr(self,'_walking_layout',None)
        if (not layout or self.interior is not layout[0] or self.interior_static is not layout[1]
                or self.station['parts'] is not layout[2] or self.interior_states is not layout[3]):
            self.prepare_walking_index()

    def interior_support(self,x,z,reference):
        from village_structure import construction_support
        if not self.interior or self.collapsed():return -math.inf
        b,d=self.station['bounds']
        if not b[0]<=x<=b[0]+d[0] or not b[2]<=z<=b[2]+d[2]:return -math.inf
        self.walking_index()
        height=-math.inf
        for part,door,opened in self._support_cells.get((math.floor(x/2),math.floor(z/2)),()):
            if door is not None and door['open']!=opened:continue
            if part.get('hp',100)<=0:continue
            height=max(height,construction_support(part,x,z,reference))
        return height

    def set_interior_door(self,item,opened):
        from village_structure import walker_overlap
        if self.collapsed():return False
        door=item['door']
        if opened==door['open']:return True
        state=self.interior_states[item['id']];key='open' if opened else 'closed'
        if 'objects' in state:
            # Check only the moving original leaves; a patient beside a bed
            # elsewhere in the room must not prevent a door from opening.
            candidate=[{**p,**state['objects'][p['id']][key]} for p in item['parts']
                       if p.get('doorLeaf') and p.get('hp',100)>0]
        else:candidate=state[key]
        for actor in [*self.world.players.values(),*self.world.village.npcs]:
            if actor.get('vehicle') or actor.get('hp',100)<=0:continue
            b,s=self.world.body_box(actor['position'])
            if any(walker_overlap(b,s,p) for p in candidate):return False
        if any(self.world.traffic.build_blocked(*piece['bounds']) for p in candidate
               for piece in p.get('pieces',[{'bounds':p['bounds']}])):return False
        door['open']=opened
        moved=[]
        if 'objects' in state:
            for part in item['parts']:
                shape=state['objects'][part['id']][key]
                if any(part.get(k)!=v for k,v in shape.items()):
                    part.update(shape);moved.append(part)
        # Older shape banks and changed layouts still need a full rebuild.
        damage=getattr(self.world,'service_damage',None)
        move=getattr(damage,'move_door_parts',None)
        if damage is not None and not (move and move(self,moved)):damage._hit_topology=None
        invalidate=getattr(self.world,'invalidate_station_snapshot',None)
        if invalidate:invalidate(self,[part['id'] for part in moved],item['id'])
        advance=getattr(self.world,'hospital_door_revision',None)
        if advance:advance()
        else:self.world.revision+=1
        return True

    def open_interior_near(self,p):
        from free_world import distance_to_box
        if not self.interior or self.collapsed():return
        self.walking_index()
        doors=self._door_cells.get((math.floor(p[0]/4),math.floor(p[2]/4)))
        if not doors:return
        eye=[p[0],p[1]+1.2,p[2]]
        for item in doors:
            door=item['door']
            if door['open'] or not any(abs(p[1]-b[0][1])<.85 and distance_to_box(eye,*b)<1.1 for b in door['triggers']):
                continue
            leaves=[part for part in item.get('parts',[]) if part.get('doorLeaf')]
            if not leaves or any(part['hp']>0 for part in leaves):
                self.set_interior_door(item,True)

    def install_interior_staff(self,now):
        if not self.interior:return
        origin=self.station['origin'];routes=self.interior_profile['layout']['routes']
        roles=[('Empfang','reception',14,False)]
        for level in range(len(self.interior_profile['layout']['levels'])):
            label='Erdgeschoss' if level==0 else 'Etage '+str(level)
            roles.extend([('Pflegekraft '+label,'ward-'+str(level),(5,4)[level%2],False),
                          ('Arzt '+label,'theatre-'+str(level),(13,18)[level%2],False),
                          ('Patient '+label,'ward-'+str(level),(2,3)[level%2],True)])
        for i,(name,key,model,visitor) in enumerate(roles):
            path=routes[key][-43:-26] if visitor else routes[key][-24:]
            path=[[round(v+origin[j],5) for j,v in enumerate(p)] for p in path]
            if len(path)<3:continue
            home=path[-1]
            if self.world.blocked(home) or any(math.dist(home,n['position'])<.8 for n in self.world.village.npcs if n['hp']>0):continue
            npc={'slot':-800-i,'nickname':name,'avatar':{'model':model,'height':1,'beard':0,'top':1 if visitor else 2,'topColor':2 if visitor else 0,'trousers':1,'trousersColor':3},
                 'hospitalRole':key,'hospitalRoute':path,'hospitalIndex':len(path)-2,'hospitalDirection':-1,'hospitalWait':now+2.,
                 'position':home[:],'home':home[:],'yaw':0.,'stance':'walk','weapon':None,'hp':100,'life':1,'score':0,
                 'target':None,'velocity':[0.,0.,0.],'moving':False,'trail':[],'route':0,'patrol_turn_until':0.,
                 'next_action':now,'respawn':0.,'dead_at':None,'shot_seq':0,'shot':None,'hit_seq':0,'hit_zone':None,'hit_at':None,'injured_legs':[],'stagger_until':0.,
                 'visit_building':None,'visit_elapsed':0.,'visit_after':math.inf,'visit_index':-1,'visit_wait':0.,'activity':None}
            self.world.village.npcs.append(npc)

    def staff_step(self,npc,now,dt,players):
        if not npc.get('hospitalRole'):return False
        npc.update(target=None,weapon=None,stance='walk',velocity=[0.,0.,0.],moving=False,activity=None)
        if now<npc.get('hospitalWait',0.) or now<npc.get('stagger_until',0.):return True
        p=npc['position']
        if not any(math.dist(p,r['position'])<45. for r in players.values()):return True
        route=npc['hospitalRoute'];i=npc['hospitalIndex'];goal=route[i]
        if math.dist(p,goal)<.075:
            direction=npc['hospitalDirection']
            if i+direction<0 or i+direction>=len(route):
                direction=-direction;npc['hospitalDirection']=direction;npc['hospitalWait']=now+2.+abs(npc['slot'])%3
            npc['hospitalIndex']=i+direction
            return True
        self.open_interior_near(p)
        from village_maintenance import pedestrian_step
        pedestrian_step(self.world,npc,goal,dt,now,1.05,avoid_npcs=True)
        return True

    def interior_scene_key(self):
        return tuple((r['id'],bool(r.get('door',{}).get('open'))) for r in self.interior)

    def toggle_interior_door(self,player,key,now):
        from free_world import need, distance_to_box
        from village_structure import walker_overlap
        need(not self.collapsed(),'Krankenhaus eingestürzt',409)
        item=next((r for r in self.interior if r['id']==key and r.get('door')),None)
        need(item is not None,'Krankenhaustuer nicht vorhanden',404)
        leaves=[part for part in item.get('parts',[]) if part.get('doorLeaf')]
        need(not leaves or any(part['hp']>0 for part in leaves),'Krankenhaustuer muss repariert werden',409)
        need(not player.get('vehicle') and not player.get('seat') and player.get('hp',100)>0,'Tuer nicht erreichbar',409)
        need(now-player['edit_at']>=.12,'Bitte kurz warten',429)
        door=item['door'];eye=[player['position'][0],player['position'][1]+1.4,player['position'][2]]
        need(any(distance_to_box(eye,*b)<=3.2 and abs(player['position'][1]-b[0][1])<=.85 for b in door['triggers']),'Tuer ausser Reichweite')
        opened=not door['open']
        need(self.set_interior_door(item,opened),'Tuerdurchgang blockiert',409)
        player['edit_at']=now
        return 'Tuer geoeffnet' if opened else 'Tuer geschlossen'

    def collapsed(self):
        return 'hospital' in getattr(getattr(self,'world',None),'building_ruins',())

    def scene_solids(self,scheduled):
        # The transport keeps stable slots even in ruins. inactiveServices
        # masks them in the browser, while live server queries use solids().
        if scheduled and not self.collapsed():return list(self.world.hospital_collision_index())
        return self.solids(include_ruins=True)

    def solids(self,*,include_ruins=False):
        if not include_ruins and self.collapsed():return []
        return [p for p in self.station['parts'] if p['solid'] and p.get('hp',100)>0]+self.interior_solids() if self.station else []

    def bounds(self,p=None,yaw=None):
        p=self.position if p is None else p
        yaw=self.yaw if yaw is None else yaw
        from free_traffic import car_bounds
        return car_bounds(p,yaw,self.collision_shape)

    def blocks(self,b,s):
        from free_traffic import intersects
        return bool(self.station and not getattr(self,'manualCar',None) and intersects(self.position,self.yaw,(b,s),self.collision_shape))

    def reserved(self,b,s):
        return bool(self.station and overlap_box(b,s,*self.station['bounds']))

    def entry_reason(self):
        """One decision for the interaction prompt and the authoritative request."""
        if getattr(self,'manualCar',None):return 'Krankenwagen bereits besetzt'
        if self.hp<=0:return 'Krankenwagen zuerst reparieren'
        if self.phase=='loading':return 'Patient wird eingeladen'
        if self.phase=='treating':return 'Patient wird an die Klinik übergeben'
        if abs(self.speed)>=.5 or self.bodyState.get('airborne'):return 'Warte, bis der Krankenwagen steht'
        if self.phase not in ('idle','pickup','transport'):return 'Krankenwagen im Einsatz'
        return ''

    def pause_dispatch(self):
        # Called only after reach, line of access and ownership checks. A
        # casualty still on scene stays in the queue. An onboard patient
        # stays with this vehicle, including across a driver's disconnect.
        if self.phase=='pickup':
            self.patient=None;self.phase='idle'
        self.search=None;self.path=[];self.blocked_for=0.
        self.pickup_entry=None;self.transfer_path=None;self.transfer_search=None
        self.detours=0;self.backing=0.;self.retry=0.

    def snapshot(self,signal_time=None):
        from free_traffic import vehicle_signals
        from vehicle_dynamics import snapshot_body
        from vehicle_handling import tire_snapshot
        if not self.station:return None
        if signal_time is None:signal_time=self.world.clock()
        rescue=self.rescue_pose(self.world.clock())
        unavailable=self.entry_reason()
        return {'id':'ambulance',**service_health(self,self.world.clock()),'position':self.position[:],'yaw':self.yaw,
                'canEnter':not unavailable,'entryReason':unavailable,
                **vehicle_signals(getattr(self,'manualCar',None),'ambulance',signal_time),
                'speed':self.speed,**({k:self.manualCar.get(k,0) for k in ('rpm','gear','steer','brake','pitch','roll','slip','engineLoad','shiftSeq','shiftLeft')} if getattr(self,'manualCar',None) else {}),
                'driverSlot':self.manualCar.get('seatSlot') if getattr(self,'manualCar',None) else None,
                'avatar':self.world.players.get(self.manualCar.get('owner'),{}).get('avatar') if getattr(self,'manualCar',None) else None,
                'kind':'ambulance','assetModel':'ambulance',
                'phase':'manual' if getattr(self,'manualCar',None) else self.phase,'reason':self.reason,
                'target':self.patient['slot'] if self.patient else None,'job':self.job,
                'queued':sum(n.get('medicalState') in ('waiting','loading') for n in self.world.village.npcs),
                **self.collision_shape,**snapshot_body(getattr(self,'manualCar',None) or self.bodyState),**tire_snapshot(getattr(self,'manualCar',None) or {}),
                'stretcher':rescue['stretcher'] if rescue else self.carry_pose(self.patient,self.world.clock()),
                'stretcherYaw':rescue['yaw'] if rescue else self.load_yaw,'rescue':rescue}

    def carry_pose(self,npc,now):
        if self.phase!='loading' or npc is None or self.patient is not npc or self.load_from is None:return None
        rescue=self.rescue_pose(now)
        if rescue is not None:return rescue['patient']
        if self.hp<=0 and self.destroyed_at is not None:now=min(now,self.destroyed_at)
        progress=max(0.,min(1.,1.-(self.until-now)/LOAD_TIME))
        t=progress*progress*(3.-2.*progress)
        q=[a+(b-a)*t for a,b in zip(self.load_from,self.load_to)]
        q[1]=max(q[1],self.world.terrain.height(q[0],q[2])+.5*min(1.,progress*5.))
        return q

    def rescue_pose(self,now):
        """One shared timeline, including a stationary casualty before pickup.

        Crew members are cosmetic service actors, not independent pathfinding
        NPCs. Both grips follow the same stretcher position on every client.
        """
        if self.phase!='loading' or self.patient is None or self.load_duration is None or self.load_from is None:return None
        if self.hp<=0 and self.destroyed_at is not None:now=min(now,self.destroyed_at)
        walk=(self.load_duration-3.0)/2.
        age=max(0.,min(self.load_duration,self.load_duration-(self.until-now)))
        start,dest=self.load_to,self.load_from
        def blend(a,b,t):
            t=max(0.,min(1.,t))
            return [x+(y-x)*t for x,y in zip(a,b)]
        def transfer(t):
            if not self.transfer_path:return blend(start,dest,t),self.load_yaw
            # One measured route for crew, stretcher and patient on both legs.
            remaining=max(0.,min(1.,t))*self.transfer_length
            a=start
            for b in self.transfer_path:
                length=math.dist(a,b)
                if length>1.e-6 and remaining<=length+1.e-6:
                    return blend(a,b,remaining/length),yaw_to(a,b)
                remaining-=length;a=b
            return dest[:],self.load_yaw
        yaw=self.load_yaw
        # Rear-door area -> patient -> kneel/lift -> carry back -> load.
        # The stretcher's feet are .65 m below its patient anchor. Keep them
        # above the terrain and carry the real grips near the bearers' hips.
        carry_height,rest_height=1.05,.65
        if age<.5:
            stage='exit';q=start[:];height=carry_height;moving=False
        elif age<.5+walk:
            stage='approach';q,yaw=transfer((age-.5)/walk);height=carry_height;moving=True
        elif age<2.+walk:
            stage='lift';q,yaw=transfer(1.);u=(age-.5-walk)/1.5
            height=carry_height-(carry_height-rest_height)*max(0.,1.-abs(2*u-1.));moving=False
        elif age<2.+2*walk:
            stage='carry';q,yaw=transfer(1.-(age-2.-walk)/walk);height=carry_height;moving=True
        else:
            stage='load';u=max(0.,min(1.,age-(2.+2*walk)))
            q=blend(start,[start[0]-math.sin(self.yaw)*1.15,start[1],start[2]-math.cos(self.yaw)*1.15],u)
            height=carry_height+.18*u;moving=False
        ground=self.world.terrain.height(q[0],q[2])
        q[1]=max(ground,q[1] if self.transfer_path or stage=='lift' else ground)+height
        # The existing stretcher mesh is centered .65 m behind the
        # lying avatar's origin. Two crew stand beyond its opposite ends.
        dx,dz=math.sin(yaw),math.cos(yaw)
        crew=[]
        for i,k in enumerate((-.54,1.84)):
            x,z=q[0]+dx*k,q[2]+dz*k
            y=self.world.terrain.height(x,z)
            crew.append({'id':i,'position':[x,y,z],'yaw':yaw+(math.pi if i==0 else 0.),
                         'moving':moving,'bend':max(0.,(carry_height-height)/(carry_height-rest_height)) if stage=='lift' else 0.})
        patient=None
        if stage in ('carry','load'):patient=q[:]
        elif stage=='lift' and age>=1.25+walk:patient=q[:]
        return {'stage':stage,'stretcher':q,'yaw':yaw,'crew':crew,'patient':patient}

    def begin_load(self,now,parts):
        npc=self.patient
        car=self.world.traffic.cars.get(npc.get('medicalInCar'))
        if car and car.get('medicalSlot')==npc['slot']:
            self.detach_driver(car);car['driverDefeatedAt']=None
        dest=self.patient_position(npc)
        # Keep the rear doors toward the pickup, using the same collision envelope.
        yaw=yaw_to(self.pickup_entry or dest,self.position)
        if not self.clear(self.position,yaw,parts) or not self.pickup_clear(self.position,dest,parts):
            return False
        self.yaw=yaw;self.load_from=dest[:]
        self.load_to=[self.position[0]+math.sin(yaw)*2.9,self.position[1],
                      self.position[2]+math.cos(yaw)*2.9]
        self.load_yaw=yaw_to(self.load_to,self.pickup_entry or dest)
        distance=math.hypot(self.load_from[0]-self.load_to[0],self.load_from[2]-self.load_to[2])
        if self.transfer_path:
            self.transfer_length=distance=(math.dist(self.load_to,self.pickup_entry)+
                sum(math.dist(a,b) for a,b in zip(self.transfer_path,self.transfer_path[1:])))
        self.load_duration=3.+2.*max(.8,distance/1.35)
        npc['medicalState']='loading';self.phase='loading';self.until=now+self.load_duration
        self.reason='loading'
        return True

    def enqueue(self,npc,now):
        if not self.station:return
        npc.pop('hospitalEvacuation',None)
        onsite=self.inside_hospital(npc['position'])
        npc.update(medicalState='onsite' if onsite else 'waiting',medicalRetry=now+PICKUP_DELAY+(TREAT_TIME if onsite else 0.),
                   medicalPath=None,medicalBlocked=0.)
        # Cancel any old walking search when the same identity is defeated again.
        if self.walk_patient is npc:self.walk_patient=None;self.walk_search=None

    def inside_hospital(self,p):
        if not self.station or not self.interior or self.collapsed():return False
        shell=self.station['modelFit']['hospital'].get('shell')
        if not shell:return False
        b,s=shell['interiorBounds'];origin=self.station['origin']
        return all(origin[i]+b[i]-.05<=p[i]<=origin[i]+b[i]+s[i]+.05 for i in range(3))

    def restore_patient(self,npc,q,now,path=None):
        npc.update(hp=100,life=npc['life']+1,position=q,dead_at=None,respawn=0.,
                   target=None,weapon=None,shot=None,velocity=[0.,0.,0.],moving=False,
                   trail=[],hit_seq=0,hit_zone=None,hit_at=None,wounds=[],injured_legs=[],stagger_until=0.,
                   visit_elapsed=0.,visit_index=-1,visit_wait=0.,activity=None,
                   vehicleDownAt=None,vehicleDownUntil=0.,patrol_turn_until=0.,
                   medicalState='returning',medicalPath=path[:] if path else None,
                   medicalWingExit=bool(path),medicalRetry=now,medicalBlocked=0.,
                   navSafe=q[:],navBlocked=0.,navFailures=0.)
        npc.pop('medicalInCar',None);npc.pop('navPlan',None);npc.pop('navRetry',None)

    def treat_onsite(self,now):
        # An ambulance cannot collect a casualty upstairs in its own hospital.
        # The same identity is treated on that floor, using the verified routes
        # and live collision/occupancy checks before it can stand up again.
        if closed_for_fire(self.world,'hospital'):return
        ready=None
        for npc in self.world.village.npcs:
            state=npc.get('medicalState')
            if state not in ('onsite','treating') or npc is self.patient or now<npc.get('medicalRetry',0.):continue
            npc['medicalRetry']=now+.5
            if ready is None:ready=station_ready(self.station,'hospital')
            if not ready:continue
            if state=='treating':
                # Already handed over. Retry the normal ward/exit checks
                # independently of the van, even while a player drives it.
                self.discharge(npc,now)
                continue
            p=npc['position'];role=npc.get('hospitalRole');candidates=[];patrol=None
            if role:
                patrol=npc['hospitalRoute']
                candidates=[(math.dist(p,q),q,i,patrol) for i,q in enumerate(patrol) if abs(q[1]-p[1])<=.301]
                # Returning staff can be defeated between storeys, far from
                # their short home-floor patrol. Recover on the same supported
                # stair route and finish walking home, without changing floors
                # during treatment or invoking the terrain-only planner.
                route=(self.interior_profile or {}).get('layout',{}).get('routes',{}).get(role,[])
                origin=self.station['origin']
                path=[[round(v+origin[i],5) for i,v in enumerate(q)] for q in route]
                candidates.extend((math.dist(p,q),q,i,path) for i,q in enumerate(path) if abs(q[1]-p[1])<=.301)
            else:
                origin=self.station['origin']
                for route in self.interior_profile['layout']['routes'].values():
                    path=[[round(v+origin[i],5) for i,v in enumerate(q)] for q in route]
                    candidates.extend((math.dist(p,q),q,i,path) for i,q in enumerate(path) if abs(q[1]-p[1])<=.301)
            for _,point,index,path in sorted(candidates,key=lambda row:row[0]):
                q=point[:];q[1]=self.world.village.walk_height(q[0],q[2],q[1])
                if abs(q[1]-point[1])>.025 or self.world.blocked(q):continue
                if any(actor is not npc and actor.get('hp',100)>0 and not actor.get('vehicle') and
                       abs(q[1]-actor['position'][1])<1.1 and math.hypot(q[0]-actor['position'][0],q[2]-actor['position'][2])<.8
                       for actor in [*self.world.players.values(),*self.world.village.npcs]):continue
                if role and path is patrol:
                    self.restore_patient(npc,q,now)
                    npc.update(medicalState=None,medicalPath=None,medicalWingExit=False,
                               hospitalIndex=index,hospitalDirection=-1 if index==len(path)-1 else 1,hospitalWait=now+2.)
                elif role:
                    home_index=min(range(len(path)),key=lambda i:math.dist(path[i],npc['home']))
                    remaining=path[index:home_index+1] if index<=home_index else path[home_index:index+1][::-1]
                    self.restore_patient(npc,q,now,remaining)
                    npc.update(medicalWingExit=False,hospitalIndex=len(patrol)-1,hospitalDirection=-1,hospitalWait=now+2.)
                else:
                    self.restore_patient(npc,q,now,self.entrance_path(path[:index+1][::-1],True))
                break

    def queue_driver(self,car,now):
        if not self.station or car.get('serviceAvatar'):return
        npc=self.world.village.add_driver(car,car['position'],car['yaw'],now)
        if npc['hp']<=0:return
        self.world.village.damage_npc(npc,None,100,now,'torso')
        npc['medicalInCar']=car['id'];car['medicalSlot']=npc['slot']

    def detach_driver(self,car):
        slot=car.pop('medicalSlot',None)
        if slot is None:return
        npc=next((n for n in self.world.village.npcs if n['slot']==slot and n.get('medicalInCar')==car['id']),None)
        if npc is None:return
        npc.pop('medicalInCar',None)
        p=self.world.traffic.safe_exit(self.world,car)
        npc['position']=(p or car['position'])[:]

    def patient_position(self,npc):
        car=self.world.traffic.cars.get(npc.get('medicalInCar'))
        if car and car.get('medicalSlot')==npc['slot']:return car['position']
        return npc['position']

    def obstacles(self):
        from free_traffic import car_bounds
        # Reuse the already revision-cached static broad phase shared with
        # walking and traffic. Reconstructing six floors of measured boxes
        # for every ambulance/navigation step can stall the 20 Hz server tick.
        parts=self.world.collision_solids()
        # A rolling queue can still close the entire lane. Include its live
        # hulls on the local leg, without freezing distant moving traffic
        # into obstacles for the duration of a cross-town trip.
        parked=[{'bounds':car_bounds(c['position'],c['yaw'],c)}
                for c in self.world.traffic.cars.values()
                if not c.get('towed') and (abs(c['speed'])<.2 or math.dist(self.position,c['position'])<18.)]
        tow=self.world.traffic.service
        if tow and tow.station:parked.append({'bounds':tow.bounds()})
        return parts,parked

    def clear(self,p,yaw,parts,walkers=True,body=None):
        from free_traffic import vehicle_solid_intersects,car_intersects,service_contact,intersects,car_bounds,nearby_collision_volume
        shape={**self.collision_shape,**(self.bodyState if body is None else body)}
        b,s=car_bounds(p,yaw,shape)
        world=self.world
        if abs(p[0])>146. or not -146.<=p[2]<=getattr(world.terrain,'doc',{}).get('south',150.)-4.:return False
        if world.terrain.water(p[0],p[2])>max(0.,p[1]+.05):return False
        if any(vehicle_solid_intersects(p,yaw,o,shape) for o in nearby_collision_volume(parts,b,s,.001)):return False
        if any(not c.get('towed') and car_intersects(p,yaw,c['position'],c['yaw'],shape,c)
               for c in world.traffic.cars.values()):return False
        if service_contact(shape,p,yaw,world.traffic.service):return False
        return not walkers or not any(r.get('hp',100)>0 and not r.get('vehicle') and not r.get('medicalInCar') and intersects(p,yaw,world.body_box(r['position']),self.collision_shape)
                       for r in [*world.players.values(),*world.village.npcs])

    def open_patient_door(self,npc,now):
        world=self.world;p=self.patient_position(npc)
        for building in world.village.structure.rows.values():
            b,s=building['bounds']
            if b[0]<=p[0]<=b[0]+s[0] and b[2]<=p[2]<=b[2]+s[2]:
                revision=world.village.door_revision
                world.village.set_door(building,True,now,world.players,world.solid_rows,world.body_box)
                if world.village.door_revision!=revision:world.revision+=1
                return building

    def pickup_clear(self,p,dest,parts):
        # Revalidate the actual transfer after driving, and before departure.
        if self.pickup_entry:
            if not self.transfer_path or math.dist(self.transfer_path[-1],dest)>.15:return False
            if any(self.world.blocked(q) for q in self.transfer_path):return False
            dest=self.pickup_entry
        if not 3.5<=math.hypot(p[0]-dest[0],p[2]-dest[2])<=12.:return False
        grid=RecoveryGrid(self.world,parts,width=.55,length=.55,height=1.6)
        return grid.segment(p,dest)

    @staticmethod
    def side_exits(p):
        return [[p[0]+a,0.,p[2]+b] for a,b in ((1,0),(-1,0),(0,1),(0,-1),(2,0),(-2,0))]

    def plan(self,now,*,detour=False,alternate=False):
        if not detour:self.detours=0;self.backing=0.
        self.search=None;self.path=[];self.speed=0.;self.blocked_for=0.
        self.pickup_entry=None;self.transfer_path=None;self.transfer_search=None
        if self.phase=='pickup':building=self.open_patient_door(self.patient,now)
        parts,parked=self.obstacles()
        shape=getattr(self,'collision_shape',{})
        grid=RecoveryGrid(self.world,parts,shape.get('width',WIDTH),shape.get('length',LENGTH),
                          shape.get('height',HEIGHT),extra=parked)
        if self.phase=='pickup':
            dest=self.patient_position(self.patient)
            foot=RecoveryGrid(self.world,parts,.55,.55,1.6)
            def pickup_goals(target):
                for n in grid.nodes(target,4):
                    p=grid.point(n);distance=math.hypot(p[0]-target[0],p[2]-target[2])
                    if not 3.5<=distance<=12.:continue
                    if grid.clear(p,yaw_to(p,target)) and foot.segment(p,target):yield n
            goals=list(pickup_goals(dest))
            if not goals and building and building.get('hp') and building['id'] not in getattr(self.world,'house_fires',()):
                # Shelves, counters and partitions often rule out a straight
                # stretcher run. Park outside the door and independently plan
                # the indoor approach with the same bounded solver as NPCs.
                from village_maintenance import navigation_route
                d=building['door'];x=d['front']+d['side']*1.1;z=d['z']
                self.pickup_entry=[x,self.world.village.walk_height(x,z,d['floor']),z]
                goals=list(pickup_goals(self.pickup_entry))
                if goals:
                    self.transfer_search=navigation_route(self.world,self.pickup_entry,destination=dest[:],
                                                         exact=True,precision=.25,allow_doors=False)
        else:
            dest=self.station['home']
            goals=[n for n in grid.nodes(dest,1) if math.dist(grid.point(n),dest)<=3.1]
            # One diagonally parked car can occupy all five normal grid
            # points. Try nearby unloading positions with a clear footway to
            # the clinic rather than indefinitely retrying the same bay.
            self.alternate_bay=alternate or not goals
            if self.alternate_bay:
                entrance=self.station.get('exit')
                if self.crossing:
                    # The verified native entrance crosses a raised slab.
                    # The terrain-only grid joins it on the outside edge.
                    x,_,_,z=self.crossing
                    entrance=[x,self.world.terrain.height(x,z),z]
                foot=RecoveryGrid(self.world,parts,.55,.55,1.6,extra=parked)
                nearby=grid.nodes(dest,3)
                goals=[n for n in nearby if 3.1<math.dist(grid.point(n),dest)<=8.5
                       and (not entrance or foot.segment(grid.point(n),entrance))]
                if not goals and entrance and not self.interior:
                    # The small clinic can discharge beside its normal exit.
                    # Check those points and the outer edge of the same
                    # three-cell grid. Never bypass a measured ward route.
                    bays=[n for n in nearby if 3.1<math.dist(grid.point(n),dest)<=9.5]
                    for q in [entrance[:]]+self.side_exits(entrance):
                        q[1]=self.world.village.walk_height(q[0],q[2])
                        if not foot.clear(q,0.) or self.world.blocked(q):continue
                        goals=[n for n in bays if foot.segment(grid.point(n),q)]
                        if goals:break
        self.search=grid.plan(self.position,goals)
        self.reason='planning';self.plan_at=now

    def fail(self,now):
        self.search=None;self.path=[];self.speed=0.;self.blocked_for=0.
        self.detours=0;self.backing=0.
        if self.phase=='pickup':
            self.pickup_entry=None;self.transfer_path=None;self.transfer_search=None
            self.patient.update(medicalState='waiting',medicalRetry=now+12.)
            self.patient=None;self.phase='idle';self.reason='pickup-blocked'
            self.load_from=None;self.load_to=None;self.load_duration=None
        else:
            self.retry=now+2.;self.reason='return-route-blocked'

    def reroute(self,now,*,pinned=False):
        # A temporary queue should not cancel the assignment or cost the
        # patient a fresh dispatch. Bound retries when there really is no way.
        if self.detours>=3:
            self.fail(now);return
        self.detours+=1;self.detour_start=self.position[:]
        self.path=[];self.speed=0.;self.blocked_for=0.
        self.retry=now+.15*self.detours;self.reason='traffic-blocked'
        if pinned and self.detours<=2:self.backing=2.5

    def back_out(self,dt,parts):
        # A car can cut in closer than our braking margin. Only reverse
        # when no grid edge connects to the current pose. Never push a
        # person out of the way, and re-check the space behind every tick.
        from vehicle_dynamics import suspension_step
        pace=2.*self.world.traffic.travel_pace
        remaining=min(self.backing,dt*pace)
        while remaining>.001:
            p=self.position;step=min(.28,remaining)
            x=p[0]+math.sin(self.yaw)*step;z=p[2]+math.cos(self.yaw)*step
            c={**self.collision_shape,**self.bodyState,'position':p,'yaw':self.yaw}
            q,body=suspension_step(c,self.world.terrain,p,x,z,self.yaw,step/pace)
            if abs(q[1]-p[1])>.4 or not self.clear(q,self.yaw,parts,body=body):
                self.backing=0.;self.speed=0.;return
            self.position=q;self.bodyState=body;self.speed=-pace
            remaining-=step;self.backing-=step

    def approach_speed(self,dt):
        """Brake for the next bend, pickup or obstruction along the actual path."""
        from free_traffic import car_intersects,service_contact
        traffic=self.world.traffic
        p=self.position;angle=self.yaw;distance=0.;limit=13.5
        nearby=list(traffic.nearby_cars(p,15.))
        tow=traffic.service
        if tow and (not tow.station or math.dist(tow.position,p)>20.):tow=None
        for goal in self.path[:6]:
            length=math.hypot(goal[0]-p[0],goal[2]-p[2])
            if length<1.e-6:continue
            yaw=yaw_to(p,goal)
            turn=abs(math.remainder(yaw-angle,math.tau))
            if turn>.35:
                corner=5.5 if turn<1.2 else 3.
                limit=min(limit,math.sqrt(corner**2+16.*distance))
            # Keep enough room to steer away, before a bumper-to-bumper
            # stop leaves the recovery grid no safe first edge. These are
            # forecasts only; move() still sweeps every actual step.
            if nearby or tow:
                count=math.ceil(length/1.5)
                for i in range(1,count+1):
                    q=[a+(b-a)*i/count for a,b in zip(p,goal)]
                    blocker=next((c for c in nearby if car_intersects(
                        q,yaw,c['position'],c['yaw'],self.collision_shape,c)),None)
                    if blocker or service_contact(self.collision_shape,q,yaw,tow):
                        gap=distance+length*i/count-3.5
                        # A crawling queue need not come to a complete stop
                        # before it qualifies for a change of lane.
                        if gap<4. and (not blocker or abs(blocker['speed'])<5.):
                            self.queue_ahead=True
                        if gap<=0.:return 0.
                        limit=min(limit,math.sqrt(16.*gap))
                        break
            distance+=length;p=goal;angle=yaw
            if distance>11.:break
        else:
            limit=min(limit,math.sqrt(16.*distance))
        pace=min(limit*traffic.travel_pace,max(0.,self.speed)+8.*dt)
        car={**self.collision_shape,'position':self.position,'yaw':self.yaw,'speed':self.speed}
        return traffic.pedestrian_caution(self.world,car,pace)

    def move(self,dt,parts):
        from vehicle_dynamics import body_angles,suspension_step
        self.queue_ahead=False
        # A pickup node can be exactly twelve metres away from the patient.
        # Stopping even a centimetre short would invalidate that transfer.
        while self.path and math.hypot(self.path[0][0]-self.position[0],self.path[0][2]-self.position[2])<1.e-6:
            self.path.pop(0)
        if not self.path:return True
        pace=self.approach_speed(dt)
        if not pace:self.speed=0.;return False
        remaining=dt*pace;self.speed=0.
        while self.path and remaining>1.e-6:
            p=self.position;goal=self.path[0]
            dist=math.hypot(goal[0]-p[0],goal[2]-p[2])
            if dist<1.e-6:self.path.pop(0);continue
            yaw=yaw_to(p,goal);amount=min(.28,dist,remaining)
            q=goal if amount==dist else [p[k]+(goal[k]-p[k])*amount/dist for k in range(3)]
            c={**self.collision_shape,**self.bodyState,'position':p,'yaw':self.yaw}
            if abs(math.remainder(yaw-self.yaw,math.tau))>.3:
                # Grid headings change at a corner. Reorient the wheel plane
                # to the slope so the old camber cannot launch the ambulance.
                c['pitch'],c['roll']=body_angles(self.world.terrain,p,yaw,c)
                c.update(yaw=yaw,pitchRate=0.,rollRate=0.)
            q,body=suspension_step(c,self.world.terrain,p,q[0],q[2],yaw,amount/pace)
            if not self.clear(q,yaw,parts,walkers=False,body=body):self.speed=0.;return False
            self.bodyState=body;c.update(body)
            self.speed=self.world.traffic.pedestrian_contact(self.world,c,p,q,yaw,pace,parts,self.world.clock())
            self.position=q;self.yaw=yaw;remaining-=amount
        return True

    def discharge(self,npc,now):
        p=self.station['exit'][:]
        world=self.world
        wing_path=[]
        if self.interior:
            # Release the recovered patient from a real ground-floor ward
            # and follow the verified reverse route through the entrance.
            origin=self.station['origin']
            path=[[round(v+origin[i],5) for i,v in enumerate(q)] for q in self.interior_profile['layout']['routes']['ward-0']]
            for item in self.interior:
                if item['id'] in ('hospital-module:entry','hospital-module:ward-0') and item.get('door'):
                    if not self.set_interior_door(item,True):return False
            for index in range(len(path)-1,max(0,len(path)-24),-1):
                q=path[index]
                if not world.blocked(q) and not any(r.get('hp',100)>0 and math.dist(q,r['position'])<.8 for r in [*world.players.values(),*world.village.npcs]):
                    p=q;wing_path=path[:index+1][::-1];break
            if not wing_path:return False
        candidates=[p] if wing_path else [p]+self.side_exits(p)
        for q in candidates:
            q[1]=world.village.walk_height(q[0],q[2],q[1] if wing_path else None)
            if world.blocked(q) or any(r.get('hp',100)>0 and not r.get('vehicle') and abs(q[1]-r['position'][1])<1.1 and math.hypot(q[0]-r['position'][0],q[2]-r['position'][2])<.8 for r in [*world.players.values(),*world.village.npcs]):
                continue
            self.restore_patient(npc,q,now,self.entrance_path(wing_path,True))
            # A patrol partner returns to the last safe door position, where
            # their own car can collect them. Only former drivers roam town.
            if npc.get('driverCar') and not npc.get('patrolUnit'):npc['home']=[-60.43,.075,-8.]
            return True
        return False

    def entrance_crossing(self):
        # The authored indoor paths end just beyond the hinged leaves,
        # still on the raised forecourt. The outdoor grid samples terrain
        # only and cannot connect through that slab. Join it beyond the
        # measured paving, on the same centreline as the entrance.
        if not self.interior or not self.station.get('drivePaving'):return None
        routes=self.interior_profile['layout']['routes']
        if not routes.get('ward-0'):return None
        start=routes['ward-0'][0];origin=self.station['origin']
        x,y,z=[a+b for a,b in zip(start,origin)]
        end=max((b+d for a,b,w,d in self.station['drivePaving'] if a<=x<=a+w),default=z)
        if end<=z:return None
        return x,y,z,end+.75

    def entrance_path(self,path,outbound):
        if not self.crossing or not path:return path
        x,y,z,end=self.crossing
        lane=x+(-.30 if outbound else .30)
        # Keep the two flows apart through the double doors. Preserve the
        # waypoints on the other side of the lobby, stairs and other rooms.
        points=path[::-1] if outbound else path
        for i,p in enumerate(points):
            if p[2]<z-4.1 or abs(p[0]-x)>.7 or abs(p[1]-y)>.3:break
            points[i]=[lane,p[1],p[2]]
        if outbound:return points[::-1]+[[lane,self.world.terrain.height(lane,end),end]]
        return points

    def ward_path(self,npc):
        route=self.interior_profile['layout']['routes'][npc['hospitalRole']]
        origin=self.station['origin']
        path=[[round(v+origin[i],5) for i,v in enumerate(p)] for p in route]
        return self.entrance_path(path,False)

    def evacuate_ruins(self,now):
        # A saved ruin can load after the clinic roster has been created.
        # Remove stale stair routes and upper-floor support in that case too.
        b,s=self.world.fire_sites['hospital']['plot']
        self.walk_search=None;self.walk_patient=None
        for npc in self.world.village.npcs:
            p=npc['position']
            if (npc.get('medicalInCar') or npc.get('vehicle') or
                    not all(b[i]<=p[i]<=b[i]+s[i] for i in (0,2))):continue
            x,_,z=p
            q=[x,self.world.village.walk_height(x,z,p[1]),z]
            npc.pop('navPlan',None)
            npc.update(position=q,navSafe=q[:],trail=[],velocity=[0.,0.,0.],moving=False,
                       motionReset=npc.get('motionReset',0)+1,navAuditAt=now)
            npc.pop('hospitalEvacuation',None)
            if npc.get('medicalState')=='returning':
                npc.update(medicalPath=None,medicalRetry=now,medicalWingExit=False)

    def evacuation_route(self,npc):
        # Walk the measured ward/stair route backwards. A floor-agnostic
        # outdoor search from an upper storey could cut through a ceiling.
        p=npc['position']
        path=[]
        if self.inside_hospital(p):
            route=self.ward_path(npc)
            index=min(range(len(route)),key=lambda i:math.dist(p,route[i]))
            path=self.entrance_path(route[:index+1][::-1],True)
        # Keep the entrance, ambulance lane and rebuild area clear.
        b,s=self.world.fire_sites['hospital']['plot']
        slot=abs(npc['slot'])
        x=self.station['exit'][0]+(-1 if slot%2 else 1)*(3.+slot//2%10)
        z=b[2]+s[2]+2.
        path.append([x,self.world.terrain.height(x,z),z])
        return path

    def entrance_busy(self,npc,p,q):
        if not self.crossing:return False
        x,y,z,end=self.crossing
        if abs(q[0]-x)>1. or abs(q[1]-y)>.5 or not z-3.<q[2]<end+.65:return False
        for other in self.world.village.npcs:
            if other is npc or other.get('medicalState')!='returning' or other['hp']<=0:continue
            a,b,c=other['position']
            if abs(q[1]-b)>.6:continue
            distance=math.hypot(q[0]-a,q[2]-c)
            # Let the leading actor pull away even after a crowded pickup.
            if distance<.55 and distance<math.hypot(p[0]-a,p[2]-c):return True
        return False

    def return_goal(self,npc):
        if npc.get('hospitalRole') and self.interior:
            if self.crossing:
                x,_,_,end=self.crossing
                return [x+.30,self.world.terrain.height(x+.30,end),end]
            origin=self.station['origin'];p=self.interior_profile['layout']['routes'][npc['hospitalRole']][0]
            return [round(v+origin[i],5) for i,v in enumerate(p)]
        if npc.get('staffRole'):
            b=self.world.village.structure.rows.get(npc.get('visit_building'))
            if b:
                d=b['door'];return [-69.57 if d['side']==1 else -60.43,.075,d['z']]
        return npc['home'][:]

    def plan_walks(self,now):
        if now<self.walk_at:return
        self.walk_at=now+.10
        npc=self.walk_patient
        if npc is not None and npc.get('medicalState')!='returning':
            self.walk_patient=None;self.walk_search=None
        if self.walk_search is None:
            npc=next((n for n in self.world.village.npcs if n.get('medicalState')=='returning'
                      and n.get('medicalPath') is None and now>=n.get('medicalRetry',0.)),None)
            if npc is None:return
            goal=self.return_goal(npc)
            if npc.get('hospitalRole') and self.interior and math.dist(npc['position'],goal)<.8:
                npc['medicalPath']=self.ward_path(npc)
                return
            grid=RecoveryGrid(self.world,self.world.collision_solids(),.55,.55,1.6)
            nodes=[n for n in grid.nodes(goal,2) if math.hypot(grid.point(n)[0]-goal[0],grid.point(n)[2]-goal[2])<4.
                   and grid.segment(grid.point(n),goal)]
            self.walk_patient=npc;self.walk_search=grid.plan(npc['position'],nodes)
        self.walk_search.advance(80)
        if not self.walk_search.done:return
        npc=self.walk_patient;path=self.walk_search.path
        self.walk_patient=None;self.walk_search=None
        if path:
            npc['medicalPath']=path+[self.return_goal(npc)]
            if npc.get('hospitalRole') and self.interior:
                npc['medicalPath']+=self.ward_path(npc)
        else:npc['medicalRetry']=now+3.

    def walk_step(self,npc,now,dt,blocked,players):
        if npc.get('hospitalRole') and closed_for_fire(self.world,'hospital'):
            if not npc.get('hospitalEvacuation'):
                if self.walk_patient is npc:self.walk_patient=None;self.walk_search=None
                npc.update(hospitalEvacuation=True,medicalState='returning',
                           medicalPath=self.evacuation_route(npc),medicalWingExit=False)
        elif npc.pop('hospitalEvacuation',False):
            # Resume the same floor route if the incident ended early, or
            # rejoin the regular return planner from the assembly area.
            path=None
            p=npc['position']
            if self.inside_hospital(p) or (self.crossing and abs(p[0]-self.crossing[0])<.7
                    and abs(p[1]-self.crossing[1])<.3 and self.crossing[2]-4.1<=p[2]<=self.crossing[3]):
                route=self.ward_path(npc)
                index=min(range(len(route)),key=lambda i:math.dist(p,route[i]))
                path=route[index:]
            npc.update(medicalState='returning',medicalPath=path,medicalRetry=now,medicalBlocked=0.)
        if npc.get('medicalState')!='returning':return False
        npc.update(target=None,weapon=None,stance='walk',activity=None,velocity=[0.,0.,0.],moving=False)
        path=npc.get('medicalPath')
        if path is None:return True
        p=npc['position']
        self.open_interior_near(p)
        # Approaching from opposite sides, two staff can mutually block if
        # both must step on the exact same point before turning into the lane.
        if self.crossing and len(path)>1 and npc.get('hospitalRole') and not npc.get('hospitalEvacuation'):
            x,_,_,end=self.crossing
            if path[0][0]==x+.30 and path[0][2]==end and math.dist(p,path[0])<.43:path.pop(0)
        while path and math.hypot(p[0]-path[0][0],p[2]-path[0][2])<.07:path.pop(0)
        if npc.get('hospitalEvacuation') and len(path)<=1:
            if path:
                from village_maintenance import pedestrian_step
                pedestrian_step(self.world,npc,path[0],dt,now,2.2,stop=.20)
            return True
        if not path:
            if npc.pop('medicalWingExit',False):
                npc.update(medicalPath=None,medicalRetry=now,medicalBlocked=0.)
            else:npc.update(medicalState=None,medicalPath=None,medicalBlocked=0.)
            return True
        goal=path[0];dx,dz=goal[0]-p[0],goal[2]-p[2]
        from village_maintenance import fire_step
        if fire_step(self.world,npc,now,dt,goal,fixed=True) is not None:return True
        dist=math.hypot(dx,dz);step=min(dist,dt*(2.2 if npc.get('hospitalEvacuation') else 1.35))
        q=[p[0]+dx/dist*step,0.,p[2]+dz/dist*step]
        # A reversal between waypoints can leave the actor a fraction of
        # a centimetre off the surveyed stair centreline. Align the short
        # axis on a straight run before checking support and collisions.
        if npc.get('hospitalRole') and len(path)>1:
            for axis in (0,2):
                if goal[axis]==path[1][axis] and abs(p[axis]-goal[axis])<.01:
                    q[axis]=goal[axis]
        q[1]=self.world.village.walk_height(q[0],q[2],p[1])
        if self.entrance_busy(npc,p,q):return True
        if (blocked(q) or abs(q[1]-p[1])>.301 or self.world.terrain.water(q[0],q[2])>max(0.,q[1]+.05)
                or any(abs(q[1]-r['position'][1])<1.1 and math.hypot(q[0]-r['position'][0],q[2]-r['position'][2])<.65
                       for r in players.values() if not r.get('vehicle'))):
            npc['medicalBlocked']=npc.get('medicalBlocked',0.)+dt
            if npc['medicalBlocked']>2.:
                # Preserve a verified indoor route while another actor or a
                # door occupies it. A terrain-only replanner cannot leave an
                # upper storey and must never replace the stair sequence.
                if self.inside_hospital(p) or npc.get('medicalWingExit') or npc.get('hospitalEvacuation'):
                    npc['medicalBlocked']=0.
                else:npc.update(medicalPath=None,medicalRetry=now+1.,medicalBlocked=0.)
            return True
        npc.update(position=q,yaw=yaw_to(p,q),moving=True,medicalBlocked=0.,
                   velocity=[(q[i]-p[i])/dt for i in range(3)])
        return True

    def tick(self,now):
        dt=max(0.,min(.5,now-self.last));self.last=now
        if not self.station or dt<=0:return
        self.treat_onsite(now)
        self.plan_walks(now)
        if getattr(self,'manualCar',None):return
        # A driver can disconnect over a bump. Without a driver or route
        # nothing else advances the suspension, leaving the cab locked in air.
        body=getattr(self,'bodyState',None)
        if body and not self.speed and (body.get('airborne') or abs(body.get('verticalSpeed',0.))>.02):
            from vehicle_dynamics import suspension_step
            car={**self.collision_shape,**body,'yaw':self.yaw}
            x,_,z=self.position
            self.position,self.bodyState=suspension_step(car,self.world.terrain,self.position,x,z,self.yaw,dt)
            if self.bodyState.get('airborne'):return
        if self.hp<=0:
            self.speed=0.;self.reason='service-vehicle-disabled'
            return
        if self.phase=='idle':
            jobs=[n for n in self.world.village.npcs if n.get('medicalState')=='waiting'
                  and now>=n.get('medicalRetry',0.)]
            if not jobs:return
            self.patient=min(jobs,key=lambda n:(n['dead_at'],math.dist(self.position,self.patient_position(n))))
            self.job+=1;self.phase='pickup';self.plan(now);return
        if self.phase in ('pickup','transport'):
            if self.phase=='pickup' and self.patient.get('medicalState')!='waiting':
                self.pickup_entry=None;self.transfer_search=None;self.transfer_path=None
                self.patient=None;self.phase='idle';self.search=None;self.path=[];self.speed=0.;return
            if self.transfer_search is not None:
                # A saturated worker pool must not hold the only ambulance.
                if now-self.plan_at>16.:self.fail(now);return
                route=self.transfer_search
                route.advance(24)
                if not route.done:return
                self.transfer_search=None
                if route.path is None:self.fail(now);return
                self.transfer_path=[self.pickup_entry,*route.path]
            if self.search is None and not self.path:
                if now<self.retry:return
                if self.backing>.001:
                    self.back_out(dt,self.world.collision_solids());return
                self.plan(now,detour=bool(self.detours))
            if self.search is not None:
                if now-self.plan_at<.07:return
                self.plan_at=now;self.search.advance(96)
                if not self.search.done:return
                search=self.search;self.search=None
                if not search.path:
                    pinned=bool(search.goals) and not search.expanded
                    if self.phase=='transport' and not self.alternate_bay and not pinned:
                        self.plan(now,detour=True,alternate=True)
                    elif pinned or self.detours:self.reroute(now,pinned=pinned)
                    else:self.fail(now)
                    return
                self.path=search.path;self.reason='driving'
            parts=self.world.collision_solids()
            moved=self.move(dt,parts)
            if not moved or (self.queue_ahead and self.path):
                self.blocked_for+=dt
                if not moved:self.reason='traffic-blocked'
                if self.blocked_for>=.3:self.reroute(now)
                return
            if self.detours and math.dist(self.position,self.detour_start)>4.:self.detours=0
            self.blocked_for=0.;self.reason='driving'
            if self.path:return
            self.speed=0.
            if self.phase=='pickup':
                self.open_patient_door(self.patient,now)
                parts=self.world.collision_solids()
                if not self.pickup_clear(self.position,self.patient_position(self.patient),parts):
                    self.fail(now);return
                if not self.begin_load(now,parts):self.fail(now);return
            else:
                self.phase='treating';self.patient['medicalState']='treating'
                self.until=now+TREAT_TIME;self.reason='treatment'
            return
        if self.phase=='loading' and self.pickup_entry:
            self.open_patient_door(self.patient,now)
        if self.phase=='loading' and now>=self.until:
            dest=self.patient_position(self.patient)
            if not self.pickup_clear(self.position,dest,self.world.collision_solids()):
                self.phase='pickup';self.fail(now);return
            car=self.world.traffic.cars.get(self.patient.get('medicalInCar'))
            if car and car.get('medicalSlot')==self.patient['slot']:
                car.pop('medicalSlot',None);car['driverDefeatedAt']=None
            self.patient.pop('medicalInCar',None)
            self.patient['medicalState']='onboard';self.phase='transport'
            self.load_from=None;self.load_to=None;self.load_duration=None
            self.retry=now;self.plan(now);return
        if self.phase=='treating' and now>=self.until:
            # The handover is complete. A damaged clinic or an occupied
            # exit delays discharge, not the next call or access to the cab.
            if (closed_for_fire(self.world,'hospital') or not station_ready(self.station,'hospital')
                    or not self.discharge(self.patient,now)):
                self.patient['medicalRetry']=now+.5
            self.patient=None;self.phase='idle';self.reason='idle';self.speed=0.
