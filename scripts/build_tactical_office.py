"""Original Tactical Ops design. Emits identical server/client geometry; no external level data."""
import json
from pathlib import Path
D=dict(width=84,depth=64,roundSeconds=150,winRounds=5,weapons=dict(pistol=dict(clip=12,damage=26,interval=.29,reload=1.35),m16=dict(clip=30,damage=19,interval=.12,reload=1.9)),walls=[],furniture=[],slabs=[],openings=[],stairs=[],areas=[],lights=[],spawns={},approaches={},zone=dict(x=0,z=-17.5,y=3.6,r=3.2))
H=3.6

def box(out,x,z,w,d,h,y,kind,**extra):
    row=dict(x=round(x,3),z=round(z,3),w=round(w,3),d=round(d,3),h=round(h,3),y=round(y,3),kind=kind,**extra)
    D[out].append(row);return row

def partition(axis,at,lo,hi,level,openings=(),finish='plaster',height=3.3):
    """Split long partitions exactly at door/window bounds; no hidden blockers."""
    def segment(a,b,bottom,top,kind='wall',**extra):
        if b-a<.025 or top-bottom<.025:return
        x,z,w,d=((a+b)/2,at,b-a,.22) if axis=='x' else (at,(a+b)/2,.22,b-a)
        box('walls',x,z,w,d,top-bottom,level+(bottom+top)/2,kind,finish=finish,**extra)
    last=lo
    for name,c,width in sorted(openings,key=lambda r:r[1]):
        a,b=c-width/2,c+width/2
        assert lo<=a<b<=hi and a>=last,(axis,at,lo,hi,openings)
        segment(last,a,0,height)
        sill,top=(.90,2.72) if name=='window' else (0,2.25)
        segment(a,b,0,sill);segment(a,b,top,height)
        D['openings'].append(dict(axis=axis,at=at,center=c,width=width,bottom=level+sill,top=level+top,kind=name,finish=finish))
        if name in ('window','door'):
            ident=f'{name}-{len(D["openings"])}'
            x,z,w,d=((a+b)/2,at,b-a,.065) if axis=='x' else (at,(a+b)/2,.065,b-a)
            box('walls',x,z,w,d,top-sill,level+(sill+top)/2,'glass' if name=='window' else 'door',id=ident,hp=34 if name=='window' else 76,finish=finish)
        last=b
    segment(last,hi,0,height)

# Perimeter, outdoor service lane and screened team arrivals.
for axis,at,lo,hi in [('x',-32,-42,42),('x',32,-42,42),('z',-42,-32,32),('z',42,-32,32)]:partition(axis,at,lo,hi,0,finish='concrete',height=2.8)
for side in [-1,1]:
    x=side*33
    # Individually designed asymmetric annexes: loading/service vs security.
    a,b=sorted([side*27,side*40]);partition('x',27,a,b,0,finish='brick')
    partition('x',12,a,b,0,[('open',x,3.8)],'brick')
    partition('z',side*27,12,27,0,[('open',17,3.2)],'brick')
    partition('z',side*40,12,27,0,[('window',19,3.2)],'brick')
    box('slabs',x,19.5,13,15,.20,3.40,'roof')
    D['areas'].append(dict(x=x,z=19.5,w=13,d=15,y=0,kind='tile' if side>0 else 'service'))
    D['lights'].extend(dict(x=x,z=z,y=3.20) for z in [15,20,25])
    D['spawns']['red' if side<0 else 'blue']=[[side*36,19],[side*36,22],[side*36,25],[side*32,19],[side*32,23]]
    # Screen between teams, with separate doorway and alternate outside route.
    partition('z',side*19,12,27,0,[('open',16.5,3.2)],'concrete',height=3.0)

# Original two-storey office building on north edge, glass south elevation.
for level in [0,H]:
    south=[('window',-27,3),('open',-22,3.2),('window',-16,3),('window',-10,3),('open' if level==0 else 'window',0,4),('window',10,3),('window',16,3),('open',22,3.2),('window',27,3)]
    partition('x',-9,-30,30,level,south,'facade')
    partition('x',-28,-30,30,level,[('window',x,3.4) for x in [-26,-20,-14,-8,0,8,14,20,26]],'facade')
    for x in [-30,30]:partition('z',x,-28,-9,level,[('window',-24,3),('open' if level==0 else 'window',-18,2.4),('window',-12.5,3)],'facade')
    # Full depth hall, smaller rooms along the rear. Open per-room circulation.
    partition('x',-20.7,-30,30,level,[('open',x,2.0) for x in [-25,-15,-5,5,15,25]],'plaster')
    for x in [-20,-10,0,10,20]:partition('z',x,-28,-20.7,level,finish='plaster')
    # Front rooms divided into distinct suites, circulation gaps at -15.5 and -11.
    for x in [-12,12]:partition('z',x,-20.7,-9,level,[('open',-16.2,2.6),('door',-11.7,1.3)],'plaster')
    # A few architectural columns, separate from furniture, never in doors.
    for x in [-26,-18,-6,6,18,26]:box('walls',x,-15.0,.48,.48,3.30,level+1.65,'column',finish='concrete')
    # Balanced interior finishes: broad hall, carpet office suites, wood conference.
    D['areas'].append(dict(x=0,z=-18.5,w=60,d=19,y=level,kind='tile'))
    for x in [-25,-15,-5,5,15,25]:
        D['areas'].append(dict(x=x,z=-24.25,w=9.76,d=7.1,y=level+.002,kind='carpet' if x!=5 else 'wood'))
    for x in [-21,21]:D['areas'].append(dict(x=x,z=-13.5,w=17.6,d=8.6,y=level+.002,kind='carpet'))
    for x in range(-27,28,6):
        for z in [-24,-18,-12]:D['lights'].append(dict(x=x,z=z,y=level+3.18))
# Full concrete slab and roof. Ground support is a single continuous plate.
box('slabs',0,0,84,64,.18,-.09,'ground')
box('slabs',0,-18.5,60,19,.28,H-.14,'floor')
box('slabs',0,-18.5,60.5,19.5,.30,7.05,'roof')
D['upper']=dict(x=0,z=-18.5,w=60,d=19,y=H)
for x in [-22,22]:D['stairs'].append(dict(x=x,w=3.0,z0=.6,z1=-9.,height=H,steps=20))
# Stair edge guards: actual segmented collision and visual railing panels.
for s in D['stairs']:
    for i in range(s['steps']):
        start=s['z0']+(s['z1']-s['z0'])*i/s['steps'];end=s['z0']+(s['z1']-s['z0'])*(i+1)/s['steps'];top=s['height']*(i+1)/s['steps']
        for side in [-1,1]:box('walls',s['x']+side*(s['w']/2+.05),(start+end)/2,.10,abs(end-start)+.025,1.08,top+.54,'rail',finish='metal')
# Ground plaza/courtyard and service lane. These are finish surfaces, not new collision.
D['areas'] += [dict(x=0,z=3,w=33,d=23,y=0,kind='paving'),dict(x=0,z=29,w=79,d=4,y=0,kind='asphalt'),dict(x=-37,z=-4,w=7,d=45,y=0,kind='asphalt'),dict(x=37,z=-4,w=7,d=45,y=0,kind='asphalt')]

def furniture(kind,x,z,w,d,h,level=0,destructible=True):
    extra=dict(id=f'{kind}-{len(D["furniture"])}',hp=95 if kind!='planter' else 150) if destructible else {}
    box('furniture',x,z,w,d,h,level+h/2,kind,**extra)
# Real furniture footprints: leave clear 1.6m+ circulation between rows.
for level in [0,H]:
    for x in [-25,-15,-5,5,15,25]:
        furniture('desk' if x!=5 else 'conference',x,-24.3,3.4,1.55,1.12,level)
        furniture('cabinet',x,-27.1,4.2,.65,1.75,level)
    for x in [-24,-16,16,24]:furniture('desk',x,-12.1,3.0,1.55,1.10,level)
    for x in [-9,9]:furniture('sofa',x,-19.3,2.6,.9,.95,level)
# Ground reception and upper meeting center; no object in the control ring.
furniture('reception',0,-12.5,5.5,1.05,1.22)
for x in [-7,7]:furniture('planter',x,-10.0,1.2,.75,.73,0)
for x in [-7,7]:furniture('conference',x,-12.0,3.6,1.7,1.05,H)
for x,z in [(-11,3),(11,3),(-7,9),(7,9),(-32,2),(32,2),(-12,23),(12,23)]:furniture('planter',x,z,2.7,1.65,.78,0,False)
for x,z in [(-4,7),(4,7),(-11,-3),(11,-3)]:furniture('bench',x,z,2.1,.60,.82,0)
for x in [-33,33]:
    furniture('crate' if x<0 else 'cabinet',x,25.9,3.2,1.3,1.6)
    furniture('desk',x,13.3,2.4,1.25,1.12)
# Alternate routes use either external stair and converge upstairs.
D['approaches']={'red':[dict(x=-3,z=-17.5,y=H),dict(x=3,z=-17.5,y=H)],'blue':[dict(x=3,z=-17.5,y=H),dict(x=-3,z=-17.5,y=H)]}

def main():
    path=Path(__file__).resolve().parents[1]/'web/engine/tactical_layout.json'
    # Human-reviewable compact rows; top-level arrays stay explicit.
    lines=[]
    for k,v in D.items():
        if isinstance(v,list):body='[\n'+',\n'.join('    '+json.dumps(x,separators=(',',':')) for x in v)+'\n  ]'
        else:body=json.dumps(v,separators=(',',':'))
        lines.append('  '+json.dumps(k)+': '+body)
    path.write_text('{\n'+',\n'.join(lines)+'\n}\n')
if __name__=='__main__':main()
