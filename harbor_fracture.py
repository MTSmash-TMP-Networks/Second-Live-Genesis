"""Small, authoritative rectangular breaches cut from world solids.

All coordinates are metres in world space. Only the cut list is saved. The
original collision layout, including the restaurant's rooms, is immutable.
"""
import math

MAX_CUTS = 8
MAX_ROUND_CUTS = 10
MIN_SPALL = 1e-6
TRIM = 1.6


def valid(record):
    if not isinstance(record,dict):
        return False

    def vector(v,n):
        return isinstance(v,list) and len(v)==n and all(
            type(x) in (float,int) and -1000<x<1000 for x in v)

    cuts = record.get('cuts')
    return (vector(record.get('point'),3) and isinstance(cuts,list) and len(cuts)<=MAX_ROUND_CUTS
            and all(vector(c,6) and min(c[3:])>0 for c in cuts))


def subtract(bounds,cut):
    """Emit disjoint remainders in X, Y, Z order, low side before high."""
    base,size = bounds
    lo = base[:]
    hi = [a+s for a,s in zip(lo,size)]
    end = [cut[i]+cut[i+3] for i in range(3)]
    if any(min(hi[i],end[i])-max(lo[i],cut[i])<=MIN_SPALL for i in range(3)):
        yield bounds
        return
    for i in range(3):
        if cut[i]-lo[i]>MIN_SPALL:
            edge = hi[:]
            edge[i] = cut[i]
            yield [lo[:],[b-a for a,b in zip(lo,edge)]]
            lo[i] = cut[i]
        if hi[i]-end[i]>MIN_SPALL:
            edge = lo[:]
            edge[i] = end[i]
            yield [edge,[b-a for a,b in zip(edge,hi)]]
            hi[i] = end[i]


def carve(bounds,cuts):
    pieces = [bounds]
    for cut in cuts:
        pieces = [box for b in pieces for box in subtract(b,cut)]
    return pieces


def cut_tile(part,cuts):
    """Preserve the measured slab/tread prisms, never fill the gaps between them."""
    if 'pieces' not in part:
        yield from fragments(part,cuts)
        return
    pieces = [{**p,'bounds':box} for p in part['pieces'] for box in carve(p['bounds'],cuts)]
    if pieces:
        yield {**part,'pieces':pieces}


def fragments(part,cuts):
    if part.get('roundTower'):
        yield from cut_round_part(part,cuts)
        return
    for i,bounds in enumerate(carve(part['bounds'],cuts)):
        ident = part['id'] if not i else f"{part['id']}:piece:{i}"
        yield {**part,'id':ident,'bounds':bounds}


def _box(lo,hi):
    return [round(x,3) for x in lo]+[round(b-a,3) for a,b in zip(lo,hi)]


def _unsupported(base,top,cuts):
    """Scan floor supports on each facade, only after an impact.

    A beam can cantilever from one end. A bay whose two columns are severed
    loses the facade above it. Adjacent unsupported bays share one cut.
    """
    for axis in (0,2):
        along = 2-axis
        length = top[along]-base[along]
        count = max(2,round(length/2.45))
        for sign in (-1,1):
            face = base[axis] if sign<0 else top[axis]
            plane = face-sign*.45
            spans = [c for c in cuts if c[axis]<plane<c[axis]+c[axis+3]]
            if not spans:
                continue
            previous = start = None
            for i in range(count+1):
                u = base[along]+.35+(length-.7)*i/count
                column = min((c[1]+c[4] for c in spans if c[along]<u<c[along]+c[along+3]),
                             default=math.inf)
                if previous is not None:
                    left,height = previous
                    bottom = max(height,column)
                    if bottom<top[1]-.12:
                        if start is None:
                            start = left
                            level = bottom
                        level = max(level,bottom)
                    if start is not None and (i==count or bottom>=top[1]-.12):
                        end = u if bottom<top[1]-.12 else left
                        lo,hi = base[:],top[:]
                        lo[along],hi[along] = start,end
                        lo[1],hi[1] = level-.02,top[1]+TRIM
                        lo[axis],hi[axis] = sorted((face+sign*TRIM,face-sign*1.35))
                        yield _box(lo,hi)
                        start = None
                previous = u,column


def breach(bounds,point,amount,previous):
    """Derive a cavity from the server-validated contact, never client input."""
    base,size = bounds
    top = [a+b for a,b in zip(base,size)]
    cuts = list(previous)
    if len(cuts)>=MAX_CUTS:
        return cuts
    power = min(1.,amount/130.)**.5
    # A small guardhouse or bar should retain its far wall or posts.
    radii = [min(2.65,size[0]*.32)*power,2.1*power,min(2.65,size[2]*.32)*power]
    lo = [a-r for a,r in zip(point,radii)]
    hi = [a+r for a,r in zip(point,radii)]
    # Include the porch, eaves, sills and other visible trim beyond the
    # shell. Avoid leaving thin, impassable remnants of a plinth.
    for i in range(3):
        if lo[i]<base[i]+.28:
            lo[i] = base[i] if i==1 else base[i]-TRIM
        if hi[i]>top[i]-.28:
            hi[i] = top[i]+TRIM
    cuts.append(_box(lo,hi))
    # A first strike breaches the wall. A second heavy hit can also drop
    # unsupported upper bays on any facade, even on an adjoining side.
    if previous:
        for cut in _unsupported(base,top,cuts[:]):
            if len(cuts)==MAX_CUTS:
                break
            if cut not in cuts:
                cuts.append(cut)
    return cuts


def round_solids(site,deck=None):
    """Convex horizontal prisms approximate the actual tapered round bands.

    Keep the angular sampling of the visible shell and bound the radial error
    of the tapered pieces. The enclosing row remains stable across old saves.
    """
    x,z=site['x'],site['z']
    pieces=[]
    for y,r,t,s,n in site['roundBands']:
        if deck is not None and (41<=y<55.8)!=deck:
            continue
        count=max(1,math.ceil(abs(s-r)/.26))
        for i in range(count):
            a=y+(t-y)*i/count
            b=y+(t-y)*(i+1)/count
            radius=r+(s-r)*(i+.5)/count
            # The renderer starts its bands along Z, including the 14-gon.
            poly=[[round(x+radius*math.sin(-2*math.pi*j/n),6),
                   round(z+radius*math.cos(-2*math.pi*j/n),6)] for j in range(n)]
            lo=[min(p[0] for p in poly),a,min(p[1] for p in poly)]
            hi=[max(p[0] for p in poly),b,max(p[1] for p in poly)]
            pieces.append(dict(bounds=[lo,[v-u for u,v in zip(lo,hi)]],axes=[0,2,1],poly=poly))
    return pieces


def tower_solids(site,deck=False):
    return round_solids(site,deck)


def round_part(part,site):
    pieces = round_solids(site)
    lo = [min(p['bounds'][0][i] for p in pieces) for i in range(3)]
    hi = [max(p['bounds'][0][i]+p['bounds'][1][i] for p in pieces) for i in range(3)]
    return {**part,'bounds':[lo,[b-a for a,b in zip(lo,hi)]],
            'roundTower':True,'roundProfile':site,'pieces':pieces}


def cut_round_part(part,cuts):
    """Cut the same convex profiles on either side of the network."""
    pieces=[]
    for p in part['pieces']:
        for bounds in carve(p['bounds'],cuts):
            if bounds is p['bounds']:
                pieces.append(p)
                continue
            poly=p['poly']
            lo,size=bounds
            for j,k in enumerate((0,2)):
                for side,edge in ((1,lo[k]),(-1,lo[k]+size[k])):
                    if not poly:break
                    out=[]
                    a=poly[-1];d=side*(a[j]-edge)
                    for b in poly:
                        e=side*(b[j]-edge)
                        if (d>=0)!=(e>=0):
                            f=d/(d-e)
                            out.append([u+f*(v-u) for u,v in zip(a,b)])
                        if e>=0:out.append(b)
                        a,d=b,e
                    poly=out
            if len(poly)>=3:
                pieces.append(dict(bounds=bounds,axes=p['axes'],poly=poly))
    if pieces:yield {**part,'pieces':pieces}


def round_breach(bounds,point,amount,previous,site):
    """Rounded stepped opening on a cylindrical mast, without floor-bay cuts."""
    x,y,z=point
    r=max((a+(b-a)*(y-lo)/(hi-lo) for lo,a,hi,b,_ in site['roundBands'] if lo<=y<=hi),default=2.)
    power=min(1.,amount/130.)**.5
    width=min(1.8,max(.035,r*.77))*power
    height=min(1.95,max(.06,r*1.1))*power
    cuts=list(previous)
    for lower,upper,scale in ((-1.,-.72,.52),(-.72,-.34,.84),(-.34,.34,1.),(.34,.72,.84),(.72,1.,.52)):
        if len(cuts)>=MAX_ROUND_CUTS:break
        lo=[x-width*scale,max(0.,y+height*lower),z-width*scale]
        hi=[x+width*scale,y+height*upper,z+width*scale]
        if hi[1]-lo[1]>.005:
            floor=[round(v,3) for v in lo];ceiling=[round(v,3) for v in hi]
            cuts.append(floor+[round(b-a,3) for a,b in zip(floor,ceiling)])
    return cuts
