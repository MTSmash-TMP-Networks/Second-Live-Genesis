import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import {physicsReady} from './physics.js';
import {polygons} from './wall_layout.js';
import {bindCollapseMask} from './settlement_collapse.js';
import {edgeTexture} from './wall_mesh.js';

export function servicePartGroup(part){
 const id=part.id||'';
 return /^(hospital:|hospital-module:|hospital-interior:)/.test(id)?'hospital':id.startsWith('fuel:shop-')?'workshop':'fuel';
}

// The same deterministic Voronoi polygons used for hotel walls are projected
// onto hospital structural cells, replacing visible rectangular hole masks.
const hospitalFractureCache=new Map();
export function hospitalFracture(part){
 if(!(part?.damageCell||part?.id?.startsWith('hospital-interior:'))||!part?.bounds)return null;
 const [b,s]=part.bounds;
 if(s.some(v=>!Number.isFinite(v)||v<.005))return null;
 // Use exactly the polygon tested by the host. A compound corner, trim
 // or doorway has no single cut plane. Extruding its enclosing box would
 // produce a solid panel in front of the real wall.
 if(part.nativeShell||part.hospitalStructure){
  const face=part.pieces?.length===1?part.pieces[0]:null;
  if(!face?.poly)return null;
  return {axes:face.axes,poly:face.poly,min:b,max:b.map((n,i)=>n+s[i])};
 }
 const piece=part.pieces?.length?part.pieces.reduce((a,p)=>Math.min(...p.bounds[1])<Math.min(...a.bounds[1])?p:a):part;
 const extent=piece.bounds[1],axis=extent[1]===Math.min(...extent)?1:extent[0]<=extent[2]?0:2;
 const u=axis===0?2:0,v=axis===1?2:1,center=b.map((n,i)=>n+s[i]/2);
 const cacheKey=[part.id,...b,...s,axis].join(':');
 if(hospitalFractureCache.has(cacheKey))return hospitalFractureCache.get(cacheKey);
 const plane={axis:u,verticalAxis:v,p:[0,0,0],s:[1,1,1],cols:3,rows:3,kind:'wall'};
 plane.s[u]=s[u]*3;plane.s[v]=s[v]*3;plane.s[axis]=s[axis];
 const points=polygons(plane)[4].poly.map(([x,y])=>[x+center[u],y+center[v]]);
 const result={axes:[u,v,axis],poly:points,min:b.slice(),max:b.map((n,i)=>n+s[i])};
 if(hospitalFractureCache.size>=768)hospitalFractureCache.delete(hospitalFractureCache.keys().next().value);
 hospitalFractureCache.set(cacheKey,result);
 return result;
}

// Exposed plaster/stone thickness uses the same Voronoi footprint as the
// clipped original surface. Merge all cut edges into one dynamic mesh per
// module, not thousands of independent draw calls or per-frame CSG.
export function hospitalCutGeometry(parts,model){
 const positions=[],normals=[],uv=[],inverse=model.matrixWorld.clone().invert();
 const shared=new Set(),edges=new WeakMap();
 // Two adjacent openings have no fracture face between them.
 for(const part of parts){
  if((part.hp??100)>0||!part.pieces?.[0]?.poly)continue;
  const f=hospitalFracture(part);if(!f)continue;
  const axis=f.axes[2];
  const keys=f.poly.map(([x,y])=>x.toFixed(5)+','+y.toFixed(5));
  const ids=keys.map((a,i)=>{
   const b=keys[(i+1)%keys.length];
   return [axis,f.min[axis].toFixed(5),f.max[axis].toFixed(5),a,b].join(':');
  });
  for(const id of ids)shared.add(id);
  edges.set(part,keys.map((a,i)=>[axis,f.min[axis].toFixed(5),f.max[axis].toFixed(5),keys[(i+1)%keys.length],a].join(':')));
 }
 const point=(xy,axis,thin,u,v)=>{
  const p=[0,0,0];p[u]=xy[0];p[v]=xy[1];p[axis]=thin;
  return new THREE.Vector3(...p).applyMatrix4(inverse);
 };
 for(const part of parts){
  if((part.hp??100)>0)continue;
  const fracture=hospitalFracture(part);if(!fracture)continue;
  const [u,v,axis]=fracture.axes,poly=fracture.poly;
  if(poly.length<3)continue;
  const low=fracture.min[axis],high=fracture.max[axis];
  if(high-low<.005)continue;
  for(let j=0;j<poly.length;j++){
   if(shared.has(edges.get(part)?.[j]))continue;
   const a=poly[j],b=poly[(j+1)%poly.length],length=Math.hypot(b[0]-a[0],b[1]-a[1]);
   if(length<.0001)continue;
   const corners=[point(a,axis,low,u,v),point(b,axis,low,u,v),
    point(b,axis,high,u,v),point(a,axis,high,u,v)];
   const n=new THREE.Vector3().subVectors(corners[1],corners[0]).cross(new THREE.Vector3().subVectors(corners[3],corners[0])).normalize();
   if(n.lengthSq()<.5)continue;
   // Flat-shaded cut face with stable metre-based UVs, not an overlay decal.
   for(const k of [0,1,2,0,2,3]){
    const p=corners[k];positions.push(p.x,p.y,p.z);normals.push(n.x,n.y,n.z);
    const uvpoint=[[0,0],[length,0],[length,high-low],[0,high-low]][k];
    uv.push(...uvpoint);
   }
  }
 }
 const geometry=new THREE.BufferGeometry();
 geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
 geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
 geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
 if(positions.length)geometry.computeBoundingSphere();
 return geometry;
}

// Apply damage to the original textured model, retaining every authoritative
// damaged part. A fixed uniform array used to silently drop the 25th hole.
export function serviceDamageZones(name,parts,modelBox){
 const zones=[];
 for(const p of parts){
  if(!p.solid||servicePartGroup(p)!==name||(name==='hospital'&&/^hospital:(bed|cabinet)-/.test(p.id))||(p.hp??100)>=100)continue;
  if(p.nativeShell&&p.pieces?.length){
   // Exterior groups contain disjoint measured surfaces too. In particular,
   // an enclosing box must never erase a surviving adjacent storey or pane.
   zones.push(...hospitalStructureDamageZones([p]));continue;
  }
  const [b,s]=p.bounds,lo=b.map((v,i)=>v-(i===1?.12:.28)),hi=b.map((v,i)=>v+s[i]+(i===1?.16:.28));
  if(p.id==='hospital:upper-ward')hi[1]=Math.max(hi[1],modelBox.max.y+.05);
  if(name==='workshop'&&p.id==='fuel:shop-roof')hi[1]=Math.max(hi[1],modelBox.max.y+.08);
  if(name==='fuel'&&p.id==='fuel:canopy')hi[1]=Math.max(hi[1],modelBox.max.y+.08);
  for(let i=0;i<3;i++){
   const k=['x','y','z'][i];
   if(lo[i]<=modelBox.min[k]+.55)lo[i]=Math.min(lo[i],modelBox.min[k]-.08);
   if(hi[i]>=modelBox.max[k]-.55)hi[i]=Math.max(hi[i],modelBox.max[k]+.08);
  }
  zones.push({id:p.id,min:lo,max:hi,wear:1-Math.max(0,Math.min(100,p.hp))/100});
 }
 return zones;
}

// Coalesce only touching boxes with the same wear and identical other axes.
// This preserves gaps and avoids thousands of redundant floor/wall voxels in
// the GPU search. Work happens on damage changes, never in the render loop.
function mergeZones(zones){
 for(const axis of [0,2,1]){
  const groups=new Map(),other=[0,1,2].filter(i=>i!==axis);
  for(const z of zones){
   // Fractured cells from different Voronoi sites must never merge.
   const key=[z.wear,z.fracture?z.id:'',...other.flatMap(i=>[z.min[i],z.max[i]])].join(':');
   if(!groups.has(key))groups.set(key,[]);groups.get(key).push(z);
  }
  const merged=[];
  for(const group of groups.values()){
   group.sort((a,b)=>a.min[axis]-b.min[axis]);let last=null;
   for(const z of group){
    if(last&&z.min[axis]<=last.max[axis]+.000001)last.max[axis]=Math.max(last.max[axis],z.max[axis]);
    else {last={...z,min:z.min.slice(),max:z.max.slice()};merged.push(last);}
   }
  }
  zones=merged;
 }
 return zones;
}

export function hospitalStructureDamageZones(parts){
 const zones=[];
 for(const part of parts){
  const hp=part.hp??100;
  // Like village walls, keep the original material until breakthrough.
  // Partial hits already have projected individual marks and small chips.
  if(!part.solid||hp>0)continue;
  const wear=1-Math.max(0,Math.min(100,hp))/100,fracture=hospitalFracture(part);
  // Use measured pieces, not the enclosing tile: an AABB can contain an
  // intact neighbouring floor, stair opening or separate wall.
  for(const piece of part.pieces?.length?part.pieces:[part]){
   const [b,s]=piece.bounds;
   zones.push({id:part.id,min:b.slice(),max:b.map((v,i)=>v+s[i]),wear,fracture});
  }
 }
 return mergeZones(zones).map(z=>({...z,min:z.min.map(v=>v-.00008),max:z.max.map(v=>v+.00008)}));
}

// Balanced, threaded BVH. Each node occupies two RGBA float texels. The
// second texel's W is the next node after its subtree, so both CPU and GPU
// skip empty branches without a stack or a linear scan of every damage box.
// Width <= 256 stays below WebGL2's guaranteed texture size, including a
// fully damaged measured module with tens of thousands of original pieces.
export function buildServiceDamageTree(zones){
 const items=zones.slice(),nodes=[];
 const centre=(z,a)=>z.min[a]+z.max[a];
 function split(start,end,axis,k){
  let low=start,high=end-1;
  while(low<high){
   const pivot=centre(items[(low+high)>>1],axis);let i=low,j=high;
   while(i<=j){
    while(centre(items[i],axis)<pivot)i++;
    while(centre(items[j],axis)>pivot)j--;
    if(i<=j){[items[i],items[j]]=[items[j],items[i]];i++;j--;}
   }
   if(k<=j)high=j;else if(k>=i)low=i;else break;
  }
 }
 function branch(start,end){
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  const cmin=min.slice(),cmax=max.slice();
  for(let i=start;i<end;i++)for(let a=0;a<3;a++){
   min[a]=Math.min(min[a],items[i].min[a]);max[a]=Math.max(max[a],items[i].max[a]);
   const c=centre(items[i],a);cmin[a]=Math.min(cmin[a],c);cmax[a]=Math.max(cmax[a],c);
  }
  const n={min,max,wear:end-start===1?items[start].wear:-1,fracture:end-start===1?items[start].fracture:null,escape:0};nodes.push(n);
  if(end-start>1){
   let axis=0;for(let a=1;a<3;a++)if(cmax[a]-cmin[a]>cmax[axis]-cmin[axis])axis=a;
   const mid=start+((end-start)>>1);split(start,end,axis,mid);branch(start,mid);branch(mid,end);
  }
  n.escape=nodes.length;
 }
 if(items.length)branch(0,items.length);
 const width=Math.min(256,Math.max(2,nodes.length*2)),height=Math.max(1,Math.ceil(nodes.length*2/width));
 const data=new Float32Array(width*height*4);
 // Metadata and up to 12 world-coordinate vertices per Voronoi cut; stored
 // alongside BVH leaves to avoid a costly global search in fragment shaders.
 const shapeStride=7,shapeWidth=Math.min(256,Math.max(2,nodes.length*shapeStride));
 const shapeHeight=Math.max(1,Math.ceil(nodes.length*shapeStride/shapeWidth));
 const shapeData=new Float32Array(shapeWidth*shapeHeight*4);
 nodes.forEach((n,i)=>{
  data.set([...n.min,n.wear,...n.max,n.escape],i*8);
  if(!n.fracture)return;
  const {axes,poly}=n.fracture;
  if(poly.length<3||poly.length>12)throw Error('Hospital fracture vertex budget exceeded');
  const start=i*shapeStride*4;
  shapeData.set([axes[0],axes[1],axes[2],poly.length],start);
  for(let j=0;j<poly.length;j++)shapeData.set(poly[j],start+4+j*2);
 });
 return {data,width,height,count:nodes.length,shapeData,shapeWidth,shapeHeight};
}

function insideFracture(tree,index,p){
 const data=tree.shapeData,base=index*28,count=data[base+3];
 if(count<3)return true;
 const u=p[data[base]],v=p[data[base+1]];
 for(let i=0;i<count;i++){
  const j=base+4+i*2,k=base+4+((i+1)%count)*2;
  if((data[k]-data[j])*(v-data[j+1])-(data[k+1]-data[j+1])*(u-data[j])<-.00002)return false;
 }
 return true;
}
export function serviceDamageTreeWear(tree,point,stats=null){
 const p=Array.isArray(point)?point:[point.x,point.y,point.z],data=tree.data;let wear=0,index=0,visits=0;
 while(index<tree.count){
  const at=index*8;visits++;
  const inside=p.every((v,a)=>v>=data[at+a]&&v<=data[at+4+a]);
  if(inside&&data[at+3]>=0&&insideFracture(tree,index,p))wear=Math.max(wear,data[at+3]);
  if(wear>=.999)break;
  index=inside&&data[at+3]<0?index+1:data[at+7];
 }
 if(stats)stats.visits=visits;
 return wear;
}

export function patchServiceDamageShader(shader,uniforms){
 Object.assign(shader.uniforms,uniforms);
 shader.vertexShader='varying vec3 vServiceWorld;\n'+shader.vertexShader.replace('#include <project_vertex>',`#include <project_vertex>
 vec4 servicePosition=vec4(transformed,1.0);
 #ifdef USE_INSTANCING
  servicePosition=instanceMatrix*servicePosition;
 #endif
 #ifdef SETTLEMENT_FALL
  vServiceWorld=priorPosition;
 #else
  vServiceWorld=(modelMatrix*servicePosition).xyz;
 #endif`);
 shader.fragmentShader=`varying vec3 vServiceWorld;
 uniform sampler2D serviceDamageTree;
 uniform int serviceTreeWidth;
 uniform int serviceNodeCount;
 uniform sampler2D serviceFractureTree;
 uniform int serviceFractureWidth;
 vec4 serviceFractureTexel(int index){
  return texelFetch(serviceFractureTree,ivec2(index%serviceFractureWidth,index/serviceFractureWidth),0);
 }
 bool serviceFractureInside(vec3 p,int node){
  int base=node*7;
  vec4 meta=serviceFractureTexel(base);
  int count=int(meta.w);
  if(count<3)return true;
  float u=p[int(meta.x)],v=p[int(meta.y)];
  vec2 first=vec2(0.0),prev=vec2(0.0);
  for(int j=0;j<12;j++){
   if(j>=count)break;
   vec4 pair=serviceFractureTexel(base+1+j/2);
   vec2 current=(j%2==0)?pair.xy:pair.zw;
   if(j==0)first=current;
   else if((current.x-prev.x)*(v-prev.y)-(current.y-prev.y)*(u-prev.x)<-0.00002)return false;
   prev=current;
  }
  return (first.x-prev.x)*(v-prev.y)-(first.y-prev.y)*(u-prev.x)>=-0.00002;
 }
 float serviceWearAt(vec3 p){
  float wear=0.0;int node=0;
  for(int visited=0;visited<serviceNodeCount;visited++){
   if(node>=serviceNodeCount)break;
   int texel=node*2;
   vec4 lo=texelFetch(serviceDamageTree,ivec2(texel%serviceTreeWidth,texel/serviceTreeWidth),0);
   vec4 hi=texelFetch(serviceDamageTree,ivec2((texel+1)%serviceTreeWidth,(texel+1)/serviceTreeWidth),0);
   bool inside=all(greaterThanEqual(p,lo.xyz))&&all(lessThanEqual(p,hi.xyz));
   if(inside&&lo.w>=0.0&&serviceFractureInside(p,node)){wear=max(wear,lo.w);if(wear>=0.999)return wear;}
   node=inside&&lo.w<0.0?node+1:int(hi.w);
  }
  return wear;
 }
 `+shader.fragmentShader.replace('#include <clipping_planes_fragment>','#include <clipping_planes_fragment>\nfloat serviceWear=serviceWearAt(vServiceWorld);if(serviceWear>=0.999)discard;')
 .replace('#include <color_fragment>','#include <color_fragment>\nfloat serviceGrain=0.83+0.17*sin(vServiceWorld.x*31.0+sin(vServiceWorld.y*27.0)*2.0+vServiceWorld.z*19.0);diffuseColor.rgb*=mix(vec3(1.0),vec3(0.52,0.48,0.44)*serviceGrain,serviceWear);');
}

export class ServiceModelDamage{
 constructor(model,name,clearances=[],{selectMesh=()=>true,zoneBuilder=null}={}){
  this.model=model;this.name=name;this.clearances=clearances;this.zones=[];this.zoneBuilder=zoneBuilder;
  this.bindings=[];this.materials=new Map();this.meshes=[];this.disposed=false;
  this.uniforms={serviceZoneCount:{value:0},serviceNodeCount:{value:0},serviceTreeWidth:{value:2},
   serviceDamageTree:{value:null},serviceFractureTree:{value:null},serviceFractureWidth:{value:2}};
  const uniforms=this.uniforms;
  if(['hospital','fuel','workshop'].includes(name)){
   this.detachFall=bindCollapseMask(model,'service',shader=>patchServiceDamageShader(shader,uniforms));
  }
  model.traverse(o=>{
   if(!o.isMesh||!selectMesh(o))return;this.meshes.push(o);
   const original=o.material;
   const clone=m=>{
    if(!m)return m;if(this.materials.has(m))return this.materials.get(m);
    const copy=m.clone(),before=m.onBeforeCompile,cache=m.customProgramCacheKey();
    copy.side=THREE.DoubleSide;
    copy.onBeforeCompile=function(shader,renderer){before.call(this,shader,renderer);patchServiceDamageShader(shader,uniforms);};
    copy.customProgramCacheKey=()=>cache+'|service-local-damage-bvh-v2';copy.needsUpdate=true;
    this.materials.set(m,copy);return copy;
   };
   o.material=Array.isArray(original)?original.map(clone):clone(original);
   this.bindings.push({mesh:o,original,assigned:o.material});
  });
  model.updateWorldMatrix(true,true);this.box=new THREE.Box3().setFromObject(model);
  this.update([]);
 }
 update(parts){
  if(this.disposed)return;
  const zones=[...this.clearances,...(this.zoneBuilder?this.zoneBuilder(parts):serviceDamageZones(this.name,parts,this.box))];
  const key=JSON.stringify(zones.map(z=>[z.min,z.max,z.wear,z.fracture?.poly]));if(key===this.key)return;this.key=key;this.zones=zones;this.version=(this.version||0)+1;
  const tree=buildServiceDamageTree(zones),old=this.uniforms.serviceDamageTree.value;
  let texture=old;
  if(!texture||texture.image.width!==tree.width||texture.image.height!==tree.height){
   texture=new THREE.DataTexture(tree.data,tree.width,tree.height,THREE.RGBAFormat,THREE.FloatType);
   texture.name='Service damage spatial tree';texture.minFilter=texture.magFilter=THREE.NearestFilter;
   texture.generateMipmaps=false;texture.colorSpace=THREE.NoColorSpace;
   this.uniforms.serviceDamageTree.value=texture;old?.dispose();
  }else texture.image.data=tree.data;
  texture.needsUpdate=true;this.tree=tree;
  // Only fully destroyed hotel-style Voronoi cells expose inner wall faces.
  // Mesh replacement occurs on damage revisions, never during ordinary
  // walking/traffic rendering.
  if(parts.some(p=>p.damageCell&&(p.hp??100)<=0)||this.fractureRims){
   this.model.updateWorldMatrix(true,false);
   const cut=hospitalCutGeometry(parts,this.model);
   if(!this.fractureRims){
    const material=new THREE.MeshStandardMaterial({color:0xc3b2a0,map:edgeTexture(),roughness:.98,side:THREE.DoubleSide});
    this.fractureRims=new THREE.Mesh(cut,material);
    this.fractureRims.name='Hotel Voronoi hospital fracture thickness';
    this.fractureRims.receiveShadow=true;this.fractureRims.castShadow=false;
    this.model.add(this.fractureRims);
   }else{this.fractureRims.geometry.dispose();this.fractureRims.geometry=cut;}
   this.fractureRims.visible=!!cut.attributes.position.count;
  }
  const previousShape=this.uniforms.serviceFractureTree.value;
  let shape=previousShape;
  if(!shape||shape.image.width!==tree.shapeWidth||shape.image.height!==tree.shapeHeight){
   shape=new THREE.DataTexture(tree.shapeData,tree.shapeWidth,tree.shapeHeight,THREE.RGBAFormat,THREE.FloatType);
   shape.name='Hospital Voronoi fracture faces';shape.minFilter=shape.magFilter=THREE.NearestFilter;
   shape.generateMipmaps=false;shape.colorSpace=THREE.NoColorSpace;
   this.uniforms.serviceFractureTree.value=shape;previousShape?.dispose();
  }else shape.image.data=tree.shapeData;
  shape.needsUpdate=true;
  this.uniforms.serviceZoneCount.value=zones.length;this.uniforms.serviceNodeCount.value=tree.count;
  this.uniforms.serviceTreeWidth.value=tree.width;this.uniforms.serviceFractureWidth.value=tree.shapeWidth;
 }
 intact(point){return serviceDamageTreeWear(this.tree,point)<.999;}
 dispose(){
  if(this.disposed)return;this.disposed=true;
  this.detachFall?.();this.uniforms.serviceDamageTree.value?.dispose();this.uniforms.serviceDamageTree.value=null;
  this.uniforms.serviceFractureTree.value?.dispose();this.uniforms.serviceFractureTree.value=null;
  if(this.fractureRims){
   this.fractureRims.removeFromParent();this.fractureRims.geometry.dispose();
   this.fractureRims.material.map?.dispose();this.fractureRims.material.dispose();this.fractureRims=null;
  }
  for(const {mesh,original,assigned} of this.bindings)if(mesh.material===assigned)mesh.material=original;
  for(const material of this.materials.values())material.dispose();
  this.bindings=[];this.materials.clear();this.meshes=[];
 }
}

// The same Rapier gravity/contact solver as the hotel room. Only nearby
// surviving measured pieces become static colliders, and only while a bounded
// pool of fragments is active. No guessed landing plane can survive a floor
// being destroyed underneath the debris.
export class ServiceDamageDebris{
 constructor(scene){
  this.scene=scene;this.items=[];this.mesh=null;this.capacity=80;this.matrix=new THREE.Matrix4();this.quaternion=new THREE.Quaternion();
  this.supports=[];this.supportsSource=null;this.supportGrid=new Map();this.colliders=[];this.world=null;this.acc=0;this.collisionAt=0;this.disposed=false;
  this.supportCandidates=0;this.supportQueries=0;
  this.ready=physicsReady().then(()=>{
   if(this.disposed)return;
   this.world=new RAPIER.World({x:0,y:-9.81,z:0});this.world.timestep=1/60;
   // Service plots are required to be level dry ground by their placement.
   this.world.createCollider(RAPIER.ColliderDesc.cuboid(200,.1,200).setTranslation(0,-.1,0).setFriction(.78));
   this.syncColliders();for(const item of this.items)this.addBody(item);
  });
 }
 syncSupports(parts){
  // Damage already indexed this same snapshot. Spawning 3-5 chips must
  // not rebuild six floors once for every particle.
  if(this.supportsSource===parts)return;
  this.supportsSource=parts;
  this.supports=parts.filter(p=>p.solid&&(p.hp??100)>0).flatMap(p=>p.pieces?.length?p.pieces:[p]);
  // One coarse 3D index for the static scene after a structural change.
  // A 0.5s debris step must never scan every measured tile in six floors.
  const grid=new Map(),cell=8;
  for(const part of this.supports){
   const [b,s]=part.bounds;
   for(let x=Math.floor(b[0]/cell);x<=Math.floor((b[0]+s[0])/cell);x++)
    for(let y=Math.floor(b[1]/cell);y<=Math.floor((b[1]+s[1])/cell);y++)
     for(let z=Math.floor(b[2]/cell);z<=Math.floor((b[2]+s[2])/cell);z++){
      const key=x+':'+y+':'+z,bin=grid.get(key)||[];
      bin.push(part);grid.set(key,bin);
     }
  }
  this.supportGrid=grid;
  if(this.world&&this.items.length)this.syncColliders();
 }
 syncColliders(){
  if(!this.world||!this.items.length)return;
  const points=this.items.map(e=>e.position),near=([b,s])=>points.some(p=>
   p.y+2>=b[1]&&p.x+4>=b[0]&&p.x-4<=b[0]+s[0]&&p.z+4>=b[2]&&p.z-4<=b[2]+s[2]);
  const possible=new Set(),cell=8;
  for(const p of points){
   for(let x=Math.floor((p.x-4)/cell);x<=Math.floor((p.x+4)/cell);x++)
    for(let y=Math.floor((p.y-2)/cell);y<=Math.floor((p.y+2)/cell);y++)
     for(let z=Math.floor((p.z-4)/cell);z<=Math.floor((p.z+4)/cell);z++){
      const bin=this.supportGrid.get(x+':'+y+':'+z);
      if(bin)for(const part of bin)possible.add(part);
     }
  }
  this.supportCandidates=possible.size;this.supportQueries++;
  let boxes=mergeZones([...possible].filter(p=>near(p.bounds)).map(p=>({min:p.bounds[0],max:p.bounds[0].map((v,i)=>v+p.bounds[1][i]),wear:0})));
  if(boxes.length>4096){
   const distance=b=>Math.min(...points.map(p=>Math.max(b.min[0]-p.x,0,p.x-b.max[0])**2+
    Math.max(b.min[1]-p.y,0,p.y-b.max[1])**2+Math.max(b.min[2]-p.z,0,p.z-b.max[2])**2));
   boxes=boxes.map(box=>({box,d:distance(box)})).sort((a,b)=>a.d-b.d).slice(0,4096).map(e=>e.box);
  }
  const key=JSON.stringify(boxes.map(b=>[b.min,b.max]));if(key===this.collisionKey)return;this.collisionKey=key;
  for(const collider of this.colliders)this.world.removeCollider(collider,true);this.colliders=[];
  for(const box of boxes){
   const half=box.max.map((v,i)=>Math.max(.00005,(v-box.min[i])/2)),centre=box.min.map((v,i)=>v+half[i]);
   this.colliders.push(this.world.createCollider(RAPIER.ColliderDesc.cuboid(...half).setTranslation(...centre).setFriction(.78)));
  }
  // Removing a supporting floor wakes resting pieces so gravity takes over.
  for(const item of this.items)item.body?.wakeUp();
 }
 addBody(item){
  if(!this.world||item.body)return;
  const body=this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(...item.position.toArray())
   .setRotation(item.quaternion).setLinearDamping(.24).setAngularDamping(.48).setCcdEnabled(true));
  this.world.createCollider(RAPIER.ColliderDesc.cuboid(...item.scale.toArray()).setDensity(1).setFriction(.78).setRestitution(.18),body);
  body.setLinvel(item.velocity,true);body.setAngvel({x:2,y:1,z:3},true);item.body=body;
 }
 spawn(part,supports=[],impact=part.impact,unchangedSupportTopology=false){
  if(this.disposed||this.items.length>=this.capacity)return;
  if(!this.mesh){
   this.mesh=new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1,0),new THREE.MeshStandardMaterial({color:0xb5aca3,roughness:.96}),this.capacity);
   this.mesh.name='Service damage fragments';this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);this.mesh.frustumCulled=false;
   this.mesh.count=0;this.scene.add(this.mesh);
  }
  const destroyed=(part.hp??100)<=0,count=destroyed?5:3,pieces=part.pieces?.length?part.pieces:[part];
  const contact=impact?.point?.length===3?new THREE.Vector3(...impact.point):null;
  const direction=impact?.direction?.length===3?new THREE.Vector3(...impact.direction).normalize():new THREE.Vector3();
  const strength=Math.max(.5,Math.min(2,impact?.strength||1));
  for(let i=0;i<count&&this.items.length<this.capacity;i++){
   const [b,s]=pieces[Math.floor(i*pieces.length/count)].bounds,r=destroyed?.07+Math.random()*.09:.025+Math.random()*.025;
   const position=contact?contact.clone().addScaledVector(direction,-r-.035):new THREE.Vector3(...b.map((v,j)=>v+s[j]*(.15+Math.random()*.7)));
   if(contact)position.add(new THREE.Vector3((Math.random()-.5)*r,(Math.random()-.5)*r,(Math.random()-.5)*r));
   const velocity=new THREE.Vector3((Math.random()-.5)*1.2,.4+Math.random()*.9,(Math.random()-.5)*1.2)
    .addScaledVector(direction,(destroyed?1:-1)*strength);
   const item={id:part.id,position,velocity,quaternion:new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.random()*3,Math.random()*3,0)),
    scale:new THREE.Vector3(r,r*.75,r*.8),r,age:0,body:null};
   this.items.push(item);this.addBody(item);
  }
  // A second bullet in the same still-standing hospital wall changes HP
  // and debris, not the physical support topology. The authoritative view
  // tells us if any solid actually crossed hp=0. Standalone callers retain
  // the original always-refresh behavior.
  if(!unchangedSupportTopology||!this.supportsSource)this.syncSupports(supports);
  this.update();
 }
 update(){
  if(!this.mesh)return;this.mesh.count=this.items.length;
  this.items.forEach((e,i)=>{this.matrix.compose(e.position,e.quaternion,e.scale);this.mesh.setMatrixAt(i,this.matrix);});
  this.mesh.instanceMatrix.needsUpdate=true;
 }
 remove(index){const item=this.items[index];if(item.body)this.world.removeRigidBody(item.body);this.items.splice(index,1);}
 step(delta){
  if(!this.items.length||!this.world)return;
  const dt=Math.max(0,Math.min(.1,delta||0));this.collisionAt+=dt;
  if(this.collisionAt>=.5){this.collisionAt=0;this.syncColliders();}
  this.acc=Math.min(.1,this.acc+dt);
  while(this.acc>=1/60){this.world.step();this.acc-=1/60;}
  for(let i=this.items.length-1;i>=0;i--){
   const e=this.items[i];e.age+=dt;
   const p=e.body.translation(),q=e.body.rotation();e.position.set(p.x,p.y,p.z);e.quaternion.set(q.x,q.y,q.z,q.w);
   if(e.age>7)this.remove(i);
  }
  this.update();
 }
 repair(id){for(let i=this.items.length-1;i>=0;i--)if(this.items[i].id===id)this.remove(i);this.update();}
 dispose(){
  if(this.disposed)return;this.disposed=true;this.items=[];this.supports=[];this.supportsSource=null;this.supportGrid.clear();this.colliders=[];this.world?.free();this.world=null;
  if(this.mesh){this.mesh.removeFromParent();this.mesh.geometry.dispose();this.mesh.material.dispose();this.mesh.dispose();this.mesh=null;}
 }
}
