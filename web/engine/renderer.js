import {waitModelShaders} from './model_texture_loader.js';
export {TacticalArena,TACTICAL_WEAPONS} from './tactical_ops.js';
export {splitSolids} from './structure_fracture.js';
export {frontierSolids,aircraftBlocks} from './flight.js';
export {harborSolids,HARBOR_HOTEL} from './harbor.js';
export { RoomPhysics } from './physics.js';
import * as THREE from 'three';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { buildArchitecture, applyRoomDaylight, configureHotelWindowCamera, hotelWindowCoverage, hotelWindowTextureTransform, hotelWindowNeedsRender, HOTEL_WINDOW_DISPLAY, HOTEL_WINDOW_PLANE_X, HOTEL_WINDOW_APERTURE_X } from './architecture.js';
export { curtainBounds } from './architecture.js';
import { XRMode } from './xr.js';
import { createFlashlight, updateFlashlight } from './flashlight.js';
import { ShotEffects } from './shotfx.js';
import {buildCombatProp,createMeleeView,stepMeleeView} from './combat_visual.js';
import {impactStainMaterial} from './wound_detail.js';
import { ImpactMarks } from './impact_marks.js';
import { WallMeshes } from './wall_mesh.js';
import { WALLS, floorSupported } from './wall_layout.js';
import { inspectHand, poseContactHand } from './avatar_hands.js';
export { WALLS, REMOVED, cellBox, solidRuns, solidContains, solidRay, floorSupported, nearestCell } from './wall_layout.js';
import { isolateDisplayProp } from './display_prop.js';
import { buildRoomDecor, fitDecor, fitOriginalHotelFurniture, findHotelTVScreen } from './room_decor.js';
import { withAssetDeadline } from './optional_asset.js';
import {startupAsset,startupFetch,startupError,startupProgress} from './startup_assets.js';
export {startupHealth,startupError,assetTransferMonitor} from './startup_assets.js';
import {EXTRA_WEAPONS,STANDARD_WEAPON_MODELS,PACK_WEAPONS,isOneHandedWeapon,fitPackWeapon} from './weapon_pack.js';
import WEAPON_ASSETS from './weapon_pack_assets.json';
export {EXTRA_WEAPONS,STANDARD_WEAPON_MODELS,PACK_WEAPONS,isAutomaticWeapon,weaponSoundVariant} from './weapon_pack.js';
import { HOTEL_LAYOUT, hotelMaterials, applyPhotoMaterials, createHotelModel } from './hotel_room.js';
export { HOTEL_LAYOUT };
import { buildPortalDoor, PORTAL_SIDES } from './portal_door.js';
import { HotelLobbyView } from './hotel_lobby.js';
export { villageParts, villageColliders } from './village_damage.js';
export { policeStationSolids } from './police_station.js';
export { fireStationSolids } from './fire_station.js';
export {terrainHeight,terrainWater} from './free_terrain.js';
export {vehicleBlocked,vehicleInReach,nearestVehicle,vehicleCameraPose,vehicleOrbitPose} from './free_traffic.js';
import {configureAvatarQuality} from './avatar_images.js';
import {configureModelTextureCompression} from './model_texture_loader.js';
export {modelTextureStats} from './model_texture_loader.js';
export {avatarPreparationStats} from './realistic_character.js';
import {worldPixelRatio,freeSkyState} from './free_world.js';
import {WorldGpuTimer} from './world_gpu_timer.js';
import {withOffscreenShadowCasters,withHiddenWorldMatrices} from './world_render_pass.js';
import {npcPaletteCounters} from './npc_skin_palette.js';
export { FREE_LAYOUT, FreeWorldView, freeBounds, freeRay, freePlacement, freeBlocked, freeGround, freeExitAt, freeSecretDoorAt, freeSkyState, freeModelPlacement, freeBox, freeNearbyObstacles, validSceneIndex, bindSceneIndex, updateTreeSlots, WorldPerformance, drivingWorldProfile, WORLD_PERFORMANCE_PROFILES } from './free_world.js';
import { NeighborRoomView, HallFacadeViews, hotelOpenings } from './hotel_connections.js';
export { hotelOpenings } from './hotel_connections.js';
import { CharacterStudio, createCharacter, animateCharacter, disposeCharacter } from './character.js';
import { RoomModels, buildRoomMirror } from './room_customization.js';
import { resetRoomAvatarPose, applyJumpPose, applyRoomAvatarPose, updateRoomAvatarProp, clearRoomAvatarProps } from './avatar_room_pose.js';
export { resetRoomAvatarPose, applyRoomAvatarPose, updateRoomAvatarProp, clearRoomAvatarProps, avatarPropGrips, syncAvatarWounds } from './avatar_room_pose.js';
export { CHARACTER_OPTIONS, DEFAULT_CHARACTER, normalizeCharacter, CharacterStudio, createHotelNpc, animateCharacter, disposeCharacter } from './character.js';
export { LOBBY_LAYOUT, LOBBY_CAPACITY, lobbyDoor, lobbyWalkable, lobbyDoorAt, freeWorldDoorAt, tacticalDoorAt } from './lobby_layout.js';
export { PORTAL_SIDES };
export { DECOR } from './room_decor.js';

const BASE='/assets/polyhaven/';
const MATERIAL_SIZE={wooden_floor_01:2.1,white_plaster_02:2.5,oak_veneer_01:.95,rough_linen:.42};
const HOTEL_MODELS=['sofa','table','chair','coffee_table','crate','tv_stand'];

function collectWorldTextures(object,textures){
  // Depth atlases and other render targets belong to their render passes.
  const add=texture=>{
    if(texture?.isTexture&&!texture.isRenderTargetTexture&&!texture.isDepthTexture&&!texture.isFramebufferTexture)textures.add(texture);
  };
  for(const material of object.material?(Array.isArray(object.material)?object.material:[object.material]):[]){
    for(const value of Object.values(material))add(value);
    for(const uniform of Object.values(material.uniforms||{}))add(uniform?.value);
  }
}

export class RoomRenderer {
  constructor(canvas, quality, lighting, status){
    this.quality=quality; this.lighting=lighting; this.status=status;
    this.renderer=new THREE.WebGLRenderer({canvas,antialias:quality==='2k',powerPreference:'high-performance'});
    configureAvatarQuality(quality);
    configureModelTextureCompression(this.renderer);
    this.worldWarmGeometries=new WeakSet();
    this.worldWarmGeometryObserved=new WeakSet();
    canvas.addEventListener('webglcontextrestored',()=>{
      this.worldWarmGeometries=new WeakSet();
      this.worldWarmTextures=new WeakMap();
      this.worldGpuTimer=null;this.worldGpuScene=null;
    });
    canvas.addEventListener('webglcontextlost',()=>{this.worldGpuTimer?.fail('context-lost');});
    this.renderer.outputColorSpace=THREE.SRGBColorSpace;
    this.renderer.toneMapping=THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure=1.02;
    this.renderer.shadowMap.enabled=true;
    this.renderer.shadowMap.type=THREE.PCFSoftShadowMap;
    this.scene=new THREE.Scene();
    this.effects=new ShotEffects(this.scene);
    this.impacts=new ImpactMarks();
    this.walls=new WallMeshes(this.impacts);
    this.scene.background=new THREE.Color(0xc8d6df);
    this.scene.fog=new THREE.Fog(0xc8d6df,70,300);
    this.camera=new THREE.PerspectiveCamera(65,1,.05,350);
    this.rig=new THREE.Group();this.scene.add(this.rig);this.rig.add(this.camera);
    this.xrMode=new XRMode(this);
    this.flashlight=createFlashlight(quality);

    this.weaponRoot=new THREE.Group();
    this.camera.add(this.weaponRoot);
    this.weaponRoot.position.set(.24,-.25,-.44);
    this.weaponRoot.rotation.set(.02,.16,0);
    this.weaponModels={pistol:this.buildPistol(),rifle:this.buildRifle(),m16:this.buildM16(),
      shotgun:buildCombatProp('shotgun'),launcher:buildCombatProp('launcher')};
    for(const id of Object.keys(EXTRA_WEAPONS)){
      const pending=this.weaponModels[id]=new THREE.Group();pending.userData.originalWeaponUnavailable=true;
    }
    for(const model of Object.values(this.weaponModels)){ model.visible=false; this.weaponRoot.add(model); }
    this.weaponRoot.visible=false;
    this.viewHands={};
    this.currentWeapon=null;
    this.photoPaths={};this.propPaths={};this.realismStatus={};
    this.kick=0;this.reloadProgress=0;
    this.swayTime=0;


    const shCanvas=document.createElement('canvas');
    shCanvas.width=shCanvas.height=128;
    const ctx=shCanvas.getContext('2d');
    const grad=ctx.createRadialGradient(64,64,8,64,64,64);
    grad.addColorStop(0,'rgba(0,0,0,.60)');
    grad.addColorStop(.55,'rgba(0,0,0,.23)');
    grad.addColorStop(1,'rgba(0,0,0,0)');
    ctx.fillStyle=grad;ctx.fillRect(0,0,128,128);
    this.shadowTexture=new THREE.CanvasTexture(shCanvas);
    this.contactShadows={};

    this.materials=new Map();
    this.geometries=new Map();
    this.chipGeometries=new Map();
    this.textured={};
    this.models={};
    this.pool=[];
    this.staticGroup=new THREE.Group();
    this.dynamicGroup=new THREE.Group();
    this.scene.add(this.staticGroup,this.dynamicGroup);

    const hemi=new THREE.HemisphereLight(0xf5f2eb,0xb2a393,.36);
    this.scene.add(hemi);this.roomHemi=hemi;this.roomIndoorLight=true;

    const sun=new THREE.DirectionalLight(0xffead1,2.5);
    sun.position.set(-8,3.65,-1.7);
    sun.target.position.set(.8,.35,.15);
    sun.castShadow=true;
    const shadowSize=quality==='1k'?1024:2048;
    sun.shadow.mapSize.set(shadowSize,shadowSize);
    Object.assign(sun.shadow.camera,{left:-7,right:7,top:7,bottom:-7,near:.1,far:22});
    sun.shadow.normalBias=.023;
    sun.shadow.radius=3;
    sun.shadow.bias=-.00015;
    this.scene.add(sun,sun.target);this.roomSun=sun;

    RectAreaLightUniformsLib.init();
    const windowFill=new THREE.RectAreaLight(0xeaf0f5,4.0,2.2,1.5);
    windowFill.position.set(-4.15,1.78,-1);
    windowFill.lookAt(.2,1.5,-1);
    this.scene.add(windowFill);
    // Soft window spill produces furniture shadows even when the exterior sun is occluded.
    const spill=new THREE.SpotLight(0xffefd9,42,12,Math.PI/3,.72,2);spill.position.set(-4.51,2.36,-1.0);spill.target.position.set(-.8,.3,.4);spill.castShadow=true;spill.shadow.mapSize.set(shadowSize,shadowSize);spill.shadow.normalBias=.024;spill.shadow.bias=-.0002;spill.shadow.camera.near=.1;spill.shadow.camera.far=13;this.scene.add(spill,spill.target);this.windowDaylight={fill:windowFill,spill};

    const ceilingBounce=new THREE.PointLight(0xffefd9,2.0,10,2);
    ceilingBounce.position.set(0,2.75,.2);
    this.scene.add(ceilingBounce);this.ceilingLight=ceilingBounce;

    this.cursor=0;this.width=0;this.height=0;this.dpr=0;
    this.onLost=e=>{e.preventDefault();this.status('Grafikkontext verloren. Bitte Seite neu laden.');};
    canvas.addEventListener('webglcontextlost',this.onLost);
  }

  async waitForWorldPreparation(signal){
    if(!this.worldWarmupPending)return;
    const pending=this.worldWarmupPending,canvas=this.renderer.domElement;
    await new Promise((resolve,reject)=>{
      let timer;const clean=()=>{clearTimeout(timer);signal?.removeEventListener('abort',cancel);canvas.removeEventListener('webglcontextlost',lost);};
      const finish=(error)=>{clean();error?reject(error):resolve();};
      const cancel=()=>finish(new DOMException('Laden abgebrochen','AbortError'));
      const lost=()=>finish(Error('Grafikkontext verloren. Bitte das Spiel neu laden.'));
      if(signal?.aborted){cancel();return;}
      if(this.renderer.getContext().isContextLost()){lost();return;}
      signal?.addEventListener('abort',cancel,{once:true});canvas.addEventListener('webglcontextlost',lost);
      timer=setTimeout(()=>finish(Error('Shader-Vorbereitung antwortet nicht. Bitte das Spiel neu laden.')),60000);
      pending.then(()=>finish(),finish);
    });
  }

  cullOffscreenWorldActors(scene,restoreForShadows=false){
    // Cull complete actor subtrees with the existing conservative 4m
    // envelope (including worn/wielded accessories). On shadow frames only
    // do this if the independent depth pass restores the hidden casters.
    if(scene.userData.worldShadowPending&&!restoreForShadows)return [];
    this.camera.updateMatrixWorld(true);
    const frustum=this.actorFrustum??=new THREE.Frustum();
    const matrix=this.actorFrustumMatrix??=new THREE.Matrix4();
    const sphere=this.actorFrustumSphere??=new THREE.Sphere();
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(this.camera.projectionMatrix,this.camera.matrixWorldInverse));
    const hidden=[];
    for(const root of scene.children){
      if(!root.visible||!root.worldActorCull)continue;
      sphere.center.copy(root.position);sphere.center.y+=1;
      sphere.radius=4*Math.max(1,Math.abs(root.scale.x),Math.abs(root.scale.y),Math.abs(root.scale.z));
      if(!frustum.intersectsSphere(sphere)){
        // A light can illuminate the visible scene even if its owner is
        // completely off-camera. Keep these rare actors in every pass.
        let hasLight=false;root.traverseVisible(o=>{if(o.isLight)hasLight=true;});
        if(!hasLight){root.visible=false;hidden.push(root);}
      }
    }
    return hidden;
  }

  sampleWorldDrawSources(scene,now){
    if(this.worldDrawScene===scene&&now-(this.worldDrawAt??-Infinity)<1000)return;
    this.worldDrawScene=scene;this.worldDrawAt=now;
    // Inspect the renderer's existing draw list, not a second scene render
    // or a full traversal every frame. Counts describe the primary passes;
    // transparent double-sided objects can use two actual draw calls.
    try{
      const list=this.renderer.renderLists?.get(scene,0);
      if(!list){this.worldDrawSources='';return;}
      const totals=new Map(),classified=new Map();
      const category=object=>{
        if(classified.has(object))return classified.get(object);
        const value=object.worldRenderClass||(object.parent&&object.parent!==scene?category(object.parent):'Sonstiges');
        classified.set(object,value);return value;
      };
      for(const rows of [list.opaque,list.transmissive,list.transparent])for(const item of rows||[]){
        const key=category(item.object);
        const count=item.material?.transparent&&item.material.side===THREE.DoubleSide&&!item.material.forceSinglePass?2:1;
        totals.set(key,(totals.get(key)||0)+count);
      }
      this.worldDrawSources=[...totals].sort((a,b)=>b[1]-a[1]).map(([k,v])=>k+':'+v).join(' ').slice(0,200);
    }catch{this.worldDrawSources='';}
  }

  warmWorldTexture(texture){
    this.worldWarmTextures??=new WeakMap();
    this.worldWarmObserved??=new WeakSet();
    if(this.worldWarmTextures.get(texture)===texture.version)return false;
    this.renderer.initTexture(texture);
    this.worldWarmTextures.set(texture,texture.version);
    if(!this.worldWarmObserved.has(texture)){
      this.worldWarmObserved.add(texture);
      texture.addEventListener('dispose',()=>this.worldWarmTextures.delete(texture));
    }
    return true;
  }

  *worldGeometryBatches(geometries){
    let batch=[],bytes=0;
    for(const geometry of geometries){
      if(this.worldWarmGeometries?.has(geometry)||geometry.isInstancedBufferGeometry)continue;
      const size=[geometry.index,...Object.values(geometry.attributes)].reduce((n,a)=>
        n+(a?.array?.byteLength||a?.data?.array?.byteLength||0),0);
      if(batch.length&&(batch.length>=4||bytes+size>2*1024*1024)){
        yield batch;batch=[];bytes=0;
      }
      batch.push(geometry);bytes+=size;
    }
    if(batch.length)yield batch;
  }

  warmWorldGeometryBatch(geometries){
    // compileAsync prepares shader programs, not vertex/index buffer
    // uploads. Render a tiny private target using the actual geometries.
    // Upload their complete attributes but submit at most one triangle.
    // The full authored draw ranges are restored synchronously before any
    // gameplay frame can see them. Never modify or replace the GLB meshes.
    const r=this.renderer;
    if(r.xr?.isPresenting||r.getContext().isContextLost())return;
    this.worldWarmGeometries??=new WeakSet();
    this.worldWarmGeometryObserved??=new WeakSet();
    if(!this.worldGeometryWarmup){
      const scene=new THREE.Scene(),camera=new THREE.OrthographicCamera(-1,1,1,-1,.01,10);
      camera.position.z=2;
      const material=new THREE.MeshBasicMaterial({colorWrite:false,depthWrite:false,depthTest:false});
      this.worldGeometryWarmup={scene,camera,material,target:new THREE.WebGLRenderTarget(1,1)};
    }
    const {scene,camera,material,target}=this.worldGeometryWarmup;
    const previous=r.getRenderTarget(),face=r.getActiveCubeFace(),mip=r.getActiveMipmapLevel();
    const shadows=r.shadowMap.enabled,restore=[];
    try{
      for(const geometry of geometries){
        if(this.worldWarmGeometries.has(geometry)||geometry.isInstancedBufferGeometry)continue;
        const {start,count}=geometry.drawRange;
        restore.push([geometry,start,count]);
        geometry.setDrawRange(start,Math.min(3,count));
        const mesh=new THREE.Mesh(geometry,material);
        mesh.frustumCulled=false;scene.add(mesh);
      }
      if(!restore.length)return;
      r.shadowMap.enabled=false;r.setRenderTarget(target);r.render(scene,camera);
      for(const [geometry] of restore){
        this.worldWarmGeometries.add(geometry);
        if(!this.worldWarmGeometryObserved.has(geometry)){
          this.worldWarmGeometryObserved.add(geometry);
          geometry.addEventListener('dispose',()=>this.worldWarmGeometries.delete(geometry));
        }
      }
    }finally{
      for(const [geometry,start,count] of restore)geometry.setDrawRange(start,count);
      scene.clear();r.setRenderTarget(previous,face,mip);r.shadowMap.enabled=shadows;
    }
  }

  registerWorldAssetScene(scene){
    this.worldAssetScenes??=new WeakSet();
    if(this.worldAssetScenes.has(scene))return;
    this.worldAssetScenes.add(scene);
    scene.userData.prepareImportedWorldModel=(model,alive)=>this.queueWorldModel(model,scene,alive);
  }

  queueWorldModel(model,scene,alive){
    const paint=()=>new Promise(resolve=>{
      // Yield a complete frame before each potentially costly upload.
      // Keep cancellation/hidden tabs from wedging the serialized queue.
      let raf=0,timer=0,done=false;
      const finish=()=>{if(done)return;done=true;cancelAnimationFrame(raf);clearTimeout(timer);resolve();};
      if(document.hidden)timer=setTimeout(finish,16);
      else{raf=requestAnimationFrame(()=>{raf=requestAnimationFrame(finish);});timer=setTimeout(finish,100);}
    });
    const run=async()=>{
      if(!alive()||this.renderer.getContext().isContextLost())return;
      const textures=new Set(),geometries=new Set();
      model.traverseVisible(object=>{
        if(object.isMesh&&object.geometry?.isBufferGeometry&&!object.isInstancedMesh)
          geometries.add(object.geometry);
        collectWorldTextures(object,textures);
      });
      // One previously unseen texture per display interval, rather than a
      // burst of 18+ uploads inside renderer.render(). Keep texture versions
      // and disposal semantics intact; shared original textures stay shared.
      for(const texture of textures){
        if(!alive())return;
        if(this.worldWarmTextures?.get(texture)===texture.version)continue;
        await paint();if(!alive()||this.renderer.getContext().isContextLost())return;
        this.warmWorldTexture(texture);
      }
      // Texture upload alone does not prepare a newly streamed model's
      // shader variants. Compile detached originals against the actual
      // world lighting before the caller attaches them to the live scene.
      await paint();
      if(!alive()||this.renderer.getContext().isContextLost())return;
      let compiled;
      if(this.worldShaderWaitDisabled)this.renderer.compile(model,this.camera,scene);
      else try{
        const existing=new Set(this.renderer.info.programs);
        const pending=waitModelShaders(this.renderer,model,this.camera,scene,alive);
        // compile() registers the programs synchronously. Take the difference
        // before any unrelated frame or loading task can add another one.
        const added=this.renderer.info.programs.filter(program=>!existing.has(program));
        await pending;
        compiled=added;
      }
      catch(error){this.worldShaderWaitDisabled=true;console.warn('Modell-Shader: weitere asynchrone Wartezeiten werden übersprungen',error.message||error);}
      for(const batch of this.worldGeometryBatches(geometries)){
        if(!alive())return;
        await paint();
        if(!alive()||this.renderer.getContext().isContextLost())return;
        this.warmWorldGeometryBatch(batch);
      }
      // Give the driver the above upload intervals to complete linking.
      // On the first use of a variant resolve at most one per live turn.
      for(const program of compiled||[]){
        if(!alive())return;
        await paint();
        if(!alive()||this.renderer.getContext().isContextLost())return;
        if(program.program)program.getUniforms?.();
      }
    };
    const job=(this.worldAssetQueue||Promise.resolve()).catch(()=>{}).then(run);
    this.worldAssetQueue=job.catch(()=>{});
    return job;
  }

  async prepareWorld(scene,{position,target,signal,fullWorld=false,onProgress=()=>{}}={}){
    const check=()=>{if(signal?.aborted)throw new DOMException('Laden abgebrochen','AbortError');};
    const paint=()=>new Promise((resolve,reject)=>{
      let id,timer;const stop=()=>{cancelAnimationFrame(id);clearTimeout(timer);signal?.removeEventListener('abort',cancel);document.removeEventListener('visibilitychange',hidden);};
      const done=()=>{stop();resolve();},cancel=()=>{stop();reject(new DOMException('Laden abgebrochen','AbortError'));};
      const hidden=()=>{if(document.hidden){cancelAnimationFrame(id);clearTimeout(timer);timer=setTimeout(done,0);}};
      if(signal?.aborted){cancel();return;}signal?.addEventListener('abort',cancel,{once:true});document.addEventListener('visibilitychange',hidden);
      if(document.hidden)timer=setTimeout(done,0);else{timer=setTimeout(done,150);id=requestAnimationFrame(()=>{id=requestAnimationFrame(done);});}
    });
    check();
    await this.waitForWorldPreparation(signal);check();
    const camera=this.camera.clone(false);camera.position.set(...position);camera.lookAt(...target);
    camera.far=scene.userData.worldViewFar??this.camera.far;
    const gameplayProjection={far:camera.far,fov:camera.fov,aspect:camera.aspect};
    // The full world spans 300x300m. Only the private preparation camera
    // sees that distance; the actual gameplay camera and fog never change.
    if(fullWorld){camera.far=450;camera.fov=90;camera.aspect=Math.max(1,camera.aspect);}
    camera.updateProjectionMatrix();camera.updateMatrixWorld(true);scene.updateMatrixWorld(true);
    this.registerWorldAssetScene(scene);
    // Warm the already-resident entry scene in all horizontal directions.
    // Previously turning away from the initial camera could trigger first
    // use of dozens of vertex buffers, textures and shaders during play.
    const originalDirection=new THREE.Vector3().subVectors(new THREE.Vector3(...target),camera.position);
    const directions=Array.from({length:6},(_,i)=>originalDirection.clone().applyAxisAngle(new THREE.Vector3(0,1,0),(i+1)*Math.PI/3));
    const frusta=directions.map(direction=>{
      camera.lookAt(camera.position.clone().add(direction));camera.updateMatrixWorld(true);
      return new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    });
    camera.lookAt(...target);camera.updateMatrixWorld(true);
    const visible=[];
    scene.traverseVisible(object=>{if((object.isMesh||object.isPoints||object.isLine||object.isSprite)&&(!object.frustumCulled||object.isSprite||frusta.some(frustum=>frustum.intersectsObject(object))))visible.push(object);});
    // Prepare the weather programs on entry,
    // including dry starts. No precipitation is drawn for this preload.
    for(const object of scene.children)if(!object.visible&&object.userData.prepareWeather)visible.push(object);
    if(scene.prepareShots)visible.push(...scene.prepareShots);
    if(scene.prepareBlastMarks)visible.push(...scene.prepareBlastMarks);
    // Prime the one shared distant-tree shader/atlas during the loading
    // screen even when the starting position only sees close forest tiles.
    const treeImpostor=scene.userData.prepareTreeImpostor?.();
    if(treeImpostor&&!visible.includes(treeImpostor))visible.push(treeImpostor);
    // Include only resident public exteriors missed by the spawn views.
    // Walk the actual, damage-aware models without making any parent visible,
    // widening the camera or requesting a single additional asset.
    const distantGeometry=new Set(),roots=scene.userData.publicGraphicsRoots?.();
    if(roots?.length){
      const selected=new Set(visible);
      for(const root of roots)root.traverseVisible(object=>{
        if(!object.isMesh||object.isInstancedMesh||!object.geometry?.isBufferGeometry||
           object.material?.visible===false||selected.has(object))return;
        selected.add(object);visible.push(object);distantGeometry.add(object.geometry);
      });
    }
    // Three 0.170 compileAsync accepts an Object3D plus the target scene.
    // Its compile traversal otherwise includes invisible far-away meshes.
    // This temporary traversal shares the real meshes/materials without
    // cloning a GLB, reparenting it or retaining another scene/texture cache.
    const objects=new THREE.Group();objects.traverse=visit=>{for(const object of visible)visit(object);};
    onProgress({phase:'Shader werden vorbereitet',detail:fullWorld?'Materialien der Spielwelt':'Materialien des Startbereichs',ratio:null});
    // r170 picks tone mapping and output color space from the active target
    // during the synchronous part of compileAsync. Compile for the canvas.
    const r=this.renderer,priorTarget=r.getRenderTarget(),priorFace=r.getActiveCubeFace(),priorMip=r.getActiveMipmapLevel();
    const existing=new Set(r.info.programs);
    let compilation;
    try{
      if(priorTarget)r.setRenderTarget(null);
      compilation=r.compileAsync(objects,camera,scene);
    }finally{if(priorTarget)r.setRenderTarget(priorTarget,priorFace,priorMip);}
    this.worldWarmupPending=compilation;
    compilation.finally(()=>{if(this.worldWarmupPending===compilation)this.worldWarmupPending=null;}).catch(()=>{});
    const compiled=r.info.programs.filter(program=>!existing.has(program));
    // Three's in-flight shader check cannot be cancelled. UI cancellation
    // is immediate; the caller retains this one view until that check ends,
    // so disposed materials cannot be visited by a late shader callback.
    await this.waitForWorldPreparation(signal);check();
    // Without KHR_parallel_shader_compile, Three reports ready immediately.
    // Its first uniform lookup can still wait for linking and attribute
    // discovery. Resolve only this pass's new programs while input is paused.
    let slice=performance.now();
    for(const program of compiled){
      if(program.program&&!r.getContext().isContextLost())program.getUniforms?.();
      if(performance.now()-slice>=6){await paint();check();slice=performance.now();}
    }
    const textures=new Set();
    for(const object of visible)collectWorldTextures(object,textures);
    // The model queue has already uploaded much of the resident map.
    // Count those textures for progress without waiting two frames per pair.
    let done=0,uploads=0;
    for(const texture of textures){
      check();if(this.warmWorldTexture(texture))uploads++;
      done++;
      onProgress({phase:'Texturen werden an die Grafikkarte übertragen',detail:done+' / '+textures.size+' Texturen',ratio:done/textures.size});
      if(uploads>=2||done%64===0){await paint();uploads=0;}
    }
    // Six spawn draws upload local buffers only. While input is paused, fit
    // up to four streaming batches in a slice so tiny parts don't each cost
    // two extra display frames. Yield sooner when a batch is expensive.
    let prepared=0,batches=0;
    slice=performance.now();
    for(const batch of this.worldGeometryBatches(distantGeometry)){
      check();
      if(batches>=4||performance.now()-slice>=6){
        await paint();check();slice=performance.now();batches=0;
      }
      this.warmWorldGeometryBatch(batch);
      prepared+=batch.length;batches++;
      onProgress({phase:'Außenmodelle werden vorbereitet',detail:prepared+' Geometrien',ratio:null});
    }
    const renderPhase=fullWorld?'Spielwelt wird gerendert':'Startbereich wird gerendert';
    check();onProgress({phase:renderPhase,detail:'Geometrie und Schatten vorbereiten',ratio:null});
    await paint();check();
    const oldTarget=r.getRenderTarget(),face=r.getActiveCubeFace(),mip=r.getActiveMipmapLevel();
    try{
      this.renderer.setRenderTarget(null);
      // Actual draws also prepare skinning/bone textures and shader variants
      // that a generic geometry-only upload cannot initialize.
      for(let i=0;i<directions.length;i++){
        check();camera.lookAt(camera.position.clone().add(directions[i]));camera.updateMatrixWorld(true);
        this.renderer.render(scene,camera);
        onProgress({phase:renderPhase,detail:'Blickrichtungen '+(i+1)+' / '+directions.length,ratio:(i+1)/directions.length});
        if(i+1<directions.length)await paint();
      }
      if(fullWorld){
        Object.assign(camera,gameplayProjection);camera.updateProjectionMatrix();
        camera.lookAt(...target);camera.updateMatrixWorld(true);
      }
    }finally{this.renderer.setRenderTarget(oldTarget,face,mip);}
    check();
  }

  makeBox(size,pos,mat,parent,rotation=[0,0,0]){
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(...size),mat);
    mesh.position.set(...pos);mesh.rotation.set(...rotation);mesh.castShadow=true;mesh.receiveShadow=true;
    parent.add(mesh);return mesh;
  }

  makeCylinder(rt,rb,h,segments,pos,mat,parent,rotation=[0,0,0]){
    const mesh=new THREE.Mesh(new THREE.CylinderGeometry(rt,rb,h,segments),mat);
    mesh.position.set(...pos);mesh.rotation.set(...rotation);mesh.castShadow=true;mesh.receiveShadow=true;
    parent.add(mesh);return mesh;
  }

  cosmeticBox(size,pos,mat,parent,rotation=[0,0,0]){
    const radius=Math.min(...size)*.16;const mesh=new THREE.Mesh(new RoundedBoxGeometry(...size,2,radius),mat);mesh.position.set(...pos);mesh.rotation.set(...rotation);parent.add(mesh);return mesh;
  }


  buildPistol(){
    const g=new THREE.Group();
    const metal=new THREE.MeshStandardMaterial({color:0x2b2f34,roughness:.26,metalness:.86,envMapIntensity:.75});
    const blued=new THREE.MeshStandardMaterial({color:0x20252b,roughness:.34,metalness:.78,envMapIntensity:.68});
    const polymer=new THREE.MeshStandardMaterial({color:0x1d1f21,roughness:.84,metalness:.04});
    const grip=new THREE.MeshStandardMaterial({color:0x514136,roughness:.92,metalness:.02});
    this.cosmeticBox([.06,.11,.225],[0,.03,-.02],metal,g);            // slide
    this.cosmeticBox([.052,.07,.175],[0,.005,-.005],blued,g);          // frame
    this.cosmeticBox([.012,.03,.03],[0,.016,.098],blued,g);            // rear sight
    this.cosmeticBox([.01,.018,.018],[0,.024,-.124],blued,g);          // front sight
    this.makeCylinder(.0105,.0105,.052,16,[0,-.004,-.159],metal,g,[Math.PI/2,0,0]); // barrel
    this.cosmeticBox([.021,.025,.038],[0,-.008,-.135],blued,g);        // muzzle block
    this.makeCylinder(.015,.015,.008,18,[0,.005,-.152],polymer,g,[Math.PI/2,0,0]);   // muzzle crown
    this.makeCylinder(.036,.036,.012,22,[0,-.032,.005],polymer,g,[Math.PI/2,0,0]);    // trigger guard
    this.cosmeticBox([.012,.032,.058],[.008,-.028,.056],blued,g,[.62,0,0]);            // trigger
    this.cosmeticBox([.040,.148,.074],[-.003,-.078,.052],grip,g,[0,0,.25]);            // grip
    this.cosmeticBox([.018,.048,.086],[0,-.112,.054],polymer,g,[0,0,.25]);             // backstrap
    this.cosmeticBox([.036,.11,.048],[0,-.115,.022],polymer,g,[0,0,.17]);              // magazine base
    this.cosmeticBox([.008,.042,.095],[.026,-.038,.008],blued,g,[0,0,.08]);            // ejection area / lever
    this.cosmeticBox([.028,.012,.06],[0,.056,-.014],metal,g);                          // top ridge
    this.cosmeticBox([.055,.013,.020],[0,.024,-.102],metal,g);                         // slide nose
    g.rotation.set(.02,.03,0);
    g.position.set(.014,-.022,.01);
    return g;
  }

  buildRifle(){
    const g=new THREE.Group();
    const metal=new THREE.MeshStandardMaterial({color:0x2e3339,roughness:.28,metalness:.84,envMapIntensity:.78});
    const dark=new THREE.MeshStandardMaterial({color:0x212327,roughness:.68,metalness:.16});
    const stock=new THREE.MeshStandardMaterial({color:0x5a4638,roughness:.88,metalness:.02});
    this.cosmeticBox([.072,.13,.18],[.02,.015,.17],stock,g);            // stock
    this.cosmeticBox([.068,.11,.16],[.02,.015,.04],dark,g);             // receiver rear
    this.cosmeticBox([.064,.09,.26],[.02,.03,-.16],dark,g);             // receiver front
    this.cosmeticBox([.052,.056,.42],[.02,.03,-.45],metal,g);           // handguard
    this.makeCylinder(.013,.013,.56,18,[.02,.03,-.46],metal,g,[Math.PI/2,0,0]); // barrel
    this.cosmeticBox([.024,.034,.03],[.02,.032,-.73],metal,g);          // muzzle device
    this.cosmeticBox([.055,.16,.036],[.02,-.055,-.02],dark,g,[.22,0,0]); // mag
    this.cosmeticBox([.036,.12,.055],[.02,-.078,.11],dark,g,[0,0,.28]);  // grip
    this.makeCylinder(.022,.022,.010,20,[.02,-.02,.11],dark,g,[Math.PI/2,0,0]); // trigger guard
    this.cosmeticBox([.030,.030,.085],[.02,.11,-.12],metal,g);          // sight block
    this.cosmeticBox([.016,.11,.016],[.02,.15,-.12],metal,g);           // rear sight post
    this.cosmeticBox([.014,.07,.014],[.02,.118,-.56],metal,g);          // front sight post
    this.cosmeticBox([.016,.026,.085],[.02,.14,-.57],metal,g,[Math.PI/2,0,0]); // front sight hood
    this.cosmeticBox([.074,.022,.11],[.02,.065,-.01],metal,g);          // upper rail
    g.rotation.set(.01,.025,-.035);
    g.position.set(.02,-.01,.02);
    return g;
  }

  // A deliberately stylized local game silhouette, not a mechanical model.
  buildM16(){
    const g=new THREE.Group(),dark=new THREE.MeshStandardMaterial({color:0x22272a,roughness:.67,metalness:.25}),soft=new THREE.MeshStandardMaterial({color:0x343a3b,roughness:.85});
    this.cosmeticBox([.065,.105,.34],[0,0,-.08],dark,g);
    this.cosmeticBox([.068,.085,.22],[0,.005,.19],soft,g);
    this.cosmeticBox([.082,.085,.34],[0,.017,-.37],soft,g);
    this.makeCylinder(.012,.012,.22,12,[0,.02,-.64],dark,g,[Math.PI/2,0,0]);
    this.cosmeticBox([.05,.115,.08],[0,-.075,.045],soft,g,[.18,0,0]);
    this.cosmeticBox([.065,.13,.085],[0,-.075,-.13],dark,g,[.14,0,0]);
    g.userData.front=[0,.02,-.75];return g;
  }

  async loadM16(manifest,path,manager){
    this.realismStatus.m16='local';if(!manifest.m16_obj)return;
    try{
      const raw=await withAssetDeadline(()=>new OBJLoader(manager).loadAsync(path(manifest.m16_obj)),8000);
      const reference=this.weaponModels.m16.clone(true);reference.visible=true;
      const textures=new THREE.TextureLoader(manager);let color=null,normal=null;
      if(manifest.m16_color){color=await withAssetDeadline(()=>textures.loadAsync(path(manifest.m16_color)),8000);color.colorSpace=THREE.SRGBColorSpace;}
      if(manifest.m16_normal)normal=await withAssetDeadline(()=>textures.loadAsync(path(manifest.m16_normal)),8000);
      raw.traverse(o=>{if(o.isMesh){const uv=!!o.geometry?.attributes?.uv;o.material=new THREE.MeshStandardMaterial({color:color&&uv?0xffffff:0x323638,map:uv?color:null,normalMap:uv?normal:null,metalness:.18,roughness:.66});}});
      const root=isolateDisplayProp(raw,reference);this.weaponRoot.remove(this.weaponModels.m16);this.weaponRoot.add(root);this.weaponModels.m16=root;this.propPaths.m16=manifest.m16_obj;this.realismStatus.m16='ready';this.m16Credit=manifest.m16_credit||'OpenGameArt';
    }catch(e){console.warn('Optionales M16-Spielmodell nicht verfuegbar',e);}
  }

  initializeWeaponPack(){
    if(this.weaponPackJobs)return;
    this.weaponPackJobs=new Map();this.weaponPackStates={};
    // An optional manifest request must not disable every weapon. These
    // exact byte lengths and hashes match the checked-in GLBs and build pins.
    // Replace unverified standard visuals rather than relabelling them.
    for(const id of Object.keys(PACK_WEAPONS)){
      if(this.propPaths[id]){this.weaponPackStates[id]='ready';continue;}
      const old=this.weaponModels[id];
      if(!old?.userData.originalWeaponUnavailable){
        if(old)this.weaponRoot.remove(old);
        const pending=new THREE.Group();pending.visible=false;pending.userData.originalWeaponUnavailable=true;
        this.weaponModels[id]=pending;this.weaponRoot.add(pending);
      }
      this.weaponPackStates[id]='pending';
    }
  }

  weaponAssetChanged(id,state){
    this.weaponPackStates[id]=state;
    try{this.onWeaponAssetChanged?.(id,state);}catch(e){console.warn('Weapon inventory update',id,e);}
  }

  async loadWeaponPack(){
    this.initializeWeaponPack();
    const ids=[...Object.keys(STANDARD_WEAPON_MODELS),...Object.keys(EXTRA_WEAPONS)];
    let cursor=0;
    // Small transfers run in a bounded queue. A requested weapon can start
    // immediately and shares a single in-flight job with this preload.
    await Promise.all(Array.from({length:3},async ()=>{
      while(cursor<ids.length)await this.ensureWeaponModel(ids[cursor++]);
    }));
  }

  ensureWeaponModel(id){
    if(!PACK_WEAPONS[id])return Promise.resolve(false);
    this.initializeWeaponPack();
    if(this.propPaths[id])return Promise.resolve(true);
    if(this.weaponPackJobs.has(id))return this.weaponPackJobs.get(id);
    this.weaponAssetChanged(id,'loading');
    const job=Promise.resolve().then(async ()=>{
      const record=WEAPON_ASSETS[id],file=BASE+'weapon-pack/'+id+'.glb?v='+record.sha256.slice(0,12);
      let bytes=null,last;
      for(let attempt=0;attempt<2;attempt++){
        const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),30000);
        try{
          const response=await fetch(file,{cache:attempt?'reload':'default',signal:controller.signal});
          if(!response.ok)throw Error('HTTP '+response.status);
          const raw=await response.arrayBuffer();
          if(raw.byteLength!==record.bytes||new DataView(raw).getUint32(0,true)!==0x46546c67)throw Error('Invalid original weapon bytes');
          if(globalThis.crypto?.subtle){
            const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),b=>b.toString(16).padStart(2,'0')).join('');
            if(digest!==record.sha256)throw Error('Weapon prop checksum mismatch');
          }
          bytes=raw;break;
        }catch(e){last=e;}
        finally{clearTimeout(timeout);}
      }
      if(!bytes)throw last||Error('Weapon download failed');
      // Some browser/driver combinations reject ImageBitmap decoding of
      // embedded textures. Retry the identical GLB using HTML image decode.
      let root=null;
      for(let attempt=0;attempt<2;attempt++){
        try{
          const loader=new GLTFLoader();
          if(attempt)loader.register(parser=>{parser.textureLoader=new THREE.TextureLoader(parser.options.manager);return {name:'SL_weapon_html_image'};});
          const gltf=await withAssetDeadline(()=>loader.parseAsync(bytes,''),25000);
          let textured=false;gltf.scene.traverse(o=>{if(o.isMesh&&o.material?.map?.image)textured=true;});
          if(!textured)throw Error('Original weapon texture unavailable');
          const spec=PACK_WEAPONS[id],key=STANDARD_WEAPON_MODELS[id]?id:spec.family==='automatic'?'m16':'pistol';
          const reference=key==='rifle'?this.buildRifle():key==='m16'?this.buildM16():key==='shotgun'?buildCombatProp('shotgun'):this.buildPistol();
          root=fitPackWeapon(gltf.scene,id,reference);break;
        }catch(e){last=e;}
      }
      if(!root)throw last||Error('Original weapon model failed');
      this.weaponRoot.remove(this.weaponModels[id]);this.weaponRoot.add(root);
      this.weaponModels[id]=root;this.propPaths[id]=file;
      if(this.realismStatus)this.realismStatus[id]='ready';
      // Late loads refresh their own hands and preview only. Never rebuild
      // other props or await optional graphics work on the firing path.
      if(this.handModels&&this.viewHands){
        try{
          const hands=this.buildGloves(id);hands.visible=this.currentWeapon===id;
          if(this.viewHands[id])this.weaponRoot.remove(this.viewHands[id]);
          this.viewHands[id]=hands;this.weaponRoot.add(hands);
        }catch(e){console.warn('Weapon hand pose',id,e);}
      }
      if(this.previewPaths&&this.renderer){
        try{const uri=this.createWeaponPreview(id);if(uri)this.previewPaths[id]=uri;}
        catch(e){console.warn('Weapon inventory preview',id,e);}
      }
      this.weaponAssetChanged(id,'ready');return true;
    }).catch(e=>{
      console.warn('Original weapon prop unavailable',id,e?.message||e);
      this.weaponAssetChanged(id,'failed');return false;
    }).finally(()=>this.weaponPackJobs.delete(id));
    this.weaponPackJobs.set(id,job);return job;
  }

  // Imported skinned avatar meshes, with local sleeve geometry. The old
  // disconnected procedural hand is not drawn if the asset is unavailable.
  buildGloves(kind){
    const g=new THREE.Group();g.userData.importedHands=0;
    const sleeve=new THREE.MeshStandardMaterial({color:0x343b42,roughness:.93,normalMap:this.textured?.rough_linen?.normalMap||null,normalScale:new THREE.Vector2(.28,.28)});
    const cuff=new THREE.MeshStandardMaterial({color:0x25292e,roughness:.88});
    const capsule=(a,b,r,mat)=>{const start=new THREE.Vector3(...a),end=new THREE.Vector3(...b),d=end.clone().sub(start);const mesh=new THREE.Mesh(new THREE.CapsuleGeometry(r,Math.max(.006,d.length()-2*r),8,18),mat);mesh.position.copy(start).add(end).multiplyScalar(.5);mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),d.normalize());g.add(mesh);};
    const prop=this.weaponModels[kind].clone(true);prop.visible=true;prop.updateMatrixWorld(true);
    const bounds=new THREE.Box3().setFromObject(prop,true),size=bounds.getSize(new THREE.Vector3()),center=bounds.getCenter(new THREE.Vector3());
    if(bounds.isEmpty()||!Number.isFinite(size.length()))return g;
    // Derive avatar contact points from the displayed mesh, not from a fixed
    // hand pose shared between unrelated props. These are game-art anchors.
    const verts=[];prop.traverse(o=>{if(!o.isMesh)return;const a=o.geometry?.attributes?.position;if(!a)return;const step=Math.max(1,Math.floor(a.count/1600));for(let i=0;i<a.count;i+=step)verts.push(new THREE.Vector3().fromBufferAttribute(a,i).applyMatrix4(o.matrixWorld));});
    const contact=(along,span,edge)=>{
      const z=bounds.min.z+size.z*along, band=verts.filter(v=>Math.abs(v.z-z)<=size.z*span);
      if(!band.length)return [center.x,bounds.min.y-.012,z];
      const ys=band.map(v=>v.y).sort((a,b)=>a-b),xs=band.map(v=>v.x).sort((a,b)=>a-b);
      const y=ys[Math.floor((ys.length-1)*(edge==='side'?.22:.12))],x=edge==='side'?xs[Math.floor((xs.length-1)*.78)]+.009:xs[Math.floor((xs.length-1)*.5)];
      return [x,y-(edge==='side'?0:.012),z];
    };
    const hand=(side,anchor,forward,normal,curl,elbow)=>{if(!this.handModels?.[side])return;try{
      const model=poseContactHand(this.handModels[side],side,anchor,forward,normal,curl),a=new THREE.Vector3(...model.userData.wrist),b=new THREE.Vector3(...elbow);
      capsule(a.toArray(),b.toArray(),.034,sleeve);capsule(a.toArray(),a.clone().lerp(b,.16).toArray(),.035,cuff);g.add(model);g.userData.importedHands++;
    }catch(e){console.warn('Handpose nicht verfuegbar',side,e);}};
    const grips=prop.userData.grips;
    hand('right',grips?.right||contact(isOneHandedWeapon(kind)?.76:.69,.12,'side'),[-.50,.40,-.76],[-1,.05,0],[.95,1.0,.65],[.182,-.265,.342]);
    if(!isOneHandedWeapon(kind))hand('left',grips?.left||contact(.38,.11,'under'),[.90,.10,-.35],[0,1,0],[.74,.97,.57],[-.224,-.248,.176]);
    return g;
  }

  createWeaponPreview(id){
    const source=this.weaponModels[id];if(!source)return null;
    const width=360,height=208,canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
    const scene=new THREE.Scene();scene.background=new THREE.Color(0x253242);scene.environment=this.scene.environment;
    scene.add(new THREE.HemisphereLight(0xf4f5f2,0x33404c,1.6));
    for(const [p,color,intensity] of [[[2,3,2],0xfff4df,2.2],[[-2,1,-1],0xadc3d7,1.1]]){const light=new THREE.DirectionalLight(color,intensity);light.position.set(...p);scene.add(light);}
    const model=source.clone(true);model.visible=true;const root=new THREE.Group();root.add(model);scene.add(root);
    root.rotation.set(-.08,!isOneHandedWeapon(id)?Math.PI*.45:Math.PI*.38,.04);root.updateMatrixWorld(true);
    const box=new THREE.Box3().setFromObject(root),size=box.getSize(new THREE.Vector3()),center=box.getCenter(new THREE.Vector3());
    if(box.isEmpty()||!Number.isFinite(size.length()))return null;
    const aspect=width/height,half=Math.max(size.y/2,size.x/(2*aspect),.05)*1.18;
    const camera=new THREE.OrthographicCamera(-half*aspect,half*aspect,half,-half,.01,100);
    camera.position.copy(center).add(new THREE.Vector3(0,0,Math.max(2,size.length()*3)));camera.lookAt(center);
    const target=new THREE.WebGLRenderTarget(width,height,{depthBuffer:true});target.texture.colorSpace=THREE.SRGBColorSpace;
    const prev=this.renderer.getRenderTarget();const pixels=new Uint8Array(width*height*4);
    try{
      this.renderer.setRenderTarget(target);this.renderer.render(scene,camera);this.renderer.readRenderTargetPixels(target,0,0,width,height,pixels);
      const ctx=canvas.getContext('2d');if(!ctx)return null;const image=ctx.createImageData(width,height);
      for(let y=0;y<height;y++)image.data.set(pixels.subarray((height-y-1)*width*4,(height-y)*width*4),y*width*4);
      ctx.putImageData(image,0,0);return canvas.toDataURL('image/png');
    }finally{this.renderer.setRenderTarget(prev);target.dispose();}
  }
  ensureInventoryPreviews(){
    this.previewPaths={};
    for(const id of Object.keys(this.weaponModels)){
      try{const uri=this.createWeaponPreview(id);if(uri)this.previewPaths[id]=uri;}
      catch(e){console.warn('Lokale Inventarvorschau fehlgeschlagen',id,e);}
    }
  }

  async loadOptionalWeaponPhotos(manifest,path,_textureLoader){
    this.photoPaths={};
    for(const id of ['pistol','rifle']){
      if(STANDARD_WEAPON_MODELS[id])continue;
      const url=manifest.photos?.[id];
      if(!url)continue;
      try{ this.photoPaths[id]=path(url); }
      catch(e){ console.warn('Optionales Inventarfoto nicht ladbar, Inventar nutzt lokale Vorschau:',id,e); }
    }
  }

  async loadRealism(manifest,path,loader,manager){
    loader??=new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder);
    this.realismStatus={...manifest.realism_status};
    // Do not display an unrelated outdoor HDRI behind the live world window.
    // Indoor environment lighting is loaded separately and remains intact.
    this.realismStatus.outside='neutral-sky';
    // Library scenes can contain alternate versions and detached display objects.
    // Select and fit a single visual assembly rather than rendering the whole scene.
    for(const id of ['pistol','rifle']){
      if(STANDARD_WEAPON_MODELS[id]){this.realismStatus[id]='pending';continue;}
      const url=manifest.prop_models?.[this.quality]?.[id];if(!url){this.realismStatus[id]='local';continue;}
      try{
        const gltf=await withAssetDeadline(()=>loader.loadAsync(path(url)),8000);
        const reference=this.weaponModels[id].clone(true);
        reference.visible=true;
        const root=isolateDisplayProp(gltf.scene,reference);
        this.weaponRoot.remove(this.weaponModels[id]);this.weaponRoot.add(root);this.weaponModels[id]=root;
        this.propPaths[id]=url;this.realismStatus[id]='ready';
      }catch(e){this.realismStatus[id]='local';console.warn('Spielmodell konnte nicht isoliert werden; lokale Darstellung bleibt aktiv',id,e);}
    }
  }

  async load(spec,objects){
    const manifest=await startupFetch(BASE+'manifest.json',r=>r.json(),{label:'Grafikmanifest',onRetry:()=>this.status('Grafikmanifest wird erneut geladen …')});
    const profile=manifest.profiles?.[this.quality];
    if(!profile)throw new Error('Grafikprofil fehlt: '+this.quality);
    const path=s=>{if(typeof s!=='string'||!s.startsWith(BASE))throw new Error('Ungültiger lokaler Asset-Pfad');return s;};
    const manager=new THREE.LoadingManager();
    const textureLoader=new THREE.TextureLoader(manager);
    const anisotropy=Math.min(this.renderer.capabilities.getMaxAnisotropy(),this.quality==='1k'?2:8);
    const materialIds=Object.keys(MATERIAL_SIZE);
    for(const [index,id] of materialIds.entries()){
      this.status('Material '+(index+1)+'/'+materialIds.length+': '+id);
      const m=profile.textures?.[id];
      if(!m?.color)throw Error('Material fehlt im Grafikprofil '+this.quality+': '+id);
      // Only one critical download at a time: avoid competing image loads
      // and duplicate transfers on slow links / after a cold Firefox restart.
      const maps=[];
      for(const k of ['color','normal','roughness','ao']){
        if(!m[k]){maps.push(null);continue;}
        const label='Material '+(index+1)+'/'+materialIds.length+' · '+id+' / '+k,alternative=this.quality==='2k'?manifest.profiles?.['1k']?.textures?.[id]?.[k]:null;
        let reduced=false;
        maps.push(await startupAsset(textureLoader,path(m[k]),{
          label,fallbackURL:alternative?path(alternative):null,
          onRetry:()=>this.status(label+' wird erneut geladen …'),
          onProgress:progress=>this.status(startupProgress(label+(reduced?' (1K-Ersatz)':''),progress)),
          onFallback:error=>{reduced=true;this.startupReducedTextures=(this.startupReducedTextures||0)+1;this.status(label+' · 1K-Ersatz wird geladen');console.warn('2K-Starttextur nicht ladbar',error);}
        }));
      }
      const [color,normal,roughness,ao]=maps;
      color.colorSpace=THREE.SRGBColorSpace;
      for(const t of [color,normal,roughness,ao].filter(Boolean)){t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=anisotropy;}
      const opts={color:0xffffff,map:color,normalMap:normal,roughnessMap:roughness,roughness:1,metalness:0,aoMap:ao,aoMapIntensity:.85};
      if(id==='wooden_floor_01')Object.assign(opts,{roughness:1,metalness:0,normalScale:new THREE.Vector2(.35,.35),envMapIntensity:.16});
      if(id==='white_plaster_02')Object.assign(opts,{roughness:1,normalScale:new THREE.Vector2(.09,.09),envMapIntensity:.04});
      if(id==='oak_veneer_01')Object.assign(opts,{roughness:.75,metalness:.01,normalScale:new THREE.Vector2(.34,.34),envMapIntensity:.14});
      if(id==='rough_linen')Object.assign(opts,{roughness:.96,normalScale:new THREE.Vector2(.22,.22),envMapIntensity:.04});
      const mat=new THREE.MeshStandardMaterial(opts);
      // The photographed plaster is unevenly dark; preserve fine photo detail,
      // but grade it toward a painted interior wall in linear color space.
      if(id==='white_plaster_02'){
        mat.onBeforeCompile=shader=>{shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>','#include <map_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.87,0.85,0.81), 0.92);');};
        mat.customProgramCacheKey=()=> 'sl-painted-plaster-064';
      }
      if(id==='wooden_floor_01'){
        mat.onBeforeCompile=shader=>{shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\nroughnessFactor = mix(0.58, 0.97, roughnessFactor);');};
        mat.customProgramCacheKey=()=> 'sl-matte-floor-061';
      }
      this.textured[id]=mat;
    }
    const hotel=hotelMaterials(this);this.textured.hotel_carpet=hotel.carpet;this.textured.hotel_stripe=hotel.stripe;this.textured.hotel_wall=hotel.wall;this.textured.hotel_ceiling=hotel.ceiling;
    this.status('Fotovorlage: Tapete, Teppich und Stoff');
    await applyPhotoMaterials(this,new THREE.TextureLoader(new THREE.LoadingManager()),anisotropy);
    this.status('Inventarbildquellen werden geprüft');
    await this.loadOptionalWeaponPhotos(manifest,path,textureLoader);

    this.status('Fotografische Raumbeleuchtung wird geladen');
    const hdri=await startupAsset(new RGBELoader(manager),path(manifest.lighting?.[this.lighting]),{label:'Raumbeleuchtung '+this.lighting,onProgress:p=>this.status(startupProgress('Raumbeleuchtung',p)),onRetry:()=>this.status('Raumbeleuchtung wird erneut geladen …')});
    hdri.mapping=THREE.EquirectangularReflectionMapping;
    const pmrem=new THREE.PMREMGenerator(this.renderer);
    this.environmentTarget=pmrem.fromEquirectangular(hdri);
    this.scene.environment=this.environmentTarget.texture;
    this.scene.environmentIntensity=.36;
    hdri.dispose();pmrem.dispose();

    const loader=new GLTFLoader(manager);
    loader.setMeshoptDecoder(MeshoptDecoder);
    // Prepare contact textures between load tasks, away from the first hit.
    impactStainMaterial('bruise');
    impactStainMaterial('shot',1);
    await this.loadRealism(manifest,path,loader,manager);
    impactStainMaterial('shot');
    if(!STANDARD_WEAPON_MODELS.m16)await this.loadM16(manifest,path,manager);
    // Keep entering the hotel possible if a download is slow. The queue
    // continues in the background, and each pending slot can be requested.
    const weaponWarmup=this.loadWeaponPack();
    await Promise.race([weaponWarmup,new Promise(resolve=>setTimeout(resolve,3000))]);
    this.m16Credit='Waffenpaket: 00amza · CC BY 4.0';
    impactStainMaterial('blast');
    impactStainMaterial('shot',2);
    this.ensureInventoryPreviews();
    this.status('Originale WebXR-Handmodelle werden geladen');
    this.handModels={};
    for(const side of ['left','right']){const url=manifest.hands?.[side];if(!url)continue;try{const gltf=await withAssetDeadline(()=>loader.loadAsync(path(url)),8000);inspectHand(gltf.scene);this.handModels[side]=gltf.scene;}catch(e){console.warn('Originalhand nicht verfuegbar',side,e);}}
    this.realismStatus.hands='partial';
    for(const id of Object.keys(this.weaponModels)){try{this.viewHands[id]=this.buildGloves(id);this.viewHands[id].visible=false;this.weaponRoot.add(this.viewHands[id]);}catch(e){console.warn('Optionales Handmesh nicht verfügbar',id,e);}}
    try{this.meleeView=createMeleeView(this.handModels);}
    catch(e){console.warn('Handpose nicht verfügbar',e);this.meleeView=createMeleeView();}
    this.camera.add(this.meleeView.group);
    if(this.viewHands.pistol?.userData.importedHands===1&&this.viewHands.rifle?.userData.importedHands===2&&this.viewHands.m16?.userData.importedHands===2)this.realismStatus.hands='ready';
    // Required local original assets. No procedural or photo substitute.
    const hotelOriginalManifest=await startupFetch(BASE+'world-models/manifest.json',r=>r.json(),{label:'Originale Hotelmöbel: Manifest',onRetry:()=>this.status('Hotelmöbel-Manifest wird erneut geladen …')});
    if(hotelOriginalManifest.format!=='world-models-v1')throw Error('Ungültiges Hotelmöbel-Manifest');
    const originalHotel=async id=>{
      const slot=HOTEL_LAYOUT[id],file=slot.asset+'-png.glb';
      const record=hotelOriginalManifest.files?.find(f=>f.file===file);
      if(!record||record.provider!=='Tevy'||record.license!=='CC0-1.0'||!/^([a-f0-9]{64})$/.test(record.sha256||''))throw Error('Originales Hotelmöbel fehlt: '+id);
      const url=BASE+'world-models/'+file+'?v='+record.sha256.slice(0,12);
      const raw=await startupFetch(url,async response=>{
        const bytes=await response.arrayBuffer();
        if(bytes.byteLength!==record.bytes)throw Error('Ungültige GLB-Größe: '+id);
        return bytes;
      },{label:'Hotelmöbel '+id+' ('+url+')',firstCache:'default',bootAsset:true,onProgress:p=>this.status(startupProgress('Hotelmöbel '+id,p)),onRetry:()=>this.status('Hotelmöbel wird erneut geladen: '+id)});
      let gltf;
      try{this.status('Hotelmöbel '+id+' wird dekodiert');gltf=await withAssetDeadline(()=>loader.parseAsync(raw,''),45000);}catch(error){throw Error('Hotelmöbel '+id+' ('+url+'): '+(error?.message==='Optional asset load timeout'?'Dekodierung überschreitet 45 s':startupError(error)),{cause:error});}
      const root=fitOriginalHotelFurniture(gltf.scene,id);
      this.realismStatus[id]='original';return root;
    };
    this.status('Originaler Heizkörper und TV-Lowboard werden geladen');
    const radiator=await originalHotel('surface_radiator'),radiatorSlot=HOTEL_LAYOUT.surface_radiator;
    // Keep old surface coordinate system (room origin) for saved marks.
    const radiatorSurface=new THREE.Group();radiatorSurface.name='Original Heizkörper';
    radiator.position.set(radiatorSlot.p[0],radiatorSlot.p[1]-radiatorSlot.s[1]/2,radiatorSlot.p[2]);
    radiatorSurface.add(radiator);this.staticGroup.add(radiatorSurface);
    this.impacts.register('surface_radiator',radiatorSurface,'wall');
    for(const id of HOTEL_MODELS){
      this.status('Hotelmöbel: '+id);
      let root=id==='tv_stand'?await originalHotel(id):createHotelModel(this,id);const materials=[];
      if(id==='chair'&&manifest.hotel_models?.chair){
        try{
          const optionalLoader=new GLTFLoader(new THREE.LoadingManager());
          const gltf=await withAssetDeadline(()=>optionalLoader.loadAsync(path(manifest.hotel_models.chair)),6000);
          // Preserve the authored velvet normal/roughness/AO maps and match the reference's mustard hue.
          gltf.scene.traverse(o=>{if(!o.isMesh)return;for(const m of Array.isArray(o.material)?o.material:[o.material]){
            if(/fabric/i.test(m.name||'')){m.color.set(0xcba13b);m.sheenColor?.set(0xf0c066);m.metalness=0;m.roughness=.88;}
            else if(/wood/i.test(m.name||'')){m.color.set(0x2d2722);}
          }});
          const fitted=fitDecor(gltf.scene,spec[id]);const original=new THREE.Group();original.add(fitted.root);root=original;this.realismStatus.chair='original';
        }catch(e){console.warn('Optionales Samt-Stuhlmodell:',e);}
      }
      root.traverse(o=>{if(!o.isMesh)return;
        const copy=m=>{const c=m.clone();if(c.color)materials.push([c,c.color.clone()]);return c;};
        o.material=Array.isArray(o.material)?o.material.map(copy):copy(o.material);
      });
      root.visible=false;this.models[id]={root,materials,damage:null};this.dynamicGroup.add(root);
    }

    const surfaceGroups=new Map();
    for(const o of objects){
      if(o.surfaceId==='surface_wardrobe'){
        const root=new THREE.Group(),model=createHotelModel(this,'surface_wardrobe');
        root.position.set(...o.p);model.position.y=-o.s[1]/2;root.add(model);this.staticGroup.add(root);
        this.impacts.register(o.surfaceId,root,'wood');continue;
      }
      const m=new THREE.Mesh(this.geometry(o),this.material(o));
      this.place(m,o);if(o.switchRocker)this.switchRocker=m;m.castShadow=o.m!=='glass';m.receiveShadow=true;this.staticGroup.add(m);
      if(o.surfaceId){this.impacts.register(o.surfaceId,m,o.m==='hotel_carpet'?'fabric':o.m==='wooden_floor_01'?'wood':'wall');this.walls.register(o.surfaceId,m);}
      if(o.groupSurface){let g=surfaceGroups.get(o.groupSurface);if(!g){g=new THREE.Group();g.name=o.groupSurface;this.staticGroup.add(g);surfaceGroups.set(o.groupSurface,g);this.impacts.register(o.groupSurface,g,'wood');}g.add(m);}
      if(o.parentSurface){const parent=this.impacts.targets.get(o.parentSurface)?.root;if(parent){parent.updateWorldMatrix(true,false);m.updateWorldMatrix(true,false);parent.attach(m);}}
    }
    buildArchitecture(this,spec);
    await buildRoomDecor(this,manifest,path,loader);
    // Optional door must not block the core loading manager. Use the validated local texture variant.
    this.status('Tuermodell wird vorbereitet');
    const doorLoader=new GLTFLoader(new THREE.LoadingManager()).setMeshoptDecoder(MeshoptDecoder);
    this.portalDoor=await buildPortalDoor(this,manifest,path,doorLoader);
    for(const [id,m] of Object.entries(this.models))if(spec[id])this.impacts.register(id,m.root,id==='window'?'glass':id==='sofa'||id==='chair'?'fabric':'wood');
    for(const [id,o] of Object.entries(spec))if(id!=='window'&&!o.decor){
      const m=new THREE.Mesh(new THREE.PlaneGeometry(1,1),new THREE.MeshBasicMaterial({map:this.shadowTexture,transparent:true,depthWrite:false,opacity:.78,polygonOffset:true,polygonOffsetFactor:-1}));
      m.rotation.x=-Math.PI/2;m.position.y=.006;m.scale.set(o.s[0]*1.55,o.s[2]*1.55,1);this.scene.add(m);this.contactShadows[id]=m;
    }
    this.status('Gemeinsamer Hotelflur wird vorbereitet');
    this.lobby=new HotelLobbyView(this);this.studio=new CharacterStudio();
    this.hotelViewRoot=new THREE.Group();this.scene.add(this.hotelViewRoot);
    this.hotelHallLights=new THREE.Group();this.hotelViewRoot.add(this.hotelHallLights);this.hotelHallLights.visible=false;
    for(const x of [-2.5,2.5]){const light=new THREE.PointLight(0xffe0ba,10,4.5,2);light.position.set(x,2.7,-7.05);this.hotelHallLights.add(light);}
    this.neighborView=new NeighborRoomView(this,spec);
    this.hallFacades=new HallFacadeViews(this,spec);
    // Do not clone live mirrors or private models into adjacent rooms.
    this.roomModels=new RoomModels(this.scene,this.impacts);this.roomMirror=buildRoomMirror(this);
    this.hotelSlot=null;this.hotelHallOpen=false;
    this.status('Fotomaterialien und 3D-Modelle bereit · '+this.quality.toUpperCase());
  }

  geometry(o){
    const size=o.s, tile=o.m==='hotel_carpet'?2.1:o.m==='hotel_stripe'?2.5:MATERIAL_SIZE[o.m]||1;
    const continuous=['white_plaster_02','wooden_floor_01','hotel_carpet','hotel_stripe'].includes(o.m);
    const key=size.join(',')+'|'+tile+(continuous?'|'+o.p.join(','):'');
    if(!this.geometries.has(key)){
      const g=new THREE.BoxGeometry(...size);
      const uv=g.attributes.uv, normal=g.attributes.normal;
      for(let i=0;i<uv.count;i++){
        const nx=Math.abs(normal.getX(i)), ny=Math.abs(normal.getY(i));
        const w=nx>.5?size[2]:size[0], h=ny>.5?size[2]:size[1];
        if(continuous){
          const pos=g.attributes.position,x=pos.getX(i)+o.p[0],y=pos.getY(i)+o.p[1],z=pos.getZ(i)+o.p[2];
          uv.setXY(i,(nx>.5?z:x)/tile,(ny>.5?-z:y)/tile);
        } else uv.setXY(i,uv.getX(i)*w/tile,uv.getY(i)*h/tile);
      }
      uv.needsUpdate=true;g.setAttribute('uv1',uv.clone());this.geometries.set(key,g);
    }
    return this.geometries.get(key);
  }

  material(o){
    if(this.textured[o.m])return this.textured[o.m];
    const key=o.m+'|'+o.c.join(',');
    if(!this.materials.has(key)){
      const color=new THREE.Color().setRGB(...o.c,THREE.SRGBColorSpace);
      let material;
      if(o.m==='glass') material=new THREE.MeshPhysicalMaterial({color,transparent:true,opacity:.18,depthWrite:false,roughness:.06,metalness:0,transmission:.76,thickness:.03,ior:1.12,reflectivity:.18});
      else if(o.m==='paint') material=new THREE.MeshStandardMaterial({color,roughness:.66,metalness:0});
      else if(o.m==='metal') material=new THREE.MeshStandardMaterial({color,roughness:.34,metalness:.72});
      else if(o.m==='light') material=new THREE.MeshStandardMaterial({color,emissive:color,emissiveIntensity:1.8,roughness:.25,metalness:0});
      else material=new THREE.MeshStandardMaterial({color,roughness:.82,metalness:0});
      this.materials.set(key,material);
    }
    return this.materials.get(key);
  }

  place(mesh,o){mesh.position.set(...o.p);if(o.q)mesh.quaternion.set(...o.q);else mesh.rotation.set(0,o.r||0,0);}
  setDoorOpen(open){this.portalDoor?.setOpen(open);}
  setHotelWindowOpen(open){for(const [i,p] of (this.hotelWindowLeaves||[]).entries())p.rotation.y=open?(i===0?1:-1)*Math.PI/2:0;}
  setCurtainsClosed(closed,immediate=false,decor={}){this.curtainControl?.setClosed(closed,immediate,decor);}
  advanceCurtains(dt,decor={}){this.curtainControl?.step(dt,decor);}
  get curtainProgress(){return this.curtainControl?.progress||0;}
  setWorldDaylight(phase,decor={}){
    if(!Number.isFinite(phase))return;
    const sky=freeSkyState(phase);
    this.worldDaylight=.055+.945*sky.day;
    this.scene.background.set(0x15233c).lerp(new THREE.Color(0xcadfec),sky.day).lerp(new THREE.Color(0xf5a06b),sky.twilight*.72);
    applyRoomDaylight(this,this.curtainProgress,decor);
  }
  setWindowWorld(view,prepare=null){
    if(this.worldWindow)this.worldWindow.visible=false;
    this.windowEye=null;this.windowPreparedAt=-Infinity;this.windowRenderedAt=-Infinity;this.windowRetryAt=-Infinity;
    this.windowStats={frames:0,status:view?'loading':'waiting',phase:null,eye:null,calls:0,triangles:0,colors:0,opaque:0,error:''};
    if(!view){this.windowWorld=null;return;}
    if(!this.worldWindow){
      this.windowTarget=new THREE.WebGLRenderTarget(640,404,{depthBuffer:true});
      const material=new THREE.MeshBasicMaterial({map:this.windowTarget.texture,side:THREE.FrontSide,
        transparent:false,opacity:1,depthWrite:true,depthTest:true,fog:false});
      // Keep the display geometry fixed in room coordinates. The render
      // texture's UV transform selects the exact current off-axis crop.
      material.onBeforeCompile=shader=>{
        shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`
#ifdef USE_MAP
 if(any(lessThan(vMapUv,vec2(0.0)))||any(greaterThan(vMapUv,vec2(1.0))))discard;
#endif
#include <map_fragment>`);
      };
      const display=HOTEL_WINDOW_DISPLAY;
      this.worldWindow=new THREE.Mesh(new THREE.PlaneGeometry(display.width,display.height),material);
      this.worldWindow.name='Live Free World window';
      this.worldWindow.position.set(HOTEL_WINDOW_PLANE_X,display.y,display.z);this.worldWindow.rotation.y=Math.PI/2;
      this.worldWindow.userData.noImpact=true;this.worldWindow.visible=false;
      this.scene.add(this.worldWindow);
      this.windowAperture=new THREE.Box3(new THREE.Vector3(HOTEL_WINDOW_APERTURE_X,.91,-2.31),new THREE.Vector3(-4.87,2.57,.31));
      this.windowCamera=new THREE.PerspectiveCamera(65,1,.05,160);
    }
    this.windowWorld={view,prepare};
  }
  drawWindowWorld(eye,mobile,now=performance.now()){
    const w=this.worldWindow,source=this.windowWorld;
    if(!w||!source)return;
    const stats=this.windowStats;
    if(!source.view.terrain){stats.status='loading';return;}
    if(this.xrMode.active){w.visible=false;stats.status='xr';return;}
    // The camera is parented to the player rig. Refresh the entire
    // transform chain before testing the actual visible window aperture.
    this.camera.updateWorldMatrix(true,false);
    const frustum=new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix,this.camera.matrixWorldInverse));
    const e=this.camera.matrixWorld.elements, length=Math.hypot(e[8],e[9],e[10])||1;
    const pos=stats.viewEye??(stats.viewEye=[0,0,0]),dir=stats.viewDirection??(stats.viewDirection=[0,0,-1]);
    pos[0]=e[12];pos[1]=e[13];pos[2]=e[14];
    dir[0]=-e[8]/length;dir[1]=-e[9]/length;dir[2]=-e[10]/length;
    stats.apertureCenter??=this.windowAperture.getCenter(new THREE.Vector3()).toArray();
    stats.inFrustum=frustum.intersectsBox(this.windowAperture);
    stats.roomSide=pos[0]>HOTEL_WINDOW_APERTURE_X+.05;
    if(now<this.windowRetryAt)return;
    if(this.curtainProgress>.995){stats.status='curtains';return;}
    if(!stats.roomSide||!stats.inFrustum){stats.status='offscreen';return;}
    const interval=mobile?200:125;
    if(w.visible&&!hotelWindowNeedsRender(this.windowEye,eye,now,this.windowPreparedAt,interval)){stats.status='live';return;}
    const r=this.renderer,old=r.getRenderTarget(),shadows=r.shadowMap.enabled;
    let stage='projection';
    try{
      const coverage=hotelWindowCoverage(eye,.10);
      const cam=this.windowCamera,observer=configureHotelWindowCamera(cam,eye,source.view.scene.userData.worldViewFar??130,coverage);
      stage='world';
      if(now-this.windowPreparedAt>=interval){
        const dt=Math.min(.25,Number.isFinite(this.windowPreparedAt)?(now-this.windowPreparedAt)/1000:interval/1000);
        const phase=source.prepare?.(now,observer,dt);
        if(Number.isFinite(phase))stats.phase=phase;
        this.windowPreparedAt=now;
      }
      source.view.sky?.position.set(observer.x,observer.y,observer.z);
      const far=source.view.scene.userData.worldViewFar??130;
      if(cam.far!==far)configureHotelWindowCamera(cam,eye,far,coverage);
      stage='WebGL';
      r.shadowMap.enabled=false;r.setRenderTarget(this.windowTarget);r.clear();r.render(source.view.scene,cam);
      stats.calls=r.info?.render?.calls??0;stats.triangles=r.info?.render?.triangles??0;
      // Small, one-time render-target readback; never on each movement frame.
      if(stats.frames===0&&typeof r.readRenderTargetPixels==='function'){
        const pixel=new Uint8Array(4),colors=new Set();let opaque=0;
        for(const [x,y] of [[.2,.2],[.8,.2],[.5,.5],[.2,.8],[.8,.8]]){
          pixel.fill(0);r.readRenderTargetPixels(this.windowTarget,Math.floor(x*this.windowTarget.width),Math.floor(y*this.windowTarget.height),1,1,pixel);
          if(pixel[3]>0)opaque++;
          colors.add(pixel[0]+','+pixel[1]+','+pixel[2]);
        }
        stats.colors=colors.size;stats.opaque=opaque;
        if(!opaque)throw Error('Empty window render target');
      }
      const uv=hotelWindowTextureTransform(coverage),texture=this.windowTarget.texture;
      texture.repeat.set(...uv.repeat);texture.offset.set(...uv.offset);texture.updateMatrix();
      this.windowEye=[...eye];w.visible=true;this.windowRenderedAt=now;
      stats.frames++;stats.eye=[...eye];stats.status='live';stats.error='';
      if(this.realismStatus)this.realismStatus.outside='live';
    }catch(error){
      // A stale texture at another eye would repeat the sliding-world bug.
      w.visible=false;this.windowEye=null;this.windowRetryAt=now+2000;
      stats.status='error';stats.error=stage+': '+String(error.message||error).slice(0,120);
      console.warn('Free World window rendering:',stats.error);
    }finally{r.setRenderTarget(old);r.shadowMap.enabled=shadows;}
  }
  setRoomLight(on,decor={}){
    const ceiling=on&&(decor.surface_ceilinglamp||0)<4;
    if(this.ceilingLight)this.ceilingLight.intensity=ceiling?2.8:0;
    if(this.ceilingDiffuser)this.ceilingDiffuser.material.emissiveIntensity=ceiling?.35:0;
    const lamp=on&&(decor.surface_lamp||0)<4&&(decor.surface_nightstand||0)<4;
    if(this.bedsideLight)this.bedsideLight.intensity=lamp?6:0;
    if(this.bedsideShade)this.bedsideShade.emissiveIntensity=lamp?.17:0;
    if(this.bedsideBulb)this.bedsideBulb.emissiveIntensity=lamp?1.3:0;
    if(this.switchRocker)this.switchRocker.rotation.x=on?-.14:.14;
    for(const h of this.hotelLights||[]){const active=on&&(decor[h.surface]||0)<4&&(h.surface!=='surface_lamp'||(decor.surface_nightstand||0)<4);h.light.intensity=active?h.intensity:0;if(h.material)h.material.emissiveIntensity=active?h.emissive:0;}
    this.roomIndoorLight=ceiling||lamp||(this.hotelLights||[]).some(h=>h.light.intensity>0);
    applyRoomDaylight(this,this.curtainProgress,decor);
  }
  startHotelVideo(video,screen){
    const root=this.models.tv_stand?.root;
    if(!root)return false;
    this.stopHotelVideo();
    if(screen==null)screen=findHotelTVScreen(root);
    if(!Array.isArray(screen)||screen.length!==6||!screen.every(Number.isFinite))return false;
    const [x,y,z,w,h,yaw]=screen,texture=new THREE.VideoTexture(video);texture.colorSpace=THREE.SRGBColorSpace;
    const geometry=new THREE.PlaneGeometry(w,h),material=new THREE.MeshBasicMaterial({map:texture,toneMapped:false,side:THREE.FrontSide});
    const mesh=new THREE.Mesh(geometry,material);mesh.name='Authorized hotel TV screen';mesh.position.set(x,y,z);mesh.rotation.y=yaw;
    mesh.raycast=()=>{};root.add(mesh);this.hotelVideo={mesh,texture,geometry,material};return true;
  }
  stopHotelVideo(){const e=this.hotelVideo;if(!e)return;if(e.original)e.mesh.material=e.original;else{e.mesh.removeFromParent();e.geometry.dispose();}e.texture.dispose();e.material.dispose();this.hotelVideo=null;}
  begin(){this.cursor=0;for(const m of Object.values(this.models))m.root.visible=false;for(const m of Object.values(this.contactShadows))m.visible=false;}
  chipGeometry(variant){
    const k=(variant||0)%4;if(!this.chipGeometries.has(k)){
      const geo=new THREE.IcosahedronGeometry(.5,0),a=geo.attributes.position;
      for(let i=0;i<a.count;i++){const x=a.getX(i),y=a.getY(i),z=a.getZ(i),v=.83+.18*Math.sin(17*x+11*y+23*z+k);a.setXYZ(i,x*v,y*v,z*v);}
      geo.computeVertexNormals();this.chipGeometries.set(k,geo);
    }return this.chipGeometries.get(k);
  }
  drawBox(o){
    let mesh=this.pool[this.cursor++];
    const chip=o.kind==='wallChip',geometry=chip?this.chipGeometry(o.variant):this.geometry(o);
    if(!mesh){mesh=new THREE.Mesh(geometry,this.material(o));mesh.receiveShadow=true;this.pool.push(mesh);this.dynamicGroup.add(mesh);}
    mesh.geometry=geometry;mesh.scale.set(...(chip?o.s:[1,1,1]));mesh.material=this.material(o);mesh.castShadow=o.m!=='glass'&&o.s[0]<5&&o.s[2]<5;mesh.visible=true;this.place(mesh,o);
  }
  drawModel(id,p,s,hp,max,q){
    const sh=this.contactShadows[id];if(sh){sh.rotation.z=q?2*Math.atan2(q[1],q[3]):0;sh.visible=floorSupported(WALLS.surface_0,this.wallState?.surface_0||[],p[0],p[2]);sh.position.set(p[0],.006,p[2]);sh.material.opacity=Math.max(0,.82-(p[1]-s[1]/2)*.68);}
    const m=this.models[id];if(!m)return false;
    m.root.visible=true;
    if(m.centered){m.root.position.set(...p);m.root.quaternion.identity();m.glass.opacity=.13+.08*(1-hp/max);return true;}
    const rot=q?new THREE.Quaternion(...q):new THREE.Quaternion();
    const offset=new THREE.Vector3(0,-s[1]/2,0).applyQuaternion(rot);
    m.root.position.set(...p).add(offset);m.root.quaternion.copy(rot);
    const damage=1-.35*(1-hp/max);
    if(m.damage!==damage){for(const [mat,color] of m.materials)mat.color.copy(color).multiplyScalar(damage);m.damage=damage;}
    return true;
  }
  drawMovableDecor(id,p,s,q,visible,held){
    const root=this.impacts.targets.get(id)?.root;if(!root)return;
    // Preserve existing impact coordinate systems: bed root at floor, wardrobe at centre.
    const rot=q?new THREE.Quaternion(...q):new THREE.Quaternion();
    root.position.set(...p);if(id==='surface_bed')root.position.add(new THREE.Vector3(0,-s[1]/2,0).applyQuaternion(rot));
    root.quaternion.copy(rot);root.visible=visible;
    root.traverse(o=>{if(o.userData.floorShadow)o.visible=!held&&Math.abs(p[1]-s[1]/2)<.04&&floorSupported(WALLS.surface_0,this.wallState?.surface_0||[],p[0],p[2]);});
  }
  surfaceHit(origin,direction,held){this.scene.updateMatrixWorld(true);return this.impacts.cast(origin,direction,[this.staticGroup,this.dynamicGroup,this.roomModels?.root,this.roomMirror?.root].filter(Boolean),held);}
  syncWalls(walls){this.walls.sync(walls);this.wallState=walls||{};this.staticGroup.updateMatrixWorld(true);this.staticGroup.traverse(o=>{if(o.userData.floorShadow){const p=o.getWorldPosition(new THREE.Vector3());o.visible=floorSupported(WALLS.surface_0,this.wallState.surface_0||[],p.x,p.z);}});}
  syncDecor(decor={}){
    for(const [id,target] of this.impacts.targets){if(!id.startsWith('surface_')||this.walls.entries.has(id))continue;const visible=(decor[id]||0)<4;if(target.root.visible!==visible){target.root.visible=visible;this.impacts.invalidateTarget(id);}}
  }
  syncMarks(marks){this.impacts.sync(marks);}
  equip(id,first){this.currentWeapon=id||null;this.firstPerson=first;this.weaponRoot.visible=!!id&&first&&!this.xrMode.active;for(const [key,g] of Object.entries(this.weaponModels))g.visible=key===id;for(const [key,g] of Object.entries(this.viewHands))g.visible=key===id;this.xrMode.equip(this.xrMode.active?id:null);}
  setLoop(fn){this.renderer.setAnimationLoop(fn);}
  melee(kind){
    if(kind==='punch')this.rightPunch=!this.rightPunch;
    this.swing={kind,at:performance.now()};
  }
  shot(kind,ray,effects=this.effects,remote=false){
    if(kind==='punch'||kind==='kick'){if(ray)effects.contact(kind,ray);return;}
    // Distinct fictional viewmodel feedback, independent of real ballistics.
    if(!remote)this.kick=EXTRA_WEAPONS[kind]?.kick??({pistol:.060,m16:.078,rifle:.13,shotgun:.136,launcher:.084})[kind]??.060;
    if(ray){
      let source=null,caseSource=null;
      if(!remote&&this.weaponRoot.visible&&!this.xrMode.active){
        this.camera.updateMatrixWorld(true);
        const anchor=this.weaponModels[kind]?.userData.front||[0,.035,!isOneHandedWeapon(kind)?-.79:-.20];
        const front=this.weaponRoot.localToWorld(new THREE.Vector3(...anchor));
        if(front.distanceTo(new THREE.Vector3(...ray.origin))<ray.distance)source=front.toArray();
        caseSource=this.weaponRoot.localToWorld(new THREE.Vector3(.055,.025,0)).toArray();
      }
      if(!remote||!(ray.age>.24))effects.fire({...ray,weapon:kind,source,caseSource,impact:!remote&&ray.impact});
      if(remote)effects.contact(kind,ray);
      return source;
    }
  }
  reload(progress){this.reloadProgress=Math.max(0,Math.min(1,progress||0));}
  setHotelOpenings(slot,walls,inLobby=false){
    const openings=hotelOpenings(walls);
    const valid=Number.isInteger(slot)&&slot>=0&&slot<24;
    const hall=valid&&!inLobby&&openings.hall,neighbor=valid&&!inLobby&&openings.neighbor;
    if(this.hotelSlot!==slot||this.hotelHallOpen!==hall){
      this.hotelSlot=slot;this.hotelHallOpen=hall;
      if(hall){this.lobby.projectInto(this.hotelViewRoot,slot);this.lobby.setOwn(slot);}
      else this.lobby.restoreProjection();
    }
    this.hotelHallLights.visible=hall;this.neighborView?.setVisible(neighbor);
    return {hall,neighbor};
  }
  setNeighborSnapshot(snapshot){this.neighborView?.setSnapshot(snapshot);}
  syncHallFacades(rows,ownSlot,state){this.hallFacades?.sync(rows,ownSlot,state);}
  setCharacter(profile){
    if(this.localCharacter){resetRoomAvatarPose(this.localCharacter);clearRoomAvatarProps(this.localCharacter);disposeCharacter(this.localCharacter);}
    this.localCharacter=createCharacter(profile.avatar);this.localCharacter.visible=false;this.scene.add(this.localCharacter);
  }
  showCharacter(player,visible,dt,moving=false,reflect=false,{posture=null,weapon=null}={}){
    this.reflectPlayer=reflect;if(!this.localCharacter)return;
    const root=this.localCharacter;root.visible=visible;
    if(!visible&&!reflect){updateRoomAvatarProp(root,this.weaponModels,null);return;}
    resetRoomAvatarPose(root);
    root.position.set(player.x,player.y,player.z);
    const yaw=Number.isFinite(posture?.yaw)?posture.yaw:player.yaw;
    root.rotation.y=yaw;
    animateCharacter(root,dt,!posture&&moving,posture?'walk':player.stance);
    const look=Math.atan2(Math.sin(player.yaw-yaw),Math.cos(player.yaw-yaw));
    if(!posture)applyJumpPose(root,player.jumpTime,weapon);
    applyRoomAvatarPose(root,posture,posture?null:weapon,look);
    updateRoomAvatarProp(root,this.weaponModels,posture?null:weapon);
  }
  resizeCanvas(w,h,dpr){
    if(this.renderer.xr.isPresenting||w===this.width&&h===this.height&&dpr===this.dpr)return;
    // In r170 setPixelRatio already calls setSize, reallocating the canvas
    // twice on every adaptive profile transition. Commit all three at once.
    this.renderer.setDrawingBufferSize(w,h,dpr);
    this.width=w;this.height=h;this.dpr=dpr;
    this.camera.aspect=w/h;this.camera.updateProjectionMatrix();
  }
  renderStudio(canvas,dt,preview=null){
    updateFlashlight(this.flashlight,null,null);
    const w=Math.max(1,(preview||canvas).clientWidth),h=Math.max(1,(preview||canvas).clientHeight),dpr=Math.min(devicePixelRatio||1,1.5);
    this.resizeCanvas(w,h,dpr);
    this.studio.render(this.renderer,w/h,dt,!!preview);
    // Copy immediately after rendering, before the WebGL drawing buffer is discarded.
    if(preview){
      if(preview.width!==canvas.width||preview.height!==canvas.height){preview.width=canvas.width;preview.height=canvas.height;}
      preview.getContext('2d')?.drawImage(canvas,0,0);
    }
  }
  render(canvas,eye,target,mobile,dt=1/60,player=null,scopeZoom=false,inLobby=false,worldScene=null,flashlight=null,dashboard=false){
    const scene=worldScene||(inLobby?this.lobby.scene:this.scene);
    updateFlashlight(this.flashlight,scene,this.xrMode.active?null:flashlight);
    // Camera-attached inventory models must belong to the scene being rendered.
    const rigScene=worldScene||this.scene;
    if(this.rig.parent!==rigScene)rigScene.add(this.rig);
    if(this.roomMirror)this.roomMirror.reflector.visible=!this.xrMode.active;
    this.swayTime+=dt;
    const idle=Math.sin(this.swayTime*1.4)*.004;
    this.weaponRoot.position.x=.23+idle;
    const lower=Math.sin(this.reloadProgress*Math.PI);
    this.weaponRoot.position.y=-.25+Math.cos(this.swayTime*1.2)*.003-lower*.24;
    this.weaponRoot.position.z=-.44+this.kick;
    this.weaponRoot.rotation.x=.02+this.kick*1.6-lower*.38;
    this.weaponRoot.rotation.y=.16+idle*1.6;
    if(this.currentWeapon==='launcher'){
      this.weaponRoot.position.x+=.048;this.weaponRoot.position.y+=.046;this.weaponRoot.position.z-=.072;
    }
    if(this.swing&&this.meleeView){
      const age=(performance.now()-this.swing.at)/1000;
      stepMeleeView(this.meleeView,this.swing.kind,age,worldScene&&this.firstPerson&&!this.currentWeapon&&!this.xrMode.active,this.rightPunch);
      if(age>.72||!worldScene||this.currentWeapon)this.swing=null;
    }
    this.kick*=Math.exp(-dt*19);
    this.effects.update(dt);
    for(let i=this.cursor;i<this.pool.length;i++)this.pool[i].visible=false;
    const far=worldScene?(worldScene.userData.worldViewFar??130):350;
    if(this.camera.far!==far){this.camera.far=far;this.camera.updateProjectionMatrix();}
    if(this.xrMode.active){if(player)this.xrMode.place(player);worldScene?.userData.renderAircraftShadows?.(this.renderer);this.renderer.render(scene,this.camera);return;}
    const w=Math.max(1,canvas.clientWidth),h=Math.max(1,canvas.clientHeight),baseDpr=Math.min(devicePixelRatio||1,worldScene?(this.quality==='1k'||mobile?1:1.25):(this.quality==='1k'||mobile?1.25:1.75));
    const profile=worldScene?.userData.worldPerformance,dpr=profile?Math.round(worldPixelRatio(w,h,baseDpr,profile)*100)/100:baseDpr;
    this.resizeCanvas(w,h,dpr);
    const fov=scopeZoom?28:dashboard&&w>h?55:65;if(this.camera.fov!==fov){this.camera.fov=fov;this.camera.updateProjectionMatrix();}
    this.camera.position.set(...eye);this.camera.lookAt(...target);
    worldScene?.worldSky?.position.copy(this.camera.position);
    if(!worldScene&&!inLobby)this.drawWindowWorld(eye,mobile);
    if(worldScene){
     this.registerWorldAssetScene(worldScene);
     const info=this.renderer.info,autoReset=info.autoReset,start=performance.now();
     info.autoReset=false;info.reset();
     if(!this.worldGpuTimer)this.worldGpuTimer=new WorldGpuTimer(this.renderer.getContext());
     if(this.worldGpuScene!==scene){this.worldGpuScene=scene;this.worldGpuTimer.reset();}
     const shadowPass=!!worldScene.userData.worldShadowPending,programsBefore=info.programs.length;
     let occludedStatic=0,hidden=[],hiddenMatrixRoots=0;
     const paletteBefore={...npcPaletteCounters};
     this.worldGpuTimer.begin(shadowPass);
     try{
      // Aircraft shadow rendering retains the complete world. Only the
      // primary camera list hides actors, even during a sunlight refresh.
      worldScene.userData.renderAircraftShadows?.(this.renderer);
      const restoreForShadows=typeof this.renderer.shadowMap?.render==='function';
      hidden=this.cullOffscreenWorldActors(worldScene,restoreForShadows);
      // Static occlusion retains its original conservative eligibility.
      if(!shadowPass&&!flashlight)occludedStatic=worldScene.userData.cullStaticWorld?.(this.camera)||0;
      withHiddenWorldMatrices(worldScene.userData.worldMatrixCullRoots?.(),count=>{
       hiddenMatrixRoots=count;
       return withOffscreenShadowCasters(this.renderer,scene,hidden,()=>this.renderer.render(scene,this.camera));
      });
     }
     finally{this.worldGpuTimer.end();worldScene.userData.restoreStaticWorld?.();for(const root of hidden)root.visible=true;info.autoReset=autoReset;}
     const submitted=performance.now()-start,now=performance.now(),gpu=this.worldGpuTimer.snapshot();
     this.sampleWorldDrawSources(scene,now);
     const previous=this.worldStats;
     this.worldStats={submitMs:submitted,calls:info.render.calls,triangles:info.render.triangles,
      drawSources:this.worldDrawSources||'',drawSourcesAgeMs:Math.round(now-(this.worldDrawAt??now)),offscreenActors:hidden.length,occludedStatic,hiddenMatrixRoots,
      geometries:info.memory.geometries,textures:info.memory.textures,width:this.renderer.domElement.width,height:this.renderer.domElement.height,
      shadowPass,gpu,programDelta:Math.max(0,info.programs.length-programsBefore),
      npcPaletteUploads:npcPaletteCounters.updates-paletteBefore.updates,
      npcPaletteReuses:npcPaletteCounters.unchanged-paletteBefore.unchanged,
      npcPaletteBytesAvoided:npcPaletteCounters.bytesAvoided-paletteBefore.bytesAvoided,
      textureDelta:previous?Math.max(0,info.memory.textures-previous.textures):0,
      geometryDelta:previous?Math.max(0,info.memory.geometries-previous.geometries):0,
      previousSubmitMs:previous?.submitMs||0,previousShadowPass:!!previous?.shadowPass};
    }else this.renderer.render(scene,this.camera);
  }
}

export {createHospitalModule,updateHospitalModule,stepHospitalModule} from './village_interior.js';


