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
 for(const type of ['leafA','leafB','pine']){
  const near=forest.geometry[type],far=forest.distantGeometry[type];
  check(far.index.count===near.index.count/2,'half the leaf triangles '+type);
  check(far.attributes.position===near.attributes.position&&far.attributes.uv===near.attributes.uv,'shared vertex data');
 }
 const crown=root.children.find(m=>m.userData.treePartType==='leafA');
 check(!!crown,'tree batches present');
 const {x,z}=crown.boundingSphere.center,crownMatrix=crown.instanceMatrix;
 forest.update({x,z},driving,1000,dry.landscapeRadius);
 check(crown.geometry===forest.geometry.leafA&&crown.visible,'near LOD intact');
 forest.update({x:x+crown.boundingSphere.radius+100,z},driving,1300,dry.landscapeRadius);
 check(crown.geometry===forest.distantGeometry.leafA&&crown.instanceMatrix===crownMatrix,'distance swaps index only');
 forest.update({x,z},driving,1600,dry.landscapeRadius);
 check(crown.geometry===forest.geometry.leafA&&crown.instanceMatrix===crownMatrix,'near LOD restored');
 let t=2000;
 function renderAt(x,z,yaw,view,legacy=false){
  forest.update({x,z},driving,t+=300,legacy===true?125:view.landscapeRadius,legacy?Infinity:driving.treeDetailRadius);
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
 const results=spots.map(s=>({position:s,old:renderAt(...s,{fogNear:45,fogFar:85,far:130},true),fullHorizon:renderAt(...s,dry,'full'),clear:renderAt(...s,dry),rain:renderAt(...s,wet)}));
 const sum=(key,field)=>results.reduce((a,r)=>a+r[key][field],0);
 const oldTriangles=sum('old','triangles'),clearTriangles=sum('clear','triangles'),rainTriangles=sum('rain','triangles');
 check(oldTriangles>0&&clearTriangles>0,'nonempty forest workload');
 const fullHorizonTriangles=sum('fullHorizon','triangles');
 const metrics={treeCount:rows.length,oldTriangles,fullHorizonTriangles,clearTriangles,rainTriangles,calls:{old:sum('old','calls'),fullHorizon:sum('fullHorizon','calls'),clear:sum('clear','calls'),rain:sum('rain','calls')},results};
 console.log('Forest LOD workload',JSON.stringify(metrics));
 check(clearTriangles<=oldTriangles*1.25,'clear horizon triangle budget '+clearTriangles+' / '+oldTriangles);
 check(rainTriangles<=oldTriangles*1.25,'rain horizon triangle budget');
 check(clearTriangles<fullHorizonTriangles*.85,'LOD must save at least 15% vs unoptimized extended view');
 check(sum('clear','calls')<sum('fullHorizon','calls'),'distant branches do not add draw calls');
 check(sum('clear','calls')<=sum('old','calls')&&clearTriangles<=oldTriangles*.8,'impostors keep the greater clear horizon below the earlier short-range workload');
 return metrics;
}
