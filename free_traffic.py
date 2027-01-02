"""Authoritative, arcade-style fictional vehicle traffic for Free World."""
import math
import free_terrain as _terrain
from bisect import bisect_left
from functools import lru_cache
from game_accounts import DEFAULT_AVATAR
from world_capture import CaptureError
from village_structure import prism_overlap, walker_overlap, prism_ray
from traffic_flow import TrafficFlow, TaxiApproach, overtaking
from vehicle_handling import MAX_SPEED, REVERSE, drive_step, reset_motion, transmission, road_segments, road_grip, clear_tire_state, tire_snapshot, TireSurface, cool_tires, weather_grip
from vehicle_dynamics import HANDLING, enabled as body_enabled, suspension_step, above_terrain, snapshot_body, save_body, restore_body, wheel_points, RIDE, crater_resistance

try:
    import _server_geometry as _kernels
except ImportError:
    _kernels = None

STEP=.05
WIDTH=1.95
LENGTH=4.8
HEIGHT=1.65
# Fictional gameplay timing, not a physical combustion model.
FIRE_SECONDS=6.0
WRECK_FIRE_SECONDS=12.0
FIRE_HP=15
SINK_SECONDS=4.5
SINK_RECYCLE_SECONDS=60.
EXCAVATOR='construction-excavator'
# The door opens, the original driver is moved out, then the new driver
# finishes boarding. Always use authoritative wall-clock seconds.
TAKEOVER_SECONDS=2.25
EJECTION_SECONDS=3.25

class SolidIndex(list):
    """Exact X/Z broad phase with incremental membership after scene edits.

    The list remains in current authoritative source order, including for
    direct iteration. Bin memberships are stable IDs when all rows provide
    unique identifiers; otherwise the original positional implementation
    remains available without relying on fabricated identities.
    """
    CELL=8.
    def __init__(self,rows,previous=None):
        super().__init__(rows)
        self.rebuild(previous)

    @classmethod
    def _span(cls,box):
        x0,z0,x1,z1=box
        return (math.floor(x0/cls.CELL),math.floor(x1/cls.CELL),
                math.floor(z0/cls.CELL),math.floor(z1/cls.CELL))

    @staticmethod
    def _cells(span):
        x0,x1,z0,z1=span
        for x in range(x0,x1+1):
            for z in range(z0,z1+1):
                yield (x,z)

    def rebuild(self,previous=None):
        self._candidate_cache={}
        self.bounds=[]
        identifiers=[]
        for i,row in enumerate(self):
            b,s=row['bounds'] if isinstance(row,dict) else row
            self.bounds.append((b[0],b[2],b[0]+s[0],b[2]+s[2]))
            identifiers.append(row.get('id') if isinstance(row,dict) else None)
        self._stable=all(type(ident) in (str,int) for ident in identifiers) and len(set(identifiers))==len(identifiers)
        self._changed_cells=0
        if not self._stable:
            self.bins={}
            for i,box in enumerate(self.bounds):
                for cell in self._cells(self._span(box)):
                    self.bins.setdefault(cell,[]).append(i)
            self._by_id={};self._order={};self._spans={}
            return
        self._by_id=dict(zip(identifiers,self))
        self._order={ident:i for i,ident in enumerate(identifiers)}
        if not isinstance(previous,SolidIndex) or not previous._stable or not hasattr(previous,'_spans'):
            self._spans={ident:self._span(box) for ident,box in zip(identifiers,self.bounds)}
            self.bins={}
            for ident,span in self._spans.items():
                for cell in self._cells(span):
                    self.bins.setdefault(cell,[]).append(ident)
            return
        # The vast majority of exterior geometry survives every door motion.
        # Compare exact bounds with the old positional lookup, then compute
        # grid spans only for added/moved rows. Never reuse live row contents.
        self._spans={}
        old_order=previous._order;old_bounds=previous.bounds;old_spans=previous._spans
        changed=set(old_spans)-self._order.keys()
        for ident,box in zip(identifiers,self.bounds):
            i=old_order.get(ident)
            if i is not None and old_bounds[i]==box:
                self._spans[ident]=old_spans[ident]
                continue
            span=self._span(box);self._spans[ident]=span
            if old_spans.get(ident)!=span:changed.add(ident)
        self.bins=previous.bins.copy()
        updates={}
        for ident in changed:
            old=previous._spans.get(ident)
            new=self._spans.get(ident)
            if old is not None:
                for cell in self._cells(old):
                    if cell not in updates:updates[cell]=set(self.bins.get(cell,()))
                    updates[cell].discard(ident)
            if new is not None:
                for cell in self._cells(new):
                    if cell not in updates:updates[cell]=set(self.bins.get(cell,()))
                    updates[cell].add(ident)
        for cell,ids in updates.items():
            if ids:self.bins[cell]=tuple(sorted(ids,key=self._order.__getitem__))
            else:self.bins.pop(cell,None)
        self._changed_cells=len(updates)
        if not changed and self._order==old_order:
            # Candidate tuples refer only to row indices and occupied cells,
            # never cached overlaps. Reuse them even when HP or the exact
            # bounds inside a cell changed; nearby() uses the fresh bounds.
            self._candidate_cache=previous._candidate_cache.copy()

    def __setitem__(self,key,value):
        super().__setitem__(key,value)
        self.rebuild()

    def nearby(self,x0,z0,x1,z1):
        span=self._span((x0,z0,x1,z1))
        candidates=self._candidate_cache.get(span)
        if candidates is None:
            # Consecutive suspension probes and NPC steps share grid cells,
            # never exact contacts. Keep indices in the original source order.
            ids=set()
            for cell in self._cells(span):
                ids.update(self.bins.get(cell,()))
            candidates=tuple(sorted(self._order[k] for k in ids)) if self._stable else tuple(sorted(ids))
            if len(candidates)<=512:
                if len(self._candidate_cache)>=96:self._candidate_cache.clear()
                self._candidate_cache[span]=candidates
        bounds=self.bounds
        return [self[i] for i in candidates if bounds[i][0]<=x1 and bounds[i][2]>=x0
                and bounds[i][1]<=z1 and bounds[i][3]>=z0]

class HospitalSolidIndex(SolidIndex):
    """Conservative 3D broad phase. Multi-floor parts occupy every touched band."""
    FLOOR_BAND=4.
    def rebuild(self,previous=None):
        super().rebuild(previous)
        self.volume_bins={}
        self._volume_cache={}
        self.heights=[]
        for i,row in enumerate(self):
            b,d=row['bounds'] if isinstance(row,dict) else row
            self.heights.append((b[1],b[1]+d[1]))
            for x,z in self._cells(self._span(self.bounds[i])):
                for y in range(math.floor(b[1]/self.FLOOR_BAND),math.floor((b[1]+d[1])/self.FLOOR_BAND)+1):
                    self.volume_bins.setdefault((x,y,z),[]).append(i)
        self.extent=(min(v[0] for v in self.bounds),min(v[1] for v in self.bounds),
                     max(v[2] for v in self.bounds),max(v[3] for v in self.bounds)) if self.bounds else None

    def without_destroyed(self,parts):
        """Compact an existing index after a batch of confirmed removals.

        X/Z cells store stable IDs. Floor cells store list offsets, so
        compact their offsets with the same mapping as the geometry lists.
        No earlier query or cached index can see its memberships change.
        """
        if not self._stable or not parts or len(parts)>=len(self):
            return None
        removed = {p['id'] for p in parts}
        if len(removed)!=len(parts) or any(
                self._by_id.get(p['id']) is not p or p.get('hp',100)>0 for p in parts):
            return None
        new=HospitalSolidIndex.__new__(HospitalSolidIndex)
        list.__init__(new,self)
        new.bounds=self.bounds.copy()
        new.heights=self.heights.copy()
        new._stable=True
        new._by_id=self._by_id.copy()
        new._spans=self._spans.copy()
        new.extent=self.extent  # Conservative after removals.
        new._candidate_cache={}
        new._volume_cache={}
        changed=set()
        for ident in removed:
            del new._by_id[ident]
            changed.update(self._cells(new._spans.pop(ident)))
        # _by_id follows original insertion order, including door updates.
        new._order={ident:i for i,ident in enumerate(new._by_id)}
        new._changed_cells=len(changed)
        new.bins=self.bins.copy()
        for cell in changed:
            ids=[key for key in self.bins[cell] if key not in removed]
            if ids:new.bins[cell]=ids
            else:del new.bins[cell]
        remap=[new._order.get(ident) for ident in self._by_id]
        for i in sorted((self._order[ident] for ident in removed),reverse=True):
            del new[i],new.bounds[i],new.heights[i]
        new.volume_bins={}
        for cell,indices in self.volume_bins.items():
            kept=[remap[i] for i in indices if remap[i] is not None]
            if kept:new.volume_bins[cell]=kept
        return new

    def moved_doors(self,ids):
        """Copy only affected memberships for in-place native leaf motion.

        Layout replacements and destroyed or restored parts still use a full
        rebuild. A door animation never adds, deletes or reorders live rows.
        """
        if not self._stable or not ids or any(
                ident not in self._order or not self._by_id[ident].get('doorLeaf')
                or self._by_id[ident].get('hp',100)<=0 for ident in ids):
            return None
        new=HospitalSolidIndex.__new__(HospitalSolidIndex)
        list.__init__(new,self)
        new._stable=True
        new._order=self._order
        new._by_id=self._by_id
        new.bounds=self.bounds.copy()
        new.heights=self.heights.copy()
        new._spans=self._spans.copy()
        new.bins=self.bins.copy()
        new.volume_bins=self.volume_bins.copy()
        new._candidate_cache={}
        new._volume_cache={}
        new.extent=self.extent
        new._changed_cells=0
        def volume(span,heights):
            low,high=(math.floor(v/self.FLOOR_BAND) for v in heights)
            return {(x,y,z) for x,z in self._cells(span) for y in range(low,high+1)}
        def move(bins,before,after,key):
            for cell in before-after:
                updated=[k for k in bins[cell] if k!=key]
                if updated:bins[cell]=updated
                else:del bins[cell]
            for cell in after-before:bins[cell]=[*bins.get(cell,()),key]
        for ident in ids:
            i=self._order[ident]
            b,d=self[i]['bounds']
            rect=(b[0],b[2],b[0]+d[0],b[2]+d[2])
            span=self._span(rect)
            heights=(b[1],b[1]+d[1])
            before=self._spans[ident]
            move(new.bins,set(self._cells(before)),set(self._cells(span)),ident)
            move(new.volume_bins,volume(before,self.heights[i]),volume(span,heights),i)
            new._changed_cells+=len(set(self._cells(before))^set(self._cells(span)))
            new.bounds[i]=rect
            new.heights[i]=heights
            new._spans[ident]=span
            # This quick rejection box may safely be conservative.
            x,z,x1,z1=new.extent
            new.extent=(min(x,rect[0]),min(z,rect[1]),max(x1,rect[2]),max(z1,rect[3]))
        return new

    def nearby_volume(self,b,d,pad=0.):
        x0,z0,x1,z1=b[0]-pad,b[2]-pad,b[0]+d[0]+pad,b[2]+d[2]+pad
        box=self.extent
        if not box or x1<box[0] or z1<box[1] or x0>box[2] or z0>box[3]:return []
        y0,y1=b[1]-pad,b[1]+d[1]+pad
        span=self._span((x0,z0,x1,z1))
        low,high=math.floor(y0/self.FLOOR_BAND),math.floor(y1/self.FLOOR_BAND)
        key=(span,low,high)
        candidates=self._volume_cache.get(key)
        if candidates is None:
            ids=set()
            for x,z in self._cells(span):
                for y in range(low,high+1):
                    ids.update(self.volume_bins.get((x,y,z),()))
            candidates=tuple(sorted(ids))
            if len(candidates)<=1024:
                if len(self._volume_cache)>=64:self._volume_cache.clear()
                self._volume_cache[key]=candidates
        bounds,heights=self.bounds,self.heights
        return [self[i] for i in candidates if bounds[i][0]<=x1 and bounds[i][2]>=x0
                and bounds[i][1]<=z1 and bounds[i][3]>=z0 and heights[i][0]<=y1 and heights[i][1]>=y0]


class ZonedSolidIndex(SolidIndex):
    """Compatibility list over independent exterior and hospital broad phases.

    Exact source ordering, geometry and X/Z overlap semantics are preserved.
    A query outside the hospital never scans its floor/room bins. The list
    view remains available for legacy full-world operations.
    """
    def __init__(self,exterior,hospital):
        self.zones=(exterior,hospital)
        list.__init__(self,exterior)
        list.extend(self,hospital)
        self._stable=all(z._stable for z in self.zones)
        self._changed_cells=sum(z._changed_cells for z in self.zones)

    def nearby(self,x0,z0,x1,z1):
        exterior,hospital=self.zones
        result=exterior.nearby(x0,z0,x1,z1)
        if hospital:
            result.extend(hospital.nearby(x0,z0,x1,z1))
        return result

    def nearby_volume(self,b,d,pad=0.):
        exterior,hospital=self.zones
        result=exterior.nearby(b[0]-pad,b[2]-pad,b[0]+d[0]+pad,b[2]+d[2]+pad)
        if hasattr(hospital,'nearby_volume'):
            result.extend(hospital.nearby_volume(b,d,pad))
        else:
            result.extend(hospital.nearby(b[0]-pad,b[2]-pad,b[0]+d[0]+pad,b[2]+d[2]+pad))
        return result

    def replace_from(self,other):
        list.__setitem__(self,slice(None),other)
        self.zones=other.zones
        self._stable=other._stable
        self._changed_cells=other._changed_cells

    def __setitem__(self,key,value):
        # Legacy explicit mutation must never leave the zone indices stale.
        list.__setitem__(self,key,value)
        self.zones=(SolidIndex(self),SolidIndex(()))
        self._stable=self.zones[0]._stable
        self._changed_cells=self.zones[0]._changed_cells


def nearby_solids(rows,b,s,pad=0.):
    if isinstance(rows,SolidIndex):
        return rows.nearby(b[0]-pad,b[2]-pad,b[0]+s[0]+pad,b[2]+s[2]+pad)
    return rows

def nearby_collision_volume(rows,b,s,pad=0.):
    # Only use this for exact body overlap, not terrain support or proximity.
    if hasattr(rows,'nearby_volume'):return rows.nearby_volume(b,s,pad)
    return nearby_solids(rows,b,s,pad)


def vehicle_dimensions(c=None):
    if c and c.get('collisionShape'):return tuple(c['collisionShape']['size'])
    return (c['width'],c['height'],c['length']) if c and (c.get('constructionMachine') or c.get('serviceMachine')) else (WIDTH,HEIGHT,LENGTH)

def vehicle_base(c=None):
    if c and c.get('collisionShape'):return c['collisionShape']['base']
    return -.07 if c and c.get('constructionMachine') else .12

def service_vehicle_shape(world,key):
    model='tow-truck' if key=='tow-service' else 'ambulance'
    w,h,l=(2.5,2.65,6.6) if key=='tow-service' else (2.25,2.65,4.8)
    shape=getattr(world,'native_buildings',{}).get('vehicles',{}).get(model)
    if shape:w,h,l=shape['size']
    return {'id':key,'assetModel':model,'serviceMachine':True,'width':w,'height':h,'length':l,
            **({'collisionShape':shape} if shape else {})}

def signal_powered(c):
    return bool(c and c.get('owner') is not None and c['hp']>0 and not c.get('towed') and
                c.get('fireAt') is None and c.get('sinkingAt') is None and c.get('explodedAt') is None)

def reset_signals(c):
    c.pop('hornHeld',None)
    c.pop('hornPulseUntil',None)
    if c.get('fireEngine'):c.update(water=False,waterTarget=None,soaking=None)
    if c.get('police') or c.get('serviceMachine') or c.get('fireEngine'):c.update(blueLight=False,siren=False)
    if c['id']=='tow-service':c['amberLight']=False

def vehicle_signals(c,key,now):
    # Manual switches belong to one driver's turn. Automatic service
    # lights continue to follow the dispatch phase in the renderer.
    powered=signal_powered(c)
    horn=powered and now-c.get('inputAt',-math.inf)<.8 and (
        c.get('hornHeld',False) or now<c.get('hornPulseUntil',-math.inf))
    if key=='tow-service':
        return {'horn':horn,'amberLight':powered and c.get('amberLight',False),
                'blueLight':False,'siren':False}
    if c and c.get('fireEngine'):
        crew=c.get('fireDuty') and c.get('npc') and c['hp']>0 and c.get('fireAt') is None
        spraying=crew or (powered and c.get('water') and now-c['inputAt']<.8)
        return {'horn':horn,'fireEngine':True,'fireDuty':c['fireDuty'],
                'waterTarget':c.get('waterTarget') if spraying else None,
                'blueLight':bool((powered or crew) and c['blueLight']),
                'siren':bool((powered or crew) and c['siren'])}
    if key=='ambulance' or c.get('police'):
        duty=c and (c.get('stationDuty') or c.get('patrol') and c.get('patrolTarget'))
        powered=powered or bool(duty and (c.get('npc') or c.get('patrolDriverOut'))
                                and c['hp']>0 and not c.get('towed') and c.get('fireAt') is None)
        return {'horn':horn,'blueLight':powered and c.get('blueLight',False),'siren':powered and c.get('siren',False)}
    return {'horn':horn}

def _hull_key(hull):
    # Native models already own immutable points. Other callers can edit
    # their hulls in place, even when a tuple contains mutable point lists.
    if _kernels is not None:return _kernels.hull_key(hull)
    if type(hull) is tuple:
        for point in hull:
            if type(point) is not tuple:break
        else:return hull
    return tuple(map(tuple,hull))

def _outline(vehicle,size=None):
    hull=(vehicle.get('collisionShape') or {}).get('hull') if vehicle else None
    if hull:return _hull_key(hull)
    if size is None:w,_,l=vehicle_dimensions(vehicle)
    else:w,l=size
    return ((-w/2,-l/2),(w/2,-l/2),(w/2,l/2),(-w/2,l/2))

def footprint(position,yaw,vehicle=None,size=None):
    hull=_outline(vehicle,size)
    return list(_project_outline(position[0],position[2],yaw,hull))

# Poses change on every physics step. Keep enough for repeated probes of
# the current fleet, not thousands of old orientations and their vertices.
@lru_cache(maxsize=128)
def _project_outline(px,pz,yaw,hull):
    # Static traffic and repeated bumper probes share exact world contours.
    # Keep mutable input rows and the public result list outside the cache.
    c,s=math.cos(yaw),math.sin(yaw)
    return tuple((px+x*c+z*s,pz-x*s+z*c) for x,z in hull)

@lru_cache(maxsize=256)
def _outline_bounds(px,pz,yaw,hull):
    # The broad phase needs only the extents. Avoid allocating and retaining
    # a polygon per look-ahead probe. Keep the exact footprint arithmetic.
    c,s=math.cos(yaw),math.sin(yaw)
    if _kernels is not None:return _kernels.outline_bounds(px,pz,c,s,hull)
    x0=z0=math.inf;x1=z1=-math.inf
    for x,z in hull:
        u=px+x*c+z*s;v=pz-x*s+z*c
        if u<x0:x0=u
        if u>x1:x1=u
        if v<z0:z0=v
        if v>z1:z1=v
    return x0,z0,x1-x0,z1-z0

def planar_manifold(a,b):
    # Collision detection, damage and pushing ask for the same contact.
    # The complete transformed polygons include every change in the hull,
    # orientation and position. Argument order determines the normal.
    return _planar_manifold(tuple(map(tuple,a)),tuple(map(tuple,b)))

def _planar_span(points,nx,nz):
    if _kernels is not None:return _kernels.hull_span(points,nx,nz)
    lo=math.inf;hi=-math.inf
    for x,z in points:
        v=nx*x+nz*z
        if v<lo:lo=v
        if v>hi:hi=v
    return lo,hi

@lru_cache(maxsize=128)
def _planar_manifold(a,b):
    # Separating-axis contact from the actual convex outlines. An empty
    # gap, however small, cannot transfer momentum. Return the shortest
    # translation out of the contacted body, including containment.
    best=None
    for polygon in (a,b):
        for i,(x,z) in enumerate(polygon):
            xx,zz=polygon[(i+1)%len(polygon)]
            nx,nz=zz-z,x-xx;length=math.hypot(nx,nz)
            if length<1e-8:continue
            nx/=length;nz/=length
            amin,amax=_planar_span(a,nx,nz);bmin,bmax=_planar_span(b,nx,nz)
            left=amax-bmin;right=bmax-amin
            if left<=1e-8 or right<=1e-8:return None
            hit=(left,(-nx,-nz)) if left<right else (right,(nx,nz))
            if best is None or hit[0]<best[0]:best=hit
    return best

def service_contact(first,p,yaw,service):
    if not service or not service.station or getattr(service,'manualCar',None):return False
    shape=service.collision_shape
    if first and first.get('id')==shape['id']:return False
    # The body-state overlay contains only suspension fields. Reject distant
    # services by the very same conservative bound as car_intersects, before
    # allocating an overlay dictionary on every pedestrian/vehicle probe.
    q=service.position
    reach=_chassis_reach(*vehicle_dimensions(first))+_chassis_reach(*vehicle_dimensions(shape))+.12
    if abs(q[0]-p[0])>reach or abs(q[2]-p[2])>reach:return False
    return car_intersects(p,yaw,q,service.yaw,first,{**shape,**getattr(service,'bodyState',{})})

def vehicle_condition(c):
    if c.get('sinkingAt') is not None:
        if c.get('sunkAt') is None:return 'sinking'
        return 'submerged' if c.get('sinkDepth',0.)>=vehicle_dimensions(c)[1]+.12 else 'flooded'
    if c.get('explodedAt') is not None:return 'exploded'
    if c.get('fireAt') is not None:return 'burning'
    if c['hp']<=30:return 'heavy-smoke'
    if c['hp']<=55:return 'smoke'
    if c['hp']<100:return 'damaged'
    return 'normal'

def clamp(v,lo,hi):return max(lo,min(hi,v))
def approach(v,target,delta):return v+clamp(target-v,-delta,delta)
def wrap(v):return math.atan2(math.sin(v),math.cos(v))
def need(ok,message,status=409):
    if not ok:raise CaptureError(message,status)

def local_point(p,yaw,x,z):
    c,s=math.cos(yaw),math.sin(yaw)
    return [p[0]+c*x+s*z,p[1],p[2]-s*x+c*z]

# Fit a local terrain plane through four wheel contact samples. A steady
# hill is not a wall; discontinuities, excessive cross-slope and a crest
# that would beach the underbody still reject a dry movement probe.
MAX_DRIVE_GRADE=1.15
MAX_DRIVE_CROSS_GRADE=.85
MAX_DRIVE_ROUGHNESS=.72

_original_height=_terrain.HeightField.height

def ground_profile(terrain,p,yaw,vehicle=None):
    # Only the unmodified metric grid can be sampled in bulk. Custom
    # height functions must still see every wheel and center query.
    if (_kernels is not None and hasattr(_kernels,'ground_profile')
            and type(terrain) in (_terrain.HeightField,_terrain.Terrain)
            and type(terrain).height is _original_height and 'height' not in vars(terrain)
            and type(terrain.heights) in (list,bytearray)):
        w,_,l=vehicle_dimensions(vehicle)
        return _kernels.ground_profile(terrain.heights,terrain.rows,_terrain.N,p[0],p[2],
                                       'frontier' in getattr(terrain,'doc',{}),_terrain.H,_terrain.STEP,
                                       w*.82/WIDTH,min(2.4,l*1.8/LENGTH),math.cos(yaw),math.sin(yaw))
    return vehicle_ground(terrain,p,yaw,vehicle)[:3]

def vehicle_ground(terrain,p,yaw,vehicle=None):
    w,_,l=vehicle_dimensions(vehicle);a=w*.82/WIDTH;b=min(2.4,l*1.8/LENGTH)
    # All four contacts share the same rotation, even in a swept probe.
    c,s=math.cos(yaw),math.sin(yaw)
    points=[[p[0]+c*x+s*z,p[1],p[2]-s*x+c*z] for x,z in ((-a,-b),(a,-b),(-a,b),(a,b))]
    fl,fr,rl,rr=(terrain.height(q[0],q[2]) for q in points)
    front=(fl+fr)/2;rear=(rl+rr)/2;left=(fl+rl)/2;right=(fr+rr)/2
    grade=(front-rear)/(2*b);cross=(right-left)/(2*a)
    center=terrain.height(p[0],p[2]);plane=(front+rear)/2
    twist=abs(fl-fr-rl+rr)/4
    rough=max(twist,abs(center-plane))
    return grade,cross,rough,points

# Upright cars keep the fast original 2D hull test. A tipped chassis
# uses the measured outline extruded vertically, transformed in all three
# axes and tested against another convex solid by SAT.
def tilted(c):
    return bool(c and c.get('bodyPhysics') and (abs(c.get('pitch',0.))>.001 or abs(c.get('roll',0.))>.001))

def dot3(a,b):return a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
def cross3(a,b):return (a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0])
WORLD_AXES=((1.,0.,0.),(0.,1.,0.),(0.,0.,1.))

def chassis_axes(yaw,c=None):
    tilt=tilted(c)
    return _chassis_axes(yaw,c.get('pitch',0.) if tilt else 0.,c.get('roll',0.) if tilt else 0.)

@lru_cache(maxsize=256)
def _chassis_axes(yaw,pitch,roll):
    # Reuse the exact (not quantized) rotation of a probed chassis across
    # every broad phase, wall, pedestrian and vehicle SAT test.
    a,b=math.cos(yaw),math.sin(yaw);cp,sp=math.cos(pitch),math.sin(pitch);cr,sr=math.cos(roll),math.sin(roll)
    # Three.js Euler YXZ: R_y * R_x * R_z.
    return ((a*cr+b*sp*sr,cp*sr,-b*cr+a*sp*sr),
            (-a*sr+b*sp*cr,cp*cr,b*sr+a*sp*cr),
            (b*cp,-sp,a*cp))

def chassis_frame(p,yaw,c=None):
    w,h,l=vehicle_dimensions(c);hull=(c.get('collisionShape') or {}).get('hull') if c else None
    if not hull:hull=((-w/2,-l/2),(w/2,-l/2),(w/2,l/2),(-w/2,l/2))
    return (p,chassis_axes(yaw,c),_hull_key(hull),vehicle_base(c),h)

def box_frame(box):
    b,s=box;w,h,l=s
    return ((b[0]+w/2,b[1],b[2]+l/2),WORLD_AXES,((-w/2,-l/2),(w/2,-l/2),(w/2,l/2),(-w/2,l/2)),0.,h)

def chassis_span(frame,n):
    p,axes,hull,base,h=frame
    nx,ny,nz=dot3(n,axes[0]),dot3(n,axes[1]),dot3(n,axes[2])
    return _hull_span(hull,base,h,dot3(p,n),nx,ny,nz)

@lru_cache(maxsize=4096)
def _local_hull_span(hull,nx,nz):
    # Exact unrounded support projection. The same model-space direction
    # occurs for stationary traffic, static boxes and multiple nearby probes.
    if _kernels is not None:return _kernels.hull_span(hull,nx,nz)
    lo=math.inf;hi=-math.inf
    for x,z in hull:
        v=nx*x+nz*z
        if v<lo:lo=v
        if v>hi:hi=v
    return lo,hi

def _hull_span(hull,base,h,offset,nx,ny,nz):
    lo,hi=_local_hull_span(hull,nx,nz)
    u=ny*base;v=ny*(base+h)
    return offset+lo+min(u,v),offset+hi+max(u,v)

@lru_cache(maxsize=256)
def _orientation_extents(axes,hull,base,h):
    # Nearby probes often translate the same exact orientation. Reuse its
    # support intervals without rehashing the full hull for each world axis.
    right,up,forward=axes
    extents=[]
    for i in range(3):
        lo,hi=_local_hull_span(hull,right[i],forward[i])
        u,v=up[i]*base,up[i]*(base+h)
        extents.append((lo,hi,min(u,v),max(u,v)))
    return tuple(extents)

@lru_cache(maxsize=256)
def _world_spans(frame):
    # Preserve the order of the floating-point operations of _hull_span.
    p,axes,hull,base,h=frame
    return tuple((p[i]+lo+bottom,p[i]+hi+top) for i,(lo,hi,bottom,top)
                 in enumerate(_orientation_extents(axes,hull,base,h)))

def frame_bounds(frame):
    if _kernels is not None:return _kernels.frame_bounds(frame)
    spans=_world_spans(_frame_key(frame))
    return [[a for a,b in spans],[b-a for a,b in spans]]

def frame_edges(frame):
    _,axes,hull,_,_=frame
    return _frame_edges(axes,_hull_key(hull))

@lru_cache(maxsize=256)
def _outline_edges(hull):
    # A rigid rotation preserves angles. Identify parallel edges in model
    # space once, not quadratically for every pitch/roll of the same model.
    edges=[]
    for i,a in enumerate(hull):
        b=hull[(i+1)%len(hull)];dx,dz=b[0]-a[0],b[1]-a[1]
        length=math.hypot(dx,dz)
        if length<1e-8:continue
        if not any(abs(dx*u+dz*v)>(1.-1e-9)*length*size for u,v,size in edges):
            edges.append((dx,dz,length))
    return tuple(edges)

@lru_cache(maxsize=128)
def _frame_edges(axes,hull):
    # Rotate the measured edges at the exact orientation of the probe.
    x,y,z=axes
    return (y,)+tuple(tuple((dx*u+dz*v)/length for u,v in zip(x,z))
                      for dx,dz,length in _outline_edges(hull))

def _frame_key(frame):
    p,axes,hull,base,h=frame
    return tuple(p),axes,_hull_key(hull),base,h

def chassis_overlap(a,b):
    # Steering, collision response and pedestrian checks often probe the
    # same pair. Snapshot mutable positions and hulls, down to the last bit.
    return _chassis_overlap(_frame_key(a),_frame_key(b))

@lru_cache(maxsize=256)
def _interior_planes(hull):
    """Inward unit normals in the measured convex outline's local XZ plane."""
    area=sum(hull[i-1][0]*z-hull[i-1][1]*x for i,(x,z) in enumerate(hull))
    if abs(area)<1e-8:return ()
    planes=[]
    for i,(x,z) in enumerate(hull):
        dx,dz=x-hull[i-1][0],z-hull[i-1][1]
        length=math.hypot(dx,dz)
        if length<1e-12:continue
        scale=math.copysign(1./length,area)
        u,v=-dz*scale,dx*scale
        planes.append((u,v,u*x+v*z))
    return tuple(planes) if len(planes)>=3 else ()

def _edge_inside(a,b):
    """Can an edge of A be clipped to the strict interior of B?

    A point of A with a ball of radius 1e-6 inside B proves overlap
    along *every* unit axis, including the remaining edge cross products.
    For grazing or ambiguous contact, fall back to the full SAT below.
    """
    p,(right,up,forward),outline,base,h=a
    q,axes,hull,floor,height=b
    planes=_interior_planes(hull)
    if not planes or height<=2e-6 or h<=0:return False
    delta=tuple(p[i]-q[i] for i in range(3))
    # Transform the parallel edges once into the other prism's coordinates.
    origin=[dot3(delta,n) for n in axes]
    rx,ry,rz=(dot3(right,n) for n in axes)
    ux,uy,uz=(dot3(up,n) for n in axes)
    fx,fy,fz=(dot3(forward,n) for n in axes)
    constraints=[(u,v,c,u*ux+v*uz) for u,v,c in planes]
    eps=1e-6
    for x,z in outline:
        y0=origin[1]+ry*x+fy*z
        lo,hi=base,base+h
        if abs(uy)<1e-12:
            if not floor+eps<y0<floor+height-eps:continue
        else:
            t0,t1=(floor+eps-y0)/uy,(floor+height-eps-y0)/uy
            if t0>t1:t0,t1=t1,t0
            lo,hi=max(lo,t0),min(hi,t1)
            if lo>=hi:continue
        x0=origin[0]+rx*x+fx*z
        z0=origin[2]+rz*x+fz*z
        for u,v,c,slope in constraints:
            gap=c+eps-u*x0-v*z0
            if slope>1e-12:
                if gap>lo*slope:lo=gap/slope
            elif slope< -1e-12:
                if gap>hi*slope:hi=gap/slope
            elif gap>=0:break
            if lo>=hi:break
        else:return True
    return False

@lru_cache(maxsize=256)
def _chassis_overlap(a,b):
    def separated(n):
        length=math.sqrt(dot3(n,n))
        if length<1e-8:return False
        amin,amax=chassis_span(a,n);bmin,bmax=chassis_span(b,n)
        return min(amax-bmin,bmax-amin)<=1e-8*length
    if _kernels is not None and b[1] is WORLD_AXES:
        # A walker or world box near a pitched car. Run the exact same
        # full SAT in a single call, sharing the converted vehicle hull.
        ae,be=frame_edges(a),frame_edges(b)
        if len(ae)*len(be)<=64:return not _kernels.separated_axes(a,b,ae,be,2)
    for (lo,hi),(b_lo,b_hi) in zip(_world_spans(a),_world_spans(b)):
        if hi-b_lo<=1e-8 or b_hi-lo<=1e-8:return False
    ae,be=frame_edges(a),frame_edges(b)
    if _kernels is not None:
        if _kernels.separated_axes(a,b,ae,be,False):return False
        if len(ae)*len(be)>64 and (_edge_inside(a,b) or _edge_inside(b,a)):return True
        return not _kernels.separated_axes(a,b,ae,be,True)
    for edges in (ae,be):
        if separated(edges[0]) or any(separated(cross3(edges[0],edge)) for edge in edges[1:]):return False
    # Nearly upright neighbours usually separate along a side edge crossed
    # with the other car's vertical edge. Keep every axis, try those first.
    if any(separated(cross3(ae[0],v)) for v in be):return False
    if any(separated(cross3(u,be[0])) for u in ae[1:]):return False
    if len(ae)*len(be)>64 and (_edge_inside(a,b) or _edge_inside(b,a)):return True
    return not any(separated(cross3(u,v)) for u in ae[1:] for v in be[1:])

def car_bounds(position,yaw,vehicle=None):
    if tilted(vehicle):return frame_bounds(chassis_frame(position,yaw,vehicle))
    w,h,l=vehicle_dimensions(vehicle)
    if vehicle and vehicle.get('collisionShape'):
        x,z,width,length=_outline_bounds(position[0],position[2],yaw,_outline(vehicle))
        return [[x,position[1]+vehicle_base(vehicle),z],[width,h,length]]
    c,s=abs(math.cos(yaw)),abs(math.sin(yaw));x=c*w+s*l;z=s*w+c*l
    return [[position[0]-x/2,position[1]+vehicle_base(vehicle),position[2]-z/2],[x,h,z]]

def intersects(position,yaw,box,vehicle=None):
    """SAT for the actual vehicle's oriented metric footprint and an AABB."""
    if tilted(vehicle):
        b,d=box;w,h,l=vehicle_dimensions(vehicle);reach=math.sqrt(w*w+h*h+l*l)
        if abs(b[0]+d[0]/2-position[0])>d[0]/2+reach or abs(b[2]+d[2]/2-position[2])>d[2]/2+reach:return False
        return chassis_overlap(chassis_frame(position,yaw,vehicle),box_frame(box))
    b,d=box;w,h,l=vehicle_dimensions(vehicle);base=position[1]+vehicle_base(vehicle)
    if base>=b[1]+d[1] or base+h<=b[1]:return False
    dx=b[0]+d[0]/2-position[0];dz=b[2]+d[2]/2-position[2]
    if vehicle and vehicle.get('collisionShape'):
        if abs(dx)>d[0]/2+math.hypot(w,l)/2+.08 or abs(dz)>d[2]/2+math.hypot(w,l)/2+.08:return False
        # Native models can have long, narrow or rotated outlines. The
        # diagonal admits many distant bodies: use the exact projected
        # extrema before the costly polygon SAT (also reused by car_bounds).
        x,z,sx,sz=_outline_bounds(position[0],position[2],yaw,_outline(vehicle))
        if x+sx<b[0]-1e-8 or b[0]+d[0]<x-1e-8 or z+sz<b[2]-1e-8 or b[2]+d[2]<z-1e-8:return False
        return planar_manifold(footprint(position,yaw,vehicle),[(b[0],b[2]),(b[0]+d[0],b[2]),(b[0]+d[0],b[2]+d[2]),(b[0],b[2]+d[2])]) is not None
    reach=math.hypot(w,l)/2
    if abs(dx)>d[0]/2+reach or abs(dz)>d[2]/2+reach:return False
    c,s=math.cos(yaw),math.sin(yaw);w/=2;l/=2
    for x,z in ((1,0),(0,1),(c,-s),(s,c)):
        if abs(dx*x+dz*z)>=abs(x)*d[0]/2+abs(z)*d[2]/2+abs(x*c-z*s)*w+abs(x*s+z*c)*l:return False
    return True

def vehicle_solid_intersects(position,yaw,part,vehicle=None):
    if not isinstance(part,dict):return intersects(position,yaw,part,vehicle)
    if part.get('fallenFence') or part.get('vehicleSurface') is True:return False
    if not intersects(position,yaw,part['bounds'],vehicle):return False
    if 'pieces' in part:return any(vehicle_solid_intersects(position,yaw,p,vehicle) for p in part['pieces'])
    return not part.get('poly') or prism_overlap(*car_bounds(position,yaw,vehicle),part)

def car_intersects(p,yaw,q,angle,first=None,second=None):
    w,h,l=vehicle_dimensions(first);w2,h2,l2=vehicle_dimensions(second)
    dx,dz=q[0]-p[0],q[2]-p[2]
    # Most probes are against distant traffic. Reject them before inspecting
    # body state or constructing any SAT frame. The original full-diagonal
    # bound also contains a tilted chassis; exact contact tests stay below.
    broad=_chassis_reach(w,h,l)+_chassis_reach(w2,h2,l2)
    if abs(dx)>broad+.12 or abs(dz)>broad+.12:return False
    if tilted(first) or tilted(second):
        if math.hypot(dx,dz)>broad:return False
        return chassis_overlap(chassis_frame(p,yaw,first),chassis_frame(q,angle,second))
    a0=p[1]+vehicle_base(first);b0=q[1]+vehicle_base(second)
    if a0>=b0+h2 or b0>=a0+h:return False
    reach=(math.hypot(w,l)+math.hypot(w2,l2))/2
    if abs(dx)>reach+.12 or abs(dz)>reach+.12:return False
    if (first and first.get('collisionShape')) or (second and second.get('collisionShape')):
        ax,az,aw,al=_outline_bounds(p[0],p[2],yaw,_outline(first))
        bx,bz,bw,bl=_outline_bounds(q[0],q[2],angle,_outline(second))
        if ax+aw<bx-1e-8 or bx+bw<ax-1e-8 or az+al<bz-1e-8 or bz+bl<az-1e-8:return False
        return planar_manifold(footprint(p,yaw,first),footprint(q,angle,second)) is not None
    a=(math.cos(yaw),-math.sin(yaw));b=(math.sin(yaw),math.cos(yaw))
    c=(math.cos(angle),-math.sin(angle));d=(math.sin(angle),math.cos(angle))
    for x,z in (a,b,c,d):
        r=abs(x*a[0]+z*a[1])*w/2+abs(x*b[0]+z*b[1])*l/2
        t=abs(x*c[0]+z*c[1])*w2/2+abs(x*d[0]+z*d[1])*l2/2
        if abs(x*dx+z*dz)>=r+t:return False
    return True

@lru_cache(maxsize=256)
def _chassis_reach(w,h,l):
    return math.sqrt(w*w+h*h+l*l)

_DEFAULT_CHASSIS_REACH=_chassis_reach(WIDTH,HEIGHT,LENGTH)

@lru_cache(maxsize=256)
def _outline_radius(hull):
    return max(math.hypot(x,z) for x,z in hull)

def collision_radius(c):
    w,h,l=vehicle_dimensions(c)
    shape=c.get('collisionShape') if c else None
    hull=_hull_key(shape['hull']) if shape and shape.get('hull') else ()
    return _collision_radius(w,h,l,hull,vehicle_base(c) if tilted(c) else None)

@lru_cache(maxsize=256)
def _collision_radius(w,h,l,hull,base):
    r=_outline_radius(hull) if hull else math.hypot(w,l)/2
    if base is not None:r=math.hypot(r,max(abs(base),abs(base+h)))
    # Include the SAT tolerance and floating-point roundoff.
    return r+1e-6

_DEFAULT_LEVEL_RADIUS=math.hypot(WIDTH,LENGTH)/2+1e-6


# Small planar contact solver: normal points out of the contacted body.
# It is deliberately game physics (bounded impulses), not a crash simulator.
def contact_manifold(p,yaw,q,angle=0.,size=(WIDTH,LENGTH),vehicle=None,other=None):
    if (vehicle and vehicle.get('collisionShape')) or (other and other.get('collisionShape')):
        return planar_manifold(footprint(p,yaw,vehicle),footprint(q,angle,other,size))
    w,_,l=vehicle_dimensions(vehicle)
    a=(math.cos(yaw),-math.sin(yaw));b=(math.sin(yaw),math.cos(yaw))
    c=(math.cos(angle),-math.sin(angle));d=(math.sin(angle),math.cos(angle))
    delta=(p[0]-q[0],p[2]-q[2]);best=None
    for x,z in (a,b,c,d):
        r=abs(x*a[0]+z*a[1])*w/2+abs(x*b[0]+z*b[1])*l/2
        r+=abs(x*c[0]+z*c[1])*size[0]/2+abs(x*d[0]+z*d[1])*size[1]/2
        projection=x*delta[0]+z*delta[1]
        depth=r-abs(projection)
        if depth<-.001:return None
        sign=1. if projection>=0 else -1.
        if best is None or depth<best[0]:best=(depth,(x*sign,z*sign))
    return best

def contact_normal(p,yaw,q,angle=0.,size=(WIDTH,LENGTH),vehicle=None,other=None):
    contact=contact_manifold(p,yaw,q,angle,size,vehicle,other)
    return contact[1] if contact else None

def planar_velocity(yaw,speed,side=0.):
    return (-math.sin(yaw)*speed+math.cos(yaw)*side,-math.cos(yaw)*speed-math.sin(yaw)*side)

def contact_impulse(v,other,n,mass=1.,other_mass=None,restitution=.12):
    closing=max(0.,-((v[0]-other[0])*n[0]+(v[1]-other[1])*n[1]))
    inv=1./mass;inv_other=0. if other_mass is None else 1./other_mass
    impulse=(1.+restitution)*closing/(inv+inv_other)
    first=(v[0]+impulse*inv*n[0],v[1]+impulse*inv*n[1])
    second=(other[0]-impulse*inv_other*n[0],other[1]-impulse*inv_other*n[1])
    return first,second,closing

def vehicle_mass(c):
    if c.get('kind')=='tank':return 14.
    if c.get('assetModel')=='construction-excavator':return 5.
    return HANDLING.get(c.get('assetModel'),HANDLING['grand-tourer'])['mass']/1560.

def vehicle_local(c,point):
    if tilted(c):
        delta=[a-b for a,b in zip(point,c['position'])]
        return [dot3(delta,a) for a in chassis_axes(c['yaw'],c)]
    dx,dz=point[0]-c['position'][0],point[2]-c['position'][2]
    a,b=math.cos(c['yaw']),math.sin(c['yaw'])
    return [a*dx-b*dz,point[1]-c['position'][1],b*dx+a*dz]

def vehicle_zone(c,point):
    x,_,z=vehicle_local(c,point)
    w,_,l=vehicle_dimensions(c)
    if abs(z)/(l/2)>=abs(x)/(w/2):return 0 if z<0 else 1
    return 2 if x<0 else 3

def crash_point(c,q,yaw,n,other,part):
    """Midpoint of the common cross section at the collision plane (XZ).

    Called only for damaging events. A pole near one headlight and a wall
    across both headlights can have identical collision normals.
    """
    nx,nz=n
    if other:
        obstacle=footprint(other['position'],other['yaw'],other)
    elif part:
        bounds=part.get('bounds') if isinstance(part,dict) else part
        if bounds:
            p,s=bounds
            obstacle=[(p[0]+x,p[2]+z) for x,z in ((0,0),(s[0],0),(s[0],s[2]),(0,s[2]))]
        else:
            obstacle=part.get('outline')
    else:
        obstacle=None
    if obstacle:
        body=footprint(q,yaw,c)
        # A sweep step may completely cover a narrow sign post. Clip the
        # plane to the overlap so that it still cuts both footprints.
        a=[x*nx+z*nz for x,z in body]
        b=[x*nx+z*nz for x,z in obstacle]
        plane=(max(min(a),min(b))+min(max(a),max(b)))*.5
        def cross_section(polygon):
            start=polygon[-1]
            d0=start[0]*nx+start[1]*nz-plane
            cuts=[]
            for end in polygon:
                d1=end[0]*nx+end[1]*nz-plane
                if (d0<0)!=(d1<0):
                    t=d0/(d0-d1)
                    x=start[0]+t*(end[0]-start[0])
                    z=start[1]+t*(end[1]-start[1])
                    cuts.append(z*nx-x*nz)
                start,d0=end,d1
            return (min(cuts),max(cuts)) if cuts else None
        a,b=cross_section(body),cross_section(obstacle)
        if a and b:
            along=(max(a[0],b[0])+min(a[1],b[1]))*.5
            return [nx*plane-nz*along,q[1],nz*plane+nx*along]
    # Terrain limits and tilted chassis can lack overlapping ground outlines.
    return [q[0]-nx*2.2,q[1],q[2]-nz*2.2]

def record_crash(c,p,yaw,point,amount):
    """A fixed-size, vehicle-local hit plus accumulated leak severity."""
    dx,dz=point[0]-p[0],point[2]-p[2]
    a,b=math.cos(yaw),math.sin(yaw)
    w,_,l=vehicle_dimensions(c)
    x,z=2*(a*dx-b*dz)/w,2*(b*dx+a*dz)/l
    # Project an external blast onto the facing panel without losing its angle.
    scale=max(1.,abs(x),abs(z))
    x,z=x/scale,z/scale
    zone=(0 if z<0 else 1) if abs(z)>=abs(x) else (2 if x<0 else 3)
    if c['hp']<=0 or c.get('constructionMachine'):return zone
    previous=c.get('crash',{})
    coolant,oil=previous.get('coolant',0.),previous.get('oil',0.)
    # A glancing scrape may dent a panel but misses the central engine bay.
    # The radiator stays at the nose even for a mid-engined model.
    central=clamp((.97-abs(x))/.48,0.,1.)
    if z<-.68:coolant+=central*max(0.,amount-14)/50.
    engine_z=z if c.get('assetModel')=='mid-engine-supercar' else -z
    if engine_z>.58:oil+=central*max(0.,amount-32)/48.
    c['crashSeq']=c.get('crashSeq',0)+1
    c['crash']={'x':round(x,3),'z':round(z,3),'seq':c['crashSeq'],
                'power':round(min(1.,amount/70.),3),
                'coolant':round(min(1.,coolant),3),'oil':round(min(1.,oil),3)}
    return zone

def engine_wear(c,step,now):
    # Fixed simulation time, never elapsed wall time. Coasting or parking
    # suspends wear. Coolant alone can derate a motor but cannot ignite it.
    leak=c.get('crash')
    if not leak or c.get('fireAt') is not None:return
    load=max(0.,c.get('engineLoad',0.)-.25)
    severity=max(0.,leak['coolant']-.25)+leak['oil']
    if not load or not severity:return
    wear=c.get('engineWear',0.)+load*severity*step
    c['engineWear']=wear%1.
    if wear>=1. and c['hp']>FIRE_HP:
        if c['hp']==FIRE_HP+1 and not leak['oil']:return
        c['hp']-=1
        if c['hp']==FIRE_HP:c['fireAt']=now

def vehicle_ray(c,origin,direction,limit,ray_box):
    local=vehicle_local(c,origin)
    a,b=math.cos(c['yaw']),math.sin(c['yaw'])
    d=[dot3(direction,n) for n in chassis_axes(c['yaw'],c)] if tilted(c) else [a*direction[0]-b*direction[2],direction[1],b*direction[0]+a*direction[2]]
    w,h,l=vehicle_dimensions(c)
    return ray_box(local,d,[-w/2,vehicle_base(c),-l/2],[w,h,l],limit)

def vehicle_tire_ray(c,origin,direction,limit,ray_box):
    if c.get('constructionMachine') or c.get('kind')=='tank':return math.inf,None
    local=vehicle_local(c,origin)
    a,b=math.cos(c['yaw']),math.sin(c['yaw'])
    d=[dot3(direction,n) for n in chassis_axes(c['yaw'],c)] if tilted(c) else [a*direction[0]-b*direction[2],direction[1],b*direction[0]+a*direction[2]]
    best=limit;slot=None
    groups=(c.get('collisionShape') or {}).get('wheelBounds')
    if not groups:
        w,_,l=vehicle_dimensions(c)
        half_width=min(.24,max(.12,w*.08));radius=min(.55,max(.27,l*.071))
        groups=[[[[x-half_width,0.,z-radius],[2*half_width,2*radius,2*radius]]] for x,z in wheel_points(c)]
    travel=c.get('wheelTravel',[RIDE]*4) if c.get('bodyPhysics') else [RIDE]*4
    for i,group in enumerate(groups):
        offset=max(-.40,min(.26,travel[i]-RIDE))
        for b,s in group:
            # Small game-interaction tolerance matches the moving rendered
            # wheel. No extra physics object or per-frame triangle queries.
            t=ray_box(local,d,[b[0]-.035,b[1]+offset-.025,b[2]-.035],
                      [s[0]+.07,s[1]+.05,s[2]+.07],best)
            if t<best:best=t;slot=i
    return (best,slot) if slot is not None else (math.inf,None)

def driver_game_ray(c,origin,direction,limit,ray_box):
    """Abstract seated game-avatar target, independent of the vehicle's HP."""
    if not c.get('npc') or c.get('owner') is not None or c.get('towed') or c.get('driverDefeatedAt') is not None or c.get('driverAway') and not (c.get('serviceAvatar') or c.get('eventDriver')):
        return math.inf
    local=vehicle_local(c,origin);a,b=math.cos(c['yaw']),math.sin(c['yaw'])
    d=[dot3(direction,n) for n in chassis_axes(c['yaw'],c)] if tilted(c) else [a*direction[0]-b*direction[2],direction[1],b*direction[0]+a*direction[2]]
    if c.get('fireEngine'):return ray_box(local,d,[-.93,1.3,-2.91],[.74,1.12,1.12],limit)
    if c.get('maintenanceService'):return ray_box(local,d,[-.93,1.12,-2.1],[.8,1.1,1.12],limit)
    # Broad arcade cabin target for the five visual vehicle profiles.
    low=c.get('assetModel') in ('grand-tourer','muscle-coupe','mid-engine-supercar','mustang-fastback')
    return ray_box(local,d,[-.76,.54 if low else .72,-.78],[.72,.80 if low else .94,1.18],limit)

def recovery_at(c):
    # The passenger-car flatbed cannot recover a crawler safely.
    if c.get('constructionMachine') or c.get('serviceMachine') or c.get('kind')=='tank' or c.get('fireEngine') or c.get('sinkingAt') is not None:return None
    if not c.get('towed') and c.get('contactVelocity'):return None
    value=c.get('explodedAt')
    return value if value is not None else c.get('driverDisabledAt')

def concat(*paths):
    out=[]
    for path in paths:
        for p in path:
            if not out or math.dist(out[-1],p)>.001:out.append(list(p))
    if len(out)>1 and math.dist(out[0],out[-1])<.001:out.pop()
    return out

def round_loop(points,corner=1.5):
    # Only short corner cuts; do not stray outside the road at intersections.
    out=[]
    for i,p in enumerate(points):
        a=points[i-1];b=points[(i+1)%len(points)]
        la=math.dist(a,p);lb=math.dist(p,b);d=min(corner,la*.35,lb*.35)
        if d<.001:continue
        q=[p[j]+(a[j]-p[j])*d/la for j in range(2)]
        r=[p[j]+(b[j]-p[j])*d/lb for j in range(2)]
        for k in range(5):
            t=k/4;out.append([(1-t)**2*q[j]+2*t*(1-t)*p[j]+t*t*r[j] for j in range(2)])
    return concat(out)

class Route:
    def __init__(self,points,corner=1.5):
        self.points=round_loop(points,corner)
        self.sections=[];self.ends=[];self.length=0.
        for a,b in zip(self.points,self.points[1:]+self.points[:1]):
            length=math.dist(a,b)
            if length<.001:continue
            self.sections.append((self.length,a,b,length))
            self.length+=length;self.ends.append(self.length)
    def center(self,d):
        d%=self.length
        i=min(len(self.sections)-1,bisect_left(self.ends,d))
        start,a,b,length=self.sections[i];t=(d-start)/length
        return [a[j]+(b[j]-a[j])*t for j in range(2)]
    def sample(self,d):
        p=self.center(d);a=self.center(d-.7);b=self.center(d+.7)
        dx,dz=b[0]-a[0],b[1]-a[1];norm=math.hypot(dx,dz) or 1.
        # Right-hand traffic in the same -Z-forward convention as avatars.
        x=p[0]-dz/norm*1.55;z=p[1]+dx/norm*1.55
        return x,z,math.atan2(-dx,-dz)

def region_loops(roads, village):
    """Fixed regional circuits, using the existing road centrelines.

    Collapse straight tangents before rounding junction corners so the
    inner lane never reverses around a closely spaced spline endpoint.
    No searches or route construction in the simulation tick.
    """
    def simplify(points):
        out=[]
        for p in points:
            while len(out)>=2:
                a,b=out[-2:]
                ux,uz=b[0]-a[0],b[1]-a[1]
                vx,vz=p[0]-b[0],p[1]-b[1]
                if abs(ux*vz-uz*vx)>1e-6 or ux*vx+uz*vz<=0:break
                out.pop()
            out.append(p)
        return out
    # The east and west country roads, and the village-facing alternative.
    east=roads['east-country']
    through=concat(roads['village-south'][::-1],village[::-1],roads['village-north'][::-1])
    north=[concat(east,roads['west-country']),concat(through,roads['west-country'])]
    trunk=concat(roads['hotel-south'][::-1],roads['harbor-approach'])
    ridge=roads['harbor-ridge']
    districts=[
        [[-16,244],[112,244],[112,332],[48,332],[48,376],[-78,376],[-78,288],[-16,288],[-16,244]],
        [[-16,244],[-78,244],[-78,288],[48,288],[48,332],[112,332],[112,376],[-16,376],[-16,244]],
        concat([[-16,244]],ridge,[[112,288],[48,288],[48,332],[-78,332],[-78,288],[48,288],[48,244],[-16,244]]),
    ]
    # concat removes a repeated final point; preserve the approach
    # intersection on the return leg explicitly.
    result=[]
    for i,city in enumerate(districts):
        raw=concat(north[i%2],trunk,city,[[-16,244]],trunk[::-1],roads['hotel-link'])
        loop=simplify(raw+[raw[0]])[:-1]
        for points in (loop,loop[::-1]):
            route=Route(points,5.)
            route.regional=True
            result.append(route)
    # Two dedicated police tours reuse the cleared regional roads, not the
    # civilian fleet's route IDs. Between them they include all three city
    # circuits and the ridge. Keep both crews and all reserve slots unchanged.
    for i,city in enumerate((concat(districts[0],districts[2]),districts[1])):
        raw=concat(north[i],trunk,city,[[-16,244]],trunk[::-1],roads['hotel-link'])
        loop=simplify(raw+[raw[0]])[:-1]
        route=Route(loop,5.)
        route.patrol_region=True
        result.append(route)
    return result

def routes(doc):
    r={r['id']:r['points'] for r in doc.get('roads',[])}
    if not all(k in r for k in ('east-country','village-north','village-south','west-country','hotel-link')):return []
    village=[[-65,-58.5],[-65,-1.5]]
    east=concat(r['east-country'],r['village-north'],village,r['village-south'])
    west=concat(r['west-country'],r['hotel-link'],r['village-south'][::-1],village[::-1],r['village-north'][::-1])
    loops=[Route(east),Route(east[::-1]),Route(west),Route(west[::-1])]
    if 'harbor-ridge' in r:
        # Keep the original route indices for commuters, patrols and taxis.
        ridge=r['harbor-ridge']
        # Skip redundant points on the straight ends so the waterfront
        # turn is not restricted to the final two metres of the approach.
        coast=concat([ridge[0]], [p for p in ridge[1:-1] if p[1]!=ridge[0][1] and p[0]!=ridge[-1][0]],
                     [ridge[-1]], r['harbor-avenue-2'][::-1])
        # Inner lanes need a radius greater than the 1.55 m lane offset.
        loops.extend([Route(coast,5.),Route(coast[::-1],5.)])
        # Line 2 shares the village and hotel roads, turns around one city
        # block and returns via the west road. Leave long tangents at each
        # corner for the inside lane to clear the kerb without reversing.
        if doc.get('harbor'):
            approach=[p for p in r['harbor-approach'] if p[1]<228]
            south=[p for p in r['village-south'] if p[0]<-14]
            west=[p for p in reversed(r['west-country']) if p[0]<-14 and math.dist(p,[-65,-70])>14]
            loop=concat([[-65,-70]],south,[[0,44],[0,62]],approach,
                         [[-16,244],[48,244],[48,288],[-16,288],[-16,244]],
                         approach[::-1],[[0,62]],west)
            line=Route(loop,5.)
            line.hotel_shuttle=True
            loops.append(line)
            loops.extend(region_loops(r,village))
    return loops

def road_car(key,kind,model,color,p,yaw,route,d,cruise,driver,now,shape):
    """Same driving, damage and recovery state for civilian and police cars."""
    c={'id':key,'kind':kind,'assetModel':model,'color':color,'position':p,'yaw':yaw,
       'speed':0.,'steer':0.,'brake':True,'indicator':0,'route':route,'d':d,'cruise':cruise,
       'owner':None,'ownerLife':None,'npc':True,'avatar':driver,'parked':False,'input':[0.,0.],
       'inputAt':now,'abandoned':None,'seatSlot':None,'hp':100,'damage':[0,0,0,0],'impactAt':-math.inf,
       'wreckedAt':None,'spawnSeq':0,'fireAt':None,'explodedAt':None,'explosionSeq':0,
       'driverAway':False,'driverGeneration':0,'serviceState':None,'towed':False}
    if shape:c['collisionShape']=shape
    reset_motion(c)
    return c

@lru_cache(maxsize=4)
def _patrol_stations(route):
    # Fixed loops, lazily sampled on first dispatch. No whole-map scan in
    # ordinary traffic, and never cache a reference to a world or vehicle.
    return tuple((d,*route.sample(d)[:2]) for d in range(0,int(route.length),3))


def patrol_lane(route,p):
    x,_,z=p
    d,a,b=min(_patrol_stations(route),key=lambda q:(q[1]-x)**2+(q[2]-z)**2)
    return d,math.hypot(a-x,b-z)


class PatrolDrive:
    """Temporary detour to an incident away from this patrol's forward lane."""
    def __init__(self):
        self.path=[]
        self.search=None
        self.join=None
        self.blocked=0.
        self.retry=0.
        self.parking=False
        self.bay_entry=None
        self.departing=False
        self.reversing=False
        self.last_target=None
        self.target_speed=0.
        self.back_until=0.
        self.next_back=0.

    def plan(self,traffic,world,c,goal,parts):
        from vehicle_service import RecoveryGrid
        # The recovery planner shares the world's static spatial index.
        # Moving vehicles and pedestrians are tested again at each probe.
        obstacles=[{'bounds':car_bounds(v['position'],v['yaw'],v)}
                   for v in traffic.cars.values() if v is not c and not v.get('towed') and abs(v['speed'])<1.6]
        if c.get('custodySide') or self.parking or self.blocked>.65:
            # A foot passenger watching the arrival can occupy a grid edge
            # while the centre of the real approach is still clear.
            obstacles.extend({'bounds':world.body_box(a['position'])}
                             for a in (*world.players.values(),*world.village.npcs)
                             if not a.get('vehicle') and a['hp']>0)
        site=traffic.flow.road_work
        if site:
            r=site['radius']+3.
            obstacles.append({'bounds':[[site['x']-r,-1.,site['z']-r],[2*r,5.,2*r]]})
        w,h,l=vehicle_dimensions(c)
        grid=RecoveryGrid(world,parts,w,l,h,extra=obstacles)
        self.planned=tuple(goal)
        if c.get('patrolUrgency') and self.join is None and not (self.parking or c.get('custodySide')) and self.blocked<=.65:
            # Keep straight chases on the actual road, not the closest A*
            # grid line. A new clear leg continues at the existing speed.
            p=c['position']
            length=math.hypot(goal[0]-p[0],goal[2]-p[2])
            fraction=min(42.,length-6.2)/length
            q=[x+(y-x)*fraction for x,y in zip(p,goal)]
            if grid.segment(p,q):
                self.path=[q]
                return
        goals=grid.nodes(goal,2)
        if self.join is not None or c.get('custodySide') or self.parking:goals=goals[:1]
        else:goals=[n for n in goals if math.dist(grid.point(n),goal)>=4.5]
        self.search=grid.plan(c['position'],goals)

    def advance(self,traffic,world,c,target,dt,parts,now):
        from vehicle_service import yaw_to
        p=c['position'];route=traffic.routes[c['route']]
        returning=target is None
        parking=bool(c.get('stationReturn'))
        if c.get('stationDuty') and self.bay_entry is None:
            self.bay_entry=local_point(c['home'],c['homeYaw'],0.,-4.8)
            self.departing=math.dist(c['home'],p)<.25
        if returning!=(self.join is not None) or parking!=self.parking:
            self.path=[];self.search=None;self.retry=0.;self.blocked=0.
            self.parking=parking
            self.reversing=parking and math.dist(c['home'],p)<.25
            self.departing=False
            self.last_target=None;self.target_speed=0.
            self.back_until=0.
            self.join=None
            if returning:
                d,_=patrol_lane(route,p)
                self.join=(d+8.)%route.length
        if self.bay_entry and (parking or self.departing):
            # Pull straight out of the bay and reverse into it from the
            # same approach. Keep the entrance free between the two bays.
            entry_gap=math.dist(p,self.bay_entry)
            if entry_gap<.1:
                self.departing=False
                self.reversing=parking
                self.search=None;self.path=[];self.retry=0.
            if self.departing or self.reversing:
                q=c['home'] if self.reversing else self.bay_entry
                gap=math.dist(p,q)
                turn=wrap(c['homeYaw']-c['yaw'])
                speed=min(3.2 if self.reversing else 6.,abs(c['speed'])+dt*5.,math.sqrt(8.*gap))
                step=min(gap,speed*dt) if abs(turn)<.1 else 0.
                self.sweep(traffic,world,c,dt,parts,q,gap,clamp(turn,-1.85*dt,1.85*dt),step,self.reversing)
                return False
        if returning:
            x,z,a=route.sample(self.join)
            goal=[x,traffic.terrain.height(x,z)+.085,z]
        else:goal=self.bay_entry if parking else target
        distance=math.hypot(p[0]-goal[0],p[2]-goal[2])
        urgency=c.get('patrolUrgency',0) if not (returning or parking or c.get('custodySide')) else 0
        if urgency:
            # Estimate opening speed from consecutive sightings only. A
            # stationary last sighting must still bring the unit to a halt.
            if self.last_target:
                dx,dz=goal[0]-self.last_target[0],goal[2]-self.last_target[2]
                away=(dx*(goal[0]-p[0])+dz*(goal[2]-p[2]))/(dt*max(.1,distance))
                self.target_speed=.75*self.target_speed+.25*clamp(away,0.,24.)
            self.last_target=tuple(goal)
        else:
            self.last_target=None;self.target_speed=0.
        room=max(0.,distance-(0. if returning or parking or c.get('custodySide') else 6.2))
        if not returning and not parking and room<.08:
            self.path=[];self.search=None
            c.update(speed=0.,brake=True,steer=0.)
            transmission(c,0.,0.,dt)
            return False
        if now<self.retry:
            c.update(speed=0.,brake=True)
            return False
        if now<self.back_until:
            # A free grid edge can still be unreachable when a queue leaves
            # no room to swing the front corner. Back up at most one metre
            # before trying the turn again. A blocked rear ends the attempt.
            back=local_point(p,c['yaw'],0.,1.)
            if not self.sweep(traffic,world,c,dt,parts,back,1.,0.,1.5*dt,True):
                self.back_until=0.
            return False
        # A runner turning back should not send a patrol all the way to
        # the previous endpoint. Follow the common first leg while it lasts.
        if self.path and not returning and math.dist(goal,self.planned)>10.:
            old=yaw_to(p,self.planned)
            if distance<10. or abs(wrap(old-yaw_to(p,goal)))>.44:self.path=[]
        # On the last few metres, aim at the actual drop-off instead of
        # snapping to a grid line. All probes still sweep the moving car.
        direct_range=15. if c.get('custodySide') or parking else 10.
        if urgency and len(self.path)==1 and math.dist(self.path[0],p)<2. and distance>11.:
            self.path=[]
        if not self.search and not self.path and (distance>direct_range or self.blocked>.65):
            self.plan(traffic,world,c,goal,parts)
        if self.search:
            self.search.advance(14,time_budget=.0012)
            if self.search.done:
                self.path=self.search.path or []
                if not self.path:self.retry=now+1.
                self.search=None;self.blocked=0.
            c.update(speed=0.,brake=True)
            transmission(c,0.,0.,dt)
            return False
        while self.path and math.hypot(p[0]-self.path[0][0],p[2]-self.path[0][2])<.45:
            self.path.pop(0)
        q=self.path[0] if self.path else goal
        remaining=math.hypot(q[0]-p[0],q[2]-p[2])
        yaw=c['yaw']
        wanted=a if returning and not self.path and remaining<.4 else yaw_to(p,q)
        turn=wrap(wanted-yaw)
        angle=clamp(turn,-1.85*dt,1.85*dt)
        pace=(9. if returning or parking else 18.+urgency if urgency else 15.)*traffic.travel_pace
        if abs(turn)>.43:pace=min(pace,3.8)
        speed=approach(c['speed'],min(pace,self.target_speed+math.sqrt(11.*room*traffic.adhesion)),dt*(8. if urgency else 6.5))
        step=min(remaining,room,max(0.,speed*dt)*max(0.,math.cos(turn)))
        if traffic.flow.road_work:
            limit=traffic.flow.work_limit(c,dt,wanted)
            if limit is not None:step=min(step,limit*dt)
        if not self.sweep(traffic,world,c,dt,parts,q,remaining,angle,step):
            if self.blocked>.2 and abs(turn)>.2 and now>=self.next_back:
                self.back_until=now+.65
                self.next_back=now+3.
            return False
        if returning and not self.path and distance<.01 and abs(turn)<.03:
            c['d']=self.join
            return True
        return False

    def sweep(self,traffic,world,c,dt,parts,q,remaining,angle,step,reverse=False):
        p=c['position'];yaw=c['yaw']
        # Collision-sweep corners as well as centre, including the final
        # alignment with the patrol lane. Never teleport back after a check.
        count=max(1,math.ceil((step+3.*abs(angle))/.31))
        for i in range(1,count+1):
            t=i/count;f=t*step/max(.001,remaining)
            x=p[0]+(q[0]-p[0])*f;z=p[2]+(q[2]-p[2])*f
            probe=[x,traffic.terrain.height(x,z)+.085,z];heading=wrap(yaw+angle*t)
            if traffic.occupied(world,c,probe,heading,parts):
                self.blocked+=dt
                if self.blocked>.65:self.path=[]
                c.update(speed=0.,brake=True)
                transmission(c,0.,0.,dt)
                return False
        self.blocked=0.
        c.update(position=probe,yaw=heading,speed=(-step if reverse else step)/dt,steer=-angle/(1.85*dt),
                 brake=step/dt<abs(c['speed'])-.015 or step<.001,indicator=0)
        transmission(c,c['speed'],.55 if step else 0.,dt)
        return True


class Traffic:
    airfield=None
    _weather=None
    _east_edge=149.6
    _south_edge=149.6
    adhesion=travel_pace=1.

    @property
    def weather(self):
        return self._weather

    @weather.setter
    def weather(self,value):
        # One set of conditions per world tick for cars and dispatchers.
        self._weather=value
        self.adhesion=weather_grip(value)
        self.travel_pace=.30+.70*self.adhesion

    def __init__(self,terrain,clock,vehicle_profiles=None):
        self._east_edge=terrain.doc.get('frontier',{}).get('east',150.)-.4
        self._south_edge=terrain.doc.get('south',150.)-.4
        self.terrain=terrain;self.routes=routes(terrain.doc);self.last=clock();self.accumulator=0.;self.cars={};self.service=None;self.road_segments=road_segments(terrain.doc);self.tire_surfaces=TireSurface(terrain.doc)
        self._patrol_drives={}
        self.flow=TrafficFlow(self,terrain.doc)
        if not self.routes:return
        kinds=['sedan','hatchback','suv','sedan','hatchback','suv','sedan','hatchback','taxi','taxi','taxi']
        colors=['#667785','#a03236','#3e454a','#eeeff2','#31574d','#4a5e80','#b49c7b','#535764','#efbd28','#efbd28','#efbd28']
        # All five supplied models are used; the three taxis use the four-door SUV.
        models=['grand-tourer','muscle-coupe','luxury-suv','mid-engine-supercar','boxy-off-roader','luxury-suv','grand-tourer','muscle-coupe','luxury-suv','luxury-suv','luxury-suv']
        region=[j for j,r in enumerate(self.routes) if getattr(r,'regional',False)]
        for i,(kind,color) in enumerate(zip(kinds,colors)):
            # Keep mission-specific local loops and hotel visitor IDs stable.
            route_index=i-2 if len(self.routes)>4 and i in (6,7) else i%4
            if i<6 and region:
                route_index=region[(0,2,1,3,4,5)[i]]
            route=self.routes[route_index];d=(.19+.29*(i//4))*route.length
            if i<6 and region:
                # Spread existing cars over the north, hillside and city
                # rather than spawn a second fleet or crowd one crossing.
                d=(.07,.068,.23,.76,.36,.60)[i]*route.length
            x,z,yaw=route.sample(d)
            driver={**DEFAULT_AVATAR,'model':[1,14,5,18,3,13,4,16,2,15,6][i]}
            key='car-'+str(i+1)
            self.cars[key]=road_car(key,kind,models[i],color,[x,terrain.height(x,z)+.085,z],yaw,
                                    route_index,d,5.6+(i%3)*.65,driver,self.last,(vehicle_profiles or {}).get(models[i]))

        # Separate stable identity and spare-driver slots; don't replace an
        # existing civilian or create a proxy when the original model isn't installed.
        shape=(vehicle_profiles or {}).get('mustang-fastback')
        if shape:
            route_index=region[-1] if region else 3
            route=self.routes[route_index]
            for offset in range(0,int(route.length),7):
                d=(.77*route.length+offset)%route.length
                x,z,yaw=route.sample(d)
                if any(math.hypot(x-c['position'][0],z-c['position'][2])<10. for c in self.cars.values()):continue
                if any(math.hypot(x-j['center'][0],z-j['center'][1])<14. for j in self.flow.junctions):continue
                key='car-13'
                car=road_car(key,'sedan','mustang-fastback','#25272c',[x,terrain.height(x,z)+.085,z],yaw,
                             route_index,d,6.6,{**DEFAULT_AVATAR,'model':7},self.last,shape)
                car['driverIndex']=70
                self.cars[key]=car
                break

    def install_police(self,world):
        if not self.routes:return
        parts=self.static(world)
        shape=world.native_buildings.get('vehicles',{}).get('luxury-suv')
        def place(i,patrol,p,yaw,route,d):
            key=('police-patrol-' if patrol else 'police-station-')+str(i)
            driver={**DEFAULT_AVATAR,'model':(9,14)[i-1],'top':2,'topColor':2,'trousers':1,
                    'trousersColor':0,'shoes':2,'hairColor':0,'beard':0}
            car=road_car(key,'suv','luxury-suv','#bfc6c9',p,yaw,route,d,7.,driver,self.last,shape)
            if self.occupied(world,car,p,yaw,parts):return False
            # Civilian drivers already occupy indices 1..33 across three
            # reserve generations. Keep each former officer distinct too.
            car.update(police=True,patrol=patrol,driverIndex=(33 if patrol else 35)+i,
                       blueLight=False,siren=False,npc=patrol,parked=not patrol,driverAway=not patrol)
            if not patrol:car.update(home=p[:],homeYaw=yaw)
            self.cars[key]=car
            return True

        for i,bay in enumerate((world.police_station or {}).get('parking',())[:2],1):
            place(i,False,bay['position'][:],bay['yaw'],0,0.)
        # Cover the original town and the expanded harbor/ridge from the
        # first tick. Older maps still use the original two local tours.
        regional=[j for j,r in enumerate(self.routes) if getattr(r,'patrol_region',False)]
        starts=[(0,self.routes[0].length*.05),(2,self.routes[2].length*.92)]
        if len(regional)==2:
            starts=[(regional[0],27.),(regional[1],patrol_lane(self.routes[regional[1]],[48.,0.,332.])[0])]
        for i,(index,start) in enumerate(starts,1):
            route=self.routes[index]
            for attempt in range(72):
                d=(start+attempt*7.)%route.length
                x,z,yaw=route.sample(d)
                if any(math.hypot(x-j['center'][0],z-j['center'][1])<14. for j in self.flow.junctions):continue
                if any(math.hypot(x-c['position'][0],z-c['position'][2])<10. for c in self.cars.values()):continue
                if place(i,True,[x,self.terrain.height(x,z)+.085,z],yaw,index,d):break

    def install_fire_service(self,world):
        from fire_service import FireService
        bays=(world.fire_station or {}).get('parking',[])
        if bays:self.fire_service=FireService(self,world,bays)

    def place_initial(self,world):
        from vehicle_service import TowService
        self.service=TowService(self,world)
        parking=(self.service.station or {}).get('taxiParking')
        if parking:
            taxi=self.cars.get('car-11')
            if taxi:taxi.update(position=parking['position'][:],yaw=parking['yaw'],parked=True)
            b,s=parking['bounds'];self.tire_surfaces.add_rect(b[0],b[2],s[0],s[2],'parking')
        static=self.static(world)
        fire=getattr(world,'_reserved_fire_station',None)
        from village import overlap
        def free(c,p,yaw):
            return (not fire or not overlap(*car_bounds(p,yaw,c),*fire['bounds'])) and not self.occupied(world,c,p,yaw,static)
        for key,c in list(self.cars.items()):
            if free(c,c['position'],c['yaw']):continue
            route=self.routes[c['route']]
            for i in range(1,81):
                nd=(c['d']+i*5.)%route.length;x,z,yaw=route.sample(nd);p=[x,self.terrain.height(x,z)+.085,z]
                if free(c,p,yaw):
                    c.update(position=p,yaw=yaw,d=nd,parked=False);break
            else:self.cars.pop(key,None)
    def arm_tip(self,c,angles=None):
        arm=c['armProfile'];points=arm['pivots']+[arm['tip']];a=angles if angles is not None else c['armAngles']
        q=points[0][:];angle=0.
        for i in range(3):
            angle+=a[i];x,y,z=(points[i+1][j]-points[i][j] for j in range(3))
            q=[q[0]+x,q[1]+math.cos(angle)*y-math.sin(angle)*z,q[2]+math.sin(angle)*y+math.cos(angle)*z]
        p=local_point(c['position'],c['yaw'],q[0],q[2]);p[1]+=q[1]
        return p
    def step_arm(self,world,c,step,now,stale):
        if not c.get('armProfile') or stale or c['hp']<=0:return
        if abs(c['speed'])>.5 or any(abs(v)>.05 for v in c['input']):return
        for i,(lo,hi) in enumerate(((-.9,1.05),(-1.35,1.25),(-1.55,1.55))):
            a=c['armAngles'][:];a[i]=clamp(a[i]+c['armInput'][i]*step*.65,lo,hi)
            if a==c['armAngles']:continue
            p=self.arm_tip(c,a);ground=self.terrain.height(p[0],p[2])
            old=self.arm_tip(c);old_ground=self.terrain.height(old[0],old[2])
            if p[1]<ground-.20 and p[1]-ground<old[1]-old_ground:continue
            if math.hypot(p[0]-c['position'][0],p[2]-c['position'][2])<1.6 and p[1]<c['position'][1]+2.5:continue
            # Protect the load-bearing concrete frame and surrounding
            # buildings. Fence/cabin contacts are handled by the site.
            b=[p[0]-.12,p[1]-.12,p[2]-.12];d=[.24,.24,.24]
            if any(part.get('constructionTile') and prism_overlap(b,d,part) for part in world.village.construction_solids()):continue
            c['armAngles']=a
        if now>=c.get('bucketAt',0.) and c.get('bucketAction'):
            action=c['bucketAction'];c['bucketAt']=now+.55
            if hasattr(world,'excavate'):world.excavate(c,self.arm_tip(c),action)
    def install_titan(self,world):
        # Keep the gate and the through lane clear. Legacy worlds can have
        # a relocated gate or a player structure in the nominal footprint.
        base=self.terrain.doc['frontier']['sites']['base']
        gate=next(part for part in base['parts'] if part[0]=='gate-top')
        shape=dict(size=[4.,2.65,7.68],base=0.,
                   hull=[[-1.65,-3.84],[1.65,-3.84],[2.,-3.42],[2.,3.42],
                         [1.65,3.84],[-1.65,3.84],[-2.,3.42],[-2.,-3.42]])
        yaw=math.pi/2
        parts=self.static(world)
        for x,z in [(54.,gate[3]),(50.,122.),(60.,121.),(45.,122.)]:
            p=[x,self.terrain.height(x,z)+.085,z]
            c=road_car('titan-1','tank','titan-x01','#54563c',p,yaw,0,0.,0.,DEFAULT_AVATAR,self.last,shape)
            c.update(driverIndex=198,npc=False,driverAway=True,parked=True,home=p[:],homeYaw=yaw)
            if self.occupied(world,c,p,yaw,parts,walkers=False):continue
            self.cars[c['id']]=c
            return c

    def install_excavator(self,world):
        site=world.village.construction
        if not site:return
        part=site.get('excavator');spec=world.native_buildings.get('construction',{}).get(EXCAVATOR)
        if not part or not spec:return
        x,_,z=part['position'];p=[x,self.terrain.height(x,z)+.085,z];yaw=part['yaw']
        w,h,l=spec['size']
        c={'id':EXCAVATOR,'kind':'excavator','assetModel':EXCAVATOR,'color':'#e9b533',
           'constructionMachine':True,'width':w,'height':h,'length':l,
           'assetHash':part['hash'],'modelScale':part['scale'],'operatorEye':spec['operatorEye'],'operatorDriver':spec.get('operatorDriver'),
           'armProfile':spec.get('armProfile'),'armAngles':[0.,0.,0.],'armInput':[0.,0.,0.],'bucketSoil':0,'bucketAction':None,
           'home':p[:],'homeYaw':yaw,'position':p,'yaw':yaw,'speed':0.,'steer':0.,'brake':True,'indicator':0,
           'route':0,'d':0.,'cruise':0.,'owner':None,'ownerLife':None,'npc':False,'avatar':DEFAULT_AVATAR,
           'parked':True,'input':[0.,0.],'inputAt':self.last,'abandoned':None,'seatSlot':None,
           'hp':100,'damage':[0,0,0,0],'impactAt':-math.inf,'wreckedAt':None,'spawnSeq':0,
           'fireAt':None,'explodedAt':None,'explosionSeq':0,'driverAway':True,'driverGeneration':0,'serviceState':None,'towed':False}
        reset_motion(c)
        if self.occupied(world,c,p,yaw,self.static(world),walkers=False):
            raise ValueError('Original excavator spawn is obstructed')
        self.cars[c['id']]=c

    def snapshot(self,players,signal_time=None):
        self.sync_manual_services()
        if signal_time is None:signal_time=self.last
        rows=[];now=self.last
        for c in self.cars.values():
            owner=players.get(c['owner']);passenger=players.get(c.get('passenger')) or c.get('carpool')
            crew=c.get('fireCrew') if c.get('npc') else None
            rows.append({**{k:c[k] for k in ('id','kind','assetModel','color','position','yaw','speed','steer','brake','indicator','npc','hp','spawnSeq')},'damage':c['damage'][:],
                         **({'crash':c['crash'].copy()} if 'crash' in c else {}),
                         **({k:c[k] for k in ('width','height','length','assetHash','modelScale','operatorEye','operatorDriver','armAngles','bucketSoil')} if c.get('constructionMachine') else {}),
                         **({'width':c['width'],'height':c['height'],'length':c['length'],'serviceMachine':True} if c.get('serviceMachine') else {}),
                         **({'police':True,'patrol':c['patrol']} if c.get('police') else {}),
                         **({'stationDuty':True} if c.get('stationDuty') else {}),
                         **({'patrolDriverSlot':c['patrolDriverSlot']} if c.get('npc') and c.get('patrolDriverSlot') is not None
                            and (c.get('patrol') or c.get('stationDuty')) and not c.get('serviceState') else {}),
                         **vehicle_signals(c,c['id'],signal_time),
                         **({'collisionShape':c['collisionShape'],'width':vehicle_dimensions(c)[0],'height':vehicle_dimensions(c)[1],'length':vehicle_dimensions(c)[2]} if c.get('collisionShape') else {}),
                         **({'takeover':{'age':max(0.,signal_time-c['takeoverAt']),'side':-1,
                                       'duration':TAKEOVER_SECONDS,'landing':c['takeoverLanding'][:],
                                       'outside':c['takeoverOutside'][:]}}
                            if owner and signal_time<c.get('takeoverUntil',0.) else {}),
                         'driverSlot':owner['slot'] if owner else None,'avatar':owner['avatar'] if owner else c.get('eventAvatar',c.get('serviceAvatar',c['avatar'])) if c['npc'] or c.get('driverDefeatedAt') is not None else None,
                         **({'carpoolDriverSlot':c['commuterSlot']} if c.get('carpool') and c.get('npc') and 'commuterSlot' in c else {}),
                          'specialDriver':owner is None and bool(c.get('eventAvatar')),
                         **({k:c[k] for k in ('maintenanceService','maintenancePhase','maintenanceCrew')} if c.get('maintenanceService') else {}),
                         **({'maintenanceDig':c['maintenanceDig']} if c.get('maintenanceDig') else {}),
                         'eventPassenger':c.get('eventPassenger') if owner is None and c.get('eventTaxi') else None,
                         **({'custodySide':c['custodySide'],'escortAvatar':c.get('patrolPartner')} if c.get('custodySide') else {}),
                         'passengerSlot':passenger['slot'] if passenger else c['custodySlot'] if c.get('custodyNpc') else -640 if crew else -621 if c.get('maintenancePassenger') else c['patrolPartnerSlot'] if c.get('patrolPartner') else None,
                         'passengerAvatar':passenger['avatar'] if passenger else c.get('custodyNpc') or crew or c.get('maintenancePassenger') or c.get('patrolPartner'),
                         'taxiAvailable':self.taxi_available(c),
                         **({'publicBus':True,'busLine':c['busLine'],'busPassengers':c.get('busPassengers',[]),'busAtStop':bool(c.get('busAtStop')),'busNextStop':c.get('busNextStop')} if c.get('publicBus') else {}),
                         'taxiDestination':c.get('taxiDestination') if passenger else None,
                         'taxiWaiting':bool(c.get('taxiWait')),
                         'driverHp':c.get('driverHp',100),'driverDefeated':c.get('driverDefeatedAt') is not None,'driverHitSeq':c.get('driverHitSeq',0),
                         'passing':overtaking(c),'disabled':recovery_at(c) is not None,
                         'gear':c.get('gear',0),'rpm':c.get('rpm',0.) if c['hp']>0 and not c.get('towed') and ((c.get('npc') and not c.get('parked')) or c.get('owner') is not None) else 0.,
                         'engineLoad':c.get('engineLoad',0.),'shiftSeq':c.get('shiftSeq',0),'shiftLeft':c.get('shiftLeft',0.),
                         'slip':c.get('slip',0.),'pitch':c.get('pitch',0.),'roll':c.get('roll',0.),**snapshot_body(c),**tire_snapshot(c),
                         'impactSeq':c.get('impactSeq',0),'impactAge':max(0.,now-c['soundImpactAt']) if c.get('soundImpactAt') is not None else None,
                         'impactMaterial':c.get('impactMaterial'),'impactPower':c.get('impactPower',0.),'impactPosition':c.get('impactPosition'),
                         'condition':vehicle_condition(c),'sinkAge':c.get('sinkElapsed') if c.get('sinkingAt') is not None else None,
                          'waterLevel':c.get('sinkLevel'),'explosionSeq':c.get('explosionSeq',0),'towed':bool(c.get('towed')),'serviceState':c.get('serviceState'),
                         'fireRemaining':max(0.,FIRE_SECONDS-(now-c['fireAt'])) if c.get('fireAt') is not None and c.get('explodedAt') is None else None,
                         **({'extinguished':True} if c.get('extinguished') else {}),
                         **({'wreckPhysics':True} if c.get('explodedAt') is not None else {}),
                         'explosionAge':max(0.,now-c['explodedAt']) if c.get('explodedAt') is not None else None})
        return rows
    def simulation_time(self):
        return self.last-self.accumulator

    def hurt(self,c,zone,amount,now):
        if c['hp']<=0:return
        amount=max(1,min(100,int(amount)))
        c['hp']=max(0,c['hp']-amount)
        c['damage'][zone]=min(100,c['damage'][zone]+amount*2)
        if c['hp']<=FIRE_HP and c.get('fireAt') is None:
            c.pop('extinguished',None);c['fireAt']=now
        if c['hp']==0:
            c.pop('passPath',None);c.pop('passTrail',None)
            c.update(speed=0.,steer=0.,brake=True,wreckedAt=now,input=[0.,0.]);reset_motion(c,preserve_body=True)

    def blast_car(self,c,point,ray,damage,exposure,now):
        # A rocket delivers momentum on arrival. The independent fire timer
        # may trigger a later wreck explosion. Save velocity before hurt()
        # cuts the engine and clears the controls of a disabled car.
        p=c['position'];yaw=c['yaw']
        vx,vz=c.get('contactVelocity') or planar_velocity(yaw,c['speed'],c.get('sideSpeed',0.))
        spin=c.get('contactSpin',c.get('yawRate',0.))
        zone=record_crash(c,p,yaw,point,damage)
        self.hurt(c,zone,damage,now)
        if (not body_enabled(c) or c.get('serviceState')=='repairing' or
                c.get('constructionMachine')):return
        strength=clamp(exposure,0.,1.)/math.sqrt(vehicle_mass(c))
        if strength<.065:return
        dx,dz=p[0]-point[0],p[2]-point[2]
        if '_wreckRoll' in c:
            # During a flip the wheel datum is offset from the mass centre.
            up=chassis_axes(yaw,c)[1];pivot=c['_wreckRoll']['pivot']
            dx+=up[0]*pivot;dz+=up[2]*pivot
        distance=math.hypot(dx,dz)
        # At a centred roof/underbody hit there may be no horizontal
        # separation. Use the incoming direction, or lift vertically.
        if distance<.08:dx,dz=ray[0],ray[2]
        length=max(.001,math.hypot(dx,dz))
        dx/=length;dz/=length
        vx+=dx*7.2*strength;vz+=dz*7.2*strength
        scale=min(1.,MAX_SPEED/max(.01,math.hypot(vx,vz)))
        x,_,z=vehicle_local(c,point)
        width,_,length=vehicle_dimensions(c)
        side=clamp(2*x/width,-1.,1.);end=clamp(2*z/length,-1.,1.)
        twist=clamp((ray[0]*dz-ray[2]*dx)*1.25,-1.,1.)
        c.pop('passPath',None);c.pop('passTrail',None)
        if c.get('serviceState')=='departing':
            if self.service:self.service.departures.pop(c['id'],None)
            c['serviceState']=None
        # A displaced driver cannot resume an old route several metres
        # away. Keep the driver in the seat until a safe exit after landing.
        if (c.get('npc') and not c.get('driverAway') and not c.get('parked')
                and not c.get('eventDriver') and c.get('fireAt') is None):
            c.update(driverFlee=True,driverFleeAt=now)
        vy=c.get('verticalSpeed',0.)
        if c.get('airborne') and vy<0:vy*=1.-.8*min(1.,strength)
        c.update(contactVelocity=[vx*scale,vz*scale],contactSpin=clamp(spin+twist*strength,-1.7,1.7),
                 bodyPhysics=True,verticalSpeed=clamp(vy+6.6*strength,-10.,8.5),
                 rollRate=clamp(c.get('rollRate',0.)+side*strength*1.35,-2.,2.),
                 pitchRate=clamp(c.get('pitchRate',0.)-end*strength*.85,-1.5,1.5))
        self.impact_sound(c,point,'metal',16.*strength,now)

    def reset_damage(self,c):
        for key in ('takeoverAt','takeoverUntil','takeoverLanding','takeoverOutside'):c.pop(key,None)
        self.restore_wreck(c)
        c.pop('extinguished',None)
        reset_signals(c)
        if getattr(self,'medical',None):self.medical.detach_driver(c)
        c.pop('passPath',None);c.pop('passTrail',None)
        c.pop('eventAvatar',None)
        for k in ('eventTaxi','eventPassenger','eventDropoffD'):c.pop(k,None)
        for key in ('sinkingAt','sunkAt','sinkElapsed','sinkStart','sinkTarget','sinkLevel','sinkDepth','sinkDirection'):c.pop(key,None)
        c.update(driverHp=100,driverDefeatedAt=None,driverDisabledAt=None,driverFlee=False)
        c.update(hp=100,damage=[0,0,0,0],wreckedAt=None,impactAt=-math.inf,fireAt=None,explodedAt=None)
        c.pop('crash',None);c.pop('engineWear',None)
        c.pop('wheelBurst',None);c.pop('wheelHeat',None)
        reset_motion(c);c.pop('towRetryAt',None)
        # explosionSeq is monotonic even across repair and respawn.

    def explode(self,world,c,now):
        if c.get('explodedAt') is not None:return
        # Detaching the driver resets control inputs and planar velocity.
        motion=c.get('contactVelocity');spin=c.get('contactSpin',0.)
        c.pop('passPath',None);c.pop('passTrail',None)
        owner=c.get('owner');row=world.players.get(owner)
        if row and row.get('vehicle')==c['id']:
            # Use the same non-graphic game respawn as other defeats. Increment
            # life so an in-flight drive packet is not parsed as walking input.
            self.release(owner,row,now)
            spawn=world.vehicle_explosion_spawn()
            row.update(hp=100,life=row['life']+1,position=spawn,yaw=0.,move_at=now,shield=now+3,seat=None,seat_return=None,weapon=None,stance='walk',hitSeq=0,hitAt=None,hitZone=None,wounds=[])
        passenger=c.get('passenger');r=world.players.get(passenger)
        if r and r.get('vehicle')==c['id']:
            self.release(passenger,r,now)
            r.update(hp=100,life=r['life']+1,position=world.vehicle_explosion_spawn(),yaw=0.,move_at=now,shield=now+3,seat=None,seat_return=None,weapon=None,stance='walk',hitSeq=0,hitAt=None,hitZone=None,wounds=[])
        if c['npc'] and not c.get('driverAway'):
            p=self.safe_exit(world,c)
            driver=self.disembark_npc(world,c,p if p is not None else c['position'],now)
            if p is None:world.village.damage_npc(driver,None,100,now,'vehicle')
        c.update(hp=0,damage=[100,100,100,100],speed=0.,steer=0.,brake=True,indicator=0,input=[0.,0.],
                 owner=None,ownerLife=None,seatSlot=None,npc=False,wreckedAt=now,explodedAt=now,explosionSeq=c.get('explosionSeq',0)+1)
        # If the fuel ignites during a second launch, cutting the drivetrain
        # must not halt the flight or begin a stationary roll in midair.
        reset_motion(c,preserve_body=bool(motion))
        if motion:c.update(contactVelocity=motion,contactSpin=spin)
        else:c['_wreckLaunch']=True
        # Send one radial kick through the ordinary swept contact solver.
        # No teleports and no per-fragment physics or networking.
        for other in self.cars.values():
            if other is c or other['hp']<=0 or other.get('towed') or other.get('serviceState'):continue
            p=other['position'];origin=c['position']
            distance=math.dist(origin,p)
            if distance>=5.5:continue
            dx,dz=p[0]-origin[0],p[2]-origin[2]
            radius=math.hypot(dx,dz)
            vx,vz=other.get('contactVelocity') or planar_velocity(other['yaw'],other['speed'],other.get('sideSpeed',0.))
            zone=record_crash(other,p,other['yaw'],origin,25)
            self.hurt(other,zone,25,now)
            if radius<.01 or other.get('constructionMachine'):continue
            impulse=min(8.,(5.5-distance)*2.4/vehicle_mass(other))
            if impulse<.2:continue
            vx+=dx*impulse/radius;vz+=dz*impulse/radius
            scale=min(1.,MAX_SPEED/max(.01,math.hypot(vx,vz)))
            other['contactVelocity']=[vx*scale,vz*scale]
            self.impact_sound(other,p,'metal',impulse,now)

    def restore_wreck(self,c):
        c.pop('_wreckLaunch',None)
        roll=c.pop('_wreckRoll',None)
        if roll:
            c['position']=roll['origin'][:]
            reset_motion(c)

    def start_roll(self,world,c,static):
        # Restrict the impulse to road cars on open, approximately level
        # ground. Sweep a conservative bound for the whole turn, including
        # the apex, so even thin rafters can veto the launch.
        if (not body_enabled(c) or c.get('constructionMachine') or c.get('serviceMachine')
                or c.get('maintenanceService') or c.get('serviceState')):return
        p=c['position'];yaw=c['yaw'];w,h,length=vehicle_dimensions(c)
        ground=self.terrain.height(p[0],p[2])
        if abs(p[1]-ground-RIDE)>.22:return
        a,b=math.cos(yaw),math.sin(yaw)
        radius=math.hypot(w,h)/2+.05
        dx=abs(a)*radius+abs(b)*length/2
        dz=abs(b)*radius+abs(a)*length/2
        heights=[self.terrain.height(p[0]+a*x+b*z,p[2]-b*x+a*z)
                 for x in (-radius,radius) for z in (-length/2,length/2)]
        if any(abs(y-ground)>.18 for y in heights):return
        floor=max(ground,*heights)+.025
        pivot=vehicle_base(c)+h/2
        speed=5.45
        low=min(floor,p[1]+vehicle_base(c))
        top=p[1]+pivot+speed*speed/19.62+radius
        box=([p[0]-dx,low,p[2]-dz],[2*dx,top-low,2*dz])
        if any(prism_overlap(*box,r) for r in nearby_collision_volume(static,*box,.001)):return
        c['_wreckRoll']=dict(origin=p[:],floor=floor,pivot=pivot,velocity=speed,
                             center=p[1]+pivot,angle=0.,rate=math.pi*9.81/(2*speed),
                             sign=-1 if c.get('crash',{}).get('x',0)>0 else 1)

    def step_roll(self,world,c,step,static):
        roll=c['_wreckRoll']
        if roll.get('rest'):return
        # Rotate about the centre, not the model's wheel datum. Both the
        # server SAT hull and interpolated browser mesh use this same pose.
        w,h,_=vehicle_dimensions(c);a,b=math.cos(c['yaw']),math.sin(c['yaw'])
        x,_,z=roll['origin'];pivot=roll['pivot']
        for _ in range(2):
            dt=step/2
            angle=min(math.pi,roll['angle']+dt*roll['rate'])
            theta=roll['sign']*angle
            sn,cs=math.sin(theta),math.cos(theta)
            support=roll['floor']+(abs(sn)*w+abs(cs)*h)/2
            v=roll['velocity']-9.81*dt
            center=roll['center']+dt*(v+4.905*dt)
            if center<=support:
                center=support
                v=-.21*v if v<-.95 else 0.
            p=[x+a*sn*pivot,center-cs*pivot,z-b*sn*pivot]
            saved=save_body(c)
            c.update(roll=theta,pitch=0.,bodyPhysics=True,airborne=center>support,
                     verticalSpeed=v,wheelContact=[False]*4,traction=0.)
            if self.occupied(world,c,p,c['yaw'],static):
                # Stop angular motion at a new contact. Continue falling
                # onto the obstacle, then resume gravity when it moves off.
                restore_body(c,saved)
                roll.update(rate=0.,velocity=0.)
                if not roll['angle']:self.restore_wreck(c)
                return
            c['position']=p
            roll.update(center=center,velocity=v,angle=angle)
            if center==support and not v and (angle==math.pi or not roll['rate']):
                roll['rest']=True
                return

    def hit_driver(self,world,c,damage,now):
        if not c.get('npc') or c.get('owner') is not None or c.get('towed') or c.get('driverDefeatedAt') is not None:return False
        hp=max(0,c.get('driverHp',100)-max(1,int(damage)))
        c.update(driverHp=hp,driverHitSeq=c.get('driverHitSeq',0)+1)
        if hp>0:
            if not c.get('eventDriver'):c.update(driverFlee=True,driverFleeAt=now+1.5)
            return False
        # Keep the defeated character in its seat until recovery or takeover.
        # The car itself is not destroyed by the avatar hit.
        c.pop('passPath',None);c.pop('passTrail',None);c.pop('parkAfterService',None)
        if self.service:self.service.departures.pop(c['id'],None)
        c.update(driverDefeatedAt=now,driverDisabledAt=now,driverFlee=False,driverAway=True,npc=False,
                 serviceState=None,speed=0.,steer=0.,brake=True,indicator=0,input=[0.,0.],abandoned=None)
        reset_motion(c)
        if getattr(world,'medical',None) and not c.get('eventDriver'):world.medical.queue_driver(c,now)
        city=getattr(world,'city_life',None)
        if city and c.get('commuterSlot') is not None:
            # Fallback for worlds without a hospital: don't lose the saved
            # resident when an ordinary defeated driver has no medical queue.
            n=city.displaced_driver(c,self.safe_exit(world,c) or c['position'],c['yaw'],now)
            if n is not None:world.village.damage_npc(n,None,100,now,'torso')
        return True

    def disembark_npc(self,world,c,p,now):
        dx=p[0]-c['position'][0];dz=p[2]-c['position'][2]
        yaw=math.atan2(-dx,-dz) if math.hypot(dx,dz)>.01 else c['yaw']
        driver=world.village.add_driver(c,p,yaw,now)
        if 0<c.get('driverHp',100)<100:driver.update(hp=c['driverHp'],hit_at=now,hit_zone='torso',hit_seq=driver['hit_seq']+1)
        c['driverAway']=True;c.pop('passPath',None);c.pop('passTrail',None)
        return driver

    def escape_burning_car(self,world,c,now):
        if not c['npc'] or abs(c['speed'])>2.2 or c.get('eventDriver'):return False
        if c.get('driverAway'):
            c.update(npc=False,speed=0.,steer=0.,brake=True,input=[0.,0.]);return True
        p=self.safe_exit(world,c)
        if p is None:return False
        self.disembark_npc(world,c,p,now)
        c.update(npc=False,speed=0.,steer=0.,brake=True,input=[0.,0.],abandoned=now);reset_motion(c)
        return True

    def impact_sound(self,c,position,material,strength,now):
        if strength<.9 or now-c.get('soundImpactAt',-math.inf)<.40:return
        c.update(impactSeq=c.get('impactSeq',0)+1,soundImpactAt=now,impactMaterial=material,
                 impactPower=min(1.,.15+strength/17.),impactPosition=[position[0],position[1]+.65,position[2]])

    def contact(self,c,q,angle,static,speed):
        other=next((o for o in self.collision_candidates(q,collision_radius(c)+.12,c)
                    if car_intersects(q,angle,o['position'],o['yaw'],c,o)),None)
        v=planar_velocity(angle,speed,c.get('sideSpeed',0.))
        if other:
            ow,_,ol=vehicle_dimensions(other)
            n=contact_normal(q,angle,other['position'],other['yaw'],(ow,ol),c,other)
            ov=tuple(other.get('contactVelocity') or planar_velocity(other['yaw'],other['speed'],other.get('sideSpeed',0.)))
            return n,other,None,v,ov
        for service in (self.service,getattr(self,'medical',None)):
            if service_contact(c,q,angle,service):
                shape=service.collision_shape;sw,_,sl=vehicle_dimensions(shape)
                n=contact_normal(q,angle,service.position,service.yaw,(sw,sl),c,shape)
                if n is not None:return n,None,{'kind':'service-vehicle','outline':footprint(service.position,service.yaw,shape)},v,(0.,0.)
        b,s=car_bounds(q,angle,c)
        hit=next((o for o in nearby_collision_volume(static,b,s,.001) if vehicle_solid_intersects(q,angle,o,c)),None)
        if hit is not None:
            pieces=hit.get('pieces',[hit]) if isinstance(hit,dict) else [hit]
            for part in pieces:
                if not vehicle_solid_intersects(q,angle,part,c):continue
                b,s=part['bounds'] if isinstance(part,dict) else part
                center=[b[i]+s[i]/2 for i in range(3)]
                n=contact_normal(q,angle,center,0.,(s[0],s[2]),c)
                if n is not None:return n,None,part,v,(0.,0.)
        # Boundaries, slopes, and service vehicles remain solid.
        l=math.hypot(*v);n=(-v[0]/l,-v[1]/l) if l>.001 else (0.,0.)
        return n,None,hit,v,(0.,0.)

    def collision(self,world,c,q,angle,speed,static,now,*,blocked=False,contact=None):
        if not blocked and not self.occupied(world,c,q,angle,static,walkers=False):return
        n,other,hit,v,ov=contact or self.contact(c,q,angle,static,speed)
        if n is None:return
        strength=max(0.,-((v[0]-ov[0])*n[0]+(v[1]-ov[1])*n[1]))
        material='metal' if other else 'stone'
        if isinstance(hit,dict):
            material='fence' if hit.get('asset')=='construction-fence' else 'metal' if hit.get('kind') in ('service-vehicle','street-furniture') else 'wood' if hit.get('kind')=='tree' or hit.get('doorLeaf') or hit.get('furniture') else 'glass' if hit.get('windowPane') or hit.get('type') in ('glass','window') else 'stone'
        if strength<2.8 or now-c['impactAt']<.45:
            self.impact_sound(c,q,material,strength,now)
            return
        amount=max(1,min(85,round((strength-2.5)*2.1+(strength-2.5)**2*.12)))
        c['impactAt']=now
        point=crash_point(c,q,angle,n,other,hit)
        self.impact_sound(c,point,material,strength,now)
        zone=record_crash(c,q,angle,point,amount)
        self.hurt(c,zone,amount,now)
        if other and now-other['impactAt']>=.45:
            other['impactAt']=now
            self.impact_sound(other,point,'metal',strength,now)
            received_damage=max(1,round(amount*min(1.25,vehicle_mass(c)/vehicle_mass(other))*.80))
            zone=record_crash(other,other['position'],other['yaw'],point,received_damage)
            self.hurt(other,zone,received_damage,now)
        if other and other.get('serviceState') not in ('repairing','departing') and not other.get('towed'):
            # Preserve the impulse calculated from pre-damage velocities,
            # even if hurt() just disabled the recipient's drivetrain.
            _,received,_=contact_impulse(v,ov,n,vehicle_mass(c),vehicle_mass(other),.24)
            length=math.hypot(*received)
            if length>.6:
                scale=min(1.,16./length)
                local=vehicle_local(other,c['position'])
                force=(-n[0],-n[1]);a=other['yaw']
                fx=math.cos(a)*force[0]-math.sin(a)*force[1]
                fz=math.sin(a)*force[0]+math.cos(a)*force[1]
                spin=clamp((local[2]*fx-local[0]*fz)*strength*.12,-1.7,1.7)
                other.update(contactVelocity=[received[0]*scale,received[1]*scale],contactSpin=spin)
        return amount

    def push_contact(self,world,c,p,q,angle,speed,static,step,now):
        """Try a small collision-safe displacement before blocking the driver.
        A slow bumper contact moves the other car, independently of damage
        cooldowns. Both bodies keep their last safe pose if there is no room.
        """
        if c['hp']<=0 or math.hypot(q[0]-p[0],q[2]-p[2])<1e-6:return None
        n,other,_,v,ov=self.contact(c,q,angle,static,speed)
        idle_service=None
        if other is None:
            # Idle emergency vehicles use the same physical shell even
            # while outside the manually driven traffic roster. Active jobs
            # remain under the service controller, not the shove solver.
            idle_service=next((s for s in (self.service,getattr(self,'medical',None))
                               if service_contact(c,q,angle,s) and s.phase=='idle' and abs(s.speed)<.2 and
                               not getattr(s,'target',None) and not getattr(s,'patient',None)),None)
            if idle_service:
                other={**idle_service.collision_shape,'position':idle_service.position[:],'yaw':idle_service.yaw,
                       'owner':None,'hp':idle_service.hp,'speed':0.}
        if other is None or n is None or other.get('towed') or other.get('serviceState') or other.get('sinkingAt') is not None:return None
        # The construction machine can shove ordinary cars, but a normal car
        # cannot slide a heavy parked excavator around like a lightweight prop.
        ratio=vehicle_mass(c)/vehicle_mass(other)
        if other.get('constructionMachine') and ratio<.30:return None
        moving_in=-((q[0]-p[0])*n[0]+(q[2]-p[2])*n[1])
        if moving_in<=1e-6:return None
        ow,_,ol=vehicle_dimensions(other);start=other['position']
        manifold=contact_manifold(q,angle,start,other['yaw'],(ow,ol),c,other)
        if not manifold:return None
        depth,n=manifold
        distance=max(.002,depth+.003)
        # Limit the correction to this sweep's travel. Never teleport a
        # deeply overlapping body or move a car through a third body/wall.
        if distance>math.hypot(q[0]-p[0],q[2]-p[2])+.025 or distance>.32:return None
        count=max(1,math.ceil(distance/.06))
        target=start
        for i in range(1,count+1):
            d=distance*i/count
            probe=[start[0]-n[0]*d,0.,start[2]-n[1]*d]
            probe[1]=start[1] if body_enabled(other) and other.get('bodyPhysics') else self.terrain.height(probe[0],probe[2])+.085
            if abs(probe[1]-target[1])>.30 or self.occupied(world,other,probe,other['yaw'],static,walkers=False,allow_water=True):
                return None
            target=probe
        other['position']=target
        if idle_service:idle_service.position=target[:]
        if self.occupied(world,c,q,angle,static,walkers=False,allow_water=True):
            other['position']=start
            if idle_service:idle_service.position=start[:]
            return None
        self.pedestrian_contact(world,other,start,target,other['yaw'],min(3.2,distance/max(step,1e-6)),static,now,passive=True)
        if idle_service:
            idle_service.speed=0.
            return q,speed*clamp(.84+.055*math.log(max(.3,ratio)),.70,.94)*(.72 if abs(speed)>2.8 else 1.)
        # Repeated slow contact preserves useful drive force rather than
        # resetting speed to zero. A heavy recipient resists more strongly.
        # Hard crashes keep the existing pre-damage impulse and deformation.
        push_speed=min(3.2,distance/max(step,1e-6)*(.62+.16*min(2.,ratio)))
        existing=other.get('contactVelocity')
        old=tuple(existing or (0.,0.))
        along=-(old[0]*n[0]+old[1]*n[1])
        if push_speed>along:
            other['contactVelocity']=[old[0]-n[0]*(push_speed-along),old[1]-n[1]*(push_speed-along)]
        other.setdefault('contactSpin',0.)
        # If a vehicle has been pushed off its scripted NPC route, the
        # passive solver owns its movement until it comes to rest; never
        # jump straight back to the old lane coordinates.
        other.pop('passPath',None);other.pop('passTrail',None)
        other.update(brake=True,slip=min(1.,push_speed/4.))
        if other.get('npc') and not other.get('parked'):
            other['indicator']=0
        owner=world.players.get(other.get('owner'))
        if owner and owner.get('vehicle')==other['id']:
            owner.update(position=target[:],yaw=other['yaw'],weapon=None)
        if self.water_depth(target[0],target[2])>=.35:
            self.begin_sink(world,other,target,other['yaw'],push_speed,now,static)
        # A gentle push is not a damaging crash. At higher speeds still
        # lose substantial speed and keep the original collision impulse.
        retain=clamp(.84+.055*math.log(max(.3,ratio)),.70,.94)
        if abs(speed)>2.8:retain*=.72
        return q,speed*retain

    def resolve_contact(self,world,c,p,q,angle,speed,static,step,contact=None,safe_yaw=None):
        # The manifold belongs to the rejected probe, including its 3D
        # orientation. The live body has already rolled back to the last
        # accepted pose. Never re-test that probe with the rolled-back tilt.
        n,other,hit,v,ov=contact if contact is not None else self.contact(c,q,angle,static,speed)
        if n is None:n=(0.,0.)
        first,second,closing=contact_impulse(v,ov,n,vehicle_mass(c),vehicle_mass(other) if other else None)
        # A tangential hit retains momentum along the obstacle. A nose-on hit
        # loses it and may rebound a little. Never move an overlapping probe.
        vx,vz=first;vx*=.86;vz*=.86
        if closing<.15:
            projection=vx*n[0]+vz*n[1]
            if projection<0:vx-=projection*n[0];vz-=projection*n[1]
        if c['hp']<=0:vx=vz=0.
        # collision() already transfers the pre-damage impulse once.
        yaw=c['yaw'] if safe_yaw is None else safe_yaw
        out=clamp(-math.sin(yaw)*vx-math.cos(yaw)*vz,-REVERSE,MAX_SPEED)
        side=clamp(math.cos(yaw)*vx-math.sin(yaw)*vz,-6.,6.)
        lateral=math.cos(yaw)*n[0]-math.sin(yaw)*n[1]
        longitudinal=-math.sin(yaw)*n[0]-math.cos(yaw)*n[1]
        c.update(sideSpeed=side,yawRate=clamp(c.get('yawRate',0.)*.35+lateral*closing*.05,-.65,.65),
                 slip=min(1.,abs(side)/3.2))
        if body_enabled(c):
            # A tree does not reset a hillside chassis to the flat-road
            # cosmetic +/- 0.14 rad range. Apply the impact as angular
            # momentum about the existing physical pitch and roll.
            c['pitchRate']=clamp(c.get('pitchRate',0.)+longitudinal*min(.85,.045*closing),-1.7,1.7)
            c['rollRate']=clamp(c.get('rollRate',0.)+lateral*min(.85,.045*closing),-1.7,1.7)
        else:
            c.update(pitch=clamp(c.get('pitch',0.)-.014*closing,-.14,.11),
                     roll=clamp(c.get('roll',0.)+lateral*closing*.012,-.15,.15))
        # Advance only into a clear tangential/rebound position. In the
        # sprung case integrate the wheel/ground contact for this exact
        # displacement; a fixed Y rebound can bury or suspend the tires.
        if math.hypot(vx,vz)>.08:
            x,z=p[0]+vx*step*.65,p[2]+vz*step*.65
            before=save_body(c)
            trial,state=suspension_step(c,self.terrain,p,x,z,yaw,step,start_yaw=yaw)
            c.update(state)
            if not self.occupied(world,c,trial,yaw,static,walkers=False):return trial,out
            restore_body(c,before)
        # Keep the last clear pose. A rejected rebound cannot retain side
        # momentum directed into the obstruction on the following tick.
        c['sideSpeed']=0.
        return p,0. if closing>.15 else out

    def contact_step(self,c,p,x,z,yaw,dt,start_yaw):
        wreck=c.get('_wreckRoll')
        if not wreck:return suspension_step(c,self.terrain,p,x,z,yaw,dt,start_yaw=start_yaw)
        # Inverted wrecks have no suspension support. Sweep the original
        # centre of mass while finishing the roll, then land on the roof.
        # Return a trial pose without mutating the last accepted one.
        w,h,length=vehicle_dimensions(c);pivot=wreck['pivot']
        angle=min(math.pi,abs(c['roll'])+dt*wreck['rate'])*wreck['sign']
        sn,cs=math.sin(angle),math.cos(angle)
        a,b=math.cos(yaw),math.sin(yaw)
        half=(abs(cs)*w+abs(sn)*h)*.5
        ground=max(self.terrain.height(x,z),*(self.terrain.height(x+a*i+b*j,z-b*i+a*j)
                    for i in (-half,half) for j in (-length/2,length/2)))
        support=ground+.025+(abs(sn)*w+abs(cs)*h)*.5
        velocity=c.get('verticalSpeed',0.)-9.81*dt
        center=p[1]+math.cos(c['roll'])*pivot+(velocity+4.905*dt)*dt
        if center<=support:
            center=support
            velocity=-.21*velocity if velocity<-.95 else 0.
        q=[x+a*sn*pivot,center-cs*pivot,z-b*sn*pivot]
        return q,dict(roll=angle,pitch=0.,verticalSpeed=velocity,airborne=center>support or velocity>0,
                      bodyPhysics=True,rollRate=0.,pitchRate=0.,wheelContact=[False]*4,traction=0.)

    def settle_body(self,world,c,p,yaw,dt,static):
        if not body_enabled(c) or dt<=1e-9:return p
        before=save_body(c)
        x,z=p[0],p[2]
        if '_wreckRoll' in c:
            up=chassis_axes(yaw,c)[1];pivot=c['_wreckRoll']['pivot']
            x+=up[0]*pivot;z+=up[2]*pivot
            c['_wreckRoll']['rate']=0.
        q,state=self.contact_step(c,p,x,z,yaw,dt,yaw)
        c.update(state)
        # When underneath real geometry never move the chassis into it.
        if self.occupied(world,c,q,yaw,static,walkers=False,allow_water=True):
            restore_body(c,before)
            if '_wreckRoll' in c and c.get('verticalSpeed',0.)<=0:c['airborne']=False
            # Contact constrains the blocked degree of freedom, not the
            # accepted hillside orientation. Dampen repeated blocked impulses.
            c['verticalSpeed']=0.
            c['pitchRate']=c.get('pitchRate',0.)*.35
            c['rollRate']=c.get('rollRate',0.)*.35
            return p
        return q

    def passive_contact(self,world,c,step,static,now):
        velocity=c.get('contactVelocity')
        if not velocity:return False
        clear_tire_state(c)
        p=c['position'];vx,vz=velocity;spin=c.get('contactSpin',0.)
        yaw=c['yaw'];angle=wrap(yaw+spin*step)
        # Sweep the vertical arc and rotating corners as well as horizontal
        # travel, including a nearly vertical blast under a thin canopy.
        radius=math.hypot(*vehicle_dimensions(c)[::2])/2
        angular=abs(spin)+abs(c.get('pitchRate',0.))+abs(c.get('rollRate',0.))
        x,z=p[0],p[2];wreck=c.get('_wreckRoll')
        if wreck:
            up=chassis_axes(yaw,c)[1];x+=up[0]*wreck['pivot'];z+=up[2]*wreck['pivot']
            if abs(c['roll'])<math.pi:angular+=wreck['rate']
        count=max(1,math.ceil((math.hypot(vx,vz,c.get('verticalSpeed',0.))+angular*radius)*step/.20))
        q=p;actual=yaw
        for i in range(1,count+1):
            t=i/count;next_yaw=wrap(yaw+wrap(angle-yaw)*t)
            before=save_body(c)
            tx,tz=x+vx*step*t,z+vz*step*t
            candidate,body=self.contact_step(c,q,tx,tz,next_yaw,step/count,actual)
            c.update(body)
            if self.occupied(world,c,candidate,next_yaw,static,walkers=False,allow_water=True):
                restore_body(c,before)
                candidate,body=self.contact_step(c,q,tx,tz,actual,step/count,actual);c.update(body)
                if self.occupied(world,c,candidate,actual,static,walkers=False,allow_water=True):
                    rebound=None
                    if c.get('airborne') or before.get('airborne'):
                        # The car may be travelling broadside. Transfer the
                        # actual incoming velocity, not just forward speed.
                        normal,other,hit,_,ov=self.contact(c,candidate,actual,static,0.)
                        if other:
                            if not normal:
                                dx,dz=q[0]-other['position'][0],q[2]-other['position'][2]
                                distance=math.hypot(dx,dz)
                                normal=(dx/distance,dz/distance) if distance>.01 else (1.,0.)
                            self.collision(world,c,candidate,actual,0.,static,now,blocked=True,
                                           contact=(normal,other,hit,(vx,vz),ov))
                            # Slide off the roof edge instead of zeroing all
                            # momentum and freezing in the air until ignition.
                            nx,nz=normal
                            along=vx*nx+vz*nz
                            outward=max(1.45,-along*.22)
                            rebound=(vx+(outward-along)*nx,vz+(outward-along)*nz)
                    restore_body(c,before)
                    q=self.settle_body(world,c,q,actual,step/count,static)
                    vx,vz=rebound or (0.,0.)
                    spin=0.;break
                next_yaw=actual;spin=0.
            before_speed=math.hypot(vx,vz)
            after=self.pedestrian_contact(world,c,q,candidate,next_yaw,before_speed,static,now,passive=True)
            if before_speed>1e-6:vx*=after/before_speed;vz*=after/before_speed
            q=candidate;actual=next_yaw
            if self.water_depth(tx,tz)>=.35:
                bottom=car_bounds(q,actual,c)[0][1] if wreck else q[1]+vehicle_base(c)
                if bottom<=self.terrain.water(tx,tz)+.18:
                    c.pop('_wreckRoll',None)
                    self.begin_sink(world,c,[tx,bottom if wreck else q[1],tz],actual,math.hypot(vx,vz),now,static);return True
        c.update(position=q,yaw=actual)
        decay=math.exp(-step*(.025 if c.get('airborne') else 2.15));vx*=decay;vz*=decay;spin*=math.exp(-step*(.40 if c.get('airborne') else 3.4))
        c['speed']=-math.sin(actual)*vx-math.cos(actual)*vz
        c['brake']=True;c['slip']=min(1.,math.hypot(vx,vz)/4.)
        if math.hypot(vx,vz)>.16 or abs(spin)>.08 or c.get('airborne'):
            c['contactVelocity']=[vx,vz];c['contactSpin']=spin
        else:
            c.pop('contactVelocity',None);c.pop('contactSpin',None);c['speed']=0.;c['slip']=0.
            # A bump must not silently dismiss a living driver. Once the
            # impulse has settled the driver can manoeuvre back to the lane.
            if (c.get('npc') and not c.get('parked') and c.get('fireAt') is None
                    and c['hp']>0 and not c.get('driverAway') and not c.get('driverFlee')
                    and not c.get('maintenanceService') and not c.get('fireDuty')):
                c['_rejoin']=True
        if wreck:
            # Repair and loading must right the car where it actually landed.
            up=chassis_axes(actual,c)[1]
            x=q[0]+up[0]*wreck['pivot'];z=q[2]+up[2]*wreck['pivot']
            ground=self.terrain.height(x,z)
            wreck.update(origin=[x,ground+RIDE,z],rest='contactVelocity' not in c,
                         center=q[1]+up[1]*wreck['pivot'],floor=ground+.025,
                         velocity=c['verticalSpeed'],angle=abs(c['roll']))
        owner=world.players.get(c.get('owner'))
        if owner and owner.get('vehicle')==c['id']:owner.update(position=q[:],yaw=actual,weapon=None)
        return True

    def moving_vehicle_corridors(self):
        # Predict only a short local corridor for avoidance, never use
        # this enlarged warning area as the actual collision shape.
        cars=[c for c in self.cars.values() if not c.get('towed') and c.get('sinkingAt') is None]
        for service in (self.service,getattr(self,'medical',None)):
            if service and service.station and not getattr(service,'manualCar',None):
                cars.append({**service.collision_shape,'position':service.position,'yaw':service.yaw,'speed':service.speed})
        corridors=[]
        for c in cars:
            vx,vz=c.get('contactVelocity') or planar_velocity(c['yaw'],c.get('speed',0.),c.get('sideSpeed',0.))
            speed=math.hypot(vx,vz)
            if speed<.45:continue
            f=(vx/speed,vz/speed);side=(-f[1],f[0]);p=c['position']
            # Only the four limits are used. Avoid a polygon and two
            # transient arrays per moving vehicle per pedestrian step.
            a,b=math.cos(c['yaw']),math.sin(c['yaw'])
            px,pz=p[0],p[2]
            if _kernels is not None:
                limits=_kernels.corridor_limits(px,pz,a,b,f[0],f[1],_outline(c))
                corridors.append((p,c['yaw'],c,f,side,speed,*limits))
                continue
            back=left=math.inf;front=right=-math.inf
            for x,z in _outline(c):
                dx=px+x*a+z*b-px;dz=pz-x*b+z*a-pz
                u=dx*f[0]+dz*f[1];v=dx*side[0]+dz*side[1]
                if u<back:back=u
                if u>front:front=u
                if v<left:left=v
                if v>right:right=v
            corridors.append((p,c['yaw'],c,f,side,speed,back,front,left,right))
        return corridors

    def pedestrian_caution(self,world,c,target):
        # AI drivers ease off when a person is in their path. This is a
        # moving yield, not an indefinite rigid collision stop.
        crawl=2.4*self.travel_pace
        if target<=crawl:return target
        horizon=.85+1.55*(1.-self.adhesion)
        p=c['position'];yaw=c['yaw'];f=(-math.sin(yaw),-math.cos(yaw));side=(-f[1],f[0]);w,h,l=vehicle_dimensions(c)
        corridor=(p,yaw,c,f,side,max(target,abs(c.get('speed',0.))),-l/2,l/2,-w/2,w/2)
        # Most people are outside the warning square. Compute its exact
        # extent once and reject before calling the full perception solver.
        reach=corridor[5]*horizon+8.
        for r in world.village.npcs:
            q=r['position']
            if abs(q[0]-p[0])>reach or abs(q[2]-p[2])>reach:continue
            if r['hp']>0 and not r.get('medicalInCar') and r.get('vehicleDownAt') is None and self.pedestrian_danger(q,corridor,horizon,r.get('velocity')) is not None:return crawl
        for r in world.players.values():
            q=r['position']
            if abs(q[0]-p[0])>reach or abs(q[2]-p[2])>reach:continue
            if not r.get('vehicle') and self.pedestrian_danger(q,corridor,horizon) is not None:return crawl
        return target

    def pedestrian_danger(self,p,corridor,horizon=1.15,velocity=None):
        origin,yaw,c,f,side,speed,back,front,left,right=corridor
        dx,dz=p[0]-origin[0],p[2]-origin[2]
        if abs(dx)>speed*horizon+8. or abs(dz)>speed*horizon+8.:return None
        base=origin[1]+vehicle_base(c);height=vehicle_dimensions(c)[1]
        if p[1]+1.6<=base or p[1]+.015>=base+height:return None
        along=dx*f[0]+dz*f[1];across=dx*side[0]+dz*side[1]
        if along<back-.36:return None
        gap=max(0.,along-front-.36)
        if gap>speed*horizon+.30:return None
        eta=gap/max(speed,.45)
        if not left-.38<=across<=right+.38:
            # A driver can anticipate a walker stepping off the curb.
            # Only the warning uses this short projection. Impacts and
            # pedestrian escape routes still use the real positions.
            if not velocity or not eta:return None
            lateral=velocity[0]*side[0]+velocity[2]*side[1]
            if not left-.38<=across+clamp(lateral,-3.,3.)*min(.9,eta)<=right+.38:return None
        return eta,across

    def pedestrian_notice(self,world,npc,threat,now):
        # Fictional character perception. A prediction alone is not
        # awareness: check view direction, occlusion and reaction time.
        origin,_,car,_,_,_,_,_,_,_=threat
        p=npc['position'];dx=origin[0]-p[0];dz=origin[2]-p[2];distance=math.hypot(dx,dz)
        key=car.get('id');seen=npc.get('trafficNotice')
        if seen and seen['id']==key and now-seen['last']<.35 and now>=seen['ready']:
            seen['last']=now
            return True
        if seen and seen['id']==key and now-seen['last']<.16:return False
        yaw=npc.get('yaw',0.);facing=(-math.sin(yaw)*dx-math.cos(yaw)*dz)/max(.001,distance)
        busy=bool(npc.get('dialogue') or npc.get('activity') in ('repair','checkout','shop','browse','talk'))
        # Near motor sound can alert a character outside its visual field,
        # but not instantaneously, nor through intervening solid geometry.
        visual=facing>=(-.15 if not busy else .35)
        audible=distance<=4.2
        if not (visual or audible):
            npc.pop('trafficNotice',None);return False
        eye=[p[0],p[1]+1.45,p[2]]
        aim=[origin[0],origin[1]+vehicle_base(car)+vehicle_dimensions(car)[1]*.55,origin[2]]
        delta=[a-b for a,b in zip(aim,eye)];length=math.sqrt(sum(v*v for v in delta))
        b=[min(a,v) for a,v in zip(eye,aim)];s=[abs(a-v) for a,v in zip(eye,aim)]
        parts=self.static(world)
        if length>.1:
            direction=[v/length for v in delta]
            if any(prism_ray(eye,direction,o if isinstance(o,dict) else {'bounds':o},length)<length-.1
                   for o in nearby_collision_volume(parts,b,s,.01)):
                npc.pop('trafficNotice',None);return False
        if not seen or seen['id']!=key or now-seen['last']>=.35:
            # Stable per-character variation, not a random outcome every tick.
            slot=abs(int(npc.get('slot',0)))
            delay=.22+(slot%7)*.045+(.20 if busy else 0.)+(.16 if not visual else 0.)
            npc['trafficNotice']={'id':key,'last':now,'ready':now+delay}
            return False
        seen['last']=now
        return now>=seen['ready']

    def pedestrian_evade(self,world,npc,now,dt,corridors):
        if npc['hp']<=0 or npc.get('medicalInCar') or npc.get('medicalState') in ('onboard','treating') or npc.get('vehicleDownAt') is not None:return False
        p=npc['position'];goal=npc.get('vehicleEvadeGoal')
        def clear(q,others):
            return (abs(q[1]-p[1])<=.301 and abs(q[0])<=148.5 and -148.5<=q[2]<=self._south_edge-1.1 and
                    self.terrain.water(q[0],q[2])<=max(0.,q[1]+.05) and not world.blocked(q) and
                    not any(math.dist(q,position)<radius for position,radius in others))
        def segment(q):
            count=max(1,math.ceil(math.hypot(q[0]-p[0],q[2]-p[2])/.13))
            # Neighbours cannot move during this synchronous segment. Keep
            # the full 3D distance at every 13 cm sample, including the end.
            others=[(r['position'],.60) for r in world.players.values() if not r.get('vehicle')]
            x0,x1=min(p[0],q[0])-.530001,max(p[0],q[0])+.530001
            z0,z1=min(p[2],q[2])-.530001,max(p[2],q[2])+.530001
            for other in world.village.npcs:
                a=other['position']
                if (x0<=a[0]<=x1 and z0<=a[2]<=z1 and other is not npc and other['hp']>0
                        and not other.get('medicalInCar')):others.append((a,.53))
            last=p
            for i in range(1,count+1):
                x=p[0]+(q[0]-p[0])*i/count;z=p[2]+(q[2]-p[2])*i/count
                next_p=[x,world.village.walk_height(x,z,last[1]),z]
                if not clear(next_p,others):return False
                last=next_p
            return True
        def wait():
            npc.update(velocity=[0.,0.,0.],moving=False,stance='walk',activity='watch-traffic',dialogue=None,vehicleEvadingAt=now)
            return True
        if goal is not None and now<npc.get('vehicleEvadeUntil',0.):
            dx,dz=goal[0]-p[0],goal[2]-p[2];distance=math.hypot(dx,dz)
            if distance<.055:
                if not any(self.pedestrian_danger(p,t,.65) is not None for t in corridors):return wait()
            else:
                travel=min(distance,3.8*dt)
                x=p[0]+dx/distance*travel;z=p[2]+dz/distance*travel
                q=[x,world.village.walk_height(x,z,p[1]),z]
                if segment(q):
                    npc.update(position=q,yaw=math.atan2(-dx,-dz),velocity=[(q[i]-p[i])/max(dt,.001) for i in range(3)],
                               moving=True,stance='sprint',activity='evade',dialogue=None,vehicleEvadingAt=now,navSafe=q[:])
                    return True
        npc.pop('vehicleEvadeGoal',None);npc.pop('vehicleEvadeAt',None)
        npc['vehicleEvadeUntil']=0.
        best=None
        for t in corridors:
            reach=t[5]*1.15+8.
            if abs(p[0]-t[0][0])>reach or abs(p[2]-t[0][2])>reach:continue
            danger=self.pedestrian_danger(p,t)
            if danger is not None and (best is None or danger[0]<best[0]):
                best=danger;threat=t
        if best is None:
            npc.pop('trafficNotice',None);npc.pop('_evadeRetry',None);return False
        # An approaching vehicle can trigger movement only after the
        # character has perceived it and had time to react.
        _,across=best
        if not self.pedestrian_notice(world,npc,threat,now):return False
        # Actual contacts are still handled by the existing game solver.
        if self.walk_blocked(p):return False
        # A blocked pedestrian may test two full 3.6m paths (56 exact
        # floor/geometry checks) against the same three queued vehicles.
        # Retry failed planning only after a short cooldown; ongoing escape
        # movement and actual vehicle impacts still run at full tick rate.
        realtime=getattr(world,'_simulation_active',False)
        if realtime and now<npc.get('_evadeRetry',-math.inf):return wait()
        if realtime and getattr(self,'_evadePlanBudget',2)<=0:return wait()
        if realtime:self._evadePlanBudget=getattr(self,'_evadePlanBudget',2)-1
        _,_,_,_,side,_,_,_,left,right=threat
        offsets=sorted((left-.78-across,right+.78-across),key=abs)
        for offset in offsets:
            x=p[0]+side[0]*offset;z=p[2]+side[1]*offset
            q=[x,world.village.walk_height(x,z,p[1]),z]
            if abs(offset)>3.6 or not segment(q) or any(self.pedestrian_danger(q,t,.85) is not None for t in corridors):continue
            npc.update(vehicleEvadeGoal=q,vehicleEvadeAt=now,vehicleEvadeUntil=now+abs(offset)/3.8+.85,
                       vehicleEvadeReturn=bool(npc.get('staffRole')),socialUntil=0.,socialPartner=None,dialogue=None,
                       navBlocked=0.,navFailures=0)
            npc.pop('navPlan',None);npc.pop('navRetry',None)
            if npc.get('medicalState')=='returning':npc.update(medicalPath=None,medicalRetry=now+.8)
            return self.pedestrian_evade(world,npc,now,dt,corridors)
        # Nowhere safe to dodge: pause instead of walking through a wall.
        # The vehicle solver remains free to advance and resolves real contact.
        if realtime:npc['_evadeRetry']=now+.25+(abs(int(npc.get('slot',0)))%5)*.035
        return wait()

    def pedestrian_contact(self,world,c,p,q,angle,speed,static,now,*,passive=False):
        """Resolve people as movable game actors, never as rigid car stops."""
        if p is not None and math.hypot(q[0]-p[0],q[2]-p[2])<1e-6 and abs(wrap(angle-c.get('yaw',angle)))<1e-5:return speed
        struck=0
        # Broad phase once per swept pose, before body construction or SAT.
        # The exact fitted hull remains the only physical contact trigger.
        b,s=car_bounds(q,angle,c)
        x0,x1=b[0]-.25,b[0]+s[0]+.25
        z0,z1=b[2]-.25,b[2]+s[2]+.25
        y0,y1=b[1],b[1]+s[1]
        def near(row):
            x,y,z=row['position']
            return x0<=x<=x1 and z0<=z<=z1 and y<y1 and y+1.6>y0
        for npc in world.village.npcs:
            if not near(npc) or npc['hp']<=0 or npc.get('medicalInCar') or npc.get('medicalState') in ('onboard','treating'):continue
            if not intersects(q,angle,world.body_box(npc['position']),c):continue
            if now<npc.get('vehicleDownUntil',0.):continue
            # At road speed the collision solver applies the hit; the
            # expensive 176-position pedestrian relocation search cannot
            # prevent it and previously stalled steering for every contact.
            # Keep the gentle low-speed nudge for parking and bumper contact.
            moved=abs(speed)<.7 and self.separate_pedestrian(world,npc,proposed=(q,angle,c),static=static)
            if abs(speed)<.7 and moved:
                npc.pop('vehicleEvadeGoal',None);npc.pop('vehicleEvadeAt',None);npc['vehicleEvadeUntil']=0.
                continue
            # Keep the existing abstract game damage scale and cooldown,
            # with a modest low-speed reaction rather than a hard stop.
            damage=min(100,max(1,round(abs(speed)*12)))
            npc.pop('vehicleEvadeGoal',None);npc.pop('vehicleEvadeAt',None);npc.pop('trafficNotice',None);npc['vehicleEvadeUntil']=0.
            # A survivor must not remain embedded for the entire fall.
            # At speed allow only one short, verified exit, never a search.
            if abs(speed)>=.7 and npc['hp']>damage:
                self.separate_pedestrian(world,npc,proposed=(q,angle,c),static=static,impact=True)
            before=npc['hp']
            defeated=world.village.hit_by_vehicle(npc,c.get('owner'),damage,now)
            owner=world.players.get(c.get('owner'))
            # Use the same threshold as damaging a structure. Ignore parking
            # nudges, unoccupied cars and motion forced by another impact.
            if (not passive and abs(speed)>=2.8 and owner is not None and owner.get('vehicleRole')=='driver'
                    and owner.get('vehicle') and owner['vehicle']==c.get('id') and c.get('ownerLife') is not None
                    and owner.get('life')==c['ownerLife']):
                from free_combat import report_injury
                report_injury(world,owner,npc,before,npc['hp'],now,vehicle=True)
            if defeated and not npc.get('staffRole') and owner is not None:owner['score']+=1
            struck+=1
        for key,row in world.players.items():
            if key==c.get('owner') or row.get('vehicle') or not near(row) or not intersects(q,angle,world.body_box(row['position']),c):continue
            # Other human-controlled avatars also do not block cars. Keep
            # existing PvP/spawn protection unchanged: displace, not damage.
            if self.separate_pedestrian(world,row,proposed=(q,angle,c),static=static):
                row.update(vehiclePushed=True,seat=None,seat_return=None,move_at=now)
        # A small gameplay speed loss; even a trapped or fallen pedestrian
        # cannot pin a multi-ton vehicle in place.
        return speed*max(.72,1.-.09*struck) if struck else speed

    def player_impact(self,world,c,q,angle,speed,static,now,*,blocked=False):
        amount=self.collision(world,c,q,angle,speed,static,now,blocked=blocked)
        if abs(speed)<2.8:return False,0.
        changed=False
        if amount and c['owner'] is not None:
            changed=world.vehicle_damage_structure(q,angle,speed,c)
            changed=world.vehicle_damage_trees(q,angle,speed,c) or changed
        if c['owner'] is not None and hasattr(world,'vehicle_damage_construction'):
            changed=world.vehicle_damage_construction(q,angle,speed,c) or changed
        if amount and hasattr(world,'vehicle_damage_street'):
            changed=world.vehicle_damage_street(q,angle,speed,c) or changed
        if changed:
            refreshed=self.static(world)
            if refreshed is not static:
                if isinstance(static,ZonedSolidIndex) and isinstance(refreshed,ZonedSolidIndex):
                    static.replace_from(refreshed)
                elif isinstance(static,SolidIndex) and isinstance(refreshed,SolidIndex) and not isinstance(refreshed,ZonedSolidIndex):
                    # Transfer all ID lookup tables as well as bins: the
                    # former partial refresh left stale row indices.
                    list.__setitem__(static,slice(None),refreshed)
                    static.__dict__.update(refreshed.__dict__)
                else:static[:]=refreshed
        if c['hp']<=0 or self.occupied(world,c,q,angle,static,walkers=False):return False,0.
        speed=self.pedestrian_contact(world,c,None,q,angle,speed,static,now)
        return True,speed*(.60 if changed else 1.)

    def in_reach(self,c,p):
        if not (c.get('constructionMachine') or c.get('serviceMachine') or c.get('kind')=='tank' or c.get('fireEngine')):return math.dist(p,c['position'])<=3.6
        x,y,z=vehicle_local(c,p);w,_,l=vehicle_dimensions(c)
        return abs(y)<2. and math.hypot(max(0.,abs(x)-w/2),max(0.,abs(z)-l/2))<=1.5

    def check_access(self,world,row,c,static):
        # Walk on top of raised forecourts just as a player would. Walls
        # and pillars between the seat and the player still block access.
        height=world.village.walk_height
        for j in range(1,6):
            q=[row['position'][k]+(c['position'][k]-row['position'][k])*j/6 for k in range(3)]
            q[1]=height(q[0],q[2])
            b,s=world.body_box(q)
            if any(prism_overlap(b,s,part) for part in nearby_collision_volume(static,b,s)):
                raise CaptureError('Zugang zum Fahrzeug blockiert',409)

    def repair(self,world,row,data):
        key=data.get('id');need(isinstance(key,str) and key in self.cars,'Fahrzeug nicht vorhanden')
        c=self.cars[key]
        need(c.get('sinkingAt') is None,'Fahrzeug hat Wasserschaden - keine Reparatur im Wasser')
        need(not c.get('towed') and not c.get('serviceState'),'Fahrzeug wird vom Abschleppdienst betreut')
        need(c['owner'] is None and not c.get('passenger') and not c.get('carpool') and not c.get('eventDriver') and abs(c['speed'])<.5
             and not c.get('contactVelocity'),'Fahrzeug muss unbesetzt und angehalten sein')
        now=self.last
        need(c.get('fireAt') is None or c.get('explodedAt') is not None and now-c['explodedAt']>=WRECK_FIRE_SECONDS,'Fahrzeug brennt - Abstand halten')
        need(self.in_reach(c,row['position']),'Fahrzeug ausser Reichweite')
        static=self.static(world)
        self.check_access(world,row,c,static)
        if '_wreckRoll' in c:
            upright={**c,'roll':0.,'pitch':0.,'bodyPhysics':False}
            origin=c['_wreckRoll']['origin']
            need(not self.occupied(world,upright,origin,c['yaw'],static),
                 'Zum Aufrichten wird mehr Platz benötigt')
        self.reset_damage(c)
        if c.get('police') and not c['npc']:c['abandoned']=now
        return 'Fahrzeug repariert'

    def get(self,row):
        c=self.cars.get(row.get('vehicle'))
        return c if c and (c['owner'] is not None or row.get('vehicleRole')=='passenger') else None
    def static(self,world):
        if hasattr(world,'collision_solids'):return world.collision_solids()
        return SolidIndex(world.solid_rows())
    def nearby_cars(self,p,pad,exclude=None):
        # A vehicle can move several times within a tick due to a shove,
        # service or suspension step. Filter by the live center and full
        # chassis diagonal, retaining the exact hull test for every candidate.
        if _kernels is not None and type(self.cars) is dict:
            try:rows=_kernels.coarse_cars(self.cars,p,pad,exclude,_DEFAULT_CHASSIS_REACH)
            except (TypeError, ValueError):pass
            else:
                yield from rows
                return
        x,z=p[0],p[2]
        default_reach=pad+_DEFAULT_CHASSIS_REACH
        for other in self.cars.values():
            if other is exclude or other.get('towed'):continue
            pos=other['position']
            shape=other.get('collisionShape')
            if shape:reach=pad+_chassis_reach(*shape['size'])
            elif other.get('constructionMachine') or other.get('serviceMachine'):
                reach=pad+_chassis_reach(other['width'],other['height'],other['length'])
            else:reach=default_reach
            if abs(pos[0]-x)<=reach and abs(pos[2]-z)<=reach:yield other
    def collision_candidates(self,p,pad,exclude=None):
        # A much tighter bounding circle than the legacy full diagonal.
        # Actual hull vertices and the vertical extent of a tilted chassis
        # determine the conservative radius. All surviving pairs still use
        # the existing exact collision solver in original iteration order.
        x,z=p[0],p[2]
        default_reach=pad+_DEFAULT_LEVEL_RADIUS
        coarse=pad+_DEFAULT_CHASSIS_REACH
        if _kernels is not None and type(self.cars) is dict:
            # Keep the original radius fast paths and exact narrow phase;
            # only move the conservative registry scan into native code.
            for other in self.nearby_cars(p,pad,exclude):
                pos=other['position']
                delta=max(abs(pos[0]-x),abs(pos[2]-z))
                if not (other.get('collisionShape') or other.get('constructionMachine') or other.get('serviceMachine')):
                    if delta<=default_reach:
                        yield other;continue
                    if not tilted(other):continue
                if delta<=pad+collision_radius(other):yield other
            return
        for other in self.cars.values():
            if other is exclude or other.get('towed'):continue
            pos=other['position']
            delta=max(abs(pos[0]-x),abs(pos[2]-z))
            shape=other.get('collisionShape')
            if shape:
                if delta>pad+_chassis_reach(*shape['size']):continue
            elif other.get('constructionMachine') or other.get('serviceMachine'):
                if delta>pad+_chassis_reach(other['width'],other['height'],other['length']):continue
            else:
                if delta>coarse:continue
                if delta<=default_reach:
                    yield other;continue
                if not tilted(other):continue
            if delta<=pad+collision_radius(other):yield other

    def occupied(self,world,c,p,yaw,static,walkers=True,ignore=None,allow_water=False,relief=None):
        b,s=car_bounds(p,yaw,c)
        if b[0]<-149.6 or b[0]+s[0]>self._east_edge or b[2]<-149.6 or b[2]+s[2]>self._south_edge:return True
        if self.airfield and self.airfield.vehicle_contact(p,yaw,c):return True
        if c.get('serviceMachine'):allow_water=False
        if not allow_water and self.terrain.water(p[0],p[2])>max(0.,p[1]+.1):return True
        # A slope is evaluated from its local contact plane, not from four
        # absolute height differences. Keep the existing water entry path.
        if allow_water:
            grade,cross,rough,wheels=vehicle_ground(self.terrain,p,yaw,c)
        else:
            grade,cross,rough=ground_profile(self.terrain,p,yaw,c)
        wet=allow_water and (self.water_depth(p[0],p[2])>.025 or any(self.water_depth(q[0],q[2])>.025 for q in wheels))
        if not wet and (abs(grade)>MAX_DRIVE_GRADE or abs(cross)>MAX_DRIVE_CROSS_GRADE or rough>MAX_DRIVE_ROUGHNESS) and not above_terrain(c,self.terrain,p,yaw):return True
        for box in nearby_collision_volume(static,b,s,.001):
            if vehicle_solid_intersects(p,yaw,box,c):return True
        if service_contact(c,p,yaw,self.service) or service_contact(c,p,yaw,getattr(self,'medical',None)):return True
        for o in self.collision_candidates(p,collision_radius(c)+.12,c):
            if o['id']==c['id'] or not car_intersects(p,yaw,o['position'],o['yaw'],c,o):continue
            # Only a driver already interlocked with this exact vehicle may
            # take a step that strictly reduces the existing penetration.
            if relief and o['id'] in relief:
                hit=planar_manifold(footprint(p,yaw,c),footprint(o['position'],o['yaw'],o))
                if hit and hit[0]<relief[o['id']]-1.e-6:continue
            return True
        if walkers:
            # Same conservative full chassis diagonal used by intersects for
            # tilted vehicles; also contains every level vehicle footprint.
            # Reject distant standing bodies before allocating boxes or SAT.
            x0,x1=b[0]-.250001,b[0]+s[0]+.250001
            z0,z1=b[2]-.250001,b[2]+s[2]+.250001
            for key,row in world.players.items():
                if key in (c['owner'],ignore) or row.get('vehicle'):continue
                q=row['position']
                if x0<=q[0]<=x1 and z0<=q[2]<=z1 and intersects(p,yaw,world.body_box(q),c):return True
            for row in world.village.npcs:
                if row['hp']<=0 or row.get('medicalInCar'):continue
                q=row['position']
                if x0<=q[0]<=x1 and z0<=q[2]<=z1 and intersects(p,yaw,world.body_box(q),c):return True
        return False
    def pedestrian_vehicle_index(self):
        # The post-traffic pedestrian recovery phase does not move cars.
        # One exact AABB per car can therefore serve every walker query.
        return SolidIndex({'bounds':car_bounds(c['position'],c['yaw'],c),'car':c}
                          for c in self.cars.values() if not c.get('towed'))

    def walk_blocked(self,p,height=1.6,ignore=None,car_index=None):
        box=([p[0]-.25,p[1]+.015,p[2]-.25],[.5,height-.015,.5])
        if self.service and self.service.blocks(*box) or getattr(self,'medical',None) and self.medical.blocks(*box):return True
        cars=(row['car'] for row in nearby_solids(car_index,*box,pad=1e-6)) if car_index is not None else self.collision_candidates(p,.250001)
        return any(not c.get('towed') and c['id']!=ignore and intersects(c['position'],c['yaw'],box,c) for c in cars)

    def separate_pedestrian(self,world,npc,proposed=None,static=None,car_index=None,*,impact=False):
        """Correct exceptional overlaps on nearby unoccupied ground."""
        p=npc['position']
        def vehicle_blocked(q):
            return self.walk_blocked(q,car_index=car_index) or (proposed is not None and
                    intersects(proposed[0],proposed[1],world.body_box(q),proposed[2] if len(proposed)>2 else None))
        if not vehicle_blocked(p):
            npc.pop('_vehicleSepCursor',None);npc.pop('_vehicleSepKey',None)
            return True
        radii=(.35,.65,.95,1.3,1.7,2.2,2.8,3.5) if proposed is not None else (.35,.65,.95,1.3,1.7,2.2,2.8,3.5,4.4,5.5,7.)
        # When a pedestrian overlaps a car/wall, the old algorithm could
        # synchronously try 176 relocation sites, each with up to 54 terrain
        # and geometry samples. That stalls *the car* before contact resolves.
        # Search a few safe sites per simulation tick; every chosen path is
        # still validated exactly, never teleported through walls or water.
        # Try the closest exits from the actual body before the radial
        # fallback. Four 35 cm offsets can all be *inside* the same car.
        # Project a standing 50 cm box on the horizontal chassis axes.
        def exits():
            contact=proposed
            if contact is None and car_index is not None:
                box=world.body_box(p)
                for entry in nearby_solids(car_index,*box,pad=.001):
                    car=entry['car']
                    if intersects(car['position'],car['yaw'],box,car):
                        contact=(car['position'],car['yaw'],car)
                        break
            if contact is not None:
                center,yaw=contact[:2]
                frame=chassis_frame(center,yaw,contact[2] if len(contact)>2 else None)
                a,b=math.cos(yaw),math.sin(yaw)
                choices=[]
                for nx,nz in ((a,-b),(b,a)):
                    lo,hi=chassis_span(frame,(nx,0.,nz))
                    at=p[0]*nx+p[2]*nz
                    margin=.25*(abs(nx)+abs(nz))+.035
                    for shift in (lo-at-margin,hi-at+margin):
                        if abs(shift)<=radii[-1]:choices.append((abs(shift),nx*shift,nz*shift))
                yield from sorted(choices)
            for radius in radii:
                for i in range(16):
                    angle=i*math.pi/8
                    yield radius,radius*math.cos(angle),radius*math.sin(angle)

        search_key=(round(p[0],2),round(p[2],2),proposed is not None)
        if npc.get('_vehicleSepKey')!=search_key:
            npc['_vehicleSepKey']=search_key;npc['_vehicleSepCursor']=0
        start=0 if impact else npc.get('_vehicleSepCursor',0)
        for candidate,(radius,dx,dz) in enumerate(exits()):
            if candidate<start:continue
            if impact and (candidate or radius>1.5):return False
            if candidate>=start+4:
                npc['_vehicleSepCursor']=candidate
                return False
            x,z=p[0]+dx,p[2]+dz
            q=[x,world.village.walk_height(x,z,p[1]),z]
            if abs(q[1]-p[1])>.35 or vehicle_blocked(q):continue
            if self.terrain.water(x,z)>max(0.,q[1]+.05) or world.blocked(q):continue
            if any(r is not npc and not r.get('vehicle') and math.dist(q,r['position'])<.65 for r in world.players.values()):continue
            if any(n is not npc and n['hp']>0 and not n.get('medicalInCar') and
                   math.dist(q,n['position'])<.60 for n in world.village.npcs):continue
            if proposed is not None or static is not None:
                # Query only the swept path after the endpoint passes.
                # Avoid walking all six hospital floors for a short nudge.
                low=[min(x,p[0])-.25,p[1],min(z,p[2])-.25]
                size=[abs(dx)+.5,1.6,abs(dz)+.5]
                nearby=[]
                for item in nearby_solids(static or [],low,size):
                    part=item if isinstance(item,dict) else {'bounds':item}
                    b,d=part['bounds']
                    if b[0]<=low[0]+size[0] and b[0]+d[0]>=low[0] and b[2]<=low[2]+size[2] and b[2]+d[2]>=low[2]:
                        nearby.append(part)
                count=max(1,math.ceil(radius/.13));valid=True;last=p
                for j in range(1,count+1):
                    px=p[0]+dx*j/count;pz=p[2]+dz*j/count
                    pos=[px,world.village.walk_height(px,pz,last[1]),pz]
                    if abs(pos[1]-last[1])>.301 or self.terrain.water(px,pz)>max(0.,pos[1]+.05) or any(walker_overlap(*world.body_box(pos),o) for o in nearby):
                        valid=False;break
                    last=pos
                if not valid:continue
            npc.update(position=q,velocity=[0.,0.,0.],moving=False,activity=None,trail=[],
                       motionReset=npc.get('motionReset',0)+1)
            npc.pop('_vehicleSepCursor',None);npc.pop('_vehicleSepKey',None)
            return True
        npc['_vehicleSepCursor']=0
        return False

    def separate_pedestrians(self,world):
        # Recovery is only needed for a real overlap. Most NPCs are nowhere
        # near a vehicle, yet the previous path rechecked every pedestrian
        # at 20 Hz and repeatedly searched up to 176 candidate positions.
        car_index=self.pedestrian_vehicle_index()
        for npc in world.village.npcs:
            if npc['hp']<=0 or npc.get('medicalInCar') or npc.get('vehicleDownAt') is not None:continue
            box=world.body_box(npc['position'])
            near=bool(nearby_solids(car_index,*box,pad=.001))
            if not near and not (self.service and self.service.blocks(*box)) and not (
                    getattr(self,'medical',None) and self.medical.blocks(*box)):continue
            # This background cleanup runs 5 Hz per overlapped NPC, not 20 Hz.
            # Actual player-car pedestrian contacts still call the immediate
            # exact collision solver and are deliberately NOT throttled.
            if self.last<npc.get('vehicleSeparationAt',-math.inf):continue
            npc['vehicleSeparationAt']=self.last+.2
            self.separate_pedestrian(world,npc,car_index=car_index,
                static=world.collision_solids() if hasattr(world,'collision_solids') else None)

    def build_blocked(self,b,s,*,allow_lift=False):
        if self.service and self.service.blocks(b,s) or getattr(self,'medical',None) and self.medical.blocks(b,s):
            return True
        return any(not c.get('towed') and not (allow_lift and c.get('serviceState')=='repairing')
                   and intersects(c['position'],c['yaw'],(b,s),c) for c in self.cars.values())
    def safe_exit(self,world,c,player=None,*,reserved=None):
        points=[(-2.,.15),(2.,.15),(-2.2,1.5),(2.2,1.5),(0.,3.2),(0.,-3.2),(-3.2,0.),(3.2,0.)]
        if c.get('publicBus'):
            points=[(2.,.15),(2.,-1.1),(2.,1.5),(-2.,.15),(-2.2,1.5),(0.,3.5),(0.,-3.5)]
            # Keep the door and the queue clear for the other passengers.
            if c.get('busLine')==2 and c.get('busAtStop'):
                points[:0]=[(2.85,0.),(2.85,.95),(2.2,-3.15)]
        if c.get('constructionMachine') or c.get('serviceMachine') or c.get('kind')=='tank' or c.get('fireEngine'):
            w,_,l=vehicle_dimensions(c);side=w/2+.72;end=l/2+.72
            points=[(x,z) for x in (-side,side) for z in (0.,-l*.22,l*.22)]+[(0.,end),(0.,-end),(-side-.5,0.),(side+.5,0.)]
        for x,z in points:
            p=local_point(c['position'],c['yaw'],x,z);p[1]=world.village.walk_height(p[0],p[2])
            if reserved is not None and math.dist(p,reserved)<.8:continue
            if world.blocked(p) or self.walk_blocked(p,ignore=c['id']) or self.terrain.water(p[0],p[2])>max(0.,p[1]+.1):continue
            if any(key!=player and not row.get('vehicle') and math.dist(row['position'],p)<.8 for key,row in world.players.items()):continue
            if any(n['hp']>0 and math.dist(n['position'],p)<.65 for n in world.village.npcs):continue
            return p
        return None
    def ejection_exit(self,world,c,player,static):
        # The fitted road cars have their driver on the left (-X).
        # Do not silently relocate a driver through the opposite door or
        # through a wall. Validate the door corridor AND space for the fall.
        w,_,length=vehicle_dimensions(c)
        pos=world.players[player]['position']
        x,_,z=vehicle_local(c,pos)
        need(x<=-w*.22 and abs(z)<=length*.5+.65,
             'Zum Fahrer an die linke Fahrertuer gehen')
        need(not tilted(c) or abs(c.get('roll',0.))<.15 and abs(c.get('pitch',0.))<.15,
             'Fahrzeug steht nicht sicher')
        door_z={'boxy-off-roader':-.30,'grand-tourer':.35,'luxury-suv':.10}.get(c.get('assetModel'),.10)
        ground=world.village.walk_height(c['position'][0],c['position'][2])
        def clear(local_x,local_z,height):
            q=local_point(c['position'],c['yaw'],local_x,local_z)
            q[1]=world.village.walk_height(q[0],q[2],ground)
            if (abs(q[1]-ground)>.35 or self.terrain.water(q[0],q[2])>max(0.,q[1]+.05)
                    or world.blocked(q,height,static)):return None
            if any(k!=player and not r.get('vehicle') and math.dist(q,r['position'])<.55 for k,r in world.players.items()):return None
            if any(n['hp']>0 and math.dist(q,n['position'])<.55 for n in world.village.npcs):return None
            return q
        # The player steps out of the landing line as part of the animation.
        # Prefer the end of the doorway away from the approaching player.
        direction=1. if z<=door_z else -1.
        for dz in (direction*.55,-direction*.55,0.):
            landing_x=-w*.5-.72
            landing_z=door_z+dz
            landing=clear(landing_x,landing_z,1.60)
            if landing is None:continue
            if any(clear(-w*.5-.36-.36*t,door_z+dz*t,1.60) is None for t in (0.,.5,1.)):continue
            # A horizontal body extends away from the threshold. Reserve the
            # entire visible footprint, not just its upright capsule.
            if any(clear(landing_x-d,landing_z,.55) is None for d in (.35,.70,1.05,1.40)):continue
            return landing
        return None

    def manual_service(self,key):
        if key=='tow-service':return self.service
        if key=='ambulance':return getattr(self,'medical',None)
        return None
    def set_service_signal(self,player,row,data):
        key=row.get('vehicle')
        service=self.manual_service(key)
        c=self.cars.get(key)
        need(c is not None and key==data.get('vehicle') and row.get('vehicleRole')=='driver'
             and (c.get('police') or c.get('fireEngine') or getattr(service,'manualCar',None) is c)
             and c['owner']==player and c['ownerLife']==row['life'],'Nur der Fahrer kann die Einsatzsignale bedienen')
        need(signal_powered(c),'Einsatzfahrzeug ist defekt')
        signal=data.get('signal');enabled=data.get('enabled')
        labels={'amberLight':'Warnlicht'} if key=='tow-service' else {'blueLight':'Blaulicht','siren':'Sirene'}
        need(isinstance(signal,str) and signal in labels and type(enabled) is bool,'Ungültiges Einsatzsignal',400)
        # Assign rather than invert so a retried request stays idempotent.
        c[signal]=enabled
        return labels[signal]+(' eingeschaltet' if enabled else ' ausgeschaltet')
    def manual_service_car(self,key,service,now):
        need(service is not None and service.station,'Einsatzfahrzeug nicht vorhanden')
        if key=='ambulance':
            reason=service.entry_reason()
            need(not reason,reason,409)
        else:
            need(not getattr(service,'manualCar',None) and service.phase=='idle' and abs(service.speed)<.5 and
                 not getattr(service,'target',None),'Einsatzfahrzeug ist im Einsatz',409)
            need(service.hp>0,'Einsatzfahrzeug zuerst reparieren',409)
        return {**service.collision_shape,**getattr(service,'bodyState',{}),'kind':key,'color':'#ffffff',
                'position':service.position[:],'yaw':service.yaw,'home':service.position[:],'homeYaw':service.yaw,
                'speed':0.,'steer':0.,'brake':True,'indicator':0,'route':0,'d':0.,'cruise':0.,
                'owner':None,'ownerLife':None,'seatSlot':None,'npc':False,'avatar':DEFAULT_AVATAR,
                'parked':True,'input':[0.,0.],'inputAt':now,'abandoned':None,'hp':service.hp,'damage':list(service.damage),
                'impactAt':-math.inf,'wreckedAt':None,'spawnSeq':getattr(service,'job',0),'fireAt':None,'explodedAt':None,
                'explosionSeq':0,'driverAway':True,'driverGeneration':0,'serviceState':None,'towed':False}
    def sync_manual_services(self):
        for key in ('tow-service','ambulance'):
            c=self.cars.get(key);service=self.manual_service(key)
            if not c or not c.get('serviceMachine') or service is None:continue
            service.position=c['position'][:];service.yaw=c['yaw'];service.speed=c['speed'];service.bodyState=save_body(c)
            if service.hp!=c['hp']:
                service.repair_at=self.last+25.
                if c['hp']<=0:service.destroyed_at=self.last
            service.hp=c['hp'];service.damage=c['damage'][:]
            if c['owner'] is None:
                service.manualCar=None;service.speed=0.;service.reason='manual-drive-ended'
                # Resume a paused transport from the driver's actual stop.
                # The medical tick will compute a fresh route after release.
                service.phase='transport' if key=='ambulance' and service.patient is not None else 'idle'
                service.retry=self.last+.5
                if key=='tow-service':service.returnPending=True
                self.cars.pop(key,None)
    @staticmethod
    def taxi_available(c):
        return bool(c.get('kind')=='taxi' and c.get('npc') and (not c.get('parked') or c.get('id')=='car-11') and
                    not c.get('owner') and not c.get('passenger') and not c.get('passPath') and not c.get('eventTaxi') and
                    not c.get('eventDriver') and not c.get('driverFlee') and not c.get('driverAway') and
                    c.get('driverHp',100)>0 and c.get('hp',0)>0 and c.get('fireAt') is None and
                    not c.get('towed') and not c.get('serviceState') and not c.get('sinkingAt'))

    def ride(self,world,player,row,data,now):
        need(not row.get('vehicle') and not row.get('seat'),'Bitte zuerst aussteigen')
        key=data.get('id');need(isinstance(key,str),'Fahrzeug nicht vorhanden')
        c=self.cars.get(key);need(c is not None,'Fahrzeug nicht vorhanden')
        taxi=self.taxi_available(c)
        bus=c.get('publicBus') and c.get('npc') and c.get('busAtStop')
        need(bus or taxi or (c.get('owner') is not None and c.get('kind') in ('sedan','hatchback','suv','taxi')),
             'Kein freier Mitfahrplatz')
        need(not c.get('passenger') and not c.get('eventPassenger') and not c.get('carpool'),'Beifahrersitz besetzt')
        need(c['hp']>0 and c.get('fireAt') is None and c.get('sinkingAt') is None and
             not c.get('towed') and not c.get('serviceState'),'Fahrzeug nicht verfuegbar')
        hailing=taxi and abs(c['speed'])>.5
        need(self.in_reach(c,row['position']) or hailing and math.dist(c['position'],row['position'])<=6.,'Fahrzeug ausser Reichweite')
        self.check_access(world,row,c,self.static(world))
        if hailing:
            c['taxiHailUntil']=now+12.
            return 'Taxi haelt an - erneut E zum Einsteigen'
        need(abs(c['speed'])<=.5 and not c.get('airborne'),'Warte bis das Fahrzeug anhaelt')
        c['passenger']=player;c.pop('taxiHailUntil',None)
        if taxi:c['taxiWait']=True
        row.update(vehicle=key,vehicleRole='passenger',position=c['position'][:],yaw=c['yaw'],
                   stance='walk',weapon=None,move_at=now)
        return f"Buslinie {c['busLine']} – nächste Haltestelle: "+c['busNextStop'] if bus else 'Taxi - Ziel auf der Karte waehlen' if taxi else 'Als Beifahrer eingestiegen'

    def taxi_departure_plan(self,world,c):
        """Use the actual hotel access road before joining an NPC traffic loop."""
        p=c['position'];yaw=c['yaw'];static=self.static(world)
        parking=(self.service.station or {}).get('taxiParking') if self.service else None
        road=next((r for r in self.terrain.doc.get('roads',[]) if r['id']=='hotel-south'),None)
        if not parking or not road:return None
        entry=parking['entry'];points=road['points']
        # The stand is east of a north/south road. Join the northbound
        # right-hand lane and follow that road to the hotel-link junction.
        junction=min(points,key=lambda q:q[1]);lane_x=junction[0]+1.55
        candidates=[]
        for index,route in enumerate(self.routes):
            if getattr(route,'hotel_shuttle',False):continue
            for d in range(0,int(route.length),2):
                x,z,a=route.sample(d)
                if z>junction[1]+3. or abs(x-lane_x)>9. or abs(wrap(a))>1.0:continue
                dist=math.hypot(x-lane_x,z-junction[1])
                if dist<=25.:candidates.append((dist,index,d,x,z,a))
        candidates.sort()
        def curve(path,start,a,end,b,d,lead1,lead2):
            distance=math.hypot(end[0]-start[0],end[2]-start[2])
            n=max(4,math.ceil((distance+lead1+lead2)/.35))
            ctrl1=[start[0]-math.sin(a)*lead1,start[2]-math.cos(a)*lead1]
            ctrl2=[end[0]+math.sin(b)*lead2,end[2]+math.cos(b)*lead2]
            prev=start;prev_yaw=a
            for i in range(1,n+1):
                t=i/n;u=1-t
                x=u**3*start[0]+3*u*u*t*ctrl1[0]+3*u*t*t*ctrl2[0]+t**3*end[0]
                z=u**3*start[2]+3*u*u*t*ctrl1[1]+3*u*t*t*ctrl2[1]+t**3*end[2]
                angle=b if i==n else math.atan2(prev[0]-x,prev[2]-z)
                q=[x,self.terrain.height(x,z)+.085,z]
                if abs(wrap(angle-prev_yaw))>.45 or self.occupied(world,c,q,angle,static,walkers=False):return False
                path.append((d,q,angle,False));prev=q;prev_yaw=angle
            return True
        for _,index,d,x,z,a in candidates[:24]:
            for turn in (6.,8.,10.):
                join=[lane_x,0.,entry[2]-turn]
                middle=[lane_x,0.,max(z+8.,junction[1]+5.)]
                if middle[2]>=join[2]:continue
                path=[]
                if not curve(path,p,yaw,join,0.,d,max(3.,p[0]-lane_x-5.),turn*.55):continue
                length=join[2]-middle[2]
                if not curve(path,join,0.,middle,0.,d,length/3,length/3):continue
                dist=math.hypot(x-middle[0],z-middle[2])
                if not curve(path,middle,0.,[x,0.,z],a,d,dist/3,dist/3):continue
                return index,d,path
        return None

    def taxi_destination(self,world,player,row,data,now):
        c=self.get(row)
        need(c is not None and row.get('vehicleRole')=='passenger' and c.get('passenger')==player and
             c.get('kind')=='taxi' and c.get('npc') and not c.get('owner') and c['hp']>0 and
             not c.get('fireAt') and not c.get('towed') and not c.get('serviceState'),'Kein verfuegbares NPC-Taxi')
        target=data.get('destination')
        need(isinstance(target,list) and len(target)==2 and all(type(v) in (float,int) and math.isfinite(v) and abs(v)<=150 for v in target),'Ungueltiges Taxiziel')
        departure=self.taxi_departure_plan(world,c) if c.get('parked') else None
        if c.get('parked'):need(departure is not None,'Taxiausfahrt blockiert - bitte erneut versuchen',409)
        route_index,start_d=(departure[0],departure[1]) if departure else (c['route'],c['d'])
        route=self.routes[route_index]
        # Existing traffic loops; choose a legal forward stop with a free exit.
        best=None
        for meters in range(3,max(4,int(route.length)),2):
            d=(start_d+meters)%route.length;x,z,yaw=route.sample(d)
            distance=math.hypot(x-target[0],z-target[1])
            score=distance+meters*.005
            if best is not None and score>=best[0]:continue
            if any(math.hypot(x-j['center'][0],z-j['center'][1])<8. for j in self.flow.junctions):continue
            q=[x,self.terrain.height(x,z)+.085,z]
            probe={**c,'position':q,'yaw':yaw}
            if self.safe_exit(world,probe,player) is None:continue
            best=(score,d,x,z,distance)
        need(best is not None and best[4]<=55.,'Kein erreichbarer Haltepunkt auf dieser Taxiroute')
        if departure:
            index,d,path=departure
            approach=TaxiApproach(c,path,route,d)
            c.update(route=index,d=d,parked=False,taxiDeparture=True,passPath=approach,passBlocked=0.)
        c.update(taxiDropoffD=best[1],taxiDestination=[best[2],best[3]],taxiWait=False)
        return 'Taxiziel gesetzt'

    def enter(self,world,player,row,data,now):
        need(not row.get('seat') and not row.get('vehicle'),'Bitte zuerst aufstehen oder aussteigen')
        self.sync_manual_services()
        key=data.get('id');need(isinstance(key,str),'Fahrzeug nicht vorhanden')
        if self.airfield and key in self.airfield.fleet:return self.airfield.board(world,row,key,now)
        service=self.manual_service(key)
        c=self.cars.get(key)
        if c is None and service is not None:c=self.manual_service_car(key,service,now)
        need(c is not None,'Fahrzeug nicht vorhanden')
        need(not c.get('publicBus'),'An einer Bushaltestelle mitfahren')
        need(not c.get('fireDuty'),'Dieses Löschfahrzeug ist für die Feuerwehrbesatzung reserviert')
        need(not (c.get('patrolTarget') or c.get('stationDuty')),'Streifenwagen im Einsatz')
        need(c.get('sinkingAt') is None,'Fahrzeug ist im Wasser versunken')
        need(not c.get('towed') and not c.get('serviceState'),'Fahrzeug wird vom Abschleppdienst betreut')
        need(c['owner'] is None and not c.get('passenger') and not c.get('carpool'),'Fahrzeug ist bereits besetzt')
        need(not c.get('eventDriver') or c.get('driverHp',100)<=0,'Fahrzeug wird gerade vom Sonder-NPC gefahren')
        need(c['hp']>0 and c.get('fireAt') is None,'Fahrzeug brennt oder ist defekt - zuerst reparieren')
        need(self.in_reach(c,row['position']),'Fahrzeug ausser Reichweite')
        need(abs(c['speed'])<=2.2 and not c.get('airborne'),'Warte bis das Fahrzeug anhaelt')
        static=self.static(world)
        self.check_access(world,row,c,static)
        was_npc=c['npc']
        ejection=was_npc and not c.get('driverAway') and c.get('driverHp',100)>0 and not (c.get('constructionMachine') or c.get('serviceMachine') or c.get('kind')=='tank')
        exit_p=(self.ejection_exit(world,c,player,static) if ejection else self.safe_exit(world,c,player)) if was_npc else None
        if was_npc:need(exit_p is not None,'Fahrertuer blockiert - kein freier Platz zum Herausziehen')
        if getattr(world,'medical',None):world.medical.detach_driver(c)
        if was_npc:
            driver=self.disembark_npc(world,c,exit_p,now)
            if ejection:
                driver.update(driverEjection={'vehicle':key,'spawnSeq':c.get('spawnSeq',0),
                                              'origin':c['position'][:],'yaw':c['yaw'],'side':-1,
                                              'width':vehicle_dimensions(c)[0],'landing':exit_p[:],
                                              'at':now,'duration':EJECTION_SECONDS},
                              vehicleDownAt=now,vehicleDownUntil=now+EJECTION_SECONDS,
                              target=None,weapon=None,activity=None,velocity=[0.,0.,0.],moving=False,
                              yaw=c['yaw']+math.pi/2,roamYaw=c['yaw']+math.pi/2,
                              trail=[],navSafe=exit_p[:],motionReset=driver.get('motionReset',0)+1)
                for k in ('vehicleEvadeGoal','vehicleEvadeReturn','navPlan'):driver.pop(k,None)
                c.update(takeoverAt=now,takeoverUntil=now+TAKEOVER_SECONDS,
                         takeoverLanding=exit_p[:],takeoverOutside=row['position'][:])
        city=getattr(world,'city_life',None)
        if city:city.vehicle_taken(c)
        c.pop('passPath',None);c.pop('passTrail',None)
        c.update(driverHp=100,driverDefeatedAt=None,driverDisabledAt=None,driverFlee=False)
        c.pop('serviceAvatar',None);c.pop('eventAvatar',None);c.pop('eventStop',None)
        for k in ('eventTaxi','eventPassenger','eventDropoffD'):c.pop(k,None)
        c.pop('towRetryAt',None)
        c.update(owner=player,ownerLife=row['life'],seatSlot=row['slot'],npc=False,speed=0.,steer=0.,input=[0.,0.],inputAt=now,parked=False,abandoned=None,weatherGrip=self.adhesion)
        reset_signals(c)
        reset_motion(c,preserve_body=True)
        if ejection:c.update(handbrake=True,brake=True)
        if c.get('serviceMachine'):
            if key=='ambulance':service.pause_dispatch()
            self.cars[key]=c;service.manualCar=c;service.reason='player-driving';service.speed=0.
        row.update(vehicle=key,vehicleRole='driver',position=c['position'][:],yaw=c['yaw'],stance='walk',weapon=None,move_at=now)
        return 'Fahrzeug uebernommen' if was_npc else 'Eingestiegen'
    def exit(self,world,player,row,now):
        if row.get("vehicleRole")=="pilot":return self.airfield.exit(world,row,now)
        c=self.get(row);need(c is not None and (c['owner']==player or c.get('passenger')==player),'Kein Fahrzeug')
        need(now>=c.get('takeoverUntil',0.),'Fahrzeuguebernahme laeuft noch')
        need(abs(c['speed'])<2.2 and not c.get('airborne'),'Zum Aussteigen zuerst anhalten')
        need(not c.get('publicBus') or c.get('busAtStop') or not c.get('npc') or c.get('fireAt') is not None or c['hp']<=0,'Warte auf die nächste Bushaltestelle')
        p=self.safe_exit(world,c,player);need(p is not None,'Kein freier Ausstieg')
        driver=c['owner']==player
        self.release(player,row,now)
        row.update(position=p,yaw=c['yaw'],move_at=now,weapon=None)
        if driver and self.service and self.service.station:
            from vehicle_service import PARKING_GRACE, parked_in, unattended
            if unattended(c):
                if parked_in(c,self.service.parking):return 'Auf Stellplatz geparkt'
                return f'Kein Stellplatz – du hast {int(PARKING_GRACE)} Sekunden zum Umparken.'
        return 'Ausgestiegen'
    def release(self,player,row,now):
        if row.get("vehicleRole")=="pilot":return self.airfield.release(row,now)
        c=self.get(row)
        if c and c.get('passenger')==player:
            for k in ('passenger','taxiDropoffD','taxiDestination','taxiWait','taxiHailUntil'):c.pop(k,None)
            if c.get('owner') is None and not c.get('npc'):c['abandoned']=now
        elif c and c['owner']==player:
            for k in ('takeoverAt','takeoverUntil','takeoverLanding','takeoverOutside'):c.pop(k,None)
            reset_signals(c)
            c.update(owner=None,ownerLife=None,seatSlot=None,npc=False,input=[0.,0.],speed=0.,steer=0.,brake=True,abandoned=now);reset_motion(c,preserve_body=True)
        row['vehicle']=None;row.pop('vehicleRole',None)
    def control(self,player,row,data,now,*,horn_edge=None):
        if row.get('vehicleRole')=='pilot':
            from flight import flight_controls
            return flight_controls(row,self.airfield.fleet[row['vehicle']],data,now)
        c=self.get(row)
        need(c is not None and c['owner']==player,'Fahrzeug nicht verfuegbar')
        seq=data.get('driveSeq')
        if seq is not None:
            need(type(seq) is int and 0<=seq<=9007199254740991,'Ungueltige Steuersequenz')
            # The fast input lane may overtake a full snapshot request.
            # An older command must never undo a newer steering/brake input.
            if data.get('vehicleId')!=row.get('vehicle') or seq<=row.get('driveSeq',-1):return False
        value=data.get('drive',[0.,0.])
        need(isinstance(value,list) and len(value)==2 and all(type(x) in (int,float) and math.isfinite(x) and abs(x)<=1.001 for x in value),'Ungueltige Fahrzeugsteuerung',400)
        brake=data.get('handbrake',False);need(type(brake) is bool,'Ungueltige Fahrzeugbremse',400)
        horn=data.get('horn',False);need(type(horn) is bool,'Ungültige Hupe',400)
        water=data.get('water',False)
        need(type(water) is bool and (not water or c.get('fireEngine')),'Ungültige Wasserwerfersteuerung',400)
        if c.get('fireEngine'):
            c['water']=water and signal_powered(c)
            if not c['water']:c.update(waterTarget=None,soaking=None)
        if c.get('constructionMachine'):
            arm=data.get('arm',[0,0,0]);action=data.get('bucketAction')
            need(isinstance(arm,list) and len(arm)==3 and all(type(x) in (int,float) and math.isfinite(x) and abs(x)<=1.001 for x in arm),'Ungueltige Baggersteuerung',400)
            need(action in (None,'dig','dump','interact'),'Ungueltige Schaufelaktion',400)
            c.update(armInput=arm[:],bucketAction=action)
        # Keep a tap visible for one 10 Hz observer update, but do not
        # restart the pulse on heartbeats or extend a held note on release.
        if (horn or horn_edge is not None) and signal_powered(c):
            if not c.get('hornHeld') or now-c['inputAt']>=.8:
                c['hornPulseUntil']=(now if horn_edge is None else horn_edge)+.15
            c['hornHeld']=horn
        else:
            c['hornHeld']=False
        taking_over=now<c.get('takeoverUntil',0.)
        c.update(input=[0.,0.] if taking_over or c.get('sinkingAt') is not None else [clamp(x,-1.,1.) for x in value],
                 inputAt=now,handbrake=brake or taking_over)
        row.update(position=c['position'][:],yaw=c['yaw'],stance='walk',weapon=None,move_at=now)
        if seq is not None:row['driveSeq']=seq
        return True
    def water_depth(self,x,z):
        level=self.terrain.water(x,z)
        return max(0.,level-self.terrain.height(x,z)) if level>0 else 0.

    def begin_sink(self,world,c,p,yaw,speed,now,static):
        """One shared state transition, with a swept drift to the bed."""
        level=self.terrain.water(p[0],p[2])
        if not level or c.get('sinkingAt') is not None:return False
        start=[p[0],max(p[1],level-.18),p[2]]
        target=[p[0],self.terrain.height(p[0],p[2])+.085,p[2]]
        lake=next((l for l in self.terrain.doc['lakes'] if math.hypot((p[0]-l['x'])/l['rx'],(p[2]-l['z'])/l['rz'])<1),None)
        best=self.water_depth(p[0],p[2])
        if best<vehicle_dimensions(c)[1]+.55:
            if lake:
                dx,dz=lake['x']-p[0],lake['z']-p[2]
                dist=math.hypot(dx,dz)
                reach=min(10.,dist)
            else:
                # Rivers and open sea have no lake centre. Sample the local
                # downhill direction once at entry, then use the same swept
                # drift and live collision checks as for an inland lake.
                x,z=p[0],p[2]
                dx=self.water_depth(x+1.,z)-self.water_depth(x-1.,z)
                dz=self.water_depth(x,z+1.)-self.water_depth(x,z-1.)
                dist=math.hypot(dx,dz)
                reach=10.
            if dist>1e-6:
                for i in range(1,math.ceil(reach/.25)+1):
                    d=min(reach,i*.25);x=p[0]+dx*d/dist;z=p[2]+dz*d/dist
                    depth=self.water_depth(x,z)
                    if depth<.12:break
                    q=[x,self.terrain.height(x,z)+.085,z]
                    if self.occupied(world,c,[x,max(q[1],level-.15),z],yaw,static,walkers=False,allow_water=True) or self.occupied(world,c,q,yaw,static,walkers=False,allow_water=True):break
                    if depth>best:best=depth;target=q
                    if best>=vehicle_dimensions(c)[1]+.55:break
        owner=world.players.get(c['owner'])
        c.pop('passPath',None);c.pop('passTrail',None);c.pop('contactVelocity',None)
        c.update(position=start,yaw=yaw,hp=0,fireAt=None,explodedAt=None,wreckedAt=now,driverDisabledAt=None,
                 sinkingAt=now,sunkAt=None,sinkElapsed=0.,sinkStart=start[:],sinkTarget=target,
                 sinkDepth=best,sinkLevel=level,sinkDirection=1. if speed>=0 else -1.,
                 speed=0.,steer=0.,brake=True,indicator=0,input=[0.,0.],parked=False)
        reset_motion(c);c['rpm']=0.
        if owner:
            owner.update(position=start[:],yaw=yaw,weapon=None,vehicleNotice='Wasser im Motor - Fahrzeug sinkt! Aussteigen mit E.')
        return True

    def restore_unseen(self,world,c,static,clearance):
        # Preserve the traffic loop for a patrol and the actual reserved
        # bay for a fleet car. Check both ends, including other occupants.
        parked=c.get('kind')=='tank' or c.get('constructionMachine') or c.get('fireEngine') or (c.get('police') and not c.get('patrol'))
        if parked:q=c['home'][:];yaw=c['homeYaw']
        else:
            x,z,yaw=self.routes[c['route']].sample(c['d'])
            q=[x,self.terrain.height(x,z)+.085,z]
        if any(math.dist(r['position'],q)<=clearance for r in world.players.values()):return
        if self.occupied(world,c,q,yaw,static):return
        if (c.get('patrol') or c.get('fireDuty')) and c.get('driverAway'):
            from vehicle_service import assign_replacement_driver
            assign_replacement_driver(world.village,c)
            if c.get('driverAway'):return
        self.reset_damage(c)
        if c.get('fireDuty'):c.update(fireDuty='standby')
        c.update(position=q,yaw=yaw,npc=bool(c.get('fireDuty')) or not parked and not c.get('driverAway',False),
                 speed=0.,parked=bool(parked),abandoned=None,spawnSeq=c['spawnSeq']+1)

    def sink_step(self,world,c,step,now,static):
        if c.get('sunkAt') is not None:
            # Leave wrecks where they sank while a player can see them.
            if now-c['sunkAt']>=SINK_RECYCLE_SECONDS and all(math.dist(r['position'],c['position'])>55 for r in world.players.values()):
                self.restore_unseen(world,c,static,55.)
            return
        elapsed=min(SINK_SECONDS,c['sinkElapsed']+step);c['sinkElapsed']=elapsed
        t=elapsed/SINK_SECONDS;drift=t*t*(3-2*t)
        a,b=c['sinkStart'],c['sinkTarget'];p=c['position']
        x=a[0]+(b[0]-a[0])*drift;z=a[2]+(b[2]-a[2])*drift
        y=max(self.terrain.height(x,z)+.085,a[1]+(b[1]-a[1])*t)
        q=[x,y,z]
        if self.water_depth(x,z)<.025 or self.occupied(world,c,q,c['yaw'],static,walkers=False,allow_water=True):
            # A new obstruction stops horizontal drift. Never cross it.
            x,z=p[0],p[2];bottom=self.terrain.height(x,z)+.085
            q=[x,max(bottom,p[1]-max(0.,p[1]-bottom)*step/max(step,SINK_SECONDS-elapsed+step)),z]
            c['sinkTarget']=[x,bottom,z];c['sinkStart'][0]=x;c['sinkStart'][2]=z
        c.update(position=q,speed=0.,rpm=0.,pitch=.17*c['sinkDirection']*math.sin(math.pi*t),roll=.045*math.sin(math.pi*t))
        owner=c.get('owner');row=world.players.get(owner)
        if row and row.get('vehicle')==c['id']:
            row.update(position=q[:],yaw=c['yaw'],weapon=None)
            if elapsed>=3.2:
                exit_p=self.safe_exit(world,c,owner)
                self.release(owner,row,now)
                row.update(position=exit_p if exit_p is not None else world.vehicle_explosion_spawn(),hp=100,life=row['life']+1,
                           yaw=0.,move_at=now,shield=now+3,seat=None,seat_return=None,weapon=None,stance='walk',hitSeq=0,hitAt=None,hitZone=None,wounds=[],
                           vehicleNotice='Fahrzeug im Wasser verloren - du bist wieder in Sicherheit.')
        if elapsed>=SINK_SECONDS:
            c['position'][1]=self.terrain.height(c['position'][0],c['position'][2])+.085
            c.update(sunkAt=now,sinkDepth=self.water_depth(c['position'][0],c['position'][2]),pitch=0.,roll=0.,rpm=0.)

    def _checked_stop(self,world,c,step,parts,now):
        # Use the normal stopping distance, grip, brake lamps and signals.
        # Preserve event/taxi state for when the officer clears the driver.
        if abs(c['speed'])<.01 or overtaking(c):
            # Never discard the checked detour or snap back to its old lane.
            c.update(speed=0.,brake=True)
            transmission(c,0.,0.,step)
            return
        previous=c.get('eventStop')
        c['eventStop']=True
        try:self.flow.npc_step(world,c,step,parts,now)
        finally:
            if previous is None:c.pop('eventStop',None)
            else:c['eventStop']=previous

    def _patrol_step(self,world,c,step,parts,now):
        target=c.get('patrolTarget')
        drive=self._patrol_drives.get(c['id'])
        station=c.get('stationDuty')
        if c.get('patrolHalt') or (station and not target):
            if drive or station:
                c.update(speed=0.,brake=True)
                transmission(c,0.,0.,step)
            else:self._checked_stop(world,c,step,parts,now)
            return
        route=self.routes[c['route']]
        if not drive and target and (station or c.get('custodySide') or
                (c.get('patrolUrgency') and not c.get('passPath') and not c.get('_yield'))):
            # A station car has no road-loop coordinate. A pursuit can also
            # leave the circuit in either direction, without waiting for a
            # distant junction to turn around.
            drive=self._patrol_drives[c['id']]=PatrolDrive()
        if not drive:
            if not target or c.get('passPath') or c.get('_yield'):
                self.flow.npc_step(world,c,step,parts,now)
                return
            x,_,z=c['position']
            distance=math.hypot(target[0]-x,target[2]-z)
            if distance<=6.3:
                self._checked_stop(world,c,step,parts,now)
                return
            # A suspect on the current forward lane is a normal traffic
            # destination. Keep the junction, following and roadwork rules.
            d,gap=patrol_lane(route,target)
            ahead=(d-c['d'])%route.length
            if gap<8. and ahead<distance*1.65+9.:
                cruise=c['cruise']
                c['cruise']=min(16.,math.sqrt(10.*max(0.,distance-6.2)))
                try:self.flow.npc_step(world,c,step,parts,now)
                finally:c['cruise']=cruise
                return
            drive=self._patrol_drives[c['id']]=PatrolDrive()
        if drive.advance(self,world,c,target,step,parts,now):
            self._patrol_drives.pop(c['id'],None)

    def tick(self,world,now):
        dt=clamp(now-self.last,0.,.5);self.last=now
        self.sync_manual_services()
        if not self.cars:return
        for c in self.cars.values():
            if (c.get('patrol') or c.get('stationDuty')) and ((not c['npc'] and not c.get('patrolDriverOut')) or c.get('towed') or c.get('owner') is not None or c['hp']<=0):
                self._patrol_drives.pop(c['id'],None)
            owner=world.players.get(c['owner'])
            if owner:c['weatherGrip']=self.adhesion
            if c['owner'] is not None and (not owner or owner.get('vehicle')!=c['id'] or owner['life']!=c['ownerLife']):
                if owner and owner.get('vehicle')==c['id']:owner['vehicle']=None
                reset_signals(c)
                for k in ('takeoverAt','takeoverUntil','takeoverLanding','takeoverOutside'):c.pop(k,None)
                c.update(owner=None,ownerLife=None,seatSlot=None,npc=False,speed=0.,steer=0.,input=[0.,0.],brake=True,abandoned=now);reset_motion(c)
        self.sync_manual_services()
        # Fire deadlines use server time, not the capped movement step. Even
        # after a delayed poll an explosion happens exactly once.
        for c in self.cars.values():
            if c.get('fireAt') is not None and c.get('explodedAt') is None and now-c['fireAt']>=FIRE_SECONDS:
                self.explode(world,c,now)
        self.sync_manual_services()
        if dt<=0:return
        # A late server tick must not replay ten obsolete collision/AI steps
        # while player steering and WebSocket requests wait on the world lock.
        # This does not change ordinary fixed-step car physics at 20 Hz.
        max_debt=STEP*2 if getattr(world,'_simulation_active',False) else .5
        self.accumulator=min(max_debt,self.accumulator+dt)
        count=int((self.accumulator+1e-8)/STEP)
        if count<1:return
        self.accumulator=max(0.,self.accumulator-count*STEP)
        static=self.static(world);step=STEP
        if self.service:
            self.service.tick(world,now,dt,static)
            for c in self.cars.values():self.service.repair_tick(world,c,now)
        if getattr(self,'fire_service',None):self.fire_service.tick(world,now,count*step,static)
        self.flow.begin_tick(world)
        for i in range(count):
            sim_now=now-(count-i-1)*step
            self.flow.advance(sim_now)
            for c in self.cars.values():
                if c.get('owner') is None or c.get('towed') or c['hp']<=0:clear_tire_state(c);cool_tires(c,step)
                if c.get('sinkingAt') is not None:
                    self.sink_step(world,c,step,sim_now,static);continue
                if c.get('towed') or c.get('serviceState')=='repairing':continue
                if (c.get('maintenanceService') and c.get('serviceState')=='maintenance'
                        and not c.get('contactVelocity') and c['hp']>0 and c.get('fireAt') is None):
                    # Its bounded dispatcher owns movement; regular route AI
                    # must not overwrite the trip or the parked work site.
                    continue
                if c.get('serviceState')=='departing':
                    if c.get('fireAt') is not None or c['hp']<=0:
                        c.update(serviceState=None);c.pop('parkAfterService',None);c.pop('serviceAvatar',None)
                        if self.service:self.service.departures.pop(c['id'],None)
                    elif self.service:
                        self.service.depart(world,c,step,static);continue
                if c.pop('_wreckLaunch',False) and not c.get('contactVelocity'):self.start_roll(world,c,static)
                if '_wreckRoll' in c and not c.get('contactVelocity'):
                    self.step_roll(world,c,step,static)
                    continue
                p=c['position'];yaw=c['yaw'];old=c['speed']
                if self.passive_contact(world,c,step,static,sim_now):continue
                if 'crash' in c and (c['owner'] is not None or (c['npc'] and not c['parked'])):
                    engine_wear(c,step,sim_now)
                if c.get('npc') and c.get('driverFlee') and now>=c.get('driverFleeAt',0.) and not c.get('passPath') and abs(old)<=2.2:
                    exit_p=self.safe_exit(world,c)
                    if exit_p is not None:
                        if not c.get('driverAway'):self.disembark_npc(world,c,exit_p,now)
                        c.update(npc=False,driverFlee=False,driverDisabledAt=now,speed=0.,steer=0.,brake=True,abandoned=None,serviceState=None)
                        if self.service:self.service.departures.pop(c['id'],None)
                        reset_motion(c);continue
                burning=c.get('fireAt') is not None and c.get('explodedAt') is None
                if burning and c['npc'] and self.escape_burning_car(world,c,now):continue
                if c['hp']<=0:
                    if body_enabled(c) and (c.get('bodyPhysics') or abs(p[1]-self.terrain.height(p[0],p[2])-.085)>.15):
                        c['position']=self.settle_body(world,c,p,yaw,step,static)
                    c.update(speed=0.,steer=0.,brake=True)
                    # Burned wrecks stay until the recovery truck actually collects
                    # them (or a player repairs them after the fire is out).
                    continue
                if c.get('fireDuty'):continue  # FireService owns the dispatch route.
                if c['owner'] is not None:
                    # Even a fast queued input cannot drive away during the
                    # acknowledged ejection; external contact remains normal.
                    taking_over=sim_now<c.get('takeoverUntil',0.)
                    if taking_over:
                        c.update(input=[0.,0.],handbrake=True)
                    stale=now-c['inputAt']>=.8
                    if c.get('constructionMachine'):self.step_arm(world,c,step,sim_now,stale)
                    throttle,turn=c['input'] if not stale and not taking_over else (0.,0.)
                    # Determine each contact's material, including split
                    # grip when one axle/side leaves the road. Tests with
                    # minimal synthetic traffic may still use the old scalar.
                    atlas=getattr(self,'tire_surfaces',None)
                    surfaces=atlas.wheels(c,self.terrain,p,yaw) if atlas and not c.get('constructionMachine') and c.get('kind')!='tank' else None
                    surface=1. if surfaces else road_grip(self.road_segments,p[0],p[2])
                    grade,_,_=ground_profile(self.terrain,p,yaw,c)
                    old_side=c.get('sideSpeed',0.)
                    craters=getattr(self.terrain,'craters',None)
                    resistance=crater_resistance(c,craters) if craters and body_enabled(c) else 0.
                    speed,angle,dx,dz,brake=drive_step(c,throttle,turn,c.get('handbrake',False),step,surface,stale,grade,surfaces,resistance)
                    longitudinal=(speed-old)/step
                    lateral=-speed*c.get('yawRate',0.)+(c.get('sideSpeed',0.)-old_side)/step
                    # Sweep the authoritative collision shapes in short substeps.
                    # Fast cars cannot jump over a thin damaged wall between ticks.
                    pieces=max(1,math.ceil((math.hypot(dx,dz)+abs(wrap(angle-yaw))*math.hypot(vehicle_dimensions(c)[0],vehicle_dimensions(c)[2])/2+abs(c.get('verticalSpeed',0.))*step)/.28))
                    q=p;actual=yaw
                    for i in range(1,pieces+1):
                        t=i/pieces;a=wrap(yaw+wrap(angle-yaw)*t)
                        before=save_body(c)
                        probe,body=suspension_step(c,self.terrain,q,p[0]+dx*t,p[2]+dz*t,a,step/pieces,longitudinal,lateral,start_yaw=actual)
                        c.update(body)
                        blocked=self.occupied(world,c,probe,a,static,walkers=False,allow_water=True)
                        if not blocked:
                            speed=self.pedestrian_contact(world,c,q,probe,a,speed,static,sim_now)
                            if self.water_depth(probe[0],probe[2])>=.35 and probe[1]+vehicle_base(c)<=self.terrain.water(probe[0],probe[2])+.18:
                                self.begin_sink(world,c,probe,a,speed,sim_now,static);break
                            q=probe;actual=a;continue
                        if blocked:
                            advanced=False
                            incoming=speed
                            allowed,speed=self.player_impact(world,c,probe,a,incoming,static,sim_now,blocked=True)
                            if allowed:
                                q=probe;actual=a;c.update(sideSpeed=c.get('sideSpeed',0.)*.65,yawRate=c.get('yawRate',0.)*.55)
                            elif c['hp']>0:
                                # A rejected low-speed probe cannot damage the
                                # scenery. Higher-speed impacts already checked
                                # the refreshed solids inside player_impact.
                                # A car is movable even below the damage
                                # threshold. Static obstacles still use the
                                # original impulse/rebound resolution.
                                pushed=self.push_contact(world,c,q,probe,a,incoming,static,step/pieces,sim_now)
                                if pushed is not None:
                                    next_q,speed=pushed
                                    speed=self.pedestrian_contact(world,c,q,next_q,a,speed,static,sim_now)
                                    q=next_q;actual=a
                                else:
                                    manifold=self.contact(c,probe,a,static,incoming)
                                    restore_body(c,before)
                                    prior=q
                                    q,speed=self.resolve_contact(world,c,q,probe,a,incoming,static,step/pieces,contact=manifold,safe_yaw=actual)
                                    advanced=q is not prior
                            else:
                                restore_body(c,before);c.update(sideSpeed=0.,yawRate=0.,slip=0.)
                            if body_enabled(c) and c['hp']>0:
                                remaining=step*(pieces-i if q is probe or advanced else pieces-i+1)/pieces
                                q=self.settle_body(world,c,q,actual,remaining,static)
                            brake=True;break
                        q=probe;actual=a
                    if c.get('sinkingAt') is not None:continue
                    angle=actual
                    if c['hp']<=0:speed=0.
                    c.update(position=q,yaw=angle,speed=speed,brake=brake or abs(speed)<abs(old)-.08,indicator=0)
                    if surfaces and 'wheelSurface' in c:
                        # Effects belong to the accepted collision/suspension
                        # pose, not the rejected probe or previous road cell.
                        if q!=p or angle!=yaw:
                            c['wheelSurface']=atlas.wheels(c,self.terrain,q,angle)
                        if blocked and 'wheelRoll' in c:
                            for wheel,spin in enumerate(c['wheelSpin']):
                                if spin<=.05:c['wheelRoll'][wheel]=speed*(1.-c['wheelLock'][wheel])
                    row=world.players[c['owner']];row.update(position=q[:],yaw=angle,weapon=None)
                    continue
                transit=getattr(world,'public_transit',None)
                if transit and c.get('publicBus') and transit.step(c,step,static,sim_now):
                    continue
                city=getattr(world,'city_life',None)
                if city and c.get('commuterSlot') is not None and city.step_car(c,step,static,sim_now):
                    continue
                if not c['npc']:
                    if body_enabled(c) and (c.get('airborne') or abs(c.get('verticalSpeed',0.))>.025 or abs(c.get('pitchRate',0.))>.025 or abs(c.get('rollRate',0.))>.025):
                        c['position']=self.settle_body(world,c,p,yaw,step,static)
                    if c.get('constructionMachine') or c.get('serviceMachine'):continue # never join ordinary NPC traffic
                    # A fire engine is too large for the flatbed. Passenger
                    # cars stay where they were left until physically collected.
                    if (c.get('fireEngine') and not burning and c['abandoned'] is not None
                            and now-c['abandoned']>35 and all(math.dist(r['position'],p)>45 for r in world.players.values())):
                        self.restore_unseen(world,c,static,45.)
                    continue
                if c['parked']:
                    if c.get('bodyPhysics') and (abs(c.get('verticalSpeed',0.))>.025 or abs(c.get('pitchRate',0.))>.025 or abs(c.get('rollRate',0.))>.025 or c.get('airborne')):
                        c['position']=self.settle_body(world,c,p,yaw,step,static)
                    continue
                if c.get('trafficStop'):
                    self._checked_stop(world,c,step,static,sim_now)
                elif c.get('stationDuty') or (c.get('patrol') and (c.get('patrolTarget') or c.get('patrolHalt') or c['id'] in self._patrol_drives)):
                    self._patrol_step(world,c,step,static,sim_now)
                else:self.flow.npc_step(world,c,step,static,sim_now)
                atlas=getattr(self,'tire_surfaces',None)
                if atlas and abs(c['speed'])>1.2:
                    c['wheelSurface']=atlas.wheels(c,self.terrain,c['position'],c['yaw'])
        # One authoritative vehicle position for both seats. Invalid or
        # disconnected occupants are removed; no stale passenger reservation.
        for c in self.cars.values():
            key=c.get('passenger')
            if key is None:continue
            r=world.players.get(key)
            if not r or r.get('vehicle')!=c['id'] or r.get('vehicleRole')!='passenger':
                for k in ('passenger','taxiDropoffD','taxiDestination','taxiWait','taxiHailUntil'):c.pop(k,None)
                continue
            r.update(position=c['position'][:],yaw=c['yaw'],weapon=None)
            if c.get('sinkingAt') is not None and c.get('sinkElapsed',0)>=3.2:
                p=self.safe_exit(world,c,key) or world.vehicle_explosion_spawn()
                self.release(key,r,now);r.update(position=p,life=r['life']+1,hp=100,shield=now+3,move_at=now,hitSeq=0,hitAt=None,hitZone=None,wounds=[])
        self.sync_manual_services()
