"""Fixed public leisure destinations and bounded local visitors.

The existing terrain is never flattened, and existing player builds are
never deleted. All fixtures have matching server and browser geometry.
"""
import math
from game_accounts import DEFAULT_AVATAR
from park_life import box, intersects
from free_terrain import ROAD_SHOULDER
from frontier import interpolate
from town_growth import LOTS, footprints, house, roads_for

# Stable ordered alternatives. Both parks are more than four times larger
# than a Phase 3 pocket park. The shoreline is sampled, not hardcoded flat.
PARKS=(
    ('park-central','Stadtpark',((-20,-28),(-15,-35),(-40,-35),(-35,-35),(-30,-30))),
    ('park-country','Landpark',((57,10),(30,-35),(25,8),(20,10),(10,9))),
)
BEACH_Z=(45.,47.,49.,51.,53.,55.,57.,59.)
VISITORS=(4,13,5,16,2,15)

class PublicLife:
    def __init__(self,world):
        self.world=world
        self.visitors={}
        self.sites={}
        self.prepare()

    def prepare(self):
        w=self.world;v=w.village;parks=w.park_life
        from free_world import block_bounds
        from free_traffic import car_bounds
        fixed=[r['bounds'] for r in v.rows.values() if r['kind']!='tree']
        fixed += [block_bounds(b) for b in w.blocks.values()]
        fixed += [r['bounds'] for r in w.street_furniture.values()]
        fixed += [p['bounds'] for p in w.terrain.doc['frontier']['sites'].values()]
        for station in (w.police_station,w.fire_station,w.medical.station,w.traffic.service.station if w.traffic.service else None):
            if station:fixed += [station[k] for k in ('bounds','apron','approach') if station.get(k)]
        for key in LOTS:
            row=house(w,key);fixed += [row['bounds'],*footprints({**row,'roads':roads_for(key)})]
        for trip in w.city_life.trips.values():
            for bay in (trip['home'],trip['work']):
                for access in (bay['in'],bay['out']):
                    fixed.extend(car_bounds(p,yaw,trip['car']) for p,yaw in access.points)
        trees=[r['bounds'] for r in v.rows.values() if r['kind']=='tree']
        segments=[(a,b,r['width']/2+ROAD_SHOULDER) for r in w.terrain.doc['roads'] for a,b in zip(r['points'],r['points'][1:])]
        from village import ROADS
        fixed.extend(box(r['x']-r['w']/2,r['z']-r['d']/2,r['x']+r['w']/2,r['z']+r['d']/2) for r in ROADS)
        for key,label,sites in PARKS:
            for x,z in sites:
                row=self.layout(key,label,x,z)
                if any(intersects(row['bounds'],b,.3) for b in fixed):continue
                if not parks.flat(row['bounds'],segments):continue
                if any(intersects(p,b,.18) for p in row['paths'] for b in trees):continue
                if any(intersects(p['bounds'],b,.25) for p in row['colliders'] for b in trees):continue
                self.add(row);fixed.append(row['bounds'])
                parks.add_lamp(row,fixed[:-1]+trees)
                # One visitor per park plus a freely available extra bench.
                part=row['colliders'][0];b,s=part['bounds']
                self.visitor(row,part,[b[0]+s[0]+1.4,0.,b[2]+s[2]*.5],len(self.visitors))
                break
        # The dry sandy shore slopes gently. Centre each lounger on its
        # measured reclining head position; legs follow the terrain.
        t=w.terrain;shore=t.doc['frontier']['shore'];parts=[];visits=[]
        for i,z in enumerate(BEACH_Z):
            x=interpolate(shore,z)-4.5
            # The bed pose faces the water (+X), with head elevated relative
            # to the downhill feet. Exact head ground matches sit().
            head=x-.28*2.15;y=v.walk_height(head,z)
            if y<.15:continue
            bounds=[[x-1.075,y,z-.43],[2.15,.84,.86]]
            pole_x=x-1.36;pole_z=z+.77;py=v.walk_height(pole_x,pole_z)
            pole=[[pole_x-.06,py,pole_z-.06],[.12,2.38,.12]]
            p=[head,y,z-.88];p[1]=v.walk_height(p[0],p[2])
            home=[x-2.55,v.walk_height(x-2.55,z-.88),z-.88]
            areas=[bounds,pole]
            if any(intersects(a,b,.30) for a in areas for b in fixed+trees):continue
            if any(t.water(xx,zz)>0 or abs(v.walk_height(xx,zz)-y)>.29
                   for xx in (x-1.075,x,x+1.075) for zz in (z-.43,z+.43)):continue
            if any(t.water(q[0],q[2])>0 or w.blocked(q) for q in (p,home)):continue
            # Reserve the dry accesses and individual footprints, not the
            # surrounding sea or the entire terrain sector.
            ident='beach-east:'
            part=dict(id=ident+'lounger-'+str(i),kind='park-part',bounds=bounds,hp=100,solid=True,type='bed',side=1,furniture=True,theme='beach')
            parts.extend((part,dict(id=ident+'umbrella-'+str(i),kind='park-part',bounds=pole,hp=100,solid=True,type='umbrella',color=i%2)))
            visits.append((part,p,home))
        if len(visits)>=4:
            x0=min(p['bounds'][0][0] for p in parts)-1.5;x1=max(p['bounds'][0][0]+p['bounds'][1][0] for p in parts)+.5
            z0=BEACH_Z[0]-1.5;z1=BEACH_Z[-1]+1.8
            bounds=box(x0,z0,x1,z1,.02)
            # Refuse the whole site if any pre-existing construction overlaps
            # its reservation, even if it is between the chairs.
            if not any(intersects(bounds,b,.05) for b in fixed):
                row=dict(id='beach-east',kind='beach',label='Sonnenstrand',bounds=bounds,hp=100,paths=[],colliders=parts,side=1,aisle=x0,center=(z0+z1)/2)
                self.add(row)
                for part,p,home in visits[::2][:4]:
                    self.visitor(row,part,p,len(self.visitors),home)

    @staticmethod
    def layout(key,label,x,z):
        # A 24x18m open lawn, perimeter walks and a wide central promenade.
        b=box(x,z,x+24,z+18,.02)
        paths=[box(x+1.1,z+1.1,x+22.9,z+2.55,.02),box(x+1.1,z+15.45,x+22.9,z+16.9,.02),
               box(x+1.1,z+2.55,x+2.55,z+15.45,.02),box(x+21.45,z+2.55,x+22.9,z+15.45,.02),
               box(x+2.55,z+8.25,x+21.45,z+9.75,.02),
               box(x,z+8.25,x+1.1,z+9.75,.02),box(x+22.9,z+8.25,x+24,z+9.75,.02)]
        parts=[]
        def part(name,bounds,**kw):
            parts.append(dict(id=key+':'+name,kind='park-part',bounds=bounds,hp=100,solid=True,**kw))
        for i,zz in enumerate((z+4.4,z+13.6)):
            for j,xx in enumerate((x+3.1,x+20.9)):
                part('bench-'+str(i*2+j),box(xx-.32,zz-1.1,xx+.32,zz+1.1,.94),type='sofa',side=1 if j==0 else -1,theme='park',furniture=True)
        for i,zz in enumerate((z+5.9,z+12.1)):
            part('flowers-'+str(i),box(x+9.4,zz-.65,x+14.6,zz+.65,.45),type='planter')
        part('sign',box(x+.40,z+10.2,x+.62,z+11.5,1.55),type='sign')
        return dict(id=key,kind='park',label=label,bounds=b,hp=100,paths=paths,colliders=parts,side=1,aisle=x+12,center=z+9)

    def add(self,row):
        w=self.world;key=row['id']
        self.sites[key]=row;w.park_life.parks[key]=row
        w.village.rows[key]=row
        w.village.park_parts.update((p['id'],p) for p in row['colliders'])

    def visitor(self,row,part,approach,index,home=None):
        w=self.world;v=w.village
        # Stable slots outside the existing resident, reserve-driver,
        # hospital and emergency ranges.
        slot=-1400-index
        if w.blocked(approach):return
        home=home or approach[:]
        n=dict(slot=slot,nickname='Strandgast' if row['kind']=='beach' else 'Parkbesucher',
               avatar={**DEFAULT_AVATAR,'model':VISITORS[index%len(VISITORS)],'beard':0,'topColor':index%8},
               position=home[:],home=home[:],yaw=0.,stance='walk',weapon=None,hp=100,life=1,score=0,
               target=None,velocity=[0.,0.,0.],moving=False,trail=[],route=0,patrol_turn_until=0.,
               next_action=v.last_tick,respawn=0.,dead_at=None,shot_seq=0,shot=None,hit_seq=0,hit_zone=None,
               hit_at=None,injured_legs=[],stagger_until=0.,visit_building=None,visit_elapsed=0.,
               visit_after=math.inf,visit_index=-1,visit_wait=0.,activity=None,dailyPlace=row['id'])
        if any(a['slot']==slot for a in v.npcs):return
        v.npcs.append(n)
        self.visitors[slot]=(row,part,approach,home)

    def manages(self,npc):
        return npc['slot'] in self.visitors

    def step(self,npc,now,dt,hours,players,showers):
        from village_maintenance import pedestrian_step
        w=self.world;row,part,approach,home=self.visitors[npc['slot']]
        # Weather and opening hours affect leisure rather than spawning a
        # new crowd. Offscreen don't pathfind; a sitting visitor can still
        # stand when the weather changes.
        day=8.5<=hours%24<20.
        beach=row['kind']=='beach'
        temp=w.village.weather.get('temperature',15.)
        relaxing=day and showers<.40 and (not beach or temp>=12.)
        npc['dailyRoutine']='leisure' if relaxing else 'walk'
        npc['dailyPlace']=row['id']
        if npc.get('seat'):
            if not relaxing or now>=npc.get('publicRestUntil',math.inf):
                if w.stand_resident(npc,now):
                    npc['publicRestAfter']=now+8.+abs(npc['slot'])%7
            else:npc['activity']='rest'
            return
        if not any(math.hypot(p['position'][0]-npc['position'][0],p['position'][2]-npc['position'][2])<65 for p in players.values()):return
        if not day:
            goal=home
        elif relaxing and now>=npc.get('publicRestAfter',0.):
            goal=approach
            if math.dist(npc['position'],goal)<.25 and now>=npc.get('publicSeatRetry',0.):
                npc['publicSeatRetry']=now+2.
                if w.seat_resident(npc,part,now):
                    npc['publicRestUntil']=now+32.+abs(npc['slot'])%13
                    return
        else:
            goal=home
            if math.dist(npc['position'],home)<.2 and now>=npc.get('publicWalkAfter',0.):
                npc['publicWalkAfter']=now+8.
                # A short local walk on dry ground, never across the road.
                npc['publicWalkGoal']=[home[0],w.village.walk_height(home[0],home[2]+1.3),home[2]+1.3]
            if npc.get('publicWalkGoal') and now<npc.get('publicWalkAfter',0.)-4.:
                goal=npc['publicWalkGoal']
        if math.dist(npc['position'],goal)>.12:
            pedestrian_step(w,npc,goal,dt,now,w.village.walking_pace(npc),avoid_npcs=True,search_budget=0)
