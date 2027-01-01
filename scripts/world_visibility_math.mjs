import * as THREE from 'three';
import {WORLD_PERFORMANCE_PROFILES,worldViewRange,worldRenderFar,drivingWorldProfile} from '../web/engine/free_world.js';
import {VillageForest} from '../web/engine/village_landscape.js';
export const check=(condition,message)=>{if(!condition)throw Error(message);};
export function visibilityForest(rows,visit){
 const driving=drivingWorldProfile(WORLD_PERFORMANCE_PROFILES[1]);
 const dry=worldViewRange(driving),wet=worldViewRange(driving,1),storm=worldViewRange(driving,1,false,0,0,1);
 check(dry.fogNear===88&&dry.fogFar===128&&worldRenderFar(dry)===134,'balanced longer clear range');
 check(storm.fogFar<wet.fogFar&&wet.fogFar<dry.fogFar&&dry.effectRadius===85,'weather and effect budget');
 for(const profile of WORLD_PERFORMANCE_PROFILES){
  const a=worldViewRange(profile),b=worldViewRange(profile,1),c=worldViewRange(profile,1,false,0,0,1);
  check(a.fogNear<a.fogFar&&b.fogNear<b.fogFar&&c.fogNear<c.fogFar&&a.fogFar>b.fogFar&&b.fogFar>c.fogFar,'weather by tier');
  for(const view of [a,b,c])check(view.skyScale*420+8<=worldRenderFar(view)+1e-8&&view.radius===125&&view.landscapeRadius<=205,'bounded sky and nearby scene');
 }
 const camera=new THREE.PerspectiveCamera(65,240/135,.1,134),scene=new THREE.Scene();
 const haze=new THREE.Color(0x9ca9b3);scene.background=haze;scene.add(camera);
 const root=new THREE.Group(),forest=new VillageForest(root);scene.add(root);scene.add(new THREE.HemisphereLight(0xffffff,0x89917b,2));
 check(rows.length>100,'real world tree rows');forest.set(rows);
 let batches=0,allTriangles=0;
 for(const tile of forest.tiles.values()){
  const kinds=new Set();
  for(const m of tile.meshes){
   const kind=m.userData.treePartType;
   check(m.isInstancedMesh&&m.geometry===forest.geometry[kind]&&!kinds.has(kind),'one instanced original batch per tile and type');
   batches++;allTriangles+=m.geometry.index.count*m.count/3;kinds.add(kind);
  }
 }
 check(batches===root.children.length&&batches>0,'only original tree batches in scene');
 let t=2000;
 function renderAt(x,z,yaw,view){
  forest.update({x,z},driving,t+=300,view.landscapeRadius,view.scoped);
  camera.position.set(x,1.8,z);camera.rotation.set(0,yaw,0);camera.far=worldRenderFar(view);camera.updateProjectionMatrix();
  scene.fog=new THREE.Fog(haze,view.fogNear,view.fogFar);
  camera.updateMatrixWorld();scene.updateMatrixWorld();
  if(visit)return visit(scene,camera);
  const frustum=new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  let calls=0,triangles=0;
  for(const m of root.children)if(m.visible&&frustum.intersectsObject(m)){
   calls++;triangles+=m.geometry.index.count*m.count/3;
  }
  return {calls,triangles};
 }
 const spots=[[-65,23,0],[0,30,Math.PI/2],[0,30,-Math.PI/2],[70,32,0],[0,146,Math.PI],[16,310,0]];
 const results=spots.map(s=>({position:s,clear:renderAt(...s,dry),rain:renderAt(...s,wet)}));
 const sum=(key,field)=>results.reduce((a,r)=>a+r[key][field],0);
 const clearTriangles=sum('clear','triangles'),rainTriangles=sum('rain','triangles');
 const metrics={treeCount:rows.length,batches,allTriangles,clearTriangles,rainTriangles,calls:{clear:sum('clear','calls'),rain:sum('rain','calls')},results};
 console.log('Original forest workload',JSON.stringify(metrics));
 check(rainTriangles>0&&rainTriangles<clearTriangles&&metrics.calls.rain<metrics.calls.clear,'rain reduces the original forest workload');
 // On the six real-world views, culling should leave less than a quarter
 // of the unculled original geometry and draw calls per frame on average.
 check(clearTriangles<allTriangles*spots.length*.25,'clear horizon triangle budget');
 check(metrics.calls.clear<batches*spots.length*.25,'clear horizon draw-call budget');
 return metrics;
}
