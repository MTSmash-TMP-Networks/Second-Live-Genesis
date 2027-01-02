import * as THREE from 'three';
import {FreeWorldView,WORLD_PERFORMANCE_PROFILES,worldViewRange,worldRenderFar,drivingWorldProfile} from '../web/engine/free_world.js';
import {grassSampler,grassScales} from '../web/engine/grass_sites.js';
import {NatureSurface,meadowClearance,roadGeometry} from '../web/engine/free_nature.js';
import {vegetationClearance} from '../web/engine/free_vegetation.js';
import {check,visibilityForest} from './world_visibility_math.mjs';
import {advancedVisibility} from './world_visibility_advanced.mjs';
import {grassBrowser} from './grass_browser.mjs';
import {waterBrowser} from './world_visibility_water.mjs';
import {furnitureRecovery} from './world_visibility_furniture.mjs';
import {FireStationView,fireStationSolids} from '../web/engine/fire_station.js';
import {VillageInterior} from '../web/engine/village_interior.js';
import {PoliceStationView,policeStationSolids} from '../web/engine/police_station.js';

function stationBrowser(renderer,station){
 const scene=new THREE.Scene(),view=new PoliceStationView(scene),gl=renderer.getContext();
 const camera=new THREE.PerspectiveCamera(63,240/135,.02,134);
 const [x,,z]=station.origin,plan=JSON.stringify(policeStationSolids(station));
 scene.add(new THREE.HemisphereLight(0xfffaff,0x69716a,1.8));
 view.set(station);
 const {facade,doors,gates,cells,furnishings}=view.model,materials=new Set();
 let calls=0,triangles=0,cellCalls=0,cellTriangles=0;
 view.root.traverse(o=>{
  if(!o.isMesh)return;
  const count=(o.geometry.index?.count??o.geometry.attributes.position.count)/3*(o.isInstancedMesh?o.count:1);
  calls++;materials.add(o.material);triangles+=count;
  if(cells.includes(o)){cellCalls++;cellTriangles+=count;}
 });
 const officeTriangles=furnishings.geometry.index.count/3;
 check(furnishings.parent===view.root&&!furnishings.geometry.groups.length&&officeTriangles<=20000,'Single police office batch or budget');
 check(calls-cellCalls-1<=14&&triangles-cellTriangles-officeTriangles<12000&&facade.material.map&&gates.length===2,'Station shell budget or fixtures');
 check(cells.length===2&&cellCalls===2&&cellTriangles<=18000,'One draw per custody cell or triangle budget');
 const {material}=cells[0],originals=cells.map(cell=>cell.geometry);
 check(material.map?.isDataTexture&&cells[1].material.map===material.map,'Cells must share a resident texture');
 const draw=()=>{
  renderer.render(scene,camera);
  check(gl.getError()===gl.NO_ERROR&&renderer.info.render.calls>0,'Station WebGL error');
 };
 const render=(time,offset,night)=>{
  view.update(time,{x:x+offset,y:.06,z},null,100,night);
  camera.position.set(x+offset,1.64,z);camera.lookAt(x,1.53,z);
  draw();
 };
 render(0,15,0);
 check(!view.open&&!facade.material.emissiveIntensity,'Day facade or closed entrance');
 view.syncLocks(1);render(750,4,1);
 check(doors.every(d=>Math.abs(d.leaf.position.x)>1.2)&&gates[0].open===0&&gates[1].open===1,'Entry and custody must operate independently');
 check(facade.material.emissiveIntensity>0&&plan===JSON.stringify(policeStationSolids(station)),'Night facade or changed station footprint');
 const local=(u,y,v)=>view.root.localToWorld(new THREE.Vector3(u,y,v));
 const heightAt=(u,v)=>new THREE.Raycaster(local(u,2.4,v),new THREE.Vector3(0,-1,0)).intersectObject(furnishings)[0]?.point.y;
 check(heightAt(-5.8,3.75)>.45&&heightAt(-5.8,3.75)<.56&&heightAt(-5.8,4)>.86,'Seat and backrest profile');
 check(heightAt(2.7,-1.61)>.48&&heightAt(2.7,-1.61)<.63&&heightAt(2.7,-.85)>.79,'Chair or desk moved');
 const officeGeometry=furnishings.geometry;
 for(const [i,cell] of cells.entries()){
  const side=i?1:-1,{index,attributes:a}=cell.geometry;
  check(index&&!cell.isInstancedMesh&&['uv','uv1','normal','color'].every(k=>a[k]?.count===a.position.count),'Missing indexed cell attributes');
  // Sample the geometry itself. A dark patch painted on a flat top cannot pass.
  const height=(u,v)=>{
   const ray=new THREE.Raycaster(local(u,1,v),new THREE.Vector3(0,-1,0));
   return ray.intersectObject(cell,false)[0]?.point.y;
  };
  for(const [u,v,r] of [[side*6.04,-4.15,.19],[side*6.95,-4.45,.265]]){
   const bottom=height(u,v);
   check(bottom>.15&&height(u+r,v)-bottom>=.07,'Flat or missing toilet / basin');
  }
  check(height(side*8.15,-3.43)-height(side*8.15,-2.69)>.035,'Missing raised pillow');
  // Parallel eye views, 64 mm apart. Compare to the same eye without the
  // fixtures as well, so parallax of the bare walls alone cannot pass.
  const eye=offset=>{
   const u=side*6.94+offset,pixels=new Uint8Array(240*135*4);
   camera.position.copy(local(u,1.62,-1.24));camera.lookAt(local(u,.59,-4.15));draw();
   gl.readPixels(0,0,240,135,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
   check(gl.getError()===gl.NO_ERROR,'Cell pixel read failed');
   return pixels;
  };
  const left=eye(-.032),right=eye(.032);
  cell.visible=false;const empty=eye(.032);cell.visible=true;
  let shifted=0;
  for(let k=0;k<right.length;k+=4)
   if(Math.abs(right[k]-empty[k])>8&&Math.abs(right[k]-left[k])>8)shifted++;
  check(shifted>100,'No visible stereo detail inside cell '+i);
 }
 // Cut the left toilet rim. Keep both cells mounted and the other cell untouched.
 const hit=local(-5.85,.48,-4.15);
 view.root.visible=false;
 view.setDamage({police:80},{police:{cuts:[[hit.x-.08,hit.y-.2,hit.z-.08,.16,.4,.16]]}});
 const patch=cells[0].children[0]?.getObjectByProperty('isMesh',true);
 check(cells[0].geometry!==originals[0]&&cells[1].geometry===originals[1]&&cells[0].material===material,'Cut missed or replaced a cell');
 check(patch?.material===material&&patch.geometry.attributes.uv1&&patch.geometry.attributes.color,'Cut lost cell finish');
 view.root.visible=true;camera.position.copy(local(-6.5,1.5,-2.2));camera.lookAt(hit);draw();
 view.setDamage();
 check(cells[0].geometry===originals[0]&&cells[0].material===material&&!cells[0].children.length,'Cell repair retained a cut or replaced resources');
 view.root.visible=false;view.setRuined(true);
 check(!facade.visible&&!furnishings.visible&&cells.every(c=>!c.visible)&&view.model.exterior.count===view.model.apronCount,'Ruin left a facade, cells or lost its apron');
 view.setRuined(false);render(1600,12,0);
 check(facade.visible&&furnishings.visible&&furnishings.geometry===officeGeometry&&view.model.facade===facade&&cells.every((c,i)=>c.visible&&c.geometry===originals[i]),'Repair replaced facade or cells');
 const maps=new Set([...materials].map(m=>m.map).filter(Boolean));
 for(const map of maps)map.addEventListener('dispose',()=>maps.delete(map));
 view.clear();
 check(!maps.size&&!view.root,'Station retained textures on exit');
 return {calls,triangles,cellCalls,cellTriangles,officeTriangles};
}

function fireBrowser(renderer,station){
 const scene=new THREE.Scene(),view=new FireStationView(scene),gl=renderer.getContext();
 const camera=new THREE.PerspectiveCamera(67,240/135,.02,134);
 const plan=JSON.stringify(fireStationSolids(station));
 view.set(station);
 const {gear,reels,rack,doors,furnishings,floor}=view.model;
 check(gear.count===6&&reels.count===4&&rack.count===7&&floor.material.map,'Fire equipment or floor missing');
 let calls=0,triangles=0;
 const resources=new Set();
 view.root.traverse(o=>{
  if(!o.isMesh)return;
  calls++;triangles+=(o.geometry.index?.count??o.geometry.attributes.position.count)/3*(o.isInstancedMesh?o.count:1);
  resources.add(o.geometry);resources.add(o.material);if(o.material.map)resources.add(o.material.map);
 });
 check(calls<=14&&triangles<38000&&furnishings.parent===view.root,'Fire station budget');
 const local=(u,y,v)=>view.root.localToWorld(new THREE.Vector3(u,y,v));
 for(const [x,z] of [[-3,-2.1],[-8,-2.1],[6,2.3],[6,-2.2]]){
  camera.position.copy(local(x,1.6,z));camera.lookAt(local(x,1.1,z-2));
  view.update(500,camera.position,null,100,.5);
  renderer.render(scene,camera);
  check(gl.getError()===gl.NO_ERROR&&renderer.info.render.calls>0,'Fire station WebGL');
 }
 const kit=gear.geometry;
 view.update(1400,new THREE.Vector3(...station.entrance),null,100,1);
 check(doors.every(d=>Math.abs(d.leaf.position.x)>1.2)&&view.model.gear.geometry===kit,'Dispatch doors or equipment changed');
 view.root.visible=false;view.setRuined(true);
 check([gear,reels,rack,furnishings,floor].every(o=>!o.visible),'Ruined firehouse retained contents');
 view.setRuined(false);
 check([gear,reels,rack,furnishings,floor].every(o=>o.visible)&&plan===JSON.stringify(fireStationSolids(station)),'Firehouse restoration');
 for(const item of resources)item.addEventListener('dispose',()=>resources.delete(item));
 view.clear();
 check(!resources.size,'Leaked firehouse resources');
 return {calls,triangles};
}

// Test every real placement, including the narrow bed, mirrored fixtures
// and the upper floor. Keep the saved dimensions and item IDs intact.
function checkHouses(homes){
 const rows=Object.entries(homes).map(([id,layout])=>({id,interior:layout.map(([houseRoom,type,x,z,w,d,h,flip],i)=>({
  index:528+i,type,houseRoom,theme:'home',side:id==='house-a'?-1:1,flip,
  bounds:[[z-d/2,houseRoom>=5?2.87:0,x-w/2],[d,h,w]]
 }))}));
 const view=new VillageInterior(new THREE.Group());view.set(rows);
 let calls=0,triangles=0,recesses=0;
 for(const {root,item} of view.entries.values()){
  const bounds=new THREE.Box3().setFromObject(root),[p,size]=item.bounds;
  check(!bounds.isEmpty()&&root.children.length===1,'Missing or split house prop '+item.type);
  const mesh=root.children[0];
  calls++;triangles+=(mesh.geometry.index?.count??mesh.geometry.attributes.position.count)/3;
  for(let i=0;i<3;i++)check(bounds.min.getComponent(i)>=p[i]-.0001&&bounds.max.getComponent(i)<=p[i]+size[i]+.0001,'Furniture outside collider '+item.type);
  const probe={toilet:[-.067,0,.157,.14],basin:[0,0,.35,.065],kitchen:[0,-size[2]*.29,.255,.07]}[item.type];
  if(!probe)continue;
  const [x,z,r,depth]=probe;
  const height=v=>new THREE.Raycaster(root.localToWorld(new THREE.Vector3(x,1.2,v)),new THREE.Vector3(0,-1,0)).intersectObject(mesh)[0]?.point.y;
  check(height(z+r)-height(z)>depth,'Flat or missing '+item.type);recesses++;
 }
 check(recesses===6&&triangles<52000,'House fixture coverage or budget');
 view.set([]);
 check(!view.root.children.length,'House props retained');
 return {calls,triangles,recesses};
}

function checkStopClearance(){
 const doc={},roads=Object.freeze([{kind:'parking',yaw:Math.PI/2,x:12,z:12,w:2,d:6}]);
 let wild,grass;
 const view={weather:{setRoads(){}},nature:{setObstacles(boxes,roads,grassLayout){
  wild=vegetationClearance(doc,boxes,roads);
  NatureSurface.prototype.resetGrass.call({doc,vegetation:{boxes,roads},grassLayout,grassField:{reset(_,blocked){grass=blocked;}}});
 }}};
 for(const yaw of [0,.83,-Math.PI/2]){
  const c=Math.cos(yaw),s=Math.sin(yaw);
  const at=(u,v)=>[7.9+u*c+v*s,-.1-u*s+v*c];
  const [x,z]=at(2.1,0);
  const stop={kind:'transit-stop',bounds:[[4,0,4],[.24,1.55,1.12]],hp:0,
   platform:{position:[7.9,.085,-.1],board:[x,0,z],yaw}};
  FreeWorldView.prototype.setVegetationObstacles.call(view,[stop],roads);
  for(const blocked of [wild,grass]){
   for(const [u,v] of [[0,0],[-1.73,3.63],[1.73,-3.63],[1.4,0],[3.15,-3.23],[3.15,3.23]])
    check(blocked(...at(u,v)),'Vegetation entered a bus bay, stripe or platform');
   check(blocked(4,4)&&blocked(12,15)&&!blocked(15,12),'Keep the sign and world-aligned parking clear');
   check(!blocked(...at(-2.2,0)),'Do not erase the meadow beside a rotated bus bay');
  }
 }
}

function checkPoliceVerge(station){
 // The corner between the police apron and the 6.5 m hotel road.
 const doc={half:100,step:2,heights:new Int16Array(101**2),roads:[
  {width:6.5,points:[[0,98],[0,62],[0,44],[-5,30],[-12,23]]}
 ]};
 const blocked=meadowClearance(doc,[station.bounds]),sample=grassSampler(doc,blocked);
 const surfaces=roadGeometry(doc),shoulder=surfaces.shoulder.attributes.position;
 for(let i=0;i<shoulder.count;i++)check(blocked(shoulder.getX(i),shoulder.getZ(i)),'Exposed road edge at a bend');
 for(const geometry of Object.values(surfaces))geometry.dispose();
 const apron=station.bounds[0][2],m=new Float32Array(16*400),c=new Float32Array(3*400);
 let roadside=0,forecourt=0;
 for(const scale of grassScales){
  const size=4*scale;
  for(let tx=Math.floor(-14/size);tx<0;tx++)for(let tz=Math.floor(65/size);tz<77/size;tz++){
   const count=sample(tx,tz,m,c,scale);
   for(let i=0;i<count;i++){
    const x=m[16*i+12],z=m[16*i+14];
    if(x< -14||z<65||z>77)continue;
    const edge=-x-3.9,front=apron-z;
    check(Math.min(edge,front)>.83*Math.hypot(m[16*i],m[16*i+2]),'Tips overlap paving');
    if(edge<.4)roadside++;
    if(front<.4)forecourt++;
   }
  }
 }
 check(roadside>42&&forecourt>42,'Bare strip beside the police station or road');
}

window.runWorldVisibility=async ({rows,station,fire,homes})=>{
 await furnitureRecovery();
 checkStopClearance();checkPoliceVerge(station);
 const renderer=new THREE.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});
 renderer.setSize(240,135);document.body.appendChild(renderer.domElement);
 const profile=WORLD_PERFORMANCE_PROFILES[1],driving=drivingWorldProfile(profile);
 const dry=worldViewRange(driving),wet=worldViewRange(driving,1),storm=worldViewRange(driving,1,false,0,0,1);
 check(dry.fogNear===88&&dry.fogFar===128&&worldRenderFar(dry)===134,'balanced longer clear range');
 check(storm.fogFar<wet.fogFar&&wet.fogFar<dry.fogFar&&dry.effectRadius===85,'weather and effect budget');
 const camera=new THREE.PerspectiveCamera(65,240/135,.1,134),scene=new THREE.Scene();
 const haze=new THREE.Color(0x9ca9b3);scene.background=haze;scene.add(camera);
 const target=new THREE.Mesh(new THREE.PlaneGeometry(12,12),new THREE.MeshBasicMaterial({color:0x202020}));target.position.z=-100;scene.add(target);
 const pixel=view=>{
  camera.far=worldRenderFar(view);camera.updateProjectionMatrix();scene.fog=new THREE.Fog(haze,view.fogNear,view.fogFar);
  renderer.render(scene,camera);const out=new Uint8Array(4),gl=renderer.getContext();gl.readPixels(120,67,1,1,gl.RGBA,gl.UNSIGNED_BYTE,out);return Array.from(out);
 };
 const oldPixel=pixel({fogNear:45,fogFar:85,far:130}),clearPixel=pixel(dry),stormPixel=pixel(storm);
 check(clearPixel[0]<oldPixel[0]-25,'target 100m ahead now visible');
 check(stormPixel[0]===oldPixel[0],'storm naturally conceals distant target');
 scene.remove(target);target.geometry.dispose();target.material.dispose();
 const metrics=visibilityForest(rows,(scene,camera)=>{
  renderer.render(scene,camera);
  const {calls,triangles}=renderer.info.render;return {calls,triangles};
 });
 check(renderer.getContext().getError()===0,'no WebGL errors');
 const advanced=advancedVisibility(renderer);
 const grass=await grassBrowser(renderer),water=await waterBrowser(renderer);
 const police=stationBrowser(renderer,station),firehouse=fireBrowser(renderer,fire),houses=checkHouses(homes);
 renderer.dispose();return {oldPixel,clearPixel,stormPixel,...metrics,advanced,grass,water,police,firehouse,houses};
};
