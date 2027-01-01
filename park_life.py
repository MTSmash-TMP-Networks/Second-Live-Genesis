"""Public pocket parks and leisure visits, using the existing village actors.

Coordinates and colliders are authored together. No terrain reshaping, tree
removal, new NPCs, per-frame search or changes to the traffic routes.
"""
import math
import sqlite3
from contextlib import closing

from free_terrain import ROAD_SHOULDER
from town_growth import LOTS, footprints, house, roads_for
from village import ROADS

# Stable site IDs, on opposite sidewalks. Alternative parcels are checked in
# order; a player-built obstruction never gets removed to create a park.
SITES = (
    ('park-west', 'Lindenpark', -69.57, -1, (
        (-85., -75.5, -5.6, .2),
        (-85., -75.5, -43.8, -36.8),
    )),
    ('park-east', 'Sonnenpark', -60.43, 1, (
        (-54.5, -44.8, -24.3, -17.),
        (-54.5, -45., -43.6, -36.),
    )),
)
FRIENDS = {-102:-104, -104:-102, -103:-105, -105:-103}


def box(x0,z0,x1,z1,h=1.):
    return [[min(x0,x1),0.,min(z0,z1)],[abs(x1-x0),h,abs(z1-z0)]]


def intersects(a,b,margin=0.):
    p,s=a;q,t=b
    return all(p[i]-margin<q[i]+t[i] and q[i]-margin<p[i]+s[i] for i in (0,2))


def gap(x,z,a,b):
    dx,dz=b[0]-a[0],b[1]-a[1]
    d=dx*dx+dz*dz
    t=max(0.,min(1.,((x-a[0])*dx+(z-a[1])*dz)/d)) if d else 0.
    return math.hypot(x-a[0]-t*dx,z-a[1]-t*dz)


class ParkLife:
    def __init__(self,world):
        self.world=world
        self.parks={}
        self.by_side={}
        v=world.village
        v.park_parts={}
        from residential_expansion import path_segments
        self.estate_paths=[box for row in v.rows.values() for path in row.get('estatePaths',[]) for box in path_segments(path)]
        # Check the larger building footprints and existing player blocks,
        # not only currently intact collision faces.
        from free_world import block_bounds
        fixed=[r['bounds'] for r in v.rows.values() if r['kind']!='tree']+[r['visualBounds'] for r in v.rows.values() if r.get('visualBounds')]
        fixed.extend(b for r in v.rows.values() for b in r.get('estateClearance',[]))
        fixed += [block_bounds(b) for b in world.blocks.values()]
        fixed += [p['bounds'] for p in world.street_furniture.values()]
        fixed += [p['bounds'] for p in world.terrain.doc['frontier']['sites'].values()]
        for station in (world.police_station,world.fire_station,world.medical.station,
                        world.traffic.service.station if world.traffic.service else None):
            if station:
                fixed += [station[k] for k in ('bounds','apron','approach') if station.get(k)]
        for key in LOTS:
            row=house(world,key)
            fixed += [row['bounds'],*footprints({**row,'roads':roads_for(key)})]
        trees=[r['bounds'] for r in v.rows.values() if r['kind']=='tree']
        roads=[box(r['x']-r['w']/2,r['z']-r['d']/2,r['x']+r['w']/2,r['z']+r['d']/2)
               for r in ROADS]
        segments=[(a,b,r['width']/2+ROAD_SHOULDER) for r in world.terrain.doc['roads']
                  for a,b in zip(r['points'],r['points'][1:])]
        # Protect the swept envelopes of both commuter access curves.
        swept=[]
        from free_traffic import car_bounds
        for trip in world.city_life.trips.values():
            for bay in (trip['home'],trip['work']):
                for access in (bay['in'],bay['out']):
                    for p,yaw in access.points:
                        swept.append(car_bounds(p,yaw,trip['car']))
        for ident,label,lane,side,sites in SITES:
            for site in sites:
                row=self.layout(ident,label,lane,side,site)
                b=row['bounds']
                # Flat dry land only. Sample the full parcel and connector,
                # including path width. Existing trees can stand on the lawn,
                # but never in the paths or furniture.
                areas=[b,*row['paths']]
                if any(intersects(b,o,.12) for o in fixed+roads+swept):continue
                if any(intersects(p,o,.05) for p in row['paths'] for o in fixed+trees):continue
                if any(intersects(p['bounds'],o,.18) for p in row['colliders'] for o in fixed+trees+swept+roads):continue
                if not all(self.flat(a,segments) for a in areas):continue
                self.parks[ident]=row
                self.by_side[side]=row
                v.rows[ident]=row
                v.park_parts.update((p['id'],p) for p in row['colliders'])
                fixed.append(b)
                self.add_lamp(row,fixed[:-1]+trees+roads+swept)
                break
        from residential_expansion import pitch_row, available, nearby_sites, PITCH_CENTER, padded
        profiles=world.native_buildings.get('village',{})
        # Static map coordinates travel with the terrain before asset streaming.
        world.terrain.doc.pop('footballField',None)
        if 'football-field' in profiles:
            from itertools import chain
            with closing(sqlite3.connect(v.path)) as db:
                saved=db.execute("SELECT x,z FROM residential_sites WHERE id='football-field'").fetchone()
            from residential_expansion import PITCH_SIZE
            candidates=chain([saved] if saved else [],nearby_sites(*PITCH_CENTER,spacing=5,radius=12),
                             *(nearby_sites(x,z,spacing=5,radius=10) for x,z in ((75.,-55.),(-85.,75.),(78.,65.))))
            seen=set();occupied=fixed+roads+swept;w,d=PITCH_SIZE
            for center in candidates:
                center=tuple(center)
                if center in seen:continue
                seen.add(center)
                x,z=center
                if not available(world.terrain,[[x-w/2,0,z-d/2],[w,.04,d]],occupied,.2):continue
                pitch=pitch_row(profiles,center)
                self.parks[pitch['id']]=pitch;v.rows[pitch['id']]=pitch
                v.park_parts.update((p['id'],p) for p in pitch['colliders'])
                # Clear trees inside the actual selected field, including
                # alternate placement for an existing occupied world.
                parcel=padded(pitch['bounds'],2.0)
                pitch['estateClearance']=[parcel]
                # Provide a safe and signed pedestrian connection if the
                # field borders a reachable roadway. Treat the path as part
                # of the reserved parcel so it remains clear of vegetation.
                b,s=pitch['bounds'];x,y,z=pitch['position']
                from residential_expansion import closest_point
                options=[]
                for road in world.terrain.doc['roads']:
                    for edge in ((x,b[2]),(x,b[2]+s[2]),(b[0],z),(b[0]+s[0],z)):
                        q=closest_point(edge,road['points']);distance=math.dist(edge,q)
                        shoulder=road['width']/2+.45
                        if not shoulder<distance<30:continue
                        end=[q[j]+(edge[j]-q[j])*shoulder/distance for j in range(2)]
                        path=box(min(edge[0],end[0])-.8,min(edge[1],end[1])-.8,
                                 max(edge[0],end[0])+.8,max(edge[1],end[1])+.8,.04)
                        if any(intersects(path,o,.05) for o in fixed+swept):continue
                        if world.terrain.max_height(*path)>.08:continue
                        if any(world.terrain.height(path[0][0]+path[1][0]*i/4,path[0][2]+path[1][2]*j/4)<-.06 for i in range(5) for j in range(5)):continue
                        options.append((distance,edge,end,path))
                if options:
                    _,edge,end,path=min(options,key=lambda o:o[0])
                    pitch['paths']=[path];pitch['estateClearance'].append(padded(path,.5))
                    pitch['sign']=[end[0],0.,end[1],math.atan2(edge[0]-end[0],edge[1]-end[1])]
                else:
                    pitch['sign']=[x,0.,b[2]+s[2]+.3,0.]

                for key in [k for k,r in v.rows.items() if r['kind']=='tree' and any(intersects(r['bounds'],area) for area in pitch['estateClearance'])]:
                    v.rows.pop(key,None)
                world.terrain.doc['footballField']={k:pitch[k] for k in ('id','modelKey','label','bounds','position')}
                with closing(sqlite3.connect(v.path)) as db,db:
                    db.execute('INSERT OR REPLACE INTO residential_sites VALUES(?,?,?)',('football-field',*center))
                break
            else:print('Kein freier Fußballplatz-Bauplatz',flush=True)

    def add_lamp(self,row,obstacles):
        # Use the already pooled street lights, collision and damage system.
        b,s=row['bounds']
        for z in (b[2]+.45,b[2]+s[2]-.45):
            for x in (b[0]+s[0]*.5,b[0]+s[0]*.4):
                bounds=box(x-.12,z-.12,x+.12,z+.12,4.)
                if any(intersects(bounds,o,.35) for o in (*obstacles,*row['paths'],*(p['bounds'] for p in row['colliders']))):continue
                key='lamp:park:'+row['id']
                with closing(sqlite3.connect(self.world.path)) as db:
                    hp=db.execute('SELECT hp FROM street_furniture WHERE id=?',(key,)).fetchone()
                self.world.street_furniture[key]=dict(id=key,kind='street-furniture',asset='street-lamp',
                    position=[x,0.,z],yaw=math.atan2(row['aisle']-x,row['center']-z),
                    hp=max(0,min(100,hp[0])) if hp else 100,solid=True,bounds=bounds)
                return

    def flat(self,area,segments):
        b,s=area
        n,m=math.ceil(s[0]/.5),math.ceil(s[2]/.5)
        t=self.world.terrain
        # The local street network is small; use its bounding box as a cheap
        # reject before projecting onto a segment.
        local=[(a,c,r) for a,c,r in segments
               if min(a[0],c[0])-r<=b[0]+s[0] and max(a[0],c[0])+r>=b[0]
               and min(a[1],c[1])-r<=b[2]+s[2] and max(a[1],c[1])+r>=b[2]]
        for i in range(n+1):
            x=b[0]+s[0]*i/n
            for j in range(m+1):
                z=b[2]+s[2]*j/m
                if abs(t.height(x,z))>.01 or t.water(x,z)>0 or any(gap(x,z,a,c)<r+.15 for a,c,r in local):return False
        return True

    @staticmethod
    def layout(ident,label,lane,side,site):
        x0,x1,z0,z1=site
        z=(z0+z1)/2
        near=x0 if side>0 else x1
        far=x1 if side>0 else x0
        aisle=far-side*1.65
        bench=far-side*.60
        # An entrance promenade and a short perpendicular promenade, with
        # two separate benches facing the walkway (not the street).
        paths=[box(lane+side*.98,z-.65,aisle-side*.65,z+.65,.02),
               box(aisle-.65,z0+.35,aisle+.65,z1-.35,.02)]
        parts=[]
        def part(name,bounds,**kw):
            parts.append(dict(id=ident+':'+name,kind='park-part',bounds=bounds,hp=100,solid=True,**kw))
        for i,dz in enumerate((-1.5,1.5)):
            zz=z+dz
            part('bench-'+str(i),box(bench-.32,zz-1.08,bench+.32,zz+1.08,.94),
                 type='sofa',side=-side,furniture=True,theme='park')
        # One flower planter on each side of the entrance.
        for k,zz in enumerate((z0+.7,z1-.7)):
            part('planter-'+str(k),box(near+side*.6,zz-.42,near+side*2.7,zz+.42,.45),type='planter')
        part('sign',box(near+side*.4,z+.96,near+side*.62,z+2.06,1.55),type='sign')
        return dict(id=ident,kind='park',label=label,bounds=box(x0,z0,x1,z1,.02),hp=100,
                    paths=paths,colliders=parts,lane=lane,side=side,aisle=aisle,center=z)

    def reserved(self,b,s):
        return any(intersects((b,s),area) for area in self.estate_paths) or any(intersects((b,s),area) for p in self.parks.values()
                                 for area in (p['bounds'],*p['paths']))

    def visit(self,npc,j,agenda):
        p=self.by_side.get(-1 if npc['home'][0]<-65 else 1)
        if not p:return False
        slot=npc['slot']
        if slot not in FRIENDS:return False
        # Friends share a park and stop on separate ends of the promenade;
        # other residents use the same path with naturally staggered starts.
        z=p['center'];x=p['aisle'];lane=p['lane'];side=p['side']
        sign=-1 if slot in (-102,-103,-108,-100) else 1
        def pos(x,z):
            return (x,self.world.village.walk_height(x,z),z)
        entry=(pos(lane,z),pos(lane+side*1.4,z),pos(x,z+sign*.72))
        stop=pos(x,z+sign*1.5)
        # Keep a reversible route, no direct shortcut through adjacent homes.
        exit_z=z+sign*(1. if side<0 and sign>0 else 2.)
        j.route=(*entry,stop,entry[2],entry[1],pos(lane,exit_z))
        j.actions={2:('park-chat',FRIENDS[slot]),3:('park-rest',p['colliders'][0 if sign<0 else 1]['id'])}
        j.park=p['id']
        npc['dailyPlace']=p['id']
        return True

    def cafe_agenda(self,slot,agenda,original,hours,showers):
        from city_life import shop_open
        # A café remains an alternative to an outdoor walk during rain;
        # use its existing capacity, doorway and purchase/coffee animations.
        if (slot==-103 and original[0]=='leisure' and
                (showers>=.45 or original[1]%3==1)
                and shop_open('building-1-1',hours)):
            return ('cafe',agenda[1],agenda[2])
        return agenda

    @staticmethod
    def friend(a,b):
        return FRIENDS.get(a)==b
