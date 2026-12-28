// Exercise the real warm-up methods on real Three/WebGL objects, without
// constructing a hotel or downloading its asset bank. No production API shim.
import * as THREE from 'three';
import {RoomRenderer} from '../web/engine/renderer.js';
import {FreeWorldView} from '../web/engine/free_world.js';
import {prepareVehicleBatches,restoreVehicleBatches} from '../web/engine/free_traffic.js';
import {loadVerifiedModel} from '../web/engine/model_texture_loader.js';
import {roadTiles} from '../web/engine/free_nature.js';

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
