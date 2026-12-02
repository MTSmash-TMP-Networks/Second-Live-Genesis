"""Lightweight deterministic arcade drivetrain and planar handling for the game."""
import math
from vehicle_dynamics import clear_body, handling, G

# Fictional game tuning, not specifications for the depicted real-world cars.
# max m/s, launch acceleration, lateral grip, redline, idle, wheelbase
PROFILES={
    'grand-tourer':(25.,6.0,1.00,6500.,850.,2.65),
    'ambulance':(22.,3.8,.85,4500.,800.,3.1),
    'tow-truck':(18.,2.7,.78,3500.,700.,3.9),
    'muscle-coupe':(27.,7.1,.90,6200.,780.,2.72),
    'luxury-suv':(22.,5.1,.91,5700.,750.,2.90),
    'mid-engine-supercar':(30.,8.0,1.12,7800.,950.,2.58),
    'boxy-off-roader':(20.,4.7,.84,5200.,800.,2.75),
}
GEARS=(1.,.66,.47,.35,.27)
MAX_SPEED=30.
REVERSE=6.

def clamp(v,lo,hi):return max(lo,min(hi,v))
def approach(v,target,delta):return v+clamp(target-v,-delta,delta)
def profile(c):return (2.4,2.1,1.15,2500.,800.,2.8) if c.get('assetModel')=='construction-excavator' else PROFILES.get(c.get('assetModel'),PROFILES['grand-tourer'])
def clear_tire_state(c):
    for key in ('wheelSkid','skidRoad','steerAngle'):c.pop(key,None)

def tire_snapshot(c):
    contacts=c.get('wheelContact',[True]*4)
    skids=c.get('wheelSkid',[0.]*4)
    active=not (c.get('airborne') or c.get('towed') or c.get('sinkingAt') is not None or c.get('hp',100)<=0)
    wheels=[float(s) if active and contact else 0. for s,contact in zip(skids,contacts)]
    return {'wheelSkid':wheels,'skidRoad':bool(c.get('skidRoad') and any(wheels)),
            **({'steerAngle':c['steerAngle']} if 'steerAngle' in c else {})}

def reset_motion(c,preserve_body=False):
    clear_tire_state(c)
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
    cap=(2.4 if throttle>=0 else 1.8)*condition
    target=0. if stop else throttle*cap
    gravity=1.1*grade/math.sqrt(1.+grade*grade)
    acceleration=2.1*condition*(.85+.15*surface)
    rate=4.8 if stop or old*target<0 else max(.8,acceleration-max(0.,math.copysign(1.,target)*gravity))
    speed=approach(old,target,dt*rate)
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

def tire_forces(c,old,candidate,steer_angle,brake,handbrake,gas,dt,surface,basegrip,wheelbase,emergency):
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
    capacities=[]
    for axle,weight in enumerate((bias,1.-bias)):
        start=axle*2
        support=sum(contacts[start:start+2])*.5
        loss=1.-(1.-p['tractionLoss'])*max(previous[start:start+2])
        capacities.append(G*basegrip*surface*weight*support*loss)
    # Requested axle drive/braking distribution. The parking brake acts
    # predominantly at the rear; ordinary brakes use the configured bias.
    if brake:
        share=.10 if handbrake else p['brakeBias']
    elif p['drive']=='front':share=1.
    elif p['drive']=='rear':share=0.
    else:share=front
    demand=abs(a) if brake or gas>.02 else 0.
    long_req=[demand*share,demand*(1.-share)]
    raw_yaw=-candidate*math.tan(steer_angle)/wheelbase
    lateral_req=abs(candidate*raw_yaw)
    lat_req=[lateral_req*front,lateral_req*rear]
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
    rear_control=clamp(scale[1],0.,1.)
    # When rear grip is exhausted let the actual momentum persist.
    blend=1.-math.exp(-dt*basegrip*surface*(2.5+13.*rear_control**2)*( .28 if handbrake else 1.))
    side=clamp(inertial+(target_side-inertial)*blend,-abs(speed)*.48,abs(speed)*.48)
    # Measure lateral contact velocity in each axle's own wheel direction.
    front_slip=abs((side-front_arm*rate)*math.cos(steer_angle)-speed*math.sin(steer_angle))
    rear_slip=abs(side+rear_arm*rate)
    skids=[]
    moving=max(abs(old),abs(speed))
    for axle,sliding in enumerate((front_slip,rear_slip)):
        cap=capacities[axle]
        ratio=math.hypot(long_req[axle],lat_req[axle])/max(.001,cap)
        long_ratio=long_req[axle]/max(.001,cap)
        # Ordinary low-load corners and gentle service braking leave no
        # black marks. Require overload and actual contact-patch slide.
        lateral=clamp((sliding-(.55+.055*abs(speed)))/1.8,0.,1.)*clamp((ratio-.92)/.30,0.,1.)
        lock=0.
        if brake and not emergency and moving>2.8:
            if handbrake and axle==1:lock=clamp((moving-2.8)/4.,0.,1.)*.90
            else:lock=clamp((long_ratio-1.04)*2.6,0.,1.)
        spin=clamp((long_ratio-1.08)*2.2,0.,1.) if not brake and gas>.65 else 0.
        skid=max(lateral,lock,spin) if moving>1.8 else 0.
        skids.extend(skid if contacts[i] else 0. for i in (axle*2,axle*2+1))
    c.update(wheelSkid=skids,skidRoad=surface>=.90 and any(x>.08 for x in skids),
             steerAngle=steer_angle,slip=max(skids),sideSpeed=side,yawRate=rate)
    return speed,side,rate,delta

def drive_step(c,throttle,turn,handbrake,dt,surface=1.,emergency=False,grade=0.):
    """Advance power, tires and yaw once; caller sweeps the existing colliders."""
    if c.get('assetModel')=='construction-excavator':return tracked_step(c,throttle,turn,handbrake,dt,surface,emergency,grade)
    top,launch,grip,red,idle,wheelbase=profile(c)
    p=handling(c)
    old=c['speed'];yaw=c['yaw'];v=abs(old)
    if c.get('bodyPhysics') and c.get('airborne'):
        # No tyre forces or steering corrections without road contact.
        # Preserve horizontal momentum, including a previous side slip.
        transmission(c,old,abs(throttle),dt,-1 if throttle<0 else 1)
        speed=old*math.exp(-dt*.025);side=c.get('sideSpeed',0.)*math.exp(-dt*.025)
        rate=c.get('yawRate',0.)*math.exp(-dt*.40);delta=rate*dt
        angle=math.atan2(math.sin(yaw+delta),math.cos(yaw+delta));mid=yaw+delta*.5
        clear_tire_state(c)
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
    limit=top*(.68+.32*surface)*condition
    brake=emergency or handbrake or throttle*old<-.07
    direction=-1 if throttle<0 else 1
    gas=0. if brake else abs(throttle)
    hold=max(0.,c.get('directionHold',0.)-dt)
    gear,rpm,shift=transmission(c,old,gas,dt,direction)
    if brake:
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
        force=launch*condition*surface*torque*(ratio**.45)*gas*(.16 if shift>0 else 1.)*traction
        force*=max(0.,1.-(v/max(.5,cap))**2)**.55
        # Low-gear hill assist: extra torque when climbing, never on a
        # downhill or with a dead engine. Preserve flat-road tuning.
        force+=max(0.,direction*gravity)*gas*condition*.85*max(0.,1.-v/max(.5,cap))
        drag=.23+.0018*v*v
        speed=old+(direction*(force-drag)-gravity)*dt
        if old*direction>=0:speed=direction*clamp(direction*speed,0.,max(v,cap))
        if v>cap:speed=approach(old,direction*cap,2.4*dt)
    else:
        speed=approach(old,0.,(1.45+.003*v*v)*dt)
        # Engine braking and hill hold prevent a parked car rolling away.
        if abs(old)>.25 and old*gravity<0:speed=math.copysign(min(limit if old>0 else REVERSE*condition,abs(speed)+abs(gravity)*.45*dt),old)
    steer=approach(c.get('steer',0.),turn,(3.8 if abs(turn)>.01 else 5.2)*dt)
    steer_angle=steering_angle(steer,v,p)
    speed,side,yaw_rate,delta=tire_forces(c,old,speed,steer_angle,brake,handbrake,gas,dt,surface,grip,wheelbase,emergency)
    angle=math.atan2(math.sin(yaw+delta),math.cos(yaw+delta))
    roll=approach(c.get('roll',0.),clamp(speed*yaw_rate*.012,-.11,.11),dt*.9)
    pitch=approach(c.get('pitch',0.),clamp((speed-old)/dt*.012,-.09,.09),dt*.8)
    c.update(steer=steer,directionHold=hold)
    if not c.get('bodyPhysics'):c.update(roll=roll,pitch=pitch)
    mid=yaw+delta*.5
    dx=(-math.sin(mid)*speed+math.cos(mid)*side)*dt
    dz=(-math.cos(mid)*speed-math.sin(mid)*side)*dt
    return speed,angle,dx,dz,brake
