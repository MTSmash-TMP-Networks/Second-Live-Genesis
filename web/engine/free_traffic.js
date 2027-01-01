import {CurvedImpacts,meshSources} from './curved_impact.js';
// Server-owned traffic presentation. Cars remain playable without optional GLBs.
import * as THREE from 'three';
import {createTitan} from './titan.js';
import {streetReflection,noiseField,GroundLightBatch} from './street_finish.js';
import {finishVehicleMaterial,vehicleLampRole,taxiLabelMaterial,taxiRoofSign} from './vehicle_finish.js';
import {createFireEngine,updateFireEngine} from './fire_engine.js';
import {createRepairTruck,updateRepairTruck} from './repair_truck.js';
import {addSuvDetails,addPoliceKit,updatePoliceLights} from './suv_detail.js';
import {VehicleDebris,poseBlastWreck} from './vehicle_crash.js';
import {VehicleBursts} from './shotfx.js';
import {createOriginalInterior,createHospitalModule,updateHospitalModule,stepHospitalModule,disposeHospitalModule} from './village_interior.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {configureModelTextureCompression,loadVerifiedModel,prepareImportedWorldModel} from './model_texture_loader.js';
import {startupFetch} from './startup_assets.js';
export {configureModelTextureCompression as configureVehicleTextureCompression} from './model_texture_loader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {streetModel,applyTrafficSignal} from './street_models.js';
import {fitBuildingShell,fitOriginalBuilding,alignFlatbed,visibleModelBounds,mountNativeDoors,poseNativeDoors,excavatorRig,poseExcavator,excavatorTracks,advanceExcavatorTracks} from './model_fit.js';
import {prepareHospitalShell} from './hospital_shell.js';
import {ServiceModelDamage,ServiceDamageDebris,servicePartGroup,hospitalCutGeometry} from './service_model_damage.js';
import {edgeTexture} from './wall_mesh.js';
export {ServiceModelDamage,serviceDamageZones,patchServiceDamageShader} from './service_model_damage.js';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';
import {createCharacter,animateCharacter,disposeCharacter,CHARACTER_OPTIONS} from './character.js';
import {prepareRealistic} from './realistic_character.js';
import {applyRoomAvatarPose,resetRoomAvatarPose,applyStretcherCrewPose,applyVillageStaffUniform} from './avatar_room_pose.js';
import {terrainHeight,terrainWater} from './free_terrain.js';
import {applyVehicleDamageProgressive,beginVehicleDamageFrame} from './vehicle_damage_progressive.js';
import {fitConstructionPart} from './village.js';
import {LocalVehiclePrediction,PredictionSurfaces} from './vehicle_prediction.js';
import {VehiclePhysicsClient,predictionRegion} from './vehicle_physics_client.js';
import {excavatorRow,serviceRow,vehicleSize,vehicleBase,vehicleBlocked,collisionFrame,PredictionObstacles,predictionCollisionGuard} from './vehicle_collision.js';
export {vehicleBlocked} from './vehicle_collision.js';

const WIDTH=1.95,LENGTH=4.8,HALF_W=WIDTH/2,HALF_L=LENGTH/2;
const KINDS=new Set(['sedan','hatchback','suv','taxi','tank','excavator','fire-engine','road-truck']);
const wheelNames=['wheel_FL','wheel_FR','wheel_RL','wheel_RR'];
// Bounds and seat coordinates are measured from the five uploaded LOD0
// originals, in metres. Both LODs share the same transform, so the vehicle
// does not jump when changing distance. +Z is the front in the source files.
const PREMIUM=Object.freeze({
 'boxy-off-roader':{size:[2.294525,2.205375,4.859007],centerZ:.033146,minY:-.000375,hip:[.42,.96,-.33],scale:.86,paint:'Paint_Sand'},
 'grand-tourer':{size:[2.075167,1.326799,4.782776],centerZ:.035763,minY:0,hip:[.36,.49,-.42],scale:.78,paint:'Paint_Maroon'},
 'luxury-suv':{size:[2.354037,1.848110,4.964593],centerZ:.046174,minY:0,hip:[.41,.84,-.35],scale:.86,paint:'Paint_Pearl'},
 'mid-engine-supercar':{size:[2.145167,1.160000,4.455526],centerZ:.006737,minY:0,hip:[.35,.37,-.22],scale:.74,paint:'Paint_Yellow'},
 'muscle-coupe':{size:[2.109875,1.368325,4.869930],centerZ:.024535,minY:0,hip:[.37,.52,-.45],scale:.80,paint:'Paint_Orange'},
 // The Fastback carpet is 30–31 cm above the wheel contact plane.
 'mustang-fastback':{footwell:{floor:.31,reach:.66},size:[1.78805,1.38090,4.73137],centerZ:-.01220,minY:-.00497,hip:[.365,.57,-.132],scale:.86,paint:'paint_body'}
});
const isPremium=model=>Object.hasOwn(PREMIUM,model);
let premiumManifestPromise,premiumManifestAt=-Infinity;
let premiumManifestErrors=[],premiumProfiles=new Map();
const vehicleManifests={premium:null,legacy:null};
export function premiumModelDiagnostics(){return premiumManifestErrors.slice();}
function premiumFiles(){
 if(!premiumManifestPromise||performance.now()-premiumManifestAt>=30000){premiumManifestAt=performance.now();premiumManifestPromise=fetch('/assets/polyhaven/premium-vehicles/manifest.json',{cache:'no-store'}).then(r=>{
  if(!r.ok)throw Error('Premium manifest HTTP '+r.status);return r.json().then(m=>{
   if(m.format!=='second-live-premium-vehicles-v2')throw Error('Invalid primary vehicle manifest');
   premiumProfiles=new Map(Object.entries(m.profiles||{}).filter(([id,p])=>isPremium(id)&&validVehicleProfile(p)));
   // Production must not depend on a former smoke test to expose the GLBs.
   // Missing measured profiles fall back to the authored dimensions and seat
   // anchors already defined in PREMIUM for every supported model.
   if(premiumProfiles.size!==Object.keys(PREMIUM).length)console.warn('Premium vehicle measured profiles incomplete; using built-in authored model specs');
   premiumManifestErrors=(m.errors||[]).map(e=>e.model+': '+e.error);
   vehicleManifests.premium=m;
   const files=new Set((m.files||[]).filter(f=>isPremium(f.model)&&[0,1].includes(f.lod)&&f.file===f.model+'-lod'+f.lod+'-png.glb').map(f=>f.file));
   console.info('Premium vehicles:',files.size,'/ '+(Object.keys(PREMIUM).length*2)+' local assets');return files;
  });
 }).catch(e=>{premiumManifestErrors=[String(e.message||e)];console.warn('Premium vehicle manifest:',e.message||e);return new Set();});}
 return premiumManifestPromise;
}
export function premiumModelSpec(model){return isPremium(model)?PREMIUM[model]:null;}
const templates=new Map(),templateFailures=new Map();
// GPU buffers/textures belong to the imported source, not individual cars.
// Keep decoded sources in the template cache for fast reuse, but release GPU
// allocations after the last live instance has been absent for 15 seconds.
const templateResourceLists=new WeakMap(),templateResourceRefs=new Map(),idleTemplateResources=new Map();
let resourceTimer=null;
function retainVehicleSource(root){
 if(typeof window==='undefined')return null;
 let resources=templateResourceLists.get(root);
 if(!resources){
  const found=new Set();
  root.traverse(o=>{
   if(o.geometry)found.add(o.geometry);
   for(const m of Array.isArray(o.material)?o.material:o.material?[o.material]:[]){
    for(const v of Object.values(m))if(v?.isTexture)found.add(v);
   }
  });
  resources=[...found];templateResourceLists.set(root,resources);
 }
 for(const v of resources){templateResourceRefs.set(v,(templateResourceRefs.get(v)||0)+1);idleTemplateResources.delete(v);}
 return resources;
}
function sweepIdleVehicleSources(){
 resourceTimer=null;const now=performance.now();
 for(const [v,at] of idleTemplateResources){
  if(now-at<15000)continue;
  idleTemplateResources.delete(v);
  if(!templateResourceRefs.has(v))v.dispose?.();
 }
 if(idleTemplateResources.size)resourceTimer=setTimeout(sweepIdleVehicleSources,15000);
}
function releaseVehicleSource(resources){
 if(!resources)return;
 for(const v of resources){
  const count=templateResourceRefs.get(v)||0;
  if(count>1)templateResourceRefs.set(v,count-1);
  else if(count===1){templateResourceRefs.delete(v);idleTemplateResources.set(v,performance.now());}
 }
 if(idleTemplateResources.size&&resourceTimer===null)resourceTimer=setTimeout(sweepIdleVehicleSources,15000);
}
let manifestPromise,manifestAt=-Infinity;
function availableModels(){
 if(!manifestPromise||performance.now()-manifestAt>=30000){manifestAt=performance.now();manifestPromise=fetch('/assets/polyhaven/vehicles/manifest.json',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('vehicle manifest unavailable');return r.json();}).then(m=>{
  vehicleManifests.legacy=m;
  const files=new Set((m.files||[]).filter(f=>/^(sedan|hatchback|suv|taxi)-lod[012]-png\.glb$/.test(f.file||'')).map(f=>f.file));
  console.info('Traffic source models ready:',files.size,'/ 12');return files;
 }).catch(e=>{console.warn('Traffic manifest:',e.message||e);return null;});}
 return manifestPromise;
}
const box=new RoundedBoxGeometry(1,1,1,3,.08);
// Architectural joins require eight exact corners. Vehicle body geometry
// remains rounded and must never be stretched into a hospital floor cell.
const hospitalArchitectureBox=new THREE.BoxGeometry(1,1,1);
// Rounded tire shoulders, recessed alloy rims and actual spokes.
const tire=new THREE.LatheGeometry([[.22,-.116],[.28,-.116],[.32,-.106],[.34,-.075],[.345,-.045],[.345,.045],[.34,.075],[.32,.106],[.28,.116],[.22,.116],[.22,-.116]].map(v=>new THREE.Vector2(...v)),40);tire.rotateZ(Math.PI/2);
const hub=new THREE.CylinderGeometry(.20,.20,.215,32);hub.rotateZ(Math.PI/2);
const rim=new THREE.TorusGeometry(.224,.020,8,40);rim.rotateY(Math.PI/2);
const spokes=(()=>{
 const geos=[];for(let i=0;i<5;i++)for(const off of [-.045,.045]){
  const g=new THREE.BoxGeometry(.025,.142,.036);g.translate(0,.136,off);g.rotateX(i*Math.PI*2/5+off*.85);geos.push(g);
 }const g=mergeGeometries(geos);geos.forEach(v=>v.dispose());return g;
})();
const carEnvironment=streetReflection();
const colors={
 black:new THREE.MeshStandardMaterial({color:0x212426,roughness:.92}),
 chrome:new THREE.MeshStandardMaterial({color:0xaab4ba,metalness:.72,roughness:.29,envMap:carEnvironment,envMapIntensity:.65}),
 interior:new THREE.MeshStandardMaterial({color:0x404342,roughness:.89}),
 glass:new THREE.MeshStandardMaterial({color:0x68818e,roughness:.13,metalness:.12,transparent:true,opacity:.44,depthWrite:false,side:THREE.DoubleSide,envMap:carEnvironment,envMapIntensity:.62}),
 plate:new THREE.MeshStandardMaterial({color:0xdde0d6,roughness:.7}),
 taxi:new THREE.MeshStandardMaterial({color:0xf3cb50,emissive:0xffce38,emissiveIntensity:.25,roughness:.6})
};
function solid(root,material,p,s,geometry=box,rotation=null){
 const m=new THREE.Mesh(geometry,material);m.position.set(...p);m.scale.set(...s);
 if(rotation)m.rotation.set(...rotation);m.castShadow=!material.transparent;m.receiveShadow=true;root.add(m);return m;
}
function panel(root,material,points){
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(points.flat(),3));g.setIndex([0,1,2,0,2,3]);g.computeVertexNormals();
 const mesh=solid(root,material,[0,0,0],[1,1,1],g);mesh.userData.vehicleOwnedGeometry=true;return mesh;
}
// Local fallback is a sculpted, continuous body shell rather than stacked
// boxes. The geometry is shared in shape but owned per vehicle for disposal.
function sampleProfile(points,z){
 let i=1;while(i<points.length-1&&z>points[i][0])i++;
 const a=points[i-1],b=points[i],t=THREE.MathUtils.clamp((z-a[0])/(b[0]-a[0]),0,1);
 const u=t*t*(3-2*t);return a.slice(1).map((v,j)=>v+(b[j+1]-v)*u);
}
function surface(root,name,material,z0,z1,rows,cols,point,flip=false){
 const pos=[],uv=[],indices=[];
 for(let i=0;i<=rows;i++)for(let j=0;j<=cols;j++){
  pos.push(...point(z0+(z1-z0)*i/rows,j/cols));uv.push(j/cols,i/rows);
 }
 for(let i=0;i<rows;i++)for(let j=0;j<cols;j++){
  const a=i*(cols+1)+j,b=a+cols+1;
  if(flip)indices.push(a,a+1,b,a+1,b+1,b);else indices.push(a,b,a+1,a+1,b,b+1);
 }
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));g.setIndex(indices);g.computeVertexNormals();g.computeBoundingSphere();
 const m=solid(root,material,[0,0,0],[1,1,1],g);m.name=name;m.userData.vehicleOwnedGeometry=true;return m;
}
function seam(root,material,points,r=.008){
 const g=new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(p=>new THREE.Vector3(...p))),Math.max(8,points.length*3),r,5,false);
 const m=solid(root,material,[0,0,0],[1,1,1],g);m.userData.vehicleOwnedGeometry=true;return m;
}
// Static details are merged by material; rotating wheels and steering
// retain independent pivots. This keeps the higher-detail fallback cheap.
function batchVehicleMeshes(root,keep=()=>false){
 const groups=new Map();
 for(const m of root.children){
  if(!m.isMesh||Array.isArray(m.material)||m.material.transparent||keep(m))continue;
  if(!groups.has(m.material))groups.set(m.material,[]);groups.get(m.material).push(m);
 }
 for(const [material,meshes] of groups){
  if(meshes.length<2)continue;
  const geos=meshes.map(m=>{
   m.updateMatrix();const g=m.geometry.index?m.geometry.toNonIndexed():m.geometry.clone();return g.applyMatrix4(m.matrix);
  });
  const g=mergeGeometries(geos,false);geos.forEach(v=>v.dispose());if(!g)continue;
  for(const m of meshes){m.removeFromParent();if(m.userData.vehicleOwnedGeometry)m.geometry.dispose();}
  const merged=solid(root,material,[0,0,0],[1,1,1],g);merged.name='Batched vehicle details';merged.userData.vehicleOwnedGeometry=true;
 }
}
// A deliberately small third LOD. High-detail originals remain in the
// nearest budget. Approximate each premium silhouette in the distance.
const coarseBox=new RoundedBoxGeometry(1,1,1,1,.12);
const coarseTire=new THREE.CylinderGeometry(.34,.34,.23,12);coarseTire.rotateZ(Math.PI/2);
const coarseHub=new THREE.CylinderGeometry(.19,.19,.24,10);coarseHub.rotateZ(Math.PI/2);
const coarseDark=new THREE.MeshLambertMaterial({color:0x25282b});
const coarseGlass=new THREE.MeshLambertMaterial({color:0x435762});
const coarseRim=new THREE.MeshLambertMaterial({color:0x9aa2a5});
function coarseVehicle(row){
 const root=new THREE.Group(),paint=new THREE.MeshLambertMaterial({color:row.color}),wheels=[];
 root.name='Distance vehicle '+(row.assetModel||row.kind);
 const offroad=row.assetModel==='boxy-off-roader',suv=offroad||row.kind==='suv'||row.assetModel==='luxury-suv',sport=row.assetModel==='mid-engine-supercar',short=row.kind==='hatchback';
 const length=sport?4.42:short?4.25:4.8,roof=suv?1.69:sport?1.13:1.43;
 const body=(m,p,s)=>solid(root,m,p,s,coarseBox);
 body(paint,[0,.64,0],[1.90,.64,length]);
 body(coarseDark,[0,.37,0],[1.78,.22,length*.93]);
 const cabLength=offroad?2.75:suv?2.62:short?2.55:sport?1.68:2.17,cabZ=sport?.25:suv?.28:.12;
 body(coarseGlass,[0,(roof+.83)/2,cabZ],[1.61,roof-.83,cabLength]);
 body(paint,[0,roof-.06,cabZ],[1.55,.14,cabLength*.79]);
 body(paint,[0,.86,-length*.34],[1.81,.16,length*.28]);
 body(paint,[0,.86,length*.36],[1.77,.16,length*.24]);
 if(row.kind==='taxi')body(colors.taxi,[0,roof+.06,.05],[.44,.14,.20]);
 for(const x of [-.90,.90])for(const z of [-1.40,1.40]){
  const pivot=new THREE.Group(),spin=new THREE.Group();pivot.position.set(x,.34,z);pivot.add(spin);root.add(pivot);
  solid(spin,coarseDark,[0,0,0],[1,1,1],coarseTire);solid(spin,coarseRim,[0,0,0],[1,1,1],coarseHub);
  wheels.push({pivot,spin,front:z<0,slot:(z<0?0:2)+(x<0?0:1)});
 }
 root.userData.ownedPaint=paint;
 return {root,wheels,wheelRadius:.34,coarse:true};
}
export function vehiclePresentationLod(distance,own,profile,previous=-1){
 if(own)return 0;
 if(distance<profile.carHigh+(previous===0?5:previous>0?-3:0))return 0;
 if(distance<profile.carMid+(previous===1?7:previous===2?-5:0))return 1;
 return 2;
}
function fallback(row){
 const root=new THREE.Group();root.name='Sculpted local '+row.kind;
 const paint=new THREE.MeshPhysicalMaterial({color:row.color,metalness:.28,roughness:.32,clearcoat:.78,clearcoatRoughness:.24,side:THREE.DoubleSide,envMap:carEnvironment,envMapIntensity:.72});
 const tall=row.kind==='suv',short=row.kind==='hatchback',taxi=row.kind==='taxi';
 const roof=tall?1.68:short?1.49:1.46;
 const profile=[[-2.40,.66,.64],[-2.31,.84,.75],[-2.10,.90,.82],[-1.56,.943,.88],[-.83,.91,tall?1.00:.92],[.1,.905,tall?1.01:.92],[.89,.928,.91],[1.47,.95,.89],[2.02,.91,short?.89:.84],[2.31,.83,.76],[2.4,.68,.65]];
 const body=z=>sampleProfile(profile,z);
 const lower=z=>{
  let y=.22;
  for(const axle of [-1.47,1.47]){const d=Math.abs(z-axle);if(d<.435)y=Math.max(y,.345+Math.sqrt(.435*.435-d*d));}
  return y;
 };
 // The crown of the bonnet, shoulder lines and wheel arches follow the
 // same continuous profile. No opaque polygon fills the wheel openings.
 surface(root,'Curved bonnet and body crown',paint,-2.4,2.4,120,18,(z,u)=>{
  const [w,h]=body(z),a=u*2-1;return [a*w,h-.10*Math.pow(Math.abs(a),2.7),z];
 });
 for(const side of [-1,1]){
  surface(root,'Sculpted flank and wheel openings',paint,-2.4,2.4,160,12,(z,u)=>{
   const [w,h]=body(z),lo=lower(z),top=Math.max(lo+.023,h-.10),y=lo+(top-lo)*u;
   return [side*w*(.94+.06*Math.sin(u*Math.PI/2)+.012*Math.sin(u*Math.PI)),y,z];
  },side>0);
  for(const axle of [-1.47,1.47]){
   const points=[];for(let i=0;i<=26;i++){
    const a=i*Math.PI/26,z=axle+.435*Math.cos(a),y=.345+.435*Math.sin(a),w=body(z)[0];points.push([side*(w*.945+.009),y,z]);
   }
   seam(root,tall?colors.black:paint,points,tall?.032:.014);
  }
  // Thin inset panel gaps; door handles and mirrors are much smaller than
  // the old blocky trim. The SUV gets dark rocker cladding.
  for(const z of [-.80,.20,1.00]){
   const [w,h]=body(z),p=[];for(let i=0;i<=6;i++){let u=.15+.85*i/6;p.push([side*(w*(.94+.06*Math.sin(u*Math.PI/2)+.012*Math.sin(u*Math.PI))+.004),lower(z)+(Math.max(lower(z)+.023,h-.10)-lower(z))*u,z]);}
   seam(root,colors.black,p,.0045);
  }
  for(const z of [-.10,.79]){const [w,h]=body(z);solid(root,colors.chrome,[side*(w+.004),h-.145,z],[.030,.032,.17]);}
  const mirror=solid(root,paint,[side*.96,1.015,-.73],[.21,.118,.25]);mirror.rotation.y=side*.15;
  solid(root,colors.glass,[side*.98,1.015,-.61],[.16,.082,.012]);
  if(tall)solid(root,colors.black,[side*.854,.24,0],[.12,.10,2.18]);
 }
 solid(root,colors.black,[0,.23,0],[1.34,.16,4.35]);
 // Curved end caps with recessed, rounded grille and bumpers.
 for(const side of [-1,1]){
  const z=side*2.4,[w,h]=body(z);
  surface(root,side<0?'Front bumper':'Rear bumper',paint,0,1,16,18,(v,u)=>{
   const a=u*2-1,y=.23+(h-.23)*v;
   return [a*w,y-.055*Math.abs(a)**2, z-side*.075*Math.abs(a)**2-side*.035*(1-v)];
  },side>0);
 }
 solid(root,colors.black,[0,.49,-2.395],[1.08,.22,.042]);
 for(let i=0;i<4;i++)solid(root,colors.chrome,[0,.425+i*.042,-2.420],[.96,.012,.018]);
 solid(root,colors.black,[0,.31,-2.34],[.88,.09,.055]);
 solid(root,colors.plate,[0,.44,2.405],[.47,.108,.020]);
 solid(root,colors.plate,[0,.32,-2.405],[.43,.085,.020]);
 // Distinct roofline for sedan, crossover and hatchback. A bent glass
 // surface surrounds the interior; the opaque roof ends at the pillars.
 const back=tall?1.53:short?1.39:1.02;
 const cabinProfile=[[-1.04,.925,.82],[-.81,1.06,.79],[-.37,roof-.035,.704],[-.12,roof,.68],[.44,roof,.68],[tall?1.09:short?.93:.63,roof-.055,.70],[back,.94,.84]];
 const roofStart=-.37,roofEnd=tall?1.09:short?.93:.63;
 const cab=z=>sampleProfile(cabinProfile,z);
 const roofSurface=(material,a,b,label)=>surface(root,label,material,a,b,26,18,(z,u)=>{
  const [y,w]=cab(z),v=u*2-1;return [w*v,y-.046*v*v,z];
 });
 roofSurface(colors.glass,-1.04,roofStart,'Curved windshield');
 roofSurface(paint,roofStart,roofEnd,'Sculpted roof');
 roofSurface(colors.glass,roofEnd,back,'Rear windshield');
 for(const side of [-1,1]){
  surface(root,'Side windows',colors.glass,-1.04,back,48,10,(z,u)=>{
   const [y,w]=cab(z),base=body(z)[1]-.065,wide=body(z)[0]-.052;
   return [side*(wide+(w-wide)*u),base+(Math.max(base+.01,y-.046)-base)*u,z];
  },side>0);
  for(const z of [-.97,-.73,.16,roofEnd,back-.035]){
   const [y,w]=cab(z),base=body(z)[1]-.065,wide=body(z)[0]-.050;
   seam(root,paint,[[side*wide,base,z],[side*(wide+w)/2,(y+base)/2,z],[side*w,y-.046,z]],.037);
  }
  seam(root,paint,Array.from({length:21},(_,i)=>{const z=roofStart+(roofEnd-roofStart)*i/20,[y,w]=cab(z);return [side*w,y-.046,z];}),.025);
  if(tall)seam(root,colors.chrome,[[side*.50,roof-.03,-.25],[side*.50,roof+.045,-.08],[side*.50,roof+.045,.89],[side*.50,roof-.02,1.03]],.024);
 }
 for(const x of [-.43,.43]){
  solid(root,colors.interior,[x,.56,.13],[.48,.16,.57]);
  solid(root,colors.interior,[x,.87,.34],[.48,.51,.17],box,[-.14,0,0]);
  solid(root,colors.interior,[x,1.18,.40],[.25,.18,.13]);
  solid(root,colors.interior,[x,.57,.88],[.48,.16,.50]);
  solid(root,colors.interior,[x,.84,1.13],[.48,.46,.13]);
 }
 solid(root,colors.interior,[0,.91,-.70],[1.59,.18,.35]);
 const steering=new THREE.Mesh(new THREE.TorusGeometry(.167,.019,10,32),colors.black);
 steering.position.set(-.43,1.00,-.49);steering.rotation.x=-.30;root.add(steering);steering.userData.vehicleOwnedGeometry=true;
 const wheels=[];
 for(const x of [-.84,.84])for(const z of [-1.47,1.47]){
  const pivot=new THREE.Group();pivot.position.set(x,.345,z);root.add(pivot);
  const spin=new THREE.Group();pivot.add(spin);const side=Math.sign(x);
  solid(spin,colors.black,[0,0,0],[1,1,1],tire);
  solid(spin,colors.black,[0,0,0],[1,1,1],hub);
  solid(spin,colors.chrome,[side*.113,0,0],[1,1,1],rim);
  solid(spin,colors.chrome,[side*.114,0,0],[1,1,1],spokes);
  solid(spin,colors.chrome,[side*.124,0,0],[.16,.25,.25],hub);
  batchVehicleMeshes(spin);wheels.push({pivot,spin,front:z<0,slot:(z<0?0:2)+(x<0?0:1)});
 }
 if(taxi){
  solid(root,colors.taxi,[0,roof+.072,.06],[.51,.135,.23]);
  solid(root,colors.black,[0,roof+.013,.06],[.53,.034,.25]);
  // Thin checker band on both doors (painted decal, not a new body block).
  for(const side of [-1,1])for(let i=0;i<12;i++){
   const z=-.66+i*.135,[w,h]=body(z);
   solid(root,colors.black,[side*(w+.003),h-.17+(i%2?.029:0),z],[.008,.029,.127]);
  }
 }
 batchVehicleMeshes(root,m=>m===steering||m.name==='Curved bonnet and body crown');
 root.userData.ownedPaint=paint;
 return {root,wheels,steering};
}
function findWheel(root,name){let result=null;root.traverse(o=>{if(o.name.toLowerCase()===name.toLowerCase())result=o;});return result;}
function orientVehicle(raw){
 raw.updateMatrixWorld(true);
 const wheels=wheelNames.map(n=>findWheel(raw,n));if(wheels.some(w=>!w))throw Error('missing wheel pivots');
 const front=wheels[0].getWorldPosition(new THREE.Vector3()).add(wheels[1].getWorldPosition(new THREE.Vector3())).multiplyScalar(.5);
 const rear=wheels[2].getWorldPosition(new THREE.Vector3()).add(wheels[3].getWorldPosition(new THREE.Vector3())).multiplyScalar(.5);
 const delta=front.sub(rear);if(Math.hypot(delta.x,delta.z)<.5)throw Error('invalid wheel anchors');
 const aligned=new THREE.Group();raw.rotation.y+=Math.PI-Math.atan2(delta.x,delta.z);aligned.add(raw);aligned.updateMatrixWorld(true);
 const b=new THREE.Box3().setFromObject(aligned),s=b.getSize(new THREE.Vector3()),center=b.getCenter(new THREE.Vector3());
 if(![s.x,s.y,s.z].every(v=>Number.isFinite(v)&&v>.25)||s.z<s.x*1.25)throw Error('invalid vehicle bounds');
 return {aligned,wheels,b,s,center};
}
// Locate real wheel pivots in the fitted original model. Six-wheel recovery
// vehicles are reduced to four axle support groups, retaining each visible
// wheel in its corresponding suspension group.
function originalWheelNodes(root){
 const named=wheelNames.map(n=>findWheel(root,n));
 if(named.every(Boolean))return named;
 const found=[];
 root.traverse(o=>{if(/^wheel[_ -]?(fl|fr|rl|rr|[0-9]+(?:[_ -]?(?:left|right))?)$/i.test(o.name))found.push(o);});
 return found.filter(o=>!found.some(parent=>{for(let n=o.parent;n;n=n.parent)if(n===parent)return true;return false;}));
}
export function measureVehicleWheelPoints(root){
 root.updateWorldMatrix(true,true);
 const nodes=originalWheelNodes(root),centers=nodes.map(n=>{const b=new THREE.Box3().setFromObject(n);return b.isEmpty()?n.getWorldPosition(new THREE.Vector3()):b.getCenter(new THREE.Vector3());});
 if(centers.length<4)return null;
 const split=(Math.min(...centers.map(p=>p.z))+Math.max(...centers.map(p=>p.z)))/2;
 const groups=Array.from({length:4},()=>[]);
 for(const p of centers)groups[(p.z<split?0:2)+(p.x<0?0:1)].push(p);
 if(groups.some(g=>!g.length))return null;
 const points=groups.map(g=>[g.reduce((a,p)=>a+p.x,0)/g.length,g.reduce((a,p)=>a+p.z,0)/g.length].map(v=>Math.round(v*100000)/100000));
 if(points[1][0]-points[0][0]<.5||points[3][0]-points[2][0]<.5||points[2][1]-points[0][1]<.7||points[3][1]-points[1][1]<.7)return null;
 return points;
}
// Build-time local hit volumes of the original visible wheel meshes.
export function measureVehicleWheelBounds(root){
 root.updateWorldMatrix(true,true);
 const bounds=originalWheelNodes(root).map(n=>new THREE.Box3().setFromObject(n)).filter(b=>!b.isEmpty());
 if(bounds.length<4)return null;
 const centers=bounds.map(b=>b.getCenter(new THREE.Vector3()));
 const split=(Math.min(...centers.map(p=>p.z))+Math.max(...centers.map(p=>p.z)))/2;
 const groups=Array.from({length:4},()=>[]);
 const round=v=>Math.round(v*100000)/100000;
 for(let i=0;i<bounds.length;i++){
  const b=bounds[i],p=centers[i],s=b.getSize(new THREE.Vector3());
  if(![s.x,s.y,s.z].every(v=>Number.isFinite(v)&&v>.035&&v<2.1))continue;
  groups[(p.z<split?0:2)+(p.x<0?0:1)].push([b.min.toArray().map(round),s.toArray().map(round)]);
 }
 return groups.every(g=>g.length>0&&g.length<=3)?groups:null;
}
function wheelSuspensionRig(root,nodes){
 root.updateWorldMatrix(true,true);
 const positions=nodes.map(node=>{const p=node.getWorldPosition(new THREE.Vector3());return p;});
 if(!positions.length)return [];
 // The fitted chassis is in canonical orientation when this is called.
 const split=(Math.min(...positions.map(p=>p.z))+Math.max(...positions.map(p=>p.z)))/2;
 return nodes.map((node,i)=>{
  const p=positions[i],base=node.position.clone(),up=node.parent.worldToLocal(p.clone().add(new THREE.Vector3(0,1,0))).sub(base);
  return {node,base,up,slot:(p.z<split?0:2)+(p.x<0?0:1)};
 });
}
export function poseSuspensionWheels(rig,pose){
 if(!rig)return;
 for(const w of rig){
  const offset=pose?.bodyPhysics&&Array.isArray(pose.wheelTravel)?bounded((pose.wheelTravel[w.slot]||0)-.085,-.40,.26):0;
  w.node.position.copy(w.base).addScaledVector(w.up,offset);
 }
}
// Build while the fitted metric root is still in vehicle coordinates.
// Both stock assets face +Z before fitting. A local rotation.x would roll
// backwards after the 180 degree fit, or overwrite an authored orientation.
export function serviceWheelRig(root){
 const rig=wheelSuspensionRig(root,originalWheelNodes(root));
 for(const w of rig){
  const node=w.node,b=new THREE.Box3().setFromObject(node,true);
  w.radius=bounded((b.max.y-b.min.y)/2,.18,.75);w.phase=0;
  w.spinBase=node.quaternion.clone();
  w.spinAxis=new THREE.Vector3(1,0,0).applyQuaternion(node.getWorldQuaternion(new THREE.Quaternion()).invert()).normalize();
  w.steerAxis=w.up.clone().normalize();
  // A darker index on the actual rim breaks its rotational symmetry
  // without extra geometry, a texture upload or another draw call.
  const centre=node.getWorldPosition(new THREE.Vector3()),v=new THREE.Vector3();
  node.traverse(o=>{
   if(!o.isMesh||!/^rim(?:_alu)?$/i.test(o.material?.name)||o.geometry.attributes.color)return;
   const p=o.geometry.attributes.position,colors=new Uint8Array(3*p.count).fill(255);
   for(let i=0;i<p.count;i++){
    v.fromBufferAttribute(p,i).applyMatrix4(o.matrixWorld).sub(centre);
    if(v.y>.28*w.radius&&Math.abs(v.z)<v.y*.31)colors.fill(55,3*i,3*i+3);
   }
   o.geometry.setAttribute('color',new THREE.Uint8BufferAttribute(colors,3,true));
   o.material.vertexColors=true;o.material.needsUpdate=true;
  });
 }
 return rig;
}
const serviceRotation=new THREE.Quaternion();
export function advanceServiceWheels(rig,pose,dt){
 const steer=-(pose.steerAngle??bounded(pose.steer||0,-1,1)*.52);
 for(const w of rig){
  w.phase=(w.phase+tireRollingSpeed(pose,w.slot,pose.speed||0)*dt/w.radius)%(2*Math.PI);
  const q=w.node.quaternion.copy(w.spinBase).multiply(serviceRotation.setFromAxisAngle(w.spinAxis,-w.phase));
  if(w.slot<2)q.premultiply(serviceRotation.setFromAxisAngle(w.steerAxis,steer));
 }
 poseSuspensionWheels(rig,pose);
}
function namedSteering(root){
 const exact=findWheel(root,'steering_wheel');if(exact)return exact;
 let node=null;root.traverse(o=>{if(!node&&/steer(?:ing)?[_ -]?wheel|wheel[_ -]?steering/i.test(o.name))node=o;});return node;
}
// Derive the rotation plane and geometric pivot once per imported wheel.
// GLB nodes may have arbitrary local axes and off-centre origins.
export function createCockpitRig(root,seat,steering=namedSteering(root)){
 if(!steering)return null;
 root.updateWorldMatrix(true,true);
 const inverse=steering.matrixWorld.clone().invert(),matrix=new THREE.Matrix4(),v=new THREE.Vector3(),bounds=new THREE.Box3();
 let n=0,x=0,y=0,z=0,xx=0,xy=0,xz=0,yy=0,yz=0,zz=0;
 steering.traverse(o=>{
  const p=o.isMesh&&o.geometry?.attributes.position;if(!p)return;
  matrix.multiplyMatrices(inverse,o.matrixWorld);
  const stride=Math.max(1,Math.floor(p.count/2048));
  for(let i=0;i<p.count;i+=stride){
   v.fromBufferAttribute(p,i).applyMatrix4(matrix);bounds.expandByPoint(v);
   n++;x+=v.x;y+=v.y;z+=v.z;xx+=v.x*v.x;xy+=v.x*v.y;xz+=v.x*v.z;yy+=v.y*v.y;yz+=v.y*v.z;zz+=v.z*v.z;
  }
 });
 const center=n?bounds.getCenter(new THREE.Vector3()):new THREE.Vector3();
 const anchor=root.worldToLocal(steering.localToWorld(center.clone()));
 const eye=new THREE.Vector3(...(seat?.eye||[anchor.x,anchor.y+.30,anchor.z+.48]));
 const toward=root.localToWorld(eye.clone()).sub(steering.localToWorld(center.clone())).transformDirection(inverse);
 const axis=toward.clone();
 if(n>2){
  x/=n;y/=n;z/=n;xx=xx/n-x*x;xy=xy/n-x*y;xz=xz/n-x*z;yy=yy/n-y*y;yz=yz/n-y*z;zz=zz/n-z*z;
  const eps=Math.max(1e-10,(xx+yy+zz)*.001);
  const covariance=new THREE.Matrix3().set(xx+eps,xy,xz,xy,yy+eps,yz,xz,yz,zz+eps).invert();
  for(let i=0;i<12;i++)axis.applyMatrix3(covariance).normalize();
 }
 if(axis.lengthSq()<.5)axis.set(0,0,1);
 if(axis.dot(toward)<0)axis.negate();
 const base=steering.quaternion.clone().normalize(),offset=center.multiply(steering.scale);
 // A low roof limits how far the driver can sit above the steering
 // column. Set its cockpit adjustment in the imported node's parent frame.
 const clearance=(seat?.wheelRadius||.17)+.118;
 const drop=bounded(clearance-(eye.y-anchor.y),0,.085);
 const parent=steering.parent||root;
 const column=parent.worldToLocal(root.localToWorld(new THREE.Vector3(0,-drop,0)))
  .sub(parent.worldToLocal(root.localToWorld(new THREE.Vector3())));
 return {root,node:steering,base,column,lowered:false,position:steering.position.clone(),axis,offset,restOffset:offset.clone().applyQuaternion(base),q:new THREE.Quaternion(),scratch:new THREE.Vector3(),anchor,eye,materials:new Set(),angle:0};
}
export function poseCockpitSteering(rig,roadAngle){
 if(!rig)return;
 const angle=bounded(-(Number.isFinite(roadAngle)?roadAngle:0)*10,-Math.PI*1.5,Math.PI*1.5);
 if(angle===rig.angle)return;
 rig.angle=angle;
 if(angle===0){rig.node.quaternion.copy(rig.base);rig.node.position.copy(rig.position);return;}
 rig.node.quaternion.copy(rig.base).multiply(rig.q.setFromAxisAngle(rig.axis,angle)).normalize();
 rig.node.position.copy(rig.position).add(rig.restOffset).sub(rig.scratch.copy(rig.offset).applyQuaternion(rig.node.quaternion));
}
const instrumentName=/speed.?ometer|tach.?ometer|instrument.?cluster|gauge|(?:^|[_ -])dial(?:$|[_ -])|dash(?:board)?.?(?:display|screen)/i;
export function collectCockpitInstruments(rig,owned){
 if(!rig)return;
 const copies=new Map();
 rig.root.traverse(o=>{
  if(!o.isMesh)return;
  const apply=m=>{
   if(!m?.emissive||!instrumentName.test((m.name||'')+' '+(o.name||'')))return m;
   if(!copies.has(m)){
    const c=m.clone();c.emissiveMap=c.emissiveMap||c.map||null;c.emissive.setHex(c.emissiveMap?0xffffff:0x9bdcff);c.emissiveIntensity=0;
    copies.set(m,c);owned.add(c);rig.materials.add(c);
   }
   return copies.get(m);
  };
  o.material=Array.isArray(o.material)?o.material.map(apply):apply(o.material);
 });
}
// The dial faces are painted once. Each active car uploads only one small
// instrument texture when its displayed speed, revs, gear or lights change.
const dialAngle=f=>(.76+1.48*f)*Math.PI;
function dialCircle(c,x,y,r,fill){
 c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fillStyle=fill;c.fill();
}
let sharedDialFaces;
function instrumentFaces(){
 const face=document.createElement('canvas');face.width=640;face.height=224;
 const c=face.getContext('2d');if(!c)return null;
 const hood=c.createLinearGradient(0,0,0,224);
 hood.addColorStop(0,'#383d43');hood.addColorStop(.14,'#0c1015');hood.addColorStop(1,'#06080b');
 c.fillStyle=hood;c.beginPath();c.moveTo(112,3);c.lineTo(528,3);
 c.bezierCurveTo(668,3,667,221,528,221);c.lineTo(112,221);c.bezierCurveTo(-27,221,-28,3,112,3);c.fill();
 c.textAlign='center';c.textBaseline='middle';
 for(const x of [115,525]){
  const tach=x===115,steps=tach?8:6;
  dialCircle(c,x,112,104,'#05080c');dialCircle(c,x,112,101,'#828b93');
  const faceColor=c.createRadialGradient(x,112,0,x,112,99);
  faceColor.addColorStop(0,'#080c12');faceColor.addColorStop(.84,'#1c262e');faceColor.addColorStop(1,'#070a0f');
  dialCircle(c,x,112,98,faceColor);
  c.font='600 18px sans-serif';
  for(let i=0;i<=steps*5;i++){
   const major=i%5===0,a=dialAngle(i/(steps*5)),dx=Math.cos(a),dy=Math.sin(a);
   c.fillStyle=c.strokeStyle=tach&&i>=32?'#ff533f':major?'#f7faff':'#9aafbe';
   c.lineWidth=major?4:2;
   c.beginPath();c.moveTo(x+dx*94,112+dy*94);c.lineTo(x+dx*(major?79:86),112+dy*(major?79:86));c.stroke();
   if(major)c.fillText(String(i/5*(tach?1:40)),x+dx*63,112+dy*63);
  }
  c.fillStyle='#ccdae1';c.font='16px sans-serif';c.fillText(tach?'×1000':'km/h',x,171);
 }
 return face;
}
function drawNeedle(c,x,f){
 c.save();c.translate(x,112);c.rotate(dialAngle(bounded(f,0,1)));
 c.fillStyle='#ff673f';c.beginPath();c.moveTo(-14,-4);c.lineTo(90,-1);c.lineTo(90,1);c.lineTo(-14,4);c.fill();c.restore();
 dialCircle(c,x,112,11,'#83868b');dialCircle(c,x,112,8,'#141a22');
}
// Sweep a recessed instrument hood around the two dials. Its lower edge
// extends into the dash. A single opaque mesh also hides gaps in the GLB.
function instrumentHood(width){
 const points=[],colors=[],index=[],color=new THREE.Color();
 const profile=[[-.61,-.32],[-.58,.025],[-.525,.134],[-.43,.186],[-.29,.205],[0,.21],[.29,.205],[.43,.186],[.525,.134],[.58,.025],[.61,-.32]];
 const n=profile.length;
 for(const [z,s,paint] of [[-.67,1.04,0x101217],[-.03,1.04,0x32353a],[.045,1,0x23252b],[.049,.975,0x636870],[.05,.961,0x272b30],[.05,.925,0x15181c],[-.006,.9,0x060809]]){
  const first=points.length/3;
  color.setHex(paint);
  for(const [x,y] of profile){
   const shade=1-Math.abs(x)*.68;
   points.push(x*s*width,y*s*width,z*width);
   colors.push(color.r*shade,color.g*shade,color.b*shade);
  }
  if(first)for(let i=first;i<first+n-1;i++)index.push(i-n,i,i+1,i+1,i+1-n,i-n);
 }
 const start=points.length/3-n;
 for(let i=1;i<n-1;i++)index.push(start,start+i,start+i+1);
 const g=new THREE.BufferGeometry();g.setIndex(index);
 g.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
 g.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
 return new THREE.Mesh(g,new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide,toneMapped:false,fog:false}));
}
function createInstrumentCluster(rig){
 const face=sharedDialFaces??=instrumentFaces();if(!face)return;
 const canvas=document.createElement('canvas');canvas.width=face.width;canvas.height=face.height;
 const ctx=canvas.getContext('2d');if(!ctx)return;
 const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;
 map.generateMipmaps=false;map.minFilter=THREE.LinearFilter;
 const mat=new THREE.MeshBasicMaterial({map,toneMapped:false,alphaTest:.5,fog:false});
 // Mount behind the steering rim. Size and aim use the fitted seat and
 // wheel centre so the cluster stays below the driver's line of sight.
 const eye=rig.eye,hub=rig.anchor;
 // The low sports car has a raised factory binnacle immediately
 // behind the steering column, with less room for a recessed panel.
 const depth=eye.z-hub.z+(eye.y-hub.y<.25 ? .028 : .105);
 const width=depth*.57;
 const mesh=new THREE.Mesh(new THREE.PlaneGeometry(width,width*face.height/face.width),mat);
 mesh.name='Cockpit instrument cluster';
 mesh.position.set(hub.x,eye.y-depth*.395,eye.z-depth);
 mesh.lookAt(eye);
 const hood=instrumentHood(width);mesh.add(hood);
 rig.root.add(mesh);rig.display={mesh,hood,ctx,map,face,last:null};mesh.visible=false;
}
export function updateCockpit(rig,active,powered,speed,night=0,rpm=0,gear=0){
 if(!rig)return;
 for(const m of rig.materials)m.emissiveIntensity=powered?(active?.45+night*.7:.15):0;
 if(!rig.display&&active&&typeof document!=='undefined')createInstrumentCluster(rig);
 const d=rig.display;if(!d)return;
 d.mesh.visible=!!active&&powered;
 if(d.mesh.visible!==rig.lowered){
  rig.lowered=d.mesh.visible;
  const sign=rig.lowered?1:-1;
  rig.position.addScaledVector(rig.column,sign);
  rig.node.position.addScaledVector(rig.column,sign);
 }
 if(!d.mesh.visible)return;
 const value=Math.min(999,Math.round(Math.abs(Number(speed)||0)*3.6));
 const revs=Math.round(Math.max(0,rpm||0)/100)*100,lights=night>.10;
 if(d.last===value&&d.revs===revs&&d.gear===gear&&d.lights===lights)return;
 d.last=value;d.revs=revs;d.gear=gear;d.lights=lights;
 const c=d.ctx;c.drawImage(d.face,0,0);
 drawNeedle(c,115,revs/8000);drawNeedle(c,525,value/240);
 c.textAlign='center';c.textBaseline='middle';c.fillStyle='#f8fcff';
 c.font='600 78px sans-serif';c.fillText(String(value),320,98);
 c.font='500 24px sans-serif';c.fillStyle='#c8d4db';c.fillText('km/h',320,151);
 c.fillStyle='#ffbe74';c.font='bold 30px sans-serif';c.fillText(gear<0?'R':gear>0?'D'+gear:'N',320,188);
 if(lights){
  c.strokeStyle='#5de49d';c.lineWidth=4;c.beginPath();c.moveTo(320,22);
  c.bezierCurveTo(350,22,350,43,320,43);c.closePath();
  for(let y=23;y<=42;y+=9){c.moveTo(313,y);c.lineTo(296,y+4);}
  c.stroke();
 }
 d.map.needsUpdate=true;
}
function disposeCockpit(rig){
 const d=rig?.display;if(!d)return;d.mesh.removeFromParent();
 for(const part of [d.mesh,d.hood]){part.geometry.dispose();part.material.dispose();}
 d.map.dispose();rig.display=null;
}
function seatCandidate(root,wheel){
 if(!wheel)return null;
 const b=new THREE.Box3().setFromObject(root),size=b.getSize(new THREE.Vector3());
 let best=null,score=Infinity;
 root.traverse(o=>{
  if(!/seat|driver.?chair/i.test(o.name)||/rear|passenger|belt|head.?rest|back.?rest|frame|rail|bracket/i.test(o.name))return;
  const box=new THREE.Box3().setFromObject(o);if(box.isEmpty())return;
  const d=box.getSize(new THREE.Vector3()),c=box.getCenter(new THREE.Vector3());
  if(d.x<.19||d.x>size.x*.55||d.z<.17||d.z>size.z*.34||d.y>size.y*.65)return;
  if(Math.abs(c.x-wheel.x)>.43*size.x||c.z<wheel.z-.12||c.z>wheel.z+size.z*.30)return;
  const rank=Math.abs(c.x-wheel.x)*3+Math.abs(c.z-wheel.z-size.z*.10)+(d.y>.38?.22:0);
  if(rank<score){score=rank;best={position:[c.x,box.min.y+Math.min(d.y,.18)+.045,c.z],node:o.name};}
 });
 return best;
}
// Measure the cabin over the driver's actual head footprint rather than
// the overall roof (which may be a taxi sign, cargo box or center ridge).
// Called only on detached fitted vehicle assets, never during driving.
export function driverCabinRoof(root,hip,b){
 const meshes=[];
 root.traverseVisible(o=>{if(o.isMesh&&o.geometry&&!/wheel|tyre|tire|steer|seat|head.?rest|beacon|light.?bar|siren/i.test(o.name||''))meshes.push(o);});
 const ray=new THREE.Raycaster(),heights=[],normal=new THREE.Matrix3();
 for(const dx of [-.105,0,.105])for(const dz of [-.13,0,.13]){
  ray.set(new THREE.Vector3(hip[0]+dx,b.max.y+.10,hip[2]+dz),new THREE.Vector3(0,-1,0));
  ray.near=0;ray.far=Math.max(0,b.max.y+.10-hip[1]-.22);
  const hit=ray.intersectObjects(meshes,false).find(h=>h.face&&h.point.y>hip[1]+.22&&
   h.face.normal.clone().applyMatrix3(normal.getNormalMatrix(h.object.matrixWorld)).normalize().y>.12);
  if(hit)heights.push(hit.point.y);
 }
 return {height:heights.length?Math.min(...heights):b.max.y-.07,samples:heights.length};
}
export function measureFittedDriver(root,key,fallback=null){
 root.updateWorldMatrix(true,true);
 const b=new THREE.Box3().setFromObject(root),size=b.getSize(new THREE.Vector3());
 const steering=namedSteering(root),wb=steering?new THREE.Box3().setFromObject(steering):null;
 const wheel=steering?(wb.isEmpty()?steering.getWorldPosition(new THREE.Vector3()):wb.getCenter(new THREE.Vector3())):null;
 const real=seatCandidate(root,wheel);
 const guessed=key==='tow-truck'||key==='ambulance';
 const base=fallback?.hip||[fallback?.position?.[0]??-size.x*.24,
   fallback?fallback.position[1]+.49*fallback.scale:b.min.y+size.y*(guessed?.47:.37),
   fallback?.position?.[2]??b.min.z+size.z*(key==='tow-truck'?.21:guessed?.27:.49)];
 const hip=real?real.position:base.slice();
 if(!real&&wheel){
  hip[0]=wheel.x;hip[1]=bounded(wheel.y-.24,b.min.y+size.y*.22,b.min.y+size.y*.55);
  hip[2]=bounded(wheel.z+.40,b.min.z+size.z*.19,b.max.z-size.z*.18);
 }
 // Cab/seat measurements are authoritative when authored. A monolithic
 // mesh has no seat information; use an explicitly labelled cabin estimate.
 hip[0]=bounded(hip[0],b.min.x+size.x*.14,b.max.x-size.x*.14);
 hip[1]=bounded(hip[1],b.min.y+size.y*.19,b.max.y-.30);
 hip[2]=bounded(hip[2],b.min.z+size.z*.14,b.max.z-size.z*.17);
 const roof=b.max.y,cab=driverCabinRoof(root,hip,b),cabinRoof=cab.height;
 const minHip=b.min.y+size.y*.19;
 hip[1]=Math.min(hip[1],Math.max(minHip,cabinRoof-.40));
 const scale=bounded(Math.min(1,(cabinRoof-hip[1]-.055)/.90),.20,1.);
 const position=[hip[0],hip[1]-.49*scale,hip[2]];
 const wheelCenter=wheel?wheel.toArray():[hip[0],hip[1]+.27,hip[2]-.42];
 const radius=wb&&!wb.isEmpty()?bounded(Math.max(...wb.getSize(new THREE.Vector3()).toArray())/2,.13,.24):.18;
 return {position,hip,scale,roof,cabinRoof,roofSamples:cab.samples,minHip,
   ...(PREMIUM[key]?.footwell?{footwell:PREMIUM[key].footwell}:{}),
   eye:[hip[0],Math.min(cabinRoof-.085,Math.max(hip[1]+.65*scale,wheel?wheel.y+radius+.116:0)),hip[2]-(wheel ? .19 : .035)],
   wheel:wheelCenter,wheelRadius:radius,source:real?'seat:'+real.node:wheel?'steering-anchor':'cab-estimate'};
}
// Measure the visible posed vertices, including hair and skin deformation,
// in the vehicle frame, not a tilted world-space bounding box. Cache this
// once per seat/model/pose type so steering updates do not rescan the GLB.
// A seated character's exact skinned vertex height depends on the rig and
// seat, not on the car's world position. Calculate it in short chunks so
// three newly visible cars cannot all scan their avatars in the same frame.
function* seatedDriverTopChunks(root){
 root.updateWorldMatrix(true,false);root.updateMatrixWorld(true);
 const inverse=root.matrixWorld.clone().invert(),rotation=root.quaternion.clone(),v=new THREE.Vector3();
 const meshes=[];
 root.traverseVisible(o=>{
  if(o.isMesh&&o.geometry?.attributes.position)
   meshes.push({o,matrix:new THREE.Matrix4().multiplyMatrices(inverse,o.matrixWorld)});
 });
 let top=-Infinity;
 for(const {o,matrix} of meshes){
  const n=o.geometry.attributes.position.count;
  for(let i=0;i<n;i++){
   o.getVertexPosition(i,v).applyMatrix4(matrix).applyQuaternion(rotation);
   top=Math.max(top,v.y);
   if(i%256===255)yield;
  }
  yield;
 }
 return top;
}
export function seatedDriverTop(root){
 const scan=seatedDriverTopChunks(root);let step;
 do{step=scan.next();}while(!step.done);
 return step.value;
}
let seatFitFrame=null,seatFitBudget=Infinity;
function beginSeatFitFrame(now){
 if(typeof window!=='undefined'&&seatFitFrame!==now){seatFitFrame=now;seatFitBudget=2.5;}
}
export function taxiPassengerSeat(driver,custodySide=0){
 if(driver?.busPassenger&&!custodySide)return driver.busPassenger;
 const p=driver?.position||[-.43,.24,.10];
 // The police SUV's second row sits 70 cm behind its front seats.
 const mirror=v=>Array.isArray(v)?(custodySide?[custodySide*Math.abs(v[0]),v[1],v[2]+.70]:[-v[0],v[1],v[2]]):undefined;
 return {...driver,position:mirror(p),hip:mirror(driver?.hip),eye:mirror(driver?.eye),
         wheel:null,passenger:true};
}
// The roof fitter can move and resize the avatar. Drive the foot pose from
// the same car-space carpet and pedals during transfers and while seated.
export function cabinFootwell(seat,y,scale){
 const f=seat?.footwell;
 return f?{floor:(f.floor-y)/scale,reach:f.reach/scale}:null;
}
export function applyVehicleDriverPose(root,seat,steer=0,defeated=false,defer=false){
 const nominal=seat?.scale||.82,origin=seat?.position||[-.43,.24,.10];
 const roof=seat?.cabinRoof??seat?.roof;
 const rig=root.userData.realistic||root.userData.body;
 const cached=root.userData.vehicleSeatFit;
 const same=cached&&cached.seat===seat&&cached.rig===rig&&cached.defeated===defeated;
 let scale=same?cached.scale:nominal,position=same?cached.position:origin;
 const pose=()=>{
  resetRoomAvatarPose(root);root.scale.setScalar(scale);root.position.set(...position);
  root.rotation.set(defeated?.27:0,0,defeated?-.18:0);
  animateCharacter(root,0,false,'walk');
  const wheel=seat?.wheel&&!defeated?seat.wheel.map((v,i)=>(v-position[i])/scale):null;
  applyRoomAvatarPose(root,{kind:'sit',hip:.49,driving:!defeated&&!seat?.passenger,
    footwell:cabinFootwell(seat,position[1],scale),
    wheel:wheel?{center:wheel,radius:(seat.wheelRadius||.18)/scale,angle:-steer*2.2}:null},null);
 };
 if(!same&&Number.isFinite(roof)&&defer&&typeof window!=='undefined'){
  // Keep the posed rig unchanged while the local height scan is in flight.
  // Vehicle movement is only a parent transform and cancels in mesh space.
  if(seatFitBudget<=0)return false;
  const started=performance.now();
  let pending=root.userData.vehicleSeatPending;
  if(!pending||pending.seat!==seat||pending.rig!==rig||pending.defeated!==defeated){
   pose();
   pending=root.userData.vehicleSeatPending={seat,rig,defeated,scan:seatedDriverTopChunks(root)};
  }
  let result;
  do{result=pending.scan.next();}while(!result.done&&performance.now()-started<seatFitBudget);
  seatFitBudget=Math.max(0,seatFitBudget-(performance.now()-started));
  if(!result.done)return false;
  delete root.userData.vehicleSeatPending;
  root.userData.vehicleSeatTop=result.value;
 }else{
  delete root.userData.vehicleSeatPending;pose();
 }
 if(!same&&Number.isFinite(roof)){
  // Fit the actual sitting overlay, not an assumed hip-to-head distance.
  const top=Object.hasOwn(root.userData,'vehicleSeatTop')?root.userData.vehicleSeatTop:seatedDriverTop(root);
  delete root.userData.vehicleSeatTop;
  if(Number.isFinite(top)){
   const rotatedHip=new THREE.Vector3(0,.49,0).applyQuaternion(root.quaternion);
   const hip=seat?.hip?new THREE.Vector3(...seat.hip):new THREE.Vector3(...origin).addScaledVector(rotatedHip,nominal);
   const rise=top-rotatedHip.y,limit=roof-.045;
   if(rise>.10){
    const minHip=seat?.minHip??hip.y-.10;
    const available=Math.max(0,hip.y-Math.max(minHip,hip.y-.10));
    hip.y-=Math.min(available,Math.max(0,hip.y+rise*nominal-limit));
    scale=Math.min(nominal,Math.max(.05,(limit-hip.y)/rise));
    position=hip.addScaledVector(rotatedHip,-scale).toArray();
   }
  }
  root.userData.vehicleSeatFit={seat,rig,defeated,scale,position};
  // Reapply with current steering after a possibly multi-frame fit.
  pose();
 }
 return true;
}
function validVehicleProfile(p){
 return p&&[p.size,p.center,p.hip].every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite))
  &&p.size.every(v=>v>.25&&v<12)&&Number.isFinite(p.minY)&&Number.isFinite(p.avatarScale)&&p.avatarScale>0&&p.avatarScale<=1;
}
// Measure authored geometry at build time. The same LOD0 profile is used for
// both LODs, rather than reusing the old publisher's seat/roof coordinates.
export function measureVehicleProfile(raw){
 const {aligned,b,s,center}=orientVehicle(raw.clone(true));
 const steering=findWheel(aligned,'steering_wheel');if(!steering)throw Error('Missing authored steering wheel');
 const wheelBox=new THREE.Box3().setFromObject(steering);
 const wheel=wheelBox.isEmpty()?steering.getWorldPosition(new THREE.Vector3()):wheelBox.getCenter(new THREE.Vector3());
 const clamp=THREE.MathUtils.clamp;
 // Derive the seated driver from the actual steering wheel location. A
 // modest rearward offset keeps the driver behind the wheel, in the cabin.
 const hip=[clamp(wheel.x,b.min.x+s.x*.15,b.max.x-s.x*.15),
  clamp(wheel.y-.26,b.min.y+s.y*.24,b.min.y+s.y*.55),
  clamp(wheel.z+.40,b.min.z+s.z*.26,b.max.z-s.z*.19)];
 const avatarScale=clamp((b.max.y-hip[1]-.035)/.66,.35,.86);
 const seat=raw.userData.fleet;
 const profile={size:s.toArray(),center:center.toArray(),minY:b.min.y,hip,avatarScale};
 if(seat){
  // Authoring coordinates face +Z. Apply the same transform as the wheels.
  const point=aligned.children[0].localToWorld(new THREE.Vector3(...seat.hip));
  profile.hip=point.toArray();profile.avatarScale=seat.scale;
 }
 if(!validVehicleProfile(profile))throw Error('Invalid measured vehicle profile');
 return profile;
}
// Sample the real fitted vertices, not a generic 4.8 m box or transformed
// mesh AABBs. The extrema in 32 directions form a bounded convex outline.
export function measureVehicleCollision(root){
 root.updateWorldMatrix(true,true);
 const axes=Array.from({length:32},(_,i)=>[Math.cos(i*Math.PI/16),Math.sin(i*Math.PI/16)]);
 const values=axes.map(()=>-Infinity),points=axes.map(()=>null),v=new THREE.Vector3();
 let low=Infinity,high=-Infinity;
 root.traverseVisible(o=>{
  if(!o.isMesh||!o.geometry?.attributes.position)return;
  const p=o.geometry.attributes.position;
  for(let i=0;i<p.count;i++){
   v.fromBufferAttribute(p,i).applyMatrix4(o.matrixWorld);
   if(![v.x,v.y,v.z].every(Number.isFinite))throw Error('Nonfinite original vehicle vertex');
   low=Math.min(low,v.y);high=Math.max(high,v.y);
   for(let j=0;j<axes.length;j++){
    const [a,b]=axes[j],score=v.x*a+v.z*b;
    if(score>values[j]){values[j]=score;points[j]=[v.x,v.z];}
   }
  }
 });
 const round=v=>Math.round(v*100000)/100000;
 const unique=[...new Map(points.filter(Boolean).map(p=>{const q=p.map(round);return [q.join(','),q];})).values()].sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
 const cross=(o,a,b)=>(a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0]);
 const half=rows=>{const h=[];for(const p of rows){while(h.length>1&&cross(h[h.length-2],h.at(-1),p)<=1e-9)h.pop();h.push(p);}return h.slice(0,-1);};
 const hull=half(unique).concat(half(unique.slice().reverse()));
 if(hull.length<4||hull.length>32||!Number.isFinite(low)||high-low<.25)throw Error('Invalid original vehicle hull');
 const span=i=>Math.max(...hull.map(p=>p[i]))-Math.min(...hull.map(p=>p[i]));
 return {size:[span(0),high-low,span(1)].map(round),base:round(low),hull};
}
export function normalizeVehicleTemplate(raw,model=null,profile=null){
 if(model&&raw.userData.fleet&&!profile)profile=measureVehicleProfile(raw);
 const {aligned,wheels,b,s,center}=orientVehicle(raw);
 const root=new THREE.Group();root.add(aligned);const spec=premiumModelSpec(model);
 if(spec&&profile){
  if(!validVehicleProfile(profile))throw Error('Invalid primary vehicle profile');
  const scale=Math.min(WIDTH/profile.size[0],LENGTH/profile.size[2],1.74/profile.size[1]);
  // Use one metric scale for the same car at either detail level; align the
  // actual ground plane even if decimation slightly changes extremal points.
  aligned.position.set(-profile.center[0],-b.min.y,-profile.center[2]);root.scale.setScalar(scale);
  root.updateMatrixWorld(true);
  const hip=root.localToWorld(new THREE.Vector3(profile.hip[0]-profile.center[0],profile.hip[1]-profile.minY,profile.hip[2]-profile.center[2]));
  const avatarScale=profile.avatarScale*scale,roof=profile.size[1]*scale;
  root.userData.premium=model;
  root.userData.driver={position:[hip.x,hip.y-.49*avatarScale,hip.z],scale:avatarScale,
   eye:[hip.x,Math.min(roof-.02,hip.y+.66*avatarScale),hip.z-.045],roof};
 }else if(spec){
  // Use the original metric dimensions, not the slightly reduced LOD bounds.
  // One uniform scale preserves the proportions and fits the arcade collision envelope.
  const scale=Math.min(WIDTH/spec.size[0],LENGTH/spec.size[2],1.74/spec.size[1]);
  aligned.position.set(0,-spec.minY,-spec.centerZ);root.scale.setScalar(scale);
  root.updateMatrixWorld(true);
  const hip=raw.localToWorld(new THREE.Vector3(...spec.hip)),avatarScale=spec.scale*scale;
  root.userData.premium=model;
  root.userData.driver={position:[hip.x,hip.y-.49*avatarScale,hip.z],scale:avatarScale,
   eye:[hip.x,hip.y+.66*avatarScale,hip.z-.045],roof:spec.size[1]*scale};
 }else{
  aligned.position.set(-center.x,-b.min.y,-center.z);
  root.scale.set(WIDTH/s.x,Math.min(1.84,s.y*LENGTH/s.z)/s.y,LENGTH/s.z);
 }
 root.updateMatrixWorld(true);
 const seat=raw.userData.fleet;
 if(seat&&spec){
  // The six new cars carry measured seat and pedal anchors in both LODs.
  // Never reuse the previous model's carpet or take the antenna as roof.
  root.userData.fleet=seat.id;
  const hip=raw.localToWorld(new THREE.Vector3(...seat.hip)).toArray();
  const cab=driverCabinRoof(root,hip,new THREE.Box3().setFromObject(root));
  const scale=THREE.MathUtils.clamp(Math.min(seat.scale*root.scale.x,(cab.height-hip[1]-.045)/.85),.42,1);
  const measured=measureFittedDriver(root,model,root.userData.driver);
  const position=[hip[0],hip[1]-.49*scale,hip[2]];
  const eye=[hip[0],Math.min(cab.height-.075,hip[1]+.68*scale),hip[2]-.07];
  const floor=(seat.footwell.floor-b.min.y)*root.scale.y;
  root.userData.driver={...measured,source:'seat:'+seat.id,position,hip,scale,eye,
    cabinRoof:cab.height,roofSamples:cab.samples,footwell:{floor,reach:seat.footwell.reach*root.scale.z}};
 }else if(spec)root.userData.driver=measureFittedDriver(root,model,root.userData.driver);
 root.userData.wheelRadius=Math.max(.23,Math.min(.48,new THREE.Box3().setFromObject(wheels[0]).getSize(new THREE.Vector3()).y/2));
 return root;
}
async function template(kind,lod,premium=false){
 const key=(premium?'premium:':'legacy:')+kind+':'+lod;
 if(!templates.has(key)){
  if(performance.now()<(templateFailures.get(key)||0))return null;
  const job=(async()=>{
   const name=kind+'-lod'+lod+'-png.glb';
   const available=await (premium?premiumFiles():availableModels());
   if(available&&!available.has(name))return null;
   const base='/assets/polyhaven/'+(premium?'premium-vehicles/':'vehicles/');
   const manifest=vehicleManifests[premium?'premium':'legacy'];
   const record=manifest?.files?.find(f=>f.file===name);
   let gltf=null;
   if(record)gltf=await loadVerifiedModel(base,record,manifest.compressed_files);
   else{
    const r=await fetch(base+name);if(!r.ok)throw Error('vehicle unavailable');
    gltf=await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(await r.arrayBuffer(),'');
   }
   const textureMode=gltf.scene.userData.textureMode||'PNG';
   const profile=premium?(premiumProfiles.get(kind)||null):null;
   const result=normalizeVehicleTemplate(gltf.scene,premium?kind:null,profile);
   result.userData.textureMode=textureMode;console.info('Traffic model loaded:',name,textureMode);return result;
  })().catch(error=>{console.warn('Traffic model',key,error.message||error);return null;});
  templates.set(key,job);
  job.then(result=>{if(!result&&templates.get(key)===job){templates.delete(key);templateFailures.set(key,performance.now()+30000);}else if(result)templateFailures.delete(key);});
 }return templates.get(key);
}
// The site model moves into TrafficView exactly once. Reuse its original
// LOD1 GLB and measured transform, never a passenger vehicle or proxy.
async function excavatorTemplate(row){
 const key='excavator:'+row.assetHash;
 if(!/^[a-f0-9]{64}$/.test(row.assetHash||'')||!Number.isFinite(row.modelScale)||row.modelScale<=0||row.modelScale>1)throw Error('Invalid original excavator identity');
 if(!templates.has(key)){
  const job=(async()=>{
   const base='/assets/polyhaven/world-models/',mr=await fetch(base+'manifest.json',{cache:'no-store'});
   if(!mr.ok)throw Error('Excavator manifest HTTP '+mr.status);
   const m=await mr.json(),record=m.files?.find(f=>f.file==='construction-excavator-png.glb'&&f.sha256===row.assetHash);
   if(m.format!=='world-models-v1'||!record||record.provider!=='Tevy'||record.license!=='CC0-1.0')throw Error('Original excavator model missing');
   const gltf=await loadVerifiedModel(base,record,m.compressed_files);
   const root=fitConstructionPart(gltf.scene,{asset:'construction-excavator',scale:row.modelScale,position:[0,-.07,0],yaw:Math.PI});
   const size=new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3()).toArray();
   if(!size.every((v,i)=>Math.abs(v-vehicleSize(row)[i])<.025))throw Error('Excavator geometry differs from server collider');
   root.userData.driver=row.operatorDriver||null;
   root.userData.excavator=true;return root;
  })();
  templates.set(key,job);job.catch(()=>{if(templates.get(key)===job)templates.delete(key);});
 }
 return templates.get(key);
}
export function createImportedVehicle(templateRoot,row,lod=0){
 const model=templateRoot.clone(true),root=new THREE.Group(),wheels=[],owned=new Set(),nativeLights={head:new Set(),rear:new Set(),blink:new Set()};
 root.add(model);root.updateMatrixWorld(true);
 const spec=premiumModelSpec(model.userData.premium),driver=model.userData.driver||null;
 root.name=spec?'Premium '+model.userData.premium:'Imported '+row.kind;
 const materials=new Map();
 root.traverse(o=>{
  if(!o.isMesh)return;
  const repaint=m=>{
   const label=(m.name||'')+' '+o.name;
   // A shared atlas material may cover both a lamp mesh and bodywork.
   // Separate clones by role so only the named lens can become emissive.
   const matName=m.name||'';
   const role=vehicleLampRole(matName,label);
   const part=spec&&/windshield|windscreen/i.test(o.name)?'windshield':role;
   if(!materials.has(m))materials.set(m,new Map());
   const roles=materials.get(m);
   if(!roles.has(part)){
    const n=m.clone();
    if(role==='body'&&n.color&&!excavatorRow(row)){
     if(spec)finishVehicleMaterial(n,row,spec,part,lod);
     else if(row.kind!=='taxi'&&/(paint|body.?color|bodywork|car.?body|exterior.?body)/i.test(matName))n.color.set(row.color);
    }
    if(n.isMeshStandardMaterial){n.envMap=carEnvironment;n.envMapIntensity=.65*(n.userData.automotiveReflection??1);}
    roles.set(part,n);owned.add(n);
   }
   const n=roles.get(part);if(role!=='body'&&n.emissive)nativeLights[role].add(n);return n;
  };
  o.material=Array.isArray(o.material)?o.material.map(repaint):repaint(o.material);
  const transparent=Array.isArray(o.material)?o.material.some(m=>m.transparent):o.material?.transparent;
  o.castShadow=!transparent;o.receiveShadow=true;
 });
 for(const name of wheelNames){
  const node=findWheel(root,name);if(!node)continue;
  const q=node.quaternion.clone(),world=node.getWorldQuaternion(new THREE.Quaternion()).invert();
  wheels.push({node,base:q,axis:new THREE.Vector3(1,0,0).applyQuaternion(world).normalize(),front:name.includes('_F'),slot:wheelNames.indexOf(name),parentUp:new THREE.Vector3(0,1,0).applyQuaternion(node.parent.getWorldQuaternion(new THREE.Quaternion()).invert()).normalize()});
 }
 const steering=namedSteering(root),cockpit=excavatorRow(row)?null:createCockpitRig(root,driver,steering);
 collectCockpitInstruments(cockpit,owned);
 if(spec&&row.kind==='taxi')taxiRoofSign(root,driver.roof);
 const armRig=model.userData.excavator?excavatorRig(root):null;
 if(armRig)armRig.tracks=excavatorTracks(root);
 const suspensionRig=wheelSuspensionRig(root,wheels.map(w=>w.node));
 // GLB names refer to the author's axis convention. Use actual fitted
 // wheel positions so left/right cannot invert after model normalization.
 for(let i=0;i<wheels.length;i++)if(suspensionRig[i]){wheels[i].slot=suspensionRig[i].slot;wheels[i].front=wheels[i].slot<2;}
 root.userData.ownedMaterials=owned;
 const imported={root,fleet:model.userData.fleet,armRig,wheels,suspensionRig,steering,steeringBase:steering?.quaternion.clone(),cockpit,nativeLights,driver,wheelRadius:model.userData.wheelRadius,premium:!!spec,excavator:!!model.userData.excavator,sourceResources:retainVehicleSource(templateRoot),textureMode:templateRoot.userData.textureMode||'PNG'};
 if(!imported.fleet&&lod===0&&model.userData.premium==='luxury-suv')imported.exterior=addSuvDetails(imported,row,carEnvironment);
 if(row.police&&model.userData.premium==='luxury-suv'){
  imported.policeLights=addPoliceKit(imported);
  updatePoliceLights(imported.policeLights,row,0);
 }
 return imported;
}
// A failed tire is a different topology, not a smaller wheel. Keep the
// authored metal hub, spokes, brake and rim at their original dimensions.
// Only rubber/outer tread triangles are removed. A few uneven segments
// remain at the bead as torn carcass. Work is done once on a burst transition.
export function setWheelBurstVisual(w,burst){
 burst=!!burst;
 if(w.burst===burst)return;
 const root=w.spin||w.node;
 if(!root)return;
 w.burst=burst;
 if(!burst){
  for(const entry of w.burstParts||[])entry.mesh.geometry=entry.original;
  return;
 }
 if(!w.burstParts){
  root.updateWorldMatrix(true,true);
  const inverse=root.matrixWorld.clone().invert(),meshes=[],box=new THREE.Box3();
  root.traverse(o=>{
   if(!o.isMesh||!o.geometry?.attributes.position)return;
   const matrix=new THREE.Matrix4().multiplyMatrices(inverse,o.matrixWorld);
   o.geometry.computeBoundingBox();box.union(o.geometry.boundingBox.clone().applyMatrix4(matrix));
   meshes.push({mesh:o,matrix});
  });
  w.burstParts=[];
  if(box.isEmpty()||!meshes.length)return;
  const center=box.getCenter(new THREE.Vector3()),axis=(w.axis||new THREE.Vector3(1,0,0)).clone().normalize();
  const u=new THREE.Vector3(0,1,0);if(Math.abs(u.dot(axis))>.90)u.set(0,0,1);
  u.addScaledVector(axis,-u.dot(axis)).normalize();
  const v=new THREE.Vector3().crossVectors(axis,u),p=new THREE.Vector3();
  let radius=0;
  for(const entry of meshes){
   const a=entry.mesh.geometry.attributes.position,polar=new Float32Array(a.count*3);
   for(let i=0;i<a.count;i++){
    p.fromBufferAttribute(a,i).applyMatrix4(entry.matrix).sub(center);
    const y=p.dot(u),z=p.dot(v),rad=Math.hypot(y,z);
    polar[i*3]=rad;polar[i*3+1]=y;polar[i*3+2]=z;radius=Math.max(radius,rad);
   }
   entry.polar=polar;
  }
  if(radius<1e-5)return;
  for(const {mesh,polar} of meshes){
   const original=mesh.geometry,index=original.index,count=index?.count??original.attributes.position.count;
   const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material];
   const groups=original.groups.length?original.groups:[{start:0,count,materialIndex:0}];
   const kept=[],ranges=[];let removed=0;
   for(const g of groups){
    const material=materials[g.materialIndex]||materials[0],label=(material?.name||'')+' '+mesh.name;
    const rubber=material===coarseDark||material===colors.black||/rubber|tyre|tire|tread|sidewall/i.test(label);
    const namedMetal=material===coarseRim||material===colors.chrome||/rim|alloy|spoke|hub|brake|disc|chrome|metal/i.test(label);
    // Generic metal material can also cover a merged atlas wheel. Only
    // protect a group when its actual geometry is inside the tire envelope.
    let groupRadius=0;
    if(namedMetal)for(let i=g.start;i<Math.min(count,g.start+g.count);i++)groupRadius=Math.max(groupRadius,polar[(index?index.getX(i):i)*3]);
    const metal=namedMetal&&groupRadius<radius*.94&&(!rubber||/rim|alloy|spoke|hub|brake|disc/i.test(material?.name||''));
    const start=kept.length;
    for(let i=g.start;i+2<Math.min(count,g.start+g.count);i+=3){
     const a=index?index.getX(i):i,b=index?index.getX(i+1):i+1,c=index?index.getX(i+2):i+2;
     const r=Math.max(polar[a*3],polar[b*3],polar[c*3])/radius;
     const mean=(polar[a*3]+polar[b*3]+polar[c*3])/(3*radius);
     const angle=Math.atan2(polar[a*3+2]+polar[b*3+2]+polar[c*3+2],polar[a*3+1]+polar[b*3+1]+polar[c*3+1]);
     // Unlabelled atlas wheels are separated by their radial geometry.
     // Preserve the inner face and ragged, discontinuous rubber fragments.
     const edge=.70+.045*Math.sin(angle*7)+.025*Math.cos(angle*13);
     const shred=(angle>-.67&&angle<-.22)||(angle>1.92&&angle<2.22);
     const keep=metal||(rubber? r<.62||shred&&mean<.94 : r<=edge||mean<.54||shred&&mean<.94);
     if(keep)kept.push(a,b,c);else removed++;
    }
    if(kept.length>start)ranges.push({start,count:kept.length-start,materialIndex:g.materialIndex});
   }
   if(!removed)continue;
   const torn=original.clone();torn.setIndex(kept);torn.clearGroups();
   for(const g of ranges)torn.addGroup(g.start,g.count,g.materialIndex);
   torn.setDrawRange(0,kept.length);torn.computeBoundingSphere();
   w.burstParts.push({mesh,original,torn,removed});
  }
 }
 for(const entry of w.burstParts)entry.mesh.geometry=entry.torn;
}
export function disposeWheelBurstVisual(w){
 for(const entry of w.burstParts||[]){entry.mesh.geometry=entry.original;entry.torn.dispose();}
 w.burstParts=null;w.burst=undefined;
}
// Batch exact original rigid geometry by material, not by a lower LOD.
 // Retain every original mesh for independent deformation after an impact.
 // Exclude animated pivots, glass, light lenses and named cockpit details.
const batchExcluded=/^door_[LR]$|wheel|tyre|tire|steer|seat|interior|glass|window|windshield|lamp|light|mirror|brake|disc|rim|gauge|dash|instrument|pedal|door.?hinge/i;
function vehicleNeedsOriginal(row){
 return (Number.isFinite(row.hp)&&row.hp<100)||(Array.isArray(row.damage)&&row.damage.some(v=>v>0))
  ||(row.condition&&row.condition!=='normal');
}
export function restoreVehicleBatches(model){
 for(const batch of model.staticBatches||[]){
  for(const mesh of batch.originals)mesh.visible=true;
  batch.mesh.removeFromParent();batch.mesh.geometry.dispose();
 }
 model.staticBatches=[];
}
export async function prepareVehicleBatches(model,row,alive=()=>true,pause=()=>new Promise(resolve=>{
 if(typeof requestAnimationFrame!=='function'||typeof document==='undefined'||document.hidden)setTimeout(resolve,0);
 else requestAnimationFrame(()=>resolve());
})){
 if(!model||model.excavator||vehicleNeedsOriginal(row)||!alive())return 0;
 const root=model.root,groups=new Map(),moving=new Set([model.steering,...(model.wheels||[]).map(w=>w.node)].filter(Boolean));
 root.updateWorldMatrix(true,true);
 const inverse=root.matrixWorld.clone().invert();
 root.traverseVisible(o=>{
  const g=o.geometry,m=o.material;
  if(!o.isMesh||o.isSkinnedMesh||o.isInstancedMesh||o.children.length||!g?.attributes.position
    ||Array.isArray(m)||!m||(!m.isMeshStandardMaterial&&!m.isMeshBasicMaterial)||m.transparent||m.transmission>0||m.alphaTest>0
    ||o.userData.vehicleOwnedGeometry||g.isInstancedBufferGeometry||Object.keys(g.morphAttributes).length
    ||g.drawRange.start!==0||g.drawRange.count<(g.index?.count??g.attributes.position.count))return;
  if(batchExcluded.test(m.name||''))return;
  for(let n=o;n&&n!==root;n=n.parent)
   if(moving.has(n)||batchExcluded.test(n.name||''))return;
  const attrs=Object.entries(g.attributes).sort(([a],[b])=>a.localeCompare(b));
  if(attrs.some(([,a])=>a.isInterleavedBufferAttribute||a.isGLBufferAttribute||!a.array))return;
  if(['position','normal','tangent'].some(n=>g.attributes[n]&&!(g.attributes[n].array instanceof Float32Array)))return;
  const matrix=new THREE.Matrix4().multiplyMatrices(inverse,o.matrixWorld);
  if(matrix.determinant()<=0)return;
  const key=[m.uuid,!!g.index,o.castShadow,o.receiveShadow,o.renderOrder,o.layers.mask,
   ...attrs.map(([n,a])=>[n,a.itemSize,a.normalized,a.array.constructor.name,a.gpuType].join(':'))].join('|');
  let group=groups.get(key);
  if(!group)groups.set(key,group={material:m,items:[]});
  group.items.push({o,matrix});
 });
 model.staticBatches??=[];
 let removed=0;
 for(const {material,items} of groups.values()){
  let batch=[],vertices=0;
  const flush=async()=>{
   if(batch.length<2){batch=[];vertices=0;return;}
   await pause();
   if(!alive()){batch=[];vertices=0;return;}
   const geos=batch.map(({o,matrix})=>o.geometry.clone().applyMatrix4(matrix));
   let merged;
   try{merged=mergeGeometries(geos,false);}finally{for(const g of geos)g.dispose();}
   if(merged){
    const first=batch[0].o,mesh=new THREE.Mesh(merged,material);
    mesh.name='Exact rigid vehicle batch';mesh.castShadow=first.castShadow;mesh.receiveShadow=first.receiveShadow;
    mesh.renderOrder=first.renderOrder;mesh.layers.mask=first.layers.mask;mesh.userData.vehicleOwnedGeometry=true;
    merged.computeBoundingBox();merged.computeBoundingSphere();
    const originals=batch.map(({o})=>o);
    root.add(mesh);for(const original of originals)original.visible=false;
    model.staticBatches.push({mesh,originals});removed+=originals.length-1;
   }
   batch=[];vertices=0;
  };
  for(const item of items){
   if(!alive())return removed;
   const count=item.o.geometry.attributes.position.count;
   if(count>40000)continue;
   if(vertices+count>40000||batch.length>=24)await flush();
   batch.push(item);vertices+=count;
  }
  await flush();
 }
 return removed;
}
function releaseModel(model){
 if(!model)return;
 if(model.titan){model.titan.dispose();model.root.removeFromParent();return;}
 if(model.publicShuttle)model.released=true;
 restoreVehicleBatches(model);disposeCockpit(model.cockpit);model.root.removeFromParent();
 model.backhoe?.dispose();
 for(const w of model.wheels||[])disposeWheelBurstVisual(w);
 model.root.userData.ownedPaint?.dispose();for(const m of model.root.userData.ownedMaterials||[])m.dispose();
 for(const texture of model.root.userData.ownedTextures||[])texture.dispose();
 model.root.traverse(o=>{if(o.userData.vehicleOwnedGeometry){o.geometry?.dispose();o.skeleton?.dispose();}});
 releaseVehicleSource(model.sourceResources);model.sourceResources=null;
}
function lamps(parent){
 const root=new THREE.Group();root.name='Local light lenses';parent.add(root);
 const head=new THREE.MeshStandardMaterial({color:0xfff0ce,emissive:0xffedbd,emissiveIntensity:.05,roughness:.34});
 const rear=new THREE.MeshStandardMaterial({color:0xa72721,emissive:0xff2414,emissiveIntensity:.10,roughness:.5});
 const blink=[-1,1].map(()=>new THREE.MeshStandardMaterial({color:0xc27c21,emissive:0xff9911,emissiveIntensity:.05,roughness:.45}));
 for(const [i,x] of [-.68,.68].entries()){
  const a=solid(root,head,[x,.675,-2.365],[.31,.085,.060]),b=solid(root,rear,[x,.67,2.365],[.29,.083,.060]);
  a.rotation.y=-Math.sign(x)*.32;b.rotation.y=Math.sign(x)*.32;
  for(const z of [-2.27,2.27])solid(root,blink[i],[x*1.21,.64,z],[.085,.043,.045]);
 }
 return {head,rear,blink,root};
}
function vehicleReach(c,p){
 if(!excavatorRow(c)&&!serviceRow(c)&&c.kind!=='tank'&&!c.fireEngine)return Math.hypot(c.position[0]-p.x,c.position[1]-p.y,c.position[2]-p.z);
 const dx=p.x-c.position[0],dy=p.y-c.position[1],dz=p.z-c.position[2],[w,,l]=vehicleSize(c);
 let x,y,z;
 // Match the server's vehicle_local() on ramps and uneven ground.
 if(c.bodyPhysics&&(Math.abs(c.pitch||0)>.001||Math.abs(c.roll||0)>.001)){
  [x,y,z]=collisionFrame(c).axes.map(axis=>axis[0]*dx+axis[1]*dy+axis[2]*dz);
 }else{
  const a=Math.cos(c.yaw),b=Math.sin(c.yaw);
  x=dx*a-dz*b;y=dy;z=dx*b+dz*a;
 }
 return Math.abs(y)>=2?Infinity:Math.hypot(Math.max(0,Math.abs(x)-w/2),Math.max(0,Math.abs(z)-l/2));
}
export function vehicleInReach(c,p){
 return Array.isArray(c?.position)&&vehicleReach(c,p)<=((excavatorRow(c)||serviceRow(c)||c.kind==='tank'||c.fireEngine)?1.5:3.6);
}
export function nearestVehicle(rows,p){
 // The server can hand over a stopped ambulance on either leg of a trip.
 // Older snapshots and the tow truck use the original idle-only rule.
 return (rows||[]).filter(c=>c.driverSlot==null&&!c.stationDuty&&!c.fireDuty&&!c.towed&&!c.serviceState&&!['sinking','submerged','flooded'].includes(c.condition)&&
  (!serviceRow(c)||c.hp>0&&(c.canEnter??(c.phase==='idle')))&&vehicleInReach(c,p))
  .sort((a,b)=>vehicleReach(a,p)-vehicleReach(b,p))[0]||null;
}
const bounded=(v,a,b)=>Math.max(a,Math.min(b,v));
const angleDelta=(a,b)=>Math.atan2(Math.sin(b-a),Math.cos(b-a));
// Render remote cars on a delayed, continuous server timeline. Never replay
// packet bursts as accelerations; never extrapolate through a solid obstacle.
// Match the authoritative wheel-plane sampling at the interpolated position.
// Positive pitch lifts the -Z nose; positive roll lifts the right side.
export function vehicleTerrainAttitude(terrain,x,z,yaw,row=null){
 const [w,,l]=vehicleSize(row),a=w*.82/WIDTH,b=Math.min(2.4,l*1.8/LENGTH);
 const c=Math.cos(yaw),s=Math.sin(yaw);
 const h=(dx,dz)=>terrainHeight(terrain,x+c*dx+s*dz,z-s*dx+c*dz);
 const fl=h(-a,-b),fr=h(a,-b),rl=h(-a,b),rr=h(a,b);
 return {pitch:Math.atan((fl+fr-rl-rr)/(4*b)),roll:Math.atan((fr+rr-fl-rl)/(4*a))};
}
// Seated camera uses the exact same YXZ rotation as the rendered chassis.
export function vehicleCameraPose(pose,lookYaw=0,lookPitch=0){
 const euler=new THREE.Euler(pose.pitch||0,pose.yaw||0,pose.roll||0,'YXZ');
 const eye=new THREE.Vector3(...(pose.eye||[-.43,1.23,0])).applyEuler(euler).add(new THREE.Vector3(pose.x,pose.y,pose.z));
 const target=new THREE.Vector3(0,pose.dashboardActive?-.99:-.22,-10).applyEuler(new THREE.Euler(-lookPitch,lookYaw,0,'YXZ')).applyEuler(euler).add(eye);
 return {eye:eye.toArray(),target:target.toArray()};
}
// GTA-style orbit, relative to the car but independent of steering.
export function vehicleOrbitPose(pose,yaw=pose.yaw||0,pitch=0){
 const tracked=pose.kind==='excavator',v=Math.min(1,(pose.orbitSpeed??Math.abs(pose.speed||0))/25);
 const back=tracked?(pose.length||9)+3.5:Math.max(6.6,(pose.length||4.5)*.8+2.8)+v*1.1;
 const up=tracked?(pose.height||5)+2.4:Math.max(2.8,(pose.height||1.7)+1.0)+v*.35;
 const height=tracked?(pose.height||5)*.40:Math.max(1.05,(pose.height||1.7)*.44);
 const elevation=Math.max(.08,Math.min(1.35,Math.atan2(up-height,back)+pitch));
 const radius=Math.hypot(back,up-height),horizontal=radius*Math.cos(elevation);
 const target=[pose.x,pose.y+height,pose.z];
 return {target,eye:[target[0]+Math.sin(yaw)*horizontal,target[1]+Math.sin(elevation)*radius,target[2]+Math.cos(yaw)*horizontal]};
}
export class VehicleMotion{
 constructor(){this.samples=[];this.offset=null;this.playhead=-Infinity;this.identity=null;this.cadence=100;this.jitter=0;this.lastReceived=null;this.lastFrame=null;this.arrivalHigh=100;this.delayMs=0;this.bufferMs=0;this.starvedMs=0;this.starveCount=0;this.starved=false;this.primed=false;}
 push(row,seconds,received){
  if(!Number.isFinite(seconds)||!Number.isFinite(received))return;
  const time=seconds*1000,last=this.samples.at(-1),identity=[row.spawnSeq??0,row.driverSlot??null,row.npc].join(':');
  if(last&&time<last.time)return;
  if(!last||time-last.time>1500||identity!==this.identity||Math.hypot(...row.position.map((v,i)=>v-last.position[i]))>12){
   this.samples=[];this.offset=received-time;this.playhead=-Infinity;this.cadence=100;this.jitter=0;this.lastFrame=null;this.arrivalHigh=100;this.lastReceived=null;this.starved=false;this.primed=false;
   this.orbitAt=null;this.wasPredicted=false;this.driverContact=null;this.lastApproach=null;this.braking=null;
  }else{
   // Duplicate simulation timestamps cannot teach us packet cadence.
   if(time>last.time){
    this.offset+=bounded((received-time-this.offset)*.12,-12,12);
    const gap=bounded(time-last.time,35,800),arrival=bounded(received-(this.lastReceived??received),0,1000);
    this.cadence+=.20*(gap-this.cadence);
    this.jitter+=.18*(Math.min(350,Math.abs(arrival-gap))-this.jitter);
    this.arrivalHigh=Math.max(arrival,gap,this.arrivalHigh*.965);
   }
  }
  if(!last||time>last.time||this.lastReceived===null)this.lastReceived=received;
  this.identity=identity;
  const sample={time,position:row.position.slice(),yaw:row.yaw,speed:row.speed||0,steer:row.steer||0,pitch:row.pitch||0,roll:row.roll||0,bodyPhysics:!!row.bodyPhysics,verticalSpeed:row.verticalSpeed||0,airborne:!!row.airborne,wheelTravel:Array.isArray(row.wheelTravel)?row.wheelTravel.slice():null,wheelContact:Array.isArray(row.wheelContact)?row.wheelContact.slice():null,wheelSkid:Array.isArray(row.wheelSkid)?row.wheelSkid.slice():null,skidRoad:row.skidRoad===true,wheelSurface:row.wheelSurface?.slice()||null,wheelSpin:row.wheelSpin?.slice()||null,wheelLock:row.wheelLock?.slice()||null,wheelRoll:row.wheelRoll?.slice()||null,slip:row.slip||0,steerAngle:Number.isFinite(row.steerAngle)?row.steerAngle:null,serviceState:row.serviceState,phase:row.phase,target:row.target};
  if(this.samples.at(-1)?.time===time)this.samples[this.samples.length-1]=sample;else this.samples.push(sample);
  while(this.samples.length>24||this.samples.length>2&&time-this.samples[0].time>2400)this.samples.shift();
 }
 orbitSpeed(speed,now){
  // Only the chase camera's extra distance eases out when speed drops
  // instantly on impact. The vehicle, cockpit and wall ray stay exact.
  const target=Math.min(25,Math.abs(speed||0));
  const elapsed=now-this.orbitAt;
  this.orbit=this.orbitAt==null||elapsed<0||elapsed>250?target:target+(this.orbit-target)*Math.exp(-elapsed/120);
  this.orbitAt=now;
  return this.orbit;
 }
 driverFrame(now,predicted,blocked){
  const latest=this.samples.at(-1);
  if(!latest)return predicted;
  // An external launch disables driver prediction. Its first authoritative
  // packet can replace the same tick that previously anchored a grounded
  // sweep. Never pin a rising car to that obsolete contact or brake pose.
  const flight=latest.airborne||latest.bodyPhysics&&latest.verticalSpeed>2;
  const launched=!predicted&&flight&&!!this.driverContact;
  if(launched){this.driverContact=null;this.braking=null;}
  // The sweep stops at the last verified pose. A moving car ahead can
  // trigger the guard repeatedly between snapshots. Start the confirmed
  // timeline here once, so it neither replays the approach nor steps at 10 Hz.
  const contact=predicted&&blocked;
  const entering=contact&&!this.driverContact;
  const handoff=launched||this.wasPredicted&&!predicted&&!this.driverContact;
  if(handoff&&flight)this.primed=true;
  this.wasPredicted=!!predicted;
  if(entering){
   this.driverContact={...latest,...predicted,time:latest.time};
   // A sweep may report contact while the display is one sample behind.
   // Decelerate over that final checked segment instead of jumping to the
   // stop and repeating it while waiting for the server impulse.
   const from=this.lastApproach,dt=now-this.approachAt;
   if(from&&dt>0&&dt<45&&Math.abs(from.speed)>8){
    const dx=predicted.position[0]-from.position[0],dz=predicted.position[2]-from.position[2];
    const distance=Math.hypot(dx,dz),speed=Math.abs(from.speed);
    const forward=-(Math.sin(from.yaw)*dx+Math.cos(from.yaw)*dz)*Math.sign(from.speed);
    if(distance<1.2&&forward>distance*.9&&distance>speed*dt/2000){
     // A short final step can finish several frames before the next
     // authoritative sample. Use the remaining packet interval, bounded
     // to 90 ms. Never extend the segment past the checked contact point.
     const stopMs=2000*distance/speed;
     const untilReply=this.lastReceived+this.cadence-this.approachAt;
     const duration=Math.max(Math.min(60,stopMs),Math.min(90,untilReply));
     this.braking={from,at:this.approachAt,duration,speed:from.speed*Math.min(1,stopMs/duration)};
    }
   }
  }
  if(contact)this.lastContactAt=now;
  const confirmed=this.frame(now,true,entering||handoff?latest.time:null,this.driverContact);
  if(!this.driverContact){
   this.lastApproach=predicted;this.approachAt=now;
   return predicted||confirmed;
  }
  if(this.braking){
   const {from,at,duration,speed}=this.braking,t=(now-at)/duration;
   if(t>=0&&t<1&&latest.time===this.driverContact.time){
    const f=t*(2-t);
    return {...confirmed,position:from.position.map((v,i)=>v+(confirmed.position[i]-v)*f),
     yaw:from.yaw+angleDelta(from.yaw,confirmed.yaw)*f,speed:speed*(1-t)};
   }
   this.braking=null;
  }
  // Wait one packet for sustained contact, then ease back to the checked
  // local trajectory. These samples never feed the simulation or controls.
  const clearFor=now-this.lastContactAt;
  const hold=bounded(this.cadence+this.jitter,80,200);
  if(clearFor<=hold)return confirmed;
  if(!predicted){
   // An impulse can omit the seed for several ticks. Dropping the anchor
   // mid-segment would bring back the position from before the collision.
   if(this.samples[0].time>this.driverContact.time)this.driverContact=null;
   return confirmed;
  }
  if(clearFor>=hold+200){
   this.driverContact=null;
   return predicted;
  }
  const t=(clearFor-hold)/200;
  return {...predicted,position:confirmed.position.map((v,i)=>v+(predicted.position[i]-v)*t),
   yaw:confirmed.yaw+angleDelta(confirmed.yaw,predicted.yaw)*t,
   speed:confirmed.speed+(predicted.speed-confirmed.speed)*t};
 }
 frame(now,own=false,sharedTime=null,anchor=null){
  if(!this.samples.length)return null;
  const last=this.samples.at(-1);
  // Use a continuous playback clock. Increasing the jitter buffer should
  // gently slow playback, NOT clamp the playhead to a newly earlier target.
  // Never extrapolate through the last confirmed authoritative collision.
  const delay=own?bounded(Math.max(this.cadence*1.35+15,this.arrivalHigh*1.15+this.jitter*1.5+25),90,480):360;
  this.delayMs=delay;
  const first=this.samples[0].time,desired=now-this.offset-delay,target=bounded(desired,first,last.time);
  if(Number.isFinite(sharedTime)){
   // One confirmed clock for the driver and nearby traffic. No extrapolation
   // through a wall or car; each actor remains bounded by its own samples.
   this.playhead=bounded(sharedTime,first,last.time);
  }else if(own&&Number.isFinite(this.playhead)&&this.lastFrame!==null){
   const elapsed=bounded(now-this.lastFrame,0,150);
   this.playhead=Math.max(first,this.playhead);
   if(!this.primed&&(desired>=first||this.playhead>first+.01))this.primed=true;
   const rate=bounded(1+(target-this.playhead-elapsed)*.0018,.62,1.24);
   const available=last.time-this.playhead;
   const safeRate=Math.min(rate,Math.max(.22,available/75));
   if(this.primed)this.playhead=Math.min(last.time,this.playhead+elapsed*safeRate);
   const starved=this.primed&&available<.5&&Math.abs(last.speed)>.15;
   if(starved){this.starvedMs+=elapsed;if(!this.starved)this.starveCount++;}
   this.starved=starved;
  }else this.playhead=Math.min(last.time,Math.max(this.playhead,target));
  this.bufferMs=Math.max(0,last.time-this.playhead);this.lastFrame=now;
  while(this.samples.length>2&&this.samples[1].time<=this.playhead)this.samples.shift();
  const firstSample=this.samples[0],nextSample=this.samples[1]||firstSample;
  const a=firstSample.time===anchor?.time?anchor:firstSample,b=nextSample.time===anchor?.time?anchor:nextSample;
  const t=b.time>a.time?bounded((this.playhead-a.time)/(b.time-a.time),0,1):0;
  const position=a.position.map((v,i)=>v+(b.position[i]-v)*t);
  if(a.airborne&&b.airborne&&b.time-a.time<=250){
   // Follow the measured arc between confirmed flight samples. Bound the
   // curvature by gravity and never extrapolate past a collision/landing.
   const span=(b.time-a.time)/1000;
   position[1]+=.5*span*t*(1-t)*bounded(a.verticalSpeed-b.verticalSpeed,0,9.81*span);
  }
  return {position,yaw:a.yaw+angleDelta(a.yaw,b.yaw)*t,
   speed:a.speed+(b.speed-a.speed)*t,steer:a.steer+(b.steer-a.steer)*t,pitch:a.pitch+(b.pitch-a.pitch)*t,roll:a.roll+(b.roll-a.roll)*t,
   bodyPhysics:(t>=1?b:a).bodyPhysics,verticalSpeed:a.verticalSpeed+(b.verticalSpeed-a.verticalSpeed)*t,airborne:(t>=1?b:a).airborne,
   wheelTravel:a.wheelTravel&&b.wheelTravel?a.wheelTravel.map((v,i)=>v+(b.wheelTravel[i]-v)*t):(t>=1?b:a).wheelTravel,
   wheelContact:(t>=1?b:a).wheelContact,wheelSkid:(t>=1?b:a).wheelSkid,skidRoad:(t>=1?b:a).skidRoad,
    wheelSurface:(t>=.5?b:a).wheelSurface,wheelSpin:(t>=1?b:a).wheelSpin,wheelLock:(t>=1?b:a).wheelLock,
    wheelRoll:a.wheelRoll&&b.wheelRoll?a.wheelRoll.map((v,i)=>v+(b.wheelRoll[i]-v)*t):(t>=1?b:a).wheelRoll,
   slip:a.slip+(b.slip-a.slip)*t,steerAngle:a.steerAngle!==null&&b.steerAngle!==null?a.steerAngle+(b.steerAngle-a.steerAngle)*t:(t>=1?b:a).steerAngle,
   serviceState:(t>=1?b:a).serviceState,phase:(t>=1?b:a).phase,target:(t>=1?b:a).target};
 }
}

// Regional crush in vehicle-local coordinates. The original geometry is
// retained per damaged car, not modified in the shared GLB/template cache.
export function vehicleDent(x,y,z,damage,hit=null){
 const front=bounded((-z-1.0)/1.4,0,1)**1.5*(damage[0]||0)/100;
 const rear=bounded((z-1.0)/1.4,0,1)**1.5*(damage[1]||0)/100;
 const left=bounded((-x-.40)/.575,0,1)**1.4*(damage[2]||0)/100;
 const right=bounded((x-.40)/.575,0,1)**1.4*(damage[3]||0)/100;
 const wave=.76+.24*Math.cos(x*8+y*5+z*3),crush=front+rear+left+right;
 let dx=(left-right)*.52*wave+.075*Math.sin(z*12)*crush;
 let dy=-crush*.23*wave+.11*Math.sin(z*8+x*5)*crush,dz=(front-rear)*1.02*wave;
 if(hit&&crush){
  // A narrow post crushes the struck corner and buckles the sheet nearby.
  // Leave the far headlight relatively straight even at equal regional HP.
  const cross=hit.side?z-hit.z:x-hit.x,along=hit.side?x-hit.x:z-hit.z;
  const r2=cross*cross*1.65+along*along*.78+(y-.68)**2;
  const weight=Math.max(0,1-r2*.68),inset=weight*weight*hit.strength;
  const fold=inset*(.14+.16*Math.sin(cross*12+y*9));
  if(hit.side&&x*hit.sign>0)dx=dx*(.55+inset)-hit.sign*.12*inset;
  if(!hit.side&&z*hit.sign>0)dz=dz*(.46+inset*.87)-hit.sign*.18*inset;
  dy+=fold;
 }
 return [x+dx,y+dy,z+dz];
}
export function applyVehicleDamage(model,row){
 if(model.exterior)model.exterior.visible=(row.hp??100)>30&&row.condition!=='exploded'&&!row.damage?.some(v=>v>=75);
 if(model.staticBatches?.length&&vehicleNeedsOriginal(row))restoreVehicleBatches(model);
 // The original test/build path stays synchronous. In a real browser, an
 // authoritative crash queues its detailed mesh deformation across frames,
 // so driving, shooting and camera motion never wait for 360k vertices.
 if(!model.titan&&!model.excavator&&(typeof window!=='undefined'||row.crash||model.damagePrepared))return applyVehicleDamageProgressive(model,row,vehicleDent,typeof window==='undefined'?Infinity:2.5);
 if(model.excavator||model.titan){
  // Preserve the rigid crawler and original arm geometry.
  const hp=Number.isFinite(row.hp)?bounded(row.hp,0,100):100,wet=['sinking','submerged','flooded'].includes(row.condition),shade=wet?1:row.condition==='exploded'?.25:.45+.55*hp/100;
  if(model.damageKey===shade)return;model.damageKey=shade;
  model.damageColors??=new Map([...(model.root.userData.ownedMaterials||[])].filter(m=>m.color).map(m=>[m,m.color.clone()]));
  for(const [m,c] of model.damageColors)m.color.copy(c).multiplyScalar(shade);
  return;
 }
 const zones=Array.isArray(row.damage)&&row.damage.length===4?row.damage.map(v=>Number.isFinite(v)?bounded(v,0,100):0):[0,0,0,0];
 const condition=row.condition||'normal',waterlogged=['sinking','submerged','flooded'].includes(condition),hp=waterlogged?100:Number.isFinite(row.hp)?bounded(row.hp,0,100):100,key=[hp,...zones,condition].join(':');
 if(model.damageKey===key)return;
 model.damageKey=key;
 if(!model.damageParts&&!zones.some(Boolean)&&hp===100&&(condition==='normal'||waterlogged))return;
 if(!model.damageParts){
  const root=model.root,owned=new Set(root.userData.ownedMaterials||[]),paint=root.userData.ownedPaint;
  const candidates=[],excluded=/wheel|tyre|tire|steer|seat|interior|glass|window|windshield|lamp|light|mirror|brake|disc|rim/i;
  root.updateWorldMatrix(true,true);
  const inverse=root.matrixWorld.clone().invert();
  const bodyBounds=new THREE.Box3();
  root.traverse(o=>{if(o.isMesh&&o.geometry){o.geometry.computeBoundingBox();bodyBounds.union(o.geometry.boundingBox.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inverse,o.matrixWorld)));}});
  const extent=bodyBounds.getSize(new THREE.Vector3()),center=bodyBounds.getCenter(new THREE.Vector3());
  model.crushFit={x:Math.max(.5,extent.x/WIDTH),z:Math.max(.5,extent.z/LENGTH),cx:center.x,cz:center.z};
  model.damageParts=[];model.damageMaterials=new Map();model.damageWindows=[];
  root.traverse(o=>{
   if(!o.isMesh||!o.geometry?.attributes.position)return;
   const mats=Array.isArray(o.material)?o.material:[o.material],label=mats.map(m=>m?.name||'').join(' ')+' '+o.name;
   const matrix=new THREE.Matrix4().multiplyMatrices(inverse,o.matrixWorld);
   o.geometry.computeBoundingBox();const b=o.geometry.boundingBox.clone().applyMatrix4(matrix),d=b.getSize(new THREE.Vector3()),p=b.getCenter(new THREE.Vector3());
   if(/glass|window|windshield/i.test(label)&&!(/lamp|light|mirror/i.test(label)))model.damageWindows.push({mesh:o,visible:o.visible,zone:Math.abs(p.z-center.z)>Math.abs(p.x-center.x)*2?(p.z<center.z?0:1):(p.x<center.x?2:3)});
   for(const m of mats)if((owned.has(m)||m===paint)&&m?.color&&!/glass|window|windshield/i.test(label))model.damageMaterials.set(m,{color:m.color.clone(),roughness:m.roughness});
   if(mats.every(m=>!m||m.transparent)||excluded.test(label))return;
   for(let node=o;node&&node!==root;node=node.parent)if(excluded.test(node.name))return;
   const named=mats.some(m=>m===paint||/paint|bodywork|car.?body|exterior.?body|body.?color/i.test(m?.name||''))||/body|bonnet|hood|bumper|fender|door|trunk|roof|chassis/i.test(o.name);
   const external=b.max.y>.24&&(d.z>extent.z*.26||d.x>extent.x*.45)&&
    (Math.abs(p.z-center.z)+d.z/2>extent.z*.28||Math.abs(p.x-center.x)+d.x/2>extent.x*.30);
   if(named||external)candidates.push({o,matrix,priority:named?2:1,span:d.x*d.z});
  });
  candidates.sort((a,b)=>b.priority-a.priority||b.span-a.span);
  let vertices=0;
  for(const {o,matrix} of candidates){
   const count=o.geometry.attributes.position.count;
   // Never skip the largest original body solely because it exceeds the
   // old 48k cap. Allocate writable float data only for damaged meshes.
   if(vertices>0&&vertices+count>360000)continue;vertices+=count;
   if(!o.userData.vehicleOwnedGeometry){o.geometry=o.geometry.clone();o.userData.vehicleOwnedGeometry=true;}
   const source=o.geometry.attributes.position,normal=o.geometry.attributes.normal,base=new Float32Array(count*3),normals=normal?new Float32Array(count*3):null;
   for(let i=0;i<count;i++){base[i*3]=source.getX(i);base[i*3+1]=source.getY(i);base[i*3+2]=source.getZ(i);if(normals){normals[i*3]=normal.getX(i);normals[i*3+1]=normal.getY(i);normals[i*3+2]=normal.getZ(i);}}
   o.geometry.setAttribute('position',new THREE.BufferAttribute(base.slice(),3).setUsage(THREE.DynamicDrawUsage));
   if(normals)o.geometry.setAttribute('normal',new THREE.BufferAttribute(normals.slice(),3).setUsage(THREE.DynamicDrawUsage));
   model.damageParts.push({o,base,normals,matrix,inverse:matrix.clone().invert()});
  }
 }
 const severity=1-hp/100,burned=condition==='exploded';
 for(const [m,base] of model.damageMaterials){
  m.color.copy(base.color);
  if(burned)m.color.multiplyScalar(.14).lerp(new THREE.Color(0x302b26),.65);
  else m.color.multiplyScalar(1-.16*severity);
  if(Number.isFinite(base.roughness))m.roughness=burned?1:Math.min(1,base.roughness+.60*severity);
 }
 for(const w of model.damageWindows)w.mesh.visible=w.visible&&!burned&&zones[w.zone]<78;
 const shapeKey=zones.join(':');if(model.shapeKey===shapeKey)return;model.shapeKey=shapeKey;
 const point=new THREE.Vector3(),damaged=zones.some(Boolean);
 for(const part of model.damageParts){
  const geo=part.o.geometry,pos=geo.attributes.position;
  for(let i=0;i<pos.count;i++){
   point.fromArray(part.base,i*3);
   if(damaged){point.applyMatrix4(part.matrix);const f=model.crushFit||{x:1,z:1,cx:0,cz:0},v=vehicleDent((point.x-f.cx)/f.x,point.y,(point.z-f.cz)/f.z,zones);point.set(v[0]*f.x+f.cx,v[1],v[2]*f.z+f.cz).applyMatrix4(part.inverse);}
   pos.setXYZ(i,point.x,point.y,point.z);
  }
  pos.needsUpdate=true;geo.computeBoundingBox();geo.computeBoundingSphere();
  if(damaged)geo.computeVertexNormals();
  else if(part.normals&&geo.attributes.normal){const n=geo.attributes.normal;for(let i=0;i<n.count;i++)n.setXYZ(i,part.normals[i*3],part.normals[i*3+1],part.normals[i*3+2]);n.needsUpdate=true;}
 }
}

// Two reusable point batches for all visible vehicle effects. No per-particle
// mesh, texture download, dynamic geometry creation or independent light.
const VEHICLE_PARTICLES=768;
const vehicleParticleVertex=`
 attribute float particleSize;
 attribute float particleOpacity;
 attribute float particleSeed;
 varying float vOpacity;
 varying float vSeed;
 varying vec3 vTint;
 uniform float viewportHeight;
 #include <fog_pars_vertex>
 void main(){
  vec4 mvPosition=modelViewMatrix*vec4(position,1.0);
  gl_Position=projectionMatrix*mvPosition;
  gl_PointSize=clamp(particleSize*projectionMatrix[1][1]*viewportHeight/(2.0*max(1.0,-mvPosition.z)),1.0,128.0);
  vOpacity=particleOpacity;vSeed=particleSeed;vTint=color;
  #include <fog_vertex>
 }`;
const vehicleParticleFragment=`
 varying float vOpacity;
 varying float vSeed;
 varying vec3 vTint;
 uniform float fiery;
 uniform float rise;
 uniform sampler2D turbulence;
 #include <fog_pars_fragment>
 void main(){
  vec2 p=gl_PointCoord*2.0-1.0;
  vec2 uv=gl_PointCoord*vec2(.78,.68)+vec2(vSeed*.107,vSeed*.017+rise);
  float wave=texture2D(turbulence,uv).r-.5;
  float outer=1.0-smoothstep(.70,1.0,dot(p,p));
  p.x+=fiery*wave*.52;
  p.x*=1.0+fiery*(.68-.45*p.y);
  float d=length(p);
  float edge=1.0-smoothstep(.12,1.06,d+.58*wave);
  float a=vOpacity*outer*edge*(.86-.48*wave);
  // Only wheel mist intersects the pavement along its lower edge.
  if(vSeed<0.0)a*=1.0-smoothstep(.32,.68,p.y);
  if(a<0.008)discard;
  vec3 tint=vTint*(1.0-.36*wave-.22*p.y);
  tint+=vec3(.86,.64,.31)*fiery*(1.0-smoothstep(.01,.58,d+wave*.3));
  gl_FragColor=vec4(tint,a);
  #include <fog_fragment>
 }`;
function vehicleParticleBatch(root,fiery,turbulence){
 const geometry=new THREE.BufferGeometry(),attrs={};
 for(const [name,size] of [['position',3],['color',3],['particleSize',1],['particleOpacity',1],['particleSeed',1]]){
  const attr=new THREE.BufferAttribute(new Float32Array(VEHICLE_PARTICLES*size),size).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute(name,attr);attrs[name]=attr;
 }
 geometry.setDrawRange(0,0);
 const material=new THREE.ShaderMaterial({
  uniforms:{...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),viewportHeight:{value:720},fiery:{value:fiery?1:0},turbulence:{value:turbulence},rise:{value:0}},
  vertexShader:vehicleParticleVertex,fragmentShader:vehicleParticleFragment,vertexColors:true,
  fog:true,transparent:true,depthWrite:false,blending:fiery?THREE.AdditiveBlending:THREE.NormalBlending,toneMapped:false
 });
 const points=new THREE.Points(geometry,material),size=new THREE.Vector2();
 points.frustumCulled=false;points.visible=false;points.renderOrder=fiery?4:3;
 points.onBeforeRender=renderer=>{renderer.getDrawingBufferSize(size);material.uniforms.viewportHeight.value=size.y;};
 root.add(points);return {geometry,material,points,attrs,count:0};
}
function fxParticle(b,x,y,z,size,alpha,r,g,blue,seed){
 const i=b.count;if(i>=VEHICLE_PARTICLES||alpha<=0)return;b.count++;
 b.attrs.position.setXYZ(i,x,y,z);b.attrs.color.setXYZ(i,r,g,blue);
 b.attrs.particleSize.setX(i,size);b.attrs.particleOpacity.setX(i,alpha);b.attrs.particleSeed.setX(i,seed);
}
const fxNoise=n=>{const x=Math.sin(n*127.1+311.7)*43758.5453;return x-Math.floor(x);};
export function vehicleVisualState(row,elapsed=0){
 const condition=row.condition||((row.hp??100)<=30?'heavy-smoke':(row.hp??100)<=55?'smoke':'normal');
 const age=Number.isFinite(row.explosionAge)?Math.max(0,row.explosionAge+elapsed):Infinity;
 return {smoke:condition==='smoke'?0.45:condition==='heavy-smoke'?0.85:condition==='burning'?1:condition==='exploded'&&age<20?Math.max(.15,1-age/20):0,
  fire:row.extinguished?0:condition==='burning'?1:condition==='exploded'&&age<12?Math.max(0,1-age/12):0,
  blast:condition==='exploded'&&age<1.6?age:-1};
}
export class VehicleFireEffects{
 constructor(scene,groundHeight){
  this.root=new THREE.Group();this.root.name='Traffic fire particle pools';scene.add(this.root);
  // A single 16 KiB noise tile for both passes. Advecting UVs provide fine
  // curling smoke and flame detail without per-pixel trigonometry.
  const noise=noiseField(128,[[6,.73],[12,.55],[26,.35],[58,.18]],9263);
  const texture=this.turbulence=new THREE.DataTexture(Uint8Array.from(noise,v=>bounded((v+.5)*255,0,255)),128,128,THREE.RedFormat);
  texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
  texture.minFilter=texture.magFilter=THREE.LinearFilter;texture.needsUpdate=true;
  this.smoke=vehicleParticleBatch(this.root,false,texture);this.fire=vehicleParticleBatch(this.root,true,texture);
  this.bursts=new VehicleBursts(this.root,groundHeight);
  this.debris=new VehicleDebris(this.root);
  // RoomRenderer.prepareWorld traverses visible objects only. Include the
  // empty draw ranges in its loading pass so the first impact does not
  // compile the glass, smoke and fire shaders or upload their buffers.
  if(typeof window!=='undefined'){
   this.warming=true;
   this.smoke.points.visible=this.fire.points.visible=this.debris.mesh.visible=true;
   this.smoke.points.onAfterRender=()=>{this.warming=false;};
  }
  this.light=new THREE.PointLight(0xff782e,0,18,2);this.root.add(this.light);
  this.light.castShadow=false;this.light.visible=true;
 }
 step(cars,player,time,now,performance,aircraft=null){
  this.smoke.count=this.fire.count=0;this.light.intensity=0;
  this.bursts.reset();
  let nearest=Infinity;
  const low=performance?.reflections===false;
  this.smoke.material.uniforms.rise.value=time*.15%1;
  this.fire.material.uniforms.rise.value=time*.68%1;
  // Share the two existing draw buffers and light with aircraft. A normal
  // or unpowered aircraft has no particles, and no separate debris physics.
  for(const group of [cars,aircraft])for(const a of group?.values()||[]){
   if(!a.row.crash&&a.row.condition==='normal'&&!a.model?.pendingPanels)continue;
   const p=a.root.position;
   // The pressure wave stays at ignition, even when the wreck is thrown.
   // Aircraft provide an exact host origin. Cars have a monotonic event id.
   if(a.row.condition==='exploded'&&!a.row.explosionPosition&&a.row.explosionAge<1.6&&
       (!a.blastAnchor||a.blastAnchor.seq!==a.row.explosionSeq)){
    a.blastAnchor={seq:a.row.explosionSeq,point:p.toArray()};
   }
   const blastOrigin=a.row.explosionPosition||(a.row.condition==='exploded'&&a.row.explosionAge<1.6?a.blastAnchor?.point:null);
   const dist=Math.min(Math.hypot(p.x-player.x,p.z-player.z),blastOrigin?Math.hypot(blastOrigin[0]-player.x,blastOrigin[2]-player.z):Infinity);
   if(a.model)this.debris.observe(a,dist,now,low);
   if(!a.root.visible||dist>100)continue;
   const fx=vehicleVisualState(a.row,Math.max(0,(now-(a.receivedAt??now))/1000));
   const leak=a.row.crash,wet=a.row.condition==='sinking'||a.row.condition==='submerged'||a.row.condition==='flooded';
   const steam=!fx.fire&&!wet&&a.row.condition!=='exploded'?leak?.coolant||0:0;
   if(!fx.smoke&&!fx.fire&&fx.blast<0&&!steam)continue;
   const scale=(low?.64:1)*(dist<35?1:dist<60?.52:.28),seed=(a.fxSeed||1)*37.9;
   const back=a.row.assetModel==='mid-engine-supercar'?1.25:-1.45;
   const sin=Math.sin(a.root.rotation.y),cos=Math.cos(a.root.rotation.y);
   const sx=p.x+sin*back,sz=p.z+cos*back,sy=p.y+.94;
   // Deterministic looping billboards: particles do not accumulate on stalls.
   for(let i=0,n=Math.ceil(10*scale*steam);i<n;i++){
    const v=(time*.89+i/n)%1,k=seed+i*7;
    const dx=(leak.x||0)*.4+(fxNoise(k+1)-.5)*(.48+v);
    const dz=-1.85+v*Math.min(2.4,Math.max(-1.2,(a.row.speed||0)*.14));
    fxParticle(this.smoke,p.x+dx*cos+dz*sin,sy+v*1.9,p.z-dx*sin+dz*cos,.46+v*1.2,
     steam*.52*Math.sin(Math.PI*v),.82,.88,.92,k);
   }
   // A punctured radiator throws a brief fan of drops, then just steam.
   // Use the smoke buffer and a ballistic arc. Never replay a spray on
   // joining an old accident or when hitting a different panel later.
   const sinceImpact=(now-a.lastImpactAt)*.001;
   if(steam&&leak.z<-.68&&dist<24&&sinceImpact>=0&&sinceImpact<1.6){
    const pressure=steam*(1-sinceImpact/1.6);
    for(let i=0,n=Math.ceil(30*scale*pressure);i<n;i++){
     const k=seed+11*i,t=(sinceImpact+fxNoise(k)*.47)%.47;
     const height=.53+(.68+fxNoise(k+3)*1.12)*t-4.905*t*t;
     if(height<.02)continue;
     const dx=leak.x*.56+(fxNoise(k+1)-.5)*t*2.7;
     const dz=-2.18-t*(.9+fxNoise(k+2)*2.1)*(.5+pressure);
     fxParticle(this.smoke,p.x+dx*cos+dz*sin,p.y+height,p.z-dx*sin+dz*cos,
      .038+fxNoise(k+4)*.045,pressure*.95,.67,.87,.94,k);
    }
   }
   const spread=fx.fire*(a.row.condition==='burning'?bounded(1-(a.row.fireRemaining??0)/6,.12,1):1);
   const plumeX=sx-sin*back*spread,plumeZ=sz-cos*back*spread;
   for(let i=0,n=Math.ceil((fx.fire?26:15)*scale*fx.smoke);i<n;i++){
    const v=(time*.37+i/n+fxNoise(seed+i)*.15)%1,k=seed+i*3;
    const radius=.20+v*.83,ang=fxNoise(k+2)*Math.PI*2;
    const gray=(fx.fire?.069:.28)+.12*v;
    fxParticle(this.smoke,plumeX+Math.cos(ang)*radius+v*v*1.6,sy+v*(4.4+4.4*spread),
     plumeZ+Math.sin(ang)*radius,.71+v*(2.2+1.6*spread),fx.smoke*.72*Math.sin(Math.PI*v),gray,gray*.96,gray*.93,k);
   }
   for(let i=0,n=Math.ceil(24*scale*fx.fire);i<n;i++){
    const v=(time*1.28+i/n+fxNoise(seed+i+77)*.12)%1,k=seed+i*5+70;
    const dx=(fxNoise(k)-.5)*1.7,travel=fxNoise(k+1)*1.88*spread;
    const x=sx+cos*dx-sin*back*travel,z=sz-sin*dx-cos*back*travel;
    fxParticle(this.fire,x+v*.24,sy-.32+v*(1.42+1.7*spread),z,
     (.78+spread*.65)*(1.13-v*.32),fx.fire*(1-v)*.96,1,.46-v*.35,.035,k);
   }
   if(!low&&spread>.45&&dist<35){
    for(let i=0;i<8;i++){
     const v=(time*.46+i/8)%1,k=seed+i*9;
     fxParticle(this.fire,plumeX+fxNoise(k)*1.6-.75+v*v,sy+.6+v*4.8,plumeZ+fxNoise(k+1)*2-1,
      .026+.066*fxNoise(k+2),(1-v)*.92,1,.44,.03,k);
    }
   }
   if(fx.blast>=0&&(dist>(low?22:54)||!this.bursts.add(blastOrigin,fx.blast,seed))){
    const [bx,by,bz]=blastOrigin;
    const t=fx.blast,v=t/1.6;
    for(let i=0;i<(low?14:24);i++){
     const k=seed+i*9,angle=fxNoise(k)*Math.PI*2,speed=1.5+fxNoise(k+1)*3.5;
     fxParticle(this.fire,bx+Math.cos(angle)*speed*t,by+.9+(2+fxNoise(k+2)*3)*t-1.45*t*t,bz+Math.sin(angle)*speed*t,.35+(1-v)*1.2,(1-v)**2,1,.43+.45*fxNoise(k+2),.12,k);
    }
    if(t<.35)fxParticle(this.fire,bx,by+1.1,bz,2+t*9,1-t/.35,1,.85,.38,seed);
   }
   if((fx.fire||fx.blast>=0)&&dist<nearest&&dist<32){
    nearest=dist;
    if(fx.blast>=0&&blastOrigin)this.light.position.set(blastOrigin[0],blastOrigin[1]+1.5,blastOrigin[2]);
    else this.light.position.set(sx,sy+.6,sz);
    this.light.intensity=fx.fire*(22+7*Math.sin(time*17+seed))+
     (fx.blast>=0?230*Math.exp(-fx.blast*10.4):0);
   }
  }
  this.bursts.finish();this.debris.step(now,player);
  if(this.warming)this.debris.mesh.visible=true;
  for(const b of [this.smoke,this.fire]){
   b.geometry.setDrawRange(0,b.count);b.points.visible=b.count>0||!!this.warming;
   if(b.count)for(const attr of Object.values(b.attrs)){
    // Only the occupied prefix changed. Replace pending writes if the
    // renderer skipped a frame while a model was being loaded.
    attr.clearUpdateRanges();attr.addUpdateRange(0,b.count*attr.itemSize);attr.needsUpdate=true;
   }
  }
 }
 dispose(){
  for(const b of [this.smoke,this.fire]){b.geometry.dispose();b.material.dispose();}
  this.bursts.dispose();this.turbulence.dispose();this.debris.dispose();this.light.dispose?.();this.root.removeFromParent();
 }
}

// Inspect a parked original on foot without loading LOD0 for every car
// passing the player. A wider exit radius avoids swapping on a door step.
export function residentVehicleLod(actor,distance,own,inspect=false){
 if(actor.row?.kind==='tank')return own||distance<28?0:1;
 if(excavatorRow(actor.row))return 1;
 if(own)return 0;
 if(actor.requestedLod===0&&actor.pending)return 0;
 if(inspect&&isPremium(actor.row?.assetModel)&&Math.abs(actor.row.speed||0)<2.5&&
    distance<(actor.requestedLod===0?10:6.5))return 0;
 return distance<=105?1:2;
}
// Position/yaw interpolation remains display-rate. Only expensive visual
// presentation for remote traffic is rate limited.
export function vehicleVisualInterval(distance,own=false,profile=null,scoped=false){
 if(own)return 0;
 if(scoped&&distance<140)return 1000/30;
 const near=Math.max(8,Number(profile?.carHigh)||20),mid=Math.max(near+8,Number(profile?.carMid)||48);
 if(distance<=near)return 1000/30;
 if(distance<=mid)return 50;
 return 100;
}
export function importedVehicleSatisfied(actor,lod){
 if(actor.row?.kind==='tank')return !!actor.model.titan&&actor.lod<=Math.min(lod,1);
 if(actor.row.publicBus)return !!actor.model?.publicShuttle;
 if(actor.row.fireEngine)return !!actor.model?.fireEngine;
 if(actor.row.kind==='road-truck')return !!actor.model?.repairTruck;
 if(excavatorRow(actor.row))return !!actor.model?.excavator;
 const premium=isPremium(actor.row.assetModel);
 if(!actor.model?.nativeLights)return false;
 if(premium&&!actor.model.premium)return false;
 if(lod===2)return actor.lod<=2;
 if(lod===0)return actor.lod===0;
 return actor.lod<=1||!premium;
}

function serviceSign(root,owned,label,p,width,height,yaw=0){
 if(typeof document==='undefined')return null;
 const canvas=document.createElement('canvas');canvas.height=96;canvas.width=Math.min(1536,Math.max(192,Math.round(96*width/height)));
 const ctx=canvas.getContext('2d');if(!ctx)return null;
 ctx.fillStyle='#233947';ctx.fillRect(0,0,canvas.width,canvas.height);
 ctx.strokeStyle='#c2d2da';ctx.lineWidth=3;ctx.strokeRect(4,4,canvas.width-8,canvas.height-8);
 ctx.fillStyle='#f4f4ef';ctx.font='600 55px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(label,canvas.width/2,49,canvas.width-28);
 const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;
 const material=new THREE.MeshStandardMaterial({map,emissiveMap:map,emissive:0xffffff,emissiveIntensity:.13,roughness:.72,side:THREE.FrontSide});
 const geometry=new THREE.PlaneGeometry(width,height),mesh=new THREE.Mesh(geometry,material);
 mesh.name='Mounted sign: '+label;mesh.position.set(...p);mesh.rotation.y=yaw;root.add(mesh);owned.push(map,material,geometry);
 return mesh;
}
// Find a genuinely supported facade plane on the fitted asset. Never leave a
// billboard suspended at the former procedural model's dimensions.
export function serviceSignAnchor(model,station,center,yaw,width,height){
 const normal=new THREE.Vector3(Math.sin(yaw),0,Math.cos(yaw));
 const along=new THREE.Vector3(Math.cos(yaw),0,-Math.sin(yaw));
 station.updateWorldMatrix(true,true);
 const box=new THREE.Box3().setFromObject(model),ray=new THREE.Raycaster(),meshes=[];
 model.traverseVisible(o=>{if(o.isMesh)meshes.push(o);});
 const wanted=station.localToWorld(new THREE.Vector3(...center));
 const depth=box.getSize(new THREE.Vector3()).length()+1;
 for(const dy of [0,.16,-.16,.32,-.32,.48,-.48]){
  const hits=[];
  for(const [x,y] of [[0,0],[-.43,-.35],[-.43,.35],[.43,-.35],[.43,.35]]){
   const target=wanted.clone().addScaledVector(along,x*width);target.y+=dy+y*height;
   const start=target.clone().addScaledVector(normal,depth);
   ray.set(start,normal.clone().negate());ray.near=0;ray.far=depth*2;
   const hit=ray.intersectObjects(meshes,false).find(h=>{
    if(!h.face)return false;
    const material=Array.isArray(h.object.material)?h.object.material[h.face.materialIndex]:h.object.material;
    if(material?.transparent)return false;
    const n=h.face.normal.clone().applyMatrix3(new THREE.Matrix3().getNormalMatrix(h.object.matrixWorld)).normalize();
    return n.dot(normal)>.70;
   });
   if(!hit)break;hits.push(hit.point);
  }
  if(hits.length!==5)continue;
  const distances=hits.map(v=>v.dot(normal)),outer=Math.max(...distances);
  if(outer-Math.min(...distances)>.075||Math.abs(outer-wanted.dot(normal))>1.0)continue;
  const point=hits[0].clone().addScaledVector(normal,outer-distances[0]+.018);
  return station.worldToLocal(point).toArray();
 }
 return null;
}
export function towedVehiclePose(truck,id,state){
 if(truck?.phase!=='haul'||truck.target!==id||state!=='towing')return null;
 const angle=truck.yaw,pitch=truck.pitch||0,roll=truck.roll||0;
 const position=new THREE.Vector3(0,.86,1.12).applyEuler(new THREE.Euler(pitch,angle,roll,'YXZ')).add(new THREE.Vector3(...truck.position)).toArray();
 return {position,yaw:angle,...(truck.bodyPhysics?{pitch,roll}:{})};
}
// Service GLBs are local, build-validated assets. The game retains the
// authoritative building parts and vehicle envelope, including when a model
// source is unavailable. Keep per-service resources independent.
let serviceManifest,serviceManifestAt=-Infinity;
async function serviceFiles(){
 if(!serviceManifest||performance.now()-serviceManifestAt>=30000){
  serviceManifestAt=performance.now();
  serviceManifest=startupFetch('/assets/polyhaven/service-models/manifest.json',r=>r.json(),{timeoutMs:8000,maxBytes:2*1024*1024}).then(m=>{
   if(m?.format!=='service-models-v1'||!Array.isArray(m.files))throw Error('Ungueltiges Modellmanifest');
   const files=new Map(m.files.filter(f=>/^(fuel|workshop|hospital|ambulance|tow-truck)-png\.glb$/.test(f.file||'')).map(f=>[f.file,f]));
   const errors=new Map((m.errors||[]).map(e=>[e.model,e.stage+': '+e.error]));
   console.info('Second Live service GLBs:',files.size,'/ 5',m.errors||[]);
   return {files,errors,compressed_files:m.compressed_files,medical:m.medical};
  });
  // Handle errors at each model loader, without hiding HTTP errors.
  serviceManifest.catch(()=>{});
 }
 return serviceManifest;
}
function disposeServiceModel(root){
 const resources=new Set();
 root.traverse(o=>{for(const m of o.userData.replacedBeaconMaterials||[])resources.add(m);if(o.geometry)resources.add(o.geometry);if(o.userData.serviceOriginalGeometry)resources.add(o.userData.serviceOriginalGeometry);for(const m of o.material?(Array.isArray(o.material)?o.material:[o.material]):[]){resources.add(m);for(const t of Object.values(m))if(t?.isTexture)resources.add(t);}});
 root.removeFromParent();for(const r of resources)r.dispose?.();
}
export function fitServiceModel(raw,key,size,center,bottom=0,nativeScale=null){
 const aligned=new THREE.Group();aligned.add(raw);
 if(key==='ambulance'){
  const wheel=n=>raw.getObjectByName(n)?.getWorldPosition(new THREE.Vector3());
  raw.updateMatrixWorld(true);
  const a=wheel('wheel_FL'),b=wheel('wheel_FR'),c=wheel('wheel_RL'),d=wheel('wheel_RR');
  if(a&&b&&c&&d){const front=a.add(b).sub(c).sub(d);raw.rotation.y+=Math.PI-Math.atan2(front.x,front.z);}
  else raw.rotation.y=Math.PI;
 }else if(key==='tow-truck')raw.rotation.y=Math.PI;
 else if(key==='hospital'){
  raw.updateWorldMatrix(true,true);
  const box=new THREE.Box3().setFromObject(raw),c=box.getCenter(new THREE.Vector3()),q=new THREE.Vector3();let count=0;
  raw.traverse(o=>{
   if(!/^(?:main[_ -]?entrance|entrance[_ -]?door|front[_ -]?door|door[_ -]?(?:l|r|left|right))$/i.test(o.name||''))return;
   const b=new THREE.Box3().setFromObject(o);if(b.isEmpty())return;
   const v=b.getCenter(new THREE.Vector3());if(v.y>box.min.y+(box.max.y-box.min.y)*.35)return;
   q.add(v);count++;
   // Preserve the actual hospital entrance, including its original glass.
  });
  if(count){q.multiplyScalar(1/count).sub(c);if(Math.hypot(q.x,q.z)>.1)raw.rotation.y-=Math.atan2(q.x,q.z);}
 }else if(key==='workshop'){
  raw.updateMatrixWorld(true);
  const box=new THREE.Box3().setFromObject(raw),mid=box.getCenter(new THREE.Vector3());
  const doors=['roller_door_L','roller_door_R'].map(n=>raw.getObjectByName(n)).filter(Boolean);
  if(doors.length){
   const q=new THREE.Vector3();for(const door of doors)q.add(new THREE.Box3().setFromObject(door).getCenter(new THREE.Vector3()));q.multiplyScalar(1/doors.length).sub(mid);
   if(Math.hypot(q.x,q.z)>.1)raw.rotation.y+=-Math.PI/2-Math.atan2(q.x,q.z);
   // Door meshes are preserved; only validated leaves are moved later.
  }else raw.rotation.y=-Math.PI/2;
 }
 aligned.updateMatrixWorld(true);
 if(key==='hospital'||key==='workshop'){
  const floor=bottom>0?bottom:key==='hospital'?.12:.085;
  return Number.isFinite(nativeScale)?fitOriginalBuilding(aligned,nativeScale,center,floor):fitBuildingShell(aligned,size,center,floor);
 }
 if(key==='fuel'&&Number.isFinite(nativeScale))return fitOriginalBuilding(aligned,nativeScale,center,bottom);
 const b=new THREE.Box3().setFromObject(aligned),s=b.getSize(new THREE.Vector3()),c=b.getCenter(new THREE.Vector3());
 if(![s.x,s.y,s.z].every(v=>Number.isFinite(v)&&v>.05))throw Error('Invalid service model bounds');
 aligned.position.set(-c.x,-b.min.y,-c.z);
 const root=new THREE.Group();root.add(aligned);root.scale.set(size[0]/s.x,size[1]/s.y,size[2]/s.z);
 root.position.set(center[0],bottom,center[2]);root.updateMatrixWorld(true);
 return root;
}
// These parts share a primitive with the pedals and unlit trim respectively.
// The build accepts one exact export. Preserve its UVs and normal vectors
// while giving the wheel and rear lenses independent pivots and materials.
function prepareSilverado(scene){
 scene.updateMatrixWorld(true);
 const blue=scene.getObjectByName('Object_96').material;
 function split(name,choose){
  const node=scene.getObjectByName(name),g=node.geometry,indices=g.index.array;
  const keep=[],parts=new Map();
  for(let i=0;i<indices.length;i+=3){
   const label=choose(i/3);
   if(label&&!parts.has(label))parts.set(label,[]);
   (label?parts.get(label):keep).push(indices[i],indices[i+1],indices[i+2]);
  }
  g.setIndex(keep);
  for(const [label,selected] of parts){
   const piece=g.clone();piece.setIndex(selected);
   const local=piece.toNonIndexed().applyMatrix4(node.matrixWorld);piece.dispose();
   const pivot=new THREE.Vector3();local.computeBoundingBox();local.boundingBox.getCenter(pivot);
   local.translate(-pivot.x,-pivot.y,-pivot.z);
   const mesh=new THREE.Mesh(local,label==='steering_wheel'?node.material:blue);
   mesh.name=label;mesh.position.copy(pivot);scene.add(mesh);
  }
 }
 split('Object_71',i=>(i>=90&&i<330||i>=660&&i<768)&&'steering_wheel');
 split('Object_87',i=>{
  if(i<34||i>=64&&i<70)return 'Rear beacon';
  if(i>=70&&i<106||i>=58&&i<60)return 'Front beacon';
 });
 split('Object_122',i=>i>=2&&'Side beacon');
}

async function loadServiceModel(key,size,center,bottom,onError,nativeScale=null,nativeHash=null,nativeShell=null){
 if(typeof window==='undefined')return null;
 const name=key+'-png.glb';
 let raw=null;
 try{
  const manifest=await serviceFiles(),entry=manifest.files.get(name);
  if(key==='ambulance'&&manifest.medical?.silverado?.file==='silverado.glb'){
   let local;
   try{
    // This local model is already fitted with pivots in vehicle metres.
    const {scene}=await loadVerifiedModel('/assets/polyhaven/service-models/',manifest.medical.silverado);
    local=scene;
    prepareSilverado(scene);
    scene.userData.serviceProvider='ActsOfDoge';
    scene.userData.silverado=true;
    scene.traverse(o=>{if(o.isMesh){
     o.receiveShadow=true;
     if(o.material.transparent){o.material.depthWrite=false;o.material.forceSinglePass=true;}
    }});
    return scene;
   }catch(error){
    if(local)disposeServiceModel(local);
    console.warn('Silverado unavailable, using standard ambulance',error.message);
   }
  }
  if(!entry)throw Error(manifest.errors.get(key)||'Modell fehlt im Build');
  if(nativeHash&&entry.sha256!==nativeHash)throw Error('Originalmodell passt nicht zum physischen Profil');
  const gltf=await loadVerifiedModel('/assets/polyhaven/service-models/',entry,manifest.compressed_files);
  raw=gltf.scene;const root=fitServiceModel(raw,key,size,center,bottom,nativeScale);
  if(key==='hospital'&&nativeShell)prepareHospitalShell(root,nativeShell);
  if(key==='tow-truck')alignFlatbed(root);
  root.traverse(o=>{if(o.isMesh){o.castShadow=false;o.receiveShadow=true;}});
  root.userData.animations=gltf.animations;
  root.userData.serviceProvider=entry.provider||entry.author||'model';
  root.userData.preferredError=entry.degraded?String(entry.preferredError||'Bevorzugtes Modell fehlt'):'';
  return root;
 }catch(e){if(raw)disposeServiceModel(raw);const reason=String(e.message||e).slice(0,160);onError?.(reason);console.warn('Optional service model',key,reason);return null;}
}
// Keep only the usable lobby floor, beds, cabinets and parking markings.
// Every exterior hospital component is supplied by the single fitted GLB.
export function hospitalShellPart(id){
 return typeof id==='string'&&id.startsWith('hospital:')&&!/^hospital:(?:forecourt|floor|bed-[0-9]+|cabinet-[0-9]+|parking-line-[0-9]+)$/.test(id);
}
export function serviceBuildingSpec(station,name){
 const legacy={hospital:{size:[16,11.5,9],center:[0,0,-5],floor:.12},fuel:{size:[20,4.58,12],center:[0,0,-5],floor:0},workshop:{size:[9.6,4.0,8.9],center:[7.5,0,6],floor:.085,openingHeight:3.25}};
 return station.modelFit?.[name]||legacy[name];
}
export function serviceClearances(name,station,modelBox=null){
 const [x,y,z]=station.origin;
 const zone=(id,min,max)=>({id,min:[x+min[0],y+min[1],z+min[2]],max:[x+max[0],y+max[1],z+max[2]],wear:1});
 if(name==='hospital')return [
  zone('hospital:entry-opening',[-1.525,.115,-1.7],[1.525,2.9,Math.max(.8,modelBox?modelBox.max.z-z+.02:.8)]),
  zone('hospital:lobby-interior',[-7.68,.11,-9.10],[7.68,3.95,-.87])
 ];
 if(name==='workshop'){
  const spec=serviceBuildingSpec(station,name),[cx,,cz]=spec.center,[w,,d]=spec.size;
  const front=cx-w/2,back=cx+w/2;
  const localPart=id=>station.parts?.find(p=>p.id===id);
  const rear=localPart('fuel:shop-back'),left=localPart('fuel:shop-side-0'),right=localPart('fuel:shop-side-1');
  const end=rear?rear.bounds[0][0]-x:back-.75;
  const low=left?left.bounds[0][2]+left.bounds[1][2]-z:cz-d/2+.51;
  const high=right?right.bounds[0][2]-z:cz+d/2-.51;
  return [
   zone('workshop:open-bay',[Math.min(front-.40,modelBox?modelBox.min.x-x-.02:front-.40),spec.floor-.006,low],[front+1.35,spec.openingHeight-.008,high]),
   zone('workshop:clear-repair-space',[front+.15,spec.floor-.006,low],[end-.005,spec.openingHeight-.008,high])
  ];
 }
 return [];
}
// Imported building architecture is the GLB alone. Procedural collision
// parts are never rendered over it; roads and external parking markings
// remain independent world infrastructure.
const servicePaving=part=>/(?:^fuel:forecourt$|^hospital:forecourt$|bay-line-|parking-line-)/.test(part.id||'');
export function servicePartReplaced(name,part,model){
 if(!model||part.asset)return false;
 return !servicePaving(part);
}
// Fit emergency lighting in the unparented, metre-scale vehicle frame.
// A visible native light always wins over a generated lightbar.
export function serviceRoofAnchor(model,medical){
 model.updateWorldMatrix(true,true);
 const b=visibleModelBounds(model),s=b.getSize(new THREE.Vector3()),c=b.getCenter(new THREE.Vector3()),meshes=[];
 model.traverseVisible(o=>{if(o.isMesh&&o.geometry)meshes.push(o);});
 const ray=new THREE.Raycaster(),normalMatrix=new THREE.Matrix3(),rows=[];
 for(let fraction=.17;fraction<=.48;fraction+=.025){
  const z=b.min.z+s.z*fraction;
  const hits=[];
  for(const x of [c.x-s.x*.23,c.x,c.x+s.x*.23]){
   ray.set(new THREE.Vector3(x,b.max.y+.3,z),new THREE.Vector3(0,-1,0));ray.near=0;ray.far=s.y*.55+.3;
   const hit=ray.intersectObjects(meshes,false).find(h=>{
    if(!h.face)return false;
    const n=h.face.normal.clone().applyMatrix3(normalMatrix.getNormalMatrix(h.object.matrixWorld)).normalize();
    return n.y>.86;
   });
   if(hit)hits.push(hit.point.y);
  }
  if(hits.length!==3||Math.max(...hits)-Math.min(...hits)>.09)continue;
  const y=Math.max(...hits);
  if(y<b.min.y+s.y*.57)continue;
  // Prefer a broad, flat roof above the driver's cabin, not the rear bed
  // or the top of the ambulance's tall equipment box.
  rows.push({position:[c.x,y,z],width:Math.min(1.3,s.x*.54),score:Math.abs(fraction-(medical?.28:.30))+.12*(b.max.y-y)/s.y});
 }
 rows.sort((a,b)=>a.score-b.score);
 return rows[0]||null;
}
function emergencyLabel(name){
 return /light[_ .-]*bar|beacon|siren|emergency[_ .-]*(?:light|lamp)|warning[_ .-]*(?:light|lamp)|(?:blue|amber|orange)[_ .-]*(?:light|lamp|lens)|(?:light|lamp|lens)[_ .-]*(?:blue|amber|orange)|rotator|strobe|blaulicht|rundumleuchte/i.test(name);
}
// Material-slot bounds also support models with a combined body mesh and
// separate light materials. Only the light's slot may change emissivity.
function materialBox(mesh,slot){
 const g=mesh.geometry,position=g.attributes.position,b=new THREE.Box3();
 if(!position)return b;
 if(!Array.isArray(mesh.material)){
  if(!g.boundingBox)g.computeBoundingBox();
  return g.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
 }
 const v=new THREE.Vector3();
 for(const group of g.groups){
  if(group.materialIndex!==slot)continue;
  const end=Math.min(group.start+group.count,g.index?.count??position.count);
  for(let i=group.start;i<end;i++){
   const j=g.index?g.index.getX(i):i;
   v.fromBufferAttribute(position,j).applyMatrix4(mesh.matrixWorld);b.expandByPoint(v);
  }
 }
 return b;
}
// Keep the lens tied to the vehicle model. A stale service snapshot must
// never turn a recovery vehicle into an emergency vehicle.
// Bypass filmic highlight desaturation on these small orange lenses.
const TOW_LENS=0xa23d05,TOW_EMISSION=0xff4a03;
export function attachServiceBeacons(model,metric,medical){
 model.updateWorldMatrix(true,true);
 const b=visibleModelBounds(model),s=b.getSize(new THREE.Vector3()),slots=[];
 const color=new THREE.Color(medical?0x187dff:TOW_EMISSION);
 model.traverseVisible(o=>{
  if(!o.isMesh||!o.geometry)return;
  const names=[];for(let n=o;n&&n!==model;n=n.parent)names.push(n.name||'');
  const materials=Array.isArray(o.material)?o.material:[o.material];
  for(const [i,m] of materials.entries()){
   if(!m?.emissive||!m.color)continue;
   const named=emergencyLabel((m.name||'')+' '+names.join(' '));
   const box=materialBox(o,i);if(box.isEmpty())continue;
   const d=box.getSize(new THREE.Vector3()),c=box.getCenter(new THREE.Vector3());
   // Never turn the entire painted cab, windows or headlights into a lamp.
   const compact=d.y<=Math.max(.35,s.y*.19)&&d.z<=Math.max(.65,s.z*.24)&&d.x<=s.x*1.03;
   const roof=c.y>=b.min.y+s.y*.60;
   const hue=medical?(m.color.b>m.color.r*1.4&&m.color.b>m.color.g*1.16):
      (m.color.r>m.color.b*2&&m.color.g>m.color.b*1.35&&m.color.g<m.color.r*.85);
   const glowing=medical?(m.emissive.b>m.emissive.r*1.4&&m.emissive.b>m.emissive.g*1.12):
      (m.emissive.r>m.emissive.b*2&&m.emissive.g>m.emissive.b*1.3);
   if(compact&&roof&&(named||hue||glowing))slots.push({mesh:o,slot:i,material:m,box});
   // The Tevy ambulance combines all 24 blue lenses (grille, roof,
   // sides and rear) in a single emissive fittings primitive. Qualify
   // the actual roof strip instead of adding a second bar over it.
   else if(medical&&hue&&glowing&&m.name==='blue'&&/^fittings(_[0-9]+)?$/i.test(o.name)&&!Array.isArray(o.material)){
    const strip=new THREE.Box3(),v=new THREE.Vector3(),p=o.geometry.attributes.position;
    for(let j=0;j<p.count;j++){
     v.fromBufferAttribute(p,j).applyMatrix4(o.matrixWorld);
     if(v.y>b.min.y+s.y*.60&&v.z<b.min.z+s.z*.32)strip.expandByPoint(v);
    }
    const size=strip.getSize(v);
    if(size.x>s.x*.25&&size.y<.22&&size.z<.40)slots.push({mesh:o,slot:i,material:m,box:strip});
   }
  }
 });
 const materials=[],originals=new Set();
 for(const e of slots){
  const m=e.material.clone();originals.add(e.material);
  m.name='Native emergency light '+(m.name||'');m.emissive.copy(color);m.emissiveIntensity=.08;
  if(!medical){m.color.setHex(TOW_LENS);m.toneMapped=false;}
  // A cloned slot avoids flashing other materials shared elsewhere in GLB.
  if(Array.isArray(e.mesh.material)){const a=e.mesh.material.slice();a[e.slot]=m;e.mesh.material=a;}
  else e.mesh.material=m;
  materials.push(m);
 }
 if(materials.length){
  // Track replaced original materials for disposal even when no longer used.
  metric.userData.replacedBeaconMaterials=[...originals];
  return {mode:'native',materials,anchors:slots.map(e=>e.box.getCenter(new THREE.Vector3()).toArray())};
 }
 const anchor=serviceRoofAnchor(model,medical);
 if(!anchor)return {mode:'unavailable',materials:[],anchors:[]};
 // Only a verified roof surface can receive a new small fixture. No
 // absolute Y offset, no rear duplicate, and no hovering lightbar.
 const m=new THREE.MeshStandardMaterial({color:medical?color:TOW_LENS,toneMapped:medical,emissive:color,emissiveIntensity:.08,roughness:.32,metalness:.1});
 const h=.085,mesh=new THREE.Mesh(new RoundedBoxGeometry(anchor.width,h,.20,2,.03),m);
 mesh.name='Roof-mounted emergency light';mesh.position.set(anchor.position[0],anchor.position[1]+h/2-.003,anchor.position[2]);
 metric.add(mesh);
 return {mode:'roof',materials:[m],anchors:[anchor.position],fixture:mesh};
}
export function updateServiceBeacons(materials,row,medical,time){
 const flashing=row.phase==='manual'?(medical?row.blueLight:row.amberLight):row.phase!=='idle';
 const intensity=(row.hp??100)<=0?0:flashing&&Math.sin(time*12)>0?3.5:.08;
 for(const material of materials)if(material)material.emissiveIntensity=intensity;
}
export class VehicleServiceView{
 constructor(scene,medical=false,{originalOnly=false}={}){this.originalOnly=typeof window!=='undefined'||originalOnly;this.scene=scene;this.medical=medical;this.station=null;this.stationKey=null;this.truck=null;this.motion=new VehicleMotion();this.row=null;this.owned=[];this.wheels=[];this.beacon=null;this.ramp=null;this.renderPose=null;this.wheelPhase=0;this.partMeshes=new Map();this.stationModels=new Map();this.stationMasks=new Map();this.stationSigns=new Map();this.assetRoots=new Set();this.modelStatus={};this.modelErrors={};this.retryModels=new Map();this.vehicleModel=null;this.stationRow=null;this.receivedAt=0;this.rescueCrew=[];this.interiorModules=new Map();this.interiorArchitecture=new Map();this.interiorArchitectureMeshes=new Set();this.interiorArchitectureCuts=null;this.interiorVisible=false;this.interiorLights=[];this.interiorLightAnchors=[];this.interiorLightingActive=false;this.interiorLightAt=-Infinity;}
 sync(station,row,trafficTime,received){
  const key=station?JSON.stringify([station.id,station.origin]):null;
  if(key!==this.stationKey){
   this.clear();this.stationKey=key;
   if(station&&Array.isArray(station.parts)){
    const root=new THREE.Group();root.name=this.medical?'Krankenhaus':'Tankstelle und Werkstatt';root.worldRenderClass=this.medical?'Klinik':'Werkstatt';root.position.set(...station.origin);
    for(const [index,entry] of station.parts.entries()){
     const part={...entry,id:entry.id||'service:'+index};
     // Shell colliders remain server-side; only original GLBs and independent
     // forecourt/marking/furniture meshes are visual assets.
     if(this.originalOnly&&!part.asset&&!/forecourt|bay-line-|parking-line-/.test(part.id))continue;
     const [b,s]=part.bounds,p=b.map((v,i)=>v+s[i]/2-station.origin[i]);
     const m=new THREE.MeshStandardMaterial({color:part.color,roughness:.82});this.owned.push(m);
     const mesh=part.asset?createOriginalInterior(part,station.origin):solid(root,m,p,s,coarseBox);
     if(part.asset)root.add(mesh);
     const debris=new THREE.Group();debris.name='Service debris '+part.id;
     if(part.solid){
      for(let i=0;i<5;i++){
       const f=(i+.5)/5,chunk=solid(debris,m,[p[0]+(f-.5)*Math.min(s[0],2.7),.12+(i%2)*.08,p[2]+Math.sin(i*2.7)*Math.min(s[2]+.32,1.6)],
        [Math.min(.62,Math.max(.18,s[0]*.27)),.16+(i%3)*.10,Math.min(.7,Math.max(.20,s[2]*.35))],coarseBox);
       chunk.rotation.set(i*.42,i*1.6,i*.31);
      }
     }
     debris.visible=false;root.add(debris);
     this.partMeshes.set(part.id,{mesh,debris,material:m,original:new THREE.Color(part.color),part});
    }
    const signs=this.medical?[['hospital','KRANKENHAUS',[0,3.65,-.448],3.7,.38,0,'hospital:lintel']]:[
     ['fuel','SECOND LIVE FUEL',[0,4.26,.255],4.0,.29,0,'fuel:fascia'],
     ['price','TANKSTELLE',[-10.17,3.7,-10],1.7,.43,-Math.PI/2,'fuel:price-board'],
     ['workshop','WERKSTATT',[2.572,3.55,6],3.3,.34,-Math.PI/2,'fuel:shop-fascia']];
    const fascia=station.parts.find(p=>p.id==='fuel:shop-fascia');
    if(fascia){const [b,s]=fascia.bounds,sign=signs.find(v=>v[0]==='workshop');if(sign)sign[2]=[b[0]-station.origin[0]-.025,b[1]+s[1]/2-station.origin[1],b[2]+s[2]/2-station.origin[2]];}
    for(const [name,label,pos,w,h,yaw,part] of signs){
     const fallback=this.originalOnly?null:serviceSign(root,this.owned,label,pos,w,h,yaw);
     this.stationSigns.set(name,{fallback,mounted:null,label,pos,w,h,yaw,part});
    }
    this.scene.add(root);this.station=root;if(this.medical)this.createAmbulance();else this.createTruck();
    if(this.medical&&station.interior?.length){
     const batches=new Map();
     for(const a of station.interiorArchitecture||[]){
      if(!batches.has(a.color))batches.set(a.color,[]);batches.get(a.color).push(a);
     }
     for(const [color,parts] of batches){
      const material=new THREE.MeshStandardMaterial({color,roughness:.8});this.owned.push(material);
      // Exact square corners meet without stretched prop bevels. Local
      // repair cells share one draw per material, including all six floors.
      const mesh=new THREE.InstancedMesh(hospitalArchitectureBox,material,parts.length);
      mesh.name='Hospital architecture '+color;mesh.castShadow=false;mesh.receiveShadow=true;mesh.visible=this.interiorVisible;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);root.add(mesh);this.owned.push(mesh);this.interiorArchitectureMeshes.add(mesh);
      // The layout emits floors bottom-up. Keep the existing instance
      // indices for damage and repairs, even with a custom unsorted layout.
      mesh.userData.entranceCount=0;
      for(const [index,part] of parts.entries()){
       const [b,s]=part.bounds,p=b.map((v,i)=>v+s[i]/2-station.origin[i]);
       if(b[1]-station.origin[1]<4)mesh.userData.entranceCount=index+1;
       const matrix=new THREE.Matrix4().compose(new THREE.Vector3(...p),new THREE.Quaternion(),new THREE.Vector3(...s));
       const hidden=matrix.clone().scale(new THREE.Vector3(0,0,0));
       mesh.setMatrixAt(index,(part.hp??100)>0?matrix:hidden);
       this.interiorArchitecture.set(part.id,{mesh,index,matrix,hidden,part,proxy:null,intact:(part.hp??100)>0});
      }
      mesh.computeBoundingSphere();mesh.computeBoundingBox();
     }
     for(const item of station.interior){
      const node=createHospitalModule(item,station.origin);
      node.worldRenderClass='Klinikinterior';node.visible=this.interiorVisible;
      node.userData.hospitalStair=item.asset==='hospital-stairs';
      root.add(node);this.interiorModules.set(item.id,node);
      this.interiorLightAnchors.push([node.position.x,node.position.y+2.45,node.position.z]);
     }
     for(let i=0;i<4;i++){const light=new THREE.PointLight(0xfff5e5,0,9,2);light.castShadow=false;this.interiorLights.push(light);this.owned.push(light);}
    }
    // One complete hospital, from the ground floor to the roof.
    const names=this.medical?['hospital']:['fuel','workshop'];
    for(const name of names){const spec=serviceBuildingSpec(station,name);this.importBuilding(name,spec.size,spec.center,spec.floor,root,spec.nativeScale??null,spec.nativeHash??null,spec.shell??null);}
    this.importVehicle(this.medical?'ambulance':'tow-truck',this.truck);
   }
  }
  if(station!==this.stationRow){this.stationRow=station||null;this.updateStationDamage();
   if(this.medical)for(const item of station?.interior||[]){const node=this.interiorModules.get(item.id);if(node)updateHospitalModule(node,item);}
  }
  this.row=row||null;this.receivedAt=received;
  if(this.truck){
   if(row&&!this.motion.samples.length){this.truck.position.set(...row.position);this.truck.rotation.y=row.yaw;}
   if(row)this.motion.push({...row,spawnSeq:0,npc:true},trafficTime,received);
   this.truck.visible=!!row&&(!this.originalOnly||!!this.vehicleModel);
   if(row)this.updateVehicleDamage(row);
  }
 }
 async importBuilding(name,size,center,bottom,parent,nativeScale=null,nativeHash=null,nativeShell=null){
  this.modelStatus[name]='loading';
  let reason='';const model=await loadServiceModel(name,size,center,bottom,e=>reason=e,nativeScale,nativeHash,nativeShell);
  if(this.station!==parent){if(model)disposeServiceModel(model);return;}
  if(!model){this.modelStatus[name]='fallback';this.modelErrors[name]=reason;this.retryModels.set(name,{args:[name,size,center,bottom,parent,nativeScale,nativeHash,nativeShell],at:performance.now()+30000,building:true});return;}
  delete this.modelErrors[name];this.retryModels.delete(name);
  parent.add(model);this.assetRoots.add(model);this.stationModels.set(name,model);
  parent.updateWorldMatrix(true,true);
  // The hospital's measured public opening is cut in its original glass
  // before attachment; garage animation retains the original roller doors.
  const doors=name==='workshop'?mountNativeDoors(model,{axis:'x',side:-1,kind:'workshop'}):name==='hospital'?mountNativeDoors(model,{axis:'z',side:1,kind:'shop'}):[];
  if(doors.length)poseNativeDoors(doors,true);
  model.userData.nativeDoors=doors;
  const mask=new ServiceModelDamage(model,name,[]);mask.update([]);this.stationMasks.set(name,mask);
  if(name==='workshop'&&this.stationRow?.modelFit?.workshop?.driveable===false)this.modelErrors[name]='Originalmodell: kein freier Fahrweg in die Halle nachgewiesen; Reparatur auf dem Vorplatz';
  else if(name==='workshop'&&!doors.length)this.modelErrors[name]='Originalmodell: keine getrennten Rolltor-Fluegel erkannt';
  this.modelStatus[name]='ready'+(model.userData.serviceProvider?' ('+model.userData.serviceProvider+')':'')+' · Original';this.updateStationDamage();
 }
 async importVehicle(name,parent){
  this.modelStatus[name]='loading';
  let reason='';const model=await loadServiceModel(name,this.medical?[2.25,2.65,4.8]:[2.5,2.65,6.6],[0,0,0],0,e=>reason=e);
  if(this.truck!==parent){if(model)disposeServiceModel(model);return;}
  if(!model){this.modelStatus[name]='fallback';this.modelErrors[name]=reason;this.retryModels.set(name,{args:[name,parent],at:performance.now()+30000,building:false});return;}
  delete this.modelErrors[name];this.retryModels.delete(name);
  const old=parent.children.slice(),metric=new THREE.Group();metric.name='Service vehicle metric root';metric.add(model);
  const driverSeat=measureFittedDriver(model,name);
  const lighting=attachServiceBeacons(model,metric,this.medical);
  const materials=new Set();
  model.traverse(o=>{if(o.isMesh){if(o.geometry){const original=o.geometry;o.geometry=original.clone();o.userData.serviceOriginalGeometry=original;o.userData.vehicleOwnedGeometry=true;}for(const m of Array.isArray(o.material)?o.material:[o.material]){if(m){materials.add(m);if(!m.name)m.name=o.name||'body';}}}});
  metric.userData.ownedMaterials=materials;
  const suspensionRig=serviceWheelRig(metric);
  parent.add(metric);this.assetRoots.add(metric);
  // Only keep the functional ramp/stretcher. The old fallback lightbars
  // belonged to a different body and are never visible on an imported GLB.
  for(const node of old){if(node===this.ramp)continue;node.visible=false;}
  console.info('Service vehicle emergency lights:',name,lighting.mode,lighting.anchors);
  const mixer=new THREE.AnimationMixer(model),roll=model.userData.animations?.find(c=>/wheel.?roll/i.test(c.name));
  const wheelAction=!suspensionRig.length&&roll?mixer.clipAction(roll).play():null;
  const cockpit=createCockpitRig(metric,driverSeat);collectCockpitInstruments(cockpit,materials);
  const rearDoors=model.userData.silverado?['loading_L','loading_R'].map(key=>model.getObjectByName(key)):null;
  this.vehicleModel={root:metric,wheelAction,mixer,lighting,driverSeat,suspensionRig,cockpit,rearDoors};
  if(lighting.mode==='unavailable')this.modelErrors[name]='Originalmodell: keine sichere Dachposition fuer Signalleuchte gefunden';
  this.modelStatus[name]=(model.userData.preferredError?'degraded':'ready')+(model.userData.serviceProvider?' ('+model.userData.serviceProvider+')':'');
  if(model.userData.preferredError)this.modelErrors[name]=model.userData.preferredError;
  if(this.row)this.updateVehicleDamage(this.row);
 }
 // Compact authoritative hit feedback. Keep the existing GLB/materials;
 // only recompute damage for the affected station's current cached state.
 applyPartDamage(id,hp,stage,impact=null){
  if(!this.stationRow||!Number.isFinite(hp))return false;
  const part=this.damagePartsById?.get(id);
  if(!part)return false;
  if(part.hp===hp&&part.stage===stage)return true;
  const old=part.hp??100;
  part.hp=hp;
  if(Number.isFinite(stage))part.stage=stage;
  if(impact)part.impact=impact;
  // A new decal and chips do not move a single wall. Avoid serializing and
  // rebuilding the full six-storey station on every automatic-fire pulse.
  if(part.solid&&(part.nativeShell||part.hospitalStructure)&&hp>0&&hp<old){
   this.damageHealth.set(id,hp);
   this.damageDebris??=new ServiceDamageDebris(this.scene);
   this.damageDebris.spawn(part,this.damageParts,part.impact,true);
   return true;
  }
  this.updateStationDamage();
  return true;
 }
 updateStationDamage(){
  if(!this.stationRow)return;
  if(this.damageSource!==this.stationRow){
   this.damageSource=this.stationRow;
   this.damageParts=[...this.stationRow.parts,...(this.stationRow.interiorArchitecture||[]),
    ...(this.stationRow.interior||[]).flatMap(row=>[...(row.parts||[]),...(row.structureParts||[])])];
   this.damagePartsById=new Map();
   for(const part of this.damageParts)this.damagePartsById.set(part.id,part);
  }
  const parts=this.damageParts,models=JSON.stringify([...this.stationModels.keys()]);
  const previous=this.damageHealth||new Map();
  if(this.stationDamageKey!=null&&models===this.damageModels&&previous.size===parts.length&&
     parts.every(p=>previous.get(p.id)===(p.hp??100)))return;
  this.damageModels=models;this.stationDamageKey=(this.stationDamageKey??0)+1;
  // Partial bullets (100 -> 75 -> 50 -> 25 HP) do not change supporting
  // geometry. A fresh array arrives with each network delta, so its
  // identity cannot tell us whether the collision topology changed.
  // Rebuild the 3D support grid only for actual destroy/repair transitions.
  const supportChanged=!this.damageHealth||parts.some(part=>part.solid&&
   ((previous.get(part.id)??100)>0)!==((part.hp??100)>0));
  if(supportChanged)this.damageDebris?.syncSupports(parts);
  for(const part of parts){
   const hp=part.hp??100,old=previous.get(part.id);
   // Snapshot deltas drive the effect for every observer. The initial
   // snapshot only establishes HP, so old damage never replays on entry.
   if(part.solid&&old!==undefined&&hp<old){this.damageDebris??=new ServiceDamageDebris(this.scene);this.damageDebris.spawn(part,parts,part.impact,true);}
   else if(hp>old)this.damageDebris?.repair(part.id);
  }
  this.damageHealth=new Map();
  for(const p of parts)this.damageHealth.set(p.id,p.hp??100);
  for(const mask of this.stationMasks.values())mask.update(this.stationRow.parts.filter(p=>!p.asset));
  for(const part of this.stationRow.interiorArchitecture||[]){
   const entry=this.interiorArchitecture.get(part.id);if(!entry)continue;
   const intact=(part.hp??100)>0,wasIntact=entry.intact;entry.part=part;entry.intact=intact;
   if(intact!==wasIntact){entry.mesh.setMatrixAt(entry.index,intact?entry.matrix:entry.hidden);entry.mesh.instanceMatrix.needsUpdate=true;}
   if(entry.proxy)entry.proxy.visible=intact;
  }
  // Architecture consists of server-owned, fully removed geometry cells.
  // Keep the correct collision/removal (zero instance matrix), but add one
  // shared Voronoi cut-edge mesh so the exposed wall/floor is not a bare
  // rectangular box. All boundaries use the hotel fracture generator.
  const severed=(this.stationRow.interiorArchitecture||[]).filter(p=>p.solid&&(p.hp??100)<=0);
  if(severed.length&&this.station){
   this.station.updateWorldMatrix(true,false);
   const geometry=hospitalCutGeometry(severed,this.station);
   if(!this.interiorArchitectureCuts){
    const material=new THREE.MeshStandardMaterial({color:0xc3b2a0,map:edgeTexture(),roughness:.98,side:THREE.DoubleSide});
    this.interiorArchitectureCuts=new THREE.Mesh(geometry,material);
    this.interiorArchitectureCuts.name='Hospital Voronoi architecture edges';
    this.interiorArchitectureCuts.castShadow=false;this.interiorArchitectureCuts.receiveShadow=true;
    this.station.add(this.interiorArchitectureCuts);
   }else{this.interiorArchitectureCuts.geometry.dispose();this.interiorArchitectureCuts.geometry=geometry;}
   this.interiorArchitectureCuts.visible=geometry.attributes.position.count>0;
  }else if(this.interiorArchitectureCuts){
   this.interiorArchitectureCuts.removeFromParent();this.interiorArchitectureCuts.geometry.dispose();
   this.interiorArchitectureCuts.material.map.dispose();this.interiorArchitectureCuts.material.dispose();
   this.interiorArchitectureCuts=null;
  }
  this.updateStationVisibility();
 }
 // Keep the GLBs resident. The workshop and pumps share a scene node, but
 // each can burn down independently, and the tow truck is never a ruin.
 setBuildingRuins(ruins){
  const names=this.medical?['hospital']:['workshop','fuel'];
  if(!names.some(k=>ruins.has(k)!==!!this.burnedBuildings?.has(k)))return;
  this.burnedBuildings=new Set(names.filter(k=>ruins.has(k)));
  this.interiorLightAt=-Infinity;
  if(this.stationRow)this.updateStationVisibility();
 }
 updateStationVisibility(){
  for(const [name,model] of this.stationModels)model.visible=!this.burnedBuildings?.has(name);
  for(const [index,part] of (this.stationRow.parts||[]).entries()){
   const e=this.partMeshes.get(part.id||'service:'+index);if(!e)continue;
   const name=servicePartGroup(part),model=this.stationModels.get(name),hp=part.hp??100;
   const replaced=servicePartReplaced(name,part,model);
   const nativeExpected=this.stationRow.modelFit?.[name]?.nativeOnly;
   const standing=!this.burnedBuildings?.has(name)||servicePaving(part);
   e.mesh.visible=standing&&hp>0&&!replaced&&(part.asset?!!model:(!nativeExpected||!!model||/forecourt|bay-line-|parking-line-/.test(part.id)));
   e.debris.visible=standing&&!!part.solid&&!part.asset&&hp<=0;
   e.material.color.copy(e.original).multiplyScalar(.50+.50*hp/100);
  }
  for(const [name,sign] of this.stationSigns){
   const hidden=this.burnedBuildings?.has(name==='price'?'fuel':name);
   const hp=hidden?0:this.stationRow.parts.find(p=>p.id===sign.part)?.hp??100;
   const replaced=name==='price'?this.stationModels.has('fuel'):this.stationModels.has(name);
   const nativeExpected=this.stationRow.modelFit?.[name==='price'?'fuel':name]?.nativeOnly;
   if(sign.fallback)sign.fallback.visible=hp>0&&!replaced&&!nativeExpected;
   if(sign.mounted){
    const normal=new THREE.Vector3(Math.sin(sign.yaw),0,Math.cos(sign.yaw));
    const contact=sign.mounted.getWorldPosition(new THREE.Vector3()).addScaledVector(normal,-.025);
    sign.mounted.visible=hp>0&&(this.stationMasks.get(name)?.intact(contact)??true);
   }
  }
 }
 partTarget(id){
  if(this.burnedBuildings?.has(servicePartGroup({id})))return null;
  const architecture=this.interiorArchitecture.get(id);if(architecture&&(architecture.part.hp??100)>0)return this.architectureTarget(architecture);
  for(const module of this.interiorModules.values()){
   const object=module.userData.hospitalObjects?.get(id);if(object&&(object.part.hp??100)>0)return object.nodes.find(n=>n.visible)||null;
   const structure=module.userData.hospitalStructureParts?.find(p=>p.id===id);
   if(structure&&(structure.hp??100)>0)return module.userData.hospitalStructureMeshes?.find(m=>m.visible)||null;
  }
  const e=this.partMeshes.get(id);if(!e||!e.mesh.visible)return null;
  return e.mesh;
 }
 impactTarget(id){
  if(this.burnedBuildings?.has(servicePartGroup({id})))return [];
  const architecture=this.interiorArchitecture.get(id);
  if(architecture)return (architecture.part.hp??100)>0?[{root:this.architectureTarget(architecture),kind:'wall',version:architecture.part.hp}]:[];
  for(const module of this.interiorModules.values()){
   const object=module.userData.hospitalObjects?.get(id);
   if(object)return (object.part.hp??100)>0?object.nodes.filter(n=>n.visible).map(root=>({root,kind:'wall',version:object.part.hp})):[];
   const structure=module.userData.hospitalStructureParts?.find(p=>p.id===id);
   if(structure){
    if((structure.hp??100)<=0)return [];
    const mask=module.userData.hospitalStructureMask;
    return (module.userData.hospitalStructureMeshes||[]).filter(root=>root.visible).map(root=>({root,kind:'wall',accept:p=>!mask||mask.intact(p),version:mask?.version??structure.hp}));
   }
  }
  const e=this.partMeshes.get(id),part=this.damagePartsById?.get(id);
  if(!part||(part.hp??100)<=0)return [];
  if(e?.mesh.visible)return [{root:e.mesh,kind:'wall'}];
  const name=servicePartGroup(part),root=this.stationModels.get(name),mask=this.stationMasks.get(name);
  return root?.visible?[{root,kind:'wall',accept:p=>!mask||mask.intact(p),version:this.stationDamageKey}]:[];
 }
 architectureTarget(entry){
  if(!entry.proxy){
   // DecalGeometry projects onto one ordinary mesh. Allocate its exact
   // per-cell proxy only after a hit; the proxy material makes no draw.
   const material=new THREE.MeshBasicMaterial();material.visible=false;this.owned.push(material);
   const proxy=new THREE.Mesh(hospitalArchitectureBox,material);proxy.name='Hospital impact '+entry.part.id;
   proxy.matrix.copy(entry.matrix);proxy.matrixAutoUpdate=false;this.station.add(proxy);entry.proxy=proxy;
  }
  return entry.proxy;
 }
 updateVehicleDamage(row){
  if(this.vehicleModel){applyVehicleDamage(this.vehicleModel,row);}
  else if(this.truck){
   const hp=row.hp??100,key=[hp,...(row.damage||[])].join(':');
   if(this.truck.userData.serviceDamageKey===key)return;
   this.truck.userData.serviceDamageKey=key;
   for(const m of this.owned){if(!m.isMaterial||!m.color||m===this.beacon)continue;
    if(!m.userData.serviceVehicleColor)m.userData.serviceVehicleColor=m.color.clone();
    // Station materials belong to partMeshes, not the vehicle.
    if([...this.partMeshes.values()].some(e=>e.material===m))continue;
    m.color.copy(m.userData.serviceVehicleColor).multiplyScalar(hp===0?.18:.48+.52*hp/100);
   }
  }
 }
 async importStretcher(parent){
  try{
   const entry=(await serviceFiles()).medical?.stretcher;
   if(entry?.file!=='stretcher.glb'||this.ramp!==parent)return;
   const {scene}=await loadVerifiedModel('/assets/polyhaven/service-models/',entry);
   if(this.ramp!==parent){disposeServiceModel(scene);return;}
   parent.clear();parent.add(scene);this.assetRoots.add(scene);
  }catch(error){console.warn('Using standard rescue cot',error.message);}
 }
 createAmbulance(){
  const root=new THREE.Group();root.name='Rettungswagen';this.scene.add(root);this.truck=root;
  if(this.originalOnly){
   // A stretcher is a functional accessory, not a second ambulance.
   const steel=new THREE.MeshStandardMaterial({color:0x48515a}),white=new THREE.MeshStandardMaterial({color:0xf5f4ed});
   this.owned.push(steel,white);
   const stretcher=new THREE.Group();stretcher.position.set(0,.15,3.20);root.add(stretcher);
   solid(stretcher,steel,[0,.46,0],[.65,.10,1.84],coarseBox);
   solid(stretcher,white,[0,.56,0],[.63,.13,1.77],coarseBox);
   for(const x of [-.25,.25])for(const z of [-.65,.65])solid(stretcher,steel,[x,.21,z],[.07,.42,.07],coarseBox);
   for(const x of [-.24,.24])for(const z of [-1.04,1.04])solid(stretcher,steel,[x,.57,z],[.035,.035,.32],coarseBox);
   stretcher.visible=false;this.ramp=stretcher;root.visible=false;
   if(typeof window!=='undefined')this.importStretcher(stretcher);
   return;
  }
  const m=(color,extra={})=>{const out=new THREE.MeshStandardMaterial({color,roughness:.48,...extra});this.owned.push(out);return out;};
  const white=m(0xf5f4ed),red=m(0xd32635),steel=m(0x48515a),glass=m(0x47687d,{roughness:.24}),blue=m(0x3e9bff,{emissive:0x187dff,emissiveIntensity:.3});
  this.beacon=blue;
  const b=(mat,p,s)=>solid(root,mat,p,s,coarseBox);
  b(steel,[0,.44,0],[2.12,.32,4.65]);
  b(white,[0,1.38,-1.36],[2.15,1.7,1.9]);b(white,[0,1.51,.79],[2.22,2.05,3.1]);
  b(glass,[0,1.85,-2.324],[1.83,.56,.05]);b(white,[0,.91,-2.24],[2.24,.63,.3]);
  b(steel,[0,.55,-2.39],[2.23,.20,.12]);b(steel,[0,.55,2.36],[2.23,.20,.12]);
  for(const x of [-1.12,1.12]){
   b(glass,[x,1.78,-1.49],[.05,.55,.95]);b(glass,[x,1.95,.4],[.05,.47,1.18]);
   b(red,[x,1.22,.72],[.06,.22,3.04]);b(red,[x,1.76,1.73],[.06,.75,.22]);b(red,[x,1.76,1.73],[.065,.22,.75]);
   b(white,[x*.8,.92,-2.40],[.31,.19,.06]);b(red,[x*.8,.75,2.39],[.30,.20,.06]);
  }
  b(red,[0,1.28,2.36],[2.04,.22,.06]);b(glass,[0,1.93,2.37],[1.15,.42,.045]);
  b(blue,[0,2.55,-1.22],[1.35,.17,.3]);b(blue,[0,2.58,2.02],[1.35,.15,.25]);
  serviceSign(root,this.owned,'RETTUNG',[0,1.31,-2.41],1.30,.23,Math.PI);
  const stretcher=new THREE.Group();stretcher.position.set(0,.15,3.20);root.add(stretcher);
  solid(stretcher,steel,[0,.46,0],[.65,.10,1.84],coarseBox);
  solid(stretcher,white,[0,.56,0],[.63,.13,1.77],coarseBox);
  for(const x of [-.25,.25])for(const z of [-.65,.65])solid(stretcher,steel,[x,.21,z],[.07,.42,.07],coarseBox);
  for(const x of [-.24,.24])for(const z of [-1.04,1.04])solid(stretcher,steel,[x,.57,z],[.035,.035,.32],coarseBox);
  stretcher.visible=false;this.ramp=stretcher;
  for(const z of [-1.44,1.47])for(const x of [-1.04,1.04]){
   const wheel=new THREE.Group();wheel.position.set(x,.39,z);root.add(wheel);
   solid(wheel,coarseDark,[0,0,0],[1.08,1.08,1.08],tire);
   solid(wheel,coarseRim,[0,0,0],[1.06,1.06,1.06],hub);this.wheels.push(wheel);
  }
  root.visible=false;
 }
 createTruck(){
  const root=new THREE.Group();root.name='Abschleppwagen';this.scene.add(root);this.truck=root;
  if(this.originalOnly){
   const deck=new THREE.MeshStandardMaterial({color:0x333a3e,metalness:.48,roughness:.49});this.owned.push(deck);
   const ramp=new THREE.Group();ramp.position.set(0,.85,3.33);root.add(ramp);this.ramp=ramp;
   solid(ramp,deck,[0,0,1.10],[2.36,.10,2.20],coarseBox);ramp.visible=false;root.visible=false;return;
  }
  const m=(color,extra={})=>{const out=new THREE.MeshStandardMaterial({color,roughness:.49,...extra});this.owned.push(out);return out;};
  const paint=m(0xe4b42b,{metalness:.25}),steel=m(0x535b60,{metalness:.57}),deck=m(0x333a3e,{metalness:.48}),glass=m(0x435f73,{roughness:.23,metalness:.28}),white=m(0xe9ecea),amber=m(TOW_LENS,{emissive:TOW_EMISSION,toneMapped:false,emissiveIntensity:.08}),red=m(0x972d2b,{emissive:0xe32d19,emissiveIntensity:.24});
  this.beacon=amber;
  const body=(mat,p,s)=>solid(root,mat,p,s,coarseBox);
  body(steel,[0,.48,0],[2.12,.34,6.35]);
  body(paint,[0,1.40,-2.36],[2.30,1.74,1.78]);
  body(paint,[0,.91,-3.04],[2.37,.64,.48]);
  body(glass,[0,1.84,-3.257],[1.98,.60,.045]);
  for(const x of [-1.165,1.165]){
   body(glass,[x,1.83,-2.43],[.055,.56,.94]);
   body(steel,[x*1.10,1.74,-2.86],[.27,.20,.16]);
   body(white,[x*.8,.92,-3.30],[.38,.22,.07]);
  }
  body(steel,[0,.60,-3.27],[2.41,.22,.14]);
  body(deck,[0,.75,.96],[2.48,.20,4.77]);
  body(steel,[0,.92,-1.30],[2.41,.26,.38]);
  const ramp=new THREE.Group();ramp.position.set(0,.85,3.33);root.add(ramp);this.ramp=ramp;
  solid(ramp,deck,[0,0,1.10],[2.36,.10,2.20],coarseBox);ramp.visible=false;
  for(const x of [-1.19,1.19]){
   body(steel,[x,.87,.96],[.08,.12,4.70]);
   for(let z=-.90;z<3.19;z+=.42)body(steel,[x*.82,.861,z],[.19,.025,.08]);
   body(red,[x*.82,.63,3.29],[.32,.16,.07]);
  }
  body(amber,[0,2.38,-2.26],[1.40,.17,.31]);
  serviceSign(root,this.owned,'SERVICE',[0,1.25,-3.28],1.43,.22,Math.PI);
  for(const z of [-2.30,1.60,2.56])for(const x of [-1.14,1.14]){
   const wheel=new THREE.Group();wheel.position.set(x,.43,z);root.add(wheel);
   solid(wheel,coarseDark,[0,0,0],[1.27,1.27,1.27],tire);
   solid(wheel,coarseRim,[0,0,0],[1.25,1.25,1.25],hub);this.wheels.push(wheel);
  }
  root.visible=false;
 }
 step(player,dt,now,time,scoped=false,own=false,first=false,sharedTime=null,ownSample=null,night=0,inVehicle=own){
  if(typeof window!=='undefined')for(const [name,retry] of this.retryModels){
   if(now<retry.at)continue;this.retryModels.delete(name);
   if(retry.building)void this.importBuilding(...retry.args);else void this.importVehicle(...retry.args);
   break;
  }
  const stationDistance=this.station?Math.hypot(this.station.position.x-player.x,this.station.position.z-player.z):Infinity;
  if(this.station)this.station.visible=stationDistance<(scoped?345:145);
  if(this.damageDebris){this.damageDebris.step(dt);if(this.damageDebris.mesh)this.damageDebris.mesh.visible=!!this.station?.visible&&this.damageDebris.items.length>0;}
  if(this.medical&&this.station){
   // The exterior hospital remains visible at the normal world distance. The
   // six-floor interior is fully enclosed and contributes hundreds of draws,
   // so render it only when a player is close enough to actually see/use it.
   const hospital=this.stationRow;
   const spec=hospital?serviceBuildingSpec(hospital,'hospital'):null;
   const localX=player.x-this.station.position.x,localZ=player.z-this.station.position.z;
   const localY=(player.y||0)-this.station.position.y;
   const shellDistance=spec?Math.hypot(Math.max(0,Math.abs(localX-spec.center[0])-spec.size[0]/2),
    Math.max(0,Math.abs(localZ-spec.center[2])-spec.size[2]/2)):stationDistance;
   const standing=!this.burnedBuildings?.has('hospital');
   // The parking apron is outside the shell. A passenger or driver there
   // should not trigger six floors of GPU uploads and scene-wide relighting.
   const driving=inVehicle&&!scoped;
   const range=driving?(this.interiorVisible?7:5):(this.interiorVisible?22:18);
   const interiorVisible=standing&&this.station.visible&&(scoped?stationDistance<90:shellDistance<range);
   if(interiorVisible!==this.interiorVisible){
    this.interiorVisible=interiorVisible;
    for(const mesh of this.interiorArchitectureMeshes)mesh.visible=interiorVisible;
    if(!interiorVisible)for(const node of this.interiorModules.values())node.visible=false;
   }
   if(this.interiorArchitectureCuts)this.interiorArchitectureCuts.visible=interiorVisible&&this.interiorArchitectureCuts.geometry.attributes.position.count>0;
   if(interiorVisible)for(const mesh of this.interiorArchitectureMeshes){
    // Include the entrance ceiling. Restore every cell as soon as the
    // player steps out, looks through a scope or reaches a higher floor.
    mesh.count=driving&&localY<2.6?mesh.userData.entranceCount:mesh.instanceMatrix.count;
   }
   const roomRadius=driving?10:shellDistance>0?18:32;
   if(interiorVisible)for(const node of this.interiorModules.values()){
    // Positions are station-local floor anchors, 3.6 m apart. Adjacent
    // levels overlap on the stairs. Scoped views retain the full building.
    const {x,y,z}=node.position,dy=localY-y;
    const onLevel=dy>-2.6&&dy<(node.userData.hospitalStair?6.2:2.6);
    node.visible=scoped||(onLevel&&(x-localX)**2+(z-localZ)**2<=roomRadius*roomRadius);
    if(node.visible)stepHospitalModule(node,dt);
   }
   // Light count affects every material's shader, even at intensity zero.
   // Detach immediately on departure. Never add a dark pool on approach.
   const allowLights=interiorVisible&&!driving;
   if(this.interiorLights.length&&(allowLights?now-this.interiorLightAt>=250:this.interiorLightingActive)){
    this.interiorLightAt=allowLights?now:-Infinity;
    const distance=a=>Math.hypot(a[0]-localX,(a[1]-localY-1.4)*2,a[2]-localZ);
    const active=allowLights&&this.interiorLightAnchors.some(a=>distance(a)<(this.interiorLightingActive?13:12));
    if(active!==this.interiorLightingActive){
     this.interiorLightingActive=active;
     for(const light of this.interiorLights){if(active)this.station.add(light);else{light.intensity=0;light.removeFromParent();}}
    }
    if(active){
     const anchors=this.interiorLightAnchors.slice().sort((a,b)=>distance(a)-distance(b));
     for(const [i,l] of this.interiorLights.entries()){const a=anchors[i];l.intensity=a&&distance(a)<13?26:0;if(a)l.position.set(...a);}
    }
   }
  }
  this.renderPose=null;if(!this.truck||!this.row)return;
  const pose=ownSample||this.motion.frame(now,own,sharedTime)||this.row;this.renderPose=pose;this.truck.position.set(...pose.position);this.truck.rotation.set(pose.pitch||0,pose.yaw,pose.roll||0,'YXZ');
  if(this.ramp){
   if(this.medical){
    const q=this.row.stretcher;this.ramp.visible=this.row.phase==='loading'&&Array.isArray(q);
    if(this.ramp.visible){
     this.truck.updateMatrixWorld(true);
     const yaw=Number.isFinite(this.row.stretcherYaw)?this.row.stretcherYaw:pose.yaw;
     const p=new THREE.Vector3(q[0]+Math.sin(yaw)*.65,q[1]-.65,q[2]+Math.cos(yaw)*.65);
     this.ramp.position.copy(this.truck.worldToLocal(p));this.ramp.rotation.set(0,yaw-pose.yaw,0);
    }
   }else{const loading=['loading','unloading'].includes(pose.phase);this.ramp.visible=loading;this.ramp.rotation.x=loading?.40:0;}
  }
  this.truck.visible=(!this.originalOnly||!!this.vehicleModel)&&Math.hypot(pose.position[0]-player.x,pose.position[2]-player.z)<(scoped?345:130);
  if(this.medical)this.updateRescueCrew(this.row.rescue,this.truck.visible,dt);
  if(!this.truck.visible){if(this.driver)this.driver.visible=false;return;}
  if(this.vehicleModel){
   const v=this.vehicleModel;
   advanceServiceWheels(v.suspensionRig,pose,dt);
   if(v.rearDoors){
    const target=this.row.phase==='loading'&&(this.row.hp??100)>0?1.67:0;
    const angle=THREE.MathUtils.damp(v.rearDoors[1].rotation.y,target,9,dt);
    v.rearDoors[0].rotation.y=-angle;v.rearDoors[1].rotation.y=angle;
   }
   if(v.wheelAction){v.wheelAction.setEffectiveTimeScale((pose.speed||0)*.35);v.mixer.update(dt);}
   poseCockpitSteering(v.cockpit,-(pose.steerAngle??bounded(pose.steer||0,-1,1)*.52));
   updateCockpit(v.cockpit,own&&first,(this.row.hp??100)>0,pose.speed,night,pose.rpm??this.row.rpm,pose.gear??this.row.gear);
  }else if(this.wheels.length){
   this.wheelPhase=(this.wheelPhase+(pose.speed||0)*dt/(this.medical?.39:.43))%(2*Math.PI);
   for(const wheel of this.wheels)wheel.rotation.x=-this.wheelPhase;
  }
  const avatar=this.row.avatar,near=own||Math.hypot(pose.position[0]-player.x,pose.position[2]-player.z)<28;
  const signature=avatar?JSON.stringify(avatar):'';
  if(signature!==this.driverSignature){
   if(this.driver)disposeCharacter(this.driver);this.driver=null;this.driverSignature=signature;this.driverPoseKey=null;
  }
  // Two service drivers at most. Retain the rig while offscreen or while
  // its vehicle's detail model is being streamed, rather than recreating it.
  if(!this.driver&&signature&&near&&this.vehicleModel){
   this.driver=createCharacter(avatar,{lowDetail:true,villageNpc:true});this.truck.add(this.driver);
  }
  if(this.driver){
   this.driver.visible=!!this.vehicleModel&&near&&!(own&&first);
   if(this.driver.visible){
   const steer=bounded(pose.steer||0,-1,1)*.52;
   const key=this.vehicleModel.root.uuid+':'+this.driver.userData.realisticStatus+':'+Math.round(steer*7);
   if(this.driver.visible&&key!==this.driverPoseKey){
    if(applyVehicleDriverPose(this.driver,this.vehicleModel.driverSeat,Math.round(steer*7)/7,false,true)){
     this.driverPoseKey=key;this.driver.traverse(o=>{if(o.isMesh){o.castShadow=false;o.receiveShadow=false;}});
    }else this.driver.visible=false;
   }
  }
  }
  updateServiceBeacons(this.vehicleModel?this.vehicleModel.lighting.materials:[this.beacon],this.row,this.medical,time);
 }
 updateRescueCrew(rescue,visible,dt){
  if(!rescue||!Array.isArray(rescue.crew)||!visible){
   for(const g of this.rescueCrew)g.visible=false;
   return;
  }
  const q=rescue.stretcher,yaw=rescue.yaw;
  if(!Array.isArray(q)||q.length!==3||!q.every(Number.isFinite)||!Number.isFinite(yaw))return;
  for(let i=0;i<Math.min(2,rescue.crew.length);i++){
   const r=rescue.crew[i];
   if(!Array.isArray(r.position)||!r.position.every(Number.isFinite)||!Number.isFinite(r.yaw))continue;
   let g=this.rescueCrew[i];
   if(!g){
    const avatar={model:i?14:3,body:1,height:1,top:2,topColor:4,trousers:1,trousersColor:3,shoes:1,beard:0};
    g=createCharacter(avatar,{lowDetail:true,villageNpc:true,visibleDistanceBody:true});
    g.name='Rettungsdienst '+(i+1);this.rescueCrew[i]=g;this.scene.add(g);
    prepareRealistic(g,avatar,CHARACTER_OPTIONS);
   }
   if(!g.visible||g.userData.rescueJob!==this.row.job){g.position.set(...r.position);g.rotation.y=r.yaw;}
   else{
    g.position.lerp(new THREE.Vector3(...r.position),1-Math.exp(-dt*12));
    g.rotation.y+=Math.atan2(Math.sin(r.yaw-g.rotation.y),Math.cos(r.yaw-g.rotation.y))*(1-Math.exp(-dt*12));
   }
   g.visible=true;g.userData.rescueJob=this.row.job;
   resetRoomAvatarPose(g);animateCharacter(g,dt,!!r.moving,r.bend>.45?'crouch':'walk');
   // Both hands target the actual handle ends in world space.
   const k=i===0?-.39:1.69;
   const x=q[0]+Math.sin(yaw)*k,z=q[2]+Math.cos(yaw)*k;
   const handle=(s)=>new THREE.Vector3(x+Math.cos(yaw)*.24*s,q[1]-.08,z-Math.sin(yaw)*.24*s);
   applyStretcherCrewPose(g,handle(-1),handle(1));
  }
 }
 clear(){
  this.damageDebris?.dispose();this.damageDebris=null;this.damageHealth=null;
  for(const g of this.rescueCrew){resetRoomAvatarPose(g);disposeCharacter(g);g.removeFromParent();}
  this.rescueCrew=[];
  removeVehicleContactShadow(this.contactShadow);this.contactShadow=null;this.shadowPrepared=false;this.shadowModel=null;
  if(this.driver)disposeCharacter(this.driver);this.driver=null;this.driverSignature=null;this.driverPoseKey=null;
  for(const module of this.interiorModules.values())disposeHospitalModule(module);
  if(this.interiorArchitectureCuts){
   this.interiorArchitectureCuts.removeFromParent();this.interiorArchitectureCuts.geometry.dispose();
   this.interiorArchitectureCuts.material.map.dispose();this.interiorArchitectureCuts.material.dispose();
   this.interiorArchitectureCuts=null;
  }
  this.station?.removeFromParent();this.truck?.removeFromParent();this.interiorModules.clear();this.interiorArchitecture.clear();this.interiorArchitectureMeshes.clear();this.interiorVisible=false;this.interiorLights=[];this.interiorLightAnchors=[];this.interiorLightingActive=false;this.interiorLightAt=-Infinity;
  for(const mask of this.stationMasks.values())mask.dispose();
  disposeCockpit(this.vehicleModel?.cockpit);this.vehicleModel?.mixer.stopAllAction();for(const root of this.assetRoots)disposeServiceModel(root);this.assetRoots.clear();this.stationModels.clear();this.stationMasks.clear();this.stationSigns.clear();this.partMeshes.clear();this.modelStatus={};this.modelErrors={};this.retryModels.clear();this.vehicleModel=null;this.stationRow=null;this.stationDamageKey=null;
  this.damageSource=null;this.damageParts=null;this.damagePartsById=null;
  for(const r of this.owned)r.dispose?.();
  this.station=null;this.stationKey=null;this.truck=null;this.row=null;this.motion=new VehicleMotion();this.owned=[];this.wheels=[];this.beacon=null;this.ramp=null;this.renderPose=null;
 }
}

// Traffic signals are server-owned. Emissive meshes, no dynamic lights.
export class TrafficSignalView{
 constructor(scene,{originalOnly=false}={}){this.originalOnly=typeof window!=='undefined'||originalOnly;this.scene=scene;this.root=new THREE.Group();this.root.name='Traffic signals';this.items=new Map();this.impacts=new CurvedImpacts();this.damage={};this.fractures={};this.template=null;this.modelStatus='fallback';this.modelError='';this.loading=false;this.retryAt=0;if(this.originalOnly)return;this.geometry=new THREE.BoxGeometry(1,1,1);this.lens=new THREE.SphereGeometry(.115,10,6);this.pole=new THREE.CylinderGeometry(.065,.085,1,10);
  this.housing=new THREE.MeshStandardMaterial({color:0x202426,roughness:.82});this.metal=new THREE.MeshStandardMaterial({color:0x777e81,roughness:.75});
  this.on={};this.off={};for(const [state,color] of [['red',0xff2325],['yellow',0xffb72a],['green',0x2bea65]]){
   this.on[state]=new THREE.MeshStandardMaterial({color,emissive:color,emissiveIntensity:2.4,roughness:.35});
   this.off[state]=new THREE.MeshStandardMaterial({color,emissive:0x000000,emissiveIntensity:0,roughness:.8});this.off[state].color.multiplyScalar(.13);
  }
 }
 installOriginal(item){
  if(!this.template||item.original)return;
  const model=this.template.root.clone(true);model.name='Imported traffic signal';
  applyTrafficSignal(model,this.template,item.state);
  if(item.fallback)item.fallback.visible=false;item.root.add(model);item.original=model;
 }
 ensureModel(){
  if(typeof window==='undefined'||!this.items.size||this.template||this.loading||performance.now()<this.retryAt)return;
  this.loading=true;this.modelStatus='loading';
  streetModel('traffic-light').then(t=>{this.template=t;this.modelStatus='ready';this.modelError='';for(const item of this.items.values())this.installOriginal(item);this.applyImpacts();})
   .catch(e=>{this.modelStatus='fallback';this.modelError=String(e.message||e).slice(0,160);this.retryAt=performance.now()+30000;})
   .finally(()=>{this.loading=false;});
 }
 sync(rows){
  const seen=new Set();let created=false;
  for(const junction of rows||[])for(const arm of junction.arms||[]){
   if(!Array.isArray(arm.position)||!arm.position.every(Number.isFinite)||!Number.isFinite(arm.yaw))continue;
   const key=junction.id+':'+arm.id;seen.add(key);let item=this.items.get(key);
   if(!item){
    created=true;
    const root=new THREE.Group();root.name='Ampel '+key;root.position.set(...arm.position);root.rotation.y=arm.yaw;
    const fallback=this.originalOnly?null:new THREE.Group(),lenses={};
    if(fallback){root.add(fallback);
    solid(fallback,this.metal,[0,1.52,0],[1,3.04,1],this.pole);
    solid(fallback,this.housing,[0,3.14,.055],[.36,.96,.29],this.geometry);
    for(const [i,state] of ['red','yellow','green'].entries()){
     const lens=new THREE.Mesh(this.lens,this.off[state]);lens.position.set(0,3.43-i*.29,.222);lens.scale.z=.45;fallback.add(lens);lenses[state]=lens;
     solid(fallback,this.housing,[0,3.51-i*.29,.235],[.26,.035,.23],this.geometry);
    }
    }
    this.root.add(root);item={root,fallback,lenses,state:null,original:null};this.items.set(key,item);
   }
   item.root.position.set(...arm.position);item.root.rotation.set(0,arm.yaw,arm.hp===0?Math.PI*.48:0,'YXZ');
   if(item.state!==arm.state){item.state=arm.state;for(const [name,lens] of Object.entries(item.lenses))lens.material=name===arm.state?this.on[name]:this.off[name];if(item.original)applyTrafficSignal(item.original,this.template,item.state);}
   this.installOriginal(item);
  }
  for(const [key,item] of this.items)if(!seen.has(key)){this.impacts.delete('signal:'+key);item.root.removeFromParent();this.items.delete(key);}
  if(this.items.size){if(this.root.parent!==this.scene)this.scene.add(this.root);}
  else this.root.removeFromParent();
  this.ensureModel();if(created)this.applyImpacts();
 }
 setDamage(damage={},fractures={}){this.damage=damage;this.fractures=fractures;this.applyImpacts();}
 applyImpacts(){
  for(const [key,item] of this.items){
   const id='signal:'+key,hp=this.damage[id]??100;
   if(!this.fractures[id]||hp>=100||!hp){this.impacts.delete(id);continue;}
   this.impacts.set(id,item.root,meshSources(item.original||item.fallback),this.fractures[id],hp,.09,.4);
  }
 }
 step(player,radius){for(const item of this.items.values())item.root.visible=Math.hypot(item.root.position.x-player.x,item.root.position.z-player.z)<radius+15;}
 clear(){this.impacts.clear();for(const item of this.items.values())item.root.removeFromParent();this.items.clear();this.root.removeFromParent();}
}
// Cheap ground-conforming shadow generated once per car and updated with its
// exact interpolated display pose. Never increase the static sun map rate.
export function makeVehicleContactShadow(width=1.95,length=4.8){
 const n=48,pixels=new Uint8Array(n*n*4);
 for(let j=0;j<n;j++)for(let i=0;i<n;i++){
  const x=Math.abs((i+.5)/n*2-1),z=Math.abs((j+.5)/n*2-1);
  const d=Math.hypot(Math.max(0,x-.53)/.47,Math.max(0,z-.72)/.28);
  // Soft penumbra under the floor pan, sharper contact at each tyre.
  const v=Math.max(0,1-d),tire=Math.max(0,1-((x-.59)/.19)**2-((z-.47)/.16)**2);
  const a=Math.min(1,.82*v*v*(3-2*v)+.48*tire*tire);
  const k=(j*n+i)*4;pixels[k]=pixels[k+1]=pixels[k+2]=255;pixels[k+3]=Math.round(230*a);
 }
 const texture=new THREE.DataTexture(pixels,n,n,THREE.RGBAFormat);
 texture.minFilter=texture.magFilter=THREE.LinearFilter;texture.needsUpdate=true;
 const geometry=new THREE.PlaneGeometry(width*1.50,length*1.28,4,8);geometry.rotateX(-Math.PI/2);
 const local=geometry.attributes.position.array.slice();
 const material=new THREE.MeshBasicMaterial({color:0x101514,map:texture,transparent:true,opacity:.50,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2});
 const mesh=new THREE.Mesh(geometry,material);
 mesh.name='Smooth vehicle contact shadow';mesh.castShadow=false;mesh.receiveShadow=false;mesh.frustumCulled=false;mesh.renderOrder=2;mesh.userData.noImpact=true;
 return {mesh,local,texture};
}
export function updateVehicleContactShadow(shadow,root,terrain,night=0,terrainRevision=0){
 const {mesh,local}=shadow;
 const x=root.position.x,z=root.position.z,yaw=root.rotation.y;
 let sample=shadow.sample;
 // Reuse only an exact pose/terrain match. Never quantize moving coordinates
 // or ignore a terrain edit. A flat moving road also avoids a buffer upload.
 if(!sample||sample.x!==x||sample.z!==z||sample.yaw!==yaw||sample.terrain!==terrain||sample.revision!==terrainRevision){
  const ground=terrainHeight(terrain,x,z);
  sample=shadow.sample={x,z,yaw,terrain,revision:terrainRevision,ground,
   wet:terrainWater(terrain,x,z)>Math.max(0,ground+.03),projected:false};
 }
 mesh.visible=root.visible&&!sample.wet&&root.position.y-sample.ground<8.;
 if(!mesh.visible)return;
 if(!sample.projected){
  const c=Math.cos(yaw),s=Math.sin(yaw),attr=mesh.geometry.attributes.position;
  mesh.position.set(x,0,z);mesh.rotation.set(0,yaw,0);
  let changed=false;
  for(let i=0;i<attr.count;i++){
   const dx=local[i*3],dz=local[i*3+2],px=x+c*dx+s*dz,pz=z-s*dx+c*dz;
   const height=Math.fround(terrainHeight(terrain,px,pz)+.11);
   if(attr.getY(i)!==height){attr.setY(i,height);changed=true;}
  }
  if(changed)attr.needsUpdate=true;
  sample.projected=true;
 }
 // Suspension height and day/night opacity remain live at display cadence.
 mesh.material.opacity=(.78-.55*bounded(night,0,1))*Math.exp(-Math.max(0,root.position.y-sample.ground-.085)*.48);
}
function removeVehicleContactShadow(shadow){
 if(!shadow)return;shadow.mesh.removeFromParent();shadow.mesh.geometry.dispose();shadow.mesh.material.dispose();shadow.texture.dispose();
}
// One bounded textured decal batch and one bounded particle batch for all
// tires. The authoritative wheel mode/material controls the effect; renderer
// never infers a skid from steering keys or brake lamps.
const TIRE_HARD=new Set(['asphalt','street','paving','yard','parking']);
const TIRE_LOOSE=new Set(['grass','dirt','gravel','path']);
const PACKED_SNOW=new THREE.Color(0x536579);
// Share the existing tire particle draw call. Traffic cannot displace the
// player's wake, even if a whole queue starts moving at once.
const DRY_SLOTS=256,DRIVER_SPRAY=160,TRAFFIC_SPRAY=VEHICLE_PARTICLES-DRY_SLOTS-DRIVER_SPRAY;
const TRACK_LIFT={asphalt:.106,street:.032,paving:.086,yard:.066,parking:.096,gravel:.089,dirt:.080,path:.024,grass:.018};
const TRACK_TINT={
 asphalt:new THREE.Color(0x191918),street:new THREE.Color(0x191918),
 paving:new THREE.Color(0x292724),yard:new THREE.Color(0x292724),parking:new THREE.Color(0x292724),
 gravel:new THREE.Color(0x71624e),dirt:new THREE.Color(0x705038),path:new THREE.Color(0x705038),grass:new THREE.Color(0x575637)
};
function trackTexture(){
 // Two original procedural tread profiles in one small atlas. A soft
 // feathered edge prevents the geometric black-rectangle appearance.
 const size=64,data=new Uint8Array(size*size*4);
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const soil=x>=32,u=((x%32)+.5)/32,edge=bounded(Math.min(u,1-u)*7,0,1);
  const grain=fxNoise(x*7+y*13),grooves=Math.pow(Math.abs(Math.sin(u*Math.PI*4)),.35);
  const tread=soil?(.56+.44*Math.sin(y*Math.PI/8+Math.abs(u-.5)*8)**2):.82+.18*grooves;
  const i=(y*size+x)*4;data[i]=data[i+1]=data[i+2]=255;
  data[i+3]=Math.round(255*edge*tread*(.76+.24*grain));
 }
 const tex=new THREE.DataTexture(data,size,size,THREE.RGBAFormat);
 tex.minFilter=tex.magFilter=THREE.LinearFilter;tex.wrapT=THREE.RepeatWrapping;tex.needsUpdate=true;
 return tex;
}
export function tireContactPoints(row,root){
 const [w,,l]=vehicleSize(row),yaw=root.rotation.y,c=Math.cos(yaw),s=Math.sin(yaw);
 const pitch=row.bodyPhysics?root.rotation.x:0,roll=row.bodyPhysics?root.rotation.z:0;
 const cp=Math.cos(pitch),sp=Math.sin(pitch),cr=Math.cos(roll),sr=Math.sin(roll);
 const fitted=row.collisionShape?.wheelPoints;
 const local=Array.isArray(fitted)&&fitted.length===4?fitted:[[-w*.40,-l*.34],[w*.40,-l*.34],[-w*.40,l*.34],[w*.40,l*.34]];
 return local.map(([x,z])=>[root.position.x+c*cr*x+s*(sp*sr*x+cp*z),root.position.z-s*cr*x+c*(sp*sr*x+cp*z)]);
}
export function tireRollingSpeed(row,i,fallback=0){
 return Number.isFinite(row?.wheelRoll?.[i])?row.wheelRoll[i]:fallback;
}
export class BrakeTrails{
 constructor(scene,capacity=2048,turbulence=null){
  this.turbulence=turbulence;this.scene=scene;this.capacity=capacity;this.cursor=0;this.count=0;this.samples=new Map();
  this.positions=new Float32Array(capacity*18);this.colors=new Float32Array(capacity*24);
  this.uvs=new Float32Array(capacity*12);this.birth=new Float32Array(capacity*6);this.clock={value:0};this.snowCover={value:0};
  this.geometry=new THREE.BufferGeometry();
  for(const [name,arr,size] of [['position',this.positions,3],['color',this.colors,4],['uv',this.uvs,2],['trackBirth',this.birth,1]])this.geometry.setAttribute(name,new THREE.BufferAttribute(arr,size).setUsage(THREE.DynamicDrawUsage));
  this.geometry.setDrawRange(0,0);this.texture=trackTexture();
  this.material=new THREE.MeshBasicMaterial({color:0xffffff,map:this.texture,vertexColors:true,transparent:true,opacity:.76,depthWrite:false,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-3,polygonOffsetUnits:-3});
  this.material.onBeforeCompile=shader=>{
   shader.uniforms.trackClock=this.clock;shader.uniforms.trackSnow=this.snowCover;
   shader.vertexShader='attribute float trackBirth; varying float vTrackBirth;\n'+shader.vertexShader;
   shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvTrackBirth=trackBirth;');
   shader.fragmentShader='uniform float trackClock,trackSnow; varying float vTrackBirth;\n'+shader.fragmentShader;
   // Negative birth times tag packed snow, which fills in more quickly
   // than rubber marks and disappears with the ground cover.
   shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
    bool snowMark=vTrackBirth<0.0;
    float age=trackClock-(snowMark?-1.0-vTrackBirth:vTrackBirth);
    diffuseColor.a*=snowMark?smoothstep(0.0,.22,trackSnow)*(1.0-smoothstep(8.0,22.0,age)):1.0-smoothstep(24.0,45.0,age);
    if(diffuseColor.a<0.008)discard;`);
  };
  this.mesh=new THREE.Mesh(this.geometry,this.material);this.mesh.name='Pooled textured tire tracks';this.mesh.frustumCulled=false;this.mesh.renderOrder=2;this.mesh.userData.noImpact=true;scene.add(this.mesh);
  this.particles=null;this.particleCursor=0;this.particlePool=Array.from({length:DRY_SLOTS},()=>({age:99,life:0}));
  this.sprayPool=[];this.driverCursor=0;this.trafficCursor=0;this.sprayUntil=0;
 }
 emit(a,b,terrain,width,strength,surface='asphalt',snow=false){
  const dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz);
  if(length<.025||length>3.5||!TRACK_TINT[surface])return false;
  const nx=-dz/length*width/2,nz=dx/length*width/2;
  const corners=[[a[0]+nx,a[1]+nz],[a[0]-nx,a[1]-nz],[b[0]+nx,b[1]+nz],[b[0]-nx,b[1]-nz]];
  for(const p of corners){
   p[2]=terrainHeight(terrain,p[0],p[1]);
   if(terrainWater(terrain,p[0],p[1])>Math.max(0,p[2]+.025))return false;
  }
  const slot=this.cursor++%this.capacity;let offset=slot*18,rgba=slot*24,uv=slot*12,birth=slot*6;
  const alpha=bounded(strength,.04,1.),tint=snow?PACKED_SNOW:TRACK_TINT[surface],soil=snow||TIRE_LOOSE.has(surface),u0=soil?.52:.02,u1=soil?.98:.48;
  const v0=(a[0]*.37+a[1]*.29)%1,v1=v0+length/.55;
  for(const i of [0,1,2,2,1,3]){
   const [x,z,y]=corners[i];this.positions[offset++]=x;this.positions[offset++]=y+TRACK_LIFT[surface];this.positions[offset++]=z;
   this.colors[rgba++]=tint.r;this.colors[rgba++]=tint.g;this.colors[rgba++]=tint.b;this.colors[rgba++]=alpha;
   this.uvs[uv++]=i%2?u1:u0;this.uvs[uv++]=i<2?v0:v1;this.birth[birth++]=snow?-1-this.clock.value:this.clock.value;
  }
  this.count=Math.min(this.capacity,this.count+1);this.geometry.setDrawRange(0,this.count*6);
  for(const [name,size] of [['position',18],['color',24],['uv',12],['trackBirth',6]]){
   const attr=this.geometry.attributes[name];attr.addUpdateRange(slot*size,size);attr.needsUpdate=true;
  }
  return true;
 }
 particle(point,terrain,surface,strength,root,speed,spark=false,rubber=false){
  this.particles??=vehicleParticleBatch(this.scene,false,this.turbulence);
  const seed=this.particleCursor++,p=this.particlePool[seed%this.particlePool.length],dust=TIRE_LOOSE.has(surface);
  p.age=0;p.life=rubber?.35+fxNoise(seed+3)*.32:spark?.16+fxNoise(seed+3)*.20:(dust?1.1:1.55)+fxNoise(seed+3)*.65;p.seed=seed;p.dust=dust;p.spark=spark;p.rubber=rubber;
  p.x=point[0];p.z=point[1];p.y=terrainHeight(terrain,p.x,p.z)+.13;
  const yaw=root.rotation.y,spread=(fxNoise(seed+5)-.5)*.8;
  p.vx=Math.sin(yaw)*Math.min(3,Math.abs(speed)*.12)+Math.cos(yaw)*spread;
  p.vz=Math.cos(yaw)*Math.min(3,Math.abs(speed)*.12)-Math.sin(yaw)*spread;
  p.strength=strength;p.size=.22+fxNoise(seed+7)*.18;
  p.tint=surface==='grass'?[.40,.38,.28]:dust?[.54,.41,.29]:[.67,.67,.67];
  if(spark){p.tint=[1.,.62,.12];p.size=.035+fxNoise(seed+7)*.04;p.vx*=2.5;p.vz*=2.5;}
  if(rubber){p.tint=[.09,.085,.075];p.size=.035+fxNoise(seed+7)*.085;p.y+=.20;p.vx+=(fxNoise(seed+11)-.5)*5.;p.vz+=(fxNoise(seed+13)-.5)*5.;}
 }
 burst(row,root,terrain,slots){
  const points=tireContactPoints(row,root);
  for(const slot of slots)for(let i=0;i<8;i++)this.particle(points[slot],terrain,'asphalt',1.,root,row.speed||0,false,true);
 }
 spray(point,ground,yaw,wheel,speed,lag,force,amount,powder,wind,night,own,drops){
  this.particles??=vehicleParticleBatch(this.scene,false,this.turbulence);
  const c=Math.cos(yaw),s=Math.sin(yaw),side=wheel%2?1:-1,dir=speed<0?-1:1;
  // Emit along the distance travelled since the last visual update. Once
  // released the wake stays in world space, including through turns.
  const trail=speed*lag+dir*.08,light=1-.56*night;
  drops=drops&&fxNoise((own?this.driverCursor:this.trafficCursor)+71)<.52;
  for(let j=0;j<(drops?2:1);j++){
   const seq=own?this.driverCursor++:this.trafficCursor++;
   const slot=own?seq%DRIVER_SPRAY:DRIVER_SPRAY+seq%TRAFFIC_SPRAY;
   const p=this.sprayPool[slot]??={},seed=seq*11+wheel;
   const drop=j===1,spread=side*(.35+fxNoise(seed)*(drop?2.15:1.15))*(.45+force);
   const back=dir*(.55+fxNoise(seed+1)*2.1)*(.5+force)*(drop?1.55:1);
   p.born=this.clock.value;p.seed=(drop?1:-1)*(1+seed%8192);p.drop=drop;p.powder=powder;
   p.x=point[0]+s*trail+c*side*.05;p.z=point[1]+c*trail-s*side*.05;
   p.size=drop?(powder?.046:.022)+fxNoise(seed+4)*.022:(.58+.27*fxNoise(seed+4))*(.64+.42*force);
   p.y=ground+(drop?.16:.085+.32*p.size);
   p.vx=s*back+c*spread+wind*(drop?.12:.72);p.vz=c*back-s*spread;
   p.vy=(drop?1.3+fxNoise(seed+2)*2:.78+fxNoise(seed+2)*.67)*(.45+.65*force);
   p.life=drop?2*p.vy/9.81:(powder?.49:.38)+fxNoise(seed+3)*.28;
   p.expand=(powder?1.05:1.35)*(.45+.65*force);
   // Less dense performance profiles retain a visible mist behind the tires.
   p.alpha=amount*(drop?.67:powder?.36:.30);p.light=light*(drop?1:powder?.94:.89);
   this.sprayUntil=Math.max(this.sprayUntil,this.clock.value+p.life);
  }
 }
 advance(dt,weather=null){
  dt=bounded(dt,0,.1);this.clock.value+=dt;this.snowCover.value=weather?.cover||0;
  if(!this.particles)return;
  const batch=this.particles,prior=batch.count;batch.count=0;
  batch.material.uniforms.rise.value=this.clock.value*.18%1;
  for(const p of this.particlePool){
   if(p.age>=p.life)continue;
   p.age+=dt;if(p.age>=p.life)continue;
   const f=p.age/p.life;
   p.x+=p.vx*dt;p.z+=p.vz*dt;p.y+=(p.rubber?2.2-5.8*f:p.spark?.65-1.6*f:p.dust?.36:.68)*dt;
   const alpha=(p.rubber?.95:p.spark?.95:p.dust?.30:.40)*p.strength*(1-f)**1.55;
   fxParticle(batch,p.x,p.y,p.z,p.spark||p.rubber?p.size:p.size+f*(p.dust?1.05:1.35),alpha,...p.tint,p.seed);
  }
  if(this.clock.value<this.sprayUntil)for(const p of this.sprayPool){
   if(!p)continue;
   const t=this.clock.value-p.born;if(t>=p.life)continue;
   const f=t/p.life,k=p.light;
   const y=p.y+t*(p.vy-(p.drop?4.905*t:0)),size=p.drop?p.size:p.size+p.expand*f;
   const alpha=p.alpha*(1-f)*(p.drop?1+f:1-.56*f);
   fxParticle(batch,p.x+p.vx*t,y,p.z+p.vz*t,size,alpha,k*(p.powder?.93:.79),k*(p.powder?.97:.91),k,p.seed);
  }
  if(!batch.count&&!prior)return;
  batch.geometry.setDrawRange(0,batch.count);batch.points.visible=batch.count>0;
  if(batch.count)for(const attr of Object.values(batch.attrs)){attr.clearUpdateRanges();attr.addUpdateRange(0,batch.count*attr.itemSize);attr.needsUpdate=true;}
 }
 step(row,root,terrain,speed,dt=0,view=null,distance=0,own=false,night=0){
  if(excavatorRow(row)||row.towed||row.airborne||
     ['sinking','submerged','flooded','exploded'].includes(row.condition)||row.hp===0){this.samples.delete(row.id);return;}
  const v=Math.abs(speed),weather=view?.weather,low=view?.performance?.reflections===false;
  const radius=low?32:52,near=own?1:bounded((radius-distance)/(.70*radius),0,1);
  const cover=weather?.cover||0,frost=Math.max(cover,.22*(weather?.snow||0));
  const wet=Math.max(weather?.wetness||0,.62*(weather?.rain||0))*(1-cover);
  const moisture=bounded(wet+frost,0,1),rolling=v>.55&&moisture>.025&&near>0;
  // AI cars may omit the detailed wheel simulation. Only their weather
  // wake may default to pavement. Never infer a skid from speed.
  const detailed=Array.isArray(row.wheelSkid)&&row.wheelSkid.length===4;
  if(!detailed&&!rolling){this.samples.delete(row.id);return;}
  const sheltered=rolling&&view?.weatherShelter?.height(root.position.x,root.position.z)>root.position.y+1.35;
  const exposed=rolling&&!sheltered,packed=exposed&&cover>.1;
  const surfaces=row.wheelSurface||Array(4).fill(row.skidRoad===true||exposed?'asphalt':null);
  if(!exposed&&(!detailed||!surfaces.some((surface,i)=>TIRE_HARD.has(surface)&&row.wheelBurst?.[i]&&v>2.||TIRE_LOOSE.has(surface)&&v>1.2||
     (TIRE_HARD.has(surface)||TIRE_LOOSE.has(surface))&&Math.max(row.wheelSkid[i]||0,row.wheelSpin?.[i]||0)>.10))){
   this.samples.delete(row.id);return;
  }
  const points=tireContactPoints(row,root),[w]=vehicleSize(row),width=bounded(w*.105,.16,.28);
  const old=this.samples.get(row.id),same=old&&old.spawn===row.spawnSeq;
  const active=[],strength=[],stamped=[],emission=[],sprayCarry=exposed?[]:null;
  for(let i=0;i<4;i++){
   const surface=surfaces[i],hard=TIRE_HARD.has(surface),loose=TIRE_LOOSE.has(surface);
   const p=points[i],ground=terrainHeight(terrain,p[0],p[1]);
   const contact=row.wheelContact?.[i]!==false&&(hard||loose)&&terrainWater(terrain,p[0],p[1])<=Math.max(0,ground+.025);
   const skid=contact?bounded(Number(row.wheelSkid?.[i])||0,0,1):0,spin=contact?bounded(Number(row.wheelSpin?.[i])||0,0,1):0;
   const trailing=(i>=2)===(speed>=0);
   if(exposed&&contact&&dt>0&&v>1.4){
    const force=bounded((v-1.4)/19+.31*Math.max(skid,spin),0,1);
    const amount=near*Math.sqrt(moisture*force)*(loose&&!packed?.63:1);
    const rate=(trailing?58:21)*amount*(low?(own?.79:.58):1)*(own?1:.57);
    const carry=(same?old.sprayCarry?.[i]:null)??(i*.37%1);
    const n=carry+dt*rate;sprayCarry[i]=n%1;
    for(let j=0;j<Math.min(4,Math.floor(n));j++){
     this.spray(p,ground,root.rotation.y,i,speed,(sprayCarry[i]+j)/rate,force,amount*(low?1.38:1),
      frost>wet,weather.wind||0,night,own,!low&&(own||distance<19));
    }
   }
   // Soft ground receives a light rolling impression, not black rubber.
   const imprint=loose&&v>1.2?bounded(v/18,.10,surface==='grass'?.24:.38):0;
   const bare=!!row.wheelBurst?.[i],power=bare?0:Math.max(skid,spin);
   // Stamp one pair of grooves on snow, avoiding double-darkening when
   // the rear tires follow the fronts. Locked wheels dig a darker track.
   strength[i]=packed?(trailing?.62*cover+.38*power:.35*power):hard?power:Math.max(imprint,power*.85);
   active[i]=contact&&strength[i]>=.10;
   stamped[i]=false;emission[i]=0;
   const continuous=same&&old.packed===packed&&old.active[i]&&old.surfaces[i]===surface;
   if(active[i]&&continuous){
    const from=old.points[i],distance=Math.hypot(p[0]-from[0],p[1]-from[1]);
    stamped[i]=old.stamped[i]&&distance<.28;
    if(distance<(packed?(own?.28:.78):.20))points[i]=from;
    else if(distance<=3.5)this.emit(from,p,terrain,width,(old.strength[i]+strength[i])*.5,surface,packed);
   }
   // A stationary driven wheel can leave a small burnout patch, once
   // per contact episode. Never stack a new black rectangle each frame.
   if(active[i]&&spin>.18&&v<1.2&&!stamped[i]){
    const yaw=root.rotation.y,dx=Math.sin(yaw)*.16,dz=Math.cos(yaw)*.16;
    stamped[i]=this.emit([p[0]+dx,p[1]+dz],[p[0]-dx,p[1]-dz],terrain,width,power,surface,packed);
   }
   if(dt>0&&contact&&bare&&hard&&v>2.){
    const n=(same?old.emission[i]:0)+dt*12*bounded(v/10,.25,1.);
    emission[i]=n-Math.floor(n);
    for(let j=0;j<Math.min(2,Math.floor(n));j++)this.particle(p,terrain,surface,.85,root,speed,true);
   }else if(dt>0&&contact){
    const intensity=(hard?power:Math.max(power,Math.min(.48,v/25)))*(sheltered?1:1-.96*moisture);
    if(intensity>.12){
     const n=(same?old.emission[i]:0)+dt*(hard?14:18)*intensity;
     const count=Math.min(3,Math.floor(n));emission[i]=n-Math.floor(n);
     for(let j=0;j<count;j++)this.particle(p,terrain,surface,intensity,root,speed);
    }
   }
  }
  if(active.some(Boolean)||emission.some(Boolean)||sprayCarry?.length)this.samples.set(row.id,{points,active,strength,surfaces,stamped,emission,packed,sprayCarry,spawn:row.spawnSeq});
  else this.samples.delete(row.id);
 }
 forget(id){this.samples.delete(id);}
 dispose(){
  this.mesh.removeFromParent();this.geometry.dispose();this.material.dispose();this.texture.dispose();this.samples.clear();
  if(this.particles){this.particles.points.removeFromParent();this.particles.geometry.dispose();this.particles.material.dispose();this.particles=null;}
 }
}
export function createTaxiParking(parking){
 if(!parking||!Number.isFinite(parking.yaw)||!Number.isFinite(parking.ground)||
    ![parking.position,parking.size,...(parking.bounds||[])].every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite))||parking.bounds?.length!==2)return null;
 const root=new THREE.Group();root.name='Workshop taxi bay';
 const ground=new THREE.MeshStandardMaterial({color:0x56595a,roughness:.96}),geometry=new THREE.BoxGeometry(1,1,1);
 const [b,s]=parking.bounds,[width,,length]=parking.size;
 // One flat apron includes the entire connection to the road. Exact box
 // corners avoid stretched rounded edges or a seam beneath the taxi.
 solid(root,ground,[b[0]+s[0]/2,parking.ground+.045,b[2]+s[2]/2],[s[0],parking.size[1],s[2]],geometry).name='Taxi paved access';
 const marks=new THREE.Group();marks.name='Taxi parking markings';marks.position.set(parking.position[0],parking.ground,parking.position[2]);marks.rotation.y=parking.yaw;root.add(marks);
 const side=width/2-.4,back=length/2-.55;
 for(const x of [-side,side])solid(marks,colors.taxi,[x,.089,0],[.09,.012,back*2],geometry);
 solid(marks,colors.taxi,[0,.089,back],[side*2,.012,.09],geometry);
 solid(marks,colors.chrome,[side+.2,.75,back],[.085,1.5,.085],geometry);
 solid(marks,colors.taxi,[side+.2,1.52,back],[.62,.30,.07],geometry);
 for(const z of [-.038,.038])solid(marks,taxiLabelMaterial(),[side+.2,1.52,back+z],[.58,.26,.004],geometry);
 root.userData.parkingMaterial=ground;root.userData.parkingGeometry=geometry;
 return root;
}
// Current collision rows are indexed once, outside the render loop. The
// conservative guard stops predicted presentation at solid contacts; only the
// host may break a wall, push another car or award collision damage.
// Lights care only about the nearest car. Full sorting + temporary arrays
// on every rendered frame do not change the result (ties keep map order).
export function nearestHeadlightCar(cars,own,player,originalOnly=false){
 const occupied=cars.get(own);if(occupied)return occupied;
 let nearest=null,best=Infinity;
 for(const actor of cars.values()){
  if(actor.root.visible===false||(actor.row?.hp??100)<=0||actor.row?.towed||actor.row?.kind==='excavator'||(originalOnly&&!actor.model?.nativeLights))continue;
  const dx=actor.root.position.x-player.x,dz=actor.root.position.z-player.z,d2=dx*dx+dz*dz;
  if(d2<best){best=d2;nearest=actor;}
 }
 return nearest;
}
// The local, complete rig can be used immediately, including while offline.
// This GLB contains the windowed body and one centred, reusable tyre mesh.
async function fitSchoolBus(model,proxy){
 const {root,wheels}=model;
 const {scene}=await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  .loadAsync('/assets/polyhaven/vehicles/school-bus.glb?v=59f9c1f65806');
 const body=scene.getObjectByName('shell'),wheel=scene.getObjectByName('wheel');
 if(model.released||model.progressPrepare||model.damagePrepared||!body?.isMesh||!wheel?.isMesh){
  disposeServiceModel(scene);
  if(!body?.isMesh||!wheel?.isMesh)throw Error('Missing school bus body or wheel');
  return false;
 }
 for(const mesh of [body,wheel]){
  mesh.receiveShadow=true;
  root.userData.ownedMaterials.add(mesh.material);
  for(const tex of Object.values(mesh.material))if(tex?.isTexture)root.userData.ownedTextures.add(tex);
  mesh.userData.vehicleOwnedGeometry=true;
 }
 body.name='School bus body';
 root.add(body);proxy.removeFromParent();
 proxy.traverse(o=>{if(o.userData.vehicleOwnedGeometry)o.geometry.dispose();});
 for(const {spin,pivot} of wheels){
  spin.clear();
  // Preserve the GLB node's quantization transform below the spin axis.
  // Only the first wheel owns the shared geometry for disposal.
  const part=wheel.clone();part.userData.vehicleOwnedGeometry=pivot===wheels[0].pivot;
  if(pivot.position.x<0)part.rotateY(Math.PI);
  spin.add(part);
 }
 return true;
}
export function publicShuttleModel(row){
 const root=new THREE.Group(),proxy=new THREE.Group();root.name='Schulbus · Linie 1';root.add(proxy);
 const owned=root.userData.ownedMaterials=new Set();root.userData.ownedTextures=new Set();
 const mat=(name,color,opts={})=>{const m=new THREE.MeshStandardMaterial({name,color,roughness:.48,...opts});owned.add(m);return m;};
 const paint=mat('Bus body',0xffb519,{metalness:.1}),black=mat('Rubber trim',0x181e23),
  seat=mat('Seat vinyl',0x3c5355),silver=mat('Wheel hub',0x9ca7aa,{metalness:.6}),
  glass=mat('Bus window',0x52768b,{transparent:true,opacity:.38,depthWrite:false,roughness:.1}),
  head=mat('Headlights',0xffeed0,{emissive:0xffeed0}),rear=mat('Tail lights',0xd82927,{emissive:0xf12b24}),
  blink=mat('Indicator',0xff9911,{emissive:0xff9911});
 const add=(m,p,s,g=box)=>solid(root,m,p,s,g);
 const shell=(m,p,s)=>solid(proxy,m,p,s,coarseBox);
 shell(paint,[0,1.05,1.08],[1.91,.91,2.96]);
 shell(paint,[-.20,1.05,-.91],[1.49,.91,1.08]);
 shell(paint,[0,.97,-1.92],[1.88,.84,1.31]);
 shell(black,[0,.47,-2.49],[1.95,.26,.24]);
 shell(black,[0,.95,-2.565],[.82,.54,.06]);
 shell(paint,[0,2.29,.58],[1.94,.39,3.98]);
 shell(black,[0,.61,2.52],[1.96,.21,.17]);
 // Interior, glazing, lamps and route boards are shared across both bodies.
 add(black,[0,.60,.64],[1.81,.12,3.63]);
 add(black,[0,2.18,.55],[1.82,.045,3.80]);
 add(black,[0,1.33,-1.30],[1.77,.19,.28],coarseBox);
 add(glass,[0,1.72,-1.373],[1.84,.60,.024]).rotation.x=.20;
 add(glass,[0,1.75,2.512],[1.76,.51,.024]).rotation.x=-.11;
 add(black,[0,1.75,2.525],[.045,.54,.05]).rotation.x=-.11;
 add(paint,[-.958,.899,-.81],[.055,1.088,.85]);
 add(glass,[-.945,1.72,-.81],[.027,.69,.85]);
 add(black,[-.952,1.43,-.81],[.044,.055,.85]);
 add(black,[-.99,1.27,-.55],[.028,.044,.18]);
 for(const y of [.96,.688])add(black,[-.988,y,-.81],[.024,.065,.84]);
 for(const side of [-1,1]){
  const x=side*.95;
  for(const z of [-1.34,-.36,.55,1.52,2.42])shell(paint,[x,1.8,z],[.06,.73,.11]);
  for(const y of [.96,1.21,1.44])shell(black,[x,y,1.07],[.04,.04,2.84]);
  add(glass,[side*.935,1.76,1.04],[.028,.53,2.62]);
  add(black,[side*.953,1.765,1.04],[.028,.022,2.58]);
  add(black,[side*.987,1.75,-1.43],[.18,.034,.037]);
  add(black,[side*1.082,1.79,-1.43],[.114,.254,.078],coarseBox);
  for(const z of [.12,.99,1.90,...(side<0?[-.82]:[])]){
   add(seat,[side*.52,1.04,z],[.63,.13,.48],coarseBox);
   add(seat,[side*.52,1.34,z+.23],[.63,.68,.118],coarseBox);
   add(black,[side*.52,.82,z],[.36,.38,.28]);
  }
  add(black,[side*.748,.78,-2.575],[.298,.188,.041],coarseBox);
  add(head,[side*.67,.783,-2.594],[.132,.135,.043],coarseBox);
  add(blink,[side*.814,.78,-2.602],[.094,.14,.035],coarseBox);
  add(rear,[side*.76,.87,2.561],[.155,.162,.055],coarseBox);
  add(blink,[side*.76,1.065,2.566],[.15,.095,.047],coarseBox);
  for(const x of [.46,.687]){
   add(black,[side*x,2.21,2.491],[.194,.192,.053],coarseBox);
   add(rear,[side*x,2.21,2.516],[.15,.146,.039],coarseBox);
  }
 }
 if(typeof document!=='undefined'){
  const canvas=document.createElement('canvas');canvas.width=384;canvas.height=96;
  const c=canvas.getContext('2d');c.fillStyle='#ffb414';c.fillRect(0,0,384,96);c.fillStyle='#15191a';
  c.strokeStyle=c.fillStyle;c.lineWidth=7;c.strokeRect(4,4,376,88);
  c.font='900 62px sans-serif';c.textAlign='center';c.textBaseline='middle';c.fillText('SCHOOL BUS',192,51,354);
  const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;
  root.userData.ownedTextures.add(texture);
  const board=mat('School bus sign',0xffffff,{map:texture,emissive:0xffbe50,emissiveMap:texture,emissiveIntensity:.21});
  add(board,[0,2.245,-1.457],[.65,.216,.04]).rotation.y=Math.PI;
  add(board,[0,2.218,2.498],[.714,.188,.037]);
 }
 // Two linked leaves fold together on the kerb side at scheduled stops.
 const near=new THREE.Group(),far=new THREE.Group();root.add(near);near.add(far);
 near.name='Bus entrance';
 near.position.set(.946,1.198,-1.219);far.position.z=.40;
 for(const leaf of [near,far]){
  for(const z of [.022,.378])solid(leaf,black,[0,0,z],[.054,1.74,.044]);
  for(const y of [-.836,0,.836])solid(leaf,paint,[0,y,.2],[.05,.07,.35]);
  solid(leaf,glass,[0,0,.2],[.018,1.63,.33]);batchVehicleMeshes(leaf);
 }
 add(black,[.79,.325,-.82],[.36,.07,.82]);
 const wheels=[];
 for(const x of [-.804,.804])for(const z of [-1.935,1.274]){
  // A fixed arch liner keeps the hollow chassis closed when the tyre steers.
  add(black,[x*.77,.50,z],[.10,1.3,1.3],coarseTire);
  const pivot=new THREE.Group(),spin=new THREE.Group();pivot.name='Wheel pivot';pivot.position.set(x,.42,z);root.add(pivot);pivot.add(spin);
  solid(spin,black,[0,0,0],[1.4,1.22,1.22],coarseTire);solid(spin,silver,[0,0,0],[1.44,1.2,1.2],coarseHub);
  wheels.push({pivot,spin,front:z<0,slot:(z<0?0:2)+(x<0?0:1)});
 }
 batchVehicleMeshes(proxy);batchVehicleMeshes(root);
 const driver={position:[-.52,.61,-.82],hip:[-.52,1.1,-.82],eye:[-.52,1.78,-.97],scale:1,roof:2.16,cabinRoof:2.16,wheel:[-.52,1.38,-1.19],wheelRadius:.18,
  busPassenger:{position:[.52,.61,.12],hip:[.52,1.1,.12],eye:[.52,1.78,-.04],scale:1,cabinRoof:2.16,passenger:true}};
 driver.rearBusSeats=[-.52,.52].map(x=>({...driver.busPassenger,
  position:[x,.61,.99],hip:[x,1.1,.99],eye:[x,1.78,.83]}));
 const model={root,wheels,wheelRadius:.42,driver,publicShuttle:true,nativeLights:{head:new Set([head]),rear:new Set([rear]),blink:new Set([blink])},
  foldDoor(open,dt){
   const angle=THREE.MathUtils.damp(near.rotation.y,open?1.47:0,9,dt);
   near.rotation.y=angle;far.rotation.y=-2*angle;
  }};
 model.foldDoor(row.busAtStop,1);
 if(typeof window!=='undefined')model.ready=fitSchoolBus(model,proxy).catch(error=>{
  console.warn('Schulbus bleibt im vereinfachten Modell',error);return false;
 });
 return model;
}
function municipalTruckModel(row){
 const model=row.fireEngine?createFireEngine(0,carEnvironment):createRepairTruck(carEnvironment);
 model.suspensionRig=wheelSuspensionRig(model.root,model.wheels.map(w=>w.node));
 model.cockpit=createCockpitRig(model.root,model.driver,model.steering);
 // The truck has an inclined column. Lower its steering rim in first
 // person so it cannot hide the central speed display.
 model.cockpit.column.y-=.086;
 return model;
}
export class TrafficView{
 constructor(scene,{streaming=false,originalOnly=false}={}){this.originalOnly=typeof window!=='undefined'||originalOnly;this.scene=scene;this.cars=new Map();this.departed=new Map();this.time=0;this.parking=null;this.headlights=null;this.streaming=streaming;this.performance=null;this.loadPending=0;this.nextLoadAt=0;this.planAt=-Infinity;this.planProfile=null;this.planOwn=null;this.driverLoadAt=-Infinity;this.fireFX=null;this.brakeTrails=null;this.service=new VehicleServiceView(scene,false,{originalOnly:this.originalOnly});this.medical=new VehicleServiceView(scene,true,{originalOnly:this.originalOnly});this.signals=new TrafficSignalView(scene,{originalOnly:this.originalOnly});}
 get usesPhysicsWorker(){return this.streaming&&typeof window!=='undefined';}
 physicsClient(){return this.workerPhysics??=new VehiclePhysicsClient();}
 setPrediction(packet,received=performance.now()){
  if(this.usesPhysicsWorker){
   if(!packet&&!this.workerPhysics?.packet)return;
   const client=this.physicsClient();
   const rows=[...this.cars.values()].map(a=>a.row);
   for(const service of [this.service,this.medical])if(service.row&&!this.cars.has(service.row.id))rows.push(service.row);
   // Only the data required by collision queries crosses the thread boundary.
   client.snapshot(packet,received,rows.map(({id,kind,assetModel,position,yaw,pitch,roll,bodyPhysics,collisionShape,width,height,length,towed})=>({id,kind,assetModel,position,yaw,pitch,roll,bodyPhysics,collisionShape,width,height,length,towed})));
   return;
  }
  this.prediction??=new LocalVehiclePrediction();this.prediction.push(packet,received);
 }
 setDriveInput(id,payload,now=performance.now()){
  if(this.usesPhysicsWorker){if(id||this.workerPhysics)this.physicsClient().input(id,payload,now);return;}
  this.prediction??=new LocalVehiclePrediction();this.prediction.setInput(id,payload,now);
 }
 setPredictionObstacles(rows,roads=[]){
  // Walking/observing must not continually clone a complete collision scene
  // into an idle vehicle worker. Retain the newest geometry and prepare it
  // only when the local player actually drives a vehicle.
  this.predictionRows=rows;
  if(!this.usesPhysicsWorker)this.preparePredictionGeometry();
  if(this.predictionRoadSource!==roads){
   this.predictionRoadSource=roads;const key=JSON.stringify(roads);
   if(this.predictionRoadSignature!==key){this.predictionRoadSignature=key;this.predictionRoads=roads;}
  }
 }
 preparePredictionGeometry(position=null){
  const rows=this.predictionRows;if(!rows)return false;
  const geometryKey=rows.spatial||rows;
  const region=this.usesPhysicsWorker&&rows.spatial&&position?predictionRegion(position):null;
  if(this.predictionGeometryKey!==geometryKey||this.predictionRegionKey!==region||!this.predictionObstacles){
   this.predictionGeometryKey=geometryKey;this.predictionRegionKey=region;
   if(this.usesPhysicsWorker){
    this.physicsClient().geometry(rows,position);
    this.predictionObstacles={leafCount:0,queryCount:0,exactCount:0};
   }else{this.predictionObstacles=new PredictionObstacles(rows,rows.spatial);this.prediction?.invalidateReplay();}
   this.predictionIndexBuilds=(this.predictionIndexBuilds||0)+1;
  }
  return true;
 }
 predictionFrame(now,id,role){
  const prediction=this.prediction,client=this.workerPhysics;
  this.workerBlocked=false;
  if(!id||role==='passenger'||!this.terrain)return null;
  if(this.usesPhysicsWorker?client?.packet?.vehicleId!==id:prediction?.packet?.vehicleId!==id)return null;
  if(!this.preparePredictionGeometry(this.usesPhysicsWorker?client.packet.state.position:null))return null;
  if(this.predictionStation!==this.service.stationRow||this.predictionHospital!==this.medical.stationRow||!this.predictionForecourts){
   this.predictionStation=this.service.stationRow;this.predictionHospital=this.medical.stationRow;
   const courts=[];
   for(const station of [this.service.stationRow,this.medical.stationRow])for(const part of station?.parts||[])if(part.id?.endsWith(':forecourt')){const [p,s]=part.bounds;courts.push([p[0],p[2],s[0],s[2]]);}
   const signature=JSON.stringify(courts);
   if(signature!==this.predictionCourtSignature){this.predictionCourtSignature=signature;this.predictionForecourts=courts;}
  }
  if(!this.predictionSurfaces||this.predictionTerrain!==this.terrain||this.predictionTerrainRevision!==this.terrainRevision||this.predictionRoadsKey!==this.predictionRoads||this.predictionParking!==this.parkingRow||this.predictionSurfaceCourts!==this.predictionForecourts){
   this.predictionTerrain=this.terrain;this.predictionTerrainRevision=this.terrainRevision;this.predictionRoadsKey=this.predictionRoads;this.predictionParking=this.parkingRow;this.predictionSurfaceCourts=this.predictionForecourts;
   if(this.usesPhysicsWorker){
    client.environment(this.terrain,this.predictionRoads,this.parkingRow,this.predictionForecourts);
    this.predictionSurfaces=true;
   }else{
    prediction.invalidateReplay();
    this.predictionSurfaces=new PredictionSurfaces(this.terrain,this.predictionRoads,this.parkingRow);
    for(const court of this.predictionForecourts)this.predictionSurfaces.rect(court,'yard');
   }
  }
  if(this.usesPhysicsWorker){
   const result=client.frame(now,id);
   this.workerBlocked=!!result?.blocked;
   const stats=client.stats;
   if(stats){this.predictionObstacles.leafCount=stats.leaves;this.workerPhysicsMs=stats.ms;this.workerPhysicsQueries=stats.queries;this.workerPhysicsExact=stats.exact;this.workerContactReuses=stats.contactReuses;}
   return result?.pose||null;
  }
  const rows=[...this.cars.values()].map(a=>a.row);
  for(const service of [this.service,this.medical])if(service.row&&!this.cars.has(service.row.id))rows.push(service.row);
  const blocked=predictionCollisionGuard(this.predictionObstacles,rows,id);
  return prediction.frame(now,{terrain:(x,z)=>terrainHeight(this.terrain,x,z),water:(x,z)=>terrainWater(this.terrain,x,z),surfaces:this.predictionSurfaces,blocked});
 }
 syncParking(parking){
  const key=parking?JSON.stringify(parking):null;if(key===this.parkingKey)return;
  this.parkingRow=parking;
  if(this.parking){this.parking.userData.parkingMaterial.dispose();this.parking.userData.parkingGeometry.dispose();this.parking.removeFromParent();}
  this.parking=createTaxiParking(parking);this.parkingKey=key;
  if(this.parking)this.scene.add(this.parking);
 }
 ensureEffects(){
  if(this.fireFX)return;
  this.fireFX=new VehicleFireEffects(this.scene,(x,z)=>terrainHeight(this.terrain,x,z));
  const lightRoot=new THREE.Group();lightRoot.name='Nearest traffic headlights';this.scene.add(lightRoot);
  this.headlightGlows=new GroundLightBatch(lightRoot,64);this.headlightColour=new THREE.Color(0xffedce);
  this.headlights={root:lightRoot,lights:[-1,1].map(()=>{
   const l=new THREE.SpotLight(0xfff0da,0,58,.345,.62,1.55);l.castShadow=false;l.visible=this.streaming;lightRoot.add(l,l.target);return l;
  })};
 }
 sync(rows,departed=[],trafficTime=null,received=performance.now()){
  // New authoritative traffic poses can change the local swept-contact result.
  this.prediction?.invalidateReplay();
  if(rows?.length)this.ensureEffects();
  const seen=new Set();
  for(const r of rows||[]){
   if(!KINDS.has(r.kind)||!r.position?.every(Number.isFinite)||!Number.isFinite(r.yaw))continue;
   if(r.kind==='excavator'&&(!excavatorRow(r)||!vehicleSize(r).every(v=>Number.isFinite(v)&&v>.1&&v<=12)))continue;
   seen.add(r.id);let a=this.cars.get(r.id);
   if(!a){
    const root=new THREE.Group();root.name='Traffic '+r.id;root.position.set(...r.position);root.rotation.y=r.yaw;this.scene.add(root);
    const municipal=r.fireEngine||r.kind==='road-truck',localBus=r.publicBus;
    const model=localBus?publicShuttleModel(r):municipal?municipalTruckModel(r):this.originalOnly||r.kind==='tank'||excavatorRow(r)?{root:new THREE.Group(),wheels:[],wheelRadius:.34}:this.streaming?coarseVehicle(r):fallback(r);root.add(model.root);
    root.worldRenderClass='Fahrzeuge';a={root,model,row:r,phase:0,contactShadow:null,lights:this.originalOnly||r.kind==='tank'||excavatorRow(r)||municipal?null:lamps(root),lod:this.originalOnly?-1:this.streaming?2:-1,assetKey:!this.originalOnly&&this.streaming?'coarse':null,wanted:null,pending:false,driver:null,signature:'',motion:new VehicleMotion(),requestedLod:-1};
    if(municipal||localBus)Object.assign(a,{assetKey:r.kind,loadStatus:'ready',lod:0});
    this.cars.set(r.id,a);
   }
   if(r.crash&&r.crash.seq!==a.row.crash?.seq&&r.spawnSeq===a.row.spawnSeq){
    a.hitAt=a.lastImpactAt=received;
   }
   a.row=r;a.receivedAt=received;a.fxSeed??=this.cars.size;a.avatarKey=r.avatar?JSON.stringify(r.avatar)+(r.specialDriver?'|event':'')+(r.maintenanceService?'|maintenance':'')+((r.police||r.fireEngine)&&r.driverSlot!=null?'|player':''):'';a.motion.push(r,trafficTime,received);
   // A seat can empty between visual updates, even while the vehicle is
   // culled. Retire the occupant before the on-foot snapshot is rendered.
   // Keep the old driver available for takeDriver until the next step.
   if(a.driver&&a.signature!==a.avatarKey){a.driver.visible=false;a.visualAt=null;}
   const passengerKey=r.passengerAvatar?JSON.stringify([r.passengerSlot,r.passengerAvatar]):r.eventPassenger?JSON.stringify(r.eventPassenger):'';
   if(passengerKey!==a.passengerKey){
    if(a.passenger)disposeCharacter(a.passenger);
    a.passenger=null;a.passengerKey=passengerKey;a.passengerPoseKey=null;a.visualAt=null;
   }
   if(a.busRiders||r.busPassengers?.length){
    // Retire each passenger individually when the server puts the same
    // person back on the pavement, including when this bus is culled.
    const previous=a.busRiders||[];
    a.busRiders=(r.busPassengers||[]).map(row=>previous.find(p=>p.row.slot===row.slot)||{row});
    for(const p of previous)if(p.root&&!a.busRiders.includes(p))disposeCharacter(p.root);
    if(a.busRiders.length!==previous.length)a.visualAt=null;
   }
   const escortKey=r.custodySide&&r.escortAvatar?JSON.stringify(r.escortAvatar):'';
   if(escortKey!==a.escortKey){
    if(a.escort)disposeCharacter(a.escort);
    a.escort=null;a.escortKey=escortKey;a.escortPoseKey=null;a.visualAt=null;
   }
  }
  for(const [id,a] of this.cars)if(!seen.has(id)){this.brakeTrails?.forget(id);this.remove(a);this.cars.delete(id);}
  const gone=new Set();
  for(const d of departed||[]){
   gone.add(d.id);let e=this.departed.get(d.id);
   if(!e){
    const car=this.cars.get(d.id),signature=JSON.stringify(d.avatar);
    // Transfer the already loaded seated NPC to the pavement, not a new
    // procedural character. Restore its standing rig and full height.
    let root=null;
    if(this.streaming&&car?.driver&&car.signature===signature){
     root=car.driver;car.driver=null;car.signature='';car.driverPoseKey=null;
     resetRoomAvatarPose(root);root.scale.setScalar(1);
    }
    root??=createCharacter(d.avatar,this.streaming?{lowDetail:true,legacyOnly:true,villageNpc:true}:{});
    root.position.set(...d.position);root.rotation.set(0,d.yaw,0);root.visible=true;
    this.scene.add(root);e={root,poseAt:-Infinity,poseElapsed:0};this.departed.set(d.id,e);
   }
   e.row=d;
  }
  for(const [id,e] of this.departed)if(!gone.has(id)){disposeCharacter(e.root);this.departed.delete(id);}
 }
 rebuildPedestrianVehicleIndex(){
  // Animated NPCs query nearby cars multiple times per frame. Bin the
  // *rendered* vehicle poses once after presentation; keep the exact fitted
  // collision hull test below for the remaining nearby candidates.
  const bins=this.pedestrianCarBins??(this.pedestrianCarBins=new Map());
  bins.clear();
  const cell=8;
  for(const a of this.cars.values()){
   if(a.row.towed)continue;
   const p=a.root.position,[w,h,l]=vehicleSize(a.row);
   const tilted=!!a.row.bodyPhysics&&(Math.abs(a.root.rotation.x)>.001||Math.abs(a.root.rotation.z)>.001);
   const reach=tilted?Math.hypot(w,h,l)+Math.abs(vehicleBase(a.row))+.36:Math.hypot(w,l)/2+.36;
   const x0=Math.floor((p.x-reach)/cell),x1=Math.floor((p.x+reach)/cell);
   const z0=Math.floor((p.z-reach)/cell),z1=Math.floor((p.z+reach)/cell);
   for(let x=x0;x<=x1;x++)for(let z=z0;z<=z1;z++){
    const key=x+':'+z,items=bins.get(key);
    if(items)items.push(a);else bins.set(key,[a]);
   }
  }
 }
 pedestrianBlocked(position,height=1.6){
  const [x,y,z]=position;
  const cars=this.pedestrianCarBins?this.pedestrianCarBins.get(Math.floor(x/8)+':'+Math.floor(z/8))||[]:this.cars.values();
  for(const a of cars){
   const p=a.root.position,[w,h,l]=vehicleSize(a.row),base=p.y+vehicleBase(a.row);
   // Reject distant cars before allocating a pose or transforming a hull.
   const tilted=!!a.row.bodyPhysics&&(Math.abs(a.root.rotation.x)>.001||Math.abs(a.root.rotation.z)>.001);
   const reach=tilted?Math.hypot(w,h,l)+Math.abs(vehicleBase(a.row))+.36:Math.hypot(w,l)/2+.36;
   if(a.row.towed||(!tilted&&(y+height<=base||y+.015>=base+h))||Math.abs(x-p.x)>reach||Math.abs(z-p.z)>reach)continue;
   if(vehicleBlocked([{...a.row,position:p.toArray(),yaw:a.root.rotation.y,pitch:a.root.rotation.x,roll:a.root.rotation.z}],x,y,z,height))return true;
  }
  for(const v of [this.service,this.medical]){
   if(v.renderPose&&v.row&&vehicleBlocked([{...v.row,...v.renderPose}],x,y,z,height))return true;
  }
  return false;
 }
 takeDriver(id,avatar,ejection=false){
  const car=this.cars.get(id);
  if(!car?.driver||(ejection&&!car.driverNpc)||car.signature!==JSON.stringify(avatar))return null;
  // The patrol partner and driver can share an appearance. A returning
  // officer's driverCar reference cannot vacate an occupied driver seat.
  if(car.row.police&&car.row.npc&&car.row.avatar)return null;
  const root=car.driver;car.driver=null;car.signature='';car.driverPoseKey=null;
  resetRoomAvatarPose(root);root.removeFromParent();root.scale.setScalar(1);
  root.rotation.set(0,0,0);root.visible=true;root.userData.villageNpc=true;
  return root;
 }
 remove(a){if(a.busRiders)for(const p of a.busRiders)if(p.root)disposeCharacter(p.root);removeVehicleContactShadow(a.contactShadow);if(a.waterRipple){a.waterRipple.removeFromParent();a.waterRipple.geometry.dispose();a.waterRipple.material.dispose();}if(a.driver)disposeCharacter(a.driver);if(a.escort)disposeCharacter(a.escort);if(a.passenger)disposeCharacter(a.passenger);releaseModel(a.model);a.root.removeFromParent();if(a.lights){a.lights.head.dispose();a.lights.rear.dispose();for(const m of a.lights.blink)m.dispose();}}
 planDetails(player,own,now,scoped=false){
  const profile=this.performance;
  if(!this.streaming||!profile)return;
  if(this.planProfile===profile&&this.planOwn===own&&this.planScoped===scoped&&now-this.planAt<300)return;
  this.planAt=now;this.planProfile=profile;this.planOwn=own;this.planScoped=scoped;
  const ranked=[...this.cars.values()].map(a=>({a,d:Math.hypot(a.root.position.x-player.x,a.root.position.z-player.z)}))
   .sort((a,b)=>(a.a.row.id===own?-1000:a.d-(a.a.requestedLod===0?3:0))-(b.a.row.id===own?-1000:b.d-(b.a.requestedLod===0?3:0)));
  let inspect=!own;
  for(const {a,d} of ranked){
   const lod=residentVehicleLod(a,scoped&&d<320?Math.min(d,105):d,a.row.id===own,inspect);
   if(lod===0)inspect=false;
   if(a.requestedLod!==lod){a.requestedLod=lod;a.requestedSince=now;}
  }
 }
 load(a,lod,preparing=false){
  if(a.model.publicShuttle||a.model.fireEngine||a.model.repairTruck)return;
  if(a.row.kind==='tank')lod=Math.min(1,lod);
  const model=a.row.assetModel,wanted=(model||a.row.kind)+':'+lod,now=performance.now();
  // Explicitly permit a same-author LOD0 -> LOD1 transition after exiting.
  // Never discard the displayed original until the replacement is ready.
  const downgrade=this.streaming&&(isPremium(model)||a.row.kind==='tank')&&a.lod===0&&lod>0;
  if(this.streaming&&importedVehicleSatisfied(a,lod)&&!downgrade)return;
  if(downgrade&&now-(a.requestedSince??now)<3000)return;
  if(a.pending||typeof document==='undefined')return;
  if(this.streaming){
   // The loading screen still serializes jobs, without the in-game 1.8 s pause.
   if(this.loadPending>=1||(!preparing&&now<this.nextLoadAt)||a.retryKey===wanted&&now<(a.retryAt||0))return;
  }else if(a.wanted===wanted)return;
  a.wanted=wanted;a.pending=true;a.loadStatus='loading';a.loadError='';this.loadPending++;
  (async()=>{
   if(a.row.kind==='tank'){
    const level=Math.min(1,lod),titan=await createTitan(level,{residentLod:a.model.titan?a.lod:-1});
    const alive=()=>this.cars.get(a.row.id)===a&&a.wanted===wanted&&!(downgrade&&a.requestedLod===0);
    await prepareImportedWorldModel(titan.root,this.scene,alive);
    if(!alive()){
     titan.dispose();
     if(downgrade&&a.model.titan)a.loadStatus='ready';
     return;
    }
    const {root}=titan,materials=new Set();
    root.traverse(n=>{if(n.isMesh)for(const m of [].concat(n.material))materials.add(m);});
    root.userData.ownedMaterials=materials;
    releaseModel(a.model);
    a.model={root,titan,wheels:[],wheelRadius:.5,nativeLights:{head:new Set(),rear:new Set(),blink:new Set()}};
    a.root.add(root);a.lod=titan.lod;a.assetKey='titan-x01:'+titan.lod;a.shadow=null;
    a.loadStatus='ready';a.loadError=titan.warning;
    a.retryKey=titan.lod!==level?wanted:null;a.retryAt=a.retryKey?performance.now()+30000:0;return;
   }
   if(excavatorRow(a.row)){
    const t=await excavatorTemplate(a.row);
    if(this.cars.get(a.row.id)!==a||a.wanted!==wanted)return;
    const m=createImportedVehicle(t,a.row);
    await prepareImportedWorldModel(m.root,this.scene,()=>this.cars.get(a.row.id)===a&&a.wanted===wanted);
    if(this.cars.get(a.row.id)!==a||a.wanted!==wanted){releaseModel(m);return;}
    releaseModel(a.model);a.model=m;a.root.add(m.root);a.lod=1;a.assetKey='excavator:'+a.row.assetHash;a.shadow=null;
    a.loadStatus='ready';a.retryKey=null;a.retryAt=0;return;
   }
   const order=lod===0?[0,1,2]:lod===1?[1,0,2]:[2,1,0];
   const premiumOrder=lod===0?[0,1]:[1,0];
   // A selected premium car must never turn into a different vehicle type.
   // Far away prefer its own optimized mesh; without LOD1 keep the cheap
   // distance silhouette until it is close enough for the verified LOD0.
   const candidates=isPremium(model)
    ?(lod===2?[1]:premiumOrder).map(level=>[model,level,true])
    :this.originalOnly?[]:order.map(level=>[a.row.kind,level,false]);
   for(const [kind,level,premium] of candidates){
    const key=(premium?'premium:':'legacy:')+kind+':'+level;
    // Keep an existing imported model while attempting a better one. In
    // particular, never replace an original premium model with a legacy GLB.
    if(a.assetKey===key){
     if(downgrade){a.retryKey=wanted;a.retryAt=performance.now()+30000;}
     break;
    }
    if(this.streaming&&a.model.premium&&!premium)break;
    const t=await template(kind,level,premium);
    if(this.cars.get(a.row.id)!==a||a.wanted!==wanted)return;
    if(!t)continue;
    // The player may have entered this car while its lighter LOD loaded.
    if(downgrade&&a.requestedLod===0){a.loadStatus='ready';a.loadError=null;return;}
    const m=createImportedVehicle(t,a.row,level);
    const alive=()=>this.cars.get(a.row.id)===a&&a.wanted===wanted&&!(downgrade&&a.requestedLod===0);
    if(this.streaming){
     try{await prepareVehicleBatches(m,a.row,alive);}catch(error){restoreVehicleBatches(m);console.warn('Vehicle batching fallback:',error?.message||error);}
    }
    await prepareImportedWorldModel(m.root,this.scene,alive);
    if(this.cars.get(a.row.id)!==a||a.wanted!==wanted){releaseModel(m);return;}
    if(downgrade&&a.requestedLod===0){releaseModel(m);a.loadStatus='ready';a.loadError=null;return;}
    releaseModel(a.model);a.model=m;a.root.add(m.root);a.lod=level;a.assetKey=key;a.shadow=null;
    if(a.lights)a.lights.root.visible=false;
    break;
   }
   if(this.cars.get(a.row.id)!==a||a.wanted!==wanted)return;
   if(!importedVehicleSatisfied(a,lod)){
    const available=isPremium(model)?await premiumFiles():null;
    if(this.cars.get(a.row.id)!==a||a.wanted!==wanted)return;
    const distanceOnly=lod===2&&available?.has(model+'-lod0-png.glb')&&!available.has(model+'-lod1-png.glb');
    a.loadStatus=distanceOnly&&!this.originalOnly?'distance':'fallback';
    a.loadError=distanceOnly?'Entfernungsdarstellung (LOD1 fehlt)':'Originalmodell nicht verfügbar: '+(model||a.row.kind);
    a.retryKey=wanted;a.retryAt=performance.now()+30000;
   }else{a.loadStatus='ready';if(downgrade&&a.lod===0){a.retryKey=wanted;a.retryAt=performance.now()+30000;}else{a.retryKey=null;a.retryAt=0;}}
  })().catch(error=>{
   a.loadStatus=a.row.kind==='tank'&&a.model.titan?'ready':'fallback';a.loadError=String(error?.message||error).slice(0,320);
   a.retryKey=wanted;a.retryAt=performance.now()+30000;
   console.warn('Vehicle import',a.row.kind,a.loadError);
  }).finally(()=>{a.pending=false;this.loadPending=Math.max(0,this.loadPending-1);this.nextLoadAt=performance.now()+1800;});
 }
 orderedCars(player,own){
  // Compute each distance once, not twice per sort comparison.
  const ranked=this.rankScratch??(this.rankScratch=[]);let i=0;
  for(const a of this.cars.values()){
   const item=ranked[i]??(ranked[i]={a:null,d:0});
   item.a=a;item.d=a.row.id===own?-1e6:Math.hypot(a.root.position.x-player.x,a.root.position.z-player.z);i++;
  }
  ranked.length=i;ranked.sort((a,b)=>a.d-b.d);
  const out=this.orderScratch??(this.orderScratch=[]);out.length=i;
  for(let j=0;j<i;j++)out[j]=ranked[j].a;
  return out;
 }
 step(dt,player,own,first,night,now=performance.now(),scoped=false,role=null){
  beginVehicleDamageFrame(now);beginSeatFitFrame(now);
  this.visualApplied=0;this.visualSkipped=0;
  this.time+=dt;const t=1-Math.exp(-dt*10);let ownPose=null;this.planDetails(player,own,now,scoped);
  const ownMotion=this.cars.get(own)?.motion||(own==='tow-service'?this.service.motion:own==='ambulance'?this.medical.motion:null);
  let predicted=null;
  const predictionStart=performance.now();
  const obstacleCalls=this.predictionObstacles?.queryCount??0,exactCalls=this.predictionObstacles?.exactCount??0;
  try{predicted=this.predictionFrame(now,own,role);this.predictionError=null;}catch(error){this.predictionError=String(error?.message||error);this.prediction?.invalidateReplay();}
  this.predictionLastMs=performance.now()-predictionStart;
  this.predictionPeakMs=Math.max(this.predictionPeakMs||0,this.predictionLastMs);
  this.predictionQueries=(this.predictionObstacles?.queryCount??0)-obstacleCalls;
  this.predictionExact=(this.predictionObstacles?.exactCount??0)-exactCalls;
  const driver=role!=='passenger';
  const blocked=this.usesPhysicsWorker?this.workerBlocked:this.prediction?.blocked;
  // The passenger's camera rides the same adaptive, monotonic clock as
  // the vehicle. Only a driver may predict beyond confirmed server poses.
  const ownSample=driver?ownMotion?.driverFrame(now,predicted,blocked):ownMotion?.frame(now,true);
  this.ownRenderMode=!driver?'Mitfahrt':ownMotion?.driverContact?'Kontakt':predicted?(this.usesPhysicsWorker?'Physics-Worker':'lokal'):'Server'+(this.predictionError||this.workerPhysics?.error?' (Fallback)':'');
  // Remote actors share a short confirmed interpolation clock. The local
  // driver alone gets bounded input prediction, never remote NPC authority.
  const sharedTime=driver&&Number.isFinite(ownMotion?.offset)?now-ownMotion.offset-160:ownSample&&Number.isFinite(ownMotion?.playhead)?ownMotion.playhead:null;
  this.presentationTime=Number.isFinite(sharedTime)?sharedTime/1000:null;
  // Prioritize the occupied vehicle, then the nearest upcoming real model.
  const ordered=this.streaming?this.orderedCars(player,own):this.cars.values();
  const loading=g=>g?.userData.realisticStatus==='loading';
  let driverBusy=this.streaming&&([...this.cars.values()].some(a=>loading(a.driver)||loading(a.passenger)||loading(a.escort)||a.busRiders?.some(p=>loading(p.root)))||
   [...this.departed.values()].some(e=>loading(e.root)));
  const promoteDriver=root=>{
   if(!this.streaming||driverBusy||typeof window==='undefined'||now-this.driverLoadAt<1800)return;
   const u=root.userData;
   if(u.realistic||u.realisticStatus==='loading'||now<(u.realisticRetryAt||0))return;
   prepareRealistic(root,u.character,CHARACTER_OPTIONS);driverBusy=true;this.driverLoadAt=now;
  };
  this.service.step(player,dt,now,this.time,scoped,own==='tow-service',first,sharedTime,own==='tow-service'?ownSample:null,night);
  this.medical.step(player,dt,now,this.time,scoped,own==='ambulance',first,sharedTime,own==='ambulance'?ownSample:null,night,!!own);
   for(const v of [this.service,this.medical]){
    if(v.contactShadow)v.contactShadow.mesh.visible=false;
    if(!v.truck||!v.renderPose||!v.truck.visible)continue;
    if(v.shadowModel!==v.vehicleModel||!v.shadowPrepared){
     v.shadowPrepared=true;v.shadowModel=v.vehicleModel;v.truck.traverse(o=>{if(o.isMesh)o.castShadow=false;});
    }
    if(!v.contactShadow){v.contactShadow=makeVehicleContactShadow(v.row.width||2.5,v.row.length||6.6);this.scene.add(v.contactShadow.mesh);}
    updateVehicleContactShadow(v.contactShadow,v.truck,this.terrain,night,this.terrainRevision);
    if(v.row.id===own&&v.row.phase==='manual'){const p=v.renderPose,r=v.row;ownPose={...r,x:p.position[0],y:p.position[1],z:p.position[2],yaw:p.yaw,speed:p.speed,rpm:p.rpm??r.rpm,gear:p.gear??r.gear,engineLoad:p.engineLoad??r.engineLoad,slip:p.slip??r.slip,wheelSurface:p.wheelSurface??r.wheelSurface,wheelSkid:p.wheelSkid??r.wheelSkid,wheelSpin:p.wheelSpin??r.wheelSpin,wheelLock:p.wheelLock??r.wheelLock,wheelRoll:p.wheelRoll??r.wheelRoll,dashboardActive:!!v.vehicleModel?.cockpit?.display?.mesh.visible,eye:v.vehicleModel?.driverSeat?.eye||[-.58,1.95,-r.length*.22],pitch:p.pitch||0,roll:p.roll||0,airborne:!!p.airborne,verticalSpeed:p.verticalSpeed||0};}
    if(this.streaming&&this.terrain){
     const distance=Math.hypot(v.truck.position.x-player.x,v.truck.position.z-player.z);
     this.brakeTrails??=new BrakeTrails(this.scene,2048,this.fireFX?.turbulence);
     this.brakeTrails.step({...v.row,...v.renderPose},v.truck,this.terrain,v.renderPose.speed||0,dt,this,distance,v.row.id===own,night);
    }
   }
  this.signals.step(player,scoped?345:this.performance?.carRadius||190);
  for(const a of ordered){
   const r=a.row,pose=r.id===own?ownSample:a.motion.frame(now,false,sharedTime);
    const target=(this.targetScratch??(this.targetScratch=new THREE.Vector3())).set(...(pose?.position||r.position));
   if(pose||a.root.position.distanceTo(target)>12)a.root.position.copy(target);else a.root.position.lerp(target,r.id===own?1-Math.exp(-dt*22):t);
   if(pose)a.root.rotation.y=pose.yaw;else a.root.rotation.y+=angleDelta(a.root.rotation.y,r.yaw)*(r.id===own?1-Math.exp(-dt*22):t);
   const truck=this.service.renderPose;
   const attached=towedVehiclePose(truck,r.id,pose?.serviceState??r.serviceState);
   if(attached){
    a.root.position.set(...attached.position);
    a.root.rotation.set(attached.pitch||0,attached.yaw,attached.roll||0,'YXZ');
   }
   const dist=Math.hypot(a.root.position.x-player.x,a.root.position.z-player.z);
   const profile=this.performance,visualInterval=vehicleVisualInterval(dist,r.id===own,profile,scoped);
   const visualModel=a.model.root?.uuid||a.assetKey||r.kind;
   const visualDue=visualInterval===0||a.visualModel!==visualModel||now-(a.visualAt??-Infinity)>=visualInterval;
   const visualElapsed=visualDue?Math.min(.15,Math.max(dt,(now-(a.visualAt??now))/1000)):0;
   a.root.visible=dist<(scoped?345:profile?.carRadius||190)||r.id===own;
   if(!a.root.visible){
    if(a.contactShadow)a.contactShadow.mesh.visible=false;
    if(a.waterRipple)a.waterRipple.visible=false;
   }
   if(a.root.visible){
    if(visualDue){this.visualApplied++;a.visualAt=now;a.visualModel=visualModel;}else this.visualSkipped++;
    // Off-screen actors retain their timeline but need no wheel-plane
    // queries or visual suspension solve. On-screen poses remain exact.
    if(visualDue&&!attached){
     const physical=pose?.bodyPhysics??r.bodyPhysics;
     const ground=physical||r.towed||['sinking','submerged','flooded'].includes(r.condition)
      ?{pitch:0,roll:0}:vehicleTerrainAttitude(this.terrain,a.root.position.x,a.root.position.z,a.root.rotation.y,r);
     a.root.rotation.order='YXZ';
     if(physical){a.root.rotation.x=pose?.pitch??r.pitch??0;a.root.rotation.z=pose?.roll??r.roll??0;}
     else{const visualT=1-Math.exp(-visualElapsed*10);a.root.rotation.x+=(ground.pitch+(pose?.pitch??r.pitch??0)-a.root.rotation.x)*visualT;a.root.rotation.z+=(ground.roll+(pose?.roll??r.roll??0)-a.root.rotation.z)*visualT;}
    }
    if(a.root.parent!==this.scene)this.scene.add(a.root);
    const lod=r.id===own?0:this.streaming&&profile?Math.max(0,a.requestedLod):dist<38?0:dist<90?1:2;
    // Don't start GLB parsing/cloning for passing cars that only briefly enter the budget.
    if(!this.streaming||r.id===own||now-(a.requestedSince??now)>=(lod===0?300:1000))this.load(a,lod);
    if(visualDue&&(!this.originalOnly||a.model.nativeLights))applyVehicleDamage(a.model,r);
    if(r.condition==='exploded'||a.model.blastPose){
     const [w,h]=vehicleSize(r);
     const age=Number.isFinite(r.explosionAge)?r.explosionAge+Math.max(0,now-a.receivedAt)/1000:Infinity;
     poseBlastWreck(a.model,r,age,w,a.model.driver?.roof??h);
    }
   }else{
    if(this.streaming&&a.model.premium&&a.lod===0&&a.requestedLod>0)this.load(a,a.requestedLod);
    if(a.root.parent===this.scene)a.root.removeFromParent();
    // Keep vehicle resources resident; an off-screen car is not rendered.
    if(a.driver&&a.signature!==a.avatarKey){
     disposeCharacter(a.driver);a.driver=null;a.signature='';a.driverPoseKey=null;
    }else if(a.driver)a.driver.visible=false;
    if(a.passenger)a.passenger.visible=false;
    if(a.busRiders)for(const p of a.busRiders)if(p.root)p.root.visible=false;
    if(a.escort)a.escort.visible=false;
    this.brakeTrails?.forget(r.id);a.visualAt=-Infinity;
    continue;
   }
   if(visualDue){
   if(a.contactShadow)a.contactShadow.mesh.visible=false;
   if(a.waterRipple)a.waterRipple.visible=false;
   if(this.streaming&&this.terrain){
    this.brakeTrails??=new BrakeTrails(this.scene,2048,this.fireFX?.turbulence);
    if(a.lastBurstFlags&&r.wheelBurst&&r.tireBurstSeq!==(a.lastBurstSeq??r.tireBurstSeq)){
     const slots=[0,1,2,3].filter(i=>r.wheelBurst[i]&&!a.lastBurstFlags[i]);
     if(slots.length&&dist<65)this.brakeTrails.burst(r,a.root,this.terrain,slots);
    }
    a.lastBurstFlags=r.wheelBurst?.slice();a.lastBurstSeq=r.tireBurstSeq;
    if(!attached&&(!this.originalOnly||a.model.nativeLights)){
     this.brakeTrails.step({...r,...pose},a.root,this.terrain,pose?.speed??r.speed??0,visualElapsed,this,dist,r.id===own,night);
    }else this.brakeTrails.forget(r.id);
   }
   if(a.model.titan){
    const rig=a.model.titan,p=a.root.position,yaw=a.root.rotation.y;
    if(rig.lastPosition){
     const turn=angleDelta(rig.lastYaw,yaw),mid=yaw-turn/2;
     const dx=p.x-rig.lastPosition.x,dz=p.z-rig.lastPosition.z;
     if(dx*dx+dz*dz<9&&Math.abs(turn)<.4){
      const travel=-dx*Math.sin(mid)-dz*Math.cos(mid);
      rig.update(travel-1.5*turn,travel+1.5*turn,visualElapsed);
     }
    }else rig.lastPosition=new THREE.Vector3();
    rig.lastPosition.copy(p);rig.lastYaw=yaw;
   }
   if(a.model.armRig){
    const rig=a.model.armRig,p=a.root.position,yaw=a.root.rotation.y;
    a.armAngles??=[0,0,0];for(let i=0;i<3;i++)a.armAngles[i]+=((r.armAngles?.[i]||0)-a.armAngles[i])*t;
    poseExcavator(rig,a.armAngles);
    // Use displayed travel, including standing pivots. Never spin against
    // an obstacle or replay a teleport after the actor was out of view.
    if(rig.lastPosition){
     const turn=angleDelta(rig.lastYaw,yaw),mid=yaw-turn/2;
     const dx=p.x-rig.lastPosition.x,dz=p.z-rig.lastPosition.z;
     if(dx*dx+dz*dz<.64&&Math.abs(turn)<.25)
      advanceExcavatorTracks(rig.tracks,-dx*Math.sin(mid)-dz*Math.cos(mid),turn);
    }else rig.lastPosition=new THREE.Vector3();
    rig.lastPosition.copy(p);rig.lastYaw=yaw;
   }
   a.wheelPhases??=[0,0,0,0];
   for(let i=0;i<4;i++)a.wheelPhases[i]=(a.wheelPhases[i]+(attached||r.towed?0:tireRollingSpeed(pose||r,i,pose?.speed??(Number(r.speed)||0)))*visualElapsed/(a.model.wheelRadius||.34))%(2*Math.PI);
   const steer=-(pose?.steerAngle??r.steerAngle??((pose?.steer??(r.steer||0))*(.57/(1+(Math.abs(pose?.speed??r.speed??0)/12)**1.5)+.035)));
   for(const w of a.model.wheels){
    const slot=w.slot??(w.front?0:2),phase=a.wheelPhases[slot];
    setWheelBurstVisual(w,r.wheelBurst?.[slot]);
    if(w.pivot){w.pivot.rotation.y=w.front?steer:0;w.spin.rotation.x=-phase;}
    else{
     const spin=(this.wheelSpinScratch??(this.wheelSpinScratch=new THREE.Quaternion())).setFromAxisAngle(w.axis,-phase);
     const q=(this.wheelPoseScratch??(this.wheelPoseScratch=new THREE.Quaternion())).copy(w.base).multiply(spin);
     if(w.front)q.premultiply((this.wheelSteerScratch??(this.wheelSteerScratch=new THREE.Quaternion())).setFromAxisAngle(w.parentUp,steer));
     w.node.quaternion.copy(q);
    }
   }
   if(a.model.publicShuttle)a.model.foldDoor(r.busAtStop,dt);
   poseSuspensionWheels(a.model.suspensionRig,attached?null:pose||r);
   poseCockpitSteering(a.model.cockpit,steer);
    updateCockpit(a.model.cockpit,r.id===own&&first&&driver,(r.hp??100)>0,pose?.speed??r.speed,night,pose?.rpm??r.rpm,pose?.gear??r.gear);
   // Moving cars must never leave a previous pose in the low-rate sun map.
    if(a.shadow!==false){a.shadow=false;a.root.traverse(o=>{if(o.isMesh)o.castShadow=false;});}
    if((!this.originalOnly||a.model.nativeLights)&&!attached&&!r.towed&&(r.id===own||dist<(profile?.shadowActorRadius||42)+12)){
     if(!a.contactShadow){const [w,,l]=vehicleSize(r);a.contactShadow=makeVehicleContactShadow(w,l);this.scene.add(a.contactShadow.mesh);}
     updateVehicleContactShadow(a.contactShadow,a.root,this.terrain,night,this.terrainRevision);
    }
   if(r.condition==='sinking'&&Number.isFinite(r.waterLevel)){
    if(!a.waterRipple){
     const geometry=new THREE.RingGeometry(.86,1,44);geometry.rotateX(-Math.PI/2);
     a.waterRipple=new THREE.Mesh(geometry,new THREE.MeshBasicMaterial({color:0xc2e3e1,transparent:true,opacity:.35,depthWrite:false,side:THREE.DoubleSide}));
     a.waterRipple.name='Sinking vehicle water ripple';a.waterRipple.renderOrder=4;this.scene.add(a.waterRipple);
    }
    const age=bounded((r.sinkAge||0)+Math.max(0,now-(a.receivedAt??now))/1000,0,4.5),scale=1.6+age*.95;
    a.waterRipple.position.set(a.root.position.x,r.waterLevel+.022,a.root.position.z);
    a.waterRipple.scale.set(scale,1,scale);a.waterRipple.material.opacity=.4*(1-age/4.5);a.waterRipple.visible=true;
   }
   const powered=(r.hp??100)>0;
   if(a.lights){a.lights.head.emissiveIntensity=powered?.08+night*2.5:0;a.lights.rear.emissiveIntensity=powered?(r.brake?2.6:.12+night*.6):0;
   for(let i=0;i<2;i++)a.lights.blink[i].emissiveIntensity=powered&&r.indicator===(i===0?-1:1)&&Math.sin(this.time*8)>0?2.3:powered?.04:0;}
   if(a.model.policeLights)updatePoliceLights(a.model.policeLights,r,this.time);
   if(a.model.fireEngine||a.model.repairTruck){
    // Retain the silhouette and warning lights at range. Skip interior
    // fittings and fine details without rebuilding the vehicle.
    a.model.detail.visible=r.id===own||scoped||dist<(a.model.detail.visible?68:58);
    if(a.model.fireEngine)updateFireEngine(a.model,r,this.time);
    else updateRepairTruck(a.model,r,this.time,visualElapsed);
   }
   if(a.model.nativeLights){
    const set=(materials,color,intensity)=>{for(const m of materials){if(!m.emissiveMap)m.emissive.setHex(color);else m.emissive.setHex(0xffffff);m.emissiveIntensity=intensity;}};
    set(a.model.nativeLights.head,0xffeed0,powered?.04+night*2.5:0);
    set(a.model.nativeLights.rear,0xff2414,powered?(r.brake?2.6:.12+night*.6):0);
    set(a.model.nativeLights.blink,0xff9911,powered?(r.indicator&&Math.sin(this.time*8)>0?1.8:.03):0);
    for(const m of a.model.root.userData.ownedMaterials||[])if(m.envMap)m.envMapIntensity=(.19+.68*(1-night))*(m.userData.automotiveReflection??1);
   }else if(a.model.root.userData.ownedPaint)a.model.root.userData.ownedPaint.envMapIntensity=.22+.50*(1-night);
   // Drivers in a distant cabin are not separate animated NPCs. Even a
   // nearby driver needs only one seated pose, not a full rig solve per frame.
   const driverRange=this.streaming?Math.max(24,profile?.driverRadius||24):70;
   const driverVisible=r.id===own||dist<driverRange+(a.driver?4:0);
   const driverNear=r.id===own||dist<driverRange+9;
   // Identity is stable across FPS tiers and the transition from NPC to
   // player driving. The actual GLB stays resident after the car moves away.
   const driverModelReady=!a.model.coarse&&(!this.originalOnly||!!a.model.nativeLights)&&(!excavatorRow(r)||!!a.model.driver);
   // Vehicle LOD swaps temporarily hide the seat but do not change who is
   // driving. Reuse an existing original rig instead of recreating a fallback.
   const signature=r.kind!=='tank'&&a.avatarKey&&(this.streaming&&a.driver||driverNear&&driverModelReady)&&(r.id!==own||!first||role==='passenger'||a.driver)?a.avatarKey:'';
   if(signature!==a.signature){
    if(a.driver)disposeCharacter(a.driver);a.driver=null;a.signature=signature;a.driverPoseKey=null;
    if(signature&&driverNear&&driverModelReady){a.driver=createCharacter(r.avatar,{...(this.streaming?{lowDetail:true,legacyOnly:true,villageNpc:true}:{villageNpc:!!(r.specialDriver||r.maintenanceService||(r.police||r.fireEngine)&&r.driverSlot==null)}),specialEvent:!!r.specialDriver});a.root.add(a.driver);}
    else if(signature)a.signature='';
   }
   if(a.driver){
    a.driverNpc=!!r.npc;
    a.driver.visible=driverVisible&&driverModelReady&&!(r.takeover&&r.takeover.age+Math.max(0,now-a.receivedAt)/1000<r.takeover.duration)&&!(r.id===own&&first&&role!=='passenger');
    if(driverNear&&driverModelReady&&!(r.id===own&&first&&role!=='passenger'))promoteDriver(a.driver);
    // Fit safety vests on the upright avatar before lowering the hips.
    // Once attached to the spine, the vest follows the seated pose.
    if(r.maintenanceService)applyVillageStaffUniform(a.driver,'maintenance');
    else if(r.police&&r.driverSlot==null)applyVillageStaffUniform(a.driver,'police');
    else if(r.fireDuty)applyVillageStaffUniform(a.driver,'firefighter');
    const seat=a.model.driver,key=a.model.root.uuid+':'+a.driver.userData.realisticStatus+':'+!!r.driverDefeated+':'+Math.round(steer*7);
    if(a.driver.visible&&a.driverPoseKey!==key){
     if(applyVehicleDriverPose(a.driver,seat,Math.round(steer*7)/7,!!r.driverDefeated,true)){
      a.driverPoseKey=key;a.driver.traverse(o=>{if(o.isMesh){o.castShadow=false;o.receiveShadow=false;}});
     }else a.driver.visible=false;
    }
   }
   if(a.busRiders)for(const rider of a.busRiders){
    const seat=a.model.driver?.rearBusSeats?.[rider.row.seat];
    if(!driverVisible||!seat){
     if(rider.root)rider.root.visible=false;
     continue;
    }
    if(!rider.root){
     rider.root=createCharacter(rider.row.avatar,{lowDetail:true,legacyOnly:this.streaming,villageNpc:true});
     a.root.add(rider.root);
    }
    const g=rider.root;
    promoteDriver(g);
    const key=a.model.root.uuid+':'+g.userData.realisticStatus;
    g.visible=rider.pose===key||applyVehicleDriverPose(g,seat,0,false,true);
    if(g.visible&&rider.pose!==key){
     rider.pose=key;g.traverse(o=>{if(o.isMesh){o.castShadow=false;o.receiveShadow=false;}});
    }
   }
   // The arresting officer rides up front, leaving the rear seat for
   // the detainee. Reuse the passenger fit while the model LOD is stable.
   if(a.escortKey&&driverNear&&!a.model.coarse&&a.model.driver&&(!this.originalOnly||a.model.nativeLights)){
    if(!a.escort){
     a.escort=createCharacter(r.escortAvatar,{lowDetail:true,legacyOnly:this.streaming,villageNpc:true});
     a.root.add(a.escort);a.escortPoseKey=null;
    }
    const g=a.escort;
    g.visible=driverVisible;
    if(g.visible){
     promoteDriver(g);
     applyVillageStaffUniform(g,'police');
     // The deferred height scan resumes only for the same seat object.
     // Recreating it every frame also starves the detainee of fit time.
     if(a.escortSeatModel!==a.model.root.uuid){
      a.escortSeatModel=a.model.root.uuid;a.escortSeat=taxiPassengerSeat(a.model.driver);
     }
     const key=a.escortSeatModel+':'+g.userData.realisticStatus;
     if(a.escortPoseKey!==key){
      if(applyVehicleDriverPose(g,a.escortSeat,0,false,true)){
       a.escortPoseKey=key;g.traverse(o=>{if(o.isMesh){o.castShadow=false;o.receiveShadow=false;}});
      }else g.visible=false;
     }
    }
   }else if(a.escort)a.escort.visible=false;
   // Passenger profiles also cover the repair crew while they travel.
   // Reuse the measured mirrored seat, never simulate a second driver.
   if(a.passengerKey&&driverNear&&!a.model.coarse&&a.model.driver&&(!this.originalOnly||a.model.nativeLights)){
    if(!a.passenger){
     a.passenger=createCharacter(r.passengerAvatar||r.eventPassenger,{lowDetail:true,legacyOnly:this.streaming,villageNpc:true,specialEvent:!!r.eventPassenger});
     a.root.add(a.passenger);a.passengerPoseKey=null;
    }
    a.passenger.visible=driverVisible&&!(r.id===own&&first&&role==='passenger');
    if(a.passenger.visible){
     promoteDriver(a.passenger);
     if(r.maintenanceService)applyVillageStaffUniform(a.passenger,'maintenance');
     else if(r.fireDuty)applyVillageStaffUniform(a.passenger,'firefighter');
     else if(r.police&&r.passengerSlot<=-710&&!r.custodySide)applyVillageStaffUniform(a.passenger,'police');
     if(a.passengerSeatModel!==a.model.root.uuid||a.custodySide!==r.custodySide){
      a.passengerPoseKey=null;a.custodySide=r.custodySide;
      a.passengerSeatModel=a.model.root.uuid;a.passengerSeat=taxiPassengerSeat(a.model.driver,r.custodySide);
     }
     const key=a.passengerSeatModel+':'+a.passenger.userData.realisticStatus;
     if(a.passengerPoseKey!==key){
      if(applyVehicleDriverPose(a.passenger,a.passengerSeat,0,false,true)){
       a.passengerPoseKey=key;a.passenger.traverse(o=>{if(o.isMesh){o.castShadow=false;o.receiveShadow=false;}});
      }else a.passenger.visible=false;
     }
    }
   }else if(a.passenger)a.passenger.visible=false;
   }
   if(r.id===own)ownPose={id:r.id,kind:r.kind,assetModel:r.assetModel,width:r.width,height:r.height,length:r.length,airborne:pose?.airborne??r.airborne??false,verticalSpeed:pose?.verticalSpeed??r.verticalSpeed??0,x:a.root.position.x,y:a.root.position.y,z:a.root.position.z,yaw:a.root.rotation.y,speed:pose?.speed??r.speed,rpm:pose?.rpm??r.rpm,gear:pose?.gear??r.gear,engineLoad:pose?.engineLoad??r.engineLoad,shiftSeq:r.shiftSeq,shiftLeft:r.shiftLeft,slip:pose?.slip??r.slip,wheelSurface:pose?.wheelSurface??r.wheelSurface,wheelSkid:pose?.wheelSkid??r.wheelSkid,wheelSpin:pose?.wheelSpin??r.wheelSpin,wheelLock:pose?.wheelLock??r.wheelLock,wheelRoll:pose?.wheelRoll??r.wheelRoll,dashboardActive:!!a.model.cockpit?.display?.mesh.visible,eye:r.kind==='tank'?[.47,3.04,.34]:role==='passenger'?(taxiPassengerSeat(a.model.driver,r.custodySide).eye||[.43,1.23,0]):excavatorRow(r)?r.operatorEye||[0,6,0]:a.model.driver?.eye||[-.43,1.23,0],pitch:a.root.rotation.x,roll:a.root.rotation.z};
  }
  for(const e of this.departed.values()){
   e.root.position.lerp((this.targetScratch??(this.targetScratch=new THREE.Vector3())).set(...e.row.position),t);e.root.rotation.y=e.row.yaw;
   e.root.visible=Math.hypot(e.root.position.x-player.x,e.root.position.z-player.z)<(scoped?345:this.performance?.npcRadius||145);
   if(e.root.visible){
    const distance=Math.hypot(e.root.position.x-player.x,e.root.position.z-player.z);
    if(distance<35)promoteDriver(e.root);
    e.poseElapsed=Math.min(.25,(e.poseElapsed||0)+dt);
    if(now-(e.poseAt??-Infinity)>=(distance<15?33:100)){
     animateCharacter(e.root,e.poseElapsed,!!e.row.moving,'walk');e.poseAt=now;e.poseElapsed=0;
    }
   }
  }
  // Follow the driver's interpolated chassis every frame, including service
  // vehicles. Keep the two existing shadowless slots for the entire scene.
  const serviceCar=own==='tow-service'?this.service:own==='ambulance'?this.medical:null;
  if(serviceCar?.truck&&!this.headlights)this.ensureEffects();
  if(this.headlights&&(own||this.headlightOwn!==own||now-(this.headlightAt??-Infinity)>=33)){
   this.headlightAt=now;this.headlightOwn=own;
   const nearest=serviceCar?null:nearestHeadlightCar(this.cars,own,player,this.originalOnly);
   const car=serviceCar?.truck||nearest?.root,row=serviceCar?.row||nearest?.row;
   const on=!!car&&car.visible&&!!row&&(row.hp??100)>0&&!row.towed&&!excavatorRow(row)&&night>.10&&
    (!this.originalOnly||!!(serviceCar?.vehicleModel||nearest?.model.nativeLights))&&
    (row.id===own||Math.hypot(car.position.x-player.x,car.position.z-player.z)<100);
   // A softer falloff keeps wet road markings legible at 20–40 m
   // without washing out nearby objects or the illuminated bumper.
   const rangeFade=on&&row.id!==own?THREE.MathUtils.smoothstep(100-Math.hypot(car.position.x-player.x,car.position.z-player.z),0,40):1;
   const intensity=on?1400*bounded((night-.10)/.75,0,1)*rangeFade:0;
   if(on)car.updateWorldMatrix(true,false);
   const from=this.headlightFrom??(this.headlightFrom=new THREE.Vector3()),to=this.headlightTo??(this.headlightTo=new THREE.Vector3());
   const size=on?vehicleSize(row):null;
   for(const [i,l] of this.headlights.lights.entries()){
    l.visible=this.streaming||on;l.intensity=intensity;
    if(!on)continue;
    const side=i===0?-1:1,z=-size[2]*.5-.06,y=vehicleBase(row)+size[1]*.38;
    l.position.copy(from.set(side*size[0]*.35,y,z).applyMatrix4(car.matrixWorld));
    l.target.position.copy(to.set(side*1.35,.04,z-21).applyMatrix4(car.matrixWorld));
   }
  }
  // Every powered car has an inexpensive longer-range wash on the road,
  // not just the nearest pair of real spotlights. Update at 20 Hz and
  // keep the existing two-light shader budget.
  if(this.headlightGlows&&now-(this.glowAt??-Infinity)>=50){
   this.glowAt=now;const batch=this.headlightGlows,level=THREE.MathUtils.smoothstep(night,.10,.85);
   batch.begin();
   if(level>.005){
    const actors=[...this.cars.values(),...([this.service,this.medical].filter(v=>v.truck&&v.row).map(v=>({root:v.truck,row:v.row,model:v.vehicleModel})))];
    for(const a of actors){
     const r=a.row,p=a.root.position,dist=Math.hypot(p.x-player.x,p.z-player.z);
     if(!a.root.visible||!r||(r.hp??100)<=0||r.towed||excavatorRow(r)||dist>125||!a.model?.root||(!a.model.nativeLights&&this.originalOnly&&!a.model.fireEngine&&!a.model.repairTruck&&!a.model.lighting)||r.condition==='sinking'||r.condition==='submerged')continue;
     const size=vehicleSize(r),yaw=a.root.rotation.y,reach=size[2]/2+8;
     const h=terrainHeight(this.terrain,p.x,p.z);
     if(Math.abs(p.y-h)>2.0)continue;
     batch.add(p.x-Math.sin(yaw)*reach,p.z-Math.cos(yaw)*reach,yaw,3.8,8.5,this.headlightColour,.40*THREE.MathUtils.smoothstep(125-dist,0,25),(x,z)=>{
      const h=terrainHeight(this.terrain,x,z);
      return terrainWater(this.terrain,x,z)>h+.025?NaN:h+.14;
     });
    }
   }
   batch.setLevel(level);batch.end();
  }
  if(!this.fireFX&&this.aircraftEffects&&[...this.aircraftEffects.values()].some(a=>a.row.condition==='exploded'))this.ensureEffects();
  if(this.fireFX&&now-(this.fireAt??-Infinity)>=33){
   this.fireAt=now;const actors=new Map(this.cars);
   for(const v of [this.service,this.medical])if(v.truck&&v.row)actors.set(v.row.id,{root:v.truck,row:v.row,receivedAt:v.receivedAt,fxSeed:v.medical?101:102});
   this.fireFX.debris.terrain=this.terrain;
   this.fireFX.step(actors,player,this.time,now,this.performance,this.aircraftEffects);
  }
  this.brakeTrails?.advance(dt,this.weather);
  if(now-(this.pedestrianIndexAt??-Infinity)>=33){this.pedestrianIndexAt=now;this.rebuildPedestrianVehicleIndex();}
  if(ownPose&&ownMotion)ownPose.orbitSpeed=ownMotion.orbitSpeed(ownPose.speed,now);
  return ownPose;
 }
 clear(){this.pedestrianCarBins?.clear();this.pedestrianIndexAt=-Infinity;this.headlightAt=-Infinity;this.fireAt=-Infinity;this.glowAt=-Infinity;this.headlightGlows?.dispose();this.headlightGlows=null;this.visualApplied=0;this.visualSkipped=0;this.prediction?.clear();this.workerPhysics?.close();this.workerPhysics=null;this.workerBlocked=false;this.workerPhysicsMs=0;this.workerContactReuses=0;this.predictionRows=null;this.predictionGeometryKey=null;this.predictionRegionKey=null;this.predictionObstacles=null;this.predictionIndexBuilds=0;this.predictionTerrain=null;this.predictionSurfaces=null;this.presentationTime=null;if(this.rankScratch)this.rankScratch.length=0;if(this.orderScratch)this.orderScratch.length=0;this.brakeTrails?.dispose();this.brakeTrails=null;this.service.clear();this.medical.clear();this.signals.clear();this.fireFX?.dispose();this.fireFX=null;if(this.headlights){for(const l of this.headlights.lights)l.dispose?.();this.headlights.root.removeFromParent();this.headlights=null;}this.syncParking(null);for(const a of this.cars.values())this.remove(a);this.cars.clear();this.planAt=-Infinity;this.driverLoadAt=-Infinity;for(const e of this.departed.values())disposeCharacter(e.root);this.departed.clear();}
}
