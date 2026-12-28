"""Cheap shape-aware projectile contacts on small round fixtures.

These profiles are for hit testing, not new walk/vehicle blockers. In
particular, the parasol is a thin canopy: people can walk beneath it.
No shape or triangles are allocated during an authoritative world tick.
"""
import json
import math
from pathlib import Path

CATALOG = json.loads((Path(__file__).parent/'web/engine/round_objects.json').read_text('utf8'))


def configure(part, x, y, z, solid, shell=()):
    if not solid and not shell:return part
    bands = [[y+a,r,y+b,s,False] for a,r,b,s,_ in solid]
    bands += [[y+a,r,y+b,s,True] for a,r,b,s,_ in shell]
    radius=max(max(b[1],b[3]) for b in bands)
    bottom=min(b[0] for b in bands)
    top=max(b[2] for b in bands)
    part['hitRound']=[x,z,bands]
    part['hitBounds']=[[x-radius,bottom,z-radius],[radius*2,top-bottom,radius*2]]
    return part


def ray(origin,direction,part,limit,box_ray):
    """Finite cylinder/cone sides and caps, or the hollow canvas surface."""
    if box_ray(origin,direction,*part['hitBounds'],limit)==math.inf:
        return math.inf
    x,z,bands=part['hitRound']
    ox,oy,oz=origin[0]-x,origin[1],origin[2]-z
    dx,dy,dz=direction
    best=limit
    found=False
    def accept(t,lo,hi):
        nonlocal best,found
        if 0<=t<best and lo-1e-7<=oy+dy*t<=hi+1e-7:
            best=t;found=True
    for lo,r,hi,s,hollow in bands:
        if max(oy,oy+dy*best)<lo or min(oy,oy+dy*best)>hi:continue
        slope=(s-r)/(hi-lo)
        a=r+slope*(oy-lo)
        b=slope*dy
        qa=dx*dx+dz*dz-b*b
        qb=2*(ox*dx+oz*dz-a*b)
        qc=ox*ox+oz*oz-a*a
        if not hollow and lo<=oy<=hi and qc<=0:return 0.
        if abs(qa)<1e-10:
            if abs(qb)>1e-10:accept(-qc/qb,lo,hi)
        else:
            discriminant=qb*qb-4*qa*qc
            if discriminant>=0:
                root=math.sqrt(discriminant)
                accept((-qb-root)/(2*qa),lo,hi)
                accept((-qb+root)/(2*qa),lo,hi)
        if not hollow and abs(dy)>1e-10:
            for h,rad in ((lo,r),(hi,s)):
                t=(h-oy)/dy
                if (ox+t*dx)**2+(oz+t*dz)**2<=rad*rad:accept(t,lo,hi)
    return best if found else math.inf
