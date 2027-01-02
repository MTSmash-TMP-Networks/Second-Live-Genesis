import * as THREE from 'three';
import {GroundLightBatch} from '../web/engine/street_finish.js';
import {VillageRoads} from '../web/engine/village_landscape.js';
import {PublicParks} from '../web/engine/public_parks.js';
import {BeachBall} from '../web/engine/beach_volley.js';
import {AircraftReceivers} from '../web/engine/aircraft_receivers.js';
import {windowRoom,windowLightLevel} from '../web/engine/village.js';
import {TrafficView,publicShuttleModel,taxiPassengerSeat,importedVehicleSatisfied} from '../web/engine/free_traffic.js';
import {foregroundAvatarStatus,policeLobbyLights} from '../web/engine/free_world.js';
import {VillageInterior} from '../web/engine/village_interior.js';
import {skipZeroNpcLight} from '../web/engine/npc_pbr_lighting.js';

function policeReception(renderer,assert){
 const scene=new THREE.Scene(),root=new THREE.Group(),interior=new VillageInterior(scene,{stableLighting:true});
 root.position.set(-20,0,85);root.rotation.y=Math.PI/2;scene.add(root);
 const view={root,model:{collapsed:false}},player={x:-17,y:.06,z:85},slots=interior.lightPool.slice();
 const anchors=policeLobbyLights(view);
 const select=(night,eye=player)=>interior.setNight(night,eye,32,6,policeLobbyLights(view));
 const active=()=>slots.filter(l=>l.intensity>0);
 const camera=new THREE.OrthographicCamera(-.2,.2,.2,-.2,.1,10);
 // Check reflected light on front-facing PBR surfaces at the server's
 // reception and patrol posts, isolated from the time-of-day sky.
 const material=new THREE.MeshStandardMaterial({color:0x91674f,roughness:.65});
 material.onBeforeCompile=skipZeroNpcLight;
 const probe=new THREE.Mesh(new THREE.PlaneGeometry(.5,.5),material);
 probe.rotation.y=Math.PI/2;scene.add(probe);
 const gl=renderer.getContext(),pixel=new Uint8Array(4);
 const read=(x,z)=>{
  probe.position.set(x,1.56,z);camera.position.set(x+3,1.56,z);camera.lookAt(probe.position);
  renderer.render(scene,camera);gl.readPixels(64,64,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
  assert(gl.getError()===gl.NO_ERROR,'Station lighting WebGL');
  return pixel[0];
 };
 for(const night of [0,.5,1]){
  select(night);
  assert(active().length===3&&policeLobbyLights(view)===anchors,'Station lost lights or rebuilt anchors');
  assert(read(-20.83,85)>65&&read(-18.35,82.15)>35&&read(-18.35,90.2)>35,'Dark police staff');
 }
 const full=active()[0].intensity;
 select(1,{...player,x:0});
 assert(active().length===3&&active().every(l=>l.intensity<full),'Station approach fade');
 select(1,{...player,x:20});assert(!active().length,'Distant lobby consumed slots');
 view.model.collapsed=true;select(1);assert(!active().length&&read(-20.83,85)===0,'Ruin still emits light');
 view.model.collapsed=false;select(1);
 assert(active().length===3&&slots.length===6&&slots.every((l,i)=>l===interior.lightPool[i]&&!l.castShadow),'Repair changed the light budget');
 view.model=null;select(1);assert(!active().length,'Removed station kept its lights');
 probe.geometry.dispose();material.dispose();
}
// Exercise the real TrafficView handoff for both the occupied car and bus.
// Only the module anchors matter here, so no remote model bank is needed.
function hospitalDriveBy(assert){
 const scene=new THREE.Scene(),traffic=new TrafficView(scene),view=traffic.medical;
 const station=view.station=new THREE.Group();scene.add(station);station.position.set(27,0,15);
 view.stationRow={modelFit:{hospital:{center:[4.43,0,-9.29],size:[44.25,28.71,25.22]}}};
 const room=(x,y,z)=>{
  const node=new THREE.Group();node.position.set(x,y,z);node.visible=false;
  node.userData.hospitalDoors=[];station.add(node);
  view.interiorModules.set(node.uuid,node);view.interiorLightAnchors.push([x,y+2.45,z]);
  return node;
 };
 const entrance=room(0,.12,-2.07);
 const cells=new THREE.InstancedMesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial(),6);
 cells.userData.entranceCount=2;view.interiorArchitectureMeshes.add(cells);station.add(cells);
 for(let floor=0;floor<6;floor++)for(let i=0;i<5;i++){
  room((i-2)*4,.12+floor*3.6,-10).userData.hospitalStair=i===4&&floor<5;
 }
 view.interiorLights=Array.from({length:4},()=>new THREE.PointLight(0xffffff,0,9));
 const visible=()=>[...view.interiorModules.values()].filter(node=>node.visible);
 const mounted=()=>view.interiorLights.filter(l=>l.parent).length;
 let now=0;
 function step(z,vehicle,y=.12,scoped=false){
  traffic.step(.05,{x:27,y,z},vehicle,false,0,now+=300,scoped,vehicle==='bus-1'?'passenger':'driver');
 }
 for(const id of ['car-1','bus-1','ambulance']){
  for(const z of [43,36,29,25]){
   step(z,id);assert(station.visible&&!view.interiorVisible&&!visible().length&&!mounted(),'Forecourt activated hospital rooms or lights');
  }
  step(21,id);assert(entrance.visible&&visible().length===1&&cells.count===2&&!mounted(),'Vehicle must see the entrance without activating other floors');
  step(24,id);assert(view.interiorVisible,'Missing hysteresis at entrance');
  step(28,id);assert(!view.interiorVisible&&!visible().length,'Rooms stayed visible after departure');
 }
 step(29,null);assert(!mounted(),'A dark light pool changed the global shaders');
 step(15,null);assert(entrance.visible&&visible().length===6&&cells.count===6&&mounted()===4,'Lobby lost lighting or clinical rooms');
 step(5,null,1.92);assert(visible().length===11,'Stairs must show both adjoining floors');
 step(5,null,18.12);assert(visible().length===6&&visible().every(n=>n.position.y>18||n.userData.hospitalStair),'Missing stair landing on top floor');
 step(36,null,.12,true);assert(visible().length===31,'Scoped hospital view is incomplete');
 step(15,null);step(15,'bus-1');assert(!mounted(),'Boarding left the light pool active');
 view.burnedBuildings=new Set(['hospital']);step(15,null);
 assert(!view.interiorVisible&&!visible().length&&!mounted(),'Burned hospital still active');
 traffic.clear();cells.dispose();cells.geometry.dispose();cells.material.dispose();
}

export async function run(offline=false){
 const assert=(ok,message)=>{if(!ok)throw Error(message);};
 hospitalDriveBy(assert);
 const root=new THREE.Group(),scene=new THREE.Scene();scene.add(root);
 const ground=new THREE.Mesh(new THREE.PlaneGeometry(30,30),new THREE.MeshBasicMaterial({color:0x101010}));
 ground.rotation.x=-Math.PI/2;scene.add(ground);
 const camera=new THREE.OrthographicCamera(-8,8,8,-8,.1,30);camera.position.set(0,10,0);camera.up.set(0,0,-1);camera.lookAt(0,0,0);
 const renderer=new THREE.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});renderer.setSize(128,128);document.body.appendChild(renderer.domElement);
 policeReception(renderer,assert);
 const batch=new GroundLightBatch(root,2);
 batch.begin();batch.add(0,0,0,4,4,new THREE.Color(0xffdfac),.5,()=>.14);batch.end();
 const read=()=>{renderer.render(scene,camera);const gl=renderer.getContext(),pixel=new Uint8Array(4);gl.readPixels(64,64,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);assert(gl.getError()===0,'WebGL error');return pixel[0];};
 const day=read();batch.setLevel(1);const night=read();
 assert(night>day+25,'Distant glow does not illuminate ground');
 scene.fog=new THREE.Fog(0x000000,1,3);const fogNight=read();batch.setLevel(0);const fogDay=read();assert(Math.abs(fogNight-fogDay)<4,'Glow does not fade in distance fog');scene.fog=null;
 assert(batch.geometry.drawRange.count===216,'Expected single batched footprint');batch.dispose();
 const roads=new VillageRoads(new THREE.Group(),(root,p,s,m)=>{const o=new THREE.Mesh(new THREE.BoxGeometry(1,1,1),m);o.position.set(...p);o.scale.set(...s);root.add(o);return o;},{stableLighting:true});
 // Authoritative fixture rows, no dependence on client-side site placement.
 roads.setStreetObjects(Array.from({length:20},(_,i)=>({id:i===19?'lamp:park:test':'lamp:road:test:'+i,asset:'street-lamp',position:[i*8,0,0],yaw:0})));
 roads.setNight(1,{x:0,z:0},8);
 assert(roads.lampSites.length===20&&roads.glows.count===20,'All streetlights must retain a visible glow');
 assert(roads.lightPool.length===8&&roads.lightPool.every(l=>!l.castShadow),'Dynamic light budget increased');
 const damaged='lamp:road:test:0';roads.setDamage({[damaged]:0});assert(roads.glows.count===19,'Destroyed lamp still glowing');
 roads.setDamage({});assert(roads.glows.count===20,'Repaired lamp must glow again');roads.setNight(0,{x:50,z:0},8);assert(!roads.glows.mesh.visible&&roads.lightPool.every(l=>l.intensity===0),'Daylight must turn street lighting off');
 roads.clear();
 const parkRoot=new THREE.Group(),snow={value:0},parks=new PublicParks(parkRoot,snow);scene.add(parkRoot);
 const fixture={id:'park-test',label:'Lindenpark',kind:'park',side:1,bounds:[[-5,0,-6],[10,.02,12]],
  paths:[[[-3,0,-.7],[5,.02,1.4]]],colliders:[
   {id:'park-test:bench-0',type:'sofa',side:-1,bounds:[[2,0,1],[.64,.94,2.16]]},
   {id:'park-test:flowers-0',type:'planter',bounds:[[-4,0,2],[2.1,.45,.84]]},{id:'park-test:sign',type:'sign',bounds:[[-4,0,-3],[.22,1.55,1.1]]}]};
 const receivers=new AircraftReceivers();receivers.watch(parkRoot);
 parks.set([fixture]);const group=parkRoot.children[0];
 assert(group.children.filter(o=>o.isInstancedMesh).length<=9,'Park is not render-batched');
 assert(group.children.filter(o=>o.isInstancedMesh).some(o=>o.count>=8),'Missing shared furniture/plant geometry');
 const sun=new THREE.DirectionalLight(0xffffff,2);sun.position.set(6,9,3);scene.add(sun,new THREE.AmbientLight(0xffffff,1));
 const clear=read();snow.value=1;const snowy=read();assert(snowy>clear,'Park paths must use the shared snow coverage');
 parks.set([structuredClone(fixture)]);assert(parkRoot.children[0]===group,'Unchanged park was rebuilt');
 const beach={id:'beach-test',label:'Sonnenstrand',kind:'beach',side:1,bounds:[[2,.5,2],[5,.02,8]],paths:[],colliders:[]};
 for(let i=0;i<8;i++){beach.colliders.push({id:'beach-east:lounger-'+i,type:'bed',side:1,bounds:[[3,.5,2+i*2],[2.15,.84,.86]]},{id:'beach-east:umbrella-'+i,type:'umbrella',color:i%2,bounds:[[2,.5,3+i*2],[.12,2.38,.12]]});}
 parks.set([fixture,beach]);const beachGroup=parkRoot.children[1];
 assert(beachGroup.children.length===0,'Beach exposed substitutes during load');
 renderer.render(scene,camera);
 const busRow={id:'bus-1',publicBus:true,kind:'suv',assetModel:'city-shuttle',color:'#ffb519',collisionShape:{size:[2.04,2.38,5.25],base:.12}};
 const bus=publicShuttleModel(busRow);scene.add(bus.root);renderer.render(scene,camera);
 assert(!bus.root.visible&&!bus.wheels.some(w=>w.spin.children.length),'Bus exposed a placeholder during load');
 assert(bus.wheels.length===4&&bus.driver&&bus.nativeLights&&importedVehicleSatisfied({row:busRow,model:bus,lod:0},0),'Bus has no complete model or blocks import preload');
 assert(new THREE.Box3().setFromObject(bus.root).getSize(new THREE.Vector3()).z<5.4,'Bus exceeds physical length');
 // A late model must respect breaks received while it was loading.
 parks.setDamage({'beach-east:lounger-2':0});
 const [loaded]=await Promise.all([bus.ready,parks.beachReady]);
 assert(!new THREE.Raycaster(new THREE.Vector3(4,1.8,6.43),new THREE.Vector3(0,-1,0)).intersectObject(beachGroup,true).length,'Late GLB revived a broken lounger');
 parks.setDamage({});
 const originals=beachGroup.children.slice();
 parks.set(structuredClone([fixture,beach]));
 assert(parkRoot.children[1]===beachGroup&&originals.every(m=>m.parent===beachGroup),'Rebuilt unchanged beach');
 // The hip joint needs clearance above the seat, as do the heels on the deck.
 parkRoot.updateMatrixWorld(true);
 const topAt=(group,x,z)=>new THREE.Raycaster(new THREE.Vector3(x,1.8,z),new THREE.Vector3(0,-1,0))
  .intersectObject(group,true)[0]?.point.y;
 const bench=topAt(group,2.32,2.08),edge=topAt(group,2.064,2.08);
 assert(bench>.49&&bench<.55&&edge<bench&&edge>.45,'Bench cuts through seated thighs');
 assert(loaded===!offline&&bus.root.visible===loaded,'Only the loaded school bus may be displayed');
 const size=new THREE.Box3().setFromObject(bus.root).getSize(new THREE.Vector3());
 if(loaded)assert(size.z>5&&size.z<5.4&&size.x<2.32&&size.y<2.52,'School bus does not fit its stops');
 const eye=new THREE.Vector3(...taxiPassengerSeat(bus.driver).eye);
 assert(eye.z>bus.driver.eye[2]+.6,'Bus passenger placed in the entrance');
 bus.root.updateMatrixWorld(true);
 const view=new THREE.Raycaster(eye,new THREE.Vector3(0,0,-1),0,3);
 assert(!view.intersectObject(bus.root).some(hit=>!hit.object.material.transparent),'Opaque bus windscreen');
 if(offline){
  assert(!beachGroup.children.length,'Missing assets exposed substitute beach furniture');
 }else{
  const head=topAt(beachGroup,4.075-.602,2.43)-.5,deck=topAt(beachGroup,4.075+.74,2.43)-.5;
  assert(head>.67&&head<.75&&deck>.58&&deck<.64,'Lounger and reclining pose have different supports');
  const body=bus.root.getObjectByName('School bus body');
  assert(body?.material.map&&bus.wheels.every(w=>w.spin.children.length===1&&w.spin.children[0].name==='wheel'),'Missing textured body or wheel');
  assert(beachGroup.children.length===2,'Beach fallback still visible alongside GLBs');
  for(const name of ['beach-lounger','beach-umbrella']){
   const mesh=beachGroup.getObjectByName(name);
   assert(mesh?.isInstancedMesh&&mesh.count===8&&mesh.geometry.index.count<=18000&&mesh.material.map&&mesh.castShadow,name+' missing or over budget');
  }
  const shade=beachGroup.getObjectByName('beach-umbrella');
  assert(shade.instanceColor.getX(0)!==shade.instanceColor.getX(1),'Lost alternating umbrella fabrics');
 }
 const kiosk={...beach,colliders:[...beach.colliders,{id:'beach-east:bar',type:'beach-bar',bounds:[[3.92,.5,20.72],[.6,1.08,2.56]]},
  {id:'beach-east:volley-net',type:'volley-net',bounds:[[1.2,1.25,29.96],[5.6,1,.08]],width:5.6,length:12}]};
 parks.set([fixture,kiosk]);
 const barState=parks.fixtures.get('beach-east:bar');
 assert(!barState.labels.length&&!parkRoot.getObjectByName('beach-bar'),'Exposed bar or sign before load');
 await parks.beachReady;parkRoot.updateMatrixWorld(true);
 const barGroup=parkRoot.children[1],bar=barGroup.getObjectByName('beach-bar');
 assert(offline?!bar:bar?.isInstancedMesh&&bar.count===1&&bar.geometry.index.count<30000&&bar.material.map&&bar.castShadow,'Unexpected beach bar model');
 const counter=topAt(barGroup,4.2,22);
 assert(offline?counter===undefined:counter>1.55&&counter<1.61,'Counter outside interaction bounds '+counter);
 assert(parks.lines?.parent===barGroup&&parks.lines.geometry.index.count>300,'Missing court boundaries');
 const after=parkRoot.children[0],benchKey='park-test:bench-0',fallen={
  [benchKey]:0,'park-test:sign':0,'beach-east:lounger-0':0,
  'beach-east:umbrella-0':0,'beach-east:bar':0,'beach-east:volley-net':0
 };
 const boards=after.children.find(m=>m.material===parks.materials.wood);
 const flower=after.children.find(m=>m.material===parks.materials.flower),flowerVersion=flower.instanceMatrix.version;
 parks.setDamage({[benchKey]:40});
 assert(flower.instanceMatrix.version===flowerVersion,'Damage uploaded unrelated park batches');
 assert(boards.count>0&&boards.instanceColor.getX(0)<.65,'Damaged bench did not darken');
 const stable=boards.instanceMatrix.version;parks.setDamage({[benchKey]:40});
 assert(boards.instanceMatrix.version===stable,'Identical damage reuploaded the batch');
 const label=barState.labels[0];
 assert(offline?!label:label?.visible,'Bar sign missing or floating');
 const shade=barGroup.getObjectByName('beach-umbrella'),secondColor=shade?.instanceColor.getX(1);
 parks.setDamage(fallen);read();
 assert(boards.count===0&&topAt(after,2.32,2.08)<.2,'Broken bench still solid');
 assert(!label?.visible&&!topAt(barGroup,4.2,22),'Destroyed bar or sign still present');
 assert(!topAt(barGroup,4.075+.74,2.43)&&(offline?!topAt(barGroup,4.075+.74,4.43):topAt(barGroup,4.075+.74,4.43)>1),'Wrong lounger removed');
 assert(parks.debris?.visible&&parks.debris.count>10,'No park debris');
 if(shade)assert(shade.count===7&&shade.instanceColor.getX(0)===secondColor,'Parasol lost fabric after compaction');
 parks.setDamage({});read();
 assert(!parks.debris.visible&&(offline?!label:label?.visible)&&boards.instanceColor.getX(0)===1,'Repair left debris or darkening');
 assert(topAt(after,2.32,2.08)>.49,'Repair did not restore bench');
 if(offline)assert(!topAt(barGroup,4.2,22)&&!topAt(barGroup,4.815,2.43),'Repair exposed missing models');
 else assert(topAt(barGroup,4.2,22)>1.55&&topAt(barGroup,4.815,2.43)>1&&
  bar.parent===barGroup&&shade.parent===barGroup,'Repair did not restore original fixtures');
 const ball=new BeachBall(parkRoot);
 ball.sync({start:10,from:[4,1.14,27.36],to:[4,1.14,32.64],duration:1.6,rise:3.1392},10,0);
 ball.step(800,10.8,null,{x:4,z:28},40);
 assert(ball.mesh.visible&&Math.abs(ball.mesh.position.z-30)<.001&&ball.mesh.position.y>4,'Ball did not clear the net');
 ball.sync(null);
 assert(!ball.mesh.visible&&!ball.shadow.visible,'Ball remained after the rally');
 ball.dispose();
 const entrance=new THREE.Raycaster(new THREE.Vector3(1.7,1.6,-.70),new THREE.Vector3(-1,0,0),0,1);
 bus.foldDoor(true,.6);read();
 assert(!entrance.intersectObject(bus.root).length,'Folding door obstructs the entrance');
 bus.foldDoor(false,.6);read();
 assert(entrance.intersectObject(bus.root.getObjectByName('Bus entrance')).length,'Bus leaves stop with open door');
 const express=new TrafficView(new THREE.Scene(),{streaming:true});
 const trip={...busRow,id:'bus-2',busLine:2,position:[0,.085,0],yaw:0,speed:0,hp:100,damage:[0,0,0,0],
  busPassengers:[0,1].map(seat=>({slot:-1430-seat,seat,avatar:{model:3+seat}}))};
 express.sync([trip]);
 const shuttle=express.cars.get(trip.id);
 await shuttle.model.ready;
 const [left,right]=shuttle.busRiders;
 assert(!left.root&&!right.root,'Sync eagerly created cabin rigs');
 const occupants=express.prepareCabinActors();
 assert(occupants.length===2&&occupants[0]===left.root&&occupants[1]===right.root,'Missing distant riders during preparation');
 let clock=performance.now();
 const frame=x=>express.step(.05,{x,y:0,z:0},null,false,0,clock+=80);
 // This fixture has the authored bus and no avatar bank. Keep the same
 // carriers through a pending download, retry delay and rig attachment.
 left.root.userData.realisticStatus='loading';
 Object.assign(right.root.userData,{realisticStatus:'fallback',realisticRetryAt:Infinity});
 frame(400);frame(4);
 for(const root of occupants){
  let meshes=0;root.traverse(o=>{if(o.isMesh)meshes++;});
  assert(root.worldAssetOwner===express.scene&&root.userData.originalOnly&&!root.visible&&!meshes&&!root.userData.vehicleSeatFit,
   'An unfinished rider exposed a temporary body or pose');
  // Minimal Three rig fixture for the actual incremental seat fitter.
  const pivot=new THREE.Group(),model=new THREE.Mesh(new THREE.BoxGeometry(.2,1.2,.2),new THREE.MeshBasicMaterial());
  model.position.y=.6;pivot.add(model);root.add(pivot);
  const mixer=new THREE.AnimationMixer(model),action=name=>mixer.clipAction(new THREE.AnimationClip(name,1,[])).play();
  root.userData.realistic={pivot,model,mixer,actions:{idle:action('idle'),walk:action('walk')},time:0};
  root.userData.realisticStatus='ready';
 }
 for(let i=0;i<20;i++)frame(4);
 if(offline)assert(!left.root.visible&&!right.root.visible,'Passengers floated above an unavailable bus');
 else{
  assert(left.root.visible&&right.root.visible&&left.root.position.x<0&&right.root.position.x>0,'Missing seated hotel passengers');
  assert(left.root.position.z>eye.z+.5,'Hotel passenger occupies the player seat');
  const fits=occupants.map(g=>g.userData.vehicleSeatFit);
  frame(400);frame(4);
  assert(express.prepareCabinActors().every((g,i)=>g===occupants[i]&&g.visible&&g.userData.vehicleSeatFit===fits[i]&&fits[i]?.rig===g.userData.realistic),
   'Distance changed a prepared rider or repeated a seat fit');
 }
 express.sync([{...trip,busPassengers:trip.busPassengers.slice(1)}]);
 assert(!left.root.parent&&shuttle.busRiders[0]===right,'Wrong passenger left the bus');
 express.sync([]);
 assert(!right.root.parent,'Bus passenger remained after vehicle removal');
 parks.set([]);assert(parkRoot.children.length===0,'Old park still rendered');receivers.dispose();
 renderer.dispose();
 const pane={index:4,face:2,bounds:[[0,1,1],[.1,1,1]]},room={index:2,floor:0,zones:[[.25,0,3,4]],lamp:[1,2.4,2]};
 const row={kind:'house',hp:100,rooms:[room,{...room,index:3,floor:3}],roomLights:{2:true}};
 assert(windowRoom(row,pane)===room,'Window assigned to wrong floor');
 assert(windowLightLevel(row,pane,1)===1,'Switched-on room should glow at night');
 assert(windowLightLevel(row,pane,0)===0,'Daytime glass changed');
 assert(windowLightLevel({...row,roomLights:{3:true}},pane,1)===0,'Wrong room lit through wall');
 assert(windowLightLevel({...row,damage:{4:4}},pane,1)===0,'Broken pane still glowing');
 assert(windowLightLevel({kind:'shop',fit:{interiorLights:[[0,2,0]]}},null,1)===1,'Shop not glowing at distance');
 assert(foregroundAvatarStatus({g:{userData:{realisticStatus:'fallback',body:{visible:true}}}})==='ready-deferred','Aborted NPC must not block Free World');
 assert(foregroundAvatarStatus({g:{userData:{realisticStatus:'loading'}}})==='loading','Pending avatar incorrectly marked ready');
 return {day,night,fogNight,fogDay,lampBudget:8,extraGlowCount:20};
}
window.runNightLighting=run;
