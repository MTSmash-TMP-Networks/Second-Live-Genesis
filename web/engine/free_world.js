import {debrisEnvironment,setDebrisWorld,RestingDebris} from './debris_physics.js';
import {stepFractures} from './structure_fracture.js';
import {TownGrowthView} from './town_growth.js';
import {ConstructionWorkView} from './construction_work.js';
import {TownStreets,withTownStreets} from './town_streets.js';
import {CoastView} from './flight.js';
import {buildHarbor,HARBOR_HOTEL} from './harbor.js';
import {WorldOcclusion} from './world_occlusion.js';
import {hiddenCabinRigs} from './world_render_pass.js';
import {AircraftReceivers} from './aircraft_receivers.js';
import * as THREE from 'three';
import layout from './free_world_layout.json';
import {RoomModels} from './room_customization.js';
import {VillageView,setRuinVisible,villageBoundsDistance} from './village.js';
import {PoliceStationView} from './police_station.js';
import {FireStationView} from './fire_station.js';
import {wetStreet} from './street_finish.js';
import {FreeWeather} from './free_weather.js';
import {terrainHeight,terrainMaxHeight,terrainRay,terrainWater,terrainGeometry,trailGeometry,lakeGeometry,validTerrain} from './free_terrain.js';
import {NatureSurface,updateGroundGrade} from './free_nature.js';
import {TrafficView,taxiPassengerSeat,cabinFootwell} from './free_traffic.js';
import {showCabinDoor,closeCabinDoor,releaseCabinDoor,cabinVehicle,doorProfile} from './cabin_doors.js';
export {showCabinDoor};
import {takeoverTimeline,eventAge,driverEjectionPose} from './driver_ejection.js';
import {servicePartGroup} from './service_model_damage.js';
import {burnedPlot,buildingScorch,VillageNpcMotion,RemotePlayerMotion,villageFallPose,villageDefeatPose,villagePrismOverlap,villagePrismRay,villagePrismTop,stairSurface,constructionSupport,walkerPrismOverlap,villageSurfaceIntact,villageMaskAccept,patchVillageShader} from './village_damage.js';
import {FreeWorldImpactMarks} from './impact_marks.js';
import {villageTreeParts} from './village_landscape.js';
import {GroundBloodPools} from './wound_detail.js';
import {ShotEffects,BlastMarks,BlastFires,HouseFires,RoadWorks,meleeContactTime} from './shotfx.js';
import {meleePhase} from './combat_visual.js';
import {createCharacter,animateCharacter,disposeCharacter,normalizeCharacter,CHARACTER_OPTIONS} from './character.js';
import {PLAYER_AVATAR_CATALOG} from './rocketbox_look.js';
import {prepareRealistic} from './realistic_character.js';
import {modelTransferProgress} from './model_texture_loader.js';
import {NpcGaitClient} from './npc_gait_client.js';
import {builderAction,applyBuilderPose,stowBuilderTool} from './builder_pose.js';
import {applyParachute,clearParachute} from './parachute.js';
import {BeachBall} from './beach_volley.js';
import {SwimWater} from './swimming.js';
import {avatarShotPose,applySwimPose,syncBeachDrink,applyHumanPose,applyMeleePose,clearHumanPose,resetRoomAvatarPose,applyJumpPose,applyCabinPose,applyDriverPullPose,applyRoomAvatarPose,applyVillageNpcReaction,applyVillageDefeatPose,applyVillageActivity,homeActivity,syncHomeDetails,applyVillageStaffUniform,updateRoomAvatarProp,clearRoomAvatarProps,syncAvatarWounds} from './avatar_room_pose.js';
export const FREE_LAYOUT=layout;
// Display-only seat transfer. The multiplayer capsule has already changed
// ownership. Use the actual seat plus the existing local figure until the
// separate in-car occupant takes over, never two visible player bodies.
const transferEase=t=>{t=Math.max(0,Math.min(1,t));return t*t*(3-2*t);};
const playerCabinModels=new Set(PLAYER_AVATAR_CATALOG.models.map(m=>m.index));
export function cabinPose(car,transfer,player,avatar=null){
 const seat=car?.model?.driver||car?.model?.driverSeat;
 if(!seat?.position||!car.root.visible||car.model.excavator)return null;
 const {entering,passenger,outside,t}=transfer,takeover=transfer.takeover&&takeoverTimeline(t*transfer.takeover.duration),phase=takeover?takeover.phase:entering?t:1-t;
 const p=entering?outside:player,base=car.root;
 const yaw=base.rotation.y,c=Math.cos(yaw),s=Math.sin(yaw);
 const dx=p.x-base.position.x,dz=p.z-base.position.z;
 if(Math.hypot(dx,dz)>Math.max(4.4,(car.row.length||0)*.5+2)||Math.abs(p.y-base.position.y)>1.1)return null;
 const side=transfer.custodySide||transfer.side||Math.sign(dx*c-dz*s)||(passenger?1:-1);
 transfer.side=side;
 const actor=passenger?car.passenger:car.driver;
 const slot=(entering||playerCabinModels.has(avatar?.model))&&actor?.userData.vehicleSeatFit;
 const target=passenger?taxiPassengerSeat(seat,transfer.custodySide):seat;
 const [sx,y,z]=slot?.position||target.position;
 const shape=doorProfile(car,!!transfer.custodySide);
 const tracked=!!shape&&playerCabinModels.has(avatar?.model);
 const approach=transferEase(phase/(tracked?.22:.40));
 const seated=tracked?transferEase((phase-.44)/.41):transferEase((phase-.35)/.48);
 const through=tracked?transferEase((phase-.49)/.38):transferEase((phase-.43)/.44);
 const reach=tracked?transferEase((phase-.12)/.27)*(1-transferEase((phase-.69)/.30))
  :transferEase((phase-.07)/.31)*(1-transferEase((phase-.69)/.30));
 // Use the same hinge axis and angle as showCabinDoor. This is the
 // measured panel's latch-side contact anchor (not a mesh raycast).
 const latch=shape?new THREE.Vector3(0,(shape[1]*.32+shape[2]*.68),shape[4]-shape[3]-.10)
  .applyAxisAngle(new THREE.Vector3(0,1,0),side*1.30*reach)
  .add(new THREE.Vector3(side*shape[0],0,shape[3])):null;
 const edge=(shape?.[0]??(car.row.width||1.95)*.5)+.46;
 const atDoor=car.row.publicBus?-.82:shape?shape[3]+(shape[4]-shape[3])*.72:z;
 // The new five player rigs first approach and follow the opening leaf,
 // then release it and move through the doorway. Old avatars are unchanged.
 const release=tracked?transferEase((phase-.34)/.16):1;
 const stepX=tracked?THREE.MathUtils.lerp(latch.x+side*.37,side*edge,release):side*edge;
 const stepZ=tracked?THREE.MathUtils.lerp(latch.z+.17,atDoor,release):atDoor;
 const localX=THREE.MathUtils.lerp(THREE.MathUtils.lerp(dx*c-dz*s,stepX,approach),sx,through);
 // Pass the front jamb before moving back to the first passenger bench.
 const seatProgress=car.row.publicBus?transferEase((through-.43)/.57):through;
 const landing=transfer.takeover?.landing;
 const landingZ=landing?(landing[0]-base.position.x)*s+(landing[2]-base.position.z)*c:atDoor;
 const localZ=THREE.MathUtils.lerp(THREE.MathUtils.lerp(dx*s+dz*c,stepZ,approach),z,seatProgress)-(takeover?.pull||0)*Math.sign(landingZ-atDoor||1)*.54;
 const point=new THREE.Vector3(localX,THREE.MathUtils.lerp(p.y-base.position.y,y,seated),localZ);
 const incline=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),yaw).slerp(base.quaternion,seated);
 point.applyQuaternion(incline).add(base.position);
 const turn=Math.atan2(Math.sin(p.yaw-yaw),Math.cos(p.yaw-yaw))*(1-approach);
 if(entering&&actor)actor.visible=false;
 const finalScale=slot?.scale||seat.scale||.82;
 base.updateWorldMatrix(true,false);
 const doorGrip=tracked?latch.applyMatrix4(base.matrixWorld):null;
 const wheel=!passenger&&seat.wheel&&playerCabinModels.has(avatar?.model)?{center:seat.wheel.map((v,i)=>(v-[sx,y,z][i])/finalScale),radius:(seat.wheelRadius||.18)/finalScale,angle:0}:null;
 const doorContact=tracked?transferEase((phase-.09)/.13)*(1-release):0;
 return {point,yaw:yaw+turn+side*.52*reach+(takeover?.pull||0)*side*Math.PI*.42,side,seated,reach,passenger,doorGrip,doorContact:takeover?0:doorContact,wheel,pull:takeover?.pull||0,
  footwell:cabinFootwell(target,y,finalScale),scale:THREE.MathUtils.lerp(1,finalScale,seated)};
}
function cabinFigure(g,cabin,dt,models,wounds){
 g.visible=true;g.position.copy(cabin.point);g.rotation.y=cabin.yaw;g.scale.setScalar(cabin.scale);
 resetRoomAvatarPose(g);animateCharacter(g,dt,cabin.reach>0&&cabin.seated<.12&&!cabin.pull,'walk');
 applyCabinPose(g,cabin);applyDriverPullPose(g,cabin.pull);updateRoomAvatarProp(g,models,null);syncAvatarWounds(g,wounds);
}
function endRemoteTransfer(transfer){
 releaseCabinDoor(transfer);
 if(transfer.actor){
  clearRoomAvatarProps(transfer.actor.g);disposeCharacter(transfer.actor.g);
 }
}

const H=layout.half,EAST=layout.east,SOUTH=layout.south,Y=layout.height,G=layout.grid;
const ICE_GATE={x:48,width:2,height:2.65};
export function freeBounds(block){if(block.bounds){const [b,s]=block.bounds;return {p:b.map((v,i)=>v+s[i]/2),s};}if(block.pose){const {p,extent:e}=block.pose;return {p:[p[0],p[1]+e/2,p[2]],s:[e,e,e]};}return {p:block.cell.map((v,i)=>(v+block.dims[i]/2)*G),s:block.dims.map(v=>v*G)};}
export function freeBox(block){if(block.bounds)return block.bounds;const {p,s}=freeBounds(block);return [p.map((v,i)=>v-s[i]/2),s];}
export function freeOverlap(a,s,b,t){return a.every((v,i)=>v<b[i]+t[i]&&v+s[i]>b[i]);}
export function validFreeGrid(cell,dims){
 return cell.length===3&&dims.length===3&&cell.every(Number.isInteger)&&dims.every(v=>Number.isInteger(v)&&v>=1&&v<=Math.max(...layout.sizes))&&cell.every((v,i)=>v>=[-H/G,0,-H/G][i]&&v+dims[i]<=[H/G,Y/G,H/G][i])&&!freeOverlap(cell,dims,[-6,0,H/G-12],[12,Y/G,12]);
}
export function freeRayBox(origin,direction,min,size,limit=layout.reach){
 let lo=0,hi=limit,normal=null;
 for(let i=0;i<3;i++){
  const d=direction[i],o=origin[i],a=min[i],b=a+size[i];
  if(Math.abs(d)<1e-9){if(o<a||o>b)return null;continue;}
  const t0=(a-o)/d,t1=(b-o)/d,t=Math.min(t0,t1);
  if(t>=lo){lo=t;normal=[0,0,0];normal[i]=d>0?-1:1;}
  hi=Math.min(hi,Math.max(t0,t1));if(lo>hi)return null;
 }
 return normal&&lo<=limit?{dist:lo,normal,point:origin.map((o,i)=>o+direction[i]*lo)}:null;
}
// The server supplies the conservative broad phase. Exact overlaps, rays,
// heights and immediate input response still run locally against the same rows.
export function validSceneIndex(packet,count){
 if(!packet||packet.version!==1||packet.cellSize!==8||packet.count!==count||
    !Number.isSafeInteger(packet.epoch)||!Array.isArray(packet.buildings)||
    !packet.cells||typeof packet.cells!=='object'||Array.isArray(packet.cells))return false;
 if(!Number.isSafeInteger(count)||count<0)return false;
 const seen=new Uint8Array(count);
 let total=0;
 for(const [key,indices] of Object.entries(packet.cells)){
  if(!/^-?\d+:-?\d+$/.test(key)||!Array.isArray(indices))return false;
  for(const i of indices){if(!Number.isInteger(i)||i<0||i>=count)return false;if(!seen[i]){seen[i]=1;total++;}}
 }
 return total===count;
}
// Slots in a validated grid are blocks, then trunks, then building parts.
// Retain the trunk object for rain queries even when the tree is a stump.
export function bindSceneIndex(state){
 const packet=state.collisionPacket;
 const previous=packet&&state.validCollisionPacket===packet?state.obstacles:null;
 state.treeSlots=null;
 if(!packet||!Array.isArray(packet.buildings))return false;
 const slots=new Map(),rows=state.blocks.slice(),fixed=Number.isSafeInteger(packet.treeSlots);
 for(const [index,row] of (state.scenery||[]).entries()){
  if(row.kind!=='tree')continue;
  if(fixed){
   slots.set(row.id,{index,slot:rows.length});
   const old=previous?.[rows.length];
   if(old?.id===row.id&&old.collisionInactive===(row.hp<=0)){
    old.hp=row.hp;rows.push(old);
   }else rows.push({...row,collisionInactive:row.hp<=0});
  }else if(row.hp>0)rows.push(row);
 }
 if(fixed&&slots.size!==packet.treeSlots)return false;
 const count=rows.length+packet.buildings.length;
 if(packet.count!==count||state.validCollisionPacket!==packet&&!validSceneIndex(packet,count))return false;
 // A mixed scenery edit or an HTTP resync can include a tree change
 // without a new grid. In that case also refresh rain and prediction.
 const rebound=previous&&fixed&&rows.some((row,i)=>i>=state.blocks.length&&row!==previous[i]);
 state.validCollisionPacket=packet;
 state.obstacles=rows.concat(packet.buildings);
 // Slot positions remain stable when an entire service building collapses.
 // Keep the worker's immutable baseline intact for both deltas and rebuilds.
 // The six rubble slots are pre-indexed beside the service walls. Only
 // the inactiveServices mask crosses the wire on collapse and rebuild.
 for(let i=rows.length;i<count;i++){
  const p=state.obstacles[i];
  if(p.rubbleFor&&!packet.inactiveServices?.includes(p.rubbleFor))
   state.obstacles[i]={id:p.id,bounds:p.bounds,hp:0,collisionInactive:true};
 }
 if(packet.inactiveServices?.length){
  for(let i=rows.length;i<count;i++){
   const part=state.obstacles[i];
   if(part.collisionInactive||!/^(hospital:|hospital-module:|hospital-interior:|fuel:)/.test(part.id))continue;
   if(packet.inactiveServices.includes(servicePartGroup(part))){
    const old=previous?.[i];
    state.obstacles[i]=old?.id===part.id&&old.collisionInactive?old:
     {id:part.id,bounds:part.bounds,hp:0,collisionInactive:true};
   }
  }
 }
 state.obstacles.spatial=rebound?{...packet}:previous?.spatial||packet;
 if(rebound)state.weatherCollisionPacket=null;
 if(fixed)state.treeSlots=slots;
 return true;
}

export function updateTreeSlots(state,trees){
 let changed=false;
 for(const row of trees){
  const {index,slot}=state.treeSlots.get(row.id),trunk=state.obstacles[slot];
  state.scenery[index]=row;
  if(trunk.collisionInactive!==(row.hp<=0))changed=true;
  trunk.hp=row.hp;trunk.collisionInactive=row.hp<=0;
 }
 // Retire stale prediction replies and local contact caches, sharing the
 // unchanged grid arrays. Cosmetic damage retains the current replay.
 if(changed)state.obstacles.spatial={...state.collisionPacket};
 return changed;
}
// Most walking, vehicle camera and ray queries stay inside the same 8m
// spatial cells for dozens of frames. Cache immutable *indices*, not object
// snapshots: live HP/door edits still read the current geometry from rows.
const candidateIndexCache=new WeakMap();
export function sceneCandidates(rows,minX,minZ,maxX,maxZ){
 const p=rows.spatial;
 const activeRows=()=>{if(!rows.some(r=>r.collisionInactive))return rows;const active=rows.filter(r=>!r.collisionInactive);active.terrain=rows.terrain;return active;};
 if(!p||![minX,minZ,maxX,maxZ].every(Number.isFinite))return activeRows();
 const x0=Math.floor(minX/p.cellSize),x1=Math.floor(maxX/p.cellSize),z0=Math.floor(minZ/p.cellSize),z1=Math.floor(maxZ/p.cellSize);
 // Preserve full-scene fallback, correct near-edge queries and source order.
 if(x1<x0||z1<z0||(x1-x0+1)*(z1-z0+1)>64)return activeRows();
 let cache=candidateIndexCache.get(rows);
 if(!cache||cache.packet!==p||cache.cells!==p.cells||cache.epoch!==p.epoch||cache.count!==rows.length){
  cache={packet:p,cells:p.cells,epoch:p.epoch,count:rows.length,queries:new Map()};
  candidateIndexCache.set(rows,cache);
 }
 const key=x0+':'+z0+':'+x1+':'+z1;
 let indices=cache.queries.get(key);
 if(!indices){
  const found=new Set();
  for(let x=x0;x<=x1;x++)for(let z=z0;z<=z1;z++){
   const cell=x+':'+z;
   if(Object.hasOwn(p.cells,cell))for(const i of p.cells[cell])found.add(i);
  }
  indices=[...found].sort((a,b)=>a-b);
  // A bounded LRU: large walks cannot indefinitely retain every visited
  // hospital corridor. Re-entering a cell recomputes exact candidates.
  if(cache.queries.size>=96)cache.queries.delete(cache.queries.keys().next().value);
  cache.queries.set(key,indices);
 }else{
  cache.queries.delete(key);
  cache.queries.set(key,indices);
 }
 const result=indices.map(i=>rows[i]).filter(r=>r&&!r.collisionInactive);result.terrain=rows.terrain;return result;
}
export function freeNearbyObstacles(rows,x,z,radius){return sceneCandidates(rows,x-radius,z-radius,x+radius,z+radius);}
export function freeRay(origin,direction,blocks,limit=layout.reach,includeDestroyed=false,terrain=blocks.terrain,ignoreId=null){
 let best=null;
 const consider=(hit,id=null)=>{if(hit&&hit.dist>=0&&(!best||hit.dist<best.dist))best={...hit,id};};
 const end=origin.map((v,i)=>v+direction[i]*limit);
 const candidates=sceneCandidates(blocks,Math.min(origin[0],end[0])-.001,Math.min(origin[2],end[2])-.001,Math.max(origin[0],end[0])+.001,Math.max(origin[2],end[2])+.001);
 const lo=origin.map((v,i)=>Math.min(v,end[i])-.001),hi=origin.map((v,i)=>Math.max(v,end[i])+.001);
 for(const block of candidates){
  if(ignoreId!==null&&block.id===ignoreId)continue;
  if(!includeDestroyed&&(block.hp??100)<=0)continue;
  // A grid column can contain every floor of a building. Reject entire
  // groups away from this camera or shot segment before testing pieces.
  if(block.bounds){
   const [b,s]=block.bounds;
   if(b[1]>hi[1]||b[1]+s[1]<lo[1]||b[0]>hi[0]||b[0]+s[0]<lo[0]||b[2]>hi[2]||b[2]+s[2]<lo[2])continue;
  }
  consider((block.poly||block.pieces)?villagePrismRay(origin,direction,block,limit):freeRayBox(origin,direction,...freeBox(block),limit),block.id);
 }
 const groundHit=terrainRay(terrain,origin,direction,Math.min(limit,best?.dist??limit));
 consider(groundHit);
 // Rays, including the chase camera, reach the actual cliff. The
 // construction grid stays on the original square heightfield.
 for(let i=0;i<3;i++)for(const side of [-1,1]){
  if(i===1&&(side>0||terrain))continue; // The heightfield replaces the old flat ground.
  const plane=i===1?0:side<0?-H:i===0?EAST:SOUTH,d=direction[i];
  if(Math.abs(d)<1e-9||side*d<=0)continue;
  const t=(plane-origin[i])/d;if(t<0||t>limit)continue;
  const p=origin.map((o,j)=>o+direction[j]*t);
  if(p[0]<-H-.001||p[0]>EAST+.001||p[2]<-H-.001||p[2]>SOUTH+.001||p[1]<-6||p[1]>Y+.001)continue;
  const normal=[0,0,0];normal[i]=-side;consider({dist:t,normal,point:p});
 }
 return best;
}
export function freePlacement(hit,dims,blocks,players=[]){
 if(!hit)return null;
 const axis=hit.normal.reduce((best,v,i)=>Math.abs(v)>Math.abs(hit.normal[best])?i:best,0);
 if(axis<0)return null;
 const cell=hit.point.map((v,i)=>i===axis?Math.round(v/G)-(hit.normal[i]<0?dims[i]:0):Math.floor(v/G-dims[i]/2+.5));
 if(hit.terrain&&blocks.terrain){const p=cell.map(v=>v*G),s=dims.map(v=>v*G);cell[1]=Math.ceil((terrainMaxHeight(blocks.terrain,p,s)-1e-6)/G);}
 if(!validFreeGrid(cell,dims))return null;
 const min=cell.map(x=>x*G),size=dims.map(x=>x*G);
 if(min[1]+.002<terrainMaxHeight(blocks.terrain,min,size))return null;
 if(blocks.some(b=>(b.poly||b.pieces)?villagePrismOverlap(min,size,b):freeOverlap(min,size,...freeBox(b))))return null;
 if(players.some(p=>freeOverlap(min,size,[p[0]-.28,p[1]+.015,p[2]-.28],[.56,1.6,.56])))return null;
 return {cell,dims:[...dims]};
}
// Models have independent metric sizes and poses; only construction blocks snap.
export function freeModelPlacement(p,extent,rotation,blocks,players=[]){
 if(!Array.isArray(p)||p.length!==3||!p.every(Number.isFinite)||!Number.isFinite(extent)||extent<.1||extent>4||![0,90,180,270].includes(rotation))return null;
 const pose={p:p.map(v=>Math.round(v*10000)/10000),extent:Math.round(extent*100)/100,rotation};
 const [min,size]=freeBox({pose});
 if(min.some((v,i)=>v<[-H,0,-H][i]-.000001||v+size[i]>[H,Y,H][i]+.000001)||freeOverlap(min,size,[-3,0,H-6],[6,Y,6]))return null;
 if(min[1]+.002<terrainMaxHeight(blocks.terrain,min,size))return null;
 if(blocks.some(b=>(b.poly||b.pieces)?villagePrismOverlap(min,size,b):freeOverlap(min,size,...freeBox(b))))return null;
 if(players.some(p=>freeOverlap(min,size,[p[0]-.28,p[1]+.015,p[2]-.28],[.56,1.6,.56])))return null;
 return {pose};
}
export function freeExitAt(origin,direction,damage){
 if(direction[2]<=1e-8||damage?.[HARBOR_HOTEL.damageId]===0)return false;
 const t=(HARBOR_HOTEL.doorZ-.08-origin[2])/direction[2];
 const y=origin[1]+direction[1]*t;
 return t>=0&&t<=3.2&&Math.abs(origin[0]+direction[0]*t-HARBOR_HOTEL.x)<=HARBOR_HOTEL.doorWidth/2&&y>=0&&y<=2.65;
}
export function freeSecretDoorAt(origin,direction,blocks=[]){
 if(direction[2]>=-1e-8)return false;
 const t=(-H-origin[2])/direction[2],x=origin[0]+direction[0]*t,y=origin[1]+direction[1]*t;
 if(t<0||t>2.8||Math.abs(x-ICE_GATE.x)>ICE_GATE.width/2||y<0||y>ICE_GATE.height)return false;
 const hit=freeRay(origin,direction,blocks,2.8);
 return !!hit&&hit.id===null&&hit.normal[2]===1;
}
export function freeBlocked(blocks,x,y,z,height=1.6){
 if(x<-H+.28||x>EAST-.28||z<-H+.28||z>SOUTH-.28||y+height>Y+.001||y<terrainHeight(blocks.terrain,x,z)-.025)return true;
 const min=[x-.25,y+.015,z-.25],size=[.5,height-.015,.5];return freeNearbyObstacles(blocks,x,z,.30).some(b=>(b.hp??100)>0&&walkerPrismOverlap(min,size,b.bounds?b:{bounds:freeBox(b)}));
}
export function freeGround(blocks,x,y,z){
 let ground=terrainHeight(blocks.terrain,x,z);
 for(const b of freeNearbyObstacles(blocks,x,z,.30)){if((b.hp??100)<=0)continue;if(b.constructionTile){ground=Math.max(ground,constructionSupport(b,x,z,y));continue;}if(b.stairAxis!==undefined){ground=Math.max(ground,stairSurface(b,x,z,y));continue;}if(b.nativeFloor){
   const top=b.bounds[0][1]+b.bounds[1][1];
   // Centre-foot support, matching the server and stair treads. Do not
   // extend the landing a whole body radius over the next lower step.
   if(top<=y+.025&&villagePrismOverlap([x-.008,top-.01,z-.008],[.016,.02,.016],b))ground=Math.max(ground,top);
   continue;
  }if(b.poly||b.pieces){ground=Math.max(ground,villagePrismTop(b,x,y,z));continue;}const [min,s]=freeBox(b),top=min[1]+s[1];
  if(top<=y+.025&&x>min[0]-.25&&x<min[0]+s[0]+.25&&z>min[2]-.25&&z<min[2]+s[2]+.25)ground=Math.max(ground,top);
 }
 return ground;
}
function textSprite(value,width=1.5,height=.4){
 const c=document.createElement('canvas');c.width=512;c.height=128;const ctx=c.getContext('2d');
 ctx.fillStyle='#253644';ctx.fillRect(0,0,512,128);ctx.strokeStyle='#89b9c1';ctx.lineWidth=4;ctx.strokeRect(3,3,506,122);ctx.fillStyle='#fff';ctx.font='600 50px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(String(value),256,64,470);
 const tex=new THREE.CanvasTexture(c);tex.colorSpace=THREE.SRGBColorSpace;
 const sprite=new THREE.Sprite(new THREE.SpriteMaterial({map:tex,depthTest:true}));sprite.scale.set(width,height,1);sprite.raycast=()=>{};return sprite;
}
// The old southern boundary is now the approach road to the harbor.
function hotelRoadGate(scene,box){
 const steel=new THREE.MeshStandardMaterial({color:0x58646c,metalness:.45,roughness:.58});
 const concrete=new THREE.MeshStandardMaterial({color:0xaaaaa4,roughness:.9});
 for(const side of [-1,1]){
  box([side*4.35,2.7,H],[.17,5.4,.22],steel);
  box([side*4.35,.31,H],[.48,.62,.56],concrete);
 }
 box([0,5.3,H],[8.95,.28,.28],steel);
 const geometry=new THREE.PlaneGeometry(5.2,1.3);
 for(const side of [-1,1]){
  const canvas=document.createElement('canvas');canvas.width=768;canvas.height=192;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#144278';ctx.fillRect(0,0,768,192);
  ctx.strokeStyle='#f8fcff';ctx.lineWidth=7;ctx.strokeRect(7,7,754,178);
  ctx.lineWidth=15;ctx.beginPath();ctx.moveTo(81,154);ctx.lineTo(81,39);
  ctx.moveTo(41,81);ctx.lineTo(81,39);ctx.lineTo(121,81);ctx.stroke();
  ctx.fillStyle='#f8fcff';ctx.font='bold 80px system-ui';ctx.fillText(side<0?'Hafenviertel':'Zentrum',165,92,555);
  ctx.font='600 51px system-ui';ctx.fillText(side<0?'Hotel Hafenblick':'Flughafen',168,157);
  const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;
  const sign=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({map,toneMapped:false}));
  sign.position.set(0,5.3,H+side*.16);sign.rotation.y=side<0?Math.PI:0;scene.add(sign);
 }
}
// One virtual solar cycle, phase 0 = midnight, 0.5 = noon.
// Constant palettes and per-view scratch keep sky/weather updates from
// allocating many THREE.Color/Vector3 objects at 60/120 display fps.
const SKY_PALETTE={
 topNight:new THREE.Color(0x08142f),topDay:new THREE.Color(0x6691c0),
 horizonNight:new THREE.Color(0x15233c),horizonDay:new THREE.Color(0xd3dfeb),
 dusk:new THREE.Color(0xf5a06b),
 overcastNight:new THREE.Color(0x142338),overcastDay:new THREE.Color(0x7b8999),
 overcastHorizonNight:new THREE.Color(0x1c2636),overcastHorizonDay:new THREE.Color(0x9da9b3),
 flash:new THREE.Color(0xd5e7ff),horizonFlash:new THREE.Color(0xe0ecff),
 sunDay:new THREE.Color(0xfff4dc),sunDusk:new THREE.Color(0xffa76b),
 hemiNight:new THREE.Color(0x99b3ec),hemiDay:new THREE.Color(0xdce9ff)
};
export function freeSkyState(phase){
 const angle=(phase-.25)*Math.PI*2,elevation=Math.sin(angle);
 const day=Math.max(0,Math.min(1,(elevation+.12)/.42));
 const twilight=Math.max(0,1-Math.abs(elevation)/.20);
 return {direction:[Math.cos(angle),elevation,.18],day,twilight,night:1-day};
}
function terrainRandom(seed){
 let s=seed>>>0;return ()=>{s=(Math.imul(1664525,s)+1013904223)>>>0;return s/4294967296;};
}
function terrainNoise(nx,ny,random){
 const f=Float32Array.from({length:nx*ny},()=>random());
 return (u,v)=>{const x=u*nx,y=v*ny,i=Math.floor(x),j=Math.floor(y),a=x-i,b=y-j,aa=a*a*(3-2*a),bb=b*b*(3-2*b);
 const at=(p,q)=>f[((q%ny+ny)%ny)*nx+(p%nx+nx)%nx];
 return (at(i,j)*(1-aa)+at(i+1,j)*aa)*(1-bb)+(at(i,j+1)*(1-aa)+at(i+1,j+1)*aa)*bb;};
}
function terrainTexture(grass){
 const random=terrainRandom(grass?31557:48213),n=512,c=document.createElement('canvas');c.width=c.height=n;
 const ctx=c.getContext('2d'),a=terrainNoise(7,grass?7:3,random),b=terrainNoise(46,grass?46:7,random),f=terrainNoise(96,96,random),img=ctx.createImageData(n,n);
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
 const u=x/n,v=y/n,A=a(u,v),B=b(u,v),F=f(u,v),grain=(random()-.5)*18,i=(y*n+x)*4;
 const shade=grass?24*(A-.5)+30*(B-.5)+28*(F-.5)+grain:31*(A-.5)+20*(F-.5)+grain*.36-Math.pow(Math.max(0,1-Math.abs(B-.48)*9),3)*38;
 img.data[i]=(grass?76:203)+shade;img.data[i+1]=(grass?112:224)+shade*(grass?1:.88);img.data[i+2]=(grass?43:237)+shade*.65;img.data[i+3]=255;
 }
 ctx.putImageData(img,0,0);
 if(grass){for(const color of ['rgba(33,57,20,.36)','rgba(129,157,65,.38)','rgba(89,124,43,.48)']){ctx.strokeStyle=color;ctx.lineWidth=.75;ctx.beginPath();for(let i=0;i<4200;i++){const x=random()*n,y=random()*n;ctx.moveTo(x,y);ctx.lineTo(x+(random()-.5)*3,y-1-random()*4);}ctx.stroke();}}
 const tex=new THREE.CanvasTexture(c);tex.colorSpace=THREE.SRGBColorSpace;tex.wrapS=tex.wrapT=THREE.RepeatWrapping;tex.anisotropy=4;return tex;
}
function grassSurface(){
 const geometry=new THREE.PlaneGeometry(2*H,2*H,36,36);geometry.rotateX(-Math.PI/2);
 const p=geometry.attributes.position,colors=[];
 for(let i=0;i<p.count;i++){const x=p.getX(i),z=p.getZ(i),v=.87+.08*Math.sin(x*.052+Math.cos(z*.041))+.05*Math.cos(z*.073-x*.036);colors.push(v,Math.min(1,v+.035),v*.92);}
 geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
 const map=terrainTexture(true);map.repeat.set(2*H/5,2*H/5);
 const ground=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({map,vertexColors:true,roughness:1}));ground.receiveShadow=true;return ground;
}
export function freeIceCliffData(side){
 // The south mesh rotates by pi, so its extension runs along local -X.
 // Keep the original three-metre spacing at the ice gate and waterfall.
 const start=-(side===2?EAST:side===3?SOUTH:H)-6,end=(side===0?EAST:side===1?SOUTH:H)+6;
 const segments=Math.ceil((end-start)/3),stride=segments+1,positions=[],uvs=[],colors=[],indices=[];
 for(let row=0;row<6;row++)for(let i=0;i<=segments;i++){
 const x=start+(end-start)*i/segments,t=x*.19+side*2.71,peak=Y+7+3.2*Math.sin(t*.47)+2.4*Math.sin(t*1.43)+1.3*Math.cos(t*2.78),y=[-6,3,8,15,Y,peak][row];
 const relief=row<2?0:row<5?.06*(1+Math.sin(t*1.9+row*.85)):1.5+1.3*(1+Math.sin(t*.73));
 positions.push(x,y,-relief);uvs.push(x/9,y/9);
 const tint=.91+.06*Math.sin(t*.98+row*.61)+.035*Math.cos(t*2.3-row*.84);colors.push(tint*.96,Math.min(1,tint+.015),Math.min(1,tint+.055));
 }
 for(let row=0;row<5;row++)for(let i=0;i<segments;i++){const a=row*stride+i,b=a+1,c=a+stride,d=c+1;indices.push(a,b,c,b,d,c);}
 return {positions,uvs,colors,indices};
}
function iceCliff(side,material){
 const d=freeIceCliffData(side),geometry=new THREE.BufferGeometry();
 for(const [k,v,n] of [['position',d.positions,3],['uv',d.uvs,2],['color',d.colors,3]])geometry.setAttribute(k,new THREE.Float32BufferAttribute(v,n));
 geometry.setIndex(d.indices);geometry.computeVertexNormals();geometry.computeBoundingSphere();
 const mesh=new THREE.Mesh(geometry,material),[x,z,angle]=[[0,-H,0],[EAST,0,-Math.PI/2],[0,SOUTH,Math.PI],[-H,0,Math.PI/2]][side];
 mesh.position.set(x,0,z);mesh.rotation.y=angle;mesh.castShadow=true;mesh.receiveShadow=true;return mesh;
}
function iceGate(scene,box,map){
 const {x,width,height}=ICE_GATE,z=-H+.028,geometry=new THREE.PlaneGeometry(width,height),uv=geometry.attributes.uv;
 for(let i=0;i<uv.count;i++)uv.setXY(i,(x+(uv.getX(i)-.5)*width)/9,uv.getY(i)*height/9);
 const panel=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({map,color:0xe1eaf0,roughness:.93}));panel.position.set(x,height/2,z);scene.add(panel);
 const seam=new THREE.MeshStandardMaterial({color:0x849da9,roughness:1});
 for(const side of [-1,1])box([x+side*width/2,height/2,z+.01],[.028,height,.022],seam);
 box([x,height,z+.01],[width+.028,.028,.022],seam);box([x+width*.34,1.18,z+.015],[.032,.16,.024],seam);
}
// Presentation budgets only; no effect on authoritative simulation.
export const WORLD_PERFORMANCE_PROFILES=Object.freeze([
 Object.freeze({name:'Performance',resolution:.72,maxPixels:950000,fogNear:72,fogFar:110,treeDetailRadius:50,treeImpostorRadius:74,effectRadius:75,npcRadius:90,npcHighRadius:19,npcHighCount:2,shadowActorRadius:16,shadowHz:5,carHigh:12,carMid:30,carRadius:120,driverRadius:14,vegetation:.72,rain:.45,reflections:false,nearPose:1/30}),
 Object.freeze({name:'Ausgewogen',resolution:.88,maxPixels:1600000,fogNear:88,fogFar:128,treeDetailRadius:60,treeImpostorRadius:85,effectRadius:85,npcRadius:105,npcHighRadius:30,npcHighCount:4,shadowActorRadius:24,shadowHz:8,carHigh:19,carMid:48,carRadius:120,driverRadius:22,vegetation:.88,rain:.7,reflections:true,nearPose:1/30}),
 Object.freeze({name:'Details',resolution:1,maxPixels:2500000,fogNear:100,fogFar:145,treeDetailRadius:76,treeImpostorRadius:105,effectRadius:95,npcRadius:120,npcHighRadius:42,npcHighCount:6,shadowActorRadius:34,shadowHz:15,carHigh:28,carMid:68,carRadius:120,driverRadius:28,vegetation:1,rain:1,reflections:true,nearPose:0})
]);
// The camera clips distant geometry; fog alone doesn't save draw work.
export function worldViewRange(profile,rain=0,scoped=false,altitude=0,z=0,storm=0){
 const unit=value=>Math.max(0,Math.min(1,Number.isFinite(value)?value:0));
 const wet=unit(rain),heavy=unit(storm);
 if(scoped)return {far:330,fogNear:150-100*wet,fogFar:310-195*wet,radius:345,landscapeRadius:345,effectRadius:310-195*wet,skyScale:.75,scoped:true};
 // Keep nearby actors, service buildings, vegetation and shadows at their
 // established budgets. Only the distant scenery gets a longer horizon.
 const t=unit((z-165)/70),coast=t*t*(3-2*t)*(1-wet)*(profile.reflections===false ? .65 : 1);
 const rise=Math.max(0,Number.isFinite(altitude)?altitude-Y:0),extra=1.2*rise+60*coast;
 const dryNear=profile.fogNear??88,dryFar=profile.fogFar??128;
 const fogNear=dryNear*(1-.30*wet-.12*heavy)+.76*rise+40*coast;
 const fogFar=dryFar*(1-.25*wet-.12*heavy)+extra;
 const far=Math.max(130,dryFar+12)+extra;
 return {far,fogNear,fogFar,radius:125,
  landscapeRadius:Math.max(125,Math.min(205,Math.ceil((fogFar*1.25+12)/16)*16)),
  effectRadius:(profile.effectRadius??85)*(1-.32*wet)+extra,skyScale:Math.min(.37+extra/420,(Math.min(far,Math.ceil(fogFar)+6)-8)/420),scoped:false};
}
// Three's fog uses view-space depth, just like the camera far plane.
// Leave a buffer behind the opaque haze. Streaming, shadows, simulation
// and scoped visibility keep their existing ranges.
// Avatar downloads are not a world-geometry dependency: every free-world
// person already has an articulated, visible streaming body. Failed downloads
// must not strand the player in the hotel.
export function foregroundAvatarStatus(actor){
 const u=actor.g.userData;
 if(u.realisticStatus==='ready')return 'ready';
 if(u.realisticStatus==='fallback'&&u.body?.visible)return 'ready-deferred';
 return 'loading';
}
export function worldRenderFar(view){
 return view.scoped?view.far:Math.min(view.far,Math.ceil(view.fogFar)+6);
}
// Stable driving profiles bound expensive visual work without unloading
// original models, changing world geometry or weakening physics.
const DRIVING_PROFILES=new WeakMap();
export function drivingWorldProfile(profile){
 let result=DRIVING_PROFILES.get(profile);
 if(!result){
  result=Object.freeze({...profile,name:profile.name+' · Fahren',resolution:Math.min(profile.resolution,.88),
   maxPixels:Math.min(profile.maxPixels,1600000),shadowHz:Math.min(profile.shadowHz,4),
   npcRadius:Math.min(profile.npcRadius,100),driverRadius:Math.min(profile.driverRadius,22),
   nearPose:Math.max(profile.nearPose,1/30)});
  DRIVING_PROFILES.set(profile,result);
 }
 return result;
}
export class WorldPerformance{
 constructor(maxTier=2){this.maxTier=Math.max(0,Math.min(2,maxTier|0));this.tier=Math.min(1,this.maxTier);this.fps=0;this.ms=0;this.peakMs=0;this.lastStallMs=0;this.stalls=0;this.holdMs=0;this.resetWindow();}
 get profile(){return WORLD_PERFORMANCE_PROFILES[this.tier];}
 resetWindow(){this.elapsed=0;this.frames=0;this.slow=0;this.fast=0;}
 sample(ms){
  if(!Number.isFinite(ms)||ms<=0){this.resetWindow();return this.profile;}
  // A single long frame is more disruptive than a low average frame rate.
  // Never discard a visible >1 s stall; avoid bouncing back into heavy LODs.
  this.peakMs=Math.max(this.peakMs,ms);
  if(ms>=100){
   this.stalls++;this.lastStallMs=ms;this.tier=0;this.holdMs=20000;
   this.resetWindow();return this.profile;
  }
  this.holdMs=Math.max(0,this.holdMs-ms);
  this.elapsed+=ms;this.frames++;
  if(this.elapsed<1000)return this.profile;
  this.ms=this.elapsed/this.frames;this.fps=1000/this.ms;
  if(this.fps<36){this.slow++;this.fast=0;}
  else if(this.fps>=53){this.fast++;this.slow=0;}
  else{this.slow=0;this.fast=0;}
  this.elapsed=0;this.frames=0;
  if(this.slow>=2&&this.tier>0){this.tier--;this.resetWindow();}
  else if(this.fast>=8&&this.holdMs===0&&this.tier<this.maxTier){this.tier++;this.resetWindow();}
  return this.profile;
 }
}
// Resident NPCs have their own bounded, stable asset budget. Graphics
// performance tiers no longer replace them with procedural distance figures.
const NPC_MODEL_RETENTION_RADIUS=128; // widest normal NPC visibility (120 m) + margin
const NPC_MODEL_RELEASE_MS=8000;
const RESIDENT_MODEL_BUDGET=45,PEER_MODEL_BUDGET=6;
// Life, position, movement and routine changes are not model identities.
export function peerAppearance(p){
 return JSON.stringify([p.nickname,normalizeCharacter(p.avatar),p.slot<0?p.avatar?.npcAddon:null,p.slot<0?p.avatar?.beachOutfit:null,p.staffRole||null,p.eventRole||null,p.maintenanceRole||null,p.builderRole||null]);
}
export function selectDetailedActors(actors,player,profile){
 const admissionRadius=Math.min(NPC_MODEL_RETENTION_RADIUS,Math.max(65,profile.npcRadius??65)+8);
 const distance=a=>Math.hypot(a.target.position[0]-player.x,a.target.position[2]-player.z);
 const resident=a=>a.target.slot<0;
 const mechanic=a=>resident(a)&&!!a.target.maintenanceRole;
 const retained=a=>a.detail&&distance(a)<=NPC_MODEL_RETENTION_RADIUS&&['ready','loading'].includes(a.g?.userData?.realisticStatus);
 // The two dedicated mechanics must not wait behind 41 retained residents.
 // Keep those original models resident and reserve two bounded crew slots.
 const crew=actors.filter(a=>mechanic(a)&&(retained(a)||!a.target.dead&&distance(a)<=admissionRadius))
  .sort((a,b)=>Number(retained(b))-Number(retained(a))||distance(a)-distance(b)).slice(0,2);
 // Keep a separate bounded pair available while both mechanics are on duty.
 const builders=actors.filter(a=>resident(a)&&a.target.builderRole&&!mechanic(a)&&(retained(a)||!a.target.dead&&distance(a)<=admissionRadius))
  .sort((a,b)=>Number(retained(b))-Number(retained(a))||distance(a)-distance(b)).slice(0,2);
 const residents=actors.filter(a=>resident(a)&&!mechanic(a)&&!a.target.builderRole&&(retained(a)||!a.target.dead&&distance(a)<=admissionRadius))
  .sort((a,b)=>(distance(a)-(retained(a)?8:0))-(distance(b)-(retained(b)?8:0))).slice(0,41);
 const peers=actors.filter(a=>!resident(a)&&!a.target.dead&&distance(a)<=Math.max(65,profile.npcHighRadius)+(a.detail?8:0))
  .map(a=>({a,score:distance(a)-(a.detail?5:0)})).sort((a,b)=>a.score-b.score)
  .slice(0,profile.npcHighCount).map(({a})=>a);
 return [...crew,...builders,...residents,...peers];
}
export function worldPixelRatio(width,height,base,profile){
 return Math.max(.45,Math.min(base*profile.resolution,Math.sqrt(profile.maxPixels/Math.max(1,width*height))));
}

// One sculpted sole, mirrored on the other foot. A narrow pushed-up rim,
// separated heel, arched instep and chevron lugs read at different distances.
function bootImprintTexture(){
 const width=64,height=128,pixels=new Uint8Array(width*height*4),noise=terrainRandom(73517);
 for(let j=0;j<height;j++)for(let i=0;i<width;i++){
  const y=(j+.5)/height,x=(i+.5)/width-.5,grain=noise()-.5;
  const arch=Math.exp(-((y-.406)**2)/.013);
  const lateral=x-.055*arch+.048*(y-.52);
  const edge=Math.abs(lateral)-.353+.082*arch-.036*Math.sin((y-.35)*6);
  const toe=Math.hypot((x+.036)*.52,y-.76)-.185;
  const heel=Math.hypot(x*.52,y-.205)-.153;
  const d=Math.max(edge*.52,y>.76?toe:y<.205?heel:-1)+grain*.008;
  if(d>.039)continue;
  const chevron=(y+.095*Math.abs(lateral))*.99;
  const lug=chevron%.063<.042&&Math.abs(lateral)>.035&&Math.abs(y-.36)>.052;
  const tread=Math.abs(lateral)>.245?y%.069<.046:lug;
  const rim=Math.max(0,1-Math.abs(d-.009)/.023);
  const bevel=Math.max(0,1-Math.abs(d+.019)/.022);
  const pressure=Math.min(1,Math.max(0,.52+Math.abs(y-.41)*2-.28*arch));
  const shade=Math.min(238,Math.max(42,148-(tread?48:0)-bevel*33+rim*105+grain*37));
  const k=(j*width+i)*4;
  pixels[k]=shade-14;pixels[k+1]=shade;pixels[k+2]=shade+16;
  pixels[k+3]=Math.round(215*pressure*Math.min(1,(.039-d)/.03));
 }
 const map=new THREE.DataTexture(pixels,width,height,THREE.RGBAFormat);
 map.colorSpace=THREE.SRGBColorSpace;map.generateMipmaps=true;
 map.minFilter=THREE.LinearMipmapLinearFilter;map.magFilter=THREE.LinearFilter;map.needsUpdate=true;
 return map;
}

// A single pooled draw for local, multiplayer and nearby pedestrian prints.
// Only a planted foot samples the surface or writes geometry. Age and thaw
// are uniforms, so fading a crowded trail costs no per-step geometry updates.
export class SnowFootprints{
 constructor(scene,capacity=192){
  this.capacity=capacity;this.samples=new Map();this.frame=0;this.clock={value:0};this.cover={value:0};
  this.geometry=new THREE.BufferGeometry();
  this.positions=new Float32Array(capacity*12);this.birth=new Float32Array(capacity*4);
  const uv=new Float32Array(capacity*8),indices=[];
  for(let i=0;i<capacity;i++){
   const j=i*4;indices.push(j,j+1,j+2,j+2,j+1,j+3);
   uv.set([0,0,1,0,0,1,1,1],i*8);
  }
  this.geometry.setIndex(indices);this.geometry.setAttribute('uv',new THREE.BufferAttribute(uv,2));
  this.geometry.setAttribute('position',new THREE.BufferAttribute(this.positions,3).setUsage(THREE.DynamicDrawUsage));
  this.geometry.setAttribute('footTime',new THREE.BufferAttribute(this.birth,1).setUsage(THREE.DynamicDrawUsage));
  const material=new THREE.MeshBasicMaterial({map:bootImprintTexture(),transparent:true,depthWrite:false,
   polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2});
  material.onBeforeCompile=shader=>{
   shader.uniforms.footClock=this.clock;shader.uniforms.footCover=this.cover;
   shader.vertexShader='attribute float footTime; varying float soleTime;\n'+shader.vertexShader.replace(
    '#include <uv_vertex>','#include <uv_vertex>\nsoleTime=abs(footTime);if(footTime<0.0)vMapUv.x=1.0-vMapUv.x;');
   shader.fragmentShader='uniform float footClock,footCover; varying float soleTime;\n'+shader.fragmentShader.replace(
    '#include <map_fragment>',`#include <map_fragment>
     diffuseColor.a*=smoothstep(.06,.48,footCover)*(1.0-smoothstep(9.,25.,footClock-soleTime));
     if(diffuseColor.a<.01)discard;`);
  };
  this.mesh=new THREE.Mesh(this.geometry,material);this.mesh.name='Snow boot impressions';
  this.mesh.renderOrder=3;this.mesh.frustumCulled=false;this.mesh.userData.noImpact=true;
  this.mesh.userData.prepareWeather=true;
  scene.add(this.mesh);this.clear();
 }
 clear(){
  this.samples.clear();this.count=this.cursor=0;this.clock.value=1;this.mesh.visible=false;
  this.geometry.setDrawRange(0,0);this.active=false;this.terrain=this.shelter=this.surfaces=null;
 }
 begin(dt,weather,terrain,shelter,surfaces){
  this.frame++;this.cover.value=weather?.cover||0;
  if(this.cover.value<.08){if(this.active)this.clear();return false;}
  this.active=true;this.terrain=terrain;this.shelter=shelter;this.surfaces=surfaces;
  this.dt=dt;this.clock.value+=dt*(1+.65*(weather.snow||0)+2*(weather.rain||0));
  if(this.count&&this.clock.value-this.last>=25){this.count=this.cursor=0;this.mesh.visible=false;this.geometry.setDrawRange(0,0);}
  return true;
 }
 walk(key,pos,yaw,stance='walk',grounded=true){
  if(!this.active||!grounded||this.dt<=0)return;
  const x=pos.x,y=pos.y,z=pos.z;
  let a=this.samples.get(key);
  if(!a){
   if(key!=='local'&&this.samples.size>=48)return;
   a={frame:-1};this.samples.set(key,a);
  }
  const dx=x-a.x,dz=z-a.z,dist=Math.hypot(dx,dz);
  if(a.frame!==this.frame-1||dist>Math.min(1.2,.35+this.dt*9)||Math.abs(y-a.y)>.36){
   a.side=1;a.travel=0;a.stride=.32;
  }else if(dist>.0005){
   a.travel+=dist;
   if(a.travel>=a.stride){
    const back=dx*Math.sin(yaw)+dz*Math.cos(yaw)>0;
    const direction=Math.atan2(back?dx:-dx,back?dz:-dz);
    this.plant(x,y,z,direction,a.side);
    a.travel=Math.min(.18,a.travel-a.stride);a.side=-a.side;
    a.stride=(stance==='sprint'?.86:stance==='crouch'?.39:.61)+.036*Math.sin(this.cursor*2.39);
   }
  }
  a.frame=this.frame;a.x=x;a.y=y;a.z=z;
 }
 height(x,z){
  return this.surfaces?.surfaceHeight?this.surfaces.surfaceHeight(x,z):terrainHeight(this.terrain,x,z);
 }
 plant(x,y,z,yaw,side){
  x+=side*.094*Math.cos(yaw);z-=side*.094*Math.sin(yaw);
  const ground=this.height(x,z);
  if(Math.abs(y-ground)>.16||terrainWater(this.terrain,x,z)>0||this.shelter?.height(x,z,true)>ground+.32)return;
  const angle=yaw-side*.087+.026*Math.sin(this.cursor*3.79),c=Math.cos(angle),s=Math.sin(angle);
  const slot=this.cursor%this.capacity;
  for(let i=0;i<4;i++){
   const u=i%2?.081:-.081,v=i<2?.166:-.166;
   const px=x+c*u+s*v,pz=z-s*u+c*v,at=slot*12+i*3;
   this.positions[at]=px;this.positions[at+1]=this.height(px,pz)+.009;this.positions[at+2]=pz;
   this.birth[slot*4+i]=side*this.clock.value;
  }
  this.cursor++;this.last=this.clock.value;this.count=Math.min(this.count+1,this.capacity);
  this.mesh.visible=true;this.geometry.setDrawRange(0,this.count*6);
  this.geometry.attributes.position.needsUpdate=this.geometry.attributes.footTime.needsUpdate=true;
 }
 end(){
  if(this.active&&this.frame%60===0)for(const [key,a] of this.samples)if(a.frame!==this.frame)this.samples.delete(key);
 }
}

// The server already swept this displacement. Interpolate only the visible
// transition from the old feet to that destination. Never accumulate force
// or integrate through obstacles on the client.
function beginHitMotion(a,p,now){
 const delta=p.hitDisplacement;
 if(!Array.isArray(delta)||delta.length!==3||!delta.every(Number.isFinite)||!delta.some(Boolean))return null;
 const duration=.13+.22*Math.max(0,Math.min(1,p.hitStrength||0));
 const age=Math.max(0,p.hitAge??p.deadAge??Infinity);
 if(age>=duration)return null;
 const start=p.position.map((v,i)=>v-delta[i]);
 const from=a.g.position;
 // Rapid successive impacts can arrive before the first one has settled.
 if(a.push&&from.distanceToSquared(new THREE.Vector3(...start))<.25)from.toArray(start);
 return {start,at:now-age*1000,duration};
}
function stepHitMotion(a,now){
 const push=a.push;
 if(!push)return false;
 const t=Math.max(0,(now-push.at)*.001/push.duration);
 if(t>=1){a.push=null;return false;}
 const b=(1-t)**3,g=a.g.position,[x,y,z]=push.start;
 g.set(g.x+(x-g.x)*b,g.y+(y-g.y)*b,g.z+(z-g.z)*b);
 return true;
}
// Compact walk packets and secondary shotgun hits can arrive before
// clothing marks. Never borrow the direction of a previous wound.
function hitReaction(p){
 if(p.hitZone==='fire')return null;
 const last=p.wounds?.at(-1);
 if(last?.id===p.hitSeq||!p.hitDirection)return last;
 const [x,y,z]=p.hitDirection,c=Math.cos(p.yaw),s=Math.sin(p.yaw);
 const weapon=p.hitWeapon,kind=weapon==='punch'||weapon==='kick'?'bruise':weapon==='launcher'?'blast':'shot';
 return {weapon,kind,direction:[x*c-z*s,y,x*s+z*c]};
}
const fallAxisRotation=new THREE.Quaternion();
function poseFallenBody(g,pose,yaw){
 if(pose.axisX===undefined){g.rotation.set(pose.tilt,yaw,pose.roll,'YXZ');return;}
 const s=Math.sin(pose.tilt*.5);
 g.rotation.set(0,yaw,0,'YXZ');
 g.quaternion.multiply(fallAxisRotation.set(pose.axisX*s,0,pose.axisZ*s,Math.cos(pose.tilt*.5)));
 g.rotateY(pose.twist);
}

// Keep the same compact, serializable pose on the local, peer and worker
// rigs. Older snapshots only supplied a chair's hip height.
function furniturePose(seat){
 if(!seat)return null;
 const pose={kind:seat.kind==='lie'?'lie':'sit',type:seat.type,hip:seat.hip};
 // The loungers share a bed's reservation protocol but have inclined
 // cushions. Keep the same stance on every viewer and both animation paths.
 if(typeof seat.id==='string'&&seat.id.startsWith('beach-east:lounger-'))pose.lounger=1+Number(seat.id.slice(seat.id.lastIndexOf('-')+1))%3;
 return pose;
}

const volleyPose=a=>a==='volleyReady'||a==='volleyHit';
const drinkActivities=new Set(['orderDrink','takeDrink','serveDrink','carryDrink','sipDrink']);

// Only short, visible NPC transfers are blended. A hit, evacuation or
// respawn must use the authoritative location without crossing a wall.
function npcSeatChange(a,p,now){
 const old=a.target?.seat,seat=p.seat;
 if(p.dead||p.hitSeq>0&&p.hitSeq!==a.hitSeq||p.activity==='evade'||p.activity==='flee'||p.vehicleDownRemaining>0){
  a.seatTransfer=null;return;
 }
 if(!!old===!!seat)return;
 const g=a.g,anchor=seat||old;
 if(!a.target||!g.visible||Math.abs(g.position.y-p.position[1])>.25||
    Math.hypot(g.position.x-p.position[0],g.position.z-p.position[2])>2.3)return;
 a.seatTransfer={anchor,from:g.position.clone(),yaw:g.rotation.y,at:now,ms:anchor.kind==='lie'?680:420};
}
function npcSeatBlend(a,now){
 const transfer=a.seatTransfer;
 if(!transfer)return null;
 const {g,target:p}=a,progress=THREE.MathUtils.smoothstep(now-transfer.at,0,transfer.ms);
 if(progress>=1){a.seatTransfer=null;return null;}
 g.position.lerp(transfer.from,1-progress);
 const delta=transfer.yaw-g.rotation.y;
 g.rotation.y+=Math.atan2(Math.sin(delta),Math.cos(delta))*(1-progress);
 return p.seat?progress:1-progress;
}

export class FreeWorldView{
 constructor({deferModels=false}={}){
  this.scene=new THREE.Scene();this.worldOcclusion=new WorldOcclusion();
  this.scene.userData.cullStaticWorld=camera=>this.worldOcclusion.apply(camera,this.harbor?.userData.occlusionWalls,this.village?.forest,this.harbor?.userData.occlusionMeshes);
  this.scene.userData.restoreStaticWorld=()=>this.worldOcclusion.restore();
  this.scene.userData.worldMatrixCullRoots=()=>[this.village?.buildingRoot,this.village?.interiorRoot,hiddenCabinRigs(this.traffic)];
  this.scene.userData.prepareTreeImpostor=()=>{for(const tile of this.village?.forest.tiles.values()||[])if(tile.impostor)return tile.impostor;return null;};
  this.scene.userData.publicGraphicsRoots=()=>this.publicGraphicsRoots();
  this.scene.userData.renderAircraftShadows=renderer=>this.coast?.renderShadows(renderer);this.scene.background=new THREE.Color(0xf4f5f5);this.scene.fog=new THREE.Fog(0xf4f5f5,WORLD_PERFORMANCE_PROFILES[1].fogNear,WORLD_PERFORMANCE_PROFILES[1].fogFar);
  // This world root is permanently at the identity transform. Three.js
  // otherwise marks it dirty on every render and forces all descendant
  // world matrices (including static buildings) to be multiplied again.
  this.scene.updateMatrix();this.scene.matrixAutoUpdate=false;
  this.hemi=new THREE.HemisphereLight(0xffffff,0xa39990,1.0);this.sunlight=new THREE.DirectionalLight(0xffffff,2.1);this.moonlight=new THREE.DirectionalLight(0x9bb9ec,.18);
  this.scene.add(this.hemi,this.sunlight,this.moonlight,this.sunlight.target);
  // A bounded, local sun shadow map instead of shadowing all 300 x 300 m.
  this.sunlight.castShadow=true;this.sunlight.shadow.mapSize.set(1024,1024);this.sunlight.shadow.autoUpdate=false;this.sunlight.shadow.needsUpdate=true;this.lastSunShadow=-Infinity;this.sunShadowCenter=null;this.sunShadowDirection=null;
  Object.assign(this.sunlight.shadow.camera,{left:-38,right:38,top:38,bottom:-38,near:5,far:180});
  this.sunlight.shadow.camera.updateProjectionMatrix();this.sunlight.shadow.normalBias=.06;this.sunlight.shadow.bias=-.0002;
  this.sky=new THREE.Group();this.scene.add(this.sky);this.scene.worldSky=this.sky;
  const skyMat=new THREE.ShaderMaterial({side:THREE.BackSide,depthWrite:false,toneMapped:false,uniforms:{solar:{value:new THREE.Vector3()},glow:{value:0},top:{value:new THREE.Color(0x448cca)},horizon:{value:new THREE.Color(0xd8e9f5)}},vertexShader:'varying vec3 vDir; void main(){vDir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',fragmentShader:`
   varying vec3 vDir;
   uniform vec3 top,horizon,solar;
   uniform float glow;
   void main(){
    vec3 ray=normalize(vDir);
    float t=pow(clamp(ray.y,0.,1.),.58)*smoothstep(.085,.42,ray.y);
    float halo=max(dot(ray,solar),0.);
    vec3 sky=mix(horizon,top,t)+vec3(1.,.79,.57)*glow*(.21*pow(halo,12.)+.56*pow(halo,350.));
    gl_FragColor=vec4(sky,1.);
    #include <colorspace_fragment>
   }` });
  const dome=new THREE.Mesh(new THREE.SphereGeometry(420,32,20),skyMat);dome.renderOrder=-10;this.sky.add(dome);this.skyMat=skyMat;
  this.sun=new THREE.Mesh(new THREE.SphereGeometry(7,24,16),new THREE.MeshBasicMaterial({color:0xffdf99,toneMapped:false,fog:false,depthWrite:false}));
  this.moon=new THREE.Mesh(new THREE.SphereGeometry(4.5,24,16),new THREE.MeshBasicMaterial({color:0xe3eaff,toneMapped:false,fog:false,depthWrite:false}));this.sun.renderOrder=this.moon.renderOrder=-9;this.sky.add(this.sun,this.moon);
  this.weather=new FreeWeather(this.scene,this.sky,freeBox,freeRay);
  this.policeStation=new PoliceStationView(this.scene);
  this.fireStation=new FireStationView(this.scene);
  this.footprints=new SnowFootprints(this.scene);
  this.blastMarks=new BlastMarks(this.scene);
  this.townGrowth=new TownGrowthView(this.scene);this.townStreets=new TownStreets(this.scene);
  this.constructionWork=new ConstructionWorkView(this.scene);
  this.roadWorks=new RoadWorks(this.scene,this.blastMarks,(x,z)=>this.weather.surfaceHeight(x,z));
  this.houseFires=new HouseFires(this.scene);
  this.buildingRuins=new Map();
  this.ruinTime=-Infinity;
  this.blastFires=new BlastFires(this.scene,(x,z)=>this.weather.surfaceHeight(x,z));
  this.bloodPools=new GroundBloodPools(this.scene,(x,y,z)=>{
   const surface=this.weather.surfaceHeight(x,z);
   return this.groundRows?.length?Math.max(surface,freeGround(this.groundRows,x,y,z)):surface;
  });
  this.phase=0.5;this.phaseTime=0;this.effects=new ShotEffects(this.scene,Math.max(...Object.values(layout.weaponReach)));
  this.restingDebris=new RestingDebris(this.scene);this.debrisFrame=0;
  setDebrisWorld(this.scene,debrisEnvironment(this,freeNearbyObstacles));
  this.effects.groundHeight=(x,z)=>terrainHeight(this.terrain,x,z);
  this.effects.fragmentHeight=(x,z)=>{const ground=terrainHeight(this.terrain,x,z);return this.weather.roadHeight(x,z,ground)??ground;};
  this.models=new RoomModels(this.scene);this.models.root.name='Shared Free World models';this.modelRefs=new Map();
  this.heldModels=new RoomModels(this.scene);this.heldModels.root.name='Local object placement preview';this.heldModels.root.visible=false;this.heldAsset=null;
  this.cube=new THREE.BoxGeometry(1,1,1);this.materials=new Map();this.textures=new Map();this.textureJobs=new Map();this.meshes=[];this.peers=new Map();this.local=null;this.revision=-1;this.generation=0;
  const box=(p,s,m)=>{const o=new THREE.Mesh(this.cube,m);o.position.set(...p);o.scale.set(...s);this.scene.add(o);return o;};
  this.impactMarks=new FreeWorldImpactMarks();this.impactProxies=new Map();this.impactProxyMaterial=new THREE.MeshBasicMaterial({visible:false});
  this.terrainRoot=new THREE.Group();this.terrainRoot.worldRenderClass='Gelaende';this.scene.add(this.terrainRoot);this.ground=grassSurface();this.terrainRoot.add(this.ground);this.village=new VillageView(this.scene,{stableLighting:true,deferModels});this.nature=new NatureSurface(this.terrainRoot,this.ground,this.village.forest);this.terrain=null;this.traffic=new TrafficView(this.scene,{streaming:true});this.trafficNight=0;this.performance=null;this.detailAt=-Infinity;this.upgradeAt=-Infinity;this.setPerformance(WORLD_PERFORMANCE_PROFILES[1]);
  // Register only architectural/terrain receivers, not every NPC, car or
  // vegetation instance. New streamed GLBs are registered at attachment.
  this.aircraftReceivers=new AircraftReceivers();
  const receivers=this.aircraftReceivers;
  for(const root of [this.ground,this.nature.details,this.village.buildingRoot,
   this.village.roadRoot,this.village.constructionRoot,this.village.parkRoot,this.models.root])receivers.watch(root);
  this.nature.aircraftReceivers=receivers;
  const buildingClasses=new Set(['Klinik','Werkstatt','Polizeiwache','Feuerwache']);
  this.scene.addEventListener('childadded',({child})=>{
   if((child.isMesh&&child.receiveShadow)||buildingClasses.has(child.worldRenderClass)||
      child.name==='Residential streets')receivers.watch(child);
  });
  const iceMap=terrainTexture(false),iceMaterial=new THREE.MeshStandardMaterial({map:iceMap,vertexColors:true,roughness:.84});
  for(let side=0;side<4;side++)this.terrainRoot.add(iceCliff(side,iceMaterial));
  iceGate(this.scene,box,iceMap);
  hotelRoadGate(this.scene,box);
  this.preview=new THREE.Mesh(this.cube,new THREE.MeshBasicMaterial({color:0x37c4a1,transparent:true,opacity:.28,depthWrite:false}));
  this.preview.visible=false;this.scene.add(this.preview);
  const outline=new THREE.LineSegments(new THREE.EdgesGeometry(this.cube),new THREE.LineBasicMaterial({color:0x138a78,transparent:true,opacity:.92}));this.preview.add(outline);
  this.hitFlash=0;
 }
 setPerformance(profile){
  if(!profile||profile===this.performance)return;
  this.performance=profile;this.scene.userData.worldPerformance=profile;
  this.traffic.performance=profile;this.nature.performance=profile;this.weather.performance=profile;
  this.detailAt=-Infinity;this.lastSunShadow=-Infinity;
 }
 publicGraphicsRoots(){
  // The hotel spawn is hundreds of metres from the airfield and hospital.
  // These public assets already exist. Start at the exterior models, below
  // distance-culled station roots, so wards, crews and rubble stay excluded.
  const roots=[];
  for(const view of [this.traffic.service,this.traffic.medical]){
   for(const [name,model] of view.stationModels){
    if(model.parent===view.station&&!view.burnedBuildings?.has(name))roots.push(model);
   }
   const vehicle=view.vehicleModel?.root;
   if(view.row&&vehicle&&vehicle.parent===view.truck)roots.push(vehicle);
  }
  if(this.coast){
   roots.push(this.coast.sites);
   for(const {mesh} of this.coast.aircraft.values())roots.push(mesh);
  }
  return roots;
 }
 async prepareSpawn({position=layout.spawn,needs,blocks=[],signal,maxWaitMs,onProgress=()=>{}}={}){
  // Both entry modes share the live scene and existing template owners.
  // Private models and textures always use the local radius.
  const player={x:position[0],y:position[1],z:position[2]},radius=needs?.radius??55,fullWorld=!!needs?.fullWorld,completeWorld=!!needs?.completeWorld;
  const aborted=()=>{if(signal?.aborted)throw new DOMException('Laden abgebrochen','AbortError');};
  const tasks=[],observe=(label,status,error,retryable=false,streamable=false)=>tasks.push({label,status,error,retryable,streamable});
  const promise=(label,job)=>{const entry={value:'loading',error:null};Promise.resolve(job).then(()=>entry.value='ready',e=>{entry.value='error';entry.error=e;});observe(label,()=>entry.value,()=>entry.error);};
  promise('Geländetexturen',this.nature.assetReady);promise('Vegetationsmodelle',this.nature.vegetation.assetReady);
  for(const name of needs?.service||[]){
   const view=['hospital','ambulance'].includes(name)?this.traffic.medical:this.traffic.service;
   observe(name,()=>view.modelStatus[name],()=>view.modelErrors[name]);
  }
  for(const name of needs?.world||[]){
   const view=name==='traffic-light'?this.traffic.signals:name==='street-lamp'?this.village.roads:null;
   if(name==='traffic-light')observe('Ampeln',()=>view.modelStatus,()=>view.modelError);
   else if(name==='street-lamp')observe('Straßenlaternen',()=>view.lampModelStatus,()=>view.lampModelError);
   else observe(name,()=>this.village.modelStatus[name],()=>this.village.modelErrors[name]);
  }
  const distance=a=>Math.hypot(a.row.position[0]-player.x,a.row.position[2]-player.z);
  const carNames=new Set((needs?.cars||[]).map(c=>c.model));
  const publicRadius=needs?.publicRadius??radius;
  const cars=[...this.traffic.cars.values()].filter(a=>(completeWorld||a.row.kind!=='tank')&&distance(a)<=(completeWorld?this.performance.carRadius:publicRadius)&&
   (carNames.has(a.row.assetModel||a.row.kind)||((fullWorld||completeWorld)&&a.row.kind==='excavator')||(completeWorld&&a.row.kind==='tank')))
   .sort((a,b)=>distance(a)-distance(b)).slice(0,fullWorld||completeWorld?Infinity:3);
  // Normal traffic uses LOD1. Keep a better original when it is resident.
  // The separately delivered TITAN must never hold up world entry.
  // The live distance scheduler loads its real model on approach, including
  // when a saved player position is inside the military base.
  const carReady=a=>a.loadStatus==='ready'&&a.lod>=0&&a.lod<=1;
  for(const a of cars){
   const wanted=(a.row.assetModel||a.row.kind)+':1';
   observe('Fahrzeug · '+(a.row.assetModel||a.row.kind),()=>carReady(a)?'ready':a.loadStatus==='fallback'&&a.wanted===wanted?'error':'loading',()=>a.loadError);
  }
  // Existing shared avatars are promoted in place. The normal distance
  // scheduler retains all other actors and continues streaming after entry.
  const actorDistance=a=>Math.hypot(a.g.position.x-player.x,a.g.position.z-player.z);
  const actors=completeWorld?selectDetailedActors([...this.peers.values()],player,this.performance):[...this.peers.values()].filter(a=>!a.target.dead&&
   ((fullWorld&&a.target.slot<0)||actorDistance(a)<=24))
   .sort((a,b)=>actorDistance(a)-actorDistance(b)).slice(0,fullWorld?43:2);
  if((fullWorld||completeWorld)&&this.village.constructionRow)observe('Baustelle',()=>this.village.modelStatus.construction,()=>this.village.modelErrors.construction);
  if(completeWorld){
   const parks=this.village.parks;
   const harbor=this.harbor?.userData.details;if(harbor)promise('Hafenmodelle',harbor.prepare());
   const interiorReady=root=>{const u=root?.userData;if(!u)return;if(u.modelError)throw Error(u.modelError);return u.interiorReady||u.hospitalReady;};
   for(const view of [this.traffic.service,this.traffic.medical]){
    for(const root of [...(view?.interiorModules?.values()||[]),...[...(view?.partMeshes?.values()||[])].map(p=>p.mesh)]){
     const job=interiorReady(root);if(job)promise(root.name,job.then(()=>{if(root.userData.modelError)throw Error(root.userData.modelError);}));
    }
   }
   promise('Strandausstattung',parks.beachReady.then(()=>{
    for(const [name,asset] of parks.beachModels)if(!asset.model)throw Error('Strandmodell fehlt: '+name);
   }));
   // The bus's native rig owns the asynchronous visual model.
   for(const a of this.traffic.cars.values())if(a.model?.publicShuttle&&a.model.ready)
    promise('Schulbus',a.model.ready.then(ok=>{if(!ok)throw Error('Schulbusmodell konnte nicht geladen werden');}));
  }
  for(const a of actors)observe(fullWorld||completeWorld?'Original-Personenmodell':'Person im Startbereich',
   ()=>completeWorld?a.g.userData.realisticStatus==='ready'?'ready':a.g.userData.realisticStatus==='fallback'?'error':'loading':foregroundAvatarStatus(a),
   ()=>a.g.userData.realisticError,false,!completeWorld);
  for(const [id,e] of this.models.entries){
   const block=this.modelRefs.get(id);if(!block)continue;const {p,s}=freeBounds(block);
   if(Math.hypot(Math.max(0,Math.abs(p[0]-player.x)-s[0]/2),Math.max(0,Math.abs(p[2]-player.z)-s[2]/2))<=radius){
    if(e.status==='error')this.models.retry(id);
    observe(e.row.name||'Platziertes Modell',()=>this.models.entries.get(id)?.status||'error',()=>this.models.entries.get(id)?.error,true);
   }
  }
  const textureKeys=new Set();
  for(const block of blocks){
   if(!block.texture||block.model||(block.hp??100)<=0)continue;const {p,s}=freeBounds(block);
   if(Math.hypot(Math.max(0,Math.abs(p[0]-player.x)-s[0]/2),Math.max(0,Math.abs(p[2]-player.z)-s[2]/2))>radius)continue;
   const key=block.texture+':'+(block.hp??100);if(textureKeys.has(key))continue;textureKeys.add(key);
   const previous=this.textureJobs.get(key);if(previous?.status==='error')this.loadBlockTexture(key,previous.id,previous.load,this.materials.get(key));
   const cancel=()=>this.textureJobs.get(key)?.controller.abort();signal?.addEventListener('abort',cancel,{once:true});
   const job=this.textureJobs.get(key);job?.promise.finally(()=>signal?.removeEventListener('abort',cancel)).catch(()=>{});
   observe('Eigene Blocktextur',()=>this.textureJobs.get(key)?.status||'error',()=>this.textureJobs.get(key)?.error||'Textur nicht verfügbar',true);
  }
  const started=performance.now(),observedInteriors=new Set(),observedBuildings=new Set();let essentialReadyAt=null;
  // The initial loading screen may wait for slow original bytes without
  // aborting a healthy transfer. The explicit post-join lease stays bounded.
  let progressAt=started,lastReady=-1,lastTransfer=modelTransferProgress();
  const idlePreparation=completeWorld&&maxWaitMs===undefined;
  while(true){
   aborted();const now=performance.now();
   const failed=tasks.find(t=>['fallback','error','profile-mismatch','degraded'].some(v=>String(t.status()).startsWith(v)));
   if(failed){const error=Error(failed.label+': '+(failed.error()||'Originalmodell konnte nicht vorbereitet werden.'));error.preloadRetryable=failed.retryable;throw error;}
   const isReady=t=>String(t.status()).startsWith('ready')||t.status()==='legacy';
   if(completeWorld){
    // A cached template is not yet a playable building. Wait for every
    // entry-area instance, including its furnishings, before releasing input.
    for(const entry of this.village.pendingBuildingInstances?.()||[]){
     if(observedBuildings.has(entry))continue;
     observedBuildings.add(entry);
     observe('Gebäude · '+entry.key,()=>entry.installationError?'error':entry.imported||entry.ruin?'ready':/^(fallback|error|profile-mismatch|degraded)/.test(this.village.modelStatus[entry.key]||'')?this.village.modelStatus[entry.key]:'loading',()=>entry.installationError||this.village.modelErrors[entry.key]);
    }
    // Houses create their furniture only after the facade has been installed.
    for(const {root} of this.village.interior?.entries?.values()||[]){
     const u=root.userData;if(!u.interiorReady||observedInteriors.has(root))continue;
     // Register by root, not by asset: each clone must have landed.
     observedInteriors.add(root);promise(root.name,u.interiorReady.then(()=>{if(u.modelError)throw Error(u.modelError);}));
    }
   }
   const pending=tasks.filter(t=>!isReady(t)),ready=tasks.length-pending.length;
   const transfer=modelTransferProgress();
   if(ready>lastReady||transfer!==lastTransfer){lastReady=ready;lastTransfer=transfer;progressAt=now;}
   const waiting=pending.find(t=>!t.streamable)||pending[0];
   onProgress({phase:'Originalmodelle werden vorbereitet',detail:ready+' / '+tasks.length+(fullWorld||completeWorld?' Komponenten in der Welt':' Komponenten im Startbereich')+(waiting?' · '+waiting.label:''),ratio:tasks.length?ready/tasks.length:1});
   if(ready===tasks.length)break;
   // Continue after a bounded grace period once the actual world is safe.
   // Slow avatars keep their existing distance bodies and retry on demand.
   const essentialReady=tasks.every(t=>t.streamable||String(t.status()).startsWith('ready')||t.status()==='legacy');
   if(essentialReady){
    essentialReadyAt??=now;
    if(now-essentialReadyAt>=(fullWorld?12000:3000)){
     onProgress({phase:'Welt bereit',detail:'Personenmodelle werden im Spiel weiter geladen',ratio:1});break;
    }
   }else essentialReadyAt=null;
   if(now-(idlePreparation?progressAt:started)>(maxWaitMs??(fullWorld||completeWorld?300000:120000)))throw Error('Die Grafikvorbereitung dauert zu lange. Bitte erneut versuchen.');
   const next=cars.find(a=>!carReady(a)&&!a.pending);if(next)this.traffic.load(next,1,true);
   const a=actors.find(a=>foregroundAvatarStatus(a)==='loading'&&a.g.userData.realisticStatus!=='loading'&&now>=(a.g.userData.realisticRetryAt||0));
   if(a)this.replacePeerDetail(a,true);
   // Preserve the full renderer profile. These calls prepare visibility and
   // shader state around the spawn; they do not advance a player session.
   this.updateSky(now,player,false);
   await new Promise((resolve,reject)=>{
    const cancel=()=>{clearTimeout(timer);signal?.removeEventListener('abort',cancel);reject(new DOMException('Laden abgebrochen','AbortError'));};
    const timer=setTimeout(()=>{signal?.removeEventListener('abort',cancel);resolve();},80);signal?.addEventListener('abort',cancel,{once:true});
   });
  }
  aborted();this.updateSky(performance.now(),player,false);
  this.traffic.step(0,player,null,true,this.trafficNight,performance.now(),false);
  // A cabin is a separate skinned actor. Let the closest occupants join
  // the existing shader warm-up, instead of compiling their hair, skin and
  // clothing together during the first turn in traffic. Keep loading bounded
  // and cancellable. Distant or slow actors keep the normal streaming path.
  const cabins=[...this.traffic.cars.values()].filter(a=>a.driver||a.passenger)
   .filter(a=>distance(a)<=(completeWorld?Math.max(28,this.performance.driverRadius+4):30)).sort((a,b)=>distance(a)-distance(b))
   .flatMap(a=>[a.driver,a.passenger]).filter(Boolean).slice(0,completeWorld?Infinity:3);
  if(cabins.length){
   const until=completeWorld?(idlePreparation?performance.now():started)+(maxWaitMs??300000):performance.now()+6000;
   for(const [i,g] of cabins.entries()){
    if(performance.now()>=until){if(completeWorld)throw Error('Fahrzeuginsassen noch nicht vollständig vorbereitet.');break;}
    aborted();
    const u=g.userData;
    if(u.disposed||u.realistic)continue;
    if(u.realisticStatus==='fallback'){if(completeWorld)throw Error(u.realisticError||'Fahrzeuginsasse konnte nicht geladen werden.');continue;}
    onProgress({phase:'Fahrzeuginsassen werden vorbereitet',detail:(i+1)+' / '+cabins.length,ratio:i/cabins.length});
    if(u.realisticStatus!=='loading')prepareRealistic(g,u.character,CHARACTER_OPTIONS);
    while(u.realisticStatus==='loading'&&!u.disposed&&performance.now()<until){
     await new Promise(resolve=>setTimeout(resolve,30));aborted();
    }
    if(completeWorld&&!u.disposed&&u.realisticStatus!=='ready'&&!u.realistic)throw Error(u.realisticError||'Fahrzeuginsasse konnte nicht vollständig geladen werden.');
   }
   // Seat fitting is sliced over frames. A partially fitted driver is
   // invisible to the six-direction shader pass, even with its GLB ready.
   const fitUntil=Math.min(until,performance.now()+500);
   do{
    for(const a of this.traffic.cars.values())if(a.driver||a.passenger)a.visualAt=-Infinity;
    this.traffic.step(0,player,null,true,this.trafficNight,performance.now(),false);
    if(!cabins.some(({userData:u})=>u.realistic?.pivot&&u.vehicleSeatFit?.rig!==u.realistic))break;
    await new Promise(resolve=>setTimeout(resolve,10));aborted();
   }while(performance.now()<fitUntil);
  }
  this.step(0,player,null,false);
 }
 async prepareResidentGraphics(position,prepare){
  // World membership and actor identity are not changed by warm-up. Temporarily
  // expose only resident actors/buildings, not hidden damage pieces or props.
  const player={x:position[0],y:position[1],z:position[2]},restore=[];
  const expose=root=>{
   if(!root)return;
   const parent=root.parent,visible=root.visible;
   restore.push(()=>{root.visible=visible;if(parent!==root.parent){root.removeFromParent();parent?.add(root);}});
   if(!parent)this.scene.add(root);
   root.visible=true;
  };
  try{
   this.village.updateRange(player,430);
   for(const a of this.traffic.cars.values())expose(a.root);
   for(const a of this.peers.values())if(!a.target.dead)expose(a.g);
   // The hospital can be beyond the normal draw radius at spawn. Warm
   // just its exterior and entrance in the full-map pass. Do not fetch
   // anything here or promote hidden wards, ruined rooms or damage cells.
   const medical=this.traffic.medical;
   if(medical?.station&&!medical.burnedBuildings?.has('hospital')){
    expose(medical.station);
    expose(medical.interiorModules.get('hospital-module:entry'));
   }
   await prepare();
  }finally{
   for(let i=restore.length-1;i>=0;i--)restore[i]();
   this.village.updateRange(player,this.viewRange?.radius||125);
  }
 }
 syncClock(phase,now,weatherTime){if(Number.isFinite(phase)){this.phase=phase;this.phaseTime=now;}this.weather.sync(weatherTime,now);}
 // The same sparse snapshot drives the window view, entry preparation,
 // full world and fast shot acknowledgements. Unchanged snapshots must not
 // traverse every fixture. A breach can also change the grid above zero HP.
 setWorldDamage(damage={},fractures={}){
  const sections=Object.keys(fractures),last=this.worldFractures||{};
  const priorSections=Object.keys(last);
  const newRecord=fractures!==last&&(sections.length!==priorSections.length||
   sections.some(id=>fractures[id]!==last[id]&&JSON.stringify(fractures[id])!==JSON.stringify(last[id])));
  const newCut=newRecord&&[...new Set([...sections,...priorSections])].some(id=>
   JSON.stringify(fractures[id]?.cuts||[])!==JSON.stringify(last[id]?.cuts||[]));
  this.worldFractures=fractures;
  const before=this.worldDamage;
  if(!newRecord&&before===damage)return false;
  const keys=Object.keys(damage),previous=before?Object.keys(before):[];
  if(!newRecord&&before&&keys.length===previous.length&&keys.every(id=>damage[id]===before[id]))return false;
  const changed=newCut||keys.some(id=>damage[id]===0&&before?.[id]!==0)||
   previous.some(id=>before[id]===0&&damage[id]!==0);
  this.worldDamage=damage;
  this.village.roads.setDamage(damage,fractures);
  this.traffic?.signals?.setDamage?.(damage,fractures);
  this.village.parks.setDamage(damage,fractures);
  this.village.setDamage(damage,fractures);
  this.constructionWork.setDamage(damage,fractures);
  this.townGrowth.setDamage(damage);
  this.policeStation.setDamage(damage,fractures);
  this.fireStation.setDamage(damage,fractures);
  this.coast?.setDamage(damage,fractures);
  this.harbor?.userData.setDamage?.(damage,fractures);
  return changed;
 }
 syncBuildingRuins(rows,time,scars=[],fires=[],rebuild){
  if(!Array.isArray(rows)||!Number.isFinite(time)||time<this.ruinTime)return false;
  const plots=this.buildingRuins,animate=Number.isFinite(this.ruinTime);
  this.ruinTime=time;
  const affected=scars.length||fires.length||this.village.siteScars?.size;
  if(affected){
   const marks=this.village.siteScars??=new Map();
   marks.clear();
   for(const r of scars)marks.set(r.id,r);
   for(const r of fires)if(['construction','cabin','firehouse','police'].includes(r.id))marks.set(r.id,r);
   for(const child of this.village.constructionRoot.children){
    const id=child.userData.fireSite;
    if(id)buildingScorch(child,marks.get(id));
   }
   this.syncStationRuins();
  }
  if(!animate||rows.length!==plots.size||rows.some(r=>!plots.has(r.id))){
   const next=new Set(rows.map(r=>r.id));
   for(const [id,plot] of plots){
    if(next.has(id))continue;
    plot.dispose();plots.delete(id);
   }
   for(const row of rows){
    if(plots.has(row.id))continue;
    const source=(row.id==='hospital'?this.traffic.medical:this.traffic.service)?.stationModels?.get(row.id);
    const plot=burnedPlot(row,animate,source);
    plot.bounds=row.bounds;
    plots.set(row.id,plot);
    this.scene.add(plot.root);
   }
   this.traffic.service.setBuildingRuins(plots);
   this.traffic.medical.setBuildingRuins(plots);
   this.syncStationRuins();
  }
  // Apply the crew phase after its ruin exists, including the first
  // snapshot on rejoin. A phase change alone does not replace the plot.
  this.village.syncRebuild?.(rebuild,plots);
  return true;
 }
 syncStationRuins(){
  // Both stations batch their aprons and lane markings first. Keep those
  // instances and the parking spaces while hiding the shell and contents.
  for(const [station,id] of [[this.policeStation,'police'],[this.fireStation,'firehouse']]){
   const model=station?.model;
   if(!model)continue;
   buildingScorch(station.root,this.village.siteScars?.get(id));
   station.setRuined(this.buildingRuins.has(id));
  }
 }
 syncConstructionWork(state=this.constructionWork.state){
  const site=this.village.constructionRow;
  if(!state||!site?.workParts||!site.equipment){this.constructionWork.clear();return;}
  const intact=site.parts.find(p=>p.asset==='construction-frame')?.hp>0;
  this.constructionWork.sync({...state,origin:site.bounds[0],bounds:site.bounds,
   parts:intact?site.workParts:[],equipment:site.equipment,active:intact&&state.active});
 }
 syncTownGrowth(rows,roads,parking){
  this.nature.updateTrails(rows);
  this.townGrowth.sync(rows);
  this.townStreets.sync(rows,parking);
  return withTownStreets(roads,rows,parking);
 }
 setTerrain(doc,visual=null){
  if(!validTerrain(doc))return;
  this.roadWorks?.clear();
  if(this.terrain!==doc){
   this.coast?.dispose();
   this.coast=doc.frontier?new CoastView(this.scene,doc,this.aircraftReceivers):null;
   this.harbor?.userData.dispose();
   this.harbor=doc.harbor?buildHarbor(doc.harbor,this.village.forest.snowCover):null;
   if(this.harbor){this.scene.add(this.harbor);this.aircraftReceivers.watch(this.harbor);}
   this.traffic.aircraftEffects=this.coast?.aircraft||null;
   if(this.worldDamage){
    this.coast?.setDamage(this.worldDamage,this.worldFractures);
    this.harbor?.userData.setDamage?.(this.worldDamage,this.worldFractures);
   }
  }
  this.townStreets.setTerrain(doc);
  this.policeStation?.set(doc.policeStation);
  this.fireStation?.set(doc.fireStation);
  this.syncStationRuins();
  this.blastSerial=null;this.blastVertices=null;this.blastMarks.mesh.visible=false;this.terrain=doc;this.traffic.terrain=doc;this.traffic.terrainRevision=(this.traffic.terrainRevision||0)+1;this.nature.set(doc,visual);this.aircraftReceivers.material(this.ground.material);this.weather.terrain=doc;this.village.setTerrain(doc);this.village.roads.setTerrain(doc);
 }
 updateEarth(edits,blasts){
  if(!this.terrain)return;
  const doc=this.terrain,geometry=this.nature.ground.geometry;
  let changed=null;
  const write=(i,h)=>{
   if(!Number.isInteger(i)||i<0||i>=doc.heights.length||!Number.isInteger(h)||h< -300||h>2150||doc.heights[i]===h)return;
   doc.heights[i]=h;geometry.attributes.position.setY(i,h/100);
   changed??=new Set();
   changed.add(i).add(i-1).add(i-151).add(i-152);
  };
  for(const entry of edits){
   if(Array.isArray(entry)&&entry.length===2&&Math.abs(entry[1])<=80)write(...entry);
  }
  const newBlast=blasts&&blasts.serial>(this.blastSerial??-1);
  if(newBlast){
   const next=new Set(blasts.vertices.map(v=>v[0]));
   for(const [i,base] of this.blastVertices||[])if(!next.has(i))write(i,base);
   for(const [i,,height] of blasts.vertices)write(i,height);
   this.blastVertices=blasts.vertices;this.blastSerial=blasts.serial;
   doc.blastVertices=blasts.vertices;
   this.blastMarks.project(blasts.marks,(x,z)=>this.weather.surfaceHeight(x,z));
  }
  if(!changed)return;
  for(const grade of this.nature.grades||[])grade.update(doc,changed);
  for(const grade of this.village.roads?.grades||[])grade.update(doc,changed);
  this.village.roads.rebuildGlows();
  this.traffic.terrainRevision=(this.traffic.terrainRevision||0)+1;
  this.sunlight.shadow.needsUpdate=true;
  updateGroundGrade(geometry,doc,changed);
  this.townStreets.setTerrain(doc,changed);
  this.coast?.water.userData.update(doc,changed);
  this.village.updateConstructionSurface();
  this.village.parks?.setTerrain(doc);
  this.nature.vegetation.rebuildSites();
 }
 setWeatherObstacles(rows){this.groundRows=rows;this.weather.setObstacles(rows);}
 setVegetationObstacles(rows,roads){
  this.weather.setRoads(roads);
  // Stumps keep the same planting clearance as live trees. Do not start
  // a new vegetation pass over the entire map for a fallen trunk.
  const boxes=rows.filter(r=>r.kind==='tree'||(r.hp??100)>0).map(freeBox);
  for(const lot of rows)if(lot.roads&&lot.side&&lot.bounds){
   const [[x,y,z],[w,h,d]]=lot.bounds;
   boxes.push([[lot.side>0?x+w:x-5.4,y,z],[5.4,h,d]]);
  }
  const key=JSON.stringify([boxes,roads||[]]);
  // Falling streetlights and colliding cars do not move houses, trees or
  // roads. Don't restart the 300m vegetation clearance generator because an
  // unrelated authoritative scene revision re-emitted unchanged scenery.
  if(key===this.vegetationObstacleKey)return;
  this.vegetationObstacleKey=key;
  this.nature.setObstacles(boxes,roads||[]);
 }
 updateSky(now,player,scoped=false,cockpit=false){
  const phase=(this.phase+Math.max(0,now-this.phaseTime)/1000/layout.daySeconds)%1,s=freeSkyState(phase),d=(this.skyDirectionScratch??=new THREE.Vector3()).set(...s.direction).normalize();
  this.sky.position.set(player.x,player.y,player.z);this.sun.position.copy(d).multiplyScalar(395);this.moon.position.copy(d).multiplyScalar(-395);
  const weather=this.weather.update(now,player,s,cockpit);
  this.traffic.weather=weather;this.traffic.weatherShelter=this.weather.shelter;
  this.sun.visible=d.y>-.04;this.moon.visible=d.y<.04;
  const top=this.skyTopScratch??=new THREE.Color(),horizon=this.skyHorizonScratch??=new THREE.Color(),cloudTop=this.skyCloudTopScratch??=new THREE.Color(),cloudHorizon=this.skyCloudHorizonScratch??=new THREE.Color();
  top.copy(SKY_PALETTE.topNight).lerp(SKY_PALETTE.topDay,s.day);
  horizon.copy(SKY_PALETTE.horizonNight).lerp(SKY_PALETTE.horizonDay,s.day).lerp(SKY_PALETTE.dusk,s.twilight*.72);
  const overcast=weather.cloud*.42+weather.storm*.35+weather.snow*.37;
  cloudTop.copy(SKY_PALETTE.overcastNight).lerp(SKY_PALETTE.overcastDay,s.day);
  cloudHorizon.copy(SKY_PALETTE.overcastHorizonNight).lerp(SKY_PALETTE.overcastHorizonDay,s.day);
  top.lerp(cloudTop,overcast).lerp(SKY_PALETTE.flash,weather.flash*.21);
  horizon.lerp(cloudHorizon,overcast).lerp(SKY_PALETTE.horizonFlash,weather.flash*.18);
  const view=worldViewRange(this.performance,Math.max(weather.rain,weather.snow),scoped,player.y,player.z,weather.storm);
  const renderFar=worldRenderFar(view);
  this.viewRange=view;this.scene.userData.worldViewFar=renderFar;
  this.scene.fog.near=view.fogNear;this.scene.fog.far=view.fogFar;
  // Scale the sky as a unit so the sun, moon and cloud angular sizes stay
  // unchanged and inside the shorter camera far plane.
  this.sky.scale.setScalar(Math.min(view.skyScale,(renderFar-8)/420));
  this.skyMat.uniforms.solar.value.copy(d);this.skyMat.uniforms.glow.value=s.day*(1-overcast);
  this.skyMat.uniforms.top.value.copy(top);this.skyMat.uniforms.horizon.value.copy(horizon);this.scene.background.copy(horizon);this.scene.fog.color.copy(horizon);
  // Keep the sun's shader layout stable: toggling castShadow invalidates
  // material programs across the whole visible town. Fade shadow strength
  // instead, and retain the existing full-resolution shadow map.
  const shadow=this.sunlight.shadow,shadowStrength=Math.max(0,Math.min(1,(d.y-.12)/.04))*Math.max(0,Math.min(1,(.90-weather.cloud)/.08));
  if('intensity' in shadow)shadow.intensity=shadowStrength;
  const target=this.sunlight.target.position;
  target.set(Math.round(player.x/2)*2,terrainHeight(this.terrain,player.x,player.z),Math.round(player.z/2)*2);
  const elapsed=now-this.lastSunShadow,driving=this.performance.name.includes('Fahren');
  const moved=this.sunShadowCenter?Math.hypot(target.x-this.sunShadowCenter.x,target.z-this.sunShadowCenter.z):Infinity;
  const sunChanged=!this.sunShadowDirection||this.sunShadowDirection.dot(d)<.99985;
  // Static buildings do not need a second complete scene traversal every
  // 250ms. Refresh on movement, sun angle, or geometry invalidation; retain
  // a bounded refresh for changed doors/debris even when standing still.
  const minInterval=driving?800:500,maxInterval=driving?2400:1500;
  if(!Number.isFinite(this.lastSunShadow)||shadow.needsUpdate||
     (shadowStrength>0&&((moved>=20&&elapsed>=250)||(elapsed>=minInterval&&(moved>=5||sunChanged||elapsed>=maxInterval))))){
   shadow.needsUpdate=true;this.lastSunShadow=now;
   (this.sunShadowCenter??=new THREE.Vector3()).copy(target);
   (this.sunShadowDirection??=new THREE.Vector3()).copy(d);
  }
  this.scene.userData.worldShadowPending=!!shadow.needsUpdate;
  this.sunlight.position.copy(this.sunlight.target.position).addScaledVector(d,95);this.sunlight.color.copy(SKY_PALETTE.sunDay).lerp(SKY_PALETTE.sunDusk,s.twilight*.75);this.sunlight.intensity=2.48*Math.max(0,d.y)**.45*(1-.78*weather.cloud)*(1-.25*weather.storm);
  this.moonlight.position.copy(d).multiplyScalar(-150);this.moonlight.intensity=.22*s.night*(1-.7*weather.cloud);
  this.hemi.color.copy(SKY_PALETTE.hemiNight).lerp(SKY_PALETTE.hemiDay,s.day);this.hemi.intensity=(.20+1.68*s.day)*(1-.38*weather.cloud-.20*weather.storm)+weather.flash*.9;
  const darkness=Math.max(s.night,weather.storm*.72,weather.rain*.48,weather.snow*.59);
  this.policeStation?.update(now,player,this.peers,view.radius,darkness);
  this.fireStation?.update(now,player,this.peers,view.radius,darkness);
  this.harbor?.userData.update(s.day,player,view);
  if(this.coast){
   this.coast.water.userData.clearCourt?.(this.village.parks?.lines?.userData.court);
   this.coast.setShadowLight(d,shadowStrength,player,view,this.traffic.terrainRevision);
   this.coast.water.userData.animate(now/1000,s.day,weather.storm,d,horizon,player,view);
   this.coast.sites.userData.animate(now/1000);
  }
  this.townGrowth.update(player,now,view.radius,weather);
  this.constructionWork.update(player,now,view.radius,weather);
  this.townStreets.update(player,now,view.radius,weather);
  this.nature.update(now,s.day,weather,horizon,d,player);
  this.trafficNight=darkness;
  this.village.forest.update(player,this.performance,now,view.landscapeRadius,view.scoped?Infinity:undefined);
  this.village.updateRange(player,view.radius);
  wetStreet(this.village.roads.materials.street,weather.wetness);
  this.village.roads.snowCover.value=this.village.forest.snowCover.value=weather.cover;
  const glassReflection=.06+.48*s.day*(1-overcast);
  for(const glass of this.village.windowGlass)glass.envMapIntensity=glassReflection;
  this.village.setWindowNight(darkness,glassReflection);
  this.village.roads.setNight(darkness,player,8);
  this.village.interior.setNight(darkness,player,Math.max(32,this.performance.npcHighRadius+16),6);
  return phase;
 }
 material(id,load,hp=100){
  const key=(id||'default')+':'+hp;if(this.materials.has(key))return this.materials.get(key);
  const m=new THREE.MeshStandardMaterial({color:id?0xffffff:0xe4e9ed,roughness:.86});m.color.multiplyScalar(.45+.55*hp/100);this.materials.set(key,m);
  if(id&&load)this.loadBlockTexture(key,id,load,m);
  return m;
 }
 loadBlockTexture(key,id,load,material){
  const generation=this.generation,controller=new AbortController(),job={id,load,controller,status:'loading',error:null};this.textureJobs.set(key,job);
  const timer=setTimeout(()=>controller.abort(),30000);
  job.promise=Promise.resolve().then(()=>load(id,controller.signal)).then(blob=>createImageBitmap(blob)).then(bitmap=>{
   if(controller.signal.aborted||generation!==this.generation||this.materials.get(key)!==material){bitmap.close?.();throw new DOMException('Textur nicht mehr benötigt','AbortError');}
   const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;canvas.getContext('2d').drawImage(bitmap,0,0);bitmap.close?.();
   const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;this.textures.get(key)?.dispose();this.textures.set(key,texture);material.map=texture;material.needsUpdate=true;job.status='ready';
  }).catch(error=>{job.status='error';job.error=error.name==='AbortError'?'Texturladen wurde unterbrochen. Bitte erneut versuchen.':String(error.message||error);if(error.name!=='AbortError')console.warn('Free World texture:',job.error);throw error;}).finally(()=>clearTimeout(timer));
  job.promise.catch(()=>{});return job.promise;
 }
 setBlocks(blocks,revision,load,loadModel){
  this.revision=revision;
  // A village door opening or a terrain impact is not a player-block change.
  const key=JSON.stringify(blocks.map(b=>[b.id,b.version,b.hp,b.texture,b.model,b.pose,b.cell,b.dims,b.bounds,b.modelName,b.modelBytes]));
  if(key===this.blockKey)return;this.blockKey=key;
  for(const mesh of this.meshes){this.scene.remove(mesh);mesh.dispose?.();}this.meshes=[];
  const groups=new Map(),rows=[];this.modelRefs.clear();
  for(const b of blocks){
   const hp=b.hp??100;if(hp<=0)continue;
   if(b.model){
    const id='block-'+b.id,{p,s}=freeBounds(b);this.modelRefs.set(id,b);
    rows.push({id,name:b.modelName,bytes:b.modelBytes,x:p[0],y:p[1]-s[1]/2,z:p[2],extent:s[0],rotation:b.pose?.rotation??0,solid:true,placed:true,hp});
    continue;
   }
   const key=(b.texture||'default')+':'+hp;
   if(!groups.has(key))groups.set(key,[]);groups.get(key).push(b);
  }
  this.models.sync(rows,(id,signal)=>loadModel(this.modelRefs.get(id)?.model,signal));
  const used=new Set(groups.keys());
  for(const [key,m] of this.materials)if(!used.has(key)){this.textureJobs.get(key)?.controller.abort();this.textureJobs.delete(key);m.dispose();this.materials.delete(key);this.textures.get(key)?.dispose();this.textures.delete(key);}
  const obj=new THREE.Object3D();
  for(const group of groups.values()){
   const mesh=new THREE.InstancedMesh(this.cube,this.material(group[0].texture,load,group[0].hp??100),group.length);mesh.castShadow=true;mesh.receiveShadow=true;
   group.forEach((b,i)=>{const {p,s}=freeBounds(b);obj.position.set(...p);obj.scale.set(...s);obj.updateMatrix();mesh.setMatrixAt(i,obj.matrix);});
   mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();this.scene.add(mesh);this.meshes.push(mesh);
  }
 }
 impactProxy(key,geometry,p,s,angle=0){
  let root=this.impactProxies.get(key);
  if(!root){root=new THREE.Group();const mesh=new THREE.Mesh(geometry,this.impactProxyMaterial);root.add(mesh);this.scene.add(root);this.impactProxies.set(key,root);}
  root.position.set(...p);root.rotation.y=angle;root.children[0].scale.set(...s);return root;
 }
 syncImpactMarks(marks,blocks,scenery){
  const blockRows=new Map(blocks.map(b=>[b.id,b])),sceneRows=new Map(scenery.map(r=>[r.id,r])),needed=new Set();
  this.impactMarks.syncWorld(marks,mark=>{
   if(mark.kind==='terrain')return [{root:this.terrainRoot,kind:'wall'},{root:this.village.roadRoot,kind:'wall',version:this.village.roads.key}];
   if(mark.kind==='block'){
    const b=blockRows.get(mark.object);if(!b||b.hp<=0)return [];
    if(b.model){const root=this.models.entries.get('block-'+b.id)?.root;return root?[{root,kind:'wall'}]:[];}
    const {p,s}=freeBounds(b);needed.add(mark.target);return [{root:this.impactProxy(mark.target,this.cube,p,s),kind:'wall'}];
   }
   if(mark.kind==='tree'){
    const row=sceneRows.get(mark.object);if(!row||row.hp<=0)return [];
    const trunk=villageTreeParts(row).find(p=>p.type==='trunk');if(!trunk)return [];
    needed.add(mark.target);return [{root:this.impactProxy(mark.target,this.village.forest.geometry.trunk,trunk.p,trunk.s,trunk.a),kind:'wood'}];
   }
   if(mark.kind==='service'){
    const view=/^hospital(?::|-module:|-interior:)/.test(mark.object)?this.traffic.medical:this.traffic.service;
    return view.impactTarget(mark.object);
   }
   if(mark.kind==='building'){
    const entry=this.village.buildings.get(mark.object),row=entry?.row,part=mark.target.slice(mark.object.length+1);
    if(!entry||entry.ruin||(row.damage?.[part]||0)>=4)return [];
    if(Number(part)>=512){
     const e=this.village.interior.get(mark.target);if(!e?.root.visible)return [];
     return [{root:e.root,kind:['sofa','bed','chair'].includes(e.item.type)?'fabric':e.item.type==='lamp'?'glass':'wood'}];
    }
    if(part==='448'){
     if(entry.nativeOnly)return row.door?.open?[]:(entry.nativeDoors||[]).filter(d=>d.pivot.visible).map(d=>({root:d.pivot,kind:row.kind==='shop'?'glass':'wood'}));
     const root=entry.doorPivot;
     return root&&!row.door?.open&&Math.abs(root.rotation.y)<.025&&(!entry.slidingDoors||entry.slidingDoors.every(e=>Math.abs(e.leaf.position.z-e.z)<.025))?[{root,kind:entry.slidingDoors?'glass':'wood'}]:[];
    }
    const roots=entry.imported?[[entry.nativeRoot,entry.mask.nativeUniforms]]:[[entry.fallback,entry.mask.uniforms]];
    return roots.filter(([root])=>root).map(([root,u])=>({root,kind:'wall',accept:p=>villageMaskAccept(u,p)&&(entry.nativeOnly||villageSurfaceIntact(row,p)),decorate:mesh=>{
     const material=mesh.material.clone();
     material.onBeforeCompile=shader=>patchVillageShader(shader,u,false);
     material.customProgramCacheKey=()=> 'world-impact-fracture-v3-metric-facade';
     material.needsUpdate=true;mesh.material=material;mesh.userData.ownedImpactMaterial=true;
    }}));
   }
   return [];
  });
  for(const [key,root] of this.impactProxies)if(!needed.has(key)){root.removeFromParent();this.impactProxies.delete(key);}
 }
 showPreview(candidate,held=null,load=null){
  this.preview.visible=!!candidate;
  if(candidate){const {p,s}=freeBounds(candidate);this.preview.position.set(...p);this.preview.scale.set(...s);}
  const asset=held?.kind==='model'&&held.asset&&held.bytes?held.asset:null;
  if(asset!==this.heldAsset){this.heldModels.clear();this.heldAsset=asset;}
  this.heldModels.root.visible=!!(asset&&candidate);
  // Keep the placement outline, but never paint a translucent solid over
  // the imported albedo. A block still gets the familiar colored preview.
  this.preview.material.opacity=asset?0:.28;
  if(!asset||!candidate||!load)return;
  const pose=candidate.pose;
  this.heldModels.sync([{id:asset,bytes:held.bytes,name:held.name,placed:true,hp:held.hp??100,x:pose.p[0],y:pose.p[1],z:pose.p[2],extent:pose.extent,rotation:pose.rotation}],(_,signal)=>load(held,signal));
  for(const {row,size} of this.heldModels.physicsModels()){
   const a=row.rotation*Math.PI/360;
   this.heldModels.drawBody(row.id,{p:[row.x,row.y+Math.max(.015,size[1]*row.extent)/2,row.z],q:[0,Math.sin(a),0,Math.cos(a)]},row.hp);
  }
 }
 avatar(profile,detail=true,deferredVisual=false){
  const g=createCharacter(profile.avatar,{villageNpc:profile.slot<0,lowDetail:true,visibleDistanceBody:profile.slot>=0,legacyOnly:!detail,deferredVisual,specialEvent:profile.slot<0&&profile.eventRole==='visitor'});
  // A culled actor may be temporarily detached while its original loads.
  // Keep the renderer owner outside userData (which Three clones as JSON).
  g.worldAssetOwner=this.scene;g.worldRenderClass=profile.slot<0?'NPC':'Spieler';g.worldActorCull=profile.slot<0;
  if(profile.slot<0)g.userData.villageActivityPhase=(Math.abs(profile.slot)*.61803398875%1)*5;
  if(profile.slot<0&&!deferredVisual)applyVillageStaffUniform(g,profile.maintenanceRole?'maintenance':profile.staffRole);
  if(!(profile.slot<0)){const tag=textSprite(profile.nickname,.95,.24);tag.position.y=2.12;g.add(tag);g.userData.nameTag=tag;}
  this.scene.add(g);return g;
 }
 // Capture boarding before sync retires the on-foot peer. Reuse its
 // loaded skeleton for the transfer, keeping the in-car copy hidden.
 syncCabins(previous,rows,local,observer,now){
  for(const row of rows){
   const old=previous.get(row.id);
   if((!old&&!row.takeover)||(old&&row.spawnSeq!==old.spawnSeq)||row.hp<=0||row.kind==='excavator'||row.kind==='tank'||
      Math.hypot(observer.x-row.position[0],observer.z-row.position[2])>40)continue;
   for(const passenger of [false,true]){
    // Officers change seats after a casualty, so track their actual NPC
    // slots. A police driver is never a player's vehicle lease.
    const before=passenger?old?.passengerSlot:old?.driverSlot??old?.patrolDriverSlot;
    const after=passenger?row.passengerSlot:row.driverSlot??row.patrolDriverSlot;
    if(before===after||!old&&passenger)continue;
    const entering=after!=null,slot=entering?after:before;
    const occupied=entering?row:old,custodySide=passenger&&occupied.custodySide;
    const officer=slot<0&&occupied.police&&!custodySide;
    if(slot==null||slot===local||slot<0&&!custodySide&&!officer)continue;
    const takeover=entering&&!passenger?row.takeover:null;
    let actor=entering&&this.peers.get(slot),p=actor?.target;
    if(!p&&takeover?.outside&&row.avatar){
     p={slot,nickname:'Spieler',avatar:row.avatar,position:takeover.outside,yaw:row.yaw,wounds:[]};
     actor={g:this.avatar(p),target:p};
    }
    if(entering&&(!p||p.dead))continue;
    const outside=p?{x:p.position[0],y:p.position[1],z:p.position[2],yaw:p.yaw}:null;
    if(takeover?.outside&&outside)[outside.x,outside.y,outside.z]=takeover.outside;
    const remote=this.remoteCabins??=new Map();
    if(remote.has(slot))endRemoteTransfer(remote.get(slot));
    remote.set(slot,{id:row.id,entering,slot,passenger,custodySide,start:now-(takeover?.age||0)*1000,actor,outside,takeover,
      side:takeover?.side??(officer?(passenger?1:-1):null),duration:takeover?takeover.duration*1000:officer?(entering?880:680):1080});
    if(actor){this.npcGait?.invalidate(actor.g);this.peers.delete(slot);}
   }
  }
 }
 remoteTransfers(now,dt,models){
  if(!this.remoteCabins?.size)return;
  let cutting;
  for(const [slot,t] of this.remoteCabins){
   t.t=Math.max(0,(now-t.start)/t.duration);
   const car=cabinVehicle(this.traffic,t.id),a=t.actor||this.peers.get(slot),p=a?.target;
   if(t.t>=1||!car||!p||p.dead||car.row.hp<=0||t.takeover&&(!car.row.takeover||car.row.driverSlot!==slot)){
    if(a&&!t.actor){a.g.scale.setScalar(1);a.poseAt=-Infinity;}
    endRemoteTransfer(t);this.remoteCabins.delete(slot);continue;
   }
   const cabin=cabinPose(car,t,{x:p.position[0],y:p.position[1],z:p.position[2],yaw:p.yaw},p.avatar);
   if(!cabin)continue;
   cabinFigure(a.g,cabin,dt,models,p.wounds||[]);
   // A merged SUV skin needs the second cut on the remaining shell.
   // Starting both workers on the original mesh wastes the second cut.
   if(!t.takeover&&(slot>=0||cabin.reach>0)&&!cutting?.has(car)){
    showCabinDoor(car,t,cabin);
    if(this.remoteCabins.size>1&&t.door?.worker)(cutting??=new Set()).add(car);
   }
  }
 }
 takeoverDoors(now){
  const doors=this.ejectionDoors??=new Map();
  for(const [id,t] of doors){const car=this.traffic.cars.get(id),e=car?.row.takeover;if(!e||!car.root.visible||eventAge(e,car.receivedAt,now)>=e.duration){releaseCabinDoor(t);doors.delete(id);}}
  for(const [id,car] of this.traffic.cars){const e=car.row.takeover;if(!e||!car.root.visible||!car.model?.root)continue;const age=eventAge(e,car.receivedAt,now);if(age>=e.duration)continue;const t=doors.get(id)||{};doors.set(id,t);showCabinDoor(car,t,{side:e.side,reach:takeoverTimeline(age).door});}
 }
 closeCabins(){
  for(const t of this.ejectionDoors?.values()||[])closeCabinDoor(t);
  closeCabinDoor(this.localCabin);
  if(this.remoteCabins?.size)for(const t of [...this.remoteCabins.values()].reverse())closeCabinDoor(t);
 }
 syncRemotePlayers(peers){this.sync(peers,true);}
 sync(peers,playersOnly=false){
  const seen=new Set();
  let ball=null;
  // A defeated player is replicated separately from the respawn. Keep
  // the loaded body for the collapse, even if the respawn arrives first.
  if(!playersOnly)for(const p of peers){
   if(!p.dead||p.slot<10000||this.peers.has(p.slot))continue;
   const previous=this.peers.get(p.slot-10000);
   if(!previous||previous.target.life!==p.life)continue;
   this.peers.delete(p.slot-10000);this.peers.set(p.slot,previous);
  }
  for(const p of peers){
   if(!Number.isInteger(p.slot)||!Array.isArray(p.position)||p.position.length!==3||!p.position.every(Number.isFinite))continue;
   if(p.slot<0&&p.volleyBall&&!p.dead)ball=p;
   seen.add(p.slot);const appearance=peerAppearance(p),signature=JSON.stringify([appearance,p.life]);let a=this.peers.get(p.slot);
   if(a&&a.signature!==signature){
    if(p.slot<0&&a.g.userData.realisticStatus==='ready'){
     // Don't tear down a decoded NPC for a new life or an outfit/role
     // change. Preserve the existing original until its successor is ready.
     if(a.pendingAvatar&&a.pendingAppearance!==appearance)this.cancelPeerAvatar(a);
     if(a.target?.life!==p.life){
      this.npcGait?.invalidate(a.g);clearRoomAvatarProps(a.g);resetRoomAvatarPose(a.g);syncAvatarWounds(a.g,[]);
      a.g.position.set(...p.position);a.g.rotation.set(0,p.yaw,0);
      a={g:a.g,appearance:a.appearance,detail:true,poseAt:-Infinity,poseElapsed:0,
       pendingAvatar:a.pendingAvatar,pendingAppearance:a.pendingAppearance};
      this.peers.set(p.slot,a);
     }
     a.signature=signature;a.pendingProfile=a.appearance===appearance?null:p;
     if(!a.pendingProfile)this.cancelPeerAvatar(a);
    }else{this.cancelPeerAvatar(a);clearRoomAvatarProps(a.g);disposeCharacter(a.g);a=null;}
   }
   if(!a){
    const driverCar=p.driverEjection?.vehicle||p.driverCar;
    const transferred=driverCar?this.traffic.takeDriver(driverCar,p.avatar,!!p.driverEjection):null;
    const g=transferred||this.avatar(p,!!(p.dead&&p.slot>=10000));if(transferred){g.worldRenderClass=p.slot<0?'NPC':'Spieler';g.worldActorCull=p.slot<0;g.worldAssetOwner=this.scene;this.scene.add(g);}
    g.position.set(...p.position);g.rotation.set(0,p.yaw,0);
    a={g,signature,appearance,detail:!!g.userData.realisticStatus,poseAt:-Infinity,poseElapsed:0};this.peers.set(p.slot,a);
   }
   const now=performance.now();
   if(a.hitSeq>0&&Number.isInteger(p.hitSeq)&&p.hitSeq<a.hitSeq&&!p.dead)continue;
   if(p.seat?.id!==a.target?.seat?.id||p.seat?.slot!==a.target?.seat?.slot)a.poseAt=-Infinity;
   if(!!p.swimming!==!!a.target?.swimming)a.poseAt=-Infinity;
   if(p.slot>=0&&!!p.parachute!==!!a.target?.parachute){
    a.poseAt=-Infinity;
    if(!p.parachute)clearParachute(a.g);
   }
   if(p.slot<0){
    npcSeatChange(a,p,now);
    if(p.activity==='flee'&&a.target?.activity!=='flee'){
     // Cancel a greeting, work or meal before the next gait sample.
     a.g.userData.villageActivityWeight=0;a.poseAt=-Infinity;
     this.npcGait?.invalidate(a.g);
    }
    if(p.builderRole||p.maintenanceRole){
     const changed=p.activity!==a.target?.activity||p.roadRepair!==a.target?.roadRepair||p.rebuildPhase!==a.target?.rebuildPhase;
     if(changed)a.poseAt=-Infinity;
     if(changed||p.dead||p.medicalState||p.vehicleDownRemaining>0||p.hitSeq>(a.hitSeq||0))stowBuilderTool(a.g);
    }
    if(p.activity!==a.target?.activity){
     // A late join or LOD upgrade must not replay a handover mid-walk.
     const drink=drinkActivities.has(p.activity);
     const age=drink&&Number.isFinite(p.drinkStart)&&Number.isFinite(p.motionTime)?Math.max(0,p.motionTime-p.drinkStart):0;
     a.activityStart=now-age*1000;
     if(volleyPose(p.activity)||volleyPose(a.target?.activity)||drink||drinkActivities.has(a.target?.activity)||homeActivity(p.activity)||homeActivity(a.target?.activity)||p.activity==='wave')a.poseAt=-Infinity;
    }
    if(a.g.userData.beachDrink?.visible&&(p.dead||p.swimming||p.vehicleDownRemaining>0||!drinkActivities.has(p.activity))){
     syncBeachDrink(a.g,null);
    }
   }
   if(p.slot<0&&p.activity==='volleyHit'&&Number.isFinite(p.volleyContact))
    a.activityStart=now-(p.motionTime-p.volleyContact+.4)*1000;
   if(Number.isInteger(p.hitSeq)&&p.hitSeq>0&&p.hitSeq!==a.hitSeq){
    a.push=beginHitMotion(a,p,now);
    // The host resolves a swing immediately. Let the fist/foot reach the
    // target before its visual reaction, accounting for packet age.
    const delay=meleeContactTime(p.hitWeapon||p.wounds?.at(-1)?.weapon);
    a.hitSeq=p.hitSeq;a.hitAt=now+(delay-Math.max(0,p.hitAge??1e6))*1000;
    a.hitZone=p.hitZone;a.poseAt=-Infinity;
   }
   if(p.melee&&p.meleeSeq!==a.swing?.seq&&Number.isFinite(p.meleeAge)){
    a.swing={kind:p.melee,seq:p.meleeSeq,at:now-p.meleeAge*1000};a.poseAt=-Infinity;
   }
   if(p.dead){
    if(a.deadSince===undefined){syncHomeDetails(a.g,null);clearParachute(a.g);clearRoomAvatarProps(a.g);resetRoomAvatarPose(a.g);}
    a.deadSince=Math.min(a.deadSince??Infinity,now-Math.max(0,p.deadAge||0)*1000);
    a.target=p;continue;
   }
   if(p.slot<0){
    // Never replay a walk from before a meal or a night's sleep. The
    // first sample on release is the clear spot selected by the server.
    const first=!a.motion;
    if(p.seat){
     a.motion=null;a.lastClearPosition=null;a.g.userData.villagePlayback=1;
    }else{
     a.motion??=new VillageNpcMotion();
     a.motion.push(a.target?.seat?{...p,motionTrail:[]}:p,now);
    }
    if(Number.isFinite(p.vehicleEvadeAge)&&p.activity==='evade'){
     const at=now-Math.max(0,p.vehicleEvadeAge)*1000;
     if(a.evadeSince===undefined||Math.abs(at-a.evadeSince)>700)a.evadeSince=at;
    }else a.evadeSince=undefined;
    if(p.driverEjection){
     if(a.ejectionSince===undefined){a.ejectionSince=now-(p.driverEjection.age||0)*1000;a.ejectionSeat=a.g.userData.vehicleSeatFit||this.traffic.cars.get(p.driverEjection.vehicle)?.model?.driver;a.poseAt=-Infinity;this.npcGait?.invalidate(a.g);}
     a.downSince=undefined;a.getUpAt=undefined;
    }else if(a.ejectionSince!==undefined){a.ejectionSince=undefined;a.ejectionSeat=null;a.g.scale.setScalar(1);a.g.rotation.x=a.g.rotation.z=0;a.poseAt=-Infinity;a.motion=new VillageNpcMotion();a.motion.push(p,now);}
    else if(Number.isFinite(p.vehicleDownAge)&&p.vehicleDownRemaining>0){
     const start=now-Math.max(0,p.vehicleDownAge)*1000;
     a.downSince=a.downSince===undefined?start:Math.min(start,a.downSince);
     a.getUpAt=undefined;
    }else if(a.downSince!==undefined){
     a.downSince=undefined;a.getUpAt=now;a.downPoseStatus=null;
    }
    // Initial appearance and respawn start at the same delayed pose, not
    // at the newest packet followed by a backward jump into its history.
    if(first&&a.motion&&!a.push){const pose=a.motion.frame(now,0);if(pose){a.g.position.set(...pose.position);a.g.rotation.y=pose.yaw;}}
   }
   if(p.slot>=0){if(p.seat)a.playerMotion=null;else{a.playerMotion??=new RemotePlayerMotion();a.playerMotion.push(p,now);}}
   a.target=p;
  }
  if(!playersOnly&&(ball||this.volley)){
   this.volley??=new BeachBall(this.scene);
   this.volley.sync(ball?.volleyBall,ball?.motionTime,performance.now());
  }
  for(const [slot,a] of this.peers)if((!playersOnly||slot>=0&&!a.target.dead)&&!seen.has(slot)){this.cancelPeerAvatar(a);clearRoomAvatarProps(a.g);disposeCharacter(a.g);this.peers.delete(slot);}
 }
 cancelPeerAvatar(a){
  if(a.pendingAvatar){clearRoomAvatarProps(a.pendingAvatar);disposeCharacter(a.pendingAvatar);}
  a.pendingAvatar=null;a.pendingAppearance=null;
 }
 stagePeerAvatar(a){
  // The pending root is detached and not rendered. It has no need for a
  // second visible distance body even during a failed original transfer.
  const g=this.avatar(a.pendingProfile,false,true);g.removeFromParent();g.visible=false;
  a.pendingAvatar=g;a.pendingAppearance=peerAppearance(a.pendingProfile);
  prepareRealistic(g,normalizeCharacter(a.pendingProfile.avatar),CHARACTER_OPTIONS);
 }
 finishPeerAvatar(a){
  const g=a.pendingAvatar,old=a.g;
  if(!g||g.userData.realisticStatus!=='ready')return false;
  g.position.copy(old.position);g.quaternion.copy(old.quaternion);g.visible=old.visible;
  g.userData.villagePlayback=old.userData.villagePlayback;
  this.npcGait?.invalidate(old);clearRoomAvatarProps(old);disposeCharacter(old);
  a.g=g;a.appearance=a.pendingAppearance;a.pendingAvatar=null;a.pendingAppearance=null;a.pendingProfile=null;
  a.poseAt=-Infinity;a.poseElapsed=0;a.shadowKey=null;a.rested=false;a.deathPoseStatus=null;a.downPoseStatus=null;
  if(g.visible)this.scene.add(g);
  return true;
 }
 replacePeerDetail(a,detail){
  if(detail){
   // Promote in place: keep the current transform, gait and fallback body
   // while the actual asset loads. A failed request can retry on this root.
   a.detail=true;
   prepareRealistic(a.g,normalizeCharacter(a.target.avatar),CHARACTER_OPTIONS);
   a.poseAt=-Infinity;a.shadowKey=null;a.rested=false;
   return;
  }
  this.cancelPeerAvatar(a);a.pendingProfile=null;
  // A failed download already owns a lightweight body; freeing a reserved
  // loading slot must not rebuild it or reset its exponential retry delay.
  if(!a.g.userData.realistic&&a.g.userData.realisticStatus!=='loading'){
   a.detail=false;return;
  }
  const old=a.g,g=this.avatar(a.target,false);
  g.position.copy(old.position);g.quaternion.copy(old.quaternion);g.visible=old.visible;
  g.userData.villagePlayback=old.userData.villagePlayback;
  clearRoomAvatarProps(old);disposeCharacter(old);
  a.g=g;a.appearance=peerAppearance(a.target);a.detail=detail;a.poseAt=-Infinity;a.poseElapsed=0;a.shadowKey=null;a.rested=false;
 }
 preparePeerDetails(player,now){
  if(now-this.detailAt<450)return;
  this.detailAt=now;
  const actors=[...this.peers.values()],wanted=new Set(selectDetailedActors(actors,player,this.performance));
  // Complete at most one prepared transition per scheduling interval.
  const completed=actors.find(a=>a.pendingAvatar?.userData.realisticStatus==='ready');
  if(completed){this.finishPeerAvatar(completed);this.upgradeAt=now;return;}
  for(const a of actors){
   const demand=wanted.has(a);
   if(a.detailDemand!==demand){a.detailDemand=demand;a.detailDemandAt=now;}
  }
  // A loaded original is not an animation-quality setting. Never retire
  // a visible model just because another actor entered the detail budget
  // or adaptive FPS dropped. Keep offscreen originals across brief turns,
  // then release only outside the widest normal visibility band.
  const distance=a=>Math.hypot(a.target.position[0]-player.x,a.target.position[2]-player.z);
  for(const a of actors){
   const outside=!a.detailDemand&&a.g.visible===false&&distance(a)>NPC_MODEL_RETENTION_RADIUS;
   if(outside)a.detailOutsideAt??=now;else a.detailOutsideAt=null;
  }
  if(now-this.upgradeAt<450)return;
  const down=actors.find(a=>a.detail&&!a.detailDemand&&(
   !['ready','loading'].includes(a.g.userData.realisticStatus)&&now-a.detailDemandAt>=1800||
   a.detailOutsideAt!=null&&now-a.detailOutsideAt>=NPC_MODEL_RELEASE_MS));
  if(down){this.replacePeerDetail(down,false);this.upgradeAt=now;return;}
  // Model bytes are acquired independently of the serial rig/GPU queue.
  // Do not block a new identity because other transfers are still running.
  const pending=actors.find(a=>a.pendingAvatar?.userData.realisticStatus==='loading');
  // At most one extra original rig being prepared. Failed stages contain
  // only transforms (no placeholder meshes) and don't starve other actors.
  if(!pending){
   const retry=actors.find(a=>a.pendingAvatar?.userData.realisticStatus==='fallback'&&a.detailDemand&&
      now>=(a.pendingAvatar.userData.realisticRetryAt||0));
   if(retry){
    prepareRealistic(retry.pendingAvatar,normalizeCharacter(retry.pendingProfile.avatar),CHARACTER_OPTIONS);
    this.upgradeAt=now;return;
   }
   const change=actors.find(a=>!a.pendingAvatar&&a.pendingProfile&&a.detailDemand&&a.g.userData.realisticStatus==='ready');
   if(change){this.stagePeerAvatar(change);this.upgradeAt=now;return;}
  }
  const residentCount=actors.filter(a=>a.detail&&a.target.slot<0).length;
  const peerCount=actors.filter(a=>a.detail&&a.target.slot>=0).length;
  const next=[...wanted].filter(a=>!a.target.dead&&now-a.detailDemandAt>=(distance(a)<20?300:900)&&
   (!a.detail?now>=(a.g.userData.realisticRetryAt||0)&&(a.target.slot<0?residentCount<RESIDENT_MODEL_BUDGET:peerCount<PEER_MODEL_BUDGET):
    a.g.userData.realisticStatus==='fallback'&&now>=(a.g.userData.realisticRetryAt||0)))
   .sort((a,b)=>distance(a)-distance(b))[0];
  if(next){this.replacePeerDetail(next,true);this.upgradeAt=now;}
 }
 peerVisible(a,visible){
  const g=a.g;g.visible=visible;
  if(visible){if(g.parent!==this.scene){this.scene.add(g);a.poseAt=-Infinity;}}
  else if(g.parent===this.scene){stowBuilderTool(g);g.removeFromParent();a.poseElapsed=0;}
 }
 peerShadow(a,distance){
  const g=a.g,shadow=distance<this.performance.shadowActorRadius,
   key=[shadow,g.userData.realisticStatus,g.userData.staffApronRealistic?.uuid,a.target.weapon||''].join(':');
  if(key===a.shadowKey)return;
  a.shadowKey=key;g.traverse(o=>{if(o.isMesh){o.castShadow=shadow&&!(Array.isArray(o.material)?o.material.some(m=>m.transparent):o.material?.transparent);o.receiveShadow=shadow;}});
 }
 fireAvatar(weapon,direction,slot=null,age=0){
  if(age>=.36)return;
  const event={weapon,vertical:direction?.[1]||0,at:performance.now()-Math.max(0,age)*1000};
  if(slot===null)this.localShot=event;
  else if(Number.isInteger(slot)&&slot>=0){
   const actor=this.peers.get(slot);
   if(actor){actor.shotPose=event;actor.poseAt=-Infinity;}
  }
 }
 melee(kind){
  if(kind==='punch')this.rightPunch=!this.rightPunch;
  this.swing={kind,at:performance.now()};
 }
 step(dt,player,profile,third,models=null,weapon=null,seat=null,wounds=[],transfer=null,inVehicle=false,parachute=null,swimming=false){
  this.debrisFrame++;stepFractures(this.scene,dt);this.effects.update(dt);this.impactMarks?.stepWorld();this.village.rubble.step(dt);this.village.step(dt);
  this.bloodPools?.step(dt,this.terrain);
  this.blastFires?.step(player);
  this.houseFires?.step(player,this.viewRange?.effectRadius,this.performance?.resolution);
  if(this.buildingRuins?.size)for(const plot of this.buildingRuins.values()){
   setRuinVisible(plot,villageBoundsDistance(plot.bounds,player)<(this.viewRange?.radius??125)+20);
   plot.step(dt);
  }
  const prints=this.footprints;
  if(prints?.begin(dt,this.weather.state,this.terrain,this.weather.shelter,this.weather)){
   prints.mesh.material.color.setScalar(.06+.94*(1-(this.trafficNight||0)));
   if(profile&&!seat&&!transfer&&!inVehicle&&!parachute&&!swimming&&!player.jumpTime&&!this.weather.state.sheltered)
    prints.walk('local',player,player.yaw,player.stance);
  }
  for(const {row,size} of this.models.physicsModels()){const a=row.rotation*Math.PI/360;this.models.drawBody(row.id,{p:[row.x,row.y+Math.max(.015,size[1]*row.extent)/2,row.z],q:[0,Math.sin(a),0,Math.cos(a)]},row.hp);}
  const now=performance.now(),t=1-Math.exp(-dt*12);this.preparePeerDetails(player,now);
  const seconds=now/1000,storm=this.weather?.state?.storm||0;
  let stroke=null;
  if(swimming&&profile&&!seat&&!transfer&&!inVehicle&&!parachute){
   this.swimWater??=new SwimWater(this.scene);
   stroke=this.swimWater.sample(this,this.terrain,player,player.yaw,player.stance==='sprint',dt,seconds,storm);
  }
  this.swimSound=stroke?.contact ? .25+stroke.stroke*.46:0;
  this.swimBob=stroke?.depth ? .028*Math.sin(stroke.phase)+Math.max(-.08,stroke.depth-layout.swim.draft):0;
  this.volley?.step(now,this.traffic.presentationTime,this.terrain,player,this.performance.npcRadius);
  this.npcGait?.begin(now);
  const sampleNpc=(root,elapsed,moving,overlay)=>{
   if(!root.userData.realistic?.gaitPlan)return false;
   if(!this.npcGait&&typeof Worker!=='undefined'&&typeof window!=='undefined')this.npcGait=new NpcGaitClient();
   return !!this.npcGait?.sample(root,elapsed,moving,overlay,models);
  };
  // Real players and local input never share an NPC animation budget.
  // Oldest waiting poses first; every position still advances each frame.
  const actors=[...this.peers.values()];
  actors.sort((a,b)=>Number(b.target.slot>=0)-Number(a.target.slot>=0)||(a.poseAt??-Infinity)-(b.poseAt??-Infinity));
  let poseMs=0,poseCount=0,poseDeferred=0;
  // Worker results still require main-thread capture/application. Bound that
  // presentation work so a crowd cannot consume most of a display frame.
  const poseBudget=this.performance?.name?.includes('Fahren')?1.5:2.5;
  const poseAllowed=p=>{if(p.slot>=0||poseCount===0||poseMs<poseBudget)return true;poseDeferred++;return false;};
  const recordPose=(p,start)=>{if(p.slot<0){poseCount++;poseMs+=performance.now()-start;}};
  for(const a of actors){
   const g=a.g,p=a.target;let moving,animationDt=dt;
   if(p.dead){
    const age=Math.max(0,(now-a.deadSince)/1000),pose=villageDefeatPose(age,p.hitZone,p.slot%2===0?1:-1,p);
    if(p.fatalHit&&p.medicalState!=='loading'){
     g.position.fromArray(p.position);stepHitMotion(a,now);
    }else{
     g.position.x+=(p.position[0]-g.position.x)*t;g.position.z+=(p.position[2]-g.position.z)*t;
     g.position.y=p.position[1];
    }
    g.position.y+=pose.lift;
    const distance=Math.hypot(g.position.x-player.x,g.position.z-player.z);
    this.peerVisible(a,!!(p.medicalState||age<10)&&distance<(this.viewRange?.scoped?this.viewRange.radius:this.performance.npcRadius));
    poseFallenBody(g,pose,p.yaw);
    if(!g.visible)continue;
    if(pose.fallen&&p.fatalHit&&p.medicalState!=='loading')this.bloodPools?.observe(p,age,g);
    if(g.userData.nameTag)g.userData.nameTag.visible=false;
    // Articulate the skeleton during the collapse, freeze the final pose.
    // Collapse/knockdown overlays must obey the same budget as walking;
    // a pile of casualties used to bypass it and solve every rig each frame.
    const status=g.userData.realisticStatus||'placeholder';
    a.poseElapsed=Math.min(.25,(a.poseElapsed||0)+dt);
    if((p.slot>=0||now-a.poseAt>=1000/30-.5||a.deathPoseStatus!==status)&&poseAllowed(p)){
     const poseStart=performance.now(),elapsed=a.poseElapsed;a.poseElapsed=0;a.poseAt=now;
     if(!pose.fallen||!a.rested||a.deathPoseStatus!==status){
      // Immediate first and exact final collapse pose. The animated middle
      // uses the same native gait/defeat solver on a stripped worker rig.
      const offloaded=p.slot<0&&!pose.fallen&&sampleNpc(g,elapsed,false,{key:'defeat|'+a.deadSince,defeat:pose});
      if(!offloaded){
       if(pose.fallen||p.slot>=0)this.npcGait?.invalidate(g);
       resetRoomAvatarPose(g);animateCharacter(g,elapsed,false,'walk');applyVillageDefeatPose(g,pose);
      }
      a.rested=pose.fallen;a.deathPoseStatus=status;
     }
     applyVillageStaffUniform(g,p.maintenanceRole?'maintenance':p.staffRole);syncAvatarWounds(g,p.wounds);
     recordPose(p,poseStart);
    }
    this.peerShadow(a,distance);
    continue;
   }
   if(p.driverEjection&&a.ejectionSince!==undefined){
    const pose=driverEjectionPose(p.driverEjection,(now-a.ejectionSince)/1000,a.ejectionSeat);
    if(pose.seated>0&&a.ejectionSeat){const fit=a.ejectionSeat;pose.footwell=cabinFootwell(fit.seat||fit,fit.position[1],fit.scale||.82);}
    g.position.fromArray(pose.position);g.rotation.set(pose.pitch,pose.yaw,pose.roll,'YXZ');g.scale.setScalar(pose.scale);
    const distance=Math.hypot(g.position.x-player.x,g.position.z-player.z);
    this.peerVisible(a,distance<(this.viewRange?.scoped?this.viewRange.radius:this.performance.npcRadius));
    if(!g.visible)continue;
    a.poseElapsed=Math.min(.25,(a.poseElapsed||0)+dt);
    if(now-a.poseAt>=1000/30-.5&&poseAllowed(p)){
     const start=performance.now();resetRoomAvatarPose(g);animateCharacter(g,a.poseElapsed,false,'walk');
     applyCabinPose(g,pose);if(pose.seated<.1)applyVillageDefeatPose(g,{...pose,reach:pose.fallReach});
     applyVillageStaffUniform(g,p.maintenanceRole?'maintenance':p.staffRole);syncAvatarWounds(g,p.wounds);
     a.poseAt=now;a.poseElapsed=0;recordPose(p,start);
    }
    this.peerShadow(a,distance);continue;
   }
   if(p.seat){
    g.position.set(...p.seat.position);g.rotation.set(0,p.seat.yaw,0,'YXZ');moving=false;
   }else if(p.slot<0){
    const radius=this.viewRange?.scoped?this.viewRange.radius:this.performance.npcRadius;
    // Outside the existing visibility range, no vehicle-contact queries
    // or skeletal work are needed. Keep the latest network timeline.
    if(Math.hypot(p.position[0]-player.x,p.position[2]-player.z)>radius+8&&Math.hypot(g.position.x-player.x,g.position.z-player.z)>radius+8){this.peerVisible(a,false);g.position.set(...p.position);continue;}
    const pose=a.motion?.frame(now,dt,this.traffic.presentationTime);
    if(!pose)continue;
    let position=pose.position;
    if(a.downSince!==undefined||a.push){position=p.position;}
    else if(this.traffic.pedestrianBlocked(position)){
     if(!this.traffic.pedestrianBlocked(p.position))position=p.position;
     else if(a.lastClearPosition&&!this.traffic.pedestrianBlocked(a.lastClearPosition))position=a.lastClearPosition;
     else{this.peerVisible(a,false);continue;}
    }
    a.lastClearPosition=[...position];
    g.position.set(...position);animationDt=pose.delta;
    if(a.seatTransfer)g.rotation.y=pose.yaw;
    else g.rotation.y+=Math.atan2(Math.sin(pose.yaw-g.rotation.y),Math.cos(pose.yaw-g.rotation.y))*(1-Math.exp(-animationDt*12));
    moving=pose.moving;
    g.userData.villagePlayback=pose.playback;
   }else{
    const rows=this.traffic.predictionRows,height=p.stance==='crouch'?1.12:1.6;
    const pose=a.playerMotion?.frame(now,q=>!!rows&&freeBlocked(rows,...q,height)||this.traffic.pedestrianBlocked(q,height));if(pose){g.position.set(...pose.position);g.rotation.y=pose.yaw;moving=pose.moving;}
    else{g.position.set(...p.position);g.rotation.y=p.yaw;moving=false;}
   }
   const pushed=stepHitMotion(a,now);
   // World position remains continuous; only skeleton/pose work is throttled.
   const distance=Math.hypot(g.position.x-player.x,g.position.z-player.z);
   this.peerVisible(a,distance<(this.viewRange?.scoped?this.viewRange.radius:p.slot>=0?125:this.performance.npcRadius));
   if(!g.visible)continue;
   if(p.slot<0&&(a.downSince!==undefined||a.getUpAt!==undefined)){
    this.npcGait?.invalidate(g);
    const down=a.downSince!==undefined,age=down?Math.max(0,(now-a.downSince)/1000):Math.max(0,(now-a.getUpAt)/1000);
    if(!down&&age>=.70){
     a.getUpAt=undefined;a.downPoseStatus=null;a.poseAt=-Infinity;
    }else{
     const fall=villageFallPose(down?age:.48*(1-age/.70),p.slot%2===0?1:-1,.48);
     g.position.y+=fall.lift;g.rotation.set(fall.tilt,g.rotation.y,0,'YXZ');
     const status=g.userData.realisticStatus||'placeholder';
     if(status!==a.downPoseStatus&&poseAllowed(p)){
      const poseStart=performance.now();a.poseAt=now;
      resetRoomAvatarPose(g);animateCharacter(g,.1,false,'walk');a.downPoseStatus=status;
      recordPose(p,poseStart);
     }
     this.peerShadow(a,distance);continue;
    }
   }
   if(p.slot<0){
    g.rotation.x=0;g.rotation.z=0;
    if(p.activity==='evade'&&a.evadeSince!==undefined){
     const hop=Math.max(0,Math.min(1,(now-a.evadeSince)/460));
     g.position.y+=Math.sin(hop*Math.PI)*.17;g.rotation.x=-Math.sin(hop*Math.PI)*.13;
    }
   }
   const seatBlend=a.seatTransfer?npcSeatBlend(a,now):null;
   if(seatBlend!==null)moving=false;
   if(p.slot<0){
    // The smoothed walking cadence is deliberately capped. A running
    // stride instead follows the actual speed supplied by the server.
    g.userData.villageSprintSpeed=moving&&p.stance==='sprint'?(Math.hypot(p.velocity?.[0],p.velocity?.[2])||4):0;
   }
   if(prints?.active&&!pushed&&seatBlend===null&&distance<22&&!p.vehicle&&!p.seat&&!p.parachute&&!p.swimming&&!p.jumpTime&&!p.medicalInCar&&p.activity!=='evade')
    prints.walk(a,g.position,g.rotation.y,p.stance);
   const hitAge=a.hitAt===undefined||a.hitAt>now?Infinity:(now-a.hitAt)/1000;
   const interval=hitAge<.55&&distance<65?1/30:distance<12?(p.slot<0?Math.max(1/30,this.performance.nearPose):this.performance.nearPose):distance<this.performance.npcHighRadius?1/30:.10;
   a.poseElapsed=Math.min(.25,(a.poseElapsed||0)+animationDt);
   const status=g.userData.realisticStatus;
   if(now-a.poseAt<interval*1000-.5&&a.poseStatus===status){this.peerShadow(a,distance);continue;}
   if(!poseAllowed(p)){this.peerShadow(a,distance);continue;}
   const poseStart=performance.now();
   animationDt=a.poseElapsed;a.poseElapsed=0;a.poseAt=now;a.poseStatus=status;
   if((p.slot>=0&&p.parachute)||(p.swimming&&this.terrain)){
    if(p.slot>=0&&p.parachute){
     resetRoomAvatarPose(g);animateCharacter(g,animationDt,false,'walk');
     applyParachute(g,p.parachute,now);
    }
    else{
     this.swimWater??=new SwimWater(this.scene);
     const swim=this.swimWater.sample(a,this.terrain,g.position,g.rotation.y,p.stance==='sprint',animationDt,seconds,storm,distance<28);
     if(p.slot>=0||!sampleNpc(g,animationDt,false,{key:'swim',swim})){
      resetRoomAvatarPose(g);animateCharacter(g,animationDt,false,'walk');
      applySwimPose(g,swim);
     }
    }
    if(g.userData.roomAvatarProps?.size)updateRoomAvatarProp(g,models,null);
    syncAvatarWounds(g,p.wounds);this.peerShadow(a,distance);recordPose(p,poseStart);
    continue;
   }
   const reaction={age:hitAge,zone:a.hitZone,legs:p.slot<0?p.injuredLegs||[]:[],moving,remotePlayer:p.slot>=0,
    strength:p.hitStrength,wound:hitAge<.55?hitReaction(p):null};
   const seated=furniturePose(p.seat||a.seatTransfer?.anchor);
   const swing=a.swing&&!seated&&!p.weapon&&meleePhase(a.swing.kind,(now-a.swing.at)/1000);
   const lookYaw=p.seat?Math.atan2(Math.sin(p.yaw-p.seat.yaw),Math.cos(p.yaw-p.seat.yaw)):0;
   const atHome=p.slot<0&&homeActivity(p.activity);
   const resting=!!seated&&p.activity==='rest';
   const drink=p.slot<0&&drinkActivities.has(p.activity);
   const volley=p.slot<0&&volleyPose(p.activity);
   const doActivity=p.slot<0&&(drink||volley||seatBlend===null&&(!seated||atHome||resting))&&!p.weapon&&!swing&&hitAge>=.55;
   const gestureAge=volley&&Number.isFinite(p.volleyContact)&&Number.isFinite(this.traffic.presentationTime)
    ? Math.max(0,this.traffic.presentationTime-p.volleyContact+.4)
    : drink||volley||p.activity==='wave'?(now-(a.activityStart??now))*.001:0;
   const work=(p.builderRole||p.maintenanceRole)&&builderAction(p,moving,doActivity&&!pushed,distance);
   const activeActivity=!work&&doActivity&&(drink||volley||!moving&&(atHome||resting||['visit','browse','cafe','talk','wave','purchase','checkout','barista','repair'].includes(p.activity))||(g.userData.villageActivityWeight||0)>=.001);
   // Ordinary walking stays on the much smaller gait-only worker packet.
   // Send a skeleton hierarchy only for actual interactions or injuries.
   const complex=!!(swing||seated||p.weapon||hitAge<.55||reaction.legs.length||activeActivity);
   const overlay=complex?{key:JSON.stringify(['live',seated,p.weapon||null,swing?a.swing.seq:null,hitAge<.55?a.hitAt:null,a.hitZone,reaction.legs,p.activity||null,seatBlend!==null]),
    seat:seated,weapon:p.weapon||null,swing,rightPunch:a.swing?.seq%2===1,lookYaw,reaction,doActivity,activity:p.activity,gestureAge}:null;
   // The blend amount changes each frame, never the worker's state key.
   if(seatBlend!==null)seated.blend=seatBlend;
   const ambient=!work&&!complex&&!p.jumpTime&&p.activity!=='evade'&&p.activity!=='flee'&&distance<35;
   const playerStride=p.slot>=0&&moving&&!p.jumpTime&&!seated;
   if(ambient||playerStride){
    const pos=g.position;
    g.userData.outdoorWeather=this.weather&&this.weather.shelter.height(pos.x,pos.z)<=pos.y+1.73?this.weather.state:null;
   }
   const stride=playerStride&&this.weather?this.weather.footing(p.stance,g.userData.outdoorWeather):1;
   clearHumanPose(g);
   const offloaded=!work&&p.slot<0&&sampleNpc(g,animationDt,moving,overlay);
   if(!offloaded){
    if(p.slot>=0||work)this.npcGait?.invalidate(g);
    resetRoomAvatarPose(g);animateCharacter(g,animationDt*stride,moving,p.stance);
    if(p.slot>=0&&!seated)applyJumpPose(g,p.jumpTime,p.weapon);
    if(swing)applyMeleePose(g,swing,a.swing.seq%2===1);
    if(seated||p.weapon)applyRoomAvatarPose(g,seated,seated?null:p.weapon,lookYaw);
    applyVillageNpcReaction(g,reaction);
    if(p.slot<0)applyVillageStaffUniform(g,p.maintenanceRole?'maintenance':p.staffRole);
    if(doActivity&&!work)applyVillageActivity(g,p.activity,moving,animationDt,seated,gestureAge);
    if(p.weapon||g.userData.roomAvatarProps?.size)updateRoomAvatarProp(g,models,p.weapon,null,avatarShotPose(a.shotPose,p.weapon,now));
   }
   // Visible uniforms, wounds and prop meshes still belong to WebGL.
   if(offloaded&&p.slot<0)applyVillageStaffUniform(g,p.maintenanceRole?'maintenance':p.staffRole);
   if(p.builderRole||p.maintenanceRole)applyBuilderPose(g,work,now*.001+Math.abs(p.slot)*.417,!!p.maintenanceRole);
   if(drink||g.userData.beachDrink?.visible)syncBeachDrink(g,drink&&doActivity?p.activity:null);
   if(atHome||g.userData.spoon?.visible||g.userData.homeFace)syncHomeDetails(g,doActivity&&!moving?p.activity:null,seated);
   if(seated&&g.userData.nameTag)g.userData.nameTag.position.y=seated.kind==='lie'?1.22:(p.seat?.eye??1.20)+.54;
   if(ambient)applyHumanPose(g,animationDt,moving,p.slot,player);
   if(a.hitAt===undefined||a.hitAt<=now)syncAvatarWounds(g,p.wounds,a.hitZone==='fire'?Infinity:hitAge);
   this.peerShadow(a,distance);
   recordPose(p,poseStart);
  }
  this.npcGait?.flush(now);
  prints?.end();
  this.swimWater?.draw(this.terrain,seconds,storm,this.trafficNight||0);
  this.poseStats={updated:poseCount,deferred:poseDeferred,ms:poseMs,budget:poseBudget};
  this.remoteTransfers(now,dt,models);
  this.takeoverDoors(now);
  if(this.localCabin!==transfer){releaseCabinDoor(this.localCabin);this.localCabin=transfer;}
  const car=transfer&&profile&&cabinVehicle(this.traffic,transfer.id);
  const cabin=car&&cabinPose(car,transfer,player,profile.avatar);
  if(this.local&&(!third||!profile||!parachute||cabin))clearParachute(this.local);
  if(cabin){
   if(!this.local)this.local=this.avatar(profile);
   cabinFigure(this.local,cabin,dt,models,wounds);
   if(transfer.hideActor)this.local.visible=false;
   if(!transfer.takeover)showCabinDoor(car,transfer,cabin);
  }else if(third&&profile){
   if(!this.local)this.local=this.avatar(profile);
   this.local.scale.setScalar(1);
   this.local.visible=true;const moving=Math.hypot(this.local.position.x-player.x,this.local.position.z-player.z)>.005;
   if(seat?.position)this.local.position.fromArray(seat.position);
   else this.local.position.set(player.x,player.y,player.z);
   this.local.rotation.y=seat?.yaw??player.yaw;
   if(parachute||stroke){
    resetRoomAvatarPose(this.local);animateCharacter(this.local,dt,false,'walk');
    if(parachute)applyParachute(this.local,parachute,now);
    else applySwimPose(this.local,stroke);
    if(this.local.userData.roomAvatarProps?.size)updateRoomAvatarProp(this.local,models,null);
    syncAvatarWounds(this.local,wounds);
    return;
   }
   const stride=!seat&&moving&&!player.jumpTime&&this.weather?this.weather.footing(player.stance):1;
   resetRoomAvatarPose(this.local);animateCharacter(this.local,dt*stride,!seat&&moving,player.stance);
   if(!seat)applyJumpPose(this.local,player.jumpTime,weapon);
   applyRoomAvatarPose(this.local,furniturePose(seat),seat?null:weapon,seat?Math.atan2(Math.sin(player.yaw-seat.yaw),Math.cos(player.yaw-seat.yaw)):0);
   const swing=this.swing&&!seat&&!weapon&&meleePhase(this.swing.kind,(now-this.swing.at)/1000);
   if(swing)applyMeleePose(this.local,swing,this.rightPunch);
   else if(!seat&&!weapon&&!player.jumpTime){
    this.local.userData.outdoorWeather=this.weather&&!this.weather.state.sheltered?this.weather.state:null;
    applyHumanPose(this.local,dt,moving,profile.slot);
   }
   if(this.localImpact&&!seat){
    const hit=this.localImpact,age=(now-hit.at)/1000;
    if(age<.55)applyVillageNpcReaction(this.local,{...hit,age,remotePlayer:true,moving});
    else this.localImpact=null;
   }
   updateRoomAvatarProp(this.local,models,seat?null:weapon,null,avatarShotPose(this.localShot,weapon,now));syncAvatarWounds(this.local,wounds);
  }else if(this.local)this.local.visible=false;
 }
 clear(){
  releaseCabinDoor(this.localCabin);this.localCabin=null;
  for(const t of this.ejectionDoors?.values()||[])releaseCabinDoor(t);this.ejectionDoors?.clear();
  if(this.remoteCabins){for(const t of this.remoteCabins.values())endRemoteTransfer(t);this.remoteCabins.clear();}
  this.swing=null;this.localShot=null;
  this.blastFires?.clear();this.houseFires?.clear();
  this.roadWorks?.clear();
  this.village.syncRebuild(null);
  for(const plot of this.buildingRuins.values())plot.dispose();
  this.buildingRuins.clear();this.ruinTime=-Infinity;this.village.siteScars?.clear();
  this.setWorldDamage({});
  this.policeStation.setRuined(false);this.fireStation.setRuined(false);
  this.swimWater?.dispose();this.swimWater=null;
  this.volley?.dispose();this.volley=null;
  this.footprints?.clear();this.bloodPools?.clear();this.blastMarks.mesh.visible=false;this.blastVertices=null;this.blastSerial=null;this.groundRows=null;this.localImpact=null;
  this.npcGait?.close();this.npcGait=null;
  for(const job of this.textureJobs.values())job.controller.abort();this.textureJobs.clear();
  this.vegetationObstacleKey=null;
  this.weather.clear();this.traffic.weather=this.weather.state;this.weather.terrain=null;this.terrain=null;this.traffic.terrain=null;this.nature.clear();this.traffic.clear();this.village.setConstruction(null);this.village.roads.setStreetObjects([]);
  this.policeStation?.clear();
  this.townGrowth.clear();this.townStreets.clear();this.nature.townLots=null;
  this.constructionWork.clear();
  this.harbor?.userData.dispose();this.harbor=null;
  this.coast?.dispose();this.coast=null;this.traffic.aircraftEffects=null;
  this.fireStation?.clear();
  this.impactMarks.clearWorld();for(const root of this.impactProxies.values())root.removeFromParent();this.impactProxies.clear();
  this.generation++;this.revision=-1;this.blockKey=null;this.detailAt=-Infinity;this.upgradeAt=-Infinity;this.lastSunShadow=-Infinity;this.village.rubble.clear();this.village.forest.clearFalls();this.showPreview(null);this.sync([]);this.models.clear();this.modelRefs.clear();
  while(this.effects.items.length)this.effects.remove(0);this.effects.light.intensity=0;
  stepFractures(this.scene,Infinity);this.restingDebris.clear();
  this.groundRows=null;this.debrisFrame++;this.effects.fragments?.clear();
  if(this.local){clearRoomAvatarProps(this.local);disposeCharacter(this.local);this.local=null;}
  for(const mesh of this.meshes){this.scene.remove(mesh);mesh.dispose?.();}this.meshes=[];
  for(const m of this.materials.values())m.dispose();this.materials.clear();
  for(const t of this.textures.values())t.dispose();this.textures.clear();
 }
}


