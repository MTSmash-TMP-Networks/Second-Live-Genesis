import {CurvedImpacts,meshSources} from './curved_impact.js';
import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {streetMaterial,roadPaint,snowSurface,GroundLightBatch} from './street_finish.js';
import {foliageCardTexture,foliageCluster,RoadGrade} from './free_nature.js';
import {streetModel,batchStreetLamps,setStreetLampNight,setStreetLampInstance} from './street_models.js';
import {terrainHeight,terrainWater} from './free_terrain.js';
import {quantizeFoliage,treeImpostorMaterial,createTreeImpostor,disposeTreeImpostor} from './tree_impostors.js';

function seeded(seed){let s=seed>>>0;return ()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return s/4294967296;};}
function hash(s){let n=2166136261;for(const c of s)n=Math.imul(n^c.charCodeAt(0),16777619);return n>>>0;}
function surfaceTexture(kind){
 const n=256,data=new Uint8Array(n*n*4),r=seeded(hash(kind)),base={walk:[153,149,141],path:[112,92,58],bark:[91,68,48]}[kind];
 const grain=new Float32Array(n*n);for(let i=0;i<grain.length;i++)grain[i]=r();
 const wrap=(x,y)=>grain[((y+n)%n)*n+(x+n)%n];
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  let g=(wrap(x,y)-.5)*(kind==='street'?37:29),v=0;
  if(kind==='walk'){
   const row=Math.floor(y/64),u=(x+(row%2)*64)%128,w=y%64,seam=Math.min(u,128-u,w,64-w);
   v=seam<2?-38:seam<4?10:8*Math.sin(row*2.4+Math.floor((x+(row%2)*64)/128)*4.3);
  }
  if(kind==='path')v=10*Math.sin(x*.074+y*.048)+5*Math.cos(y*.23)-(wrap(x,y)<.05?21:0);
  if(kind==='bark'){
   const a=x/n*2*Math.PI;
   v=18*Math.sin(a*11+Math.sin(y/n*2*Math.PI)*.4)+10*Math.cos(a*23+Math.cos(y/n*4*Math.PI)*.5)-12*Math.pow(Math.max(0,Math.cos(a*17)),9);
   g*=.65;
  }
  const i=(y*n+x)*4;for(let c=0;c<3;c++)data[i+c]=Math.max(0,Math.min(255,base[c]+g+v));data[i+3]=255;
 }
 const tex=new THREE.DataTexture(data,n,n,THREE.RGBAFormat);tex.colorSpace=THREE.SRGBColorSpace;tex.wrapS=tex.wrapT=THREE.RepeatWrapping;tex.magFilter=THREE.LinearFilter;tex.minFilter=THREE.LinearMipmapLinearFilter;tex.generateMipmaps=true;tex.anisotropy=4;tex.needsUpdate=true;return tex;
}
export function villageRoadMaterials(){
 const street=streetMaterial();street.vertexColors=true;
 const paving=surfaceTexture('walk');
 return {street,walk:new THREE.MeshStandardMaterial({map:paving,bumpMap:paving,bumpScale:.012,roughness:.91}),
  path:new THREE.MeshStandardMaterial({map:surfaceTexture('path'),roughness:1})};
}
export class VillageRoads{
 constructor(root,box,{stableLighting=false,originalOnly=false}={}){
  this.originalOnly=typeof window!=='undefined'||originalOnly;
  this.root=root;this.box=box;this.materials=villageRoadMaterials();
  this.curb=new THREE.MeshStandardMaterial({color:0xaaa498,roughness:.91});
  this.edge=new THREE.MeshStandardMaterial({color:0x655a42,roughness:1});
  this.paint=roadPaint();
  this.snowCover={value:0};
  snowSurface(this.materials.street,this.snowCover,'street');
  for(const mat of [this.curb,this.edge,this.paint,this.materials.walk,this.materials.path])snowSurface(mat,this.snowCover);
  this.metal=new THREE.MeshStandardMaterial({color:0x414747,roughness:.82,metalness:.24});
  this.wood=new THREE.MeshStandardMaterial({color:0x80624a,roughness:.91});
  this.lamp=new THREE.MeshStandardMaterial({color:0xf7e4ae,emissive:0xffdfac,emissiveIntensity:.12,roughness:.4});
  this.lights=[];this.night=0;this.lampImpacts=new CurvedImpacts();this.lampPoints={};this.lampDamage={};this.lampSites=[];this.lampBatches=[];this.lampTemplate=null;this.lampModelStatus='fallback';this.lampModelError='';this.lampLoading=false;this.lampRetryAt=0;this.lastLampPlayer=null;this.lastMaxLights=8;this.damage={};this.damageKey='';
  this.lampFallbackRoot=new THREE.Group();this.lampModelRoot=new THREE.Group();this.root.add(this.lampFallbackRoot,this.lampModelRoot);
  // In Free World use a small fixed number of real lights. Source lamps remain
  // as position markers; changing intensity/position does not recompile shaders.
  this.lightPool=stableLighting?Array.from({length:8},()=>new THREE.PointLight(0xffe5bd,0,17,2)):[];
  for(const light of this.lightPool)this.root.add(light);
  this.extraLamps=[];this.extraLampKey='[]';this.lastRoads=[];this.glowColour=new THREE.Color(0xffdfac);
  this.cap=new THREE.CylinderGeometry(.5,.5,1,20);this.dynamic=[];this.grades=[];this.key='';
 }
 clear(){
  this.lampImpacts.clear();this.glows?.dispose();this.glows=null;this.lampRankAt=-Infinity;this.grades.length=0;
  this.root.traverse(m=>{if(m.isInstancedMesh)m.dispose();});for(const g of this.dynamic)g.dispose();this.dynamic=[];
  for(const light of this.lights)light.dispose?.();this.lights=[];this.lampSites=[];this.lampBatches=[];
  this.lampFallbackRoot.clear();this.lampModelRoot.clear();this.root.clear();
  this.root.add(this.lampFallbackRoot,this.lampModelRoot);this.lampFallbackRoot.visible=true;
  for(const light of this.lightPool){light.intensity=0;light.userData.source=null;this.root.add(light);}
 }
 installLamps(){
  if(!this.lampTemplate||!this.lampSites.length)return;
  for(const m of this.lampModelRoot.children)if(m.isInstancedMesh)m.dispose();
  this.lampModelRoot.clear();
  // One-time preparation when model/roads load. The broken variant already
  // exists before a vehicle strikes its first lamp.
  const positions=batchStreetLamps(this.lampTemplate,this.lampSites,this.lampModelRoot,false,site=>this.damage[site.id]!==0);
  positions.forEach((p,i)=>this.lights[i]?.position.copy(p));
  batchStreetLamps(this.lampTemplate,this.lampSites,this.lampModelRoot,true,site=>this.damage[site.id]===0);
  this.lampBatches=this.lampModelRoot.children.filter(o=>o.isInstancedMesh);
  const anyBroken=this.lampSites.some(site=>this.damage[site.id]===0);
  for(const mesh of this.lampBatches)if(mesh.userData.streetLampFallen)mesh.visible=anyBroken;
  this.lampFallbackRoot.visible=false;this.lampModelStatus='ready';this.rebuildGlows();this.applyLampImpacts();
 }
 applyLampImpacts(){
  for(const site of this.lampSites){
   const hp=this.lampDamage[site.id]??100,record=this.lampPoints[site.id];
   if(!record||!hp){this.lampImpacts.delete(site.id);continue;}
   const sources=this.lampTemplate?this.lampBatches.filter(m=>!m.userData.streetLampFallen)
    .map(mesh=>({mesh,instance:site.index,allow:true})):meshSources(site.fallback);
   this.lampImpacts.set(site.id,this.lampModelRoot,sources,record,hp,.09,.38);
  }
 }
 setDamage(rows,fractures={}){
  this.lampDamage=rows||{};this.lampPoints=fractures;
  const next=Object.fromEntries(Object.entries(rows||{}).filter(([id,hp])=>id.startsWith('lamp:')&&hp===0));
  const key=Object.keys(next).sort().join('|');if(key===this.damageKey){this.applyLampImpacts();return;}
  const previous=this.damage;this.damage=next;this.damageKey=key;this.lampRankAt=-Infinity;
  const changed=[];
  for(const site of this.lampSites){
   const broken=this.damage[site.id]===0;
   if((previous[site.id]===0)!==broken){
    changed.push(site);
    if(site.fallback)site.fallback.rotation.z=broken?Math.PI*.48:0;
    if(site.bulb)site.bulb.material=broken?this.metal:this.lamp;
   }
  }
  // Update only the two instance positions for the affected lamp. Formerly
  // every collision destroyed and recreated every original streetlight mesh.
  if(changed.length&&this.lampBatches.length)for(const mesh of this.lampBatches){
   const fallen=!!mesh.userData.streetLampFallen;
   for(const site of changed)setStreetLampInstance(mesh,site,site.index,(this.damage[site.id]===0)===fallen);
  }
  const anyBroken=this.lampSites.some(site=>this.damage[site.id]===0);
  for(const mesh of this.lampBatches)if(mesh.userData.streetLampFallen)mesh.visible=anyBroken;
  this.rebuildGlows();this.setNight(this.night,this.lastLampPlayer,this.lastMaxLights);
  this.applyLampImpacts();
 }
 setStreetObjects(rows){
  if(!Array.isArray(rows))return;
  const extra=rows.filter(r=>r.asset==='street-lamp'&&(r.id.startsWith('lamp:road:')||r.id.startsWith('lamp:park:'))&&r.position?.length===3&&r.position.every(Number.isFinite)&&Number.isFinite(r.yaw)).map(({id,position,yaw})=>({id,position,yaw}));
  const key=JSON.stringify(extra);if(key===this.extraLampKey)return;
  this.extraLampKey=key;this.extraLamps=extra;this.set(this.lastRoads);
 }
 rebuildGlows(){
  if(!this.lampSites.length)return;
  if(!this.glows)this.glows=new GroundLightBatch(this.root,this.lampSites.length);
  this.glows.begin();
  for(const [i,site] of this.lampSites.entries()){
   if(this.damage[site.id]===0)continue;
   const p=this.lights[i].position;
   this.glows.add(p.x,p.z,site.yaw,5.8,6.8,this.glowColour,.43,(x,z)=>{
    const h=terrainHeight(this.terrain,x,z);return terrainWater(this.terrain,x,z)>h+.025?NaN:h+.14;
   });
  }
  this.glows.end();
 }
 ensureLampModel(){
  if(typeof window==='undefined'||!this.lampSites.length||this.lampTemplate||this.lampLoading||performance.now()<this.lampRetryAt)return;
  this.lampLoading=true;this.lampModelStatus='loading';
  streetModel('street-lamp').then(t=>{this.lampTemplate=t;this.lampModelError='';this.installLamps();this.setNight(this.night,this.lastLampPlayer,this.lastMaxLights);})
   .catch(e=>{this.lampModelStatus='fallback';this.lampModelError=String(e.message||e).slice(0,160);this.lampRetryAt=performance.now()+30000;})
   .finally(()=>{this.lampLoading=false;});
 }
 setNight(night,player=null,maxLights=8){
  if(player){this.lastLampPlayer??={};this.lastLampPlayer.x=player.x;this.lastLampPlayer.z=player.z;}
  else this.lastLampPlayer=null;
  this.lastMaxLights=maxLights;
  this.night=Number.isFinite(night)?Math.max(0,Math.min(1,night)):0;
  const t=Math.max(0,Math.min(1,(this.night-.10)/.75)),level=t*t*(3-2*t);
  this.lamp.emissiveIntensity=.12+2.4*level;
  this.glows?.setLevel(level);
  if(this.lampTemplate)setStreetLampNight(this.lampTemplate,level);else this.ensureLampModel();
  const intact=()=>this.lights.filter((_,i)=>this.damage[this.lampSites[i]?.id]!==0);
  const distance=light=>player?Math.hypot(light.position.x-player.x,light.position.z-player.z):0;
  if(this.lightPool.length){
   // Stable assignments avoid swapping two nearby lights every frame. Glow
   // footprints remain even when a real light loses its budgeted slot.
   const now=performance.now();
   if(now-(this.lampRankAt??-Infinity)>=250||!this.lampRankPlayer||!player||Math.hypot(player.x-this.lampRankPlayer.x,player.z-this.lampRankPlayer.z)>5){
   this.lampRankAt=now;this.lampRankPlayer=player?{x:player.x,z:player.z}:null;
   const active=new Set(this.lightPool.map(l=>l.userData.source));
   const ranked=intact().map(light=>({light,d:distance(light)-(active.has(light)?5:0)})).sort((a,b)=>a.d-b.d);
   const chosen=new Set(ranked.slice(0,Math.min(maxLights,this.lightPool.length)).map(r=>r.light));
   for(const slot of this.lightPool)if(!chosen.has(slot.userData.source))slot.userData.source=null;
   for(const source of chosen)if(!this.lightPool.some(l=>l.userData.source===source)){
    const slot=this.lightPool.find(l=>!l.userData.source);if(slot)slot.userData.source=source;
   }
   }
   for(const slot of this.lightPool){
    const source=slot.userData.source;
    if(source)slot.position.copy(source.position);
    slot.intensity=source?105*level*THREE.MathUtils.smoothstep(85-distance(source),0,30):0;
   }
   return;
  }
  const ranked=intact().sort((a,b)=>distance(a)-distance(b));
  const near=new Set(ranked.slice(0,maxLights));
  for(const light of this.lights){const visible=level>.005&&near.has(light);light.intensity=visible?105*level:0;light.visible=visible;}
 }
 surface(r,y){
  const road=r.kind==='street';
  // Quarter-metre subdivisions of the village street share the diagonal
  // and grid lines of the 2 m collision triangles.
  const g=new THREE.PlaneGeometry(r.w,r.d,road?Math.ceil(r.w*4):1,road?Math.ceil(r.d*4):1);g.rotateX(-Math.PI/2);
  const uv=g.attributes.uv,position=g.attributes.position,meters=road?6:r.kind==='walk'?2:3.5;
  const colors=road?new Float32Array(uv.count*3):null;
  for(let i=0;i<uv.count;i++){
   const x=position.getX(i),z=position.getZ(i)+r.z;
   uv.setXY(i,(x+r.x)/meters,-z/meters);
   if(road){
    // Bake tyre wear and gutter occlusion into vertices once. No decals
    // or draw calls accumulate along busy traffic lanes.
    const inset=r.w/2-Math.abs(x),track=Math.abs(Math.abs(x)-r.w/4)-.78;
    const wear=Math.exp(-track*track*16)*(.12+.035*Math.sin(z*.7+x));
    const shade=1-wear-.53*Math.exp(-inset*5);
    colors.fill(shade,3*i,3*i+3);
   }
  }
  if(colors)g.setAttribute('color',new THREE.BufferAttribute(colors,3));
  if(road){g.translate(r.x,y,r.z);return this.gradedMesh(g,this.materials.street);}
  this.dynamic.push(g);
  const m=new THREE.Mesh(g,this.materials[r.kind]);m.position.set(r.x,y,r.z);m.receiveShadow=true;this.root.add(m);return m;
 }
 gradedMesh(g,material){
  this.dynamic.push(g);this.grades.push(new RoadGrade(g));
  g.computeBoundingSphere();g.boundingSphere.radius+=1;
  const mesh=new THREE.Mesh(g,material);mesh.receiveShadow=true;mesh.userData.noImpact=material!==this.materials.street;
  this.root.add(mesh);return mesh;
 }
 setTerrain(doc){
  this.terrain=doc;
  for(const grade of this.grades)grade.update(doc);
  this.rebuildGlows();
 }
 cylinder(x,y,z,r,h,mat){
  const o=new THREE.Mesh(this.cap,mat);o.scale.set(2*r,h,2*r);o.position.set(x,y,z);o.castShadow=true;o.receiveShadow=true;this.root.add(o);return o;
 }
 set(roads){
  this.lastRoads=roads;const key=JSON.stringify(roads)+this.extraLampKey;if(key===this.key)return;this.key=key;this.clear();
  const box=(p,s,m,shadow=false)=>{const o=this.box(this.root,p,s,m);o.castShadow=shadow;return o;};
  // A single rigid box would bridge a crater. Merge flexible strips into
  // one mesh per material, keeping the paint and drain covers on the road.
  const lines=[],covers=[],slots=[];
  const strip=(list,x,y,z,w,d)=>{
   const g=new THREE.PlaneGeometry(w,d,Math.ceil(w*8),Math.ceil(d*8));
   g.rotateX(-Math.PI/2);g.translate(x,y,z);list.push(g);
  };
  for(const r of roads){
   if(r.kind==='crosswalk')continue;
   // Higher sidewalk surface never overwrites the road; all intersections are planned server-side.
   const level=r.kind==='walk'?.075:r.kind==='street'?.014:.009;
   if(r.kind==='walk')box([r.x,.035,r.z],[r.w,.07,r.d],this.curb);
   if(r.kind==='path'){
    box([r.x,.004,r.z],[r.w+.32,.008,r.d+.30],this.edge);
    const border=.18;
    for(const side of [-1,1])box([r.x+side*(r.w/2+border*.5),.012,r.z],[border,.018,r.d],this.edge);
   }
   this.surface(r,level);
   if(r.kind==='street'){
    const start=r.z-r.d/2,end=r.z+r.d/2;
    for(const side of [-1,1]){
     const edgeX=r.x+side*(r.w/2+.07);
     box([edgeX,.053,r.z],[.14,.106,r.d],this.curb);
     // Fine joints in individual curb stones.
     for(let z=start+.5;z<end;z+=1.0)box([edgeX,.108,z],[.142,.003,.025],this.edge);
     strip(lines,r.x+side*(r.w/2-.22),.019,r.z,.075,r.d-.5);
    }
    for(let z=start+3;z<end-2;z+=6){
     if(roads.some(c=>c.kind==='crosswalk'&&Math.abs(c.z-z)<c.d/2+1.3))continue;
     strip(lines,r.x,.022,z,.10,2.35);
    }
    for(const z of [start+8,end-7]){
     const disk=new THREE.CircleGeometry(.35,20);
     disk.rotateX(-Math.PI/2);disk.translate(r.x+1.9,.032,z);covers.push(disk);
     for(let j=-2;j<=2;j++)strip(slots,r.x+1.9,.0365,z+j*.09,.38,.022);
    }
    // Staggered lamps on both sidewalks: real local lighting, not only glowing meshes.
    // No extra shadow maps, so the eight lights stay relatively inexpensive.
    for(const side of [-1,1]){
     const offset=side<0?5:11;
     for(let z=start+offset;z<end-1;z+=14){
      const x=r.x+side*(r.w/2+2.10),armX=x-side*.40;
      const index=this.lampSites.length,site={id:'lamp:'+index,index,position:[x,0,z],yaw:-side*Math.PI/2};
      this.lampSites.push(site);
      if(!this.originalOnly){
       const g=new THREE.Group();g.position.set(x,0,z);this.lampFallbackRoot.add(g);site.fallback=g;
       const part=o=>{o.position.x-=x;o.position.z-=z;g.add(o);return o;};
       part(this.cylinder(x,.12,z,.19,.24,this.metal));
       part(this.cylinder(x,1.75,z,.065,3.45,this.metal));
       part(box([(x+armX)/2,3.41,z],[.65,.08,.10],this.metal,true));
       part(box([armX,3.40,z],[.49,.10,.37],this.metal,true));
       site.bulb=part(box([armX,3.32,z],[.34,.15,.26],this.lamp));
       if(this.damage[site.id]===0){g.rotation.z=Math.PI*.48;site.bulb.material=this.metal;}
      }
      const light=new THREE.PointLight(0xffe5bd,0,17,2);
      light.name='Village streetlight';light.position.set(armX,3.20,z);light.castShadow=false;light.visible=false;
      this.root.add(light);this.lights.push(light);
     }
    }
   }
  }
  for(const extra of this.extraLamps){
   const site={...extra,index:this.lampSites.length};this.lampSites.push(site);
   const [x,y,z]=site.position,armX=x+Math.sin(site.yaw)*.4,armZ=z+Math.cos(site.yaw)*.4;
   if(!this.originalOnly){
    const g=new THREE.Group();g.position.set(x,y,z);g.rotation.y=site.yaw;this.lampFallbackRoot.add(g);site.fallback=g;
    this.box(g,[0,1.8,0],[.13,3.6,.13],this.metal);
    this.box(g,[0,3.58,.2],[.13,.09,.55],this.metal);
    site.bulb=this.box(g,[0,3.51,.4],[.34,.12,.27],this.lamp);
   }
   const light=new THREE.PointLight(0xffe5bd,0,17,2);light.position.set(armX,y+3.4,armZ);light.visible=false;light.castShadow=false;this.root.add(light);this.lights.push(light);
  }
  for(const r of roads.filter(r=>r.kind==='crosswalk')){
   for(let x=r.x-r.w/2+.38;x<r.x+r.w/2-.12;x+=.58)
    strip(lines,x,.0265,r.z,.32,r.d-.25);
  }
  for(const [parts,material] of [[lines,this.paint],[covers,this.metal],[slots,this.edge]]){
   if(!parts.length)continue;
   this.gradedMesh(mergeGeometries(parts),material);
   for(const part of parts)part.dispose();
  }
  if(this.terrain)this.setTerrain(this.terrain);
  // Repeated curb joints and lamp components share geometry/material.
  // Batch them once instead of issuing hundreds of individual draw calls.
  for(const parent of [this.root,this.lampFallbackRoot]){
  const groups=new Map();
  for(const o of parent.children){
   if(!o.isMesh||o.isInstancedMesh||Array.isArray(o.material))continue;
   const key=[o.geometry.uuid,o.material.uuid,o.castShadow,o.receiveShadow].join(':');
   if(!groups.has(key))groups.set(key,[]);groups.get(key).push(o);
  }
  for(const rows of groups.values()){
   if(rows.length<4)continue;
   const first=rows[0],mesh=new THREE.InstancedMesh(first.geometry,first.material,rows.length);
   mesh.castShadow=first.castShadow;mesh.receiveShadow=first.receiveShadow;mesh.userData.noImpact=true;
   for(let j=0;j<rows.length;j++){const row=rows[j];row.updateMatrix();mesh.setMatrixAt(j,row.matrix);row.removeFromParent();}
   mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();parent.add(mesh);
  }
  }
  this.installLamps();this.rebuildGlows();this.setNight(this.night);this.applyLampImpacts();
 }
}
function variedGeometry(g,amount){
 const p=g.attributes.position,colors=new Float32Array(p.count*3);
 for(let i=0;i<p.count;i++){
  const x=p.getX(i),y=p.getY(i),z=p.getZ(i),n=Math.sin(x*12.7+y*6.4+z*15.1)*Math.cos(x*7.8-z*9.1);
  const scale=1+n*amount;
  p.setXYZ(i,x*scale,y*scale,z*scale);
  const v=Math.max(.55,Math.min(1.1,.83+.15*y+.11*n));
  colors.set([v*.94,v,v*.88],i*3);
 }
 p.needsUpdate=true;g.setAttribute('color',new THREE.BufferAttribute(colors,3));g.computeVertexNormals();return g;
}
function pineSkirt(){
 // Irregular branch tips at multiple radii, not a stack of perfect cones.
 const segments=24,rings=[[0.03,.5],[.46,.28],[.82,-.01],[1,-.34],[.62,-.43],[.07,-.46]],p=[],idx=[],colors=[];
 for(let j=0;j<rings.length;j++)for(let i=0;i<segments;i++){
  const a=i*2*Math.PI/segments,[rad,y]=rings[j],irregular=1+.13*Math.sin(i*2.7)+.075*Math.cos(i*1.8+j*.7);
  p.push(Math.cos(a)*rad*irregular,y+rad*(.075*Math.sin(i*2.1)+.038*Math.cos(i*4.3)),Math.sin(a)*rad*irregular);
  const v=.70+.11*j/(rings.length-1)+.13*Math.sin(i*1.7+j*.6);colors.push(v*.88,v,v*.91);
 }
 for(let j=0;j<rings.length-1;j++)for(let i=0;i<segments;i++){const a=j*segments+i,b=j*segments+(i+1)%segments,c=a+segments,d=b+segments;idx.push(a,c,b,b,c,d);}
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(p,3));g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));g.setIndex(idx);g.computeVertexNormals();return g;
}
export function villageTreeParts(row){
 const [b,s]=row.bounds,x=b[0]+s[0]/2,z=b[2]+s[2]/2,h=row.height,rad=s[0]/2,r=seeded(hash(row.id)),parts=[];
 const add=(type,p,size,angle=0,tint=1,axis=null)=>parts.push({type,p:[p[0],p[1]+b[1],p[2]],s:size,a:angle,tint,axis});
 if(row.hp<=0){
  if(!row.clearStump)add('stump',[x,.21,z],[rad,.42,rad]);
  return parts;
 }
 const tint=.77+.22*r(),leafTint=tint*(.76+.24*row.hp/100),lean=(r()-.5)*.38;
 add('trunk',[x,h*.355,z],[rad,h*.71,rad],r()*6.28,.86+.14*r());
 for(let j=0;j<4;j++){
  const a=j*Math.PI/2+r()*.45,len=rad*(1.2+r()*.55),dx=Math.cos(a)*len,dz=Math.sin(a)*len;
  add('branch',[x+dx*.46,.15,z+dz*.46],[rad*.27,Math.hypot(dx,dz,.3),rad*.27],0,.85,[dx,-.3,dz]);
 }
 if(row.variant===1){
  for(let i=0;i<7;i++){
   const f=i/7,y=h*(.38+f*.57),radius=h*(.245*(1-f)+.032);
   add('pine',[x+lean*f,y,z],[radius,h*(.20-f*.065),radius],r()*6.28,leafTint*(.85+r()*.19));
  }
 }else{
  const spread=h*(row.variant===0?.235:.26),base=h*.48;
  for(let j=0;j<7;j++){
   const a=j*2.399963+r()*.36,dx=Math.cos(a)*spread*(.58+r()*.36),dz=Math.sin(a)*spread*(.58+r()*.36),dy=h*(.16+r()*.11);
   const cy=base+(j%3)*h*.035;
   add('branch',[x+dx*.47,cy+dy*.46,z+dz*.47],[rad*(.20+r()*.12),Math.hypot(dx,dy,dz),rad*.24],0,tint,[dx,dy,dz]);
   const radius=spread*(.54+r()*.25);
   add(row.variant===0?'leafA':'leafB',[x+dx,cy+dy,z+dz],[radius,radius*(.70+r()*.35),radius*(.78+r()*.29)],a,leafTint*(.86+r()*.22));
   add(row.variant===0?'leafA':'leafB',[x+dx*.63,cy+dy+h*.09,z+dz*.66],[radius*.88,radius*.92,radius*.92],a+.7,leafTint*(.94+r()*.13));
  }
  add(row.variant===0?'leafA':'leafB',[x+lean,h*.88,z],[spread*.87,h*.13,spread*.84],r()*6.28,leafTint*1.08);
 }
 return parts;
}
// A distant canopy keeps the same original vertex attributes, positions,
// texture, snow shader and instance transforms. Draw only alternate leaf
// cards, rather than adding a second scene or another set of textures.
export function distantFoliageGeometry(source){
 const geo=new THREE.BufferGeometry(),indices=source.index.array,selected=[];
 for(const [name,attribute] of Object.entries(source.attributes))geo.setAttribute(name,attribute);
 for(let i=0;i<indices.length;i+=6)if((i/6)%2===0)for(let j=i;j<Math.min(i+6,indices.length);j++)selected.push(indices[j]);
 geo.setIndex(selected);geo.boundingSphere=source.boundingSphere.clone();
 return geo;
}
export class VillageForest{
 constructor(root){
  this.root=root;this.key='';this.rangeAt=-Infinity;this.rangeProfile=null;this.rows=new Map();this.tiles=new Map();this.falls=new Map();
  const trunk=new THREE.CylinderGeometry(.44,1,1,12,4),branch=new THREE.CylinderGeometry(.16,1,1,7,1);
  this.geometry={trunk,branch,leafA:quantizeFoliage(foliageCluster(false,0)),leafB:quantizeFoliage(foliageCluster(false,1)),pine:quantizeFoliage(foliageCluster(true)),stump:new THREE.CylinderGeometry(.83,1,1,12)};
  this.distantGeometry=Object.fromEntries(['leafA','leafB','pine'].map(type=>[type,distantFoliageGeometry(this.geometry[type])]));
  const bark=new THREE.MeshStandardMaterial({map:surfaceTexture('bark'),roughness:1});
  const leaves=foliageCardTexture(false),needles=foliageCardTexture(true);
  const foliage=(map,color)=>new THREE.MeshStandardMaterial({map,color,vertexColors:true,alphaTest:.36,roughness:.95,side:THREE.DoubleSide});
  this.material={trunk:bark,branch:bark,leafA:foliage(leaves,0xffffff),leafB:foliage(leaves,0xe4edce),pine:foliage(needles,0xdbe6d4),stump:[bark,new THREE.MeshStandardMaterial({color:0xbda178,roughness:1}),bark]};
  this.snowCover={value:0};
  this.impostorMaterial=treeImpostorMaterial(this.snowCover);
  for(const key of ['leafA','leafB','pine'])snowSurface(this.material[key],this.snowCover,'leaf');
 }
 setNatureTextures({bark,barkNormal,leaf,pine}){
  if(bark){this.material.trunk.map?.dispose();this.material.trunk.map=bark;this.material.trunk.needsUpdate=true;}
  if(barkNormal){this.material.trunk.normalMap=barkNormal;this.material.trunk.normalScale.set(.7,.7);this.material.trunk.needsUpdate=true;}
  if(leaf){this.material.leafA.map?.dispose();for(const key of ['leafA','leafB']){this.material[key].map=leaf;this.material[key].needsUpdate=true;}}
  if(pine){this.material.pine.map?.dispose();this.material.pine.map=pine;this.material.pine.needsUpdate=true;}
 }
 tileKey(row){
  const [b,s]=row.bounds;
  return Math.floor((b[0]+s[0]/2)/32)+':'+Math.floor((b[2]+s[2]/2)/32);
 }
 transition(row){
  const old=this.rows.get(row.id),recent=Number.isFinite(row.fallAge)&&row.fallAge<22;
  // A fast shot confirmation precedes the authoritative fall timestamp.
  // Don't restart the animation when that timestamp arrives.
  const fell=!old||old.hp>0||(Number.isFinite(old.fallAt)&&old.fallAt!==row.fallAt);
  if(row.hp<=0&&Number.isFinite(row.fallYaw)&&fell&&(recent||old?.hp>0&&!Number.isFinite(row.fallAge))){
   this.fall({...row,hp:100},row.fallYaw,recent?Math.max(0,row.fallAge):0);
  }
  if(row.hp>0&&this.falls.has(row.id))this.removeFall(row.id);
 }
 patch(changes){
  const dirty=new Set();
  for(const row of changes){
   const old=this.rows.get(row.id);
   this.transition(row);
   this.rows.set(row.id,row);
   if(old?.hp!==row.hp||old?.clearStump!==row.clearStump)dirty.add(this.tileKey(row));
  }
  this.key=null;
  for(const key of dirty){
   const tile=this.tiles.get(key);
   if(tile)this.setTile(key,tile.ids.map(id=>this.rows.get(id)));
  }
 }
 set(rows){
  const key=rows.map(r=>r.id+':'+r.hp+':'+Number(!!r.clearStump)+':'+r.variant+':'+r.height+':'+r.bounds.flat().join(',')+':'+(r.fallAt??r.fallYaw??'')).join('|');if(key===this.key)return;this.key=key;
  const tiles=new Map(),next=new Map();
  for(const row of rows){
   this.transition(row);
   next.set(row.id,row);const k=this.tileKey(row);
   if(!tiles.has(k))tiles.set(k,[]);tiles.get(k).push(row);
  }
  for(const id of this.falls.keys())if(!next.has(id))this.removeFall(id);
  this.rows=next;
  for(const [k,old] of this.tiles)if(!tiles.has(k)){for(const m of old.meshes){m.removeFromParent();m.dispose();}disposeTreeImpostor(old.impostor);this.tiles.delete(k);}
  for(const [k,group] of tiles)this.setTile(k,group);
 }
 setTile(k,rows){
  const tileKey=rows.map(r=>JSON.stringify([r.id,r.hp,!!r.clearStump,r.variant,r.height,r.bounds])).join('|'),old=this.tiles.get(k);
  if(old?.key===tileKey)return;
  if(old){for(const m of old.meshes){m.removeFromParent();m.dispose();}disposeTreeImpostor(old.impostor);}
  const meshes=this.instances(rows,this.root),impostor=createTreeImpostor(rows,this.impostorMaterial);
  if(impostor)this.root.add(impostor);
  this.tiles.set(k,{key:tileKey,meshes,impostor,ids:rows.map(r=>r.id)});
  this.rangeAt=-Infinity;
 }
 // Falling branches share the same instanced shader and materials as
 // standing trees. The whole batch pivots about the cut in local space.
 instances(rows,parent,origin=null){
  const dummy=new THREE.Object3D(),up=new THREE.Vector3(0,1,0),axis=new THREE.Vector3(),color=new THREE.Color();
  const groups=new Map(),meshes=[];
  for(const row of rows)for(const part of villageTreeParts(row)){
   if(!groups.has(part.type))groups.set(part.type,[]);groups.get(part.type).push(part);
  }
  for(const [type,parts] of groups){
   const m=new THREE.InstancedMesh(this.geometry[type],this.material[type],parts.length);
   for(let i=0;i<parts.length;i++){
    const p=parts[i];dummy.position.set(...p.p);if(origin)dummy.position.sub(origin);
    dummy.scale.set(...p.s).multiplyScalar(this.geometry[type].userData.positionScale||1);dummy.rotation.set(0,p.a,0);
    if(p.axis)dummy.quaternion.setFromUnitVectors(up,axis.set(...p.axis).normalize());
    dummy.updateMatrix();m.setMatrixAt(i,dummy.matrix);m.setColorAt(i,color.setScalar(p.tint));
   }
   m.userData.treePartType=type;m.instanceMatrix.needsUpdate=true;m.instanceColor.needsUpdate=true;m.castShadow=!origin;m.receiveShadow=true;m.computeBoundingSphere();m.computeBoundingBox();parent.add(m);meshes.push(m);
  }
  return meshes;
 }
 fall(row,yaw,age=0){
  if(this.falls.has(row.id))this.removeFall(row.id);
  if(this.falls.size>=6)this.removeFall(this.falls.keys().next().value);
  const [b,s]=row.bounds,pivot=new THREE.Group();
  pivot.position.set(b[0]+s[0]/2,b[1]+.28,b[2]+s[2]/2);
  this.instances([row],pivot,pivot.position);
  this.root.add(pivot);const axis=new THREE.Vector3(-Math.cos(yaw),0,Math.sin(yaw));
  pivot.quaternion.setFromAxisAngle(axis,Math.min(1,age/1.35)**2*Math.PI*.48);
  this.falls.set(row.id,{root:pivot,axis,age});
 }
 removeFall(id){
  const f=this.falls.get(id);if(!f)return;
  f.root.removeFromParent();for(const mesh of f.root.children)mesh.dispose();this.falls.delete(id);
 }
 step(dt){
  for(const [id,f] of this.falls){
   f.age+=Math.min(.1,Math.max(0,dt));
   const u=Math.min(1,f.age/1.35);f.root.quaternion.setFromAxisAngle(f.axis,u*u*Math.PI*.48);
   if(f.age>=22)this.removeFall(id);
  }
 }
 clearFalls(){for(const id of this.falls.keys())this.removeFall(id);this.rows.clear();this.key='';}
 update(player,profile,now,viewRadius=null,detailRadius=profile?.treeDetailRadius??60){
  const radius=viewRadius??((profile?.carRadius||120)+25);
  if(!profile||!player||this.rangeProfile===profile&&this.rangeRadius===radius&&this.rangeDetail===detailRadius&&now-this.rangeAt<250)return;
  this.rangeAt=now;this.rangeProfile=profile;this.rangeRadius=radius;this.rangeDetail=detailRadius;
  for(const f of this.falls.values())f.root.visible=Math.hypot(f.root.position.x-player.x,f.root.position.z-player.z)<(detailRadius===Infinity?radius:Math.min(radius,125))+15;
  for(const tile of this.tiles.values()){
   const proxy=tile.impostor,bound=proxy?.boundingSphere;
   const proxyDistance=bound?Math.max(0,Math.hypot(bound.center.x-player.x,bound.center.z-player.z)-bound.radius):0;
   // Crossed silhouettes are for ground views; flyovers and scoped views
   // retain 3D leaves. Switch the entire tile, keeping stumps and falls.
   const impostor=!!proxy&&detailRadius!==Infinity&&(player.y??0)<18&&proxyDistance>(profile.treeImpostorRadius??90)+(proxy.visible?-8:8)&&proxyDistance<radius;
   if(proxy)proxy.visible=impostor;
   for(const m of tile.meshes){
   const b=m.boundingSphere;if(!b)continue;
   const distance=Math.max(0,Math.hypot(b.center.x-player.x,b.center.z-player.z)-b.radius),type=m.userData.treePartType;
   // Hysteresis prevents repeatedly switching geometry at tile edges. A
   // distant branch is smaller than a few pixels; trunks and crowns remain.
   const far=distance>detailRadius+(m.userData.farTree?-8:8);
   m.userData.farTree=far;
   if(this.distantGeometry[type])m.geometry=far?this.distantGeometry[type]:this.geometry[type];
   m.visible=distance<radius&&(!impostor||type==='stump')&&(!far||type!=='branch');
   m.castShadow=distance<profile.shadowActorRadius+14;m.receiveShadow=distance<profile.shadowActorRadius+28;
   }
  }
 }
}
