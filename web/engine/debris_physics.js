import * as THREE from 'three';

// Short-lived contacts stay on the rendering client. Large resting obstacles
// come from the authoritative collision grid (see world_rubble.py).
const worlds=new WeakMap();
export function setDebrisWorld(scene,sample){
 if(sample)worlds.set(scene,sample);else worlds.delete(scene);
}
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(v,hi));
const axes=['x','y','z'];
const normal=new THREE.Vector3(),delta=new THREE.Vector3();
const bucket=(x,y,z)=>x+z*1024+y*1048576;

// Sweep the centre against expanded boxes, so thin walls remain solid at
// low frame rates. Ignore an initial overlap with the source wall.
function sweep(body,obstacles){
 const {p,previous,r,velocity}=body;
 let hit=1,index=-1,side=0;
 next:for(const row of obstacles){
  if(row.collisionInactive||row.hp<=0||!row.bounds)continue;
  const [lo,size]=row.bounds;
  let enter=0,exit=hit,face=-1,sign=0;
  for(let k=0;k<3;k++){
   const a=axes[k],x=previous[a],dx=p[a]-x,l=lo[k]-r,h=lo[k]+size[k]+r;
   if(Math.abs(dx)<1e-8){
    if(x<l||x>h)continue next;
   }else{
    const near=((dx>0?l:h)-x)/dx,far=((dx>0?h:l)-x)/dx;
    if(near>=enter){enter=near;face=k;sign=dx>0?-1:1;}
    exit=Math.min(exit,far);
    if(exit<enter)continue next;
   }
  }
  if(face!==-1&&enter<=hit){hit=enter;index=face;side=sign;}
 }
 if(index===-1)return;
 const axis=axes[index];
 p[axis]=previous[axis]+(p[axis]-previous[axis])*hit+side*.002;
 if(velocity[axis]*side<0)velocity[axis]*=-.25;
}

function resolve(a,b){
 delta.subVectors(a.p,b.p);
 const r=a.r+b.r,d2=delta.lengthSq();
 if(d2>=r*r)return;
 const d=Math.sqrt(d2);
 if(d<1e-6)normal.set(1,0,0);else normal.copy(delta).multiplyScalar(1/d);
 const share=1/(a.inv+b.inv);
 const separation=(r-d)*share*.86;
 a.p.addScaledVector(normal,separation*a.inv);
 b.p.addScaledVector(normal,-separation*b.inv);
 const incoming=delta.subVectors(a.velocity,b.velocity).dot(normal);
 if(incoming<0){
  const impulse=-1.24*incoming*share;
  a.velocity.addScaledVector(normal,impulse*a.inv);
  b.velocity.addScaledVector(normal,-impulse*b.inv);
 }
}

// A frame can supply analytical transforms (facades) or integrated position
// and velocity (chips). Keep only the contact correction for analytical paths.
export class DebrisContacts{
 constructor(){
  this.bodies=new Map();this.active=[];this.grid=new Map();this.frame=0;
 }
 begin(dt){
  this.dt=Number.isFinite(dt)?clamp(dt,0,.1):0;
  this.frame++;this.active.length=0;this.grid.clear();
 }
 add(id,matrix,radius,inverseMass=1){
  this.addPosition(id,matrix,radius,inverseMass);
 }
 addPosition(id,target,radius,inverseMass=1,velocity=null){
  if(!this.dt||this.active.length>=256||!(radius>.004))return;
  let b=this.bodies.get(id);
  if(!b){
   b={id,p:new THREE.Vector3(),previous:new THREE.Vector3(),velocity:new THREE.Vector3(),offset:new THREE.Vector3(),baseline:new THREE.Vector3()};
   this.bodies.set(id,b);
  }
  b.target=target;b.r=clamp(radius,.01,.95);b.inv=clamp(inverseMass,.01,100);
  if(target.isMatrix4)b.p.setFromMatrixPosition(target);else b.p.copy(target);
  if(!Number.isFinite(b.p.x+b.p.y+b.p.z))return;
  const fresh=b.frame!==this.frame-1;
  b.frame=this.frame;
  if(fresh){b.previous.copy(b.p);b.offset.setScalar(0);b.velocity.setScalar(0);}
  b.external=velocity;
  if(velocity)b.velocity.copy(velocity);
  else{
   b.baseline.copy(b.p);
   b.p.addScaledVector(b.offset,Math.exp(-this.dt*1.35));
   b.velocity.subVectors(b.p,b.previous).multiplyScalar(1/Math.max(.002,this.dt));
  }
  this.active.push(b);
 }
 solve(root){
  if(!this.active.length)return;
  let sample;
  for(let node=root;node&&!sample;node=node.parent)sample=worlds.get(node);
  const grid=this.grid;
  // One-metre-radius proxies at most. A pair can only meet in the
  // same two-metre cell or one of its 26 immediate neighbours.
  let budget=4200;
  for(const a of this.active){
   const x=Math.floor(a.p.x/2),y=Math.floor(a.p.y/2),z=Math.floor(a.p.z/2);
   outer:for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)for(let k=-1;k<=1;k++){
    for(let b=grid.get(bucket(x+i,y+j,z+k));b;b=b.next){
     if(--budget<0)break outer;
     resolve(a,b);
    }
   }
   const key=bucket(x,y,z);
   a.next=grid.get(key);grid.set(key,a);
  }
  for(const b of this.active){
   const {p,previous,velocity}=b;
   if(sample){
    const env=sample(p,previous);
    if(env.rows)sweep(b,env.rows);
    if(!b.external&&Number.isFinite(env.floor)&&p.y<env.floor+b.r*.55){
     p.y=env.floor+b.r*.55;
     if(velocity.y<0)velocity.y*=-.23;
    }
   }
   if(b.external)b.external.copy(velocity);
   else b.offset.subVectors(p,b.baseline).clampLength(0,2.4);
   previous.copy(p);
   if(b.target.isMatrix4)b.target.setPosition(p);else b.target.copy(p);
  }
 }
 clear(){this.bodies.clear();this.grid.clear();this.active.length=0;}
}

// Cache a small set of scene boxes per occupied cell, not a world scan per
// chip. Moving cars are added at most once per occupied cell per frame.
export function debrisEnvironment(view,nearby){
 const cache=new Map(),sample={rows:[],floor:0};
 let source=null,stamp=-1;
 return (p,prev)=>{
  const rows=view.groundRows;
  if(rows!==source||stamp!==view.debrisFrame){
   cache.clear();source=rows;stamp=view.debrisFrame;
  }
  const x=Math.floor(p.x/4)*4+2,z=Math.floor(p.z/4)*4+2,key=x*1024+z;
  let solids=cache.get(key);
  if(!solids){
   solids=[];
   const local=rows?.length?nearby(rows,x,z,6):[];
   for(const row of local){
    if(row.collisionInactive||row.hp<=0)continue;
    for(const piece of row.pieces||[row]){
     if(!piece.bounds)continue;
     const [a,s]=piece.bounds;
     if(a[0]<x+6&&a[0]+s[0]>x-6&&a[2]<z+6&&a[2]+s[2]>z-6)solids.push(piece);
    }
   }
   for(const car of view.traffic?.cars?.values()||[]){
    const q=car.root.position,r=car.row;
    if(!car.root.visible||Math.abs(x-q.x)>10||Math.abs(z-q.z)>10)continue;
    const c=Math.abs(Math.cos(car.root.rotation.y)),s=Math.abs(Math.sin(car.root.rotation.y));
    const w=r.width||1.8,d=r.length||4.4,h=r.height||1.45;
    const dx=w*c+d*s,dz=w*s+d*c;
    solids.push({bounds:[[q.x-dx/2,q.y,q.z-dz/2],[dx,h,dz]]});
   }
   cache.set(key,solids);
  }
  sample.rows=solids;sample.floor=view.effects.fragmentHeight(p.x,p.z);
  return sample;
 };
}

// One instanced batch for the heavy plates that remain until a repair.
// The local pile is built inside the same metre bounds as its server solid.
export class RestingDebris{
 constructor(scene){this.scene=scene;this.key='';}
 clear(){
  const m=this.mesh;
  if(m){m.removeFromParent();m.dispose();m.geometry.dispose();m.material.dispose();}
  this.mesh=null;this.key='';
 }
 sync(rows=[]){
  const key=rows.map(r=>r.id).join('|');
  if(key===this.key)return false;
  this.clear();
  if(!rows.length)return true;
  this.key=key;
  const geometry=new THREE.BoxGeometry(1,1,1,2,1,2),a=geometry.attributes.position;
  for(let i=0;i<a.count;i++){
   const x=a.getX(i),y=a.getY(i),z=a.getZ(i);
   const broken=Math.sin(x*147+z*13+y*11);
   a.setXYZ(i,x*(.92+.08*broken),y*(.91-.09*broken),z*(.93-.07*broken));
  }
  geometry.computeVertexNormals();
  const pile=this.mesh=new THREE.InstancedMesh(geometry,new THREE.MeshStandardMaterial({roughness:.98,flatShading:true}),rows.length*24);
  pile.name='Schwere Trümmer';pile.receiveShadow=pile.castShadow=true;
  const obj=new THREE.Object3D(),color=new THREE.Color();
  let n=0;
  for(const {bounds:[[x,y,z],[w,h,d]],id} of rows){
   let seed=1;
   for(const c of id)seed=Math.imul(seed,31)+c.charCodeAt(0);
   const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)>>>8)/16777216;
   for(let i=0;i<24;i++){
    const slab=i<4,bar=i>=20;
    const u=slab?.5:random(),v=slab?.5:random();
    const height=slab?(i+.52)*.24:bar?.74:random()*.41+.14;
    obj.position.set(x+w*(.08+.84*u),y+height*h,z+d*(.08+.84*v));
    obj.scale.set(slab?w*(1.04-i*.105):bar?w*.29:w*(.08+.18*random()),
     slab?h*.285:bar?.031:h*(.14+.26*random()),slab?d*(1.04-i*.05):bar?.027:d*.28);
    obj.rotation.set((random()-.5)*(slab?.18:1.2),(random()-.5)*(slab?.29:3),(random()-.5)*(slab?.19:1.48));
    obj.updateMatrix();pile.setMatrixAt(n,obj.matrix);
    pile.setColorAt(n++,color.setHex(bar?0x56352a:slab?0x887f73:i%4?0x574e46:0x964f37).multiplyScalar(.48+random()*.63));
   }
  }
  this.scene.add(pile);return true;
 }
}
