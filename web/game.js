import {assetTransferMonitor,avatarPreparationStats,rememberInteriorManifest} from './engine/renderer.bundle.js?v=0.17.33';
import {TacticalArena,tacticalDoorAt} from './engine/renderer.bundle.js?v=0.17.33';
import {EXTRA_WEAPONS,PACK_WEAPONS,isAutomaticWeapon,weaponSoundVariant,startupHealth,startupError} from './engine/renderer.bundle.js?v=0.17.33';
import { RoomRenderer, RoomPhysics, HOTEL_LAYOUT, DECOR, curtainBounds, LOBBY_LAYOUT, lobbyDoor, lobbyWalkable, lobbyDoorAt, hotelOpenings, CHARACTER_OPTIONS, DEFAULT_CHARACTER, normalizeCharacter, WALLS, REMOVED, cellBox, solidRuns, solidContains, solidRay, floorSupported, nearestCell, PORTAL_SIDES, FREE_LAYOUT, FreeWorldView, frontierSolids, splitSolids, harborSolids, HARBOR_HOTEL, aircraftBlocks, policeStationSolids, fireStationSolids, freeBounds, freeRay, freePlacement, freeModelPlacement, freeBlocked, freeGround, freeExitAt, freeSecretDoorAt, freeWorldDoorAt, villageParts, villageColliders, terrainHeight, terrainWater, vehicleBlocked, vehicleInReach, nearestVehicle, vehicleCameraPose, vehicleOrbitPose, freeNearbyObstacles, bindSceneIndex, updateTreeSlots, WorldPerformance, drivingWorldProfile, modelTextureStats } from './engine/renderer.bundle.js?v=0.17.33';
import { GameAudio } from './audio.js';
import { assetCacheMessage,assetStorageState,requestPersistentAssetStorage } from './asset-cache.js';
import { WorldTransport } from './free-world-transport.js';
import { restoreWorldGeometry } from './world-sync.js';
import { WorldPreloader, WorldLoadingOverlay, foregroundPreloadOptions, foregroundGraphicsOptions, worldAssetNeeds, boundsDistance, nextPaint, checkAbort, abortError, backgroundAllowed, fetchWorldPreparation, fetchHotelPreview } from './world-preload.js?v=0.17.33';
const worldTransport=new WorldTransport();
const audio=new GameAudio();
const $=id=>document.getElementById(id), canvas=$('world');
const worldLoading=new WorldLoadingOverlay(document,{monitor:assetTransferMonitor,modelStats:()=>[modelTextureStats(),avatarPreparationStats()]});
function bootPhase(value,message){$('phone-boot-progress').value=value;$('phone-boot-status').textContent=message;}
function startPhoneBoot(){$('phone-boot').setAttribute('aria-busy','true');$('phone-boot').hidden=false;}
function finishPhoneBoot(){$('phone-boot').setAttribute('aria-busy','false');$('phone-boot').hidden=true;}
const worldPreloader=new WorldPreloader({monitor:assetTransferMonitor,preferCompressed:()=>modelTextureStats().enabled,onBackground:progress=>{
 const node=$('world-preload-status');if(!node)return;
 node.hidden=!started||!!freeState||!!lobbyState||lobbyTransition||progress.phase==='paused'||progress.phase==='error'||progress.phase==='ready'&&!worldPreloader.completed.size;
 if(!node.hidden)node.textContent=progress.phase==='ready'?'Startdateien im Zwischenspeicher':'Startbereich wird im Hintergrund vorgeladen · '+progress.completed+' / '+progress.files+' Dateien';
}});
let worldPreparation=null,worldBackgroundRequest=null,worldBackgroundAt=-Infinity,worldTransitionRecovery=false;
let renderer=null, physicsWorld=null, graphicsReady=false, graphicsTask=null, loginReady=false;
let flashlightOn=false;
let equipped=null, xrEntering=false, xrReturnFirst=true, posture=null, scopeZoom=false, lastWheel=-Infinity;
let lobbyEnabled=false,lobbyState=null,lobbyTransition=false;
let tacticalArena=null,tacticalLoading=false,tacticalTrigger=false,tacticalTap=false,tacticalHudAt=-Infinity,tacticalPreviousRound=0,tacticalPreviousFirst=true;
let freeEnabled=false,freeState=null,freeView=null,freeHeld=null,freeSize=2,freeShape='cube',freeTexture=null,freeModelSource=null,freeLibrary=[],freeHintUntil=0,freeNoticeUntil=0,freeLastNotice='';
let roomWorld=null,roomWorldPending=null,roomWorldAt=-Infinity,roomPreview=null,roomWorldDirty=false;
let roomWindowPending=null,roomWindowAt=-Infinity,roomViewEpoch=0,roomClockError='',roomWindowError='',roomStatusAt=-Infinity;
let freePerf=null,performanceHudOn=false,performanceHudAt=-Infinity,freeRequestMs=0,freePeaks={},freeLast={};
let clientSnapshotApplyMs=0,clientSnapshotApplyPeakMs=0,clientSnapshotApplyAt=-Infinity,clientPreviousFrameMs=0;
const clientPerfSession=(globalThis.crypto?.randomUUID?.()||String(Date.now())+'-'+Math.random().toString(16).slice(2)).slice(0,48);
let clientPerfSeq=0,clientPerfAt=-Infinity,clientPerfStallAt=-Infinity,clientPerfSending=0;
function clientBrowserLabel(){
 const ua=navigator.userAgent||'';
 const m=ua.match(/Firefox\/\d+(?:\.\d+)?|Edg\/\d+(?:\.\d+)?|Chrome\/\d+(?:\.\d+)?|Version\/\d+(?:\.\d+)? Safari/);
 return m?.[0]||'Browser';
}
function clientPerformanceSnapshot(kind,frameMs=0,extra={}){
 const s=freeState,view=freeView,stats=renderer?.worldStats||{},own=s?.vehicles?.find?.(v=>v.id===s.vehicle);
 const p=player||{x:0,z:0},cars=view?[...view.traffic.cars.values()]:[],peers=view?[...view.peers.values()]:[];
 const nearCars=cars.filter(a=>Math.hypot(a.root.position.x-p.x,a.root.position.z-p.z)<45).length;
 const nearNpcs=peers.filter(a=>Math.hypot(a.g.position.x-p.x,a.g.position.z-p.z)<45).length;
 const input=s?.vehicle?freeDriveInput():[0,0],memory=performance.memory;
 return {
  session:clientPerfSession,seq:++clientPerfSeq,kind,clientAt:Date.now(),
  frameMs:+frameMs.toFixed(2),rawMs:+(framePacer.rawMs||0).toFixed(2),
  trafficMs:+(freeLast.traffic||0).toFixed(2),actorsMs:+(freeLast.actors||0).toFixed(2),
  skyMs:+(freeLast.sky||0).toFixed(2),renderMs:+(freeLast.render||0).toFixed(2),mapMs:+(freeLast.map||0).toFixed(2),
  fps:+(freePerf?.fps||0).toFixed(1),profile:freePerf?.profile?.name||'',
  frameLimit,frameSkipped:framePacer.skipped,frameMode:String(framePacer.mode||''),effectiveRate:Number(framePacer.effectiveRate||0),
  focused:document.hasFocus(),playing:canPlay(),hidden:document.hidden,
  previousFrameMs:+clientPreviousFrameMs.toFixed(2),previousSubmitMs:+(stats.previousSubmitMs||0).toFixed(2),
  shadowPass:!!stats.shadowPass,previousShadowPass:!!stats.previousShadowPass,
  gpuStatus:stats.gpu?.status||'not-measured',gpuMs:stats.gpu?.lastMs??null,gpuPeakMs:stats.gpu?.peakMs??null,
  gpuShadowPeakMs:stats.gpu?.shadowPeakMs??null,gpuMainPeakMs:stats.gpu?.mainPeakMs??null,
  gpuSamples:stats.gpu?.samples||0,gpuOver50:stats.gpu?.over50||0,gpuDropped:stats.gpu?.dropped||0,
  gpuAgeMs:stats.gpu?.ageMs??null,gpuDisjoint:stats.gpu?.disjoint||0,gpuPending:stats.gpu?.pending||0,
  npcPaletteUploads:stats.npcPaletteUploads||0,npcPaletteReuses:stats.npcPaletteReuses||0,npcPaletteBytesAvoided:stats.npcPaletteBytesAvoided||0,
  drawSources:String(stats.drawSources||''),drawSourcesAgeMs:Number(stats.drawSourcesAgeMs||0),offscreenActors:Number(stats.offscreenActors||0),occludedStatic:Number(stats.occludedStatic||0),
  hospitalBatchedDraws:[...(view?.traffic?.medical?.interiorModules?.values()||[])].reduce((n,m)=>n+(m.userData.hospitalBatchedDraws||0),0),
  villageBatchedDraws:[...(view?.village?.buildings?.values()||[])].reduce((n,e)=>n+(e.imported?.userData.villageBatchedDraws||0),0),
  textureDelta:Number(stats.textureDelta||0),geometryDelta:Number(stats.geometryDelta||0),
  clientSnapshotApplyMs:+clientSnapshotApplyMs.toFixed(2),clientSnapshotApplyPeakMs:+clientSnapshotApplyPeakMs.toFixed(2),
  clientSnapshotApplyAgeMs:Number.isFinite(clientSnapshotApplyAt)?Math.round(performance.now()-clientSnapshotApplyAt):0,
  collisionIndexBuilds:Number(view?.traffic?.predictionIndexBuilds||0),collisionEpoch:Number(s?.collisionPacket?.epoch??-1),
  vehicleLoads:Number(view?.traffic?.loadPending||0),longTaskSupported:mainThreadStalls.supported,
  vehicle:String(s?.vehicle||''),speedKph:+(Math.abs(own?.speed||0)*3.6).toFixed(1),
  throttle:+(input[0]||0).toFixed(3),steer:+(input[1]||0).toFixed(3),handbrake:s?.vehicle?freeHandbrake():false,
  hp:Number(own?.hp??0),condition:String(own?.condition||''),impactSeq:Number(own?.impactSeq??0),blocked:!!(own?.blocked||view?.traffic?.workerBlocked),
  nearCars,nearNpcs,activeCars:cars.filter(a=>a.root.visible).length,activeNpcs:peers.filter(a=>a.g.visible).length,
  drawCalls:Number(stats.calls??0),triangles:Number(stats.triangles??0),textures:Number(stats.textures??0),geometries:Number(stats.geometries??0),submitMs:+(stats.submitMs??0).toFixed(2),
  physicsWorkerMs:+(view?.traffic?.workerPhysicsMs||0).toFixed(2),physicsSweeps:Number(view?.traffic?.workerPhysicsQueries||0),physicsExact:Number(view?.traffic?.workerPhysicsExact||0),
  predictionMs:+(view?.traffic?.predictionLastMs||0).toFixed(2),predictionPeakMs:+(view?.traffic?.predictionPeakMs||0).toFixed(2),collisionLeaves:Number(view?.traffic?.predictionObstacles?.leafCount||0),
  npcWorkerMs:+(view?.npcGait?.lastMs||0).toFixed(2),npcWorkerPoses:Number(view?.npcGait?.lastCount||0),
  npcPoseApplyMs:+(view?.poseStats?.ms||0).toFixed(2),npcPoseBudget:+(view?.poseStats?.budget||0).toFixed(2),
  visualApplied:Number(view?.traffic?.visualApplied||0),visualSkipped:Number(view?.traffic?.visualSkipped||0),
  serverSimMs:Number(s?.simulationTiming?.totalMs??0),serverNpcMs:Number(s?.simulationTiming?.npcMs??0),
  serverTrafficMs:Number(s?.simulationTiming?.trafficMs??0),serverMedicalMs:Number(s?.simulationTiming?.medicalMs??0),serverSeparationMs:Number(s?.simulationTiming?.separationMs??0),snapshotMs:Number(s?.snapshotMs??0),
  controlRtt:+(s?.controlRtt||0).toFixed(1),worldRequestMs:+(freeRequestMs||0).toFixed(1),decodeMs:+(worldTransport.decodeMs||0).toFixed(2),
  snapshotKiB:worldTransport.snapshotBytes==null?0:+(worldTransport.snapshotBytes/1024).toFixed(1),
  mainStalls:mainThreadStalls.count,mainPeakMs:+mainThreadStalls.peakMs.toFixed(1),mainLastMs:+mainThreadStalls.lastMs.toFixed(1),
  heapUsedMiB:memory?+(memory.usedJSHeapSize/1048576).toFixed(1):0,heapTotalMiB:memory?+(memory.totalJSHeapSize/1048576).toFixed(1):0,
  browser:clientBrowserLabel(),networkMode:worldTransport.mode,
  socketTimeouts:Number(worldTransport.direct?.timeouts||0),socketFailures:Number(worldTransport.direct?.failures||0),
  fastSocketTimeouts:Number(worldTransport.fastDirect?.timeouts||0),fastSocketFailures:Number(worldTransport.fastDirect?.failures||0),
  pendingWorld:Number(worldTransport.pending?.size||0),queuedSnapshots:Number(worldTransport.direct?.queuedSnapshots||0),
  transportErrors:Number(worldTransport.errors||0),transportTimeouts:Number(worldTransport.timeouts||0),
  transportError:String(worldTransport.lastError||''),...extra
 };
}
function postClientPerformance(payload){
 if(clientPerfSending>=2)return;
 clientPerfSending++;
 fetch('/api/client-performance',{method:'POST',credentials:'same-origin',cache:'no-store',keepalive:true,
  headers:{...freeTextureHeaders(),'Content-Type':'application/json'},body:JSON.stringify(payload)})
  .catch(()=>{}).finally(()=>{clientPerfSending=Math.max(0,clientPerfSending-1);});
}
function sendClientPerformance(kind,frameMs=0,extra={}){
 try{postClientPerformance(clientPerformanceSnapshot(kind,frameMs,extra));}
 catch(error){
  // The diagnostics must never be able to break the render loop. Report a
  // minimal self-diagnostic that avoids touching world/renderer structures.
  postClientPerformance({session:clientPerfSession,seq:++clientPerfSeq,kind:'logger-error',clientAt:Date.now(),
   browser:clientBrowserLabel(),worldError:String(error?.message||error||'Loggerfehler').slice(0,200)});
 }
}
function sampleClientPerformance(now,frameMs){
 if(!freeState)return;
 const active=framePacer.mode==='play'||framePacer.mode==='xr';
 const recentLong=mainThreadStalls.lastAt>0&&now-mainThreadStalls.lastAt<500?mainThreadStalls.lastMs:0;
 const stall=Math.max(frameMs,framePacer.rawMs||0,recentLong);
 const interval=active&&freeState.vehicle?1000:5000;
 // An intentionally paced 20 FPS background/menu frame is not a stall.
 // Keep active driving measurements prominent instead of flooding Docker
 // with four false-positive stall reports each second after tab blur.
 if(stall>=(active?50:120)&&now-clientPerfStallAt>=250){
  clientPerfStallAt=now;clientPerfAt=now;
  sendClientPerformance(active?'active-stall':'idle-stall',frameMs);
 }else if(now-clientPerfAt>=interval){
  clientPerfAt=now;
  sendClientPerformance(active?(freeState.vehicle?'drive':'world-heartbeat'):'paused-heartbeat',frameMs);
 }
 clientPreviousFrameMs=frameMs;
}
// Browser freezes may occur outside the rAF loop during asset import or
// network snapshot delivery. Track real tasks >=50ms separately from FPS.
const mainThreadStalls={supported:false,count:0,peakMs:0,lastMs:0,lastAt:-Infinity};
try{
 if(typeof PerformanceObserver!=='undefined'&&PerformanceObserver.supportedEntryTypes?.includes('longtask')){
  new PerformanceObserver(list=>{
   for(const task of list.getEntries()){
    if(task.duration<50)continue;
    mainThreadStalls.count++;
    mainThreadStalls.lastMs=task.duration;
    mainThreadStalls.peakMs=Math.max(mainThreadStalls.peakMs,task.duration);
    mainThreadStalls.lastAt=task.startTime+task.duration;
   }
  }).observe({type:'longtask',buffered:false});
  mainThreadStalls.supported=true;
 }
}catch{ /* Unsupported on some browsers; frame peaks remain available. */ }
function freePhasePeak(name,start){
 const ms=performance.now()-start;freeLast[name]=ms;
 if(!freePerf||ms<=(freePeaks[name]??-1))return;
 freePeaks[name]=ms;
 // Each submission has its own stats object. Keep just the worst frame
 // so the 500 ms HUD refresh cannot replace its evidence with idle values.
 if(name==='render'&&!renderer.xrMode?.active)freePeaks.renderStats=renderer.worldStats;
}
function togglePerformanceHud(){
 performanceHudOn=!performanceHudOn;performanceHudAt=-Infinity;
 $('free-performance-toggle').setAttribute('aria-pressed',String(performanceHudOn));
 $('free-performance-toggle').textContent=performanceHudOn?'Performance-Anzeige ausblenden':'Performance-Anzeige anzeigen';
 $('free-performance-hud').hidden=!performanceHudOn||!freeState;
}
function updatePerformanceHud(now,jsMs){
 const hud=$('free-performance-hud'),visible=!!(performanceHudOn&&freeState&&freePerf);
 hud.hidden=!visible;
 if(!visible||now-performanceHudAt<500)return;
 performanceHudAt=now;
 const stats=renderer.worldStats||{},peak=freePeaks.renderStats,peers=[...freeView.peers.values()],cars=[...freeView.traffic.cars.values()];
 const activePeers=peers.filter(a=>a.g.visible).length,activeCars=cars.filter(a=>a.root.visible).length,assetStats=modelTextureStats();
 const visiblePeers=peers.filter(a=>a.g.visible),failed=peers.filter(a=>a.g.userData.realisticStatus==='fallback');
 const countStatus=(status)=>visiblePeers.filter(a=>a.g.userData.realisticStatus===status).length;
 hud.textContent=[
  'SECOND LIVE · FREE WORLD · F3',
  freePerf.profile.name+' | '+(freePerf.fps?freePerf.fps.toFixed(1)+' FPS':'FPS werden gemessen')+' | '+freePerf.ms.toFixed(1)+' ms/Frame',
  'Frame-Max: '+freePerf.peakMs.toFixed(1)+' ms | Hänger ≥100 ms: '+freePerf.stalls+' | letzter: '+freePerf.lastStallMs.toFixed(1)+' ms',
  mainThreadStalls.supported
   ?'Browser-Hauptthread blockiert ≥50 ms: '+mainThreadStalls.count+'× | Max '+mainThreadStalls.peakMs.toFixed(1)+' ms | zuletzt '+mainThreadStalls.lastMs.toFixed(1)+' ms ('+Math.round(Math.max(0,now-mainThreadStalls.lastAt)/1000)+' s her)'
   :'Browser-Long-Task-Messung nicht verfügbar (Frame-Max bleibt aktiv)',
  'Bildlimit: '+(frameLimit===-1?'Display-Sync '+framePacer.effectiveRate.toFixed(1)+' FPS':frameLimit||'Unbegrenzt')+' | Modus '+framePacer.mode+' | Frames '+framePacer.rendered+' | vom Bildlimit oder Menü ausgelassene Takte '+framePacer.skipped,
   'JS + Renderübergabe: '+jsMs.toFixed(1)+' ms',
  'Spitzen seit Eintritt (ms): Verkehr '+(freePeaks.traffic||0).toFixed(1)+' | NPC/Welt '+(freePeaks.actors||0).toFixed(1)+' | Wetter/Licht '+(freePeaks.sky||0).toFixed(1),
  'Lokale Fahrzeugvorhersage: letzter Frame '+(freeView.traffic.predictionLastMs||0).toFixed(1)+' ms | Spitze '+(freeView.traffic.predictionPeakMs||0).toFixed(1)+
    ' ms | Geometriechecks '+(freeView.traffic.predictionExact||0)+' | Sweeps '+(freeView.traffic.predictionQueries||0)+
    ' | Kollision-Cache '+(freeView.traffic.workerContactReuses||freeView.traffic.prediction?.contactReuses||0)+' | Geometrie-Teile '+(freeView.traffic.predictionObstacles?.leafCount||0)+' | Neuaufbau '+(freeView.traffic.predictionIndexBuilds||0)+
    ' | Zustand '+(freeView.traffic.ownRenderMode||'–'),
  'Physics-Worker: '+(freeView.traffic.workerPhysics?.error|| (freeView.traffic.workerPhysics?.ready?'bereit':'Start'))+' | Rechenzeit '+(freeView.traffic.workerPhysicsMs||0).toFixed(1)+' ms | Sweeps '+(freeView.traffic.workerPhysicsQueries||0)+' | Exakt '+(freeView.traffic.workerPhysicsExact||0),
  'NPC-Worker: '+(freeView.npcGait?.error||(freeView.npcGait?.ready?'bereit':'Start / nicht benötigt'))+' | Posen '+(freeView.npcGait?.lastCount||0)+' | komplex übernommen '+(freeView.npcGait?.complexApplied||0)+' | Fehler '+(freeView.npcGait?.poseErrors||0)+' | Rechenzeit '+(freeView.npcGait?.lastMs||0).toFixed(1)+' ms',
  'Render-CPU '+(freePeaks.render||0).toFixed(1)+' | Snapshot '+(freePeaks.snapshot||0).toFixed(1)+' | Karte '+(freePeaks.map||0).toFixed(1),
  'Renderübergabe: '+(stats.submitMs??0).toFixed(1)+' ms (CPU)',
  ...(peak?['Beim Render-Maximum: '+peak.submitMs.toFixed(1)+' ms Übergabe | '+peak.calls+' Draw Calls | Schatten '+(peak.shadowPass?'ja':'nein')+
   ' | Zuwachs: '+peak.programDelta+' Shaderprogramme, '+peak.textureDelta+' Texturen, '+peak.geometryDelta+' Geometrien']:[]),
  'Ausgeblendete Gebäude, Einrichtung und Insassen · '+(stats.hiddenMatrixRoots||0)+' Matrix-Teilbäume übersprungen',
  (()=>{const t=assetTransferMonitor.snapshot();return 'Asset-Transfers im Spiel: '+t.active+' offen | '+t.receiving+' im Empfang'+(t.files.length?' | '+t.files.join(', '):'');})(),
  'GPU (asynchron): '+(stats.gpu?.lastMs!=null?stats.gpu.lastMs.toFixed(1)+' ms | Spitze '+stats.gpu.peakMs.toFixed(1)+' ms | ≥50 ms '+stats.gpu.over50+' / '+stats.gpu.samples+' | Alter '+Math.round(stats.gpu.ageMs)+' ms':(stats.gpu?.status==='unsupported'?'Browser unterstützt keine GPU-Zeitabfrage':stats.gpu?.status||'Messung startet'))+
   ' | Messlücken '+(stats.gpu?.dropped||0),
  'GPU-Spitzen: mit Sonnen-Schattenpass '+(stats.gpu?.shadowPeakMs?.toFixed(1)??'–')+' ms | ohne '+(stats.gpu?.mainPeakMs?.toFixed(1)??'–')+' ms',
  'NPC-Knochen-Upload: '+(stats.npcPaletteUploads||0)+' aktualisiert | '+(stats.npcPaletteReuses||0)+' unverändert | '+Math.round((stats.npcPaletteBytesAvoided||0)/1024)+' KiB vermieden',

  // Distinguish the expensive physical collider pass from browser/GPU
  // bottlenecks while looking toward the hospital during a shooting test.
  (()=>{
   const hospital=freeView.traffic.medical,debris=hospital?.damageDebris;
   const nodeCount=[...hospital?.stationMasks?.values?.()||[]].reduce((n,m)=>n+(m.tree?.count||0),0)+
    [...hospital?.interiorModules?.values?.()||[]].reduce((n,m)=>n+(m.userData?.hospitalStructureMask?.tree?.count||0),0);
   return 'Krankenhaus: Bruch-Masken-BVH '+nodeCount+' Knoten | Trümmer '+(debris?.items.length||0)+
    ' | Trümmer-Kollisionskandidaten '+(debris?.supportCandidates||0)+' / '+(debris?.supports.length||0)+
    ' | Rapier-Kollisionskörper '+(debris?.colliders.length||0);
  })(),
  'Auflösung: '+(stats.width??0)+' × '+(stats.height??0),
  'Draw Calls: '+(stats.calls??0).toLocaleString('de-DE')+' | Dreiecke: '+(stats.triangles??0).toLocaleString('de-DE'),
  ...(freeState.population?['Stadtleben · '+freeState.population.residents+' Einwohner · '+freeState.population.households+' Haushalte · '+freeState.population.births+' Geburten · '+freeState.population.homes+' Häuser · '+(freeState.cityLife?.carpools||0)+' Fahrgemeinschaften']:[]),
  'NPC/Spieler: '+activePeers+'/'+peers.length+' | Echtmodell: '+countStatus('ready')+' | Lädt: '+countStatus('loading'),
  'Distanz/Wartend: '+visiblePeers.filter(a=>!a.g.userData.realisticStatus).length+' | Ladefehler (alle): '+failed.length,
  ...visiblePeers.filter(a=>a.g.userData.realisticStatus==='loading').slice(0,3).map(a=>{
   const u=a.g.userData,load=u.realisticLoad,p=load?.transfer?.realisticProgress||u.realisticProgress;
   return 'Avatar lädt: '+(load?.file||u.character?.model||'Original')+' · '+(load?.stage||u.realisticStage||'Vorbereitung')+(p&&p.total?' · '+Math.round(p.loaded/1024)+'/'+Math.round(p.total/1024)+' KiB (Versuch '+p.attempt+')':'');
  }),
  ...(failed.length?['Avatarfehler: '+(failed[0].g.userData.realisticError||'Unbekannt')]:[]),
  'Fahrzeuge: '+activeCars+'/'+cars.length+' | Originalmodelle: '+cars.filter(a=>a.root.visible&&a.model.premium).length+' | Import: '+cars.filter(a=>a.root.visible&&a.model.nativeLights&&!a.model.premium).length+' | LOD0: '+cars.filter(a=>a.root.visible&&a.lod===0).length+' | LOD1: '+cars.filter(a=>a.root.visible&&a.lod===1).length,
  'GPU-Texturen (Modellvorlagen): KTX2 '+assetStats.compressed+' | PNG '+assetStats.png+' | Fallbacks '+assetStats.failures,
  ...assetStats.pending.map(p=>'GLB lädt: '+p.file+' · '+p.stage+' · '+Math.round(p.loaded/1024)+'/'+Math.round(p.total/1024)+' KiB (Versuch '+p.attempt+')'),
  'Auto-GLB lädt: '+cars.filter(a=>a.loadStatus==='loading').length+' | Originale bereit: '+cars.filter(a=>a.originalKey&&a.assetKey===a.originalKey).length+'/'+cars.filter(a=>a.originalKey).length+' | Fehler: '+cars.filter(a=>a.loadStatus==='error').length,
  ...cars.filter(a=>a.root.visible&&a.loadError).map(a=>a.row.id+' '+a.row.assetModel+': '+a.loadError),
  'NPC-Quellen: Lizenzmodelle '+visiblePeers.filter(a=>a.g.userData.realisticSource==='licensed-custom').length+' | Rocketbox '+visiblePeers.filter(a=>a.g.userData.realisticSource==='Rocketbox').length,
  ...visiblePeers.filter(a=>a.g.userData.customNpcError).map(a=>'NPC-Ersatz: '+a.g.userData.customNpcError),
  'Fahrer Echtmodell: '+cars.filter(a=>a.driver?.userData.realisticStatus==='ready').length+' | Lädt: '+cars.filter(a=>a.driver?.userData.realisticStatus==='loading').length+' | Fehler: '+cars.filter(a=>a.driver?.userData.realisticStatus==='fallback').length,
  'Fahrzeugbrand: '+cars.filter(a=>vehicleFireActive(a.row)).length+' | Wracks: '+cars.filter(a=>a.row.condition==='exploded').length,
  'Ehemalige Fahrer zu Fuß: '+peers.filter(a=>a.target.driverCar&&!a.target.dead).length,
  'Verkehr: '+(freeState.trafficSignals?.length||0)+' Kreuzungen | Überholen: '+cars.filter(a=>a.row.passing).length+' | Fahrerlos: '+cars.filter(a=>a.row.disabled).length,
  'NPC-Reparatur: '+(freeState.maintenance?.phase||'idle')+' | Offen: '+(freeState.maintenance?.pending||0)+' | Motor-Aufnahmen: '+(audio.engineRecordings?.length||0)+' | '+(audio.recordingStatus||'noch nicht geladen')+' | hörbare Fahrzeuge: '+(audio.trafficNodes?.size||0)+' | Audio: '+(audio.ctx?.state||'ausstehend')+(audio.audioError?' / '+audio.audioError:''),
  'Straßenmodelle: Ampeln '+freeView.traffic.signals.modelStatus+' | Laternen '+freeView.village.roads.lampModelStatus,
  'Grasflächen: '+(freeView.nature?.grassField?'Realistic Grass aktiv · '+freeView.nature.grassField.root.children.reduce((sum,m)=>sum+(m.visible?m.count:0),0).toLocaleString('de-DE')+' Büschel im Umkreis':'Standardboden'),
  ...[freeView.traffic.signals.modelError,freeView.village.roads.lampModelError].filter(Boolean).map(e=>'Straßenmodell: '+e),
  'Stadtmodelle: '+Object.entries(freeView.village.modelStatus||{}).map(([k,v])=>k+':'+v).join(' | '),
  ...[...freeView.village.buildings.values()].filter(e=>e.imported?.visible&&e.imported.userData.buildingFit).map(e=>e.row.modelKey+': '+e.row.bounds[1].join(' × ')+' m; GLB-Skalierung '+e.imported.userData.buildingFit.scale.map(v=>v.toFixed(2)).join('/')),
  ...Object.entries(freeView.village.modelErrors||{}).filter(([,v])=>v).map(([k,v])=>'Stadt-Asset '+k+': '+v),
  'Service-Modelle: '+Object.entries({...freeView.traffic.service.modelStatus,...freeView.traffic.medical.modelStatus}).map(([k,v])=>k+':'+v).join(' | '),
  ...Object.entries({...freeView.traffic.service.modelErrors,...freeView.traffic.medical.modelErrors}).filter(([,v])=>v).map(([k,v])=>'Service-Asset '+k+': '+v),
  'Feuerwehr: '+(freeState.terrain?.fireStation?'Standort '+freeState.terrain.fireStation.origin.map(v=>Math.round(v)).join(' / ')+' | Fahrzeuge '+cars.filter(a=>a.row.fireEngine).length+'/2':'kein Standort verfügbar'),
  'Rettungsdienst: '+(freeState.ambulance?.phase||'nicht verfügbar')+' | '+(freeState.ambulance?.reason||'')+' | Wartend: '+(freeState.ambulance?.queued||0)+' | Rückweg: '+(freeState.npcs||[]).filter(n=>n.medicalState==='returning').length,
  'Abschleppdienst: '+(freeState.towTruck?.phase||'nicht verfügbar')+' | '+(freeState.towTruck?.reason||'')+' | Offen: '+(freeState.towTruck?.queued||0)+' | Werkstatt: '+cars.filter(a=>a.row.serviceState==='repairing').length,
  'Verdeckte statische Batches: '+(stats.occludedStatic||0),
  'Sichtweite: '+Math.round(freeView.scene.userData.worldViewFar??134)+' m | Nebel: '+Math.round(freeView.viewRange?.fogNear??88)+'–'+Math.round(freeView.viewRange?.fogFar??128)+' m',
  'Geometrien: '+(stats.geometries??0)+' | Texturen: '+(stats.textures??0),
  'Server-Antwort: '+Math.round(freeRequestMs)+' ms | Netzwerk '+worldTransport.mode+' | JSON '+worldTransport.decodeMs.toFixed(1)+' ms',
  'Welt-Nutzdaten ('+(worldTransport.snapshotKind==='delta'?'Änderungen':'Abgleich')+'): '+(worldTransport.snapshotBytes===null?'unbekannt':(worldTransport.snapshotBytes/1024).toFixed(1)+' KiB')+' | geschätzt '+(worldTransport.snapshotRate/1024).toFixed(1)+' KiB/s (ohne Assets und Header)',
  'Spieler-Sync: '+(freeState.walkSamples||0)+' kompakte Pakete | '+Math.round(freeState.walkRtt||0)+' ms | Korrekturen '+(freeState.correctionCount||0)+' | Grund: '+(freeState.correctionReason||'–'),
  'Schüsse: '+(freeState.shotsInFlight||0)+' / '+MAX_PENDING_SHOTS+' ausstehend | Spitze '+(freeState.shotsPeak||0)+' | RTT '+Math.round(freeState.shotRtt||0)+' ms | Server '+(freeState.shotServerMs||0).toFixed(1)+' ms (Raycast '+(freeState.shotRayMs||0).toFixed(1)+') | Schadensübernahme '+Math.round(freeState.shotVisibleMs||0)+' ms | Client-Update '+(freeState.shotApplyMs||0).toFixed(1)+' ms | 429 '+(freeState.shotRateLimited||0)+' | Fehler '+(freeState.shotErrors||0),
  'Browser CPU: '+(navigator.hardwareConcurrency||'?')+' logische CPUs',
  ...(()=>{const w=freeState.navigationWorkers;return w?['Server-Navigation: '+w.activeProcesses+'/'+w.configured+' Prozesse genutzt | Wartend '+w.pending+' | Fertig '+w.completed+' | Fallback '+w.fallbacks+' | Fehler '+w.failed+' | Letzter '+w.lastJobMs+' ms']:[];})(),
  'Server-Simulation: '+(freeState.simulationTiming?.totalMs??0)+' ms | NPC '+(freeState.simulationTiming?.npcMs??0)+' | Verkehr '+(freeState.simulationTiming?.trafficMs??0)+' | Sanitäter '+(freeState.simulationTiming?.medicalMs??0)+' | Kollision NPC/Auto '+(freeState.simulationTiming?.separationMs??0),
   'Spieltakt: '+(freeState.simulationTiming?.clock||'?')+' | verspätet '+(freeState.simulationTiming?.lateMs??0)+' ms | Überläufe '+(freeState.simulationTiming?.overruns??0)+' | Snapshot '+(freeState.snapshotMs??0)+' ms',
   ...(freeState.vehicle?['Steuerkanal: '+Math.round(freeState.controlRtt||0)+' ms | bestätigt '+(freeState.driveAck??-1)+' / '+(freeState.driveSeq??0)+' | Fehler '+(freeState.controlErrors||0),'Fahrdarstellung: '+(freeView.traffic.ownRenderMode||'–')+' | Server '+Math.round(Math.abs(freeState.vehicles.find(v=>v.id===freeState.vehicle)?.speed||0)*3.6)+' km/h']:[]),
  'NPC-Pose: '+(freeView.poseStats?.updated??0)+' aktualisiert | '+(freeView.poseStats?.deferred??0)+' verteilt | '+(freeView.poseStats?.ms??0).toFixed(1)+' / '+(freeView.poseStats?.budget??0).toFixed(1)+' ms Budget',
  'Fahrzeug-Visuals: '+(freeView.traffic.visualApplied??0)+' aktualisiert | '+(freeView.traffic.visualSkipped??0)+' auf Folgeframe verschoben',
  ...(()=>{const m=freeView.traffic.cars.get(freeState.vehicle)?.motion||(freeState.vehicle==='ambulance'?freeView.traffic.medical.motion:freeState.vehicle==='tow-service'?freeView.traffic.service.motion:null);return m?['Fahrpuffer: '+Math.round(m.bufferMs)+' ms | Ziel '+Math.round(m.delayMs)+' ms | Leerläufe '+m.starveCount+' / '+Math.round(m.starvedMs)+' ms']:[];})()
 ].join('\n');
}
let hotelHallPending=false,hotelNeighborPending=false,hotelViewEpoch=0,hotelViewMask='',hotelNeighborAt=0;
let accountsEnabled=false,accountProfile=null,authMode='login',studioOpen=false,editingFromGame=false,characterDraft=null,accountBusy=false;
const weaponIds=['pistol','rifle','m16','shotgun','launcher',...Object.keys(EXTRA_WEAPONS)];
const weaponCycle=['none','pistol','rifle','m16'];
const freeInventoryCycle=[...weaponCycle,'block','shotgun','launcher',...Object.keys(EXTRA_WEAPONS)];
const weaponModelReady=id=>!PACK_WEAPONS[id]||!!renderer?.propPaths?.[id];
let weaponSelectionIntent=0;
function refreshWeaponCard(id){
 const img=$('photo-'+id),fallback=$('fallback-'+id),label=$('model-'+id);
 const ready=weaponModelReady(id),url=ready?(renderer?.previewPaths?.[id]||renderer?.photoPaths?.[id]):null;
 if(url&&img.getAttribute('src')!==url){
  let alternate=renderer.photoPaths?.[id];if(alternate===url)alternate=null;
  img.onerror=()=>{if(alternate){img.src=alternate;alternate=null;return;}img.hidden=true;fallback.hidden=false;};
  img.onload=()=>{img.hidden=false;fallback.hidden=true;};img.src=url;
 }else if(!url){img.hidden=true;fallback.hidden=false;img.removeAttribute('src');}
 if(PACK_WEAPONS[id]){
  const state=renderer?.weaponPackStates?.[id];
  label.textContent=ready?'Originalmodell · 00amza':state==='loading'||state==='pending'?'Originalmodell wird geladen …':'Originalmodell erneut laden';
 }else label.textContent=!weaponCycle.includes(id)?'Free World · 3D-Spielmodell':renderer?.propPaths?.[id]?'Fototexturiertes Originalmodell':'Lokales Ersatzmodell';
}

const weaponNames={pistol:'Pistole',rifle:'Scharfschützengewehr',m16:'M16',shotgun:'Schrotflinte',launcher:'Panzerfaust',...Object.fromEntries(Object.entries(PACK_WEAPONS).map(([id,s])=>[id,s.name]))};
function nextWeapon(current,direction,includeBlock=false){const cycle=(includeBlock?freeInventoryCycle:weaponCycle).filter(weaponModelReady),i=Math.max(0,cycle.indexOf(current||'none'));return cycle[(i+(direction>0?1:-1)+cycle.length)%cycle.length];}
function wheelInventorySlot(weapon,heldObject,inFreeWorld,direction){if(inFreeWorld&&heldObject&&(heldObject.kind!=='block'||heldObject.id))return null;return nextWeapon(inFreeWorld&&heldObject?'block':weapon,direction,inFreeWorld);}
// Abstract, tunable game parameters, not real firearm specifications.
const clipSize={pistol:12,rifle:1,m16:40,shotgun:6,launcher:1,...Object.fromEntries(Object.entries(EXTRA_WEAPONS).map(([id,s])=>[id,s.clip]))};
const ammo={...clipSize};let reloadLeft=0,reloadId=null;
const RELOAD_TIME={pistol:1.05,rifle:1.65,m16:1.35,shotgun:2,launcher:2.5,...Object.fromEntries(Object.entries(EXTRA_WEAPONS).map(([id,s])=>[id,s.reload]))};
const FIRE_INTERVAL={pistol:.24,rifle:.45,m16:.08,shotgun:.72,launcher:1.8,punch:.38,kick:.72,...Object.fromEntries(Object.entries(EXTRA_WEAPONS).map(([id,s])=>[id,s.interval]))};
// Bounded pipeline. The server independently validates every shot and hit;
// a slow wall-damage acknowledgement must not gate the next trigger edge.
const MAX_PENDING_SHOTS=8;
const GAME_IMPULSE={pistol:1,m16:1.4,rifle:1.8};
let triggerHeld=false,triggerPointer=null,fireCooldown=0;
function releaseTrigger(){triggerHeld=false;triggerPointer=null;tacticalTrigger=false;}
function pressTrigger(){
 if(tacticalArena){if(canPlay()){tacticalTrigger=true;tacticalTap=true;triggerHeld=true;}return;}
 if(!canPlay()||posture||!equipped||lobbyState||lobbyTransition||reloadId)return;
 triggerHeld=isAutomaticWeapon(equipped);fire();
}
function stepTrigger(dt){
 fireCooldown=Math.max(0,fireCooldown-dt);
 if(!canPlay()||posture||!equipped||lobbyState||lobbyTransition){releaseTrigger();return;}
 if(!reloadId&&ammo[equipped]===0)startReload(true);
 if(!isAutomaticWeapon(equipped)){releaseTrigger();return;}
 if(triggerHeld&&!reloadId&&!busy&&fireCooldown<=0)fire();
}
function updateAmmo(){
 const el=$('ammo');
 el.textContent=!equipped?'':reloadId?'Wird nachgeladen …':ammo[equipped]===0?'Leer · Automatisches Nachladen':`${ammo[equipped]} / ${clipSize[equipped]} · T: Nachladen`;
}
function startReload(automatic=false){
 if(tacticalArena){const old=tacticalArena.player.reload;tacticalArena.reload();if(!old&&tacticalArena.player.reload)audio.play('reload');return;}
 if(!canPlay()||posture||!equipped||reloadId||ammo[equipped]===clipSize[equipped]||lobbyState||lobbyTransition)return;
 if(freeState&&(freeState.shotsInFlight||0)>0)return;
 if(automatic!==true||!isAutomaticWeapon(equipped))releaseTrigger();
 setScopeZoom(false);reloadId=equipped;reloadLeft=RELOAD_TIME[reloadId];audio.play('reload',null,0);updateAmmo();
}
function stepReload(dt){
 if(!reloadId)return;
 const total=RELOAD_TIME[reloadId],before=reloadLeft;
 reloadLeft=Math.max(0,reloadLeft-dt);
 if(before>total*.48&&reloadLeft<=total*.48)audio.play('reload',null,1);
 renderer.reload?.(1-reloadLeft/total);
 if(reloadLeft===0){ammo[reloadId]=clipSize[reloadId];audio.play('click');reloadId=null;renderer.reload?.(0);updateAmmo();}
}
const rgb=h=>[parseInt(h.slice(0,2),16)/255,parseInt(h.slice(2,4),16)/255,parseInt(h.slice(4,6),16)/255];
function mat(c){
  return c==='465a70'?'hotel_carpet':c==='464749'?'hotel_stripe':c==='d6cfc3'?'hotel_wall':c==='f1eae0'?'hotel_ceiling':['a58d72','aa8b67','b28f68'].includes(c)?'wooden_floor_01'
    :['e3ded3','e4e1d9','e9e5dc','d8d2c9','d7d3ce','ddd7cf'].includes(c)?'white_plaster_02':c==='f0ede8'?'paint'
    :['765742','81664b','655343','a77a48','967e64','ac9478','7f6752','8a715c','70553f'].includes(c)?'oak_veneer_01'
    :['667d89','9caeb3','536c76','466c79','ccd7df','c3ced7','d6dce2','bfc8cf'].includes(c)?'rough_linen'
    :c==='75b6d1'?'glass':c==='c6b8a1'?'metal':c==='fff2cb'?'light':null;
}
const objects=[],decorBounds={};
function box(x,y,z,w,h,d,col,r=0){objects.push({p:[x,y,z],s:[w,h,d],c:rgb(col),r,m:mat(col)});}
function draw(o){renderer.drawBox(o);}
function groupSurface(id,start){const group=objects.slice(start);if(!group.length)return;for(const o of group)o.groupSurface=id;const lo=[0,1,2].map(i=>Math.min(...group.map(o=>o.p[i]-o.s[i]/2))),hi=[0,1,2].map(i=>Math.max(...group.map(o=>o.p[i]+o.s[i]/2)));decorBounds[id]={p:lo.map((x,i)=>(x+hi[i])/2),s:lo.map((x,i)=>hi[i]-x)};}
const room=[];
function solid(x,y,z,w,h,d,c){box(x,y,z,w,h,d,c);room.push({p:[x,y,z],s:[w,h,d]});}

// Room shell.
for(const [id,w] of Object.entries(WALLS)){solid(...w.p,...w.s,w.kind==='floor'?'465a70':w.kind==='ceiling'?'f1eae0':id==='surface_7'?'464749':'d6cfc3');objects.at(-1).surfaceId=id;room.at(-1).surfaceId=id;}
// A visible lower safety foundation keeps the unfinished world bounded.
solid(0,-1.46,0,10,.22,10,'605a50');

// Baseboards, crown details, outlet and switch.
for(let x of [-4.86,4.86]){const start=objects.length;box(x,.075,0,.08,.15,9.78,'f0ede8');groupSurface(x<0?'surface_trim_w':'surface_trim_e',start);}
{const start=objects.length;box(0,.075,4.86,9.78,.15,.08,'252a2e');groupSurface('surface_trim_s',start);}
// Continue the existing baseboards to the outer edge of the door casing (x=±.6225).
for(let x of [-2.775,2.775]){const start=objects.length;box(x,.075,-4.86,4.30,.15,.08,'f0ede8');groupSurface(x<0?'surface_trim_nw':'surface_trim_ne',start);}
for(let x of [-4.86,4.86]){const start=objects.length;box(x,2.965,0,.1,.08,9.8,'f0ede8');groupSurface(x<0?'surface_crown_w':'surface_crown_e',start);}
for(let z of [-4.86,4.86]){const start=objects.length;box(0,2.965,z,9.8,.08,.1,'f0ede8');groupSurface(z<0?'surface_crown_n':'surface_crown_s',start);}
{const start=objects.length;box(4.87,.33,-1.35,.03,.13,.19,'f0ede8');box(4.85,.33,-1.35,.012,.055,.095,'655343');groupSurface('surface_outlet',start);}
{const start=objects.length;box(1.38,1.12,-4.86,.13,.14,.03,'f0ede8');box(1.38,1.12,-4.835,.072,.085,.018,'f0ede8');objects.at(-1).switchRocker=true;groupSurface('surface_switch',start);}

// Window frame, cloth, pane and outdoor panorama are built by architecture.js.
// Leave the wall opening free of any static pane or fake outdoor building.
// Door trim; moving/unlocked door stays governed by the existing game state.
// Portal module provides its own fitted frame; no second oversized trim.
{const start=objects.length;for(let x of [-.60,.60])box(x,1.1,-4.865,.045,2.2,.025,'f0ede8');box(0,2.225,-4.865,1.245,.05,.025,'f0ede8');groupSurface('surface_doortrim',start);}

// Permanent side panels preserve the existing portal boundary.
room.push(...PORTAL_SIDES);
// Furniture visuals and collision layout share the same dimensions.
for(const [id,slot] of Object.entries(DECOR))room.push({p:[slot.p[0],slot.p[1]+slot.s[1]/2,slot.p[2]],s:slot.s,surfaceId:'surface_'+id});

// Open hotel wardrobe; use the same collider and damage ID.
{const {p,s}=HOTEL_LAYOUT.surface_wardrobe;solid(...p,...s,'24282c');objects.at(-1).surfaceId='surface_wardrobe';room.at(-1).surfaceId='surface_wardrobe';}

// Original radiator is rendered once by RoomRenderer; this is only its
// invisible collision bound and damage/repair anchor.
{const {p,s}=HOTEL_LAYOUT.surface_radiator;room.push({p,s,surfaceId:'surface_radiator'});}

// Hotel headboard, shelves and recessed lighting are rendered by room_decor.js.

const DECOR_BOUNDS={...decorBounds,surface_windowframe:{p:[-4.88,1.74,-1],s:[.45,1.7,2.8]},surface_curtain_l:{p:[-4.52,1.48,-2.12],s:[.34,2.85,.98]},surface_curtain_r:{p:[-4.52,1.48,.12],s:[.34,2.85,.98]},surface_curtainrod:{p:[-4.5,2.925,-1],s:[.45,.14,3.3]},surface_ceilinglamp:{p:[0,2.95,0],s:[.74,.10,.74]},surface_picture:{p:[-2.1,1.5,4.58],s:[3.2,1.2,.25]},...Object.fromEntries(room.filter(o=>o.surfaceId&&!WALLS[o.surfaceId]).map(o=>[o.surfaceId,o])),surface_lamp:{p:[HOTEL_LAYOUT.nightstand.p[0],.85,HOTEL_LAYOUT.nightstand.p[2]],s:[.42,.46,.42]},surface_rug:HOTEL_LAYOUT.surface_rug};
const spec=Object.fromEntries(Object.entries(HOTEL_LAYOUT).filter(([,o])=>typeof o.max==='number'));

let wallSolids=Object.values(WALLS).map(w=>({p:w.p,s:w.s})),wallSignatures={};
let footCameraMode=0,footCameraDistance=null;
let state={walls:{},decor:{},marks:[],lights_on:true,curtains_closed:false,placements:{},rotations:{},objects:Object.fromEntries(Object.entries(spec).map(([id,o])=>[id,o.max])),unlocked:false}, bodies=Object.fromEntries(Object.entries(spec).map(([id,o])=>[id,{p:[...o.p],v:[0,0,0]}])), debris=[], busy=false, held=null, player={x:HOTEL_LAYOUT.spawn.p[0],z:HOTEL_LAYOUT.spawn.p[2],y:0,vy:0,yaw:HOTEL_LAYOUT.spawn.yaw,pitch:0,stance:'walk',eyeHeight:1.65}, keys=new Set(), first=true, started=false, active=false;
let lastInteractionHint=-Infinity, heldAngle=0;
const yawQuat=a=>[0,Math.sin(a*Math.PI/360),0,Math.cos(a*Math.PI/360)];
const quarter=a=>((Math.round(a/90)*90%360)+360)%360;
const yawAngle=q=>q?quarter(Math.atan2(2*(q[3]*q[1]+q[0]*q[2]),1-2*(q[1]*q[1]+q[2]*q[2]))*180/Math.PI):0;
const turnedSize=(s,a)=>a===90||a===270?[s[2],s[1],s[0]]:s;
const savedBody=(s,id)=>spec[id].imported?importedSavedBody(spec[id].row,spec[id].savedSize||spec[id].s):({p:[...(s.placements?.[id]||spec[id].p)],v:[0,0,0],q:yawQuat(s.rotations?.[id]||0)});
const movableDecor=id=>!!spec[id]?.decor;
function boundsSize(s,q){if(!q)return s;return [0,1,2].map(i=>{const axis=[0,0,0];axis[i]=1;return rotateInverse(axis,q).reduce((n,v,j)=>n+Math.abs(v)*s[j],0);});}
function turnHeld(delta){if(freeState){if(canPlay()&&freeHeld&&!freeState.editing){if(freeHeld.kind==='model')freeHeld.rotation=quarter(freeHeld.rotation+delta);else{[freeHeld.dims[0],freeHeld.dims[2]]=[freeHeld.dims[2],freeHeld.dims[0]];freeHeld.shape=freeHeld.shape==='wall-x'?'wall-z':freeHeld.shape==='wall-z'?'wall-x':freeHeld.shape;rememberFreeBlockPreset();}updateFreeHint();}return;}if(!canPlay()||busy||!held)return;heldAngle=quarter(heldAngle+delta);$('notice').textContent='Drehung: '+heldAngle+'°';}
function nextModelExtent(current,delta){
 return Math.max(.1,Math.min(2.4,Math.round((current+delta*.1)*100)/100));
}
function resizeHeld(delta){if(freeState){if(canPlay()&&freeHeld&&!freeState.editing){resizeFreeObject(freeHeld,delta);rememberFreeBlockPreset();updateFreeHint();}return;}
 if(!canPlay()||busy||roomModelBusy||lobbyState||lobbyTransition||!held||!spec[held]?.imported||!state.objects[held])return;
 const o=spec[held],next=nextModelExtent(o.extent??o.row.extent,delta);
 if(next===(o.extent??o.row.extent))return;
 o.previewExtent=next;
 syncRoomModelBodies();
 updateInteractionHint();
}
function importedPlacementAllowed(o,p){
 const extent=o.extent??o.row.extent,margin=extent*Math.SQRT2/2,y=p[1]-o.s[1]/2;
 return y>=-0.00005&&y+extent<=2.9&&Math.abs(p[0])+margin<=4.72&&Math.abs(p[2])+margin<=4.72&&
  !(o.row.solid&&p[2]-margin<-3.65&&Math.abs(p[0])<.85+margin);
}
let mobile=matchMedia('(pointer:coarse)').matches, touchMove=[0,0], look=null,touchSprint=false,touchCrouch=false;
// Locomotion is independent of the seated/sleeping furniture state.
function movementStance(crouch,sprint,moving,canStand,blockedSprint){
 if(crouch||!canStand)return 'crouch';
 return sprint&&moving&&!blockedSprint?'sprint':'walk';
}
function movementSpeed(stance,vr=false){return vr?1.6:stance==='sprint'?5.8:stance==='crouch'?1.65:3.4;}
function wantsCrouch(){return touchCrouch||keys.has('ControlLeft')||keys.has('ControlRight')||keys.has('KeyC');}
function wantsSprint(){return touchSprint||keys.has('ShiftLeft')||keys.has('ShiftRight');}
function clearControls(){if(freeState)freeState.liftUp=freeState.liftDown=freeState.waterPointer=null;clearVehicleHorn(freeState);releaseTrigger();tacticalTap=false;setScopeZoom(false);keys.clear();touchSprint=false;touchCrouch=false;touchMove=[0,0];look=null;$('stick').classList.remove('moving');$('stick').style.removeProperty('--jx');$('stick').style.removeProperty('--jy');}
function setMode(v){mobile=v;document.body.classList.toggle('mobile',v);$('mode').textContent=v?'Desktop-Modus':'Touch-Modus';clearControls();if(v)document.exitPointerLock?.();}
let token=sessionStorage.getItem('second_live_token')||'';let protectedGame=false,personalWorld=false; $('token').value=token;
const api=async(path,data,signal)=>{
 const r=await fetch(path,{signal,cache:'no-store',credentials:'same-origin',headers:{...(protectedGame?{'X-SecondLive-Token':token}:{}),'Content-Type':'application/json'},...(data?{method:'POST',body:JSON.stringify(data)}:{})});
 let j;try{j=await r.json();}catch{const e=Error('Spielserver antwortet nicht wie erwartet (HTTP '+r.status+').');e.status=r.status;throw e;}
 if(!r.ok){const e=Error(j?.error||r.status);e.status=r.status;e.code=j?.code;throw e;}return j;
};
function syncWallState(next){
  for(const [id,w] of Object.entries(WALLS)){
    const prev=new Set((state.walls?.[id]||[]).filter(c=>c[2]>=REMOVED).map(c=>`${c[0]},${c[1]}`));
    const gone=(next[id]||[]).filter(c=>c[2]>=REMOVED);const now=new Set(gone.map(c=>`${c[0]},${c[1]}`));
    if([...prev].some(k=>!now.has(k)))debris=debris.filter(d=>d.source!==id);
    if(started)for(const [c,r] of gone)if(!prev.has(`${c},${r}`)){
      const cell=cellBox(w,c,r);for(let j=0;j<4;j++){
        const p=cell.p.map((x,i)=>x+(Math.random()-.5)*cell.s[i]*.42);
        debris.push({source:id,kind:'wallChip',variant:j,p,s:cell.s.map(x=>x*(.25+Math.random()*.22)),v:[(Math.random()-.5)*1.2,.3+Math.random()*.7,(Math.random()-.5)*1.2],c:rgb(w.kind==='floor'?(j%2?'906946':'c2a177'):(j%2?'b8a794':'d3ccc1')),m:null,r:Math.random()*6});
      }
    }
  }
  const sig=JSON.stringify(Object.entries(next).filter(([id,cells])=>cells.some(c=>c[2]>=REMOVED)).map(([id,cells])=>[id,cells.filter(c=>c[2]>=REMOVED)]));
  if(wallSignatures!==sig){wallSignatures=sig;wallSolids=Object.entries(WALLS).flatMap(([id,w])=>solidRuns(w,next[id]||[]));}
  renderer?.syncWalls?.(next);physicsWorld?.syncWalls?.(next);
}
function collisionRoom(){return [...room.filter(o=>(!o.surfaceId||!WALLS[o.surfaceId])&&!movableDecor(o.surfaceId)&&(state.decor?.[o.surfaceId]||0)<REMOVED),...wallSolids];}
function syncDecorState(next){
  for(const [id,original] of Object.entries(DECOR_BOUNDS)){
    const o=decorBoundsAt(id,original);
    const was=(state.decor?.[id]||0)>=REMOVED,now=(next[id]||0)>=REMOVED;
    if(was&&!now)debris=debris.filter(d=>d.source!==id);
    if(started&&!was&&now)for(let j=0;j<6;j++){const pos=movableDecor(id)?bodies[id].p:o.p;const s=o.s.map(x=>Math.max(.025,Math.min(.24,x*(.12+Math.random()*.14))));debris.push({source:id,kind:'wallChip',variant:j,p:pos.map((x,i)=>x+(Math.random()-.5)*o.s[i]*.65),s,v:[(Math.random()-.5)*1.2,.4+Math.random()*.6,(Math.random()-.5)*1.2],c:rgb(j%2?'806b52':'b5aa9a'),m:null,r:Math.random()*6});}
  }
  renderer?.syncDecor?.(next);physicsWorld?.syncDecor?.(next);
}
function sync(s){
  // Keep existing decor damage IDs and stages; expose their live state only to local physics.
  s={...s,objects:{...s.objects}};
  for(const [id,o] of Object.entries(spec))if(o.decor)s.objects[id]=Math.max(0,REMOVED-(s.decor?.[id]||0));
  for(const [id,o] of Object.entries(spec)){
    if(o.imported){s.objects[id]=o.row.hp??100;continue;}
    const hp=s.objects[id],was=state.objects[id]||0;
    const changed=JSON.stringify(s.placements?.[id])!==JSON.stringify(state.placements?.[id])||(s.rotations?.[id]||0)!==(state.rotations?.[id]||0);
    if(!bodies[id]||(!was&&hp>0)||changed){bodies[id]=savedBody(s,id);if(!was&&hp>0)debris=debris.filter(d=>d.source!==id);}
    if(was>0&&hp===0){
      if(held===id)held=null;
      if(!o.decor){let p=id==='window'?[-4.45,1.52,-1]:bodies[id].p;for(let i=0;i<8;i++)debris.push({source:id,p:[...p],v:[(Math.random()-.5)*4,2+Math.random()*3,(Math.random()-.5)*4],s:id==='window'?[.035,.07+Math.random()*.09,.09+Math.random()*.12]:[.10+Math.random()*.15,.045+Math.random()*.07,.10+Math.random()*.18],c:rgb(o.c),m:id==='window'?'glass':mat(o.c),r:Math.random()*6});}
    }
  }
  syncWallState(s.walls||{});syncDecorState(s.decor||{});renderer?.setRoomLight?.(s.lights_on!==false,s.decor||{});
  const wasOpen=state.unlocked;state=s;renderer?.setCurtainsClosed?.(s.curtains_closed===true,!started,s.decor||{});renderer?.setHotelWindowOpen?.(s.window_open===true);renderer?.setDoorOpen?.(!lobbyEnabled&&s.unlocked);if(started&&!lobbyEnabled&&wasOpen!==s.unlocked)audio.play('door',[0,1.1,-4.95]); updateWorldStatus();
}
let mutationVersion=0;async function refresh(){const v=mutationVersion;try{let s=await api('/api/game');if(!busy&&v===mutationVersion)sync(s);}catch(e){if(started&&accountsEnabled&&e.status===401)location.reload();throw e;}}
async function action(action,id,mark,extra={}){if(busy||lobbyState||freeState||lobbyTransition)return false;busy=true;mutationVersion++;try{if(spec[id]?.imported)return await importedAction(action,id,extra);const result=await api('/api/game',{action,id,...(mark?{mark}:{}),...extra});sync(result);if(action==='damage_wall'&&roomModelAllowed())void refreshRoomModels().catch(()=>{});$('notice').textContent=action==='reset_hotel_layout'?'Hotelanordnung wiederhergestellt':action==='toggle_curtains'?(result.curtains_closed?'Vorhänge geschlossen':'Vorhänge geöffnet'):action==='toggle_light'?(result.lights_on?'Licht eingeschaltet':'Licht ausgeschaltet'):action==='place_object'?'Gegenstand abgestellt und gespeichert':action==='repair'||action==='repair_surface'?'Oberfläche repariert':action==='unlock'?'Testbereich freigeschaltet':result.wall_result?.stage===REMOVED?'Bruchstück entfernt':result.wall_result?'Fläche beschädigt · Stufe '+result.wall_result.stage+'/'+REMOVED:result.decor_result?.stage===REMOVED?'Einrichtung zerstört':result.decor_result?'Einrichtung beschädigt · Stufe '+result.decor_result.stage+'/'+REMOVED:result.mark_saved===false?'Treffer registriert · Markierungslimit erreicht':'Treffer gespeichert';return true;}catch(e){$('notice').textContent=e.message;return false;}finally{busy=false;}}
function dir(){let a=player.yaw,p=player.pitch;return [-Math.sin(a)*Math.cos(p),-Math.sin(p),-Math.cos(a)*Math.cos(p)];}
function rotateInverse(v,q){if(!q)return v;const [x,y,z,w]=q,u=[-x,-y,-z],cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],t=cross(u,v).map(n=>2*n),c=cross(u,t);return v.map((n,i)=>n+w*t[i]+c[i]);}
function rayBox(eye,d,p,s,q=null){let pos=rotateInverse(eye.map((v,i)=>v-p[i]),q),dir=rotateInverse(d,q),lo=0,hi=8;for(let i=0;i<3;i++){if(Math.abs(dir[i])<1e-8){if(Math.abs(pos[i])>s[i]/2)return Infinity;}else{let a=(-s[i]/2-pos[i])/dir[i],z=(s[i]/2-pos[i])/dir[i];lo=Math.max(lo,Math.min(a,z));hi=Math.min(hi,Math.max(a,z));if(lo>hi)return Infinity;}}return lo;}
function aim(ray=null,includeDestroyed=true){let d=ray?.direction||dir(),eye=ray?.origin||playerEye(),best=8.01,id=null;for(const o of collisionRoom())best=Math.min(best,(solidRay(o,eye,d)??rayBox(eye,d,o.p,o.s)));if(lobbyEnabled||!state.unlocked)best=Math.min(best,rayBox(eye,d,[0,1.1,-4.95],[1.85,2.2,.18]));for(const [k,b] of Object.entries(bodies)){if(k===held)continue;const live=state.objects[k]>0;if(!live&&!includeDestroyed)continue;const dist=rayBox(eye,d,live||spec[k].imported?b.p:(state.placements?.[k]||spec[k].p),spec[k].s,live||spec[k].imported?b.q:yawQuat(state.rotations?.[k]||0));if(dist<best){best=dist;id=k;}}return {id,dist:best};}
function setScopeZoom(on){
 scopeZoom=!!on&&equipped==='rifle'&&!held&&!posture&&!reloadId&&canPlay()&&!renderer?.xrMode?.active&&first;
 $('scope-overlay').hidden=!scopeZoom;
 $('touchZoom').textContent=scopeZoom?'Zoom aus':'Zoom';
 $('touchZoom').setAttribute('aria-pressed',String(scopeZoom));
 document.body.classList.toggle('scope-zoom',scopeZoom);
}
function toggleScope(){if(tacticalArena)return;if(equipped!=='rifle'||held||posture||reloadId||!canPlay()||renderer?.xrMode?.active)return;if(!first)first=true;setScopeZoom(!scopeZoom);}
function chooseWeapon(id){
 if(tacticalArena){tacticalArena.select(id);return;}
 const intent=++weaponSelectionIntent;
 if(id!=='none'&&(freeState?.swimming||freeState?.policeCase?.phase==='arrest'))return false;
 if(freeState?.parachute||freeState?.editing||(!freeState&&!weaponCycle.includes(id)))return false;
 if(id!=='none'&&(!weaponIds.includes(id)||held||posture||freeState?.seat||freeState?.vehicle||lobbyState||lobbyTransition))return false;
 if(!weaponModelReady(id)){
  if(!renderer||!started)return false;
  const world=freeState,life=world?.life,fromInventory=!$('phone').hidden&&$('phone').dataset.page==='inventory';
  $('notice').textContent=weaponNames[id]+' · Originalmodell wird geladen …';
  // A loading/failed asset is selectable. A shared, per-model retry
  // equips only the verified original, and does not undo a later selection.
  void renderer.ensureWeaponModel(id).then(ready=>{
   if(intent!==weaponSelectionIntent||freeState!==world||world?.life!==life||!started||studioOpen)return;
   if(!ready){$('notice').textContent=weaponNames[id]+' · Laden fehlgeschlagen. Im Inventar erneut wählen.';return;}
   if(chooseWeapon(id)){
    $('notice').textContent=weaponNames[id]+' ausgewählt';
    if(fromInventory&&!$('phone').hidden&&$('phone').dataset.page==='inventory')$('closephone').onclick();
   }
  });
  return false;
 }
 setScopeZoom(false);releaseTrigger();
 if(reloadId){reloadId=null;reloadLeft=0;renderer?.reload?.(0);}
 equipped=id==='none'?null:id;
 if(freeState){freeHeld=null;updateFreeUI();}
 updateAmmo();
 $('weaponstatus').textContent=equipped==='pistol'?weaponNames[id]+' · Einzelfeuer':equipped==='rifle'?weaponNames[id]+' · Einzelschuss · Rechtsklick: Zoom':isAutomaticWeapon(equipped)?weaponNames[id]+' · Dauerfeuer':weaponNames[id]||'Unbewaffnet';
 return true;
}
function arsenal(){if(tacticalArena){tacticalArena.select(tacticalArena.player.weapon==='m16'?'pistol':'m16');return;}if(freeState){phone('inventory');return;}if(!started||studioOpen||lobbyState||lobbyTransition){$('notice').textContent='Das Inventar ist in deinem Hotelzimmer verfügbar.';return;}phone('inventory');}
$('closearsenal').onclick=()=>showPhonePage('home');
for(const id of [...weaponIds,'none'])$('equip-'+id).onclick=()=>{if(!started||studioOpen||lobbyState||lobbyTransition||freeState?.editing)return;if(chooseWeapon(id))$('closephone').onclick();};
chooseWeapon('none');
// The standard YouTube player is deliberately kept intact in a viewing
// panel. A cross-origin iframe cannot be a WebGL video texture.
let tvRequest=0,tvVideoId=null,tvDirectConfig=null,tvInWorld=null;
async function openHotelTv(){
 if(!canPlay()||freeState||lobbyState||lobbyTransition||held||posture||state.objects.tv_stand<=0||renderer?.xrMode?.active)return;
 if(tvInWorld){stopDirectHotelTv();$('notice').textContent='Fernseher ausgeschaltet';return;}
 const dialog=$('hotel-tv'),request=++tvRequest;
 tvVideoId=null;tvDirectConfig=null;$('hotel-tv-player').replaceChildren();$('hotel-tv-play').disabled=true;$('hotel-tv-direct').disabled=true;
 $('hotel-tv-status').textContent='Sender wird geprüft …';
 active=false;clearControls();audio.stopAll();document.exitPointerLock?.();dialog.showModal();
 try{
  const config=await api('/api/hotel/tv');
  if(request!==tvRequest||!dialog.open)return;
  tvVideoId=typeof config.youtubeVideoId==='string'&&/^[A-Za-z0-9_-]{11}$/.test(config.youtubeVideoId)?config.youtubeVideoId:null;
  $('hotel-tv-play').disabled=!tvVideoId;
  tvDirectConfig=typeof config.directMedia==='string'&&config.directMedia.startsWith('https://')&&(config.autoScreen===true||Array.isArray(config.screen)&&config.screen.length===6&&config.screen.every(Number.isFinite))?config:null;
  $('hotel-tv-direct').disabled=!tvDirectConfig;
  $('hotel-tv-status').textContent=tvDirectConfig?`${config.channel||'TV'} · Wiedergabe direkt auf dem Fernseher. Beim Einschalten wird der externe Anbieter kontaktiert.`:tvVideoId?'YouTube erst nach deiner Bestätigung laden. Bild und Ton werden vom Anbieter wiedergegeben.':'Kein YouTube-Livestream eingestellt. Das offizielle ntv-Liveprogramm ist über den Link erreichbar.';
 }catch(e){if(request===tvRequest&&dialog.open)$('hotel-tv-status').textContent='TV-Konfiguration nicht erreichbar: '+e.message;}
}
function stopHotelTv(){
 ++tvRequest;tvVideoId=null;tvDirectConfig=null;$('hotel-tv-player').replaceChildren();$('hotel-tv-play').disabled=true;$('hotel-tv-direct').disabled=true;
}
$('hotel-tv-play').onclick=()=>{
 if(!$('hotel-tv').open||!tvVideoId||! /^[A-Za-z0-9_-]{11}$/.test(tvVideoId))return;
 const frame=document.createElement('iframe');
 frame.title='Offizieller YouTube-Videoplayer';frame.width='640';frame.height='360';
 frame.referrerPolicy='strict-origin-when-cross-origin';
 frame.allow='autoplay; encrypted-media; fullscreen; picture-in-picture';frame.allowFullscreen=true;
 frame.src='https://www.youtube-nocookie.com/embed/'+tvVideoId+'?autoplay=1&playsinline=1';
 $('hotel-tv-player').replaceChildren(frame);$('hotel-tv-play').disabled=true;
 $('hotel-tv-status').textContent='Falls der Stream nicht abspielt, nutze den offiziellen Live-Link. Ton gegebenenfalls im Player einschalten.';
};
function stopDirectHotelTv(){
 const video=tvInWorld;tvInWorld=null;
 renderer?.stopHotelVideo?.();
 if(video){video.pause();video.removeAttribute('src');video.load();}
}
$('hotel-tv-direct').onclick=()=>{
 if(!$('hotel-tv').open||!tvDirectConfig||tvInWorld||!renderer)return;
 const config=tvDirectConfig,video=document.createElement('video');
 video.crossOrigin='anonymous';video.playsInline=true;video.preload='none';video.loop=config.loop===true;
 video.volume=audio.enabled?Math.min(1,audio.volume):0;
 if(!renderer.startHotelVideo(video,config.autoScreen?null:config.screen)){$('hotel-tv-status').textContent='Bildschirmfläche des TV-Modells nicht erkannt.';return;}
 tvInWorld=video;
 const fail=()=>{if(tvInWorld!==video)return;stopDirectHotelTv();$('notice').textContent='TV-Quelle nicht abspielbar (Format, CORS oder Anbieterfreigabe).';};
 video.addEventListener('error',fail,{once:true});
 video.src=config.directMedia;
 video.play().catch(fail);
 $('hotel-tv').close();
};
$('hotel-tv-close').onclick=()=>$('hotel-tv').close();
$('hotel-tv').addEventListener('close',()=>{stopHotelTv();clearControls();if(started&&!studioOpen&&$('phone').hidden&&$('updater').hidden)active=true;});
document.addEventListener('visibilitychange',()=>{if(document.hidden){if($('hotel-tv').open)$('hotel-tv').close();stopDirectHotelTv();}});
window.addEventListener('pagehide',()=>{stopHotelTv();stopDirectHotelTv();});
function phone(page='home'){if(tacticalArena||tacticalLoading)return;if(!started||studioOpen)return;if(renderer?.xrMode?.active){renderer.xrMode.end().then(()=>phone(page)).catch(e=>$('notice').textContent=e.message);return;}document.exitPointerLock?.();clearControls();$('phone').hidden=false;active=false;audio.stopAll();audio.play('phone');showPhonePage(page);updatePhone();}
const movable=id=>id&&id!=='window'&&Object.hasOwn(spec,id)&&state.objects[id]>0;
function updateWorldStatus(){
 const message=tacticalArena?'Tactical Ops · '+(tacticalArena.match.humans||1)+' Spieler · 5 gegen 5':freeState?'Free World · '+freeState.online+' Spieler':lobbyState?'Hotelflur · '+lobbyState.online+' / '+lobbyState.capacity+' Gäste · Zimmer '+lobbyDoor(lobbyState.slot).number:accountProfile?'Zimmer '+lobbyDoor(accountProfile.slot).number+' · '+accountProfile.nickname:personalWorld?'Privater Startraum':state.unlocked?'Testbereich freigeschaltet':'Startraum';
 $('worldstate').textContent=message;$('phone-worldstate').textContent=message;
}
async function lobbyRequest(data,keepalive=false){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),3500);
 try{
  const res=await fetch('/api/lobby',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json',...(protectedGame?{'X-SecondLive-Token':token}:{})},body:JSON.stringify(data),signal:controller.signal,keepalive});
  const result=await res.json();if(!res.ok){const e=Error(result.error||'Hotelflur nicht erreichbar');e.status=res.status;throw e;}return result;
 }finally{clearTimeout(timer);}
}
async function enterLobby(){
 if(!lobbyEnabled||lobbyState||freeState||lobbyTransition||busy||held||posture)return;
 lobbyTransition=true;chooseWeapon('none');clearControls();$('notice').textContent='Hotelflur wird verbunden …';
 worldLoading.open('Hotelflur betreten');worldLoading.update({phase:'Hotelsitzung wird verbunden',detail:'Dein Zimmer bleibt gespeichert.'});
 let joined=false;
 try{
  await nextPaint();
  const result=await lobbyRequest({action:'enter'});
  joined=true;
  if(!lobbyDoor(result.slot)||!Array.isArray(result.position)||!lobbyWalkable(result.position[0],result.position[2])||typeof result.lease!=='string')throw Error('Ungültige Flursitzung');
  worldLoading.update({phase:'Hotelflur wird vorbereitet',detail:'Räume und Gäste werden geladen.'});
  await nextPaint();
  lobbyState={slot:result.slot,lease:result.lease,online:result.online,capacity:result.capacity,lastOK:performance.now(),sending:false};
  resetRoomWindow(true);resetHotelViews();renderer.lobby.restoreProjection();renderer.lobby.setOwn(result.slot,accountProfile);renderer.lobby.setRooms(result.rooms||[]);renderer.lobby.sync(result.peers||[]);renderer.lobby.syncNpc(result.npc);renderer.syncHallFacades(result.facades||[],result.slot,state);
  Object.assign(player,{x:result.position[0],y:0,z:result.position[2],yaw:result.yaw,pitch:0,vy:0,stance:'walk',eyeHeight:1.65});
  resetGreeting();
  audio.play('door');updateWorldStatus();$('notice').textContent='Willkommen im Hotelflur. Dein Zimmer: '+lobbyDoor(result.slot).number;
 }catch(e){$('notice').textContent=e.message||'Hotelflur nicht erreichbar';if(joined)recoverWorldTransition('Die Hotelsitzung wurde bestätigt. Die Ansicht wird neu aufgebaut.');}
 finally{lobbyTransition=worldTransitionRecovery;if(!worldTransitionRecovery)worldLoading.close();clearControls();framePacer.reset();}
}
function openTacticalSelection(){
 if(!lobbyState||lobbyTransition||tacticalLoading||renderer?.xrMode?.active)return;
 clearControls();document.exitPointerLock?.();$('tactical-select').showModal();
}
async function enterTactical(team){
 if(!lobbyState||tacticalLoading||lobbyTransition)return;
 const hall=lobbyState,profile=accountProfile,controller=new AbortController();let arena=null,committed=false;
 $('tactical-select').close();clearControls();tacticalLoading=true;
 worldBackgroundRequest?.abort();void worldPreloader.stopBackground();
 worldLoading.open('Tactical Ops betreten',{cancel:()=>controller.abort()});
 try{
  worldLoading.update({phase:'Büroarena wird vorbereitet',detail:'Originalmodelle und Spielwaffen werden geladen.'});await nextPaint();
  arena=new TacticalArena(team,renderer);
  const weapons=Promise.all(['pistol','m16'].map(async id=>weaponModelReady(id)||await renderer.ensureWeaponModel(id)));
  let readyWeapons=false,weaponError=null;weapons.then(results=>{readyWeapons=results.every(Boolean);if(!readyWeapons)weaponError=Error('Original-Waffenmodell konnte nicht geladen werden.');},e=>{weaponError=e;});
  const deadline=performance.now()+180000;
  while(arena.readyCount<arena.bots.size||!readyWeapons){
   checkAbort(controller.signal);if(hall!==lobbyState||profile!==accountProfile)throw Error('Die Hotelsitzung hat sich geändert.');
   if(arena.error)throw Error('NPC-Originalmodell: '+arena.error);if(weaponError)throw weaponError;
   if(performance.now()>deadline)throw Error('Zeitlimit beim Laden der Originalmodelle erreicht.');
   worldLoading.update({phase:'Originalmodelle werden geladen',detail:arena.readyCount+' / '+arena.bots.size+' NPCs',ratio:arena.readyCount/arena.bots.size});
   await new Promise(resolve=>setTimeout(resolve,150));
  }
  checkAbort(controller.signal);
  arena.syncVisuals(0);
  const c=arena.camera(arena.player.yaw,0);
  await renderer.prepareWorld(arena.scene,{position:c.eye,target:c.target,signal:controller.signal,onProgress:p=>worldLoading.update(p)});
  if(hall!==lobbyState||profile!==accountProfile)throw Error('Die Hotelsitzung hat sich geändert.');
  lobbyTransition=true;worldLoading.setCancel(null);
  const joinController=new AbortController(),joinTimer=setTimeout(()=>joinController.abort(),6000);
  let snapshot;
  try{snapshot=await api('/api/tactical-ops',{action:'join',lease:hall.lease,team},joinController.signal);}
  catch(e){if(!e.status||e.status>=500)committed=true;throw e;}
  finally{clearTimeout(joinTimer);}
  committed=true;
  arena.connect(snapshot,(data,signal)=>api('/api/tactical-ops',data,signal));
  if(lobbyState===hall)returnToRoom('Tactical Ops',false);
  tacticalPreviousFirst=first;first=true;equipped=null;renderer.reload(0);
  tacticalArena=arena;arena=null;tacticalPreviousRound=0;tacticalHudAt=-Infinity;
  document.body.classList.add('tactical-playing');
  for(const id of ['touchFire','touchReload','touchArsenal','touchJump','touchSprint','touchCrouch'])$(id).disabled=false;
  $('touchArsenal').textContent='Waffe wechseln';$('cross').classList.remove('actionable');
  $('tactical-hud').hidden=false;$('minimap').hidden=true;$('interaction-prompt').hidden=true;$('notice').textContent='';
  Object.assign(player,{x:tacticalArena.player.x,y:tacticalArena.player.y,z:tacticalArena.player.z,yaw:tacticalArena.player.yaw,pitch:0,vy:0,eyeHeight:1.6});
  clearControls();updateWorldStatus();audio.play('door');
 }catch(e){arena?.dispose();$('notice').textContent=e.name==='AbortError'?'Arenaaufbau abgebrochen.':e.message||'Arena nicht erreichbar.';if(committed&&!tacticalArena){if(lobbyState===hall)returnToRoom('Arena nicht erreichbar.',false);lobbyTransition=false;await enterLobby();}}
 finally{tacticalLoading=false;lobbyTransition=false;worldLoading.close();clearControls();framePacer.reset();}
}
async function leaveTactical(){
 if(!tacticalArena||tacticalLoading)return;
 const old=tacticalArena;tacticalArena=null;clearControls();document.exitPointerLock?.();
 const lease=old.online?.lease;old.dispose();if(lease)api('/api/tactical-ops',{action:'leave',lease}).catch(()=>{});renderer.equip(null,false);renderer.reload(0);first=tacticalPreviousFirst;
 document.body.classList.remove('tactical-playing');$('touchArsenal').textContent='Inventar';$('tactical-hud').hidden=true;$('tactical-finished').hidden=true;
 // Restore a valid room pose even if the server is temporarily unreachable.
 const s=HOTEL_LAYOUT.spawn;Object.assign(player,{x:s.p[0],y:0,z:s.p[2],yaw:s.yaw,pitch:0,vy:0,eyeHeight:1.65,stance:'walk'});updateWorldStatus();
 await enterLobby();framePacer.reset();
}
function renderTacticalFrame(now,dt,policy){
 const a=tacticalArena,m=a.match,p=a.player;
 if(tacticalPreviousRound!==m.round){player.yaw=p.yaw;player.pitch=0;tacticalPreviousRound=m.round;}
 const playing=canPlay()&&policy.mode==='play'&&(mobile||document.pointerLockElement===canvas);
 const input=playing?{forward:Number(keys.has('KeyW'))-Number(keys.has('KeyS'))+touchMove[1],side:Number(keys.has('KeyD'))-Number(keys.has('KeyA'))+touchMove[0],yaw:player.yaw,pitch:player.pitch,crouch:wantsCrouch(),sprint:wantsSprint(),jump:keys.has('Space'),fire:tacticalTrigger&&p.weapon==='m16',tap:tacticalTap}:{yaw:p.yaw,pitch:0};
 if(playing||a.online){a.update(dt,a.online?input:{...input,fire:input.fire||input.tap},audio);tacticalTap=false;}
 // Online rounds continue when a player releases pointer lock; neutral input is sent.
 if(tacticalPreviousRound!==m.round){player.yaw=a.player.yaw;player.pitch=0;tacticalPreviousRound=m.round;}
 const {eye,target,spectating}=a.camera(player.yaw,player.pitch);$('tactical-hud').classList.toggle('tactical-hit',a.player.hp>0&&m.time-(a.player.hitTime??-10)<.22);audio.listener(eye,target.map((v,i)=>v-eye[i]));
 renderer.equip(a.player.weapon,a.player.hp>0&&m.phase!=='finished');renderer.reload(a.player.reload?Math.min(1,1-a.player.reload/(a.player.weapon==='m16'?1.9:1.35)):0);
 renderer.render(canvas,eye,target,mobile,dt,player,false,false,a.scene,null);
 if(now-tacticalHudAt>=100){tacticalHudAt=now;const current=a.player,alive=t=>m.actors.filter(b=>b.team===t&&b.hp>0).length;
  $('tactical-score-red').textContent=m.score.red+' · '+alive('red')+'/5';$('tactical-score-blue').textContent=m.score.blue+' · '+alive('blue')+'/5';
  const seconds=Math.ceil(m.remaining);$('tactical-time').textContent=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
  $('tactical-round').textContent='Runde '+m.round+' · '+(m.team==='red'?'Terroristen':'Antiterroreinheit')+' · '+(m.humans||1)+' Menschen / '+(10-(m.humans||1))+' NPCs';
  $('tactical-condition').textContent=a.online?.error|| (m.phase!=='live'?(m.winner?(m.winner==='red'?'Terroristen':'Antiterroreinheit')+' gewinnt':'Unentschieden'):!current.hp?(spectating?'Zuschauer · Teammitglied':'Ausgeschieden'):'Kontrollzone · '+Math.floor(m.control.red)+' : '+Math.floor(m.control.blue)+' s');
  $('tactical-health').textContent=current.hp+' HP';$('tactical-ammo').textContent=current.reload?'Nachladen …':(current.weapon==='m16'?'Gewehr':'Pistole')+' · '+current.ammo;
  $('tactical-finished').hidden=m.phase!=='finished';
  if(m.phase==='finished'&&document.pointerLockElement===canvas)document.exitPointerLock?.();
  $('tactical-paused').hidden=playing||m.phase==='finished';$('tactical-paused').textContent=mobile?'Steuerung nicht aktiv · Partie läuft':'Zum Spielen ins Bild klicken · Partie läuft weiter';
 }
}
$('tactical-red').onclick=()=>void enterTactical('red');$('tactical-blue').onclick=()=>void enterTactical('blue');
$('tactical-cancel').onclick=()=>$('tactical-select').close();$('tactical-return').onclick=()=>void leaveTactical();$('tactical-finished').onclick=()=>void leaveTactical();

function returnToRoom(message='Du bist wieder in deinem Zimmer.',notify=true){
 const old=lobbyState;if(!old)return;
 if(worldPreparation?.hall===old){worldPreparation.controller.abort();worldLoading.cancelAction?.();}
 lobbyState=null;lobbyTransition=false;resetRoomWindow();resetHotelViews();renderer.lobby.clear();resetGreeting();clearControls();player.y=0;player.vy=0;player.stance='walk';player.eyeHeight=1.65;
 const spawn=HOTEL_LAYOUT.spawn.p,candidates=[[0,-3.8],[-.8,-3.6],[.8,-3.6],[spawn[0],spawn[2]]];
 for(let z=-3.8;z<=4;z+=.65)for(let x=-4;x<=4;x+=.65)candidates.push([x,z]);
 const p=candidates.find(([x,z])=>groundAt(x,z)>=-.05&&!coll(x,z))||[spawn[0],spawn[2]];
 Object.assign(player,{x:p[0],z:p[1],y:groundAt(...p),yaw:Math.PI,pitch:0,vy:0});
 audio.play('door');updateWorldStatus();$('notice').textContent=message;
 roomWorldDirty=true;
 if(notify)lobbyRequest({action:'leave',lease:old.lease},true).catch(()=>{});
}
async function updateLobby(){
 const visit=lobbyState;if(!visit||visit.sending||lobbyTransition&&!(worldPreparation?.hall===visit&&worldPreparation.phase!=='joining'))return;
 const now=performance.now(),interval=document.hidden?1000:!canPlay()||!document.hasFocus()?500:LOBBY_LAYOUT.pollMilliseconds;
 if(now-(visit.lastPollAt??-Infinity)<interval-5)return;
 visit.lastPollAt=now;visit.sending=true;
 try{
  const result=await lobbyRequest({action:'update',lease:visit.lease,position:[player.x,player.y,player.z],yaw:player.yaw,stance:player.stance});
  if(lobbyState!==visit)return;
  if(visit.offline)$('notice').textContent='Flurverbindung wiederhergestellt';visit.offline=false;visit.lastOK=performance.now();visit.online=result.online;visit.capacity=result.capacity;renderer.lobby.setRooms(result.rooms||[]);renderer.lobby.sync(result.peers||[]);renderer.lobby.syncNpc(result.npc);renderer.syncHallFacades(result.facades||[],visit.slot,state);updateWorldStatus();
 }catch(e){
  if(lobbyState!==visit)return;
  if(e.status===401){location.reload();return;}if(e.status===409||performance.now()-visit.lastOK>LOBBY_LAYOUT.leaseSeconds*1000){returnToRoom('Flurverbindung beendet. Du bist wieder in deinem Zimmer.',false);}
  else {visit.offline=true;$('notice').textContent='Flurverbindung unterbrochen – erneuter Verbindungsversuch';}
 }finally{visit.sending=false;}
}
setInterval(updateLobby,LOBBY_LAYOUT.pollMilliseconds);
function resetHotelViews(){
 hotelViewEpoch++;hotelViewMask='';hotelNeighborAt=0;
 renderer?.setNeighborSnapshot(null);
}
async function hotelViews(){
 if(!started||!accountProfile||!renderer||lobbyState||freeState||lobbyTransition||studioOpen||tacticalArena||tacticalLoading)return;
 const opening=hotelOpenings(state.walls||{}),mask=String(opening.hall)+String(opening.neighbor);
 if(mask!==hotelViewMask){
  resetHotelViews();hotelViewMask=mask;
  if(!opening.hall){renderer.lobby.sync([]);renderer.lobby.syncNpc(null);}
 }
 const epoch=hotelViewEpoch,profile=accountProfile;
 const current=()=>epoch===hotelViewEpoch&&profile===accountProfile&&!lobbyState&&!freeState&&!lobbyTransition;
 if(opening.hall&&!hotelHallPending){
  hotelHallPending=true;
  api('/api/hotel/view',{action:'hall'}).then(data=>{if(current()&&hotelOpenings(state.walls||{}).hall){renderer.lobby.setRooms(data.rooms||[]);renderer.lobby.sync(data.peers||[]);renderer.lobby.syncNpc(data.npc);renderer.syncHallFacades(data.facades||[],profile.slot,state);}}).catch(()=>{}).finally(()=>hotelHallPending=false);
 }
 if(opening.neighbor&&!hotelNeighborPending&&performance.now()>=hotelNeighborAt){
  hotelNeighborPending=true;hotelNeighborAt=performance.now()+2000;
  api('/api/hotel/view',{action:'neighbor'}).then(data=>{if(current()&&hotelOpenings(state.walls||{}).neighbor)renderer.setNeighborSnapshot(data);}).catch(()=>{}).finally(()=>hotelNeighborPending=false);
 }
}
setInterval(hotelViews,500);
setInterval(pollRoomWorld,1000);
setInterval(pollRoomWindow,2000);
window.addEventListener('pagehide',()=>{if(tacticalArena?.online){const lease=tacticalArena.online.lease;tacticalArena.online.dispose();fetch('/api/tactical-ops',{method:'POST',credentials:'same-origin',keepalive:true,headers:{'Content-Type':'application/json',...(protectedGame?{'X-SecondLive-Token':token}:{})},body:JSON.stringify({action:'leave',lease})}).catch(()=>{});}if(lobbyState)lobbyRequest({action:'leave',lease:lobbyState.lease},true).catch(()=>{});});
// Trigger only once per encounter. Re-arm after separation, never on each poll.
const greeting={near:false,last:-Infinity,until:0};
function encounterGreeting(g,dist,now){
 if(dist>4)g.near=false;
 if(dist>2.4||g.near)return false;
 g.near=true;
 if(now-g.last<12000)return false;
 g.last=now;return true;
}
function resetGreeting(){greeting.near=false;greeting.last=-Infinity;greeting.until=0;$('npc-greeting').hidden=true;}
function updateGreeting(now,eye,direction){
 const npc=renderer.lobby.npc;
 if(!lobbyState||!canPlay()||document.hidden||!npc.visible){$('npc-greeting').hidden=true;return;}
 const distance=Math.hypot(npc.position.x-player.x,npc.position.z-player.z);
 if(encounterGreeting(greeting,distance,now)){
  greeting.until=now+2400;renderer.lobby.greetNpc();
  audio.listener(eye,direction);audio.play('greeting',[npc.position.x,1.65,npc.position.z],0);
 }
 $('npc-greeting').hidden=now>=greeting.until;
}
function lobbyInteraction(ray=null){
 if(!lobbyState)return null;const {origin,direction}=interactionRay(ray);if(freeEnabled&&freeWorldDoorAt(origin,direction))return {free:true};if(!renderer?.xrMode?.active&&tacticalDoorAt(origin,direction))return {tactical:true};return lobbyDoorAt(origin,direction);
}
const CURTAIN_TARGETS=new Set(['surface_curtain_l','surface_curtain_r','surface_curtainrod']);
const OBJECT_NAMES={surface_bed:'Bett',surface_wardrobe:'Garderobe',surface_nightstand:'Nachttisch',surface_lamp:'Nachttischleuchte',surface_rug:'Teppich',surface_picture:'Kopfteil und Wandregal',surface_ceilinglamp:'Deckenbeleuchtung',surface_switch:'Lichtschalter',surface_outlet:'Steckdose',surface_doortrim:'Türzarge',surface_windowframe:'Fensterrahmen',surface_curtain_l:'Vorhänge',surface_curtain_r:'Vorhänge',surface_curtainrod:'Vorhangstange',surface_radiator:'Heizkörper',tv_stand:'TV-Lowboard mit Fernseher',crate:'Koffer',table:'Schreibtisch',chair:'Stuhl',sofa:'Sofa',coffee_table:'Couchtisch',window:'Fenster'};
function objectName(id){
  if(OBJECT_NAMES[id])return OBJECT_NAMES[id];
  if(spec[id]?.imported)return spec[id].row.name;
  if(id==='surface_0')return 'Boden';
  if(id==='surface_1')return 'Decke';
  if(WALLS[id])return 'Wand';
  if(id?.startsWith('surface_trim_'))return 'Sockelleiste';
  if(id?.startsWith('surface_crown_'))return 'Deckenleiste';
  return 'Einrichtung';
}
const removed=id=>(state.decor?.[id]||0)>=REMOVED;
function curtainsUsable(){return !removed('surface_curtainrod')&&!(removed('surface_curtain_l')&&removed('surface_curtain_r'));}
function interactionRay(ray=null){return ray||{origin:playerEye(),direction:dir()};}
function interactionTarget(ray=null){const {origin,direction}=interactionRay(ray);const hit=renderer?.surfaceHit(origin,direction,held);return hit||{id:null,dist:Infinity};}
function primaryInteraction(hit,ray=null){
  if(hit.dist>3)return null;
  const id=hit.id;
  if(id==='surface_switch'&&!removed(id))return {id,op:'toggle_light',label:state.lights_on!==false?'Licht ausschalten':'Licht einschalten',short:state.lights_on!==false?'Licht aus':'Licht an'};
  if((id==='window'||id==='surface_windowframe')&&state.objects.window>0)return {id:'window',op:'toggle_window',label:state.window_open?'Fenster schließen':'Fenster öffnen',short:state.window_open?'Schließen':'Öffnen'};
  if(CURTAIN_TARGETS.has(id)&&curtainsUsable())return {id,op:'toggle_curtains',label:state.curtains_closed?'Vorhänge öffnen':'Vorhänge schließen',short:state.curtains_closed?'Öffnen':'Schließen'};
  if(id==='tv_stand'&&movable(id))return {id,op:'hotel_tv',label:'Fernseher öffnen',short:'Fernseher',secondary:'Aufheben'};
  if(movable(id)&&id==='sofa')return {id,op:'sit',label:'Hinsetzen',short:'Hinsetzen',secondary:'Aufheben'};
  if(movable(id)&&id==='surface_bed')return {id,op:'lie',label:'Hinlegen',short:'Hinlegen',secondary:'Aufheben'};
  if(movable(id))return {id,op:'pick_up',label:'Aufheben',short:'Aufheben'};
  return null;
}
function doorInView(hit,ray=null){
  if((!lobbyEnabled&&state.unlocked)||hit.dist>3||(hit.id&&hit.id!=='surface_doortrim'))return false;
  const {origin,direction}=interactionRay(ray);
  const d=rayBox(origin,direction,[0,1.1,-4.95],[1.245,2.25,.30]);
  return d<=3&&d<=hit.dist+.06;
}
function decorBoundsAt(id,original){return id==='surface_curtain_l'||id==='surface_curtain_r'?curtainBounds(id,renderer?.curtainProgress??Number(!!state.curtains_closed)):original;}
function damaged(id){
  if(!id)return false;
  if(spec[id]&&!movableDecor(id)&&state.objects[id]<spec[id].max)return true;
  return (state.decor?.[id]||0)>0||!!state.walls?.[id]?.length||!!state.marks?.some(m=>m.target===id);
}
// Camera poses follow furniture coordinates and saved rotations.
function furniturePose(id,b){
 if(!b||!spec[id])return null;
 const q=b.q||[0,0,0,1];
 if(Math.abs(q[0])>.10||Math.abs(q[2])>.10||Math.hypot(...(b.v||[0,0,0]))>.35)return null;
 const a=2*Math.atan2(q[1],q[3]),c=Math.cos(a),sn=Math.sin(a);
 const local=id==='sofa'?[0,.08]:[.08,.66];
 return {x:b.p[0]+local[0]*c+local[1]*sn,z:b.p[2]-local[0]*sn+local[1]*c,y:b.p[1]-spec[id].s[1]/2,eye:id==='sofa'?1.18:1.02,yaw:a+(id==='sofa'?Math.PI:0),pitch:id==='sofa'?0:-.91};
}
function playerEye(){return [player.x,player.y+(freeState?.seat?.eye||posture?.eye||player.eyeHeight||1.65),player.z];}
function enterPosture(id,kind){
 if(held||posture||!movable(id)||renderer?.xrMode?.active)return false;
 const pose=furniturePose(id,bodies[id]);
 if(!pose||pose.y<-.05||pose.y>.25||groundAt(pose.x,pose.z)<-.1){$('notice').textContent='Möbel steht nicht sicher – zuerst richtig abstellen';return false;}
 chooseWeapon('none');clearControls();
 posture={id,kind,eye:pose.eye,yaw:pose.yaw,returnPose:{x:player.x,z:player.z,yaw:player.yaw,pitch:player.pitch,first},sleeping:false};
 first=true;Object.assign(player,{x:pose.x,z:pose.z,y:pose.y,vy:0,yaw:pose.yaw,pitch:pose.pitch,stance:'walk',eyeHeight:1.65});
 $('notice').textContent=kind==='sit'?'Du sitzt auf dem Sofa':'Du liegst im Bett';
 if(kind==='lie'&&freeEnabled){const phase=roomPhase();if(phase===null||phase>=.75||phase<.25)setSleeping(true);}
 return true;
}
function setSleeping(on,notify=true){
 if(!posture||posture.kind!=='lie')return;
 posture.sleeping=!!on;clearControls();$('sleep-overlay').hidden=!posture.sleeping;
 $('sleep-status').textContent=posture.sleeping?'Warte auf die gemeinsame Welt …':'';
 $('notice').textContent=posture.sleeping?'Du schläfst':'Du bist aufgewacht';
 if(notify){roomWorldDirty=true;void pollRoomWorld();}
}
function roomPhase(now=performance.now()){
 return roomWorld?((roomWorld.dayPhase+Math.max(0,now-roomWorld.received)/1000/FREE_LAYOUT.daySeconds)%1):null;
}
function wantsWindow(){
 if(posture?.sleeping||studioOpen||document.hidden||state.curtains_closed&&renderer.curtainProgress>.995)return false;
 return player.x<1.5||dir()[0]<-.2;
}
function resetRoomWindow(preserveView=false){
 roomViewEpoch++;
 roomWorldPending?.abort?.();roomWindowPending?.abort?.();
 roomWorldPending=roomWindowPending=null;roomWorldAt=roomWindowAt=roomStatusAt=-Infinity;
 if(roomPreview&&!preserveView)freeView?.clear();
 roomWorld=roomPreview=null;roomClockError=roomWindowError='';roomWorldDirty=true;
 renderer?.setWindowWorld(null);
 $('hotel-world-status').hidden=true;
 for(const k of Object.keys(canvas.dataset))if(/^(window|clock|worldPhase|roomDaylight)/.test(k))delete canvas.dataset[k];
}
function inSharedRoom(){
 return started&&freeEnabled&&!!accountProfile&&!!renderer&&!lobbyState&&!freeState&&!lobbyTransition&&!tacticalArena&&!tacticalLoading;
}
function currentRoomRequest(epoch,profile){
 return inSharedRoom()&&roomViewEpoch===epoch&&accountProfile===profile;
}
function syncRoomClock(){
 if(roomPreview&&roomWorld)freeView.syncClock(roomWorld.dayPhase,roomWorld.received,roomWorld.weatherTime);
}
function roomWorldStatus(now=performance.now()){
 if(!inSharedRoom()||now-roomStatusAt<250)return;
 roomStatusAt=now;
 const phase=roomPhase(now),minutes=phase===null?null:Math.floor(phase*1440)%1440;
 const time=minutes===null?'--:--':String(Math.floor(minutes/60)).padStart(2,'0')+':'+String(minutes%60).padStart(2,'0');
 const stats=renderer.windowStats||{},clockAge=roomWorld?Math.max(0,now-roomWorld.received):null,clockStatus=roomClockError?'error':phase===null?'loading':clockAge>20000?'stale':'ready';
 const previewStatus=roomWindowError?'error':roomPreview?'ready':roomWindowPending?'loading':'waiting';
 const renderStatus=stats.status||'waiting',error=roomClockError||roomWindowError||stats.error||'';
 const label=error?'Verbindung: '+error:state.curtains_closed?'Vorhang geschlossen':stats.frames?'Live-Ausblick':'Live-Ausblick wird geladen';
 const node=$('hotel-world-status'),message='Free World · '+time+' · '+label;
 node.hidden=false;if(node.textContent!==message)node.textContent=message;
 // Local diagnostics only: no account identifiers, credentials or room data.
 const data={clockStatus,clockAgeMs:clockAge===null?'':Math.round(clockAge),worldPhase:phase??'',roomDaylight:renderer.worldDaylight??'',
  windowPreviewStatus:previewStatus,windowStatus:renderStatus,windowError:error,
  windowRevision:roomPreview?.revision??-1,windowBuildings:roomPreview?freeView.village.buildings.size:0,
  windowFrames:stats.frames??0,windowPhase:stats.phase??'',windowEye:JSON.stringify(stats.eye||[]),
  windowViewEye:JSON.stringify(stats.viewEye||[]),windowViewDirection:JSON.stringify(stats.viewDirection||[]),
  windowApertureCenter:JSON.stringify(stats.apertureCenter||[]),
  windowInFrustum:stats.inFrustum??'',windowRoomSide:stats.roomSide??'',
  windowDrawCalls:stats.calls??0,windowTriangles:stats.triangles??0,windowSampleColors:stats.colors??0,
  windowSampleOpaque:stats.opaque??0,windowBackground:renderer.scene.background?.isColor?'neutral-sky':'unexpected'};
 for(const [key,value] of Object.entries(data)){const text=String(value);if(canvas.dataset[key]!==text)canvas.dataset[key]=text;}
}
function applyRoomPreview(result){
 const now=performance.now();
 if(!Number.isInteger(result?.revision)||result.revision<0||!Number.isFinite(result.trafficTime)||
    !Array.isArray(result.vehicles)||!Array.isArray(result.npcs)||(!roomPreview&&(!result.terrain||!Array.isArray(result.scenery))))
  throw Error('Ungültige Weltvorschau');
 freeView??=new FreeWorldView();
 if(!roomPreview){
  freeView.clear();
  void freeView.village.loadModels();
  freeView.setPerformance(new WorldPerformance(0).profile);
  roomPreview={revision:-1,blocks:[],scenery:[],roads:[],station:null,hospital:null};
  renderer.setWindowWorld(freeView,(time,camera,dt)=>{
   const phase=freeView.updateSky(time,camera,false);
   freeView.coast?.step(dt,time,null);
   freeView.traffic.step(dt,camera,null,true,freeView.trafficNight,time,false);
   freeView.step(dt,camera,null,false,renderer.weaponModels);
   return phase;
  });
 }
 const s=roomPreview;
 if(Array.isArray(result.blocks)){s.blocks=result.blocks;freeView.setBlocks(s.blocks,result.revision,loadFreeTexture,loadFreeModel);}
 if(Array.isArray(result.scenery)){s.scenery=result.scenery;s.roads=result.villageRoads||[];freeView.village.set(s.scenery,s.roads);}
 if(Array.isArray(result.townGrowth))s.townGrowth=result.townGrowth;
 if(Array.isArray(result.annexes))s.annexes=result.annexes;
 if(Array.isArray(result.residentialParking))s.residentialParking=result.residentialParking;
 if(result.townGrowth||result.annexes||result.residentialParking||s.townGrowth&&result.villageRoads){
  s.townRoads=freeView.syncTownGrowth(s.townGrowth||[],s.roads,s.residentialParking,s.annexes);
 }
 if(result.constructionWork||result.scenery)freeView.syncConstructionWork(result.constructionWork);
 if(Object.hasOwn(result,'serviceStation'))s.station=result.serviceStation;
 if(Object.hasOwn(result,'hospital'))s.hospital=result.hospital;
 if(result.terrain){s.police=result.terrain.policeStation;s.fireStation=result.terrain.fireStation;}
 if(Array.isArray(result.blocks)||Array.isArray(result.scenery)||result.residentialParking){
  const rows=s.blocks.concat(s.scenery,s.station?[s.station]:[],s.hospital?[s.hospital]:[],s.police?[s.police]:[],s.fireStation?[s.fireStation]:[],s.station?.taxiParking?[s.station.taxiParking]:[]);
  freeView.setVegetationObstacles(rows.concat(s.townGrowth||[],s.annexes||[]),s.townRoads||s.roads);freeView.setWeatherObstacles([]);
 }
 if(result.terrain)freeView.setTerrain(result.terrain,result.terrainVisual);
 freeView.policeStation?.syncLocks(result.cellLocks);
 freeView.coast?.sync(result.aircraft,performance.now());
 if(Array.isArray(result.terrainEdits))freeView.updateEarth(result.terrainEdits,result.groundBlasts);
 freeView.roadWorks?.sync(result.maintenance,freeView.blastSerial);
 freeView.blastFires?.sync(result.blastFires,freeView.blastSerial);
 if(result.blastFires)s.incidents=result.blastFires;
 if(freeView.houseFires?.sync(result.houseFires,result.trafficTime,freeView.village.buildings,freeView.village.constructionRow))s.houseFires=result.houseFires;
 freeView.syncBuildingRuins?.(result.buildingRuins,result.trafficTime,result.buildingScars,result.houseFires,result.maintenance?.rebuild);
 if(Array.isArray(result.houseActions)){
  s.houseActions=result.houseActions;
  freeView.village?.interior?.syncFurniture?.(s.houseActions);
 }
 if(!freeView.terrain)throw Error('Ungültiges Weltgelände');
 freeView.traffic.sync(result.vehicles||[],[],result.trafficTime,now);
 freeView.traffic.signals.sync(result.trafficSignals||[]);
 freeView.village.roads.setStreetObjects(result.streetObjects||[]);
 s.streetDamage=result.streetFurniture??s.streetDamage??{};
 s.worldFractures=result.worldFractures??s.worldFractures??{};
 if(result.settledDebris)freeView.restingDebris?.sync(result.settledDebris);
 freeView.setWorldDamage(s.streetDamage,s.worldFractures);
 freeView.traffic.service.sync(s.station,result.towTruck,result.trafficTime,now);
 freeView.traffic.syncParking(s.station?.taxiParking||null);
 freeView.traffic.medical?.sync(s.hospital,result.ambulance,result.trafficTime,now);
 freeView.sync([...(result.peers||[]).filter(p=>!p.vehicle),...(result.npcs||[]),...(result.corpses||[])]);
 syncRoomClock();s.revision=result.revision;
}
async function pollRoomWindow(){
 if(document.hidden||!inSharedRoom()||!roomWorld||roomWindowPending||renderer?.worldWarmupPending||!wantsWindow())return;
 const now=performance.now();
 if(now-roomWindowAt<2000)return;
 const epoch=roomViewEpoch,profile=accountProfile,controller=new AbortController();
 roomWindowPending=controller;roomWindowAt=now;
 try{
  const data=await fetchHotelPreview({revision:roomPreview?.revision??-1,headers:freeTextureHeaders(),signal:controller.signal});
  await renderer.waitForWorldPreparation(controller.signal);
  if(!currentRoomRequest(epoch,profile))return;
  applyRoomPreview(data);roomWindowError='';
 }catch(e){
  if(currentRoomRequest(epoch,profile)){
   roomWindowError=String(e.message||e).slice(0,120);
   if(roomPreview)roomPreview.revision=-1;
   console.warn('Hotel Free World snapshot:',roomWindowError);
  }
 }finally{if(roomWindowPending===controller)roomWindowPending=null;}
}
async function pollRoomWorld(){
 if(!inSharedRoom()||roomWorldPending)return;
 const now=performance.now();
 if(!roomWorldDirty&&now-roomWorldAt<1000)return;
 const profile=accountProfile,epoch=roomViewEpoch,sleeping=!!posture?.sleeping,wasNight=roomWorld?.night;
 // The clock is independent of geometry downloads. Keep one outstanding
 // request, allow for a busy software WebGL compositor, and retry on the
 // next polling interval. The last confirmed phase remains interpolated.
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
 roomWorldPending=controller;roomWorldDirty=false;roomWorldAt=now;
 try{
  const response=await fetch('/api/hotel/world',{method:'POST',credentials:'same-origin',cache:'no-store',signal:controller.signal,
   priority:'high',headers:{...freeTextureHeaders(),'Content-Type':'application/json'},body:JSON.stringify({sleeping,preview:false,position:[player.x,player.y,player.z]})});
  if(!response.ok)throw Error('HTTP '+response.status);
  const data=await response.json();
  if(!currentRoomRequest(epoch,profile))return;
  if(!Number.isFinite(data.dayPhase)||data.dayPhase<0||data.dayPhase>=1||!Number.isFinite(data.weatherTime))throw Error('Ungültige Weltzeit');
  const generationChanged=roomWorld?.sleepGeneration!==data.sleepGeneration;
  roomWorld={...data,received:performance.now()};roomClockError='';
  renderer.setWorldDaylight(data.dayPhase,state.decor||{});
  syncRoomClock();
  void preloadWorldInHotel();
  if(generationChanged)renderer.windowPreparedAt=-Infinity;
  void pollRoomWindow();
  if(posture?.sleeping&&sleeping){
   if(!data.night){
    setSleeping(false,false);$('notice').textContent=wasNight||data.skipped?'Guten Morgen! Die Welt ist wieder hell.':'Es ist bereits Tag.';
   }else if(!data.sleeping){
    setSleeping(false,false);$('notice').textContent='Schlafen nicht möglich – Bett prüfen.';
   }else{
    $('sleep-status').textContent=data.sleepCount+' / '+data.online+' Spieler schlafen'+(data.sleepCount<data.online?' · Warte auf die anderen':' · Die Nacht endet …');
   }
  }
 }catch(e){
  if(currentRoomRequest(epoch,profile)){
   roomClockError=String(e.message||e).slice(0,120);console.warn('Hotel Weltzeit:',roomClockError);
   roomWorldAt=performance.now(); // bounded retry; never overlap clock requests
   if(posture?.sleeping)$('sleep-status').textContent='Keine Serverantwort – die Nacht wird nicht lokal übersprungen.';
  }
 }finally{
  clearTimeout(timer);
  if(roomWorldPending===controller){roomWorldPending=null;if(roomWorldDirty)void pollRoomWorld();}
 }
}

function leavePosture(){
 if(!posture)return true;
 const previous=posture,base=previous.returnPose,oldY=player.y;
 const candidates=[[base.x,base.z]];
 for(const radius of [1.1,1.6,2.1,2.7,3.4])for(let i=0;i<16;i++){const a=i*Math.PI/8;candidates.push([player.x+radius*Math.cos(a),player.z+radius*Math.sin(a)]);}
 const spawn=HOTEL_LAYOUT.spawn.p;candidates.push([spawn[0],spawn[2]]);
 player.y=0;
 const place=candidates.find(([x,z])=>groundAt(x,z)>=-.05&&!coll(x,z,1.6));
 if(!place){player.y=oldY;setSleeping(false);$('notice').textContent='Kein freier Platz zum Aufstehen';return false;}
 if(previous.sleeping)setSleeping(false);posture=null;$('sleep-overlay').hidden=true;first=base.first;clearControls();
 Object.assign(player,{x:place[0],z:place[1],y:groundAt(...place),vy:0,yaw:base.yaw,pitch:base.pitch,stance:'walk',eyeHeight:1.65});
 $('notice').textContent='Aufgestanden';return true;
}
function secondaryInteraction(){
 if(freeState){if(freeHeld)void freeEdit('place');return;}
 if(canPlay()&&!lobbyState&&!lobbyTransition&&!busy&&held&&spec[held]?.imported){void dropImported();return;}
 if(!canPlay()||lobbyState||lobbyTransition||busy||held)return;
 if(posture){if(posture.kind==='lie')setSleeping(!posture.sleeping);return;}
 const hit=interactionTarget(),primary=primaryInteraction(hit);
 if(primary?.secondary&&movable(primary.id))pickUp(primary.id);
}
function pickUp(id){
 if(!movable(id)||held||posture)return;
 chooseWeapon('none');held=id;heldAngle=yawAngle(bodies[held].q);
 $('notice').textContent=spec[id].imported?'Gegenstand aufgenommen · +/-: Größe · Q/F: drehen · E: abstellen':'Gegenstand aufgenommen · Q/F: drehen · E: abstellen';
}
function updateInteractionHint(vr=false){
  if(freeState){updateFreeHint(vr);return;}$('held-mount').hidden=false;
  document.body.classList.remove('free-notice');$('touchFire').textContent='Feuer';$('touchSecondary').disabled=false;$('touchArsenal').textContent='Inventar';
  const playing=canPlay()&&!vr,panel=$('interaction-prompt'),actionButton=$('touchInteract'),repairButton=$('touchRepair');
  if(repairButton.textContent!=='Reparatur')repairButton.textContent='Reparatur';
  $('touchRotateLeft').hidden=$('touchRotateRight').hidden=!held;
  const resize=playing&&!lobbyState&&!lobbyTransition&&!!held&&!!spec[held]?.imported&&state.objects[held]>0;
  $('held-model-size').hidden=!resize;
  if(resize){const extent=spec[held].extent??spec[held].row.extent;
    const mount=mountCandidate(held);
    $('held-mount').disabled=busy||roomModelBusy||!mount;
    $('held-mount').title=mount?'An dieser Wand befestigen (B)':'Auf eine freie Wandfläche in Reichweite schauen';
    $('held-model-extent').textContent=extent.toFixed(2).replace('.',',')+' m';
    $('held-size-minus').disabled=busy||roomModelBusy||extent<=.1;
    $('held-size-plus').disabled=busy||roomModelBusy||extent>=2.4;
  }
  let name='',lines=[],short='Aktion',secondary='',canAct=false,canRepair=false;
  if(playing&&lobbyState){
    const door=lobbyInteraction();if(door?.free){name='Free World';short='Betreten';canAct=true;lines.push(mobile?short:'E · Free World betreten');}else if(door?.tactical){name='Tactical Ops';short='Team wählen';canAct=true;lines.push(mobile?short:'E · Team wählen');}else if(door){name='Zimmer '+door.number;if(door.slot===lobbyState.slot){short='Zimmer betreten';canAct=true;lines.push(mobile?short:'E · '+short);}else lines.push('Privates Gästezimmer · kein Zutritt');}
  }else if(playing&&posture){
    name=posture.kind==='sit'?'Sofa · sitzend':posture.sleeping?'Bett · schlafend':'Bett · liegend';
    short=posture.sleeping?'Aufwachen':'Aufstehen';canAct=true;
    lines.push(mobile?short:'E · '+short);
    if(posture.kind==='lie'&&!posture.sleeping){secondary='Schlafen';lines.push(mobile?'Schlafen':'F · Schlafen');}
  }else if(playing&&held){
    const clear=!!placementPoint(held);
    name=objectName(held);canAct=clear;short='Abstellen';
    lines.push(clear?(mobile?'Abstellen: Stellplatz frei':'E · Abstellen'):'Stellplatz blockiert');
    lines.push(mobile?'Drehtasten · 90°':'Q / F · Drehen');
    if(spec[held]?.imported){secondary='Fallenlassen';lines.push(mobile?secondary:'G · Fallenlassen');if(!mobile)lines.push('+ / − · Größe','B · Wandbefestigung');}
  }else if(playing){
    const hit=interactionTarget(),primary=primaryInteraction(hit),fix=repairTarget(null,hit),id=hit.dist<=3?hit.id:null;
    const door=doorInView(hit);
    if(primary){name=objectName(primary.id);lines.push(mobile?primary.label:'E · '+primary.label);short=primary.short;canAct=true;if(primary.secondary){secondary=primary.secondary;lines.push(mobile?secondary:'G · '+secondary);}}
    else if(door){name='Zimmertür';if(lobbyEnabled){short='Flur betreten';canAct=true;lines.push(mobile?short:'E · '+short);}else lines.push('Gemeinsamer Flur nicht verfügbar');}
    else if(id&&CURTAIN_TARGETS.has(id)&&!curtainsUsable()){name=objectName(id);lines.push('Vorhänge oder Stange zuerst reparieren');}
    if(fix&&damaged(fix.id)){
      if(!name)name=objectName(fix.id);
      lines.push((mobile?'':'R · ')+(objectName(fix.id)===name?'Reparieren':objectName(fix.id)+' reparieren'));canRepair=true;
    }
    if(!name&&id&&!WALLS[id]){name=objectName(id);lines.push('Keine Aktion verfügbar');}
  }
  panel.hidden=!name;
  if(name){if($('interaction-name').textContent!==name)$('interaction-name').textContent=name;const msg=lines.join('  |  ');if($('interaction-actions').textContent!==msg)$('interaction-actions').textContent=msg;}
  $('cross').classList.toggle('actionable',playing&&(canAct||canRepair));
  if(actionButton.textContent!==short)actionButton.textContent=short;
  actionButton.disabled=!canAct||busy||lobbyTransition;repairButton.disabled=!canRepair||busy;
  const extra=$('touchSecondary');extra.hidden=!secondary;extra.disabled=busy;extra.textContent=secondary||'Weitere Aktion';
  $('touchZoom').hidden=equipped!=='rifle'||!!posture||!!held;$('touchZoom').disabled=!!reloadId;
  $('touchArsenal').disabled=!!lobbyState||lobbyTransition;
  $('touchFire').disabled=!!posture||!!lobbyState||lobbyTransition;$('touchJump').disabled=!!posture||player.stance==='crouch';
  $('touchSprint').disabled=!!posture||!!held||scopeZoom||lobbyTransition;$('touchCrouch').disabled=!!posture||lobbyTransition;
  $('touchSprint').setAttribute('aria-pressed',String(player.stance==='sprint'||touchSprint));$('touchCrouch').setAttribute('aria-pressed',String(player.stance==='crouch'||touchCrouch));
  $('touchReload').disabled=!!posture||!!lobbyState||!equipped;
  const movement=player.stance==='crouch'?' · Geduckt':player.stance==='sprint'?' · Sprint':'';
  $('hint').textContent=started?((lobbyState?'Gemeinsamer Hotelflur · E: eigenes Zimmer':mobile?'Handy · Inventar':'P: Smartphone · I: Inventar')+(mobile?'':' · Shift: Sprint · Strg/C: Ducken')+movement):'Spiel starten';
}
// Upright wall attachment is separate from ordinary floor placement.
function wallMountPose(w,anchor,size){
 if(!w||w.kind==='floor'||w.kind==='ceiling'||(w.verticalAxis??1)!==1)return null;
 const u=w.axis,b=2-u,inward=w.p[b]>0?-1:1,face=w.p[b]+inward*w.s[b]/2;
 if(Math.abs(anchor[b]-face)>=.035||Math.abs(anchor[u]-w.p[u])+size[0]/2+.02>w.s[u]/2||
    Math.abs(anchor[1]-w.p[1])+size[1]/2+.02>w.s[1]/2)return null;
 const at=[...anchor];at[b]=face;const center=[...at];center[b]+=inward*(size[2]/2+.012);
 const rotation=b===0?(inward>0?90:270):(inward>0?0:180);
 return {anchor:at,center,rotation,size:turnedSize(size,rotation)};
}
function mountCandidate(id,ray=null){
 const o=spec[id];if(!o?.imported||!state.objects[id])return null;
 const {origin,direction}=interactionRay(ray),hit=interactionTarget(ray),w=WALLS[hit.id];
 if(!w||hit.dist>3||!Number.isFinite(hit.dist))return null;
 const anchor=origin.map((v,i)=>v+direction[i]*hit.dist),mount=wallMountPose(w,anchor,o.s);
 if(!mount)return null;
 const cell=nearestCell(w,mount.anchor[w.axis]-w.p[w.axis],mount.anchor[1]-w.p[1]);
 if((state.walls?.[hit.id]||[]).some(c=>c[0]===cell[0]&&c[1]===cell[1]&&c[2]>=REMOVED))return null;
 const overlap=(p,s)=>mount.center.every((v,i)=>Math.abs(v-p[i])<(mount.size[i]+s[i])/2-.018);
 if(overlap([player.x,player.y+.8,player.z],[.56,1.6,.56])||collisionRoom().some(b=>overlap(b.p,b.s)))return null;
 if(Object.entries(bodies).some(([k,b])=>k!==id&&state.objects[k]>0&&overlap(b.p,boundsSize(spec[k].s,b.q))))return null;
 return {...mount,wall:hit.id};
}
async function mountHeld(){if(freeState){if(freeHeld?.kind==='model')await freeEdit('place',null,'wall');return;}
 if(!canPlay()||busy||roomModelBusy||lobbyState||lobbyTransition||!held||!spec[held]?.imported)return;
 const id=held,m=mountCandidate(id);
 if(!m){$('notice').textContent='Auf eine freie, passende Wandfläche in Reichweite schauen';return;}
 await action('mount_import',id,null,{wall:m.wall,anchor:m.anchor});
}
function horizontalHold(id){
  const s=turnedSize(spec[id].s,heldAngle),d=dir(),dist=1.0+Math.hypot(s[0],s[2])*.52,flat=Math.hypot(d[0],d[2]);
  const dx=flat>.01?d[0]/flat:-Math.sin(player.yaw),dz=flat>.01?d[2]/flat:-Math.cos(player.yaw);
  const clamp=(v,h)=>{const limit=spec[id].imported?4.72-Math.max(h/2,(spec[id].extent??spec[id].row.extent)*Math.SQRT2/2+.04):4.84-h/2;return Math.max(-limit,Math.min(limit,v));};
  return [clamp(player.x+dx*dist,s[0]),clamp(player.z+dz*dist,s[2])];
}
function placementPoint(id){
  const s=turnedSize(spec[id].s,heldAngle),[x,z]=horizontalHold(id);
  const grounds=[[-1,-1],[-1,1],[1,-1],[1,1],[0,0]].map(([u,v])=>groundAt(x+u*s[0]*.45,z+v*s[2]*.45));if(grounds.some(v=>v!==grounds[0]))return null;
  const p=[x,grounds[0]+s[1]/2,z],overlap=(q,t)=>p.every((v,i)=>Math.abs(v-q[i])<(s[i]+t[i])/2-.018);
  if(spec[id].imported&&!importedPlacementAllowed(spec[id],p))return null;
  if(id!=='surface_rug'&&overlap([player.x,player.y+.8,player.z],[.56,1.6,.56]))return null;
  if(collisionRoom().some(b=>!['surface_0','surface_1'].includes(b.surfaceId)&&overlap(b.p,b.s)))return null;
  if(id!=='surface_rug'&&Object.entries(bodies).some(([k,b])=>k!==id&&k!=='surface_rug'&&state.objects[k]>0&&overlap(b.p,boundsSize(spec[k].s,b.q))))return null;
  return p.map(v=>Math.round(v*10000)/10000);
}
async function interact(ray=null){if(tacticalArena)return;if(freeState?.swimming||freeState?.parachute||!canPlay()||busy||lobbyTransition)return;if(freeState){if(freeState.vehicle)await freeVehicleAction('vehicle_exit');else if(freeState.seat)await freeEdit('stand');else if(freeHeld)await freeEdit('place');else if(freeExitAt(playerEye(),dir(),freeState.streetDamage))await leaveFreeWorld();else if(freeVehicleTarget(freeState))await freeVehicleAction(rideTarget(freeVehicleTarget(freeState))?'vehicle_ride':'vehicle_enter');else if(freeSecretDoorAt(playerEye(),dir(),freeObstacles(freeState)))$('notice').textContent='Die Tür ist verschlossen.';else if(freeLightTarget(freeState))await freeEdit('light');else if(freeDoorTarget(freeState))await freeEdit('door');else if(freeWindowTarget(freeState))await freeEdit('window');else{const item=freeFurnitureTarget(freeState);if(item)await freeEdit(freeChairTarget(freeState,item)?'sit':'furniture');else freeGrab();}return;}if(lobbyState){const door=lobbyInteraction(ray);if(door?.free){await enterFreeWorld();return;}if(door?.tactical){openTacticalSelection();return;}if(door?.slot===lobbyState.slot)returnToRoom();else if(door)$('notice').textContent='Dieses Gästezimmer ist privat.';return;}if(posture){if(posture.sleeping)setSleeping(false);else leavePosture();return;}if(held){const id=held,p=placementPoint(id);if(!p){$('notice').textContent='Kein freier Stellplatz – weiter bewegen';return;}const angle=heldAngle;if(await action('place_object',id,null,{position:p,rotation:angle})){held=null;bodies[id]={p:[...p],v:[0,0,0],q:yawQuat(angle)};}return;}
  const hit=interactionTarget(ray),primary=primaryInteraction(hit,ray);
  if(primary?.op==='hotel_tv'){void openHotelTv();return;}
  if(primary?.op==='toggle_light'){audio.play('click');await action(primary.op,primary.id);return;}
  if(primary?.op==='toggle_curtains'||primary?.op==='toggle_window'){await action(primary.op,primary.id);return;}
  if(primary?.op==='sit'||primary?.op==='lie'){enterPosture(primary.id,primary.op);return;}
  if(primary?.op==='pick_up'){pickUp(primary.id);return;}
  if(doorInView(hit,ray)){if(lobbyEnabled)await enterLobby();else $('notice').textContent='Gemeinsamer Hotelflur nicht verfügbar.';}
}
function freeWalkingGround(x,y,z){const ground=freeGround(freeObstacles(freeState),x,y,z),water=terrainWater(freeState.terrain,x,z);return water>0?Math.max(ground,water-FREE_LAYOUT.swim.draft):ground;}
// The walk trail always uses the physical foot anchor, never the head bob.
// Measure immersion at the avatar so decks, shallow banks and jumps stay dry.
function swimDepth(s){
 if(!s||s.vehicle||s.seat||s.parachute)return 0;
 const water=terrainWater(s.terrain,player.x,player.z);
 return water>0?Math.max(0,water-player.y):0;
}
function updateSwimming(s,depth){
 const swimming=depth>=FREE_LAYOUT.swim.threshold-.0001;
 if(swimming){
  player.jumpTime=0;
  touchCrouch=false;
  if(equipped||freeHeld||reloadId)chooseWeapon('none');
 }
 if(swimming===!!s.swimming)return;
 s.swimming=swimming;
 if(swimming){releaseTrigger();setScopeZoom(false);}
 updateFreeUI();
}
function groundAt(x,z){if(freeState)return freeWalkingGround(x,player.y,z);if(lobbyState)return 0;if(z<-5&&state.unlocked&&!lobbyEnabled)return 0;return floorSupported(WALLS.surface_0,state.walls?.surface_0||[],x,z)?0:-1.35;}
function coll(x,z,height=player.stance==='crouch'?1.12:1.6){if(freeState)return freeWalkBlocked(freeState,x,player.y,z,height);if(lobbyState)return !lobbyWalkable(x,z);if(Math.abs(x)>4.65||z>4.65||z<(!lobbyEnabled&&state.unlocked?-14.5:-4.65))return true;if(z<-4.65&&Math.abs(x)>.72&&z>-5.4)return true;return collisionRoom().some(b=>b.p[1]-b.s[1]/2<player.y+height&&b.p[1]+b.s[1]/2>Math.max(.1,player.y+.1)&&[.25,height*.53,height-.15].some(h=>solidContains(b,[x,player.y+h,z],.25)))||Object.entries(bodies).some(([id,b])=>id!==held&&id!=='surface_rug'&&state.objects[id]>0&&(!spec[id].imported||spec[id].row.solid)&&(()=>{const s=boundsSize(spec[id].s,b.q);return b.p[1]-s[1]/2<player.y+height&&b.p[1]+s[1]/2>player.y+.1&&Math.abs(x-b.p[0])<s[0]/2+.28&&Math.abs(z-b.p[2])<s[2]/2+.28;})());}
let enteringGame=false,pendingAvatar=null;
function isPersonalSessionError(e){
 return e?.status===401&&(e.code==='session_required'||/^Persoenliche Sitzung fehlt/i.test(e.message||''));
}
function sameAccount(a,b){
 return !!a&&!!b&&Number.isInteger(a.slot)&&a.slot===b.slot&&a.nickname===b.nickname;
}
async function accountRequest(data,timeoutMs=15000){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
 try{return await api('/api/account',data,controller.signal);}
 catch(e){if(controller.signal.aborted)throw Error('Kontoserver antwortet nicht innerhalb von '+Math.round(timeoutMs/1000)+' s. Bitte erneut versuchen.');throw e;}
 finally{clearTimeout(timer);}
}
async function verifyAccountSession(expected){
 const actual=await accountRequest({action:'profile'});
 if(!sameAccount(expected,actual)){
  const e=Error('Das aktive Konto wurde gewechselt. Bitte melde dich erneut an.');e.status=401;e.code='session_required';throw e;
 }
 return actual;
}
function resumePendingAvatar(profile){
 const draft=pendingAvatar;pendingAvatar=null;
 return sameAccount(draft?.profile,profile)?{...draft.avatar}:null;
}
function recoverAccountSession(e){
 if(!accountsEnabled||!isPersonalSessionError(e))return false;
 // If already playing, a fresh document is required to discard private
 // room state, outstanding world requests and the active physics scene.
 if(started){active=false;started=false;clearControls();location.reload();return true;}
 if(studioOpen&&accountProfile&&characterDraft){
  pendingAvatar={profile:{nickname:accountProfile.nickname,slot:accountProfile.slot},avatar:{...characterDraft}};
 }
 studioOpen=false;editingFromGame=false;characterDraft=null;accountProfile=null;active=false;
 renderer?.studio?.clear();renderer?.roomModels?.clear();
 clearControls();document.exitPointerLock?.();
 $('account-phone').hidden=true;document.body.classList.remove('character-editing');
 showPhonePage('welcome');
 setAuthMode('login');
 $('account-password').value='';
 $('loginerror').textContent='Deine persönliche Sitzung ist nicht mehr gültig. Melde dich erneut mit deinem bestehenden Konto an. '+(pendingAvatar?'Deine aktuelle Charakterauswahl bleibt für dieses Konto erhalten.':'Dein Zimmer und Charakter bleiben gespeichert.');
 updateWorldStatus();window.dispatchEvent(new Event('sl-account-change'));return true;
}
function authButtons(){
 const ready=loginReady&&!accountBusy;
 $('account-submit').disabled=!ready;$('account-continue').disabled=!ready;
 $('auth-login').disabled=accountBusy;$('auth-register').disabled=accountBusy;
}
function setAuthMode(mode){
 authMode=mode==='register'?'register':'login';const register=authMode==='register';
 $('account-form').hidden=false;$('account-resume').hidden=true;$('auth-login').setAttribute('aria-pressed',String(!register));$('auth-register').setAttribute('aria-pressed',String(register));
 $('nickname-field').hidden=!register;$('account-nickname').disabled=!register;$('account-nickname').required=register;
 $('account-password').autocomplete=register?'new-password':'current-password';$('account-password').minLength=register?10:1;
 $('account-submit').textContent=register?'Konto erstellen':'Anmelden';
 $('account-note').textContent=register?'Mindestens 10 Zeichen. Dein bisheriger privater Raum wird bei gültiger alter Sitzung einmalig übernommen.':'Melde dich an, um dein Zimmer und deinen Charakter zu laden.';
 $('loginerror').textContent='';
}
function applyAccount(profile){
 if(!profile||typeof profile.nickname!=='string'||!lobbyDoor(profile.slot))throw Error('Ungültiges Spielerprofil');
 accountProfile={nickname:profile.nickname,slot:profile.slot,avatar:normalizeCharacter(profile.avatar)};
 if(graphicsReady)renderer.setCharacter(accountProfile);$('account-phone').hidden=false;$('account-phone-name').textContent=accountProfile.nickname+' · Zimmer '+lobbyDoor(accountProfile.slot).number;updateWorldStatus();window.dispatchEvent(new Event('sl-account-change'));
}
function openStudio(fromGame=false){
 if(!accountProfile||!graphicsReady||lobbyState||freeState||lobbyTransition)return;
 if(fromGame&&posture&&!leavePosture())return;
 editingFromGame=fromGame;studioOpen=true;characterDraft={...accountProfile.avatar};clearControls();active=false;document.exitPointerLock?.();
 // A user-selected avatar takes precedence over speculative world downloads.
 worldBackgroundRequest?.abort();void worldPreloader.stopBackground();
 document.body.classList.add('character-editing');showPhonePage('character');
 $('character-player').textContent=accountProfile.nickname+' · Zimmer '+lobbyDoor(accountProfile.slot).number;
 $('character-save').textContent=fromGame?'Charakter speichern':'Speichern und spielen';$('character-error').textContent='';
 renderCharacterFields();renderer.studio.set(characterDraft);
}
function updateAvatarModelStatus(){
 const studio=renderer?.studio,u=studio?.root?.userData,status=u?.realisticStatus;
 const node=$('character-model-status'),retry=$('character-model-retry');
 const previous=studio?.previous?' Die letzte fertige Vorschau bleibt sichtbar.':'';
 const transfer=u?.realisticProgress;
 const mb=n=>(n/(1024*1024)).toLocaleString('de-DE',{minimumFractionDigits:1,maximumFractionDigits:1});
 let loading='3D-Charakter wird geladen …';
 if(transfer?.total>0){
  loading=transfer.loaded>=transfer.total?'3D-Modell wird vorbereitet …':
   '3D-Modell wird geladen: '+mb(transfer.loaded)+' / '+mb(transfer.total)+' MiB ('+Math.floor(100*transfer.loaded/transfer.total)+' %)';
  if(transfer.attempt>1)loading+=' · Erneuter Download';
 }
 const message=status==='ready'?(u.realistic?.look.model.customPlayer?'Low Poly':'Rocketbox')+' · '+(u.realistic?.look.model.label||'')+' · 3D-Modell bereit':status==='loading'?loading+previous:status==='fallback'?'Modell konnte nicht geladen werden. '+(u.realisticError||'')+previous:'';
 if(node&&node.textContent!==message)node.textContent=message;
 if(retry)retry.hidden=status!=='fallback';
}
// Rocketbox identities carry their own face, skin, hair and shoe meshes.
const studioFields=['model','height','top','topColor','trousersColor'];
function renderCharacterFields(){
 const area=$('character-fields');area.replaceChildren();
 const fixedOutfit=characterDraft.model>=CHARACTER_OPTIONS.model.playerOnlyFrom;
 for(const key of studioFields){
  if(fixedOutfit&&key!=='model'&&key!=='height')continue;
  const entry=CHARACTER_OPTIONS[key];
  const label=document.createElement('label');label.textContent=entry.label;
  if(key==='model')label.className='character-model-field';
  if(key==='trousersColor'&&![0,2].includes(characterDraft.top))label.hidden=true;
  const select=document.createElement('select');select.dataset.character=key;
  for(const [index,name] of entry.values.entries()){const o=document.createElement('option');o.value=String(index);o.textContent=name;select.append(o);}
  select.value=String(characterDraft[key]);select.onchange=()=>{
   characterDraft[key]=Number(select.value);
   if(key==='top'||key==='model')renderCharacterFields();
   renderer.studio.set(characterDraft);
  };label.append(select);area.append(label);
 }
 $('character-outfit-note').textContent=fixedOutfit?'Dieses Modell behält sein originales Outfit und seine Farben.':[0,2].includes(characterDraft.top)?'Oberteil und Hose lassen sich getrennt färben.':'Original-Outfit und Anzug sind zusammenhängende Kleidungsmodelle; die Farbe wirkt auf das gesamte Outfit.';
}
function closeStudio(){
 studioOpen=false;renderer?.studio?.clear();$('character-editor').hidden=true;document.body.classList.remove('character-editing');clearControls();
 if(editingFromGame){active=false;showPhonePage('settings');}else{showPhonePage('welcome');showAccountResume();}
}
function showAccountResume(){
 if(!accountProfile)return;
 $('account-form').hidden=true;$('account-resume').hidden=false;$('account-resume-name').textContent='Angemeldet als '+accountProfile.nickname;
}
async function authenticate(){
 if(!loginReady||accountBusy||!accountsEnabled||!$('account-form').reportValidity())return;
 accountBusy=true;authButtons();$('loginerror').textContent='';
 if(protectedGame)token=$('token').value;
 const data={action:authMode,email:$('account-email').value.trim(),password:$('account-password').value};
 if(authMode==='register')data.nickname=$('account-nickname').value;
 try{
  const profile=await accountRequest(data);
  // A successful password check is not enough: confirm that the browser
  // actually sends the issued HttpOnly cookie back to this origin.
  let verified;
  try{verified=await verifyAccountSession(profile);}
  catch(e){
   if(isPersonalSessionError(e)){
    accountProfile=null;setAuthMode('login');
    throw Error('Anmeldung bestätigt, aber die Sitzung konnte nicht übernommen werden. Bitte Cookies für diese Spieladresse zulassen, dieselbe HTTP-/HTTPS-Adresse verwenden und erneut anmelden.');
   }
   throw e;
  }
  applyAccount(verified);$('account-password').value='';showAccountResume();
  if(protectedGame)sessionStorage.setItem('second_live_token',token);
  if(!await ensureGraphics())return;
  const draft=resumePendingAvatar(accountProfile);openStudio();
  if(draft&&studioOpen){characterDraft=normalizeCharacter(draft);renderCharacterFields();renderer.studio.set(characterDraft);}
 }catch(e){$('loginerror').textContent=e.message;}
 finally{data.password='';$('account-password').value='';accountBusy=false;authButtons();}
}
async function enterGame(){
 if(!loginReady||enteringGame)return;enteringGame=true;void audio.unlock();if(protectedGame)token=$('token').value;
 try{
  if(accountsEnabled){if(!accountProfile)throw Error('Bitte zuerst anmelden');await verifyAccountSession(accountProfile);}
  if(!await ensureGraphics())return;
  if(personalWorld&&!accountsEnabled)await api('/api/session',{});
  await refresh();if(protectedGame)sessionStorage.setItem('second_live_token',token);
  studioOpen=false;editingFromGame=false;renderer?.studio?.clear();document.body.classList.remove('character-editing');
  started=true;document.body.classList.add('playing');showPhonePage('home');$('phone').hidden=true;active=true;
  roomWorldDirty=true;void pollRoomWorld();
  void refreshRoomModels().catch(e=>{$('room-model-message').textContent=e.message;});
  if(!mobile)canvas.requestPointerLock?.()?.catch?.(()=>{});
 }catch(e){if(!recoverAccountSession(e)){if(studioOpen)$('character-error').textContent=e.message;else $('loginerror').textContent=e.message;}}
 finally{enteringGame=false;}
}
$('auth-login').onclick=()=>setAuthMode('login');$('auth-register').onclick=()=>setAuthMode('register');
$('account-form').onsubmit=e=>{e.preventDefault();authenticate();};
$('account-continue').onclick=async()=>{
 if(accountBusy||!accountProfile)return;
 accountBusy=true;authButtons();
 try{await verifyAccountSession(accountProfile);if(await ensureGraphics())openStudio();}
 catch(e){if(!recoverAccountSession(e))$('loginerror').textContent=e.message;}
 finally{accountBusy=false;authButtons();}
};
$('account-switch').onclick=async()=>{
 if(accountBusy)return;accountBusy=true;authButtons();
 try{
  try{await api('/api/account',{action:'logout'});}catch(e){if(!isPersonalSessionError(e))throw e;}
  pendingAvatar=null;accountProfile=null;$('account-phone').hidden=true;window.dispatchEvent(new Event('sl-account-change'));setAuthMode('login');
 }catch(e){$('loginerror').textContent=e.message;}finally{accountBusy=false;authButtons();}
};
$('character-left').onclick=()=>renderer.studio.turn(-Math.PI/6);$('character-right').onclick=()=>renderer.studio.turn(Math.PI/6);
$('character-random').onclick=()=>{for(const k of studioFields){const v=CHARACTER_OPTIONS[k];characterDraft[k]=k==='model'?1+Math.floor(Math.random()*(v.values.length-1)):Math.floor(Math.random()*v.values.length);}renderCharacterFields();renderer.studio.set(characterDraft);};
$('character-model-retry').onclick=()=>{if(studioOpen&&characterDraft)renderer.studio.set(characterDraft);};
$('character-cancel').onclick=()=>{if(!accountBusy)closeStudio();};
$('character-save').onclick=async()=>{if(accountBusy||!studioOpen)return;void audio.unlock();accountBusy=true;$('character-save').disabled=true;$('character-error').textContent='';
 try{
  await verifyAccountSession(accountProfile);
  applyAccount(await api('/api/account',{action:'avatar',expected_slot:accountProfile.slot,avatar:characterDraft}));
  if(editingFromGame)closeStudio();else await enterGame();
 }catch(e){if(!recoverAccountSession(e))$('character-error').textContent=e.message;}
 finally{accountBusy=false;$('character-save').disabled=false;authButtons();}
};
$('edit-character').onclick=()=>{if(lobbyState||freeState){$('notice').textContent='Bitte zuerst in dein Zimmer zurückkehren.';return;}openStudio(true);};
$('account-logout').onclick=async()=>{if(accountBusy||!confirm('Vom Spiel abmelden? Dein Zimmer und Charakter bleiben gespeichert.'))return;accountBusy=true;try{await api('/api/account',{action:'logout'});location.reload();}catch(e){$('notice').textContent=e.message;accountBusy=false;}};
$('start').onclick=()=>enterGame();
const phonePages={welcome:'welcome',character:'character-editor',home:'phone-page-home',world:'phone-page-world',settings:'phone-page-settings',models:'phone-page-models',inventory:'arsenal',free:'phone-page-free',flashlight:'phone-page-flashlight',sms:'phone-page-sms',town:'phone-page-town'};
function allowedPhonePage(page,playing,editing){
 if(editing)return 'character';
 if(!playing)return 'welcome';
 return ['home','world','settings','models','inventory','free','flashlight','sms','town'].includes(page)?page:'home';
}
let assetCacheBusy=false,assetCacheReady=false,assetPersistence=null;
const formatAssetBytes=n=>Number.isFinite(n)?(n>=1024**3?(n/1024**3).toLocaleString('de-DE',{maximumFractionDigits:2})+' GiB':(n/1024**2).toLocaleString('de-DE',{maximumFractionDigits:1})+' MiB'):'–';
function renderAssetCacheControls(){
 $('asset-cache-size').disabled=assetCacheBusy||!assetCacheReady;
 $('asset-cache-clear').disabled=assetCacheBusy||!assetCacheReady;
 $('asset-storage-persist').disabled=assetCacheBusy||!assetCacheReady||assetPersistence===true||assetPersistence===null;
}
function renderAssetCacheStatus(status){
 assetCacheReady=!!status?.available;
 if(assetCacheReady){
  const limit=status.requestedBytes/1024**3;
  if([1,2,4].includes(limit))$('asset-cache-size').value=String(limit);
  $('asset-cache-status').textContent=formatAssetBytes(status.cachedBytes)+' von '+formatAssetBytes(status.budgetBytes)+' · '+status.cachedFiles+' Dateien'+(status.settingsSaved===false?' · Limit nur für diese Sitzung':'')+(status.budgetBytes<status.requestedBytes?' · Browserlimit aktiv':'');
 }else $('asset-cache-status').textContent='Lokaler Dateicache derzeit nicht verfügbar. Das Spiel nutzt weiterhin den normalen HTTP-Cache.';
 renderAssetCacheControls();
}
function renderAssetPersistence(state){
 assetPersistence=state;
 $('asset-storage-persistence').textContent=state===true?'Dauerhafte Speicherung aktiv':state===false?'Der Browser kann gespeicherte Dateien bei Speicherknappheit entfernen.':'Dauerhafte Speicherung wird vom Browser nicht unterstützt.';
 renderAssetCacheControls();
}
async function refreshAssetStorage(){
 if(assetCacheBusy)return;
 assetCacheBusy=true;renderAssetCacheControls();
 try{const [status,persistent]=await Promise.all([assetCacheMessage(),assetStorageState()]);renderAssetCacheStatus(status);renderAssetPersistence(persistent);}
 finally{assetCacheBusy=false;renderAssetCacheControls();}
}
async function changeAssetStorage(action,gib){
 if(assetCacheBusy)return;
 assetCacheBusy=true;renderAssetCacheControls();
 try{
  const result=await assetCacheMessage(action,gib);
  if(result)renderAssetCacheStatus(result);
  else{$('asset-cache-status').textContent='Speicheraktion konnte nicht bestätigt werden. Bitte Einstellungen erneut öffnen.';assetCacheReady=false;}
 }finally{assetCacheBusy=false;renderAssetCacheControls();}
}
$('asset-cache-size').onchange=()=>void changeAssetStorage('configure',Number($('asset-cache-size').value));
$('asset-cache-clear').onclick=()=>{if(confirm('Nur die lokalen Spieldateien löschen? Beim nächsten Bedarf werden sie erneut geladen. Spielstände und Konten bleiben erhalten.'))void changeAssetStorage('clear');};
$('asset-storage-persist').onclick=async()=>{
 if(assetCacheBusy)return;
 assetCacheBusy=true;renderAssetCacheControls();
 try{renderAssetPersistence(await requestPersistentAssetStorage());}
 finally{assetCacheBusy=false;renderAssetCacheControls();}
};
const townPhases={clear:'Rodung',road:'Straßenbau',foundation:'Fundament',frame:'Rohbau',garden:'Garten',base:'Bodenplatte',walls:'Wände',roof:'Dach'};
function refreshNeighbourhood(){
 const s=freeState,p=s?.population;
 if(!p)return;
 const lots=s.townGrowth||[],annexes=s.annexes||[],active=lots.find(l=>l.phase!=='done'),extension=annexes.find(l=>l.phase!=='done');
 $('town-residents').textContent=p.residents;
 $('town-homes').textContent=p.homes;
 $('town-children').textContent=p.children;
 $('town-news').textContent=p.lastEvent||'Die ersten Familien haben ihre Häuser bezogen.';
 const work=active||extension;
 $('town-work').textContent=work?(active?'Neubau':'Wohnanbau')+' · '+townPhases[work.phase]:'Keine aktive Baustelle';
 const finished=annexes.filter(a=>a.phase==='done').length,rides=s.cityLife?.carpools||0;
 const space=p.demand?('Wohnbedarf für '+p.demand+(p.demand===1?' Haushalt':' Haushalte')):'Wohnbedarf gedeckt';
 const riding=rides===1?'1 Fahrgemeinschaft unterwegs':rides+' Fahrgemeinschaften unterwegs';
 $('town-stats').textContent=space+' · '+finished+(finished===1?' Anbau':' Anbauten')+' · '+riding;
 $('town-heading').textContent='Haushalte ('+p.households+')';
 const list=$('town-families'),open=new Set([...list.querySelectorAll('details[open]')].map(e=>e.dataset.home));
 const positions=new Map((s.scenery||[]).filter(row=>row.kind==='house').map(row=>[row.id,row.bounds]));
 const meters=home=>{
  const bounds=positions.get(home);
  if(!bounds)return null;
  const [[x,,z],[w,,d]]=bounds;
  return Math.round(Math.hypot(x+w/2-player.x,z+d/2-player.z));
 };
 const addresses=p.families.map(f=>({...f,distance:meters(f.home)})).sort((a,b)=>(a.distance??Infinity)-(b.distance??Infinity));
 const signature=JSON.stringify(addresses);
 if(list.townSignature===signature)return;
 list.townSignature=signature;
 const fragment=document.createDocumentFragment();
 for(const family of addresses){
  const row=document.createElement('details'),head=document.createElement('summary'),distance=document.createElement('span');
  row.dataset.home=family.home;row.open=open.has(family.home);
  head.textContent=family.name;
  distance.textContent=family.distance===null?'':family.distance+' m';
  head.append(distance);row.append(head);
  const people=document.createElement('p'),rooms=document.createElement('small');
  people.textContent=family.members.map((name,i)=>{
   const child=i-family.members.length+family.children.length;
   return name+(child>=0?' ('+family.stages[child]+')':'');
  }).join(' · ');
  rooms.textContent=family.members.length+' von '+family.capacity+' Plätzen belegt'+(family.capacity>3?' · Anbau':'');
  row.append(people,rooms);fragment.append(row);
 }
 list.replaceChildren(fragment);
}
function showPhonePage(page){
 page=allowedPhonePage(page,started,studioOpen);
 $('phone-app-town').hidden=!freeState?.population;
 if(page==='town'){
  if(freeState?.population)refreshNeighbourhood();else page='home';
 }
 if(page==='inventory'){
  $('unarmed-help').textContent=mobile?'Mit freien Händen kannst du Schlag und Tritt antippen.':'Schlag mit Linksklick oder J · Tritt mit Rechtsklick oder K';
  $('equip-none').textContent=freeState?'Unbewaffnet · 0':'Ablegen / Auswahl abbrechen · 0';
  for(const id of ['none',...weaponIds]){
   const button=$('equip-'+id);
   button.hidden=!freeState&&!weaponCycle.includes(id);
   button.disabled=id!=='none'&&!!(freeState?.vehicle||freeState?.swimming||freeState?.seat||posture||held);
   if(id!=='none')refreshWeaponCard(id);
   button.setAttribute('aria-pressed',String(!freeHeld&&(equipped||'none')===id));
  }
 }
 for(const [key,id] of Object.entries(phonePages))$(id).hidden=key!==page;
 $('phone').hidden=false;$('phone').dataset.page=page;$('phone-nav-title').textContent=({welcome:'',character:'',home:'',world:'Welt',settings:'Einstellungen',models:'3D-Modelle',inventory:'Inventar',free:'Free World',flashlight:'Licht',sms:'SMS',town:'Stadtleben'})[page]||'';
 $('closephone').hidden=!started||studioOpen;$('phone-home').hidden=!started||studioOpen;
 if(page==='settings'||page==='welcome')$(page==='settings'?'settings-graphics':'login-graphics').append($('phone-graphics'));
 if(page==='settings')void refreshAssetStorage();
 $('free-inventory-items').hidden=!freeState;if(page==='free'){updateFreeUI();if(freeState)void freeRefreshModelLibrary();}
 updateFlashlightUI();if(page==='sms')void smsPoll();$('phone').querySelector('.sl-phone-content').scrollTop=0;
}
function updatePhone(){const now=new Date();$('phone-clock').textContent=now.toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit'});$('phone-date').textContent=now.toLocaleDateString('de-DE',{weekday:'long',day:'numeric',month:'long'});$('phone-worldstate').textContent=$('worldstate').textContent;$('phone-volume').value=String(Math.round(audio.volume*100));$('phone-sound').checked=audio.enabled;$('phone-volume-label').textContent=Math.round(audio.volume*100)+' %';}
$('phone-home').onclick=()=>{if(started&&!studioOpen&&$('updater').hidden)showPhonePage('home');};
$('phone-app-models').onclick=$('world-open-models').onclick=()=>{if(freeState){showPhonePage('free');return;}showPhonePage('models');updateRoomModelUI();void refreshRoomModels(true).catch(e=>{$('room-model-message').textContent=e.message;});};$('phone-app-world').onclick=()=>{showPhonePage('world');updatePhone();};$('phone-app-settings').onclick=()=>{showPhonePage('settings');updatePhone();};$('phone-app-inventory').onclick=()=>arsenal();$('phone-app-free').onclick=()=>showPhonePage('free');
function updateFlashlightUI(){
 const button=$('flashlight-toggle');button.setAttribute('aria-pressed',String(flashlightOn));button.textContent=flashlightOn?'Ausschalten':'Einschalten';
 $('flashlight-status').textContent=flashlightOn?'Taschenlampe ist eingeschaltet':'Taschenlampe ist ausgeschaltet';
 $('phone-app-flashlight').classList.toggle('torch-active',flashlightOn);
}
// The inbox is polled independently of world/lobby leases. No extra frame
// loop work, no browser notifications or external telephone service.
let smsAccount=null,smsPending=false,smsData=null,smsLatest=null,smsContactKey='',smsThreadKey='',smsToastTimer=null,smsSelected=null;
function smsIsOpen(){return !$('phone').hidden&&!$('phone-page-sms').hidden;}
function resetSms(){
 smsAccount=accountProfile?.slot??null;smsData=null;smsLatest=null;smsContactKey='';smsThreadKey='';smsSelected=null;
 $('sms-thread').replaceChildren();$('sms-contact').replaceChildren();$('sms-text').value='';$('sms-status').textContent='';
 $('sms-toast').hidden=true;$('sms-unread').hidden=true;$('phone-app-sms').hidden=!accountProfile;
 clearTimeout(smsToastTimer);
}
function renderSms(){
 if(!smsData)return;
 const badge=$('sms-unread');badge.textContent=String(Math.min(smsData.unread,999));badge.hidden=!smsData.unread;
 if(!smsIsOpen())return;
 const select=$('sms-contact'),key=JSON.stringify(smsData.contacts);
 if(key!==smsContactKey){
  smsContactKey=key;const chosen=select.value;
  select.replaceChildren();
  for(const p of smsData.contacts){const o=document.createElement('option');o.value=String(p.slot);o.textContent=p.nickname+' · Zimmer '+lobbyDoor(p.slot).number;select.append(o);}
  if(smsData.contacts.some(p=>String(p.slot)===chosen))select.value=chosen;
  if(smsSelected!==null&&smsData.contacts.some(p=>p.slot===smsSelected))select.value=String(smsSelected);
 }
 if(smsSelected!==null){select.value=String(smsSelected);smsSelected=null;}
 const slot=select.value===''?null:Number(select.value),thread=smsData.messages.filter(m=>m.from===slot||m.to===slot);
 const threadKey=JSON.stringify([slot,thread.map(m=>[m.id,m.read])]);
 if(smsThreadKey!==threadKey){
  smsThreadKey=threadKey;const box=$('sms-thread');box.replaceChildren();
  for(const m of thread){const bubble=document.createElement('div'),stamp=document.createElement('small');bubble.className='sms-message'+(m.from===smsAccount?' own':'');bubble.textContent=m.message;
   stamp.textContent=new Date(m.created*1000).toLocaleString('de-DE',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});bubble.append(stamp);box.append(bubble);}
  if(!thread.length)box.textContent=slot===null?'Keine weiteren Spieler registriert.':'Noch keine Nachrichten.';
  box.scrollTop=box.scrollHeight;
 }
 $('sms-send').disabled=slot===null||smsPending||!$('sms-text').value.trim();
}
function acceptSms(data){
 const incoming=data.messages.filter(m=>m.to===smsAccount&&!m.read),fresh=incoming.filter(m=>smsLatest===null||m.id>smsLatest);
 smsData=data;smsLatest=Math.max(smsLatest??0,data.latestIncoming||0);
 if(fresh.length){
  const m=fresh[fresh.length-1];smsSelected=smsIsOpen()?null:m.from;
  if(!smsIsOpen()||String(m.from)!==$('sms-contact').value){
   $('sms-toast').textContent='Neue SMS von '+m.fromName+'\n'+m.message.slice(0,160);
   $('sms-toast').hidden=false;clearTimeout(smsToastTimer);
   smsToastTimer=setTimeout(()=>{$('sms-toast').hidden=true;},6500);
  }
  audio.play('sms',null,0,1);
 }
 renderSms();
}
async function smsRequest(action='list',extra={}){
 if(!started||!accountsEnabled||!accountProfile||smsPending)return false;
 const profile=accountProfile;if(smsAccount!==profile.slot)resetSms();
 smsPending=true;renderSms();
 try{const data=await api('/api/sms',{action,...extra});if(accountProfile!==profile)return false;acceptSms(data);return true;}
 catch(e){if(smsIsOpen())$('sms-status').textContent=e.message;return false;}
 finally{smsPending=false;renderSms();}
}
async function smsPoll(){
 if(!await smsRequest())return;
 if(smsIsOpen()&&smsData&&$('sms-contact').value!==''){
  const slot=Number($('sms-contact').value),messages=smsData.messages.filter(m=>m.from===slot&&m.to===smsAccount&&!m.read);
  if(messages.length)await smsRequest('read',{slot,through:messages[messages.length-1].id});
 }
}
$('phone-app-town').onclick=()=>showPhonePage('town');
$('phone-app-sms').onclick=()=>showPhonePage('sms');
$('sms-contact').onchange=()=>{renderSms();void smsPoll();};
$('sms-text').oninput=renderSms;
$('sms-send').onclick=async()=>{
 const input=$('sms-text'),message=input.value.trim(),slot=Number($('sms-contact').value);
 if(!message||$('sms-contact').value===''||smsPending)return;
 if(await smsRequest('send',{slot,message})){if(input.value.trim()===message)input.value='';$('sms-status').textContent='SMS gesendet';renderSms();}
};
$('sms-toast').onclick=()=>{ $('sms-toast').hidden=true;phone('sms'); };
window.addEventListener('sl-account-change',resetSms);
setInterval(()=>{if(started&&accountProfile&&!document.hidden)void smsPoll();},2500);
$('phone-app-flashlight').onclick=()=>showPhonePage('flashlight');
$('flashlight-toggle').onclick=()=>{if(!started||studioOpen)return;flashlightOn=!flashlightOn;updateFlashlightUI();};


// Free World is a separate, authenticated shared scene and server lease.
// The private room stays untouched while the player is in the creative area.
function freeDims(size=freeSize,shape=freeShape){
 return shape==='wall-z'?[size,size,1]:shape==='wall-x'?[1,size,size]:shape==='floor'?[size,1,size]:[size,size,size];
}
function freeShapeLabel(){return {'cube':'Würfel','wall-z':'Wandplatte Z','wall-x':'Wandplatte X','floor':'Bodenplatte'}[freeShape];}
function freeOwn(b){return !!b&&b.ownerSlot===accountProfile?.slot;}
function freeObstacles(s){return s.obstacles||s.blocks.concat((s.scenery||[]).filter(b=>b.hp>0).flatMap(b=>['construction-site','park','beach','transit-stop'].includes(b.kind)?(b.colliders||[]):[b]));}
function freeWalkBlocked(s,x,y,z,height=1.6){return aircraftBlocks(s.aircraft,x,y,z,height)||freeBlocked(freeObstacles(s),x,y,z,height)||vehicleBlocked(s.vehicles,x,y,z,height)||vehicleBlocked(s.serviceVehicles,x,y,z,height);}
function rideTarget(v){return !!v&&((v.publicBus?v.busAtStop&&v.npc&&v.passengerSlot==null:v.taxiAvailable||v.driverSlot!=null&&v.passengerSlot==null&&['sedan','hatchback','suv','taxi'].includes(v.kind)));}
function freeVehicleTarget(s){
 if(!s||freeHeld||s.seat||s.vehicle)return null;
 for(const a of s.aircraft||[]){
  if((a.condition??'normal')==='normal'&&a.driverSlot==null&&a.grounded&&Math.hypot(player.x-a.position[0],player.y-a.position[1],player.z-a.position[2])<=3.75)return a;
 }
 const rows=(s.vehicles||[]).concat(s.serviceVehicles||[]).filter(v=>!v.fireDuty&&(!v.publicBus||rideTarget(v))&&v.passengerSlot==null&&(v.driverSlot==null||rideTarget(v)));
 const candidate=nearestVehicle(rows.map(v=>rideTarget(v)?{...v,driverSlot:null}:v),player);
 return rows.find(v=>v.id===candidate?.id)||null;
}
function nearbyServiceRepair(s){
 return s.serviceVehicles?.find(v=>v.driverSlot==null&&(v.hp??100)<100&&Math.abs(v.speed||0)<.5&&vehicleInReach(v,player));
}
function ridingTaxi(s=freeState){return !!(s?.vehicleRole==='passenger'&&s.vehicles.find(v=>v.id===s.vehicle&&v.kind==='taxi'&&v.npc&&v.driverSlot==null));}
function vehicleFireActive(v){return !v?.extinguished&&(v?.condition==='burning'||v?.condition==='exploded'&&(v.explosionAge??0)<12);}
function tireDamageCount(v){return (v?.wheelBurst||[]).filter(Boolean).length;}
function vehicleNeedsRepair(v){return !!v&&((v.hp??100)<100||tireDamageCount(v)>0);}
function vehicleConditionLabel(v){
 if(v?.condition==='sinking')return 'SINKT – AUSSTEIGEN';
 if(v?.condition==='submerged'||v?.condition==='flooded')return 'Wasserschaden';
 if(v?.condition==='burning')return 'BRENNT – AUSSTEIGEN';
 if(v?.condition==='exploded')return vehicleFireActive(v)?'Brennendes Wrack':'Ausgebrannt';
 if(v?.crash?.oil>0&&v.crash.coolant>0)return 'Öl- und Kühlmittelverlust';
 if(v?.crash?.oil>0)return 'Ölverlust';
 if(v?.crash?.coolant>0)return 'Kühler undicht';
 return v?.condition==='heavy-smoke'?'Schwer beschädigt':v?.condition==='smoke'?'Motor raucht':v?.condition==='damaged'?'Beschädigt':tireDamageCount(v)?tireDamageCount(v)+' Reifen geplatzt':'';
}
function freeTarget(includeBroken=false){
 if(!freeState)return null;
 const hit=freeRay(playerEye(),dir(),freeObstacles(freeState),FREE_LAYOUT.reach,includeBroken);
 if(freeState.houseFires?.some(f=>f.blocks?.includes(hit?.id))||
    freeState.buildingRuins?.some(r=>r.blocks?.includes(hit?.id)))return null;
 return freeState.blocks.find(b=>b.id===hit?.id)||null;
}
function freeLightTarget(s){
 if(!s||s.seat||s.vehicle||freeHeld)return null;
 const eye=playerEye(),rows=(s.scenery||[]).flatMap(b=>b.damage?.[-1]===4?[]:(b.rooms||[]).map(r=>({...r,on:b.roomLights?.[r.index]===true}))).filter(r=>{
  if(Math.abs(player.y-r.floor)>.55)return false;
  const [p,d]=r.bounds;if(eye.some((v,i)=>v<p[i]-2.8||v>p[i]+d[i]+2.8))return false;
  return r.normal.reduce((n,v,i)=>n+(eye[i]-p[i]-d[i]/2)*v,0)>=-.025;
 });
 if(!rows.length)return null;
 const triggers=rows.map(r=>({id:r.id,bounds:r.bounds,hp:100}));
 const hit=freeRay(eye,dir(),freeNearbyObstacles(freeObstacles(s),player.x,player.z,3.2).concat(triggers),2.8,false,s.terrain);
 return hit?rows.find(r=>r.id===hit.id)||null:null;
}
function freeWindowTarget(s){
 if(!s||s.seat||s.vehicle||freeHeld)return null;
 const eye=playerEye(),rows=(s.structureParts||[]).filter(p=>p.windowPane&&p.hp>0);
 const triggers=[];
 for(const p of rows){
  for(const bounds of [p.closedBounds||p.bounds,p.bounds]){
   const [b,d]=bounds;
   if(eye.some((v,i)=>v<b[i]-3.2||v>b[i]+d[i]+3.2))continue;
   triggers.push({id:p.id,bounds:[b.map(v=>v-.06),d.map(v=>v+.12)],hp:100});
  }
 }
 if(!triggers.length)return null;
 const hit=freeRay(eye,dir(),freeNearbyObstacles(freeObstacles(s),player.x,player.z,3.2).concat(triggers),3.2,false,s.terrain);
 return hit?rows.find(p=>p.id===hit.id)||null:null;
}
function freeDoorTarget(s){
 if(!s)return null;
 const hospital=s.buildingRuins?.some(r=>r.id==='hospital')?[]:s.hospital?.interior||[];
 const cabinGone=s.streetDamage?.cabin===0||s.buildingRuins?.some(r=>r.id==='cabin');
 const rows=[...(s.scenery||[]),...hospital].filter(r=>!cabinGone||r.kind!=='construction-site').flatMap(r=>r.doors?Object.entries(r.doors).map(([key,door])=>({...r,id:key==='lower'?r.id:r.id+':'+key,door})): [r]).filter(r=>r.door&&r.damage?.[-1]!==4&&r.door.enabled!==false&&(r.damage?.[448]||0)<4&&(!r.parts?.some(p=>p.doorLeaf)||r.parts.some(p=>p.doorLeaf&&(p.hp??100)>0)));
 const triggers=rows.flatMap(r=>(r.door.triggers||[r.door.bounds]).map(bounds=>({id:r.id+':448',bounds,hp:100})));
 const hit=freeRay(playerEye(),dir(),freeNearbyObstacles(freeObstacles(s),player.x,player.z,3.2).concat(triggers),3.2,false,s.terrain);
 if(typeof hit?.id==='string'&&hit.id.includes(':native-interior:')){
  const door=(s.scenery||[]).find(r=>r.damage?.[-1]!==4&&r.roomDoors?.[hit.id])?.roomDoors[hit.id];
  if(door)return {id:hit.id,door:{...door,label:door.label||'Zimmertür'}};
 }
 return hit?rows.find(r=>r.id+':448'===hit.id||r.parts?.some(p=>p.doorLeaf&&(p.hp??100)>0&&p.id===hit.id))||null:null;
}
function freeChairTarget(s,item=freeFurnitureTarget(s)){
 if(s?.seat||!item)return null;
 return ['chair','bed','sofa','toilet'].includes(item.type)?item:null;
}
const homeUses={
 'beach-bar':['Strandbar','Kokoswasser trinken'],
 chair:['Stuhl','Hinsetzen'],sofa:['Sofa','Hinsetzen'],toilet:['Toilette','Hinsetzen'],bed:['Bett','Hinlegen'],
 media:['Fernseher','Einschalten','Ausschalten'],desk:['Computer','Einschalten','Ausschalten'],
 dresser:['Kommode','Schublade öffnen','Schublade schließen'],lamp:['Stehlampe','Einschalten','Ausschalten'],
 bookcase:['Bücherregal','Lesen','Buch schließen'],kitchen:['Küche','Essen kochen','Kocht …'],
 dining:['Esstisch','Essen zubereiten in der Küche','Essen'],basin:['Waschbecken','Hände waschen','Wasser abstellen'],
 plant:['Zimmerpflanze','Gießen','Gießen beenden'],coffee:['Couchtisch','Kaffee einschenken','Kaffee trinken']
};
function freeFurnitureTarget(s){
 if(!s||s.vehicle||freeHeld||s.seat&&!['chair','sofa'].includes(s.seat.type))return null;
 // The sofa collider extends to backrest height even in front of our
 // knees. Ignore only our own seat when reaching out in front.
 const ray=dir(),seat=s.seat;
 const ignore=seat&&-Math.sin(seat.yaw)*ray[0]>0?seat.id:null;
 const hit=freeRay(playerEye(),ray,freeObstacles(s),seat?4.5:2.5,false,undefined,ignore);
 if(typeof hit?.id!=='string')return null;
 const item=s.furnitureById?.get(hit.id)??(!s.furnitureById&&(s.structureParts||[]).find(p=>p.id===hit.id));
 if(!item?.furniture||!(item.hp>0)||s.streetDamage?.[item.id]===0||!Object.hasOwn(homeUses,item.type))return null;
 if(item.type!=='chair'&&item.theme!=='home'&&item.theme!=='park'&&item.theme!=='beach')return null;
 if(s.seat&&(!['media','desk','coffee','dining','lamp'].includes(item.type)||item.type!=='media'&&hit.dist>2.5))return null;
 return item;
}
function furnitureHint(s,item){
 if(!item)return null;
 const [defaultName,off,on]=homeUses[item.type],name=item.theme==='park'?'Parkbank':item.theme==='beach'&&item.type==='bed'?'Strandliege':defaultName;
 const state=s.houseActions?.find(a=>a.id===item.id);
 if(freeChairTarget(s,item)){
  const used=[...(s.peers||[]),...(s.npcs||[])].filter(p=>p.seat?.id===item.id),capacity=used[0]?.seat.capacity||(item.theme==='park'?2:1);
  return {name:used.length?name+' · '+used.length+'/'+capacity:name,label:used.length>=capacity?'Besetzt':off,disabled:used.length>=capacity};
 }
 if(item.type==='kitchen'&&state)return {name,label:state.ready?'Essen':'Kocht …',disabled:!state.ready};
 if(item.type==='dining'){
  if(!state)return {name,label:off,disabled:true};
  return {name:name+(state.portions===2?' · 2 Portionen':' · 1 Portion'),label:on};
 }
 return {name,label:state?on:off};
}
function freeRepairTarget(s,whole=false){
 if(!s)return null;
 const parts=s.structureParts||[],trees=(s.scenery||[]).filter(b=>b.kind==='tree'&&b.hp>0);
 const origin=playerEye(),reach=FREE_LAYOUT.reach;
 const inReach=b=>b.bounds[0].every((v,i)=>origin[i]>=v-reach&&origin[i]<=v+b.bounds[1][i]+reach);
 // A persistent six-storey hospital has many fine-grained repair cells.
 // Keep their fixed X/Z boxes in an eight-metre spatial index, rebuilt
 // when the authoritative service/hospital snapshot changes. Only nearby
 // cells are considered by the 100ms interaction hint / repair ray.
 let cache=s.repairPartsCache;
 const rooms=s.hospital?.interior||[];
 const sourcesCurrent=cache?.roomSources?.length===rooms.length&&
  cache.roomSources.every((a,i)=>a.row===rooms[i]&&a.parts===rooms[i].parts&&
   a.structureParts===rooms[i].structureParts&&
   a.partsLength===(rooms[i].parts?.length||0)&&
   a.structureLength===(rooms[i].structureParts?.length||0));
 if(!cache||cache.hospital!==s.hospital||cache.station!==s.serviceStation||
    !sourcesCurrent||cache.hospitalPartLength!==(s.hospital?.parts?.length||0)||
    cache.stationPartLength!==(s.serviceStation?.parts?.length||0)){
  const rows=[...(s.serviceStation?.parts||[]),...(s.hospital?.parts||[]),
   ...(s.hospital?.interior||[]).flatMap(row=>[...(row.parts||[]),...(row.structureParts||[])]),
   ...(s.hospital?.interiorArchitecture||[])];
  const bins=new Map(),cell=8;
  for(let i=0;i<rows.length;i++){
   const part=rows[i];if(!part.solid||!part.bounds)continue;
   const [b,d]=part.bounds;
   for(let x=Math.floor(b[0]/cell);x<=Math.floor((b[0]+d[0])/cell);x++)
    for(let z=Math.floor(b[2]/cell);z<=Math.floor((b[2]+d[2])/cell);z++){
     const key=x+':'+z,indices=bins.get(key)||[];
     indices.push(i);bins.set(key,indices);
    }
  }
  cache=s.repairPartsCache={hospital:s.hospital,station:s.serviceStation,rows,bins,cell,
   hospitalPartLength:s.hospital?.parts?.length||0,
   stationPartLength:s.serviceStation?.parts?.length||0,
   roomSources:rooms.map(row=>({row,parts:row.parts,structureParts:row.structureParts,
    partsLength:row.parts?.length||0,structureLength:row.structureParts?.length||0}))};
 }
 const serviceRows=cache.rows,serviceIndices=new Set();
 const cell=cache.cell;
 for(let x=Math.floor((origin[0]-reach)/cell);x<=Math.floor((origin[0]+reach)/cell);x++)
  for(let z=Math.floor((origin[2]-reach)/cell);z<=Math.floor((origin[2]+reach)/cell);z++)
   for(const i of cache.bins.get(x+':'+z)||[])serviceIndices.add(i);
 const serviceParts=[...serviceIndices].sort((a,b)=>a-b).map(i=>serviceRows[i])
  .filter(p=>p.solid&&inReach(p)&&!s.buildingRuins?.some(r=>r.id===p.building)).map(p=>({...p,kind:'service-part'}));
 const streetParts=(s.streetObjects||[]).filter(inReach).map(part=>{
  const hp=s.streetDamage?.[part.id]??part.hp;
  return hp===part.hp?part:{...part,hp};
 });
 const fenceParts=(s.scenery||[]).filter(row=>row.kind==='construction-site').flatMap(row=>{
  const fallenPanels=new Map((row.colliders||[]).filter(c=>c.fallenFence).map(c=>[c.id,c]));
  return (row.parts||[]).filter(p=>p.asset==='construction-fence').flatMap(p=>{
   const part={...p,kind:'construction-fence'},fallen=fallenPanels.get(p.id+':fallen');
   // Both the original standing footprint and the visible fallen panel can
   // select the same authoritative repair; other live scenery still occludes.
   return fallen?[part,{...part,bounds:fallen.bounds,pieces:fallen.pieces}]:[part];
  });
 });
 const nearby=(s.structureGroups?s.structureGroups.filter(inReach).flatMap(group=>group.parts):parts).concat(serviceParts,streetParts,fenceParts,s.worldRepairs||[]).filter(inReach);
 // Keep destroyed originals targetable while every intact scene obstacle
 // still occludes repairs, including construction walls and original rooms.
 const occluders=freeNearbyObstacles(freeObstacles(s),player.x,player.z,reach).filter(p=>(p.hp??100)>0);
 // Aim at the rubble, never at the former upper storeys. This selection
 // geometry is used only for R / touch and does not obstruct movement.
 const plots=(s.buildingRuins||[]).filter(r=>inReach(r)&&(!r.blocks||freeOwn(r))).map(r=>{
  const [base,[w,h,d]]=r.bounds;
  return {id:'ruin:'+r.id,kind:'building-part',bounds:[base,[w,Math.min(h,1.1),d]],stage:4,collapsed:true};
 });
 const hit=freeRay(origin,dir(),plots.concat(s.blocks,trees,nearby,occluders),reach,true,s.terrain);
 if(!hit)return null;
 const plot=plots.find(p=>p.id===hit.id);
 if(plot)return plot;
 if(typeof hit.id==='number'){
  const group=s.buildingRuins?.find(r=>r.blocks?.includes(hit.id));
  if(group)return freeOwn(group)?plots.find(p=>p.id==='ruin:'+group.id)||null:null;
  if(s.houseFires?.some(f=>f.blocks?.includes(hit.id)))return {kind:'building-part',burning:true};
 }
 const solid=occluders.find(p=>p.id===hit.id);
 if(solid&&['police-station','fire-station','construction-part'].includes(solid.kind)&&solid.asset!=='construction-fence'&&!solid.id.startsWith('site-equipment:')&&!solid.vehicleSurface){
  const key=solid.kind==='police-station'?'police':solid.kind==='fire-station'?'firehouse':solid.asset==='construction-cabin'?'cabin':'construction';
  const burning=s.houseFires?.some(f=>f.id===key);
  if(burning||s.buildingScars?.some(r=>r.id===key))return {id:'ruin:'+key,kind:'building-part',stage:1,scorched:true,burning};
  if(s.streetDamage?.[key]>0)return {id:key,kind:'world-part',hp:s.streetDamage[key]};
 }
 const source=typeof solid?.id==='string'?solid.id.split(':piece:')[0]:solid?.id;
 if(solid&&s.streetDamage?.[source]>0&&solid.kind!=='street-furniture'&&solid.kind!=='worksite')
  return {id:source,kind:'world-part',hp:s.streetDamage[source]};
 const part=nearby.find(b=>b.id===hit.id);
 if(part){
  if(part.kind==='street-furniture'||part.kind==='construction-fence'||part.kind==='world-part')return part.hp<100?part:null;
  if(s.houseFires?.some(f=>f.id===part.building))return {...part,burning:true};
  if(part.kind==='service-part')return (part.hp??100)<100||whole&&serviceRows.some(p=>p.solid&&p.building===part.building&&(p.hp??100)<100)?part:null;
  const building=s.scenery?.find(b=>b.id===part.building);
  if(building?.damage?.[-1]===4)return {...part,collapsed:true};
  if(part.stage>0||whole&&Object.keys(building?.damage||{}).length)return part;
  return null;
 }
 const b=s.blocks.find(b=>b.id===hit.id);
 return freeOwn(b)&&b.hp<100?b:null;
}
function rebuildFreeObstacles(s,damageOnly=false){
 const scenery=s.scenery||[],damage=s.streetDamage||{};
 const parks=scenery.filter(r=>['park','beach','transit-stop'].includes(r.kind)),parkParts=parks.flatMap(r=>r.colliders||[]);
 const construction=scenery.find(r=>r.kind==='construction-site')?.colliders||[];
 const buildings=scenery.filter(b=>b.kind==='house'||b.kind==='shop');
 if(!damageOnly){
  // Keep per-building repair geometry until that particular building changes.
  const previous=s.structureCache||new Map(),cache=new Map();
  s.structureGroups=buildings.map(row=>{
   const key=JSON.stringify([row.bounds,row.damage||{},row.door,row.interior,row.windows]);
   let group=previous.get(row.id);
   if(!group||group.key!==key)group={key,bounds:row.bounds,parts:villageParts(row).filter(p=>!p.doorLeaf||p.stage>0||!row.door?.open)};
   cache.set(row.id,group);return group;
  });
  s.structureCache=cache;s.structureParts=s.structureGroups.flatMap(group=>group.parts);
  s.parkMapKey=JSON.stringify(parks.map(r=>[r.id,r.bounds,r.paths]));s.parkRows=parks;
  s.furnitureById=new Map(s.structureParts.concat(parkParts).filter(p=>p.furniture).map(p=>[p.id,p]));
 }
 // Missing geometry is selectable only at the ground-level debris. Keep
 // these boxes out of the walking, shooting and vehicle broad phase.
 s.worldRepairs=[];
 const missing=Object.keys(damage).filter(id=>damage[id]===0);
 if(missing.length){
  const originals=parkParts.concat(construction.filter(p=>p.id.startsWith('site-equipment:')),
   s.terrain?.frontier&&missing.some(id=>/^(airport|base|bridge):/.test(id))?frontierSolids(s.terrain.frontier):[],
   s.terrain?.harbor&&missing.some(id=>id.startsWith('harbor'))?harborSolids(s.terrain.harbor):[]);
  for(const {id,bounds:[base,[w,h,d]]} of originals)if(damage[id]===0){
   s.worldRepairs.push({id,kind:'world-part',hp:0,bounds:[base,[w,Math.min(h,.65),d]]});
  }
 }
 const active=p=>{
  if(p.vehicleSurface)return true;
  if(damage[p.id]===0)return false;
  if(p.kind==='police-station')return damage.police!==0;
  if(p.kind==='fire-station')return damage.firehouse!==0;
  if(p.kind==='construction-part'&&p.asset!=='construction-fence'&&!p.id.startsWith('site-equipment:'))
   return damage[p.asset==='construction-cabin'?'cabin':'construction']!==0;
  return true;
 };
 if(bindSceneIndex(s)){
  // A direct shot can precede its scene packet. Mask only the affected
  // slots, never editing the immutable worker baseline or renumbering cells.
  if(s.maskWorldDamage){
   const rows=s.obstacles;
   for(let i=rows.length-s.collisionPacket.buildings.length;i<rows.length;i++){
    const p=rows[i];
    if(!p.collisionInactive&&!active(p))rows[i]={id:p.id,bounds:p.bounds,hp:0,collisionInactive:true};
   }
   rows.spatial={...s.collisionPacket};
   s.weatherCollisionPacket=null;
  }
 }else{
  const base=s.blocks.concat(scenery.filter(b=>b.kind==='tree'&&b.hp>0));
  const burned=new Set((s.buildingRuins||[]).map(r=>r.id));
  const serviceSolid=p=>p.solid&&(p.hp??100)>0&&!burned.has(p.building);
  const solid=p=>(p.hp??100)>0&&active(p);
  const works=[];
  for(const site of [...(s.townGrowth||[]),s.maintenance?.rebuild]){
   if(!site||!['foundation','frame','roof'].includes(site.phase))continue;
   const [origin,[w,h,d]]=site.bounds,id=(site===s.maintenance?.rebuild?'rebuild:':'worksite:')+site.id;
   const height=site.phase==='foundation'?.32:site.phase==='frame'?Math.min(3,h):h;
   if(damage[id]!==0)works.push({id,kind:'worksite',hp:100,bounds:[origin,[w,height,d]]});
  }
  s.collisionPacket=null;s.validCollisionPacket=null;
  const splitPark=splitSolids(parkParts.filter(solid),s.worldFractures,p=>
   p.type==='beach-bar'||p.type==='bar-frame'?'beach-east:bar':null);
  const splitSite=splitSolids(construction.filter(solid),s.worldFractures,p=>
   p.asset==='construction-cabin'?'cabin':p.asset==='construction-fence'||p.id.startsWith('site-equipment:')?null:'construction');
  s.obstacles=base.concat(s.settledDebris||[],splitPark,(s.streetObjects||[]).filter(solid),buildings.flatMap(villageColliders),
   s.terrain?.frontier?frontierSolids(s.terrain.frontier,damage,s.worldFractures):[],s.terrain?.harbor?harborSolids(s.terrain.harbor,damage,s.worldFractures):[],
   splitSite,works,(s.serviceStation?.parts||[]).filter(serviceSolid),(s.hospital?.parts||[]).filter(serviceSolid),
   s.terrain?.policeStation?policeStationSolids(s.terrain.policeStation,s.cellLocks,s.worldFractures).filter(p=>p.vehicleSurface||!burned.has('police')&&active(p)):[],
   s.terrain?.fireStation?fireStationSolids(s.terrain.fireStation,s.worldFractures).filter(p=>p.vehicleSurface||!burned.has('firehouse')&&active(p)):[]);
 }
 s.obstacles.terrain=s.terrain;
}
function freeHeldExtent(h=freeHeld){return h?.kind==='model'?h.extent:Math.max(...(h?.dims||[1]))*FREE_LAYOUT.grid;}
function resizeFreeObject(h,delta){
 if(h.kind==='model')h.extent=Math.max(.1,Math.min(4,Math.round((h.extent+delta*.1)*100)/100));
 else h.dims=h.dims.map((v,i)=>h.shape==='floor'&&i===1||h.shape==='wall-x'&&i===0||h.shape==='wall-z'&&i===2?v:Math.max(1,Math.min(8,v+delta)));
}
function freeCandidate(h=freeHeld,mode='place'){
 const s=freeState;if(!s||!h)return null;
 const blocks=freeNearbyObstacles(freeObstacles(s),player.x,player.z,14).filter(b=>b.id!==h.id);blocks.terrain=s.terrain;const players=[[player.x,player.y,player.z],...s.peers.map(p=>p.position),...(s.npcs||[]).map(p=>p.position)],d=dir(),eye=playerEye();
 if(h.kind==='block')return freePlacement(freeRay(eye,d,blocks),h.dims,blocks,players);
 const e=h.extent,half=e/2,flat=Math.hypot(d[0],d[2]),fx=flat>.0001?d[0]/flat:Math.sin(player.yaw),fz=flat>.0001?d[2]/flat:Math.cos(player.yaw);
 let x=player.x+fx*(1+e*.74),z=player.z+fz*(1+e*.74),y=0,rotation=h.rotation;
 if(mode==='wall'){
  const hit=freeRay(eye,d,blocks);
  if(!hit||Math.abs(hit.normal[1])>.01)return null;
  x=hit.point[0]+hit.normal[0]*(half+.002);z=hit.point[2]+hit.normal[2]*(half+.002);y=hit.point[1]-half;
  rotation=hit.normal[0]>0?90:hit.normal[0]<0?270:hit.normal[2]>0?0:180;
 }else{
  const margin=FREE_LAYOUT.half-half-.01;
  x=Math.max(-margin,Math.min(margin,x));z=Math.max(-margin,Math.min(margin,z));
  const ground=[[-1,-1],[-1,1],[1,-1],[1,1],[0,0]].map(([a,b])=>freeGround(blocks,x+a*half*.95,player.y+.1,z+b*half*.95));
  if(Math.max(...ground)-Math.min(...ground)>.015)return null;y=Math.max(...ground);
 }
 return freeModelPlacement([x,y,z],e,rotation,blocks,players);
}
function freeTake(h){
 if(!freeState||freeState.editing||freeState.seat||freeState.vehicle||freeState.parachute||freeState.swimming||freeState.policeCase?.phase==='arrest'||!h)return;
 chooseWeapon('none');freeHeld=h;freeHintUntil=performance.now()+4000;updateFreeUI();
 if(!$('phone').hidden)$('closephone').onclick();
}
function rememberFreeBlockPreset(){if(freeHeld?.kind==='block'&&!freeHeld.id){freeSize=Math.max(...freeHeld.dims);freeShape=freeHeld.shape;freeHeld.name=freeShapeLabel();}}
function freeTakeBlock(){freeTake({kind:'block',dims:freeDims(),shape:freeShape,texture:freeTexture||null,name:freeShapeLabel()});}
function freeTakeModel(){
 const r=freeLibrary.find(r=>r.id===freeModelSource);if(!r)return;
 freeTake({kind:'model',asset:r.id,source:r.id,name:r.name,extent:Math.max(.1,Math.min(4,r.extent||.8)),rotation:quarter(r.rotation||0),bytes:r.bytes});
}
function freeGrab(){
 const b=freeTarget();
 if(!freeOwn(b)||!(b.hp>0)){if(b)$('notice').textContent='Nur eigene intakte Objekte können aufgenommen werden.';return;}
 const {s}=freeBounds(b),pose=b.pose;
 const shape=b.dims[1]===1&&Math.max(...b.dims)>1?'floor':b.dims[0]===1&&Math.max(...b.dims)>1?'wall-x':b.dims[2]===1&&Math.max(...b.dims)>1?'wall-z':'cube';
 freeTake(b.model?{kind:'model',id:b.id,version:b.version,asset:b.model,model:b.model,name:b.modelName||'3D-Modell',extent:pose?.extent??Math.max(...s),rotation:pose?.rotation??0,bytes:b.modelBytes,hp:b.hp}:{kind:'block',id:b.id,version:b.version,dims:[...b.dims],shape,texture:b.texture||null,name:'Baublock',hp:b.hp});
 $('notice').textContent='Objekt aufgenommen · Größe mit + / − ändern';
}
async function loadFreeHeldModel(h,signal){
 if(h.model)return loadFreeModel(h.model,signal);
 const r=await fetch('/api/room-models/'+encodeURIComponent(h.source),{headers:freeTextureHeaders(),credentials:'same-origin',cache:'no-store',signal});
 if(!r.ok)throw Error('Modell nicht verfügbar');return r.arrayBuffer();
}
function freeTextureHeaders(){return protectedGame?{'X-SecondLive-Token':token}:{};}
function freePrepareHeaders(){return {...freeTextureHeaders(),...(worldPreparation?.hall&&worldPreparation.phase!=='joining'?{'X-SecondLive-World-Prepare-Lease':worldPreparation.hall.lease}:{})};}
async function freeRequest(data,keepalive=false){
 // Acknowledge cached collision geometry. Normal polls carry only an integer.
 if(data.action!=='enter'&&freeState)data={...data,sceneEpoch:freeState.collisionPacket?.epoch??-1,viewUpdates:!!freeState.treeSlots,view:scopeZoom?'scope':'normal'};
 const requestStart=performance.now();
 try{
  const j=await worldTransport.request(data,freeTextureHeaders(),keepalive,data.action==='enter'?{
   onProgress:p=>worldLoading.update(p),signal:worldPreparation?.controller.signal}:undefined);
  if(j.geometryUpdate)restoreWorldGeometry(freeState,j);
  if(data.action==='update'||data.action==='observe'||data.action==='enter')freeRequestMs=performance.now()-requestStart;
  return j;
 }catch(error){
  freeRequestMs=performance.now()-requestStart;
  sendClientPerformance('world-error',0,{worldAction:String(data.action||''),worldError:String(error?.message||error||'Netzwerkfehler'),worldStatus:Number(error?.status||0)});
  throw error;
 }
}
async function loadFreeModel(id,signal){
 if(!id)throw Error('Modell nicht verfügbar');
 const r=await fetch('/api/free-world/model/'+encodeURIComponent(id),{headers:freePrepareHeaders(),credentials:'same-origin',cache:'no-store',signal});
 if(!r.ok)throw Error('Modell nicht verfügbar');return r.arrayBuffer();
}
async function loadFreeTexture(id,signal){
 const r=await fetch('/api/free-world/texture/'+encodeURIComponent(id),{headers:freePrepareHeaders(),credentials:'same-origin',cache:'no-store',signal});
 if(!r.ok)throw Error('Textur nicht verfügbar');return r.blob();
}
function applyTreeUpdates(s,trees){
 const changed=updateTreeSlots(s,trees);
 freeView.village.forest.patch(trees);
 if(changed){
  freeView.weather.shelter.invalidate();
  freeView.traffic.setPredictionObstacles(s.obstacles,s.townRoads||s.villageRoads||[]);
 }
}
// HTTP entry and the first snapshot on each socket carry distinct copies
// of the same world. Compare only full packets, before updateEarth mutates
// the heights. A later dig or crater invalidates this exact baseline.
function selectFreeTerrain(result,previous){
 if(!result.terrain)return null;
 const key=JSON.stringify([result.terrain,result.terrainVisual,result.terrainEdits||[],result.groundBlasts]);
 const reuse=previous?.key===key&&previous.doc===freeView.terrain&&
  previous.revision===freeView.traffic.terrainRevision&&previous.blastSerial===freeView.blastSerial;
 return {key,doc:reuse?freeView.terrain:result.terrain,reuse};
}
function syncFreeTerrain(s,result,terrain){
 if(terrain&&!terrain.reuse)freeView.setTerrain(terrain.doc,result.terrainVisual);
 if(Array.isArray(result.terrainEdits)||result.groundBlasts)freeView.updateEarth(result.terrainEdits||[],result.groundBlasts);
 if(terrain)s.terrainSnapshot={key:terrain.key,doc:terrain.doc,
  revision:freeView.traffic.terrainRevision,blastSerial:freeView.blastSerial};
}
function applyFreeSnapshot(s,result,initial=false,observing=false){
 if(freeState!==s)return;
 // A snapshot started before an urgent shot can arrive after its ACK.
 if(!initial&&Number.isSafeInteger(result.revision)&&result.revision<Math.max(s.revision??-1,s.fastDamageRevision??-1)){
  s.lastPollAt=-Infinity;return;
 }
 if(Number.isSafeInteger(result.revision)&&result.revision>=(s.fastDamageRevision??-1)){
  s.fastDamageRevision=-1;s.fastDamageEntities?.clear();
 }
 const snapshotStart=performance.now();
 if(result.cityLife)s.cityLife=result.cityLife;
 if(result.population)s.population=result.population;
 const freshPosition=!Number.isFinite(result.positionSyncTime)||result.positionSyncTime>=(s.lastPositionSyncTime??-Infinity);
 if(Number.isFinite(result.positionSyncTime)&&freshPosition&&(!observing||result.corrected))s.lastPositionSyncTime=result.positionSyncTime;
 const corrected=result.corrected&&freshPosition;
 if(Object.hasOwn(result,'policeCase'))syncPoliceCase(s,result);
 const detained=s.policeCase?.phase==='arrest';
 if(detained&&freshPosition&&Number.isFinite(result.positionSyncTime))s.lastPositionSyncTime=result.positionSyncTime;
 if(initial||result.life!==s.life||freshPosition)receivePlayerImpact(s,result,initial);
 const wasGliding=!!s.parachute;
 if(freshPosition)s.parachute=result.parachute||null;
 const landed=wasGliding&&!s.parachute;
 const previousVehicle=s.vehicle||null,nextVehicle=result.vehicle||null,vehicleChanged=previousVehicle!==nextVehicle;
 const previousCars=new Map((s.vehicles||[]).map(v=>[v.id,v]));
 for(const v of s.serviceVehicles||[])previousCars.set(v.id,v);
 const oldRole=s.vehicleRole;
 const approaching=vehicleChanged&&nextVehicle?{x:player.x,y:player.y,z:player.z,yaw:player.yaw}:null;
 s.vehicle=nextVehicle;s.vehicleRole=result.vehicleRole||null;s.vehicles=Array.isArray(result.vehicles)?result.vehicles:[];s.simulationTiming=result.simulationTiming||s.simulationTiming;s.navigationWorkers=result.navigationWorkers||s.navigationWorkers;s.snapshotMs=result.snapshotMs??s.snapshotMs;s.driveAck=Math.max(s.driveAck??-1,result.driveAck??-1);
 if(!initial)for(const v of s.vehicles){
  const old=previousCars.get(v.id);
  // A tap can fit between two regular traffic audio updates.
  if(!!old?.horn!==!!v.horn)s.trafficAudioAt=-Infinity;
  if(old&&(v.impactSeq||0)>(old.impactSeq||0)&&Number.isFinite(v.impactAge)&&v.impactAge<1.6){
   const where=v.impactPosition||v.position,kind=['metal','stone','wood','glass','fence'].includes(v.impactMaterial)?v.impactMaterial:'stone';
   if(Math.hypot(where[0]-player.x,where[2]-player.z)<85)audio.play('crash-'+kind,v.id===nextVehicle?null:where,null,v.impactPower||.5);
  }
  if(old&&(v.tireBurstSeq||0)>(old.tireBurstSeq||0)&&Math.hypot(v.position[0]-player.x,v.position[2]-player.z)<65){
   const where=v.id===nextVehicle?null:v.position;audio.play('crash-tire',where,null,.85);audio.play('crash-air',where,null,.46);
  }
  if(old&&(v.explosionSeq||0)>(old.explosionSeq||0)&&Number.isFinite(v.explosionAge)&&v.explosionAge<2.5&&
     Math.hypot(v.position[0]-player.x,v.position[2]-player.z)<100)audio.play('explosion',v.position,0,1);
 }
 freeView.traffic.sync(s.vehicles,result.departedDrivers||[],result.trafficTime,performance.now());
 s.trafficSignals=result.trafficSignals||[];freeView.traffic.signals.sync(s.trafficSignals);
 if(Object.hasOwn(result,'serviceStation'))s.serviceStation=result.serviceStation;
 if(!!s.towTruck?.horn!==!!result.towTruck?.horn||!!s.ambulance?.horn!==!!result.ambulance?.horn)s.trafficAudioAt=-Infinity;
 s.towTruck=result.towTruck||null;
 if(Object.hasOwn(result,'hospital'))s.hospital=result.hospital;
 s.ambulance=result.ambulance||null;s.serviceVehicles=[s.towTruck,s.ambulance].filter(Boolean);
 freeView.traffic.medical?.sync(s.hospital||null,s.ambulance,result.trafficTime,performance.now());
 freeView.traffic.service.sync(s.serviceStation||null,s.towTruck,result.trafficTime,performance.now());
 freeView.traffic.syncParking(s.serviceStation?.taxiParking||null);
 const seatChanged=s.seat?.id!==result.seat?.id||s.seat?.slot!==result.seat?.slot;
 s.seat=result.seat||null;
 if(initial||result.life!==s.life||corrected||seatChanged||vehicleChanged||landed||detained&&freshPosition){
  const small=!initial&&!detained&&!s.parachute&&!landed&&result.life===s.life&&corrected&&!seatChanged&&!vehicleChanged;
  const escort=detained&&!s.vehicle&&!initial&&!vehicleChanged&&s.life===result.life;
  applyFreePosition(s,result,small||escort);
  if(!small)Object.assign(player,{yaw:result.yaw,pitch:0,stance:'walk',eyeHeight:1.65});
  if(!initial&&result.life!==s.life){freeHeld=null;clearControls();$('notice').textContent='Neu gespawnt · kurzer Schutz aktiv';}
 }
 if(s.parachute&&freshPosition){
  // The host integrates the descent. Ease only the visual displacement
  // between samples and never send a camera position as steering input.
  const [x,y,z]=result.position,old=s.presentationOffset||[0,0,0];
  const delta=[player.x-x+old[0],player.y-y+old[1],player.z-z+old[2]];
  s.presentationOffset=wasGliding&&Math.hypot(...delta)<3?delta:[0,0,0];
  Object.assign(player,{x,y,z,yaw:result.yaw,vy:0,jumpTime:0});
  s.walkTrail=null;
 }
 if(landed){
  clearControls();s.lookYaw=s.lookPitch=0;s.cameraDistance=null;s.chuteYaw=null;
  first=s.returnFirst??true;footCameraDistance=null;s.lastPollAt=-Infinity;
 }
 if(seatChanged){
  clearControls();freeHeld=null;
  if(s.seat){
   equipped=null;reloadId=null;reloadLeft=0;renderer?.reload?.(0);updateAmmo();
   $('weaponstatus').textContent='Unbewaffnet';s.beforeSeatFirst=first;first=true;footCameraDistance=null;player.pitch=s.seat.kind==='lie'?-.92:.10;
  }else{
   first=s.beforeSeatFirst??first;footCameraDistance=null;
   if(!result.notice&&!initial)$('notice').textContent='Aufgestanden';
  }
 }
 if(vehicleChanged){
  // Animate only a confirmed change of seat. This includes police pickups
  // and drop-offs that originate on the server, without a local keypress.
  const entering=!!nextVehicle,id=nextVehicle||previousVehicle;
  const row=entering?s.vehicles.find(v=>v.id===id)||s.serviceVehicles.find(v=>v.id===id):previousCars.get(id);
  const passenger=(entering?s.vehicleRole:oldRole)==='passenger';
  s.transfer=null;
  if(!initial&&s.life===result.life&&row&&row.kind!=='excavator'&&row.kind!=='tank'&&row.hp>0&&Math.abs(row.speed||0)<3){
   const takeover=entering&&!passenger?row.takeover:null;
   const outside={...(approaching||{x:player.x,y:player.y,z:player.z,yaw:player.yaw})};
   if(takeover?.outside)[outside.x,outside.y,outside.z]=takeover.outside;
   const dx=outside.x-row.position[0],dz=outside.z-row.position[2],yaw=row.yaw;
   const custodySide=passenger&&row.custodySide;
   const side=row.publicBus?1:takeover?.side||custodySide||Math.sign(dx*Math.cos(yaw)-dz*Math.sin(yaw))||(passenger?1:-1);
   const from=s.chaseView?{...s.chaseView}:null;
   s.transfer={id,entering,passenger,custodySide,side,outside,from,life:s.life,start:performance.now()-(takeover?.age||0)*1000,takeover,duration:takeover?takeover.duration*1000:1080,
    anchor:row.position.slice(),yaw,long:row.publicBus?-.82:custodySide ? .86 : row.length>5 ? -row.length*.31 : 0};
  }
  if(!initial&&s.life===result.life)audio.play('door');
  s.liftUp=s.liftDown=null;
  s.dashboardActive=false;s.gaugeAt=-Infinity;
  s.cameraYaw=null;s.cameraDistance=null;s.lookYaw=0;s.lookPitch=0;s.lastPollAt=-Infinity;s.controlKey=null;
  clearControls();freeHeld=null;equipped=null;reloadId=null;reloadLeft=0;renderer?.reload?.(0);updateAmmo();
  if(s.vehicle){s.returnFirst=first;first=false;player.pitch=0;s.vehicleHintUntil=performance.now()+4000;$('weaponstatus').textContent='Fahrzeug';}
  else{s.vehicleHintUntil=0;first=s.parachute?false:(s.returnFirst??true);audio.stopEngine();$('weaponstatus').textContent='Unbewaffnet';}
  document.body.classList.toggle('free-driving',!!s.vehicle);
 }
 // Bind collision queries to the same mutable heightfield as the renderer.
 const terrain=selectFreeTerrain(result,initial?worldPreparation?.terrainSnapshot:s.terrainSnapshot);
 if(terrain)s.terrain=terrain.doc;
 s.hp=result.hp;s.life=result.life;s.wounds=result.wounds||[];s.score=result.score;s.online=result.online;const oldPeers=new Map((s.peers||[]).map(p=>[p.slot,p]));s.peers=(result.peers||[]).map(p=>{const old=oldPeers.get(p.slot);return old?.life===p.life&&(old.motionTime>p.motionTime||old.motionTime===p.motionTime&&old.serverTime>p.serverTime)?{...p,position:old.position,yaw:old.yaw,stance:old.stance,jumpTime:old.jumpTime,swimming:old.swimming,seat:old.seat,vehicle:old.vehicle,motionTime:old.motionTime,serverTime:old.serverTime}:p;});s.textures=result.textures||[];
 if(Array.isArray(result.blocks)){s.blocks=result.blocks;s.revision=result.revision;freeView.setBlocks(s.blocks,s.revision,loadFreeTexture,loadFreeModel);if(freeHeld?.id){const b=s.blocks.find(b=>b.id===freeHeld.id);if(!b||!b.hp||b.version!==freeHeld.version){freeHeld=null;$('notice').textContent='Objekt wurde verändert. Bitte erneut aufnehmen.';}}}
 if(Number.isSafeInteger(result.revision))s.revision=result.revision;
 if(Array.isArray(result.villageRoads))s.villageRoads=result.villageRoads;
 if(Array.isArray(result.townGrowth))s.townGrowth=result.townGrowth;
 if(Array.isArray(result.annexes))s.annexes=result.annexes;
 if(Array.isArray(result.residentialParking))s.residentialParking=result.residentialParking;
 if(result.townGrowth||result.annexes||result.residentialParking||s.townGrowth&&result.villageRoads){
  s.townRoads=freeView.syncTownGrowth(s.townGrowth||[],s.villageRoads,s.residentialParking,s.annexes);
 }
 if(result.treeUpdates)applyTreeUpdates(s,result.treeUpdates);
 if(Array.isArray(result.scenery))s.scenery=result.scenery;
 const updatedDoors=result.doorUpdates&&freeView.village.syncDoors(s.scenery,result.doorUpdates);
 if(!updatedDoors&&(Array.isArray(result.scenery)||Array.isArray(result.villageRoads)))freeView.village.set(s.scenery,s.villageRoads||[]);
 if(result.constructionWork||result.scenery)freeView.syncConstructionWork(result.constructionWork);
 if(result.streetFurniture||initial)s.streetDamage=result.streetFurniture||{};
 if(result.worldFractures||initial)s.worldFractures=result.worldFractures||{};
 if(result.settledDebris||initial)s.settledDebris=result.settledDebris||[];
 const rubbleChanged=freeView.restingDebris?.sync(s.settledDebris);
 const solidsChanged=freeView.setWorldDamage?.(s.streetDamage,s.worldFractures)||rubbleChanged;
 if(Array.isArray(result.streetObjects)){s.streetObjects=result.streetObjects;freeView.village.roads.setStreetObjects(s.streetObjects);}
 if(freeView.syncBuildingRuins?.(result.buildingRuins,result.trafficTime,result.buildingScars,result.houseFires,result.maintenance?.rebuild)){
  s.buildingRuins=result.buildingRuins;s.buildingScars=result.buildingScars||[];
 }
 s.maintenance=result.maintenance||null;
 if(Number.isInteger(result.cellLocks))s.cellLocks=result.cellLocks;
 const lostGrid=!result.sceneCollision&&Number.isSafeInteger(result.sceneEpoch)&&s.collisionPacket?.epoch!==result.sceneEpoch;
 if(result.sceneCollision){s.collisionPacket=result.sceneCollision;s.maskWorldDamage=false;}
 else if(lostGrid)s.collisionPacket=null;
 else if(solidsChanged)s.maskWorldDamage=true;
 if(Array.isArray(result.scenery)||Array.isArray(result.blocks)||result.sceneCollision||lostGrid||solidsChanged||!s.obstacles){
  rebuildFreeObstacles(s);
  // A cosmetic impact does not invalidate the rain/roof spatial cache.
  if(!s.collisionPacket||s.weatherCollisionPacket!==s.collisionPacket){freeView.setWeatherObstacles(s.obstacles);s.weatherCollisionPacket=s.collisionPacket;}
 }
 if(result.townGrowth||result.annexes||result.residentialParking||result.scenery||result.blocks||result.sceneCollision||!s.vegetationReady){
  s.vegetationReady=true;
  freeView.setVegetationObstacles(s.blocks.concat(s.townGrowth||[],s.annexes||[],s.scenery||[],s.serviceStation?[s.serviceStation]:[],s.hospital?[s.hospital]:[],s.terrain?.policeStation?[s.terrain.policeStation]:[],s.terrain?.fireStation?[s.terrain.fireStation]:[],s.serviceStation?.taxiParking?[s.serviceStation.taxiParking]:[]),s.townRoads||s.villageRoads||[]);
 }
 // Set obstacles before terrain: vegetation is generated once on entry.
 syncFreeTerrain(s,result,terrain);
 if(terrain&&s.obstacles)s.obstacles.terrain=s.terrain;
 freeView.policeStation?.syncLocks(s.cellLocks);
 const oldAircraft=s.aircraft||[];
 s.aircraft=(result.aircraft||[]).map(a=>{
  const old=oldAircraft.find(v=>v.id===a.id);
  if(old&&((a.spawnSeq??0)<(old.spawnSeq??0)||(a.explosionSeq??0)<(old.explosionSeq??0)))return old;
  const point=a.explosionPosition||a.position,own=previousVehicle===a.id;
  if(!initial&&old&&(a.explosionSeq||0)>(old.explosionSeq||0)&&Number.isFinite(a.explosionAge)&&a.explosionAge<2.5&&
     (own||Math.hypot(point[0]-player.x,point[2]-player.z)<100)){
   audio.play('explosion',own?null:point,0,1);
   const distance=Math.hypot(point[0]-player.x,point[1]-player.y,point[2]-player.z);
   if(distance<24)s.cameraImpact={at:performance.now(),strength:(1-distance/24)**2};
  }
  return a;
 });
 freeView.coast?.sync(s.aircraft,snapshotStart);
 freeView.roadWorks?.sync(result.maintenance,freeView.blastSerial);
 freeView.blastFires?.sync(result.blastFires,freeView.blastSerial);
 if(result.blastFires)s.incidents=result.blastFires;
 if(freeView.houseFires?.sync(result.houseFires,result.trafficTime,freeView.village.buildings,freeView.village.constructionRow))s.houseFires=result.houseFires;
 if(Array.isArray(result.houseActions)){
  s.houseActions=result.houseActions;
  freeView.village?.interior?.syncFurniture?.(s.houseActions);
 }
 if(Array.isArray(result.impacts))s.impacts=result.impacts;
 // Static decals require raycasts only on geometry/mark changes; late
 // imported models still get a retry so their marks eventually appear.
 if(initial||Object.hasOwn(result,'impacts')||Array.isArray(result.blocks)||Array.isArray(result.scenery)||
    (s.impacts?.length&&snapshotStart-(s.lastImpactCheck??-Infinity)>=1200)){
  s.lastImpactCheck=snapshotStart;
  freeView.syncImpactMarks(s.impacts||[],s.blocks,s.scenery||[]);
 }
 s.npcs=result.npcs||[];
 const nextShots=new Map();s.repairSounds??=new Map();
 for(const npc of s.npcs){
  if(npc.activity==='repair'&&Math.hypot(npc.position[0]-player.x,npc.position[2]-player.z)<25&&performance.now()-(s.repairSounds.get(npc.slot)||-Infinity)>850){
   s.repairSounds.set(npc.slot,performance.now());audio.play('repair-hammer',[npc.position[0],npc.position[1]+1,npc.position[2]],null,.35);
  }
  const sequence=npc.shot_seq||0;nextShots.set(npc.slot,sequence);
  if(!initial&&s.npcShots?.has(npc.slot)&&sequence>s.npcShots.get(npc.slot)&&npc.shot&&Math.hypot(npc.position[0]-player.x,npc.position[2]-player.z)<150){
   renderer.shot('pistol',npc.shot,freeView.effects,true);audio.play('shot',npc.shot.origin||npc.position,0);
  }
 }
 s.npcShots=nextShots;
 if(!initial&&Number.isSafeInteger(s.shotCursor))for(const event of result.shotEvents||[]){
  if(Number.isSafeInteger(event.seq)&&event.seq>s.shotCursor)playRemoteAttack(s,event);
 }
 s.shotCursor=Math.max(s.shotCursor||0,result.shotCursor||0);
 s.corpses=result.corpses||[];
 if(!initial){
  freeView.syncCabins(previousCars,s.vehicles,result.slot,player,snapshotStart);
  freeView.syncCabins(previousCars,s.serviceVehicles,result.slot,player,snapshotStart);
 }else if(s.vehicles.some(v=>v.takeover)){
  freeView.syncCabins(new Map(),s.vehicles,result.slot,player,snapshotStart);
 }
 freeView.sync([...s.peers.filter(p=>!p.vehicle),...s.npcs,...s.corpses]);s.lastOK=performance.now();freeView.syncClock(result.dayPhase,s.lastOK,result.weatherTime);
 freeView.traffic.setPredictionObstacles(freeObstacles(s),s.townRoads||s.villageRoads||[]);
 freeView.traffic.setPrediction(result.drivePrediction||null,s.lastOK);
 if(result.notice)$('notice').textContent=result.notice;
 if(initial||landed||vehicleChanged||seatChanged||snapshotStart-(s.hudAt??-Infinity)>=150){s.hudAt=snapshotStart;updateWorldStatus();updateFreeUI();}
 if(!initial){
  clientSnapshotApplyMs=performance.now()-snapshotStart;
  clientSnapshotApplyPeakMs=Math.max(clientSnapshotApplyPeakMs,clientSnapshotApplyMs);
  clientSnapshotApplyAt=performance.now();
  freePhasePeak('snapshot',snapshotStart);
 }
}
// Cases travel with full snapshots, independently of faster walking ACKs.
// Only a transition cancels controls. Countdown changes never restart input.
function syncPoliceCase(s,result){
 const next=result.policeCase,previous=s.policeCase;
 const stamp=result.positionSyncTime;
 if(Number.isFinite(stamp)){
  if(stamp<(s.policeStamp??-Infinity))return;
  s.policeStamp=stamp;
 }
 if(!next&&!previous)return;
 s.policeCase=next;
 if((next?.phase==='arrest')!==(previous?.phase==='arrest')){
  clearControls();stickId=null;s.walkTrail=null;s.controlKey=null;
  player.vy=player.jumpTime=0;
  if(next?.phase==='arrest'){
   equipped=freeHeld=reloadId=null;reloadLeft=0;renderer?.reload?.(0);updateAmmo();
   $('weaponstatus').textContent='Unbewaffnet';
  }
 }
 const panel=$('police-case');
 const stars=$('police-stars');
 if(!next){panel.hidden=true;if(stars)stars.hidden=true;return;}
 const {phase,reason,limit,speed,remaining,vehicle,stage,cell,searching,escaped,patrolCount,reinforcements}=next;
 if(!previous||phase!==previous.phase||stage!==previous.stage||cell!==previous.cell||vehicle!==previous.vehicle||reason!==previous.reason||
    limit!==previous.limit||speed!==previous.speed||next.stars!==previous.stars||searching!==previous.searching||escaped!==previous.escaped||
    patrolCount!==previous.patrolCount||reinforcements!==previous.reinforcements){
  const level=phase==='arrest'||phase==='released'?0:Math.min(5,Math.max(1,next.stars|0));
  if(stars){
   stars.hidden=!level;
   stars.dataset.level=String(level);
   stars.ariaLabel='Fahndungsstufe '+level+' von 5';
  }
  const multiple=phase==='wanted'&&patrolCount>1;
  const text=searching?[multiple?patrolCount+' Streifen suchen dich':'Polizei sucht dich','Bleib außer Sicht, bis die Fahndung endet.']:{
   stop:['Verkehrskontrolle','Abbremsen und anhalten.'],
   checking:['Kontrolle läuft',vehicle?'Fahrzeug stehen lassen.':'Bitte stehen bleiben.'],
   wanted:[multiple?patrolCount+' Streifen verfolgen dich':'Verfolgung aktiv',vehicle?'Anhalten, aussteigen und stehen bleiben.':'Bleib bei der Polizei stehen, um dich zu ergeben.'],
   arrest:({
    pickup:['Festgenommen','Eine Streife kommt, um dich abzuholen.'],
    escort:['Festgenommen','Du wirst zum Streifenwagen begleitet.'],
    boarding:['Einsteigen','Du nimmst auf der Rückbank Platz.'],
    drive:['Polizeitransport','Auf dem Weg zur Wache.'],
    arrival:['Polizeiwache','Die Streife prüft, welche Zelle frei ist.'],
    intake:['Polizeiwache','Du steigst mit der Polizei aus.'],
    booking:['Aufnahme','Du wirst in die Zelle begleitet.'],
    cell:['Zelle '+cell,'Die Tür öffnet sich nach Ablauf der Haftzeit.']
   })[stage]||['Festgenommen','Warte auf deine Freilassung.'],
   released:escaped?['Fahndung beendet','Du wirst nicht mehr verfolgt.']:['Freigegeben',vehicle?'Du kannst weiterfahren.':'Du kannst weitergehen.']
  }[phase];
  if(!text){panel.hidden=true;return;}
  panel.dataset.phase=phase;
  panel.dataset.search=searching?'yes':'no';
  $('police-title').textContent=text[0];
  $('police-action').textContent=text[1];
  $('police-reason').textContent=phase==='released'?'':reason||'';
  // Use the traffic-check detail line. Crews walking to their cars do
  // not count as additional patrols on the road until they have boarded.
  $('police-speed').textContent=phase==='wanted'&&reinforcements>0
   ?(reinforcements===1?'Verstärkung rückt aus':reinforcements+' Streifen rücken aus')
   :phase!=='released'&&Number.isFinite(speed)&&Number.isFinite(limit)?speed+' statt '+limit+' km/h':'';
  panel.hidden=false;
 }
 const clock=$('police-time'),value=remaining>0&&(searching||phase==='checking'||phase==='arrest')?Math.ceil(remaining)+' s':'';
 if(clock.textContent!==value)clock.textContent=value;
}
// All three paths (snapshot, walk and attack) install the same authoritative
// origin immediately. Ease only the visual offset, preserving the aim.
function applyFreePosition(s,r,smooth){
 const hit=r.correctionReason==='hit-impulse',old=s.presentationOffset||[0,0,0];
 const [x,y,z]=r.position,offset=[player.x-x+old[0],player.y-y+old[1],player.z-z+old[2]];
 s.presentationOffset=smooth&&Math.hypot(...offset)<(hit?2.7:.65)?offset:[0,0,0];
 Object.assign(player,{x,y,z,vy:0,jumpTime:0});s.walkTrail=null;
 if(!smooth||s.policeCase?.phase==='arrest')return;
 s.correctionReason=r.correctionReason||'authoritative-state';
 if(!hit){
  s.correctionCount=(s.correctionCount||0)+1;
  $('notice').textContent='Position korrigiert';
 }
}
// Acknowledge only observed, same-life server contacts. ACKs for an old
// pose must never authorize walking from a pre-impact position.
function receivePlayerImpact(s,r,initial=false){
 if(initial||r.life!==s.life){s.hitAck=r.hitSeq||0;s.cameraImpact=null;s.fireDamageUntil=0;freeView.localImpact=null;return;}
 if(!Number.isInteger(r.hitSeq)||r.hitSeq<=(s.hitAck||0))return;
 s.hitAck=r.hitSeq;
 // A burn has no ballistic impulse. Date the warning from the contact so
 // delayed or repeated packets never replay a flinch or a camera kick.
 if(r.hitZone==='fire'){
  if(Number.isFinite(r.hitAge)&&r.hitAge>=0&&r.hitAge<1.2){
   const at=performance.now()-r.hitAge*1000;
   s.fireDamageUntil=at+1200;
   if(r.hitAge<.55)freeView.localImpact={at,zone:'fire'};
  }
  return;
 }
 if(!(r.hitAge>=0&&r.hitAge<.55&&r.hitStrength>0&&Array.isArray(r.hitDirection)))return;
 const [x,y,z]=r.hitDirection,c=Math.cos(player.yaw),sn=Math.sin(player.yaw);
 const impact=freeView.localImpact={at:performance.now()-r.hitAge*1000,strength:r.hitStrength,zone:r.hitZone,
  wound:{weapon:r.hitWeapon,kind:r.hitWeapon==='launcher'?'blast':'shot',direction:[c*x-sn*z,y,sn*x+c*z]}};
 if(r.hitWeapon!=='launcher')s.cameraImpact=impact;
}
function applyHitCamera(s,eye,target,now){
 const impact=s.cameraImpact;if(!impact)return;
 const t=(now-impact.at)*.001;
 if(t>.39){s.cameraImpact=null;return;}
 if(t<0||globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
 // A short, damped jolt affects the camera only. Command yaw, pitch and
 // authoritative shot direction remain untouched.
 const dx=target[0]-eye[0],dz=target[2]-eye[2],range=Math.hypot(dx,dz);
 const amplitude=impact.strength*Math.exp(-t*10)*Math.min(1,t*75);
 const side=impact.wound?.direction?.[0]??Math.cos(62*t);
 target[0]-=dz*side*.021*amplitude;
 target[2]+=dx*side*.021*amplitude;
 target[1]+=range*.032*amplitude*Math.sin(t*46);
}
async function prepareWorldSnapshot(hall,signal,{assetPlan=false,onProgress}={}){
 return fetchWorldPreparation({lease:hall?.lease,headers:freeTextureHeaders(),signal,onProgress,assetPlan,priority:hall?'high':'low'});
}
async function preloadWorldInHotel(){
 if(!inSharedRoom()||studioOpen||worldBackgroundRequest||!backgroundAllowed()||performance.now()-worldBackgroundAt<30000)return;
 const controller=new AbortController(),profile=accountProfile;worldBackgroundRequest=controller;worldBackgroundAt=performance.now();
 try{const snapshot=await prepareWorldSnapshot(null,controller.signal,{assetPlan:true});if(inSharedRoom()&&!studioOpen&&profile===accountProfile&&backgroundAllowed())void worldPreloader.warmBackground(snapshot);}
 catch{}finally{if(worldBackgroundRequest===controller)worldBackgroundRequest=null;}
}
function prepareWorldView(snapshot,needs){
 const {world,nature}=worldPreloader.directories;
 rememberInteriorManifest(world);
 if(freeView)freeView.nature.prepareAssets(nature);
 else freeView=new FreeWorldView({deferModels:true,natureManifest:nature});
 // Model loaders must see the GPU preparation hook BEFORE sync starts
 // loading detached vehicle, building and actor originals.
 renderer.registerWorldAssetScene(freeView.scene);
 freeView.setPerformance(new WorldPerformance(renderer.quality==='1k'||mobile?1:2).profile);
 freeView.village.setModelPreparationRange(snapshot.spawn,needs.radius,needs.completeWorld);
 void freeView.village.loadModels(needs.world);
 const near=block=>{const {p,s}=freeBounds(block);return boundsDistance([p.map((v,i)=>v-s[i]/2),s],snapshot.spawn)<=needs.radius;};
 // Private uploaded models outside the entry area are left to the existing
 // live-world stream after joining. Already loaded originals stay resident.
 const blocks=snapshot.blocks.filter(b=>!b.model&&!b.texture||near(b)||freeView.models.entries.get('block-'+b.id)?.status==='ready');
 const scenery=snapshot.scenery.filter(r=>needs.completeWorld||r.kind!=='construction-site'||boundsDistance(r.bounds,snapshot.spawn)<=needs.publicRadius||freeView.village.constructionRow);
 freeView.setBlocks(blocks,snapshot.revision,loadFreeTexture,loadFreeModel);freeView.village.set(scenery,snapshot.villageRoads||[]);
 if(snapshot.constructionWork)freeView.syncConstructionWork(snapshot.constructionWork);
 const obstacles=blocks.concat(scenery,snapshot.serviceStation?[snapshot.serviceStation]:[],snapshot.hospital?[snapshot.hospital]:[],snapshot.terrain?.policeStation?[snapshot.terrain.policeStation]:[],snapshot.terrain?.fireStation?[snapshot.terrain.fireStation]:[],snapshot.serviceStation?.taxiParking?[snapshot.serviceStation.taxiParking]:[]);
 const streets=snapshot.townGrowth||snapshot.residentialParking?
  freeView.syncTownGrowth(snapshot.townGrowth||[],snapshot.villageRoads,snapshot.residentialParking,snapshot.annexes):snapshot.villageRoads;
 freeView.setVegetationObstacles(obstacles.concat(snapshot.townGrowth||[],snapshot.annexes||[]),streets||[]);freeView.setWeatherObstacles([]);
 syncFreeTerrain(worldPreparation,snapshot,selectFreeTerrain(snapshot));
 freeView.policeStation?.syncLocks(snapshot.cellLocks);
 freeView.roadWorks?.sync(snapshot.maintenance,freeView.blastSerial);
 const now=performance.now();
 freeView.traffic.sync(snapshot.vehicles||[],[],snapshot.trafficTime,now);freeView.traffic.signals.sync(snapshot.trafficSignals||[]);freeView.village.roads.setStreetObjects(snapshot.streetObjects||[]);freeView.setWorldDamage(snapshot.streetFurniture||{},snapshot.worldFractures||{});
 if(needs.service.some(k=>['fuel','workshop','tow-truck'].includes(k))||freeView.traffic.service.station)freeView.traffic.service.sync(snapshot.serviceStation,snapshot.towTruck,snapshot.trafficTime,now);
 freeView.traffic.syncParking(snapshot.serviceStation?.taxiParking||null);
 if(needs.service.some(k=>['hospital','ambulance'].includes(k))||freeView.traffic.medical.station)freeView.traffic.medical.sync(snapshot.hospital,snapshot.ambulance,snapshot.trafficTime,now);
 freeView.restingDebris?.sync(snapshot.settledDebris);
 freeView.syncBuildingRuins?.(snapshot.buildingRuins,snapshot.trafficTime,snapshot.buildingScars,snapshot.houseFires,snapshot.maintenance?.rebuild);
 freeView.sync([...(snapshot.peers||[]).filter(p=>!p.vehicle),...(snapshot.npcs||[]),...(snapshot.corpses||[])]);freeView.syncClock(snapshot.dayPhase,now,snapshot.weatherTime);
}
async function prepareFreeWorld(hall){
 worldBackgroundRequest?.abort();await worldPreloader.stopBackground();
 const profile=accountProfile;
 while(true){
  const controller=new AbortController();worldPreparation={hall,profile,controller,phase:'download'};
  worldLoading.open('Free World betreten',{cancel:()=>controller.abort(),trackTransfers:true});
  try{
   worldLoading.update({phase:'Startbereich wird ermittelt',detail:'Die Hotelsitzung bleibt verbunden.'});
   await nextPaint(controller.signal);
   const selection=foregroundPreloadOptions(mobile,navigator,modelTextureStats().enabled);
   const onProgress=p=>worldLoading.update(p);
   let snapshot=await prepareWorldSnapshot(hall,controller.signal,{assetPlan:selection.completeWorld,onProgress});
   if(lobbyState!==hall||accountProfile!==profile)throw abortError();
   let needs=worldAssetNeeds(snapshot,selection);const fullWorld=needs.fullWorld;worldPreparation.completeWorld=needs.completeWorld;
   const plan=await worldPreloader.plan(snapshot,{signal:controller.signal,...selection});
   await worldPreloader.download(plan,{signal:controller.signal,completeWorld:needs.completeWorld,onProgress:p=>worldLoading.download(p)});
   if(needs.completeWorld){
    worldLoading.update({phase:'Aktuelle Welt wird abgeglichen',detail:'Neue Objekte und aktuelle NPC-Positionen werden übernommen.'});
    snapshot=await prepareWorldSnapshot(hall,controller.signal,{onProgress});
    if(lobbyState!==hall||accountProfile!==profile)throw abortError();
    const previous=new Set(plan.map(a=>a.url));
    const extra=(await worldPreloader.plan(snapshot,{signal:controller.signal,...selection})).filter(a=>!previous.has(a.url));
    if(extra.length)await worldPreloader.download(extra,{signal:controller.signal,completeWorld:true,onProgress:p=>worldLoading.download(p)});
   }
   checkAbort(controller.signal);worldPreparation.phase='graphics';
   worldLoading.update({phase:'Free World wird aufgebaut',detail:'Gebäude, Fahrzeuge, Personen und Spielwelt werden vorbereitet'});
   await nextPaint(controller.signal);
   await renderer.waitForWorldPreparation(controller.signal);
   if(lobbyState!==hall||accountProfile!==profile)throw abortError();
   needs=worldAssetNeeds(snapshot,foregroundGraphicsOptions());
   prepareWorldView(snapshot,needs);
   await freeView.prepareSpawn({position:snapshot.spawn,needs,blocks:snapshot.blocks,signal:controller.signal,onProgress:p=>worldLoading.update(p)});
   const position=snapshot.spawn.map((v,i)=>v+(i===1?1.65:0)),yaw=snapshot.yaw||0;
   const prepareGraphics=()=>renderer.prepareWorld(freeView.scene,{position,target:[position[0]-Math.sin(yaw),position[1],position[2]-Math.cos(yaw)],signal:controller.signal,fullWorld,onProgress:p=>worldLoading.update(p)});
   if(fullWorld)await freeView.prepareResidentGraphics(snapshot.spawn,prepareGraphics);else await prepareGraphics();
   if(lobbyState!==hall||accountProfile!==profile)throw abortError();checkAbort(controller.signal);return;
  }catch(e){
   if(e.name==='AbortError'||lobbyState!==hall||accountProfile!==profile)throw abortError();
   if(e.status===401||e.status===409)throw e;
   const graphics=worldPreparation.phase==='graphics'&&!e.preloadRetryable;worldPreparation.phase='retry';
   if(!await worldLoading.retry(e,{retryLabel:graphics?'Spiel neu laden':'Erneut versuchen',signal:controller.signal}))throw abortError();
   if(graphics){location.reload();throw abortError();}
  }
 }
}
window.addEventListener('sl-account-change',()=>{worldBackgroundRequest?.abort();void worldPreloader.stopBackground();if(worldPreparation&&worldPreparation.profile!==accountProfile){worldPreparation.controller.abort();worldLoading.cancelAction?.();}});
window.addEventListener('pagehide',()=>{worldPreparation?.controller.abort();worldLoading.close();worldBackgroundRequest?.abort();void worldPreloader.stopBackground();});
function recoverWorldTransition(message){
 // Once the server has committed a world change, the previous lease is no
 // longer a safe rollback. Keep controls and rendering paused until a fresh
 // page restores the authoritative session; never expose a partial scene.
 worldTransitionRecovery=true;lobbyTransition=true;clearControls();
 worldLoading.open('Spielsitzung wiederherstellen');
 worldLoading.update({phase:'Spiel wird neu geladen',detail:message});
 location.reload();
}
async function enterFreeWorld(){
 if(!freeEnabled||!lobbyState||lobbyTransition||freeState)return;
 if(renderer.xrMode?.active){$('notice').textContent='Bitte VR beenden, um die Free World zu betreten.';return;}
 const hall=lobbyState;lobbyTransition=true;clearControls();
 let joined=false;
 try{
  await prepareFreeWorld(hall);
  worldPreparation.phase='joining';worldLoading.setCancel(null);worldLoading.update({phase:'Mit der Welt verbinden',detail:'Welt vorbereitet · Spielsitzung wird geöffnet'});
  // Stop renewals before the authoritative cross-world mutation. A late
  // corridor response must never move a successfully joined player back.
  while(hall.sending)await nextPaint(worldPreparation.controller.signal);
  const result=await freeRequest({action:'enter',lease:hall.lease});
  if(lobbyState!==hall)return;
  joined=true;
  lobbyState=null;resetHotelViews();renderer.lobby.clear();resetGreeting();chooseWeapon('none');
  resetRoomWindow(true);
  freePerf=new WorldPerformance(renderer.quality==='1k'||mobile?1:2);freeView.setPerformance(freePerf.profile);performanceHudAt=-Infinity;freePeaks={};clientSnapshotApplyMs=0;clientSnapshotApplyPeakMs=0;clientSnapshotApplyAt=-Infinity;clientPreviousFrameMs=0;clientPerfAt=-Infinity;clientPerfStallAt=-Infinity;
  freeState={lease:result.lease,life:0,blocks:[],peers:[],scenery:[],npcs:[],npcShots:new Map(),textures:[],revision:-1,online:1,hp:100,score:0,lastOK:performance.now(),pending:null,editing:false};
  freeHeld=null;freeSize=2;freeShape='cube';freeTexture=null;freeModelSource=null;freeLibrary=[];freeLibraryKey='';freeHintUntil=performance.now()+4000;freeNoticeUntil=0;freeLastNotice='';document.body.classList.remove('free-armed');
  document.body.classList.add('free-playing');$('free-hud').hidden=false;
  applyFreeSnapshot(freeState,result,true);
  // A slow first download may span an NPC shift change or another player's
  // arrival. Keep the overlay until the actual joined scene is reconciled.
  // Never send a second enter; the server grants a 150 s initial lease.
  if(worldPreparation.completeWorld){
   const snapshot={...result,spawn:result.position};
   const needs=worldAssetNeeds(snapshot,foregroundGraphicsOptions());
   freeView.village.setModelPreparationRange(snapshot.spawn,needs.radius,needs.completeWorld);
   void freeView.village.loadModels(needs.world);
   worldLoading.update({phase:'Aktuelle Spielwelt wird fertiggestellt',detail:'Letzte Änderungen seit der Vorbereitung'});
   await freeView.prepareSpawn({position:snapshot.spawn,needs,blocks:result.blocks,signal:worldPreparation.controller.signal,maxWaitMs:90000,onProgress:p=>worldLoading.update(p)});
   freeState.lastOK=performance.now();
  }
  audio.play('door');$('notice').textContent='Willkommen in der Free World';
 }catch(e){
  $('notice').textContent=e.name==='AbortError'?'Weltwechsel abgebrochen. Du bleibst im Hotel.':e.message||'Free World nicht erreichbar';
  if(joined||e.entryCommitted)recoverWorldTransition('Der Weltwechsel wurde bestätigt. Die Ansicht wird neu aufgebaut.');
  else if(e.status===401)recoverAccountSession(e);
  else if(worldPreparation?.phase==='joining'&&!joined&&(!e.status||e.status>=500)){
   // The server might already have accepted enter. Never repeat an
   // uncertain mutation against a possibly consumed corridor lease.
   worldTransitionRecovery=true;
   if(await worldLoading.retry(Error('Die Verbindung wurde beim Weltwechsel unterbrochen. Bitte das Spiel neu laden.'),{retryLabel:'Spiel neu laden',cancelLabel:null}))location.reload();
  }
 }
 finally{
  worldPreparation=null;lobbyTransition=worldTransitionRecovery;if(!worldTransitionRecovery)worldLoading.close();clearControls();framePacer.reset();
  if(!joined&&freeView&&!roomPreview){
   const view=freeView,clear=()=>{if(freeView===view&&!freeState&&!roomPreview&&!worldPreparation)view.clear();};
   if(renderer.worldWarmupPending)renderer.worldWarmupPending.then(clear,clear);else clear();
  }
 }
}
async function leaveFreeWorld(){
 const s=freeState;if(!s||lobbyTransition||s.editing)return;
 if(s.vehicle){$('notice').textContent='Bitte zuerst aus dem Fahrzeug aussteigen.';return;}
 lobbyTransition=true;clearControls();
 worldLoading.open('Zurück ins Hotel');worldLoading.update({phase:'Hotelflur wird verbunden',detail:'Deine Weltänderungen bleiben gespeichert.'});
 let left=false;
 try{
  await nextPaint();
  if(s.pending)await s.pending.catch(()=>{});if(s.walkPending)await s.walkPending.catch(()=>{});
  const result=await freeRequest({action:'leave',lease:s.lease});
  if(freeState!==s)return;
  left=true;
  chooseWeapon('none');freeState=null;audio.stopWeather();audio.stopEngine();audio.stopTraffic();freePerf=null;$('free-performance-hud').hidden=true;freeView?.clear();document.body.classList.remove('free-playing','free-armed','free-driving','free-notice');$('free-hud').hidden=true;
  lobbyState={slot:result.slot,lease:result.lease,online:result.online,capacity:result.capacity,lastOK:performance.now(),sending:false};
  resetHotelViews();renderer.lobby.restoreProjection();renderer.lobby.setOwn(result.slot,accountProfile);renderer.lobby.setRooms(result.rooms||[]);renderer.lobby.sync(result.peers||[]);renderer.lobby.syncNpc(result.npc);renderer.syncHallFacades(result.facades||[],result.slot,state);
  Object.assign(player,{x:result.position[0],y:0,z:result.position[2],yaw:result.yaw,pitch:0,vy:0,stance:'walk',eyeHeight:1.65});
  resetGreeting();updateWorldStatus();updateFreeUI();if(!$('phone').hidden)$('closephone').onclick();
  audio.play('door');$('notice').textContent='Zurück im Hotelflur';
 }catch(e){$('notice').textContent=e.message;if(left||e.status===401||e.status===409)recoverWorldTransition('Die Hotelsitzung wird wiederhergestellt.');}
 finally{lobbyTransition=worldTransitionRecovery;if(!worldTransitionRecovery)worldLoading.close();clearControls();framePacer.reset();}
}
function freeDriveInput(){
 if(!canPlay()||document.hidden||!document.hasFocus()||freeState?.editing||freeState?.transfer?.entering&&performance.now()-freeState.transfer.start<(freeState.transfer.takeover?freeState.transfer.duration:890))return [0,0];
 const clamp=x=>Math.max(-1,Math.min(1,x));
 return [clamp(Number(keys.has('KeyW'))-Number(keys.has('KeyS'))+touchMove[1]),clamp(Number(keys.has('KeyD'))-Number(keys.has('KeyA'))+touchMove[0])];
}
function freeHandbrake(){return !canPlay()||document.hidden||!document.hasFocus()||!!freeState?.editing||keys.has('Space');}
function freeArmInput(){const active=canPlay()&&!document.hidden&&document.hasFocus()&&!freeState?.editing;const axis=(a,b)=>active?Number(keys.has(a))-Number(keys.has(b)):0;return {arm:[axis('KeyR','KeyF'),axis('KeyT','KeyG'),axis('KeyY','KeyH')],bucketAction:active?(keys.has('KeyJ')?'dig':keys.has('KeyK')?'dump':keys.has('KeyL')?'interact':null):null};}
function freeDrivePayload(s){
 if(s.vehicleRole==='pilot'){
  const active=!s.editing&&canPlay()&&!document.hidden&&document.hasFocus();
  const lift=active?Number(keys.has('KeyR')||s.liftUp!=null)-Number(keys.has('KeyF')||s.liftDown!=null):0;
  return {drive:freeDriveInput(),lift};
 }
 // Preserve a tap while a steering request is in flight. It expires
 // locally instead of playing late after a long network interruption.
 const active=s.vehicleRole==='driver'&&!s.editing&&canPlay()&&!document.hidden&&document.hasFocus();
 const horn=active&&!!(s.hornInput||s.hornTapUntil&&s.hornTapUntil>performance.now());
 const water=active&&(keys.has('KeyF')||s.waterPointer!=null)&&s.vehicles?.some(v=>v.id===s.vehicle&&v.fireEngine);
 return {drive:freeDriveInput(),handbrake:freeHandbrake(),horn,...(water?{water:true}:{}),...(s.vehicle==='construction-excavator'?freeArmInput():{})};
}
function freeDriveCommand(s,payload=freeDrivePayload(s)){
 s.driveSeq=Math.max(s.driveSeq??0,s.driveAck??0)+1;
 const command={...payload,vehicleId:s.vehicle,driveSeq:s.driveSeq};
 if(payload.horn)s.hornTapUntil=0;
 // Only dispatched controls advance the sequence. Ordinary world snapshots
 // are read-only and cannot renew or overwrite the active driving command.
 s.controlKey=JSON.stringify([s.vehicle,s.life,payload]);s.controlSentAt=performance.now();
 s.controlLift=payload.lift||0;s.controlWater=!!payload.water;s.controlHandbrake=payload.handbrake;s.controlThrottle=payload.drive[0];
 s.controlPreviewKey=s.controlKey;
 freeView.traffic.setDriveInput(s.vehicle,command,s.controlSentAt);
 return command;
}
function recordWalkPoint(s){
 if(!s||s.vehicle||s.seat)return;
 const p=[player.x,player.y,player.z],trail=s.walkTrail??(s.walkTrail=[]),last=trail.at(-1);
 if(last&&Math.hypot(p[0]-last[0],p[1]-last[1],p[2]-last[2])<.00001)return;
 if(trail.length>=64){s.walkTrail=[p];return;}
 trail.push(p);
}
function freeMove(s){
 if(s.parachute)return {action:'update',lease:s.lease,revision:s.revision,life:s.life,hitAck:s.hitAck||0,glide:freeDriveInput()};
 const position=[player.x,player.y,player.z];
 let walkTrail;
 if(!s.vehicle&&!s.seat){
  recordWalkPoint(s);
  if(s.walkTrail?.length>1)walkTrail=s.walkTrail;
  s.walkTrail=[position];
 }else s.walkTrail=null;
 return {action:'update',lease:s.lease,revision:s.revision,life:s.life,hitAck:s.hitAck||0,position,yaw:player.yaw,stance:player.stance,weapon:s.vehicle?null:equipped,...(player.jumpTime&&!s.vehicle&&!s.seat?{jumpTime:player.jumpTime}:{}),...(walkTrail?{walkTrail}:{}),...(s.vehicle&&s.vehicleRole!=='passenger'?freeDriveCommand(s):{})};
}
function freeControlPoll(s,now){
 // A slow full snapshot must not hold the next steering or brake command.
 // One small request in flight, coalesce inputs to the newest key state.
 if(!s.vehicle||s.vehicleRole==='passenger'||s.policeCase?.phase==='arrest'||lobbyTransition)return;
 const payload=freeDrivePayload(s),key=JSON.stringify([s.vehicle,s.life,payload]);
 // Presentation reacts to the key edge even while a prior input awaits its
 // acknowledgement. The wire queue remains bounded to one fresh command.
 if(key!==s.controlPreviewKey){s.controlPreviewKey=key;freeView.traffic.setDriveInput(s.vehicle,payload,now);}
 if(s.controlPending)return;
 const interval=freeControlInterval(!canPlay()||document.hidden||!document.hasFocus()||studioOpen);
 if(key===s.controlKey&&now-(s.controlSentAt??-Infinity)<interval)return;
 // Analog sticks may change every rendered frame. Coalesce to at most 20Hz;
 // brake/release remains immediate, including tab blur and touch cancellation.
 const stop=s.controlLift&&!payload.lift||s.controlWater&&!payload.water||payload.handbrake&&!s.controlHandbrake||payload.drive[0]===0&&s.controlThrottle!==0;
 if(!stop&&now-(s.controlSentAt??-Infinity)<50)return;
 s.controlKey=key;s.controlSentAt=now;
 const started=performance.now(),p=freeRequest({action:'drive_input',queueDrive:true,lease:s.lease,life:s.life,shotCursor:s.shotCursor??0,...freeDriveCommand(s,payload)})
  .then(result=>{if(freeState===s){s.driveAck=Math.max(s.driveAck??-1,result.driveAck??-1);s.controlRtt=performance.now()-started;applyFreeRemoteShotEvents(s,result);}})
  .catch(()=>{if(freeState===s)s.controlErrors=(s.controlErrors||0)+1;})
  .finally(()=>{if(s.controlPending===p)s.controlPending=null;});
 s.controlPending=p;
}
async function freeVehicleAction(action){
 const s=freeState;if(!s||s.editing||!canPlay()||lobbyTransition||s.seat)return;
 const entering=action==='vehicle_enter'||action==='vehicle_ride',target=entering?freeVehicleTarget(s):null;
 if(entering&&!target||action==='vehicle_exit'&&!s.vehicle)return;
 s.editing=true;
 try{
  if(s.pending)await s.pending;if(s.walkPending)await s.walkPending;
  if(freeState!==s||!canPlay())return;
  const life=s.life;applyFreeSnapshot(s,await freeRequest(freeMove(s)));
  if(freeState!==s||s.life!==life||!canPlay())return;
  if(entering&&!s.vehicles.concat(s.serviceVehicles||[],s.aircraft||[]).some(v=>v.id===target.id))return; // Preserve the selected vehicle; the server validates current reach and occupancy.
  const reply=await freeRequest({action,lease:s.lease,revision:s.revision,life:s.life,...(target?{id:target.id}:{})});
  if(freeState!==s||s.life!==life)return;
  applyFreeSnapshot(s,reply);
  if(action==='vehicle_ride'&&ridingTaxi(s)){
   if(s.transfer)s.transfer.taxiMap=true;else openTaxiMap();
  }
 }catch(e){$('notice').textContent=e.message;if(e.status===401)location.reload();}
 finally{s.editing=false;}
}
// Follow the short arc around the actor, rather than flying through the
// car if the original camera faced backwards. Limit the interpolated boom
// against the same walls and terrain as the normal third-person cameras.
function cabinCamera(transfer,focus,eye,target,obstacles,terrain){
 const {from,yaw,side,anchor,long,t}=transfer;
 const mix=(a,b,w)=>a+(b-a)*w;
 const cos=Math.cos(yaw),sin=Math.sin(yaw);
 const pivot=[anchor[0]+side*.80*cos+long*sin,anchor[1]+1.03,anchor[2]-side*.80*sin+long*cos];
 const wide=[pivot[0]+side*3.58*cos+2.56*sin,pivot[1]+.89,pivot[2]-side*3.58*sin+2.56*cos];
 // Show the door side even when boarding from first person. Ease to
 // and from the normal cameras along a collision-tested orbit.
 const start=t<.44,view=start?from:{eye,target,focus};
 const u=Math.max(0,Math.min(1,start?1-t/.44:(t-.55)/.45));
 const w=view?u*u*(3-2*u):0;
 const a=wide.map((v,i)=>v-pivot[i]);
 let camera=wide;
 if(view&&w>0){
  const origin=view.focus||view.eye;
  const b=view.eye.map((v,i)=>v-origin[i]);
  const angle=Math.atan2(a[0],a[2]),change=view.focus?Math.atan2(b[0],b[2])-angle:0;
  // Keep the same side of an antipodal turn if the camera moves during
  // handoff. A first-person view has no boom, only a look direction.
  const prior=start?0:transfer.arc||0;
  const arc=prior+Math.atan2(Math.sin(change-prior),Math.cos(change-prior));
  if(!start)transfer.arc=arc;
  const azimuth=angle+w*arc;
  const radius=mix(Math.hypot(a[0],a[2]),Math.hypot(b[0],b[2]),w);
  for(let i=0;i<3;i++)pivot[i]=mix(pivot[i],origin[i],w);
  camera=[pivot[0]+Math.sin(azimuth)*radius,pivot[1]+mix(a[1],b[1],w),pivot[2]+Math.cos(azimuth)*radius];
 }
 const boom=camera.map((v,i)=>v-pivot[i]),len=Math.hypot(...boom);
 if(len>.1){
  const ray=boom.map(v=>v/len),hit=freeRay(pivot,ray,obstacles,len,false,terrain);
  if(hit)camera=pivot.map((v,i)=>v+ray[i]*Math.max(.1,hit.dist-.18));
 }
 // Interpolate the look offset relative to the final boom. Computing
 // it against the moving boom can flip the look by 180 degrees mid-turn.
 const dir=pivot.map((v,i)=>v-camera[i]),look=view?.target.map((v,i)=>v-view.eye[i])||dir;
 const center=view?.focus,heading=center?Math.atan2(center[0]-view.eye[0],center[2]-view.eye[2]):Math.atan2(-a[0],-a[2]);
 const delta=Math.atan2(look[0],look[2])-heading;
 const prev=start?0:transfer.turn||0;
 const turn=prev+Math.atan2(Math.sin(delta-prev),Math.cos(delta-prev));
 if(!start)transfer.turn=turn;
 const tilt=v=>Math.atan2(v[1],Math.hypot(v[0],v[2]));
 const pan=(center?Math.atan2(dir[0],dir[2]):heading)+w*turn;
 const pitch=mix(tilt(dir),tilt(look),w),horizontal=Math.cos(pitch);
 const forward=[Math.sin(pan)*horizontal,Math.sin(pitch),Math.cos(pan)*horizontal];
 for(let i=0;i<3;i++){eye[i]=camera[i];target[i]=eye[i]+forward[i];}
 transfer.hideActor=!!view&&!view.focus&&w>.88;
}
function freeWalkPoll(s,now){
 const interval=s.online>1||(s.walkTrail?.length??0)>1?50:250;
 if(s.walkPending||now-(s.lastWalkAt??-Infinity)<interval)return;
 s.lastWalkAt=now;
 const command=freeMove(s);command.action='walk_sync';command.shotCursor=s.shotCursor??0;
 const p=freeRequest(command).then(result=>{
  if(freeState!==s||lobbyTransition)return;
  if(result.resync||result.life!==s.life){s.lastPollAt=-Infinity;return;}
  applyFreeRemoteShotEvents(s,result);
  s.walkSamples=(s.walkSamples||0)+1;s.walkRtt=performance.now()-now;
  const fresh=!Number.isFinite(result.positionSyncTime)||result.positionSyncTime>=(s.lastPositionSyncTime??-Infinity);
  if(fresh&&Number.isFinite(result.positionSyncTime))s.lastPositionSyncTime=result.positionSyncTime;
  if(fresh&&result.hitSeq>0&&result.life===s.life)receivePlayerImpact(s,result);
  // Accepted movement is already simulated on the browser. Never reassign it
  // from an ordinary acknowledgement; correct only a genuinely rejected pose.
  if(fresh&&result.corrected)applyFreePosition(s,result,true);
  if(Number.isInteger(result.online))s.online=result.online;
  const poses=new Map((result.peers||[]).map(p=>[p.slot,p]));
  s.peers=(s.peers||[]).filter(p=>poses.has(p.slot)).map(p=>{const pose=poses.get(p.slot);return pose.life===p.life&&!(p.motionTime>pose.motionTime||p.motionTime===pose.motionTime&&p.serverTime>pose.serverTime)?{...p,...pose}:p;});
  freeView.syncRemotePlayers(s.peers.filter(p=>!p.vehicle));
 }).catch(e=>{
  if(freeState!==s)return;
  if(e.status===401){location.reload();return;}
  if(e.status===409)s.lastPollAt=-Infinity;
 }).finally(()=>{if(s.walkPending===p)s.walkPending=null;});
 s.walkPending=p;
}
function freePoll(){
 const s=freeState;if(!s||lobbyTransition)return;
 const now=performance.now();
 // The control heartbeat is independent of the snapshot deadline.
 freeControlPoll(s,now);
 if(s.editing)return;
 const detained=s.policeCase?.phase==='arrest';
 const idle=!canPlay(true)||!document.hasFocus()||studioOpen;
 const live=!detained&&!s.vehicle&&!s.parachute&&!s.seat&&!idle&&!document.hidden;
 // One latest movement request and one read-only world request in flight.
 // A slow world response no longer prevents dispatching the next live pose.
 if(live&&(!s.pending||s.pollObserving))freeWalkPoll(s,now);
 if(s.pending||(!live&&s.walkPending))return;
 const interval=freeSnapshotInterval(!!s.vehicle||!!s.parachute||detained&&s.policeCase.stage!=='cell',idle,document.hidden,FREE_LAYOUT.pollMilliseconds);
 if(now-(s.lastPollAt??-Infinity)<interval)return;
 const observing=detained||live||!!(s.vehicle&&s.vehicleRole!=='passenger');
 s.lastPollAt=now;s.pollObserving=observing;
 // A scenery response must never submit a second, possibly stale, driving input.
 const command=observing?{action:'observe',lease:s.lease,revision:s.revision,life:s.life}:freeMove(s);
 if(!live)s.lastWalkAt=now;
 const p=freeRequest(command).then(result=>applyFreeSnapshot(s,result,false,observing)).catch(e=>{
  if(freeState!==s)return;
  if(e.status===401||e.status===409||performance.now()-s.lastOK>FREE_LAYOUT.leaseSeconds*1000){location.reload();return;}
  $('notice').textContent='Free World: Verbindung wird wiederhergestellt';
 }).finally(()=>{if(s.pending===p){s.pending=null;s.pollObserving=false;}});
 s.pending=p;
}
async function freeEdit(op,weapon=null,mode='place'){
 const s=freeState,h=freeHeld;if(!s||!canPlay()||s.editing||lobbyTransition||s.vehicle||s.parachute||s.swimming||s.seat&&op!=='stand'&&op!=='furniture')return;
 if(op==='pulse'&&(!weapon||weapon!==equipped||h)||op==='place'&&!h||op==='repair'&&h)return;
 // A shot must not be held behind a heavy world snapshot or freeze walking.
 if(op==='pulse')return freePulse(weapon);
 // A reusable block is a construction tool, not the object to delete.
 // Capture the aimed block before awaiting a poll so a later mouse movement cannot delete another block.
 const buildingRemove=op==='remove'&&h?.kind==='block'&&!h.id;
 if(op==='remove'&&h&&!h.id&&!buildingRemove)return;
 const aimed=buildingRemove?freeTarget(true):null,aimedDoor=op==='door'&&!h?freeDoorTarget(s):null,aimedItem=(op==='sit'||op==='furniture')&&!h?freeFurnitureTarget(s):null,aimedLight=op==='light'&&!h?freeLightTarget(s):null,aimedWindow=op==='window'&&!h?freeWindowTarget(s):null;
 if(op==='door'&&!aimedDoor||(op==='sit'||op==='furniture')&&!aimedItem||op==='stand'&&!s.seat||op==='light'&&!aimedLight||op==='window'&&!aimedWindow)return;
 if(buildingRemove&&(!freeOwn(aimed)||aimed.model)){if(aimed)$('notice').textContent='Nur eigene Baublöcke können so entfernt werden.';return;}
 s.editing=true;
 try{
  if(s.pending)await s.pending;if(s.walkPending)await s.walkPending;
  if(freeState!==s||lobbyTransition||!canPlay())return;
  const life=s.life;
  applyFreeSnapshot(s,await freeRequest(freeMove(s)));
  if(freeState!==s||lobbyTransition||s.life!==life||!canPlay()||freeHeld!==h||(op==='pulse'&&weapon!==equipped))return;
  let extra={},action=op;
  if(op==='place'){
   const c=freeCandidate(h,mode);if(!c){$('notice').textContent='Kein freier Stellplatz';return;}
   extra={...c,texture:h.kind==='block'?h.texture||null:null};
   if(h.id){action='relocate';extra.id=h.id;extra.version=h.version;}else if(h.kind==='model')extra.sourceModel=h.source;
  }else if(op==='sit'||op==='furniture'){
   const item=freeFurnitureTarget(s);
   if(!item||item.id!==aimedItem.id||!!freeChairTarget(s,item)!==(op==='sit'))return;
   extra=op==='sit'?{id:item.id}:{id:item.id,direction:dir()};
  }else if(op==='stand'){
   if(!s.seat)return;
  }else if(op==='light'){
   const light=freeLightTarget(s);if(!light||light.id!==aimedLight.id)return;extra={id:light.id};
  }else if(op==='window'){
   const pane=freeWindowTarget(s);if(!pane||pane.id!==aimedWindow.id)return;extra={id:pane.id};
  }else if(op==='door'){
   const door=freeDoorTarget(s);if(!door||door.id!==aimedDoor.id)return;extra={id:door.id};
  }else if(op==='repair'){
   const car=freeVehicleTarget(s);
   if(vehicleNeedsRepair(car)&&Math.abs(car.speed)<.5){
    if(vehicleFireActive(car)){$('notice').textContent='Fahrzeug brennt – Abstand halten';return;}
    // An unoccupied service vehicle lives in its department, not in traffic.cars.
    if(!s.serviceVehicles?.includes(car))action='vehicle_repair';
    extra={id:car.id};
   }else{
    const b=freeRepairTarget(s,mode==='whole')||nearbyServiceRepair(s);if(!b)return;
    if(b.burning){$('notice').textContent='Gebäudebrand · Reparatur erst nach dem Löschen';return;}
    extra={id:b.id};
    if(b.kind==='building-part'||b.kind==='service-part')extra.whole=mode==='whole'||!!b.collapsed||!!b.scorched;else if(b.version!==undefined)extra.version=b.version;
   }
  }else if(op==='remove'){
   const b=buildingRemove?s.blocks.find(b=>b.id===aimed.id):h?.id?s.blocks.find(b=>b.id===h.id):freeTarget(true);
   if(!freeOwn(b))return;
   if(buildingRemove&&(b.model||b.version!==aimed.version)){ $('notice').textContent='Block wurde verändert. Bitte erneut anvisieren.';return; }
   extra={id:b.id,version:b.version};
  }
  const result=await freeRequest({action,lease:s.lease,revision:s.revision,life:s.life,...extra});
  if(freeState===s&&(op==='place'||op==='remove'&&h&&!buildingRemove))freeHeld=op==='place'&&h.kind==='block'&&!h.id?h:null;
  applyFreeSnapshot(s,result);
  audio.play('click');
 }catch(e){$('notice').textContent=e.message;if(e.status===401)location.reload();}
 finally{s.editing=false;}
}
// Reuse existing movement/control acknowledgements to deliver nearby
// multiplayer impacts; never add a second polling timer or replay old sounds.
function applyFreeRemoteShotEvents(s,result){
 const cursor=s.shotCursor??0;
 for(const event of result?.shotEvents||[]){
  if(!Number.isSafeInteger(event.seq)||event.seq<=cursor)continue;
  if(event.damage)applyFreeConfirmedShot(s,{...event.damage,victims:event.shot?.victims,age:event.age});
  playRemoteAttack(s,event);
 }
 if(Number.isSafeInteger(result?.shotCursor))s.shotCursor=Math.max(s.shotCursor??0,result.shotCursor);
}
// A compact, server-confirmed hit changes the visible world immediately.
// The next full world snapshot remains authoritative for all other players.
function applyFreeConfirmedShot(s,shot){
 if(!shot||!Number.isSafeInteger(shot.worldRevision))return;
 const revision=shot.worldRevision,d=shot.worldDamage,
  key=d?d.kind+':'+d.id+(d.kind==='building'?':'+d.index:''):null,
  order=Number.isSafeInteger(shot.eventSequence)?shot.eventSequence:revision;
 // NPC and car damage does not increment the static scenery revision.
 const scenery=!!shot.impactMark||!!shot.clearImpactTarget||
  ['building','service','block','tree','street','construction'].includes(d?.kind);
 if(scenery&&revision<=(s.revision??-1))return;
 if(!scenery&&Number.isSafeInteger(shot.eventSequence)&&shot.eventSequence<=(s.shotCursor??0))return;
 s.fastDamageRevision=Math.max(s.fastDamageRevision??-1,revision);
 s.fastDamageEntities??=new Map();
 const stale=key&&order<(s.fastDamageEntities.get(key)??-1);
 if(key&&!stale)s.fastDamageEntities.set(key,order);
 if(d&&!stale){
  if(d.kind==='building'){
   const row=s.scenery?.find(r=>r.id===d.id);
   if(row&&!freeView.village.applyPartDamage(d.id,d.index,d.stage,d.doorOpen)){
    row.damage??={};row.damage[d.index]=d.stage;
   }
  }else if(d.kind==='service'){
   const view=d.service==='hospital'?freeView.traffic.medical:freeView.traffic.service;
   view?.applyPartDamage(d.id,d.hp,d.stage,d.impact);
  }else if(d.kind==='block'){
   const block=s.blocks?.find(b=>b.id===d.id);
   if(block&&(d.version??0)>=(block.version??0)){
    Object.assign(block,{hp:d.hp,cell:d.cell,dims:d.dims,pose:d.pose,version:d.version});
    freeView.setBlocks(s.blocks,s.revision,loadFreeTexture,loadFreeModel);
   }
  }else if(d.kind==='tree'){
   const row=s.scenery?.find(r=>r.id===d.id);
   if(row&&s.treeSlots?.has(d.id)){
    const tree={...row,hp:d.hp};
    if(d.hp<=0){tree.fallYaw=d.fallYaw;tree.fallAge=d.fallAge;}
    applyTreeUpdates(s,[tree]);
   }else if(row){const fell=row.hp>0&&d.hp<=0;row.hp=d.hp;
    if(fell){row.fallYaw=d.fallYaw;row.fallAge=d.fallAge;
     freeView.village.forest.set(s.scenery.filter(r=>r.kind==='tree'));}
   }
  }else if(d.kind==='street'){
   // Do not mutate the last network baseline. One hit can destroy a
   // whole assembly, such as a hangar with separate wall and roof IDs.
   const damage={...s.streetDamage};
   for(const id of d.ids||[]){
    if(d.hp<100)damage[id]=d.hp;else delete damage[id];
   }
   if(d.hp<100)damage[d.id]=d.hp;else delete damage[d.id];
   s.streetDamage=damage;
   if(d.fracture||s.worldFractures?.[d.id]){
    const fractures={...s.worldFractures};
    if(d.fracture&&d.hp>0)fractures[d.id]=d.fracture;
    else delete fractures[d.id];
    // The old fixed grid cannot index newly separated pieces. Use local
    // rectangles until the next authoritative collision epoch arrives.
    if(d.fracture?.cuts?.length||s.worldFractures?.[d.id]?.cuts?.length)s.collisionPacket=null;
    s.worldFractures=fractures;
   }
   if(freeView.setWorldDamage?.(damage,s.worldFractures)){
    s.maskWorldDamage=true;
    rebuildFreeObstacles(s,true);
    freeView.setWeatherObstacles(s.obstacles);
    freeView.traffic.setPredictionObstacles(s.obstacles,s.townRoads||s.villageRoads||[]);
    s.lastPollAt=-Infinity;
   }
  }else if(d.kind==='construction'){
   const site=s.scenery?.find(r=>r.kind==='construction-site'),part=site?.parts?.find(p=>p.id===d.id);
   if(part){part.hp=d.hp;if(d.fallSign)part.fallSign=d.fallSign;freeView.village.setConstruction(site);}
  }else if(d.kind==='vehicle'){
   const car=s.vehicles?.find(v=>v.id===d.id);if(car){car.hp=d.hp;car.damage=d.damage;}
  }else if(d.kind==='serviceVehicle'){
   const medical=d.id==='ambulance',vehicle=medical?s.ambulance:s.towTruck;
   if(vehicle){vehicle.hp=d.hp;(medical?freeView.traffic.medical:freeView.traffic.service)?.updateVehicleDamage(vehicle);}
  }
 }
 if(!stale&&(shot.npcHit||shot.victims?.length)){
  let changedActor=false;
  const applyHit=hit=>{
   const npc=s.npcs?.find(n=>n.slot===hit.slot);
   if(!npc||npc.dead||hit.life!=null&&hit.life!==npc.life||(hit.hitSeq??0)<=(npc.hitSeq??0))return;
   const age=Math.max(0,shot.age||0);
   Object.assign(npc,{hp:hit.hp,hitSeq:hit.hitSeq,hitZone:hit.zone,hitAge:age,hitWeapon:hit.hitWeapon,
    hitDirection:hit.hitDirection,hitStrength:hit.hitStrength,hitDisplacement:hit.hitDisplacement});
   if(hit.wounds)npc.wounds=hit.wounds;
   if(hit.position?.length===3){
    npc.position=hit.position;
    if(hit.hitDisplacement?.some(Boolean)){
     npc.motionTrail=[];npc.moving=false;
     if(Number.isInteger(hit.motionReset))npc.motionReset=hit.motionReset;
    }
   }
   if(hit.dead)Object.assign(npc,{dead:true,deadAge:age,fatalHit:!!hit.fatalHit,weapon:null});
   changedActor=true;
  };
  if(shot.npcHit)applyHit(shot.npcHit);
  for(const victim of shot.victims||[])if(victim.kind==='npc')applyHit(victim);
  if(changedActor)freeView.sync([...(s.peers||[]).filter(p=>!p.vehicle),...s.npcs,...(s.corpses||[])]);
 }
 let changed=false;
 if(!stale&&shot.clearImpactTarget){s.impacts=(s.impacts||[]).filter(m=>m.target!==shot.clearImpactTarget);changed=true;}
 const mark=shot.impactMark;
 if(mark&&!stale&&!(s.impacts||[]).some(m=>m.id===mark.id)){
  s.impacts??=[];s.impacts.push(mark);s.impacts.sort((a,b)=>a.id-b.id);
  const target=s.impacts.filter(m=>m.target===mark.target);
  if(target.length>12){
   const old=new Set(target.slice(0,-12).map(m=>m.id));
   s.impacts=s.impacts.filter(m=>!old.has(m.id));
  }
  if(s.impacts.length>384)s.impacts=s.impacts.slice(-384);
  changed=true;
 }
 if(changed)freeView.syncImpactMarks(s.impacts||[],s.blocks||[],s.scenery||[]);
}
function meleeAttack(weapon){return weapon==='punch'||weapon==='kick';}
function playRemoteAttack(s,event){
 const {weapon,age=0,shot}=event;
 if(!shot?.origin||age>1.5||(!weaponIds.includes(weapon)&&!meleeAttack(weapon)))return;
 const origin=shot.origin,melee=meleeAttack(weapon);
 if(Math.hypot(origin[0]-player.x,origin[2]-player.z)>=(melee?22:150))return;
 const ray={...shot,age};
 renderer.shot(weapon,ray,freeView.effects,true);
 if(melee){if(age<.2)audio.play('swing',origin,weapon==='kick'?1:0);}
 else {Number.isInteger(event.slot)&&freeView.fireAvatar(weapon,shot.direction,event.slot,age);audio.play('shot',origin,weaponSoundVariant(weapon));}
 combatContact(s,weapon,ray,false);
}
function combatContact(s,weapon,shot,local){
 if(!shot.impact&&!shot.explosion&&!shot.pellets)return;
 if(local)freeView.effects.contact(weapon,shot);
 // A launcher ray only predicts the destination. Damage is decided at arrival.
 const blast=shot.explosion?.point;
 const avatar=!blast&&(shot.target==='avatar'||shot.npcHit||shot.playerHit||shot.victims?.length);
 if(!blast&&!shot.impact&&!avatar)return;
 const point=blast||shot.victims?.[0]?.point||shot.origin.map((v,i)=>v+shot.direction[i]*shot.distance);
 // Time a confirmed impact to the swing or projectile already in flight.
 // Never replay the attack or affect HP on the rendering client.
 const delay=(blast?shot.flight||0:weapon==='kick'?.31:weapon==='punch'?.14:0)-(shot.age||0);
 const impact=()=>{
  if(freeState!==s||lobbyTransition)return;
  if(blast){
   const distance=Math.hypot(point[0]-player.x,point[1]-(player.y||0)-1.5,point[2]-player.z);
   audio.play('explosion',point,0,1.15);
   if(distance<24&&delay>-.39)s.cameraImpact={at:performance.now()+Math.min(0,delay)*1000,strength:(1-distance/24)**2};
  }
  else if(avatar)audio.play('body-hit',point,weapon==='kick'?1:0);
  else audio.play('impact',point);
  if(local&&avatar){
   const cross=$('cross');
   cross.classList.add('hit-confirmed');
   clearTimeout(s.hitFlash);
   s.hitFlash=setTimeout(()=>cross.classList.remove('hit-confirmed'),145);
  }
 };
 if(delay>0)setTimeout(impact,1000*delay);else impact();
}
async function freePulse(weapon){
 const s=freeState,melee=meleeAttack(weapon);
 if(!s||(s.shotsInFlight||0)>=MAX_PENDING_SHOTS||s.editing||lobbyTransition||!canPlay()||s.vehicle||s.parachute||s.swimming||s.seat||freeHeld||
    !weapon||(melee?equipped||fireCooldown>0:weapon!==equipped||ammo[weapon]<=0))return false;
 const life=s.life;let muzzle=null;
 // Every edge captures its own authoritative direction and walking pose.
 // Keep the accepted M16 fire rate independent of the preceding impact's
 // network/database/geometry response, without unbounded socket requests.
 const command={...freeMove(s),action:'pulse',fast:true,direction:dir(),weapon,syncMove:true};
 s.shotsInFlight=(s.shotsInFlight||0)+1;
 s.shotsPeak=Math.max(s.shotsPeak||0,s.shotsInFlight);
 const started=performance.now();
 try{
  fireCooldown=Math.max(fireCooldown,FIRE_INTERVAL[weapon]);
  if(melee){
   renderer.melee(weapon);freeView.melee(weapon);
   audio.play('swing',null,weapon==='kick'?1:0);
  }else{
   // Local recoil starts now. Contacts and trajectories await confirmation.
   const origin=[command.position[0],command.position[1]+(command.stance==='crouch'?1.02:1.58),command.position[2]];
   muzzle=renderer.shot(weapon,{origin,direction:command.direction,
    distance:Math.min(FREE_LAYOUT.weaponReach?.[weapon]||80,80),impact:false},freeView.effects);
   freeView.fireAvatar(weapon,command.direction);
   audio.play('shot',null,weaponSoundVariant(weapon));
   ammo[weapon]--;updateAmmo();
  }
  $('cross').classList.add('pulse');setTimeout(()=>$('cross').classList.remove('pulse'),100);
  const result=await freeRequest(command);
  if(freeState!==s||lobbyTransition||s.life!==life)return true;
  s.shotRtt=performance.now()-started;
  if(Number.isFinite(result.shot?.serverMs))s.shotServerMs=result.shot.serverMs;
  if(Number.isFinite(result.shot?.rayMs))s.shotRayMs=result.shot.rayMs;
  const fresh=!Number.isFinite(result.positionSyncTime)||result.positionSyncTime>=(s.lastPositionSyncTime??-Infinity);
  if(fresh&&Number.isFinite(result.positionSyncTime))s.lastPositionSyncTime=result.positionSyncTime;
  if(fresh&&result.hitSeq>0&&result.life===s.life)receivePlayerImpact(s,result);
  if(fresh&&result.corrected)applyFreePosition(s,result,true);
  if(Number.isFinite(result.score))s.score=result.score;
  const visualStart=performance.now(),shot=result.shot&&{...result.shot,age:s.shotRtt/2000};
  if(shot&&weapon==='launcher'&&Array.isArray(muzzle))shot.source=muzzle;
  applyFreeConfirmedShot(s,shot);
  s.shotApplyMs=performance.now()-visualStart;
  if(result.shot?.worldDamage||result.shot?.impactMark)s.shotVisibleMs=performance.now()-started;
  if(shot)combatContact(s,weapon,shot,true);
  if(result.notice)$('notice').textContent=result.notice;
 }catch(e){
  if(freeState===s){
   // A definite 429/400 means the server did not fire. An unknown socket
   // timeout may have committed the shot: never blindly resend or refund it.
   if(!melee&&(e.status===429||e.status===400)&&!reloadId){ammo[weapon]=Math.min(clipSize[weapon],ammo[weapon]+1);updateAmmo();}
   // A rate cap is not a loading failure. Keep the HUD counter without
   // flashing the old misleading message during sustained automatic fire.
   if(e.status===429)s.shotRateLimited=(s.shotRateLimited||0)+1;
   else $('notice').textContent=e.message;
   if(e.status===401)location.reload();
   if(e.status===409)s.lastPollAt=-Infinity;
   s.shotErrors=(s.shotErrors||0)+1;
  }
 }finally{
  s.shotsInFlight=Math.max(0,(s.shotsInFlight||1)-1);
  if(!melee&&freeState===s&&equipped===weapon&&ammo[weapon]===0&&s.shotsInFlight===0)startReload(true);
 }
 return true;
}
function freeStrike(kind){
 if(!freeState||!meleeAttack(kind)||equipped||freeHeld||held||posture||lobbyState||busy||reloadId)return;
 void freePulse(kind);
}
function freePrimary(){
 if(freeState?.vehicle)return;
 if(freeHeld?.kind==='block')void freeEdit('place');
 else if(!freeHeld&&equipped)pressTrigger();
 else if(!freeHeld)freeStrike('punch');
}
function freeSecondary(){
 if(freeState?.vehicle)return;
 if(freeState?.seat){void freeEdit('furniture');return;}
 if(freeHeld?.kind==='block'&&!freeHeld.id)void freeEdit('remove');
 else if(freeHeld)void freeEdit('place');
 else if(!equipped)freeStrike('kick');
 else toggleScope();
}
function vehicleHintVisible(s,now){return !!s?.vehicle&&Number.isFinite(s.vehicleHintUntil)&&now<s.vehicleHintUntil;}
function changeView(){
 if(tacticalArena)return;
 if(posture||freeState?.parachute)return;setScopeZoom(false);
 if(freeState?.vehicle){first=!first;freeState.cameraDistance=null;freeState.lookPitch=Math.max(first?-1.25:-.3,Math.min(first?1.25:1,freeState.lookPitch||0));freeState.vehicleHintUntil=performance.now()+4000;}
 else{footCameraMode=first?1:footCameraMode===1?2:0;first=footCameraMode===0;footCameraDistance=null;}
}
function changeLook(dx,dy,sensitivity){
 const s=freeState;
 if(s?.vehicle||s?.parachute){const yaw=(s.lookYaw||0)-dx*sensitivity;s.lookYaw=Math.atan2(Math.sin(yaw),Math.cos(yaw));s.lookPitch=Math.max(first?-1.25:-.3,Math.min(first?1.25:1,(s.lookPitch||0)+dy*sensitivity));}
 else{player.yaw-=dx*sensitivity;player.pitch=Math.max(-1.5,Math.min(1.5,player.pitch+dy*sensitivity));}
}
function freeKey(code){
 if(freeState?.swimming)return !['KeyV','KeyI','KeyP'].includes(code);
 if(freeState?.parachute){
  if(code==='KeyC')freeState.lookYaw=freeState.lookPitch=0;
  return code!=='KeyP';
 }
 if(code==='KeyM'&&ridingTaxi()){openTaxiMap();return true;}
 if(code==='KeyG'&&!freeState?.vehicle&&freeVehicleTarget(freeState)?.taxiAvailable){void freeVehicleAction('vehicle_enter');return true;}
 if(freeState?.vehicle){
  if(code==='KeyC'){freeState.lookYaw=freeState.lookPitch=0;freeState.cameraDistance=null;return true;}
  if(code==='KeyH'){freeState.vehicleHintUntil=performance.now()+4000;return true;}
  if(code==='KeyX'){pressVehicleHorn();return true;}
  if(code==='KeyB'||code==='KeyN'){toggleVehicleSignal(code==='KeyB'?'light':'siren');return true;}
  if(!['KeyE','KeyV','KeyP','KeyI'].includes(code))return true;
 }
 if(code==='Digit4'){freeTakeBlock();return true;}
 if(code==='Digit5'||code==='Digit6'){chooseWeapon(code==='Digit5'?'shotgun':'launcher');return true;}
 const extra=Object.entries(EXTRA_WEAPONS).find(([,s])=>s.key!=null&&code==='Digit'+s.key);if(extra){chooseWeapon(extra[0]);return true;}
 if(code==='KeyJ'||code==='KeyK'){freeStrike(code==='KeyJ'?'punch':'kick');return true;}
 if(code==='Delete'){void freeEdit('remove');return true;}return false;}
function drivenVehicle(s){
 if(!s?.vehicle||s.vehicleRole!=='driver')return null;
 const service=s.vehicle==='ambulance'?s.ambulance:s.vehicle==='tow-service'?s.towTruck:null;
 const row=service||s.vehicles?.find(v=>v.id===s.vehicle);
 if(!row||row.id!==s.vehicle||service&&service.phase!=='manual'||(row.hp??100)<=0||row.fireRemaining!=null||
    row.towed||['burning','sinking','submerged','flooded','exploded'].includes(row.condition))return null;
 return row;
}
function clearVehicleHorn(s,cancelTap=true){
 if(!s)return;
 if(cancelTap)s.hornTapUntil=0;
 if(!s.hornInput)return;
 clearTimeout(s.hornInput.timer);s.hornInput=null;
 audio.setLocalHorn(null);
}
function pressVehicleHorn(pointer=null){
 const s=freeState,row=drivenVehicle(s);
 if(!row||s.editing||!canPlay()||document.hidden||!document.hasFocus())return false;
 const now=performance.now();
 const input=s.hornInput??={key:false,pointer:null};
 if(pointer!==null&&input.pointer!==null)return false;
 clearTimeout(input.timer);
 if(!input.key&&input.pointer===null){
  input.started=now;s.hornTapUntil=now+350;
  void audio.unlock();audio.setLocalHorn(row);
 }
 if(pointer===null)input.key=true;else input.pointer=pointer;
 freeControlPoll(s,now);
 return true;
}
function releaseVehicleHorn(pointer=null,cancelled=false){
 const s=freeState,input=s?.hornInput;
 if(!input||(pointer===null?!input.key:input.pointer!==pointer))return;
 if(pointer===null)input.key=false;else input.pointer=null;
 if(input.key||input.pointer!==null)return;
 const stop=()=>{
  if(freeState!==s||s.hornInput!==input)return;
  clearVehicleHorn(s,cancelled);freeControlPoll(s,performance.now());
 };
 // Keep very short taps audible. Holding X or the touch button sustains
 // the sound; a cancelled gesture must release immediately.
 const remaining=input.started+145-performance.now();
 if(cancelled||remaining<=0)stop();else input.timer=setTimeout(stop,remaining);
}
function signalVehicle(s,row=drivenVehicle(s)){
 return row&&(row.fireEngine||row.police||row.id==='ambulance'||row.id==='tow-service')?row:null;
}
function toggleVehicleSignal(action){
 const s=freeState,service=signalVehicle(s);
 if(!service||s.editing||lobbyTransition||!canPlay())return;
 const tow=service.id==='tow-service';
 if(tow&&action==='siren')return;
 const signal=action==='light'?(tow?'amberLight':'blueLight'):action;
 const {vehicle,life}=s;
 if(signal==='siren')void audio.unlock();
 // Serialize full snapshots with the previous poll and any other switch.
 // Steering still uses its own independent, high-priority input channel.
 const p=Promise.resolve(s.pending).then(async()=>{
  if(freeState!==s||s.vehicle!==vehicle||s.life!==life||lobbyTransition)return;
  const row=signalVehicle(s);if(!row)return;
  const reply=await freeRequest({action:'vehicle_signal',lease:s.lease,revision:s.revision,life,vehicle,signal,enabled:!row[signal]});
  if(freeState!==s||s.life!==life||s.vehicle!==vehicle)return;
  applyFreeSnapshot(s,reply,false,true);
  s.trafficAudioAt=-Infinity;
 }).catch(e=>{
  if(freeState!==s)return;
  $('notice').textContent=e.message;
  if(e.status===401)location.reload();
 }).finally(()=>{if(s.pending===p)s.pending=null;});
 s.pending=p;
}
let freeTextureKey='',freeLibraryKey='',freeModelUploading=false;
async function freeRefreshModelLibrary(){
 const s=freeState;if(!s)return;
 try{
  const result=await api('/api/room-models');if(freeState!==s)return;
  const rows=result.models||[],key=JSON.stringify(rows.map(r=>[r.id,r.name]));freeLibrary=rows;
  if(key!==freeLibraryKey){const select=$('free-model-select');select.replaceChildren(new Option('Modell auswählen',''));for(const r of rows)select.add(new Option(r.name,r.id));freeLibraryKey=key;}
  if(!rows.some(r=>r.id===freeModelSource))freeModelSource=null;
  $('free-model-select').value=freeModelSource||'';
 }catch(e){$('free-model-message').textContent=e.message;}
}
function updateNpcDialogue(){
 const box=$('npc-social-dialogue');let npc=null,best=4.5;
 if(freeState&&!freeState.vehicle&&canPlay()&&!studioOpen)for(const n of freeState.npcs||[]){
  if(!n.dialogue||n.hp<=0||Math.abs(n.position[1]-player.y)>=1.5)continue;
  const d=Math.hypot(n.position[0]-player.x,n.position[2]-player.z);
  if(d<best){best=d;npc=n;}
 }
 if(box.hidden!==!npc)box.hidden=!npc;
 if(npc&&box.textContent!==npc.dialogue)box.textContent=npc.dialogue;
}
function updateFreeStatus(s){
 const panel=$('free-hud'),detail=$('free-hud-detail');
 const dashboard=!!(s.vehicle&&s.dashboardActive);
 const car=s.vehicle&&(s.vehicles.find(v=>v.id===s.vehicle)||s.serviceVehicles?.find(v=>v.id===s.vehicle));
 const condition=car?vehicleConditionLabel(car):'';
 panel.classList.toggle('has-dashboard',dashboard);
 panel.classList.toggle('vehicle-warning',!!condition);
 const burned=!!s.fireDamageUntil&&!s.vehicle&&performance.now()<s.fireDamageUntil;
 panel.classList.toggle('fire-damage',burned);
 if(s.parachute){
  const floor=Math.max(terrainHeight(s.terrain,player.x,player.z),terrainWater(s.terrain,player.x,player.z));
  detail.textContent='Fallschirm · '+Math.max(0,Math.round(player.y-floor))+' m über Grund · '+s.hp+' HP';
  return;
 }
 if(s.vehicleRole==='pilot'){
  const a=s.aircraft.find(r=>r.id===s.vehicle);
  if(a){
   const [x,y,z]=a.position,agl=Math.max(0,y-Math.max(terrainHeight(s.terrain,x,z),terrainWater(s.terrain,x,z)));
   const action=a.grounded?(a.kind==='plane'&&a.speed<11?'Boden':'R · Abheben'):Math.round(agl)+' m über Grund';
   detail.textContent=Math.round(Math.abs(a.speed)*3.6)+' km/h · '+action+' · '+s.hp+' HP';
  }
  return;
 }
 if(!s.vehicle){detail.textContent=s.hp+' HP · '+(burned?'Feuerschaden':s.score+' Punkte');return;}
 const kind=car?.kind==='tank'?'TITAN X01':car?.fireEngine?'Löschfahrzeug':car?.police?'Streifenwagen':car?.kind==='excavator'?'Bagger':car?.kind==='ambulance'?'Krankenwagen':car?.kind==='tow-service'?'Abschleppwagen':'Auto';
 const signals=car?.id==='tow-service'?(car.amberLight?' · Warnlicht':''):
  (car?.blueLight?' · Blaulicht':'')+(car?.siren?' · Sirene':'');
 const status=kind+' '+(car?.hp??100)+'%'+signals+(car?.waterTarget?' · Wasser marsch':''),health=s.hp+' HP';
 if(dashboard){detail.textContent=status+' · '+health+(condition?'\n'+condition:'');return;}
 const gear=car?.gear===-1?'R':car?.gear>0?'D'+car.gear:'N';
 detail.textContent=Math.round(Math.abs(car?.speed||0)*3.6)+' km/h · '+gear+' · '+Math.round((car?.rpm||0)/100)*100+' U/min · '+
  status+(condition?' · '+condition:'')+' · '+health;
}
function updateVehicleGauge(pose,now){
 const s=freeState,gauge=$('vehicle-gauge');
 if(!s?.vehicle||s.vehicleRole==='pilot'){if(!gauge.hidden)gauge.hidden=true;return;}
 // Only hide the fallback when the rendered driver pose has live instruments.
 // View switches and a streamed cockpit becoming ready bypass the HUD timer.
 const dashboard=first&&s.vehicleRole!=='passenger'&&pose?.kind!=='excavator'&&pose?.dashboardActive===true;
 if(s.dashboardActive!==dashboard){s.dashboardActive=dashboard;updateFreeStatus(s);}
 else if(now-(s.gaugeAt??-Infinity)<75)return;
 s.gaugeAt=now;
 if(!pose&&!dashboard)pose=s.vehicles.find(v=>v.id===s.vehicle)||s.serviceVehicles?.find(v=>v.id===s.vehicle);
 const hidden=dashboard||!pose||!canPlay()||studioOpen;
 if(gauge.hidden!==hidden)gauge.hidden=hidden;
 if(hidden)return;
 const km=Math.round(Math.abs(pose.speed||0)*3.6),rpm=Math.max(0,Math.round((pose.rpm||0)/100)*100),gear=pose.gear===-1?'R':pose.gear>0?'D'+pose.gear:'N';
 const limit=pose.kind==='tank'?50:pose.kind==='excavator'?12:120;
 const label=$('vehicle-gauge-speed'),details=$('vehicle-gauge-info'),next=gear+' · '+rpm+' U/min'+(pose.kind==='excavator'?' · Schaufel '+Math.round((freeState.vehicles.find(v=>v.id===freeState.vehicle)?.bucketSoil||0)/48*100)+'%':'');
 if(label.textContent!==String(km)){label.textContent=String(km);gauge.style.setProperty('--speed-angle',Math.min(1,km/limit)*270+'deg');}
 if(details.textContent!==next)details.textContent=next;
}
function updateFreeUI(){
 const s=freeState;$('free-outside').hidden=!!s;$('free-tools').hidden=!s;$('free-inventory-items').hidden=!s;
 $('free-hud').hidden=!s||!$('phone').hidden||studioOpen;
 if(!s?.vehicle)$('vehicle-gauge').hidden=true;
 if(!s){$('police-case').hidden=true;return;}
 $('free-online').textContent=s.online+' Spieler';$('free-health-bar').style.width=Math.max(0,Math.min(100,s.hp))+'%';
 updateFreeStatus(s);document.body.classList.toggle('free-armed',!!equipped);
 // Cached opening hours, refreshed with the normal HUD cadence.
 const shops=s.cityLife?.shops||{},labels={'building-0-1':'Markt','building-1-1':'Café','harbor:2':'Buchladen','harbor:4':'Pizzeria','harbor:6':'Hafenmarkt'};
 let closest=null,closestDistance=9;
 const formatHour=h=>String(Math.floor(h)).padStart(2,'0')+':'+String(Math.round((h%1)*60)).padStart(2,'0');
 const hoursText=[];
 for(const [id,shop] of Object.entries(shops)){
  if(!labels[id]||!Array.isArray(shop.hours)||shop.hours.length!==2)continue;
  const label=labels[id]+' '+(shop.open?'geöffnet':'geschlossen');
  hoursText.push(label+' ('+shop.hours.map(formatHour).join('–')+' Uhr)');
  const door=s.scenery?.find(b=>b.id===id)?.door;
  const harbor=id.startsWith('harbor:')?s.terrain?.harbor?.buildings?.[Number(id.slice(7))]:null;
  if(door||harbor){
   const distance=harbor?Math.hypot(player.x-harbor.x-(harbor.shop?.doorX??(harbor.role==='pizzeria'?2.335:0)),player.z-harbor.z+harbor.d/2):Math.hypot(player.x-door.front,player.z-door.z);
   if(distance<closestDistance){closestDistance=distance;closest=label;}
  }
 }
 for(const park of s.parkRows||[]){const [[x,,z],[w,,d]]=park.bounds;const dist=Math.hypot(player.x-x-w/2,player.z-z-d/2);if(dist<closestDistance){closestDistance=dist;closest=park.label;}}
 for(const lot of [...(s.townGrowth||[]),...(s.annexes||[])]){
  const [[x,,z],[w,,d]]=lot.bounds,dist=Math.hypot(player.x-x-w/2,player.z-z-d/2);
  if(dist>=closestDistance)continue;
  const family=s.population?.families.find(f=>f.home===(lot.home||lot.id));
  const name=family?'Familie '+family.name:'Wohnhaus';
  closest=lot.phase==='done'?name:(lot.home?'Anbau':'Neubau')+' · '+townPhases[lot.phase];closestDistance=dist;
 }
 s.nearShop=closest;
 const cityTitle=[s.cityLife?.weekday,...hoursText].filter(Boolean).join(' · ');
 if($('free-time').title!==cityTitle)$('free-time').title=cityTitle;

 $('free-hud-size').textContent=s.swimming?(mobile?'Schwimmen · Sprint für mehr Tempo':'Schwimmen · Umschalt für mehr Tempo'):s.parachute?(mobile?'Mit Stick lenken':'A/D lenken · W/S gleiten und bremsen'):s.vehicleRole==='pilot'?(s.vehicle==='plane'?'Kleinflugzeug':'Helikopter'):freeHeld?freeHeld.name+' · '+freeHeldExtent().toFixed(2).replace('.',',')+' m':equipped?weaponNames[equipped]+' · '+(reloadId?'Lädt …':ammo[equipped]+' / '+clipSize[equipped]):'Unbewaffnet';
 $('free-size').value=String(freeSize);$('free-shape').value=freeShape;$('free-model-select').value=freeModelSource||'';
 $('free-model-take').disabled=!freeModelSource||s.editing||!!s.seat||!!s.vehicle||!!s.swimming||!!s.parachute||freeModelUploading;$('free-block-take').disabled=s.editing||!!s.seat||!!s.vehicle||!!s.swimming||!!s.parachute;
 const key=JSON.stringify(s.textures);if(key!==freeTextureKey){
  const select=$('free-texture-select');select.replaceChildren(new Option('Weiß / Standard',''));
  for(const t of s.textures)select.add(new Option(t.name,t.id));
  if(!s.textures.some(t=>t.id===freeTexture))freeTexture=null;
  freeTextureKey=key;
 }
 $('free-texture-select').value=freeTexture||'';
 $('free-texture-delete').disabled=!freeTexture||s.editing;
 $('free-texture-upload').disabled=s.editing;$('free-leave').disabled=s.editing||lobbyTransition;
 $('free-usage').textContent=s.blocks.filter(b=>b.ownerSlot===accountProfile?.slot).length+' / '+FREE_LAYOUT.maxOwned+' eigene Blöcke · '+s.blocks.length+' / '+FREE_LAYOUT.maxBlocks+' gesamt · '+s.textures.length+' / '+FREE_LAYOUT.maxOwnTextures+' Bilder';
}
function updateFreeHint(vr=false){
 const s=freeState;if(!s)return;
 const playing=canPlay()&&!vr,now=performance.now();
 const driver=drivenVehicle(s),service=signalVehicle(s,driver),tow=service?.id==='tow-service';
 for(const [id,key] of [['touchClimb','liftUp'],['touchDescend','liftDown']]){
  const button=$(id);
  button.hidden=s.vehicleRole!=='pilot';
  button.disabled=!playing||s.editing;
  if(button.hidden||button.disabled)s[key]=null;
  button.setAttribute('aria-pressed',String(s[key]!=null));
 }
 const lightButton=$('touchBlueLight'),sirenButton=$('touchSiren'),hornButton=$('touchHorn');
 if((!driver||!playing||s.editing)&&(s.hornInput||s.hornTapUntil))clearVehicleHorn(s);
 const waterButton=$('touchWater');
 waterButton.hidden=!driver?.fireEngine;waterButton.disabled=!playing||s.editing;
 if(waterButton.hidden||waterButton.disabled)s.waterPointer=null;
 waterButton.setAttribute('aria-pressed',String(!waterButton.hidden&&(s.waterPointer!=null||keys.has('KeyF'))));
 hornButton.hidden=!driver;hornButton.disabled=!playing||s.editing;
 hornButton.setAttribute('aria-pressed',String(!!s.hornInput));
 lightButton.hidden=!service;sirenButton.hidden=!service||tow;
 if(service){
  const label=tow?'Warnlicht':'Blaulicht';
  if(lightButton.textContent!==label)lightButton.textContent=label;
  lightButton.classList.toggle('amber',tow);
  lightButton.disabled=sirenButton.disabled=!playing||s.editing;
  lightButton.setAttribute('aria-pressed',String(!!(tow?service.amberLight:service.blueLight)));
  sirenButton.setAttribute('aria-pressed',String(!tow&&!!service.siren));
 }
 const msg=$('notice').textContent;if(msg!==freeLastNotice){freeLastNotice=msg;freeNoticeUntil=now+3500;}
 document.body.classList.toggle('free-notice',playing&&!!msg&&now<freeNoticeUntil);
 if(s.policeCase?.phase==='arrest'){
  $('interaction-prompt').hidden=true;$('cross').classList.remove('actionable');
  $('hint').textContent=$('police-action').textContent;
  return;
 }
 if(s.swimming){
  $('interaction-prompt').hidden=true;
  for(const id of ['touchRepair','touchFire','touchReload','touchJump','touchCrouch','touchSecondary','touchInteract'])$(id).disabled=true;
  $('touchSprint').disabled=!playing;
  $('touchSprint').setAttribute('aria-pressed',String(player.stance==='sprint'||touchSprint));
  $('cross').classList.toggle('actionable',false);
  $('hint').textContent=mobile?'Schwimmen · Mit dem Stick steuern':'Schwimmen · WASD bewegen · Umschalt schneller · V Ansicht';
  return;
 }
 if(s.parachute){
  $('interaction-prompt').hidden=true;
  for(const id of ['touchRepair','touchFire','touchReload','touchJump','touchSprint','touchCrouch','touchSecondary','touchInteract'])$(id).disabled=true;
  $('cross').classList.toggle('actionable',false);
  $('hint').textContent=mobile?'Fallschirm · Mit dem Stick lenken':'Fallschirm · A/D lenken · W/S schneller oder langsamer · C Blick zurücksetzen';
  return;
 }
 if(s.vehicle){
  $('interaction-prompt').hidden=!playing||(!vehicleHintVisible(s,now)&&s.vehicleRole!=='passenger');$('interaction-name').textContent=s.dashboardActive?'Fahrzeug · Cockpit':'Fahrzeug · '+Math.round(Math.abs(s.vehicles.find(v=>v.id===s.vehicle)?.speed||0)*3.6)+' km/h';
  $('interaction-actions').textContent=s.vehicles.find(v=>v.id===s.vehicle)?.kind==='excavator'?'W/S: Fahren · A/D: Drehen · X: Hupe · R/F: Arm · T/G: Stiel · Y/H: Schaufel · J: Graben · K: Abladen · L: Objekt bewegen · E: Aussteigen':'W: Gas · S: Bremsen / Rückwärts · A/D: Lenken · X: Hupe · Leertaste: Handbremse · W + Leertaste: Burnout im Stand · V: Innen-/GTA-Ansicht · Maus: Rundumblick · C: Zentrieren · E: Aussteigen';
  if(driver?.kind==='tank')$('interaction-actions').textContent='TITAN X01 · W/S Fahren · A/D Auf der Stelle drehen · V Lukensicht · X Hupe · E Aussteigen';
  else if(driver?.fireEngine)$('interaction-actions').textContent='F halten · Wasserwerfer nach vorn   B · Blaulicht   N · Sirene   X · Hupe   E · Aussteigen';
  else if(service)$('interaction-actions').textContent=(tow?'B · Warnlicht':'B · Blaulicht   N · Sirene')+'   X · Hupe   W/S · Fahren   A/D · Lenken   V · Ansicht   E · Aussteigen';
  if(service?.id==='ambulance'&&service.target!=null)$('interaction-actions').textContent='Patient an Bord · E · Aussteigen und Transport fortsetzen lassen';
  $('touchInteract').textContent='Aussteigen';$('touchInteract').disabled=!playing||s.editing;
  for(const id of ['touchRepair','touchFire','touchReload','touchJump','touchSprint','touchCrouch','touchSecondary'])$(id).disabled=true;
  $('touchSecondary').hidden=$('touchZoom').hidden=$('held-model-size').hidden=$('touchRotateLeft').hidden=$('touchRotateRight').hidden=true;
  if(s.vehicleRole==='pilot'){
   const plane=s.vehicle==='plane',flying=s.aircraft?.find(a=>a.id===s.vehicle)?.grounded===false;
   $('touchInteract').textContent=flying?'Abspringen':'Aussteigen';
   $('interaction-name').textContent=plane?'Kleinflugzeug · ab 40 km/h abheben':'Helikopter · Senkrechtstart';
   $('interaction-actions').textContent=mobile?'Steigen und Sinken halten · Steuerknüppel zum Fliegen':
    'W/S · '+(plane?'Gas und Bremse':'Vor und zurück')+'   A/D · Drehen   R/F · Steigen und Sinken   E · '+(flying?'Abspringen mit Fallschirm':'Im Stand aussteigen');
   $('cross').classList.toggle('actionable',false);
   $('hint').textContent='R/F · Steigen und Sinken   V · Ansicht   '+(flying?'E · Abspringen mit Fallschirm':'H · Steuerung');
   updateFreeUI();return;
  }
  if(s.vehicleRole==='passenger'){
   const bus=s.vehicles.find(v=>v.id===s.vehicle&&v.publicBus);
   $('interaction-name').textContent=bus?'Buslinie '+(bus.busLine||1)+' · Weiter: '+bus.busNextStop:ridingTaxi(s)?'Taxi · Fahrgast':'Beifahrer';
   $('interaction-actions').textContent=bus?(bus.busAtStop?'E · Hier aussteigen':'Nächste Haltestelle abwarten · V · Ansicht'):ridingTaxi(s)?'M · Ziel auf Karte wählen · V · Ansicht · E · Aussteigen':'V · Ansicht · Maus · Rundumblick · E · Aussteigen';
   if(bus)$('touchInteract').disabled=!playing||s.editing||(!bus.busAtStop&&bus.npc&&bus.hp>0&&!vehicleFireActive(bus));
   $('touchSecondary').hidden=!ridingTaxi(s);$('touchSecondary').disabled=!playing||s.editing;$('touchSecondary').textContent='Taxiziel';
  }
  $('cross').classList.toggle('actionable',false);$('hint').textContent=s.vehicleRole==='passenger'?'Mitfahren · V: Ansicht · E: Aussteigen'+(ridingTaxi(s)?' · M: Taxiziel':''):'Fahren · X: Hupe · V: Innen-/GTA-Ansicht · Maus/Touch: Rundumblick · C: Zentrieren · E: Aussteigen';updateFreeUI();return;
 }
 if(s.seat){
  const item=freeFurnitureTarget(s),use=furnitureHint(s,item);
  const title=homeUses[s.seat.type]?.[0]||'Stuhl';
  $('interaction-prompt').hidden=!playing;
  $('interaction-name').textContent=title+(s.seat.kind==='lie'?' · liegend':' · sitzend');
  $('interaction-actions').textContent='E · Aufstehen'+(use?' · '+(use.disabled?'':'F · ')+use.name+' · '+use.label:'');
  $('touchInteract').textContent='Aufstehen';$('touchInteract').disabled=!playing||s.editing;
  for(const id of ['touchRepair','touchFire','touchReload','touchJump','touchSprint','touchCrouch','touchSecondary'])$(id).disabled=true;
  $('touchSecondary').hidden=$('touchZoom').hidden=$('held-model-size').hidden=$('touchRotateLeft').hidden=$('touchRotateRight').hidden=true;
  if(use&&!use.disabled){
   $('touchSecondary').hidden=false;$('touchSecondary').disabled=!playing||s.editing;
   $('touchSecondary').textContent=use.label;
  }
  $('cross').classList.toggle('actionable',playing);$('hint').textContent='Free World · E: Aufstehen';updateFreeUI();return;
 }
 const vehicle=freeVehicleTarget(s),carFix=vehicleNeedsRepair(vehicle)&&!vehicleFireActive(vehicle)&&Math.abs(vehicle.speed)<.5;
 const h=freeHeld,exit=!h&&freeExitAt(playerEye(),dir(),s.streetDamage),gate=!h&&!exit&&freeSecretDoorAt(playerEye(),dir(),freeObstacles(s)),light=!h&&!exit&&!gate?freeLightTarget(s):null,door=!h&&!exit&&!gate&&!light?freeDoorTarget(s):null,pane=!h&&!exit&&!gate&&!light&&!door?freeWindowTarget(s):null,item=!h&&!exit&&!gate&&!light&&!door&&!pane?freeFurnitureTarget(s):null,use=furnitureHint(s,item),target=!h&&!exit&&!gate&&!light&&!door&&!pane&&!item?freeTarget(true):null,own=freeOwn(target),candidate=playing&&h?freeCandidate(h):null;
 const building=h?.kind==='block'&&!h.id,removeTarget=building?freeTarget(true):null,canRemove=building&&freeOwn(removeTarget)&&!removeTarget.model;
 const wholeFix=!h&&!exit&&!gate?freeRepairTarget(s,true):null,fix=['building-part','service-part'].includes(wholeFix?.kind)&&wholeFix.stage===0?null:wholeFix;
 const serviceFix=nearbyServiceRepair(s);
 const structureFix=['building-part','service-part'].includes(wholeFix?.kind)?wholeFix:null,streetFix=['street-furniture','world-part','construction-fence'].includes(wholeFix?.kind)?wholeFix:null;
 const noTarget=!h&&!exit&&!gate&&!light&&!door&&!pane&&!item&&!own&&!structureFix&&!streetFix&&!vehicle;
 const unavailable=noTarget&&(!serviceFix||serviceFix===s.ambulance)&&s.ambulance?.entryReason&&vehicleInReach(s.ambulance,player);
 const panel=$('interaction-prompt');panel.hidden=!playing||(noTarget&&!serviceFix&&!unavailable&&now>=freeHintUntil);
 $('held-model-size').hidden=!playing||!h;
 $('held-mount').hidden=h?.kind!=='model';$('held-mount').disabled=s.editing||h?.kind!=='model'||!freeCandidate(h,'wall');
 if(h){$('held-model-extent').textContent=freeHeldExtent().toFixed(2).replace('.',',')+' m';$('held-size-minus').disabled=s.editing||freeHeldExtent()<=(h.kind==='model'?.1:.5);$('held-size-plus').disabled=s.editing||freeHeldExtent()>=4;}
 $('touchRotateLeft').hidden=$('touchRotateRight').hidden=!h;
 $('touchZoom').hidden=equipped!=='rifle';$('touchZoom').disabled=!!reloadId;
 const bareHands=!h&&!equipped;
 $('touchSecondary').hidden=!h&&!bareHands;$('touchSecondary').textContent=bareHands?'Tritt':building?'Entfernen':'Ablegen';
 $('touchSecondary').disabled=!playing||s.editing||(!bareHands&&(building?!canRemove:!candidate));
 $('touchFire').disabled=!playing||s.editing||(h?.kind==='block'?!candidate:!!h||!!reloadId);
 $('touchFire').textContent=bareHands?'Schlag':h?.kind==='block'?'Setzen':'Feuer';
 $('touchInteract').disabled=!playing||(!exit&&!gate&&!light&&!door&&!pane&&!item&&!candidate&&!vehicle&&!(own&&target.hp>0))||s.editing||(!vehicle&&!!use?.disabled);$('touchInteract').textContent=exit?'Hotel':vehicle?(rideTarget(vehicle)?'Mitfahren':vehicle.npc?'Übernehmen':'Einsteigen'):gate?'Untersuchen':light?(light.on?'Licht aus':'Licht an'):door?(door.door.open?'Schließen':'Öffnen'):pane?(pane.open?'Schließen':'Öffnen'):item?use.label:h?'Abstellen':'Aufheben';
 const rebuild=structureFix?.collapsed&&!carFix,burning=structureFix?.burning;
 const repairLabel=rebuild?'Aufbauen':'Reparatur';
 if($('touchRepair').textContent!==repairLabel)$('touchRepair').textContent=repairLabel;
 $('touchRepair').disabled=!playing||s.editing||(!carFix&&(burning||!fix&&!serviceFix));$('touchReload').disabled=!equipped||!!reloadId;$('touchArsenal').disabled=false;$('touchArsenal').textContent='Inventar';
 $('touchJump').disabled=player.stance==='crouch';$('touchSprint').disabled=$('touchCrouch').disabled=!playing;
 $('touchSprint').setAttribute('aria-pressed',String(player.stance==='sprint'||touchSprint));$('touchCrouch').setAttribute('aria-pressed',String(player.stance==='crouch'||touchCrouch));
 $('interaction-name').textContent=exit?'Hotel Hafenblick':vehicle?((vehicle.kind==='tank'?'TITAN X01':vehicle.kind==='plane'?'Kleinflugzeug':vehicle.kind==='helicopter'?'Helikopter':vehicle.fireEngine?'Löschfahrzeug':vehicle.police?'Streifenwagen':vehicle.kind==='excavator'?'Bagger':vehicle.kind==='ambulance'?'Krankenwagen':vehicle.kind==='tow-service'?'Abschleppwagen':vehicle.publicBus?'Schulbus · Linie '+(vehicle.busLine||1):vehicle.kind==='taxi'?'Taxi':'Auto')+' · '+(vehicle.hp??100)+'%'+(vehicleConditionLabel(vehicle)?' · '+vehicleConditionLabel(vehicle):'')):gate?'Eingefrorene Tür':light?'Lichtschalter':door?(door.door.label||'Gebäudetür'):pane?'Fenster':item?use.name:h?(candidate?'Objekt abstellen':canRemove?'Eigenen Block entfernen':'Stellplatz blockiert'):streetFix?((streetFix.kind==='world-part'?'Objekt':streetFix.kind==='construction-fence'?'Bauzaun':streetFix.asset==='street-lamp'?'Laterne':'Ampel')+' · '+streetFix.hp+'%'):burning?'Gebäudebrand':rebuild?'Gebäude abgebrannt':structureFix?.scorched?'Brandschaden':structureFix?(structureFix.windowPane?'Fensterscheibe zerbrochen':structureFix.stage===4?'Gebäudeteil zerstört':structureFix.stage>0?'Gebäudeteil beschädigt':'Gebäude beschädigt'):own?(target.hp?'Eigenes Objekt':'Objekt zerstört'):'Free World';
 $('interaction-actions').textContent=exit?'E · Hotelflur betreten':vehicle?(vehicleFireActive(vehicle)?'Fahrzeug brennt – Abstand halten':(vehicle.hp??100)<=0?'Fahrzeug defekt · R: Reparieren':(rideTarget(vehicle)?(vehicle.publicBus?'E · Bus betreten · Weiter: '+vehicle.busNextStop:vehicle.taxiAvailable?'E · Taxi rufen / mitfahren · G · Übernehmen':'E · Mitfahren (bei Stillstand)'):Math.abs(vehicle.speed)>2.2?'Fahrzeug hält an …':vehicle.npc?'E · Fahrzeug übernehmen':'E · Einsteigen')+(carFix?' · R: Reparieren':'')):gate?'E · Untersuchen':light?(light.on?'E · Licht ausschalten':'E · Licht einschalten'):door?('E · '+(door.door.open?'Schließen':'Öffnen')+(!burning&&((door.damage?.[448]||0)>0||door.parts?.some(p=>p.doorLeaf&&p.id===fix?.id))?' · R: Reparieren':'')):pane?('E · '+(pane.open?'Fenster schließen':'Fenster öffnen')):item?((use.disabled?'':'E · ')+use.label)+(item.stage&&!burning?' · R: Reparieren':''):h?(building?'Linksklick: setzen · Rechtsklick: entfernen · +/−: Größe · Q/F: drehen · 0: abbrechen':(h.kind==='block'?'Linksklick/E: abstellen':'E: abstellen · B: Wand')+' · Q/F: drehen · +/−: Größe · 0: abbrechen'):streetFix?'R · Reparieren':burning?'Abstand halten · Auf die Feuerwehr warten':rebuild?(mobile?'Aufbauen':'R · Wiederaufbauen'):structureFix?.scorched?(mobile?'Reparatur':'R · Brandschaden beheben'):structureFix?(structureFix.windowPane?'R: Fensterscheibe reparieren · Shift+R: Gebäude wiederaufbauen':'R: Teil reparieren · Shift+R: Gebäude wiederaufbauen'):serviceFix?'R: Einsatzfahrzeug reparieren':own?(target.hp?'E · Aufheben · Entf · Entfernen'+(target.hp<100?' · R: Reparieren':''):'R · Reparieren · Entf · Entfernen'):'I · Inventar · 1–3 · Spielwaffen · 4 · Baublock';
 if(!exit&&vehicle?.id==='ambulance'&&vehicle.phase==='transport'){
  $('interaction-actions').textContent='E · Einsatz übernehmen · Patient an Bord'+(carFix?' · R · Reparieren':'');
  $('touchInteract').textContent='Übernehmen';
 }else if(unavailable){
  $('interaction-name').textContent='Krankenwagen'+(serviceFix?' · '+serviceFix.hp+'%':'');
  $('interaction-actions').textContent=serviceFix?.hp===0?'R · Krankenwagen reparieren':s.ambulance.entryReason+(serviceFix?' · R · Reparieren':'');
  $('touchInteract').textContent=serviceFix?.hp===0?'Defekt':'Belegt';
 }
 $('cross').classList.toggle('actionable',playing&&(exit||!!vehicle||gate||!!light||!!door||!!pane||!!item||!!candidate||own||canRemove||!!structureFix&&!burning||!!streetFix||!!serviceFix));
 $('hint').textContent='Free World · I: Inventar';updateFreeUI();
}
$('free-model-select').onchange=()=>{freeModelSource=$('free-model-select').value||null;freeHintUntil=performance.now()+4000;updateFreeUI();};
$('free-model-upload').onclick=async()=>{
 const s=freeState,file=$('free-model-file').files?.[0];if(!s||freeModelUploading||!file)return;
 freeModelUploading=true;$('free-model-upload').disabled=true;
 try{
  if(!file.name.toLowerCase().endsWith('.glb')||!file.size||file.size>16*1024*1024)throw Error('GLB bis 16 MiB auswählen');
  $('free-model-message').textContent='Modell wird privat gespeichert und geprüft …';
  const r=await fetch('/api/room-models/upload?name='+encodeURIComponent(file.name),{method:'POST',credentials:'same-origin',headers:{...freeTextureHeaders(),'Content-Type':'model/gltf-binary'},body:file});const result=await r.json();if(!r.ok)throw Error(result.error||'Import fehlgeschlagen');
  if(freeState!==s)return;freeModelSource=result.added;await freeRefreshModelLibrary();$('free-model-file').value='';$('free-model-message').textContent='Modell bereit. Mit Modell aufnehmen kannst du es vor dir platzieren und mit + / − skalieren.';updateFreeUI();
 }catch(e){$('free-model-message').textContent=e.message;}finally{freeModelUploading=false;$('free-model-upload').disabled=false;}
};
$('free-size').onchange=()=>{freeSize=Number($('free-size').value);updateFreeUI();};
$('free-shape').onchange=()=>{freeShape=$('free-shape').value;updateFreeUI();};
$('free-texture-select').onchange=()=>{freeTexture=$('free-texture-select').value||null;updateFreeUI();};
$('free-block-take').onclick=$('equip-block').onclick=freeTakeBlock;
$('free-model-take').onclick=freeTakeModel;
$('equip-block-settings').onclick=$('equip-models').onclick=()=>showPhonePage('free');
$('free-inventory').onclick=()=>showPhonePage('inventory');
$('free-leave').onclick=()=>void leaveFreeWorld();
$('free-texture-upload').onclick=async()=>{
 const s=freeState,file=$('free-texture-file').files[0];if(!s||s.editing||!file)return;
 s.editing=true;updateFreeUI();
 try{
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>8*1024*1024)throw Error('PNG, JPEG oder WebP bis 8 MiB auswählen');
  const bitmap=await createImageBitmap(file);
  let blob;
  try{
   const factor=Math.min(1,FREE_LAYOUT.textureSize/Math.max(bitmap.width,bitmap.height));
   const c=document.createElement('canvas');c.width=Math.max(1,Math.round(bitmap.width*factor));c.height=Math.max(1,Math.round(bitmap.height*factor));
   const ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(bitmap,0,0,c.width,c.height);
   blob=await new Promise(resolve=>c.toBlob(resolve,'image/jpeg',.82));
  }finally{bitmap.close?.();}
  if(!blob||blob.size>FREE_LAYOUT.textureBytes)throw Error('Bild konnte nicht auf 256 KiB verkleinert werden');
  if(freeState!==s)return;
  if(s.pending)await s.pending;if(s.walkPending)await s.walkPending;
  const r=await fetch('/api/free-world/texture?name='+encodeURIComponent(file.name.slice(0,64)),{method:'POST',cache:'no-store',credentials:'same-origin',headers:{...freeTextureHeaders(),'Content-Type':'image/jpeg','X-SecondLive-World-Lease':s.lease},body:blob});
  const j=await r.json();if(!r.ok)throw Error(j.error||'Texturimport fehlgeschlagen');
  if(freeState!==s)return;
  s.textures=j.textures;freeTexture=j.added;$('free-texture-file').value='';$('free-texture-message').textContent='Textur importiert und ausgewählt. Neue Blöcke verwenden dieses Bild.';
 }catch(e){$('free-texture-message').textContent=e.message;}
 finally{s.editing=false;updateFreeUI();}
};
$('free-texture-delete').onclick=async()=>{
 const s=freeState,id=freeTexture;if(!s||s.editing||!id)return;
 s.editing=true;updateFreeUI();
 try{if(s.pending)await s.pending;if(s.walkPending)await s.walkPending;const j=await freeRequest({action:'texture_delete',lease:s.lease,revision:s.revision,id});applyFreeSnapshot(s,j);$('free-texture-message').textContent='Textur gelöscht.';}
 catch(e){$('free-texture-message').textContent=e.message;}
 finally{s.editing=false;updateFreeUI();}
};
setInterval(freePoll,25);
window.addEventListener('pagehide',()=>{if(freeState)freeRequest({action:'abandon',lease:freeState.lease},true).catch(()=>{});});

/* User-owned GLB furnishings: upload, select, place and persist during gameplay. */
// Imported objects participate in the normal room rigid-body system.
// Server coordinates are a floor anchor for edited placement; a saved motion
// pose contains the exact centre and quaternion of a settled body.
function importedSavedBody(row,size){
 const q=row.pose?.q||yawQuat(row.rotation),p=row.pose?.p||[row.x,row.y+size[1]/2,row.z];
 return {p:[...p],q:[...q],v:[0,0,0]};
}
function syncRoomModelBodies(preserveId=null){
 const models=renderer.roomModels.physicsModels(),wanted=new Set(models.map(m=>m.row.id));
 for(const id of Object.keys(spec))if(spec[id].imported&&!wanted.has(id)){
  if(held===id)held=null;delete spec[id];delete bodies[id];delete state.objects[id];debris=debris.filter(d=>d.source!==id);
 }
 for(const {row,size} of models){
  const id=row.id,hp=row.hp??100,old=spec[id];
  // A preview is local to this grab and the revision it started with.
  // A remote edit must not silently overwrite or save a stale draft.
  if(held===id&&old&&(old.row.revision!==row.revision||!hp))held=null;
  const previewExtent=held===id&&hp>0?old?.previewExtent:undefined;
  const extent=previewExtent??row.extent;
  const s=size.map(v=>Math.max(.015,v*extent)),savedSize=size.map(v=>Math.max(.015,v*row.extent));
  const key=JSON.stringify([row.x,row.y,row.z,row.extent,row.rotation,row.pose,row.mount]);
  const saved=importedSavedBody(row,savedSize);
  // Our own hit/motion acknowledgements must not replace the live rigid body
  // and discard its velocity. External edits, resizes and repairs restore it.
  const preserve=id===preserveId&&old&&bodies[id]&&hp>0&&old.row.extent===row.extent&&JSON.stringify(old.row.mount)===JSON.stringify(row.mount);
  if(!old||!bodies[id]||(!preserve&&old.poseKey!==key)||(!state.objects[id]&&hp>0)||(held!==id&&old.previewExtent!==undefined))bodies[id]=saved;
  if(old&&state.objects[id]>0&&!hp){
   if(held===id)held=null;
   const b=bodies[id];
   for(let i=0;i<6;i++)debris.push({source:id,kind:'wallChip',variant:i,p:b.p.map((v,j)=>v+(Math.random()-.5)*s[j]*.35),s:s.map(v=>Math.max(.025,Math.min(.22,v*.18))),v:[(Math.random()-.5)*1.8,.6+Math.random(),(Math.random()-.5)*1.8],c:rgb('8b8377'),m:null,r:Math.random()*6});
  }
  if(old&&!state.objects[id]&&hp>0)debris=debris.filter(d=>d.source!==id);
  spec[id]={imported:true,row,mounted:!!row.mount,s,savedSize,extent,previewExtent,p:saved.p,max:100,c:'8b8377',poseKey:key,quiet:old?.poseKey===key?old.quiet||0:0};
  state.objects[id]=hp;
 }
}
function importedMotion(id,body=bodies[id]){
 const o=spec[id],p=body.p,q=body.q||[0,0,0,1],h=boundsSize(o.s,q)[1];
 if(![...p,...q].every(Number.isFinite)||Math.abs(p[0])>4.9||Math.abs(p[2])>4.9||p[1]<0||p[1]>2.95)return null;
 return {position:p.map(v=>Math.round(v*10000)/10000),quaternion:q.map(v=>Math.round(v*1000000)/1000000),base_y:Math.max(0,Math.min(2.75,p[1]-h/2))};
}
async function importedAction(op,id,extra={}){
 const o=spec[id];if(!o?.imported||roomModelBusy||!roomModelAllowed())return false;
 roomModelBusy=true;roomModelRevision++;
 try{
  let request={id,revision:o.row.revision};
  if(op==='place_object')request={...request,action:'place',x:extra.position[0],y:Math.max(0,extra.position[1]-o.s[1]/2),z:extra.position[2],extent:o.extent??o.row.extent,rotation:extra.rotation,solid:o.row.solid};
  else if(op==='mount_import')request={...request,action:'mount',wall:extra.wall,anchor:extra.anchor,size:o.s,extent:o.extent??o.row.extent,solid:o.row.solid};
  else if(op==='hit')request={...request,action:'hit',weapon:extra.weapon,...(o.mounted?{}:importedMotion(id)||{})};
  else if(op==='repair')request={...request,action:'repair'};
  else if(op==='drop_import'&&(o.extent??o.row.extent)!==o.row.extent){
   request={...request,action:'place',x:extra.position[0],y:extra.base_y,z:extra.position[2],extent:o.extent,rotation:heldAngle,solid:o.row.solid};
  }
  else if(op==='drop_import'||op==='motion')request={...request,action:'motion',...extra};
  else if(op==='hide')request={...request,action:'hide'};
  else return false;
  const result=await api('/api/room-models',request);
  if((op==='place_object'||op==='drop_import'||op==='mount_import')&&held===id){held=null;o.previewExtent=undefined;}
  applyRoomModelList(result);syncRoomModelBodies(op==='hit'||op==='motion'?id:null);
  if(op!=='motion')$('notice').textContent=op==='hit'?(state.objects[id]?'Modell beschädigt · '+state.objects[id]+' %':'Modell zerstört · R: reparieren'):op==='repair'?'Modell repariert':op==='hide'?'Modell zurück im Inventar':op==='drop_import'?'Modell losgelassen':op==='mount_import'?'Modell an der Wand befestigt und gespeichert':'Modell abgestellt und gespeichert';
  return true;
 }catch(e){
  $('notice').textContent=e.message;
  if(e.status===409)queueMicrotask(()=>refreshRoomModels().catch(()=>{}));
  return false;
 }finally{roomModelBusy=false;}
}
async function dropImported(){
 const id=held,o=spec[id];if(!o?.imported||!placementPoint(id))return;
 const q=yawQuat(heldAngle),p=heldPosition(id),s=turnedSize(o.s,heldAngle);
 if(!importedPlacementAllowed(o,p)){$('notice').textContent='Modell passt hier nicht vollständig hinein';return;}
 // Releasing at the carried height uses the existing collision-safe footprint.
 if(collisionRoom().some(x=>p.every((v,i)=>Math.abs(v-x.p[i])<(s[i]+x.s[i])/2-.018))||
 Object.entries(bodies).some(([k,x])=>k!==id&&state.objects[k]>0&&p.every((v,i)=>Math.abs(v-x.p[i])<(s[i]+boundsSize(spec[k].s,x.q)[i])/2-.018))){
  $('notice').textContent='Kein freier Platz zum Fallenlassen';return;
 }
 const motion=importedMotion(id,{p,q});if(!motion)return;
 if(await action('drop_import',id,null,motion))held=null;
}
// Match the live preview, collider and the server's conservative placement envelope.
function heldPosition(id){
 const o=spec[id],s=o.s,[x,z]=horizontalHold(id),floor=groundAt(x,z),d=dir(),dist=1.0+Math.hypot(s[0],s[2])*.52;
 const ceiling=o.imported?Math.min(2.85-s[1]/2,2.9-(o.extent??o.row.extent)+s[1]/2):2.85-s[1]/2;
 const y=movableDecor(id)?floor+s[1]/2:Math.min(ceiling,Math.max(floor+s[1]/2,player.y+1.2+d[1]*dist));
 return [x,y,z];
}
let importedSaveAt=0;
function saveSettledImports(dt,now){
 if(!roomModelAllowed()||busy||roomModelBusy||held||now<importedSaveAt)return;
 for(const [id,o] of Object.entries(spec)){
  if(!o.imported||!state.objects[id]||o.mounted)continue;
  const b=bodies[id],saved=importedSavedBody(o.row,o.s);
  if(b.p[1]<-1.5||b.p[1]>4.5||Math.abs(b.p[0])>5.2||Math.abs(b.p[2])>5.2){importedSaveAt=now+1200;void action('hide',id);return;}
  if(Math.hypot(...b.v)>.055||Math.hypot(...(b.angular||[0,0,0]))>.075){o.quiet=0;continue;}
  o.quiet=(o.quiet||0)+dt;
  const q=b.q||[0,0,0,1],dot=Math.abs(q.reduce((n,v,i)=>n+v*saved.q[i],0));
  if(o.quiet<.65||(Math.hypot(...b.p.map((v,i)=>v-saved.p[i]))<.035&&dot>.999))continue;
  const motion=importedMotion(id);if(!motion)continue;
  importedSaveAt=now+1200;o.quiet=0;void action('motion',id,null,motion);return;
 }
}
const ROOM_MODEL_MAX=16*1024*1024;
let roomModelRows=[],roomModelBusy=false,roomModelRevision=0,roomModelRefreshing=false,roomModelLimits={max_models:8,max_owner:64*1024*1024},roomModelListKey='';
const modelSelection=()=>$('room-model-select').value;
const selectedRoomModel=()=>roomModelRows.find(r=>r.id===modelSelection());
const roomModelAllowed=()=>!!(started&&accountProfile&&!lobbyState&&!freeState&&!lobbyTransition);
const modelHeaders=()=>protectedGame?{'X-SecondLive-Token':token}:{};
async function roomModelBytes(id,signal){
 const r=await fetch('/api/room-models/'+encodeURIComponent(id),{headers:modelHeaders(),signal});
 if(!r.ok)throw Error('Modelldatei nicht verfügbar (HTTP '+r.status+')');
 return r.arrayBuffer();
}
function modelFrontPlacement(player,extent){
 const margin=extent*Math.SQRT2/2+.04,limit=4.72-margin,dist=Math.max(1.5,extent*.75+.8);
 const clamp=v=>Math.round(Math.max(-limit,Math.min(limit,v))*100)/100;
 return {x:clamp(player.x-Math.sin(player.yaw)*dist),y:0,z:clamp(player.z-Math.cos(player.yaw)*dist),rotation:0,extent,solid:false};
}
function readRoomModelPlacement(){
 const fields=['x','y','z','extent','rotation'];
 return {...Object.fromEntries(fields.map(key=>[key,$('room-model-'+key).valueAsNumber])),solid:$('room-model-solid').checked};
}
function writeRoomModelPlacement(p){
 for(const key of ['x','y','z','extent','rotation'])$('room-model-'+key).value=String(p[key]);
 $('room-model-solid').checked=!!p.solid;
}
function fillRoomModelForm(){
 const row=selectedRoomModel();
 if(row)writeRoomModelPlacement(row.placed?row:{...modelFrontPlacement(player,row.extent),rotation:row.rotation,solid:row.solid});
 updateRoomModelUI();
}
function updateRoomModelUI(){
 const row=selectedRoomModel(),allowed=roomModelAllowed(),ready=allowed&&!roomModelBusy&&!busy&&!held;
 $('room-model-usage').textContent=roomModelRows.length+' / '+roomModelLimits.max_models+' Modelle · '+(roomModelRows.reduce((n,r)=>n+r.bytes,0)/1048576).toFixed(1)+' / '+Math.round(roomModelLimits.max_owner/1048576)+' MiB';
 $('room-model-login').hidden=allowed;
 $('room-model-file').disabled=!ready;
 $('room-model-upload').disabled=!ready||!$('room-model-file').files?.length;
 $('room-model-select').disabled=!ready||!roomModelRows.length;
 $('room-model-editor').hidden=!row;
 for(const id of ['x','y','z','extent','rotation','solid','front','save','hide','delete','retry','repair'])$('room-model-'+id).disabled=!ready||!row;
 $('room-model-hide').disabled=!ready||!row?.placed;
 $('room-model-repair').disabled=!ready||!row||(row.hp??100)===100;
 const entry=row?renderer?.roomModels?.status(row.id):null;
 $('room-model-retry').hidden=entry?.status!=='error';
 $('room-model-render').textContent=!row?'':!row.placed?'Im Inventar · noch nicht platziert':entry?.status==='ready'?((row.hp??100)>0?(row.mount?'An Wand befestigt':'Im Zimmer')+' · Zustand '+(row.hp??100)+' %':'Zerstört · Reparatur möglich'):entry?.status==='error'?'Darstellung fehlgeschlagen: '+entry.error:'3D-Modell wird geladen …';
}
function applyRoomModelList(data,prefer=null,fill=false){
 if(!Array.isArray(data.models))throw Error('Ungültige Modellliste');
 const prior=modelSelection();
 roomModelRows=data.models;
 roomModelLimits={max_models:data.max_models||8,max_owner:data.max_owner||64*1024*1024};
 renderer?.roomModels?.sync(roomModelRows,roomModelBytes);
 const key=JSON.stringify(roomModelRows.map(r=>[r.id,r.name,r.placed,r.hp]));
 if(key!==roomModelListKey||prefer){
  roomModelListKey=key;const select=$('room-model-select');select.replaceChildren();
  if(!roomModelRows.length){const opt=document.createElement('option');opt.value='';opt.textContent='Noch keine Modelle';select.append(opt);}
  for(const row of roomModelRows){const opt=document.createElement('option');opt.value=row.id;opt.textContent=row.name+((row.hp??100)===0?' · zerstört':row.placed?' · im Zimmer':' · Inventar');select.append(opt);}
  const wanted=prefer||prior;select.value=roomModelRows.some(r=>r.id===wanted)?wanted:(roomModelRows[0]?.id||'');
 }
 if(fill||prior!==modelSelection())fillRoomModelForm();else updateRoomModelUI();
}
async function refreshRoomModels(fill=false){
 if(!roomModelAllowed()||roomModelBusy||roomModelRefreshing){updateRoomModelUI();return;}
 const revision=roomModelRevision,profile=accountProfile;roomModelRefreshing=true;
 try{const data=await api('/api/room-models');if(revision===roomModelRevision&&profile===accountProfile)applyRoomModelList(data,null,fill);}
 finally{roomModelRefreshing=false;}
}
async function changeRoomModel(work){
 if(!roomModelAllowed()||roomModelBusy||busy||held)return;
 roomModelBusy=true;roomModelRevision++;updateRoomModelUI();
 try{await work();}catch(e){$('room-model-message').textContent=e.message;}
 finally{roomModelBusy=false;updateRoomModelUI();}
}
function modelDoesNotTrapPlayer(p){
 const margin=p.extent*Math.SQRT2/2+.30;
 return !p.solid||p.y>player.y+1.7||p.y+p.extent<player.y+.1||Math.abs(p.x-player.x)>margin||Math.abs(p.z-player.z)>margin;
}
async function persistRoomModel(row,p){
 if(!modelDoesNotTrapPlayer(p))throw Error('Zu nah an deinem Charakter – Modell weiter entfernt platzieren oder Kollision deaktivieren.');
 const result=await api('/api/room-models',{action:'place',id:row.id,...p});
 applyRoomModelList(result,row.id,true);
}
$('room-model-file').onchange=()=>updateRoomModelUI();
$('room-model-select').onchange=()=>fillRoomModelForm();
$('room-model-placement').onsubmit=e=>{e.preventDefault();$('room-model-save').click();};
$('room-model-upload').onclick=()=>changeRoomModel(async()=>{
 const file=$('room-model-file').files?.[0];
 if(!file||!file.name.toLowerCase().endsWith('.glb'))throw Error('Bitte eine GLB-Datei auswählen.');
 if(!file.size||file.size>ROOM_MODEL_MAX)throw Error('Die Datei darf maximal 16 MiB groß sein.');
 $('room-model-message').textContent='Datei wird hochgeladen und geprüft …';
 const response=await fetch('/api/room-models/upload?name='+encodeURIComponent(file.name),{method:'POST',headers:{...modelHeaders(),'Content-Type':'model/gltf-binary'},body:file});
 const result=await response.json();
 if(!response.ok)throw Error(result.error||'Upload fehlgeschlagen');
 $('room-model-file').value='';applyRoomModelList(result,result.added,true);
 const row=selectedRoomModel();
 if(row){
  try{await persistRoomModel(row,{...modelFrontPlacement(player,row.extent),solid:true});$('room-model-message').textContent='Importiert und vor dir platziert. Du kannst Größe und Position anpassen.';}
  catch(e){$('room-model-message').textContent='Importiert. Im Inventar gespeichert: '+e.message;}
 }
});
$('room-model-front').onclick=()=>changeRoomModel(async()=>{
 const row=selectedRoomModel();if(!row)return;
 const current=readRoomModelPlacement(),extent=current.extent;
 if(!Number.isFinite(extent)||extent<.1||extent>2.4)throw Error('Größe zwischen 0,1 und 2,4 m wählen.');
 const p={...modelFrontPlacement(player,extent),rotation:current.rotation,solid:current.solid};
 await persistRoomModel(row,p);$('room-model-message').textContent='Vor dir platziert.';
});
$('room-model-save').onclick=()=>changeRoomModel(async()=>{
 const row=selectedRoomModel();if(!row)return;
 if(!$('room-model-placement').reportValidity())return;
 await persistRoomModel(row,readRoomModelPlacement());$('room-model-message').textContent='Position, Größe und Drehung gespeichert.';
});
$('room-model-repair').onclick=()=>changeRoomModel(async()=>{
 const row=selectedRoomModel();if(!row)return;
 applyRoomModelList(await api('/api/room-models',{action:'repair',id:row.id,revision:row.revision}),row.id,true);
 $('room-model-message').textContent='Modell vollständig repariert.';
});
$('room-model-hide').onclick=()=>changeRoomModel(async()=>{
 const row=selectedRoomModel();if(!row)return;
 applyRoomModelList(await api('/api/room-models',{action:'hide',id:row.id}),row.id,true);
 $('room-model-message').textContent='Modell zurück ins Inventar gelegt.';
});
$('room-model-delete').onclick=()=>changeRoomModel(async()=>{
 const row=selectedRoomModel();if(!row||!confirm(row.name+' dauerhaft löschen?'))return;
 applyRoomModelList(await api('/api/room-models',{action:'delete',id:row.id}),null,true);
 $('room-model-message').textContent='Modell gelöscht.';
});
$('room-model-retry').onclick=()=>{const row=selectedRoomModel();if(row&&roomModelAllowed()){renderer.roomModels.retry(row.id);updateRoomModelUI();}};
setInterval(()=>{if(roomModelAllowed())refreshRoomModels().catch(()=>{});},6000);
setInterval(()=>{if(!$('phone').hidden&&!$('phone-page-models').hidden)updateRoomModelUI();},500);

$('phone-sound').onchange=()=>{audio.configure($('phone-sound').checked,Number($('phone-volume').value)/100);if(audio.enabled)void audio.unlock();updatePhone();};$('phone-volume').oninput=()=>{audio.configure($('phone-sound').checked,Number($('phone-volume').value)/100);$('phone-volume-label').textContent=$('phone-volume').value+' %';};$('phone-audio-test').onclick=async()=>{await audio.unlock();audio.play('phone');};
setInterval(()=>{if(!$('phone').hidden)updatePhone();},15000);
setInterval(()=>{if(!$('phone').hidden&&!$('phone-page-town').hidden)refreshNeighbourhood();},2500);
window.addEventListener('keydown',e=>{if(e.code==='Escape'&&!$('phone').hidden&&$('updater').hidden){$('closephone').onclick();}});
document.addEventListener('visibilitychange',()=>{if(document.hidden)audio.stopAll();});
$('restore-hotel').onclick=async()=>{if(lobbyState||freeState||lobbyTransition){$('notice').textContent='Bitte zuerst in dein Zimmer zurückkehren.';return;}if(busy||!confirm('Möbel auf Hotel-Standardpositionen zurücksetzen? Schäden und Fortschritt bleiben erhalten.'))return;if(posture&&!leavePosture())return;if(held){bodies[held]=savedBody(state,held);held=null;}if(await action('reset_hotel_layout',null,null,{confirm:true})){for(const id of Object.keys(spec))if(id!=='window'&&!spec[id].imported)bodies[id]=savedBody(state,id);const p=HOTEL_LAYOUT.spawn.p;player.x=p[0];player.y=0;player.z=p[2];player.vy=0;player.yaw=HOTEL_LAYOUT.spawn.yaw;player.pitch=0;updatePhone();}};
$('closephone').onclick=()=>{if(!started||studioOpen||!$('updater').hidden)return;void audio.unlock();showPhonePage('home');$('phone').hidden=true;clearControls();active=true;};$('refresh').onclick=async()=>{try{await refresh();$('notice').textContent='Weltstatus aktualisiert';updatePhone();}catch(e){$('notice').textContent=e.message;}};
canvas.onclick=()=>{if(!canPlay())return;void audio.unlock();if(mobile)return;if(document.pointerLockElement!==canvas){canvas.requestPointerLock?.()?.catch?.(()=>{});active=true;}};
canvas.addEventListener('pointerdown',e=>{if(!mobile&&e.button===0&&document.pointerLockElement===canvas&&canPlay()){if(freeState)freePrimary();else pressTrigger();}});
canvas.addEventListener('contextmenu',e=>{if(canPlay()&&!mobile)e.preventDefault();});
window.addEventListener('mousedown',e=>{if(e.button===2&&!tacticalArena&&!mobile&&document.pointerLockElement===canvas&&canPlay()){e.preventDefault();if(freeState)freeSecondary();else toggleScope();}});
window.addEventListener('wheel',e=>{
 if(!canPlay()||tacticalArena||lobbyState||freeState?.editing||freeState?.seat||freeState?.vehicle||lobbyTransition||renderer?.xrMode?.active||mobile||held||posture||!e.deltaY)return;
 const slot=wheelInventorySlot(equipped,freeHeld,!!freeState,e.deltaY);if(slot===null)return;
 e.preventDefault();
 const now=performance.now();if(now-lastWheel<140)return;lastWheel=now;
 if(slot==='block')freeTakeBlock();else chooseWeapon(slot);
},{passive:false});
window.addEventListener('pointerup',e=>{if(triggerPointer===null||triggerPointer===e.pointerId)releaseTrigger();});
window.addEventListener('pointercancel',releaseTrigger);
$('free-performance-toggle').onclick=togglePerformanceHud;
window.addEventListener('keydown',e=>{if(e.code==='F3'&&freeState){e.preventDefault();if(!e.repeat)togglePerformanceHud();return;}if(!canPlay())return;if(canPlay()&&(freeHeld||held&&spec[held]?.imported)&&(e.key==='+'||e.key==='-'||e.code==='NumpadAdd'||e.code==='NumpadSubtract')){e.preventDefault();if(!e.repeat)resizeHeld(e.key==='-'||e.code==='NumpadSubtract'?-1:1);return;}if(['Space','KeyW','KeyA','KeyS','KeyD','ShiftLeft','ShiftRight','ControlLeft','ControlRight','KeyC'].includes(e.code))e.preventDefault();keys.add(e.code);if(e.repeat)return;if(tacticalArena){if(e.code==='Digit1')tacticalArena.select('pistol');if(e.code==='Digit2'||e.code==='Digit3')tacticalArena.select('m16');if(e.code==='KeyR'||e.code==='KeyT')startReload();if(e.code==='KeyM')void leaveTactical();return;}if(freeState?.vehicle&&['KeyW','KeyA','KeyS','KeyD','Space','KeyR','KeyF','KeyT','KeyG','KeyY','KeyH','KeyJ','KeyK','KeyL'].includes(e.code))freeControlPoll(freeState,performance.now());if(freeState&&freeKey(e.code))return;if(e.code==='KeyE')interact();if(e.code==='KeyB')void mountHeld();if(e.code==='KeyQ')turnHeld(-90);if(e.code==='KeyF'){if(freeState?.seat)freeSecondary();else if(posture?.kind==='lie')secondaryInteraction();else turnHeld(90);}if(e.code==='KeyG'&&!posture)secondaryInteraction();if(e.code==='KeyV')changeView();if(e.code==='KeyP')phone();if(e.code==='KeyI')arsenal();if(e.code==='Digit1')chooseWeapon('pistol');if(e.code==='Digit2')chooseWeapon('rifle');if(e.code==='Digit3')chooseWeapon('m16');if(e.code==='Digit0')chooseWeapon('none');if(e.code==='KeyT')startReload();if(e.code==='KeyR')repair();});
for(const [id,delta] of [['held-size-minus',-1],['held-size-plus',1]])$(id).addEventListener('click',e=>{e.stopPropagation();resizeHeld(delta);});
$('held-mount').addEventListener('click',e=>{e.stopPropagation();void mountHeld();});
window.addEventListener('keyup',e=>{keys.delete(e.code);if(e.code==='KeyX')releaseVehicleHorn();if(freeState?.vehicle&&['KeyW','KeyA','KeyS','KeyD','Space','KeyR','KeyF','KeyT','KeyG','KeyY','KeyH','KeyJ','KeyK','KeyL'].includes(e.code))freeControlPoll(freeState,performance.now());});window.addEventListener('blur',()=>{keys.clear();if(tacticalArena)clearControls();});document.addEventListener('pointerlockchange',()=>{if(document.pointerLockElement!==canvas)clearControls();});document.addEventListener('mousemove',e=>{if(document.pointerLockElement===canvas&&canPlay()&&!posture?.sleeping){const sensitivity=scopeZoom ? .0012 : .003;changeLook(e.movementX,e.movementY,sensitivity);}});
function part(p,s,c,r=0,q=null){draw({p,s,c:rgb(c),r,q,m:mat(c)});}
function canPlay(viewOnly=false){return started&&active&&!lobbyTransition&&!tacticalLoading&&!$('tactical-select').open&&$('phone').hidden&&$('arsenal').hidden&&$('updater').hidden&&(viewOnly||freeState?.policeCase?.phase!=='arrest');}
function fire(ray=null){
  if(!canPlay()||lobbyState||lobbyTransition||posture||freeState?.seat||freeState?.vehicle||!equipped||busy||reloadId||fireCooldown>0)return false;
  const weapon=equipped;
  if(ammo[weapon]<=0){startReload(true);return false;}
  if(freeState){if(freeHeld||freeState.editing||(freeState.shotsInFlight||0)>=MAX_PENDING_SHOTS)return false;void freeEdit('pulse',weapon);return true;}
  const direction=ray?.direction||dir(),origin=ray?.origin||playerEye(),a=renderer.surfaceHit(origin,direction,held);
  ammo[weapon]--;fireCooldown=FIRE_INTERVAL[weapon];updateAmmo();
  renderer.shot(weapon,{origin,direction,distance:Math.min(8,a.dist),impact:a.dist<=8});
  audio.play('shot',null,weaponSoundVariant(weapon));if(a.dist<=8)audio.play('impact',origin.map((v,i)=>v+direction[i]*a.dist));
  $('cross').classList.add('pulse');setTimeout(()=>$('cross').classList.remove('pulse'),100);
  const extra={weapon};
  if(a.id&&state.objects[a.id]>0&&!movableDecor(a.id)){physicsWorld.impulse(a.id,direction,GAME_IMPULSE[weapon]);action('hit',a.id,a.mark,extra);}
  else if(WALLS[a.id])action('damage_wall',a.id,a.mark,extra);
  else if(DECOR_BOUNDS[a.id])action('damage_decor',a.id,a.mark,extra);
  else if(a.id?.startsWith('surface_'))action('mark_surface',a.id,a.mark,extra);
  else $('notice').textContent=a.dist<=8?'Oberfläche ohne Schadensspeicher':'Kein Objekt getroffen';
  if(ammo[weapon]===0)startReload(true);
  return true;
}
function repairTarget(ray=null,surface=null){
  const {origin,direction}=interactionRay(ray);surface=surface||interactionTarget(ray);const a=Object.entries(spec).some(([id,o])=>!o.decor&&state.objects[id]===0)?aim(ray):{id:null,dist:Infinity};let wall=null,dist=3;
  for(const [id,w] of Object.entries(WALLS)){if(!state.walls?.[id]?.some(c=>c[2]>=REMOVED))continue;const d=rayBox(origin,direction,w.p,w.s);if(d<dist&&d<=surface.dist+.01){dist=d;wall=id;}}
  for(const [id,original] of Object.entries(DECOR_BOUNDS)){
    if(!removed(id))continue;
    const o=decorBoundsAt(id,original);
    const p=movableDecor(id)?(state.placements?.[id]||spec[id].p):o.p,q=movableDecor(id)?yawQuat(state.rotations?.[id]||0):null;
    const d=rayBox(origin,direction,p,o.s,q);if(d<dist&&d<=surface.dist+.01){dist=d;wall=id;}
  }
  if(a.id&&!movableDecor(a.id)&&state.objects[a.id]===0&&a.dist<Math.min(3,dist)&&a.dist<=surface.dist+.01)return {id:a.id,op:'repair'};
  if(wall)return {id:wall,op:'repair_surface'};
  if(surface.id&&surface.dist<3)return {id:surface.id,op:surface.id.startsWith('surface_')?'repair_surface':'repair'};
  return null;
}
function repair(ray=null){if(tacticalArena)return;if(freeState){void freeEdit('repair',null,keys.has('ShiftLeft')||keys.has('ShiftRight')?'whole':'place');return;}
  if(!canPlay()||freeState||lobbyState||lobbyTransition||busy||held||posture)return;
  const target=repairTarget(ray);
  if(target&&damaged(target.id))action(target.op,target.id);
}
$('mode').onclick=()=>setMode(!mobile);setMode(mobile);
const stick=$('stick');let stickId=null;function moveStick(e){let r=stick.getBoundingClientRect(),x=(e.clientX-r.left-r.width/2)/(r.width*.36),y=(e.clientY-r.top-r.height/2)/(r.height*.36),l=Math.max(1,Math.hypot(x,y));touchMove=[x/l,-y/l];stick.style.setProperty('--jx',`${x/l*33}px`);stick.style.setProperty('--jy',`${y/l*33}px`);}stick.addEventListener('pointerdown',e=>{if(!canPlay()||stickId!==null)return;e.preventDefault();stickId=e.pointerId;stick.setPointerCapture(e.pointerId);moveStick(e);});stick.addEventListener('pointermove',e=>{if(e.pointerId===stickId&&canPlay())moveStick(e);});for(const n of ['pointerup','pointercancel','lostpointercapture'])stick.addEventListener(n,e=>{if(e.pointerId===stickId){stickId=null;touchMove=[0,0];stick.style.setProperty('--jx','0px');stick.style.setProperty('--jy','0px');}});
canvas.addEventListener('pointerdown',e=>{if(!canPlay()||posture?.sleeping||(!mobile&&document.pointerLockElement===canvas))return;if(look)return;look={id:e.pointerId,x:e.clientX,y:e.clientY};canvas.setPointerCapture(e.pointerId);});canvas.addEventListener('pointermove',e=>{if(!look||look.id!==e.pointerId||!canPlay()||posture?.sleeping)return;const sensitivity=scopeZoom ? .002 : .005;changeLook(e.clientX-look.x,e.clientY-look.y,sensitivity);look.x=e.clientX;look.y=e.clientY;});for(const n of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(n,e=>{if(look?.id===e.pointerId)look=null;});
for(const [id,fn] of [['touchInteract',interact],['touchBlueLight',()=>toggleVehicleSignal('light')],['touchSiren',()=>toggleVehicleSignal('siren')],['touchSecondary',()=>{if(ridingTaxi())openTaxiMap();else if(freeState)freeSecondary();else secondaryInteraction();}],['touchZoom',toggleScope],['touchRotateLeft',()=>turnHeld(-90)],['touchRotateRight',()=>turnHeld(90)],['touchReload',startReload],['touchRepair',()=>repair()],['touchView',changeView],['touchPhone',phone],['touchArsenal',arsenal],['touchSprint',()=>{if(!posture&&!held&&!scopeZoom){touchSprint=!touchSprint;if(touchSprint)touchCrouch=false;}}],['touchCrouch',()=>{if(!posture){touchCrouch=!touchCrouch;if(touchCrouch)touchSprint=false;}}],['touchJump',()=>{if(tacticalArena){const p=tacticalArena.player;if(p.hp>0&&p.y===0&&!p.crouch)p.vy=3.5;return;}if(!posture&&!freeState?.swimming&&player.stance!=='crouch'&&!wantsCrouch()&&Math.abs(player.y-groundAt(player.x,player.z))<1e-5)player.vy=4.2;}]])$(id).addEventListener('pointerdown',e=>{e.preventDefault();if(canPlay())fn();});
for(const [id,key] of [['touchClimb','liftUp'],['touchDescend','liftDown']]){
 const button=$(id);
 button.addEventListener('pointerdown',e=>{
  e.preventDefault();
  const s=freeState;
  if(s?.vehicleRole!=='pilot'||!canPlay()||s.editing)return;
  button.setPointerCapture(e.pointerId);s[key]=e.pointerId;
  freeControlPoll(s,performance.now());
 });
 for(const event of ['pointerup','pointercancel','lostpointercapture']){
  button.addEventListener(event,e=>{
   if(freeState?.[key]!==e.pointerId)return;
   freeState[key]=null;freeControlPoll(freeState,performance.now());
  });
 }
}
const waterButton=$('touchWater');
waterButton.addEventListener('pointerdown',e=>{
 e.preventDefault();
 const s=freeState;
 if(!drivenVehicle(s)?.fireEngine||!canPlay()||s.editing||s.waterPointer!=null)return;
 waterButton.setPointerCapture(e.pointerId);s.waterPointer=e.pointerId;
 void audio.unlock();freeControlPoll(s,performance.now());
});
for(const event of ['pointerup','pointercancel','lostpointercapture']){
 waterButton.addEventListener(event,e=>{
  if(freeState?.waterPointer!==e.pointerId)return;
  freeState.waterPointer=null;freeControlPoll(freeState,performance.now());
 });
}
const hornButton=$('touchHorn');
hornButton.addEventListener('pointerdown',e=>{
 e.preventDefault();
 if(pressVehicleHorn(e.pointerId))hornButton.setPointerCapture(e.pointerId);
});
for(const event of ['pointerup','pointercancel','lostpointercapture']){
 hornButton.addEventListener(event,e=>releaseVehicleHorn(e.pointerId,event!=='pointerup'));
}
const fireButton=$('touchFire');fireButton.addEventListener('pointerdown',e=>{e.preventDefault();if(!canPlay()||triggerPointer!==null)return;void audio.unlock();if(freeState)freePrimary();else pressTrigger();if(triggerHeld){triggerPointer=e.pointerId;fireButton.setPointerCapture?.(e.pointerId);}});
for(const event of ['pointerup','pointercancel','lostpointercapture'])fireButton.addEventListener(event,e=>{if(triggerPointer===e.pointerId)releaseTrigger();});
function refreshPresentationActivity(){
 framePacer.reset();
 if(freeState){
  freeState.lastPollAt=-Infinity;
  // Request the current braking controls immediately on blur/hide.
  // Sequence numbers and the existing stale-input brake protect against
  // queued requests and browsers throttling background timers.
  freeControlPoll(freeState,performance.now());
 }
 if(lobbyState)lobbyState.lastPollAt=-Infinity;
}
window.addEventListener('blur',()=>{clearControls();audio.stopAll();refreshPresentationActivity();});
window.addEventListener('focus',refreshPresentationActivity);
document.addEventListener('visibilitychange',()=>{
 if(document.hidden){clearControls();audio.stopAll();}
 refreshPresentationActivity();
});

// The HUD map is a local 2D projection of the actual game layout, not a second
// WebGL scene. Only the local room and the already shared corridor are shown.
function minimapProject(x,z,player,scale){
 const dx=x-player.x,dz=z-player.z,c=Math.cos(player.yaw),s=Math.sin(player.yaw);
 return [96+(c*dx-s*dz)*scale,96+(s*dx+c*dz)*scale];
}
function minimapEdge(p,r=77){
 const dx=p[0]-96,dy=p[1]-96,d=Math.hypot(dx,dy);
 return d>r?[96+dx*r/d,96+dy*r/d]:p;
}
function minimapRoomShapes(walls,objects,layout,bodies,held){
 const shapes=[];
 for(const [id,w] of Object.entries(layout)){
  if(w.kind==='floor'||w.kind==='ceiling'||w.p[1]-w.s[1]/2>1.9)continue;
  // Use the actual opening layout. Wall damage is indicated, not reconstructed.
  const damaged=(walls[id]||[]).some(c=>c[2]>=4);
  shapes.push({p:w.p,s:w.s,color:damaged?'#bd9273':'#82929e'});
 }
 for(const [id,b] of Object.entries(bodies)){
  if(id==='window'||id===held||!(objects[id]>0))continue;
  const o=spec[id];if(!o||id==='surface_rug')continue;
  shapes.push({p:b.p,s:boundsSize(o.s,b.q),color:o.imported?'#7baaa4':'#566873'});
 }
 return shapes;
}
let lastMinimap=-Infinity;
function freeMinimapLayer(s,dpr){
 const cached=s.minimapLayer;
 if(cached&&cached.terrain===s.terrain&&cached.blocks===s.blocks&&cached.roads===s.villageRoads&&cached.town===s.townGrowth&&cached.annexes===s.annexes&&cached.parking===s.residentialParking&&cached.parks===s.parkMapKey&&cached.dpr===dpr)return cached;
 // Cache a square map around the extended world's midpoint. Limit the
 // backing canvas to 16 MiB even at high pixel ratios.
 const half=FREE_LAYOUT.half,east=s.terrain?.frontier?.east??half,south=s.terrain?.south??half;
 const cx=(east-half)/2,cz=(south-half)/2,margin=half+Math.max(cx,cz)+1;
 const canvas=document.createElement('canvas'),pixels=Math.min(2048,Math.ceil(margin*2*3.5*Math.min(1.5,dpr)));
 canvas.width=canvas.height=pixels;
 const ctx=canvas.getContext('2d'),factor=pixels/(margin*2);
 ctx.setTransform(factor,0,0,factor,(margin-cx)*factor,(margin-cz)*factor);
 const box=(p,s,color)=>{ctx.fillStyle=color;ctx.fillRect(p[0]-s[0]/2,p[2]-s[2]/2,s[0],s[2]);};
  box([0,0,cz],[half*2,0,south+half],'#496340');
  const terrain=s.terrain;
  if(terrain){
   for(const station of [terrain.policeStation,terrain.fireStation]){
    if(!station)continue;
    for(const [bounds,tint] of [[station.apron,'#81888d'],[station.building,station===terrain.fireStation?'#df6760':'#91bdf0']]){
     const {p,s}=freeBounds({bounds});box(p,s,tint);
    }
   }
   for(const lake of terrain.lakes){ctx.beginPath();ctx.ellipse(lake.x,lake.z,lake.rx*.83,lake.rz*.83,0,0,Math.PI*2);ctx.fillStyle='#477e90';ctx.fill();}
   ctx.strokeStyle='#c2af87';ctx.lineWidth=1.65;
   for(const path of terrain.paths){ctx.beginPath();path.forEach(([x,z],i)=>i?ctx.lineTo(x,z):ctx.moveTo(x,z));ctx.stroke();}
   const coast=terrain.frontier;
   if(coast){
    const fill=(points,color)=>{
     ctx.beginPath();points.forEach(([x,z],i)=>i?ctx.lineTo(x,z):ctx.moveTo(x,z));
     ctx.closePath();ctx.fillStyle=color;ctx.fill();
    };
    for(const offset of [8,0])fill([...coast.shore.map(([z,x])=>[x-offset,z]),[east,south],[east,-half]],offset?'#d7c292':'#376d87');
    fill([...coast.river.map(([x,z,w])=>[x,z-w]),...coast.river.map(([x,z,w])=>[x,z+w]).reverse()],'#509ab1');
    for(const [name,site] of Object.entries(coast.sites)){
     const {p,s}=freeBounds(site);box(p,s,name==='base'?'#757762':'#8c908c');
     for(const [,x,,z,w,,d] of site.parts)box([x,0,z],[w,0,d],'#373f45');
    }
    if(coast.sites.airport)box([-11,0,-136],[134,0,12],'#414347');
   }
   ctx.lineJoin='round';ctx.lineCap='butt';
   for(const road of terrain.roads||[]){
    ctx.beginPath();road.points.forEach(([x,z],i)=>i?ctx.lineTo(x,z):ctx.moveTo(x,z));
    ctx.strokeStyle='#9e9b8c';ctx.lineWidth=road.width+1.3;ctx.stroke();
    ctx.strokeStyle='#5e6162';ctx.lineWidth=road.width;ctx.stroke();
   }
   for(const {x,z,w,d,h} of terrain.harbor?.buildings||[]){
    box([x,0,z],[w,0,d],h>30?'#9aacba':'#c6b8a8');
    ctx.strokeStyle='#4c575c';ctx.lineWidth=.4;ctx.strokeRect(x-w/2,z-d/2,w,d);
   }
   for(const annex of s.annexes||[]){
    const [[x,,z],[w,,d]]=annex.bounds;
    box([x+w/2,0,z+d/2],[w,0,d],annex.phase==='done'?'#dca58a':'#f2ab4a');
   }
   for(const lot of s.townGrowth||[]){
    const [[x,,z],[w,,d]]=lot.bounds,ready=lot.phase==='done',front=lot.side===1?x+w:x;
    box([front+lot.side*2.5,0,z+d/2],[5,0,d],ready?'#7eaf51':'#966943');
    box([x+w/2,0,z+d/2],[w,0,d],ready?'#efdfbc':'#f2ab4a');
   }
   for(const r of s.townRoads||s.villageRoads||[])if(r.kind==='street')box([r.x,0,r.z],[r.w,0,r.d],'#5e6162');
   for(const r of s.townRoads||[])if(r.kind==='parking')box([r.x,0,r.z],[r.w,0,r.d],'#549ad6');
  }
  for(const park of s.parkRows||[]){
   const {p,s}=freeBounds(park);box(p,s,park.kind==='beach'?'#efd291':park.kind==='transit-stop'?'#16969a':'#8ab35e');
   for(const bounds of park.paths||[]){const {p,s}=freeBounds({bounds});box(p,s,'#c9b894');}
  }
  for(const b of s.blocks){if((b.hp??100)<=0)continue;const {p,s}=freeBounds(b);box(p,s,b.model?'#e1bc85':b.texture?'#9bbeb8':'#a9b5bc');}
  for(const x of [-half,east])box([x,0,cz],[.2,0,south+half],'#abb8bf');
  for(const z of [-half,south])box([cx,0,z],[east+half,0,.2],'#abb8bf');
  box([HARBOR_HOTEL.x,0,HARBOR_HOTEL.doorZ],[HARBOR_HOTEL.doorWidth,0,.5],'#ffc779');
 return s.minimapLayer={canvas,half:margin,cx,cz,dpr,terrain:s.terrain,blocks:s.blocks,roads:s.villageRoads,town:s.townGrowth,annexes:s.annexes,parking:s.residentialParking,parks:s.parkMapKey};
}
function hotelMarker(ctx,x,y){
 // A bed distinguishes the hotel from the clinic's red H.
 ctx.save();ctx.translate(x,y);
 ctx.fillStyle='#153843';ctx.beginPath();ctx.arc(0,0,8.5,0,Math.PI*2);ctx.fill();
 ctx.strokeStyle='#ffcb80';ctx.lineWidth=1.5;ctx.stroke();
 ctx.fillStyle='#ffdfaa';ctx.fillRect(-6,-4,1.4,8);ctx.fillRect(-5,0,11,2);ctx.fillRect(4.6,1,1.4,3);
 ctx.beginPath();ctx.arc(-2.8,-1.7,1.4,0,Math.PI*2);ctx.fill();ctx.fillRect(-.7,-2.8,6.7,3.8);
 ctx.restore();
}
function policeMarker(ctx,x,y,r){
 ctx.save();ctx.translate(x,y);
 ctx.beginPath();ctx.moveTo(-r,-r);ctx.lineTo(r,-r);ctx.lineTo(r,0);
 ctx.quadraticCurveTo(r,r*.68,0,r*1.25);ctx.quadraticCurveTo(-r,r*.68,-r,0);ctx.closePath();
 ctx.fillStyle='#12478a';ctx.fill();ctx.lineWidth=r*.16;ctx.strokeStyle='#e3f6ff';ctx.stroke();
 ctx.fillStyle='#fff';ctx.font='bold '+r*1.55+'px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText('P',0,-r*.08);ctx.restore();
}
function fireMarker(ctx,x,y,r){
 ctx.save();ctx.translate(x,y);
 ctx.fillStyle='#bd241b';ctx.strokeStyle='#ffebe4';ctx.lineWidth=r*.16;
 ctx.beginPath();ctx.arc(0,0,r*1.12,0,Math.PI*2);ctx.fill();ctx.stroke();
 ctx.fillStyle='#fff';ctx.scale(r,r);ctx.beginPath();
 ctx.moveTo(-.22,-.86);ctx.bezierCurveTo(.12,-.75,.41,-.39,.38,-.1);
 ctx.lineTo(.63,-.31);ctx.bezierCurveTo(.96,.54,.32,.78,0,.78);
 ctx.bezierCurveTo(-.77,.78,-.86,.06,-.48,-.41);
 ctx.lineTo(-.37,-.06);ctx.quadraticCurveTo(-.04,-.35,-.22,-.86);ctx.fill();ctx.restore();
}
let taxiSelection=null;
function drawTaxiMap(){
 const s=freeState;if(!ridingTaxi(s))return;
 const map=$('taxi-map-canvas'),ctx=map.getContext('2d'),layer=freeMinimapLayer(s,1),half=layer.half;
 ctx.clearRect(0,0,map.width,map.height);ctx.drawImage(layer.canvas,0,0,map.width,map.height);
 const dot=(x,z,color)=>{ctx.beginPath();ctx.arc((x-layer.cx+half)/(2*half)*map.width,(z-layer.cz+half)/(2*half)*map.height,7,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.stroke();};
 const police=s.terrain?.policeStation;
 $('taxi-map-police').hidden=!police;
 $('taxi-map-police').disabled=s.editing;
 if(police){
  const [x,,z]=police.origin;
  policeMarker(ctx,(x-layer.cx+half)/(2*half)*map.width,(z-layer.cz+half)/(2*half)*map.height,13);
 }
 const station=s.terrain?.fireStation;
 $('taxi-map-fire').hidden=!station;$('taxi-map-fire').disabled=s.editing;
 if(station){
  const [x,,z]=station.origin;
  fireMarker(ctx,(x-layer.cx+half)/(2*half)*map.width,(z-layer.cz+half)/(2*half)*map.height,13);
 }
 dot(player.x,player.z,'#75e4c4');
 const dest=s.vehicles.find(v=>v.id===s.vehicle)?.taxiDestination;
 if(dest)dot(dest[0],dest[1],'#f6c94e');
 if(taxiSelection)dot(taxiSelection[0],taxiSelection[1],'#ff635c');
 $('taxi-map-go').disabled=!taxiSelection||s.editing;
}
function openTaxiMap(){
 if(!ridingTaxi()||$('taxi-map').open)return;
 if(freeState.transfer)freeState.transfer.taxiMap=false;
 taxiSelection=null;clearControls();document.exitPointerLock?.();active=false;
 $('taxi-map-status').textContent='Ziel antippen. Das Taxi hält am erreichbaren Straßenpunkt.';
 $('taxi-map').showModal();drawTaxiMap();
}
$('taxi-map-fire').onclick=()=>selectTaxiStation(freeState?.terrain?.fireStation,'Feuerwache');
$('taxi-map-police').onclick=()=>selectTaxiStation(freeState?.terrain?.policeStation,'Polizeiwache');
function selectTaxiStation(station,name){
 const entrance=station?.entrance;
 if(!entrance||!ridingTaxi()||freeState.editing)return;
 taxiSelection=[entrance[0],entrance[2]];
 $('taxi-map-status').textContent=name+' ausgewählt. Das Taxi hält am nächsten erreichbaren Straßenpunkt.';
 drawTaxiMap();
}
$('taxi-map-canvas').onclick=e=>{
 if(!ridingTaxi())return;
 $('taxi-map-status').textContent='Das Taxi hält am nächsten erreichbaren Straßenpunkt.';
 const r=e.currentTarget.getBoundingClientRect(),{half:h,cx,cz}=freeMinimapLayer(freeState,1);
 const x=cx+((e.clientX-r.left)/r.width*2-1)*h,z=cz+((e.clientY-r.top)/r.height*2-1)*h;
 // Taxi waypoints still belong to the two established town loops.
 if(Math.max(Math.abs(x),Math.abs(z))>FREE_LAYOUT.half){
  taxiSelection=null;
  $('taxi-map-status').textContent='Das Taxi fährt nur im alten Stadtgebiet. Bitte dort ein Ziel wählen.';
 }else taxiSelection=[x,z];
 drawTaxiMap();
};
$('taxi-map-close').onclick=()=>$('taxi-map').close();
$('taxi-map').addEventListener('close',()=>{taxiSelection=null;clearControls();if(started&&$('phone').hidden&&$('updater').hidden)active=true;});
$('taxi-map-go').onclick=async()=>{
 const s=freeState;if(!ridingTaxi(s)||!taxiSelection||s.editing)return;
 const destination=taxiSelection.slice();s.editing=true;$('taxi-map-go').disabled=true;
 try{
  if(s.pending)await s.pending;if(s.walkPending)await s.walkPending;
  if(freeState!==s||!ridingTaxi(s))return;
  applyFreeSnapshot(s,await freeRequest({action:'taxi_destination',lease:s.lease,life:s.life,revision:s.revision,destination}));
  $('taxi-map').close();
 }catch(e){$('taxi-map-status').textContent=e.message;}finally{s.editing=false;if($('taxi-map').open)drawTaxiMap();}
};
function updateMinimap(now,vr=false){
 const hud=$('minimap'),visible=started&&!studioOpen&&!vr&&!posture?.sleeping&&!scopeZoom&&$('phone').hidden;
 hud.hidden=!visible;
 if(!visible||now-lastMinimap<(freeState?50:80))return;lastMinimap=now;
 const mapStart=performance.now();
 const map=$('minimap-canvas'),ctx=map.getContext('2d');if(!ctx)return;
 const dpr=Math.min(2,window.devicePixelRatio||1),res=Math.round(192*dpr);
 if(map.width!==res||map.height!==res){map.width=res;map.height=res;}
 ctx.setTransform(res/192,0,0,res/192,0,0);ctx.clearRect(0,0,192,192);
 ctx.save();ctx.beginPath();ctx.arc(96,96,91,0,Math.PI*2);ctx.clip();
 ctx.fillStyle='#171417';ctx.fillRect(0,0,192,192);
 const scale=freeState?(freeState.vehicleRole==='pilot' ? .88 : 3.5):lobbyState?8:13;
 const box=(p,s,color)=>{ctx.fillStyle=color;ctx.fillRect(p[0]-s[0]/2,p[2]-s[2]/2,s[0],s[2]);};
 ctx.save();ctx.translate(96,96);ctx.scale(scale,scale);ctx.rotate(player.yaw);ctx.translate(-player.x,-player.z);
 if(freeState){
  const layer=freeMinimapLayer(freeState,dpr);
  ctx.drawImage(layer.canvas,layer.cx-layer.half,layer.cz-layer.half,layer.half*2,layer.half*2);
 }else if(lobbyState){
  const L=LOBBY_LAYOUT;box([0,0,0],[L.halfWidth*2,0,L.halfLength*2],'#394854');
  for(const x of [-L.halfWidth,L.halfWidth])box([x,0,0],[.15,0,L.halfLength*2],'#82929e');
  for(const z of [-L.halfLength,L.halfLength])box([0,0,z],[L.halfWidth*2,0,.15],'#82929e');
  for(let i=0;i<L.roomsPerSide*2;i++){const d=lobbyDoor(i);if(d)box([d.x,0,d.z],[.23,0,L.doorWidth],i===lobbyState.slot?'#68e3b7':'#a6b2bd');}
  if(freeEnabled)box([0,0,-L.halfLength],[2,0,.25],'#ffbb73');
 }else{
  box([0,0,0],[9.8,0,9.8],'#34434e');
  for(const a of minimapRoomShapes(state.walls||{},state.objects,WALLS,bodies,held))box(a.p,a.s,a.color);
  box([0,0,-4.94],[1.12,0,.16],'#68e3b7');box([-4.94,0,-1],[.15,0,2.6],'#6eafc6');
  if(state.unlocked&&!lobbyEnabled){box([0,0,-10],[9.8,0,10],'#34434e');for(const x of [-4.8,4.8])box([x,0,-10],[.2,0,10],'#82929e');box([0,0,-15],[9.8,0,.2],'#82929e');}
 }
 ctx.restore();
 function dot(p,color,r=3){if(Math.hypot(p[0]-96,p[1]-96)>87)return;ctx.beginPath();ctx.arc(...p,r,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();ctx.lineWidth=1;ctx.strokeStyle='#1c181b';ctx.stroke();}
 const project=(x,z)=>minimapProject(x,z,player,scale);
 if(freeState){
  for(const car of freeState.vehicles||[]){
    const p=freeView.traffic.cars.get(car.id)?.root.position;
    dot(project(p?.x??car.position[0],p?.z??car.position[2]),car.fireEngine?(car.blueLight?'#95eeff':'#ff5443'):car.police?(car.blueLight?'#95eeff':'#3788ff'):car.maintenanceService?'#ff9b35':car.kind==='taxi'?'#f0c842':'#d7dce3',car.maintenanceService||car.police?4:2.8);
   }
  if(freeState.towTruck){const p=freeView.traffic.service.renderPose?.position||freeState.towTruck.position;dot(project(p[0],p[2]),'#efa447',4);}
  if(freeState.ambulance){const p=freeView.traffic.medical.renderPose?.position||freeState.ambulance.position;dot(project(p[0],p[2]),'#55b8ff',4);}
  for(const park of freeState.parkRows||[]){const {p}=freeBounds(park),q=project(p[0],p[2]);if(Math.hypot(q[0]-96,q[1]-96)>73)continue;
   ctx.fillStyle='#edf6d7';ctx.fillRect(q[0]-5,q[1]-5,10,10);ctx.fillStyle='#3c733c';ctx.font='bold 8px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(park.kind==='beach'?'S':park.kind==='transit-stop'?'B':'P',...q);
  }
  if(freeState.hospital){const p=freeState.hospital.origin,q=minimapEdge(project(p[0],p[2]),75);ctx.fillStyle='#f8f8f3';ctx.fillRect(q[0]-6,q[1]-6,12,12);ctx.fillStyle='#c52932';ctx.font='bold 10px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText('H',...q);}
  if(freeState.serviceStation){const p=freeState.serviceStation.origin,q=minimapEdge(project(p[0],p[2]),75);ctx.fillStyle='#e14339';ctx.fillRect(q[0]-5,q[1]-5,10,10);ctx.font='bold 8px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#fff';ctx.fillText('T',...q);}
  if(freeState.vehicle&&freeState.vehicles.some(v=>v.id===freeState.vehicle&&v.fireEngine)){
   // Incident markers only while driving a fire engine. They disappear
   // with the authoritative fire, including water from the other truck.
   const incident=([x,,z])=>dot(minimapEdge(project(x,z),85),'#ff651c',4.5);
   for(const f of freeState.incidents||[])incident(f.point);
   for(const f of freeState.houseFires||[])incident(f.point);
   for(const car of freeState.vehicles)if(vehicleFireActive(car))incident(car.position);
  }
  const coast=freeState.terrain?.frontier;
  if(coast){
   const marker=(x,z,glyph,tint,r)=>{
    const [u,v]=minimapEdge(project(x,z),r);
    ctx.fillStyle=tint;ctx.fillRect(u-6,v-6,12,12);
    ctx.fillStyle='#fff';ctx.font='bold 11px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(glyph,u,v);
   };
   if(coast.sites.airport)marker(0,-110,'✈','#0c547f',82);
   if(coast.sites.power)marker(-78,226,'K','#946825',75);
   if(coast.sites.base)marker(36,122,'M','#4e5436',67);
   for(const a of freeState.aircraft||[])if(a.id!==freeState.vehicle)dot(project(a.position[0],a.position[2]),'#faf3ba',3.3);
  }
  const police=freeState.terrain?.policeStation;
  if(police){
   const [x,,z]=police.origin;
   policeMarker(ctx,...minimapEdge(project(x,z),70),6.5);
  }
  for(const peer of freeView.peers.values()){const v=peer.g.position;dot(project(v.x,v.z),'#8db8f5',3.5);}
  const taxiGoal=freeState.vehicles.find(v=>v.id===freeState.vehicle)?.taxiDestination;if(taxiGoal)dot(minimapEdge(project(...taxiGoal),78),'#f6c94e',5);
  const hotel=minimapEdge(project(HARBOR_HOTEL.x,HARBOR_HOTEL.doorZ),80);
  if(freeState.streetDamage?.[HARBOR_HOTEL.damageId]!==0&&Math.hypot(hotel[0]-96,hotel[1]-96)>17)hotelMarker(ctx,...hotel);
  // The station marker comes from terrain metadata and survives unloaded
  // meshes. Keep it separate from overlapping edge markers and the arrow.
  const fireStation=freeState.terrain?.fireStation;
  if(fireStation){
   const [x,,z]=fireStation.origin,q=project(x,z);
   const other=[minimapEdge(project(player.x,player.z-100),80)];
   for(const [site,r] of [[freeState.hospital,75],[freeState.serviceStation,75],[police,70]]){
    if(site){const [a,,b]=site.origin;other.push(minimapEdge(project(a,b),r));}
   }
   if(coast?.sites.airport)other.push(minimapEdge(project(0,-110),82));
   if(coast?.sites.power)other.push(minimapEdge(project(-78,226),75));
   if(coast?.sites.base)other.push(minimapEdge(project(36,122),67));
   if(freeState.streetDamage?.[HARBOR_HOTEL.damageId]!==0)other.push(hotel);
   const candidates=[79,58,43,27].map(r=>minimapEdge(q,r));
   candidates.push([96,73],[119,96],[73,96],[96,119]);
   const p=candidates.find(p=>Math.hypot(p[0]-96,p[1]-96)>=19&&other.every(a=>Math.hypot(p[0]-a[0],p[1]-a[1])>=17))||
    (Math.hypot(q[0]-96,q[1]-96)<19?[96,73]:minimapEdge(q,79));
   fireMarker(ctx,...p,7);
  }
 }else if(lobbyState){
  for(const peer of renderer.lobby.peers.values()){const v=peer.g.position;dot(project(v.x,v.z),'#8db8f5',3.5);}
  const npc=renderer.lobby.npc;if(npc?.visible)dot(project(npc.position.x,npc.position.z),'#e9bc74',3.5);
  if(freeEnabled){const p=minimapEdge(project(0,-LOBBY_LAYOUT.halfLength),78);ctx.fillStyle='#ffbb73';ctx.beginPath();ctx.arc(...p,4,0,Math.PI*2);ctx.fill();}
  const own=lobbyDoor(lobbyState.slot);
  if(own){const p=minimapEdge(project(own.x,own.z),78);ctx.fillStyle='#ffbb73';ctx.fillRect(p[0]-3.5,p[1]-3.5,7,7);ctx.strokeStyle='#211b20';ctx.strokeRect(p[0]-3.5,p[1]-3.5,7,7);}
 }
 // Compass is rotated with the world while the player arrow always points up.
 const north=minimapEdge(project(player.x,player.z-100),80);ctx.font='bold 11px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#e6edf1';ctx.fillText('N',...north);
 ctx.beginPath();ctx.moveTo(96,86);ctx.lineTo(89,104);ctx.lineTo(96,100);ctx.lineTo(103,104);ctx.closePath();ctx.fillStyle='#f6fafc';ctx.fill();ctx.strokeStyle='#211b20';ctx.lineWidth=1.5;ctx.stroke();
 ctx.restore();ctx.beginPath();ctx.arc(96,96,91,0,Math.PI*2);ctx.strokeStyle='#cec7c4c7';ctx.lineWidth=2;ctx.stroke();
 const own=accountProfile?lobbyDoor(accountProfile.slot)?.number:null;
 const inside=site=>site&&player.x>=site[0][0]&&player.x<=site[0][0]+site[1][0]&&player.z>=site[0][2]&&player.z<=site[0][2]+site[1][2];
 const coast=freeState?.terrain?.frontier;
 const region=coast&&(inside(coast.sites.airport?.bounds)?'Flugplatz':inside(coast.sites.base?.bounds)?'Militärbasis':
  inside(coast.sites.power?.bounds)?'Kernkraftwerk Küste':
  player.x>124?(terrainWater(freeState.terrain,player.x,player.z)?'Küste · Meer':'Küste'):
  player.z< -40&&terrainWater(freeState.terrain,player.x,player.z)?(player.x< -138?'Wasserfall':'Fluss'):null);
 const atHotel=freeState&&freeState.streetDamage?.[HARBOR_HOTEL.damageId]!==0&&Math.hypot(player.x-HARBOR_HOTEL.x,player.z-HARBOR_HOTEL.doorZ)<9;
 const mapLabel=atHotel?'Hotel Hafenblick':region|| (inside(freeState?.terrain?.fireStation?.bounds)?'Feuerwache':inside(freeState?.terrain?.policeStation?.bounds)?'Polizeiwache':freeState?'Free World':lobbyState?'Hotelflur · '+(own?'Zimmer '+own:'Hotel'):own?'Zimmer '+own:'Hotelzimmer');
 if($('minimap-location').textContent!==mapLabel)$('minimap-location').textContent=mapLabel;
 if(freeState)freePhasePeak('map',mapStart);
}

// Display pacing is independent of input and authoritative network ticks.
// Deadlines avoid half-rate rendering on 59.94 Hz displays and discard
// missed frames instead of accumulating catch-up work after a stall.
class FramePacer{
 constructor(){
  this.mode=null;this.limit=null;this.nextAt=0;this.last=null;this.rawMs=0;this.rendered=0;this.skipped=0;
  this.lastTick=null;this.ticks=0;this.displaySamples=[];this.displayHz=60;this.displayRate=60;this.displayDivisor=1;this.effectiveRate=60;
 }
 // At up to 300 Hz, a single callback on a coarse clock can take 6 ms.
 // Count each callback once and infer missed refreshes on longer gaps.
 tickCount(ms,period){return ms<=6?1:Math.max(1,Math.round(ms/period));}
 observeDisplay(now){
  const delta=this.lastTick===null?null:now-this.lastTick;this.lastTick=now;
  if(delta===null)return;
  this.ticks+=this.tickCount(delta,1000/this.displayHz);
  if(delta>=2&&delta<=28)this.displaySamples.push(delta);
  else if(delta>100)this.displaySamples.length=0;
  if(this.displaySamples.length<48)return;
  // Find a recurring short interval, even when busy frames often miss a
  // refresh. Average across the whole window to cancel 1–2 ms timestamp
  // rounding (the median interval at 120 Hz can be exactly 8 ms).
  const samples=this.displaySamples.sort((a,b)=>a-b);
  this.displaySamples=[];
  // Require eight short intervals in 48. A single early callback should
  // not double the estimated refresh rate.
  const short=Math.max(4,samples[7]),regular=samples.filter(ms=>Math.abs(ms-short)<=2);
  const period=regular.reduce((sum,ms)=>sum+ms,0)/regular.length;
  let span=0,ticks=0;
  for(const ms of samples){span+=ms;ticks+=this.tickCount(ms,period);}
  const hz=1000*ticks/span;
  if(hz<45||hz>300)return;
  this.displayHz=hz;
  // Use an integer display refresh divisor: e.g. 144 -> 72 fps, 120 -> 60,
  // 165 -> 82.5. A strict 60 fps gate on 144 Hz alternates 13.9/20.8 ms.
  const divisor=Math.max(1,Math.round(hz/75));
  // Avoid hopping between two divisors near a rounding boundary.
  if(Math.abs(hz/75-this.displayDivisor)>.53)this.displayDivisor=divisor;
  this.displayRate=hz/this.displayDivisor;
 }
 allow(now,mode,limit){
  this.observeDisplay(now);
  const rate=limit===-1?this.displayRate:limit;
  if(mode!==this.mode||limit!==this.limit){this.mode=mode;this.limit=limit;this.nextAt=now;this.last=null;}
  this.effectiveRate=rate;
  if(mode==='hidden'){this.skipped++;return false;}
  // A fixed cap near a whole refresh divisor can use the same tick gate
  // as AUTO. A deadline alone alternates 1 and 3 ticks on rounded 120 Hz
  // clocks. Keep the deadline too, so the long-term cap still holds.
  const divisor=limit===-1?this.displayDivisor:limit>=60?Math.round(this.displayHz/rate):0;
  const aligned=limit===-1||Math.abs(this.displayHz-divisor*rate)<=this.displayHz*.015;
  if(aligned&&divisor>1&&this.last!==null&&this.ticks<divisor){this.skipped++;return false;}
  const paced=rate>0&&limit!==-1;
  // Allow 2 ms of rounding plus jitter in the two callback timestamps.
  // Advance from the original deadline, keeping fractional rates on time.
  if(paced&&now+(limit>=60?4:.5)<this.nextAt){this.skipped++;return false;}
  this.rawMs=this.last===null?Math.min(1000/(rate||60),1000/60):Math.max(0,now-this.last);
  this.last=now;this.ticks=0;this.rendered++;
  if(paced){
   const period=1000/rate;
   this.nextAt+=period;
   if(this.nextAt<=now+.5)this.nextAt=now+period;
  }
  return true;
 }
 reset(){this.mode=null;this.last=null;this.lastTick=null;this.ticks=0;this.displaySamples.length=0;}
}
function presentationPolicy({hidden,focused,playing,studio,vr,limit}){
 if(vr)return {mode:'xr',rate:0};
 if(hidden)return {mode:'hidden',rate:0};
 if(studio&&focused)return {mode:'studio',rate:Math.min(limit>0?limit:60,60)};
 if(!focused||!playing)return {mode:'menu',rate:20};
 return {mode:'play',rate:limit};
}
function normalizedFrameLimit(value){return ['-1','60','120','0'].includes(String(value))?Number(value):-1;}
function freeControlInterval(idle){return idle?500:200;}
function freeSnapshotInterval(driving,idle,hidden,walkingInterval){
 const active=driving?100:walkingInterval;
 return Math.max(active,hidden?1000:idle?500:0);
}
const framePacer=new FramePacer();
let frameLimit=-1;
function frame(now,xrFrame){
  // The branded overlay is animated by CSS. Yield WebGL completely while
  // the existing scene uploads/compiles; the corridor heartbeat is separate.
  if(!started&&!studioOpen||worldTransitionRecovery||(worldPreparation?.phase==='graphics'||worldPreparation?.phase==='joining'&&freeState)||tacticalLoading){framePacer.reset();return;}
  const policy=presentationPolicy({hidden:document.hidden,focused:document.hasFocus(),playing:canPlay(true),studio:studioOpen,vr:!!renderer.xrMode?.active,limit:frameLimit});
  const oldMode=framePacer.mode,oldRate=framePacer.limit;
  if(!framePacer.allow(now,policy.mode,policy.rate))return;
  const frameStart=performance.now(),rawMs=framePacer.rawMs;if(freeState)freeLast={};
  // Menus still advance local fixed-step room physics. Hidden tabs do not
  // accumulate a giant time step; active walking/collision keeps its cap.
  let dt=Math.max(0,Math.min(policy.mode==='menu'?.10:.035,rawMs/1000));
  if(tacticalArena){renderTacticalFrame(now,dt,policy);return;}
  if(freeState&&freePerf){
   if(policy.mode==='play'){
    if(oldMode!==policy.mode||oldRate!==policy.rate)freePerf.resetWindow();
    const profile=freePerf.sample(rawMs);freeView.setPerformance(freeState.vehicle?drivingWorldProfile(profile):profile);
   }else freePerf.resetWindow();
  }
  if(studioOpen){$('minimap').hidden=true;updateAvatarModelStatus();renderer.renderStudio(canvas,dt,$('character-preview'));return;}
  const vr=!!renderer.xrMode?.active;const xrInput=vr?renderer.xrMode.inputs(xrFrame):null;
  const depth=swimDepth(freeState);
  if(freeState)updateSwimming(freeState,depth);
  if((policy.mode==='play'||policy.mode==='xr')&&canPlay()&&!posture&&!freeState?.seat&&!freeState?.vehicle&&!freeState?.parachute&&!lobbyTransition){
    stepReload(dt);stepTrigger(dt);
    if(vr)player.yaw+=xrInput.turn;
    let f=vr?xrInput.move[1]:Number(keys.has('KeyW'))-Number(keys.has('KeyS'))+touchMove[1],s=vr?xrInput.move[0]:Number(keys.has('KeyD'))-Number(keys.has('KeyA'))+touchMove[0],a=player.yaw+(vr?xrInput.headYaw:0);
    const canStand=player.stance!=='crouch'||!coll(player.x,player.z,1.6);
    player.stance=movementStance(!vr&&depth<.72&&wantsCrouch(),!vr&&wantsSprint(),Math.hypot(f,s)>.03,canStand,!!held||scopeZoom);
    const footing=freeState&&!vr?freeView.weather.footing(player.stance):1;
    const pace=player.stance==='sprint'?FREE_LAYOUT.swim.fast:FREE_LAYOUT.swim.pace;
    const wade=Math.max(0,Math.min(1,(depth-.12)/(FREE_LAYOUT.swim.threshold-.12)));
    const speed=movementSpeed(player.stance,vr)*footing*(1-wade)+pace*wade;
    const m=speed*dt/Math.max(1,Math.hypot(f,s)),dx=(-Math.sin(a)*f+Math.cos(a)*s)*m,dz=(-Math.cos(a)*f-Math.sin(a)*s)*m;
    if(freeState){
     // Walk over continuous terrain and shallow floor edges without a jump.
     const obstacles=freeObstacles(freeState),height=player.stance==='crouch'?1.12:1.6;
     const move=(x,z)=>{
      const from=freeWalkingGround(player.x,player.y,player.z),onGround=Math.abs(player.y-from)<=.07&&Math.abs(player.vy)<.2;
      if(onGround){
       // Select the reachable walking surface BEFORE applying horizontal
       // movement; terrain alone cannot describe a staircase or upper slab.
       const to=freeWalkingGround(x,player.y+.30,z);
       if(to-player.y<=.301&&to-player.y>=-.30&&!freeWalkBlocked(freeState,x,to,z,height)){player.x=x;player.z=z;player.y=to;player.vy=0;return;}
      }
      if(!freeWalkBlocked(freeState,x,player.y,z,height)){player.x=x;player.z=z;return;}
      if(Math.abs(player.vy)>.1)return;
      const top=freeGround(obstacles,x,player.y+.30,z);
      if(top>player.y+.001&&top-player.y<=.30&&!freeWalkBlocked(freeState,x,top,z,height)){player.x=x;player.z=z;player.y=top;player.vy=0;}
     };
     recordWalkPoint(freeState);
     if(dx){move(player.x+dx,player.z);recordWalkPoint(freeState);}
     if(dz){move(player.x,player.z+dz);recordWalkPoint(freeState);}
    }else{
     if(!coll(player.x+dx,player.z))player.x+=dx;
     if(!coll(player.x,player.z+dz))player.z+=dz;
    }
    const ground=groundAt(player.x,player.z);
    if(!vr&&depth<.95&&player.stance!=='crouch'&&keys.has('Space')&&Math.abs(player.y-ground)<1e-5){
     player.vy=4.2;player.jumpTime=0;
    }
    const jumping=player.vy>0||player.jumpTime>0;
    player.vy-=9.81*dt;const nextY=Math.max(ground,player.y+player.vy*dt);
    if(freeState&&player.vy>0&&freeWalkBlocked(freeState,player.x,nextY,player.z,player.stance==='crouch'?1.12:1.6))player.vy=0;
    else{player.y=nextY;if(player.y===ground)player.vy=0;}
    if(jumping&&player.y>ground+.001)player.jumpTime=Math.min(.84,Math.max(0,player.jumpTime||0)+dt);
    else if(player.jumpTime>0)player.jumpTime=-.24;
    else if(player.jumpTime<0)player.jumpTime=Math.min(0,player.jumpTime+dt);
    if(freeState){recordWalkPoint(freeState);if(depth>.8||player.y<0)updateSwimming(freeState,swimDepth(freeState));}
  }else if(posture||freeState?.seat||freeState?.vehicle||lobbyTransition||!canPlay())player.jumpTime=0;
  if(policy.mode==='menu'||!canPlay()||posture||lobbyTransition){if(player.stance==='sprint')player.stance='walk';}
  const eyeTarget=freeState?.swimming?1.60+(freeView.swimBob||0):player.stance==='crouch'?1.10:1.65;
  player.eyeHeight+=(eyeTarget-player.eyeHeight)*Math.min(1,dt*13);
  if(debris.length>80)debris.splice(0,debris.length-80);
  if(tvInWorld){
   if(!started||lobbyState||freeState||lobbyTransition||held==='tv_stand'||!(state.objects.tv_stand>0)||document.hidden)stopDirectHotelTv();
   else{const at=bodies.tv_stand?.p;if(at){const distance=Math.hypot(player.x-at[0],player.y+1.4-at[1],player.z-at[2]);tvInWorld.volume=audio.enabled?Math.min(1,audio.volume/(1+.24*distance*distance)):0;}}
  }
  if(started&&!lobbyState&&!freeState){
    syncRoomModelBodies();
    const holdPoint=held?heldPosition(held):[0,0,0];
    physicsWorld.step(dt,bodies,lobbyEnabled?{...state,unlocked:false}:state,held,holdPoint,debris,yawQuat(heldAngle));
    saveSettledImports(dt,now);
  }
  if(posture){
    const pose=furniturePose(posture.id,bodies[posture.id]);
    if(!movable(posture.id)||!pose||pose.y<-.05||pose.y>.25||Math.hypot(player.x-pose.x,player.z-pose.z)>.25||groundAt(pose.x,pose.z)<-.1)leavePosture();
    else{player.x=pose.x;player.z=pose.z;player.y=pose.y;player.vy=0;posture.yaw=pose.yaw;}
  }
  if(freeState)freeView.traffic.setDriveInput(freeState.vehicleRole==='passenger'?null:freeState.vehicle,freeDrivePayload(freeState),now);
  const trafficStart=performance.now(),piloting=freeState?.vehicleRole==='pilot';
  const aircraft=freeState&&freeView.coast?.step(dt,now,freeState.vehicle);
  const car=freeState?freeView.traffic.step(dt,player,piloting?null:freeState.vehicle,first,freeView.trafficNight||0,now,scopeZoom,freeState.vehicleRole):null;
  const carPose=piloting?aircraft:car;
  if(freeState)freePhasePeak('traffic',trafficStart);
  updateVehicleGauge(carPose,now);
  updateNpcDialogue();
  if(carPose)Object.assign(player,{x:carPose.x,y:carPose.y,z:carPose.z,yaw:carPose.yaw,vy:0,stance:'walk',pitch:0});
  // Simulation coordinates remain authoritative. Small network correction
  // offsets are presentation only and decay in the same frame for body and
  // third-person camera. Never interpolate a respawn or vehicle transition.
  let presentedPlayer=player;
  if(freeState&&!freeState.vehicle&&!freeState.seat){
   const offset=freeState.presentationOffset;
   if(offset){const decay=Math.exp(-dt*12);for(let i=0;i<3;i++)offset[i]*=decay;
    if(Math.hypot(...offset)>.001)presentedPlayer={...player,x:player.x+offset[0],y:player.y+offset[1],z:player.z+offset[2]};
   }
  }
  let d=dir(),eye=playerEye(),target=eye.map((v,i)=>v+d[i]),chaseFocus=null;
  if(presentedPlayer!==player){const offset=freeState.presentationOffset;eye=eye.map((v,i)=>v+offset[i]);target=eye.map((v,i)=>v+d[i]);}
  const torch=started&&flashlightOn&&!vr&&!posture?.sleeping?{origin:eye,direction:d}:null;
  if(freeState?.parachute&&!vr){
   const s=freeState,old=s.chuteYaw??player.yaw;
   s.chuteYaw=old+Math.atan2(Math.sin(player.yaw-old),Math.cos(player.yaw-old))*(1-Math.exp(-dt*12));
   const heading=s.chuteYaw+(s.lookYaw||0),tilt=Math.max(-.12,Math.min(.78,.12+(s.lookPitch||0)));
   const ray=[Math.sin(heading)*Math.cos(tilt),Math.sin(tilt),Math.cos(heading)*Math.cos(tilt)];
   target=chaseFocus=[presentedPlayer.x,presentedPlayer.y+2.35,presentedPlayer.z];
   const range=9.,hit=freeRay(target,ray,freeObstacles(s),range,false,s.terrain);
   const allowed=hit?Math.max(.3,hit.dist-.2):range;
   const distance=s.cameraDistance=Math.min(allowed,(s.cameraDistance??range)+dt*12);
   eye=target.map((v,i)=>v+ray[i]*distance);d=ray.map(v=>-v);
  }else if(carPose?.aircraft){
   const a=carPose.yaw,heading=a+(freeState.lookYaw||0),pitch=freeState.lookPitch||0;
   const near=carPose.kind==='plane'?3.65:2.8;
   if(first){
    eye=[player.x-Math.sin(a)*near,player.y+1.6+near*Math.sin(carPose.pitch),player.z-Math.cos(a)*near];
    const tilt=carPose.pitch-pitch;
    d=[-Math.sin(heading)*Math.cos(tilt),Math.sin(tilt),-Math.cos(heading)*Math.cos(tilt)];
    target=eye.map((v,i)=>v+d[i]);
   }else{
    target=[player.x,player.y+1.65,player.z];
    const tilt=Math.max(.08,Math.min(1.3,.32+pitch));
    const ray=[Math.sin(heading)*Math.cos(tilt),Math.sin(tilt),Math.cos(heading)*Math.cos(tilt)];
    const range=carPose.kind==='plane'?14.8:16.5;
    const hit=freeRay(target,ray,freeObstacles(freeState),range,false,freeState.terrain);
    const allowed=hit?Math.max(.25,hit.dist-.2):range;
    const distance=freeState.cameraDistance=Math.min(allowed,(freeState.cameraDistance??range)+dt*12);
    eye=target.map((v,i)=>v+ray[i]*distance);
    d=ray.map(v=>-v);
   }
  }else if(carPose){
   const a=carPose.yaw;
   if(first){({eye,target}=vehicleCameraPose(carPose,freeState.lookYaw||0,freeState.lookPitch||0));}
   else{const old=freeState.cameraYaw??a;const delta=Math.atan2(Math.sin(a-old),Math.cos(a-old));const camYaw=freeState.cameraYaw=old+delta*(1-Math.exp(-dt*9));
    ({eye,target}=vehicleOrbitPose(carPose,camYaw+(freeState.lookYaw||0),freeState.lookPitch||0));
    chaseFocus=target;
    const ray=eye.map((v,i)=>v-target[i]),len=Math.hypot(...ray);const hit=freeRay(target,ray.map(v=>v/len),freeObstacles(freeState),len,false,freeState.terrain);
    const allowed=hit&&hit.dist<len-.15?Math.max(.35,hit.dist-.2):len;
    // Pull in instantly at a wall, but extend the chase camera smoothly.
    // Avoid a fast in/out oscillation on adjacent geometry and car bumps.
    const previous=freeState.cameraDistance??allowed;
    const distance=freeState.cameraDistance=Math.min(allowed,previous+(allowed-previous)*(1-Math.exp(-dt*5)));
    if(distance<len)eye=target.map((v,i)=>v+ray[i]*distance/len);
   }
   const v=target.map((x,i)=>x-eye[i]),l=Math.hypot(...v);d=v.map(x=>x/l);
  }else if(!first&&!vr&&!posture){
   if(freeState?.seat){
    const seat=freeState.seat,lying=seat.kind==='lie',ahead=lying?.68:0.;
    const focus=[player.x-ahead*Math.sin(seat.yaw),player.y+(lying?1.00:1.12),player.z-ahead*Math.cos(seat.yaw)];
    // Look back from the open side. Stop at the first wall or ceiling.
    const tilt=lying?1.12:.45,range=footCameraMode===2?3.2:2.15;
    const ray=[-Math.sin(player.yaw)*Math.cos(tilt),Math.sin(tilt),-Math.cos(player.yaw)*Math.cos(tilt)];
    const hit=freeRay(focus,ray,freeObstacles(freeState),range,false,freeState.terrain);
    const allowed=hit?Math.max(.15,hit.dist-.15):range,previous=footCameraDistance??allowed;
    const distance=footCameraDistance=Math.min(allowed,previous+(allowed-previous)*(1-Math.exp(-dt*7)));
    eye=focus.map((v,i)=>v+ray[i]*distance);target=focus;
   }else if(freeState){
    const focus=chaseFocus=eye.slice(),range=footCameraMode===2?5.2:3.2,shoulder=footCameraMode===2?0:.32;
    const back=[-d[0]*range+Math.cos(player.yaw)*shoulder,(freeState.swimming?1.18:.46)+(footCameraMode===2?.35:0)-d[1]*range,-d[2]*range-Math.sin(player.yaw)*shoulder],len=Math.hypot(...back);
    const ray=back.map(v=>v/len),hit=freeRay(focus,ray,freeObstacles(freeState),len,false,freeState.terrain);
    const allowed=hit?Math.max(.15,Math.min(len,hit.dist-.18)):len,previous=footCameraDistance??allowed;
    const distance=footCameraDistance=Math.min(allowed,previous+(allowed-previous)*(1-Math.exp(-dt*7)));
    eye=focus.map((v,i)=>v+ray[i]*distance);target=focus.map((v,i)=>v+d[i]*12);
   }else{
    const focus=eye.slice(),range=footCameraMode===2?3.5:2.1;let allowed=range;
    // Sample the complete indoor camera path, not only its endpoint.
    for(let distance=.18;distance<=range;distance+=.15){const p=focus.map((v,i)=>v-d[i]*distance);if(coll(p[0],p[2])){allowed=Math.max(.15,distance-.18);break;}}
    const previous=footCameraDistance??allowed,distance=footCameraDistance=Math.min(allowed,previous+(allowed-previous)*(1-Math.exp(-dt*7)));
    eye=focus.map((v,i)=>v-d[i]*distance);target=focus.map((v,i)=>v+d[i]*12);
   }
  }
  renderer.begin();
  if(freeState){
    const transfer=freeState.transfer;
    if(transfer){
     transfer.t=Math.max(0,(now-transfer.start)/(transfer.duration||1080));
     if(transfer.t>=1||vr||equipped||freeState.seat||freeState.life!==transfer.life||
        freeState.vehicle!==(transfer.entering?transfer.id:null)){
      freeState.transfer=null;
      if(transfer.taxiMap&&transfer.t>=1&&canPlay()&&ridingTaxi())openTaxiMap();
     }else{
      if(chaseFocus===target)chaseFocus=target.slice();
      cabinCamera(transfer,chaseFocus,eye,target,freeObstacles(freeState),freeState.terrain);
      const look=target.map((v,i)=>v-eye[i]),len=Math.hypot(...look);d=look.map(v=>v/len);
     }
    }
    if(chaseFocus){
     // Keep a downward third-person camera boom above the waves. Pull
     // along the already collision-tested segment so walls stay occluded.
     if(eye[1]<1){
      const water=terrainWater(freeState.terrain,eye[0],eye[2]);
      if(water>0&&eye[1]<water+.16){
       if(chaseFocus[1]>water+.16){
        const fraction=(chaseFocus[1]-water-.16)/(chaseFocus[1]-eye[1]);
        for(const i of [0,2])eye[i]=chaseFocus[i]+fraction*(eye[i]-chaseFocus[i]);
       }
       eye[1]=water+.16;
      }
     }
    }
    const view=freeState.chaseView??={};
    view.focus=chaseFocus||null;view.eye=eye;view.target=target;
    $('npc-greeting').hidden=true;renderer.equip(equipped,first&&!scopeZoom);
    const skyStart=performance.now(),phase=freeView.updateSky(now,player,scopeZoom,!!carPose&&first),hours=Math.floor(phase*24),minutes=Math.floor(phase*1440)%60;
    const weather=freeView.weather.state,timeLabel=(freeState.cityLife?.weekday?freeState.cityLife.weekday.slice(0,2)+' · ':'')+weather.seasonLabel+' · '+String(hours).padStart(2,'0')+':'+String(minutes).padStart(2,'0');
    if($('free-time').textContent!==timeLabel)$('free-time').textContent=timeLabel;
    const forecast=weather.label+' · '+Math.round(weather.temperature)+' °C'+(freeState.nearShop?' · '+freeState.nearShop:'');
    if($('free-weather').textContent!==forecast)$('free-weather').textContent=forecast;
    if(document.hidden||!document.hasFocus()||!$('phone').hidden)audio.stopWeather();else audio.weather(weather.rain,weather.sheltered||!!carPose&&first,weather.thunder,weather.snow,weather.wind);
    freePhasePeak('sky',skyStart);const actorStart=performance.now();
    freeView.step(dt,presentedPlayer,accountProfile,!freeState.vehicle&&!first&&Math.hypot(eye[0]-player.x,eye[2]-player.z)>.5,renderer.weaponModels,equipped,freeState.seat,freeState.wounds||[],freeState.transfer,!!freeState.vehicle,freeState.parachute,freeState.swimming);
    freePhasePeak('actors',actorStart);
    if(canPlay(true)&&!document.hidden&&document.hasFocus()&&$('phone').hidden){
     audio.listener(eye,d);
     if(freeView.swimSound)audio.play('swim',null,null,freeView.swimSound);
     const own=freeState.vehicles.find(v=>v.id===freeState.vehicle);
     if(carPose&&!piloting&&(own?.hp??100)>0)audio.engine({...own,...carPose},freeDriveInput()[0],first);else audio.stopEngine();
     // The player engine remains per-frame; nearby banks update at 10Hz.
     if(now-(freeState.trafficAudioAt??-Infinity)>=100){
      freeState.trafficAudioAt=now;
      const nearby=[...freeView.traffic.cars.values()].map(a=>({...a.row,position:a.root.position.toArray()}));
      for(const v of [freeView.traffic.service,freeView.traffic.medical]){
       if(!v.row||!v.renderPose||v.row.phase==='idle')continue;
       const speed=Math.abs(v.renderPose.speed??v.row.speed??0);
       nearby.push({...v.row,assetModel:'service-truck',position:v.renderPose.position,speed,rpm:850+speed*120,engineLoad:Math.min(.7,speed*.08)});
      }
      // Never sustain a peer's last horn state through a lost connection.
      if(now-freeState.lastOK>1000)for(const v of nearby){v.horn=false;if(v.fireEngine){v.siren=false;v.waterTarget=null;}}
      audio.traffic(nearby,eye,freeState.vehicle,mobile?2:4,freeState.vehicleRole==='driver');
      audio.aircraft(now-freeState.lastOK>1000?[]:freeState.aircraft,eye,piloting?freeState.vehicle:null,first);
     }
    }else{if(freeState)freeState.trafficAudioAt=-Infinity;audio.stopEngine();audio.stopTraffic();}
    if(canPlay()&&freeHeld)freeView.showPreview(freeCandidate(freeHeld),freeHeld,loadFreeHeldModel);else freeView.showPreview(null);
    const renderStart=performance.now();
    if(!vr&&freeState.cameraImpact)applyHitCamera(freeState,eye,target,now);
    try{renderer.render(canvas,eye,target,mobile,dt,player,scopeZoom,false,freeView.scene,torch,!!carPose?.dashboardActive);}
    finally{freeView.closeCabins();}
    freePhasePeak('render',renderStart);
    updateMinimap(now,vr);
    if(now-lastInteractionHint>=100){lastInteractionHint=now;updateInteractionHint(vr);}const frameMs=performance.now()-frameStart;updatePerformanceHud(now,frameMs);sampleClientPerformance(now,frameMs);return;
  }
  if(lobbyState){
    renderer.setHotelOpenings(lobbyState.slot,{},true);
    renderer.lobby.step(dt,player,!first&&!vr&&Math.hypot(eye[0]-player.x,eye[2]-player.z)>.5);
    audio.listener(eye,d);updateGreeting(now,eye,d);
    renderer.equip(null,false);renderer.render(canvas,eye,target,mobile,dt,player,false,true,null,torch);
    updateMinimap(now,vr);
    if(performance.now()-lastInteractionHint>=100){lastInteractionHint=performance.now();updateInteractionHint(vr);}
    return;
  }
  $('npc-greeting').hidden=true;
  const openings=renderer.setHotelOpenings(accountProfile?.slot,state.walls||{});
  if(openings.hall)renderer.lobby.step(dt,null,false);
  renderer.setDoorOpen?.(!lobbyEnabled&&state.unlocked);
  const phase=roomPhase(now);if(phase!==null)renderer.setWorldDaylight(phase,state.decor||{});
  renderer.advanceCurtains?.(dt,state.decor||{});
  if(state.unlocked&&!lobbyEnabled){part([0,-.12,-10],[10,.24,10],'a8a69a');part([-4.8,1.4,-10],[.2,2.8,10],'c1b6a6');part([4.8,1.4,-10],[.2,2.8,10],'c1b6a6');part([0,1.4,-15],[10,2.8,.2],'c1b6a6');}
  for(let [id,b] of Object.entries(bodies)){
    let o=spec[id],hp=state.objects[id];
    if(o.imported){renderer.roomModels.drawBody(id,b,hp,o.extent);if(!hp&&!debris.some(d=>d.source===id)){for(let i=0;i<3;i++){const a=i*2.1;part([b.p[0]+Math.cos(a)*.15,Math.max(.04,o.row.y+.04),b.p[2]+Math.sin(a)*.15],[.12,.07,.09],o.c,a);}}continue;}
    if(o.decor){renderer.drawMovableDecor(id,b.p,o.s,b.q,hp>0,id===held);continue;}
    if(hp>0){if(!renderer.drawModel(id,b.p,o.s,hp,o.max,b.q)&&!o.asset)part(b.p,o.s,id==='window'?o.c:hp<o.max?'947665':o.c,0,b.q);}else {for(let i=0;i<4;i++){let a=i*1.73;const at=state.placements?.[id]||o.p,x=id==='window'?-4.42:at[0];part([x+Math.cos(a)*.19,at[1]-o.s[1]/2+.032,at[2]+Math.sin(a)*.26],id==='window'?[.13,.012,.08]:[.23,.06,.12],o.c,a);}}
  }
  for(let b of debris)draw(b);
  const third=!first&&!vr&&!posture&&Math.hypot(eye[0]-player.x,eye[2]-player.z)>.5;
  renderer.showCharacter(player,third&&started,dt,!posture&&(keys.has('KeyW')||keys.has('KeyA')||keys.has('KeyS')||keys.has('KeyD')||Math.hypot(...touchMove)>.05),started&&!vr,{posture,weapon:equipped});
  renderer.syncMarks(state.marks||[]);
  if(started&&active)audio.listener(eye,d);renderer.equip(equipped,first&&started&&!scopeZoom);renderer.render(canvas,eye,target,mobile,dt,player,scopeZoom,false,null,torch);roomWorldStatus(now);
  updateMinimap(now,vr);
  if(performance.now()-lastInteractionHint>=100){lastInteractionHint=performance.now();updateInteractionHint(vr);}
}
setInterval(()=>{if(started&&!busy&&!freeState&&!tacticalArena&&!tacticalLoading)refresh().catch(()=>{});},3000);

// WebXR is optional, detected at runtime. Login and desktop/mobile controls remain independent.
async function setupXR(){
  const button=$('vr'), hint=$('vrstatus');const mode=renderer.xrMode;
  if(!mode){hint.textContent='VR in dieser Grafik-Engine nicht verfügbar';return;}
  const supported=await mode.supported();
  button.hidden=!supported;
  hint.textContent=supported?'VR bereit – nach dem Login starten':globalThis.isSecureContext?'Kein immersives WebXR erkannt':'VR benötigt HTTPS';
  if(!supported)return;
  mode.onEnd=()=>{xrEntering=false;first=xrReturnFirst;player.y=0;player.vy=0;clearControls();document.body.classList.remove('xr-playing');button.textContent='VR starten';button.disabled=false;active=$('phone').hidden&&$('arsenal').hidden;};
  mode.onAction=(type,ray)=>{if(!canPlay())return;if(lobbyState){if(type==='select')interact(ray);return;}if(type==='repair'){repair(ray);return;}if(!equipped&&lobbyEnabled&&doorInView(interactionTarget(ray),ray)){interact(ray);return;}if(!equipped&&!busy){const primary=primaryInteraction(interactionTarget(ray),ray);if(primary?.op==='toggle_curtains'||primary?.op==='toggle_light'||primary?.op==='toggle_window'){action(primary.op,primary.id);return;}}if(!lobbyEnabled&&!state.unlocked&&Math.abs(player.x)<1.5&&player.z<-3.25){$('notice').textContent='Weitere Welt noch nicht verfügbar.';return;}fire(ray);};
  button.onclick=async()=>{
    if(xrEntering||!started||!canPlay())return;if(freeState){$('notice').textContent='Free World zunächst im Desktop- oder Touch-Modus verwenden.';return;}
    if(mode.active){await mode.end();return;}
    if(posture&&!leavePosture())return;
    xrEntering=true;button.disabled=true;xrReturnFirst=first;clearControls();if(held){bodies[held]=savedBody(state,held);held=null;}document.exitPointerLock?.();first=true;player.y=0;player.vy=0;
    try{await mode.enter();document.body.classList.add('xr-playing');button.textContent='VR beenden';}
    catch(e){first=xrReturnFirst;hint.textContent='VR-Start fehlgeschlagen: '+e.message;$('notice').textContent=hint.textContent;}
    finally{xrEntering=false;button.disabled=false;}
  };
}

const qualityChoice=$('quality'), lightChoice=$('lighting'), status=$('assetstatus'), frameChoice=$('frame-limit');
try{frameLimit=normalizedFrameLimit(localStorage.getItem('sl_frame_limit'));}catch{}
frameChoice.value=String(frameLimit);
frameChoice.addEventListener('change',()=>{
 frameLimit=normalizedFrameLimit(frameChoice.value);frameChoice.value=String(frameLimit);
 try{localStorage.setItem('sl_frame_limit',String(frameLimit));}catch{}
 framePacer.reset();freePerf?.resetWindow();performanceHudAt=-Infinity;
});
showPhonePage('welcome');updatePhone();
qualityChoice.value=sessionStorage.getItem('sl_quality')||'auto';
lightChoice.value=sessionStorage.getItem('sl_lighting')||'lebombo';
function changeProfile(){sessionStorage.setItem('sl_quality',qualityChoice.value);sessionStorage.setItem('sl_lighting',lightChoice.value);location.reload();}
qualityChoice.addEventListener('change',changeProfile);lightChoice.addEventListener('change',changeProfile);
// The account screen must never depend on WebGL or hotel downloads. Load
// the expensive scene only after a deliberate login/continue/play action.
async function reportStartupFailure(stage,e){
  const detail=startupError(e),message=stage+': '+detail;
  console.error('Second Live Startfehler',stage,e);finishPhoneBoot();
  status.textContent=message;$('error').hidden=false;$('error').textContent=message;
  worldLoading.open('Second Live konnte nicht starten');worldLoading.update({phase:stage,detail:stage==='WebGL-2-Grafikkontext'?'Bitte WebGL 2 und die Hardwarebeschleunigung im Browser prüfen.':'Der Spielstart kann erneut versucht werden.'});
  if(await worldLoading.retry(new Error(detail),{retryLabel:'Erneut laden',cancelLabel:'Schließen'}))location.reload();
  worldLoading.close();
}
function startupDeadline(task,ms,label){
  let timer;
  return Promise.race([Promise.resolve().then(task),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(label+' antwortet nicht (Zeitlimit '+Math.round(ms/1000)+' s)')),ms);})]).finally(()=>clearTimeout(timer));
}
async function ensureGraphics(){
  if(graphicsReady)return true;
  if(graphicsTask){
    const ready=await graphicsTask;
    if(!ready)$('loginerror').textContent='Grafikstart fehlgeschlagen. Bitte die Seite neu laden, um die Grafik erneut zu initialisieren.';
    return ready;
  }
  graphicsTask=(async()=>{
    let stage='WebGL-2-Grafikkontext';
    try{
      const q=qualityChoice.value==='auto'?(matchMedia('(pointer:coarse)').matches||innerWidth<800?'1k':'2k'):qualityChoice.value;
      startPhoneBoot();bootPhase(2,'Grafik und Hotel werden vorbereitet');
      await nextPaint();
      renderer=new RoomRenderer(canvas,q,lightChoice.value,t=>{status.textContent=t;if(!graphicsReady){$('phone-boot-status').textContent=t;stage=t;}});
      renderer.onWeaponAssetChanged=id=>refreshWeaponCard(id);
      stage='Hotel-Grafikdateien';
      await renderer.load(spec,objects);
      for(const id of weaponIds)refreshWeaponCard(id);
      $('m16-credit').textContent=renderer.m16Credit||'Lokale Spielrequisite';
      $('realismstatus').textContent=(freeEnabled?'Live-Fensterausblick auf die Free World':'Fensterausblick: neutraler Himmel')+' · Hotelzimmer: modellierte Stoffe und Möbel'+' · Tür: '+(renderer.realismStatus?.door==='ready'?'Originalmodell':'Lokale Kassettentür')+' · Hände: '+(renderer.realismStatus?.hands==='ready'?'WebXR-Originalmodelle':'Modell nicht vollständig verfügbar');
      status.textContent='Rapier-Physik wird geladen …';bootPhase(3,'Physik wird vorbereitet');
      stage='Rapier-Physik';
      physicsWorld=await startupDeadline(()=>RoomPhysics.create(room.filter(o=>!movableDecor(o.surfaceId)),spec),30000,stage);
      if(renderer.renderer.getContext().isContextLost()){stage='WebGL-2-Grafikkontext';throw Error('Grafikkontext während des Ladens verloren. Bitte erneut laden.');}
      status.textContent='Fotomaterialien und Rapier-Physik bereit'+(renderer.startupReducedTextures?' · '+renderer.startupReducedTextures+' Textur(en) vorübergehend in 1K geladen':'');
      renderer.setCharacter(accountProfile||{avatar:DEFAULT_CHARACTER});
      framePacer.reset();renderer.setLoop(frame);void setupXR().catch(e=>console.warn('WebXR:',e));
      graphicsReady=true;
      bootPhase(4,'Bereit');finishPhoneBoot();
      return true;
    }catch(e){await reportStartupFailure(stage,e);return false;}
  })();
  return graphicsTask;
}
(async()=>{
  let stage='Verbindung zum Spielserver';
  try{
    bootPhase(1,stage);
    const health=await startupHealth({onRetry:()=>bootPhase(1,'Spielserver startet noch · erneuter Verbindungsversuch …')});
    protectedGame=health.requires_game_token===true; personalWorld=health.personal_world===true;lobbyEnabled=health.hotel_lobby===true;freeEnabled=health.free_world===true;$('phone-app-free').hidden=!freeEnabled;accountsEnabled=health.accounts===true; $('game-auth').hidden=!protectedGame;$('account-access').hidden=!accountsEnabled;$('start').hidden=accountsEnabled;setAuthMode('login');
    // A stalled profile lookup must not keep the handset on its boot logo.
    if(accountsEnabled){
      stage='Kontositzung wird geprüft';bootPhase(2,stage);
      try{if(protectedGame)token=$('token').value;applyAccount(await accountRequest({action:'profile'},8000));showAccountResume();}
      catch(e){if(e.status!==401){console.warn('Konto:',e.message);$('loginerror').textContent='Kontositzung konnte nicht geprüft werden. Bitte melde dich erneut an.';}}
    }
    loginReady=true;$('start').disabled=false;authButtons();
    status.textContent='Grafik wird beim Spielbeitritt geladen.';
    bootPhase(4,'Bereit');finishPhoneBoot();
  }catch(e){await reportStartupFailure(stage,e);}
})();
