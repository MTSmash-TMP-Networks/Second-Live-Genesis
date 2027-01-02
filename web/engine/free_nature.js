// Natural landscape presentation. All source imagery is packaged locally at
// image build time; deterministic fallback materials work without any downloads.
import * as THREE from 'three';
import {lakeShader} from './lake_surface_shader.js';
export {lakeShader};
import {streetMaterial,wetStreet,roadPaint,snowSurface} from './street_finish.js';
import {Reflector} from 'three/addons/objects/Reflector.js';
import {VegetationView,vegetationClearance} from './free_vegetation.js';
import {GrassField,grassLawn,loadGrassField,meadowTint} from './grass_field.js';
import {startupFetch} from './startup_assets.js';
import {terrainHeight,terrainGeometry,trailGeometry,lakeGeometry,decodeTerrainVisual,makeTrailMask} from './free_terrain.js';

function random(seed){let n=seed>>>0;return ()=>{n=(Math.imul(n,1664525)+1013904223)>>>0;return n/4294967296;};}
function materialTexture(seed,base){
 const r=random(seed),n=128,data=new Uint8Array(n*n*4);
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  const i=(y*n+x)*4,noise=(r()-.5)*43+9*Math.sin(x*.11+y*.18)+7*Math.cos(x*.27-y*.13);
  for(let c=0;c<3;c++)data[i+c]=Math.max(0,Math.min(255,base[c]+noise));data[i+3]=255;
 }
 const t=new THREE.DataTexture(data,n,n);t.colorSpace=THREE.SRGBColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.magFilter=THREE.LinearFilter;t.minFilter=THREE.LinearMipmapLinearFilter;t.generateMipmaps=true;t.needsUpdate=true;return t;
}
function edgeTexture(){
 const n=64,data=new Uint8Array(n*4);
 for(let x=0;x<n;x++){const a=Math.round(255*Math.min(1,x/9,(n-1-x)/9));data.set([a,a,a,255],x*4);}
 const t=new THREE.DataTexture(data,n,1);t.wrapT=THREE.RepeatWrapping;t.magFilter=THREE.LinearFilter;t.minFilter=THREE.LinearFilter;t.needsUpdate=true;return t;
}
// Planar reflections depend on the water height, not the shore outline.
// Keep separate clipped meshes for frustum culling, but share one capture
// and projection for all the lakes on the same plane.
export function lakeReflectionDue(now,last,sharedLast,economy=false){
 return now-last>=(economy?800:400)&&now-sharedLast>=200;
}

// Fit the reflected camera to the visible water, with room for waves and
// camera motion between captures. Reflector mirrors view-space X. A lake
// straddling the eye plane needs the whole viewport (e.g. while swimming).
function reflectionWindow(camera,view,banks,y,corner,fogFar){
 let left=Infinity,right=-Infinity,bottom=Infinity,top=-Infinity;
 for(const {x,z,rx,rz} of banks){
  let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity,near=Infinity,far=-Infinity;
  for(let i=0;i<4;i++){
   corner.set(x+(i&1?rx:-rx),y,z+(i&2?rz:-rz)).applyMatrix4(camera.matrixWorldInverse);
   near=Math.min(near,-corner.z);far=Math.max(far,-corner.z);
   if(-corner.z<=camera.near)continue;
   corner.x=-corner.x;corner.applyMatrix4(camera.projectionMatrix);
   x0=Math.min(x0,corner.x);x1=Math.max(x1,corner.x);
   y0=Math.min(y0,corner.y);y1=Math.max(y1,corner.y);
  }
  if(far<=camera.near||near>=fogFar)continue;
  if(near<=camera.near){left=bottom=-1;right=top=1;break;}
  if(x0>1||x1< -1||y0>1||y1< -1)continue;
  left=Math.min(left,x0);right=Math.max(right,x1);
  bottom=Math.min(bottom,y0);top=Math.max(top,y1);
 }
 if(left===Infinity)return false;
 left=Math.max(-1,left-.24);right=Math.min(1,right+.24);
 bottom=Math.max(-1,bottom-.24);top=Math.min(1,top+.24);
 view.matrixWorld.copy(camera.matrixWorld);
 view.far=camera.far;view.viewport=camera.viewport;
 const p=view.projectionMatrix.copy(camera.projectionMatrix).elements;
 p[0]*=2/(right-left);p[8]=(2*p[8]+right+left)/(right-left);
 p[5]*=2/(top-bottom);p[9]=(2*p[9]+top+bottom)/(top-bottom);
 return true;
}

function lakeReflector(geo,lake,planes,budget,nature){
 const height=lake.level+.006;
 geo.computeBoundingBox();
 const bounds=geo.boundingBox,bank={x:(bounds.min.x+bounds.max.x)/2,z:(bounds.min.z+bounds.max.z)/2,
  rx:(bounds.max.x-bounds.min.x)/2,rz:(bounds.max.z-bounds.min.z)/2};
 // Reflector uses local XY with a +Z normal. Every mesh keeps the same
 // world alignment so a single texture matrix works for the entire plane.
 geo.translate(0,-height,0);geo.rotateX(Math.PI/2);
 const plane=planes.get(height);
 const mesh=plane?new THREE.Mesh(geo,plane.material):new Reflector(geo,{
  textureWidth:256,textureHeight:256,multisample:0,clipBias:.002,shader:lakeShader()
 });
 mesh.rotation.x=-Math.PI/2;mesh.position.y=height;
 mesh.name='Freshwater lake';mesh.renderOrder=3;mesh.userData.noImpact=true;
 if(plane){
  plane.banks.push(bank);
  mesh.onBeforeRender=plane.capture;
  return mesh;
 }
 const material=mesh.material,u=material.uniforms;
 if(nature.aircraftReceivers)Object.assign(u,nature.aircraftReceivers.uniforms);
 material.transparent=true;material.depthWrite=false;material.side=THREE.DoubleSide;material.fog=true;
 material.forceSinglePass=true; // No overlapping faces in a clipped water plane.
 const reflect=mesh.onBeforeRender,banks=[bank],view=new THREE.PerspectiveCamera(),corner=new THREE.Vector3();
 const hidden=[],vegetation=nature.vegetation.root;
 // An empty projection has no footprint until the first valid capture.
 u.textureMatrix.value.elements.fill(0);
 const previousProjection=new THREE.Matrix4();
 let last=-Infinity,warned=false;
 const capture=(renderer,scene,camera)=>{
  if(!camera.isPerspectiveCamera||camera.matrixWorld.elements[13]<=height)return;
  // Lower-cost profiles refresh less often. They never replace the water
  // material, clear its reflection, or change its geometry.
  if(!lakeReflectionDue(performance.now(),last,budget.last,nature.performance?.reflections===false))return;
  if(!reflectionWindow(camera,view,banks,height,corner,scene.fog?.far??camera.far))return;
  const target=renderer.getRenderTarget(),xr=renderer.xr.enabled,shadows=renderer.shadowMap.autoUpdate;
  const plants=vegetation.visible,autoUpdate=scene.matrixWorldAutoUpdate;
  previousProjection.copy(u.textureMatrix.value);
  for(const other of nature.lakes){hidden.push(other.visible);other.visible=false;}
  vegetation.visible=false;
  // The main pass already propagated the scene transforms this frame.
  scene.matrixWorldAutoUpdate=false;
  try{
   reflect.call(mesh,renderer,scene,view);
  }catch(error){
   // A lost target must not permanently disable future captures.
   u.textureMatrix.value.copy(previousProjection);
   renderer.xr.enabled=xr;renderer.shadowMap.autoUpdate=shadows;renderer.setRenderTarget(target);
   if(camera.viewport)renderer.state.viewport(camera.viewport);
   if(!warned){console.warn('Lake reflection update failed:',error);warned=true;}
  }finally{
   last=budget.last=performance.now();
   scene.matrixWorldAutoUpdate=autoUpdate;
   vegetation.visible=plants;
   for(let i=0;i<hidden.length;i++)nature.lakes[i].visible=hidden[i];
   hidden.length=0;
  }
 };
 mesh.onBeforeRender=capture;
 planes.set(height,{material,banks,capture});
 return mesh;
}
function noImpact(mesh){mesh.userData.noImpact=true;return mesh;}

// The host already rounded the road centerlines. Subdivide those exact
// polylines and use bounded miter joins so trees, map and pavement agree.
export function roadStations(points,spacing=.45){
 const p=[];
 for(const v of points)if(!p.length||Math.hypot(v[0]-p.at(-1)[0],v[1]-p.at(-1)[1])>1e-6)p.push(v);
 if(p.length<2)return [];
 const normals=[],lengths=[];
 for(let i=1;i<p.length;i++){
  const dx=p[i][0]-p[i-1][0],dz=p[i][1]-p[i-1][1],len=Math.hypot(dx,dz);
  lengths.push(len);normals.push([-dz/len,dx/len]);
 }
 const offsets=p.map((_,i)=>{
  if(i===0)return normals[0];if(i===p.length-1)return normals.at(-1);
  const a=normals[i-1],b=normals[i],x=a[0]+b[0],z=a[1]+b[1],len=Math.hypot(x,z);
  if(len<1e-6)return b;
  const nx=x/len,nz=z/len,m=Math.min(1.25,1/Math.max(.25,nx*b[0]+nz*b[1]));
  return [nx*m,nz*m];
 });
 const stations=[];let d=0;
 for(let i=0;i<lengths.length;i++){
  const n=Math.max(1,Math.ceil(lengths[i]/spacing)),a=p[i],b=p[i+1],u=offsets[i],v=offsets[i+1];
  for(let j=0;j<n;j++){
   const t=j/n;stations.push({x:a[0]+(b[0]-a[0])*t,z:a[1]+(b[1]-a[1])*t,
    ox:u[0]+(v[0]-u[0])*t,oz:u[1]+(v[1]-u[1])*t,d:d+lengths[i]*t});
  }
  d+=lengths[i];
 }
 const last=p.at(-1),off=offsets.at(-1);stations.push({x:last[0],z:last[1],ox:off[0],oz:off[1],d});return stations;
}
const ROAD_LIFT={shoulder:.074,asphalt:.085,paint:.097};
const ROAD_SHOULDER=.65;
export function meadowClearance(doc,boxes,roads){
 return vegetationClearance(doc,boxes,roads,{roadStations,shoulder:ROAD_SHOULDER});
}
// The mask follows precisely the same station/miter geometry as the
// rendered shoulder and junctions. A 3 cm seam tolerance prevents
// floating point slivers at the pavement edge, even on steep terrain.
export function roadTrailMask(doc,villageRoads=[]){
 const polygons=[],roads=doc.roads||[],edge=.03,stationsAt=(s,o)=>[s.x+s.ox*o,s.z+s.oz*o];
 for(const road of roads){
  const stations=roadStations(road.points,road.id?.startsWith("harbor-") ? .85 : .45),w=road.width/2+ROAD_SHOULDER+edge;
  for(let i=1;i<stations.length;i++){
   const a=stations[i-1],b=stations[i],al=stationsAt(a,-w),ar=stationsAt(a,w),bl=stationsAt(b,-w),br=stationsAt(b,w);
   // Split into convex triangles using the same diagonal as roadBuilder.
   polygons.push([al,ar,bl],[ar,br,bl]);
  }
 }
 for(const [x,z] of doc.roadJunctions||[]){
  const connected=roads.filter(r=>[r.points[0],r.points.at(-1)].some(p=>p&&Math.hypot(p[0]-x,p[1]-z)<.01));
  if(connected.length<2)continue;
  const radius=Math.max(...connected.map(r=>r.width/2))+ROAD_SHOULDER+edge;
  polygons.push(Array.from({length:48},(_,i)=>[x+Math.cos(i*Math.PI/24)*radius,z+Math.sin(i*Math.PI/24)*radius]));
 }
 // Village road/sidewalk rectangles are received from the authoritative
 // scene before terrain is built. Keep genuine paved sidewalks visible.
 for(const r of villageRoads||[]){
  if(!['street','walk','crosswalk'].includes(r.kind)||![r.x,r.z,r.w,r.d].every(Number.isFinite)||r.w<=0||r.d<=0)continue;
  const a=r.x-r.w/2-edge,b=r.x+r.w/2+edge,c=r.z-r.d/2-edge,d=r.z+r.d/2+edge;
  polygons.push([[a,c],[b,c],[b,d],[a,d]]);
 }
 return makeTrailMask(polygons);
}
function roadBuilder(doc){
 const position=[],uv=[],index=[];
 const vertex=(x,z,lift)=>{
  const i=position.length/3;
  position.push(x,terrainHeight(doc,x,z)+lift,z);uv.push(x/6,-z/6);return i;
 };
 const strip=(stations,left,right,lift)=>{
  if(stations.length<2)return;
  const cols=Math.max(1,Math.ceil((right-left)/(stations[0].z>150 ? .85 : .45))),first=position.length/3;
  for(const s of stations)for(let j=0;j<=cols;j++){
   const o=left+(right-left)*j/cols;vertex(s.x+s.ox*o,s.z+s.oz*o,lift(s));
  }
  for(let i=0;i<stations.length-1;i++)for(let j=0;j<cols;j++){
   const a=first+i*(cols+1)+j,b=a+cols+1;index.push(a,a+1,b,a+1,b+1,b);
  }
 };
 const disk=(x,z,radius,lift)=>{
  const steps=48,rings=Math.ceil(radius/.45),center=vertex(x,z,lift),first=position.length/3;
  for(let k=1;k<=rings;k++)for(let j=0;j<steps;j++){
   const angle=j*2*Math.PI/steps,r=radius*k/rings;vertex(x+Math.cos(angle)*r,z+Math.sin(angle)*r,lift);
  }
  for(let j=0;j<steps;j++)index.push(center,first+(j+1)%steps,first+j);
  for(let k=0;k<rings-1;k++)for(let j=0;j<steps;j++){
   const a=first+k*steps+j,b=first+k*steps+(j+1)%steps,c=a+steps,d=b+steps;
   index.push(a,b,c,b,d,c);
  }
 };
 return {strip,disk,finish(){
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(position,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setIndex(index);
  g.computeVertexNormals();if(position.length)g.computeBoundingSphere();return g;
 }};
}
export function roadGeometry(doc){
 const shoulder=roadBuilder(doc),asphalt=roadBuilder(doc),paint=roadBuilder(doc);
 const junctions=doc.roadJunctions||[],roads=doc.roads||[];
 for(const road of roads){
  const city=road.id?.startsWith('harbor-');
  const stations=roadStations(road.points,city ? .85 : .45);if(stations.length<2)continue;
  const length=stations.at(-1).d,w=road.width/2;
  const start=junctions.some(p=>Math.hypot(stations[0].x-p[0],stations[0].z-p[1])<.01);
  const end=junctions.some(p=>Math.hypot(stations.at(-1).x-p[0],stations.at(-1).z-p[1])<.01);
  // Taper into the old village pavement without moving the road or sidewalks.
  const lift=(kind,s)=>{
   const distance=road.id==='village-south'?s.d:road.id==='village-north'?length-s.d:2;
   return ROAD_LIFT[kind]+(road.id?.startsWith('harbor-cross-') ? .001 : 0)-.060*Math.max(0,1-distance/2);
  };
  shoulder.strip(stations,-w-ROAD_SHOULDER,w+ROAD_SHOULDER,s=>lift('shoulder',s));
  asphalt.strip(stations,-w,w,s=>lift('asphalt',s));
  for(let i=1;i<stations.length;i++){
   const a=stations[i-1],b=stations[i],x=(a.x+b.x)/2,z=(a.z+b.z)/2,d=(a.d+b.d)/2;
   // No confusing lane markings through junctions or directly at the hotel door.
   let crossing=Infinity;
   for(const [jx,jz] of junctions)crossing=Math.min(crossing,Math.hypot(x-jx,z-jz));
   if(crossing<5.6||(road.id==='hotel-south'&&d<3))continue;
   const l=s=>lift('paint',s);
   for(const side of [-1,1]){
    const off=side*(w-.24);paint.strip([a,b],off-.05,off+.05,l);
   }
   // The server stops approaching cars 10 m from each signal. Reserve
   // the preceding 2.45 m for a crossing, including the short hotel link.
   const near=city?crossing:Math.min(start?d:Infinity,end?length-d:Infinity);
   if(near>=5.75&&near<8.2){
    for(let o=-w+.52;o+.34<w-.32;o+=.62)paint.strip([a,b],o,o+.34,l);
   }else if(near>=8.2&&near<8.65){
    if(city ? junctions.some(([jx,jz])=>Math.hypot(jx-a.x,jz-a.z)<near) : start&&(!end||d<length/2))paint.strip([a,b],-w+.32,-.1,l);
    else paint.strip([a,b],.1,w-.32,l);
   }else if(near>=8.65&&d%7.5<3)paint.strip([a,b],-.06,.06,l);
  }
 }
 // Cover the common endpoints with tessellated pavement, not stacked boxes.
 for(const [x,z] of junctions){
  const connected=roads.filter(r=>[r.points[0],r.points.at(-1)].some(p=>p&&Math.hypot(p[0]-x,p[1]-z)<.01));
  if(connected.length<2)continue;
  const r=Math.max(...connected.map(q=>q.width/2));
  shoulder.disk(x,z,r+ROAD_SHOULDER,ROAD_LIFT.shoulder+.002);
  asphalt.disk(x,z,r,ROAD_LIFT.asphalt+.003);
 }
 return {shoulder:shoulder.finish(),asphalt:asphalt.finish(),paint:paint.finish()};
}

// One map-wide bounding sphere used to submit all 130k road triangles
// even when looking out at the ice. Keep the original vertex buffers and
// normals (including seams), partition only the indices. Every tile of a
// layer shares one lifetime in NatureSurface.clear().
export function roadTiles(geometry){
 const {position}=geometry.attributes,indices=geometry.index.array;
 if(indices.length<12000)return [geometry];
 const cells=new Map(),point=new THREE.Vector3(),size=56;
 for(let i=0;i<indices.length;i+=3){
  const first=indices[i],key=Math.floor(position.getX(first)/size)+','+Math.floor(position.getZ(first)/size);
  let cell=cells.get(key);
  if(!cell){cell={box:new THREE.Box3(),indices:[]};cells.set(key,cell);}
  // Include all three vertices, even across a tile boundary.
  for(let k=i;k<i+3;k++){
   cell.indices.push(indices[k]);
   cell.box.expandByPoint(point.fromBufferAttribute(position,indices[k]));
  }
 }
 const tiles=[];
 for(const cell of cells.values()){
  const tile=new THREE.BufferGeometry();
  for(const [name,attr] of Object.entries(geometry.attributes))tile.setAttribute(name,attr);
  tile.setIndex(cell.indices);
  tile.boundingBox=cell.box;
  tile.boundingSphere=cell.box.getBoundingSphere(new THREE.Sphere());
  tiles.push(tile);
 }
 return tiles;
}

// Preserve pending uploads when culling hid a tile between two changes.
function uploadGrade(position,normal,first,last){
 if(last<0)return;
 for(const attr of [position,normal]){
  let start=3*first,end=3*(last+1);
  for(const range of attr.updateRanges){start=Math.min(start,range.start);end=Math.max(end,range.start+range.count);}
  attr.clearUpdateRanges();attr.addUpdateRange(start,end-start);attr.needsUpdate=true;
 }
}

// Sum the incident triangle normals on the same diagonal used by
// terrainGeometry. A crater need not rescan all 45,000 terrain faces.
export function updateGroundGrade(geometry,doc,changed){
 const {position,normal}=geometry.attributes,n=doc.half*2/doc.step+1,rows=position.count/n,dirty=new Set();
 for(const c of changed)dirty.add(c).add(c+1).add(c+n).add(c+n+1);
 let first=position.count,last=-1;
 for(const i of dirty){
  if(i<0||i>=position.count)continue;
  const col=i%n,row=Math.floor(i/n);
  let dx=0,dy=0,dz=0;
  for(let z=Math.max(0,row-1);z<=Math.min(rows-2,row);z++)for(let x=Math.max(0,col-1);x<=Math.min(n-2,col);x++){
   const a=z*n+x,b=a+1,c=a+n,d=c+1;
   if(i!==d){dx+=position.getY(a)-position.getY(b);dy+=doc.step;dz+=position.getY(a)-position.getY(c);}
   if(i!==a){dx+=position.getY(c)-position.getY(d);dy+=doc.step;dz+=position.getY(b)-position.getY(d);}
  }
  const length=Math.sqrt(dx*dx+dy*dy+dz*dz);
  normal.setXYZ(i,dx/length,dy/length,dz/length);
  first=Math.min(first,i);last=Math.max(last,i);
 }
 uploadGrade(position,normal,first,last);
 // Heightfield updates are clamped to [-3, 21.5] metres.
 const span=(rows-1)*doc.step/2;
 geometry.boundingSphere.center.set(0,0,span-doc.half);
 geometry.boundingSphere.radius=Math.hypot(doc.half,span,22);
}

// Tile meshes share one position/normal buffer per road layer. Index those
// vertices once, by the heightfield cell under them. A blast or repair only
// touches the four adjacent cells of each modified terrain vertex.
export class RoadGrade{
 constructor(geometry,doc=null){
  const {position,normal}=geometry.attributes;
  this.position=position;this.normal=normal;
  this.cells=new Map();this.lifts=new Float32Array(position.count);
  for(let i=0;i<position.count;i++){
   const x=position.getX(i),z=position.getZ(i);
   const key=Math.floor((z+150)/2)*151+Math.floor((x+150)/2);
   if(!this.cells.has(key))this.cells.set(key,[]);
   this.cells.get(key).push(i);
   // Keep the original offsets, including tapered shoulders and crossings.
   this.lifts[i]=position.getY(i)-terrainHeight(doc,x,z);
  }
 }
 update(doc,changed){
  const {position,normal}=this;
  let first=position.count,last=-1;
  const apply=indices=>{
   if(!indices)return;
   for(const i of indices){
    const x=position.getX(i),z=position.getZ(i);
    position.setY(i,terrainHeight(doc,x,z)+this.lifts[i]);
    const dx=terrainHeight(doc,x-.2,z)-terrainHeight(doc,x+.2,z);
    const dz=terrainHeight(doc,x,z-.2)-terrainHeight(doc,x,z+.2);
    const length=Math.sqrt(dx*dx+.16+dz*dz);
    normal.setXYZ(i,dx/length,.4/length,dz/length);
    first=Math.min(first,i);last=Math.max(last,i);
   }
  };
  if(changed){
   for(const cell of changed)apply(this.cells.get(cell));
  }else for(const indices of this.cells.values())apply(indices);
  uploadGrade(position,normal,first,last);
 }
}

export class NatureSurface{
 constructor(root,ground,forest,lawnMaterial,natureManifest){
  this.lawnMaterial=lawnMaterial;
  this.root=root;this.ground=ground;this.forest=forest;this.flat=ground.geometry;this.flatMaterial=ground.material;
  this.details=new THREE.Group();this.details.name='Trails, lakes and country roads';root.add(this.details);
  const grass=ground.material.map.clone();grass.repeat.set(1,1);grass.needsUpdate=true;
  this.uniforms={natureForest:{value:materialTexture(371,[102,86,64])},natureRock:{value:materialTexture(567,[119,116,105])}};
  this.groundMaterial=new THREE.MeshStandardMaterial({map:grass,roughness:1,vertexColors:true});
  this.groundMaterial.onBeforeCompile=shader=>{
   Object.assign(shader.uniforms,this.uniforms);
   shader.vertexShader='attribute vec2 natureBlend; varying vec2 vNatureBlend; varying vec2 vNatureUV;\n'+shader.vertexShader;
   shader.vertexShader=shader.vertexShader.replace('#include <uv_vertex>','#include <uv_vertex>\nvNatureBlend=natureBlend; vNatureUV=uv;');
   shader.fragmentShader='uniform sampler2D natureForest; uniform sampler2D natureRock; varying vec2 vNatureBlend; varying vec2 vNatureUV;\n'+shader.fragmentShader;
   shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
    float forestWeight=vNatureBlend.x;
    #ifdef SL_MEADOW
     ${meadowTint}
     // Keep the installed meadow visible across the full terrain, blending
     // back into the existing wet bank and exposed rock materials.
     forestWeight*=mix(.08,1.,smoothstep(.84,.95,forestWeight));
    #endif
    diffuseColor.rgb=mix(diffuseColor.rgb,texture2D(natureForest,vNatureUV*2.1).rgb,forestWeight);
    diffuseColor.rgb=mix(diffuseColor.rgb,texture2D(natureRock,vNatureUV*1.65).rgb,vNatureBlend.y);`);
  };
  this.groundMaterial.customProgramCacheKey=()=> 'free-nature-terrain-v1';
  this.pathMaterial=new THREE.MeshStandardMaterial({map:materialTexture(923,[127,108,78]),alphaMap:edgeTexture(),transparent:true,alphaTest:.06,depthWrite:false,roughness:1,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-2});
  this.lakes=[];this.grades=[];this.vegetation=new VegetationView(root);
  this.roadMaterials={
   shoulder:new THREE.MeshStandardMaterial({map:materialTexture(1471,[127,119,105]),roughness:1}),
   asphalt:streetMaterial(),
   paint:roadPaint()
  };
  this.snowCover={value:0};
  snowSurface(this.roadMaterials.asphalt,this.snowCover,'street');
  for(const mat of [this.groundMaterial,this.pathMaterial,this.roadMaterials.shoulder,this.roadMaterials.paint])snowSurface(mat,this.snowCover);
  this.doc=null;
  this.assetReady=typeof document!=='undefined'?this.loadAssets(natureManifest):Promise.resolve();
  this.assetReady.catch(e=>console.warn('Gelände und Gras:',e.message));
 }
 // The hotel window may have started before the pack was available.
 // Wait for that read, then restore only missing assets from the entry plan.
 prepareAssets(manifest){
  this.assetReady=this.assetReady.then(async()=>{
   if(manifest?.grassField&&!this.grassField){
    this.installGrass(await loadGrassField(manifest.grassField));
   }
  },()=>this.loadAssets(manifest));
  this.assetReady.catch(e=>console.warn('Gelände und Gras:',e.message));
  return this.assetReady;
 }
 installGrass(pack){
  this.setGround(pack.ground);
  this.grassField=new GrassField(this.vegetation.root,pack,this.vegetation.uniforms,this.snowCover);
  this.groundMaterial.defines.SL_MEADOW=1;
  grassLawn(this.lawnMaterial,pack.ground);
  this.resetGrass();
 }
 setGround(grass){
  grass.repeat.set(2.5,2.5);this.groundMaterial.map.dispose();this.groundMaterial.map=grass;this.groundMaterial.needsUpdate=true;
 }
 async loadAssets(manifest){
  manifest??=await startupFetch('/assets/polyhaven/nature/manifest.json',r=>r.json(),
   {label:'Naturverzeichnis',attempts:3,timeoutMs:8000,maxBytes:2*1024*1024});
  const loader=new THREE.TextureLoader();
  const load=async(path,srgb=true)=>{
   if(typeof path!=='string'||!path.startsWith('/assets/polyhaven/nature/')||path.includes('..'))return null;
   try{const t=await loader.loadAsync(path);t.colorSpace=srgb?THREE.SRGBColorSpace:THREE.NoColorSpace;t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=4;return t;}catch{return null;}
  };
  const read=key=>load(manifest.textures?.[key]?.color);
  const [base,forest,rock,path,bark,barkNormal,leaf,pine]=await Promise.all([manifest.grassField?loadGrassField(manifest.grassField):read('grass'),read('forest'),read('rock'),read('path'),read('bark'),load(manifest.textures?.bark?.normal,false),load(manifest.foliage?.leaf),load(manifest.foliage?.pine)]);
  if(manifest.grassField)this.installGrass(base);
  else if(base)this.setGround(base);
  if(forest){this.uniforms.natureForest.value.dispose();this.uniforms.natureForest.value=forest;}
  if(rock){this.uniforms.natureRock.value.dispose();this.uniforms.natureRock.value=rock;}
  if(path){this.pathMaterial.map.dispose();this.pathMaterial.map=path;this.pathMaterial.needsUpdate=true;}
  this.forest.setNatureTextures?.({bark,barkNormal,leaf,pine});
 }
 set(doc,packet=null){
  // Preserve the current obstruction set when a full snapshot refreshes terrain.
  const boxes=this.vegetation.boxes,roads=this.vegetation.roads,layout=this.grassLayout;
  this.clear();this.doc=doc;this.grassLayout=layout;
  this.vegetation.setObstacles(boxes,roads);this.vegetation.set(doc);this.resetGrass();
  const visual=decodeTerrainVisual(doc,packet),g=terrainGeometry(doc,visual),p=g.attributes.position,blend=[];
  if(!visual)for(let i=0;i<p.count;i++){
   const x=p.getX(i),y=p.getY(i),z=p.getZ(i);
   const slope=Math.hypot(terrainHeight(doc,x+1,z)-terrainHeight(doc,x-1,z),terrainHeight(doc,x,z+1)-terrainHeight(doc,x,z-1))/2;
   const patch=.5+.28*Math.sin(x*.039+Math.cos(z*.051))+.17*Math.cos(z*.083-x*.022);
   const bank=(doc.lakes||[]).some(l=>Math.hypot((x-l.x)/l.rx,(z-l.z)/l.rz)<1.05&&y<l.level+.20);
   const forest=bank?.95:Math.max(0,Math.min(.84,patch*.9+(x<-25&&z<12&&z>-105?.17:0)));
   const rock=Math.max(bank?.16:0,Math.min(.96,(slope-.32)*1.6+Math.max(0,y-12)*.065));
   blend.push(forest,rock);
  }
  g.setAttribute('natureBlend',new THREE.Float32BufferAttribute(visual?visual.blend:blend,2));
  this.ground.geometry=g;this.ground.material=this.groundMaterial;this.ground.receiveShadow=true;
  this.trailMask=roadTrailMask(doc,roads.filter(r=>!r.town));
  this.updateTrails(this.townLots||[]);
  if(doc.roads?.length){
   const geometries=roadGeometry(doc);
   for(const [kind,geo] of Object.entries(geometries)){
    if(!geo.attributes.position.count){geo.dispose();continue;}
    this.grades.push(new RoadGrade(geo,doc));
    for(const tile of roadTiles(geo)){
     // Keep local culling and ray bounds valid through a cut or backfill.
     tile.boundingSphere.radius+=1;
     if(tile.boundingBox){tile.boundingBox.min.y-=1;tile.boundingBox.max.y+=1;}
     const mesh=new THREE.Mesh(tile,this.roadMaterials[kind]);mesh.name='Country roads / '+kind;
     mesh.receiveShadow=true;if(kind==='paint')noImpact(mesh);this.details.add(mesh);
    }
   }
  }
  const planes=new Map(),reflectionBudget={last:-Infinity};
  for(const lake of doc.lakes||[]){
   const geo=lakeGeometry(doc,lake);if(!geo.attributes.position.count){geo.dispose();continue;}
   const mesh=lakeReflector(geo,lake,planes,reflectionBudget,this);this.lakes.push(mesh);this.details.add(mesh);
  }
 }
 // Clip hiking paths against newly paved lanes and gardens, including
 // mid-session changes. Reuse the large country road index and rebuild
 // just the affected trail ribbons, never the whole landscape.
 updateTrails(lots){
  this.townLots=lots;
  if(!this.doc)return;
  const rects=[];
  for(const lot of lots){
   const [[x,,z],[w,,d]]=lot.bounds;
   rects.push({kind:'walk',x:x+w/2+lot.side*2.7,z:z+d/2,w:w+5.4,d});
   rects.push(...lot.roads.slice(0,lot.roadCount));
  }
  const key=JSON.stringify(rects);
  if(this.trailKey===key)return;
  this.trailKey=key;
  const mask=this.trailMask;
  const added=roadTrailMask({},rects);
  const merged=added.entries.length?{entries:added.entries,cell:mask.cell,cells:{
   get(k){const extra=added.cells.get(k);return extra?(mask.cells.get(k)||[]).concat(extra):mask.cells.get(k);}
  }}:mask;
  this.trails??=new Map();
  for(const path of this.doc.paths||[]){
   const state=this.trails.get(path),area=state?.area||new THREE.Box2().setFromPoints(path.map(p=>new THREE.Vector2(...p))).expandByScalar(3);
   const nearby=JSON.stringify(rects.filter(r=>r.x+r.w/2>=area.min.x&&r.x-r.w/2<=area.max.x&&r.z+r.d/2>=area.min.y&&r.z-r.d/2<=area.max.y));
   if(state?.nearby===nearby)continue;
   if(state?.mesh){
    state.mesh.removeFromParent();state.mesh.geometry.dispose();
    this.grades.splice(this.grades.indexOf(state.grade),1);
   }
   const record={area,nearby};this.trails.set(path,record);
   const geo=trailGeometry(this.doc,path,merged);
   if(!geo.attributes.position.count){geo.dispose();continue;}
   record.grade=new RoadGrade(geo,this.doc);
   this.grades.push(record.grade);geo.boundingSphere.radius+=1;
   const mesh=record.mesh=new THREE.Mesh(geo,this.pathMaterial);
   mesh.name='Hiking trail';mesh.receiveShadow=true;mesh.renderOrder=1;this.details.add(mesh);
  }
 }
 setObstacles(boxes,roads,layout){
  this.vegetation.setObstacles(boxes,roads);this.grassLayout=layout;this.resetGrass();
 }
 resetGrass(){
  if(!this.doc||!this.grassField)return;
  const {lawns=[],clear=[]}=this.grassLayout||{},plots=new Set(lawns);
  const boxes=this.vegetation.boxes.filter(box=>!plots.has(box)).concat(clear);
  this.grassField.reset(this.doc,meadowClearance(this.doc,boxes,this.vegetation.roads),lawns);
 }
 update(now,day,weather,horizon,lightDir,player,skyTop=horizon){
  for(const lake of this.lakes){
   if(!lake.isReflector)continue;
   const u=lake.material.uniforms;
   u.clock.value=(now/1000)%3600;u.daylight.value=day;u.storm.value=weather.storm||0;u.rain.value=weather.rain||0;
   u.skyColor.value.copy(horizon);u.skyTop.value.copy(skyTop);u.lightDir.value.copy(lightDir);
  }
  this.vegetation.update(now,player,weather,this.performance?.vegetation??1);
  this.snowCover.value=weather.cover||0;
  this.grassField?.update(player);
  const wet=Math.max(0,Math.min(1,weather.wetness??weather.rain??0));
  wetStreet(this.roadMaterials.asphalt,wet);
  this.roadMaterials.shoulder.color.setScalar(1-.20*wet);
 }
 clear(){
  if(this.ground.geometry!==this.flat)this.ground.geometry.dispose();
  this.ground.geometry=this.flat;this.ground.material=this.flatMaterial;
  for(const mesh of [...this.details.children]){mesh.geometry.dispose();mesh.removeFromParent();mesh.dispose?.();}
  this.trailKey=null;this.trails?.clear();this.trailMask=null;
  this.grassField?.clear();this.grassLayout=null;
  this.lakes.length=0;this.grades.length=0;this.vegetation.clear();this.doc=null;
 }
}

// Instanced three-dimensional foliage clusters. Unlike a solid green ball,
// individual crossed/angled leaf-bearing twigs create real gaps and silhouettes.
export function foliageCardTexture(pine=false){
 const n=192,data=new Uint8Array(n*n*4),r=random(pine?21731:87331);
 function line(x,y,ex,ey,width,c){
  const dx=ex-x,dy=ey-y,ll=dx*dx+dy*dy;
  for(let iy=Math.max(0,Math.floor(Math.min(y,ey)-width));iy<=Math.min(n-1,Math.ceil(Math.max(y,ey)+width));iy++)for(let ix=Math.max(0,Math.floor(Math.min(x,ex)-width));ix<=Math.min(n-1,Math.ceil(Math.max(x,ex)+width));ix++){
   const t=Math.max(0,Math.min(1,((ix-x)*dx+(iy-y)*dy)/Math.max(.001,ll)));
   if((ix-x-dx*t)**2+(iy-y-dy*t)**2<=width*width)data.set([...c,255],(iy*n+ix)*4);
  }
 }
 function leaf(x,y,length,width,angle,c){
  const a=Math.cos(angle),b=Math.sin(angle),rad=length+width;
  for(let iy=Math.max(0,Math.floor(y-rad));iy<=Math.min(n-1,Math.ceil(y+rad));iy++)for(let ix=Math.max(0,Math.floor(x-rad));ix<=Math.min(n-1,Math.ceil(x+rad));ix++){
   const u=((ix-x)*a+(iy-y)*b)/length,v=(-(ix-x)*b+(iy-y)*a)/width;
   if(u*u+Math.pow(Math.abs(v),1.65)<=1){
    const shade=.76+.24*(1-Math.abs(v))+.06*Math.sin(u*13+v*4);
    data.set(c.map(k=>Math.min(255,Math.round(k*shade))).concat(255),(iy*n+ix)*4);
   }
  }
 }
 line(96,7,98,180,1.4,[102,81,55]);
 if(pine){
  for(let k=0;k<30;k++){
   const y=18+k*5.2,x=96+Math.sin(k*.35)*3,spread=(1-k/37)*63;
   for(const side of [-1,1]){
    const ex=x+side*spread*(.64+r()*.34),ey=y+9+r()*14;
    line(x,y,ex,ey,1,[83,67,46]);
    for(let j=0;j<15;j++){
     const t=(j+1)/16,px=x+(ex-x)*t,py=y+(ey-y)*t;
     for(const s of [-1,1]){
      const len=7+r()*12;line(px,py,px+side*len*.55,py+s*len, .8,[51+Math.floor(r()*27),83+Math.floor(r()*32),43+Math.floor(r()*26)]);
     }
    }
   }
  }
 }else{
  for(let k=0;k<13;k++){
   const y=21+k*11.5;
   for(const side of [-1,1]){
    const x=96+side*(18+r()*30)*(1-k*.018),ey=y+10+r()*8;
    line(96,y,x,ey,1,[105,84,49]);
    for(let j=0;j<3;j++){
     const angle=side===1?.58+r()*.45:Math.PI-.58-r()*.45;
     const cx=x+side*(j*8+r()*4),cy=ey+j*4;
     const c=[54+Math.floor(r()*36),94+Math.floor(r()*45),37+Math.floor(r()*27)];
     leaf(cx,cy,12+r()*7,5+r()*5,angle,c);
    }
   }
  }
  leaf(97,175,14,8,Math.PI/2,[89,132,47]);
 }
 const tex=new THREE.DataTexture(data,n,n);tex.colorSpace=THREE.SRGBColorSpace;tex.magFilter=THREE.LinearFilter;tex.minFilter=THREE.LinearMipmapLinearFilter;tex.generateMipmaps=true;tex.anisotropy=4;tex.needsUpdate=true;return tex;
}
export function foliageCluster(pine=false,variant=0){
 const r=random(73019+variant*763+Number(pine)*491),pos=[],uv=[],colors=[],indices=[];
 const p=new THREE.Vector3(),u=new THREE.Vector3(),v=new THREE.Vector3(),q=new THREE.Quaternion(),e=new THREE.Euler(),tmp=new THREE.Vector3();
 function card(x,y,z,w,h,rx,ry,rz,tint){
  p.set(x,y,z);q.setFromEuler(e.set(rx,ry,rz));u.set(w*.5,0,0).applyQuaternion(q);v.set(0,h*.5,0).applyQuaternion(q);const a=pos.length/3;
  for(const [i,j] of [[-1,-1],[1,-1],[1,1],[-1,1]]){tmp.copy(p).addScaledVector(u,i).addScaledVector(v,j);pos.push(tmp.x,tmp.y,tmp.z);uv.push((i+1)*.5,(j+1)*.5);colors.push(tint,tint,tint*.97);}
  indices.push(a,a+1,a+2,a,a+2,a+3);
 }
 if(pine){
  for(let branch=0;branch<8;branch++){
   const a=branch*Math.PI/4+r()*.29,dx=Math.cos(a),dz=Math.sin(a);
   for(let j=0;j<7;j++){
    const t=.17+j*.115,x=dx*t,z=dz*t,y=.25-.58*t+(r()-.5)*.14;
    card(x,y,z,.50-.15*t,.71-.23*t,-1.12+r()*.42,a+Math.PI/2,(r()-.5)*.5,.78+r()*.22);
    if(j%2===0)card(x,y+.07,z,.35,.63,-.52,a+(r()-.5)*1.1,.2,.78+r()*.22);
   }
  }
 }else{
  for(let j=0;j<38;j++){
   const a=j*2.399963+r()*.5,y=(r()-.5)*1.5,rad=Math.sqrt(Math.max(0,1-y*y))*Math.sqrt(r())*.8,x=Math.cos(a)*rad,z=Math.sin(a)*rad;
   card(x,y,z,.69+r()*.24,.75+r()*.27,(r()-.5)*1.8,a,(r()-.5)*1.55,.77+r()*.23);
  }
 }
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));g.setIndex(indices);g.computeVertexNormals();g.computeBoundingSphere();return g;
}

// Quantize immutable foliage attributes only. Local coordinates are scaled
// into the signed normalized range; the instance compensates for that scale.
// Collision, deformable models and mutable damage buffers remain untouched.
export function quantizeFoliage(geometry){
 const p=geometry.attributes.position;
 let scale=1;
 for(const v of p.array)scale=Math.max(scale,Math.abs(v));
 geometry.userData.positionScale=scale;
 const pack=(name,ArrayType,max,divisor=1)=>{
  const a=geometry.attributes[name];if(!a)return;
  geometry.setAttribute(name,new THREE.BufferAttribute(ArrayType.from(a.array,v=>Math.round(Math.max(ArrayType===Uint16Array||ArrayType===Uint8Array?0:-1,Math.min(1,v/divisor))*max)),a.itemSize,true));
 };
 pack('position',Int16Array,32767,scale);pack('normal',Int16Array,32767);
 pack('uv',Uint16Array,65535);pack('color',Uint8Array,255);
 geometry.computeBoundingBox();geometry.computeBoundingSphere();return geometry;
}
