import * as THREE from 'three';
import {RoadGrade} from './free_nature.js';
import {streetMaterial,wetStreet,snowSurface,roadPaint} from './street_finish.js';

// Keep the existing village atlas and worker environment stable while the
// builders walk, carry timber or change the completion of their current job.
const EMPTY=[],combined=new WeakMap();
export function withTownStreets(base,townGrowth,parking){
 base=base||EMPTY;
 if(!townGrowth?.length&&!parking?.length)return base;
 const last=combined.get(base),prior=last?.rows;
 let count=0,same=!!prior;
 for(const site of townGrowth||EMPTY)for(let i=0;i<site.roadCount;i++){
  const r=site.roads[i],p=prior?.[base.length+count];
  count++;
  if(!p?.town||r.x!==p.x||r.z!==p.z||r.w!==p.w||r.d!==p.d||r.joinZ!==p.joinZ)same=false;
 }
 // The server supplies cardinal, world-aligned footprints. Use the same
 // rectangles for the pavement, both prediction paths and vegetation.
 for(const bay of parking||EMPTY){
  const [[x,,z],[w,,d]]=bay.bounds,p=prior?.[base.length+count];
  count++;
  if(p?.kind!=='parking'||p.x!==x+w/2||p.z!==z+d/2||p.w!==w||p.d!==d||p.yaw!==bay.yaw||!!p.garage!==(bay.kind==='garage'))same=false;
 }
 if(!count)return base;
 if(same&&prior.length===base.length+count)return prior;
 const rows=base.slice();
 for(const site of townGrowth||EMPTY)for(let i=0;i<site.roadCount;i++){
  const {x,z,w,d,joinZ}=site.roads[i];
  rows.push({x,z,w,d,kind:'street',town:true,...(joinZ==null?{}:{joinZ})});
 }
 for(const bay of parking||EMPTY){
  const [[x,,z],[w,,d]]=bay.bounds;
  rows.push({x:x+w/2,z:z+d/2,w,d,kind:'parking',yaw:bay.yaw,garage:bay.kind==='garage'});
 }
 combined.set(base,{rows});
 return rows;
}

// The spur crosses the gravel shoulder of the village-south road. Ease
// down to the country asphalt height above existing hiking trails (.065).
const MAIN_X=-65;
function lift(x,z){
 const t=THREE.MathUtils.clamp((4.8-Math.abs(x-MAIN_X))/1.1,0,1);
 return .085+.018*t*Math.max(0,Math.min(1,(13-z)/4));
}

// One indexed mesh per finish. A quarter-metre grid lets new streets sink
// into the existing terrain cuts and rise back up when a crater is repaired.
class Panels{
 constructor(){this.pos=[];this.colors=[];this.uv=[];this.indices=[];}
 panel(x0,x1,z0,z1,y,tint,level=null){
  const n=Math.max(1,Math.ceil((x1-x0)*4)),m=Math.max(1,Math.ceil((z1-z0)*4));
  for(let j=0;j<=m;j++)for(let i=0;i<=n;i++){
   const x=x0+(x1-x0)*i/n,z=z0+(z1-z0)*j/m,k=this.pos.length/3;
   const shade=typeof tint==='function'?tint(x,z):tint;
   const base=typeof level==='function'?level(x,z):level??lift(x,z);
   this.pos.push(x,base+y,z);this.uv.push(x/5,-z/5);
   if(Array.isArray(shade))this.colors.push(...shade);
   else this.colors.push(shade,shade,shade);
   if(i<n&&j<m)this.indices.push(k,k+n+1,k+1,k+1,k+n+1,k+n+2);
  }
 }
 finish(){
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(this.pos,3));
  g.setAttribute('color',new THREE.Float32BufferAttribute(this.colors,3));
  g.setAttribute('uv',new THREE.Float32BufferAttribute(this.uv,2));
  g.setIndex(this.indices);g.computeVertexNormals();g.computeBoundingSphere();
  g.boundingSphere.radius+=2;
  return g;
 }
}

function edge(trim,paint,horizontal,a,b,line,sign){
 const strip=(batch,start,end,inside,outside,height,tint)=>{
  const p=line+inside*sign,q=line+outside*sign,lo=Math.min(p,q),hi=Math.max(p,q);
  if(horizontal)batch.panel(start,end,lo,hi,height,tint);
  else batch.panel(lo,hi,start,end,height,tint);
 };
 // Narrow cast channels, concrete stones and occasional grated drains.
 // The curb is flush enough for drivers to roll into a front yard.
 strip(trim,a,b,-.12,.16,.002,.10);
 for(let start=a;start<b-.04;start+=1){
  const end=Math.min(start+1,b);
  strip(trim,start+.01,end-.01,0,.16,.028,.37+.04*Math.sin(13*start));
 }
 strip(paint,a,b,-.25,-.19,.006,.84);
 for(let t=Math.ceil((a+.3)/9)*9;t<b-.3;t+=9){
  strip(trim,t-.24,t+.24,-.17,-.01,.006,.035);
  for(let slot=-3;slot<=3;slot++)strip(trim,t+slot*.06-.013,t+slot*.06+.013,-.16,-.02,.010,.20);
 }
}

// Share the three finish batches across all the parking spaces.
// Paint in bay-local coordinates so the P faces the approaching driver.
function parkingBay(bay,asphalt,trim,paint){
 const {x,z,w,d,yaw}=bay,c=Math.round(Math.cos(yaw)),s=Math.round(Math.sin(yaw));
 const half=(c?w:d)/2,end=(c?d:w)/2;
 function rect(batch,x0,x1,z0,z1,y,tint){
  const ax=x+c*x0+s*z0,bx=x+c*x1+s*z1,az=z-s*x0+c*z0,bz=z-s*x1+c*z1;
  batch.panel(Math.min(ax,bx),Math.max(ax,bx),Math.min(az,bz),Math.max(az,bz),y,tint,.085);
 }
 rect(asphalt,-half,half,-end,end,0,.92);
 for(const sign of [-1,1]){
  rect(trim,sign*half,sign*(half-.09),-end,end,.001,.34);
  rect(trim,-half+.09,half-.09,sign*end,sign*(end-.09),.001,.34);
  rect(paint,sign*(half-.17),sign*(half-.25),-end+.17,end-.17,.005,.93);
  rect(paint,-half+.25,half-.25,sign*(end-.17),sign*(end-.25),.005,.93);
 }
 // A flush blue panel under the white stencil retains contrast in snow.
 const p=-end+1.12;
 rect(asphalt,-.54,.54,p-.61,p+.61,.002,[.09,.52,2.9]);
 const stroke=(x0,x1,z0,z1)=>rect(paint,x0,x1,p+z0,p+z1,.006,1);
 stroke(-.27,-.12,-.43,.43);
 stroke(-.12,.21,-.43,-.29);
 stroke(-.12,.21,-.05,.09);
 stroke(.15,.29,-.29,-.05);
}

function streetBatches(rows){
 const asphalt=new Panels(),trim=new Panels(),paint=new Panels();
 const roads=rows.filter(r=>r.kind==='street');
 for(const r of rows)if(r.kind==='parking')parkingBay(r,asphalt,trim,paint);
 // Split at property lines so elbow overlaps are drawn only once and a
 // connected segment never leaves a stripe or curb across the carriageway.
 const rects=roads.map(({x,z,w,d})=>[x-w/2,z-d/2,x+w/2,z+d/2]);
 const cuts=(axis,extra=[])=>Array.from(new Set(rects.flatMap(r=>[r[axis],r[axis+2]]).concat(extra)
  .map(v=>Math.round(v*1000)/1000))).sort((a,b)=>a-b);
 const xs=cuts(0,[MAIN_X-3,MAIN_X+3]),zs=cuts(1);
 const at=(x,z)=>rects.findIndex(r=>x>r[0]&&x<r[2]&&z>r[1]&&z<r[3]);
 for(let i=1;i<xs.length;i++)for(let j=1;j<zs.length;j++){
  const x0=xs[i-1],x1=xs[i],z0=zs[j-1],z1=zs[j],x=(x0+x1)/2,z=(z0+z1)/2;
  const r=roads[at(x,z)];
  if(!r||(Math.abs(x-MAIN_X)<3&&z<9))continue;
  const horizontal=r.w>=r.d;
  // Tuck new spurs under the existing asphalt (.085) but above its
  // shoulder (.074). Do not stripe or kerb across the traffic lanes.
  const join=r.joinZ;
  const grade=join==null?null:(px,pz)=>lift(px,pz)-.006*THREE.MathUtils.clamp((6-Math.abs(pz-join))/2,0,1);
  asphalt.panel(x0,x1,z0,z1,0,(px,pz)=>{
   const cross=Math.abs(horizontal?pz-r.z:px-r.x),track=Math.abs(cross-1.26)-.75;
   return 1-.17*Math.exp(-track*track*23)-.3*Math.exp(-Math.abs(cross-2.6)*7);
  },grade);
  for(const sign of [-1,1]){
   const X=sign<0?x0:x1,Z=sign<0?z0:z1;
   if((join==null||Math.abs(Z-join)>4.8)&&at(x,Z+sign*.001)<0)edge(trim,paint,true,x0,x1,Z,sign);
   if(Math.abs(X-MAIN_X)===3&&z<9){
    // Give way at the main road, marking only the outgoing lane.
    const u=X-sign*.42,v=X-sign*.70;
    paint.panel(Math.min(u,v),Math.max(u,v),sign>0?z+.06:z0+.34,sign>0?z1-.34:z-.06,.005,.99);
   }else if(at(X+sign*.001,z)<0){
    const a=join!=null&&z>join?Math.max(z0,join+4.8):z0;
    const b=join!=null&&z<join?Math.min(z1,join-4.8):z1;
    if(b>a)edge(trim,paint,false,a,b,X,sign);
   }
  }
 }
 return [asphalt,trim,paint];
}

// Only adjoining street segments affect each other's curbs. Keep unrelated
// districts and parking meshes intact when the crew paves another section.
function districts(rows){
 const streets=[],parking=[];
 const touches=(r,s)=>Math.abs(r.x-s.x)<(r.w+s.w)/2+.001&&Math.abs(r.z-s.z)<(r.d+s.d)/2+.001;
 for(const r of rows){
  if(r.garage)continue;
  if(r.kind==='parking'){parking.push(r);continue;}
  const group=[r];
  for(let i=streets.length-1;i>=0;i--){
   if(!streets[i].some(s=>touches(r,s)))continue;
   group.push(...streets[i]);streets.splice(i,1);
  }
  streets.push(group);
 }
 if(parking.length)streets.push(parking);
 return streets;
}

export class TownStreets{
 constructor(scene){
  this.scene=scene;this.base=[];this.rows=this.base;this.grades=[];this.snow={value:0};this.batches=new Map();
 }
 sync(townGrowth,parking){
  const rows=withTownStreets(this.base,townGrowth,parking);
  if(this.rows===rows)return;
  this.rows=rows;
  if(!rows.length){this.release();return;}
  if(!this.root){
   this.root=new THREE.Group();this.root.name='Residential streets';this.scene.add(this.root);
   this.finishes=[this.asphalt=streetMaterial(),new THREE.MeshStandardMaterial({roughness:.89}),roadPaint()];
   this.finishes.forEach((m,i)=>{m.vertexColors=true;snowSurface(m,this.snow,i===0?'street':'ground');});
  }
  const remaining=this.batches,fresh=[];
  this.batches=new Map();this.grades.length=0;
  for(const district of districts(rows)){
   const key=JSON.stringify(district);
   let group=remaining.get(key);
   if(group)remaining.delete(key);
   else{
    group=[];
    streetBatches(district).forEach((panel,i)=>{
     if(!panel.indices.length)return;
     const geometry=panel.finish(),mesh=new THREE.Mesh(geometry,this.finishes[i]);
     mesh.receiveShadow=true;mesh.userData.noImpact=i!==0;
     const grade=new RoadGrade(geometry);
     this.root.add(mesh);group.push({mesh,grade});fresh.push(grade);
    });
   }
   this.batches.set(key,group);
   for(const {grade} of group)this.grades.push(grade);
  }
  for(const group of remaining.values())for(const {mesh} of group){mesh.removeFromParent();mesh.geometry.dispose();}
  // The chosen sites are flat. On a stage change sample only pre-existing
  // edits under the new meshes, preserving damage during construction.
  if(this.doc){
   const heights=this.doc.heights,n=2*this.doc.half/this.doc.step+1;
   const changed=new Set();
   for(const grade of fresh)for(const k of grade.cells.keys()){
    if(heights[k]||heights[k+1]||heights[k+n]||heights[k+n+1])changed.add(k);
   }
   if(changed.size)for(const grade of fresh)grade.update(this.doc,changed);
  }
 }
 setTerrain(doc,changed=null){
  this.doc=doc;
  if(doc)for(const grade of this.grades)grade.update(doc,changed);
 }
 update(player,now,radius,weather){
  if(!this.root)return;
  if(player&&Number.isFinite(radius)){
   this.root.visible=this.rows.some(r=>Math.abs(player.x-r.x)<radius+r.w/2&&Math.abs(player.z-r.z)<radius+r.d/2);
  }
  if(!this.root.visible)return;
  this.snow.value=weather?.cover||0;
  wetStreet(this.asphalt,weather?.wetness);
 }
 release(){
  if(!this.root)return;
  this.root.removeFromParent();
  for(const mesh of this.root.children)mesh.geometry.dispose();
  for(const material of this.finishes)material.dispose();
  this.batches.clear();this.finishes=null;
  this.grades.length=0;this.root=null;this.asphalt=null;
 }
 clear(){this.release();this.rows=this.base;this.doc=null;}
}
