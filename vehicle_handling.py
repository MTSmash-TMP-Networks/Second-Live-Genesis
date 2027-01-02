"""Lightweight deterministic arcade drivetrain and planar handling for the game."""
import math
from vehicle_dynamics import clear_body, handling, wheel_points, G

# Fictional game tuning, not specifications for the depicted real-world cars.
# max m/s, launch acceleration, lateral grip, redline, idle, wheelbase
PROFILES={
    'grand-tourer':(25.,6.0,1.00,6500.,850.,2.65),
    'ambulance':(22.,3.8,.85,4500.,800.,3.1),
    'tow-truck':(18.,2.7,.78,3500.,700.,3.9),
    'road-truck':(17.,2.6,.78,2900.,700.,3.02),
    'fire-engine':(21.,3.5,.80,3900.,725.,3.96),
    'muscle-coupe':(27.,7.1,.90,6200.,780.,2.72),
    'mustang-fastback':(26.,6.7,.88,6200.,780.,2.751),
    'luxury-suv':(22.,5.1,.91,5700.,750.,2.90),
    'mid-engine-supercar':(30.,8.0,1.12,7800.,950.,2.58),
    'boxy-off-roader':(20.,4.7,.84,5200.,800.,2.75),
}
GEARS=(1.,.66,.47,.35,.27)
MAX_SPEED=30.
REVERSE=6.

def clamp(v,lo,hi):return max(lo,min(hi,v))
def approach(v,target,delta):return v+clamp(target-v,-delta,delta)

def weather_grip(weather):
    """Arcade grip multiplier for the current road film, including the thaw."""
    if not weather:return 1.
    # Precipitation affects bare roads immediately. The accumulated film
    # keeps them slippery after it stops. Avoid counting slush twice.
    wet=clamp(max(weather.get('wetness',0.),.8*weather.get('rain',0.)),0.,1.)
    snow=clamp(max(weather.get('cover',0.),.7*weather.get('snow',0.)),0.,1.)
    freeze=clamp((2.-weather.get('temperature',10.))/4.,0.,1.)
    return 1.-max(wet*(.26+.13*freeze),.52*snow)

def profile(c):
    if c.get('kind')=='tank':return (12.5,3.6,1.05,2500.,800.,4.6)
    if c.get('assetModel')=='construction-excavator':return (2.4,2.1,1.15,2500.,800.,2.8)
    base=PROFILES.get(c.get('assetModel'),PROFILES['grand-tourer'])
    leak=c.get('crash')
    adhesion=c.get('weatherGrip',1.)
    if adhesion==1. and (not leak or not (leak['coolant'] or leak['oil'])):return base
    # The same six numbers seed browser prediction. Grip limits combined
    # braking and cornering at each tire, on top of its own surface material.
    top,launch,grip,red,idle,wheelbase=base
    if leak:
        top*=1.-.18*leak['coolant']-.12*leak['oil']
        launch*=1.-.12*leak['coolant']-.24*leak['oil']
    return top,launch*(.65+.35*adhesion),grip*adhesion,red,idle,wheelbase
def clear_tire_state(c):
    for key in ('wheelSkid','wheelSpin','wheelLock','wheelRoll','wheelSurface','skidRoad','steerAngle'):c.pop(key,None)

# Surface names also determine the material and height of the rendered track.
# These are original game tuning values, not copied from a commercial game.
SURFACE_GRIP={'asphalt':1.,'street':1.,'paving':.94,'yard':.95,'parking':.95,
              'gravel':.76,'dirt':.70,'path':.73,'grass':.58,'water':.25}
HARD_SURFACES=frozenset(('asphalt','street','paving','yard','parking'))

def update_tire_heat(c,spins,gas,surfaces,dt):
    if c.get('constructionMachine'):return
    heat=c.setdefault('wheelHeat',[0.]*4);burst=c.setdefault('wheelBurst',[False]*4)
    for i in range(4):
        heat[i]=clamp(heat[i]+dt*(spins[i]*gas*(.11 if surfaces[i] in HARD_SURFACES else .045)-.018),0.,1.)
        if heat[i]>=1. and not burst[i]:
            burst[i]=True;c['tireBurstSeq']=c.get('tireBurstSeq',0)+1

def cool_tires(c,dt):
    heat=c.get('wheelHeat')
    if heat and any(heat):
        for i in range(4):heat[i]=max(0.,heat[i]-.018*dt)

def tire_snapshot(c):
    contacts=c.get('wheelContact',[True]*4)
    active=not (c.get('airborne') or c.get('towed') or c.get('sinkingAt') is not None or c.get('hp',100)<=0)
    surfaces=c.get('wheelSurface')
    def masked(key):
        return [float(s) if active and contact and (not surfaces or surfaces[i]!='water') else 0.
                for i,(s,contact) in enumerate(zip(c.get(key,[0.]*4),contacts))]
    wheels=masked('wheelSkid')
    out={'wheelSkid':wheels,'wheelSpin':masked('wheelSpin'),'wheelLock':masked('wheelLock'),
         'skidRoad':bool(any(s>.08 and surface in HARD_SURFACES for s,surface in zip(wheels,surfaces)) if surfaces else c.get('skidRoad') and any(wheels))}
    out['wheelBurst']=list(c.get('wheelBurst',[False]*4))
    out['wheelHeat']=[round(v,3) for v in c.get('wheelHeat',[0.]*4)]
    if surfaces:out['wheelSurface']=surfaces[:]
    if 'wheelRoll' in c:
        out['wheelRoll']=[float(v) if active else 0. for v in c['wheelRoll']]
    if 'steerAngle' in c:out['steerAngle']=c['steerAngle']
    out['tireBurstSeq']=c.get('tireBurstSeq',0)
    return out

def reset_motion(c,preserve_body=False):
    clear_tire_state(c)
    c.pop('_yield',None)
    c.pop('_rejoin',None)
    c.pop('_checkOverlap',None)
    body={k:c[k] for k in ('pitch','roll') if k in c} if preserve_body and c.get('bodyPhysics') else {}
    if not preserve_body:clear_body(c)
    c.update(gear=0,rpm=profile(c)[4],engineLoad=0.,shiftLeft=0.,shiftLock=0.,
             directionHold=0.,sideSpeed=0.,yawRate=0.,slip=0.,pitch=0.,roll=0.,handbrake=False)
    c.pop('contactVelocity',None);c.pop('contactSpin',None)
    c.setdefault('shiftSeq',0)
    c.update(body)

def road_segments(doc):
    out=[]
    for r in doc.get('roads',[]):
        radius=r.get('width',6.)/2+.25
        for a,b in zip(r['points'],r['points'][1:]):
            dx,dz=b[0]-a[0],b[1]-a[1];ll=dx*dx+dz*dz
            if ll>1e-8:out.append((a[0],a[1],dx,dz,ll,radius))
    return out

def road_grip(segments,x,z):
    for ax,az,dx,dz,ll,r in segments:
        if x<ax+min(0.,dx)-r or x>ax+max(0.,dx)+r or z<az+min(0.,dz)-r or z>az+max(0.,dz)+r:continue
        t=clamp(((x-ax)*dx+(z-az)*dz)/ll,0.,1.)
        if (x-ax-t*dx)**2+(z-az-t*dz)**2<=r*r:return 1.
    return .69

class TireSurface:
    """Metric broad phase for the four wheel contacts.

    The authored road centerlines and pavement rectangles are indexed once,
    rather than searching every road for every wheel each simulation step.
    Water is still sampled from the live heightfield.
    """
    CELL=8.
    def __init__(self,doc,rects=()):
        self.bins={}
        self._town_roads=()
        self._town_entries=set()
        self._parking_entries=set()
        for road in doc.get('roads',()):
            width=road.get('width',6.)/2
            for a,b in zip(road['points'],road['points'][1:]):
                self.add_segment(a,b,width+.65,'gravel',1)
                self.add_segment(a,b,width,'asphalt',6)
        sites=doc.get('frontier',{}).get('sites',{})
        for key in ('base','power'):
            if key in sites:
                b,s=sites[key]['bounds']
                self.add_rect(b[0],b[2],s[0],s[2],'yard',5)
        for path in doc.get('paths',()):
            for a,b in zip(path,path[1:]):self.add_segment(a,b,.85,'dirt',2)
        for road in rects:
            surface={'street':'street','crosswalk':'street','walk':'paving','path':'path'}.get(road.get('kind'))
            if surface:self.add_rect(road['x']-road['w']/2,road['z']-road['d']/2,road['w'],road['d'],surface,7 if surface=='paving' else 5 if surface in HARD_SURFACES else 2)

    def add(self,bounds,entry):
        x,z,X,Z=bounds
        for i in range(math.floor(x/self.CELL),math.floor(X/self.CELL)+1):
            for j in range(math.floor(z/self.CELL),math.floor(Z/self.CELL)+1):
                self.bins.setdefault((i,j),[]).append(entry)

    def add_segment(self,a,b,radius,surface,priority):
        dx,dz=b[0]-a[0],b[1]-a[1];ll=dx*dx+dz*dz
        if ll<=1e-8:return
        self.add((min(a[0],b[0])-radius,min(a[1],b[1])-radius,max(a[0],b[0])+radius,max(a[1],b[1])+radius),
                 (priority,surface,(a[0],a[1],dx,dz,ll,radius*radius),None))

    def add_rect(self,x,z,w,d,surface='yard',priority=7):
        rect=(x,z,x+w,z+d)
        self.add(rect,(priority,surface,None,rect))

    def set_parking(self,bays):
        # The same painted footprint is used by browser tyre prediction.
        self._replace_rects(self._parking_entries,
            ((p[0],p[2],p[0]+s[0],p[2]+s[2]) for p,s in (b['bounds'] for b in bays)),
            'parking',8)

    def set_town_roads(self,roads):
        """Replace only the streets actually paved by this world's builders."""
        rects=tuple((r['x']-r['w']/2,r['z']-r['d']/2,r['x']+r['w']/2,r['z']+r['d']/2)
                    for r in roads if r.get('kind')=='street')
        if rects==self._town_roads:return
        # Edit the index at a construction milestone, keeping wheel queries
        # unchanged. An authored street might occupy the exact same rectangle.
        self._replace_rects(self._town_entries,rects,'asphalt',5)
        self._town_roads=rects

    def _replace_rects(self,entries,rects,surface,priority):
        if entries:
            for key,rows in list(self.bins.items()):
                rows[:]=[entry for entry in rows if id(entry) not in entries]
                if not rows:del self.bins[key]
            entries.clear()
        for rect in rects:
            entry=(priority,surface,None,rect)
            self.add(rect,entry)
            entries.add(id(entry))

    def at(self,x,z):
        result='grass';best=0
        for priority,surface,segment,rect in self.bins.get((math.floor(x/self.CELL),math.floor(z/self.CELL)),()):
            if priority<=best:continue
            if rect:
                hit=rect[0]<=x<=rect[2] and rect[1]<=z<=rect[3]
            else:
                ax,az,dx,dz,ll,r2=segment
                u=clamp(((x-ax)*dx+(z-az)*dz)/ll,0.,1.)
                hit=(x-ax-u*dx)**2+(z-az-u*dz)**2<=r2
            if hit:result=surface;best=priority
        return result

    def wheels(self,c,terrain,pos,yaw):
        a,b=math.cos(yaw),math.sin(yaw)
        pitch=c.get('pitch',0.) if c.get('bodyPhysics') else 0.
        roll=c.get('roll',0.) if c.get('bodyPhysics') else 0.
        cp,sp,cr,sr=math.cos(pitch),math.sin(pitch),math.cos(roll),math.sin(roll)
        result=[]
        for u,v in wheel_points(c):
            x=pos[0]+a*cr*u+b*(sp*sr*u+cp*v)
            z=pos[2]-b*cr*u+a*(sp*sr*u+cp*v)
            water=terrain.water(x,z)
            result.append('water' if water>0. and water>terrain.height(x,z)+.025 else self.at(x,z))
        return result


def transmission(c,speed,gas,dt,drive_direction=1):
    top,_,_,red,idle,_=profile(c)
    previous=int(c.get('gear',0));gear=previous;v=abs(speed)
    shift=max(0.,c.get('shiftLeft',0.)-dt);lock=max(0.,c.get('shiftLock',0.)-dt)
    if speed<-.12 or v<.12 and drive_direction<0:gear=-1
    elif v<.12 and gas<.03:gear=0
    elif gear<=0:gear=1
    if gear>0:
        gear=min(len(GEARS),gear);scale=red/(top*.23)
        coupled=v*scale*GEARS[gear-1]
        if lock<=0 and shift<=0:
            if gear<len(GEARS) and coupled>red*(.69+.22*gas):gear+=1
            elif gear>1 and coupled<red*(.34+.08*gas) and v*scale*GEARS[gear-2]<red*.80:gear-=1
        target=max(idle+gas*1250.*max(0.,1-v/5.),v*scale*GEARS[gear-1])
    elif gear<0:target=idle+v/REVERSE*(red*.70-idle)+gas*500.
    else:target=idle+gas*1600.
    if previous>0 and gear>0 and previous!=gear:
        shift=.23;lock=.52;c['shiftSeq']=c.get('shiftSeq',0)+1
    rpm=approach(c.get('rpm',idle),clamp(target,idle,red),dt*(14000. if shift>0 else 9500.))
    load=approach(c.get('engineLoad',0.),gas*(.22 if shift>0 else 1.),dt*4.)
    c.update(gear=gear,rpm=rpm,engineLoad=load,shiftLeft=shift,shiftLock=lock)
    return gear,rpm,shift

def tracked_step(c,throttle,turn,handbrake,dt,surface,emergency,grade):
    # Arcade crawler: slow travel, standing pivot, no passenger-car gearbox.
    clear_tire_state(c)
    old=c['speed'];yaw=c['yaw'];hp=clamp(c.get('hp',100)/100,0.,1.)
    condition=.35+.65*hp
    if c.get('fireAt') is not None:condition*=.45
    stop=emergency or handbrake or hp<=0
    tank=c.get('kind')=='tank'
    cap=((12.5 if throttle>=0 else 5.) if tank else (2.4 if throttle>=0 else 1.8))*condition
    target=0. if stop else throttle*cap
    gravity=1.1*grade/math.sqrt(1.+grade*grade)
    acceleration=(3.6 if tank else 2.1)*condition*(.85+.15*surface)
    rate=(7. if tank else 4.8) if stop or old*target<0 else max(.8,acceleration-max(0.,math.copysign(1.,target)*gravity))
    speed=approach(old,target,dt*rate*(.5+.5*c.get('weatherGrip',1.)))
    steer=approach(c.get('steer',0.),0. if stop else turn,dt*3.8)
    desired=0. if stop else -.68*steer*condition*(.85+.15*surface)*(1.-.24*min(1.,abs(speed)/2.4))
    yaw_rate=c.get('yawRate',0.)+(desired-c.get('yawRate',0.))*(1.-math.exp(-dt*12.))
    if stop:yaw_rate=0.
    delta=yaw_rate*dt;angle=math.atan2(math.sin(yaw+delta),math.cos(yaw+delta));mid=yaw+delta/2.
    load=0. if stop else min(1.,max(abs(throttle),abs(turn)*.65))
    c.update(steer=steer,sideSpeed=0.,yawRate=yaw_rate,slip=0.,pitch=0.,roll=0.,directionHold=0.,
             gear=-1 if speed<-.03 else 1 if speed>.03 or abs(turn)>.02 and not stop else 0,
             rpm=approach(c.get('rpm',800.),800.+1600.*load,dt*3600.),
             engineLoad=approach(c.get('engineLoad',0.),load,dt*4.),shiftLeft=0.,shiftLock=0.)
    return speed,angle,-math.sin(mid)*speed*dt,-math.cos(mid)*speed*dt,stop or abs(speed)<abs(old)-.025

def steering_angle(steer,speed,p):
    return steer*math.radians(p['steeringLock'])*(.94/(1.+(abs(speed)/12.)**1.5)+.06)

def tire_forces(c,old,candidate,steer_angle,brake,handbrake,gas,dt,surface,basegrip,wheelbase,emergency,surfaces=None,requested_drive=None,held_spin=False):
    """Independent game handling inspired by traction-budget arcade models.

    Front/rear axle force shares use the available grounded tire load. A
    combined longitudinal/lateral demand cannot exceed the grip circle.
    Longitudinal slip (lock/spin) and lateral contact motion, not the brake
    lamp or steering key, determine each grounded tire's visual skid state.
    This remains a planar arcade solver coupled to the existing 3D springs,
    not a full rigid-body tire or proprietary game implementation.
    """
    p=handling(c)
    contacts=c.get('wheelContact',[True]*4) if c.get('bodyPhysics') else [True]*4
    front=p['frontWeight']
    rear=1.-front
    a=(candidate-old)/dt
    transfer=clamp(-a*p['comHeight']/(G*wheelbase),-.13,.13)
    bias=clamp(p['tractionBias']+transfer,.18,.82)
    previous=c.get('wheelSkid',[0.]*4)
    # Keep numeric surface input backwards compatible for small test worlds.
    grip=[SURFACE_GRIP.get(s,surface) for s in surfaces] if surfaces is not None else [surface]*4
    surfaces=surfaces or ['asphalt' if surface>=.90 else 'grass']*4
    burst=c.get('wheelBurst',[False]*4)
    grip=[g*(.28 if burst[i] else 1.) for i,g in enumerate(grip)]
    capacities=[]
    for i,weight in enumerate((bias,bias,1.-bias,1.-bias)):
        loss=1.-(1.-p['tractionLoss'])*previous[i]
        capacities.append(G*basegrip*grip[i]*weight*.5*float(contacts[i])*loss)
    # Requested axle drive/braking distribution. The parking brake acts
    # predominantly at the rear; ordinary brakes use the configured bias.
    if brake:
        share=.10 if handbrake else p['brakeBias']
    elif p['drive']=='front':share=1.
    elif p['drive']=='rear':share=0.
    else:share=front
    demand=abs(a) if brake or gas>.02 else 0.
    long_req=[demand*share*.5]*2+[demand*(1.-share)*.5]*2
    raw_yaw=-candidate*math.tan(steer_angle)/wheelbase
    lateral_req=abs(candidate*raw_yaw)
    lat_req=[lateral_req*front*.5]*2+[lateral_req*rear*.5]*2
    scale=[min(1.,cap/max(1e-8,math.hypot(x,y))) for cap,x,y in zip(capacities,long_req,lat_req)]
    long_used=sum(x*k for x,k in zip(long_req,scale))
    speed=candidate if demand<=1e-8 else old+math.copysign(min(demand,long_used)*dt,a)
    # Limit cornering to actual available grip rather than applying a
    # scripted yaw at any speed. Preserve the existing steering smoothing.
    available=sum(y*k for y,k in zip(lat_req,scale))
    desired=-speed*math.tan(steer_angle)/wheelbase
    limit=min(available,basegrip*surface*8.3)/max(abs(speed),.12)
    desired=clamp(desired,-limit,limit)
    rate=c.get('yawRate',0.)+(desired-c.get('yawRate',0.))*(1.-math.exp(-dt*(9. if handbrake else 12.)))
    # An unequal adhesion budget can pull a car to one side. The moment
    # follows the longitudinal force imbalance, not a random steering error.
    # Limit this lightweight approximation so a curb crossing cannot snap yaw.
    if abs(speed)>.25 and (grip[0]!=grip[1] or grip[2]!=grip[3]):
        left=long_req[0]*scale[0]+long_req[2]*scale[2]
        right=long_req[1]*scale[1]+long_req[3]*scale[3]
        track=max(.6,abs(wheel_points(c)[1][0]-wheel_points(c)[0][0]))
        inertia=(wheelbase*wheelbase+track*track)/12.
        moment=(right-left)*track*.5*math.copysign(1.,a)
        rate+=clamp(moment/inertia*dt,-.10,.10)
    side=c.get('sideSpeed',0.)
    if abs(speed)<.12:rate=0.;side=0.
    delta=rate*dt
    # Normal rolling geometry: rear contact patch follows the road with
    # near-zero lateral velocity. Previously rotating the velocity vector
    # always produced a fake side slip, even in an ordinary gentle corner.
    rear_arm=wheelbase*front
    front_arm=wheelbase*rear
    target_side=-rear_arm*rate
    inertial=side*math.cos(delta)+speed*math.sin(delta)
    rear_control=clamp((scale[2]+scale[3])*.5,0.,1.)
    # When rear grip is exhausted let the actual momentum persist.
    blend=1.-math.exp(-dt*basegrip*surface*(2.5+13.*rear_control**2)*( .28 if handbrake else 1.))
    side=clamp(inertial+(target_side-inertial)*blend,-abs(speed)*.48,abs(speed)*.48)
    # Handbrake cornering: locked rear wheels lose lateral guidance while
    # the rolling front axle still generates a steering moment. Integrate
    # actual axle slip forces, not a scripted yaw multiplier. Use the same
    # grounded grip budget and preserve the incoming momentum on rotation.
    # No extra physics work for ordinary driving, crawlers or airborne cars.
    if handbrake and not emergency and abs(speed)>2.5 and any(contacts[:2]) and any(contacts[2:]):
        old_side=c.get('sideSpeed',0.)
        old_rate=c.get('yawRate',0.)
        front_contact=(old_side-front_arm*old_rate)*math.cos(steer_angle)-speed*math.sin(steer_angle)
        rear_contact=old_side+rear_arm*old_rate
        lateral_budget=[math.sqrt(max(0.,cap*cap-(req*k)**2))
                        for cap,req,k in zip(capacities,long_req,scale)]
        front_budget=sum(lateral_budget[:2])
        rear_budget=min(sum(lateral_budget[2:]),.22*sum(capacities[2:]))
        front_force=clamp(-front_contact*5.,-front_budget,front_budget)
        rear_force=clamp(-rear_contact*4.,-rear_budget,rear_budget)
        track=max(.6,abs(wheel_points(c)[1][0]-wheel_points(c)[0][0]))
        inertia=max(.8,(wheelbase*wheelbase+track*track)/12.)
        angular_acc=(-front_arm*front_force+rear_arm*rear_force)/inertia
        rate=clamp(old_rate+dt*(angular_acc-.65*old_rate),-1.6,1.6)
        delta=rate*dt
        # Apply the lateral acceleration then rotate into the new body
        # frame. Neither steering nor locking may add translational energy.
        lateral_velocity=old_side+(front_force+rear_force)*dt
        magnitude=math.hypot(speed,old_side)
        norm=math.hypot(speed,lateral_velocity)
        scale_v=min(1.,magnitude/max(1e-8,norm))
        v_new=(speed*math.cos(delta)-lateral_velocity*math.sin(delta))*scale_v
        side_new=(lateral_velocity*math.cos(delta)+speed*math.sin(delta))*scale_v
        speed=math.copysign(max(0.,math.copysign(1.,speed)*v_new),speed)
        side=clamp(side_new,-abs(speed)*.85,abs(speed)*.85)
    # Measure lateral contact velocity in each axle's own wheel direction.
    front_slip=abs((side-front_arm*rate)*math.cos(steer_angle)-speed*math.sin(steer_angle))
    rear_slip=abs(side+rear_arm*rate)
    skids=[];spins=[];locks=[];rolling=[]
    moving=max(abs(old),abs(speed))
    drive_share=1. if p['drive']=='front' else 0. if p['drive']=='rear' else front
    torque=max(0.,requested_drive if requested_drive is not None else demand)
    drive_demand=[torque*drive_share*.5]*2+[torque*(1.-drive_share)*.5]*2
    points=wheel_points(c)
    for i in range(4):
        axle=i//2;sliding=front_slip if axle==0 else rear_slip
        cap=capacities[i]
        ratio=math.hypot(long_req[i],lat_req[i])/max(.001,cap)
        long_ratio=long_req[i]/max(.001,cap)
        # A normal curve does not skid merely because the steering is at
        # full lock. The contact patch must also exceed its available grip.
        lateral=clamp((sliding-(.55+.055*abs(speed)))/1.8,0.,1.)*clamp((ratio-.92)/.30,0.,1.)
        lock=0.
        if brake and not emergency and moving>.85:
            if handbrake:
                if axle==1:lock=clamp((moving-.85)/1.8,0.,1.)
            else:lock=clamp((long_ratio-1.04)*2.6,0.,1.)*clamp((moving-.85)/1.5,0.,1.)
        spin=0.
        if (not brake or held_spin and drive_demand[i]>0.) and gas>.15 and not emergency:
            # Torque is measured before the adhesion cap. Wheelspin can
            # occur at launch, not just once the chassis exceeds 1.8 m/s.
            budget=math.sqrt(max(0.,cap*cap-min(cap,lat_req[i])**2))
            excess=drive_demand[i]-budget
            spin=clamp(excess/max(.30,cap*.65),0.,1.) if drive_demand[i]>budget*1.07 else 0.
        if not contacts[i] or surfaces[i]=='water':lateral=lock=spin=0.
        if burst[i]:spin=0. # no rubber smoke or fresh burnout wear on a bare rim
        skid=max(lateral if moving>1.8 else 0.,lock,spin)
        skids.append(skid);spins.append(spin);locks.append(lock)
        # Ground-relative tangential speed at each tire, including yaw,
        # and angular overspeed/lock. Renderer uses this instead of giving
        # every wheel the same chassis speed.
        u,v=points[i]
        longitudinal=speed+rate*u
        if axle==0:longitudinal=longitudinal*math.cos(steer_angle)+(side+rate*v)*math.sin(steer_angle)
        direction=-1. if speed<-.03 or speed<=.03 and c.get('gear',0)<0 else 1.
        rolling.append(clamp(longitudinal*(1.-lock)+direction*spin*(4.+.55*torque),-40.,55.))
    update_tire_heat(c,spins,gas,surfaces,dt)
    c.update(wheelSkid=skids,wheelSpin=spins,wheelLock=locks,wheelRoll=rolling,wheelSurface=list(surfaces),
             skidRoad=any(x>.08 and s in HARD_SURFACES for x,s in zip(skids,surfaces)),
             steerAngle=steer_angle,slip=max(skids),sideSpeed=side,yawRate=rate)

    return speed,side,rate,delta

def drive_step(c,throttle,turn,handbrake,dt,surface=1.,emergency=False,grade=0.,surfaces=None,crater=0.):
    """Advance power, tires and yaw once; caller sweeps the existing colliders."""
    if c.get('assetModel') in ('construction-excavator','titan-x01'):return tracked_step(c,throttle,turn,handbrake,dt,surface,emergency,grade)
    top,launch,grip,red,idle,wheelbase=profile(c)
    p=handling(c)
    if surfaces is not None:surface=sum(SURFACE_GRIP[s] for s in surfaces)/4.
    old=c['speed'];yaw=c['yaw'];v=abs(old)
    if c.get('bodyPhysics') and c.get('airborne'):
        # No tyre forces or steering corrections without road contact.
        # Preserve horizontal momentum, including a previous side slip.
        transmission(c,old,abs(throttle),dt,-1 if throttle<0 else 1)
        speed=old*math.exp(-dt*.025);side=c.get('sideSpeed',0.)*math.exp(-dt*.025)
        rate=c.get('yawRate',0.)*math.exp(-dt*.40);delta=rate*dt
        angle=math.atan2(math.sin(yaw+delta),math.cos(yaw+delta));mid=yaw+delta*.5
        clear_tire_state(c);cool_tires(c,dt)
        steer=approach(c.get('steer',0.),turn,dt*3.8)
        c.update(steer=steer,steerAngle=steering_angle(steer,old,p),yawRate=rate,sideSpeed=side,slip=0.)
        return speed,angle,(-math.sin(mid)*speed+math.cos(mid)*side)*dt,(-math.cos(mid)*speed-math.sin(mid)*side)*dt,False
    traction=clamp(c.get('traction',1.),0.,1.) if c.get('bodyPhysics') else 1.
    # Signed rise/run in the direction of the nose. Arcade gravity keeps
    # all healthy cars usable on the authored hills without a runway.
    grade=clamp(grade,-1.15,1.15)
    gravity=3.2*grade/math.sqrt(1.+grade*grade)
    condition=.35+.65*clamp(c.get('hp',100)/100,0.,1.)
    if c.get('fireAt') is not None:condition*=.45
    burst_count=sum(c.get('wheelBurst',()))
    # Limit limp-home speed, independent of undamaged engine output.
    if burst_count:condition*=max(.35,1.-.15*burst_count)
    limit=top*(.68+.32*surface)*condition
    brake=emergency or handbrake or throttle*old<-.07
    direction=-1 if throttle<0 else 1
    held_spin=handbrake and not emergency and throttle>.8 and v<1.4
    gas=abs(throttle) if not brake or held_spin else 0.
    requested_drive=0.
    hold=max(0.,c.get('directionHold',0.)-dt)
    gear,rpm,shift=transmission(c,old,gas,dt,direction)
    if brake:
        if held_spin:requested_drive=max(launch*condition*gas*1.22,16.*gas)
        rate=8. if emergency else 8.8 if handbrake else p['brakeDeceleration']*abs(throttle)
        speed=approach(old,0.,rate*dt)
        if abs(speed)<.02:
            speed=0.
            if throttle*old<0:hold=.16
    elif hold>0:
        speed=approach(old,0.,2.3*dt)
    elif gas>.02:
        torque=.68+.32*max(0.,1.-abs(rpm/red-.55)*1.8)
        ratio=GEARS[max(0,gear-1)] if gear>0 else .7
        cap=limit if direction>0 else REVERSE*condition
        force=launch*condition*torque*(ratio**.45)*gas*(.16 if shift>0 else 1.)
        force*=max(0.,1.-(v/max(.5,cap))**2)**.55
        # Clutch take-up supplies a short low-speed torque peak. Surface
        # friction limits the force at the tire, not the engine itself.
        force*=1.+.26*max(0.,(gas-.7)/.3)*max(0.,1.-v/4.)
        requested_drive=force
        force*=traction
        # Low-gear hill assist: extra torque when climbing, never on a
        # downhill or with a dead engine. Preserve flat-road tuning.
        force+=max(0.,direction*gravity)*gas*condition*.85*max(0.,1.-v/max(.5,cap))
        drag=.23+.8*(1.-surface)+.0018*v*v
        speed=old+(direction*(force-drag)-gravity)*dt
        if old*direction>=0:speed=direction*clamp(direction*speed,0.,max(v,cap))
        if v>cap:speed=approach(old,direction*cap,2.4*dt)
    else:
        speed=approach(old,0.,(1.45+.003*v*v)*dt)
        # Engine braking and hill hold prevent a parked car rolling away.
        if abs(old)>.25 and old*gravity<0:speed=math.copysign(min(limit if old>0 else REVERSE*condition,abs(speed)+abs(gravity)*.45*dt),old)
    if crater:speed=approach(speed,0.,crater*min(4.,v*.31)*dt)
    steer=approach(c.get('steer',0.),turn,(3.8 if abs(turn)>.01 else 5.2)*dt)
    steer_angle=steering_angle(steer,v,p)
    speed,side,yaw_rate,delta=tire_forces(c,old,speed,steer_angle,brake,handbrake,gas,dt,surface,grip,wheelbase,emergency,surfaces,requested_drive,held_spin)
    if max(c['wheelSpin'])>.05 and gas>.15:
        c['rpm']=approach(c['rpm'],max(c['rpm'],idle+(red-idle)*(.28+.55*max(c['wheelSpin']))*gas),dt*6500.)
    angle=math.atan2(math.sin(yaw+delta),math.cos(yaw+delta))
    roll=approach(c.get('roll',0.),clamp(speed*yaw_rate*.012,-.11,.11),dt*.9)
    pitch=approach(c.get('pitch',0.),clamp((speed-old)/dt*.012,-.09,.09),dt*.8)
    c.update(steer=steer,directionHold=hold)
    if not c.get('bodyPhysics'):c.update(roll=roll,pitch=pitch)
    mid=yaw+delta*.5
    dx=(-math.sin(mid)*speed+math.cos(mid)*side)*dt
    dz=(-math.cos(mid)*speed-math.sin(mid)*side)*dt
    return speed,angle,dx,dz,brake
