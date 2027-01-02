import * as THREE from 'three';
import {FreeWorldView,WORLD_PERFORMANCE_PROFILES,worldViewRange,worldRenderFar,drivingWorldProfile} from '../web/engine/free_world.js';
import {NatureSurface} from '../web/engine/free_nature.js';
import {vegetationClearance} from '../web/engine/free_vegetation.js';
import {check,visibilityForest} from './world_visibility_math.mjs';
import {advancedVisibility} from './world_visibility_advanced.mjs';
import {grassBrowser} from './grass_browser.mjs';
import {PoliceStationView,policeStationSolids} from '../web/engine/police_station.js';

function stationBrowser(renderer,station){
 const scene=new THREE.Scene(),view=new PoliceStationView(scene),gl=renderer.getContext();
 const camera=new THREE.PerspectiveCamera(63,240/135,.02,134);
 const [x,,z]=station.origin,plan=JSON.stringify(policeStationSolids(station));
 scene.add(new THREE.HemisphereLight(0xfffaff,0x69716a,1.8));
 view.set(station);
 const {facade,doors,gates}=view.model,materials=new Set();
 let calls=0,triangles=0;
 view.root.traverse(o=>{
  if(!o.isMesh)return;
  calls++;materials.add(o.material);
  triangles+=(o.geometry.index?.count??o.geometry.attributes.position.count)/3*(o.isInstancedMesh?o.count:1);
 });
 check(calls<=14&&triangles<12000&&facade.material.map&&gates.length===2,'Station draw budget or fixtures');
 const render=(time,offset,night)=>{
  view.update(time,{x:x+offset,y:.06,z},null,100,night);
  camera.position.set(x+offset,1.64,z);camera.lookAt(x,1.53,z);
  renderer.render(scene,camera);
  check(gl.getError()===gl.NO_ERROR&&renderer.info.render.calls>0,'Station WebGL error');
 };
 render(0,15,0);
 check(!view.open&&!facade.material.emissiveIntensity,'Day facade or closed entrance');
 view.syncLocks(1);render(750,4,1);
 check(doors.every(d=>Math.abs(d.leaf.position.x)>1.2)&&gates[0].open===0&&gates[1].open===1,'Entry and custody must operate independently');
 check(facade.material.emissiveIntensity>0&&plan===JSON.stringify(policeStationSolids(station)),'Night facade or changed station footprint');
 view.root.visible=false;view.setRuined(true);
 check(!facade.visible&&view.model.exterior.count===view.model.apronCount,'Ruin left a facade or lost its apron');
 view.setRuined(false);render(1600,12,0);
 check(facade.visible&&view.model.facade===facade,'Repair replaced facade');
 const maps=new Set([...materials].map(m=>m.map).filter(Boolean));
 for(const map of maps)map.addEventListener('dispose',()=>maps.delete(map));
 view.clear();
 check(!maps.size&&!view.root,'Station retained textures on exit');
 return {calls,triangles};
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

window.runWorldVisibility=async ({rows,station})=>{
 checkStopClearance();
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
 const grass=await grassBrowser(renderer);
 const police=stationBrowser(renderer,station);
 renderer.dispose();return {oldPixel,clearPixel,stormPixel,...metrics,advanced,grass,police};
};
