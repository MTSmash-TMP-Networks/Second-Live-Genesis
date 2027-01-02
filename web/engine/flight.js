import {roundPart} from './harbor_fracture.js';
import catalog from './frontier_sites.json' with { type: 'json' };
import {splitSolids} from './structure_fracture.js';
import {createAircraft,createFrontierSites,siteKey} from './frontier_sites.js';
import {createFrontierWater} from './frontier_water.js';
import {AircraftShadow} from './aircraft_shadow.js';
import {AircraftReceivers} from './aircraft_receivers.js';

export function frontierSolids(coast,damage={},fractures={}){
 if(!coast)return [];
 const rows=Object.entries({...coast.sites,bridge:coast.bridge}).flatMap(([kind,site])=>
  site.parts.map(([name,x,y,z,w,h,d],i)=>{
   const id=kind+':'+name+':'+i;
   const part={id,kind,hp:damage[id]??100,bounds:[[x-w/2,y,z-d/2],[w,h,d]]};
   const bands=site.roundProfiles?.[name]??catalog[kind]?.roundProfiles?.[name];
   return bands?roundPart(part,{x,z,roundBands:bands}):part;
  }).filter(part=>part.hp>0));
 return splitSolids(rows,fractures,p=>siteKey(p.id));
}

export function aircraftBlocks(rows,x,y,z,h){
 if(!rows)return false;
 for(const {position:[px,py,pz],yaw,kind} of rows){
  if(y+h<py||y>py+2.35||Math.abs(px-x)>8||Math.abs(pz-z)>8)continue;
  const c=Math.cos(yaw),s=Math.sin(yaw);
  const u=Math.abs((x-px)*c-(z-pz)*s),v=(x-px)*s+(z-pz)*c;
  if(kind==='plane'?u<.94&&Math.abs(v)<3.65:
    u<1.22&&Math.abs(v)<2.7||u<.49&&v>=2.7&&v<7.8&&y+h>py+1.38)return true;
 }
 return false;
}

function disposeTree(group){
 group.removeFromParent();
 group.traverse(object=>{
  if(object.isInstancedMesh)object.dispose();
  object.geometry?.dispose();
  object.material?.map?.dispose();
  object.material?.dispose();
 });
}

export class CoastView{
 constructor(scene,doc,receivers=new AircraftReceivers()){
  this.receivers=receivers;
  this.water=createFrontierWater(doc,receivers.uniforms);
  this.sites=createFrontierSites(doc.frontier.sites);
  scene.add(this.water,this.sites);receivers.watch(this.water);receivers.watch(this.sites);
  this.aircraft=new Map();this.shadowLight=null;
  for(const home of doc.frontier.sites.airport?.aircraft||[]){
   const mesh=createAircraft(home.kind);
   mesh.position.fromArray(home.position);
   mesh.rotation.set(0,home.yaw,0,'YXZ');
   scene.add(mesh);
   const shadow=new AircraftShadow(mesh,doc,receivers,this.aircraft.size);
   this.aircraft.set(home.kind,{mesh,root:mesh,row:{...home,condition:'normal',spawnSeq:0,explosionSeq:0},shadow,fxSeed:120+this.aircraft.size});
  }
 }
 setDamage(damage={},fractures={}){
  this.sites.userData.setDamage(damage,fractures);
  this.water.userData.setDamage?.(damage);
 }
 sync(rows,now){
  for(const row of rows||[]){
   const entry=this.aircraft.get(row.id);
   if(!entry)continue;
   if((row.spawnSeq??0)<(entry.row.spawnSeq??0)||(row.explosionSeq??0)<(entry.row.explosionSeq??0))continue;
   const {mesh}=entry;
   const wrecked=row.condition==='exploded';
   if((row.spawnSeq??0)!==(entry.row.spawnSeq??0)||wrecked!==!!entry.wrecked||entry.row.driverSlot!==row.driverSlot||mesh.position.distanceToSquared({x:row.position[0],y:row.position[1],z:row.position[2]})>100){
    mesh.position.fromArray(row.position);
    mesh.rotation.set(row.pitch,row.yaw,row.bank,'YXZ');
   }
   if(wrecked!==!!entry.wrecked){
    // Meshes use vertex colors; tint the existing materials instead of
    // building or loading another high-detail model for an accident.
    mesh.traverse(o=>o.material?.color?.setScalar(wrecked?.22:1));
    entry.wrecked=wrecked;
   }
   entry.row=row;entry.at=now;entry.receivedAt=now;
  }
 }
 step(dt,now,vehicle){
  let own=null;
  for(const {mesh,row,at} of this.aircraft.values()){
   if(at===undefined)continue;
   const [x,y,z]=row.position,p=mesh.position,r=mesh.rotation;
   // Bound extrapolation when a packet is late. Smooth yaw across ±π.
   const t=Math.max(0,Math.min(.105,(now-at)/1000));
   const a=1-Math.exp(-dt*20);
   p.x+=(x-t*row.speed*Math.sin(row.yaw)-p.x)*a;
   p.y+=(y+t*row.climb-p.y)*a;
   p.z+=(z-t*row.speed*Math.cos(row.yaw)-p.z)*a;
   r.y+=Math.atan2(Math.sin(row.yaw-r.y),Math.cos(row.yaw-r.y))*a;
   r.x+=(row.pitch-r.x)*a;r.z+=(row.bank-r.z)*a;
   mesh.userData.animate(now/1000,row.power);
   if(row.id===vehicle)own={...row,x:p.x,y:p.y,z:p.z,yaw:r.y,aircraft:true};
  }
  return own;
 }
 setShadowLight(direction,strength,player,view,revision){
  this.shadowLight={direction,strength,player,view,revision};
 }
 renderShadows(renderer){
  const light=this.shadowLight;
  if(!light)return;
  for(const {shadow} of this.aircraft.values()){
   if(shadow.prepare(light.direction,light.strength,light.player,light.view,light.revision))
    shadow.render(renderer);
  }
 }
 dispose(){
  this.water.removeFromParent();this.water.dispose();
  this.sites.userData.clearDamage();disposeTree(this.sites);
  for(const {mesh,shadow} of this.aircraft.values()){shadow.dispose();disposeTree(mesh);}
  this.aircraft.clear();this.receivers.dispose();
 }
}


