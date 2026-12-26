"""Server-owned 3D suspension for fictional road vehicles.

A lightweight sprung chassis: vertical translation plus pitch/roll inertia,
four independent terrain-height contacts, springs, dampers and bump stops.
Yaw and swept horizontal hull collisions remain with the existing traffic
solver. No proprietary game code and no external physics process.
"""
import json
import math
from functools import lru_cache
from pathlib import Path

G=9.81
RIDE=.085  # compatibility datum for the fitted original vehicle models
HANDLING=json.loads(Path(__file__).with_name('vehicle-handling.json').read_text('utf8'))
DYNAMIC_KEYS=('bodyPhysics','verticalSpeed','pitchRate','rollRate','wheelTravel',
              'wheelContact','airborne','traction','landSpeed')
ANGLE_LIMIT=.88  # enough tilt for the supported 1.15 rise/run driving grade

def clamp(x,a,b):return x if a<x<b else a if x<=a else b

def enabled(c):
    return c.get('assetModel') in HANDLING and not c.get('towed') and c.get('sinkingAt') is None

def handling(c):
    return HANDLING.get(c.get('assetModel'),HANDLING['grand-tourer'])

def clear_body(c):
    for k in DYNAMIC_KEYS:c.pop(k,None)

def _body_size(c,shape):
    if 'size' in shape:return shape['size']
    return c.get('width',1.95),c.get('height',1.65),c.get('length',4.8)

def wheel_points(c):
    shape=c.get('collisionShape') or {}
    points=shape.get('wheelPoints')
    if isinstance(points,list) and len(points)==4:return points
    w,_,l=_body_size(c,shape)
    half_track=w*.40;half_base=min(l*.39,handling(c)['wheelbase']/2)
    return [[-half_track,-half_base],[half_track,-half_base],[-half_track,half_base],[half_track,half_base]]

def heights(terrain,x,z,yaw,points,pitch=0.,roll=0.):
    # Project the actual tilted wheel plane (R_y R_x R_z, same as the
    # renderer), not the horizontal wheelbase. On a slope the old longer
    # horizontal lever arm overestimated front terrain height and lifted
    # the rear axle. The default unrotated plane remains useful for seeding.
    a,b=math.cos(yaw),math.sin(yaw)
    cp,sp,cr,sr=math.cos(pitch),math.sin(pitch),math.cos(roll),math.sin(roll)
    # The asphalt is visually at 0.12 m. Its collision voxels reach
    # 0.24 m, which is not the driving height. Only sample nearby slabs.
    bounds=getattr(terrain,'paving_bounds',None)
    sample=terrain.height
    if bounds and bounds[0]-4<x<bounds[2]+4 and bounds[1]-4<z<bounds[3]+4:
        def sample(px,pz):
            h=terrain.height(px,pz)
            for x0,z0,w,d in terrain.doc['drivePaving']:
                if x0<=px<=x0+w and z0<=pz<=z0+d:return max(h,.12-RIDE)
            return h
    ac,bc,ss=a*cr,b*cr,sp*sr
    result=[]
    for u,v in points:
        forward=ss*u+cp*v
        result.append(sample(x+ac*u+b*forward,z-bc*u+a*forward))
    return result

def body_angles(terrain,p,yaw,c):
    pts=wheel_points(c);h=heights(terrain,p[0],p[2],yaw,pts)
    wb=max(.6,(pts[2][1]+pts[3][1]-pts[0][1]-pts[1][1])/2)
    track=max(.6,(pts[1][0]+pts[3][0]-pts[0][0]-pts[2][0])/2)
    return clamp(math.atan((h[0]+h[1]-h[2]-h[3])/(2*wb)),-ANGLE_LIMIT,ANGLE_LIMIT),clamp(math.atan((h[1]+h[3]-h[0]-h[2])/(2*track)),-ANGLE_LIMIT,ANGLE_LIMIT)

def crater_resistance(c,craters):
    # Broken pavement or loose soil dissipates energy at grounded tires.
    # Keep a rolling car steerable and let a stopped car climb out on gas.
    x,_,z=c['position']
    depths=heights(craters,x,z,c['yaw'],wheel_points(c),c.get('pitch',0.),c.get('roll',0.))
    contacts=c.get('wheelContact',(True,)*4)
    return sum(min(1.,depth/.32) for depth,touch in zip(depths,contacts) if touch)*.25

@lru_cache(maxsize=64)
def _spring_setup(pts,size,mass,front_weight,frequency,damping):
    """Share only invariant coefficients, keyed by geometry and tuning values.

    Shapes and handling profiles may be edited in place. Never retain a live
    vehicle, its pose, or any sample of terrain that can be damaged or repaired.
    """
    omega=2*math.pi*frequency
    weights=(front_weight/2,)*2+((1-front_weight)/2,)*2
    zcom=sum(w*q[1] for w,q in zip(weights,pts));xcom=sum(w*q[0] for w,q in zip(weights,pts))
    w,body_h,l=size
    ix=mass*(l*l+body_h*body_h)/12;iz=mass*(w*w+body_h*body_h)/12
    springs=tuple((wx,wz,wx-xcom,wz-zcom,mass*w*G,mass*w*omega*omega,2*mass*w*omega*damping)
                  for (wx,wz),w in zip(pts,weights))
    return ix,iz,springs

def suspension_step(c,terrain,p,x,z,yaw,dt,long_acc=0.,lat_acc=0.,start_yaw=None):
    """Return a tentative position and independent body state; commit only
    after the existing authoritative collision sweep accepts the pose."""
    if not enabled(c):return [x,terrain.height(x,z)+RIDE,z],{}
    if dt<=1e-9:return p[:],save_body(c)
    h=handling(c);mass=h['mass'];pts=wheel_points(c)
    start_yaw=c.get('yaw',yaw) if start_yaw is None else start_yaw
    pitch=c.get('pitch',0.);roll=c.get('roll',0.)
    if not c.get('bodyPhysics'):pitch,roll=body_angles(terrain,p,start_yaw,c)
    vy=c.get('verticalSpeed',0.);pr=c.get('pitchRate',0.);rr=c.get('rollRate',0.)
    y=p[1]
    old_ground=heights(terrain,p[0],p[2],start_yaw,pts,pitch,roll)
    ground=heights(terrain,x,z,yaw,pts,pitch,roll)
    center=terrain.height(x,z);old_center=terrain.height(p[0],p[2])
    compression=h['compression'];droop=h['droop']
    size=tuple(_body_size(c,c.get('collisionShape') or {}))
    ix,iz,springs=_spring_setup(tuple(map(tuple,pts)),size,mass,h['frontWeight'],h['frequency'],h['damping'])
    count=max(1,math.ceil(dt/.0125));step=dt/count;land=0.
    pitch_decay=math.exp(-step*.55);roll_decay=math.exp(-step*.65);free_decay=math.exp(-step*.18)
    weight=mass*G
    long_torque=mass*h['comHeight']*clamp(long_acc,-12.,12.)
    lat_torque=mass*h['comHeight']*clamp(lat_acc,-10.,10.)
    travel=[0.]*4;contacts=[False]*4
    cp=math.cos(pitch);sp=math.sin(pitch);side=cp*math.sin(roll)
    up=max(.35,cp*math.cos(roll))
    yaw_change=math.atan2(math.sin(yaw-start_yaw),math.cos(yaw-start_yaw))
    unchanged=old_ground==ground
    for i in range(count):
        t=(i+1)/count
        # Refresh the projected contacts while the body rotates on a hill.
        # Ordinary flat-road traffic keeps the inexpensive interpolated path.
        if abs(pitch)+abs(roll)>.12:
            angle=start_yaw+yaw_change*t
            ground_now=heights(terrain,p[0]+(x-p[0])*t,p[2]+(z-p[2])*t,angle,pts,pitch,roll)
        elif unchanged:
            ground_now=ground
        else:
            ground_now=[a+(b-a)*t for a,b in zip(old_ground,ground)]
        fy=-weight;tx=tz=0.;support=0.
        for j,(wx,wz,dx,dz,rest,k,damper) in enumerate(springs):
            height=ground_now[j]
            ry=side*wx-sp*wz
            delta=RIDE+(height-y-ry)/up
            contact=delta>=-droop
            if contact:
                speed=vy-pr*dz+rr*dx
                force=clamp(rest+k*delta-damper*speed,0.,rest*5.)
                # Unilateral contacts: a wheel may push but never pull the
                # car towards the road when travelling over a convex crest.
                contact=force>1e-5
                if contact:
                    support+=force;fy+=force;tx-=force*dz;tz+=force*dx
            contacts[j]=contact
        load=clamp(support/weight,0.,1.)
        tx+=long_torque*load
        tz+=lat_torque*load
        pr=clamp((pr+tx/ix*step)*(pitch_decay if load>.01 else free_decay),-2.4,2.4)
        rr=clamp((rr+tz/iz*step)*(roll_decay if load>.01 else free_decay),-2.4,2.4)
        vy=clamp(vy+fy/mass*step,-22.,12.)
        previous_y=y;y+=vy*step
        pitch=clamp(pitch+pr*step,-ANGLE_LIMIT,ANGLE_LIMIT);roll=clamp(roll+rr*step,-ANGLE_LIMIT,ANGLE_LIMIT)
        if abs(pitch)>=ANGLE_LIMIT and pitch*pr>0:pr=0.
        if abs(roll)>=ANGLE_LIMIT and roll*rr>0:rr=0.
        # Hard suspension travel limits and a conservative underbody stop.
        # This is not a terrain-following clamp: only penetration below
        # the compressed suspension envelope triggers an upward impulse.
        if abs(pitch)+abs(roll)>.12:
            angle=start_yaw+yaw_change*t
            ground_now=heights(terrain,p[0]+(x-p[0])*t,p[2]+(z-p[2])*t,angle,pts,pitch,roll)
        cp=math.cos(pitch);sp=math.sin(pitch);side=cp*math.sin(roll)
        up=max(.35,cp*math.cos(roll))
        compressed=(RIDE-compression)*up
        floor=-math.inf
        for (wx,wz),height in zip(pts,ground_now):
            stop=height+compressed-(side*wx-sp*wz)-.035
            if stop>floor:floor=stop
        center_now=old_center*(1-t)+center*t
        floor=max(floor,center_now+RIDE-.12)
        if y<floor:
            land=max(land,max(0.,-vy));y=floor
            # A sharp lip compresses the suspension. Resolve penetration
            # fully, without converting all of it into a launch impulse.
            craters=getattr(terrain,'craters',None)
            cap=1.15 if craters and craters.height(x,z)>.01 else 5.5
            vy=max(0.,vy,clamp((floor-previous_y)/max(step,1e-6),0.,cap))
    # Re-evaluate the visual wheel positions at the accepted end pose.
    # Their rest model is calibrated to the historical .085 m datum.
    ground=heights(terrain,x,z,yaw,pts,pitch,roll)
    for j,((wx,wz),height) in enumerate(zip(pts,ground)):
        delta=RIDE+(height-y-(side*wx-sp*wz))/up
        travel[j]=clamp(delta,-droop,compression)
        contacts[j]=delta>=-droop and (contacts[j] or delta>=0.)
    driven=(0,1) if h['drive']=='front' else (2,3) if h['drive']=='rear' else (0,1,2,3)
    traction=sum(contacts[j] for j in driven)/len(driven)
    state={'bodyPhysics':True,'verticalSpeed':vy,'pitchRate':pr,'rollRate':rr,'pitch':pitch,'roll':roll,
           'wheelTravel':travel,'wheelContact':contacts,'airborne':not any(contacts),'traction':traction,'landSpeed':land}
    return [x,y,z],state

def above_terrain(c,terrain,p,yaw):
    # A true airborne body may pass above a steep grade, but not through
    # terrain. Grounded vehicles retain the existing cliff/slope guard.
    if not c.get('bodyPhysics') or not c.get('airborne'):return False
    ground=heights(terrain,p[0],p[2],yaw,wheel_points(c))
    return p[1]>=max(ground+[terrain.height(p[0],p[2])])+RIDE-.01

def save_body(c):
    return {k:c[k] for k in (*DYNAMIC_KEYS,'pitch','roll') if k in c}

def restore_body(c,state):
    clear_body(c);c.pop('pitch',None);c.pop('roll',None)
    c.update(state)

def snapshot_body(c):
    if not c or not c.get('bodyPhysics'):return {}
    return {k:c[k] for k in ('bodyPhysics','verticalSpeed','pitch','roll','wheelTravel','wheelContact','airborne','traction') if k in c}
