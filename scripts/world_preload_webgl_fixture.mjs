// Exercise the real warm-up methods on real Three/WebGL objects, without
// constructing a hotel or downloading its asset bank. No production API shim.
import * as THREE from 'three';
import {RoomRenderer} from '../web/engine/renderer.js';
import {FreeWorldView} from '../web/engine/free_world.js';
import {VillageView} from '../web/engine/village.js';
import {VillageDamageMask} from '../web/engine/village_damage.js';
import {AircraftReceivers} from '../web/engine/aircraft_receivers.js';
import {TrafficView,prepareVehicleBatches,restoreVehicleBatches} from '../web/engine/free_traffic.js';
import {loadVerifiedModel} from '../web/engine/model_texture_loader.js';
import {roadTiles} from '../web/engine/free_nature.js';
import {createAircraft} from '../web/engine/frontier_sites.js';

const require=(ok,message)=>{if(!ok)throw Error(message);};
export async function verifyWorldPreparation(){
 require(THREE.REVISION==='170','Warm-up check must use the pinned Three 0.170 API');
 const renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
 renderer.setPixelRatio(1.5);renderer.setSize(96,96);
 renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.02;
 renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
 document.body.append(renderer.domElement);
 const gl=renderer.getContext();require(gl instanceof WebGL2RenderingContext,'A real WebGL2 context is required');
 const scene=new THREE.Scene();scene.background=new THREE.Color(0x000000);scene.userData.worldViewFar=80;
 const camera=new THREE.PerspectiveCamera(65,1,.05,350);camera.position.set(8,4,7);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);
 const uploaded=new Set(),textures=[],geometry=[],materials=[],progress=[];
 function texture(label,rgba){
  const data=new Uint8Array([...rgba,...rgba,...rgba,...rgba]);
  const result=new THREE.DataTexture(data,2,2,THREE.RGBAFormat);result.name=label;result.colorSpace=THREE.SRGBColorSpace;
  result.minFilter=result.magFilter=THREE.NearestFilter;result.generateMipmaps=false;result.anisotropy=4;
  result.onUpdate=()=>uploaded.add(result);result.needsUpdate=true;textures.push(result);return result;
 }
 function mesh(shape,material,position){const object=new THREE.Mesh(shape,material);object.position.set(...position);scene.add(object);geometry.push(shape);materials.push(material);return object;}
 const expected=[43,177,229],map=texture('Visible color map',[...expected,255]),pbrMap=texture('Visible PBR map',[218,110,66,255]),uniformMap=texture('Visible shader uniform',[180,220,150,255]);
 const center=mesh(new THREE.PlaneGeometry(2,2),new THREE.MeshBasicMaterial({map,toneMapped:false}),[0,0,0]);
 const box=mesh(new THREE.BoxGeometry(.8,.8,.8),new THREE.MeshStandardMaterial({map:pbrMap,metalness:.15,roughness:.7}),[1.6,0,0]);box.castShadow=true;
 mesh(new THREE.PlaneGeometry(.7,.7),new THREE.ShaderMaterial({
  uniforms:{detailMap:{value:uniformMap}},
  vertexShader:'varying vec2 vUv; void main(){vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
  fragmentShader:'uniform sampler2D detailMap; varying vec2 vUv; void main(){gl_FragColor=texture2D(detailMap,vUv);}',
 }),[-1.6,0,0]);
 const rearMap=texture('Rear-facing entry map',[61,83,159,255]);
 const rear=mesh(new THREE.PlaneGeometry(1,1),new THREE.MeshBasicMaterial({map:rearMap}),[0,0,9]);
 rear.rotation.y=Math.PI;
 const hiddenMap=texture('Hidden map',[255,0,255,255]),farMap=texture('Offscreen map',[0,255,0,255]);
 const hidden=mesh(new THREE.PlaneGeometry(2,2),new THREE.MeshBasicMaterial({map:hiddenMap}),[0,0,1]);hidden.visible=false;
 mesh(new THREE.PlaneGeometry(2,2),new THREE.MeshBasicMaterial({map:farMap}),[10000,0,0]);
 const residentMap=texture('Distant resident map',[29,97,53,255]);
 mesh(new THREE.PlaneGeometry(2,2),new THREE.MeshBasicMaterial({map:residentMap}),[0,0,-240]);
 scene.add(new THREE.AmbientLight(0xffffff,.5));
 const sun=new THREE.DirectionalLight(0xffffff,2);sun.position.set(2,4,3);sun.castShadow=true;sun.shadow.mapSize.set(128,128);scene.add(sun);
 const room=Object.create(RoomRenderer.prototype);Object.assign(room,{renderer,camera,scene,quality:'2k',worldWarmupPending:null});
 // A profile transition must allocate the canvas once. Setting the same
 // width/height twice still clears the browser's drawing buffer.
 const writes=new MutationObserver(()=>{});
 writes.observe(renderer.domElement,{attributes:true,attributeFilter:['width','height']});
 room.resizeCanvas(120,80,1.25);
 room.resizeCanvas(120,80,1.25);
 const dimensions=writes.takeRecords().map(record=>record.attributeName).sort();
 writes.disconnect();
 require(dimensions.join()==='height,width'&&gl.drawingBufferWidth===150&&gl.drawingBufferHeight===100&&camera.aspect===1.5,'One drawing buffer resize per profile change');
 room.resizeCanvas(96,96,1.5);
 const oldTarget=new THREE.WebGLRenderTarget(8,8);renderer.setRenderTarget(oldTarget);
 const children=[...scene.children],objects=scene.children.filter(object=>object.isMesh).map(object=>({object,parent:object.parent,geometry:object.geometry,material:object.material,positions:object.geometry.attributes.position.array}));
 const textureState=textures.map(value=>({value,image:value.image,data:value.image.data,bytes:[...value.image.data],colorSpace:value.colorSpace,minFilter:value.minFilter,magFilter:value.magFilter,anisotropy:value.anisotropy,version:value.version}));
 const settings=()=>JSON.stringify({quality:room.quality,pixelRatio:renderer.getPixelRatio(),size:renderer.getSize(new THREE.Vector2()).toArray(),colorSpace:renderer.outputColorSpace,toneMapping:renderer.toneMapping,exposure:renderer.toneMappingExposure,shadows:renderer.shadowMap.enabled,shadowType:renderer.shadowMap.type,cameraPosition:camera.position.toArray(),cameraQuaternion:camera.quaternion.toArray(),cameraFar:camera.far,cameraProjection:camera.projectionMatrix.toArray(),cameraMatrix:camera.matrixWorld.toArray(),textureStates:textureState.map(({value})=>[value.colorSpace,value.minFilter,value.magFilter,value.anisotropy,value.version])});
 const before=settings(),programsBefore=renderer.info.programs.length;
 try{
  require(room.prepareWorld===RoomRenderer.prototype.prepareWorld&&room.waitForWorldPreparation===RoomRenderer.prototype.waitForWorldPreparation,'Production preparation methods must be used directly');
  await room.prepareWorld(scene,{position:[0,0,5],target:[0,0,0],onProgress:row=>{
   const count=uploaded.size,programs=renderer.info.programs.length;
   if(row.phase==='Texturen werden an die Grafikkarte übertragen'&&Number.isFinite(row.ratio)){
    require(count>0,'Texture progress was reported before a real texture upload');
    require(Math.abs(row.ratio-count/4)<1e-6,'Texture progress must match the actual completed uploads');
    require(programs>programsBefore,'Texture preparation must follow actual shader compilation');
   }
   progress.push({...row,uploaded:count,programs});
  }});
  await room.waitForWorldPreparation();
  require(room.worldWarmupPending===null,'The actual shader preparation promise must settle');
  require(settings()===before,'Warm-up must preserve quality, pixel ratio, material filters and the live camera');
  require(room.scene===scene&&room.camera===camera,'Warm-up must retain the existing scene and camera');
  require(scene.children.length===children.length&&children.every((child,i)=>scene.children[i]===child),'Warm-up must not reparent or clone scene children');
  for(const entry of objects)require(entry.object.parent===entry.parent&&entry.object.geometry===entry.geometry&&entry.object.material===entry.material&&entry.geometry.attributes.position.array===entry.positions,'Original mesh, material or geometry identity changed');
  require(center.material.map===map&&box.material.map===pbrMap,'Original texture assignments must remain unchanged');
  for(const entry of textureState)require(entry.value.image===entry.image&&entry.image.data===entry.data&&entry.bytes.every((byte,i)=>entry.data[i]===byte),'Texture pixels or source identity changed');
  require(uploaded.has(map)&&uploaded.has(pbrMap)&&uploaded.has(uniformMap)&&uploaded.has(rearMap),'Entry assets in front and behind the first camera must reach the GPU');
  require(!uploaded.has(hiddenMap)&&!uploaded.has(farMap),'Hidden and distant textures must not be warmed');
  require(progress.filter(row=>row.phase==='Texturen werden an die Grafikkarte übertragen'&&Number.isFinite(row.ratio)).length===4,'Each unique resident texture must contribute one measured progress update');
  require(progress.at(-1).ratio===1&&progress.at(-1).detail==='Blickrichtungen 6 / 6','All six actual preparation draws must finish');
  require(typeof scene.userData.prepareImportedWorldModel==='function','The GPU preparation hook must be installed before gameplay');
  require(renderer.getRenderTarget()===oldTarget,'Preparation must restore an existing render target');
  require(renderer.info.programs.length>programsBefore,'The real renderer must create shader programs');
  require(renderer.info.programs.every(program=>gl.isProgram(program.program)&&gl.getProgramParameter(program.program,gl.LINK_STATUS)),'All created WebGL shader programs must link successfully');
  // prepareWorld renders the first frame onto the real canvas, then restores
  // its caller's target. Bind the canvas only to read those completed pixels.
  renderer.setRenderTarget(null);const pixel=new Uint8Array(4),corner=new Uint8Array(4);
  gl.readPixels(Math.floor(gl.drawingBufferWidth/2),Math.floor(gl.drawingBufferHeight/2),1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
  gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,corner);renderer.setRenderTarget(oldTarget);
  require(expected.every((value,i)=>Math.abs(pixel[i]-value)<=3)&&pixel[3]===255,'The actual first frame must retain the original texture color: '+[...pixel]);
  require(corner[0]+corner[1]+corner[2]<3,'The rendered scene background must be visible outside the fixture meshes');
  require(gl.getError()===gl.NO_ERROR,'Warm-up produced a WebGL runtime error');
  require(!uploaded.has(residentMap),'Local preload must leave distant originals alone');
  const resident=new THREE.Group(),parked=new THREE.Group(),ranges=[];
  resident.visible=false;parked.visible=false;scene.add(parked);
  const station=new THREE.Group(),entrance=new THREE.Group(),ward=new THREE.Group();
  scene.add(station);station.add(entrance,ward);
  station.visible=entrance.visible=ward.visible=false;
  const medical={station,interiorModules:new Map([['hospital-module:entry',entrance],['hospital-module:ward-0',ward]])};
  const view=Object.assign(Object.create(FreeWorldView.prototype),{
   scene,viewRange:{radius:80},village:{updateRange(_player,radius){ranges.push(radius);}},
   traffic:{medical,cars:new Map([[1,{root:parked}]])},peers:new Map([[-1,{target:{dead:false},g:resident}]])
  });
  const restored=()=>!station.visible&&!entrance.visible&&!ward.visible&&!parked.visible&&parked.parent===scene&&!resident.visible&&!resident.parent&&
   ranges.slice(-2).join(',')==='430,80'&&renderer.getRenderTarget()===oldTarget&&settings()===before;
  const fullProgress=[];
  await view.prepareResidentGraphics([0,0,5],async()=>{
   require(station.visible&&entrance.visible&&!ward.visible,'Hospital warm-up should only expose the shell and entry');
   require(parked.visible&&resident.visible&&resident.parent===scene,'Whole-map warm-up must include detached NPCs and cars');
   await room.prepareWorld(scene,{position:[0,0,5],target:[0,0,0],fullWorld:true,onProgress:row=>fullProgress.push(row)});
  });
  require(uploaded.has(residentMap)&&!uploaded.has(hiddenMap)&&!uploaded.has(farMap),'Whole-map mode must warm distant world models only');
  require(fullProgress.at(-1).detail==='Blickrichtungen 6 / 6'&&restored(),'World preparation must restore gameplay visibility, projection and target');
  const controller=new AbortController();let cancelled=false;
  try{
   await view.prepareResidentGraphics([0,0,5],()=>room.prepareWorld(scene,{
    position:[0,0,5],target:[0,0,0],fullWorld:true,signal:controller.signal,
    onProgress:row=>{if(row.detail==='Blickrichtungen 1 / 6')controller.abort();}
   }));
  }catch(error){if(error.name!=='AbortError')throw error;cancelled=true;}
  require(cancelled&&restored()&&gl.getError()===gl.NO_ERROR,'Cancellation must also restore the scene and release the target');
  // Normal hotel entry has a short camera range. Exercise a first drive to
  // resident public models, including an actual airframe and its propeller.
  const service=new THREE.Group(),truck=new THREE.Group(),sites=new THREE.Group(),plane=createAircraft('plane');
  service.visible=truck.visible=false;
  for(const root of [service,truck,station,sites,plane])root.position.z=-350;
  scene.add(service,truck,sites,plane);
  const exterior=(parent,label,x)=>{
   const map=texture(label,[56,100,150,255]);
   const part=mesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshStandardMaterial({map,alphaTest:.42}),[x,0,0]);
   parent.add(part);return part;
  };
  const hospital=exterior(station,'Hospital',-6),fuel=exterior(service,'Fuel',-4),
   vehicleMesh=exterior(truck,'Service truck',-2),runway=exterior(sites,'Runway',6);
  const ruined=exterior(service,'Ruined workshop',4),interior=exterior(ward,'Hidden ward',0);
  const publicMeshes=[hospital,fuel,vehicleMesh,runway];
  plane.traverseVisible(o=>{if(o.isMesh){publicMeshes.push(o);geometry.push(o.geometry);materials.push(o.material);}});
  const depth=new THREE.DepthTexture(2,2);textures.push(depth);
  runway.material.uniforms={atlas:{value:depth},target:{value:oldTarget.texture}};
  medical.stationModels=new Map([['hospital',hospital]]);
  view.traffic.service={station:service,stationModels:new Map([['fuel',fuel],['workshop',ruined]]),
   burnedBuildings:new Set(['workshop']),truck,row:{},vehicleModel:{root:vehicleMesh}};
  view.coast={sites,aircraft:new Map([['plane',{mesh:plane}]])};
  scene.userData.publicGraphicsRoots=()=>view.publicGraphicsRoots();
  const preparePublic=options=>room.prepareWorld(scene,{position:[0,0,5],target:[0,0,0],...options});
  const abortPublic=new AbortController();
  cancelled=false;
  try{
   await preparePublic({signal:abortPublic.signal,onProgress:row=>{
    if(row.phase==='Außenmodelle werden vorbereitet')abortPublic.abort();
   }});
  }catch(error){if(error.name!=='AbortError')throw error;cancelled=true;}
  const prepared=()=>publicMeshes.filter(o=>room.worldWarmGeometries?.has(o.geometry)).length;
  require(cancelled&&restored()&&prepared()>0&&prepared()<=4&&prepared()<publicMeshes.length,'Public geometry warm-up must yield and allow cancellation between small batches');
  await preparePublic();
  require(prepared()===publicMeshes.length&&restored()&&!service.visible&&!truck.visible,'Public warm-up must preserve distance culling, render target and live camera');
  require(publicMeshes.every(o=>!o.material.map||uploaded.has(o.material.map)),'Resident public textures must be ready before approaching');
  require(!uploaded.has(ruined.material.map)&&!uploaded.has(interior.material.map)&&!room.worldWarmTextures.has(depth)&&!room.worldWarmTextures.has(oldTarget.texture),'Skip damaged models, wards and render targets');
  const allocations=()=>[renderer.info.memory.geometries,renderer.info.memory.textures,renderer.info.programs.length].join();
  const atSpawn=allocations(),approach=new THREE.PerspectiveCamera(65,1,.05,60);
  approach.position.set(0,3,-330);approach.lookAt(0,0,-350);
  ruined.visible=false;service.visible=station.visible=truck.visible=true;
  renderer.setRenderTarget(null);renderer.render(scene,approach);renderer.setRenderTarget(oldTarget);
  require(renderer.info.render.calls>=publicMeshes.length&&allocations()===atSpawn,'First drive past the airfield and service exteriors must reuse prepared programs, textures and buffers');
  require(gl.getError()===gl.NO_ERROR,'Public asset warm-up produced WebGL errors');
  delete scene.userData.publicGraphicsRoots;
  scene.remove(service,truck,sites,plane);
  scene.remove(parked,station);
  // Fresh geometry, never rendered by the real scene: the streaming
  // preparation must allocate GPU buffers without touching its draw range.
  const lateGeometry=new THREE.BoxGeometry(1,1,1);
  geometry.push(lateGeometry);
  lateGeometry.setDrawRange(3,30);
  const countBefore=renderer.info.memory.geometries;
  room.warmWorldGeometryBatch([lateGeometry]);
  require(room.worldWarmGeometries.has(lateGeometry),'Late geometry was not marked as prepared');
  require(renderer.info.memory.geometries===countBefore+1,'Actual WebGL geometry allocation must occur before attaching the mesh');
  require(lateGeometry.drawRange.start===3&&lateGeometry.drawRange.count===30,'Original late geometry draw range must be restored');
  require(renderer.getRenderTarget()===oldTarget&&renderer.shadowMap.enabled,'Private geometry warmup must restore target and shadow settings');
  room.warmWorldGeometryBatch([lateGeometry]);
  require(renderer.info.memory.geometries===countBefore+1,'Already warmed geometry must be reused');
  require(gl.getError()===gl.NO_ERROR,'Late geometry warmup produced a WebGL runtime error');
  await verifyVillageApproach(room);
  // Actual GPU draw count, triangle count and restoration of originals.
  const trafficScene=new THREE.Scene(),car=new THREE.Group(),paint=new THREE.MeshBasicMaterial({color:0x2266aa});
  const bodyGeometry=new THREE.BoxGeometry(.4,.4,.4);
  geometry.push(bodyGeometry);materials.push(paint);
  const a=new THREE.Mesh(bodyGeometry,paint),b=new THREE.Mesh(bodyGeometry,paint),wheel=new THREE.Mesh(bodyGeometry,paint);
  a.name='body panel a';b.name='body panel b';wheel.name='wheel_FL';
  a.position.x=-.5;b.position.x=.5;wheel.position.y=-.5;car.add(a,b,wheel);trafficScene.add(car);
  const vehicle={root:car,wheels:[{node:wheel}]};
  const trafficCamera=new THREE.PerspectiveCamera(60,1,.1,10);trafficCamera.position.z=3;
  renderer.render(trafficScene,trafficCamera);
  const beforeCalls=renderer.info.render.calls,beforeTriangles=renderer.info.render.triangles;
  const removed=await prepareVehicleBatches(vehicle,{hp:100,condition:'normal'},()=>true,async()=>{});
  renderer.render(trafficScene,trafficCamera);
  require(removed===1&&renderer.info.render.calls===beforeCalls-1,'Rigid batching must reduce actual draw calls');
  require(renderer.info.render.triangles===beforeTriangles,'Rigid batching must preserve all original triangles');
  require(!a.visible&&!b.visible&&wheel.visible,'Animated wheel must remain independent');
  restoreVehicleBatches(vehicle);
  renderer.render(trafficScene,trafficCamera);
  require(a.visible&&b.visible&&a.geometry===bodyGeometry&&b.geometry===bodyGeometry,'Damage fallback must restore original geometry');
  require(renderer.info.render.calls===beforeCalls&&renderer.info.render.triangles===beforeTriangles,'Restored originals must render identically');
  // A single pane of transmissive glass used to redraw all three opaque
  // vehicle meshes. Use a real renderer, including Three's transmission pass.
  const glass=new THREE.MeshPhysicalMaterial({color:0x335566,transmission:1,roughness:.16});
  materials.push(glass);
  const pane=new THREE.Mesh(bodyGeometry,glass);pane.position.y=.6;trafficScene.add(pane);
  renderer.render(trafficScene,trafficCamera);
  require(renderer.info.render.calls>beforeCalls+1,'Reference pane must trigger extra draws');
  const raw=new ArrayBuffer(24);new DataView(raw).setUint32(0,0x46546c67,true);
  const options={fetcher:async()=>new Response(raw),loader:{parseAsync:async()=>({scene:trafficScene})}};
  const record={file:'test-png.glb',bytes:24};
  await loadVerifiedModel('/assets/polyhaven/door/',record,[],options);
  require(glass.transmission===1,'Room materials must remain unchanged');
  await loadVerifiedModel('/assets/polyhaven/premium-vehicles/',record,[],options);
  renderer.render(trafficScene,trafficCamera);
  require(glass.transparent&&!glass.depthWrite&&glass.opacity>0&&glass.opacity<1&&glass.roughness===.16,'Street glass must retain a visible tint and finish');
  require(renderer.info.render.calls===beforeCalls+1,'Street glass must add only its own draw');
  require(renderer.info.render.triangles===beforeTriangles+bodyGeometry.index.count/3,'No vehicle geometry was removed');
  const road=new THREE.PlaneGeometry(300,8,600,6).rotateX(-Math.PI/2);
  const tiles=roadTiles(road);geometry.push(road,...tiles);
  require(tiles.length>1,'Long roads must be individually culled');
  const actual=[],vertex=new THREE.Vector3();
  for(const tile of tiles){
   require(tile.attributes.normal===road.attributes.normal&&tile.attributes.uv===road.attributes.uv,'Unbroken shading across boundaries');
   const ids=tile.index.array;
   for(let i=0;i<ids.length;i+=3){
    actual.push(ids[i]+','+ids[i+1]+','+ids[i+2]);
    for(let k=i;k<i+3;k++)require(tile.boundingBox.containsPoint(vertex.fromBufferAttribute(tile.attributes.position,ids[k])),'Conservative bounds');
   }
  }
  const original=[];
  for(let i=0;i<road.index.count;i+=3)original.push(road.index.array.slice(i,i+3).join(','));
  require(actual.sort().join('|')===original.sort().join('|'),'Tiling must keep every triangle, winding and multiplicity');
  return {three:THREE.REVISION,webgl2:true,programs:renderer.info.programs.length,visibleTextures:uploaded.size,textureProgress:progress.filter(row=>row.phase==='Texturen werden an die Grafikkarte übertragen'&&Number.isFinite(row.ratio)).map(row=>({ratio:row.ratio,uploaded:row.uploaded})),pixel:[...pixel],expected,qualityUnchanged:true,identityUnchanged:true,targetRestored:true};
 }finally{
  renderer.setRenderTarget(null);room.worldGeometryWarmup?.material.dispose();room.worldGeometryWarmup?.target.dispose();oldTarget.dispose();for(const item of geometry)item.dispose();for(const item of materials)item.dispose();for(const item of textures)item.dispose();sun.shadow.map?.dispose();renderer.dispose();renderer.domElement.remove();
 }
}

// Exercise the live attachment order, including the aircraft receiver's
// render callbacks. A standalone village without that watcher cannot
// reproduce the loss of static batches in a real Free World.
async function verifyVillageApproach(room){
 const scene=new THREE.Scene(),root=new THREE.Group(),buildingRoot=new THREE.Group();
 scene.add(root,new THREE.AmbientLight(0xffffff),new THREE.DirectionalLight(0xffffff,1));
 root.add(buildingRoot);
 const receivers=new AircraftReceivers();receivers.watch(buildingRoot);
 const geometry=new THREE.BoxGeometry(1,2,1),map=new THREE.DataTexture(new Uint8Array([37,141,230,255]),1,1);
 map.needsUpdate=true;
 const material=new THREE.MeshStandardMaterial({map}),model=new THREE.Group();
 for(let i=0;i<36;i++){
  const mesh=new THREE.Mesh(geometry,material);
  mesh.position.set(i%6-2.5,1,Math.floor(i/6)-2.5);mesh.name='panel'+i;model.add(mesh);
 }
 const box=new THREE.Box3().setFromObject(model),key='house-a';
 const row={id:'facade',bounds:[[-3,0,-103],[6,2,6]],kind:'house',fit:{nativeScale:1,entrance:{floor:0}},
  interior:[{nativeNode:'panel0',index:9}],damage:{}};
 const entry={row,key,mask:new VillageDamageMask(row,{nativeOnly:true})};
 const asset={model,measured:{box,outer:box,floor:0}};
 const village=Object.assign(Object.create(VillageView.prototype),{
  root,buildingRoot,buildings:new Map([[row.id,entry]]),assetBank:new Map([[key,asset]]),
  modelStatus:{},modelErrors:{},constructionRoot:new THREE.Group(),interior:{set(){}}
 });
 const r=room.renderer,previous=r.getRenderTarget();
 try{
  r.setRenderTarget(null);room.registerWorldAssetScene(scene);
  village.setModelPreparationRange([0,0,0],80);
  village.updateRange({x:0,z:30},80);
  require(!entry.imported,'No GLB outside the existing preparation radius');
  village.updateRange({x:0,z:0},80);
  const placed=entry.imported;
  require(placed&&!placed.visible&&placed.parent===buildingRoot,'Lead distance must not expose the house');
  const batch=placed.getObjectByName('Batched original building surfaces');
  require(placed.userData.villageBatchedDraws===34&&batch&&placed.getObjectByName('panel0'),'Only independent static mesh draws may be merged');
  require(receivers.patched.has(batch.material)&&batch.customDepthMaterial,'Preserve aircraft shadows and depth damage mask');
  await room.worldAssetQueue;
  require(!placed.visible&&room.worldWarmTextures.get(map)===map.version&&room.worldWarmGeometries.has(batch.geometry),'Hidden facade should reach the GPU during approach');
  const programs=r.info.programs.length;
  village.updateRange({x:0,z:-25},80);
  const camera=new THREE.PerspectiveCamera(60,1,.1,80);camera.position.set(0,1,-85);camera.lookAt(0,1,-100);
  r.render(scene,camera);
  require(placed.visible&&r.info.render.calls===2&&r.info.render.triangles===432,'36 source parts keep all 432 triangles in two camera draws');
  require(programs===r.info.programs.length&&r.getContext().getError()===0,'Revealing the facade must reuse its prepared programs');
  console.log('Prepared village approach',JSON.stringify({draws:r.info.render.calls,triangles:r.info.render.triangles,merged:placed.userData.villageBatchedDraws}));

  // The actual complete-world path also prepares every distant instance,
  // even when a nearer plot already uses the same cached GLB.
  const remote={...row,id:'remote',bounds:[[-3,0,-353],[6,2,6]],interior:[...row.interior,{index:10}]};
  const distant={row:remote,key,mask:new VillageDamageMask(remote,{nativeOnly:true})};
  const furniture=new THREE.Group(),shelf=new THREE.BoxGeometry(),broken=new THREE.BoxGeometry(),site=new THREE.PlaneGeometry();
  try{
   furniture.add(new THREE.Mesh(shelf,material),new THREE.Mesh(broken,material));
   furniture.visible=furniture.children[1].visible=false;
   village.interiorRoot=new THREE.Group();village.interiorRoot.add(furniture);
   village.interior.entries=new Map([['remote:10',{root:furniture,intact:true}]]);
   village.constructionRow={bounds:remote.bounds};
   village.constructionSurface=new THREE.InstancedMesh(site,material,2);
   village.constructionSurface.setMatrixAt(1,new THREE.Matrix4().makeTranslation(3,0,0));
   village.constructionRoot.add(village.constructionSurface);
   root.add(village.interiorRoot,village.constructionRoot);
   village.modelStatus.construction='ready';
   village.buildings.set(remote.id,distant);
   village.setModelPreparationRange([0,0,0],80,true);
   village.updateRange({x:0,z:0},80);
   const original=distant.imported;
   require(original&&!original.visible&&village.pendingBuildingInstances().includes(distant),'Distant original must wait for GPU preparation behind the range gate');
   await room.worldAssetQueue;await Promise.resolve();
   require(!village.pendingBuildingInstances().length&&village.modelStatus.construction==='ready','All plots must complete before entry');
   require(room.worldWarmGeometries.has(shelf)&&room.worldWarmGeometries.has(site)&&!room.worldWarmGeometries.has(broken),'Prepare intact furnishings and construction, never hidden damage fragments');
   require(village.constructionSurface.count===2&&village.constructionSurface.instanceMatrix.array[28]===3,'Shared buffer preparation must preserve instance placement');
   const done=room.worldAssetQueue;
   for(const z of [-350,0,-350,0]){
    village.updateRange({x:0,z},80);
    require(distant.imported===original&&original.visible===(z===-350)&&room.worldAssetQueue===done,'Range crossings only cull the resident original');
   }
  }finally{
   distant.release?.();distant.mask.dispose();shelf.dispose();broken.dispose();village.constructionSurface.dispose();site.dispose();
  }
 }finally{
  r.setRenderTarget(previous);entry.release?.();entry.mask.dispose();receivers.dispose();
  for(const g of asset.renderBatches?.values()||[])g.dispose();
  geometry.dispose();map.dispose();material.dispose();
 }
}

// Real pinned fleet GLBs, using the same traffic loader and GPU queue as entry.
// Two taxis share a template but keep their own live wheels and materials.
export async function verifyOriginalFleet(keys){
 const renderer=new THREE.WebGLRenderer({antialias:false});renderer.setSize(96,96);
 const camera=new THREE.PerspectiveCamera(60,1,.05,350),scene=new THREE.Scene();
 const room=Object.assign(Object.create(RoomRenderer.prototype),{renderer,camera});
 room.registerWorldAssetScene(scene);
 scene.add(new THREE.HemisphereLight(0xffffff,0x909090,2));
 const traffic=new TrafficView(scene,{streaming:true});
 const profile=traffic.performance={driverRadius:24,carRadius:120};
 const fixture={traffic,performance:profile,trafficNight:0,peers:new Map(),models:{entries:new Map()},
  nature:{assetReady:Promise.resolve(),vegetation:{assetReady:Promise.resolve()}},
  village:{parks:{beachReady:Promise.resolve(),beachModels:new Map()}},updateSky(){},step(){}};
 const prepare=()=>FreeWorldView.prototype.prepareSpawn.call(fixture,{
  position:[0,0,240],needs:{completeWorld:true,cars:[]},maxWaitMs:90000});
 const rows=[...keys,'luxury-suv'].map((assetModel,i)=>({id:'car-'+i,kind:assetModel==='luxury-suv'?'taxi':'sedan',
  assetModel,hp:100,damage:[0,0,0,0],color:'#efbb30',position:[(i-3)*3,0,0],speed:0,steer:0,yaw:0,spawnSeq:1}));
 try{
  traffic.sync(rows);await prepare();
  const actors=rows.map(({id})=>traffic.cars.get(id)),originals=actors.map(a=>a.model);
  for(const a of actors)require(a.loadStatus==='ready'&&a.lod===0&&a.assetKey==='premium:'+a.row.assetModel+':0'&&
   !a.root.visible&&a.model.wheels.length===4&&a.model.driver&&a.model.steering,'Incomplete distant original '+a.row.assetModel);
  const taxis=originals.filter((_,i)=>rows[i].kind==='taxi');
  require(taxis[0]!==taxis[1]&&taxis[0].wheels[0].node!==taxis[1].wheels[0].node,'Shared mutable taxi instance');
  const geometries=model=>{const out=new Set();model.root.traverse(n=>{if(n.isMesh)out.add(n.geometry);});return out;};
  const source=geometries(taxis[0]);
  require([...geometries(taxis[1])].some(g=>source.has(g)&&room.worldWarmGeometries?.has(g)),'Missing shared GPU-ready geometry');
  let requests=0,now=performance.now();
  traffic.load=()=>{requests++;};
  traffic.sync(rows);await prepare();
  for(const [z,own,scoped=false] of [[145],[90],[6],[1],[1,'car-3'],[5],[11],[230],[220,null,true],[3]]){
   now+=4100;
   traffic.sync(rows.map(r=>({...r,speed:own?8:0})),[],now/1000,now);
   traffic.step(.016,{x:0,y:0,z},own,!!own,0,now,scoped);
   require(actors.every((a,i)=>traffic.cars.get(a.row.id)===a&&a.model===originals[i]&&a.lod===0&&!a.pending&&
    a.root.visible===(!!scoped||z<120)),'Car changed at '+z+' m');
   if(z===6||z===11){camera.position.set(0,2,z);camera.lookAt(0,1,0);renderer.render(scene,camera);
    require(renderer.info.render.triangles>0&&renderer.getContext().getError()===0,'Failed to draw original fleet');}
  }
  return {originals:originals.length,requests};
 }finally{traffic.clear();room.worldGeometryWarmup?.target.dispose();renderer.dispose();}
}
