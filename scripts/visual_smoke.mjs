// Runs against actual Three.js math and meshes during Docker build, without a GPU.
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import * as THREE from 'three';
import { DECOR, pillowGeometry, quiltGeometry, hotelDrape, fitDecor, buildRoomDecor } from './room_decor.js';
import { ShotEffects,BlastMarks,BlastFires,HouseFires,RoadWorks } from './shotfx.js';
import {buildCombatProp,createMeleeView,stepMeleeView,meleePhase} from './combat_visual.js';
import { HOTEL_LAYOUT, createHotelModel, hotelMaterials, upholsteredGeometry, REFERENCE_TEXTURES } from './hotel_room.js';
for(const geo of [pillowGeometry(.62,.47,.17),quiltGeometry(1.56,1.62,.65,true),quiltGeometry(1.56,1.62,.65,false),hotelDrape(1.56,2.14,.70,.15,.45,.012,true)]){
  assert.ok(geo.index.count>100);assert.ok([...geo.attributes.position.array].every(Number.isFinite));
  geo.computeBoundingBox();assert.ok(geo.boundingBox.max.x>geo.boundingBox.min.x);assert.ok([...geo.attributes.normal.array].every(Number.isFinite));
}
const model=new THREE.Mesh(new THREE.BoxGeometry(2,.65,.85),new THREE.MeshStandardMaterial());
const fitted=fitDecor(model,DECOR.bed);const bounds=new THREE.Box3().setFromObject(fitted.root),size=bounds.getSize(new THREE.Vector3());
assert.ok(Math.abs(bounds.min.y)<1e-5);assert.ok(size.z>size.x);assert.ok(size.x<=DECOR.bed.s[0]+1e-5&&size.z<=DECOR.bed.s[2]+1e-5);
const scene=new THREE.Scene(),r={quality:'1k',textured:{oak_veneer_01:new THREE.MeshStandardMaterial()},staticGroup:scene,realismStatus:{},shadowTexture:null};
await buildRoomDecor(r,{decor_models:{nightstand:'/ok'}},s=>s,{async loadAsync(){return {scene:new THREE.Mesh(new THREE.BoxGeometry(.5,.6,.4),new THREE.MeshStandardMaterial())};}});
assert.equal(r.realismStatus.bed,'hotel');assert.equal(r.realismStatus.nightstand,'hotel');
assert.ok(r.hotelLights.length>=5);assert.ok(hotelMaterials(r).stripe.map.isDataTexture);
assert.equal(hotelMaterials(r).wall.map,null);assert.equal(hotelMaterials(r).ceiling.aoMap,null);
for(const [name,len] of [['wall',963],['carpet',1537],['gold',757]]){
 const b=Buffer.from(REFERENCE_TEXTURES[name],'base64');assert.equal(b.length,len);assert.equal(b.readUInt16BE(0),0xffd8);assert.equal(b.readUInt16BE(b.length-2),0xffd9);
}
const plush=upholsteredGeometry(.7,.20,.80,5);assert.ok(plush.attributes.position.count>1200);assert.ok([...plush.attributes.normal.array].every(Number.isFinite));
const drape=hotelDrape(1.56,2.14,.744);const drapePos=drape.attributes.position;
for(let i=0;i<drapePos.count;i++)if(Math.abs(drapePos.getX(i))<.68&&drapePos.getZ(i)>-.84&&drapePos.getZ(i)<.80)assert.ok(drapePos.getY(i)>.66,'Duvet clips through top of mattress');

for(const id of ['surface_wardrobe','table','chair','sofa','coffee_table','crate']){
 const g=createHotelModel(r,id);g.updateMatrixWorld(true);
 const b=new THREE.Box3().setFromObject(g),s=HOTEL_LAYOUT[id].s;
 assert.ok(b.min.y>=-.01,id+' below floor');
 assert.ok(b.max.y<=s[1]+(id==='table'?.40:.09),id+' above collider');
 assert.ok(b.min.x>=-s[0]/2-.05&&b.max.x<=s[0]/2+.05,id+' width');
 assert.ok(b.min.z>=-s[2]/2-.05&&b.max.z<=s[2]/2+.05,id+' depth');
 let meshes=0;g.traverse(o=>{if(o.isMesh){meshes++;assert.ok([...o.geometry.attributes.position.array].every(Number.isFinite));}});assert.ok(meshes>8,id+' incomplete furniture');
}
for(const [id,o] of Object.entries(HOTEL_LAYOUT)){
 if(!o.s||id==='window')continue;
 assert.ok(Math.abs(o.p[0])+o.s[0]/2<=4.85&&Math.abs(o.p[2])+o.s[2]/2<=4.85,id+' outside room');
}
console.log('Hotel geometry, fabric textures and shared layout bounds OK');
const fx=new ShotEffects(scene);fx.fire({origin:[0,1,0],direction:[0,0,-1],distance:2,impact:true});
assert.equal(fx.items.length,3);const shell=fx.items.find(i=>i.kind==='case');assert.equal(shell.mesh.parent,scene);for(let i=0;i<60;i++)fx.update(1/60);
assert.ok(shell.mesh.position.y>=.022);assert.ok(fx.items.every(i=>i.kind!=='trail'));for(let i=0;i<320;i++)fx.update(1/60);assert.equal(fx.items.length,0);
for(let i=0;i<80;i++)fx.fire({origin:[0,1,0],direction:[0,0,-1],distance:3,impact:false});assert.ok(fx.items.length<=32);
console.log('Three.js geometry, optional furniture replacement, bounded world-space VFX OK');
{
 let clock=1000,height=-.60,samples=0;
 const scene=new THREE.Scene(),player={x:0,z:5};
 const fires=new BlastFires(scene,(x,z)=>{samples++;return height+.12*(x*x+z*z);},()=>clock);
 const row={id:1,point:[0,-.6,0],age:2,ground:true};
 const g=fires.mesh.geometry,{motion,centerSize}=g.attributes;
 const indices=kind=>Array.from({length:g.instanceCount},(_,i)=>i).filter(i=>motion.getW(i)===kind);
 const flameHeight=()=>Math.max(...indices(5).map(i=>motion.getY(i)));
 fires.sync([row],1);fires.step(player);
 assert.equal(indices(5).length,10);
 assert.ok(Math.abs(centerSize.getY(indices(5)[0])+.625)<1e-5);
 const firstHeight=flameHeight(),firstSamples=samples;
 clock+=6000;fires.sync([row],1);fires.step(player);
 assert.equal(samples,firstSamples,'steady snapshots do not resample terrain');
 assert.ok(flameHeight()>0&&flameHeight()<firstHeight*.45,'older packets cannot restart a fire');
 const late=new BlastFires(new THREE.Scene(),()=>height,()=>clock);
 late.sync([{...row,age:8}],1);late.step(player);
 const other=late.mesh.geometry.attributes.motion;
 for(const i of indices(5))assert.equal(other.getY(i),motion.getY(i),'late arrivals see the same phase');
 height=-.78;fires.sync([{...row,age:8}],2);fires.step(player);
 assert.ok(Math.abs(centerSize.getY(indices(5)[0])+.805)<1e-5);
 clock+=1100;fires.step(player);
 assert.equal(indices(5).length,0);assert.ok(indices(3).length,'embers outlive the flames');
 clock+=1800;fires.step(player);
 assert.ok(g.instanceCount>0);assert.equal(g.instanceCount,indices(0).length,'only thin smoke remains');
 clock+=1100;fires.step(player);
 assert.equal(fires.sites.size,0);assert.equal(fires.mesh.visible,false);
 fires.sync(Array.from({length:7},(_,id)=>({...row,id:id+2})),3);
 fires.step({x:100,z:0});assert.equal(fires.mesh.visible,false);
 fires.step(player);assert.equal(scene.children.length,1);assert.equal(fires.sites.size,6);
 assert.equal(indices(5).length,60);assert.ok(g.instanceCount<=240);
 fires.sync([]);assert.equal(g.instanceCount,0);assert.equal(fires.mesh.visible,false);
 console.log('Shared residual fires follow crater depth, age through embers and smoke, and expire in one bounded batch');
}
{
 let time=0;
 const scene=new THREE.Scene(),fires=new HouseFires(scene,()=>time),eye={x:4,z:0};
 const row={id:'building-0-0',age:4,stage:0,point:[4,1,-1],bounds:[[-4,0,-3],[8,7,6]],
  fronts:[[4.3,2,0],[-4.3,2,0],[0,2,3.3],[0,2,-3.3]]};
 const buildings=new Map([[row.id,{row:{windows:[{index:581,bounds:[[4,3.72,-1],[.05,1,1]]}]}}]]);
 const g=fires.mesh.geometry,{centerSize,motion}=g.attributes;
 const ids=k=>Array.from({length:g.instanceCount},(_,i)=>i).filter(i=>motion.getW(i)===k);
 assert.ok(fires.sync([row],1,buildings));fires.step(eye);
 assert.equal(ids(6).length,3);assert.equal(centerSize.getX(ids(6)[0]),4);
 const initial=fires.sites.get(row.id).roots;
 assert.ok(fires.sync([{...row,stage:2,age:40}],2,buildings));
 assert.equal(fires.sites.get(row.id).roots,initial);
 time+=1800;fires.step(eye);
 assert.ok(ids(6).some(i=>Math.abs(centerSize.getY(i)-3.72)<.01),'flames climb to original window sills');
 assert.ok(ids(0).some(i=>centerSize.getY(i)>8),'smoke rises above roof');
 buildings.get(row.id).row.damage={'581':4};
 fires.sync([{...row,stage:2,age:42}],2.5,buildings);fires.step(eye);
 assert.ok(ids(6).every(i=>centerSize.getY(i)<3),'broken sills release their flame onto the upper floor');
 assert.equal(fires.sync([],1),false,'out-of-order snapshots cannot put the fire out');
 const full={...row,stage:4,age:95};
 const late=new HouseFires(new THREE.Scene(),()=>time);
 late.sync([full],3,buildings);late.step(eye);
 assert.ok(late.mesh.geometry.instanceCount>g.instanceCount,'late join sees the advanced fire immediately');
 late.sync([row],4,buildings);late.step(eye);
 assert.equal(late.sites.get(row.id).stage,0,'new ignition after a missed suppression packet');
 fires.sync([],4);time+=710;fires.step(eye);
 assert.ok(g.instanceCount>0);assert.equal(ids(0).length,g.instanceCount,'smoke dissipates after suppression');
 assert.equal(fires.sync([full],3),false,'stale snapshots cannot rekindle a fire');
 time+=4000;fires.step(eye);
 assert.equal(fires.mesh.visible,false);assert.equal(fires.sites.size,0);
 fires.sync(Array.from({length:6},(_,i)=>({...full,id:'building-'+i})),5);
 fires.step({x:100,z:0},80);assert.equal(g.instanceCount,0);
 fires.step(eye);
 assert.equal(fires.sites.size,6);assert.equal(scene.children.length,1);
 assert.ok(g.instanceCount>250&&g.instanceCount<=centerSize.count);
 const all=g.instanceCount,flames=ids(6).length;
 fires.step(eye,80,.72);
 assert.ok(g.instanceCount<all*.6);assert.equal(ids(6).length,flames,'mobile retains each flame front');
 fires.clear();assert.equal(fires.mesh.visible,false);assert.equal(fires.sites.size,0);
 const hospital={...full,id:'hospital',bounds:[[-4,0,-3],[8,21,6]]};
 fires.sync([hospital],6);fires.step(eye);
 assert.ok(ids(6).some(i=>centerSize.getY(i)>20),'high-rise fire reaches the upper floors');
 const frame={colliders:[{constructionTile:true,pieces:[
  {bounds:[[-3,0,-2],[6,.25,4]]},{bounds:[[-3,14,-2],[6,.25,4]]},
  {bounds:[[0,14,-1],[.12,7,.12]]}]}]};
 fires.clear();fires.sync([{...hospital,id:'construction'}],6.5,null,frame);fires.step(eye);
 assert.ok(ids(6).every(i=>centerSize.getY(i)<=14.25&&Math.abs(centerSize.getX(i))<=3),'fire stays on actual slabs below protruding rebar');
 const spread={...row,id:'firehouse',age:1,spreadFrom:[10,2,-1]};
 fires.sync([spread],7);fires.step(eye);
 assert.ok(ids(2).some(i=>centerSize.getX(i)>7),'embers travel from the other facade');
 time+=3200;fires.step(eye);
 assert.ok(ids(2).every(i=>centerSize.getX(i)<7),'no repeated ember jump');
 const clusters=Array.from({length:32},(_,i)=>({...full,id:'block-'+i}));
 fires.sync(clusters,8);fires.step(eye);
 assert.equal(fires.sites.size,32);assert.ok(g.instanceCount>2000&&g.instanceCount<=centerSize.count);
 fires.sync([{...full,id:'new-site'}],9);assert.ok(fires.sites.has('new-site'),'a full cooling pool cannot starve the next incident');
 fires.clear();
 console.log('House fires grow from impact to windows and roof, then cool in one distance-limited batch');
}
{
 let clock=100;
 const scene=new THREE.Scene(),effects=new ShotEffects(scene,110,()=>clock);
 const shot={origin:[0,1,0],direction:[0,0,-1],distance:21,impact:false};
 effects.contact('shotgun',{...shot,pellets:Array(8).fill(shot),victims:[{point:[.6,1,-7]}]});
 assert.equal(effects.items.filter(e=>e.kind==='trail').length,5);
 assert.ok(effects.items.some(e=>e.kind==='cloud'&&e.mesh.position.x===.6));
 effects.contact('punch',{...shot,impact:true,target:'avatar',distance:.8});
 assert.ok(effects.items.some(e=>!e.mesh.visible&&e.age<0));
 for(let i=0;i<30;i++)effects.update(1/60);
 assert.equal(effects.items.length,0);
 const rocket={...shot,flight:.7,explosion:{point:[0,1,-21],radius:5}};
 effects.contact('launcher',{...rocket,age:.18});
 const flight=effects.items[0].fx;
 assert.deepEqual(scene.prepareShots,[flight.body,flight.flame,flight.fire,flight.clouds]);
 assert.ok(flight.body.visible&&flight.flame.scale.z>.5&&flight.clouds.visible&&!flight.fire.visible);
 assert.ok(flight.clouds.geometry.instanceCount>4&&flight.clouds.geometry.isInstancedBufferGeometry);
 for(let i=0;i<42;i++)effects.contact('rifle',{...shot,impact:true,target:'avatar'});
 assert.equal(effects.items.length,32);assert.ok(!effects.items.some(e=>e.kind==='spark'));
 for(let i=0;i<30;i++)effects.update(1/60);
 assert.ok(effects.items.some(e=>e.kind==='rocket'&&e.mesh.position.z<-20));
 assert.ok(!effects.items.some(e=>e.hot));
 effects.update(.04);
 assert.ok(!effects.items.some(e=>e.kind==='rocket'));
 assert.ok(effects.items.some(e=>e.hot&&e.mesh.position.z===-21));
 assert.ok(!flight.body.visible&&flight.fire.visible&&flight.clouds.visible);
 assert.ok(flight.clouds.geometry.instanceCount>=45&&effects.light.intensity>40);
 assert.ok(effects.items.length<=32);
 for(let i=0;i<180;i++)effects.update(1/60);
 assert.equal(effects.items.length,0);assert.equal(scene.children.length,1);
 effects.contact('launcher',{...rocket,age:.83});
 assert.ok(effects.items.some(e=>e.hot));assert.ok(!effects.items.some(e=>e.kind==='rocket'));
 assert.equal(effects.items[0].fx,flight);assert.ok(flight.fire.geometry.instanceCount>5);
 assert.ok(effects.light.intensity<10);
 effects.update(.9);
 assert.ok(!effects.items[0].hot&&!flight.fire.visible&&flight.clouds.visible);
 effects.update(2.4);assert.equal(effects.items.length,0);
 effects.contact('launcher',{...rocket,age:4});assert.equal(effects.items.length,0);
 const source=[.24,1.1,-.8];
 effects.contact('launcher',{...rocket,source});
 assert.deepEqual(flight.mesh.position.toArray(),source);
 effects.update(.35);assert.ok(Math.abs(flight.mesh.position.z+10.9)<1e-5);
 effects.contact('launcher',{...rocket,source,explosion:{point:[0,1,-.2]}});
 assert.deepEqual(effects.items[1].mesh.position.toArray(),rocket.origin);
 for(let i=0;i<20;i++)effects.contact('launcher',{...rocket,age:i*.02});
 assert.equal(effects.flightCount,6);assert.equal(scene.children.length,7);
 assert.equal(scene.children.filter(o=>o.isLight).length,1);
 effects.update(.77);
 for(const {fx} of effects.items)for(const mesh of [fx.clouds,fx.fire]){
   const g=mesh.geometry;
   assert.ok(g.instanceCount>0&&g.instanceCount<=g.attributes.centerSize.count);
   assert.ok(g.attributes.centerSize.array.every(Number.isFinite));
 }
 while(effects.items.length)effects.remove(0);
 assert.equal(effects.flightCount,0);assert.equal(effects.freeFlights.length,6);
 clock+=500;effects.update(.03);assert.equal(effects.light.intensity,0);
 effects.contact('launcher',{...rocket,age:.14});
 clock+=920;effects.update(.03); // Frame time capped by the world after a long pause.
 assert.equal(effects.items[0].kind,'blast');assert.equal(effects.light.intensity,0);
 assert.ok(Math.abs(effects.items[0].age-1.06)<1e-5);
 clock+=3000;effects.update(.03);assert.equal(effects.items.length,0);
 console.log('Bounded pellet VFX, muzzle alignment, pooled rocket flight, staged blasts and late events verified');
}

// Imported display scenes must not show a second separated copy or loose art props.
import { isolateDisplayProp } from './display_prop.js';
import { ImpactMarks, FreeWorldImpactMarks } from './impact_marks.js';
const display=new THREE.Group(),material=new THREE.MeshStandardMaterial();
for(const x of [0,.7]){const body=new THREE.Mesh(new THREE.BoxGeometry(.12,.12,.5),material);body.position.x=x;display.add(body);const detail=new THREE.Mesh(new THREE.BoxGeometry(.11,.1,.12),material);detail.position.set(x,-.09,.17);display.add(detail);}
const loose=new THREE.Mesh(new THREE.BoxGeometry(.08,.11,.08),material);loose.position.set(1.5,0,0);display.add(loose);
const ref=new THREE.Mesh(new THREE.BoxGeometry(.12,.24,.5),material);
const isolated=isolateDisplayProp(display,ref);let count=0;isolated.traverse(o=>{if(o.isMesh)count++;});assert.equal(count,2);assert.ok(new THREE.Box3().setFromObject(isolated).getSize(new THREE.Vector3()).x<.3);
// World raycasts and clipped decals stay attached to moving targets; repairs clear them.
const impacts=new ImpactMarks(),room=new THREE.Group(),target=new THREE.Group();room.add(target);target.position.set(1,0,0);const cube=new THREE.Mesh(new THREE.BoxGeometry(1,1,1),material);target.add(cube);room.updateMatrixWorld(true);impacts.register('crate',target,'wood');
const hit=impacts.cast([1,0,2],[0,0,-1],[room]);assert.equal(hit.id,'crate');assert.ok(Math.abs(hit.mark.point[2]-.5)<1e-5);assert.ok(hit.mark.normal[2]>.99);
const mark={id:1,target:'crate',...hit.mark};impacts.sync([mark]);assert.equal(impacts.live.size,1);const decal=impacts.live.get(1);assert.equal(decal.parent,target);assert.ok(decal.geometry.attributes.position.count>0);
const a=new THREE.Vector3().fromBufferAttribute(decal.geometry.attributes.position,0);const before=target.localToWorld(a.clone());target.position.x+=2;target.rotation.y=.3;target.updateMatrixWorld(true);const after=target.localToWorld(a.clone());assert.ok(before.distanceTo(after)>1);impacts.sync([mark]);assert.equal(impacts.live.get(1),decal);
const other=new THREE.Mesh(new THREE.BoxGeometry(1,1,.1),material);other.position.set(3,0,1.4);room.add(other);room.updateMatrixWorld(true);assert.equal(impacts.cast([3,0,2],[0,0,-1],[room]).id,null);
impacts.sync([]);assert.equal(impacts.live.size,0);assert.equal(decal.parent,null);
console.log('Single visual assembly, surface raycast, object-local decal, occlusion and repair OK');

// The actual visual geometry must have a genuine through-opening, not a decal.
import { WallMeshes } from './wall_mesh.js';
import { WALLS, REMOVED, cellBox, site, planeAxes } from './wall_layout.js';
const w=WALLS.surface_6,wallScene=new THREE.Group(),wallImpacts=new ImpactMarks(),walls=new WallMeshes(wallImpacts);
const wall=new THREE.Mesh(new THREE.BoxGeometry(...w.s),material);wall.position.set(...w.p);wallScene.add(wall);wallScene.updateMatrixWorld(true);wallImpacts.register('surface_6',wall,'wall');walls.register('surface_6',wall);
const cell=cellBox(w,4,3),origin=[cell.p[0]-1,cell.p[1],cell.p[2]],direction=[1,0,0];
let wallHit=wallImpacts.cast(origin,direction,[wallScene]);assert.equal(wallHit.id,'surface_6');
const wallMark={id:7,target:'surface_6',...wallHit.mark,severity:1};wallImpacts.sync([wallMark]);const firstDecal=wallImpacts.live.get(7);assert.ok(firstDecal);
wallImpacts.sync([{...wallMark,severity:3}]);assert.ok(wallImpacts.live.get(7));assert.notEqual(wallImpacts.live.get(7),firstDecal);assert.equal(firstDecal.parent,null);
walls.sync({surface_6:[[4,3,REMOVED]]});wallScene.updateMatrixWorld(true);assert.equal(wallImpacts.cast(origin,direction,[wallScene]).id,null);assert.equal(wallImpacts.live.size,0);
const adjacent=cellBox(w,5,3);assert.equal(wallImpacts.cast([adjacent.p[0]-1,adjacent.p[1],adjacent.p[2]],direction,[wallScene]).id,'surface_6');
assert.equal(wall.geometry.groups.length,2);assert.ok(wall.geometry.groups[1].count>0);
walls.sync({});wallScene.updateMatrixWorld(true);assert.equal(wallImpacts.cast(origin,direction,[wallScene]).id,'surface_6');
console.log('Three.js: progressive decal rebuild, real wall opening, cut faces and repair');

for(const id of ['surface_0','surface_1']){
  const w=WALLS[id],root=new THREE.Group(),im=new ImpactMarks(),wm=new WallMeshes(im),mesh=new THREE.Mesh(new THREE.BoxGeometry(...w.s),material);mesh.position.set(...w.p);root.add(mesh);root.updateMatrixWorld(true);im.register(id,mesh,'wall');wm.register(id,mesh);
  const [u,v,b]=planeAxes(w),q=site(w,10,10),o=[...w.p],d=[0,0,0];o[u]+=q[0];o[v]+=q[1];o[b]-=1;d[b]=1;
  assert.equal(im.cast(o,d,[root]).id,id);wm.sync({[id]:[[10,10,REMOVED]]});root.updateMatrixWorld(true);assert.equal(im.cast(o,d,[root]).id,null);assert.equal(mesh.geometry.groups.length,2);wm.sync({});root.updateMatrixWorld(true);assert.equal(im.cast(o,d,[root]).id,id);
}
console.log('Three.js: irregular slab openings and repair');

// Portal fit, local fallback and unlocked state use actual Three geometry.
import { fitDoor,buildPortalDoor,PORTAL_SIDES } from './portal_door.js';
const doorModel=new THREE.Mesh(new THREE.BoxGeometry(1.07,2.19,.2),new THREE.MeshStandardMaterial());
const fittedDoor=fitDoor(doorModel);const doorBounds=new THREE.Box3().setFromObject(fittedDoor);assert.ok(Math.abs(doorBounds.min.y)<1e-5);assert.ok(Math.abs(doorBounds.max.y-2.2)<1e-5);assert.ok(Math.abs(doorBounds.max.x-.56)<1e-5);assert.equal(PORTAL_SIDES.length,2);
const doorScene=new THREE.Group(),doorRenderer={staticGroup:doorScene,quality:'1k',realismStatus:{},textured:{}};
doorRenderer.textured.hotel_wall=hotelMaterials(doorRenderer).wall;
doorRenderer.textured.white_plaster_02=new THREE.MeshStandardMaterial({color:0xffffff});
const door=await buildPortalDoor(doorRenderer,{door_models:{}},s=>s,{});
assert.equal(doorRenderer.realismStatus.door,'local');door.setOpen(true);door.setOpen(false);assert.equal(doorScene.children.length,2);
const infill=doorScene.getObjectByName('Door wall infill');assert.equal(infill.children.length,2);
for(const panel of infill.children){
 assert.equal(panel.material,doorRenderer.textured.hotel_wall);
 assert.notEqual(panel.material,doorRenderer.textured.white_plaster_02);
 assert.equal(panel.geometry.type,'BoxGeometry');
 panel.updateMatrixWorld(true);
 const bounds=new THREE.Box3().setFromObject(panel);
 assert.ok(Math.abs(bounds.max.z-(-4.9))<1e-6,'Wall infill must meet room wall face');
 assert.ok(Math.abs(bounds.min.y)<1e-6&&Math.abs(bounds.max.y-2.2)<1e-6);
}
assert.ok(Math.abs(new THREE.Box3().setFromObject(infill).min.x+1)<1e-6);
assert.ok(Math.abs(new THREE.Box3().setFromObject(infill).max.x-1)<1e-6);
console.log('Portal geometry and optional door fallback OK');

// Exercise actual animated curtain roots and ray intersections without a GPU.
import {buildArchitecture,curtainBounds,curtainPose} from './architecture.js';
const curtainScene=new THREE.Group(),curtainDynamic=new THREE.Group(),curtainImpacts=new ImpactMarks();
const curtainRenderer={quality:'1k',textured:{},staticGroup:curtainScene,dynamicGroup:curtainDynamic,impacts:curtainImpacts,models:{},windowDaylight:{fill:{intensity:4},spill:{intensity:42}},roomSun:{intensity:2.5},roomHemi:{intensity:.36},scene:{environmentIntensity:.36},roomIndoorLight:false,
 makeBox(s,p,m,g){const o=new THREE.Mesh(new THREE.BoxGeometry(...s),m);o.position.set(...p);g.add(o);return o;},
 makeCylinder(a,b,h,n,p,m,g,rot=[0,0,0]){const o=new THREE.Mesh(new THREE.CylinderGeometry(a,b,h,n),m);o.position.set(...p);o.rotation.set(...rot);g.add(o);return o;}
};
buildArchitecture(curtainRenderer,{});
const control=curtainRenderer.curtainControl;
assert.equal(curtainRenderer.hotelWindowLeaves.length,2);
for(const [i,leaf] of curtainRenderer.hotelWindowLeaves.entries()){
 const pane=leaf.children.find(o=>o.geometry?.type==='PlaneGeometry');assert.ok(pane);
 const closed=new THREE.Box3().setFromObject(pane).getSize(new THREE.Vector3());
 leaf.rotation.y=(i===0?1:-1)*Math.PI/2;leaf.updateWorldMatrix(true,true);
 const opened=new THREE.Box3().setFromObject(pane).getSize(new THREE.Vector3());
 assert.ok(closed.z>1&&opened.x>1&&opened.z<.001);leaf.rotation.y=0;
}
assert.equal(control.progress,0);
const left=curtainImpacts.targets.get('surface_curtain_l').root,right=curtainImpacts.targets.get('surface_curtain_r').root;
const open=curtainBounds('surface_curtain_l',0);
assert.ok(open.p[2]+open.s[2]/2<-1.5);
control.setClosed(true);
for(let i=0;i<5;i++)control.step(.1);
assert.ok(control.progress>0&&control.progress<1);
for(let i=0;i<8;i++)control.step(.1);
assert.equal(control.progress,1);
const closedL=curtainBounds('surface_curtain_l',1),closedR=curtainBounds('surface_curtain_r',1);
assert.ok(closedL.p[2]+closedL.s[2]/2>=closedR.p[2]-closedR.s[2]/2);
assert.equal(curtainRenderer.windowDaylight.fill.intensity,0);
assert.equal(curtainRenderer.windowDaylight.spill.intensity,0);
assert.equal(curtainRenderer.roomSun.intensity,0);
assert.equal(curtainRenderer.roomHemi.intensity,.055);
assert.equal(curtainRenderer.scene.environmentIntensity,.035);
curtainRenderer.roomIndoorLight=true;control.step(0);
assert.ok(Math.abs(curtainRenderer.roomHemi.intensity-.155)<1e-9);
assert.ok(Math.abs(curtainRenderer.scene.environmentIntensity-.135)<1e-9);
assert.equal(curtainRenderer.roomSun.intensity,0);
curtainRenderer.roomIndoorLight=false;control.step(0);
assert.equal(curtainRenderer.roomHemi.intensity,.055);
assert.equal(curtainRenderer.scene.environmentIntensity,.035);
curtainScene.updateMatrixWorld(true);
for(const z of [-2,-1,0]){
 const hit=curtainImpacts.cast([-3,1.6,z],[-1,0,0],[curtainScene]);
 assert.ok(['surface_curtain_l','surface_curtain_r'].includes(hit.id),'Closed curtain blocks view at '+z);
}
assert.ok(left.scale.z>2&&right.scale.z>2);
control.step(.016,{surface_curtain_l:4,surface_curtain_r:4});
assert.equal(curtainRenderer.windowDaylight.fill.intensity,4);
control.setClosed(false,true);
assert.equal(control.progress,0);assert.equal(left.scale.z,1);assert.equal(right.scale.z,1);
assert.equal(curtainRenderer.windowDaylight.spill.intensity,42);
assert.equal(curtainRenderer.roomHemi.intensity,.36);
assert.equal(curtainRenderer.scene.environmentIntensity,.36);
console.log('Curtain animation, centre coverage, ray hits, daylight and dim-room visibility OK');

// Rug uses the same persistent impact ID; moving its root moves the mesh.
const rugScene=new THREE.Group(),rugMarks=new ImpactMarks(),rugRenderer={quality:'1k',textured:{},staticGroup:rugScene,realismStatus:{},shadowTexture:null,impacts:rugMarks};
await buildRoomDecor(rugRenderer,{},s=>s,{});
const rugRoot=rugMarks.targets.get('surface_rug').root;const rugSpec=HOTEL_LAYOUT.surface_rug;
assert.ok(rugSpec.decor&&rugSpec.s[1]<=.02);assert.ok(rugRoot.position.distanceTo(new THREE.Vector3(...rugSpec.p))<1e-6);
rugRoot.position.set(0,.009,0);rugRoot.rotation.y=Math.PI/2;rugScene.updateMatrixWorld(true);
const rugHit=rugMarks.cast([0,1.5,0],[0,-1,0],[rugScene]);assert.equal(rugHit.id,'surface_rug');
console.log('Hotel rug root, persistent target and rotated ray hit OK');

// Shared corridor: actual layout, scene and animated remote guests (no GPU).
import {LOBBY_LAYOUT,LOBBY_CAPACITY,lobbyDoor,lobbyDoorAt,lobbyWalkable,pairedRoom,roomHallTransform,hallToRoom} from './lobby_layout.js';
import {NeighborRoomView,HallFacadeViews,hotelOpenings} from './hotel_connections.js';
import {HotelLobbyView} from './hotel_lobby.js';
import {CHARACTER_OPTIONS,DEFAULT_CHARACTER,normalizeCharacter,createCharacter,createHotelNpc,animateCharacter,disposeCharacter,CharacterStudio,sculptedMesh} from './character.js';
{
 const L=LOBBY_LAYOUT;
 assert.equal(LOBBY_CAPACITY,24);assert.equal(L.halfLength*2,132);
 assert.ok(lobbyWalkable(0,0));assert.ok(!lobbyWalkable(L.halfWidth,0));assert.ok(!lobbyWalkable(0,L.halfLength));assert.equal(lobbyDoor(24),null);
 const numbers=new Set();
 for(let i=0;i<LOBBY_CAPACITY;i++){
  const d=lobbyDoor(i);numbers.add(d.number);
  const origin=hallToRoom(i,[d.x,0,d.z]),partner=lobbyDoor(pairedRoom(i)),adjacent=hallToRoom(i,[partner.x,0,partner.z]);
  assert.ok(Math.abs(origin[0])<1e-8&&Math.abs(origin[2]+5.1)<1e-8);
  assert.ok(Math.abs(adjacent[0]-10)<1e-8&&Math.abs(adjacent[2]+5.1)<1e-8);assert.equal(pairedRoom(pairedRoom(i)),i);
  assert.equal(lobbyDoorAt([0,1.65,d.z],[d.side,0,0]).slot,i);
  assert.equal(lobbyDoorAt([0,1.65,d.z+1.3],[d.side,0,0]),null);
  assert.equal(lobbyDoorAt([0,2.7,d.z],[d.side,0,0]),null);
 }
 assert.equal(numbers.size,24);
 const savedDocument=globalThis.document;
 globalThis.document={createElement(){return {width:0,height:0,getContext(){return {fillRect(){},strokeRect(){},fillText(){}};}};}};
 try{
  const oak=new THREE.MeshStandardMaterial({map:new THREE.Texture(),normalMap:new THREE.Texture()});
  oak.map.repeat.set(3,4);oak.normalMap.repeat.set(2,2);
  const lobby=new HotelLobbyView({textured:{hotel_carpet:new THREE.MeshStandardMaterial(),hotel_wall:new THREE.MeshStandardMaterial(),hotel_ceiling:new THREE.MeshStandardMaterial(),oak_veneer_01:oak}});
  // Every hotel entrance uses the same detailed metric geometry, but retains
  // its own door number, card-reader marker and visibility in room projections.
  const first=lobby.doorSections[0].getObjectByName('Hotel room door assembly');
  assert.ok(first);assert.ok(first.children.length>=7&&first.children.length<=10);
  const doorBox=new THREE.Box3().setFromObject(first.clone(true));
  assert.ok(doorBox.min.x<-.65&&doorBox.max.x>.65&&doorBox.min.y>=-.002);
  assert.ok(doorBox.max.y>2.25&&doorBox.max.y<2.31&&doorBox.max.z>.17&&doorBox.max.z<.25);
  const veneer=first.getObjectByName('Hotel room door assembly / veneer');
  assert.ok(veneer&&veneer.material.map!==oak.map);
  assert.deepEqual(oak.map.repeat.toArray(),[3,4]);assert.deepEqual(oak.normalMap.repeat.toArray(),[2,2]);
  assert.equal(lobby.doorSections.length,LOBBY_CAPACITY);
  for(let i=0;i<LOBBY_CAPACITY;i++){
   const d=lobbyDoor(i),g=lobby.doorSections[i],door=g.getObjectByName('Hotel room door assembly');
   assert.deepEqual(g.position.toArray(),[d.x,0,d.z]);assert.equal(g.rotation.y,-d.side*Math.PI/2);
   assert.ok(door&&g.getObjectByName('Hotel wall sconce'));
   assert.equal(door.getObjectByName('Hotel room door assembly / veneer').geometry,veneer.geometry);
   g.updateWorldMatrix(true,true);
   const front=g.localToWorld(new THREE.Vector3(0,1,.18));
   assert.ok(Math.abs(front.x)<Math.abs(d.x),'door hardware faces corridor');
  }
  const entrance=lobby.root.getObjectByName('Free World double door assembly');
  assert.ok(entrance);assert.ok(entrance.getObjectByName('Free World double door assembly / frost'));
  const downlights=lobby.root.children.filter(o=>o.name==='Hotel recessed downlight');
  assert.equal(downlights.length,43);assert.equal(lobby.wallLightAnchors.length,24);
  const templates=[first,lobby.doorSections[0].getObjectByName('Hotel wall sconce'),downlights[0],entrance];
  for(const template of templates)for(const mesh of template.children){
   assert.ok(mesh.isMesh&&mesh.geometry.attributes.position.count>0);
   assert.ok(mesh.geometry.attributes.position.array.every(Number.isFinite));
  }
  assert.equal(lobby.lights.length,11);assert.ok(lobby.lights.every(l=>!l.castShadow&&l.intensity>0));
  for(const z of [-65,-30,0,30,65]){
   lobby.updateLighting(z);
   for(const [lights,anchors] of [[lobby.ceilingLights,lobby.ceilingLightAnchors],[lobby.wallLights,lobby.wallLightAnchors]]){
    assert.equal(new Set(lights.map(l=>l.position.toArray().join(','))).size,lights.length);
    assert.ok(lights.every(l=>anchors.some(a=>l.position.distanceTo(new THREE.Vector3(...a))<1e-8)));
    const selected=Math.max(...lights.map(l=>Math.abs(l.position.z-z)));
    const all=anchors.map(a=>Math.abs(a[2]-z)).sort((a,b)=>a-b);
    assert.ok(selected<=all[lights.length-1]+1e-8);
   }
  }
  assert.equal(lobby.signs.length,24);lobby.setOwn(0,{nickname:'Alpha',avatar:DEFAULT_CHARACTER});
  const oldName=lobby.nameplates[1].material.map;lobby.setRooms([{slot:0,nickname:'Alpha'},{slot:1,nickname:'Beta'}]);assert.equal(lobby.roomNames.get(1),'Beta');assert.notEqual(lobby.nameplates[1].material.map,oldName);
  // Regression: recursive room-geometry rays do not have a rendering camera.
  // Hidden sprites are still visited by Three.js raycasting; neither hidden
  // nor visible name labels may require a camera or report a solid hit.
  const noCameraRay=new THREE.Raycaster(new THREE.Vector3(.62,2.13,-1),new THREE.Vector3(0,0,-1));
  assert.equal(noCameraRay.camera,null);
  const npcLabel=lobby.npc.children.find(o=>o.isSprite);assert.ok(npcLabel);
  assert.equal(noCameraRay.intersectObject(npcLabel,true).length,0);
  assert.doesNotThrow(()=>noCameraRay.intersectObject(lobby.guestRoot,true));
  lobby.syncNpc({position:[.62,0,-4],yaw:Math.PI,walking:true});assert.equal(lobby.npc.visible,true);assert.ok(lobby.npc.position.distanceTo(new THREE.Vector3(.62,0,-4))<1e-8);
  lobby.scene.updateMatrixWorld(true);
  assert.equal(noCameraRay.intersectObject(npcLabel,true).length,0);
  assert.doesNotThrow(()=>noCameraRay.intersectObject(lobby.guestRoot,true));
  lobby.syncNpc({position:[.62,0,-3],yaw:Math.PI,walking:true});lobby.greetNpc();lobby.step(.1,{x:0,y:0,z:-3});assert.ok(lobby.npc.position.z>-4&&lobby.npc.position.z<-3);assert.ok(lobby.npcGreeting>0);assert.equal(lobby.npc.userData.hotelGreeting,lobby.npcGreeting);lobby.syncNpc(null);assert.equal(lobby.npc.visible,false);assert.equal(lobby.npc.userData.hotelGreeting,0);
  lobby.sync([{slot:1,position:[0,0,-2],yaw:0}]);assert.equal(lobby.peers.size,1);
  const peerLabel=lobby.peers.get(1).g.userData.nameTag;assert.ok(peerLabel.isSprite);
  assert.equal(noCameraRay.intersectObject(peerLabel,true).length,0);
  assert.doesNotThrow(()=>noCameraRay.intersectObject(lobby.guestRoot,true));
  lobby.sync([{slot:1,position:[0,0,-1],yaw:1}]);lobby.step(.1,{x:0,y:0,z:0,yaw:0});
  assert.ok(lobby.peers.get(1).g.position.z>-2&&lobby.peers.get(1).g.position.z<-1);
  lobby.sync([{slot:1,position:[0,0,-1],yaw:1,stance:'crouch'}]);lobby.step(.1,{x:0,y:0,z:0,yaw:0});assert.ok(lobby.peers.get(1).g.userData.body.position.y<-.1);
  const oldAvatar=lobby.peers.get(1).g;lobby.sync([{slot:1,nickname:'Beta',avatar:{...DEFAULT_CHARACTER,hair:4},position:[0,0,-1],yaw:1}]);assert.notEqual(lobby.peers.get(1).g,oldAvatar);assert.equal(lobby.peers.get(1).g.userData.character.hair,4);
  lobby.sync([{slot:0,position:[0,0,0],yaw:0}]);assert.equal(lobby.peers.size,0);assert.equal(lobby.roomNames.get(1),'Beta');
  const roomScene=new THREE.Scene(),projected=new THREE.Group();roomScene.add(projected);
  // Rays through the north wall must hit corridor geometry, not the old outdoor photo.
  const visible=o=>{for(let p=o;p;p=p.parent)if(!p.visible)return false;return true;};
  for(const slot of [0,1,12,13,23]){
   lobby.projectInto(projected,slot);assert.equal(lobby.root.parent,projected);assert.equal(lobby.guestRoot.parent,projected);
   assert.equal(lobby.wallSections[slot].visible,false);assert.equal(lobby.doorSections[slot].visible,false);
   const opposite=(slot+L.roomsPerSide)%LOBBY_CAPACITY;assert.equal(lobby.wallSections[opposite].visible,true);
   roomScene.updateMatrixWorld(true);
   for(const x of [-3,3]){
    const ray=new THREE.Raycaster(new THREE.Vector3(x,1.4,-4.8),new THREE.Vector3(0,0,-1));
    const hit=ray.intersectObject(projected,true).find(h=>visible(h.object));
    assert.ok(hit&&hit.distance>3.5&&hit.distance<4.2,'corridor opposite wall blocks outdoor view');
   }
   lobby.restoreProjection();assert.equal(lobby.root.parent,lobby.scene);assert.equal(lobby.wallSections[slot].visible,true);
  }
  lobby.clear();assert.equal(lobby.own,null);
 }finally{if(savedDocument===undefined)delete globalThis.document;else globalThis.document=savedDocument;}
}
console.log('Shared lobby: layout, named doors, avatar interpolation and cleanup OK');
{
 const assertCharacter=(profile)=>{const g=createCharacter(profile);g.updateMatrixWorld(true);const bounds=new THREE.Box3().setFromObject(g);assert.ok(bounds.max.y>1.55&&bounds.max.y<2.15);assert.ok(bounds.min.y>-.13&&bounds.min.y<.13);assert.equal(g.userData.arms.length,2);assert.equal(g.userData.knees.length,2);let meshes=0;g.traverse(o=>{if(o.isMesh){meshes++;assert.ok(o.geometry.attributes.position.count>0);assert.ok([...o.geometry.attributes.position.array].every(Number.isFinite));}});assert.ok(meshes>25);animateCharacter(g,.2,true);assert.notEqual(g.userData.legs[0].rotation.x,0);disposeCharacter(g);};
 assert.equal(Object.keys(CHARACTER_OPTIONS).length,15);assert.equal(normalizeCharacter({hair:999}).hair,DEFAULT_CHARACTER.hair);
 for(const [key,opt] of Object.entries(CHARACTER_OPTIONS))for(let i=0;i<opt.values.length;i++)assertCharacter({...DEFAULT_CHARACTER,[key]:i});
 const mesh=sculptedMesh([[0,.1,.1],[1,.1,.1]],12);const normal=mesh.attributes.normal;assert.ok(normal.getZ(0)>0);mesh.dispose();
 const studio=new CharacterStudio();studio.set(DEFAULT_CHARACTER);const old=studio.root;studio.set({...DEFAULT_CHARACTER,skin:0});assert.notEqual(studio.root,old);studio.turn(.3);let renders=0;studio.render({render(scene,camera){assert.equal(scene,studio.scene);assert.equal(camera,studio.camera);renders++;}},1.8,.016);studio.render({render(){renders++;}},.6,.016);assert.equal(renders,2);disposeCharacter(studio.root);
}
{
 const npc=createHotelNpc();assert.equal(npc.userData.hotelNpc,true);assert.equal(npc.userData.hotelGreeting,0);assert.equal(npc.userData.character.model,9);assert.equal(npc.userData.character.top,1);npc.updateMatrixWorld(true);const bounds=new THREE.Box3().setFromObject(npc);
 assert.ok(bounds.max.y>1.85&&bounds.max.y<2.1);assert.ok(bounds.min.y>-.13);
 const c=createCharacter(DEFAULT_CHARACTER);
 for(let i=0;i<20;i++)animateCharacter(c,.05,true,'crouch');
 assert.ok(c.userData.body.position.y<-.3);assert.ok(c.userData.knees[0].rotation.x<-1.5);
 for(let i=0;i<20;i++)animateCharacter(c,.05,true,'sprint');
 assert.ok(Math.abs(c.userData.body.position.y)<.06);assert.ok(c.userData.crouchBlend<.001);
 disposeCharacter(npc);disposeCharacter(c);
}
// Keep only the last completed preview while a replacement is loading.
{
 const studio=new CharacterStudio();studio.set(DEFAULT_CHARACTER);
 const ready=studio.root;ready.userData.realisticStatus='ready';
 studio.set({...DEFAULT_CHARACTER,hair:2});const waiting=studio.root;
 assert.equal(studio.previous,ready);assert.equal(ready.parent,studio.scene);
 studio.set({...DEFAULT_CHARACTER,hair:3});
 assert.equal(waiting.parent,null);assert.equal(studio.previous,ready);
 studio.root.userData.realisticStatus='ready';
 studio.render({render(){}},1.8,.016);
 assert.equal(ready.parent,null);assert.equal(studio.previous,null);
 studio.clear();assert.equal(studio.root,null);
}
console.log('Character models: all variants, concierge, sprint and crouch checks OK');

{
 assert.deepEqual(hotelOpenings({surface_8:[[1,1,3]],surface_6:[[2,2,3]]}),{hall:false,neighbor:false});
 assert.deepEqual(hotelOpenings({surface_9:[[1,1,REMOVED]],surface_6:[[2,2,REMOVED]]}),{hall:true,neighbor:true});
 assert.deepEqual(hotelOpenings({surface_2:[[1,1,REMOVED]],surface_7:[[2,2,REMOVED]]}),{hall:false,neighbor:false});
 const scene=new THREE.Scene(),staticGroup=new THREE.Group(),mat=new THREE.MeshStandardMaterial({color:0xaabbcc});
 scene.add(staticGroup);
 const east=new THREE.Mesh(new THREE.BoxGeometry(...WALLS.surface_6.s),mat);east.position.set(...WALLS.surface_6.p);staticGroup.add(east);
 const decor=new THREE.Mesh(new THREE.BoxGeometry(...HOTEL_LAYOUT.surface_rug.s),mat);staticGroup.add(decor);
 const table=new THREE.Group();table.add(new THREE.Mesh(new THREE.BoxGeometry(1,.5,.7),mat));
 const rv=new NeighborRoomView({scene,staticGroup,models:{table:{root:table}},walls:{entries:new Map([['surface_6',{mesh:east}]])},impacts:{targets:new Map([['surface_rug',{root:decor}]])},textured:{hotel_wall:mat,hotel_carpet:mat,hotel_ceiling:mat}},HOTEL_LAYOUT);
 assert.ok(!rv.clones.has(east));assert.equal(rv.root.visible,false);
 rv.setVisible(true);rv.setSnapshot({room:{placements:{table:[1,.39,-2]},rotations:{table:90},objects:{table:100},decor:{surface_rug:4},lights_on:false}});
 assert.equal(rv.furnished.visible,true);assert.equal(rv.shell.visible,false);
 assert.equal(rv.items.get('surface_rug').root.visible,false);
 assert.equal(rv.light.intensity,0);assert.equal(rv.items.get('table').root.rotation.y,Math.PI/2);
 scene.updateMatrixWorld(true);const point=rv.items.get('table').root.getWorldPosition(new THREE.Vector3());
 assert.ok(Math.abs(point.x-9)<1e-8&&Math.abs(point.z+2)<1e-8);
 assert.ok(table.position.length()===0);assert.equal(east.visible,true);
 rv.setSnapshot(null);assert.equal(rv.shell.visible,true);assert.equal(rv.furnished.visible,false);
 rv.setVisible(false);assert.equal(rv.root.visible,false);
}
console.log('Connected hotel: 24 aligned rooms, corridor rays, visibility, mirrored neighbour layout and repair gating OK');

{
 const savedDocument=globalThis.document;
 globalThis.document={createElement(){return {width:0,height:0,getContext(){return {fillRect(){},strokeRect(){},fillText(){}};}};}};
 try{
  const scene=new THREE.Scene(),staticGroup=new THREE.Group(),material=new THREE.MeshStandardMaterial();
  scene.add(staticGroup);
  const walls=new Map();for(const id of ['surface_8','surface_9','surface_10']){
   const w=WALLS[id],mesh=new THREE.Mesh(new THREE.BoxGeometry(...w.s),material);mesh.position.set(...w.p);staticGroup.add(mesh);walls.set(id,{mesh});
  }
  const renderer={scene,staticGroup,models:{},walls:{entries:walls,edge:material},impacts:{targets:new Map()},textured:{hotel_carpet:material,hotel_wall:material,hotel_ceiling:material}};
  renderer.lobby=new HotelLobbyView(renderer);
  const facade=new HallFacadeViews(renderer,HOTEL_LAYOUT);
  const w=WALLS.surface_9,[u,v]=site(w,6,4),[su,sv]=site(w,2,4),damage={surface_9:[[6,4,4]]};
  for(let slot=0;slot<LOBBY_CAPACITY;slot++){
   facade.sync([{slot,walls:damage}],null,null);
   const entry=facade.entries.get(slot);assert.ok(entry);assert.equal(renderer.lobby.wallSections[slot].wallSolid.visible,false);
   renderer.lobby.scene.updateMatrixWorld(true);
   const origin=entry.group.localToWorld(new THREE.Vector3(0,0,-5.1)),door=lobbyDoor(slot);
   assert.ok(origin.distanceTo(new THREE.Vector3(door.x,0,door.z))<1e-8);
   const cast=(x,y,z,dir)=>new THREE.Raycaster(entry.group.localToWorld(new THREE.Vector3(x,y,z)),new THREE.Vector3(0,0,dir).transformDirection(entry.group.matrixWorld)).intersectObjects(entry.meshes,false);
   for(const [z,dir] of [[-6.9,1],[-4.5,-1]]){
    assert.equal(cast(w.p[0]+u,w.p[1]+v,z,dir).length,0,'same aperture from both faces '+slot);
    assert.ok(cast(w.p[0]+su,w.p[1]+sv,z,dir).length>0,'intact cell blocks '+slot);
   }
   facade.sync([],null,null);assert.equal(facade.entries.size,0);assert.equal(renderer.lobby.wallSections[slot].wallSolid.visible,true);
  }
  facade.sync([],0,{walls:damage});assert.equal(facade.entries.get(0).own,true);
  facade.sync([{slot:0,walls:damage}],0,{walls:{}});assert.equal(facade.entries.size,0);
  facade.sync([{slot:0,walls:{surface_9:[[6,4,3]]}}],null,null);assert.equal(facade.entries.size,0);
 }finally{if(savedDocument===undefined)delete globalThis.document;else globalThis.document=savedDocument;}
}
console.log('Shared facade: matching bidirectional holes in all 24 rooms, immediate own repair and remote repair');

import {patrolPose,advancePatrolClock,LOBBY_LAYOUT as patrolLayout} from './lobby_layout.js';
import {advanceVillageGait,stabilizePatrolClip} from './realistic_character.js';
{
 let clock=0,phase=0,age=0,prev=patrolPose(0).position[2];
 for(let i=1;i<=900;i++){
  const dt=1/60;age+=dt;
  if(i%15===0){phase=i*dt-(i%30===0?.08:0);age=0;}
  const next=advancePatrolClock(clock,phase,age,dt);
  assert.ok(next>=clock);const z=patrolPose(next).position[2];
  assert.ok(z>=prev&&z-prev<.05,'Continuous forward patrol without backwards steps');
  clock=next;prev=z;
 }
 const edge=patrolLayout.halfLength-2,turn=(2*edge-4)/patrolLayout.npcSpeed;
 assert.equal(patrolPose(turn+patrolLayout.npcTurnSeconds/2).walking,false);
 assert.ok(Math.abs(patrolPose(turn+patrolLayout.npcTurnSeconds/2).yaw-Math.PI*1.5)<1e-8);
 assert.ok(patrolPose(turn+patrolLayout.npcTurnSeconds+.2).position[2]<edge);
 const model=new THREE.Group(),hip=new THREE.Bone();hip.name='mixamorigHips';hip.position.set(0,1,0);model.add(hip);
 const track=new THREE.VectorKeyframeTrack('mixamorigHips.position',[0,.5,1],[0,1,0,.1,1.1,.4,.2,1.03,.9]);
 const clip=new THREE.AnimationClip('Walk',1,[track]),fixed=stabilizePatrolClip(clip,model).tracks[0].values;
 for(let i=0;i<3;i++){assert.ok(Math.abs(fixed[i*3])<1e-6);assert.ok(Math.abs(fixed[i*3+2])<1e-6);}
 assert.ok(Math.abs(fixed[1]-fixed[7])<1e-6);assert.ok(fixed[4]>fixed[1]);assert.ok(track.values[8]>.8);
}
console.log('Hotel patrol: steady route clock, stationary turns and horizontal root-motion removal verified');

import {FreeWorldView,freeBounds,freeRay,freePlacement,freeBlocked,freeGround,freeExitAt,freeSecretDoorAt,freeIceCliffData,validFreeGrid,freeSkyState,freeModelPlacement,validSceneIndex,freeNearbyObstacles,bindSceneIndex,updateTreeSlots,WorldPerformance,WORLD_PERFORMANCE_PROFILES,drivingWorldProfile,selectDetailedActors,worldPixelRatio,worldRenderFar,worldViewRange} from './free_world.js';
import {freeWorldDoorAt} from './lobby_layout.js';
{
 const perf=new WorldPerformance(2);
 const driving=drivingWorldProfile(WORLD_PERFORMANCE_PROFILES[2]);
 assert.equal(drivingWorldProfile(WORLD_PERFORMANCE_PROFILES[2]),driving);
 assert.ok(driving.shadowHz<=4&&driving.maxPixels<=1600000&&driving.nearPose>=1/30);
 assert.equal(WORLD_PERFORMANCE_PROFILES[2].name,'Details');
 for(let i=0;i<60;i++)perf.sample(34);
 assert.equal(perf.tier,0);
 for(let i=0;i<510;i++)perf.sample(16);
 assert.equal(perf.tier,1);
 for(let i=0;i<510;i++)perf.sample(16);
 assert.equal(perf.tier,2);
 const mobile=new WorldPerformance(1);
 for(let i=0;i<1200;i++)mobile.sample(16);
 assert.equal(mobile.tier,1);
 const profile=WORLD_PERFORMANCE_PROFILES[0];
 const actors=Array.from({length:10},(_,i)=>({detail:false,target:{slot:i,position:[i+1,0,0]}}));
 assert.deepEqual(selectDetailedActors(actors,{x:0,z:0},profile),actors);
 const distant=[{detail:false,target:{slot:1,position:[55,0,0]}},{detail:false,target:{slot:2,position:[80,0,0]}}];
 assert.deepEqual(selectDetailedActors([...distant].reverse(),{x:0,z:0},profile),distant);
 assert.deepEqual(selectDetailedActors(actors,{x:0,z:0},WORLD_PERFORMANCE_PROFILES[1]),actors);
 const residents=Array.from({length:8},(_,i)=>({detail:false,target:{slot:-100-i,position:[i+1,0,0]},g:{userData:{}}}));
 for(const tier of WORLD_PERFORMANCE_PROFILES)
  assert.deepEqual(selectDetailedActors(residents,{x:0,z:0},tier),residents,'all eight nearby village NPCs eligible');
 for(const a of residents){a.detail=true;a.g.userData.realisticStatus='ready';}
 assert.deepEqual(selectDetailedActors(residents,{x:0,z:0},profile),residents,'performance tier preserves loaded residents');
 assert.equal(selectDetailedActors(residents,{x:0,z:68},profile).length,8,'loaded village identities retained at edge of view');
 assert.equal(selectDetailedActors(residents,{x:16,z:310},profile).length,8,'distant village originals remain resident');
 residents[0].target.dead=true;assert.ok(selectDetailedActors(residents,{x:0,z:0},profile).includes(residents[0]),'preserve loaded corpse appearance');
 const formerDrivers=Array.from({length:11},(_,i)=>({detail:false,target:{slot:-201-i,driverCar:'car-'+(i+1),position:[i+1,0,0]},g:{userData:{}}}));
 for(const tier of WORLD_PERFORMANCE_PROFILES)
  assert.equal(selectDetailedActors([...residents,...formerDrivers],{x:0,z:0},tier).length,19,'former drivers also retain their originals');
 const spike=new WorldPerformance(2);
 spike.sample(1600);assert.equal(spike.tier,0);assert.equal(spike.peakMs,1600);assert.equal(spike.stalls,1);
 for(let i=0;i<1000;i++)spike.sample(16);
 assert.equal(spike.tier,0,'no detail recovery during stall cooldown');
 for(let i=0;i<500;i++)spike.sample(16);
 assert.equal(spike.tier,1,'detail recovery after stable cooldown');
 spike.sample(120);assert.equal(spike.tier,0);assert.equal(spike.stalls,2);assert.equal(spike.lastStallMs,120);
 assert.ok(worldPixelRatio(2500,1600,1.25,profile)<.55);
 for(const tier of WORLD_PERFORMANCE_PROFILES){
  const dry=worldViewRange(tier,0),wet=worldViewRange(tier,1),zoom=worldViewRange(tier,0,true);
  assert.equal(dry.fogFar,tier.fogFar);assert.ok(dry.fogNear>=72&&dry.fogFar>=110&&dry.fogFar<=145);
  const storm=worldViewRange(tier,1,false,0,0,1);
  assert.ok(storm.fogFar<wet.fogFar&&storm.fogNear<storm.fogFar);
  assert.equal(dry.radius,125);assert.ok(dry.landscapeRadius>=dry.radius&&dry.landscapeRadius<=205);
  assert.equal(dry.effectRadius,tier.effectRadius);
  assert.ok(wet.fogNear<wet.fogFar&&wet.fogFar<dry.fogFar);
  assert.ok(dry.skyScale*420+8<dry.far,'sky remains in camera range');
  for(const view of [dry,wet])assert.ok(worldRenderFar(view)>view.fogFar&&worldRenderFar(view)<view.far);
  assert.equal(worldRenderFar(zoom),zoom.far);
  const flight=worldViewRange(tier,1,false,120);
  assert.ok(flight.fogFar>140&&worldRenderFar(flight)>flight.fogFar&&flight.radius===dry.radius);
  assert.equal(zoom.far,330);assert.ok(zoom.fogFar>=300);
  assert.ok(zoom.skyScale*420+8<zoom.far);
 }
 const low=createCharacter(DEFAULT_CHARACTER,{lowDetail:true,legacyOnly:true,villageNpc:true});
 let meshes=0;low.traverse(o=>{if(o.isMesh)meshes++;});
 assert.ok(meshes>=12&&meshes<=20);
 animateCharacter(low,.1,true,'walk');assert.notEqual(low.userData.legs[0].rotation.x,0);
 disposeCharacter(low);
}
console.log('Adaptive frame budgets, actor LOD, view range and lightweight avatar animation verified');
import {villageBoundsDistance} from './village.js';
{
 const bounds=[[10,0,20],[8,6,12]];
 assert.equal(villageBoundsDistance(bounds,{x:14,z:24}),0);
 assert.equal(villageBoundsDistance(bounds,{x:5,z:24}),5);
 assert.equal(villageBoundsDistance(bounds,{x:21,z:36}),5);
}

import {cloneVillageTemplate,releaseAvatarScene} from './realistic_character.js';
{
 // Synthetic named bone and UUID-based animation target, no external assets.
 const scene=new THREE.Group(),geometry=new THREE.BufferGeometry();
 geometry.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,1,0,0,0,1,0],3));
 geometry.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(new Uint16Array(12),4));
 geometry.setAttribute('skinWeight',new THREE.Float32BufferAttribute([1,0,0,0,1,0,0,0,1,0,0,0],4));
 const texture=new THREE.Texture(),material=new THREE.MeshStandardMaterial({map:texture});
 const mesh=new THREE.SkinnedMesh(geometry,material),bone=new THREE.Bone();
 bone.name='';mesh.add(bone);scene.add(mesh);mesh.bind(new THREE.Skeleton([bone]));
 const clip=new THREE.AnimationClip('idle',1,[new THREE.VectorKeyframeTrack(bone.uuid+'.position',[0,1],[0,0,0,0,.1,0])]);
 const gltf={scene,animations:[clip]},a=cloneVillageTemplate(gltf),b=cloneVillageTemplate(gltf);
 const am=a.model.children[0],bm=b.model.children[0];
 assert.equal(am.geometry,geometry);assert.equal(bm.geometry,geometry);
 assert.notEqual(am.skeleton,bm.skeleton);assert.notEqual(am.skeleton.bones[0],bone);
 assert.equal(a.animations[0].tracks[0].name,am.skeleton.bones[0].uuid+'.position');
 assert.equal(clip.tracks[0].name,bone.uuid+'.position');
 am.skeleton.bones[0].position.x=5;assert.equal(bm.skeleton.bones[0].position.x,0);
 const shared={geometry:new Set([geometry]),materials:new Set([material]),textures:new Set([texture]),skeletons:new Set([mesh.skeleton])};
 let geoDisposals=0,texDisposals=0,matDisposals=0,ownDisposals=0;
 geometry.addEventListener('dispose',()=>geoDisposals++);texture.addEventListener('dispose',()=>texDisposals++);material.addEventListener('dispose',()=>matDisposals++);
 am.material=material.clone();am.material.addEventListener('dispose',()=>ownDisposals++);
 releaseAvatarScene(a.model,shared);assert.equal(ownDisposals,1);assert.equal(geoDisposals+texDisposals+matDisposals,0);
 releaseAvatarScene(b.model,shared);assert.equal(geoDisposals+texDisposals+matDisposals,0);
 releaseAvatarScene(scene);assert.equal(geoDisposals+texDisposals+matDisposals,3);
}
console.log('Village avatar templates: independent skeletons, UUID bindings, safe shared resource disposal');

{
 const near={id:1,hp:100,bounds:[[.5,0,.5],[1,1,1]]};
 const far={id:2,hp:100,bounds:[[80,0,80],[2,2,2]]};
 const edge={id:3,hp:100,bounds:[[7.8,0,7.8],[.4,1,.4]]};
 const rows=[near,far,edge],indexed=rows.slice();
 const packet={version:1,epoch:1,count:3,cellSize:8,buildings:[],cells:{'0:0':[0,2],'10:10':[1],'0:1':[2],'1:0':[2],'1:1':[2]}};
 assert.ok(validSceneIndex(packet,3));assert.ok(!validSceneIndex({...packet,count:4},4));
 indexed.spatial=packet;assert.equal(freeNearbyObstacles(indexed,1,1,.3).length,2);
 // Repeated same-cell queries may reuse the broad-phase index, but never a
 // stale collision body or stale HP. Source order determines exact ray ties.
 for(let i=0;i<200;i++)assert.deepEqual([...freeNearbyObstacles(indexed,1,1,.3)],[near,edge]);
 near.hp=0;assert.equal(freeNearbyObstacles(indexed,1,1,.3)[0].hp,0);
 near.hp=100;
 const replacement={...near,id:'new-body'};indexed[0]=replacement;
 assert.equal(freeNearbyObstacles(indexed,1,1,.3)[0],replacement);
 indexed[0]=near;
 // A new server collision packet or revision cannot share cached indices.
 const changed={...packet,epoch:2,cells:{'0:0':[2,0],'10:10':[1],'0:1':[2],'1:0':[2],'1:1':[2]}};
 indexed.spatial=changed;assert.deepEqual([...freeNearbyObstacles(indexed,1,1,.3)],[near,edge]);
 indexed.spatial=packet;
 for(const x of [0,.75,1,7.7,8,8.3,80,81,120])for(const z of [0,.75,1,7.7,8,8.3,80,81,120]){
  assert.equal(freeBlocked(indexed,x,.1,z),freeBlocked(rows,x,.1,z));
  assert.equal(freeGround(indexed,x,1.1,z),freeGround(rows,x,1.1,z));
 }
 assert.deepEqual(freeRay(indexed[0].bounds[0],[1,0,0],indexed),freeRay(indexed[0].bounds[0],[1,0,0],rows));
 assert.deepEqual(freeRay([0,.5,1],[1,0,0],indexed),freeRay([0,.5,1],[1,0,0],rows));
 assert.deepEqual(freeRay([7,.5,8],[1,0,0],indexed),freeRay([7,.5,8],[1,0,0],rows));
 assert.equal(freeNearbyObstacles(indexed,0,0,300),indexed);
}
console.log('Server-indexed collision and rays match unindexed exact geometry');
{
 const sofa={id:'sofa',bounds:[[0,0,-1],[.89,.91,2]]};
 const table={id:'coffee',bounds:[[1.38,0,-.6],[.57,.51,1.2]]};
 const eye=[.57,1.17,0],down=[.77,-.638,0];
 assert.equal(freeRay(eye,down,[sofa,table],2.5).id,'sofa');
 assert.equal(freeRay(eye,down,[sofa,table],2.5,false,undefined,sofa.id).id,'coffee');
 const wall={id:'wall',bounds:[[1.1,0,-2],[.1,2.4,4]]};
 assert.equal(freeRay(eye,down,[sofa,table,wall],2.5,false,undefined,sofa.id).id,'wall');
}
{
 const hit=freeRay([0,1.5,0],[0,-1,0],[]);
 assert.equal(hit.normal[1],1);
 const floor=freePlacement(hit,[2,2,2],[]);
 assert.equal(floor.cell[1],0);
 const blocks=[{...floor,id:1}];
 assert.equal(freePlacement(hit,[2,2,2],blocks),null);
 const top=freeRay([0,2,0],[0,-1,0],blocks);
 assert.equal(top.id,1);
 const stacked=freePlacement(top,[2,1,2],blocks);
 assert.equal(stacked.cell[1],2);
 assert.equal(freeGround(blocks,0,1.2,0),1);
 assert.ok(freeBlocked(blocks,0,.1,0));
 assert.ok(!freeBlocked(blocks,0,1,0));
 assert.equal(freeBounds(stacked).s[1],.5);
 assert.ok(validFreeGrid([0,0,70],[2,2,2]));
 assert.ok(!validFreeGrid([0,0,290],[2,2,2]));
 assert.ok(!freeExitAt([0,1.5,148],[0,0,1]),'old road sign is not a portal');
 for(const x of [0,1,2])assert.ok(freeExitAt([x,1.5,252],[0,0,1]),'both glass doors lead into the lobby');
 assert.ok(freeExitAt([1,1,253.7],[0,0,1]),'crouched at the door');
 for(const eye of [[1,1.65,250],[1,1.65,255],[2.5,1.65,252],[1,3,252]]){
  assert.ok(!freeExitAt(eye,[0,0,1]),'only the reachable entrance rectangle is active');
 }
 assert.ok(!freeExitAt([1,1.65,252],[0,0,-1]));
 assert.ok(freeWorldDoorAt([0,1.5,-64],[0,0,-1]));
 assert.ok(!freeWorldDoorAt([0,1.5,-64],[0,0,1]));
 const west=freeRay([-148,1.5,0],[-1,0,0],[]);
 assert.equal(west.normal[0],1);
 assert.equal(freePlacement(west,[1,4,4],[]).cell[0],-300);
 assert.equal(freeRay([148,1.5,0],[1,0,0],[]),null);
 const east=freeRay([268,1.5,0],[1,0,0],[]);
 assert.equal(east.normal[0],-1);assert.equal(east.dist,2);
 assert.equal(freePlacement(east,[1,4,4],[]),null);
 assert.equal(freeRay([225,1.5,-148],[0,0,-1],[]).dist,2);
 assert.ok(!freeBlocked([],269,0,149));assert.ok(freeBlocked([],270,0,149));
 assert.ok(!freeBlocked([],149,0,149));assert.ok(!freeBlocked([],150,0,150));
 assert.ok(!freeBlocked([],0,0,449));assert.ok(freeBlocked([],0,0,450));
 assert.equal(freeRay([0,1.5,148],[0,0,1],[]),null);
 assert.equal(freeRay([0,1.5,448],[0,0,1],[]).dist,2);
}
console.log('Free World raster, wall/floor placement, stacking, collision and portal tests passed');

{
 const ids=['hospital:shell-1','hospital-module:bed','hospital-interior:wall','fuel:shop-side-0','fuel:pump-0','building-0-0:1'];
 const buildings=ids.map((id,i)=>Object.freeze({id,bounds:[[i,0,0],[1,3,1]],hp:100}));
 const packet={version:1,epoch:1,cellSize:8,count:6,treeSlots:0,buildings,cells:{'0:0':[0,1,2,3,4,5]}};
 const grid={blocks:[],scenery:[],collisionPacket:packet},rain=new RainShelter(r=>r.bounds,freeRay);
 assert.ok(bindSceneIndex(grid));rain.set(grid.obstacles);
 assert.equal(rain.height(.5,.5,true),3);assert.ok(freeBlocked(grid.obstacles,.5,.1,.5));
 grid.collisionPacket={...packet,epoch:2,inactiveServices:['hospital','workshop']};
 assert.ok(bindSceneIndex(grid));rain.set(grid.obstacles);
 assert.equal(rain.height(.5,.5,true),0);assert.ok(!freeBlocked(grid.obstacles,.5,.1,.5));
 assert.equal(freeRay([-.5,1,.5],[1,0,0],grid.obstacles,8,true).id,'fuel:pump-0');
 assert.deepEqual(grid.obstacles.map(p=>p.hp),[0,0,0,0,100,100]);
 assert.ok(buildings.every(p=>p.hp===100&&!p.collisionInactive),'immutable collision baseline');
 grid.collisionPacket={...packet,epoch:3};assert.ok(bindSceneIndex(grid));rain.set(grid.obstacles);
 assert.equal(rain.height(.5,.5,true),3);assert.ok(freeBlocked(grid.obstacles,.5,.1,.5));
}


{
 assert.ok(freeSkyState(.5).day>.99);assert.equal(freeSkyState(0).day,0);
 assert.ok(freeSkyState(.25).twilight>.99);assert.ok(freeSkyState(.75).twilight>.99);
 assert.equal(freeRay([0,23,0],[0,1,0],[]),null);
 const broken={id:2,cell:[-1,0,-1],dims:[2,2,2],hp:0};
 assert.ok(!freeBlocked([broken],0,.1,0));assert.equal(freeGround([broken],0,2,0),0);
 assert.equal(freeRay([0,2,0],[0,-1,0],[broken]).id,null);
 assert.equal(freeRay([0,2,0],[0,-1,0],[broken],8,true).id,2);
}
console.log('Free World open sky, solar cycle and destroyed-object collision checks passed');

{
 const first=freeModelPlacement([10,0,10],.9,90,[]);assert.ok(first);
 assert.equal(first.pose.extent,.9);assert.equal(first.pose.rotation,90);
 const model={id:3,hp:100,...first};assert.equal(freeBounds(model).s[0],.9);
 assert.ok(freeBlocked([model],10,0,10));assert.ok(!freeBlocked([model],11,0,10));
 assert.equal(freeModelPlacement([10,0,10],.4,0,[model]),null);
 assert.ok(freeModelPlacement([11,0,10],.4,180,[model]));
 assert.equal(freeModelPlacement([150,0,0],.9,0,[]),null);
 assert.ok(validFreeGrid([20,0,20],[3,3,3]));
}
console.log('Independent model metric placement, rotation and block grid sizes passed');

{
 assert.ok(freeSecretDoorAt([48,1.5,-148],[0,0,-1],[]));
 assert.ok(!freeSecretDoorAt([48,1.5,-146],[0,0,-1],[]));
 assert.ok(!freeSecretDoorAt([48,1.5,-148],[0,0,1],[]));
 assert.ok(!freeSecretDoorAt([50,1.5,-148],[0,0,-1],[]));
 assert.ok(!freeSecretDoorAt([48,1.5,-148],[0,0,-1],[{id:9,cell:[95,0,-299],dims:[2,4,1],hp:100}]));
 assert.ok(freeBlocked([],48,0,-150));
 for(let side=0;side<4;side++){
  const d=freeIceCliffData(side),n=d.positions.length/3,top=[];
  const xs=d.positions.filter((_,i)=>i%3===0);
  assert.equal(Math.max(...xs),[276,456,156,156][side]);
  assert.equal(Math.min(...xs),[-156,-156,-276,-456][side]);
  assert.ok(n>500&&d.colors.length===n*3&&d.uvs.length===n*2);
  assert.ok(d.positions.every(Number.isFinite)&&d.indices.every(i=>i>=0&&i<n));
  for(let i=0;i<n;i++){const y=d.positions[i*3+1],z=d.positions[i*3+2];if(y<=24)assert.ok(z<=0&&z>=-.120001);else top.push(y);}
  assert.ok(Math.min(...top)>24&&Math.max(...top)-Math.min(...top)>3);
 }
}
console.log('Ice geometry, gate range and collision checks passed');

{
 const tower={kind:'harbor',bounds:[[12.5,0,306.5],[7,84,7]],hp:100};
 const obstacles=new PredictionObstacles([tower]);
 const blocked=(x,z)=>obstacles.blocked({position:[x,.085,z],yaw:0});
 assert.ok(!blocked(0,150)&&!blocked(48,310)&&blocked(16,310)&&blocked(0,449));
 assert.ok(freeBlocked([tower],16,0,310));
 const weather=new FreeWeather(new THREE.Scene(),new THREE.Group(),row=>row.bounds,freeRay);
 weather.setObstacles([tower]);
 weather.terrain={south:450,roads:[{width:8,points:[[48,244],[48,376]]}]};
 assert.equal(weather.shelter.height(16,310),84);
 assert.equal(weather.roadHeight(48,310,0),.085);
 weather.clear();
}
console.log('Coastal driving bounds, tower collision, rain shelter and road heights verified');


import { createFlashlight, updateFlashlight } from './flashlight.js';
{
 const room=new THREE.Scene(),hall=new THREE.Scene(),world=new THREE.Scene();
 const light=createFlashlight('1k');
 assert.ok(light.isSpotLight&&light.castShadow&&light.distance===28);
 assert.equal(light.shadow.mapSize.x,512);
 assert.equal(createFlashlight('2k').shadow.mapSize.x,1024);
 const beam={origin:[1,1.65,2],direction:[0,0,-1]};
 updateFlashlight(light,room,beam);assert.equal(light.parent,room);assert.equal(light.target.parent,room);
 assert.ok(Math.abs(light.position.z-1.72)<1e-8);
 assert.ok(light.target.position.z<light.position.z);
 updateFlashlight(light,hall,{origin:[3,1,4],direction:[1,0,0]});assert.equal(light.parent,hall);assert.equal(light.target.parent,hall);
 assert.ok(!room.children.includes(light)&&!room.children.includes(light.target));assert.ok(light.target.position.x>light.position.x);
 updateFlashlight(light,world,beam);assert.equal(light.parent,world);assert.equal(light.target.parent,world);
 updateFlashlight(light,world,null);assert.equal(light.parent,null);assert.equal(light.target.parent,null);
 updateFlashlight(light,world,beam);assert.equal(light.parent,world);
 updateFlashlight(light,world,{origin:[0,0,0],direction:[0,0,0]});assert.equal(light.parent,null);
}
console.log('Phone flashlight: actual Three.js spotlight, aim, scene switch, shadow quality and off state checks passed');

{
 const scenery={id:'building-test',kind:'house',hp:100,bounds:[[-80,0,-30],[10,6,10]]};
 assert.deepEqual(freeBounds(scenery),{p:[-75,3,-25],s:[10,6,10]});
 assert.ok(freeBlocked([scenery],-75,0,-25));
 assert.ok(!freeBlocked([scenery],-69,0,-25));
 assert.equal(freeRay([-68,1.5,-25],[-1,0,0],[scenery]).id,'building-test');
 const tree={id:'tree-test',kind:'tree',hp:100,bounds:[[-40,0,10],[1,6,1]]};
 assert.ok(freeBlocked([tree],-39.5,0,10.5));
 tree.hp=0;assert.ok(!freeBlocked([tree],-39.5,0,10.5));
}
console.log('Hidden village metric scenery collider checks passed');

import {villageParts,villageFaces,villageColliders,villagePartIndex,villagePrismRay,villagePrismOverlap,VillageNpcMotion,villageFallPose,villageDefeatPose,patchVillageShader,VillageDamageMask,VillageRubble} from './village_damage.js';
import {villageTreeParts,VillageForest,VillageRoads} from './village_landscape.js';
{
 const row={id:'building-test',kind:'house',bounds:[[0,0,0],[10,7.5,10]],damage:{}};
 assert.equal(villageParts(row).length,268);
 assert.equal(villageColliders(row).length,6);

 const cell=villageParts(row).find(p=>p.index===villagePartIndex(7,2,3));assert.ok(cell);
 assert.ok(cell.poly.length>=3&&cell.poly.some((p,i)=>{const q=cell.poly[(i+1)%cell.poly.length];return Math.abs(p[0]-q[0])>.01&&Math.abs(p[1]-q[1])>.01;}));
 const [u,v,n]=cell.axes,point=[0,0,0];point[u]=cell.site[0];point[v]=cell.site[1];point[n]=cell.bounds[0][n]+cell.bounds[1][n]/2;
 const origin=[...point];origin[0]=12;const direction=[-1,0,0];
 assert.ok(villagePrismRay(origin,direction,cell,8));
 assert.equal(freeRay(origin,direction,villageParts(row)).id,cell.id);
 assert.ok(villagePrismOverlap(point.map(n=>n-.01),[.02,.02,.02],cell));
 row.damage[cell.index]=3;assert.equal(villageColliders(row).length,6);
 row.damage[cell.index]=4;assert.ok(!villageColliders(row).some(c=>c.poly?villagePrismOverlap(point.map(n=>n-.01),[.02,.02,.02],c):c.bounds[0].every((n,i)=>point[i]>n&&point[i]<n+c.bounds[1][i])));
 assert.equal(villageParts(row).find(p=>p.id===cell.id).hp,0);
 const mask=new VillageDamageMask(row);
 const entry=villageFaces(row).flatMap((f,face)=>f.parts.map((p,j)=>({p,offset:(face*65+j+1)*4}))).find(v=>v.p.index===cell.index);
 assert.equal(mask.data[entry.offset+3],4);
 assert.ok(mask.cuts.geometry.attributes.position.count>0);
 const group=new THREE.Group(),mesh=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial());group.add(mesh);
 const release=mask.attach(group);
 const shader={uniforms:{},vertexShader:'void main(){vec3 transformed=position; #include <project_vertex>}',fragmentShader:'void main(){#include <clipping_planes_fragment> #include <color_fragment>}'};
 mesh.material.onBeforeCompile(shader,null);
 assert.ok(shader.fragmentShader.includes('if(villageStage>3.5)discard'));
 assert.ok(shader.fragmentShader.includes('#include <color_fragment>'));
 assert.ok(!shader.fragmentShader.includes('diffuseColor.rgb*=')&&!shader.fragmentShader.includes('float crack='));
 assert.ok(shader.vertexShader.includes('modelMatrix*vec4(transformed,1.0)'));
 assert.ok(!shader.vertexShader.includes('\\n')&&!shader.fragmentShader.includes('\\n'));
 assert.ok(shader.uniforms.villageSites.value===mask.texture);
 row.damage={};mask.update(row);assert.equal(mask.data[entry.offset+3],0);
 assert.equal(mask.cuts.geometry.attributes.position.count,0);
 assert.equal(villageColliders(row).length,6);release();mask.dispose();
 // 4 Hz server snapshots with alternating delay, including 20 FPS frames.
 const motion=new VillageNpcMotion();let position=0,last=0;
 const arrivals=Array.from({length:17},(_,i)=>({stamp:i*.25,arrive:i*.25+[.025,.085,.012,.095][i%4]}));
 let j=0;
 for(let i=0;i<230;i++){
  const time=i/60+(i%7===0?.014:0);
  if(time<last)continue;
  while(j<arrivals.length&&arrivals[j].arrive<=time){const stamp=arrivals[j++].stamp;motion.push({motionTime:stamp,position:[stamp*1.15,0,0],velocity:[1.15,0,0],moving:true,yaw:-Math.PI/2},time*1000);}
  const n=motion.frame(time*1000,time-last);last=time;if(!n)continue;
  assert.ok(n.position[0]>=position-.0001&&n.position[0]-position<.17);position=n.position[0];
  if(time>.8)assert.ok(n.moving);
 }
 assert.ok(position>3.7&&position<4.5);
 assert.equal(villageFallPose(0).tilt,0);assert.ok(villageFallPose(.3).tilt>0&&villageFallPose(.3).tilt<Math.PI/2);
 assert.ok(villageFallPose(.78).fallen);assert.equal(villageFallPose(8).tilt,Math.PI/2);
 assert.equal(villageDefeatPose(0,'torso').tilt,0);assert.ok(villageDefeatPose(.4,'left-leg').kneel>0);assert.ok(villageDefeatPose(2,'head').fallen);assert.equal(villageDefeatPose(8,'torso').tilt,Math.PI/2);

}
{
 const scene=new THREE.Scene(),trees=new THREE.Group();scene.add(trees);
 const oak={id:'oak',kind:'tree',hp:100,variant:0,height:10,bounds:[[0,0,0],[1,6.5,1]]};
 const pine={...oak,id:'pine',variant:1,bounds:[[5,0,0],[1,6.5,1]]};
 assert.deepEqual(villageTreeParts(oak),villageTreeParts(oak));
 assert.ok(villageTreeParts(oak).filter(p=>p.type==='branch').length>4);
 assert.equal(villageTreeParts(pine).filter(p=>p.type==='pine').length,7);
 const forest=new VillageForest(trees);forest.set([oak,pine]);
 assert.ok(trees.children.length>=4&&trees.children.every(m=>m.isInstancedMesh));
 const packet={version:1,epoch:1,cellSize:8,count:2,treeSlots:2,buildings:[],cells:{'0:0':[0,1]}};
 const grid={blocks:[],scenery:[oak,pine],collisionPacket:packet};
 assert.ok(bindSceneIndex(grid));
 const rain=new RainShelter(r=>r.bounds,freeRay);
 rain.set(grid.obstacles);
 assert.ok(freeBlocked(grid.obstacles,.5,.1,.5));
 assert.equal(updateTreeSlots(grid,[{...oak,hp:70}]),false);
 assert.equal(grid.obstacles.spatial,packet);
 const stump={...oak,hp:0,fallYaw:0};
 assert.ok(updateTreeSlots(grid,[stump]));
 assert.notEqual(grid.obstacles.spatial,packet);
 assert.equal(grid.obstacles.spatial.cells,packet.cells);
 assert.equal(freeBlocked(grid.obstacles,.5,.1,.5),false);
 assert.equal(rain.height(.5,.5,true),0);
 assert.ok(freeBlocked(grid.obstacles,5.5,.1,.5));
 forest.patch([stump]);
 const fall=forest.falls.get('oak').root;
 assert.ok(fall.children.length>0&&fall.children.every(m=>m.isInstancedMesh));
 forest.patch([{...stump,fallAt:10,fallAge:.08}]);
 assert.equal(forest.falls.get('oak').root,fall);
 forest.patch([oak]);
 assert.equal(forest.falls.size,0);
 assert.ok(updateTreeSlots(grid,[oak]));
 assert.ok(freeBlocked(grid.obstacles,.5,.1,.5));
 assert.ok(rain.height(.5,.5,true)>6);
 forest.set([{...oak,hp:0}]);assert.equal(trees.children.length,1);
 assert.equal(villageTreeParts({...oak,hp:0})[0].type,'stump');
 const cleared={...oak,hp:0,clearStump:true};
 forest.set([cleared]);
 assert.equal(trees.children.length,0);
 assert.ok(forest.rows.has(oak.id));
 forest.patch([{...oak,hp:0}]);assert.equal(trees.children.length,1);
 forest.patch([cleared]);assert.equal(trees.children.length,0);
 forest.set([oak]);forest.patch([{...cleared,fallYaw:0}]);
 assert.ok(forest.falls.get('oak').root.children.length);
 forest.clearFalls();assert.equal(trees.children.length,0);
 forest.set([oak]);assert.ok(trees.children.length>1);
 forest.set([{...oak,hp:0,fallYaw:0}]);assert.equal(forest.falls.size,1);
 const fallen=forest.falls.get(oak.id).root;for(let i=0;i<20;i++)forest.step(.1);
 assert.ok(Math.abs(fallen.quaternion.x)>.6);forest.clearFalls();assert.equal(forest.falls.size,0);
 // A late join must show the remaining fall animation, but not replay old falls.
 forest.set([{...oak,hp:0,fallYaw:Math.PI/2,fallAt:10,fallAge:.8}]);
 assert.equal(forest.falls.size,1);
 assert.ok(Math.abs(forest.falls.get(oak.id).root.quaternion.z)>.1);
 forest.clearFalls();
 forest.set([{...oak,hp:0,fallYaw:Math.PI/2,fallAt:10,fallAge:23}]);
 assert.equal(forest.falls.size,0);
 forest.set([oak]);
 forest.set([oak,{...oak,id:'far-oak',bounds:[[140,0,140],[1,6.5,1]]}]);
 forest.update({x:0,z:0},WORLD_PERFORMANCE_PROFILES[0],1000);
 assert.ok(trees.children.some(m=>m.visible)&&trees.children.some(m=>!m.visible));
 const roadRoot=new THREE.Group(),cube=new THREE.BoxGeometry(1,1,1);
 const roads=new VillageRoads(roadRoot,(root,p,s,mat)=>{const o=new THREE.Mesh(cube,mat);o.position.set(...p);o.scale.set(...s);root.add(o);return o;});
 roads.set([{x:0,z:0,w:7,d:57,kind:'street'},{x:4.57,z:0,w:2,d:57,kind:'walk'},{x:0,z:2,w:7,d:3.1,kind:'crosswalk'}]);
 const logicalRoadParts=roadRoot.children.reduce((sum,o)=>sum+(o.isInstancedMesh?o.count:1),0);
 assert.ok(logicalRoadParts>100&&roadRoot.children.length<logicalRoadParts);
 assert.ok(roads.materials.street.map.isDataTexture&&roads.materials.walk.map.isDataTexture);
 const count=roadRoot.children.length;
 roads.set([{x:0,z:0,w:7,d:57,kind:'street'},{x:4.57,z:0,w:2,d:57,kind:'walk'},{x:0,z:2,w:7,d:3.1,kind:'crosswalk'}]);assert.equal(roadRoot.children.length,count);
 const rubble=new VillageRubble(scene);rubble.spawn({bounds:[[0,1,0],[1,1,1]]});assert.equal(rubble.items.length,5);rubble.step(.1);rubble.clear();assert.equal(rubble.items.length,0);
}
console.log('Village shell damage, repair masks, NPC interpolation, road and forest checks passed');

// Regression for forward/backward jitter in the Free World NPCs.

{
 const motion=new VillageNpcMotion();
 let lastTime=0,lastPosition=0,lastClock=-Infinity;
 const events=[0,.25,.50,.75,1,1.25,1.5,1.75,2,2.25,2.5,2.75,3,3.25,3.5,3.75,4,4.25,4.5,4.75,5].map((stamp,i)=>({stamp,arrive:stamp+[.03,.1,.01,.08][i%4]})).filter(e=>!(e.stamp>1&&e.stamp<2.25));
 // Long dropout plus a stale packet that arrives out of order after recovery.
 events.push({stamp:1.25,arrive:2.65},{stamp:2.25,arrive:2.70});
 events.sort((a,b)=>a.arrive-b.arrive);
 let j=0;
 for(let frame=0;frame<340;frame++){
  const time=frame/60,dt=time-lastTime;lastTime=time;
  while(j<events.length&&events[j].arrive<=time){
   const s=events[j++].stamp;
   motion.push({motionTime:s,position:[Math.min(s,1.0)*1.15+Math.max(0,s-2.25)*1.15,0,0],velocity:[1.15,0,0],moving:true,yaw:-Math.PI/2},time*1000);
  }
  const n=motion.frame(time*1000,dt);if(!n)continue;
  const p=n.position[0];
  assert.ok(motion.time>=lastClock-1e-8,'display clock must never run backwards');
  assert.ok(p>=lastPosition-1e-8,'NPC must not step backwards on packet arrival');
  assert.ok(p<=motion.samples.at(-1).position[0]+1e-8,'no extrapolation past authoritative position');
  assert.ok(p-lastPosition<.17,'no discontinuous step');
  if(time>1.8&&time<2.2)assert.ok(!n.moving,'stop gait when position stops during dropout');
  lastClock=motion.time;lastPosition=p;
 }
 assert.ok(lastPosition>3.8);
}

{
 const npc=createCharacter(DEFAULT_CHARACTER,{legacyOnly:true,villageNpc:true});assert.equal(npc.userData.villageNpc,true);disposeCharacter(npc);
 const player=createCharacter(DEFAULT_CHARACTER,{legacyOnly:true});assert.equal(player.userData.villageNpc,false);disposeCharacter(player);
}
console.log('Village NPC confirmed-sample interpolation and NPC-specific clip preparation verified');

// Long-running NPC gait at varying render rates, with jitter and a dropped packet.

for(const fps of [8,15,30,60,144]){
 const motion=new VillageNpcMotion(),actions={};
 for(const name of ['idle','walk'])actions[name]={weight:0,rate:1,setEffectiveWeight(v){this.weight=v;return this},setEffectiveTimeScale(v){this.rate=v;return this}};
 const r={actions,time:0,walkWeight:0,mixer:{update(dt){this.clock=(this.clock||0)+dt}}};
 const pace=1.35,events=Array.from({length:61},(_,i)=>({stamp:i*.2,arrive:i*.2+[.018,.055,.011,.095,.034][i%5]})).filter(e=>e.stamp!==4.4);
 let j=0,last=0,first=null,lastTime=0,walkFrames=0;
 for(let i=0;i<=fps*11;i++){
  const now=i/fps;
  while(j<events.length&&events[j].arrive<=now){
   const s=events[j++].stamp,trail=[];
   for(let n=31;n>=0;n--){const t=s-n*.05;if(t>=0)trail.push([t,t*pace,0,0,-Math.PI/2,pace])}
   motion.push({motionTime:s,motionTrail:trail,position:[s*pace,0,0],velocity:[pace,0,0],moving:true,yaw:-Math.PI/2},now*1000);
  }
  const pose=motion.frame(now*1000,now-lastTime);lastTime=now;if(!pose)continue;
  advanceVillageGait(r,pose.delta,pose.moving,pose.playback);
  assert.ok(pose.position[0]>=last-1e-7,'no reverse step at '+fps+' FPS');
  assert.ok(Math.abs(actions.idle.weight+actions.walk.weight-1)<1e-9,'normalized blend');
  last=pose.position[0];
  if(now>2){if(first===null)first={time:now,pos:last};assert.ok(pose.moving,'continuous gait at '+fps+' FPS');assert.ok(pose.playback>=.8&&pose.playback<=1.5,'normal stride rate');assert.ok(actions.walk.weight>.97,'walk stays blended in');walkFrames++}
 }
 const actual=(last-first.pos)/(11-first.time);
 assert.ok(Math.abs(actual-pace)<.09,'steady world speed at '+fps+' FPS: '+actual);
 assert.ok(walkFrames>fps*8);
 // A brief stop fades rather than resetting a clip. The two actions expose no reset method.
 for(let n=0;n<30;n++)advanceVillageGait(r,1/60,false,1);
 assert.ok(actions.walk.weight<.02,'fade to idle');
 for(let n=0;n<30;n++)advanceVillageGait(r,1/60,true,1);
 assert.ok(actions.walk.weight>.98,'resume existing walk');
}

console.log('Village NPC continuous gait, animation blending and low-FPS playback verified');

{
 const root=new THREE.Group(),cube=new THREE.BoxGeometry(1,1,1);
 const roads=new VillageRoads(root,(r,p,s,m)=>{const o=new THREE.Mesh(cube,m);o.position.set(...p);o.scale.set(...s);r.add(o);return o;});
 const plan=[{x:-65,z:-30,w:7,d:57,kind:'street'},{x:-69.57,z:-30,w:2,d:57,kind:'walk'},{x:-60.43,z:-30,w:2,d:57,kind:'walk'}];
 roads.set(plan);
 assert.equal(roads.lights.length,8);
 assert.ok(roads.lights.every(l=>l.isPointLight&&l.intensity===0&&!l.visible&&!l.castShadow));
 assert.ok(roads.lights.every(l=>l.distance===17&&l.decay===2&&l.position.y===3.2));
 assert.equal(new Set(roads.lights.map(l=>l.position.x+','+l.position.z)).size,8);
 roads.setNight(.5);assert.ok(roads.lights[0].intensity>0&&roads.lights[0].intensity<115);
 roads.setNight(1);assert.ok(roads.lights.every(l=>l.visible&&l.intensity===105));assert.ok(roads.lamp.emissiveIntensity>2);
 for(let x=-70.57;x<=-59.43;x+=.5)for(let z=-58.5;z<=-1.5;z+=.5){
  const contribution=roads.lights.reduce((sum,l)=>{const d=Math.hypot(x-l.position.x,z-l.position.z,l.position.y);const cutoff=Math.max(0,1-(d/l.distance)**4)**2;return sum+l.intensity*cutoff*l.position.y/(d*d*d);},0);
  assert.ok(contribution>.1,'street and sidewalk are within the modeled local light coverage');
 }
 const old=roads.lights.slice();roads.set(plan);assert.ok(roads.lights.every((l,i)=>l===old[i]));
 roads.set(plan.concat({x:-65,z:-1,w:3,d:18,kind:'path'}));
 assert.equal(roads.lights.length,8);assert.ok(roads.lights.every(l=>l.intensity===105));
 roads.setNight(0);assert.ok(roads.lights.every(l=>!l.visible&&l.intensity===0));
 const fixedRoot=new THREE.Group(),fixed=new VillageRoads(fixedRoot,(r,p,s,m)=>{const o=new THREE.Mesh(cube,m);o.position.set(...p);o.scale.set(...s);r.add(o);return o;},{stableLighting:true});
 fixed.set(plan);const slots=fixed.lightPool.slice();
 fixed.setNight(1,{x:-65,z:-30});assert.ok(slots.every(l=>l.visible&&l.intensity>0));assert.ok(fixed.lights.every(l=>!l.visible));
 fixed.setNight(1,{x:16,z:310},4);assert.ok(slots.every(l=>l.intensity===0),'village lamps fade in the southern district');
 fixed.setNight(1,{x:-65,z:-30});assert.ok(slots.every(l=>l.intensity===105),'nearby street lamps return on approach');
 fixed.setDamage({'lamp:0':0});assert.equal(slots.filter(l=>l.intensity>0).length,7);
 fixed.setDamage({});assert.equal(slots.filter(l=>l.intensity>0).length,8);
 fixed.setNight(0,{x:100,z:100});assert.ok(slots.every(l=>l.visible&&l.intensity===0));
 fixed.set(plan.concat({x:-65,z:-1,w:3,d:18,kind:'path'}));assert.ok(slots.every(l=>l.parent===fixedRoot&&l.visible));
 fixed.clear();
 assert.equal(roads.lamp.emissiveIntensity,.12);
 roads.set([]);assert.equal(roads.lights.length,0);
 cube.dispose();
}
console.log('Village streetlights: day/night, staggered coverage and scene rebuild checks passed');

{
 function simulateColdNpc(stale,withServerClock){
  const motion=new VillageNpcMotion(),pace=1.35,boot=20,epoch=boot+stale;
  motion.push({motionTime:boot,...(withServerClock?{serverTime:epoch}:{}),position:[0,0,0],moving:false,velocity:[0,0,0],yaw:-Math.PI/2,motionTrail:[]},0);
  const events=[];
  for(let i=1;i<=49;i++){
   const t=i*.25,stamp=epoch+t,trail=[];
   for(let n=31;n>=0;n--){const u=t-n*.05;if(u>=0)trail.push([epoch+u,Math.max(0,u-1)*pace,0,0,-Math.PI/2,u>1?pace:0]);}
   events.push({arrive:t+[.025,.05,.012,.08][i%4],packet:{motionTime:stamp,...(withServerClock?{serverTime:stamp+.018}:{}),motionTrail:trail,position:[Math.max(0,t-1)*pace,0,0],moving:t>1,velocity:[t>1?pace:0,0,0],yaw:-Math.PI/2}});
  }
  let j=0,prev=0,first=null;
  for(let i=0;i<=720;i++){
   const t=i/60;
   while(j<events.length&&events[j].arrive<=t)motion.push(events[j++].packet,t*1000);
   const pose=motion.frame(t*1000,1/60);if(!pose)continue;
   assert.ok(pose.position[0]>=prev-1e-8,'no backward step at cold start');
   if(t>=3){
    if(first===null)first=pose.position[0];
    assert.ok(pose.moving,'gait stays active after first appearance');
    assert.ok(pose.position[0]-prev<.04,'no packet-sized jump');
    assert.ok(motion.samples.at(-1).stamp-motion.time<.8,'timeline recovered');
   }
   prev=pose.position[0];
  }
  const speed=(prev-first)/9;
  assert.ok(Math.abs(speed-pace)<.08,'normal patrol speed: '+speed);
  return speed;
 }
 for(const seconds of [0,3,180,3600])for(const clock of [false,true])simulateColdNpc(seconds,clock);
 const motion=new VillageNpcMotion();
 const trail=Array.from({length:21},(_,i)=>[100+i*.05,i*.05*1.35,0,0,-Math.PI/2,1.35]);
 motion.push({motionTime:101,serverTime:101,position:[1.35,0,0],velocity:[1.35,0,0],moving:true,yaw:-Math.PI/2,motionTrail:trail},2000);
 const initial=motion.frame(2000,0),next=motion.frame(2016,0.016);
 assert.ok(Math.abs(initial.position[0]-.675)<1e-6);
 assert.ok(next.position[0]>initial.position[0]&&next.position[0]-initial.position[0]<.04);
}
console.log('Village NPC cold start, stale simulation timestamps and initial display pose verified');


import {applyMeleePose,villageReactionPose,applyVillageNpcReaction,resetRoomAvatarPose,applyRoomAvatarPose,applyVillageStaffUniform,applyVillageActivity,syncHomeDetails,updateRoomAvatarProp,clearRoomAvatarProps,syncAvatarWounds,clearAvatarWounds,avatarPropGrips} from './avatar_room_pose.js';
{
 
for(let frame=0;frame<=360;frame++){
 const phase=frame*Math.PI/30,healthy=villageReactionPose(Infinity,null,[],phase,true);
 assert.equal(healthy.roll,0);assert.equal(healthy.pitch,0);assert.equal(healthy.dip,0);assert.equal(healthy.leftBend,0);assert.equal(healthy.rightBend,0);
 const left=villageReactionPose(1,'left-leg',['left-leg'],phase,true);
 const right=villageReactionPose(1,'right-leg',['right-leg'],phase,true);
 assert.ok(left.roll<0&&right.roll>0);assert.ok(left.leftBend>0&&right.rightBend>0);assert.equal(left.rightBend,0);assert.equal(right.leftBend,0);
 const idle=villageReactionPose(1,'left-leg',['left-leg'],phase,false);
 assert.equal(idle.limp,0);assert.equal(idle.dip,0);
}
const hit=villageReactionPose(.275,'torso',[],0,false);
assert.ok(hit.flinch>.99&&hit.pitch>.20);
assert.equal(villageReactionPose(.55,'torso',[],0,false).flinch,0);
assert.ok(villageFallPose(.36,1,.36).fallen);assert.ok(!villageFallPose(.36).fallen);

 const avatar=createCharacter(DEFAULT_CHARACTER,{legacyOnly:true,villageNpc:true});
 animateCharacter(avatar,1/60,true,'walk');
 const body=avatar.userData.body,before=body.quaternion.clone(),height=body.position.y,knee=avatar.userData.knees[0],kneeBefore=knee.quaternion.clone();
 applyVillageNpcReaction(avatar,{age:.275,zone:'left-leg',legs:['left-leg'],moving:true});
 assert.ok(body.quaternion.angleTo(before)>.05);assert.ok(body.position.y<height);assert.ok(knee.quaternion.angleTo(kneeBefore)>.05);
 resetRoomAvatarPose(avatar);assert.ok(body.quaternion.angleTo(before)<1e-6);assert.ok(Math.abs(body.position.y-height)<1e-6);assert.ok(knee.quaternion.angleTo(kneeBefore)<1e-6);
 const rightKnee=avatar.userData.knees[1],rightBefore=rightKnee.quaternion.clone();
 for(const sign of [-1,1]){
  avatar.userData.phase=sign*Math.PI/2;
  applyVillageNpcReaction(avatar,{age:.275,zone:'fire',moving:true});
  assert.ok(body.quaternion.angleTo(before)>.04);
  assert.equal(knee.quaternion.angleTo(kneeBefore)>.2,sign===-1);
  assert.equal(rightKnee.quaternion.angleTo(rightBefore)>.2,sign===1);
  resetRoomAvatarPose(avatar);
  assert.ok(body.quaternion.angleTo(before)<1e-6&&rightKnee.quaternion.angleTo(rightBefore)<1e-6);
 }
 disposeCharacter(avatar);
 // The browser used to create an invisible transform-only carrier for
 // distant peers. Assert a mesh-bearing body even under browser policy.
 const previous=globalThis.window;globalThis.window={};
 try{
  const peer=createCharacter(DEFAULT_CHARACTER,{legacyOnly:true,visibleDistanceBody:true,lowDetail:true});
  let count=0;peer.traverseVisible(o=>{if(o.isMesh)count++;});assert.ok(count>0);
  animateCharacter(peer,1/30,false,'walk');const body=peer.userData.body,q=body.quaternion.clone();
  applyVillageNpcReaction(peer,{age:.275,zone:'torso',remotePlayer:true});assert.ok(body.quaternion.angleTo(q)>.05);
  resetRoomAvatarPose(peer);assert.ok(body.quaternion.angleTo(q)<1e-6);disposeCharacter(peer);
 }finally{if(previous===undefined)delete globalThis.window;else globalThis.window=previous;}
}
{
 const scene=new THREE.Scene(),room=new ShotEffects(scene),world=new ShotEffects(scene,300);
 for(const effect of [room,world])effect.fire({origin:[0,1.58,0],direction:[1,0,0],distance:200,impact:true});
 assert.equal(room.items.find(e=>e.kind==='trail').to.x,8);
 const trail=world.items.find(e=>e.kind==='trail');
 assert.equal(trail.to.x,200);assert.equal(trail.length,200);
 world.update(.05);assert.ok(trail.mesh.position.x>8);
 for(let i=0;i<20;i++)world.update(.05);
 assert.ok(world.items.every(e=>e.kind!=='trail'));
 world.fire({origin:[0,1,0],direction:[1,0,0],distance:400,impact:false});
 assert.equal(world.items.find(e=>e.kind==='trail').to.x,300);
}
console.log('NPC regional reactions, reversible pose overlays and extended Free World tracer regression passed');

{
 const root=new THREE.Group(),mesh=new THREE.Mesh(new THREE.BoxGeometry(1,2,1),new THREE.MeshBasicMaterial({visible:false}));root.position.set(80,1,0);root.add(mesh);
 const marks=new FreeWorldImpactMarks();
 const impact={id:1,target:'block:1',kind:'block',object:1,origin:[0,1,0],direction:[1,0,0],distance:79.5,severity:1};
 const resolve=()=>[{root,kind:'wall'}];
 marks.syncWorld([impact],resolve);assert.equal(marks.live.size,1);
 const decal=marks.live.get(1);assert.equal(decal.parent,root);assert.ok(decal.geometry.attributes.position.count>0);
 marks.syncWorld([impact],resolve);assert.equal(marks.live.get(1),decal);
 marks.syncWorld([] ,resolve);assert.equal(marks.live.size,0);assert.equal(decal.parent,null);
 marks.syncWorld([impact],()=>[]);assert.equal(marks.live.size,0);
 marks.syncWorld([impact],resolve);assert.equal(marks.live.size,1);
 marks.clearWorld();assert.equal(marks.live.size,0);
 const burst=Array.from({length:14},(_,i)=>({...impact,id:100+i}));
 marks.syncWorld(burst,resolve);
 assert.ok(marks.live.size>=1&&marks.live.size<=2,
  'An impact event cannot raycast all fourteen original facades in one main-thread turn');
 assert.equal(marks.live.size+marks.worldPending.size,burst.length,
  'Every confirmed hit remains queued or already projected');
 for(let i=0;i<20&&marks.worldPending.size;i++)marks.stepWorld(0);
 assert.equal(marks.live.size,burst.length,'Original-model decals eventually project without disappearing');
 assert.equal(marks.worldPending.size,0);
 marks.syncWorld([],resolve);assert.equal(marks.live.size,0);
}
console.log('Free World hotel-style projected impacts, bounded per-frame raycasts and cleanup passed');

{
 // Building surfaces, decal masks and shadow materials must never apply
 // a whole-cell crack pattern or color change to surviving original textures.
 for(const kind of ['surface','decal','depth','distance']){
  const shader={uniforms:{},vertexShader:'void main(){ #include <project_vertex> }',fragmentShader:'void main(){ #include <clipping_planes_fragment> #include <color_fragment> }'};
  patchVillageShader(shader,{},kind==='surface');
  assert.ok(shader.fragmentShader.includes('if(villageStage>3.5)discard'));
  assert.ok(shader.fragmentShader.includes('#include <color_fragment>'));
  assert.ok(!shader.fragmentShader.includes('diffuseColor')&&!shader.fragmentShader.includes('float crack='));
 }
}
console.log('Village damage shader clips destroyed cells without painting crack patterns on intact surfaces');

import {preparedDoorTriangles,VillageView,orientCityModel} from './village.js';
{
 // Two orientations, closed/open/destroyed door, adjacent intact walls,
 // front face prism clipping after damage, and the original asset leaf split.
 for(const side of [-1,1]){
  const x=side===1?-75:-55,z=-49,row={id:'door-test',kind:'house',variant:0,bounds:[[side===1?x-10:x,0,z-5],[10,7.5,10]],damage:{},door:{side,front:x,z,width:1.06,height:2.4,bounds:[[side===1?x-.85:x,0,z-.53],[.85,2.4,1.06]],open:false}};
  const floor=.1875,origin=[x+side*2,1.6,z],dir=[-side,0,0];
  assert.equal(villageParts(row).length,269);
  assert.ok(freeBlocked(villageColliders(row),x-side*.4,floor,z));
  assert.equal(freeRay(origin,dir,villageColliders(row),4).id,'door-test:448');
  row.door.open=true;
  assert.ok(!freeBlocked(villageColliders(row),x-side*.4,floor,z));
  assert.ok(!freeBlocked(villageColliders(row),x-side*2,floor,z));
  assert.ok(freeBlocked(villageColliders(row),x-side*.4,floor,z+1));
  assert.equal(freeRay(origin,dir,villageColliders(row),4),null);
  assert.equal(freeRay(origin,dir,villageParts(row).filter(p=>!p.doorLeaf),4),null);
  const floorTop=freeGround(villageColliders(row),x-side*.4,.20,z);assert.ok(Math.abs(floorTop-floor)<1e-8);
  // At high render rates a movement step can be shorter than the old
  // 3 cm mismatch between the support and character collision radii.
  const obstacles=villageColliders(row);
  for(const step of [.01,.025,.08]){
   let px=x+side*1.5,py=0;
   for(let i=0;i<Math.ceil(4/step);i++){
    const nx=px-side*step;
    if(!freeBlocked(obstacles,nx,py,z)){px=nx;}
    else{
     const top=freeGround(obstacles,nx,py+.20,z);
     if(top>py+.001&&top-py<=.20&&!freeBlocked(obstacles,nx,top,z)){px=nx;py=top;}
    }
    py=freeGround(obstacles,px,py,z);
   }
   assert.ok((x-px)*side>2.4,'walk across the doorway threshold without jumping');
   assert.ok(Math.abs(py-floor)<1e-8);
  }
  row.door.open=false;row.damage[448]=4;
  assert.ok(!freeBlocked(villageColliders(row),x-side*.4,floor,z));
  delete row.damage[448];assert.ok(freeBlocked(villageColliders(row),x-side*.4,floor,z));
  const mask=new VillageDamageMask(row);assert.equal(mask.uniforms.villageHasDoor.value,1);mask.dispose();
 }
 const makeGeometry=(count,start,length,tris)=>({attributes:{position:{count,getX:()=>0,getY:()=>1,getZ:()=>4.9}},index:{array:Array.from({length:tris*3},(_,i)=>start+i%length)}});
 const g=makeGeometry(3960,856,268,184);assert.equal(preparedDoorTriangles('shop-a','MI_Trim_MetalConcrete',g).take.length,552);
 assert.equal(preparedDoorTriangles('shop-b','MI_Trim_MetalConcrete',g),null);
 assert.equal(preparedDoorTriangles('shop-a','MI_Trim_MetalConcrete',makeGeometry(3960,856,268,183)),null);
 // A VillageView always owns a VillageForest. Exercise the real forest
 // step together with the door animation without rebuilding tree textures.
 const fake=new THREE.Group();fake.rotation.y=0;
 const fallenRoot=new THREE.Group(),forest=Object.create(VillageForest.prototype);
 forest.falls=new Map([['test-tree',{root:fallenRoot,axis:new THREE.Vector3(-1,0,0),age:0}]]);
 const view={forest,buildings:new Map([['test',{doorPivot:fake,doorAngle:-Math.PI/2}]])};
 for(let i=0;i<60;i++)VillageView.prototype.step.call(view,1/60);
 assert.ok(Math.abs(fake.rotation.y+Math.PI/2)<.001);
 assert.ok(Math.abs(forest.falls.get('test-tree').age-1)<1e-8,'village step advances tree fall time');
 assert.ok(Math.abs(fallenRoot.quaternion.x)>.30,'tree falls while door animates');
 for(let i=0;i<220;i++)VillageView.prototype.step.call(view,.1);
 assert.equal(forest.falls.size,0,'fallen tree expires through village step');
}
console.log('Village doors and forest: physical opening, asset extraction, combined animation and tree cleanup verified');

import {VillageInterior,makeInteriorProp,interiorMaterials,createHospitalModule,updateHospitalModule,stepHospitalModule} from './village_interior.js';
{
 const root=new THREE.Group(),view=new VillageInterior(root,{stableLighting:true});
 const room=(index,x,floor)=>({id:'h:light:'+index,building:'h',index,storey:floor?2:1,floor,lamp:[x,floor+2.35,0],bounds:[[x-.07,floor+1.07,-1],[.14,.18,.065]],normal:[0,0,1],radius:3.2,zones:[[x-1,-1,x+1,1]]});
 const a=room(0,0,0),b=room(1,2.4,0),c=room(2,0,2.87);
 const row={id:'h',rooms:[a,b,c],roomLights:{},interior:[]};
 view.set([row]);assert.equal(view.roomEntries.size,3);view.setNight(1,{x:0,y:0,z:0});assert.ok(view.lightPool.every(l=>l.intensity===0));
 row.roomLights={0:true,1:true,2:true};view.set([row]);view.setNight(1,{x:0,y:0,z:0});
 assert.ok(view.roomEntries.get(a.id).diffuser.emissiveIntensity>0);
 assert.equal(view.lightPool.filter(l=>l.intensity>0).length,1);assert.ok(Math.abs(view.lightPool[0].position.y-2.22)<.001);
 row.roomLights={1:true,2:true};view.set([row]);view.setNight(1,{x:0,y:0,z:0});
 assert.equal(view.roomEntries.get(a.id).diffuser.emissiveIntensity,0);assert.ok(view.lightPool.every(l=>l.intensity===0));
 view.setNight(0,{x:2.4,y:0,z:0});assert.ok(view.lightPool[0].intensity>0);
 view.setNight(1,{x:40,y:0,z:0});assert.ok(view.lightPool.some(l=>l.intensity>0),'switched-on room remains lit outside old 22m cutoff');
 view.setNight(0,{x:0,y:2.87,z:0});assert.ok(Math.abs(view.lightPool[0].position.y-5.09)<.001);
 view.set([]);view.setNight(1,{x:0,y:0,z:0});assert.equal(view.roomEntries.size,0);assert.ok(view.lightPool.every(l=>l.intensity===0));
}
console.log('Independent switched room fixtures, floor-aware local light budget and cleanup verified');
{
 const types=['sofa','coffee','media','bed','dresser','kitchen','dining','chair','bookcase','shelf','checkout','produce','crate','cafe-counter','cafe-table','lamp','plant'];
 const materials=interiorMaterials(),root=new THREE.Group(),interior=new VillageInterior(root);
 const row={id:'interior-test',kind:'house',bounds:[[0,0,0],[10,7.5,10]],damage:{},interior:types.map((type,i)=>({index:512+i,type,theme:'home',side:1,bounds:[[i*3,.1875,0],[1.4,1.86,2.1]]}))};
 interior.set([row]);assert.equal(interior.entries.size,types.length);
 for(const item of row.interior){
  const e=interior.get(row.id+':'+item.index),box=new THREE.Box3().setFromObject(e.root);
  assert.ok(!box.isEmpty()&&[...box.min.toArray(),...box.max.toArray()].every(Number.isFinite));
  assert.ok(e.root.children.some(m=>m.isMesh));
  const [b,s]=item.bounds;
  for(const [axis,i] of [['x',0],['y',1],['z',2]]){assert.ok(box.min[axis]>=b[i]-.0001);assert.ok(box.max[axis]<=b[i]+s[i]+.0001);}
 }
 const lamp=interior.get(row.id+':'+(512+types.indexOf('lamp'))),pos=lamp.root.position;
 interior.setNight(0,{x:pos.x,z:pos.z});assert.ok(lamp.root.userData.interiorLight.visible);
 const day=lamp.root.userData.interiorLight.intensity;
 interior.setNight(1,{x:pos.x,z:pos.z});assert.ok(lamp.root.userData.interiorLight.intensity>day);
 const furniture=villageParts(row).filter(p=>p.furniture);
 assert.equal(furniture.length,types.length);assert.ok(villageColliders(row).some(p=>p.id===furniture[0].id));
 row.damage[furniture[0].index]=4;interior.set([row]);
 assert.ok(!interior.get(furniture[0].id).root.visible);
 assert.ok(!villageColliders(row).some(p=>p.id===furniture[0].id));
 delete row.damage[furniture[0].index];interior.set([row]);assert.ok(interior.get(furniture[0].id).root.visible);
 interior.set([]);assert.equal(root.children.length,0);
}
console.log('Village furniture meshes, collision, repair and interior lighting verified');

{
 const interior=new VillageInterior(new THREE.Group());
 const home=(id,x)=>({id,interior:['desk','toilet','basin','sofa'].map((type,i)=>({
  index:528+i,type,houseRoom:i,theme:'home',side:1,bounds:[[x+i*2,2.87,0],[.67,1.22,1.54]]
 }))});
 const a=home('a',0),b=home('b',22);
 interior.set([a,b]);
 const first=interior.get('a:528').root,second=interior.get('b:528').root;
 assert.equal(first.children[0].geometry,second.children[0].geometry);
 for(const {root} of interior.entries.values()){
  assert.equal(root.children.length,1,'One draw per independent residential prop');
  assert.ok(root.children[0].geometry.attributes.color);
 }
 interior.setNight(0,{x:0,y:.12,z:0});assert.ok(!first.visible);
 interior.setNight(0,{x:0,y:2.87,z:0});assert.ok(first.visible&&!second.visible);
 let releases=0;first.children[0].geometry.addEventListener('dispose',()=>releases++);
 interior.set([b]);assert.equal(releases,0);
 interior.set([]);assert.equal(releases,1);
}

{
 const avatar=createCharacter(DEFAULT_CHARACTER,{legacyOnly:true});
 animateCharacter(avatar,1/60,false,'walk');const body=avatar.userData.body,original=body.position.y;
 applyRoomAvatarPose(avatar,{kind:'sit',hip:.69},null);
 assert.ok(Math.abs(body.position.y-(.69-.925*avatar.userData.height))<1e-7);
 assert.ok(Math.abs(avatar.userData.legs[0].rotation.x-1.30)<1e-7);
 resetRoomAvatarPose(avatar);assert.ok(Math.abs(body.position.y-original)<1e-7);
 disposeCharacter(avatar);
}
console.log('Free World chair pose and standing restoration verified');
{
 // Production player and peer paths share the floor and pillow anchor
 // supplied by the host. Exercise each placement in the actual prop frame.
 const scene=new THREE.Scene(),mats=interiorMaterials(),noop=()=>{};
 const view=Object.assign(Object.create(FreeWorldView.prototype),{
  scene,effects:{update:noop},village:{rubble:{step:noop},step:noop},models:{physicsModels:()=>[]},
  traffic:{},peers:new Map(),preparePeerDetails:noop,performance:{nearPose:.05,npcHighRadius:25,shadowActorRadius:10},
  avatar:()=>{const g=createCharacter(DEFAULT_CHARACTER,{legacyOnly:true,lowDetail:true});scene.add(g);return g;}
 });
 const local=view.avatar(),peer=view.avatar(),actor={g:peer,poseElapsed:0};
 view.local=local;view.peers.set(3,actor);
 for(const side of [-1,1])for(const flip of [false,true])for(const slot of [0,1]){
  const forward=side*(flip?-1:1),yaw=-forward*Math.PI/2,depth=2.02,width=1.56;
  const bed=makeInteriorProp({type:'bed',side,flip,index:628,houseRoom:2,bounds:[[4-depth/2,2.9,-3-width/2],[depth,.88,width]]},mats);
  const position=[4-forward*depth*.28,2.9,-3+(slot?1:-1)*width*.23];
  const seat={id:'bed',type:'bed',kind:'lie',hip:.76,eye:.94,position,yaw,slot};
  const player={x:position[0],y:position[1],z:position[2],yaw:yaw+.25,stance:'walk'};
  actor.target={slot:3,yaw:player.yaw,stance:'walk',position,seat};actor.poseAt=-Infinity;
  view.step(1/30,player,{slot:1},true,null,null,seat);
  for(const g of [local,peer]){
   const head=bed.worldToLocal(g.userData.head.getWorldPosition(new THREE.Vector3()));
   const knee=bed.worldToLocal(g.userData.knees[0].getWorldPosition(new THREE.Vector3()));
   assert.ok(Math.abs(head.x-depth*.28)<.06&&Math.abs(head.y-.805)<.002,'Head rests on pillow');
   assert.ok(Math.abs(head.z-(position[2]+3)*Math.cos(bed.rotation.y))<1e-5,'Pillow slot follows furniture flip');
   assert.ok(knee.x<head.x-.90&&knee.y>.62,'Legs point toward the foot of the bed');
  }
  view.step(1/30,player,{slot:1},false,null,null,seat);
  assert.ok(!local.visible&&peer.visible,'Only the first-person body hides');
 }
 for(const [type,hip] of [['chair',.69],['toilet',.60],['sofa',.66]]){
  const position=[4,2.9,-3],seat={id:type,type,kind:'sit',hip,eye:hip+.51,position,yaw:Math.PI/2};
  actor.target={slot:3,stance:'walk',position,seat,yaw:seat.yaw};actor.poseAt=-Infinity;
  view.step(1/30,{x:4,y:2.9,z:-3,yaw:seat.yaw,stance:'walk'},{slot:1},true,null,null,seat);
  for(const g of [local,peer]){
   const hipPoint=g.userData.legs[0].getWorldPosition(new THREE.Vector3());
   assert.ok(Math.abs(hipPoint.y-2.9-hip)<.001);
   assert.ok(g.userData.knees[0].getWorldPosition(new THREE.Vector3()).x<hipPoint.x-.3);
  }
 }
 for(const g of [local,peer]){resetRoomAvatarPose(g);assert.ok(Math.abs(g.userData.body.rotation.x)<1e-5);disposeCharacter(g);}
 for(const height of [0,1,2]){
  const g=createCharacter({...DEFAULT_CHARACTER,height},{legacyOnly:true,lowDetail:true});
  for(const [type,hip] of [['bed',.76],['chair',.69],['toilet',.60],['sofa',.66]]){
   resetRoomAvatarPose(g);applyRoomAvatarPose(g,{kind:type==='bed'?'lie':'sit',type,hip});
   const bounds=new THREE.Box3().setFromObject(g,true);
   if(type==='bed')assert.ok(bounds.min.z>=-1.48&&bounds.max.z<=.23&&bounds.min.y>.54,'Short single bed fits all heights');
   else assert.ok(Math.abs(bounds.min.y)<.005,'Soles rest on floor');
  }
  disposeCharacter(g);
 }
}
console.log('First and third person furniture poses, flipped double-bed pillows and seated peers verified');

{
 // A resident is rendered where the server places the cushion. Discard
 // buffered gait samples when leaving, even after a long simulated night.
 const scene=new THREE.Scene(),noop=()=>{},player={x:1,y:0,z:0};
 const view=Object.assign(Object.create(FreeWorldView.prototype),{
  scene,effects:{update:noop},village:{rubble:{step:noop},step:noop},models:{physicsModels:()=>[]},
  traffic:{pedestrianBlocked:()=>false},peers:new Map(),preparePeerDetails:noop,
  performance:{nearPose:.05,npcHighRadius:25,npcRadius:44,shadowActorRadius:10},
  avatar:()=>{const g=createCharacter(DEFAULT_CHARACTER,{legacyOnly:true,lowDetail:true,villageNpc:true});scene.add(g);return g;}
 });
 const resident={slot:-10,avatar:DEFAULT_CHARACTER,yaw:0,stance:'walk',life:1,position:[0,0,0],motionTime:2};
 const chair={id:'chair',type:'chair',kind:'sit',hip:.69,position:[0,0,0],yaw:0,slot:0};
 const sofa={...chair,id:'sofa',type:'sofa',hip:.66};
 const bed={...chair,id:'bed',type:'bed',kind:'lie',hip:.76};
 view.sync([{...resident,seat:chair,activity:'eating'}]);
 const a=view.peers.get(-10),g=a.g,u=g.userData;
 function sample(phase=0){
  a.poseAt=-Infinity;u.villageActivityPhase=phase;
  view.step(1/30,player,null,false);
 }
 sample();
 const spoon=u.spoon,table=spoon.position.clone();
 assert.ok(spoon.visible&&table.y<1.10&&table.z<-.30);
 sample(1.48);
 assert.ok(spoon.visible&&spoon.position.y>table.y+.22);
 assert.ok(Math.abs(u.legs[0].getWorldPosition(new THREE.Vector3()).y-chair.hip)<.002);
 view.sync([{...resident,seat:sofa,activity:'watchingTV'}]);
 sample();
 assert.equal(spoon.visible,false);
 const yaw=u.head.rotation.y;
 sample(1.6);assert.notEqual(u.head.rotation.y,yaw);
 view.sync([{...resident,seat:bed,activity:'sleeping'}]);
 sample();
 assert.equal(a.motion,null);
 assert.ok(Math.abs(u.head.getWorldPosition(new THREE.Vector3()).y-.805)<.002);
 const position=[0,0,1.1];
 view.sync([{...resident,position,motionTime:2200,motionTrail:[[2199.8,0,0,0,0,2.1]]}]);
 assert.equal(a.motion.samples.length,1);
 assert.equal(a.seatTransfer.ms,680);
 a.seatTransfer.ms=100000;a.seatTransfer.at=performance.now()-50000;sample();
 assert.ok(g.position.z>.32&&g.position.z<.80&&u.body.rotation.x>.4&&u.body.rotation.x<1.25);
 a.seatTransfer.at-=100001;sample();
 assert.equal(a.motion.walking,false);assert.deepEqual(g.position.toArray(),position);
 assert.ok(Math.abs(u.body.rotation.x)<1e-6);
 view.sync([{...resident,position,motionTime:2201,activity:'cooking'}]);
 sample();assert.ok(spoon.visible&&spoon.position.y>1.10);
 view.sync([{...resident,position,motionTime:2202,activity:'evade'}]);
 sample();assert.equal(spoon.visible,false);
 const face={morphTargetDictionary:{eyeBlinkLeft:0,eyeBlinkRight:1,jawOpen:2},morphTargetInfluences:[0,0,0]};
 const actor={userData:{realistic:{morphMeshes:[face]}}};
 syncHomeDetails(actor,'sleeping');assert.deepEqual(face.morphTargetInfluences,[1,1,0]);
 syncHomeDetails(actor,null);assert.deepEqual(face.morphTargetInfluences,[0,0,0]);
 disposeCharacter(g);
}
console.log('NPC meal, sofa, sleep, exit, motion history and cooking poses verified');

{
 for(const [role,model,topColor] of [['market',14,3],['cafe',5,0]]){
  const g=createCharacter({...DEFAULT_CHARACTER,model,top:2,topColor},{legacyOnly:true,villageNpc:true});
  const apron=applyVillageStaffUniform(g,role);
  assert.equal(apron.parent,g.userData.body);assert.equal(apron.children.length,4);
  assert.equal(applyVillageStaffUniform(g,role),apron);
  assert.equal(apron.children[0].material.color.getHex(),role==='market'?0x315c47:0x633e32);
  for(const mesh of apron.children)assert.ok([...mesh.geometry.attributes.position.array].every(Number.isFinite));
  const arm=g.userData.arms[0],before=arm.quaternion.clone(),p=g.position.clone();
  for(let i=0;i<60;i++){resetRoomAvatarPose(g);applyVillageActivity(g,role==='market'?'checkout':'barista',false,1/60);}
  assert.ok(arm.quaternion.angleTo(before)>.025);assert.ok(g.position.equals(p));
  resetRoomAvatarPose(g);assert.ok(arm.quaternion.angleTo(before)<1e-6);
  disposeCharacter(g);
 }
 const player=createCharacter(DEFAULT_CHARACTER,{legacyOnly:true});
 assert.equal(applyVillageStaffUniform(player,'market'),null);disposeCharacter(player);
}
console.log('Free World shop staff uniforms, apron geometry and reversible work poses verified');

import {WEATHER_SECONDS,weatherSchedule,freeWeatherState,WeatherClock,RainShelter,FreeWeather} from './free_weather.js';
import weatherCycle from './weather_cycle.json';
import {rainLoopWave,soundWave} from './audio.js';
import {weaponSoundVariant} from './weapon_pack.js';

// The seeded seasonal clock has distinct storm and winter blocks. Sample
// fractions of their actual fronts, including the dry and melting tails.
function scheduledFront(kind,offset){
 const block=weatherCycle.climate.epochSeconds/WEATHER_SECONDS+offset;
 const {events,strikes}=weatherSchedule(block);
 assert.deepEqual(events.map(e=>e[0]),[kind]);
 const [,start,length]=events[0],base=block*WEATHER_SECONDS;
 return {base,strikes,at:f=>base+start+length*f};
}
const stormFront=scheduledFront('storm',3),snowFront=scheduledFront('snow',31);
{
 const period=WEATHER_SECONDS,base=stormFront.base;
 const storm=f=>freeWeatherState(stormFront.at(f)),snow=f=>freeWeatherState(snowFront.at(f));
 assert.equal(storm(0).label,'Heiter');
 assert.equal(storm(.13).label,'Bewölkt');
 assert.equal(storm(.23).label,'Regen');
 assert.equal(storm(.40).label,'Gewitter');
 assert.equal(storm(.72).rain,0);
 assert.ok(storm(.72).wetness>.6);
 assert.equal(snow(.34).label,'Schneefall');
 const peak=snow(.46);
 assert.ok(peak.snow>.7&&peak.rain===0&&peak.temperature<0&&peak.season==='winter');
 assert.ok(Math.abs(snow(.56).cover-peak.snow*.65/.78)<1e-8);
 const thaw=snow(.88);
 assert.ok(thaw.cover>0&&Math.abs(thaw.wetness-peak.snow*.30/.78)<1e-8&&thaw.temperature>0&&thaw.label==='Tauwetter');
 assert.equal(snow(1).wetness,0);
 for(const {base} of [stormFront,snowFront])for(let t=0;t<period;t+=.1){
  const s=freeWeatherState(base+t),next=freeWeatherState(base+t+.1);
  assert.ok([s.cloud,s.rain,s.storm,s.flash,s.snow,s.cover,s.wetness,s.wind].every(v=>Number.isFinite(v)&&v>=0&&v<=1));
  assert.ok(Math.abs(next.snow-s.snow)<.01&&Math.abs(next.cover-s.cover)<.01&&Math.abs(next.wetness-s.wetness)<.01);
  assert.ok(Math.abs(next.drift-s.drift)<.11&&! (s.storm&&s.snow));
  assert.ok(Math.abs(next.cloud-s.cloud)<.01&&Math.abs(next.rain-s.rain)<.01&&Math.abs(next.storm-s.storm)<.015);
 }
 assert.ok(Math.abs(freeWeatherState(base+period-.001).cloud-freeWeatherState(base+period).cloud)<1e-6);
 const flashes=new Set();
 let event=null;
 assert.equal(stormFront.strikes.length,weatherCycle.fronts.storm.lightning.length);
 for(const when of stormFront.strikes)for(let t=when-2;t<when+2.5;t+=.025){
  const s=freeWeatherState(base+t);
  if(s.flash>0){assert.ok(s.strike&&s.strike.age<.42);flashes.add(s.strike.id);}
  if(!event&&s.flash>.2)event={time:base+t-s.strike.age,...s.strike};
 }
 assert.equal(flashes.size,stormFront.strikes.length);
 const a=new WeatherClock(),b=new WeatherClock();a.sync(base,1000);b.sync(base,9000);
 assert.equal(a.time(1200),b.time(9200));
 a.sync(base+.19,1200);assert.ok(a.time(1200)>=base+.2-1e-7);
 a.sync(base+5,1400);assert.equal(a.time(1400),base+5);
 a.reset();assert.equal(a.time(2000),0);
 const roof={id:'roof',bounds:[[-25,6,-25],[50,.5,50]],hp:100};
 const shelter=new RainShelter(b=>b.bounds,freeRay);
 shelter.set([roof]);assert.equal(shelter.height(0,0),6.5);assert.equal(shelter.height(0,0,true),6.5);assert.equal(shelter.height(40,0),0);
 assert.equal(shelter.height(64,0),0);assert.equal(shelter.height(0,0),6.5); // rolling cache wrap
 roof.hp=0;shelter.set([roof]);assert.equal(shelter.height(0,0),0);roof.hp=100;
 // Ignore remote cells, consult the full solid shape where a roof has a
 // gap, and always honour the current state of a fixed tree slot.
 const roofParts={id:'pitched',bounds:[[0,8,0],[5,1,5]],pieces:[{bounds:[[1,8,1],[2,1,2]]}]};
 const trunk={id:'tree',kind:'tree',collisionInactive:true,bounds:[[0,0,0],[1,11,1]]};
 const local=[roof,trunk,roofParts,{get bounds(){throw Error('untouched remote column');}}];
 local.spatial={cellSize:8,count:4,cells:{'0:0':[0,1,2],'5:5':[3]}};
 shelter.set(local);assert.equal(shelter.bins.size,0);
 assert.equal(shelter.height(0,0),6.5);assert.equal(shelter.height(1,1,true),9);
 trunk.collisionInactive=false;shelter.invalidate();assert.equal(shelter.height(0,0),11);
 trunk.hp=0;shelter.invalidate();assert.equal(shelter.height(0,0),6.5);
 roofParts.hp=0;shelter.set(local);assert.equal(shelter.height(1,1,true),6.5);
 const scene=new THREE.Scene(),sky=new THREE.Group(),weather=new FreeWeather(scene,sky,b=>b.bounds,freeRay);scene.add(sky);
 weather.setObstacles([roof]);weather.sync(stormFront.at(.4),1000);
 let state=weather.update(1000,{x:0,y:0,z:0},{day:1,twilight:0});
 assert.ok(state.sheltered&&state.rain===storm(.4).rain&&state.rain>.9&&weather.rain.visible);
 assert.ok(weather.rainGeometry.drawRange.count>0&&weather.rainGeometry.drawRange.count<=2800);
 for(let i=0;i<weather.rainGeometry.drawRange.count;i++)assert.ok(weather.positions[i*3+1]>=6.5);
 roof.hp=0;weather.setObstacles([roof]);
 state=weather.update(1050,{x:0,y:0,z:0},{day:1,twilight:0});
 assert.ok(!state.sheltered);assert.ok(Array.from({length:weather.rainGeometry.drawRange.count/2},(_,i)=>weather.positions[i*6+1]).some(y=>y<6));
 assert.ok(event);
 weather.clear();weather.sync(event.time+.18,2000);weather.update(2000,{x:event.x,y:0,z:event.z},{day:0,twilight:0});
 assert.ok(weather.bolt.visible);assert.equal(weather.boltGeometry.drawRange.count,44);
 assert.ok([...weather.boltPositions].every(Number.isFinite));
 let thunder=0;for(let i=1;i<=180;i++){state=weather.update(2000+i*1000/60,{x:event.x,y:0,z:event.z},{day:0,twilight:0});if(state.thunder)thunder++;}
 assert.equal(thunder,1);
 weather.clear();roof.hp=100;weather.setObstacles([roof]);weather.sync(snowFront.at(.46),0);
 const snowBuffer=weather.snowPositions;
 state=weather.update(0,{x:0,y:0,z:0},{day:1,twilight:0});
 assert.ok(state.sheltered&&state.cover===peak.cover&&state.snow===peak.snow&&weather.snow.visible&&!weather.rain.visible&&!weather.bolt.visible);
 assert.equal(weather.footing('sprint'),1);
 assert.ok(weather.footing('sprint',state)<weather.footing('walk',state)&&weather.footing('walk',state)<1);
 const n=weather.snowGeometry.drawRange.count;
 assert.ok(n>350&&n<=weather.count);
 for(let i=0;i<n;i++)assert.ok(snowBuffer[i*3+1]>=6.5);
 weather.performance={rain:.45};weather.update(50,{x:0,y:0,z:0},{day:1,twilight:0});
 assert.equal(weather.snowPositions,snowBuffer);assert.ok(weather.snowGeometry.drawRange.count<n);
 weather.setObstacles([]);
 for(let j=1;j<=6;j++){
  weather.update(50+j*5,{x:0,y:0,z:0},{day:1,twilight:0},true);
  for(let i=0;i<weather.snowGeometry.drawRange.count*3;i+=3)
   assert.ok(snowBuffer[i+1]>=1.95||Math.hypot(snowBuffer[i],snowBuffer[i+2])>=1.6);
 }
 weather.sync(snowFront.at(.65),100);
 state=weather.update(100,{x:0,y:0,z:0},{day:1,twilight:0});
 assert.ok(!weather.snow.visible&&Math.abs(state.cover-snow(.56).cover)<1e-8&&state.snow===0);
 weather.clear();assert.equal(weather.snowGeometry.drawRange.count,0);
 assert.ok(!weather.rain.visible&&!weather.bolt.visible);assert.equal(weather.rainGeometry.drawRange.count,0);
}
{
 // Force a known tip through the asphalt during one 16 ms interval. With
 // wind the contact occurs *between* the two sampled drop positions.
 const scene=new THREE.Scene(),weather=new FreeWeather(scene,new THREE.Group(),r=>r.bounds,freeRay);
 const eye={x:0,y:0,z:0},sky={day:1,twilight:0},time=stormFront.at(.4),w=freeWeatherState(time);
 const wrap=x=>x-Math.floor(x);
 weather.setRoads([{kind:'street',x:0,z:0,w:8,d:50},{kind:'walk',x:5,z:0,w:2,d:50}]);
 assert.equal(weather.surfaceHeight(0,-2),.014);assert.equal(weather.surfaceHeight(4.5,-2),.075);
 weather.drops[0]=[wrap((17-.65*time-3.1*w.drift)/34),wrap((15+.55*time)/34),wrap((time*14+.18)/21),.5];
 weather.sync(time,0);weather.update(0,eye,sky);
 const mesh=weather.splashes,g=mesh.geometry,hits=g.attributes.hit.array;
 assert.equal(mesh.visible,false);assert.equal(g.instanceCount,0);
 weather.update(16,eye,sky);
 assert.ok(mesh.visible&&g.instanceCount>0);
 const travel=(.18-.014-.035)/14;
 assert.ok(Math.abs(hits[0]-(.65+3.1*w.wind)*travel)<.001);
 assert.ok(Math.abs(hits[1]-.023)<.001&&Math.abs(hits[2]+2+.55*travel)<.001);
 const first=hits[3];weather.update(32,eye,sky);
 assert.ok(hits[3]>first&&hits[3]<1);
 for(let i=3;i<40;i++)weather.update(i*16,eye,sky);
 assert.ok(g.instanceCount>0&&g.instanceCount<=g.attributes.hit.count);
 weather.performance={rain:.45};weather.update(640,eye,sky,true);
 assert.ok(g.instanceCount<=Math.round(g.attributes.hit.count*.45));
 for(let k=0;k<4*g.instanceCount;k+=4)assert.ok(hits[k]**2+hits[k+2]**2>=2.56);
 // A repaired roof removes already active contacts as well as future ones.
 weather.setObstacles([{id:'roof',bounds:[[-20,4,-20],[40,.5,40]],hp:100}]);
 for(let i=41;i<57;i++)weather.update(i*16,eye,sky);
 assert.equal(g.instanceCount,0);assert.equal(mesh.visible,false);
 weather.setObstacles([]);weather.setRoads([]);
 weather.terrain={version:1,half:150,step:2,heights:Array(151*151).fill(200),
  roads:[{width:6,points:[[0,-50],[0,50]]}],paths:[[[6,-20],[6,20]]],lakes:[{x:-7,z:0,rx:2,rz:2,level:2.4}]};
 assert.equal(weather.surfaceHeight(0,0),2.085);assert.equal(weather.surfaceHeight(3.4,0),2.074);
 assert.equal(weather.surfaceHeight(6,0),2.065);assert.equal(weather.surfaceHeight(-7,0),2.4);
 for(let i=57;i<85;i++)weather.update(i*16,eye,sky);
 assert.ok(g.instanceCount>0);assert.equal(g.attributes.hit.array,hits);
 for(let k=0;k<4*g.instanceCount;k+=4)assert.ok(Math.abs(hits[k+1]-weather.surfaceHeight(hits[k],hits[k+2])-.009)<.001);
 weather.sync(snowFront.at(.56),1400);weather.update(1400,eye,sky);
 assert.equal(mesh.visible,false);assert.equal(g.instanceCount,0);
 weather.clear();assert.equal(g.instanceCount,0);
 console.log('Rain contacts follow falling tips, reuse bounded buffers and respect pavement, water, roofs and cockpit');
}
{
 for(const rate of [16000,44100,48000]){
  const rain=rainLoopWave(rate),thunder=soundWave('thunder',rate);
  assert.equal(rain.length,rate*4);assert.equal(thunder.length,Math.ceil(rate*3.2));
  assert.ok(rain.every(x=>Number.isFinite(x)&&Math.abs(x)<1));
  assert.ok(thunder.every(x=>Number.isFinite(x)&&Math.abs(x)<=.851));
  assert.ok(Math.abs(rain[0]-rain.at(-1))<.5);
  assert.ok(thunder.some(x=>Math.abs(x)>.025));assert.equal(thunder[0],0);
  // Every synthesized effect and variant must start at canonical silence.
  // Keep the strict zero assertion so signed-zero regressions cannot slip through.
  for(const kind of ['shot','click','reload','impact','phone','door','thunder']){
   for(let variant=0;variant<4;variant++){
    const wave=kind==='thunder'&&variant===0?thunder:soundWave(kind,rate,variant);
    assert.equal(wave[0],0,`${kind} variant ${variant} at ${rate} Hz`);
    assert.ok(wave.every(Number.isFinite));
   }
  }
 }
}

console.log('Free World weather cycle, lightning, shelters and audio checks passed');

import {terrainHeight,terrainRay,terrainGeometry,terrainMaxHeight,trailGeometry,lakeGeometry,decodeTerrainVisual,makeTrailMask,clipTrailTriangle} from './free_terrain.js';
import {PredictionObstacles} from './vehicle_collision.js';
import {foliageCardTexture,foliageCluster} from './free_nature.js';
{
 const heights=new Array(151*151).fill(0),k=75*151+75;heights[k]=1000;heights[k+1]=1200;heights[k+151]=1400;heights[k+152]=1600;
 const doc={version:1,half:150,step:2,heights,lakes:[],paths:[]};
 const sea={...doc,frontier:{east:270,shore:[[-150,138],[150,138]],level:.12}};
 const waterRows=[];waterRows.terrain=sea;
 assert.equal(terrainWater(sea,211,0),.12);
 assert.ok(!freeBlocked(waterRows,211,-.5,0));
 assert.ok(Math.abs(terrainRay(sea,[211,1,0],[0,-1,0],8).dist-6)<.001);
 assert.equal(freeRay([211,1,0],[1,0,0],waterRows,100).dist,59);
 const guard=new PredictionObstacles();
 assert.ok(!guard.blocked({position:[151,0,0],yaw:0}));
 assert.ok(guard.blocked({position:[269,0,0],yaw:0}));
 assert.equal(terrainHeight(doc,.5,.5),11.5);assert.equal(terrainHeight(doc,1.5,1.5),14.5);
 assert.equal(terrainMaxHeight(doc,[0,0,0],[2,1,2]),16);
 assert.ok(Math.abs(terrainRay(doc,[.5,20,.5],[0,-1,0],20).dist-8.5)<.001);
 const mesh=terrainGeometry(doc);assert.equal(mesh.attributes.position.count,151*151);assert.equal(mesh.attributes.position.getY(k),10);mesh.dispose();
 const encoded=Buffer.alloc(151*151*5,128).toString('base64');
 const baked=decodeTerrainVisual(doc,{version:1,count:151*151,channels:5,encoding:'u8-base64',data:encoded});
 assert.ok(baked&&baked.colors.length===151*151*3&&baked.blend.length===151*151*2);
 assert.equal(decodeTerrainVisual(doc,{version:1,count:1,channels:5,encoding:'u8-base64',data:encoded}),null);
 const prepared=terrainGeometry(doc,baked);
 assert.equal(prepared.attributes.position.getY(k),10);
 assert.ok(Math.abs(prepared.attributes.color.getX(k)-128/255)<1e-6);prepared.dispose();
 const trail=trailGeometry(doc,[[-5,-5],[0,0],[5,5]]);assert.ok(trail.attributes.position.array.every(Number.isFinite));trail.dispose();
 const lake=lakeGeometry(doc,{x:20,z:30,rx:6,rz:5,level:.72});assert.ok(lake.attributes.position.count>0);assert.ok(Math.abs(lake.attributes.position.getY(0)-.726)<.001);lake.dispose();
 for(const pine of [false,true]){const map=foliageCardTexture(pine),g=foliageCluster(pine);assert.ok(map.image.data.some((v,i)=>i%4===3&&v===0));assert.ok(map.image.data.some((v,i)=>i%4===3&&v===255));assert.ok(g.attributes.position.count>32);map.dispose();g.dispose();}
}
console.log('Natural terrain, lake geometry and foliage checks passed');

import {TownStreets} from './town_streets.js';
import {roadStations,roadGeometry,NatureSurface,roadTrailMask} from './free_nature.js';
{
 const heights=new Array(151*151).fill(0);
 // Exact uniform grade: all road vertices must stay on the heightfield,
 // including the wider gravel shoulder, round junctions and white paint.
 for(let z=0;z<151;z++)for(let x=0;x<151;x++)heights[z*151+x]=x*8;
 const doc={version:1,half:150,step:2,heights,lakes:[],paths:[],roadJunctions:[[0,0]],
  roads:[{id:'west',width:6,points:[[-25,-8],[-15,-8],[-8,-3],[0,0]]},
         {id:'east',width:6,points:[[0,0],[12,0],[25,5]]},
         {id:'south',width:6,points:[[0,0],[0,25]]}]};
 const stations=roadStations(doc.roads[0].points);
 assert.equal(stations[0].x,-25);assert.equal(stations.at(-1).x,0);
 assert.ok(stations.every((s,i)=>Number.isFinite(s.ox)&&Number.isFinite(s.oz)&&(!i||s.d>stations[i-1].d)));
 const layers=roadGeometry(doc);
 for(const [kind,g] of Object.entries(layers)){
  const p=g.attributes.position,n=g.attributes.normal;
  assert.ok(p.count>0&&g.index.count>0);
  for(let i=0;i<p.count;i++){
   const h=p.getY(i)-terrainHeight(doc,p.getX(i),p.getZ(i));
   assert.ok(h>.06&&h<.11,kind+' follows the actual terrain');
   assert.ok(n.getY(i)>.75,kind+' faces upward');
   if(kind==='paint')assert.ok(Math.hypot(p.getX(i),p.getZ(i))>3.0,'markings stop at the intersection');
  }
  g.dispose();
 }
 const root=new THREE.Group(),tex=new THREE.DataTexture(new Uint8Array([100,120,90,255]),1,1);
 const flat=new THREE.PlaneGeometry(300,300),ground=new THREE.Mesh(flat,new THREE.MeshStandardMaterial({map:tex}));root.add(ground);
 const nature=new NatureSurface(root,ground,{});
 nature.set(doc);
 const tiles=nature.details.children.filter(m=>m.name.startsWith('Country roads /'));
 assert.deepEqual(new Set(tiles.map(m=>m.name)),new Set(['Country roads / shoulder','Country roads / asphalt','Country roads / paint']));
 assert.ok(tiles.length>3&&tiles.every(m=>m.geometry.boundingSphere?.radius>0),'Road tiles have local culling bounds');
 nature.update(1000,1,{rain:1,storm:.5},new THREE.Color(0xabccee),new THREE.Vector3(0,1,0));
 assert.ok(nature.roadMaterials.asphalt.roughness<.6);
 nature.clear();assert.equal(nature.details.children.length,0);assert.equal(ground.geometry,flat);
 nature.set(doc);assert.equal(nature.details.children.length,tiles.length);nature.clear();
}
console.log('Country roads, terrain-following meshes, junction markings and wet asphalt verified');

import {TrafficView,vehicleBlocked,nearestVehicle,VehicleMotion,vehicleDent,applyVehicleDamage,residentVehicleLod,importedVehicleSatisfied,vehicleVisualState,VehicleFireEffects,VehicleServiceView,fitServiceModel,ServiceModelDamage,serviceSignAnchor,patchServiceDamageShader,hospitalShellPart,serviceClearances,serviceDamageZones,towedVehiclePose,TrafficSignalView,servicePartReplaced} from './free_traffic.js';
{
 const scene=new THREE.Scene(),traffic=new TrafficView(scene);
 // World entry builds the taxi stand before loading the vehicle models.
 const parking={position:[8,.085,6],yaw:Math.PI/2,ground:0,size:[4,.074,6],bounds:[[4,0,4],[7,.074,4]]};
 traffic.syncParking(parking);
 const labels=traffic.parking.getObjectByName('Taxi parking markings').children.filter(o=>o.material.map);
 assert.equal(labels.length,2,'both faces of the taxi stand must be labelled');
 assert.equal(labels[0].material,labels[1].material);
 traffic.syncParking(null);traffic.syncParking(parking);
 assert.ok(traffic.parking.getObjectByName('Taxi parking markings').children.some(o=>o.material===labels[0].material));
 const row={id:'car-test',kind:'taxi',color:'#efbd28',position:[0,0,0],yaw:0,speed:4,steer:.5,brake:true,indicator:1,npc:true,driverSlot:null,avatar:null};
 assert.ok(vehicleBlocked([row],0,0,0));assert.ok(!vehicleBlocked([row],4,0,0));
 assert.equal(nearestVehicle([row],{x:2,y:0,z:0}).id,row.id);
 assert.equal(nearestVehicle([{...row,driverSlot:0}],{x:2,y:0,z:0}),null);
 traffic.sync([row]);
 const a=traffic.cars.get(row.id);assert.equal(a.model.wheels.length,4);
 assert.equal(a.model.root.name,'Sculpted local taxi');
 const shell=a.model.root.getObjectByName('Curved bonnet and body crown');assert.ok(shell&&shell.geometry.attributes.position.count>1000);
 assert.ok(shell.geometry.attributes.position.array.every(Number.isFinite));
 assert.ok(a.model.root.userData.ownedPaint.isMeshPhysicalMaterial);
 assert.ok(a.model.root.userData.ownedPaint.clearcoat>.5);
 const pose=traffic.step(.1,{x:0,y:0,z:0},row.id,false,1);
 assert.equal(pose.speed,4);assert.ok(a.lights.head.emissiveIntensity>2);
 assert.ok(Math.abs(a.model.wheels[0].spin.rotation.x)>.5);
 assert.ok(Math.abs(a.model.wheels[0].pivot.rotation.y)>.1);
 traffic.sync([{...row,position:[1,0,-2]}]);traffic.step(.1,{x:0,y:0,z:0},row.id,false,1);
 assert.ok(a.root.position.z<0);
 traffic.clear();assert.equal(traffic.cars.size,0);assert.equal(scene.children.length,0);
}
console.log('Traffic fallback models, rotating wheels, vehicle targeting and cleanup verified');
{
 // The passenger camera and nearby traffic must stay on the same timeline
 // through irregular network arrivals. Never use local driver prediction.
 const view=new TrafficView(new THREE.Scene()),player={x:0,y:0,z:0};
 const row={id:'ride',kind:'taxi',color:'#efbd28',yaw:0,speed:10,steer:0,npc:true,passengerSlot:0};
 let previous=0,latest=0;
 for(let ms=0;ms<2200;ms+=10){
  if([0,60,130,200,260,350,400,480,590].includes(ms%600)){
   const stamp=Math.floor(ms/50)*50;
   latest=-stamp*.01;
   view.sync([{...row,position:[0,0,latest]},{...row,id:'nearby',passengerSlot:null,position:[5,0,latest]}],[],100+stamp/1000,1000+ms);
  }
  const pose=view.step(.01,player,row.id,false,0,1000+ms,false,'passenger');
  assert.ok(pose.z>=latest-1e-8,'passenger cannot extrapolate through the last confirmed position');
  assert.ok(Math.abs(view.cars.get('nearby').root.position.z-pose.z)<1e-6);
  if(ms>400)assert.ok(previous-pose.z>.04&&previous-pose.z<.14,'taxi should move continuously at render rate');
  previous=pose.z;
 }
 assert.ok(view.cars.get(row.id).motion.delayMs<250,'responsive passenger view on a local connection');
 view.clear();
}
console.log('Taxi passenger camera and nearby traffic stay synchronized between snapshots');
{
 const shape={size:[1.8,1.1,3.8],base:0,hull:[[-.65,-1.9],[.65,-1.9],[.9,-1.5],[.9,1.5],[.65,1.9],[-.65,1.9],[-.9,1.5],[-.9,-1.5]]};
 for(const id of ['car-test','ambulance','tow-service']){
  const row={id,position:[0,.085,0],yaw:0,collisionShape:shape};
  assert.ok(!vehicleBlocked([row],0,0,-2.16));
  assert.ok(vehicleBlocked([row],0,0,-2.14));
  assert.ok(!vehicleBlocked([row],1.13,0,-2.13),'bevelled corner has no invisible box');
  row.yaw=Math.PI/2;
  assert.ok(!vehicleBlocked([row],-2.16,0,0));
  assert.ok(vehicleBlocked([row],-2.14,0,0));
 }
}
console.log('Measured civilian and emergency vehicle outlines use real corners, not the generic rectangle');
{
 const scene=new THREE.Scene(),traffic=new TrafficView(scene,{streaming:true}),avatar=DEFAULT_CHARACTER;
 const row={id:'car-transfer',kind:'sedan',color:'#223344',position:[0,0,0],yaw:0,speed:0,avatar,npc:true};
 traffic.sync([row]);
 const a=traffic.cars.get(row.id),driver=createCharacter(avatar,{lowDetail:true,legacyOnly:true,villageNpc:true});
 a.driver=driver;a.signature=JSON.stringify(avatar);a.root.add(driver);driver.scale.setScalar(.78);
 assert.equal(traffic.takeDriver(row.id,{model:999}),null);
 assert.equal(traffic.takeDriver(row.id,avatar),driver);
 assert.equal(driver.parent,null);assert.equal(driver.scale.x,1);assert.equal(a.driver,null);
 assert.equal(traffic.takeDriver(row.id,avatar),null);
 disposeCharacter(driver);traffic.clear();assert.equal(scene.children.length,0);
}
console.log('Seated NPC identity transfers to pedestrian without allocating a new rig');
{
 const scene=new THREE.Scene(),service=new VehicleServiceView(scene);
 const station={id:'fuel-service',origin:[18,0,78],parts:[
  {id:'fuel:forecourt',bounds:[[3,0,66.5],[27,.05,23]],color:'#55595c',solid:false,hp:100},
  {id:'fuel:canopy',bounds:[[11,4.1,68],[17,.46,10]],color:'#e8e9e7',solid:true,hp:100}]};
 const tow={id:'tow-service',position:[9,.085,87],yaw:Math.PI/2,speed:0,phase:'idle',width:2.5,length:6.6,height:2.65};
 const haul={...tow,phase:'haul',target:'car-test'};
 const attached=towedVehiclePose(haul,'car-test','towing');
 assert.ok(Math.abs(attached.position[0]-10.12)<1e-8);
 assert.ok(Math.abs(attached.position[1]-.945)<1e-8);
 assert.ok(Math.abs(attached.position[2]-87)<1e-8);
 assert.equal(towedVehiclePose(haul,'another-car','towing'),null);
 assert.equal(towedVehiclePose(haul,'car-test','unloading'),null);
 service.sync(station,tow,100,1000);
 assert.equal(scene.children.length,2);assert.equal(service.wheels.length,6);
 assert.ok(vehicleBlocked([tow],9,.085,87));assert.equal(nearestVehicle([tow],{x:9,y:0,z:87}),null);
 assert.ok(!vehicleBlocked([{...tow,towed:true}],9,.085,87));
 const truck=service.truck,root=service.station;
 service.sync(station,{...tow,position:[12,.085,87],speed:7,phase:'pickup'},101,2000);
 service.step({x:10,z:87},.05,2200,1);
 assert.equal(service.truck,truck);assert.equal(service.station,root);assert.ok(truck.visible);
 service.step({x:-140,z:-140},.05,2300,1.05);assert.ok(!truck.visible&&!root.visible);
 const damaged={...station,parts:station.parts.map(p=>p.id==='fuel:canopy'?{...p,hp:0,stage:4}:p)};
 service.sync(damaged,{...tow,hp:0,damage:[100,0,0,0]},102,2400);
 assert.equal(service.partMeshes.get('fuel:canopy').mesh.visible,false);
 assert.equal(service.partMeshes.get('fuel:canopy').debris.visible,true);
 service.sync(station,{...tow,hp:100},103,2500);
 assert.equal(service.partMeshes.get('fuel:canopy').mesh.visible,true);
 assert.equal(service.partMeshes.get('fuel:canopy').debris.visible,false);
 // A successfully imported facade must stay resident throughout damage and repair.
 const imported=new THREE.Group(),fixture=new THREE.Mesh(new THREE.BoxGeometry(17,.46,10),new THREE.MeshStandardMaterial({color:0xffffff}));
 fixture.position.set(1.5,4.33,-5);imported.add(fixture);service.station.add(imported);service.assetRoots.add(imported);
 service.stationModels.set('fuel',imported);const mask=new ServiceModelDamage(imported,'fuel');service.stationMasks.set('fuel',mask);service.stationDamageKey=null;
 service.updateStationDamage();assert.equal(service.partMeshes.get('fuel:canopy').mesh.visible,false);
 service.sync(damaged,{...tow,hp:100},104,2600);assert.equal(imported.visible,true);
 assert.equal(service.partMeshes.get('fuel:canopy').mesh.visible,false);
 assert.equal(mask.uniforms.serviceZoneCount.value,1);
 assert.equal(mask.intact(new THREE.Vector3(19.5,4.33,73)),false);
 assert.equal(mask.intact(new THREE.Vector3(19.5,1.5,73)),true);
 const shader={uniforms:{},vertexShader:'#include <project_vertex>',fragmentShader:'#include <clipping_planes_fragment>\n#include <color_fragment>'};
 patchServiceDamageShader(shader,mask.uniforms);assert.ok(shader.fragmentShader.includes('discard')&&shader.fragmentShader.includes('serviceWearAt'));
 service.sync(station,{...tow,hp:100},105,2700);assert.equal(service.stationModels.get('fuel'),imported);assert.equal(mask.uniforms.serviceZoneCount.value,0);
 const garage=new THREE.Group();service.stationModels.set('workshop',garage);
 service.setBuildingRuins(new Set(['workshop']));assert.ok(!garage.visible&&imported.visible&&truck.visible);
 service.setBuildingRuins(new Set(['fuel']));assert.ok(garage.visible&&!imported.visible&&truck.visible);
 assert.ok(service.partMeshes.get('fuel:forecourt').mesh.visible,'the parking apron remains intact');
 service.updateStationDamage();assert.ok(!imported.visible,'async model updates cannot restore a burned station');
 service.setBuildingRuins(new Set());assert.ok(garage.visible&&imported.visible);

 assert.equal(service.partMeshes.get('fuel:canopy').mesh.visible,false);
 service.clear();assert.equal(scene.children.length,0);
 const model=new THREE.Group(),geo=new THREE.BoxGeometry(3,3,8),mat=new THREE.MeshBasicMaterial();model.add(new THREE.Mesh(geo,mat));
 const fitted=fitServiceModel(model,'tow-truck',[2.5,2.65,6.6],[0,0,0],0);
 const bounds=new THREE.Box3().setFromObject(fitted),size=bounds.getSize(new THREE.Vector3());
 assert.ok(size.distanceTo(new THREE.Vector3(2.5,2.65,6.6))<1e-6);
 assert.ok(Math.abs(bounds.min.y)<1e-6);
 geo.dispose();mat.dispose();
}
console.log('Fuel station, recovery truck, damage/repair, model fitting and distance culling verified');
{
 const scene=new THREE.Scene(),signals=new TrafficSignalView(scene);
 const rows=[{id:'junction-test',arms:[{id:'a',position:[0,0,0],yaw:0,state:'red'},{id:'b',position:[10,0,0],yaw:Math.PI/2,state:'green'}]}];
 signals.sync(rows);assert.equal(signals.items.size,2);assert.equal(scene.children.length,1);
 const first=signals.items.get('junction-test:a');assert.equal(first.lenses.red.material,signals.on.red);
 rows[0].arms[0].state='green';rows[0].arms[1].state='red';signals.sync(rows);
 assert.equal(signals.items.get('junction-test:a'),first);
 assert.equal(first.lenses.green.material,signals.on.green);assert.equal(first.lenses.red.material,signals.off.red);
 signals.step({x:100,z:100},20);assert.ok(!first.root.visible);
 signals.clear();assert.equal(signals.items.size,0);assert.equal(scene.children.length,0);
}
console.log('Authoritative traffic lights, phase changes and scene cleanup verified');
{
 const profile=WORLD_PERFORMANCE_PROFILES[0],scene=new THREE.Scene(),traffic=new TrafficView(scene,{streaming:true});
 traffic.performance=profile;
 const rows=Array.from({length:5},(_,i)=>({id:'budget-car-'+i,kind:'sedan',color:'#aabbcc',position:[i*2,0,0],yaw:0,speed:2,avatar:DEFAULT_CHARACTER}));
 traffic.sync(rows);
 traffic.step(.016,{x:0,y:0,z:0},null,false,1,1000);
 assert.equal([...traffic.cars.values()].filter(a=>a.requestedLod===0).length,5);
 assert.ok([...traffic.cars.values()].every(a=>a.model.coarse&&!a.driver));
 assert.ok(traffic.headlights.lights.every(l=>l.visible));
 traffic.step(.016,{x:1000,y:0,z:1000},null,false,0,2000);
 assert.ok(traffic.headlights.lights.every(l=>l.visible&&l.intensity===0));
 assert.equal(residentVehicleLod({model:{coarse:true}},150,false),0);
 const sample=traffic.cars.get(rows[0].id);let tris=0;sample.model.root.traverse(o=>{if(o.isMesh)tris+=(o.geometry.index?.count||o.geometry.attributes.position.count)/3;});
 assert.ok(tris<20000,'bounded distance model triangles');
 traffic.clear();assert.equal(scene.children.length,0);
}
console.log('Legacy vehicle original requests and headlight visibility verified');
{
 const motion=new VehicleMotion(),row={position:[0,0,0],yaw:Math.PI-.1,speed:4,steer:0,npc:true,spawnSeq:0};
 for(let i=0;i<4;i++)motion.push({...row,position:[0,0,-i],yaw:i?-Math.PI+.1:row.yaw},100+i*.25,1000+i*250);
 const turn=motion.frame(1485);
 assert.ok(Math.abs(Math.abs(turn.yaw)-Math.PI)<.000001);
 const p=motion.frame(1735),q=motion.frame(1760);
 assert.ok(Math.abs(p.position[2]+1.5)<.000001);
 assert.ok(Math.abs(q.position[2]-p.position[2]+.1)<.000001);
 motion.push({...row,position:[30,0,0],spawnSeq:1},101,2000);
 assert.deepEqual(motion.frame(2000).position,[30,0,0]);
 assert.deepEqual(vehicleDent(0,.8,-2.3,[0,0,0,0]),[0,.8,-2.3]);
 assert.ok(vehicleDent(0,.8,-2.3,[100,0,0,0])[2]>-2.1);
 const scene=new THREE.Scene(),traffic=new TrafficView(scene);
 traffic.sync([{...row,id:'dent-test',kind:'sedan',color:'#aa3322',hp:100}]);
 const a=traffic.cars.get('dent-test'),shell=a.model.root.getObjectByName('Curved bonnet and body crown');
 const original=shell.geometry.attributes.position.array.slice();
 applyVehicleDamage(a.model,{hp:30,damage:[100,0,0,0]});
 assert.ok(shell.geometry.attributes.position.array.some((v,i)=>Math.abs(v-original[i])>.1));
 applyVehicleDamage(a.model,{hp:100,damage:[0,0,0,0]});
 assert.deepEqual(shell.geometry.attributes.position.array,original);
 // Production uses bounded progressive damage, while the established
 // offline damage helper remains synchronous for exact consistency.
 traffic.sync([{...row,id:'dent-test',kind:'sedan',color:'#aa3322',hp:100},
  {...row,id:'dent-progress',kind:'sedan',color:'#22aa33',hp:100}]);
 const progress=traffic.cars.get('dent-progress').model;
 const bonnet=progress.root.getObjectByName('Curved bonnet and body crown');
 const before=bonnet.geometry.attributes.position.array.slice();
 const damaged={hp:30,damage:[100,0,0,0],condition:'normal'};
 let frames=0;
 do{applyVehicleDamageProgressive(progress,damaged,vehicleDent,.08);frames++;}
 while(progress.damageKey!=='30:100:0:0:0:normal'&&frames<10000);
 assert.ok(frames>1&&frames<10000,'Vehicle first crash is spread across short frame budgets');
 assert.ok(bonnet.geometry.attributes.position.array.some((v,i)=>Math.abs(v-before[i])>.1),
  'Every original damaged body mesh must still be physically deformed');
 const repair={hp:100,damage:[0,0,0,0],condition:'normal'};
 frames=0;
 do{applyVehicleDamageProgressive(progress,repair,vehicleDent,.08);frames++;}
 while(progress.damageKey!=='100:0:0:0:0:normal'&&frames<10000);
 assert.ok(frames<10000,'Vehicle repair must eventually finish');
 assert.deepEqual(bonnet.geometry.attributes.position.array,before,
  'Progressive vehicle repair restores every original model vertex');
 traffic.clear();
}
console.log('Vehicle timestamp interpolation, regional deformation and repair verified');
{
 const normal=vehicleVisualState({hp:100,condition:'normal'});
 assert.equal(normal.smoke,0);assert.equal(normal.fire,0);assert.equal(normal.blast,-1);
 assert.ok(vehicleVisualState({hp:55,condition:'smoke'}).smoke>0);
 const burning=vehicleVisualState({hp:10,condition:'burning'});assert.equal(burning.fire,1);
 const blast=vehicleVisualState({hp:0,condition:'exploded',explosionAge:.2},.1);
 assert.ok(blast.blast>=0&&blast.blast<1.6&&blast.fire>0);
 assert.equal(vehicleVisualState({condition:'exploded',explosionAge:21}).smoke,0);
 const scene=new THREE.Scene(),fx=new VehicleFireEffects(scene);
 const root=new THREE.Group(),row={condition:'burning',hp:10};
 const cars=new Map([['one',{root,row,receivedAt:1000,fxSeed:1}]]);
 fx.step(cars,{x:0,z:0},1,1000,{});
 assert.ok(fx.smoke.count>0&&fx.fire.count>0&&fx.light.intensity>0);
 assert.ok(fx.smoke.count<=768&&fx.fire.count<=768);
 row.condition='exploded';row.explosionAge=.1;fx.step(cars,{x:0,z:0},1.1,1000,{});
 assert.ok(fx.fire.count>=24);
 fx.step(cars,{x:1000,z:1000},1.2,1100,{});
 assert.equal(fx.fire.count,0);assert.equal(fx.light.intensity,0);
 fx.dispose();assert.equal(scene.children.length,0);
}
console.log('Traffic fire stages, bounded particle pools, distance culling and cleanup verified');

import {normalizeVehicleTemplate,premiumModelSpec,createImportedVehicle,measureFittedDriver,applyVehicleDriverPose,seatedDriverTop,taxiPassengerSeat,setWheelBurstVisual,disposeWheelBurstVisual} from './free_traffic.js';
function premiumFixture(name){
 const spec=premiumModelSpec(name),raw=new THREE.Group();
 const paint=new THREE.MeshPhysicalMaterial({color:0x992222,clearcoat:.8});paint.name=spec.paint;
 const body=new THREE.Mesh(new THREE.BoxGeometry(...spec.size),paint);body.name='Body';
 body.position.set(0,spec.minY+spec.size[1]/2,-spec.centerZ);raw.add(body);
 for(const [i,key] of ['Wheel_FL','Wheel_FR','Wheel_RL','Wheel_RR'].entries()){
  const wheel=new THREE.Mesh(new THREE.BoxGeometry(.2,.6,.6),new THREE.MeshStandardMaterial());wheel.name=key;
  wheel.position.set(i%2===0?.7:-.7,.31,i<2?1.3:-1.3);raw.add(wheel);
 }
 const steering=new THREE.Group();steering.name='Steering_Wheel';raw.add(steering);
 steering.position.set(spec.hip[0],spec.hip[1]+.25,spec.hip[2]+.5);
 return {model:normalizeVehicleTemplate(raw,name),paint,dispose(){raw.traverse(o=>{if(o.isMesh){o.geometry.dispose();o.material.dispose();}});}};
}
{
 const names=['boxy-off-roader','grand-tourer','luxury-suv','mid-engine-supercar','muscle-coupe'];
 assert.equal(premiumModelSpec('__proto__'),null);
 for(const name of names){
  const {model,paint,dispose}=premiumFixture(name),d=model.userData.driver;
  assert.ok(Math.abs(model.scale.x-model.scale.y)<1e-9&&Math.abs(model.scale.y-model.scale.z)<1e-9);
  const size=new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
  assert.ok(size.x<=1.951&&size.z<=4.801&&size.y<=1.741);
  assert.ok(d.eye[0]<0&&d.eye[1]>.65&&d.eye[1]<d.roof);
  assert.ok(d.position.every(Number.isFinite)&&d.scale>0);
  const front=model.getObjectByName('Wheel_FL').getWorldPosition(new THREE.Vector3());
  const rear=model.getObjectByName('Wheel_RL').getWorldPosition(new THREE.Vector3());assert.ok(front.z<rear.z);
  const taxi=name==='luxury-suv';
  const instance=createImportedVehicle(model,{kind:taxi?'taxi':'sedan',color:'#336699'});
  assert.equal(instance.wheels.length,4);assert.ok(instance.steering&&instance.steeringBase&&instance.premium);
  assert.equal(instance.root.getObjectByName('Body').material.color.getHex(),taxi?0xf6bd31:0x336699);
  assert.equal(paint.color.getHex(),0x992222);
  assert.equal(!!instance.root.getObjectByName('Premium taxi roof sign'),taxi);
  for(const m of instance.root.userData.ownedMaterials)m.dispose();
  dispose();
 }
}
console.log('Premium vehicle orientation, proportional scaling, driver seats, steering pivots and taxi repaint verified');
{
 const scene=new THREE.Scene(),traffic=new TrafficView(scene,{streaming:true,originalOnly:true});
 const rows=['grand-tourer','luxury-suv'].map((assetModel,i)=>({id:'resident-'+i,kind:i?'suv':'sedan',assetModel,
  position:[i*3,0,0],color:'#aabbcc',speed:0,yaw:0,steer:0,hp:100,spawnSeq:0}));
 const loads=[];
 traffic.performance=WORLD_PERFORMANCE_PROFILES[0];
 traffic.load=(a,lod)=>loads.push([a.row.id,lod]);
 traffic.sync(rows,[],0,0);
 traffic.step(.016,{x:0,y:0,z:110},null,false,0,100);
 assert.deepEqual(loads,rows.map(r=>[r.id,0]),'Both cars need their original on first sight');
 delete traffic.load;
 const residents=rows.map(row=>{
  const a=traffic.cars.get(row.id);
  assert.equal(residentVehicleLod(a,200,false),0,'A distant first sighting needs the original');
  assert.ok(!a.model.coarse&&!a.model.root.children.length&&!importedVehicleSatisfied(a,2));
  const fixture=premiumFixture(row.assetModel),model=createImportedVehicle(fixture.model,row,0);
  const assetKey='premium:'+row.assetModel+':0';
  a.model.root.removeFromParent();a.root.add(model.root);
  Object.assign(a,{model,assetKey,lod:0,loadStatus:'ready'});
  for(const lod of [0,1,2]){
   assert.ok(importedVehicleSatisfied(a,lod));
   for(const invalid of [{lod:1},{assetKey:'premium:muscle-coupe:0'},{assetKey:'premium:'+row.assetModel+':1'},
    {model:{...model,nativeLights:null}},{model:{...model,premium:false}}]){
    assert.ok(!importedVehicleSatisfied({...a,...invalid},lod),'Only the exact original can satisfy a vehicle request');
   }
   traffic.load(a,lod);
   assert.ok(!a.pending&&!a.wanted);
  }
  return {a,model,root:model.root,assetKey,dispose:fixture.dispose};
 });
 traffic.load=()=>assert.fail('A resident original must never trigger another load');
 let now=100;
 for(const profile of WORLD_PERFORMANCE_PROFILES){
  traffic.performance=profile;
  // Repeat the approach across the old distance and inspection thresholds.
  // Keep the other parked car in view while switching drivers.
  for(const [z,own=null,speed=0,scoped=false] of [[220],[220,null,0,true],[110],[11],[8],[2,null,7],[2],
   [2,rows[0].id],[2],[2,rows[1].id],[2],[8],[11],[110],[220]]){
   now+=z===110?4000:400;
   traffic.sync(rows.map(r=>({...r,speed,position:[r.position[0],0,speed?2.8:0],driverSlot:r.id===own?1:null})),[],now/1000,now);
   traffic.step(.016,{x:0,y:0,z},own,!!own,0,now,scoped);
   for(const {a,model,root,assetKey} of residents){
    assert.equal(traffic.cars.get(a.row.id),a);
    assert.equal(residentVehicleLod(a,z,a.row.id===own),0);
    assert.equal(a.requestedLod,0);assert.equal(a.lod,0);assert.equal(a.assetKey,assetKey);
    assert.equal(a.model,model);assert.equal(a.model.root,root);assert.equal(root.parent,a.root);
    assert.equal(a.root.visible,scoped||z<profile.carRadius);
    assert.equal(a.root.parent,a.root.visible?scene:null);
   }
  }
 }
 // Only an authoritative model change may replace an actor with the same ID.
 traffic.sync([{...rows[0],assetModel:'muscle-coupe'},rows[1]]);
 assert.notEqual(traffic.cars.get(rows[0].id),residents[0].a);
 assert.equal(residents[0].root.parent,null);
 assert.equal(traffic.cars.get(rows[1].id).model,residents[1].model);
 traffic.clear();assert.equal(scene.children.length,0);
 for(const {dispose} of residents)dispose();
}
console.log('Two simultaneous original cars survive approach, driving, exit and culling without reloads');
{
 const wheel=new THREE.Group(),rubber=new THREE.MeshStandardMaterial(),metal=new THREE.MeshStandardMaterial();
 rubber.name='Tire_Rubber';metal.name='Original_Alloy_Rim';
 const tire=new THREE.Mesh(new THREE.TorusGeometry(.27,.09,10,48),rubber);
 const rim=new THREE.Mesh(new THREE.CylinderGeometry(.23,.23,.20,32),metal);
 tire.rotation.y=Math.PI/2;rim.rotation.z=Math.PI/2;wheel.add(tire,rim);
 const original=tire.geometry,rimGeometry=rim.geometry,w={node:wheel,axis:new THREE.Vector3(1,0,0)};
 const scale=wheel.scale.clone(),originalCount=original.index.count;
 setWheelBurstVisual(w,true);
 assert.ok(wheel.scale.equals(scale),'Do not shrink the entire wheel');
 assert.equal(rim.geometry,rimGeometry,'Original alloy rim must remain unchanged');
 assert.notEqual(tire.geometry,original);assert.ok(tire.geometry.index.count<originalCount&&tire.geometry.index.count>0);
 const torn=tire.geometry;setWheelBurstVisual(w,true);assert.equal(tire.geometry,torn,'No per-frame allocation');
 setWheelBurstVisual(w,false);assert.equal(tire.geometry,original);assert.equal(rim.geometry,rimGeometry);
 setWheelBurstVisual(w,true);assert.equal(tire.geometry,torn);
 disposeWheelBurstVisual(w);assert.equal(tire.geometry,original);
 original.dispose();rimGeometry.dispose();rubber.dispose();metal.dispose();
}
console.log('Torn rubber topology preserves original rims, wheel dimensions and repair restoration');
{
 // A low driver-side roof and a taller rear cargo box deliberately make
 // the global height misleading. Use actual triangle intersections.
 const cab=new THREE.Group(),mat=new THREE.MeshBasicMaterial();
 const box=(name,size,p)=>{const m=new THREE.Mesh(new THREE.BoxGeometry(...size),mat);m.name=name;m.position.set(...p);cab.add(m);return m;};
 box('Cab floor',[1.8,.12,4],[0,.06,0]);
 box('Cab roof',[1.6,.06,1.3],[0,1.20,-.10]);
 box('Tall rear cargo',[1.8,1.9,1.1],[0,.95,1.35]);
 box('Driver seat',[.36,.16,.40],[-.43,.46,.02]);
 box('Steering_Wheel',[.30,.30,.05],[-.43,.81,-.43]);
 const seat=measureFittedDriver(cab,'tow-truck');
 assert.ok(seat.roof>1.8&&seat.cabinRoof<1.26&&seat.roofSamples>0);
 assert.ok(seat.eye[1]<seat.cabinRoof-.06);
 const car=new THREE.Group();car.position.set(6,4,-8);car.rotation.set(.22,1.3,-.18,'YXZ');
 car.add(cab);
 for(const lowDetail of [false,true]){
  const avatar=createCharacter({...DEFAULT_CHARACTER,height:2},{legacyOnly:true,lowDetail});
  car.add(avatar);
  for(const steer of [0,.5,-.5]){
   applyVehicleDriverPose(avatar,seat,steer);
   assert.ok(avatar.position.y+seatedDriverTop(avatar)*avatar.scale.y<=seat.cabinRoof-.025);
   assert.ok(avatar.scale.y>0&&avatar.scale.y<=seat.scale);
  }
  assert.ok(avatar.userData.vehicleSeatFit?.seat===seat);
  const passengerSeat=taxiPassengerSeat(seat);
  assert.equal(passengerSeat.passenger,true);
  assert.equal(passengerSeat.wheel,null);
  assert.equal(passengerSeat.position[0],-seat.position[0]);
  assert.equal(passengerSeat.hip[0],-seat.hip[0]);
  applyVehicleDriverPose(avatar,passengerSeat);
  assert.ok(avatar.position.x>0);
  assert.ok(avatar.position.y+seatedDriverTop(avatar)*avatar.scale.y<=seat.cabinRoof-.025);
  assert.equal(avatar.userData.vehicleSeatFit?.seat,passengerSeat);
  disposeCharacter(avatar);
 }
 cab.traverse(o=>{if(o.isMesh)o.geometry.dispose();});mat.dispose();
}
console.log('Driver cabin: local low roof, seated crown clearance, tilted chassis and cached steering pose verified');

import {plantSites,plantSitesProgress,vegetationClearance,VegetationView,importedPlantLimit} from './free_vegetation.js';
import {terrainWater} from './free_terrain.js';
import {lakeShader,lakeReflectionDue} from './free_nature.js';
{
 const doc={version:1,half:150,step:2,heights:[],paths:[],roads:[{width:7,points:[[-140,-15],[140,-15]]}],lakes:[{x:40,z:50,rx:16,rz:12,level:.72}]};
 for(let z=-150;z<=150;z+=2)for(let x=-150;x<=150;x+=2){
  const d=Math.hypot((x-40)/16,(z-50)/12);
  doc.heights.push(d<1.13?Math.round(100*Math.max(0,Math.min(1.15,(d-.4)*2.5))):0);
 }
 const boxes=[[[-5,0,-5],[10,4,10]]],roads=[{x:30,z:-40,w:4,d:12}];
 const sites=plantSites(doc,boxes,roads),blocked=vegetationClearance(doc,boxes,roads);
 assert.ok(sites.length>3000);assert.deepEqual(plantSites(doc,boxes,roads),sites);
 const generator=plantSitesProgress(doc,boxes,roads);
 assert.equal(generator.next().done,false,'site generator must yield before scanning the whole terrain');
 let genState=generator.next();let slices=1;
 while(!genState.done){genState=generator.next();slices++;}
 assert.ok(slices>100,'site preparation should have many small resumable slices');
 assert.deepEqual(genState.value,sites,'chunked vegetation preserves exact seeded density and placement');
 assert.ok(sites.every(s=>!blocked(s.x,s.z)));
 assert.ok(sites.every(s=>['reeds','cattails','lily','stone'].includes(s.kind)||!terrainWater(doc,s.x,s.z)));
 assert.ok(sites.some(s=>s.kind==='reeds')&&sites.some(s=>s.kind==='lily'));
 const keys=new Set(sites.map(s=>JSON.stringify(s)));
 const changed=plantSites(doc,boxes.concat([[[-90,0,-90],[5,4,5]]]),roads);
 assert.ok(changed.length<sites.length&&changed.every(s=>keys.has(JSON.stringify(s))));
 const g=lakeGeometry(doc,doc.lakes[0]),depth=g.attributes.lakeDepth;
 assert.equal(depth.count,g.attributes.position.count);assert.ok(depth.array.some(v=>v>0.5));assert.ok(depth.array.some(v=>v<.001));g.dispose();
 const shader=lakeShader();assert.ok(shader.uniforms.tDiffuse&&shader.uniforms.textureMatrix&&shader.uniforms.rain);
 const root=new THREE.Group(),v=new VegetationView(root);
 v.setObstacles(boxes,roads);v.set(doc);v.update(1000,{x:40,z:47},{rain:.7,storm:.5});
 assert.ok(v.batches.length>0&&v.batches.every(m=>m.isInstancedMesh&&m.userData.noImpact));
 assert.ok(v.uniforms.plantWind.value>1);
 const before=new Set(v.batches);
 v.update(1200,{x:51,z:47},{rain:.7,storm:.5});
 assert.ok(v.batches.some(m=>m.visible&&before.has(m)),'movement must reuse vegetation instance buffers');
 assert.ok(v.batches.every(m=>m.count<=m.instanceMatrix.count));
 const low=v.getFallback('grass',true),high=v.getFallback('grass',false);
 assert.ok(low.geometry.attributes.position.count<high.geometry.attributes.position.count);
 assert.equal(importedPlantLimit('grass',{triangles:70000,parts:[{}]}),0);
 assert.equal(importedPlantLimit('grass',{triangles:1000,parts:Array(7).fill({})}),0);
 assert.equal(importedPlantLimit('grass',{triangles:1000,parts:[{}]}),18);
 assert.ok(lakeReflectionDue(0,-Infinity,-Infinity));
 assert.ok(!lakeReflectionDue(199,-Infinity,0));
 assert.ok(!lakeReflectionDue(399,0,0));
 assert.ok(lakeReflectionDue(400,0,200));
 v.clear();assert.equal(v.batches.length,0);assert.equal(v.root.children.length,0);
 const progressive=new VegetationView(new THREE.Group(),{progressive:true});
 progressive.setObstacles(boxes,roads);progressive.set(doc);
 assert.ok(progressive.siteWork,'browser site generation must start as a resumable job');
 assert.equal(progressive.sites.length,0,'no terrain-wide synchronous generation on entry');
 for(let i=0;i<2000&&(progressive.siteWork||progressive.refreshWork||!progressive.last);i++)
  progressive.update(i*16,{x:40,z:47},{rain:.4,storm:0});
 assert.equal(progressive.siteWork,null,'progressive world initialization terminates');
 assert.equal(progressive.refreshWork,null,'all plant batches complete');
 assert.deepEqual(progressive.sites,sites,'progressive generation preserves all original plants');
 assert.ok(progressive.batches.some(m=>m.visible),'completed incremental site bank renders');
 progressive.setObstacles(boxes.concat([[[-90,0,-90],[5,4,5]]]),roads);
 assert.ok(progressive.siteWork,'obstruction changes generate a new incremental bank');
 assert.ok(progressive.batches.some(m=>m.visible),'old foliage remains while new clearance computes');
 for(let i=0;i<2000&&(progressive.siteWork||progressive.refreshWork||!progressive.last);i++)
  progressive.update(i*16,{x:40,z:47},{rain:.4,storm:0});
 assert.deepEqual(progressive.sites,changed,'new obstruction removes exactly the same sites as sync generator');
 progressive.clear();assert.equal(progressive.siteWork,null);assert.equal(progressive.refreshWork,null);
 // Production browsers are original-model-only, unlike the test fallback
 // viewport. Exercise their incremental batching path with an actual mesh.
 const original=new VegetationView(new THREE.Group(),{originalOnly:true,progressive:true});
 const originalGeometry=new THREE.BoxGeometry(.1,.2,.1),originalMaterial=new THREE.MeshStandardMaterial();
 original.models.set('grass',{triangles:120,parts:[{geometry:originalGeometry,material:originalMaterial}]});
 original.setObstacles(boxes,roads);original.set(doc);
 for(let i=0;i<2000&&(original.siteWork||original.refreshWork||!original.last);i++)
  original.update(i*16,{x:40,z:47},{rain:0,storm:0});
 assert.equal(original.siteWork,null);assert.equal(original.refreshWork,null);
 assert.ok(original.batches.some(m=>m.visible&&m.isInstancedMesh&&m.count>0),
  'production original-model-only mode must render streamed plants');
 original.clear();originalGeometry.dispose();originalMaterial.dispose();
}
console.log('Natural vegetation spacing, deterministic placement, instancing and depth-aware lake shader verified');

{
 const raw=new THREE.Group(),body=new THREE.Mesh(new THREE.BoxGeometry(8,5,6),new THREE.MeshStandardMaterial());
 body.position.y=2.5;raw.add(body);
 const door=new THREE.Mesh(new THREE.BoxGeometry(.12,2,1.3),new THREE.MeshStandardMaterial());
 door.name='front_door';door.position.set(4.01,1,0);raw.add(door);
 const oriented=orientCityModel(raw);oriented.updateWorldMatrix(true,true);
 assert.ok(door.getWorldPosition(new THREE.Vector3()).z>3.9);assert.equal(door.visible,true);
 const parent=new THREE.Group(),facade=new THREE.Mesh(new THREE.BoxGeometry(8,4,6),new THREE.MeshStandardMaterial());
 facade.position.y=2;parent.add(facade);parent.updateMatrixWorld(true);
 const anchor=serviceSignAnchor(facade,parent,[0,3,3],0,3.3,.34);
 assert.ok(anchor&&Math.abs(anchor[2]-3.018)<1e-5);
 assert.equal(serviceSignAnchor(facade,parent,[0,7,3],0,3.3,.34),null);
 assert.equal(serviceSignAnchor(facade,parent,[0,3,7],0,3.3,.34),null);
 body.geometry.dispose();body.material.dispose();door.geometry.dispose();door.material.dispose();facade.geometry.dispose();facade.material.dispose();
}
console.log('City front-door orientation preserves the original door; sign-anchor utility verified');

// Source-shaped synthetic meshes: validate separate signal phases, foot
// anchoring, front direction and the existing streetlight pool.
import {prepareTrafficSignal,applyTrafficSignal,prepareStreetLamp,batchStreetLamps,setStreetLampNight,signalColor} from './street_models.js';
import {applyVehicleDamageProgressive} from './vehicle_damage_progressive.js';
{
 const make=(root,name,size,pos,color,glow=false)=>{
  const m=new THREE.MeshStandardMaterial({color,emissive:glow?color:0,emissiveIntensity:glow?1:0});
  m.name=name;const mesh=new THREE.Mesh(new THREE.BoxGeometry(...size),m);mesh.name=name;mesh.position.set(...pos);root.add(mesh);return mesh;
 };
 const raw=new THREE.Group();
 make(raw,'pole',[.12,3,.12],[0,1.5,0],0x777777);
 make(raw,'base',[.45,.12,.45],[0,.06,0],0x777777);
 make(raw,'housing',[.45,.9,.20],[0,3,.13],0x222222);
 for(const [i,state,color] of [[0,'red',0xff0000],[1,'yellow',0xffbb00],[2,'green',0x00ff00]])
  make(raw,'lens_'+state,[.22,.22,.04],[0,3.3-i*.3,.26],color,true);
 const template=prepareTrafficSignal(raw),a=template.root.clone(true),b=template.root.clone(true);
 applyTrafficSignal(a,template,'green');applyTrafficSignal(b,template,'red');
 assert.equal(a.getObjectByName('lens_green').material.emissiveIntensity,2.4);
 assert.equal(a.getObjectByName('lens_red').material.emissiveIntensity,0);
 assert.equal(b.getObjectByName('lens_red').material.emissiveIntensity,2.4);
 assert.equal(b.getObjectByName('lens_green').material.emissiveIntensity,0);
 applyTrafficSignal(a,template,'yellow');
 assert.equal(a.getObjectByName('lens_yellow').material.emissiveIntensity,2.4);
 assert.equal(a.getObjectByName('lens_green').material.emissiveIntensity,0);
 assert.equal(b.getObjectByName('lens_red').material.emissiveIntensity,2.4);
 const scene=new THREE.Scene(),signals=new TrafficSignalView(scene);signals.template=template;
 const rows=[{id:'original',arms:[{id:'a',position:[10,0,20],yaw:1,state:'green'}]}];
 signals.sync(rows);const item=signals.items.get('original:a'),original=item.original;
 assert.ok(original&&!item.fallback.visible);rows[0].arms[0].state='yellow';signals.sync(rows);
 assert.equal(item.original,original);assert.equal(original.getObjectByName('lens_yellow').material.emissiveIntensity,2.4);
 signals.clear();assert.equal(scene.children.length,0);
 const lamp=new THREE.Group();
 make(lamp,'foot',[.4,.15,.4],[0,.075,0],0x888888);
 make(lamp,'pole',[.14,8,.14],[0,4,0],0x777777);
 make(lamp,'arm',[.15,.12,1.8],[0,7.85,.85],0x777777);
 make(lamp,'led_panel',[.3,.04,.5],[0,7.77,1.65],0xffffff,true);
 const lampTemplate=prepareStreetLamp(lamp),parent=new THREE.Group(),sites=[{position:[-5,0,0],yaw:Math.PI/2},{position:[5,0,0],yaw:-Math.PI/2}];
 const lights=batchStreetLamps(lampTemplate,sites,parent);
 assert.ok(lights[0].x>-5&&lights[1].x<5&&lights.every(l=>l.y>3&&l.y<4));
 assert.ok(parent.children.every(m=>m.isInstancedMesh&&m.count===2));
 setStreetLampNight(lampTemplate,1);assert.ok([...lampTemplate.glowing].every(m=>m.emissiveIntensity>2));
 setStreetLampNight(lampTemplate,0);assert.ok([...lampTemplate.glowing].every(m=>m.emissiveIntensity<.1));
 const root=new THREE.Group(),cube=new THREE.BoxGeometry(),roads=new VillageRoads(root,(r,p,s,m)=>{const o=new THREE.Mesh(cube,m);o.position.set(...p);o.scale.set(...s);r.add(o);return o;},{stableLighting:true});
 roads.lampTemplate=lampTemplate;roads.set([{x:-65,z:-30,w:7,d:57,kind:'street'}]);
 assert.equal(roads.lights.length,8);assert.ok(!roads.lampFallbackRoot.visible);
 assert.ok(roads.lampModelRoot.children.every(m=>m.isInstancedMesh&&m.count===8));
 const stableBatches=roads.lampModelRoot.children.slice();
 const intactLamp=stableBatches.find(m=>!m.userData.streetLampFallen);
 const brokenLamp=stableBatches.find(m=>m.userData.streetLampFallen);
 assert.ok(intactLamp&&brokenLamp&&!brokenLamp.visible);
 const matrix=new THREE.Matrix4();
 roads.setDamage({'lamp:0':0});assert.deepEqual(roads.lampModelRoot.children,stableBatches,
  'Driving into a lamp cannot reconstruct the complete world streetlight batch');
 intactLamp.getMatrixAt(0,matrix);assert.equal(matrix.determinant(),0,'Destroyed lamp disappears from intact instance');
 brokenLamp.getMatrixAt(0,matrix);assert.ok(Math.abs(matrix.determinant())>.1&&brokenLamp.visible,'Fallen original model is shown');
 intactLamp.getMatrixAt(1,matrix);assert.ok(Math.abs(matrix.determinant())>.1,'Nearby intact lamp is unaffected');
 roads.setDamage({});assert.deepEqual(roads.lampModelRoot.children,stableBatches);
 intactLamp.getMatrixAt(0,matrix);assert.ok(Math.abs(matrix.determinant())>.1,'Repair brings original lamp upright');
 assert.equal(brokenLamp.visible,false,'No fallen lamps still render after repair');
 roads.setNight(1,{x:-65,z:-30});assert.ok(roads.lightPool.every(l=>l.intensity>0));
 roads.clear();assert.equal(roads.lampModelRoot.children.length,0);assert.equal(roads.lightPool.length,8);cube.dispose();
 assert.equal(signalColor('yellow backplate',[1,.8,0]),null);
 assert.equal(signalColor('lens amber',[1,.5,0]),'yellow');
 assert.equal(signalColor('unmarked',[.8,.02,.02]),'red');assert.equal(signalColor('unmarked',[.8,.35,.01]),'yellow');assert.equal(signalColor('unmarked',[.03,.8,.03]),'green');
}
console.log('Real street furniture, independent traffic phases, lamp direction, instancing and light pool verified');

import {measureBuildingEnvelope,measureFloor,alignFlatbed,fitBuildingShell} from './model_fit.js';
import {fitOriginalBuilding,nativeDoorLeaves,mountNativeDoors,poseNativeDoors} from './model_fit.js';
{
 const raw=new THREE.Group(),mat=new THREE.MeshStandardMaterial();
 const add=(name,size,p)=>{const m=new THREE.Mesh(new THREE.BoxGeometry(...size),mat);m.name=name;m.position.set(...p);raw.add(m);return m;};
 add('floor',[10,.3,8],[0,.15,0]);add('back',[10,3,.2],[0,1.8,-3.9]);add('side',[.2,3,8],[-4.9,1.8,0]);
 add('shelf',[.6,1.8,1.4],[2,1.2,0]);add('front_door',[1.1,2.1,.08],[0,1.35,3.96]);
 const native=orientCityModel(raw),measurement=measureBuildingEnvelope(native),source=[];
 native.traverse(o=>{if(o.isMesh)source.push(o.geometry.uuid);});
 const fit=fitOriginalBuilding(native,.9,[0,0,0],.1,measurement);
 assert.deepEqual(fit.scale.toArray(),[.9,.9,.9]);
 const doors=mountNativeDoors(fit,{axis:'z',side:1,kind:'house'});
 assert.equal(doors.length,1);const before=doors[0].leaf.getWorldPosition(new THREE.Vector3());poseNativeDoors(doors,true);fit.updateWorldMatrix(true,true);
 assert.ok(doors[0].leaf.getWorldPosition(new THREE.Vector3()).distanceTo(before)>.1);
 const after=[];fit.traverse(o=>{if(o.isMesh)after.push(o.geometry.uuid);});
 assert.deepEqual(after.sort(),source.sort(),'original door motion may not generate or remove geometry');
 assert.ok(native.getObjectByName('shelf').visible);
}
console.log('Native building transforms retain geometry, furnishings and real door leaves without synthetic parts');
{
 const root=new THREE.Group(),material=new THREE.MeshStandardMaterial();
 const visible=new THREE.Mesh(new THREE.BoxGeometry(4,4,6),material);
 visible.position.y=2;root.add(visible);
 const hidden=new THREE.Mesh(new THREE.BoxGeometry(100,100,100),material);
 hidden.position.y=100;hidden.visible=false;visible.add(hidden);
 const bounds=measureBuildingEnvelope(root).outer;
 assert.deepEqual(bounds.getSize(new THREE.Vector3()).toArray(),[4,4,6]);
 assert.equal(bounds.min.y,0);assert.equal(bounds.max.y,4);
}
{
 const box=(root,size,pos)=>{const mesh=new THREE.Mesh(new THREE.BoxGeometry(...size),new THREE.MeshStandardMaterial());mesh.position.set(...pos);root.add(mesh);return mesh;};
 const root=new THREE.Group();
 box(root,[10,.30,8],[0,.15,0]);
 box(root,[10,3,.18],[0,1.8,-3.91]);box(root,[10,3,.18],[0,1.8,3.91]);
 box(root,[.18,3,7.64],[-4.91,1.8,0]);box(root,[.18,3,7.64],[4.91,1.8,0]);
 box(root,[12,.15,11],[0,3.4,1]); // canopy outside the true footprint
 const measured=measureBuildingEnvelope(root);
 assert.ok(Math.abs(measured.box.min.x+5)<.2&&Math.abs(measured.box.max.x-5)<.2);
 assert.ok(Math.abs(measured.box.min.z+4)<.2&&Math.abs(measured.box.max.z-4)<.2);
 assert.ok(Math.abs(measured.floor-.30)<.04);
 // A mezzanine must not become the new ground floor.
 box(root,[10,.20,8],[0,2.1,0]);
 assert.ok(Math.abs(measureFloor(root,measured.box,3.0)-.30)<.04);
 const truck=new THREE.Group();
 box(truck,[2.1,.86,4.4],[0,.43,-1.0]);box(truck,[2.1,2.5,2.2],[0,1.25,2.1]);
 alignFlatbed(truck);assert.ok(Math.abs(Math.abs(truck.rotation.y)-Math.PI)<1e-5);
 const blocked=new THREE.Group();box(blocked,[2.4,2.6,6.6],[0,1.3,0]);
 assert.throws(()=>alignFlatbed(blocked),/Pritsche/);
 const row={id:'fitted-shop',kind:'shop',bounds:[[-85,0,-35],[10,6,10]],damage:{},door:{front:-75,side:1,z:-30,width:1.06,height:2.04,open:false}};
 const scene=new THREE.Scene(),view=new VillageView(scene),entry={row,cityFit:true};
 view.installDoor(entry);assert.equal(entry.slidingDoors.length,2);
 assert.ok(Math.abs(entry.doorPivot.position.x+75.025)<1e-6);
 row.door.open=true;view.updateDoor(entry);view.buildings.set('test',entry);view.step(1);
 assert.ok(entry.slidingDoors.every(e=>Math.abs(e.leaf.position.z-e.z)>.52));
 row.door.open=false;view.updateDoor(entry);view.step(1);
 assert.ok(entry.slidingDoors.every(e=>Math.abs(e.leaf.position.z-e.z)<.001));
 entry.doorPivot.removeFromParent();
}
console.log('Measured facade and floor, bounded props, fitted glass doors and actual recovery bed verified');

{
 const shell=new THREE.Group();
 const mesh=(size,position)=>{const o=new THREE.Mesh(new THREE.BoxGeometry(...size),new THREE.MeshStandardMaterial());o.position.set(...position);shell.add(o);return o;};
 mesh([16,.6,9],[0,.3,0]);
 mesh([16,10,.3],[0,5.6,-4.35]);mesh([16,10,.3],[0,5.6,4.35]);
 mesh([.3,10,8.4],[-7.85,5.6,0]);mesh([.3,10,8.4],[7.85,5.6,0]);
 mesh([17,.2,9.7],[0,10.7,0]);
 const fitted=fitBuildingShell(shell,[16,11.5,8.9],[0,0,-5],.12);
 const bounds=new THREE.Box3().setFromObject(fitted);
 assert.ok(bounds.min.y<.13&&Math.abs(bounds.max.y-11.5)<.001);
 const position=[-33,0,-93],station={origin:position};
 const cuts=serviceClearances('hospital',station);
 assert.equal(cuts.length,2);
 assert.ok(cuts.some(c=>c.id==='hospital:entry-opening'&&c.min[0]<-33&&c.max[0]>-33&&c.max[1]>=2.9));
 for(const id of ['front-1','front--1','back','side-1','side--1','roof','upper-ward','canopy','lintel','sign','cross-v','cross-h'])assert.ok(hospitalShellPart('hospital:'+id),id);
 for(const id of ['floor','forecourt','bed-0','cabinet-1','parking-line-0'])assert.ok(!hospitalShellPart('hospital:'+id),id);
 const parts=[{id:'hospital:front-1',solid:true,hp:0,bounds:[[-33,0,-94],[4,4,.3]]},{id:'hospital:upper-ward',solid:true,hp:0,bounds:[[-41,4.5,-102],[16,7,8.6]]}];
 const damage=serviceDamageZones('hospital',parts,new THREE.Box3(new THREE.Vector3(-41,0,-102),new THREE.Vector3(-25,11.5,-93)));
 assert.equal(damage.length,2);assert.ok(damage.find(d=>d.id==='hospital:upper-ward').min[1]>4);
 assert.ok(damage.find(d=>d.id==='hospital:front-1').max[1]<4.5);
}
console.log('Single grounded hospital shell, walkable entry and independent storey damage verified');


{
 const scene=new THREE.Scene(),view=new VehicleServiceView(scene,true),root=new THREE.Group();
 const origin=[0,0,0],parts=[
  {id:'hospital:front-1',bounds:[[1.525,0,-.86],[6.5,4.2,.32]],solid:true,hp:100,color:'#e8e9e5'},
  {id:'hospital:upper-ward',bounds:[[-8,4.5,-9.3],[16,7,8.6]],solid:true,hp:100,color:'#d6dfe2'},
  {id:'hospital:bed-0',bounds:[[-6.25,.125,-7.8],[1.1,.85,2]],solid:true,hp:100,color:'#fff'},
  {id:'hospital:floor',bounds:[[-8,0,-9.5],[16,.12,9]],solid:false,hp:100,color:'#ddd'}
 ];
 view.station=root;scene.add(root);view.stationRow={origin,parts};
 for(const part of parts){
  const material=new THREE.MeshStandardMaterial({color:part.color}),mesh=new THREE.Mesh(new THREE.BoxGeometry(...part.bounds[1]),material),debris=new THREE.Group();
  root.add(mesh,debris);view.partMeshes.set(part.id,{mesh,debris,material,original:new THREE.Color(part.color),part});
 }
 view.updateStationDamage();
 assert.ok(view.partMeshes.get('hospital:front-1').mesh.visible);
 const original=new THREE.Mesh(new THREE.BoxGeometry(16,11.5,8.9),new THREE.MeshStandardMaterial());
 original.position.set(0,5.75,-5);root.add(original);
 view.stationModels.set('hospital',original);
 const mask=new ServiceModelDamage(original,'hospital',[]);view.stationMasks.set('hospital',mask);
 view.updateStationDamage();
 assert.ok(original.visible);
 assert.equal(view.partMeshes.get('hospital:front-1').mesh.visible,false);
 assert.equal(view.partMeshes.get('hospital:upper-ward').mesh.visible,false);
 assert.equal(view.partMeshes.get('hospital:bed-0').mesh.visible,false);
 assert.equal(view.partMeshes.get('hospital:floor').mesh.visible,false);
 assert.equal(mask.intact(new THREE.Vector3(0,1.3,-.7)),true);
 parts[0].hp=0;view.updateStationDamage();
 assert.equal(view.stationModels.get('hospital'),original);
 assert.equal(view.partMeshes.get('hospital:front-1').debris.visible,true);
 assert.ok(mask.intact(new THREE.Vector3(5,7,-.7)));
 parts[0].hp=100;view.updateStationDamage();
 assert.equal(view.partMeshes.get('hospital:front-1').debris.visible,false);
 assert.equal(view.partMeshes.get('hospital:front-1').mesh.visible,false);
 assert.ok(original.visible);
}
console.log('Hospital switches to the original imported model without duplicate fixtures; damage and repair retained');

{
 const scene=new THREE.Scene(),view=new VehicleServiceView(scene,true,{originalOnly:true});
 const part={id:'hospital-module:ward:structure-0',hospitalStructure:true,solid:true,hp:100,bounds:[[2,12,2],[1,1,1]]};
 view.station=new THREE.Group();view.stationRow={parts:[],interior:[{structureParts:[part]}]};
 view.updateStationDamage();assert.equal(view.damageDebris,undefined,'An intact original hospital has no fragment resources');
 part.hp=0;view.updateStationDamage();assert.equal(view.damageDebris.items.length,5,'Original-only module damage must emit visible fragments too');
 view.updateStationDamage();assert.equal(view.damageDebris.items.length,5,'A repeated snapshot cannot replay an impact');
 part.hp=100;view.updateStationDamage();assert.equal(view.damageDebris.items.length,0,'A completed repair clears matching fragments');
 const version=view.stationDamageKey;
 assert.ok(view.applyPartDamage(part.id,75,1));
 assert.equal(view.stationDamageKey,version,'A single partial hit leaves all wall masks intact');
 assert.equal(view.damageDebris.items.length,3,'A partial hit still emits chips');
 const replica={...part};view.stationRow={parts:[],interior:[{structureParts:[replica]}]};
 view.updateStationDamage();
 assert.equal(view.damageDebris.items.length,3,'Matching authoritative snapshot does not replay the hit');
 assert.ok(view.applyPartDamage(part.id,0,4));assert.equal(replica.hp,0);assert.equal(part.hp,75);
 assert.ok(view.stationDamageKey>version,'Breakthrough updates the loaded model');
 assert.ok(view.applyPartDamage(part.id,100,0));assert.equal(view.damageDebris.items.length,0);
 view.clear();assert.equal(scene.children.length,0);
 view.stationRow={parts:[{...part,id:'hospital:shell-old:storey-2',hp:0}],interior:[]};view.updateStationDamage();
 assert.equal(view.damageDebris,null,'Joining an already damaged world must not replay old destruction');
 view.clear();
}
console.log('Original hospital destruction emits bounded fragments once and clears them on repair or departure');

{
 const scene=new THREE.Scene(),view=new VehicleServiceView(scene,true,{originalOnly:true});
 const origin=[7,0,9],module={id:'hospital-module:reception',asset:'hospital-reception',hash:'a'.repeat(64),position:origin,yaw:0,parts:[]};
 const architecture=[
  {id:'hospital-interior:floor-0-0',bounds:[[7,.02,9],[4,.10,4]],color:'#d1dce0',solid:true,hp:100},
  {id:'hospital-interior:floor-0-1',bounds:[[11,.02,9],[4,.10,4]],color:'#d1dce0',solid:true,hp:100},
  {id:'hospital-interior:wall-0',bounds:[[7,.12,13],[8,3.18,.10]],color:'#e0e6e3',solid:true,hp:100},
  {id:'hospital-interior:guard-1',bounds:[[7,3.72,9],[.08,1.05,4]],color:'#768b92',solid:true,hp:100}
 ];
 const station={id:'medical-hospital',origin,parts:[],interior:[module],interiorArchitecture:architecture};
 view.sync(station,null,100,1000);
 const batches=view.station.children.filter(o=>o.isInstancedMesh);
 assert.equal(batches.length,3,'Local hospital repair cells share three material draws');
 for(const batch of batches){
  assert.equal(batch.geometry.index.count,36,'Each hospital architecture instance must be a plain twelve-triangle box');
  const positions=batch.geometry.attributes.position,corners=new Set();
  for(let i=0;i<positions.count;i++){
   const p=[positions.getX(i),positions.getY(i),positions.getZ(i)];
   assert.ok(p.every(v=>Math.abs(Math.abs(v)-.5)<.000001),'Hospital architecture must have true cube corners without vehicle-body bevels');
   corners.add(p.join(':'));
  }
  assert.equal(corners.size,8,'Hospital architectural cube has eight exact corners');
 }
 const first=view.interiorArchitecture.get(architecture[0].id),second=view.interiorArchitecture.get(architecture[1].id),matrix=new THREE.Matrix4();
 assert.equal(first.mesh,second.mesh,'Adjacent floor repair cells share their render batch');
 view.station.updateWorldMatrix(true,true);
 for(const part of architecture){
  const entry=view.interiorArchitecture.get(part.id);entry.mesh.getMatrixAt(entry.index,matrix);
  const bounds=new THREE.Box3().setFromBufferAttribute(entry.mesh.geometry.attributes.position).applyMatrix4(entry.mesh.matrixWorld.clone().multiply(matrix));
  const expected=new THREE.Box3(new THREE.Vector3(...part.bounds[0]),new THREE.Vector3(...part.bounds[0]).add(new THREE.Vector3(...part.bounds[1])));
  assert.ok(bounds.min.distanceTo(expected.min)<.00001&&bounds.max.distanceTo(expected.max)<.00001,'Hospital architecture render must exactly match square collision bounds');
 }
 const intactFirst=new THREE.Matrix4(),intactSecond=new THREE.Matrix4();
 first.mesh.getMatrixAt(first.index,intactFirst);second.mesh.getMatrixAt(second.index,intactSecond);
 const broken={...station,interiorArchitecture:architecture.map((a,i)=>i?{...a}:{...a,hp:0,stage:4})};
 view.sync(broken,null,101,1100);first.mesh.getMatrixAt(first.index,matrix);
 assert.equal(matrix.determinant(),0,'Only destroyed floor cell is removed');
 assert.ok(view.interiorArchitectureCuts?.geometry.attributes.position.count>=18,
  'Architectural floors must expose actual Voronoi cut thickness, not a featureless square void');
 assert.equal(view.interiorArchitectureCuts.parent,view.station,'Use one shared mesh for hospital fracture edges');
 second.mesh.getMatrixAt(second.index,matrix);assert.ok(matrix.equals(intactSecond));
 assert.deepEqual(view.impactTarget(architecture[0].id),[]);
 view.sync({...station},null,102,1200);first.mesh.getMatrixAt(first.index,matrix);
 assert.ok(matrix.equals(intactFirst),'Repair restores the exact original floor instance');
 assert.equal(view.interiorArchitectureCuts,null,'Repair must dispose the architectural fracture-edge mesh');
 const impact=view.impactTarget(architecture[0].id);
 assert.equal(impact.length,1);assert.equal(impact[0].root.material.visible,false,'Per-cell decal proxy adds no render draw');
 assert.equal(impact[0].root.geometry,first.mesh.geometry,'Architecture impact proxy uses the same square twelve-triangle box');
 assert.equal(first.mesh.count,2);assert.equal(second.mesh.count,2);
 view.setBuildingRuins(new Set(['hospital']));view.step({x:7,y:0,z:9},.03,1600,1);
 assert.ok(!first.mesh.visible&&!view.interiorVisible&&!view.interiorLightingActive);
 assert.deepEqual(view.impactTarget(architecture[0].id),[]);
 view.setBuildingRuins(new Set());view.step({x:7,y:0,z:9},.03,1650,1);
 assert.ok(first.mesh.visible&&view.interiorVisible);

 view.clear();assert.equal(scene.children.length,0);
}
{
 const part=(id,nodes,hp=100)=>({id:'hospital-module:reception:'+id,nodes,hp});
 const row={id:'hospital-module:reception',asset:'hospital-reception',hash:'a'.repeat(64),position:[0,.12,0],yaw:0,parts:[part('chair',['chair_base_lod1','seat']),part('desk',['reception-desk_mesh_lod1'])]};
 const root=createHospitalModule(row,[0,0,0]),material=new THREE.MeshStandardMaterial(),geometry=new THREE.BoxGeometry(1,1,1);
 const base=new THREE.Mesh(geometry,material),seat=new THREE.Group(),desk=new THREE.Mesh(geometry,material);
 base.name='chair_base_lod1';seat.name='seat';desk.name='reception-desk_mesh_lod1';root.add(base,seat,desk);
 updateHospitalModule(root,row);assert.equal(root.userData.hospitalObjects.size,2);
 updateHospitalModule(root,{...row,parts:[part('chair',['chair_base_lod1','seat'],0),row.parts[1]]});stepHospitalModule(root,.05);
 assert.equal(base.visible,false);assert.equal(seat.visible,false);assert.equal(desk.visible,true,'Chair damage cannot hide the reception desk');
 updateHospitalModule(root,row);assert.ok(base.visible&&seat.visible&&desk.visible);
 assert.equal(base.geometry,geometry);assert.equal(base.material,material);assert.equal(root.getObjectByName('chair_base_lod1'),base,'Repair restores the same authored object identity');
 geometry.dispose();material.dispose();
}
console.log('Hospital exact instanced floor repair and independent original chair restoration verified');

// Run the actual client selectors against the production scene raycaster.
// Destroyed objects stay selectable, but intact scenery must still block R;
// an open original door leaf must resolve back to its shared door action.
{
 const game=readFileSync(new URL('./game.js',import.meta.url),'utf8');
 const extract=(name,next)=>{
  const start=game.indexOf('function '+name+'('),end=game.indexOf('function '+next+'(',start);
  assert.ok(start>=0&&end>start,'Missing production selector '+name);
  return game.slice(start,end);
 };
 let gaze=[0,0,-1];
 const player={x:0,y:0,z:0},eye=()=>[0,1.5,0],direction=()=>gaze;
 const selectors=new Function('freeRay','freeNearbyObstacles','player','playerEye','dir',
  'const FREE_LAYOUT={reach:4};const freeOwn=b=>b?.ownerSlot===1;'+
  extract('freeObstacles','freeWalkBlocked')+
  extract('freeDoorTarget','freeChairTarget')+
  extract('freeRepairTarget','rebuildFreeObstacles')+
  'return {door:freeDoorTarget,repair:freeRepairTarget};')(
   freeRay,freeNearbyObstacles,player,eye,direction);
 const damaged={id:'hospital-module:ward:bed-4',bounds:[[-.5,1,-2.5],[1,1,.3]],solid:true,hp:0,building:'hospital'};
 const state={blocks:[],scenery:[],obstacles:[],hospital:{interior:[{id:'hospital-module:ward',parts:[damaged]}]}};
 assert.equal(selectors.repair(state)?.id,damaged.id,'Destroyed original remains repairable');
 for(const kind of ['construction-site','hospital-interior','service-part']){
  state.obstacles=[{id:'opaque-'+kind,kind,bounds:[[-1,0,-1.2],[2,3,.2]],hp:100}];
  assert.equal(selectors.repair(state),null,'Intact '+kind+' must occlude repair');
  state.obstacles[0].hp=0;
  assert.equal(selectors.repair(state)?.id,damaged.id,'Destroyed obstacle no longer occludes repair');
 }
 state.obstacles=[];damaged.hp=100;
 assert.equal(selectors.repair(state),null,'Intact original does not request repair');
 const structural={id:'hospital-module:ward:structure-1',bounds:[[-.5,0,-2],[1,3,.2]],solid:true,hp:0,hospitalStructure:true,building:'hospital'};
 state.hospital.interior[0].structureParts=[structural];
 assert.equal(selectors.repair(state)?.id,structural.id,'Destroyed original wall remains repairable independently of furniture');
 structural.hp=100;assert.equal(selectors.repair(state),null);
 for(const kind of ['lamp','signal']){
  const street={id:'street:'+kind,kind:'street-furniture',bounds:[[-.2,0,-2],[.4,3,.3]],hp:0};
  const outside={blocks:[],scenery:[],obstacles:[],streetObjects:[street]};
  assert.equal(selectors.repair(outside)?.id,street.id,'Destroyed '+kind+' stays selectable');
  street.hp=100;assert.equal(selectors.repair(outside),null);
 }
 const fence={id:'construction:3',asset:'construction-fence',hp:0,fallSign:1,bounds:[[-1,0,-3.4],[2,2,.25]]};
 const fallen={id:fence.id+':fallen',hp:100,fallenFence:true,bounds:[[-1,0,-3.4],[2,.12,2.1]]};
 const site={id:'village-construction',kind:'construction-site',parts:[fence],colliders:[fallen]};
 const construction={blocks:[],scenery:[site],obstacles:[fallen]};
 assert.equal(selectors.repair(construction)?.id,fence.id,'Standing footprint selects its destroyed fence');
 gaze=[0,-.6,-.8];
 assert.equal(selectors.repair(construction)?.id,fence.id,'Looking down at the fallen original selects the same authoritative fence');
 construction.obstacles.push({id:'obstruction',hp:100,bounds:[[-1,.3,-1.2],[2,2,.2]]});
 assert.equal(selectors.repair(construction),null,'An intact scene object occludes the fallen fence repair');
 construction.obstacles=[];fence.hp=100;delete fence.fallSign;site.colliders=[];
 assert.equal(selectors.repair(construction),null,'A restored panel no longer offers the fallen target');
 gaze=[0,0,-1];
 const leaf={id:'hospital-module:entry:door-left',doorLeaf:true,hp:100,bounds:[[-.3,0,-1.5],[.6,2.4,.15]]};
 const entry={id:'hospital-module:entry',parts:[leaf],door:{enabled:true,open:true,bounds:[[-1,0,-2.5],[2,2.5,.1]]}};
 const doorway={blocks:[],scenery:[],obstacles:[leaf],hospital:{interior:[entry]}};
 assert.equal(selectors.door(doorway)?.id,entry.id,'Visible open leaf resolves to the original shared door');
 doorway.obstacles=[];
 assert.equal(selectors.door(doorway)?.id,entry.id,'Clear original trigger remains interactive');
 leaf.hp=0;
 assert.equal(selectors.door(doorway),null,'Destroyed leaves cannot leave an invisible door trigger');
 leaf.hp=100;
 doorway.obstacles=[{id:'wall',bounds:[[-1,0,-.8],[2,3,.2]],hp:100},leaf];
 assert.equal(selectors.door(doorway),null,'An intact wall still occludes the door');
}
console.log('Production hospital/street repair targeting, scene occlusion and original open-door selection verified');


// An incomplete native GLB must not be "repaired" using invented architecture.
{
 const model=new THREE.Group();
 for(const id of ['fuel:shop-back','fuel:shop-side-0','fuel:shop-side-1','fuel:shop-fascia','fuel:shop-floor','fuel:shop-roof']){
  assert.ok(servicePartReplaced('workshop',{id},model));
 }
 assert.ok(!servicePartReplaced('fuel',{id:'fuel:forecourt'},model));
 assert.ok(!servicePartReplaced('fuel',{id:'fuel:bay-line-0'},model));
}
console.log('Original workshop replaces all generated building pieces, not just the roof');

// Owner presentation runs continuously between irregular server packets.
{
 const motion=new VehicleMotion(),row={position:[0,0,0],yaw:0,speed:10,steer:0,npc:false,driverSlot:0,spawnSeq:0};
 let prev=null,changes=[];
 for(let i=0;i<100;i++){
  const now=1000+i*10;
  if([0,7,15,23,29,39,45,53,60,67,75,82,90,98].includes(i))motion.push({...row,position:[0,0,-i*.1]},100+i*.01,now);
  const pose=motion.frame(now,true);
  if(prev!==null&&i>25){assert.ok(pose.position[2]<=prev+1e-8);changes.push(Math.abs(pose.position[2]-prev));}
  prev=pose.position[2];
 }
 assert.ok(changes.filter(x=>x>.001).length>changes.length*.85,'own car froze between normal packets');
 assert.ok(Math.max(...changes)<.18,'own car snapped at a new packet');
}
// Burst arrivals and a short missing-packet interval must not repeatedly
// clamp a moving owner's playhead to an earlier buffer target.
{
 const motion=new VehicleMotion(),row={position:[0,0,0],yaw:0,speed:8,steer:0,npc:false,driverSlot:0,spawnSeq:0};
 const arrivals=[];
 for(let i=0;i<70;i++){
  const stamp=i*75;
  const latency=i>=22&&i<=25?310-(i-22)*75:i%9===4?110:25;
  arrivals.push({stamp,at:stamp+latency});
 }
 arrivals.sort((a,b)=>a.at-b.at);
 let next=0,previous=null,zeros=0,frames=0;
 for(let now=0;now<5100;now+=10){
  while(next<arrivals.length&&arrivals[next].at<=now){const a=arrivals[next++];motion.push({...row,position:[0,0,-a.stamp*.008]},100+a.stamp/1000,now);}
  const pose=motion.frame(now,true);if(!pose)continue;
  const latest=motion.samples.at(-1);
  assert.ok(pose.position[2]>=latest.position[2]-1e-8,'must not extrapolate past confirmed motion');
  if(now>650&&previous!==null){
   const delta=previous-pose.position[2];assert.ok(delta>=-1e-8&&delta<.17,'burst must not snap');
   frames++;if(delta<.0005)zeros++;
  }
  previous=pose.position[2];
 }
 assert.ok(zeros<frames*.08,'packet jitter must not cause repeated stop/go '+zeros+'/'+frames);
 const last=motion.samples.at(-1).position;
 for(let now=5100;now<6500;now+=10)motion.frame(now,true);
 assert.deepEqual(motion.frame(6510,true).position,last,'real network loss still stops at the last confirmed position');
 assert.ok(motion.starvedMs>0);
}
console.log('Owner vehicle adaptive interpolation, burst recovery and confirmed motion limit verified');
{
 // Render the same confirmed server instant for all road users.
 const own=new VehicleMotion(),other=new VehicleMotion(),walker=new VillageNpcMotion();
 const row={position:[0,0,0],yaw:0,speed:5,steer:0,npc:false,driverSlot:0,spawnSeq:0};
 for(let i=0;i<10;i++){
  const seconds=100+i*.05,received=1000+i*50;
  own.push({...row,position:[i*.25,0,0]},seconds,received);
  other.push({...row,driverSlot:1,position:[i*.25,0,2]},seconds,received);
  walker.push({position:[i*.25,0,4],yaw:0,motionTime:seconds,serverTime:seconds,motionReset:0,velocity:[5,0,0],moving:true},received);
  const a=own.frame(received,true),b=other.frame(received,false,own.playhead),n=walker.frame(received,.05,own.playhead/1000);
  assert.ok(Math.abs(a.position[0]-b.position[0])<1e-6);
  assert.ok(Math.abs(a.position[0]-n.position[0])<1e-6);
 }
 assert.ok(own.delayMs<145,'regular LAN traffic should not use the former 145ms minimum buffer');
 // A pitched car's lower front is not a flat footprint floating in space.
 const tilted={position:[0,1,0],yaw:0,bodyPhysics:true,pitch:.6,roll:0,
  width:2,height:1.6,length:4,collisionShape:{size:[2,1.6,4],base:.12,hull:[[-1,-2],[1,-2],[1,2],[-1,2]]}};
 assert.equal(vehicleBlocked([tilted],0,0,1.4,1.6),true);
 assert.equal(vehicleBlocked([tilted],0,0,-1.7,.3),false);
 assert.equal(vehicleBlocked([tilted],8,0,0),false);
}
console.log('Shared confirmed vehicle/NPC timeline, lower LAN delay and full tilted chassis SAT verified');

{
 const raw=new THREE.Group(),mat=new THREE.MeshStandardMaterial();
 const add=(name,size,p)=>{const m=new THREE.Mesh(new THREE.BoxGeometry(...size),mat);m.name=name;m.position.set(...p);raw.add(m);return m;};
 add('floor',[8,.12,6],[0,.06,0]);add('back',[8,3,.18],[0,1.62,-2.91]);
 add('side',[.18,3,6],[-3.91,1.62,0]);add('side2',[.18,3,6],[3.91,1.62,0]);
 add('frontLeft',[4.0,3,.16],[-2,1.62,2.92]);add('frontRight',[2.9,3,.16],[2.55,1.62,2.92]);
 const door=add('door',[1.1,2.1,.10],[.55,1.17,2.92]);
 const oriented=orientCityModel(raw);oriented.updateWorldMatrix(true,true);
 assert.ok(Math.abs(raw.rotation.y)<1e-8,'off-centre front door rotated the building diagonally');
 const fit=fitOriginalBuilding(oriented,1,[0,0,0],.12);
 const d=nativeDoorLeaves(fit,{axis:'z',side:1});assert.equal(d.length,1);
}
console.log('Off-centre native door retains cardinal building orientation');

import {applyNativeAperture} from './model_fit.js';
{
 const root=new THREE.Group(),original=new THREE.BoxGeometry(4,3,.1);
 const mesh=new THREE.Mesh(original,new THREE.MeshStandardMaterial({side:THREE.DoubleSide}));mesh.name='body_dark';mesh.position.y=1.5;root.add(mesh);
 const result=applyNativeAperture(root,{node:'body_dark',min:[-.5,0,-.12],max:[.5,2,.12]});
 assert.equal(result.length,1);assert.notEqual(mesh.geometry,original);
 assert.ok(mesh.geometry.attributes.uv&&mesh.geometry.attributes.normal);
 root.updateWorldMatrix(true,true);
 const ray=new THREE.Raycaster();
 const hit=(x,y)=>{ray.set(new THREE.Vector3(x,y,1),new THREE.Vector3(0,0,-1));return ray.intersectObject(mesh,false).length>0;};
 assert.equal(hit(0,1),false);assert.equal(hit(-1,1),true);assert.equal(hit(1,1),true);assert.equal(hit(0,2.5),true);
 assert.equal(root.children.length,1);assert.equal(original.attributes.position.count,24);
 result[0].dispose();original.dispose();mesh.material.dispose();
}
console.log('Native source aperture removes only the obstructing portion, preserves UVs, surrounding walls and shared original geometry');

import {attachServiceBeacons,updateServiceBeacons} from './free_traffic.js';
{
 const root=new THREE.Group(),metric=new THREE.Group();metric.add(root);
 const cab=new THREE.Mesh(new THREE.BoxGeometry(2,2,2),new THREE.MeshStandardMaterial({color:0xffffff}));cab.position.set(0,1,-1.2);root.add(cab);
 const rear=new THREE.Mesh(new THREE.BoxGeometry(2,2.65,2.4),cab.material);rear.position.set(0,1.325,1.1);root.add(rear);
 const lamp=new THREE.Mesh(new THREE.BoxGeometry(1.2,.12,.25),new THREE.MeshStandardMaterial({color:0x287eff}));lamp.name='lightbar';lamp.position.set(0,2.06,-1.2);root.add(lamp);
 const lighting=attachServiceBeacons(root,metric,true);assert.equal(lighting.mode,'native');assert.equal(lighting.materials.length,1);assert.equal(metric.children.length,1);
 assert.equal(cab.material.emissive.getHex(),0);assert.notEqual(lamp.material.emissive.getHex(),0);
 const manual={phase:'manual',hp:100,blueLight:false,siren:true};
 // Use the very same source lens on the recovery cab to ensure even a
 // blue imported material is fitted as amber, with no shared state.
 const towRoot=root.clone(),tow=attachServiceBeacons(towRoot,new THREE.Group(),false);
 const [amber]=tow.materials;
 assert.equal(tow.mode,'native');assert.notEqual(amber,lamp.material);
 const assertAmber=m=>{for(const tint of [m.color,m.emissive])assert.ok(tint.r>tint.g*2&&tint.g>tint.b*2&&tint.g>.03);};
 assertAmber(amber);
 updateServiceBeacons(lighting.materials,manual,true,.1);
 assert.equal(lamp.material.emissiveIntensity,.08,'A manual siren alone must not flash');
 updateServiceBeacons(lighting.materials,{...manual,amberLight:true},true,.1);
 assert.equal(lamp.material.emissiveIntensity,.08,'Ambulance ignores amber commands');
 updateServiceBeacons(lighting.materials,{...manual,blueLight:true},true,.1);
 assert.ok(lamp.material.emissiveIntensity>2&&lamp.material.emissive.b>lamp.material.emissive.r);
 for(const [row,time,want] of [
  [{...manual,blueLight:true},.1,.08],
  [{...manual,amberLight:true,blueLight:true},.1,3.5],
  [{...manual,amberLight:true},.35,.08],
  [{...manual,amberLight:true,hp:0},.1,0],
  [{phase:'idle'},.1,.08],[{phase:'loading'},.1,3.5],[{phase:'loading'},.35,.08],
 ]){
  updateServiceBeacons(tow.materials,row,false,time);
  assertAmber(amber);assert.equal(amber.emissiveIntensity,want);
 }
 updateServiceBeacons(lighting.materials,{...manual,blueLight:true,hp:0},true,.1);
 assert.equal(lamp.material.emissiveIntensity,0);
 amber.dispose();
 lamp.removeFromParent();const fallback=attachServiceBeacons(root,metric,true);
 assert.equal(fallback.mode,'roof');assert.ok(Math.abs(fallback.anchors[0][1]-2)<.01);assert.ok(fallback.anchors[0][2]<-.2);
 const towFallback=attachServiceBeacons(root,new THREE.Group(),false);
 assert.equal(towFallback.mode,'roof');assertAmber(towFallback.materials[0]);
 assert.ok(Math.abs(fallback.fixture.position.y-.085/2-2)<.01);
}
console.log('Native warning lights preferred; measured cab roof fixture never floats or duplicates original lights');

import {configureHotelWindowCamera,applyRoomDaylight,hotelWindowCoverage,hotelWindowCovers,hotelWindowTextureTransform,hotelWindowNeedsRender,hotelWindowWorldPoint,HOTEL_WINDOW_DISPLAY,HOTEL_WINDOW_APERTURE_X,HOTEL_WINDOW_PLANE_X,HOTEL_WINDOW_WORLD} from './architecture.js';
import {RoomRenderer} from './renderer.js';
{
 const renderer=Object.create(RoomRenderer.prototype),models={pistol:renderer.buildPistol(),rifle:renderer.buildRifle(),m16:renderer.buildM16(),shotgun:buildCombatProp('shotgun'),launcher:buildCombatProp('launcher')};
 for(const kind of Object.keys(models)){
  const avatar=createCharacter(DEFAULT_CHARACTER,{legacyOnly:true,visibleDistanceBody:true,lowDetail:true});
  animateCharacter(avatar,.03,false,'walk');
  const grips=avatarPropGrips(models[kind],kind);assert.ok(grips&&grips.right.length()>0);
  assert.equal(!!grips.left,kind!=='pistol');
  const left=avatar.userData.arms[0].quaternion.clone(),holder=updateRoomAvatarProp(avatar,models,kind);
  assert.ok(holder?.visible);
  if(kind==='pistol')assert.ok(avatar.userData.arms[0].quaternion.angleTo(left)<1e-6);
  else assert.ok(holder.userData.supportError<.09,kind+' support wrist distance '+holder.userData.supportError);
  const old=holder;resetRoomAvatarPose(avatar);animateCharacter(avatar,.03,true,'walk');assert.equal(updateRoomAvatarProp(avatar,models,kind),old);
  const wounds=Array.from({length:8},(_,i)=>({id:i+1,zone:'torso',point:[0,1.3,-.13],direction:[0,0,1]}));
  syncAvatarWounds(avatar,wounds);assert.equal(avatar.userData.avatarWounds.size,6);
  const patches=avatar.userData.avatarWounds;
  assert.equal(new Set([3,4,5].map(i=>patches.get(i).material)).size,3);
  const mark=avatar.userData.avatarWounds.get(8);assert.ok(mark?.parent&&mark.name.includes('8'));
  syncAvatarWounds(avatar,wounds);assert.equal(avatar.userData.avatarWounds.get(8),mark);
  wounds[7]={...wounds[7],kind:'bruise',weapon:'kick'};syncAvatarWounds(avatar,wounds);
  const bruise=avatar.userData.avatarWounds.get(8);assert.notEqual(bruise.material,mark.material);assert.equal(mark.parent,null);
  syncAvatarWounds(avatar,[]);assert.equal(bruise.parent,null);assert.equal(avatar.userData.avatarWounds.size,0);
  clearRoomAvatarProps(avatar);disposeCharacter(avatar);
 }
 const view=createMeleeView();
 for(const [kind,peak,duration] of [['punch',.14,.38],['kick',.31,.72]]){
  const phase=meleePhase(kind,peak);assert.ok(phase.strike>.99);
  assert.equal(meleePhase(kind,duration),null);
  const avatar=createCharacter(DEFAULT_CHARACTER,{legacyOnly:true,visibleDistanceBody:true,lowDetail:true});
  animateCharacter(avatar,.03,false,'walk');
  const limb=kind==='punch'?avatar.userData.arms[1]:avatar.userData.legs[1],rest=limb.quaternion.clone();
  applyMeleePose(avatar,phase);assert.ok(limb.quaternion.angleTo(rest)>.9);
  resetRoomAvatarPose(avatar);assert.ok(limb.quaternion.angleTo(rest)<1e-6);
  stepMeleeView(view,kind,peak,false);assert.equal(view.group.visible,false);
  stepMeleeView(view,kind,peak,true);assert.equal(view.group.visible,true);
  assert.equal(view.boot.visible,kind==='kick');
  assert.ok((kind==='kick'?view.boot:view.fists[1].fist).position.z<-.6);
  stepMeleeView(view,kind,duration,true);assert.equal(view.group.visible,false);
  disposeCharacter(avatar);
 }
 // Use a real weighted mesh with disabled gameplay raycasts. The stain
 // must follow its clothing bones and release only its own geometry.
 const root=new THREE.Group(),panel=new THREE.PlaneGeometry(.5,.6,8,8);
 panel.rotateY(Math.PI);panel.translate(0,1.25,-.11);
 const n=panel.attributes.position.count;
 panel.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(new Uint16Array(n*4),4));
 panel.setAttribute('skinWeight',new THREE.Float32BufferAttribute(Array.from({length:n*4},(_,i)=>+(i%4===0)),4));
 const garment=new THREE.SkinnedMesh(panel,new THREE.MeshStandardMaterial()),bone=new THREE.Bone();
 root.add(garment);garment.add(bone);garment.bind(new THREE.Skeleton([bone]));
 garment.raycast=()=>{throw Error('disabled raycast used for skin projection');};
 root.userData.realistic={parts:[{label:'Top_shirt',mesh:garment}],roomRig:{Spine1:bone}};
 const contact={id:2,zone:'torso',point:[.02,1.24,-.12],direction:[0,0,1],kind:'shot'};
 syncAvatarWounds(root,[contact],0);
 const patch=root.userData.avatarWounds.get(2);assert.ok(patch.isSkinnedMesh);assert.equal(patch.skeleton,garment.skeleton);
 assert.ok(patch.geometry.attributes.position.count<n);
 const fresh=patch.geometry.attributes.uv.array.slice();
 syncAvatarWounds(root,[contact],.65);
 assert.notDeepEqual(patch.geometry.attributes.uv.array,fresh);assert.equal(root.userData.wicking,null);
 assert.equal(root.userData.avatarWounds.get(2),patch);
 const x=patch.getVertexPosition(0,new THREE.Vector3()).x;
 bone.position.x=.13;root.updateMatrixWorld(true);
 assert.ok(Math.abs(patch.getVertexPosition(0,new THREE.Vector3()).x-x-.13)<1e-5);
 let removed=false;patch.geometry.addEventListener('dispose',()=>removed=true);
 clearAvatarWounds(root);assert.ok(removed);assert.equal(garment.parent,root);
 console.log('Five held props, contact with both hands, melee poses and recovery, bounded impact stains verified');
}

{
 const camera=new THREE.PerspectiveCamera(65,1,.05,160),world=HOTEL_WINDOW_WORLD;
 for(const eye of [[0,1.65,0],[-4.3,1.65,-1],[-3.2,1.1,.7],[2,1.9,-2],[-4.7,.45,-4.5],[-4.7,2.5,4.5]]){
  const needed=hotelWindowCoverage(eye),coverage=hotelWindowCoverage(eye,.45);
  assert.ok(hotelWindowCovers(coverage,needed),'overscan must cover the opening');
  configureHotelWindowCamera(camera,eye,130,coverage);
  const cx=world.x+(coverage.z+1),cy=world.y+coverage.y-1.74;
  assert.ok(new THREE.Vector3(cx,cy,world.z).project(camera).z< -1,'hide the facade');
  assert.ok(new THREE.Vector3(cx,cy,world.z+1).project(camera).z> -1,'preserve nearby scenery');
  for(const a of [-1,1])for(const b of [-1,1]){
   const q=new THREE.Vector3(cx-a*coverage.width/2,cy+b*coverage.height/2,world.z).project(camera);
   assert.ok(Math.abs(q.x-a)<1e-6&&Math.abs(q.y-b)<1e-6,'render plane corners must map to exact target corners');
  }
  for(const ay of [.92,2.56])for(const az of [-2.3,.3]){
   const t=(HOTEL_WINDOW_PLANE_X-eye[0])/(HOTEL_WINDOW_APERTURE_X-eye[0]);
   const y=eye[1]+(ay-eye[1])*t,z=eye[2]+(az-eye[2])*t;
   assert.ok(Math.abs(y-coverage.y)<=coverage.height/2&&Math.abs(z-coverage.z)<=coverage.width/2,'every ray through the outer opening must hit the live display');
   const q=new THREE.Vector3(world.x+(z+1),world.y+y-1.74,world.z).project(camera);
   assert.ok(Math.abs(q.x)<1&&Math.abs(q.y)<1,'no HDRI gap at a steep viewing angle');
  }
 }
 const first=hotelWindowCoverage([-4.7,1.6,-1],.45);
 assert.ok(!hotelWindowCovers(first,hotelWindowCoverage([-4.7,1.6,2])),'moving near the window requires a fresh render target');
 assert.equal(world.x,1);assert.equal(world.z,268);
 const landmark=new THREE.Vector3(16,world.y,310);
 configureHotelWindowCamera(camera,[-3,1.65,-1]);const a=landmark.clone().project(camera).x;
 configureHotelWindowCamera(camera,[-3,1.65,0]);const b=landmark.clone().project(camera).x;
 assert.ok(Math.abs(a-b)>.1,'moving in room must change exterior parallax');
 const r={worldDaylight:1,roomSun:{},roomHemi:{},roomIndoorLight:false,windowDaylight:{fill:{},spill:{}},scene:{}};
 const full=applyRoomDaylight(r,0);assert.equal(full,1);assert.equal(r.roomSun.intensity,2.5);
 r.worldDaylight=.055;applyRoomDaylight(r,0);assert.ok(r.roomSun.intensity<.15);
 applyRoomDaylight(r,1);assert.equal(r.roomSun.intensity,0);
}
console.log('Live hotel window off-axis projection, parallax and synchronized curtain/daylight verified');

// Test the complete correspondence: a fixed world landmark projects to
// exactly the same room-camera pixel through the stationary display as its
// virtual 3D position would. This tests far/near geometry, not just corners.
{
 const display=HOTEL_WINDOW_DISPLAY,windowCam=new THREE.PerspectiveCamera(65,1,.05,160),roomCam=new THREE.PerspectiveCamera(65,16/9,.05,350);
 for(const x of [-4.65,-4.3,-3,0,4.65])for(const y of [.25,1.1,1.65,3.8])for(const z of [-14.5,-4.65,-1,0,4.65]){
  const eye=[x,y,z],e=new THREE.Vector3(...eye),coverage=hotelWindowCoverage(eye,.10),uv=hotelWindowTextureTransform(coverage);
  assert.ok(hotelWindowCovers(display,coverage),'fixed backing covers legal eye and corridor');
  configureHotelWindowCamera(windowCam,eye,130,coverage);
  for(const [ay,az] of [[.92,-2.3],[1.74,-1],[2.56,.3]]){
   const opening=new THREE.Vector3(HOTEL_WINDOW_APERTURE_X,ay,az);
   const direction=opening.clone().sub(e);
   for(const depth of [6,25,100]){
    const landmark=e.clone().addScaledVector(direction,(eye[0]-HOTEL_WINDOW_PLANE_X+depth)/(eye[0]-HOTEL_WINDOW_APERTURE_X));
    const q=hotelWindowWorldPoint(landmark.toArray()).project(windowCam);
    const hit=e.clone().addScaledVector(direction,(HOTEL_WINDOW_PLANE_X-x)/direction.x);
    const u=.5+(display.z-hit.z)/display.width,v=.5+(hit.y-display.y)/display.height;
    assert.ok(Math.abs((u*uv.repeat[0]+uv.offset[0])*2-1-q.x)<1e-7,'fixed landmark horizontal texture projection');
    assert.ok(Math.abs((v*uv.repeat[1]+uv.offset[1])*2-1-q.y)<1e-7,'fixed landmark vertical texture projection');
    for(const delta of [-.35,0,.35]){
     roomCam.position.copy(e);roomCam.lookAt(HOTEL_WINDOW_APERTURE_X,1.74+delta,-1+delta);roomCam.updateMatrixWorld(true);
     const projected=landmark.clone().project(roomCam),throughWindow=hit.clone().project(roomCam);
     assert.ok(Math.abs(projected.x-throughWindow.x)<1e-7&&Math.abs(projected.y-throughWindow.y)<1e-7,'fixed 3D landmark must match room ray through window');
    }
   }
  }
 }
 assert.ok(hotelWindowNeedsRender([-3,1.65,-1],[-3,1.65,-.99],16,0,125),'translation requires same-frame projection');
 assert.ok(hotelWindowNeedsRender([-3,1.65,-1],[-3,1.64,-1],16,0,200),'crouch requires same-frame projection on mobile');
 assert.ok(!hotelWindowNeedsRender([-3,1.65,-1],[-3,1.65,-1],16,0,125),'look rotation at fixed eye can reuse exact off-axis image');
 assert.ok(hotelWindowNeedsRender([-3,1.65,-1],[-3,1.65,-1],125,0,125),'idle image still refreshes dynamic world');
}
{
 // Invoke the actual renderer methods with a GPU-free renderer spy.
 const room=new THREE.Scene(),outside=new THREE.Scene(),camera=new THREE.PerspectiveCamera(65,1,.05,350),sky=new THREE.Group();
 outside.add(sky);let target=null,renders=0,prepares=0;
 const r={scene:room,camera,xrMode:{active:false},curtainProgress:0,
  renderer:{shadowMap:{enabled:true},getRenderTarget:()=>target,setRenderTarget:v=>{target=v;},clear:()=>{},
   render:(scene,cam)=>{assert.equal(scene,outside);assert.equal(target,r.windowTarget);assert.ok(cam.isPerspectiveCamera);renders++;}}};
 RoomRenderer.prototype.setWindowWorld.call(r,{scene:outside,terrain:{},sky},()=>prepares++);
 const mesh=r.worldWindow,position=mesh.position.clone(),scale=mesh.scale.clone();
 const draw=(eye,now,look=-1)=>{camera.position.set(...eye);camera.lookAt(-5.12,1.74,look);RoomRenderer.prototype.drawWindowWorld.call(r,eye,false,now);};
 draw([-3,1.65,-1],1000);assert.equal(renders,1);assert.equal(prepares,1);
 for(let i=1;i<=5;i++)draw([-3,1.65,-1+i*.025],1000+i*16);
 assert.equal(renders,6,'no stale texture on any moving frame');assert.equal(prepares,1,'camera refresh must not multiply world simulation');
 const same=[-3,1.65,-.875];draw(same,1096,-1.2);assert.equal(renders,6,'look-only rotation at fixed eye');
 draw(same,1130,-1.2);assert.equal(renders,7);assert.equal(prepares,2);
 assert.ok(mesh.position.equals(position)&&mesh.scale.equals(scale),'display must remain stationary');
 assert.equal(r.windowStats.frames,7);assert.equal(r.windowStats.status,'live');
 assert.deepEqual(r.windowStats.eye,same);
 assert.equal(r.windowStats.error,'');
 RoomRenderer.prototype.setWindowWorld.call(r,null);
 assert.equal(r.windowStats.frames,0);assert.equal(mesh.visible,false);assert.equal(r.windowWorld,null);
 assert.equal(target,null);assert.equal(r.renderer.shadowMap.enabled,true);
 r.windowTarget.dispose();mesh.geometry.dispose();mesh.material.dispose();
}
console.log('Fixed window geometry, exact landmark reprojection and movement-frame refresh verified');

// A corrected NPC must not interpolate back into an occupied car.
{
 const motion=new VillageNpcMotion();
 const packet={motionTime:10,serverTime:10,position:[0,0,0],yaw:0,velocity:[1,0,0],moving:true,motionReset:0};
 motion.push(packet,10000);
 motion.push({...packet,position:[4,0,0],moving:false,velocity:[0,0,0],motionReset:1},10001);
 assert.deepEqual(motion.frame(10001,0).position,[4,0,0]);
 motion.push(packet,10002);
 assert.deepEqual(motion.frame(10002,0).position,[4,0,0]);
}
console.log('Pedestrian collision correction resets interpolation without stale samples');

import {fitShirtLining,selectVillageNpcOverride} from './realistic_character.js';
import {ROCKETBOX_CATALOG} from './rocketbox_look.js';
{
 const asset=ROCKETBOX_CATALOG.models.find(a=>a.file==='emma_casual.glb');
 const p=new THREE.Float32BufferAttribute(new Float32Array(1154*3),3);
 const uv=new THREE.Float32BufferAttribute(new Float32Array(1154*2),2);
 const n=new THREE.Float32BufferAttribute(new Float32Array(1154*3),3);
 for(let i=0;i<1154;i++){
  p.setXYZ(i,.1,.98,-.12);n.setXYZ(i,0,.6,-.8);uv.setXY(i,.48,i<29?.055:i<98?.54:.17);
 }
 const mesh={geometry:{attributes:{position:p,normal:n,uv}}},parts=[{label:'Top_shirt',mesh}];
 fitShirtLining({...asset,customNpc:true},parts);fitShirtLining(asset,[{label:'Body',mesh}]);
 assert.equal(p.version,0);
 fitShirtLining(asset,parts);fitShirtLining(asset,parts);
 assert.equal(p.version,1);assert.equal(n.version,1);
 assert.ok(p.getX(0)<p.getX(98)&&p.getX(97)<p.getX(0));assert.equal(p.getX(98),Math.fround(.1));
 assert.ok(Math.abs(new THREE.Vector3().fromBufferAttribute(n,0).length()-1)<1e-6);
 console.log('White shirt lining fitted once, outside cloth, other models and custom skins preserved');
}
{
 const entry={model:9,file:'npc-09-abcdef123456.glb',scope:'village-event'};
 const bank=new Map([[9,entry]]);
 assert.equal(selectVillageNpcOverride(bank,9,false),null);
 assert.equal(selectVillageNpcOverride(bank,9,true),entry);
 assert.equal(selectVillageNpcOverride(bank,3,true),null);
 assert.equal(selectVillageNpcOverride(new Map([[9,{model:9}]]),9,false).model,9);
}
console.log('Scoped local special NPC overrides do not replace regular characters');

import {nativeDoorName} from './model_fit.js';
{
 for(const name of ['Door','FrontDoor','Entrance_Door_01','House_A_Front_Door_Leaf.001','Automatic_Door_Left','DoorPanel','Glass_Door_R'])assert.ok(nativeDoorName(name),name);
 for(const name of ['Door_Frame','FrontDoorHandle','Door_Hinge','Interior_Door_01','Garage_Door','Exterior_Wall','Window_Door_Trim'])assert.ok(!nativeDoorName(name),name);
}
console.log('Modular exterior door leaf naming remains conservative');

import {prepareModernVillageKit,modernVillageSource} from './model_fit.js';
{
 const root=new THREE.Group(),make=(name,pos,size)=>{const mesh=new THREE.Mesh(new THREE.BoxGeometry(...size),new THREE.MeshBasicMaterial());mesh.name=name;mesh.position.set(...pos);root.add(mesh);return mesh;};
 make('S1_FloorBlock_1',[0,.525,0],[6,.05,8]);
 make('HouseShell_Front',[0,1.5,4.14],[6,2.4,.06]);
 const leaf=make('HouseEntry_Door',[-2,1.5,4.2],[1,2.2,.08]),handle=make('HouseEntry_Handle',[-2.35,1.3,4.27],[.03,.4,.03]);
 const pane=make('HouseEntry_SlitPane',[-1.8,1.5,4.25],[.10,1.6,.01]);
 const record={asset_id:'house-suburban-a-kit',source:'https://3d.freegameui.net/en/models/house-suburban-a-kit'};
 assert.equal(modernVillageSource({...record,source:'https://example.org'}),null);
 root.updateWorldMatrix(true,true);const before=handle.getWorldPosition(new THREE.Vector3());
 prepareModernVillageKit(root,record);
 const front=root.getObjectByName('FrontDoor');assert.ok(front&&leaf.parent===front&&handle.parent===front&&pane.parent===front);
 assert.ok(handle.getWorldPosition(new THREE.Vector3()).distanceTo(before)<1e-8);
 assert.equal(root.userData.modernApertures[0].node,'HouseShell_Front');
 const aligned=orientCityModel(root),measured=measureBuildingEnvelope(aligned);
 assert.ok(Math.abs(measured.floor-.55)<1e-5);
 assert.equal(nativeDoorLeaves(aligned).length,1);
}
console.log('Source-scoped modular door parts, aperture and walking floor are prepared consistently');

import {nativeWalkColliders,nativeInteriorColliders} from './village_damage.js';
assert.deepEqual(nativeInteriorColliders({id:'legacy',bounds:[[0,0,0],[10,4,10]]}),[]);
assert.throws(()=>nativeInteriorColliders({id:'invalid',fit:{nativeObstacles:[{node:'wall',bounds:[[0,0,0],[1,1,1]]}]}}),/orientation/);
import {nativeInteriorProfile} from './model_fit.js';
{
 // Exercise extraction from combined tread mesh and an upper slab with a
 // hole, not just manually supplied step heights.
 const root=new THREE.Group(),mat=new THREE.MeshBasicMaterial();
 const add=(name,size,p)=>{const mesh=new THREE.Mesh(new THREE.BoxGeometry(...size),mat);mesh.name=name;mesh.position.set(...p);root.add(mesh);};
 for(let i=0;i<14;i++)add('S1_StairTread_'+i,[.8,.04,.2],[0,.12+(i+1)*.18-.02,i*.20-.10]);
 add('S2_FloorSlab_1',[1.8,.32,1.20],[0,2.66,3.2]);
 add('S2_FloorSlab_2',[1.35,.32,2.90],[1.325,2.66,1.15]);
 const profile=nativeInteriorProfile(root,'house-suburban-a-kit',.12);
 assert.equal(profile.steps.length,14);
 assert.ok(Math.abs(profile.upper-2.82)<1e-5);
 for(const side of [-1,1]){
  const row={id:'stairs-'+side,bounds:[[-5,0,-5],[10,6,10]],door:{side},fit:{nativeWalk:profile}};
  const colliders=nativeWalkColliders(row),[stairs,slab]=colliders;
  assert.equal(stairs.pieces.length,14);
  let y=.12;
  const rows=[{bounds:[[-5,0,-5],[10,.12,10]],hp:100},...colliders];
  for(const [a,b,expected] of [[-.45,3.15,profile.upper],[3.15,-.45,profile.base]]){
   for(let i=0;i<=150;i++){
    const z=a+(b-a)*i/150,x=side*z,top=freeGround(rows,x,y+.30,0);
    assert.ok(Math.abs(top-y)<=.301,'bounded stair transition '+JSON.stringify({side,z,y,top}));
    assert.ok(!freeBlocked(rows,x,top,0),JSON.stringify({side,z,top}));
    y=top;
   }
   assert.ok(Math.abs(y-expected)<.001,'reach landing');
  }
  assert.ok(freeBlocked(rows,side*1,.12,0),'middle of flight obstructs ground-floor walking');
  assert.equal(freeGround(rows,side*3.1,.12,0),.12,'upper slab never pulls a ground-floor player upward');
  assert.ok(freeBlocked(rows,side*3.1,1.2,0),'solid upper floor stops a jump from below');
 }
}
console.log('Native stair extraction, both street rotations, ascent, descent and separate floor levels verified');

import {makeVehicleContactShadow,updateVehicleContactShadow} from './free_traffic.js';
{
 const scene=new THREE.Scene(),traffic=new TrafficView(scene,{streaming:true});
 const row={id:'shadow-car',kind:'sedan',color:'#223344',position:[0,.085,0],yaw:0,speed:8,hp:100,npc:false,driverSlot:0,spawnSeq:0};
 traffic.sync([row],[],100,1000);
 traffic.sync([{...row,position:[0,.085,-2]}],[],100.25,1250);
 traffic.step(.016,{x:0,y:0,z:0},row.id,false,0,1270);
 const actor=traffic.cars.get(row.id),shadow=actor.contactShadow;
 assert.ok(shadow?.mesh.visible);
 for(let t=1286;t<1460;t+=16){
  traffic.step(.016,{x:0,y:0,z:0},row.id,false,0,t);
  assert.equal(shadow.mesh.position.x,actor.root.position.x);
  assert.equal(shadow.mesh.position.z,actor.root.position.z);
  assert.equal(shadow.mesh.rotation.y,actor.root.rotation.y);
  actor.model.root.traverse(o=>{if(o.isMesh)assert.equal(o.castShadow,false);});
 }
 traffic.clear();assert.equal(shadow.mesh.parent,null);
}
console.log('Vehicle shadow follows interpolated chassis every frame without stale sun-map casting');
{
 const shadow=makeVehicleContactShadow(),root=new THREE.Group(),doc={half:2,step:2,heights:Array(9).fill(0),lakes:[]};
 root.position.set(0,.085,0);updateVehicleContactShadow(shadow,root,doc,0,0);
 const attr=shadow.mesh.geometry.attributes.position,first=attr.version,projection=shadow.sample;
 for(let i=0;i<600;i++)updateVehicleContactShadow(shadow,root,doc,0,0);
 assert.equal(attr.version,first);assert.equal(shadow.sample,projection);
 root.position.y=.2;updateVehicleContactShadow(shadow,root,doc,1,0);
 assert.equal(attr.version,first);assert.ok(shadow.mesh.material.opacity<.25);
 root.position.x=.25;updateVehicleContactShadow(shadow,root,doc,0,0);
 assert.equal(shadow.mesh.position.x,.25);assert.equal(attr.version,first,'flat moving road needs no vertex re-upload');
 doc.heights.fill(70);root.position.y=.785;updateVehicleContactShadow(shadow,root,doc,0,1);
 assert.ok(attr.version>first);assert.ok(Math.abs(attr.getY(0)-.81)<1e-6);
 doc.heights[4]=120;updateVehicleContactShadow(shadow,root,doc,0,2);
 const before=attr.array.slice();root.rotation.y=.6;updateVehicleContactShadow(shadow,root,doc,0,2);
 assert.equal(shadow.mesh.rotation.y,.6);assert.ok(before.some((v,i)=>v!==attr.array[i]));
 shadow.mesh.geometry.dispose();shadow.mesh.material.dispose();shadow.texture.dispose();
}
console.log('Exact contact-shadow projection reuse, GPU upload avoidance and terrain-edit invalidation verified');

{
 const scene=new THREE.Scene(),traffic=new TrafficView(scene);
 const r={id:'water-car',kind:'sedan',color:'#223344',position:[0,.12,0],yaw:0,speed:0,rpm:0,hp:0,npc:false,condition:'sinking',waterLevel:.72,sinkAge:.4,spawnSeq:0};
 traffic.sync([r],[],100,1000);traffic.step(.016,{x:0,y:0,z:0},null,false,0,1100);
 const actor=traffic.cars.get(r.id);assert.ok(actor.waterRipple?.visible);
 assert.equal(nearestVehicle([r],{x:0,y:0,z:0}),null);
 assert.equal(vehicleVisualState(r).fire,0);
 traffic.sync([{...r,position:[0,-2.1,0],condition:'submerged',sinkAge:4.5}],[],105,6000);
 traffic.step(.016,{x:0,y:0,z:0},null,false,0,6100);
 assert.ok(!actor.waterRipple.visible);
 assert.equal(nearestVehicle([{...r,condition:'submerged'}],{x:0,y:0,z:0}),null);
 traffic.clear();assert.equal(actor.waterRipple.parent,null);
}
console.log('Sinking vehicle presentation, water ripple, no fire and no interaction with flooded wreck verified');

// Browser original-only paths must also work in offline geometry tests. Old
// procedural shapes above are fixtures only; none are allocated in the game.
{
 const countMeshes=root=>{let n=0;root.traverse(o=>{if(o.isMesh)n++;});return n;};
 const scene=new THREE.Scene(),traffic=new TrafficView(scene,{streaming:true,originalOnly:true});
 const row={id:'original-only-car',kind:'sedan',assetModel:'grand-tourer',color:'#223344',position:[0,0,0],yaw:0,speed:2,hp:100,npc:false};
 traffic.sync([row],[],100,1000);
 const actor=traffic.cars.get(row.id);
 assert.equal(countMeshes(actor.root),0);assert.equal(actor.lights,null);
 const pose=traffic.step(.016,{x:0,y:0,z:0},row.id,false,0,1016);
 assert.equal(pose.id,row.id);assert.equal(actor.contactShadow,null);
 traffic.clear();assert.equal(scene.children.length,0);
 const signals=new TrafficSignalView(scene,{originalOnly:true});
 signals.sync([{id:'original-only',arms:[{id:'a',position:[0,0,0],yaw:0,state:'green'}]}]);
 const signal=signals.items.get('original-only:a');
 assert.equal(signal.fallback,null);assert.equal(countMeshes(signal.root),0);
 signals.clear();
 const service=new VehicleServiceView(scene,false,{originalOnly:true});
 service.sync({id:'s',origin:[0,0,0],parts:[{id:'fuel:canopy',bounds:[[0,0,0],[2,2,2]],color:'#ffffff',solid:true,hp:100}]},{id:'tow-service',position:[0,0,0],yaw:0,speed:0,phase:'idle'},100,1000);
 assert.equal(service.partMeshes.size,0);
 assert.deepEqual(service.truck.children,[service.ramp]);
 service.clear();
 const avatar=createCharacter(DEFAULT_CHARACTER,{originalOnly:true,legacyOnly:true,villageNpc:true});
 assert.equal(countMeshes(avatar),0);assert.equal(avatar.userData.body.visible,false);
 assert.equal(applyVillageStaffUniform(avatar,'market'),null);disposeCharacter(avatar);
 const village=new VillageView(scene,{originalOnly:true});
 village.set([{id:'original-only-house',kind:'house',variant:0,bounds:[[-10,0,-10],[8,5,8]],damage:{},fit:{nativeOnly:true}}],[]);
 const house=village.buildings.get('original-only-house');
 assert.equal(house.fallback,null);assert.equal(countMeshes(village.buildingRoot),0);
 assert.equal(house.mask.cuts.isMesh,undefined);village.set([],[]);
 const plants=new VegetationView(new THREE.Group(),{originalOnly:true});
 plants.doc={};plants.sites=[{kind:'grass',x:0,y:0,z:0,yaw:0,scale:1}];
 plants.update(1000,{x:0,z:0},{rain:0,storm:0});assert.equal(plants.batches.length,0);
 assert.throws(()=>plants.getFallback('grass',true),/original-only/);
 const geometry=new THREE.BoxGeometry(1,1,1),material=new THREE.MeshBasicMaterial();
 plants.models.set('grass',{parts:[{geometry,material}],triangles:12});plants.invalidate();
 plants.update(1001,{x:0,z:0},{rain:0,storm:0});
 assert.equal(plants.batches.length,1);assert.equal(plants.batches[0].geometry,geometry);
 plants.clear();geometry.dispose();material.dispose();
}
console.log('Original-only world: no duplicate placeholder cars, signals, service shells, avatars, buildings or plants');

// A continuous steep hill tilts the real chassis instead of being mistaken
// for a step; a flat road retains the original zero terrain attitude.
import {vehicleTerrainAttitude,vehicleCameraPose,vehicleOrbitPose} from './free_traffic.js';
{
 const terrain={half:150,step:2,heights:[]};
 for(let j=0;j<151;j++)for(let i=0;i<151;i++)terrain.heights.push(Math.round((100-(-150+j*2)*.65)*100));
 const uphill=vehicleTerrainAttitude(terrain,0,0,0),downhill=vehicleTerrainAttitude(terrain,0,0,Math.PI);
 assert.ok(Math.abs(uphill.pitch-Math.atan(.65))<.001);assert.ok(Math.abs(uphill.roll)<.001);
 assert.ok(Math.abs(downhill.pitch+Math.atan(.65))<.001);
 assert.deepEqual(vehicleTerrainAttitude(null,0,0,0),{pitch:0,roll:0});
}
console.log('Vehicle terrain attitude follows smooth hills in both directions');

// First-person view remains at the measured driver anchor, including
// pitch and roll. Compare world coordinates with the actual Three chassis.
{
 const close=(a,b)=>assert.ok(new THREE.Vector3(...a).distanceTo(new THREE.Vector3(...b))<1e-8,JSON.stringify({a,b}));
 for(const [yaw,pitch,roll] of [[0,0,0],[1.2,0,0],[.7,Math.atan(.65),.15],[-1.9,-.35,-.2]]){
  const pose={x:12,y:5,z:-8,yaw,pitch,roll,eye:[-.41,1.1,.23]},chassis=new THREE.Group();
  chassis.position.set(pose.x,pose.y,pose.z);chassis.rotation.set(pitch,yaw,roll,'YXZ');chassis.updateMatrixWorld(true);
  const camera=vehicleCameraPose(pose);
  close(camera.eye,chassis.localToWorld(new THREE.Vector3(...pose.eye)).toArray());
  close(camera.target,chassis.localToWorld(new THREE.Vector3(pose.eye[0],pose.eye[1]-.22,pose.eye[2]-10)).toArray());
  if(!pitch&&!roll)close(camera.eye,[pose.x+Math.cos(yaw)*pose.eye[0]+Math.sin(yaw)*pose.eye[2],pose.y+pose.eye[1],pose.z-Math.sin(yaw)*pose.eye[0]+Math.cos(yaw)*pose.eye[2]]);
 }
 const up=vehicleCameraPose({x:0,y:0,z:0,yaw:0,pitch:.5,roll:0});
 assert.ok(up.target[1]>up.eye[1]+4,'Cockpit looks up the slope');
}
console.log('Real cockpit anchor and slope camera transforms verified');
{
 const pose={x:12,y:2,z:-3,yaw:0,pitch:0,roll:0,eye:[-.43,1.23,0]};
 const front=vehicleCameraPose(pose),side=vehicleCameraPose(pose,Math.PI/2,0),rear=vehicleCameraPose(pose,Math.PI,0);
 assert.deepEqual(front.eye,side.eye);assert.deepEqual(front.eye,rear.eye);
 assert.ok(side.target[0]<side.eye[0]-9);assert.ok(rear.target[2]>rear.eye[2]+9);
 assert.ok(vehicleCameraPose(pose,0,.7).target[1]<front.target[1]-4);
 const behind=vehicleOrbitPose(pose,0),ahead=vehicleOrbitPose(pose,Math.PI),right=vehicleOrbitPose(pose,Math.PI/2);
 assert.deepEqual(behind.target,ahead.target);assert.ok(behind.eye[2]>pose.z+5&&ahead.eye[2]<pose.z-5&&right.eye[0]>pose.x+5);
 assert.ok(vehicleOrbitPose(pose,0,.6).eye[1]>behind.eye[1]);
 assert.ok([behind,ahead,right].every(p=>p.eye.every(Number.isFinite)));
}
console.log('Independent cockpit look and full third-person vehicle orbit verified');

// Original geometry collision generation preserves actual gaps between
// columns and does not manufacture an invisible building-wide blocker.
import {constructionFrameColliders,constructionCabinWalkProfile} from './model_fit.js';
{
 const g=new THREE.Group(),mat=new THREE.MeshBasicMaterial();
 for(const x of [-2,2]){const column=new THREE.Mesh(new THREE.BoxGeometry(.4,3,.4),mat);column.position.set(x,1.5,0);g.add(column);}
 const roof=new THREE.Mesh(new THREE.BoxGeometry(4.4,.15,1),mat);roof.position.y=3;g.add(roof);
 const tiles=constructionFrameColliders(g),obstacles=tiles.map(t=>({...t,hp:100}));
 assert.equal(freeBlocked(obstacles,0,0,0),false,'Open bay must remain accessible');
 assert.equal(freeBlocked(obstacles,-2,0,0),true,'Real concrete column must remain solid');
 assert.equal(freeBlocked(obstacles,0,2.1,0),true,'Real overhead slab must remain solid');
 assert.ok(tiles.length>0&&tiles.every(t=>t.pieces.length));
}
console.log('Mesh-derived concrete frame collision keeps original ground-floor openings clear');

// The same authored crawler stays resident at all distances, and both
// pedestrian collision and proximity prompt use its real metric envelope.
{
 const r={id:'construction-excavator',kind:'excavator',assetModel:'construction-excavator',position:[0,.085,0],yaw:0,width:3.25,height:5.04,length:9.02,driverSlot:null,hp:100};
 assert.equal(vehicleBlocked([r],0,0,-4),true);
 assert.equal(vehicleBlocked([r],3,0,0),false);
 assert.equal(nearestVehicle([r],{x:2.2,y:0,z:0}),r);
 assert.equal(nearestVehicle([r],{x:0,y:0,z:-5.5}),r);
 assert.equal(nearestVehicle([r],{x:10,y:0,z:0}),null);
 assert.ok(importedVehicleSatisfied({row:r,model:{excavator:true}},0));
 assert.ok(importedVehicleSatisfied({row:r,model:{excavator:true}},2));
 const actor={row:r,model:{excavator:true},lod:1};
 assert.equal(residentVehicleLod(actor,1,true),1);
}
console.log('Excavator uses its own original LOD, metric collision and interaction bounds');

// The construction tile uses centre-foot support and permits a shallow
// riser ahead of the feet, while a taller wall or slab still collides.
{
 const pieces=Array.from({length:8},(_,i)=>({bounds:[[-.65,0,-.3*i-.3],[1.3,(i+1)*.25,.3]]}));
 const obstacles=[{id:'frame-stair',hp:100,constructionTile:true,bounds:[[-.65,0,-2.4],[1.3,2,2.4]],pieces}];
 let height=0;
 for(let i=0;i<8;i++){
  const z=-i*.3-.15,next=freeGround(obstacles,0,height+.30,z);
  assert.ok(next>height&&next-height<=.301);assert.equal(freeBlocked(obstacles,0,next,z),false);height=next;
 }
 assert.equal(height,2);
 for(let i=7;i>=0;i--){
  const z=-i*.3-.15,next=freeGround(obstacles,0,height+.30,z);
  assert.ok(Math.abs(next-height)<=.301);assert.equal(freeBlocked(obstacles,0,next,z),false);height=next;
 }
 obstacles[0].pieces.push({bounds:[[.45,0,-2.4],[.2,3,2.4]]});
 obstacles[0].bounds[1][1]=3;
 assert.equal(freeBlocked(obstacles,.43,.25,-.15),true);
 assert.equal(freeBlocked(obstacles,0,.25,-.15),false);
}
console.log('Construction tread support, descent and structural wall collisions verified');
{
 const pieces=Array.from({length:10},(_,i)=>({bounds:[[-.45,.20*(i+1)-.05,-.16*(i+1)],[.9,.05,.16]],cabinTread:true}));
 const part={id:'cabin-stair',hp:100,bounds:[[-.45,0,-1.6],[.9,2,1.6]],constructionTile:true,pieces};
 let height=0;
 for(let i=0;i<10;i++){
  const z=-.16*i-.08,next=freeGround([part],0,height+.30,z);
  assert.ok(next>height&&next-height<=.301);
  assert.equal(freeBlocked([part],0,next,z),false);height=next;
 }
 assert.equal(height,2);
 pieces.push({bounds:[[.24,0,-.5],[.12,2,.5]]});
 assert.equal(freeBlocked([part],0,.2,-.08),true);
 pieces.pop();
 assert.equal(freeBlocked([part],0,0,-.56),true);
}
console.log('Compact original-style steel treads permit toe overhang but not wall passage');
{
 // Reproduce the measured source mesh: 4 cm steel noses, 25 cm pitch,
 // 19.8 cm rise. The unmeasured gap is the original regression.
 const root=new THREE.Group(),source=new THREE.Group(),mat=new THREE.MeshBasicMaterial();
 const geometry=new THREE.BufferGeometry(),positions=[];
 const face=(x0,x1,y,z0,z1)=>positions.push(x0,y,z0,x1,y,z0,x1,y,z1,x0,y,z0,x1,y,z1,x0,y,z1);
 const first=-4.228,top=2.97,depth=.941;
 for(let i=0;i<14;i++){
  const x=first+i*.25,y=(i+1)*.198;
  face(x,x+.04,y-.03,.907,.907+depth);face(x,x+.04,y,.907,.907+depth);
 }
 face(-.728,1.372,top,.748,1.878);
 geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
 const mesh=new THREE.Mesh(geometry,mat);mesh.name='cabins_9';source.add(mesh);root.add(source);
 const group=constructionCabinWalkProfile(root,{bounds:[[[0,top,.725],[.946,2.02,.098]]]});
 assert.equal(group.pieces.length,15);
 const obstacles=[{...group,id:'measured-cabin-steps',hp:100,constructionTile:true,cabinTile:true}];
 let height=0;
 for(let i=0;i<14;i++)for(let d=0;d<5;d++){
  const x=first+i*.25+.025+d*.05,next=freeGround(obstacles,x,height+.30,1.37);
  assert.ok(Math.abs(next-(i+1)*.198)<.001,'Missing measured tread support between original steel noses');
  assert.equal(freeBlocked(obstacles,x,next,1.37),false);height=next;
 }
 const next=freeGround(obstacles,-.70,height+.30,1.37);
 assert.ok(Math.abs(next-top)<.001);
 assert.equal(freeBlocked(obstacles,-.70,next,1.37),false);
 geometry.dispose();mat.dispose();
}
console.log('Measured thin cabin stair noses now provide continuous per-tread foot contact');


import {BrakeTrails,tireRollingSpeed,tireContactPoints} from './free_traffic.js';
{
 const scene=new THREE.Scene(),marks=new BrakeTrails(scene,4),root=new THREE.Group(),row={id:'brake-test',kind:'sedan',spawnSeq:0,brake:false};
 marks.step(row,root,null,8);root.position.z=-.5;marks.step(row,root,null,8);assert.equal(marks.count,0);
 // Brake lamps, ordinary steering and even a legacy generic slip number
 // are not contact-patch evidence. Only individual server wheel state is.
 row.brake=true;row.slip=.9;row.steer=1;root.position.z=-1;marks.step(row,root,null,6);assert.equal(marks.count,0);
 row.skidRoad=true;row.wheelSkid=[0,0,.4,.8];
 root.position.z=-1.5;marks.step(row,root,null,5);assert.equal(marks.count,0);
 root.position.z=-2;marks.step(row,root,null,4);assert.equal(marks.count,2);
 assert.ok(Math.abs(marks.colors[3]-.4)<1e-6&&Math.abs(marks.colors[27]-.8)<1e-6);
 row.wheelContact=[true,true,false,true];root.position.z=-2.5;marks.step(row,root,null,3);assert.equal(marks.count,3);
 row.wheelContact=[true,true,true,true];root.position.z=-3;marks.step(row,root,null,2.5);assert.equal(marks.count,4);
 assert.equal(marks.geometry.drawRange.count,24);assert.equal(scene.children.length,1);
 const cursor=marks.cursor;row.spawnSeq=1;root.position.z=20;marks.step(row,root,null,5);assert.equal(marks.cursor,cursor);
 row.airborne=true;root.position.z=21;marks.step(row,root,null,5);assert.equal(marks.cursor,cursor);
 row.airborne=false;row.skidRoad=false;root.position.z=22;marks.step(row,root,null,5);assert.equal(marks.cursor,cursor);
 marks.dispose();assert.equal(scene.children.length,0);
}
console.log('Wheel-specific braking trails, normal steering, variable opacity, airborne contact and respawn discontinuity verified');
{
 const scene=new THREE.Scene(),marks=new BrakeTrails(scene,32),root=new THREE.Group();
 const terrain={half:5,step:5,heights:Array(9).fill(0),lakes:[]};
 const row={id:'mixed',kind:'sedan',spawnSeq:0,bodyPhysics:true,wheelContact:[true,true,true,true],
  wheelSurface:['asphalt','grass','asphalt','dirt'],wheelSkid:[0,0,.85,.85],wheelSpin:[0,0,.85,.85],wheelRoll:[0,0,9,10]};
 marks.step(row,root,terrain,0,.05);
 assert.equal(marks.count,2,'stationary burnout stamps only the driven wheels');
 assert.ok(Math.abs(marks.positions[1]-.106)<1e-6,'rubber mark lies above .085 m road mesh');
 assert.ok(Math.abs(marks.positions[19]-.080)<1e-6,'dirt mark lies above trail');
 assert.ok(marks.colors[24]>marks.colors[0],'earth has a different material color');
 for(let i=0;i<80;i++){marks.step(row,root,terrain,0,.025);marks.advance(.025);}
 assert.equal(marks.count,2,'no repeated stationary geometry');
 assert.ok(marks.particles?.count>0);assert.ok(marks.particlePool.length<=256);
 assert.equal(tireRollingSpeed(row,2,0),9);assert.equal(tireRollingSpeed(row,0,8),0);
 assert.equal(tireRollingSpeed({},0,8),8);
 // Each of the four rendered wheels uses the actual tilted contact plane.
 root.rotation.set(.4,0,0,'YXZ');
 assert.ok(Math.abs(tireContactPoints(row,root)[0][1])<1.632);
 root.rotation.set(0,0,0);root.position.z=-.5;marks.forget(row.id);
 marks.step({...row,wheelSpin:[0,0,0,0],wheelSkid:[0,0,0,0]},root,terrain,5,.05);
 root.position.z=-1;
 marks.step({...row,wheelSpin:[0,0,0,0],wheelSkid:[0,0,0,0]},root,terrain,5,.05);
 assert.equal(marks.count,4,'ordinary rolling creates only grass/dirt tracks, not asphalt');
 const count=marks.count;
 marks.step({...row,airborne:true},root,terrain,6,.05);assert.equal(marks.count,count);
 for(let i=0;i<100;i++)marks.advance(.05);
 assert.equal(marks.particles.count,0);
 marks.dispose();assert.equal(scene.children.length,0);
}
console.log('Surface-specific tread, correct pavement height, stationary burnout, wheel speed and bounded smoke/dust verified');
{
 const scene=new THREE.Scene(),marks=new BrakeTrails(scene,32),root=new THREE.Group();
 const terrain={half:5,step:5,heights:Array(9).fill(0),lakes:[]};
 const row={id:'rim',kind:'sedan',spawnSeq:0,wheelContact:[true,true,true,true],wheelSurface:['asphalt','asphalt','asphalt','asphalt'],
  wheelBurst:[true,false,false,false],wheelSkid:[0,0,0,0],wheelSpin:[0,0,0,0]};
 for(let i=0;i<20;i++){marks.step(row,root,terrain,8,.05);marks.advance(.05);}
 assert.ok(marks.particlePool.some(p=>p.spark&&p.age<p.life),'moving bare rim produces pooled sparks');
 assert.equal(marks.count,0,'no rubber track from a burst rim');
 marks.forget(row.id);for(let i=0;i<20;i++)marks.advance(.05);
 assert.equal(marks.particles.count,0);
 marks.dispose();assert.equal(scene.children.length,0);
}
console.log('Burst rim sparks use bounded pooled particles without leaving rubber marks');
{
 const scene=new THREE.Scene(),marks=new BrakeTrails(scene,32),root=new THREE.Group();
 marks.burst({kind:'sedan',speed:0},root,null,[1,3]);
 assert.equal(marks.particlePool.filter(p=>p.rubber&&p.age<p.life).length,16);
 for(let i=0;i<20;i++)marks.advance(.05);
 assert.equal(marks.particles.count,0);marks.dispose();assert.equal(scene.children.length,0);
}
console.log('Tire burst emits bounded short-lived rubber fragments');

import {createCockpitRig,poseCockpitSteering,collectCockpitInstruments,updateCockpit} from './free_traffic.js';
{
 const root=new THREE.Group(),wheel=new THREE.Group();wheel.name='Steering_Wheel';root.add(wheel);
 wheel.position.set(-.4,.9,-.5);wheel.rotation.set(.21,.42,.18);
 const rim=new THREE.Mesh(new THREE.TorusGeometry(.18,.02,8,32),new THREE.MeshStandardMaterial());
 rim.rotation.set(0,Math.PI/2,0);rim.position.set(.03,.07,.08);wheel.add(rim);
 const gauge=new THREE.Mesh(new THREE.BoxGeometry(.1,.04,.01),new THREE.MeshStandardMaterial());gauge.name='Speedometer';root.add(gauge);
 const original=gauge.material,owned=new Set(),rig=createCockpitRig(root,{eye:[-.4,1.3,0]});
 assert.ok(rig&&Math.abs(rig.axis.x)>.95,'Measure the authored wheel plane, not a hardcoded Z axis');
 const center=rim.getWorldPosition(new THREE.Vector3()),base=wheel.quaternion.clone(),position=wheel.position.clone();
 poseCockpitSteering(rig,.40);assert.ok(base.angleTo(wheel.quaternion)>1);
 assert.ok(rim.getWorldPosition(new THREE.Vector3()).distanceTo(center)<1e-6,'Rotation preserves the off-centre hub');
 poseCockpitSteering(rig,-.40);assert.ok(rig.angle>0);
 poseCockpitSteering(rig,0);assert.ok(wheel.quaternion.angleTo(base)<1e-6&&wheel.position.distanceTo(position)<1e-6);
 collectCockpitInstruments(rig,owned);assert.notEqual(gauge.material,original);
 updateCockpit(rig,true,true,12,1);assert.ok(gauge.material.emissiveIntensity>.5);assert.equal(original.emissiveIntensity,1);
 updateCockpit(rig,true,false,0,1);assert.equal(gauge.material.emissiveIntensity,0);
 rim.geometry.dispose();rim.material.dispose();gauge.geometry.dispose();original.dispose();for(const m of owned)m.dispose();
}
console.log('Cockpit authored rotation axis, geometric hub, bidirectional steering and isolated powered instrument lights verified');

for(const stableLighting of [true,false]){
 const root=new THREE.Group(),interior=new VillageInterior(root,{stableLighting});
 const row={id:'market-light-test',kind:'shop',hp:100,bounds:[[-80,0,-40],[20,5,20]],door:{side:1},fit:{nativeOnly:true,interiorLights:[[0,2.9,0],[3,2.9,0],[-3,2.9,0],[0,2.9,3]]},interior:[]};
 interior.set([row]);const pool=interior.lightPool.slice();
 for(const night of [0,1]){
  interior.setNight(night,{x:-70,y:0,z:-30},40,6);
  if(stableLighting){assert.equal(interior.lightPool.length,6);assert.ok(pool.every((l,i)=>l===interior.lightPool[i]),'reuse the same six shader light slots');}
  const active=root.children.filter(l=>l.isPointLight&&l.intensity>0);
  assert.equal(active.length,4);
  assert.ok(active.every(l=>l.intensity===30&&l.position.y===2.9&&!l.castShadow),'calibrated indoor light stays constant by day and night');
 }
 for(const night of [0,1]){
  interior.setNight(night,{x:-59,y:0,z:-30},40,6);
  const active=root.children.filter(l=>l.isPointLight&&l.intensity>0);
  assert.equal(active.length,2,'outside observers use only two shop lights');
  assert.ok(active.every(l=>l.intensity===15),'outside intensity remains half the calibrated indoor level');
 }
 interior.setNight(1,{x:50,y:0,z:50},40,6);assert.ok(root.children.filter(l=>l.isPointLight).every(l=>l.intensity===0));
 interior.set([]);assert.equal(interior.shopLights.length,0);
}
console.log('Native shop measured ceiling lighting uses existing bounded light pool day and night');

{
 // Regress the diagonal brown hiking ribbon crossing the wet asphalt.
 // Exact area and UV checks also protect small edge fragments and overlaps.
 const area=p=>Math.abs(p.reduce((a,v,i)=>{const q=p[(i+1)%p.length];return a+v[0]*q[1]-q[0]*v[1];},0)*.5);
 const total=polys=>polys.reduce((s,p)=>s+area(p),0),rect=(a,b,c,d)=>[[a,b],[c,b],[c,d],[a,d]];
 const triangles=[[[-10,-1,0,0],[10,-1,1,0],[10,1,1,1]],[[-10,-1,0,0],[10,1,1,1],[-10,1,0,1]]];
 const mask=makeTrailMask([rect(-3,-8,3,8),rect(0,-8,5,8)]);
 const pieces=triangles.flatMap(p=>clipTrailTriangle(p,mask));
 assert.ok(Math.abs(total(pieces)-24)<1e-7,'Road subtraction removes the union of overlapping footprints');
 for(const p of pieces)for(const [x,z,u,v] of p){
  assert.ok(x<=-3+1e-8||x>=5-1e-8);
  assert.ok(Math.abs(u-(x+10)/20)<1e-8&&Math.abs(v-(z+1)/2)<1e-8,'Trail UVs stay continuous');
 }
 assert.equal(clipTrailTriangle([[0,0],[1,0],[0,1]],mask).length,0);
 const doc={version:1,half:150,step:2,heights:new Array(151*151).fill(0),lakes:[],
  paths:[[[ -12,-9],[0,0],[12,9]]],
  roads:[{id:'north',width:6.5,points:[[0,-24],[0,0]]},{id:'south',width:6.5,points:[[0,0],[2,12],[5,24]]},{id:'east',width:7,points:[[0,0],[24,0]]}],roadJunctions:[[0,0]]};
 const village=[{kind:'street',x:-9,z:-9,w:3,d:10}];
 const exclusions=roadTrailMask(doc,village),original=trailGeometry(doc,doc.paths[0]),cut=trailGeometry(doc,doc.paths[0],exclusions);
 const polygons=g=>{const p=g.attributes.position,index=g.index,faces=[];for(let i=0;i<(index?.count||p.count);i+=3)faces.push([0,1,2].map(j=>{const k=index?index.getX(i+j):i+j;return [p.getX(k),p.getZ(k)];}));return faces;};
 const before=total(polygons(original)),after=total(polygons(cut));
 assert.ok(after>1&&after<before-5,'Off-road trails survive while pavement is excluded');
 for(const face of polygons(cut)){
  assert.ok(Math.abs(area(face)-total(clipTrailTriangle(face,exclusions)))<2e-5,'No rendered trail triangle overlaps the road shoulder or village pavement');
 }
 for(const x of cut.attributes.position.array)assert.ok(Number.isFinite(x));
 original.dispose();cut.dispose();
 const root=new THREE.Group(),tex=new THREE.DataTexture(new Uint8Array([100,120,90,255]),1,1);
 const ground=new THREE.Mesh(new THREE.PlaneGeometry(300,300),new THREE.MeshStandardMaterial({map:tex}));
 root.add(ground);const nature=new NatureSurface(root,ground,{});
 nature.setObstacles([],village);nature.set(doc);
 const trails=nature.details.children.filter(m=>m.name==='Hiking trail');
 assert.ok(trails.length&&trails.every(m=>polygons(m.geometry).every(p=>Math.abs(area(p)-total(clipTrailTriangle(p,exclusions)))<2e-5)));
 const spur={kind:'street',x:10,z:7.5,w:4,d:5};
 const planned={bounds:[[34,0,38],[10,7,9]],side:1,roads:[spur],roadCount:1};
 nature.updateTrails([planned]);
 const ribbon=nature.details.children.find(m=>m.name==='Hiking trail'),newMask=roadTrailMask({},[spur]);
 assert.ok(ribbon&&total(polygons(ribbon.geometry))<after-.5,'A newly paved lane clips the existing trail');
 for(const face of polygons(ribbon.geometry))assert.ok(Math.abs(area(face)-total(clipTrailTriangle(face,newMask)))<2e-5);
 nature.updateTrails([{...planned,wood:3}]);
 assert.ok(ribbon.parent,'Delivering wood does not rebuild the paths');
 nature.update(1000,1,{rain:1,storm:.5},new THREE.Color(0xabccee),new THREE.Vector3(0,1,0));
 assert.ok(nature.roadMaterials.asphalt.roughness<.6,'Wet asphalt remains unchanged');
 nature.clear();
}
console.log('Hiking paths are clipped to the actual road/shoulder and village pavement footprints, including rain and junctions');

{
 // The actual production game handler (not a rewritten mock) must accept a
 // bounded burst while the first hit still waits for the server. Missing
 // shots do not run a 28MB scene poll. Late ACKs never add a second tracer
 // or consume a second round; a definite 429 refunds the local prediction.
 const source=readFileSync(existsSync('web/game.js')?'web/game.js':'game.js','utf8');
 const start=source.indexOf('async function freePulse(weapon){'),end=source.indexOf('function freePrimary(){',start);
 const helper=source.indexOf('function applyFreeConfirmedShot(s,shot){');
 assert.ok(helper>0&&helper<start&&end>start,'Real free-world fire handler and confirmed-shot helper must exist');
 const pending=[],s={life:1,editing:false,seat:null,vehicle:null,shotsInFlight:0};
 const ammo={m16:40},effects={bursts:[],contact(weapon,shot){if(shot.impact)this.bursts.push(shot);}},tracers=[],sounds=[],recoils=[];
 const cross={classList:{add(){},remove(){}}},notice={textContent:''};
 let reloads=0;
 const sandbox={
  freeState:s,freeHeld:null,lobbyTransition:false,canPlay:()=>true,equipped:'m16',ammo,clipSize:{m16:40},
  player:{x:0,y:0,z:0,stance:'walk',yaw:0},freeMove:()=>({position:[0,0,0],stance:'walk',yaw:0,life:1,lease:'test'}),
  dir:()=>[0,0,-1],FIRE_INTERVAL:{m16:.08},FREE_LAYOUT:{weaponReach:{m16:120}},
  renderer:{shot(...args){tracers.push(args);}},freeView:{effects,fireAvatar(...args){recoils.push(args);}},weaponSoundVariant,audio:{play(...args){sounds.push(args);}},
  weaponIds:['pistol','rifle','m16'],updateAmmo(){},startReload(){reloads++;},$:(id)=>id==='cross'?cross:notice,
  setTimeout,performance,location:{reload(){throw Error('Unexpected game reload');}},
  freeRequest(cmd){return new Promise((resolve,reject)=>pending.push({cmd,resolve,reject}));}
 };
 // The production handler now calls applyFreeConfirmedShot; execute the
 // actual helper too, or the handler catches a missing-function ReferenceError
 // and a valid confirmed impact is incorrectly reported as a failed spark.
 runInNewContext('const MAX_PENDING_SHOTS=8;let fireCooldown=0;let reloadId=null;'+source.slice(helper,end)+';this.trigger=freePulse;',sandbox);
 const jobs=Array.from({length:8},()=>sandbox.trigger('m16'));
 assert.equal(s.shotsInFlight,8,'A pending impact cannot stop the remaining bounded burst');
 assert.equal(pending.length,8,'All eight independently aimed shots must reach the transport');
 assert.equal(tracers.length,8,'All muzzle/tracer animations begin on trigger, not late server ACK');
 assert.equal(recoils.length,8);assert.equal(sounds.filter(([kind])=>kind==='shot').length,8);
 assert.equal(ammo.m16,32,'Each trigger reserves exactly one round');
 assert.equal(await sandbox.trigger('m16'),false,'Ninth outstanding shot must be backpressured');
 assert.equal(pending.length,8);
 for(let i=0;i<8;i++)pending[i].resolve({life:1,position:[0,0,0],positionSyncTime:i+1,score:0,
  shot:{origin:[0,1.58,0],direction:[0,0,-1],distance:5,impact:i%2===0,worldRevision:1,eventSequence:i+1},notice:''});
 assert.ok((await Promise.all(jobs)).every(Boolean));
 assert.equal(s.shotsInFlight,0);
 assert.equal(tracers.length,8,'ACK does not spawn a duplicate tracer');
 assert.equal(effects.bursts.length,4,'Only confirmed impacts spawn sparks');
 assert.equal(s.fastDamageRevision,1,'Confirmed-shot helper handles production acknowledgement fields');
 assert.equal(ammo.m16,32,'ACK does not consume ammunition twice');
 assert.equal(reloads,0);
 const denied=sandbox.trigger('m16');
 pending.at(-1).reject(Object.assign(Error('Cooldown'),{status:429}));
 await denied;
 assert.equal(ammo.m16,32,'Only an explicitly rejected 429 restores the locally reserved round');
}
console.log('Real M16 handler: independent bounded trigger cadence, immediate tracer, authoritative impact and exact ammo accounting passed');

// The same pooled snow trail is used in first person, third person and for
// nearby actors. Check real mesh data, including stationary and interrupted walks.
import {SnowFootprints} from './free_world.js';
{
 const scene=new THREE.Scene(),prints=new SnowFootprints(scene,12);
 const weather={cover:.8,snow:.2},road={surfaceHeight:(x,z)=>.075+x*.18};
 const ceiling={height:()=>0},pos={x:0,y:0,z:0};
 function move(z,grounded=true,stance='walk',key='local'){
  prints.begin(.05,weather,null,ceiling,road);
  pos.z=z;prints.walk(key,pos,0,stance,grounded);prints.end();
 }
 for(let i=0;i<60;i++)move(0);
 assert.equal(prints.count,0,'Standing still must not print');
 for(let i=1;i<=16;i++)move(-.1*i);
 assert.equal(prints.count,3);
 assert.ok(prints.birth[0]>0&&prints.birth[4]<0&&prints.birth[8]>0,'Alternating soles');
 for(let i=0;i<3;i++){
  const p=prints.positions,k=i*12;
  assert.equal(Math.sign(p[k]+p[k+3]+p[k+6]+p[k+9]),i%2?-1:1);
  assert.ok(p[k+8]<p[k+2],'Toes point forward');
  for(let n=k;n<k+12;n+=3)assert.ok(Math.abs(p[n+1]-road.surfaceHeight(p[n],p[n+2])-.009)<1e-6,'Slope follows the raised pavement');
 }
 const version=prints.geometry.attributes.position.version;
 for(let i=0;i<20;i++)move(-1.6);
 assert.equal(prints.geometry.attributes.position.version,version,'Fading does not upload vertex data');
 move(-30);move(-30.1);move(-30.45,false);move(-30.75);
 assert.equal(prints.count,3,'A teleport or jump breaks the stride');
 ceiling.height=()=>4;
 for(let i=0;i<20;i++)move(-30.75-i*.1);
 assert.equal(prints.count,3,'Roofed ground remains clean');
 ceiling.height=()=>0;
 for(let i=0;i<15;i++)move(i*.1,true,'crouch','npc');
 assert.ok(prints.count>4,'Nearby pedestrians have independent strides');
 for(let i=0;i<100;i++)move(i*.2,true,'sprint');
 assert.equal(prints.count,12);assert.equal(scene.children.length,1);assert.equal(prints.geometry.drawRange.count,72);
 prints.begin(26,weather,null);prints.end();
 assert.equal(prints.mesh.visible,false);assert.equal(prints.count,0);
 const lake={half:5,step:5,heights:Array(9).fill(0),lakes:[{x:0,z:0,rx:4,rz:4,level:1}]};
 for(let i=0;i<16;i++){
  prints.begin(.05,weather,lake);pos.z=i*.1;prints.walk('local',pos,0);prints.end();
 }
 assert.equal(prints.count,0,'No boots printed on lake water');
 for(let i=0;i<10;i++)move(i*.1);
 assert.ok(prints.count>0);
 prints.begin(.05,{cover:0,snow:1},null);prints.end();
 assert.equal(prints.count,0);assert.equal(prints.samples.size,0,'A thaw removes the trail');
}
console.log('Pooled snow footprints follow walking distance, raised slopes and shelter without ghost trails.');

// Ground pool projection uses the settled pose, not the pre-impact yaw.
{
 const {GroundBloodPools}=await import('./wound_detail.js');
 const scene=new THREE.Scene(),g=new THREE.Group();
 g.position.set(1,2.185,3);g.rotation.set(0,0,-Math.PI/2);
 let floor=2;
 const surface=(x,y,z)=>floor+.16*(z-3);
 const pools=new GroundBloodPools(scene,surface,3);
 const p={slot:-21,life:1,hitSeq:3,hitWeapon:'m16',fatalHit:true,dead:true,position:[1,2,3]};
 pools.step(.016,null);
 for(const patch of [{dead:false},{fatalHit:false},{hitWeapon:'kick'},{hitWeapon:'punch'},{hitWeapon:'vehicle'},{hitWeapon:'fire'}])
  pools.observe({...p,...patch},1,g);
 assert.equal(pools.count,0,'Only server-confirmed fatal firearm or launcher hits leave pools');
 pools.observe(p,1,g);
 assert.equal(pools.count,1);
 const pos=pools.geometry.attributes.position,vertices=pos.count/pools.capacity;
 assert.ok(Math.abs(pos.getX(vertices>>1)-2.22)<1e-5,'Ground patch rests beside the fallen torso');
 for(let i=0;i<vertices;i++)
  assert.ok(Math.abs(pos.getY(i)-surface(pos.getX(i),2,pos.getZ(i))-.005)<1e-5,'Follow the sloping raised floor');
 const version=pos.version;
 for(let i=0;i<10;i++){pools.step(.02,null);pools.observe({...p},1+i*.02,g.clone());}
 assert.equal(pools.count,1,'LOD replacement and repeated corpse snapshots do not duplicate pools');
 assert.equal(pos.version,version,'Growth and drying do not re-upload vertex data');
 pools.observe({...p,slot:5,hitWeapon:'shotgun'},2,g);
 pools.observe({...p,life:2,hitWeapon:'launcher'},1,g);
 assert.equal(pools.count,3,'Another player and a new life have separate impressions');
 const again={...p,slot:8};
 pools.observe(again,1,g);assert.equal(pools.cursor,0,'Bound new projections per display frame');
 pools.step(.02,null);pools.observe(again,1,g);
 assert.equal(pools.cursor,1);assert.equal(pools.count,3);assert.equal(scene.children.length,1);
 assert.equal(pools.geometry.drawRange.count,pools.indices.count,'Fixed ring uses one bounded mesh');
 floor=0;
 for(let i=0;i<3;i++)pools.step(.1,null);
 assert.ok(pools.indices.array.every(k=>k===0),'Destroying a supporting floor removes the decals');
 pools.step(56,null);assert.equal(pools.mesh.visible,false);assert.equal(pools.count,0);
 pools.clear();
 const lake={half:6,step:6,heights:Array(9).fill(0),lakes:[{x:2,z:3,rx:5,rz:5,level:.9}]};
 pools.step(.02,lake);pools.observe({...p,position:[1,0,3]},1,g);
 assert.equal(pools.count,0,'No pools on or below water');
 pools.clear();pools.step(.02,null);pools.observe(p,1,g);
 assert.equal(pools.count,0,'No floating stain when no floor exists at corpse height');
 pools.clear();floor=2;pools.step(.02,null);pools.observe(p,1,g);
 assert.equal(pools.count,1,'World reset also clears the per-life deduplication history');
}
console.log('Fatal wound pools respect pose, surface, water, lifetime and the projection budget.');

// Use the real terrain mesh, collision sampler and renderer update path.
{
 const scene=new THREE.Scene(),blastMarks=new BlastMarks(scene),center=75*151+75;
 const terrain={half:150,step:2,heights:Array(151*151).fill(0),lakes:[],version:1};
 const geometry=terrainGeometry(terrain),surfaceHeight=(x,z)=>terrainHeight(terrain,x,z);
 const view=Object.assign(Object.create(FreeWorldView.prototype),{
  terrain,townStreets:new TownStreets(scene),weather:{surfaceHeight},nature:{ground:{geometry},vegetation:{rebuildSites(){}}},
  blastMarks,traffic:{},sunlight:{shadow:{}},village:{roads:{rebuildGlows(){}},updateConstructionSurface(){}}
 });
 const packet={serial:1,marks:[[0,0,3.65,78]],vertices:[[center,0,-78]]};
 view.updateEarth([],packet);
 const rows=Object.assign([],{terrain});
 assert.equal(freeGround(rows,0,0,0),-.78);assert.ok(!freeBlocked(rows,0,-.78,0));
 assert.ok(Math.abs(geometry.attributes.position.getY(center)+.78)<1e-5);
 assert.equal(blastMarks.rubble.count,28);
 assert.equal(blastMarks.mesh.geometry.drawRange.count,600);
 assert.ok(Math.abs(blastMarks.points.getY(60)+.773)<1e-5,'scorch follows lowered ground');
 const version=blastMarks.points.version;
 view.updateEarth([],packet);assert.equal(view.traffic.terrainRevision,1);
 assert.equal(blastMarks.points.version,version,'an ordinary snapshot cannot reproject a crater');
 view.updateEarth([],{serial:2,marks:[[0,0,2.45,0]],vertices:[]});
 assert.equal(terrainHeight(terrain,0,0),0);
 view.updateEarth([],packet);assert.equal(terrainHeight(terrain,0,0),0,'discard stale impacts');
 view.updateEarth([],{serial:3,marks:[],vertices:[]});assert.equal(blastMarks.mesh.visible,false);
}
console.log('Shared craters, grounded marks, stale packet rejection and terrain restoration verified');

{
 const scene=new THREE.Scene(),marks=new BlastMarks(scene),matrix=new THREE.Matrix4();
 let samples=0;
 const surface=(x,z)=>{samples++;return .08+.03*z-.6*Math.max(0,1-(x*x+z*z)/13);};
 const works=new RoadWorks(scene,marks,surface);
 const crater={x:0,z:0,radius:3.65,surface:'asphalt'},job={phase:'walking',crater,progress:0};
 const first=[0,0,3.65,60,'asphalt'];
 marks.project([first],surface);
 works.sync(job,1);
 assert.equal(works.cones.count,10);
 assert.equal(works.fill.visible,false);
 const version=works.cones.instanceMatrix.version,reads=samples;
 works.sync({...job,phase:'excavating',aggregate:.36},1);
 assert.equal(works.cones.count,10);
 assert.equal(works.fill.count,Math.floor(.36*works.fill.instanceMatrix.count));
 for(const phase of ['waiting','planning','walking']){
  works.sync({...job,phase,aggregate:.6},1);
  assert.equal(works.fill.count,Math.floor(.6*works.fill.instanceMatrix.count));
 }
 for(const progress of [.05,.4,.9])works.sync({...job,phase:'repairing',progress},1);
 assert.equal(samples,reads,'Progress must not trigger terrain projections');
 assert.equal(works.cones.instanceMatrix.version,version);
 assert.equal(works.fill.count,Math.floor(.9*works.fill.instanceMatrix.count));
 works.fill.getMatrixAt(0,matrix);
 assert.ok(matrix.elements[13]<-.4,'Aggregate follows the crater bed until the server restores it');
 const paused=works.fill.count;
 works.sync({...job,phase:'waiting',progress:.9},1);
 assert.equal(works.fill.count,paused,'Waiting for traffic preserves completed work');
 works.sync({...job,phase:'waiting'},1);
 assert.equal(works.cones.visible,true);assert.equal(works.fill.visible,false);
 marks.project([first,[4,0,3.65,60,'asphalt']],surface);
 works.sync({...job,phase:'repairing',progress:.98},2);
 assert.ok(works.cones.count>0&&works.cones.count<10);
 for(const mesh of [works.cones,works.fill])for(let i=0;i<mesh.count;i++){
  mesh.getMatrixAt(i,matrix);
  const [x,y,z]=matrix.elements.slice(12,15);
  assert.ok(Math.hypot(x-4,z)>3.65,'Adjacent open crater stays clear');
  if(mesh===works.cones)assert.ok(Math.abs(y-surface(x,z))<1e-5);
 }
 marks.project([],surface);
 works.sync(job,3);assert.ok(!works.cones.visible&&!works.fill.visible,'Restored road clears stale work orders');
 marks.project([[148,0,3.65,60,'asphalt']],surface);
 works.sync({...job,crater:{...crater,x:148}},4);
 assert.ok(works.cones.count>0&&works.cones.count<10,'No equipment outside the map');
 works.sync(null,4);assert.ok(!works.cones.visible&&!works.fill.visible);
}
console.log('Pooled roadwork cones, progress, overlapping craters and cleanup verified');

// Check every independent pavement layer. Include a junction, a tiled
// country road, a trail and a late-loading village crossing.
{
 const scene=new THREE.Scene(),ground=new THREE.Mesh(new THREE.PlaneGeometry(300,300),new THREE.MeshStandardMaterial({map:new THREE.Texture()}));
 const nature=new NatureSurface(scene,ground,{}),weather=new FreeWeather(scene,new THREE.Group(),r=>r.bounds,freeRay);
 const cube=new THREE.BoxGeometry(),root=new THREE.Group(),roads=new VillageRoads(root,(r,p,s,m)=>{
  const o=new THREE.Mesh(cube,m);o.position.set(...p);o.scale.set(...s);r.add(o);return o;
 },{originalOnly:true});
 const terrain={half:150,step:2,heights:Array(151*151).fill(0),lakes:[],version:1,
  roads:[{id:'a',width:6,points:[[-42,0],[0,0]]},{id:'b',width:6,points:[[0,0],[64,0]]}],
  roadJunctions:[[0,0]],paths:[[[0,-42],[0,-18]]]};
 const plan=[{kind:'street',x:-65,z:-30,w:7,d:57},{kind:'crosswalk',x:-65,z:-28,w:7,d:3.1}];
 const view=Object.assign(Object.create(FreeWorldView.prototype),{
  weather,nature,ground,aircraftReceivers:{material(m){assert.equal(m,ground.material);}},
  townStreets:new TownStreets(scene),blastMarks:new BlastMarks(scene),traffic:{},sunlight:{shadow:{}},
  village:{roads,setTerrain(){},updateConstructionSurface(){}}
 });
 weather.setRoads(plan);view.setTerrain(terrain);
 const cell=(x,z)=>(z+150)/2*151+(x+150)/2;
 const sites=[[0,0],[16,0],[-64,-28],[0,-30]],packet={serial:1,
  marks:sites.map(([x,z])=>[x,z,3.65,60,'asphalt']),vertices:sites.map(([x,z])=>[cell(x,z),0,-60])};
 const buffers=nature.grades.map(g=>g.position),tiles=nature.details.children.slice();
 view.updateEarth([],packet);
 const checkNormals=()=>{
  const reference=terrainGeometry(terrain);
  const actual=nature.ground.geometry.attributes.normal.array,expected=reference.attributes.normal.array;
  assert.ok(actual.every((v,i)=>Math.abs(v-expected[i])<1e-6),'Local grade normals match a full rebuild');
  reference.dispose();
 };
 checkNormals();
 assert.equal(terrain.blastVertices,packet.vertices);
 assert.ok(Math.abs(weather.surfaceHeight(16,0)+.515)<1e-6);
 assert.ok(Math.abs(weather.surfaceHeight(-64,-28)+.5735)<1e-6);
 const markY=view.blastMarks.points.getY(60),roadY=weather.surfaceHeight(0,0);
 assert.ok(markY>roadY&&markY<roadY+.13,'Scorch clears the folded junction and stays inside the crater');
 roads.set(plan);
 const low=g=>{let y=Infinity;for(let i=0;i<g.position.count;i++)y=Math.min(y,g.position.getY(i));return y;};
 for(const grade of nature.grades)assert.ok(low(grade)<-.34,'No trail, shoulder, marking or asphalt bridges the dip');
 assert.ok(low(roads.grades[0])<-.58&&low(roads.grades[1])<-.53,'Road and crossing load at the current depth');
 const versions=nature.grades.map(g=>g.position.version);
 view.updateEarth([],packet);assert.deepEqual(nature.grades.map(g=>g.position.version),versions);
 view.updateEarth([],{serial:2,marks:[],vertices:[]});
 checkNormals();
 for(const grade of [...nature.grades,...roads.grades])assert.ok(low(grade)>.01,'Backfilling restores every overlay');
 assert.equal(weather.surfaceHeight(16,0),.085);assert.equal(view.blastMarks.mesh.visible,false);
 assert.ok(buffers.every((b,i)=>b===nature.grades[i].position)&&tiles.every((m,i)=>m===nature.details.children[i]));
 view.updateEarth([],{...packet,serial:3});assert.ok(low(roads.grades[0])<-.58);
 roads.clear();nature.clear();assert.equal(nature.grades.length+roads.grades.length,0);
}
console.log('Village crossings, road paint, shoulders, junctions and trails follow crater deformation and backfill');

{
 const view=new VillageInterior(new THREE.Group(),{stableLighting:true});
 const sizes={media:[.42,1.22,1.58],desk:[.67,1.22,1.54],dresser:[.49,.94,.88],basin:[.49,1.07,.86],
  kitchen:[.64,1.09,1.98],dining:[.78,.87,1.14],bookcase:[.39,1.81,1.08],coffee:[.57,.51,1.19],plant:[.42,.98,.42],lamp:[.40,1.82,.4]};
 const home={id:'flat',damage:{},interior:Object.entries(sizes).map(([type,size],i)=>({
  index:528+i,type,houseRoom:type==='lamp'?null:2,theme:'home',side:1,flip:i%2===1,bounds:[[i,0,0],size]}))};
 const twin={...home,id:'twin',damage:{}};
 const states=home.interior.map(item=>({id:'flat:'+item.index,type:item.type,age:1}));
 view.syncFurniture(states); // Network state arrives before the GLB.
 view.set([home,twin]);view.setNight(.5,{x:4,y:0,z:0});
 const action=i=>view.furniture.get(states[i].id).effect.root;
 const panel=action(0).children[0],flow=action(3).children[0],water=flow.instanceMatrix.version;
 const tv=view.get('flat:528').root.children[0],other=view.get('twin:528').root;
 assert.equal(tv.geometry,other.children[0].geometry);assert.equal(other.children.length,1);
 for(const [i,state] of states.entries()){
  const layer=action(i),item=view.get(state.id).root;
  assert.equal(layer.parent,item);
  assert.ok(layer.children.length>=1&&layer.children.length<=2,'one or two extra draws per active home prop');
  assert.ok(layer.scale.equals(item.children[0].scale));
  assert.ok(layer.position.equals(item.children[0].position),'active detail follows the original fit');
 }
 assert.equal(view.lightPool.filter(l=>l.intensity>0).length,1);
 view.syncFurniture(undefined);view.syncFurniture(states);view.stepFurniture(.125);
 assert.equal(panel,action(0).children[0]);assert.equal(panel.material.uniforms.time.value,1.125);
 assert.ok(flow.instanceMatrix.version>water);
 const dining=action(5),twoPlates=dining.children[0].geometry.attributes.position.count;
 view.syncFurniture(states.map(s=>s.type==='dining'?{...s,portions:1}:s));
 assert.equal(dining.parent,null);assert.ok(action(5).children[0].geometry.attributes.position.count<twoPlates);
 const cooking=action(4);
 view.syncFurniture(states.map(s=>s.type==='kitchen'?{...s,ready:true}:s));
 assert.equal(cooking.parent,null);assert.equal(action(4).children.length,1,'served meal replaces steaming pan');
 let released=0;panel.material.addEventListener('dispose',()=>released++);
 home.damage[528]=4;view.set([home,twin]);assert.equal(released,1);
 assert.equal(tv.parent.visible,false);assert.equal(other.visible,true);
 view.syncFurniture([]);view.setNight(1,{x:4,y:0,z:0});
 assert.equal(view.furniture.size,0);assert.ok(view.lightPool.every(l=>l.intensity===0));
 for(const item of home.interior.slice(0,-1))assert.equal(view.get('flat:'+item.index).root.children.length,1);
 view.set([]);
}
console.log('Active home details, shared mesh isolation, kitchen serving, switched lights and cleanup verified');

// Both halves of the automatic entrance must move out of the walking path.
// Keep identical placement on either side of the door and across resyncs.
import {PoliceStationView,policeStationSolids} from './police_station.js';
{
 const doc=globalThis.document,scene=new THREE.Scene();
 const site={origin:[-20,0,85],entrance:[-15,.06,85],parts:[
  ['apron',0,0,5.6,20,.06,21.2],['roof',0,3.55,0,18.5,.4,10.5],
  ['glass',4.4,.06,4.9,6.4,2.74,.1],['counter',0,.06,.75,4.35,1.05,.85]
 ]};
 const ctx={save(){},restore(){},translate(){},fillRect(){},beginPath(){},lineTo(){},arc(){},fillText(){},fill(){}};
 globalThis.document={createElement:()=>({getContext:()=>ctx})};
 const view=new PoliceStationView(scene),far={x:-3,y:0,z:85},near={x:-13,y:.06,z:85};
 try{
  const parts=policeStationSolids(site);
  assert.ok(parts[0].vehicleSurface);assert.equal(parts[0].bounds[0][0],-25);
  assert.ok(Math.abs(freeGround(parts,-13,.25,85)-.06)<1e-5);
  view.set(site);const root=view.root;
  view.set(site);assert.equal(view.root,root);
  view.update(0,far,null,90,0);assert.equal(view.open,0);
  view.update(300,near,null,90,0);assert.equal(view.open,1);
  assert.deepEqual(view.model.doors.map(d=>d.leaf.position.x),[-1.21,1.21]);
  view.update(1800,far,new Map([[1,{g:{position:near}}]]),90,1);assert.equal(view.open,1);
  view.update(2500,far,null,90,1);assert.equal(view.open,1);
  view.update(3500,far,null,90,1);assert.equal(view.open,0);
  view.update(3800,{...near,x:-17},null,90,0);assert.equal(view.open,1);
  view.update(4000,{...far,x:145},null,40,0);assert.equal(root.visible,false);
  const cells={...site,cells:[4,5],gateTravel:1.44,parts:[...site.parts,
    ['cellGate',-6.5,.06,0,1.36,2.49,.09],['cellGate',6.5,.06,0,1.36,2.49,.09]]};
  view.set(cells);
  const [a,b]=view.model.gates;
  assert.equal(a.leaf.position.x,-1.44);assert.equal(b.leaf.position.x,1.44);
  view.update(4100,near,null,90,0);
  view.syncLocks(1);view.update(4300,near,null,90,0);
  assert.ok(a.leaf.position.x>-1.44&&a.leaf.position.x<0,'sliding gate in motion');
  view.update(4600,near,null,90,0);
  assert.ok(a.leaf.position.x===0);assert.equal(b.leaf.position.x,1.44);
  const shut=policeStationSolids(cells,1);
  assert.equal(shut[4].bounds[0][2],85+6.5-.68);
  assert.equal(shut[5].bounds[0][2],85-(6.5+1.44)-.68);
  view.syncLocks(2);view.update(5100,near,null,90,0);
  assert.equal(a.leaf.position.x,-1.44);assert.equal(b.leaf.position.x,0);
  view.clear();assert.equal(scene.children.length,0);
 }finally{if(doc===undefined)delete globalThis.document;else globalThis.document=doc;}
 console.log('Police station entry, apron, two-way sliding leaves, remote occupants, distance and cleanup verified');
}

// Both appliance lanes remain open. The glass entrance beside them must
// react on both sides, including to a remote visitor, and release buffers.
import {FireStationView,fireStationSolids} from './fire_station.js';
{
 const doc=globalThis.document,scene=new THREE.Scene();
 const site={origin:[-20.5,0,132],entrance:[-15,.06,126],parts:[
  ['apron',0,0,5.35,21,.06,22.7],['roof',0,4.88,0,20,.56,11.6],
  ['glass',3.5,.06,5.4,2.6,2.79,.1],['lockers',-3,.06,-4.86,7.2,2.2,.78],
  ['bay',-6,4.17,5.36,6,.71,.28],['bay',0,4.17,5.36,6,.71,.28]
 ]};
 globalThis.document={createElement:()=>({getContext:()=>({fillRect(){},fillText(){}})})};
 const view=new FireStationView(scene),far={x:-3,y:0,z:126},near={x:-13,y:.06,z:126};
 try{
  const parts=fireStationSolids(site);
  assert.ok(parts[0].vehicleSurface);
  assert.equal(parts[0].bounds[0][0],-26.5);
  assert.equal(parts[2].bounds[0][2],127.2);
  assert.ok(Math.abs(freeGround(parts,-13,.25,126)-.06)<1e-5);
  view.set(site);const root=view.root;
  view.set(site);assert.equal(view.root,root);
  view.update(0,far,null,90,0);assert.equal(view.open,0);
  view.update(300,near,null,90,0);
  assert.deepEqual(view.model.doors.map(d=>d.leaf.position.x),[-1.21,1.21]);
  view.update(1800,far,new Map([[1,{g:{position:{...near,x:-17}}}]]),90,1);
  assert.equal(view.open,1);
  view.update(3500,far,null,90,1);assert.equal(view.open,0);
  view.update(3600,{...far,x:55},null,90,0);
  assert.ok(root.visible&&view.model.reels.visible&&view.model.gear.visible,'Distant firehouse keeps its equipment');
  view.update(3800,{...far,x:145},null,40,0);assert.equal(root.visible,false);
  const city=Object.assign(Object.create(FreeWorldView.prototype),{
   traffic:{service:new VehicleServiceView(scene),medical:new VehicleServiceView(scene,true)},
   fireStation:view,scene,village:{constructionRoot:new THREE.Group()},buildingRuins:new Map(),ruinTime:-Infinity
  });
  const lot={id:'firehouse',bounds:[[-26,0,122],[11,5.4,19.6]]},scar={...lot,point:[-15,2,126],stage:2};
  city.syncBuildingRuins([lot],1);view.update(3900,near,null,90,0);
  assert.ok(view.model.collapsed&&view.model.exterior.visible);
  assert.equal(view.model.exterior.count,view.model.apronCount);
  assert.equal(root.children.filter(c=>c.visible).length,1);
  const old=city.buildingRuins.get(lot.id).root;
  assert.equal(old.children.length,2,'already settled when joining');
  assert.equal(city.syncBuildingRuins([],0),false);
  assert.equal(city.buildingRuins.get(lot.id).root,old);
  city.syncBuildingRuins([],2,[scar]);view.update(4100,near,null,90,0);
  assert.equal(old.parent,null);assert.ok(!view.model.collapsed&&view.model.gear.visible);
  assert.equal(view.model.exterior.count,view.model.exterior.instanceMatrix.count);
  const shader={uniforms:{},vertexShader:'#include <project_vertex>',fragmentShader:'#include <color_fragment>'};
  view.model.exterior.material.onBeforeCompile(shader);
  assert.ok(shader.vertexShader.includes('instanceMatrix')&&shader.uniforms.fireScar.value.w>2);
  city.syncBuildingRuins([],3);assert.equal(shader.uniforms.fireScar.value.w,0);
  city.syncBuildingRuins([lot],4);const fresh=city.buildingRuins.get(lot.id);
  assert.equal(fresh.root.children.length,3,'witnesses see red-hot debris');
  fresh.step(10);assert.equal(fresh.root.children.length,2);city.syncBuildingRuins([],5);
  let disposed=0;
  view.model.gear.addEventListener('dispose',()=>disposed++);
  view.clear();assert.equal(scene.children.length,0);assert.equal(disposed,1);
 }finally{if(doc===undefined)delete globalThis.document;else globalThis.document=doc;}
 console.log('Fire station apron, vehicle bays, automatic doors and cleanup verified');
}

// Both native fire appliances must survive the streaming/original-only path
// without a vehicle manifest. Exercise the actual traffic actor and signals.
{
 const scene=new THREE.Scene(),traffic=new TrafficView(scene,{streaming:true,originalOnly:true});
 const source={kind:'fire-engine',assetModel:'fire-engine',fireEngine:true,hp:100,condition:'normal',
  yaw:.51,speed:5,steer:.17,collisionShape:{size:[2.5,3.15,7.15],base:.12},blueLight:true};
 const crew={...source,id:'fire-engine-1',fireDuty:'spraying',position:[8,.08,4],waterTarget:[4,.1,-12]};
 const manual={...source,id:'fire-engine-2',blueLight:false,yaw:0,position:[0,.08,0]};
 assert.equal(nearestVehicle([crew],{x:8,y:0,z:4}),null);
 assert.equal(nearestVehicle([manual],{x:0,y:0,z:-4.6}),manual);
 assert.equal(nearestVehicle([manual],{x:0,y:0,z:-5.2}),null);
 traffic.sync([crew,manual],[],100,1000);
 const actor=traffic.cars.get(crew.id),reserve=traffic.cars.get(manual.id);
 const truck=actor.model,player={x:0,y:0,z:0};
 assert.ok(truck.fireEngine&&truck.nativeLights&&truck.cockpit&&truck.wheels.length===4);
 assert.equal(actor.loadStatus,'ready');assert.equal(traffic.loadPending,0);
 const pose=traffic.step(.036,player,manual.id,true,.9,1036);
 assert.deepEqual(pose.eye,reserve.model.driver.eye);
 assert.ok(truck.wheels.every(w=>Math.abs(w.node.quaternion.x)>.05));
 assert.ok(truck.wheels.every(w=>!!w.front===(Math.abs(w.node.quaternion.y)>.001)));
 assert.ok(truck.strobes.some(m=>m.emissiveIntensity>2));
 assert.ok(reserve.model.strobes.every(m=>m.emissiveIntensity<.1));
 assert.ok(truck.water.flow.visible&&!reserve.model.water);
 const attr=truck.water.position,end=new THREE.Vector3();
 for(let i=attr.count-6;i<attr.count;i++)end.add(new THREE.Vector3().fromBufferAttribute(attr,i));
 truck.root.localToWorld(end.multiplyScalar(1/6));
 assert.ok(end.distanceTo(new THREE.Vector3(...crew.waterTarget))<.001);
 const cooled=vehicleVisualState({condition:'exploded',explosionAge:4,extinguished:true});
 assert.equal(cooled.fire,0);
 traffic.sync([{...crew,waterTarget:null,blueLight:false},manual],[],100.2,1200);
 traffic.step(.036,{x:85,y:0,z:0},null,false,1,1250);
 assert.ok(!truck.water.flow.visible&&truck.detail.visible);
 assert.ok(truck.strobes.every(m=>m.emissiveIntensity<.1));
 let disposed=0;
 truck.water.spray.geometry.addEventListener('dispose',()=>disposed++);
 traffic.clear();assert.equal(disposed,1);assert.equal(scene.children.length,0);
 console.log('Native fire engines, restricted crew, wheel and steering rigs, directed water, strobes, shadows and cleanup verified');
}
