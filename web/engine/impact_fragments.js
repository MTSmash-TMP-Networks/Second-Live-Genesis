import {DebrisContacts} from './debris_physics.js';
import * as THREE from 'three';

// Only surface data from the simulation can start a spray. In particular a
// rocket can have an explosion point even if its entire flight missed.
export function impactMaterial(shot){
 if(['avatar','player','npc','driver','air'].includes(shot.target)||shot.driverHit||shot.playerHit||shot.npcHit||shot.tireHit)return null;
 const hit=shot.worldDamage,surface=shot.explosion?.surface??shot.surface;
 if(!surface&&!hit&&shot.target!=='vehicle')return null;
 const name=String(surface||hit?.id||'').toLowerCase();
 if(/^(air|npc|player|avatar|driver|water|sky)$/.test(name))return null;
 if(/volley-net/.test(name))return null;
 if(/glass|pane\b|window|windshield/.test(name))return 'glass';
 if(shot.target==='vehicle'||name==='vehicle'||hit?.kind==='vehicle'||hit?.kind==='serviceVehicle')return 'vehicle';
 if(hit?.kind==='tree'||/wood|\btree|bench|planter|chair|cabinet|table|plank|lounger|sofa|hangar-crates/.test(name))return 'wood';
 if(/terrain|grass|dirt|gravel|sand/.test(name))return 'earth';
 if(/metal|signal|fence|lamp|bridge-rail|gate|sign-post|hydrant|crane|radar|site-equipment|harbor-street|umbrella|volley-post/.test(name))return 'metal';
 return 'stone';
}

// Each draw uses the same chipped cross section, with a different scale,
// orientation and tint per fragment. Bevel the edges to catch glancing light.
function chip(type){
 const glass=type==='glass',rock=type==='stone';
 const shape=new THREE.Shape();
 const outline=glass?[[-.5,-.35],[-.12,.5],[.5,-.14],[.04,-.5]]:
   rock?[[-.52,-.26],[-.19,.46],[.28,.37],[.49,.18],[.25,-.49],[-.14,-.38]]:
   [[-.5,.32],[-.25,.5],[.29,.43],[.5,.08],[.23,-.5],[-.38,-.35]];
 shape.moveTo(...outline[0]);
 for(const [x,y] of outline.slice(1))shape.lineTo(x,y);
 shape.closePath();
 const g=new THREE.ExtrudeGeometry(shape,{depth:.8,bevelSegments:1,bevelThickness:.1,bevelSize:.045});
 // Local Y is thickness. Both broad faces can settle against the floor.
 g.translate(0,0,-.4).rotateX(-Math.PI/2);
 const p=g.attributes.position,colors=new Float32Array(p.count*3);
 for(let i=0;i<p.count;i++){
  const x=p.getX(i),y=p.getY(i),z=p.getZ(i);
  if(rock){p.setX(i,x+.21*y);if(y>0)p.setY(i,y*(.79+.61*z-.27*x));}
  if(type==='metal')p.setY(i,y*.4+1.5*Math.max(0,x+.02)-.25);
  // Darken the recessed lower bevel, including on low shadow settings.
  colors.fill(.79+.39*y+.08*x,i*3,i*3+3);
 }
 g.setAttribute('color',new THREE.BufferAttribute(colors,3));
 g.computeVertexNormals();
 return g;
}

const profiles={
 stone:{limit:72,colors:[0xaca393,0x6b6661,0x807972,0xb3a99a,0x914f37],bounce:.26,drag:.36},
 wood:{limit:40,colors:[0x92633d,0xc4955d,0x4c3424,0xad7746],bounce:.32,drag:.74},
 glass:{limit:52,colors:[0xafe9ef,0xe2fbff,0x80b6c4,0x598490],bounce:.19,drag:.92},
 metal:{limit:36,colors:[0x817d76,0x31343b,0x9ca5ae,0x493b31],bounce:.41,drag:.43}
};
const earth=[0x554636,0x403225,0x756653,0x796447];
const flat=()=>0;
const height=(sample,x,z)=>{const y=sample(x,z);return Number.isFinite(y)?y:0;};
function batch(type,profile){
 const glass=type==='glass',metal=type==='metal';
 const material=new THREE.MeshStandardMaterial({vertexColors:true,roughness:glass?.13:metal?.36:.96,
  metalness:metal?.58:.02,transparent:glass,opacity:glass?.72:1,depthWrite:!glass});
 const mesh=new THREE.InstancedMesh(chip(type),material,profile.limit);
 mesh.count=0;mesh.visible=false;mesh.frustumCulled=false;mesh.receiveShadow=true;
 mesh.name='Impact · '+type;mesh.userData.noImpact=true;
 mesh.setColorAt(0,new THREE.Color());
 mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
 mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
 return {mesh,profile,cursor:0,states:Array.from({length:profile.limit},()=>({
  pose:new THREE.Object3D(),velocity:new THREE.Vector3(),spin:new THREE.Vector3(),scale:new THREE.Vector3()
 }))};
}

// A bounded pool shared by all players in one Free World view. No per-shot
// geometry allocations, rigid-body registrations or timers. This transient
// layer resolves local contacts without changing the server structural state.
export class ImpactFragments{
 constructor(scene){
  this.scene=scene;this.root=new THREE.Group();this.root.name='Impact fragments';
  this.root.userData.noImpact=true;
  this.batches={};this.ink=new THREE.Color();
  for(const [type,profile] of Object.entries(profiles)){
   const b=this.batches[type]=batch(type,profile);
   this.root.add(b.mesh);(scene.prepareBlastMarks??=[]).push(b.mesh);
  }
  this.contacts=new DebrisContacts();this.layers=Object.values(this.batches);this.active=false;
 }
 emit(material,point,axis,heavy,ground=flat,age=0){
  if(age>.55||!['stone','wood','metal','glass','earth','vehicle'].includes(material))return;
  const {x,y,z}=point;
  let seed=Math.floor((x*73.1+y*67.7+z*13.9+axis.x*1.41+axis.z*3.1)*7919);
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const count=heavy?46:material==='glass'?11:6;
  const direction=Math.atan2(-axis.z,-axis.x),outward=Math.hypot(axis.x,axis.z);
  const floor=height(ground,x,z);
  for(let i=0;i<count;i++){
   // Glass and torn body panels break off together. A masonry burst also
   // dislodges a few pieces of reinforcement among the heavier fragments.
   const type=material==='vehicle'?(i%3?'metal':'glass'):material==='earth'?'stone':
    material==='stone'&&heavy&&i%8===7?'metal':material;
   const b=this.batches[type],{mesh,states,profile}=b;
   b.spawned=true;
   const index=mesh.count<states.length?mesh.count++:b.cursor++%states.length;
   const s=states[index],p=s.pose;
   this.contacts.bodies.delete(s);
   const size=(heavy?.065:.013)+(heavy?.48:.071)*random()**2;
   const len=type==='wood'?1.72:type==='metal'?1.16:type==='glass'?.77:1;
   const width=type==='wood'?.26:.48+.5*random();
   const thick=type==='stone'?.39+random()*.33:type==='glass'?.038:.13;
   s.scale.set(size*len,size*thick,size*width);p.scale.copy(s.scale);
   const soil=material==='earth',spread=soil||outward<.15?Math.PI:1.44;
   const a=direction+spread*(2*random()-1),rx=Math.cos(a),rz=Math.sin(a);
   const offset=.03+random()*(heavy?.39:.065);
   p.position.set(x+rx*offset,Math.max(y+offset*(random()-.5),floor+size*.6),z+rz*offset);
   p.rotation.set((random()-.5)*Math.PI,a,(random()-.5)*Math.PI,'YXZ');
   const fast=(heavy?1.64:1)*(1-size*.65),v=(.9+random()*4.6)*fast;
   s.velocity.set(rx*v,((heavy?1.7:.4)+random()*(heavy?5:1.8)-axis.y*.75)*fast,rz*v);
   const turn=(.6+random())*10*fast;
   s.spin.set((random()-.5)*turn,(random()-.5)*turn,(random()-.5)*turn);
   s.ground=ground;s.rest=false;s.bounces=0;s.ttl=(heavy?6:3)+random()*2-age;
   s.fade=.42+random()*.36;
   const palette=soil?earth:profile.colors;
   mesh.setColorAt(index,this.ink.setHex(palette[Math.floor(random()*palette.length)]).multiplyScalar(.69+random()*.54));
   if(age>0)this.advance(s,profile,age);
   p.updateMatrix();mesh.setMatrixAt(index,p.matrix);
   mesh.visible=true;
  }
  for(const b of this.layers)if(b.spawned){
   b.spawned=false;
   b.mesh.instanceMatrix.needsUpdate=b.mesh.instanceColor.needsUpdate=true;
  }
  if(!this.active)this.scene.add(this.root);
  this.active=true;
 }
 advance(s,profile,dt){
  const {pose,spin,velocity:v,scale}=s,p=pose.position,r=pose.rotation;
  // Limit substeps after a stall. Integrate vertical acceleration exactly
  // within the step, then damp the velocity at the sampled contact plane.
  const steps=Math.min(8,Math.ceil(dt*45)),h=dt/steps;
  const drag=Math.exp(-profile.drag*h);
  for(let j=0;j<steps&&!s.rest;j++){
   p.x+=v.x*h;p.z+=v.z*h;p.y+=v.y*h-4.905*h*h;
   v.y-=9.81*h;v.x*=drag;v.z*=drag;
   r.set(r.x+spin.x*h,r.y+spin.y*h,r.z+spin.z*h);
   const floor=height(s.ground,p.x,p.z)+.002+scale.y*.5;
   if(p.y>floor)continue;
   p.y=floor;
   const impact=-v.y;
   v.y=Math.max(0,impact)*profile.bounce;v.x*=.57;v.z*=.57;
   spin.multiplyScalar(.52);
   if(++s.bounces>=4||v.y<.46){
    s.rest=true;s.baseY=floor-scale.y*.5;
    // Lay the broad side flush with the terrain, retaining the final yaw.
    const dx=height(s.ground,p.x-.12,p.z)-height(s.ground,p.x+.12,p.z);
    const dz=height(s.ground,p.x,p.z-.12)-height(s.ground,p.x,p.z+.12);
    const yaw=r.y;
    r.set(Math.atan2(dz,.24),0,Math.atan2(-dx,.24),'XYZ');
    pose.rotateY(yaw);
   }
  }
 }
 update(dt){
  if(!this.active||!(dt>0))return;
  this.contacts.begin(dt);
  let active=false;
  for(const {mesh,states,profile} of this.layers){
   if(!mesh.count)continue;
   let dirty=false;
   for(let i=mesh.count-1;i>=0;i--){
    const s=states[i];
    s.ttl-=dt;
    if(s.ttl<=0){
     // Retire into the inactive tail and keep the submitted prefix dense.
     const last=--mesh.count;
     if(i!==last){
      states[i]=states[last];states[last]=s;
      mesh.setMatrixAt(i,states[i].pose.matrix);
      mesh.getColorAt(last,this.ink);mesh.setColorAt(i,this.ink);mesh.instanceColor.needsUpdate=true;
      dirty=true;
     }
     continue;
    }
    if(s.rest&&s.ttl>=s.fade)continue;
    if(!s.rest)this.advance(s,profile,dt);
    if(s.ttl<s.fade){
     s.pose.scale.copy(s.scale).multiplyScalar(s.ttl/s.fade);
     if(s.rest)s.pose.position.y=s.baseY+s.pose.scale.y*.5;
    }
    if(!s.rest){
     s.batch=mesh;s.slot=i;
     const radius=Math.max(s.pose.scale.x,s.pose.scale.z)*.32;
     this.contacts.addPosition(s,s.pose.position,radius,1/(.008+radius**3),s.velocity);
    }else{
     s.pose.updateMatrix();mesh.setMatrixAt(i,s.pose.matrix);dirty=true;
    }
   }
   if(dirty)mesh.instanceMatrix.needsUpdate=true;
   mesh.visible=mesh.count>0;active=active||mesh.visible;
  }
  this.contacts.solve(this.scene);
  for(const b of this.contacts.active){
   const s=b.id;
   s.pose.updateMatrix();s.batch.setMatrixAt(s.slot,s.pose.matrix);s.batch.instanceMatrix.needsUpdate=true;
  }
  if(!active)this.clear();
 }
 clear(){
  this.contacts.clear();this.active=false;this.root.removeFromParent();
  for(const b of this.layers){
   b.mesh.count=b.cursor=0;b.mesh.visible=false;
  }
 }
}
