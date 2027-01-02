"""Fixed public leisure destinations and bounded local visitors.

The existing terrain is never flattened, and existing player builds are
never deleted. All fixtures have matching server and browser geometry.
"""
import math
from game_accounts import DEFAULT_AVATAR
from park_life import box, intersects
from village import face_pedestrian_goal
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
PARK_VISITORS=(4,13)
BEACH_VISITORS=(5,16,2,15)

class PublicLife:
    def __init__(self,world):
        self.world=world
        self.visitors={}
        self.sites={}
        self.access={}
        self.shelters={}
        self.last_seat_attempt=None
        self.prepare()
        from beach_bar import install_beach_bar
        from beach_match import BeachMatch
        from beach_volley import install_court
        self.bar=install_beach_bar(self)
        self.court=install_court(self)
        self.match=BeachMatch(self,self.court) if self.court else None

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
                row=self.layout(key,label,x,z,trees)
                if any(intersects(row['bounds'],b,.3) for b in fixed):continue
                if not parks.flat(row['bounds'],segments):continue
                if any(intersects(p,b,.18) for p in row['paths'] for b in trees):continue
                if any(intersects(p['bounds'],b,.25) for p in row['colliders'] for b in trees):continue
                self.add(row);fixed.append(row['bounds'])
                parks.add_lamp(row,fixed[:-1]+trees)
                benches=[]
                for part in row['colliders']:
                    if part['type']!='sofa':continue
                    b,s=part['bounds']
                    x=b[0]+s[0]*.5+part['side']*1.1;z=b[2]+s[2]*.5
                    access=[x,v.walk_height(x,z),z]
                    if not w.blocked(access):benches.append((part,access))
                if benches:
                    first=benches[0][1]
                    benches.sort(key=lambda pair:math.dist(pair[1],first))
                    self.visitor(row,benches,len(self.visitors))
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
            # Leave clearance for both a walking body and the small
            # waypoint tolerance alongside the previous parasol pole.
            p=[head,v.walk_height(head,z-.81),z-.81]
            home=[x-2.55,v.walk_height(x-2.55,z-.81),z-.81]
            areas=[bounds,pole]
            if any(intersects(a,b,.30) for a in areas for b in fixed+trees):continue
            if any(t.water(xx,zz)>0 or abs(v.walk_height(xx,zz)-y)>.29
                   for xx in (x-1.075,x,x+1.075) for zz in (z-.43,z+.43)):continue
            if any(t.water(q[0],q[2])>0 or w.blocked(q) for q in (p,home)):continue
            # Reserve the dry accesses and individual footprints, not the
            # surrounding sea or the entire terrain sector.
            ident='beach-east:'
            part=dict(id=ident+'lounger-'+str(i),kind='park-part',bounds=bounds,hp=100,solid=True,type='bed',side=1,furniture=True,theme='beach')
            umbrella=dict(id=ident+'umbrella-'+str(i),kind='park-part',bounds=pole,hp=100,solid=True,type='umbrella',color=i%2)
            parts.extend((part,umbrella))
            cover=[pole_x-.62,v.walk_height(pole_x-.62,pole_z),pole_z]
            if not t.water(cover[0],pole_z) and not w.blocked(cover):
                self.shelters[part['id']]=(umbrella,cover)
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
                # Give each visitor a different first choice and adjacent
                # spare. Real reservations only happen at the chair.
                places=[(part,p) for part,p,home in visits]
                for i in range(0,len(visits),2):
                    self.visitor(row,places[i:]+places[:i],len(self.visitors),visits[i][2],i//2)

    @staticmethod
    def layout(key,label,x,z,trees=()):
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
        # Place trunks, not solid crowns. An existing forest tree must not
        # displace the park or any saved fixture just to fit a new model.
        # Leave the northbound response corridor between the eastern
        # benches and the planted beds clear for passing patrol cars.
        trunks=((6.15,5.25),(16.,13.3)) if key=='park-central' else ((7.2,12.8),(6.6,5.2))
        for i,(dx,dz) in enumerate(trunks):
            trunk=box(x+dx-.19,z+dz-.19,x+dx+.19,z+dz+.19,2.4)
            if not any(intersects(trunk,t,.25) for t in trees):
                part('rowan-'+str(i),trunk,type='rowan')
        if key=='park-country':
            table=[[x+16.92-1.837/2,0.,z+13.34-1.477/2],[1.837,.802,1.477]]
            if not any(intersects(table,t,.25) for t in trees):
                part('picnic-table',table,type='picnic-table')
        return dict(id=key,kind='park',label=label,bounds=b,hp=100,paths=paths,colliders=parts,side=1,aisle=x+12,center=z+9)

    def add(self,row):
        w=self.world;key=row['id']
        self.sites[key]=row;w.park_life.parks[key]=row
        w.village.rows[key]=row
        w.village.park_parts.update((p['id'],p) for p in row['colliders'])

    def pedestrian(self,slot,name,model,color,home,place):
        return dict(slot=slot,nickname=name,
               avatar={**DEFAULT_AVATAR,'model':model,'beard':0,'topColor':color},
               position=home[:],home=home[:],yaw=0.,stance='walk',weapon=None,hp=100,life=1,score=0,
               target=None,velocity=[0.,0.,0.],moving=False,trail=[],route=0,patrol_turn_until=0.,
               next_action=self.world.village.last_tick,respawn=0.,dead_at=None,shot_seq=0,shot=None,hit_seq=0,hit_zone=None,
               hit_at=None,injured_legs=[],stagger_until=0.,visit_building=None,visit_elapsed=0.,
               visit_after=math.inf,visit_index=-1,visit_wait=0.,activity=None,dailyPlace=place)

    def visitor(self,row,places,index,home=None,beach_index=None):
        w=self.world;v=w.village
        part,approach=places[0]
        # Stable slots outside the existing resident, reserve-driver,
        # hospital and emergency ranges.
        slot=-1400-index
        if w.blocked(approach):return
        home=home or approach[:]
        n=self.pedestrian(slot,'Strandgast' if row['kind']=='beach' else 'Parkbesucher',
                          BEACH_VISITORS[beach_index] if beach_index is not None else PARK_VISITORS[index],
                          index%8,home,row['id'])
        if beach_index is not None:n['avatar']['beachOutfit']=beach_index+1
        if any(a['slot']==slot for a in v.npcs):return
        v.npcs.append(n)
        self.visitors[slot]=(row,part,approach,home)
        self.access[slot]=places

    def manages(self,npc):
        return npc['slot'] in self.visitors

    def choose_place(self,npc,now):
        """Only pick a destination. The normal seat lock decides on arrival."""
        used={}
        for actor in (*self.world.players.values(),*self.world.village.npcs):
            seat=actor.get('seat')
            if seat and actor.get('hp',100)>0:
                used[seat['id']]=used.get(seat['id'],0)+1
        avoid=npc.get('publicAvoid',{})
        for part,p in self.access[npc['slot']]:
            if (part['hp']>0 and now>=avoid.get(part['id'],0.) and
                    used.get(part['id'],0)<(1 if part['type']=='bed' else 2)):
                return part,p
        return None

    def route(self,npc,row,home,choice,shelter):
        """Walk behind parasols / along the central park path before turning in."""
        v=self.world.village
        def point(x,z):
            return [x,v.walk_height(x,z),z]
        x,_,z=npc['position']
        slot=abs(npc['slot'])
        path=[]
        if row['kind']=='beach':
            # Different lanes for passing visitors. Approach each bed
            # through the narrow gap between the cushion and the next pole.
            lane=row['aisle']+(.98 if slot%2 else .26)
            # After a swim, align with a free gap from the sea side.
            # A different lounger may now be occupied by a player.
            # A cancelled order may leave a guest facing the counter.
            # Go round the end of the row instead of walking through it.
            if self.bar and (npc.get('publicDrink') or self.bar.in_front(x,z)):
                if choice:return self.coastal_path(npc,choice[1],2.05)
                z=home[2]
                path=self.coastal_path(npc,point(lane,z),2.05)
            elif x>self.shore(z)-3.:
                gap=choice[1][2] if choice else home[2]
                path=[point(self.shore(gap)-1.9,gap)]
                if choice:return [*path,choice[1]]
                path.append(point(lane,gap))
                z=gap
            if choice or shelter:
                goal=choice[1] if choice else shelter
                if abs(z-goal[2])>.12:
                    path.extend((point(lane,z),point(lane,goal[2])))
            else:
                turn=npc.get('publicTurn',0)
                offset=(3.1,5.3,-1.7,-3.6)[(turn+slot)%4]
                dest=max(BEACH_Z[0]-.8,min(BEACH_Z[-1]+.9,home[2]+offset))
                if abs(dest-z)<1.:dest=home[2]+(2.6 if z<=home[2] else -.7)
                path.append(point(lane,z))
                goal=point(lane,dest)
        else:
            if choice:
                goal=choice[1]
                if abs(x-goal[0])>3.:
                    path=[point(x,row['center']),point(goal[0],row['center'])]
            else:
                # Take a lap along the main promenade and pause by a flower bed.
                turn=(npc.get('publicTurn',0)+slot)%4
                goal=point(row['aisle']+(-7.,-2.,6.,2.)[turn],row['center'])
                if abs(z-row['center'])>.12:path=[point(x,row['center'])]
        path.append(goal)
        return path

    def coastal_path(self,npc,goal,offset):
        # Follow the bends on dry sand, including at the alternate sites.
        z=npc['position'][2];end=goal[2]
        shore=self.world.terrain.doc['frontier']['shore']
        bends=[a for a,_ in shore if min(z,end)<a<max(z,end)]
        if z>end:bends.reverse()
        points=[]
        for a in (z,*bends,end):
            x=self.shore(a)-offset
            points.append([x,self.world.village.walk_height(x,a),a])
        points.append(goal)
        return points

    def shore(self,z):
        return interpolate(self.world.terrain.doc['frontier']['shore'],z)

    @staticmethod
    def in_water(npc):
        # The shallow wading phase is already off the pedestrian navmesh.
        trip=npc.get('publicSwim')
        return bool(trip and trip['wet'])

    @staticmethod
    def stop_swim(npc):
        npc.pop('publicSwim',None)
        npc.pop('swimming',None)
        if npc.get('activity')=='swim':npc['activity']=None

    def start_swim(self,npc,seat,now):
        # Use the exit beside the actual lounger, never cut across another
        # bed when the usual standing point was blocked.
        entry=next((p for part,p in self.access[npc['slot']] if part['id']==seat['id']),None)
        if not entry or math.dist(entry,npc['position'])>.10:return
        z=entry[2];shore=self.shore(z)
        lap=npc['avatar']['beachOutfit']+npc.get('publicVisits',0)
        far=shore+10.2+.65*(lap%4)
        side=1. if lap%2 else -1.
        # A semicircle offshore. Validate the depth on the actual terrain,
        # since an older save may have a shallower or built-up shoreline.
        w=self.world
        if not w.swimming({'position':[far,w.swim_floor(far,z),z]}):return
        path=[(far+.8*math.sin(i*math.pi/8),z+side*.8*(1.-math.cos(i*math.pi/8))) for i in range(9)]
        npc.update(publicSwim=dict(path=path,wet=False,end=now+22.,side=side,start=z),
                   publicSwimAfter=now+72.+lap%5*4.,publicPath=[],publicChoice=None)

    def swim_step(self,npc,trip,now,dt,continue_trip):
        from free_world import SWIM
        from free_combat import active_fires,near_fire
        w=self.world;p=npc['position'];x,_,z=p
        path=trip['path']
        if not continue_trip or now>=trip['end']:path.clear()
        while path and math.hypot(path[0][0]-x,path[0][1]-z)<.05:path.pop(0)
        if not path and not trip['wet'] and x<=self.shore(z)-1.8:
            self.stop_swim(npc)
            npc['publicRestAfter']=max(now,(npc.get('hit_at') or -math.inf)+8.,npc.get('_seatUnsafeUntil',0.))
            return
        if w.swimming(npc):pace=SWIM['pace']*(.84+.04*npc['avatar']['beachOutfit'])
        elif trip['wet']:pace=1.
        else:pace=w.village.walking_pace(npc)
        fires=active_fires(w,now)
        # Filter once for all attempts, including a sidestep on the way back.
        nearby=[a['position'] for a in (*w.players.values(),*w.village.npcs)
                if a is not npc and a.get('hp',100)>0 and not a.get('vehicle')
                and not a.get('medicalInCar') and abs(a['position'][0]-x)<.75 and abs(a['position'][2]-z)<.75]
        # One short, swept step. Never snap to a waypoint, a free bed or
        # dry ground, even after the last observer leaves or a storm begins.
        def advance(tx,tz):
            dx,dz=tx-x,tz-z
            distance=math.hypot(dx,dz)
            if distance<1e-6:return False
            scale=min(1.,.10/distance,dt*pace/distance)
            for fraction in (.5,1.):
                xx=x+dx*scale*fraction;zz=z+dz*scale*fraction
                q=[xx,w.swim_floor(xx,zz),zz]
                if abs(q[1]-p[1])>.30 or w.blocked(q):return False
                if fires and near_fire(w,q,None,fires,.3):return False
                for a,b,c in nearby:
                    if abs(q[1]-b)<1.1 and math.hypot(xx-a,zz-c)<min(.62,math.hypot(x-a,z-c)):return False
            face_pedestrian_goal(npc,dx,dz,dt)
            npc.update(position=q,moving=True,velocity=[(q[i]-p[i])/dt for i in range(3)])
            trip['wet']=bool(w.terrain.water(xx,zz))
            if not trip['wet']:npc['navSafe']=q[:]
            return True

        # On obstruction turn back. If the way ashore is occupied, slide
        # parallel to the shore until the next clear exit. No path search.
        if path and not advance(*path[0]):path.clear()
        if not path and not advance(x-1.,z):
            if not trip['wet']:
                self.stop_swim(npc)
                return
            for sign in (trip['side'],-trip['side']):
                if abs(z+sign*.1-trip['start'])<=4. and advance(x,z+sign):
                    trip['side']=sign
                    break
        npc['swimming']=w.swimming(npc)
        npc['activity']='swim' if npc['swimming'] else None

    def step(self,npc,now,dt,hours,players,showers):
        from village_maintenance import pedestrian_step
        w=self.world;row,part,_,home=self.visitors[npc['slot']]
        weather=w.village.weather
        beach=row['kind']=='beach'
        slot=abs(npc['slot'])
        # A cool but dry morning permits a short rest. Only warm, calm
        # daylight permits a swim and departure requires a nearby observer.
        if npc.get('volley'):
            self.match.step(npc,now,dt)
            return
        seat=npc.get('seat')
        min_temp=(5.,11.,3.,9.)[slot%4] if beach else 0.
        dry=(showers<(.35 if seat else .18) and weather.get('cover',0.)<.08
             and weather.get('wetness',0.)<.50)
        relax=(6.3+.23*(slot%4)<=hours%24<19.7-.25*(slot%3) and dry
               and weather.get('temperature',15.)>=min_temp-(1. if seat else 0.))
        npc['dailyRoutine']='leisure' if relax else 'walk'
        npc['dailyPlace']=row['id']
        near=any(math.hypot(p['position'][0]-npc['position'][0],p['position'][2]-npc['position'][2])<65 for p in players.values())
        swim_ok=(beach and near and relax and 8.<=hours%24<18.5 and showers<.08
                 and weather.get('temperature',15.)>=19. and weather.get('storm',0.)<.1
                 and not npc.get('injured_legs') and not npc.get('target')
                 and (npc.get('hit_at') is None or now-npc['hit_at']>=8.))
        if npc.get('publicSwim'):
            self.swim_step(npc,npc['publicSwim'],now,dt,swim_ok)
            return
        bar_ok=(beach and self.bar and near and relax and showers<.18 and weather.get('storm',0.)<.1
                and not npc.get('target') and now>=npc.get('_seatUnsafeUntil',0.))
        if npc.get('publicDrink') and self.bar.step(npc,now,dt,bar_ok):return
        if seat:
            npc['activity']='rest'
            if relax:npc.pop('publicStandAt',None)
            else:npc.setdefault('publicStandAt',now+.18*(slot%6))
            if now>=min(npc.get('publicStandAt',math.inf),npc.get('publicRestUntil',now)):
                # Preserve the first swimming trip on warm days. Alternate
                # later breaks without reserving loungers or queueing at the bar.
                if (bar_ok and (not swim_ok or npc.get('publicVisits',0)>1)
                        and now>=npc.get('drinkAfter',0.) and self.bar.visit(npc,now)):return
                if w.stand_resident(npc,now):
                    npc['publicRestAfter']=now+8.+(slot*5)%9
                    if swim_ok and now>=npc.get('publicSwimAfter',0.):
                        self.start_swim(npc,seat,now)
            return
        if not near:return

        if relax and 'publicRestAfter' not in npc:
            npc['publicRestAfter']=npc['publicPause']=now+.8*(slot%4)
        ready=relax and now>=npc.get('publicRestAfter',0.)
        # Wait out a passing shower under a real parasol. In a storm
        # continue inland instead of lingering under the canopy.
        shelter=None
        if (beach and weather.get('rain',0.)>=.18 and weather.get('storm',0.)<.2
                and now>=npc.get('publicCoverAfter',0.)):
            cover=self.shelters.get(part['id'])
            if cover and cover[0]['hp']>0:shelter=cover[1]
        choice=npc.get('publicChoice')
        if ready!=bool(choice) or bool(shelter)!=npc.get('publicCover',False) or not npc.get('publicPath'):
            if not ready and now<npc.get('publicPause',0.) and weather.get('storm',0.)<.2:
                face_pedestrian_goal(npc,1. if beach else row['aisle']-npc['position'][0],
                                     .15 if beach else (-3. if slot%2 else 3.),dt)
                return
            choice=self.choose_place(npc,now) if ready else None
            if ready and not choice:npc['publicRestAfter']=now+4.+slot%3
            npc.update(publicChoice=choice,publicCover=bool(shelter),
                       publicPath=self.route(npc,row,home,choice,shelter),publicStuck=0.)
            if not choice and not shelter:npc['publicTurn']=npc.get('publicTurn',0)+1
        path=npc['publicPath']
        while path and math.dist(npc['position'],path[0])<.055:path.pop(0)
        if path:
            pace=w.village.walking_pace(npc)*(.86+.045*(slot%4))
            moved=pedestrian_step(w,npc,path[0],dt,now,pace,avoid_npcs=True,search_budget=0)
            npc['publicStuck']=0. if moved else npc['publicStuck']+dt
            if npc['publicStuck']<.85:return
        elif choice:
            # One bounded seat validation per world tick, including the
            # checks along the body and the saved exit on the sloping sand.
            if self.last_seat_attempt==now:
                path.append(choice[1]);return
            self.last_seat_attempt=now
            if w.seat_resident(npc,choice[0],now):
                npc.pop('publicStandAt',None)
                visits=npc.get('publicVisits',0)+1
                duration=(35. if weather.get('temperature',15.)>=12. else 17.)+(slot*13+visits*7)%34
                if swim_ok and visits==1:duration=20.+2.8*(slot%4)
                elif npc.get('publicDrink'):
                    npc['publicDrink'].update(sip=now+1.,end=now+19.)
                    npc['drinkAfter']=now+125.+(slot%4)*8.
                elif bar_ok and now>=npc.get('drinkAfter',0.):
                    duration=18.+(4-npc['avatar']['beachOutfit'])*4.5
                npc.update(publicVisits=visits,publicChoice=None,publicRestUntil=now+duration,
                           activity='carryDrink' if npc.get('publicDrink') else 'rest')
                return
        if choice:
            # A person, vehicle or damaged fixture now blocks the approach.
            # Do not keep walking into it or compete for a player's seat.
            npc.setdefault('publicAvoid',{})[choice[0]['id']]=now+15.
            npc['publicChoice']=None
        elif shelter:
            npc['publicCoverAfter']=now+16.+slot%7
            if not path:npc['publicPause']=now+5.+slot%5
        else:npc['publicPause']=now+(1.6+.6*((slot+npc['publicTurn'])%4) if dry else .3)
        path.clear()
