import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { HOTEL_LAYOUT, hotelMaterials, softBox, box, rod, upholstered, seamLoop, buildHotelFeatureWall, addHotelLight } from './hotel_room.js';

// Shared visual and collision layout. Positions are metres in the virtual room.
const floorSlot=o=>({p:[o.p[0],o.p[1]-o.s[1]/2,o.p[2]],s:o.s});
export const DECOR={bed:floorSlot(HOTEL_LAYOUT.surface_bed),nightstand:floorSlot(HOTEL_LAYOUT.nightstand)};
const surface=(r,tint,repeat=[1,1])=>{
  const linen=r.textured.rough_linen;
  const normal=linen?.normalMap?.clone();if(normal){normal.repeat.set(...repeat);normal.needsUpdate=true;}
  return new THREE.MeshPhysicalMaterial({color:tint,normalMap:normal||null,normalScale:new THREE.Vector2(.18,.18),roughness:.97,sheen:.7,sheenColor:new THREE.Color(tint),sheenRoughness:.9,side:THREE.DoubleSide});
};
function rounded(g,s,p,m,rad=.04){const o=new THREE.Mesh(new RoundedBoxGeometry(...s,3,Math.min(rad,...s.map(x=>x*.45))),m);o.position.set(...p);o.castShadow=true;o.receiveShadow=true;g.add(o);return o;}
function cylinder(g,rt,rb,h,p,m){const o=new THREE.Mesh(new THREE.CylinderGeometry(rt,rb,h,24),m);o.position.set(...p);o.castShadow=true;o.receiveShadow=true;g.add(o);return o;}

// Soft pillow volume: smooth superellipse with an uneven compressed seam and loft.
export function pillowGeometry(w,d,h){
  const rings=24,segments=48,vertices=[],uv=[],idx=[];
  const signed=(x,e)=>Math.sign(x)*Math.pow(Math.abs(x),e);
  for(let j=0;j<=rings;j++){
    const latitude=-Math.PI/2+Math.PI*j/rings,c=Math.cos(latitude),s=Math.sin(latitude);
    for(let i=0;i<=segments;i++){
      const a=i/segments*Math.PI*2;
      const x=w*.5*signed(c,.65)*signed(Math.cos(a),.60),z=d*.5*signed(c,.65)*signed(Math.sin(a),.60);
      const y=h*.5*signed(s,.72)*(1+.07*Math.cos(a*4)*c*c)+.009*Math.sin(a*6)*c*c;
      vertices.push(x,y,z);uv.push(i/segments,j/rings);
      if(i<segments&&j<rings){const k=j*(segments+1)+i;idx.push(k,k+segments+1,k+1,k+1,k+segments+1,k+segments+2);}
    }
  }
  const mesh=new THREE.BufferGeometry();mesh.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));mesh.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));mesh.setIndex(idx);mesh.computeVertexNormals();return mesh;
}
// Continuous draped sheet over a mattress, not an intersecting stack of boxes.
export function quiltGeometry(w,d,top,low=false){
  const nx=low?36:64,nz=low?48:88,vertices=[],uv=[],idx=[];
  for(let j=0;j<=nz;j++)for(let i=0;i<=nx;i++){
    const u=i/nx,v=j/nz,x=(u-.5)*w,z=(v-.5)*d;
    const side=Math.pow(Math.max(0,(Math.abs(u-.5)-.39)/.11),1.25),end=Math.pow(Math.max(0,(v-.88)/.12),1.4);
    const wrinkles=.012*Math.sin(u*39+v*7)+.009*Math.sin(v*43+u*8)+.021*Math.sin(u*12+v*9);
    const seams=-.009*(Math.pow(Math.cos(u*6*Math.PI),24)+Math.pow(Math.cos(v*8*Math.PI),24));
    vertices.push(x,top-.20*Math.max(side,end)+wrinkles+seams,z);uv.push(u*w/.42,v*d/.42);
    if(i<nx&&j<nz){const k=j*(nx+1)+i;idx.push(k,k+nx+1,k+1,k+1,k+nx+1,k+nx+2);}
  }
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setIndex(idx);g.computeVertexNormals();return g;
}
function pillow(g,r,p,angle,tint,w=.62,d=.47){const m=new THREE.Mesh(pillowGeometry(w,d,.17),surface(r,tint,[2,2]));m.position.set(...p);m.rotation.y=angle;m.castShadow=true;m.receiveShadow=true;g.add(m);}
// The duvet and runner share the same draped surface; their meshes follow the
// mattress edges instead of floating above a rectangular block.
// True fabric overhang: once it passes the mattress edge the cloth turns
// downward, rather than cutting diagonally through the mattress.
export function hotelDrape(w,d,top,from=0,to=1,offset=0,low=false){
 const nx=low?56:84,nz=low?48:72,p=[],uv=[],idx=[];
 for(let j=0;j<=nz;j++)for(let i=0;i<=nx;i++){
  const u=i/nx,v=from+(to-from)*j/nz,a=Math.abs(u-.5)*2;
  const t=Math.max(0,(a-.86)/.14),f=Math.max(0,(.12-v)/.12),back=Math.max(0,(v-.97)/.03);
  const side=.26*Math.pow(t,1.6),foot=.25*Math.pow(f,1.6);
  const x=Math.sign(u-.5)*(a<=.86?a/.86*w*.447:w*.447+w*.053*Math.sin(t*Math.PI/2));
  const z=v<.12?-d*.442-d*.058*Math.sin(f*Math.PI/2):v>.97?d*.474+d*.026*Math.sin(back*Math.PI/2):(-.442+(v-.12)/.85*.916)*d;
  const edge=Math.max(t,f),fold=.004*Math.sin(u*35+v*14)+.006*Math.sin(v*23+u*10)+.011*edge*Math.sin(u*43+v*18);
  const loft=.021*Math.sin(Math.PI*u)*Math.sin(Math.PI*v);
  const y=top+loft-Math.max(side,foot,.07*back)+fold+offset;
  p.push(x,y,z);uv.push(u,v);
  if(i<nx&&j<nz){const k=j*(nx+1)+i;idx.push(k,k+nx+1,k+1,k+1,k+nx+1,k+nx+2);}
 }
 const geo=new THREE.BufferGeometry();geo.setAttribute('position',new THREE.Float32BufferAttribute(p,3));geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geo.setIndex(idx);geo.computeVertexNormals();return geo;
}
function drape(g,r,m,from,to,offset=0){
 const o=new THREE.Mesh(hotelDrape(1.56,2.14,.744,from,to,offset,r.quality==='1k'),m);o.position.z=-.035;o.castShadow=true;o.receiveShadow=true;g.add(o);
}
function hotelPillow(g,m,w,d,h,p,tilt=-1.04,angle=0){
 const pillow=new THREE.Group();pillow.position.set(...p);pillow.rotation.set(tilt,0,angle);g.add(pillow);
 const o=new THREE.Mesh(pillowGeometry(w,d,h),m);o.castShadow=true;o.receiveShadow=true;pillow.add(o);
 seamLoop(pillow,w*.955,d*.955,0,[0,0,0],m,.0028);
}
function bed(r,g){
 const m=hotelMaterials(r);
 // Twin upholstered divan bases, seam piping and full mattress volume.
 for(const x of [-.383,.383]){
   upholstered(g,[.759,.34,2.13],[x,.17,-.015],m.leather,x*8);
   softBox(g,[.750,.025,2.09],[x,.315,-.015],m.darkCloth,.009);
 }
 upholstered(g,[1.49,.32,2.08],[0,.49,-.02],m.cotton,5);
 seamLoop(g,1.455,2.045,.09,[0,.49,-.02],m.cotton,.004);
 softBox(g,[1.52,1.12,.11],[0,.64,1.06],m.leather,.055);
 for(const x of [-.49,0,.49])softBox(g,[.478,.46,.025],[x,.89,.991],m.black,.018);
 drape(g,r,m.white,0,1);
 drape(g,r,m.gold,.115,.46,.014);
 drape(g,r,m.darkCloth,.092,.115,.014);
 drape(g,r,m.darkCloth,.46,.487,.014);
 for(const x of [-.365,.365]){
   hotelPillow(g,m.white,.68,.46,.16,[x,.86,.70],-.94,x*.17);
   hotelPillow(g,m.cotton,.63,.45,.155,[x,.95,.84],-1.08,-x*.10);
   hotelPillow(g,m.gold,.385,.40,.13,[x,.885,.46],-.96,x*.16);
   // Rolled towels have independent rounded folds, not printed onto the duvet.
   const towel=new THREE.Group();towel.position.set(x,.775,-.38);g.add(towel);
   softBox(towel,[.39,.044,.25],[0,.022,0],m.cotton,.018);
   for(const z of [-.071,.022,.10])upholstered(towel,[.34,.068,.083],[0,.069,z],m.cotton,z*12);
   for(const dx of [-.143,.143])for(const z of [-.071,.022,.10])softBox(towel,[.018,.040,.045],[dx,.073,z],m.white,.01);
 }
}
function nightstand(r,g){
 const m=hotelMaterials(r);
 // Recessed gold niche, drawer, full-height charcoal cabinet.
 for(const x of [-.248,.248])softBox(g,[.052,.62,.5],[x,.31,0],m.black,.012);
 softBox(g,[.55,.045,.52],[0,.615,0],m.black,.014);
 box(g,[.45,.61,.045],[0,.31,.232],m.black);
 box(g,[.445,.035,.46],[0,.22,0],m.black);
 box(g,[.445,.035,.46],[0,.42,0],m.brass);
 softBox(g,[.44,.195,.033],[0,.12,-.234],m.edge,.009);
 box(g,[.10,.012,.023],[0,.19,-.258],m.brass);
 // Hotel telephone with tilted keypad and rounded handset.
 softBox(g,[.25,.055,.18],[-.043,.664,-.01],m.edge,.025,[-.12,0,0]);
 softBox(g,[.076,.047,.19],[-.13,.712,-.005],m.black,.022,[-.12,0,0]);
 for(let row=0;row<4;row++)for(let col=0;col<3;col++)softBox(g,[.022,.009,.023],[.006+col*.032,.70-row*.002,-.055+row*.027],m.whitePlastic,.004);
}
function lamp(r,g,baseY){
 const m=hotelMaterials(r),glow=new THREE.MeshStandardMaterial({color:0xffedcf,emissive:0xffc583,emissiveIntensity:1.4,roughness:.5});
 const b=[.165,baseY+.065,.145],top=[.165,baseY+.34,.145],end=[.10,baseY+.41,-.06];
 softBox(g,[.145,.02,.125],[b[0],baseY+.012,b[2]],m.brass,.009);
 rod(g,b,top,.012,m.brass);rod(g,top,end,.012,m.brass);
 softBox(g,[.18,.045,.115],end,m.black,.018);
 softBox(g,[.14,.008,.08],[end[0],end[1]-.025,end[2]],glow,.003);
 const light=new THREE.PointLight(0xffd6a0,4,2.5,2);light.position.set(end[0],end[1]-.07,end[2]);g.add(light);
 addHotelLight(r,light,4,glow,1.4,'surface_lamp');
}
function rug(r,g){
 const m=hotelMaterials(r).carpet.clone();m.color.set(0x9fa8ac);
 const {p,s}=HOTEL_LAYOUT.surface_rug;const o=rounded(g,s,p,m,.008);
 o.castShadow=false;r.impacts?.register('surface_rug',o,'fabric');
}
function shadow(r,g,p,w,d){const m=new THREE.Mesh(new THREE.PlaneGeometry(w,d),new THREE.MeshBasicMaterial({map:r.shadowTexture,transparent:true,opacity:.66,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1}));m.rotation.x=-Math.PI/2;m.position.set(p[0],.004,p[2]);m.userData.noImpact=true;m.userData.floorShadow=true;g.add(m);}

// Optional original furniture replaces, rather than overlays, the local fallback.
export function fitDecor(model,slot){
  model.updateMatrixWorld(true);let bounds=new THREE.Box3().setFromObject(model),size=bounds.getSize(new THREE.Vector3());
  if(![size.x,size.y,size.z].every(n=>Number.isFinite(n)&&n>.001))throw Error('Ungültige Möbelabmessungen');
  if((size.x>size.z)!==(slot.s[0]>slot.s[2])&&Math.abs(slot.s[0]-slot.s[2])>.15){model.rotation.y+=Math.PI/2;model.updateMatrixWorld(true);bounds=new THREE.Box3().setFromObject(model);size=bounds.getSize(new THREE.Vector3());}
  const scale=Math.min(slot.s[0]/size.x,slot.s[1]/size.y,slot.s[2]/size.z),center=bounds.getCenter(new THREE.Vector3());
  const root=new THREE.Group();root.add(model);root.scale.setScalar(scale);root.position.set(-center.x*scale,-bounds.min.y*scale,-center.z*scale);
  model.traverse(o=>{if(o.isMesh){o.castShadow=true;o.receiveShadow=true;}});return {root,height:size.y*scale};
}
// Tevy originals face +Z. Apply their fixed slot rotation and retain
// uniform metric scaling. Floor-centered root matches movable physics.
export function fitOriginalHotelFurniture(model,id){
 const slot=HOTEL_LAYOUT[id];
 if(!slot?.asset||!Number.isFinite(slot.assetYaw))throw Error('Unknown original hotel furniture: '+id);
 const oriented=new THREE.Group();oriented.add(model);oriented.rotation.y=slot.assetYaw;
 const fitted=fitDecor(oriented,slot);
 const root=new THREE.Group();root.name='Original hotel / '+id;root.add(fitted.root);
 root.updateMatrixWorld(true);return root;
}
// Locate the picture mesh in the metric-fitted original, independent of room pose.
export function findHotelTVScreen(root,diagnostics=null){
 if(!root)return null;
 root.updateWorldMatrix(true,true);
 const inverse=root.matrixWorld.clone().invert(),candidates=[];
 const v=[new THREE.Vector3(),new THREE.Vector3(),new THREE.Vector3()],edge1=new THREE.Vector3(),edge2=new THREE.Vector3(),normal=new THREE.Vector3();
 root.traverse(o=>{
  if(!o.isMesh||!o.geometry?.attributes?.position)return;
  const g=o.geometry,positions=g.attributes.position,index=g.index;
  const matrix=inverse.clone().multiply(o.matrixWorld);
  const materials=Array.isArray(o.material)?o.material:[o.material];
  const groups=g.groups.length?g.groups:[{start:0,count:index?index.count:positions.count,materialIndex:0}];
  for(const group of groups){
   const mat=materials[group.materialIndex||0],names=(o.name+' '+(mat?.name||'')+' '+(o.parent?.name||'')).toLowerCase();
   const named=/screen|picture|display/.test(names),faces=new Map();
   for(let i=group.start;i+2<Math.min(group.start+group.count,index?index.count:positions.count);i+=3){
    for(let j=0;j<3;j++)v[j].fromBufferAttribute(positions,index?index.getX(i+j):i+j).applyMatrix4(matrix);
    edge1.subVectors(v[1],v[0]);edge2.subVectors(v[2],v[0]);normal.crossVectors(edge1,edge2);
    const area=normal.length()/2;if(area<1e-8||Math.abs(normal.z)/(2*area)<.97)continue;
    // Tevy front faces +Z; room fitting rotates the TV by pi.
    if(normal.z>=0)continue;
    const z=(v[0].z+v[1].z+v[2].z)/3;
    if(Math.max(...v.map(q=>Math.abs(q.z-z)))>.004)continue;
    const key=Math.round(z*500);let f=faces.get(key);
    if(!f){f={minX:Infinity,maxX:-Infinity,minY:Infinity,maxY:-Infinity,z,area:0};faces.set(key,f);}
    for(const q of v){f.minX=Math.min(f.minX,q.x);f.maxX=Math.max(f.maxX,q.x);f.minY=Math.min(f.minY,q.y);f.maxY=Math.max(f.maxY,q.y);}
    f.area+=area;
   }
   for(const f of faces.values()){
    const w=f.maxX-f.minX,h=f.maxY-f.minY,cy=(f.minY+f.maxY)/2;
    if(w<.3||h<.15)continue;
    diagnostics?.push({mesh:o.name,material:mat?.name,w,h,cy,z:f.z,coverage:f.area/(w*h)});
    if(w<.45||w>1.61||h<.22||h>1.0||cy<.50||w/h<1.35||w/h>2.4||f.area/(w*h)<.60)continue;
    const dark=(mat?.color?.getHex()??0xffffff)<0x555555;
    // Named picture surfaces outrank cabinet panels; higher and more
    // screen-shaped faces outrank unrelated horizontal cabinet doors.
    const score=(named?10:0)+(dark?1:0)+cy*3-Math.abs(w/h-16/9)*3;
    candidates.push({screen:[(f.minX+f.maxX)/2,cy,f.z-.001,w*.98,h*.98,Math.PI],score});
   }
  }
 });
 candidates.sort((a,b)=>b.score-a.score);return candidates[0]?.screen||null;
}
export async function buildRoomDecor(r,_manifest,_path,_loader){
 const g=new THREE.Group();g.name='Hotel bedroom';r.staticGroup.add(g);rug(r,g);
 for(const [id,slot] of Object.entries(DECOR)){
  const group=new THREE.Group();group.name=id;group.position.set(...slot.p);g.add(group);
  if(id==='bed')bed(r,group);else nightstand(r,group);
  r.realismStatus[id]='hotel';
  r.impacts?.register('surface_'+id,group,id==='bed'?'fabric':'wood');
  if(id==='nightstand'){
   const lightGroup=new THREE.Group();group.add(lightGroup);lamp(r,lightGroup,.64);
   r.impacts?.register('surface_lamp',lightGroup,'wall');
  }
  shadow(r,group,[0,0,0],slot.s[0]*1.35,slot.s[2]*1.30);
 }
 buildHotelFeatureWall(r);
}
