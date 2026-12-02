"""Lightweight deterministic arcade drivetrain and planar handling for the game."""
import math
from vehicle_dynamics import clear_body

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
def reset_motion(c,preserve_body=False):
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

def drive_step(c,throttle,turn,handbrake,dt,surface=1.,emergency=False,grade=0.):
    """Advance power, tires and yaw once; caller sweeps the existing colliders."""
    if c.get('assetModel')=='construction-excavator':return tracked_step(c,throttle,turn,handbrake,dt,surface,emergency,grade)
    top,launch,grip,red,idle,wheelbase=profile(c)
    old=c['speed'];yaw=c['yaw'];v=abs(old)
    if c.get('bodyPhysics') and c.get('airborne'):
        # No tyre forces or steering corrections without road contact.
        # Preserve horizontal momentum, including a previous side slip.
        transmission(c,old,abs(throttle),dt,-1 if throttle<0 else 1)
        speed=old*math.exp(-dt*.025);side=c.get('sideSpeed',0.)*math.exp(-dt*.025)
        rate=c.get('yawRate',0.)*math.exp(-dt*.40);delta=rate*dt
        angle=math.atan2(math.sin(yaw+delta),math.cos(yaw+delta));mid=yaw+delta*.5
        c.update(steer=approach(c.get('steer',0.),turn,dt*3.8),yawRate=rate,sideSpeed=side,slip=0.)
        return speed,angle,(-math.sin(mid)*speed+math.cos(mid)*side)*dt,(-math.cos(mid)*speed-math.sin(mid)*side)*dt,False
    traction=clamp(c.get('traction',1.),0.,1.) if c.get('bodyPhysics') else 1.
    contact=sum(c.get('wheelContact',[True]*4))/4 if c.get('bodyPhysics') else 1.
    # Signed rise/run in the direction of the nose. Arcade gravity keeps
    # all healthy cars usable on the authored hills without a runway.
    grade=clamp(grade,-1.15,1.15)
    gravity=3.2*grade/math.sqrt(1.+grade*grade)
    condition=.35+.65*clamp(c.get('hp',100)/100,0.,1.)
    if c.get('fireAt') is not None:condition*=.45
    grip*=surface*max(.25,contact);limit=top*(.68+.32*surface)*condition
    brake=emergency or handbrake or throttle*old<-.07
    direction=-1 if throttle<0 else 1
    gas=0. if brake else abs(throttle)
    hold=max(0.,c.get('directionHold',0.)-dt)
    gear,rpm,shift=transmission(c,old,gas,dt,direction)
    if brake:
        rate=(10.5 if emergency else 8.8 if handbrake else 10.)*(.65+.35*grip)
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
    steer_angle=steer*(.57/(1.+(v/12.)**1.5)+.035)
    desired=-speed*math.tan(steer_angle)/wheelbase
    lat_limit=grip*(10.5 if handbrake else 8.3)/max(abs(speed),2.)
    desired=clamp(desired,-lat_limit,lat_limit)
    yaw_rate=c.get('yawRate',0.)+(desired-c.get('yawRate',0.))*(1.-math.exp(-dt*(9. if handbrake else 12.)))
    side=c.get('sideSpeed',0.)
    if abs(speed)<.12:yaw_rate=0.;side=0.
    delta=yaw_rate*dt;angle=math.atan2(math.sin(yaw+delta),math.cos(yaw+delta))
    side=(side*math.cos(delta)+speed*math.sin(delta))*math.exp(-dt*grip*(1.9 if handbrake else 6.5))
    side=clamp(side,-abs(speed)*.40,abs(speed)*.40)
    slip=clamp(abs(side)/3.2+(abs(desired)>.01 and abs(desired*yaw_rate)>0)*max(0.,abs(speed*yaw_rate)/(grip*8.3)-.73)*.60,0.,1.)
    roll=approach(c.get('roll',0.),clamp(speed*yaw_rate*.012,-.11,.11),dt*.9)
    pitch=approach(c.get('pitch',0.),clamp((speed-old)/dt*.012,-.09,.09),dt*.8)
    c.update(steer=steer,sideSpeed=side,yawRate=yaw_rate,slip=slip,directionHold=hold)
    if not c.get('bodyPhysics'):c.update(roll=roll,pitch=pitch)
    mid=yaw+delta*.5
    dx=(-math.sin(mid)*speed+math.cos(mid)*side)*dt
    dz=(-math.cos(mid)*speed-math.sin(mid)*side)*dt
    return speed,angle,dx,dz,brake
