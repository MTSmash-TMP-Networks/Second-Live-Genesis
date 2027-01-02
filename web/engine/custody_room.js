import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

// Station-local metres. Each room is one opaque mesh. Use the second UV set
// for the finish because the building damage clipper preserves both UV sets.
const finishId={paint:0,rubber:1,linen:2,blanket:3,steel:4,polished:5,wall:6,floor:7,ceiling:8};
const floorY=.071,back=-4.736,inner=5.455,outer=8.732;
export function custodyRoom(parts,side,material){
 const pieces=[];
 function add(g,hex,finish){
  const count=g.attributes.position.count,color=new THREE.Color(hex);
  const c=g.attributes.color||new THREE.BufferAttribute(new Float32Array(count*3).fill(1),3);
  const uv1=new THREE.BufferAttribute(new Float32Array(count*2),2);
  for(let i=0;i<count;i++){
   c.setXYZ(i,color.r*c.getX(i),color.g*c.getY(i),color.b*c.getZ(i));
   uv1.setXY(i,finishId[finish],side);
  }
  g.setAttribute('color',c);g.setAttribute('uv1',uv1);pieces.push(g);
 }
 for(const [role,x,y,z,w,h,d] of parts){
  if(Math.sign(x)!==side)continue;
  if(role==='cellBunk')cellBed(add,x,floorY,z,w,h+y-floorY,d);
  if(role==='cellToilet')toilet(add,x,z,y+h);
  if(role==='cellBasin')washstand(add,x,z,y+h);
 }
 if(!pieces.length)return null;
 const width=outer-inner,depth=-back+.02,mid=side*(inner+outer)/2;
 const panel=(w,h)=>new THREE.PlaneGeometry(w,h);
 add(panel(width,depth).rotateX(-Math.PI/2).translate(mid,floorY,back+depth/2),0x9a9c9b,'floor');
 const ceilingY=3.52,height=ceilingY-floorY;
 add(panel(width,depth).rotateX(Math.PI/2).translate(mid,ceilingY,back+depth/2),0xebece8,'ceiling');
 add(panel(width,height).translate(mid,floorY+height/2,back),0xe2e1d9,'wall');
 for(const edge of [inner,outer]){
  const yaw=(edge===inner?1:-1)*side*Math.PI/2;
  add(panel(depth,height).rotateY(yaw).translate(side*edge,floorY+height/2,back+depth/2),0xe2e1d9,'wall');
 }
 callPanel(add,side);
 drain(add,side*6.53,-3.47);
 const mesh=new THREE.Mesh(mergeGeometries(pieces),material||roomMaterial());
 mesh.name=side<0?'Gewahrsam 01':'Gewahrsam 02';
 return mesh;
}

// Cross sections run up the outside, over the lip and back down the inside.
// The last component shades the recesses. No hidden flat surface in the bowl.
function spun(add,x,z,profile,color,exponent=1,segments=32){
 const p=[],uv=[],tints=[],index=[];
 const shape=t=>Math.sign(t)*Math.pow(Math.abs(t),exponent);
 for(const [j,[y,rx,rz,shift,light]] of profile.entries()){
  for(let i=0;i<segments;i++){
   const angle=i*Math.PI*2/segments,u=rx*shape(Math.cos(angle)),v=rz*shape(Math.sin(angle))+shift;
   p.push(x+u,y,z+v);uv.push(u+v,y+v*.25);tints.push(light,light,light);
   if(j===0)continue;
   const a=(j-1)*segments+i,b=(j-1)*segments+(i+1)%segments;
   index.push(a,a+segments,b,b,a+segments,b+segments);
  }
 }
 const g=new THREE.BufferGeometry();
 g.setIndex(index);
 g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
 g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
 g.setAttribute('color',new THREE.Float32BufferAttribute(tints,3));
 g.computeVertexNormals();add(g,color,'steel');
}

function plate(add,x,y,z,w,h,d,hex=0xb6bfc1,finish='steel'){
 add(new THREE.BoxGeometry(w,h,d).translate(x,y,z),hex,finish);
}
function button(add,x,y,z,r,face=0x9eacb2){
 for(const [scale,depth,tint] of [[1,.006,0x243241],[.92,.012,0xc0c7ca],[.71,.014,0x39464d],[.62,.017,face]]){
  add(new THREE.CylinderGeometry(scale*r,scale*r,depth,16).rotateX(Math.PI/2).translate(x,y,z+depth/2),tint,'steel');
 }
}
function callPanel(add,side){
 // Build on the XY plane first, then turn the panel towards the bunk.
 const mount=(g,c,f)=>add(g.rotateY(side*Math.PI/2).translate(side*inner,1.26,-.62),c,f);
 plate(mount,0,0,.012,.233,.416,.027,0x253342,'rubber');
 plate(mount,0,0,.027,.221,.405,.009);
 for(const i of [-1,1])for(const j of [-1,1]){
  mount(new THREE.CylinderGeometry(.006,.006,.003,8).rotateX(Math.PI/2).translate(i*.092,j*.18,.032),0x445159,'steel');
 }
 for(let i=-4;i<=4;i++)plate(mount,0,.083+i*.014,.032,.15-i*i*.0028,.006,.003,0x131d25,'rubber');
 button(mount,0,-.078,.032,.054,0xf2ab35);
 plate(mount,0,-.015,.032,.042,.006,.003,0x124a43,'paint');
}

function drain(add,x,z){
 plate(add,x,floorY+.0005,z,.184,.001,.184,0x36444b,'rubber');
 plate(add,x,floorY+.002,z,.173,.002,.173,0x98a5ac);
 for(let i=-4;i<=4;i++){
  for(const s of [-1,1])plate(add,x+s*.036,floorY+.003,z+.016*i,.059,.001,.008,0x1d282e,'rubber');
 }
}

function toilet(add,x,z,top){
 const center=z+.13;
 // Folded service box with a recessed push plate and sealed floor joint.
 plate(add,x,(top+floorY-.018)/2,back+.118,.534,top-floorY-.018,.239,0x78838b);
 plate(add,x,(top+floorY)/2,back+.241,.52,top-floorY-.014,.012);
 plate(add,x,top-.009,back+.12,.542,.018,.249,0xc5cacc);
 plate(add,x,top-.176,back+.251,.208,.135,.009,0x75848b);
 button(add,x,top-.176,back+.256,.04);
 spun(add,x,center,[
  [floorY,.158,.22,-.085,.25],[.088,.158,.22,-.085,.49],[.099,.148,.213,-.084,.72],
  [.195,.139,.206,-.084,.54],[.268,.141,.217,-.068,.43],[.313,.156,.246,-.043,.47],
  [.355,.188,.276,-.015,.71],[.394,.209,.292,0,1],[.443,.216,.3,0,.92],
  [.467,.216,.3,0,.85],[.479,.211,.297,0,1.12],[.483,.2,.29,0,1.2],
  [.483,.162,.233,.014,1.12],[.479,.151,.22,.014,.85],[.466,.145,.215,.014,.63],
  [.417,.143,.21,.014,.57],[.356,.132,.18,-.004,.69],[.294,.099,.12,-.036,.48],
  [.25,.068,.084,-.057,.23],[.21,.055,.061,-.065,.11]
 ],0xc4caca,.92);
 add(new THREE.CylinderGeometry(.098,.098,.005,24).scale(1,1,1.27).translate(x,.259,center-.054),0x375667,'polished');
}
function washstand(add,x,z,top){
 const center=z+.04;
 // Wall-hung basin, concealed trap and a short fixed spout.
 plate(add,x,.481,back+.061,.215,.372,.128,0x8c979b);
 plate(add,x,.803,back+.031,.583,.39,.066);
 spun(add,x,center,[
  [.344,.012,.02,-.147,.23],[.366,.091,.069,-.145,.5],[.4,.11,.08,-.14,.47],
  [.60,.12,.099,-.117,.46],[.682,.173,.147,-.072,.48],[.757,.261,.2,-.019,.72],
  [.793,.297,.233,-.022,.88],[.829,.3,.236,-.022,1],[.854,.3,.236,-.022,.95],
  [.865,.293,.23,-.022,1.12],[.868,.285,.224,-.022,1.22],[.868,.251,.175,.002,1],
  [.865,.244,.168,.002,.9],[.858,.236,.163,.002,.68],[.82,.228,.156,.002,.69],
  [.781,.208,.138,.002,.82],[.751,.157,.111,.002,.69],[.73,.038,.038,0,.46]
 ],0xc4ccce,.78);
 add(new THREE.CylinderGeometry(.043,.043,.005,24).translate(x,.731,center),0x899397,'steel');
 for(let i=0;i<9;i++){
  const a=i*Math.PI/4,r=i===8?0:.022;
  add(new THREE.CircleGeometry(.0048,8).rotateX(-Math.PI/2).translate(x+r*Math.cos(a),.734,center+r*Math.sin(a)),0x17232a,'rubber');
 }
 const path=new THREE.CatmullRomCurve3([
  new THREE.Vector3(x,top-.024,back+.05),new THREE.Vector3(x,top-.024,back+.131),
  new THREE.Vector3(x,top-.033,back+.17),new THREE.Vector3(x,top-.069,back+.182)
 ]);
 add(new THREE.TubeGeometry(path,9,.022,14,false),0xc1cccd,'steel');
 add(new THREE.CylinderGeometry(.021,.017,.011,14).translate(x,top-.073,back+.182),0x374245,'steel');
 button(add,x-.159,top-.063,back+.065,.033);
 button(add,x+.159,top-.063,back+.065,.033);
 // A polished steel panel with a sealed frame. No second scene/camera pass.
 plate(add,x,1.586,back+.008,.54,.832,.019,0x37424c,'paint');
 plate(add,x,1.586,back+.022,.534,.826,.014);
 plate(add,x,1.586,back+.031,.489,.78,.005,0xb7c7cf,'polished');
 for(const s of [-1,1])for(const t of [-1,1]){
  add(new THREE.CylinderGeometry(.006,.006,.003,8).rotateX(Math.PI/2).translate(x+s*.254,1.586+t*.4,back+.03),0x65727d,'steel');
 }
}

// The bunk and its bedding share the server's one metre footprint. Make all
// folds once, with real overhangs and a closed pillow for close stereo views.
function cellBed(add,x,y,z,w,h,d){
 const half=w/2,end=d/2,top=h-.119,side=Math.sign(x);
 function box(u,v,t,a,b,c,color,finish){
  add(new THREE.BoxGeometry(a,b,c).translate(x+u,y+v+b*.5,z+t),color,finish);
 }
 // Sample a textile or a closed profile. In local coordinates +Z points
 // towards the foot. The vertex tint bakes soft shadow into the creases.
 function sheet(cols,rows,sample,color,finish,closed=false){
  const pos=[],uv=[],shade=[],idx=[],stride=closed?cols:cols+1;
  for(let j=0;j<=rows;j++)for(let i=0;i<stride;i++){
   const [u,v,t,k,s=u,r=t]=sample(i,j);
   pos.push(x+u,y+v,z+t);uv.push(s,r);shade.push(k,k,k);
   if(j===rows||i===cols)continue;
   const a=j*stride+i,b=j*stride+(i+1)%stride;
   idx.push(a,a+stride,b,b,a+stride,b+stride);
  }
  if(closed)for(let i=1,a=rows*stride;i<cols-1;i++)idx.push(0,i,i+1,a,a+i+1,a+i);
  const g=new THREE.BufferGeometry();
  g.setIndex(idx);
  g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  g.setAttribute('color',new THREE.Float32BufferAttribute(shade,3));
  g.computeVertexNormals();add(g,color,finish);
 }
 // Section rings run from the underside up to the rolled edge. Rounding
 // the corners also keeps the mattress inside the folded blanket.
 function slab(a,b,r,profile,color,finish){
  sheet(16,profile.length-1,(i,j)=>{
   const [inset,v,k]=profile[j],angle=(Math.floor(i/4)+i%4/3)*Math.PI/2;
   const u=(i<4||i>=12?a-r:r-a)+(r-inset)*Math.cos(angle);
   const t=(i<8?b-r:r-b)+(r-inset)*Math.sin(angle);
   return [u,v,t,k,u+v,t+v];
  },color,finish,true);
 }
 // Recessed powder-coated frame, two welded trestles and bolted feet.
 const frame=0x465767;
 for(const foot of [-1,1]){
  const t=foot*(end-.21);
  box(0,.204,t,w-.16,.045,.086,frame,'paint');
  for(const sign of [-1,1]){
   const u=sign*(half-.102);
   box(u,0,t,.107,.026,.13,0x29343b,'rubber');
   box(u,.026,t,.064,.185,.069,frame,'paint');
   const bolt=new THREE.CylinderGeometry(.012,.012,.007,8).rotateZ(Math.PI/2);
   add(bolt.translate(x+sign*(half-.02),y+.266,z+t),0xb7bdbe,'steel');
  }
 }
 slab(half-.023,end-.024,.04,[[.012,.224,.44],[0,.232,.72],[0,.285,1],[.01,.295,.82]],frame,'paint');
 slab(half-.037,end-.046,.05,[[.03,.292,.42],[.012,.30,.64],[0,.316,.79],
  [0,top-.026,.94],[.005,top-.016,.82],[.003,top-.011,1.04],[.012,top-.005,.98],
  [.032,top,1]],0xe2dfd5,'linen');

 // A tapered ticking seam joins a compressed underside to the pillow crown.
 for(const face of [-1,1])sheet(20,14,(i,j)=>{
  const a=(i/10-1)*Math.PI/2,b=(j/7-1)*face*Math.PI/2;
  const u=Math.sin(a),v=Math.sin(b);
  const body=Math.pow(Math.max(0,Math.cos(a)*Math.cos(b)),.65);
  const ridge=Math.sin(16*u+3*v)*Math.cos(11*v-2*u);
  const lift=face>0?.094*body-.012*body**5+.027*ridge*body*(1-body):-.032*body;
  const px=u*(.358-.022*v**4)+.011*v*side;
  const pz=v*(.219-.016*u**4)-.016*u*side;
  return [px,top+.03+lift+.004*u*v,pz-end+.328,.65+.35*body**.4,px,pz];
 },0xf4f1e8,'linen');

 // Fold back the head of the blanket, then turn the woven bands and hem
 // down over the foot. All rows follow the same drape, including the sides.
 const rows=[[-.39,-.029,.56],[-.414,-.009,.76],[-.417,.009,.96],[-.403,.022,1.1],
  [-.37,.024,1.04],[-.31,.02,1.02],[-.24,.018,1.05],[-.21,.018,.96],[-.199,.019,1.25],
  [-.19,.013,.93],[-.189,.004,.51],[-.196,0,.54],[-.158,0,.94]];
 for(let j=0;j<=12;j++)rows.push([-.11+j*.055,0,1]);
 rows.push([.591,0,1],[.596,0,2.1],[.619,0,2.1],[.624,0,1],
  [.658,0,1],[.663,0,1.87],[.7,0,1.87],[.705,0,1],[.76,0,1],[.84,0,1],
  [end-.128,0,1],[end-.079,-.002,1],[end-.049,-.009,1],[end-.029,-.028,.96],
  [end-.019,-.054,.94],[end-.018,-.099,.85],[end-.025,-.111,.73],[end-.052,-.11,.45]);
 const edges=[[.053,.009],[.025,.036],[.019,.087],[.043,.096]];
 sheet(26,rows.length-1,(i,j)=>{
  const [t,lift,tint]=rows[j],index=Math.abs(i-13);
  const u=(i-13)/9;
  const [inset,drop]=index<=9?[half-Math.abs(u)*(half-.095),0]:edges[index-10];
  const crease=Math.sin(9*t+3*u+.8*side)*Math.cos(5*u-4*t);
  const wrinkle=.007*crease+.005*Math.sin(13*u+2*t)*Math.sin(7*t)+.003*Math.cos(23*t+4*u);
  const edge=drop>0?.005*Math.sin(19*t):0;
  // Where both edges turn down, gather the spare fabric back at the corner.
  const tuck=t>0?Math.min(drop,Math.max(0,-lift)):0;
  const px=Math.sign(u)*(half-inset+edge-.16*tuck);
  const pz=t+.008*Math.sin(6*u+2*t)+.003*side*u-.12*tuck;
  return [px,top+.022+lift-drop+.78*tuck+wrinkle,pz,tint*(1+.11*crease-drop*2),px+Math.sign(u)*drop,pz-Math.min(0,lift)];
 },0x507896,'blanket');
}

// One small seamless set of material samples, made once per station. The
// three channels hold fine aggregate, cotton weave and brushed grain.
function finishMap(){
 const size=256,pixels=new Uint8Array(size*size*4);
 let seed=217;
 const sample=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)>>>24);
 for(let y=0;y<size;y++){
  const grain=sample();
  for(let x=0;x<size;x++){
   const k=4*(y*size+x);
   pixels[k]=sample();
   pixels[k+1]=((x^y)&2?63:153)+(sample()>>2);
   pixels[k+2]=(3*grain+sample())>>2;
   pixels[k+3]=255;
  }
 }
 const map=new THREE.DataTexture(pixels,size,size);
 map.wrapS=map.wrapT=THREE.RepeatWrapping;
 map.generateMipmaps=true;map.minFilter=THREE.LinearMipmapLinearFilter;map.magFilter=THREE.LinearFilter;
 map.needsUpdate=true;
 return map;
}

const varyings=`
 varying vec3 vRoomPos, vRoomNormal, vRoomEye;
 varying vec2 vFinish;
`;
const roomLighting=`
 // Distance from the edge of a softly shaded contact patch.
 float contact(vec2 p,vec2 extent,float blur){
  return 1.0-smoothstep(0.0,blur,length(max(abs(p)-extent,vec2(0.0))));
 }
 // Project the ceiling, grille and dado onto brushed steel. This is a soft
 // static environment, with a different incident direction for each eye.
 vec3 steelLight(vec3 p,vec3 r,float gloss){
  vec3 sky=mix(vec3(.13,.15,.17),vec3(.86,.91,.94),smoothstep(-.4,.48,r.y));
  float highlight=1.0-smoothstep(.04,.31,abs(r.y-.24));
  sky+=vec3(.36,.34,.29)*highlight;
  vec2 lamp=p.xz+r.xz*(3.49-p.y)/max(.01,r.y)-vec2(6.4,-2.8);
  sky+=vec3(3.2,3.0,2.7)*contact(lamp,vec2(.81,.125),.44)*step(.0,r.y);
  vec2 front=p.xy-p.z*r.xy/max(r.z,.01);
  float mask=contact(front-vec2(7.10,1.31),vec2(1.59,1.21),.25)*step(.01,r.z);
  float bars=.5+.5*cos((front.x-5.44)*39.27);
  float rail=1.0-smoothstep(.02,.13,min(abs(front.y-.92),abs(front.y-2.04)));
  vec3 gates=mix(vec3(.4,.51,.58),vec3(.12,.17,.22),max(bars*.49,rail));
  sky=mix(sky,gates,mask*gloss);
  sky*=1.0-.52*(1.0-smoothstep(.014,.092,abs(r.y+.085)));
  return sky;
 }
 vec3 finishRoom(vec3 base,vec2 uv){
  float kind=vFinish.x;
  vec3 reflectSide=vec3(vFinish.y,1.,1.);
  vec3 p=vRoomPos*reflectSide,N=normalize(vRoomNormal)*reflectSide;
  vec3 V=normalize(vRoomEye)*reflectSide,R=reflect(-V,N);
  vec3 ceiling=vec3(6.4,3.49,-2.8)-p;
  vec3 sconce=vec3(8.61,1.85,-3.04)-p;
  vec3 lighting=vec3(.29,.335,.395)+.09*N.y;
  lighting+=vec3(1.,.982,.94)*max(0.,dot(N,normalize(ceiling)))*5.4/(3.+dot(ceiling,ceiling));
  lighting+=vec3(1.,.79,.5)*max(0.,dot(N,normalize(sconce)))*1.12/(.52+dot(sconce,sconce));
  float wall=min(min(p.x-${inner},${outer}-p.x),p.z-(${back}));
  float y=p.y-${floorY};
  // Project the noise in metres and let mipmaps remove subpixel detail.
  bool horizontal=kind>6.5,overhead=kind>7.5;
  vec2 plane=horizontal?p.xz:vec2(abs(N.x)>.5?p.z:p.x,y);
  vec2 coords=kind>5.5?plane:uv;
  vec3 detail=texture2D(map,coords*2.).rgb-.5;
  vec2 tile=plane/(overhead?vec2(.60):horizontal?vec2(.45):vec2(.40,.20));
  vec2 aa=max(fwidth(tile),vec2(.0001));
  float occlusion=1.;
  vec3 sheen=vec3(0.);
  if(kind>5.5){
   vec2 edge=.5-abs(fract(tile)-.5);
   vec2 width=horizontal?vec2(.004):vec2(.004,.008);
   // Filter a whole joint across one pixel even at grazing angles.
   vec2 enamel=1.-clamp((width+aa*.5-edge)/aa,vec2(0.),min(2.*width/aa,vec2(1.)));
   float face=min(enamel.x,enamel.y);
   float fleck=detail.r*(horizontal?.23:.045);
   float variation=fract(dot(floor(tile),vec2(.3541,.7917)))-.5;
   if(overhead){
    lighting+=vec3(.62,.60,.54)*contact(ceiling.xz,vec2(.89,.18),.78);
    occlusion=.61+.39*smoothstep(0.,.31,wall);
    fleck*=.30;
   }else if(horizontal){
    // Floor contact at walls, feet, beneath the bunk, WC and hanging basin.
    occlusion*=.43+.57*smoothstep(0.,.39,wall);
    vec2 bed=p.xz-vec2(8.15,-2.69);
    occlusion*=1.-.73*contact(bed,vec2(.39,.91),.47);
    occlusion*=1.-.54*contact(abs(bed)-vec2(.398,.86),vec2(.05,.06),.068);
    occlusion*=1.-.75*contact(p.xz-vec2(6.04,-4.43),vec2(.14,.28),.38);
    occlusion*=1.-.37*contact(p.xz-vec2(6.95,-4.59),vec2(.19,.11),.38);
   }else{
    float corner=abs(N.x)>.5?p.z-(${back}):min(p.x-${inner},${outer}-p.x);
    occlusion*=.56+.44*smoothstep(0.,.46,min(y,corner));
    occlusion*=.63+.37*smoothstep(0.,.46,3.53-p.y);
    if(N.z>.5){
     occlusion*=1.-.48*contact(p.xy-vec2(6.95,1.576),vec2(.266,.41),.064);
     occlusion*=1.-.45*contact(p.xy-vec2(6.95,.653),vec2(.26,.34),.18);
     occlusion*=1.-.54*contact(p.xy-vec2(6.04,.45),vec2(.25,.46),.16);
     occlusion*=1.-.55*contact(p.xy-vec2(7.1,2.93),vec2(.66,.195),.085);
    }else if(N.x>.5){
     occlusion*=1.-.58*contact(p.zy-vec2(-.62,1.26),vec2(.11,.205),.055);
    }else if(N.x<-.5){
     occlusion*=1.-.57*contact(p.zy-vec2(-2.69,.32),vec2(.97,.17),.37);
     lighting+=vec3(.85,.64,.31)*contact(sconce.zy,vec2(.42,.10),.63);
    }
    if(y<.2)base=vec3(.055,.078,.099);
    else if(y>=1.2&&y<1.4)base=vec3(.028,.115,.22);
    else if(y>=1.4&&y<1.42)base=vec3(.082,.263,.37);
    sheen=vec3(.06)*pow(max(0.,dot(R,normalize(ceiling))),13.);
   }
   base=mix(vec3(.175,.191,.2),base*(1.+fleck+variation*.055),face);
  }else{
   occlusion=.42+.58*smoothstep(.0,.17,min(wall,y));
   if(kind>3.5){
    float gloss=kind>4.5?.92:.18;
    float fresnel=pow(1.-clamp(dot(N,V),0.,1.),4.);
    vec3 reflection=steelLight(p,R,gloss);
    float amount=mix(.78,.97,fresnel);
    base*=mix(lighting,reflection,amount)*(1.+detail.b*.14);
    return base*occlusion;
   }
   if(kind>1.5){
    base*=1.+detail.g*.53+detail.r*.18;
    sheen=base*.22*pow(max(0.,1.-abs(dot(N,V))),3.);
    vec2 pillow=p.xz-vec2(8.15,-3.432);
    if(p.y<.50)occlusion*=1.-.47*contact(pillow,vec2(.3,.17),.14);
   }
  }
  return (base*lighting+sheen)*occlusion;
 }
`;

function roomMaterial(){
 const material=new THREE.MeshBasicMaterial({map:finishMap(),vertexColors:true});
 material.defines={USE_UV1:1};
 material.customProgramCacheKey=()=>'sl-custody-1';
 material.onBeforeCompile=shader=>{
  shader.vertexShader=varyings+shader.vertexShader.replace('#include <begin_vertex>',`
   #include <begin_vertex>
   vRoomPos=position;
   vRoomNormal=normal;
   vRoomEye=(cameraPosition-modelMatrix[3].xyz)*mat3(modelMatrix)-position;
   vFinish=uv1;
  `);
  shader.fragmentShader=varyings+shader.fragmentShader
   .replace('#include <map_pars_fragment>','#include <map_pars_fragment>\n'+roomLighting)
   .replace('#include <map_fragment>','')
   .replace('#include <color_fragment>','#include <color_fragment>\n diffuseColor.rgb=finishRoom(diffuseColor.rgb,vMapUv);');
 };
 return material;
}
