import * as THREE from 'three';
import {VillageView} from '../web/engine/village.js';
const check=(condition,message)=>{if(!condition)throw Error(message);};
window.runResidential=async(rows)=>{
 const scene=new THREE.Scene();
 const view=new VillageView(scene,{deferModels:true});
 view.set(rows,[]);
 const houses=rows.filter(r=>r.kind==='house');
 const result=[];window.residentialScreens={};
 // Start far outside the residential district, with all original bytes
 // available. A shared template must not instantiate remote plots.
 {
 const scoped=new VillageView(new THREE.Scene(),{deferModels:true});
 scoped.setModelPreparationRange([10000,0,10000],125);
 scoped.set(houses,[]);
 const firstHouse=houses[0],entry=scoped.buildings.get(firstHouse.id);
 await scoped.loadModels(houses.map(r=>r.modelKey));
 check([...scoped.buildings.values()].every(e=>!e.imported),'Remote original attached during preparation');
 check(scoped.pendingBuildingInstances().length===0,'Remote building holds entry readiness');
 const [min,size]=firstHouse.bounds,player={x:min[0]+size[0]/2,y:min[1],z:min[2]+size[2]/2};
 scoped.updateRange(player,125);
 check([...scoped.buildings.values()].filter(e=>e.imported).length===1,'Range scheduler installed a burst of buildings');
 check(entry.imported&&entry.imported.visible,'Original building not installed on approach');
 const mesh=entry.imported;
 for(let i=0;i<houses.length;i++)scoped.updateRange(player,125);
 check(scoped.pendingBuildingInstances().length===0,'Local original remained pending');
 scoped.updateRange({x:10000,y:0,z:10000},125);
 check(mesh.visible===false,'Distant building should be culled');
 scoped.updateRange(player,125);
 check(entry.imported===mesh&&mesh.visible,'Returning recreated the original instead of retaining it');
 }

 check(view.estateRoot.children.length===1,'Residential paving not batched');
 const pavement=view.estateRoot.children[0].geometry;
 check(pavement.attributes.position.count>100&&pavement.attributes.normal.getY(0)>.9,'Missing walkable pavement');

 // Cold download failure must not permanently hide the three houses.
 const fetchOriginal=window.fetch;let manifestFailures=0;
 window.fetch=(url,...args)=>String(url).endsWith('/residential/manifest.json')&&manifestFailures++<2?Promise.reject(Error('simulated restart')):fetchOriginal(url,...args);
 try{await view.loadModels(houses.map(r=>r.modelKey));}finally{window.fetch=fetchOriginal;}
 check(houses.every(r=>view.modelRetries.has(r.modelKey)&&!view.buildings.get(r.id).imported),'Failed model stuck without retry');
 for(const item of view.modelRetries.values())item.at=0;
 await view.loadModels(houses.map(r=>r.modelKey));
 const field=rows.find(r=>r.modelKey==='football-field');
 window.fetch=(url,...args)=>String(url).endsWith('/residential/manifest.json')?Promise.reject(Error('simulated pitch restart')):fetchOriginal(url,...args);
 try{view.parks.updateFootballRange({x:field.position[0],z:field.position[2]},70);await view.parks.footballAsset.catch(()=>{});await new Promise(r=>setTimeout(r,10));}finally{window.fetch=fetchOriginal;}
 check(!view.parks.footballGroup.loading&&view.parks.footballGroup.retryAt>performance.now(),'Pitch failed without retry');
 view.parks.footballGroup.retryAt=0;
 view.parks.updateFootballRange({x:field.position[0],z:field.position[2]},70);
 await view.parks.footballAsset;
 await new Promise(r=>setTimeout(r,50));
 const renderer=new THREE.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});renderer.setSize(480,270);renderer.setPixelRatio(1);
 scene.add(new THREE.HemisphereLight(0xfff5e5,0x646e79,3));
 const sun=new THREE.DirectionalLight(0xffffff,3);sun.position.set(-80,50,-40);scene.add(sun);
 const camera=new THREE.PerspectiveCamera(54,480/270,.1,220);
 for(const row of houses){
  const entry=view.buildings.get(row.id);check(entry.imported,'Original not loaded: '+row.modelKey+' '+view.modelErrors[row.modelKey]);
  check(entry.nativeDoors?.length===1,'Missing animated entrance '+row.modelKey+' '+entry.nativeDoors?.length);
  check(row.rooms.length&&row.interior.length,'Missing interior');
  const nativeBox=new THREE.Box3().setFromObject(entry.imported),[vb,vs]=row.visualBounds;
  for(const [axis,i] of [['x',0],['z',2]]){
   check(row.fit.estateFeatures?nativeBox.min[axis]>=vb[i]-.06&&nativeBox.max[axis]<=vb[i]+vs[i]+.06:Math.abs(nativeBox.min[axis]-vb[i])<.06&&Math.abs(nativeBox.max[axis]-vb[i]-vs[i])<.06,'Visual footprint mismatch '+row.modelKey+' '+axis);
  }
  let finishes=0;entry.imported.traverse(o=>{for(const m of Array.isArray(o.material)?o.material:[o.material])if(m?.map?.isDataTexture&&['Wood__Floor','Cladding_Siding_White','Interior_Unfurnished_Material','Residential finished timber floor','M_0130_Gainsboro','C01_Vanilla_Cream'].includes(m.name))finishes++;});
  check(finishes>0,'Missing finished surfaces '+row.modelKey);

  const pivot=entry.nativeDoors[0].pivot;
  if(row.modelKey==='residence-terrace'){
   const lever=pivot.getObjectByName('Original entrance lever');
   check(lever&&lever.geometry.index.count===72,'Original entrance lever still attached to facade');
   entry.imported.updateMatrixWorld(true);lever.geometry.computeBoundingBox();entry.closedLever=lever.geometry.boundingBox.getCenter(new THREE.Vector3());lever.localToWorld(entry.closedLever);
  }
  row.door.open=true;view.syncDoors(rows,[row.id]);view.step(1);
  check(Math.abs(pivot.rotation.y)>.9,'Door does not move '+row.modelKey);
  if(entry.closedLever){entry.imported.updateMatrixWorld(true);const lever=pivot.getObjectByName('Original entrance lever');const center=new THREE.Vector3();lever.geometry.computeBoundingBox();lever.geometry.boundingBox.getCenter(center);lever.localToWorld(center);check(center.distanceTo(entry.closedLever)>.2,'Entrance lever did not move');}
  const [b,s]=row.bounds;view.updateRange({x:b[0]-7,z:b[2]+s[2]/2},42);
  camera.position.set(b[0]-12,b[1]+4,b[2]+s[2]*.8);camera.lookAt(b[0]+s[0]/2,b[1]+2.1,b[2]+s[2]/2);
  renderer.render(scene,camera);check(renderer.getContext().getError()===0,'WebGL error '+row.modelKey);
  const ray=new THREE.Raycaster(new THREE.Vector3(row.door.front-2,row.door.floor+1,row.door.z),new THREE.Vector3(1,0,0),0,Math.abs(row.door.bounds[0][0]-row.door.front)+2.5);
  const hits=ray.intersectObject(entry.imported,true).filter(h=>h.object.visible);
  check(!hits.length,'Open entrance is visually blocked '+row.modelKey);
  for(const [id,p] of entry.roomDoorRigs){row.roomDoors[id].open=true;view.syncDoors(rows,[row.id]);view.step(1);check(Math.abs(p.rotation.y)>.9,'Interior door stays closed');}
  if(row.fit.garageAdaptation){
   check(entry.garageDoorRigs.size===2,'Two independent original garage rigs required');
   const gates=[...entry.garageDoorRigs];
   const rayGate=(door)=>{const [b,d]=door.triggers[0];
    return new THREE.Raycaster(new THREE.Vector3(b[0]-1.5,b[1]+1.5,b[2]+d[2]/2),new THREE.Vector3(1,0,0),0,3.8);
   };
   for(const [id,p] of gates){
    check(p.children.length===2,'Original garage faces incomplete '+id);
    entry.imported.updateMatrixWorld(true);
    check(rayGate(row.roomDoors[id]).intersectObject(p,true).length>0,'Garage leaf not in closed aperture');
    row.roomDoors[id].open=true;view.syncDoors(rows,[row.id]);view.step(1);entry.imported.updateMatrixWorld(true);
    check(Math.abs(p.rotation.x-Math.PI/2)<.01,'Garage gate does not lift');
    check(!rayGate(row.roomDoors[id]).intersectObject(entry.imported,true).some(h=>h.object.visible),'Open garage visually blocked '+id);
    const other=gates.find(([k])=>k!==id)[1];check(Math.abs(other.rotation.x)<.001,'Other gate moved unexpectedly');
    row.roomDoors[id].open=false;view.syncDoors(rows,[row.id]);view.step(1);entry.imported.updateMatrixWorld(true);
    check(Math.abs(p.rotation.x)<.001,'Garage gate did not close');
    check(rayGate(row.roomDoors[id]).intersectObject(p,true).length>0,'Closed garage visually unobstructed');
   }
  }
  const stair=row.fit.nativeWalk;
  if(stair){
   const [min,size]=row.bounds,cx=min[0]+size[0]/2,cz=min[2]+size[2]/2,side=row.door.side;
   entry.imported.updateMatrixWorld(true);
   const point=(x,z)=>[cx+side*z,cz-side*x];
   const floorHit=(lx,lz,height)=>{
    height+=min[1];const [x,z]=point(lx,lz);
    const ray=new THREE.Raycaster(new THREE.Vector3(x,height+.075,z),new THREE.Vector3(0,-1,0),0,.15);
    check(ray.intersectObject(entry.imported,true).some(h=>h.object.visible&&Math.abs(h.point.y-height)<.075),'Invisible physical floor '+row.modelKey+' '+[lx,lz,height]);
   };
   for(let i=1;i<stair.approach.length;i++){
    const [x,z]=point(...stair.approach[i-1]),[tx,tz]=point(...stair.approach[i]);
    const d=new THREE.Vector3(tx-x,0,tz-z),length=d.length();
    for(const h of [.72,1.25]){
     const ray=new THREE.Raycaster(new THREE.Vector3(x,min[1]+stair.base+h,z),d.clone().normalize(),.01,length-.015);
     const hit=ray.intersectObject(entry.imported,true).find(h=>h.object.visible);
     check(!hit,'Entrance-to-stair path blocked '+row.modelKey+' '+i+' '+hit?.object.name+' '+hit?.distance);
    }
   }
   for(const route of row.fit.roomAccessRoutes||[]){
    for(let i=1;i<route.points.length;i++){
     const [x,z]=point(...route.points[i-1]),[tx,tz]=point(...route.points[i]);
     const d=new THREE.Vector3(tx-x,0,tz-z),length=d.length();
     for(const h of [.65,1.35]){
      const ray=new THREE.Raycaster(new THREE.Vector3(x,min[1]+route.floor+h,z),d.clone().normalize(),.01,length-.015);
      const obstruction=ray.intersectObject(entry.imported,true).find(h=>h.object.visible);
      check(!obstruction,'Room access blocked '+row.modelKey+' '+i+' '+JSON.stringify(route.points)+' '+obstruction?.object.name+' '+obstruction?.distance);
     }
    }
   }
   for(const [x0,z0,x1,z1] of stair.patches){
    for(const u of [.15,.50,.85])for(const v of [.15,.50,.85])floorHit(x0+(x1-x0)*u,z0+(z1-z0)*v,stair.upper);
   }
   for(const [x0,z0,x1,z1] of stair.basePatches)floorHit((x0+x1)/2,(z0+z1)/2,stair.base);
   for(let i=0;i<stair.steps.length;i++){
    const [x0,z0,x1,z1,top]=stair.steps[i], [lx,lz]=stair.route[i+1];
    floorHit(lx,lz,top);
    const [x,z]=point(lx,lz);
    const above=new THREE.Raycaster(new THREE.Vector3(x,min[1]+top+.035,z),new THREE.Vector3(0,1,0),0,1.58);
    const obstruction=above.intersectObject(entry.imported,true).filter(h=>h.object.visible);
    check(!obstruction.length,'Stair headroom blocked '+row.modelKey+' '+top+' '+obstruction[0]?.object.name);
   }
   const [x,z]=point(...stair.route.at(-1)),[tx,tz]=point(...stair.route[Math.max(1,stair.route.length-5)]);
   camera.position.set(x,min[1]+stair.upper+1.55,z);camera.lookAt(tx,min[1]+stair.upper+.35,tz);renderer.render(scene,camera);
   window.residentialScreens[row.modelKey]=renderer.domElement.toDataURL();
   if(row.fit.estateFeatures){
    // Full reference-like aerial angle, including garage, roof and drive.
    camera.position.set(cx-35,32,cz-27);camera.lookAt(cx+4,3,cz-3);renderer.render(scene,camera);
    window.residentialScreens['concept-estate']=renderer.domElement.toDataURL();
   }
  }
  result.push({key:row.modelKey,finishes,drawCalls:renderer.info.render.calls,triangles:renderer.info.render.triangles,doorAngle:pivot.rotation.y,entryHit:hits[0]?.distance??null});
 }
 const entry=view.parks.footballGroup;check(entry.installed,'Pitch not installed');
 check(entry.group.children.length>1,'No signed field site');
 camera.position.set(field.position[0]+20,18,field.position[2]+26);camera.lookAt(field.position[0],0,field.position[2]);renderer.render(scene,camera);
 window.residentialScreens.football=renderer.domElement.toDataURL();
 const fixture=field.colliders.find(p=>view.parks.fixtures.get(p.id)?.labels.length);
 check(fixture,'No damage-bound fixture');
 const mesh=view.parks.fixtures.get(fixture.id).labels[0];
 view.parks.setDamage({[fixture.id]:0},{});check(!mesh.visible,'Destroyed field fixture stays visible');
 view.parks.setDamage({},{});check(mesh.visible,'Repaired field fixture did not return');
 result.push({key:'football-field',fixtures:field.colliders.length});
 renderer.dispose();return result;
};
