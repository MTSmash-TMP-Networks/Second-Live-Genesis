// The first two sports cars and the ambulance have separate GLB door
// assemblies. The other models have one continuous skin (including the
// side glass). Split that skin in vehicle metres at its panel seams, so
// opening a door really reveals the cabin behind it. Never mutate a shared
// GLB buffer, the damage mesh, or the simulation's collision hull.
import * as THREE from 'three';
import {splitGeometry} from './cabin_cut.js';

// hinge X, Y sill, Y roof, Z hinge, Z latch, X inner, optional sloped
// A-pillar (Y belt, slope). Vehicle forward is -Z in the fitted frame.
const profiles={
 'luxury-suv':[.83,.41,1.429,-.67,.483,.594,.957,1.43],
 'custody':[.83,.42,1.429,.495,1.30,.594],
 'boxy-off-roader':[.82,.47,1.516,-.90,-.008,.61,1.021,1.39],
 'grand-tourer':[.84,.26,1.121,-.23,.96,.514,.816,1.73],
 'mustang-fastback':[.80,.34,1.235,-.61,.64,.59,.79,1.4],
 'tow-service':[.95,.751,2.127,-3.15,-2.015,.818],
 'fire-engine':[1.126,1.082,2.574,-3.202,-2.053,.96],
 'road-truck':[.983,.939,2.302,-2.508,-1.164,.867]
};

// Measured after fitting each replacement to vehicle coordinates. The
// original assetModel still identifies the traffic slot, not the body shell.
const fleetProfiles={
 silverado:[.774,.466,1.492,-.920,.145,.548,1.043,1.02],
 malibu:[.781,.294,1.228,-.838,.241,.568,.806,1.43],
 alpina:[.817,.335,1.448,-.870,.216,.545,.954,1.23],
 golf16:[.824,.158,1.198,-.740,.556,.554,.749,1.49],
 golf92:[.776,.302,1.340,-.760,.441,.535,.854,1.03],
 corvette:[.792,.258,1.054,-.442,.709,.510,.715,1.68]
};
const alpinaRear=[.817,.336,1.448,.224,1.132,.536];

export function cabinVehicle(traffic,id){
 const service=id==='ambulance'?traffic.medical:id==='tow-service'?traffic.service:null;
 if(service?.vehicleModel&&service.row&&service.truck)return {model:service.vehicleModel,row:service.row,root:service.truck,driver:service.driver};
 return traffic.cars.get(id);
}

export function doorProfile(car,rear){
 const fleet=car.model?.fleet;
 if(rear&&fleet==='alpina')return alpinaRear;
 if(!rear&&Object.hasOwn(fleetProfiles,fleet))return fleetProfiles[fleet];
 const row=car.row;
 return profiles[rear?'custody':row.fireEngine?'fire-engine':row.id==='tow-service'?row.id:row.assetModel]||profiles[row.kind];
}

function planes(profile,side){
 const [,bottom,top,front,back,inner,belt,slope]=profile;
 const cuts=[[side,0,0,-inner],[0,1,0,-bottom],[0,-1,0,top],[0,0,1,-front],[0,0,-1,back]];
 if(slope)cuts.push([0,-slope,1,belt*slope-front]);
 // The fleet models share meshes between the outer door and the footwell.
 // Follow the inward rake of the side glass but leave the seat and dash
 // fixed below the belt line. The cutter's mask supports up to eight planes.
 if(Object.values(fleetProfiles).includes(profile)){
  cuts.push([side,.09,0,-inner-.09*belt],[side,0,1,-front-profile[0]+.043]);
 }
 // Keep the rear wheel arch clear when the prisoner door opens.
 if(profile===profiles.custody||profile===alpinaRear)cuts.push([0,1.35,-1,.014]);
 return cuts;
}

// Send just the affected buffers and transforms. The original arrays
// remain in use by Three, including while the worker is preparing a door.
function describe({source,transform,cuts}){
 const attributes={};
 for(const [name,a] of Object.entries(source.attributes)){
  attributes[name]={array:a.array,offset:a.offset||0,stride:a.data?.stride||a.itemSize,
                    count:a.count,itemSize:a.itemSize,normalized:a.normalized};
 }
 return {attributes,index:source.index?.array,transform:transform.elements,cuts};
}

function cutDoor(car,profile,side){
 const root=car.model.root,hinge=new THREE.Group(),parts=[],candidates=[],cuts=planes(profile,side);
 root.updateWorldMatrix(true,true);
 const inverse=root.matrixWorld.clone().invert();
 hinge.position.set(side*profile[0],0,profile[3]);
 hinge.name=profile===profiles.custody||profile===alpinaRear?'Prisoner door':'Cabin door';
 root.traverseVisible(mesh=>{
  if(!mesh.isMesh||mesh.isSkinnedMesh||mesh.isInstancedMesh||!mesh.geometry?.attributes.position||
     Array.isArray(mesh.material)||/wheel|caliper|steer|seat|tyre|tire|chassis|windshield|brake|disc|rim|light|grille|dash|bonnet/i.test(mesh.name))return;
  const transform=inverse.clone().multiply(mesh.matrixWorld),source=mesh.geometry;
  if(!source.boundingBox)source.computeBoundingBox();
  const box=source.boundingBox.clone().applyMatrix4(transform);
  if(box.min.y>profile[2]||box.max.y<profile[1]||box.min.z>profile[4]||box.max.z<profile[3]||
      (side===1?box.max.x:-box.min.x)<profile[5])return;
  // This coupe merges seat bolsters and door lining in the same mesh.
  // Leave the bolster inside without cutting off the inward-leaning glass.
  const lining=profile===profiles['grand-tourer']&&/^interior/i.test(mesh.name);
  candidates.push({source,transform,mesh,cuts:lining?[[side,0,0,-.665],...cuts.slice(1)]:cuts});
 });
 const rig={root,hinge,parts},items=candidates.map(describe);
 const assemble=(split,i)=>{
  if(!split)return;
  const {source,mesh,transform}=candidates[i];
  const rest=new THREE.BufferGeometry(),panel=new THREE.BufferGeometry();
  for(const [name,array] of Object.entries(split.attributes)){
   const attr=new THREE.BufferAttribute(array,source.attributes[name].itemSize);
   rest.setAttribute(name,attr);panel.setAttribute(name,attr);
  }
  rest.setIndex(new THREE.BufferAttribute(split.fixed,1));
  panel.setIndex(new THREE.BufferAttribute(split.moving,1));
  rest.boundingSphere=panel.boundingSphere=source.boundingSphere;
  // Retain original local positions. The police wrap samples them in its
  // shader, independently of the animated hinge and the car's world pose.
  // The simplified shells omit the back of the door skin. Only the open
  // panel needs a reverse face. Keep the shared body material untouched.
  const backing=car.model.fleet&&mesh.material.name==='paint_body'&&mesh.material.side===THREE.FrontSide
   ?mesh.material.clone():null;
  if(backing)backing.side=THREE.DoubleSide;
  const part=new THREE.Mesh(panel,backing||mesh.material);
  part.matrixAutoUpdate=false;part.matrix.copy(transform);
  part.matrix.elements[12]-=hinge.position.x;part.matrix.elements[14]-=hinge.position.z;
  part.receiveShadow=mesh.receiveShadow;part.renderOrder=mesh.renderOrder;
  hinge.add(part);
  parts.push({source,mesh,rest,panel,backing});
 };
 const fallback=()=>items.forEach((item,i)=>assemble(splitGeometry(item),i));
 // This is a separate, one-shot instance. Never queue geometry work in
 // front of the active driver's prediction or collision requests.
 if(typeof Worker==='function'){
  const finish=results=>{
   if(!rig.worker)return;
   rig.worker.terminate();rig.worker=null;
   if(results)results.forEach(assemble);else fallback();
  };
  try{
   const worker=rig.worker=new Worker('/engine/vehicle-physics-worker.bundle.js',{type:'module',name:'Second Live door'});
   worker.onmessage=({data})=>{if(data.type!=='ready')finish(data.doors);};
   worker.onmessageerror=worker.onerror=()=>finish();
   worker.postMessage({type:'cabin',items});
  }catch{rig.worker?.terminate();rig.worker=null;fallback();}
 }else fallback();
 return rig;
}

export function closeCabinDoor(transfer){
 const rig=transfer?.door;
 if(!rig)return;
 if(rig.parts){
  rig.hinge.removeFromParent();
  for(const p of rig.parts)if(p.mesh.geometry===p.rest)p.mesh.geometry=p.source;
 }
 rig.hinge.quaternion.copy(rig.closed);
}

export function releaseCabinDoor(transfer){
 if(!transfer)return;
 closeCabinDoor(transfer);
 if(transfer.door?.worker){transfer.door.worker.terminate();transfer.door.worker=null;}
 for(const p of transfer.door?.parts||[]){p.panel.dispose();p.rest.dispose();p.backing?.dispose();}
 transfer.door=null;
}

export function showCabinDoor(car,transfer,pose){
 const {side,reach}=pose,root=car.model.root;
 let rig=transfer.door;
 if(rig&&(rig.root!==root||rig.side!==side||rig.parts?.some(p=>!p.mesh.parent||!p.mesh.visible||p.mesh.geometry!==p.source&&p.mesh.geometry!==p.rest))){
  releaseCabinDoor(transfer);rig=null;
 }
 if(!rig){
  const hinge=!transfer.custodySide&&root.getObjectByName(side<0?'door_L':'door_R');
  const profile=doorProfile(car,!!transfer.custodySide);
  if(!hinge&&!profile)return;
  rig=transfer.door=hinge?{root,hinge}:cutDoor(car,profile,side);
  rig.side=side;rig.closed=rig.hinge.quaternion.clone();
 }
 if(reach<=0){closeCabinDoor(transfer);return;}
 if(rig.parts){
  for(const p of rig.parts)p.mesh.geometry=p.rest;
  if(!rig.hinge.parent)root.add(rig.hinge);
 }
 rig.hinge.quaternion.copy(rig.closed);
 rig.hinge.rotateY(side*1.30*reach);
}
