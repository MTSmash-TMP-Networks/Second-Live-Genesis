// Real authenticated game client, original assets, shared doors and server movement.
// This harness appends a test-only bridge to the served game module. It observes
// the existing scene and walks through the normal server update protocol with
// full-body client collision checks; it never replaces models or teleports.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';

const origin=new URL(process.argv[2]||'http://127.0.0.1:8765').origin;
const output='test-results/hospital';
await fs.mkdir(output,{recursive:true});
const errors=[],graphicsErrors=[],external=[],assetErrors=[],captures=[],doorChecks=[],repairChecks=[],transportChecks=[];
let lastSnapshot=null,captureBusy=false;
const deadline=async(label,ms,operation)=>{
 let timer;
 try{return await Promise.race([operation(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(label+' exceeded '+ms+' ms')),ms);})]);}
 finally{clearTimeout(timer);}
};

// Freeze only the game loop; loading UI and model preparation keep real paints.
// This bridge is injected into the QA page and never shipped in the game.
function installHospitalFramePacing(getRenderer,getFrame){
 let held=false;
 Object.defineProperty(window,'__slCiHoldFrame',{value:async()=>{
  const renderer=getRenderer();
  if(!renderer)throw Error('Hospital frame hold requires the real renderer');
  if(!held){renderer.setLoop(null);held=true;}
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
 }});
 Object.defineProperty(window,'__slCiResumeFrame',{value:()=>{
  if(!held)return;
  getRenderer().setLoop(getFrame());held=false;
 }});
}

// Executed in the lexical scope of the real /game.js only on this test page.
// Keeping the bridge here avoids shipping a production debug/teleport API.
function installHospitalQa(){
 const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 let renderContributions=null;
 const position=()=>[player.x,player.y,player.z];
 const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
 const transportSnapshot=()=>({mode:worldTransport.mode,snapshotKind:worldTransport.snapshotKind,snapshotBytes:worldTransport.snapshotBytes,decodeMs:worldTransport.decodeMs});
 const look=target=>{
  const eye=playerEye(),v=target.map((n,i)=>n-eye[i]);
  player.yaw=Math.atan2(-v[0],-v[2]);player.pitch=Math.atan2(-v[1],Math.hypot(v[0],v[2]));
  first=true;
 };
 const doors=()=>freeState?.hospital?.interior?.filter(item=>item.door)||[];
 const doorDistance=item=>Math.min(...item.door.triggers.map(([b,s])=>Math.hypot(...playerEye().map((v,i)=>Math.max(b[i]-v,0,v-b[i]-s[i])))));
 function textureBudget(){
  const textures=new Map(),sources=new Map();
  freeView?.scene?.traverse(node=>{
   for(const material of Array.isArray(node.material)?node.material:[node.material]){
    if(!material)continue;
    for(const texture of Object.values(material)){
     if(!texture?.isTexture)continue;
     const image=texture.source?.data||texture.image,width=image?.width,height=image?.height;
     if(!(width>0&&height>0))continue;
     textures.set(texture.uuid,width*height*4);
     sources.set(texture.source?.uuid||texture.uuid,width*height*4);
    }
   }
  });
  // This is a raw RGBA pixel estimate, not a GPU/process memory reading.
  return {textures:textures.size,sources:sources.size,textureRgbaBytes:[...textures.values()].reduce((a,b)=>a+b,0),sourceRgbaBytes:[...sources.values()].reduce((a,b)=>a+b,0)};
 }
 function snapshot(includeTextures=false,includeHospital=false){
  const medical=freeView?.traffic?.medical,models=medical?.stationModels;
  const shell=models?.get('hospital');let shellMeshes=0;medical?.station?.updateWorldMatrix(true,true);
  shell?.traverseVisible(o=>{if(o.isMesh)shellMeshes++;});
  return {scene:freeState?'free-world':lobbyState?'hotel-hall':started?'hotel-room':'login',position:position(),eye:playerEye(),
   yaw:player.yaw,pitch:player.pitch,rendered:framePacer.rendered,render:renderer?.worldStats||null,renderContributions,worldTransport:transportSnapshot(),
   shaderPrograms:renderer?.renderer?.info?.programs?.length??null,...(includeTextures?{textureBudget:textureBudget()}:{}),
   hospitalLights:(medical?.interiorLights||[]).map(l=>({attached:!!l.parent,intensity:l.intensity,visible:l.visible})),
   modelPending:{hospital:medical?.modelStatus?.hospital==='loading'?1:0,modules:[...(medical?.interiorModules?.values()||[])].filter(n=>!n.children.length).length,vehicles:freeView?.traffic?.loadPending??0,avatars:[...(freeView?.peers?.values()||[])].filter(a=>a.g?.userData?.realisticStatus==='loading').length},
   // Geometry is needed for the initial enclosure checks and a failure
   // artifact, not every frame/pose read. Sending it through CDP repeatedly
   // creates large copies in both the browser and the test driver.
   camera:renderer?.camera?.position?.toArray(),...(includeHospital?{hospital:freeState?.hospital||null}:{}),
   hospitalStatus:medical?.modelStatus?.hospital||'',hospitalError:medical?.modelErrors?.hospital||'',shellMeshes,shellFit:shell?.userData.buildingFit||null,
   modules:[...(medical?.interiorModules||[])].map(([id,node])=>({id,worldPosition:node.getWorldPosition(node.position.clone()).toArray(),loaded:node.children.length>0,error:node.userData.modelError||'',
    open:node.userData.hospitalOpen,leaves:(node.userData.hospitalDoors||[]).map(d=>({name:d.name||d.node?.name||'',position:d.pivot.position.toArray(),quaternion:d.pivot.quaternion.toArray()}))})),
   staff:(freeState?.npcs||[]).filter(n=>n.hospitalRole||String(n.activity||'').startsWith('hospital')).map(n=>({slot:n.slot,role:n.hospitalRole,activity:n.activity,position:n.position,modelStatus:freeView?.peers?.get(n.slot)?.g?.userData?.realisticStatus,visible:freeView?.peers?.get(n.slot)?.g?.visible})),
   nearbyDoors:doors().filter(d=>Math.abs(player.y-d.door.bounds[0][1])<.9&&doorDistance(d)<3).map(d=>({id:d.id,open:d.door.open,distance:doorDistance(d)})),
   leaseAgeMs:freeState?performance.now()-freeState.lastOK:null,networkPending:!!freeState?.pending,hp:freeState?.hp,notice:$('notice').textContent,clientBlocked:freeState?freeWalkBlocked(freeState,player.x,player.y,player.z):false};
 }
 function segment(from,to,vehicles=true,expectHeight=true){
  const obstacles=freeObstacles(freeState),count=Math.max(1,Math.ceil(Math.hypot(to[0]-from[0],to[2]-from[2])/.12)),points=[];
  let previous=from;
  for(let i=1;i<=count;i++){
   const x=from[0]+(to[0]-from[0])*i/count,z=from[2]+(to[2]-from[2])*i/count;
   const y=freeGround(obstacles,x,previous[1]+.30,z),point=[x,y,z];
   if(Math.abs(y-previous[1])>.301||terrainWater(freeState.terrain,x,z)>y+.06||
      (vehicles?freeWalkBlocked(freeState,x,y,z):freeBlocked(obstacles,x,y,z)))return null;
   points.push(point);previous=point;
  }
  return !expectHeight||Math.abs(previous[1]-to[1])<=.24?points:null;
 }
 async function join(){
  if(!started||!accountProfile)throw Error('Authenticated game entry required');
  clearControls();chooseWeapon('none');
  // The lobby uses the same software-rendering pacing as world navigation.
  // Its real request timeout is 3.5 seconds, so shader compilation must not
  // block an otherwise successful ordinary corridor update on this test page.
  await window.__slCiHoldFrame();
  await enterLobby();
  if(!lobbyState)throw Error('Real lobby entry failed: '+$('notice').textContent);
  const visit=lobbyState;visit.sending=true;
  try{
   // Follow the actual corridor with bounded movement, including its lease.
   for(const goal of [[0,0,player.z],[0,0,-LOBBY_LAYOUT.halfLength+1.5]]){
    while(distance(position(),goal)>.03){
     const from=position(),n=distance(from,goal),step=Math.min(.40,n),q=from.map((v,i)=>v+(goal[i]-v)*step/n);
     if(!lobbyWalkable(q[0],q[2]))throw Error('Lobby path is blocked');
     await sleep(step/3.2*1000);
     const result=await lobbyRequest({action:'update',lease:visit.lease,position:q,yaw:0,stance:'walk'});
     if(lobbyState!==visit)throw Error('Lobby lease changed during navigation');
     Object.assign(player,{x:q[0],y:q[1],z:q[2],yaw:0});visit.lastOK=performance.now();
     renderer.lobby.sync(result.peers||[]);
    }
   }
  }finally{visit.sending=false;}
  await enterFreeWorld();
  if(!freeState?.hospital)throw Error('Real world entry did not include a hospital: '+$('notice').textContent);
  // SwiftShader may spend longer than the ordinary lease compiling a newly
  // visible material. Pace rendering at inspection stations; navigation and
  // all authoritative collision/movement checks continue in the real client.
  await window.__slCiHoldFrame();
  installDrawCounters();
  return snapshot();
 }
 function installDrawCounters(){
  const gl=renderer.renderer,originalRender=gl.render.bind(gl),originalDraw=gl.renderBufferDirect.bind(gl);
  const categories=new WeakMap();
  let active=null;
  const category=object=>{
   if(categories.has(object))return categories.get(object);
   const med=freeView?.traffic?.medical,modules=new Set(med?.interiorModules?.values()||[]),shell=med?.stationModels?.get('hospital');
   let name='restOfScene';
   for(let p=object;p;p=p.parent){
    if(modules.has(p)){name='hospitalModules';break;}
    if(p===shell){name='hospitalShell';break;}
    if(p===med?.station){name='hospitalArchitecture';break;}
   }
   categories.set(object,name);return name;
  };
  gl.render=function(scene,...args){
   if(scene!==freeView?.scene)return originalRender(scene,...args);
   active=Object.fromEntries(['hospitalModules','hospitalShell','hospitalArchitecture','restOfScene'].map(k=>[k,{calls:0,triangles:0}]));
   try{return originalRender(scene,...args);}
   finally{renderContributions=active;active=null;}
  };
  gl.renderBufferDirect=function(camera,scene,geometry,material,object,group){
   const calls=gl.info.render.calls,triangles=gl.info.render.triangles;
   const result=originalDraw(camera,scene,geometry,material,object,group);
   if(active){const count=active[category(object)];count.calls+=gl.info.render.calls-calls;count.triangles+=gl.info.render.triangles-triangles;}
   return result;
  };
 }
 async function approach(goal){
  const start=position();
  if(segment(start,goal,false))return [start,goal];
  // A bounded A* search across actual world collision rows. No guessed road
  // coordinates and no opening/hiding obstacles to make the route pass.
  const unit=.75,heap=[],records=new Map(),key=(x,z)=>x+':'+z;
  const push=node=>{heap.push(node);let i=heap.length-1;while(i){const p=(i-1)>>1;if(heap[p].f<=node.f)break;heap[i]=heap[p];i=p;}heap[i]=node;};
  const pop=()=>{const out=heap[0],last=heap.pop();if(heap.length){let i=0;while(i*2+1<heap.length){let c=i*2+1;if(c+1<heap.length&&heap[c+1].f<heap[c].f)c++;if(heap[c].f>=last.f)break;heap[i]=heap[c];i=c;}heap[i]=last;}return out;};
  const heuristic=p=>Math.hypot(p[0]-goal[0],p[2]-goal[2]);
  const firstNode={x:0,z:0,p:start,g:0,f:heuristic(start),parent:null};records.set(key(0,0),firstNode);push(firstNode);
  let found=null,visited=0;
  while(heap.length&&visited++<150000){
   // Route planning must yield to the real 15-second world lease/poll loop.
   if(visited%64===0)await sleep(0);
   const node=pop();if(node.done)continue;node.done=true;
   if(heuristic(node.p)<1.6&&segment(node.p,goal,false)){found=node;break;}
   for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]){
    const x=node.x+dx,z=node.z+dz,id=key(x,z),old=records.get(id),g=node.g+Math.hypot(dx,dz)*unit;
    if(old&&(old.done||old.g<=g))continue;
    const px=start[0]+x*unit,pz=start[2]+z*unit;
    if(Math.abs(px)>149||Math.abs(pz)>149)continue;
    const py=freeGround(freeObstacles(freeState),px,node.p[1]+.30,pz),p=[px,py,pz];
    if(!segment(node.p,p,false))continue;
    const next={x,z,p,g,f:g+heuristic(p),parent:node};records.set(id,next);push(next);
   }
  }
  if(!found)throw Error('No physical route from real world spawn to hospital; visited '+visited+' nodes');
  const route=[goal];for(let n=found;n;n=n.parent)route.push(n.p);route.reverse();
  // Only collapse segments which remain clear under the same .12 m samples.
  const reduced=[route[0]];
  for(let i=0;i<route.length-1;){let j=Math.min(route.length-1,i+12);while(j>i+1&&!segment(route[i],route[j],false))j--;reduced.push(route[j]);i=j;}
  return reduced;
 }
 async function toggleDoor(id,opened){
  const item=doors().find(d=>d.id===id);
  if(!item)throw Error('Missing shared hospital door '+id);
  if(item.door.open===opened)return snapshot();
  const triggers=item.door.triggers.slice().sort((a,b)=>distance(playerEye(),a[0])-distance(playerEye(),b[0]));
  let aimed=false;
  for(const [b,s] of triggers){
   for(const height of [.55,.8,.35]){
    look([b[0]+s[0]/2,b[1]+s[1]*height,b[2]+s[2]/2]);
    if(freeDoorTarget(freeState)?.id===id){aimed=true;break;}
   }
   if(aimed)break;
  }
  if(!aimed)throw Error('Original door cannot be targeted through the actual player ray: '+id+' at '+position());
  await freeEdit('door');
  if(doors().find(d=>d.id===id)?.door.open!==opened)throw Error('Shared door operation rejected: '+id+' / '+$('notice').textContent);
  return snapshot();
 }
 const vehicleSnapshot=s=>(s.vehicles||[]).concat(s.serviceVehicles||[]).filter(row=>Array.isArray(row.position)).map(row=>({...row,position:row.position.slice()}));
 function crossedByTraffic(s,before,after,points){
  const bounds=s.hospital?.bounds;
  // A hospital collision discrepancy must fail even if a nearby car exists.
  if(!bounds||points.some(p=>p[0]>=bounds[0][0]-.5&&p[0]<=bounds[0][0]+bounds[1][0]+.5&&p[2]>=bounds[0][2]-.5&&p[2]<=bounds[0][2]+bounds[1][2]+.5))return false;
  const previous=new Map(before.map(row=>[row.id,row]));
  const current=new Map(after.map(row=>[row.id,row]));
  for(const id of new Set([...previous.keys(),...current.keys()])){
   const a=previous.get(id)||current.get(id),b=current.get(id)||a;
   const turn=Math.atan2(Math.sin((b.yaw||0)-(a.yaw||0)),Math.cos((b.yaw||0)-(a.yaw||0)));
   const count=Math.min(32,Math.max(1,Math.ceil(distance(a.position,b.position)/.12),Math.ceil(Math.abs(turn)/.04)));
   for(let i=0;i<=count;i++){
    const fraction=i/count,row={...b,position:a.position.map((v,j)=>v+(b.position[j]-v)*fraction),yaw:(a.yaw||0)+turn*fraction};
    if(points.some(point=>vehicleBlocked([row],...point)))return true;
   }
  }
  return false;
 }
 async function walk(route){
  if(!Array.isArray(route)||route.length<1)throw Error('Missing measured walking route');
  let travelled=0,steps=0,opened=0,trafficCorrections=0;const startedAt=performance.now();
  const transport={fullSnapshots:0,deltaSnapshots:0,first:null,last:null};
  for(const goal of route){
   if(!Array.isArray(goal)||goal.length!==3||!goal.every(Number.isFinite))throw Error('Invalid route point');
   let stalled=0,trafficRetries=0;
   while(Math.hypot(goal[0]-player.x,goal[2]-player.z)>.035){
    const s=freeState;if(!s||s.hp<=0)throw Error('Test player lost the live world');
    const from=position(),flat=Math.hypot(goal[0]-from[0],goal[2]-from[2]),length=Math.min(.48,flat);
    const proposed=[from[0]+(goal[0]-from[0])*length/flat,goal[1],from[2]+(goal[2]-from[2])*length/flat];
    // Use current reachable support; a high target cannot turn into a flight.
    proposed[1]=freeGround(freeObstacles(s),proposed[0],from[1]+.30,proposed[2]);
    let sampled=segment(from,proposed,true,false);
    if(!sampled){
     const nearby=doors().filter(d=>!d.door.open&&Math.abs(player.y-d.door.bounds[0][1])<.9&&doorDistance(d)<2.8).sort((a,b)=>doorDistance(a)-doorDistance(b));
     let operated=false;
     for(const door of nearby){try{await toggleDoor(door.id,true);opened++;operated=true;break;}catch(e){if(!/cannot be targeted/.test(e.message))throw e;}}
     if(operated){await sleep(150);continue;}
     if(stalled++<30){await sleep(200);continue;}
     throw Error('Actual walking path blocked at '+JSON.stringify({from,goal,proposed,nearby:nearby.map(d=>d.id)}));
    }
    stalled=0;const q=sampled.at(-1),yaw=Math.atan2(from[0]-q[0],from[2]-q[2]);
    s.editing=true;
    try{
     if(s.pending)await s.pending;
     // A pending ordinary poll may apply a real traffic correction. Plan
     // the next step from that accepted pose rather than a stale position.
     if(freeState!==s||distance(position(),from)>.001)continue;
     clearControls();
     const trafficBefore=vehicleSnapshot(s);
     await sleep(length/3.0*1000);
     const result=await freeRequest({...freeMove(s),position:q,yaw,stance:'walk',weapon:null});
     // Check the completed walking request, not an idle socket while a slow
     // original frame is inspected. HTTP fallback must not conceal a failed
     // full native-world baseline; a resumed connection may start with full.
     const network=transportSnapshot();
     if(!['Worker · WebSocket Δ','WebSocket Δ'].includes(network.mode)||!['full','delta'].includes(network.snapshotKind)||!(network.snapshotBytes>0))
      throw Error('Hospital walking update must use the real WebSocket transport: '+JSON.stringify(network));
     if(freeState!==s||result.life!==s.life)throw Error('World lease/life changed during physical traversal');
     applyFreeSnapshot(s,result);
     if(result.corrected||distance(result.position,q)>.01){
      // A real car may enter the sampled street segment during the request.
      // Retry only confirmed dynamic traffic; a static client/server mismatch
      // inside the hospital remains a hard regression failure.
      // The car may have cleared q by the response. Confirm its actual
      // swept hull between the two snapshots, at the relevant body poses.
      const traffic=crossedByTraffic(s,trafficBefore,vehicleSnapshot(s),[from,q,result.position]);
      if(traffic&&trafficRetries++<30){trafficCorrections++;await sleep(200);continue;}
      throw Error('Server rejected hospital walking position '+JSON.stringify({from,requested:q,accepted:result.position,corrected:result.corrected}));
     }
     trafficRetries=0;
     Object.assign(player,{x:result.position[0],y:result.position[1],z:result.position[2],yaw,pitch:0,vy:0,stance:'walk',eyeHeight:1.65});
     travelled+=distance(from,q);steps++;
     transport[network.snapshotKind==='delta'?'deltaSnapshots':'fullSnapshots']++;
     transport.first??=network;transport.last=network;
     if(steps%40===0)console.log('Hospital QA progress:',JSON.stringify({steps,travelled,elapsedMs:Math.round(performance.now()-startedAt),position:position(),rendered:framePacer.rendered}));
    }finally{s.editing=false;}
   }
   if(Math.abs(player.y-goal[1])>.25)throw Error('Unreachable floor height '+JSON.stringify({actual:position(),goal}));
  }
  if(steps>1&&!transport.deltaSnapshots)throw Error('Steady hospital walking must receive WebSocket deltas: '+JSON.stringify(transport));
  return {travelled,steps,opened,trafficCorrections,position:position(),worldTransport:transport};
 }
 let renderingSession=null;
 async function beginFrames(){
  const s=freeState;if(!s||s.editing||renderingSession)throw Error('Concurrent hospital frame operation');
  s.editing=true;renderingSession=s;
  if(s.pending)await s.pending;
  if(s.walkPending)await s.walkPending;
  clearControls();
  return {...freeMove(s),action:'walk_sync',sceneEpoch:s.collisionPacket?.epoch??-1};
 }
 async function endFrames(result,expected){
  const s=renderingSession;renderingSession=null;
  try{
   if(freeState!==s||result.life!==s.life)throw Error('Live world changed while rendering');
   // The ordinary gravity/frame loop must retain genuine floor support.
   if(distance(position(),expected)>.12)throw Error('Actual rendered player lost floor support: '+JSON.stringify({expected,actual:position()}));
   // The door mutation already received a complete authoritative scene
   // snapshot. Re-check post-render footing and lease with the game's
   // *existing* compact movement acknowledgement: a duplicate full scene
   // observe here used to marshal all six floors merely to check a position.
   // Walking + door editing still exercise the full authenticated delta path.
   const command=freeMove(s);command.action='walk_sync';
   const latest=await freeRequest(command);
   if(freeState!==s||latest.life!==s.life||latest.resync||latest.corrected||distance(latest.position,expected)>.01)
    throw Error('Live world changed during render completion');
   // The live compact acknowledgement also refreshes this paused test
   // page's client-side lease clock (the server was kept alive by real HTTP).
   s.lastOK=performance.now();
   return snapshot();
  }finally{if(s)s.editing=false;}
 }
 function doorVisibility(id){
  const module=freeView?.traffic?.medical?.interiorModules.get(id),camera=renderer.camera;
  if(!module)return [];
  freeView.scene.updateMatrixWorld(true);camera.updateMatrixWorld(true);
  const meshes=[];
  freeView.traffic.medical.station.traverseVisible(node=>{if(node.isMesh)meshes.push(node);});
  const ray=new freeView.impactMarks.ray.constructor(),eye=camera.getWorldPosition(camera.position.clone());
  const translucent=hit=>{const mat=Array.isArray(hit.object.material)?hit.object.material[hit.face?.materialIndex||0]:hit.object.material;return mat?.visible===false||(mat?.transmission||0)>.5||mat?.transparent&&mat.opacity<.65;};
  return (module.userData.hospitalDoors||[]).map(door=>{
   const leaf=door.leaf||door.node||door.pivot,originals=new Set();leaf.traverseVisible(node=>{if(node.isMesh)originals.add(node);});
   let samples=0,visible=0;
   for(const mesh of originals){
    const geometry=mesh.geometry,positions=geometry.attributes.position,index=geometry.index,count=index?.count||positions.count;
    // Sample actual triangle centroids, including the frame and handles.
    // The test fails if the leaf has moved into an opaque wall even when
    // its pivot still animates and the original meshes remain attached.
    const stride=Math.max(1,Math.ceil(count/3/36));
    for(let triangle=0;triangle<count/3;triangle+=stride){
     const point=eye.clone().set(0,0,0);
     for(let v=0;v<3;v++)point.add(eye.clone().fromBufferAttribute(positions,index?index.getX(triangle*3+v):triangle*3+v));
     point.multiplyScalar(1/3).applyMatrix4(mesh.matrixWorld);
     const screen=point.clone().project(camera);
     if(Math.abs(screen.x)>.98||Math.abs(screen.y)>.98||screen.z<-1||screen.z>1)continue;
     samples++;
     const direction=point.clone().sub(eye),distance=direction.length();ray.set(eye,direction.normalize());ray.far=distance+.02;
     const hit=ray.intersectObjects(meshes,false).find(hit=>originals.has(hit.object)||!translucent(hit));
     if(hit&&originals.has(hit.object))visible++;
    }
   }
   return {name:leaf.name,meshes:originals.size,samples,visible};
  });
 }
 async function furnitureRepairCycle(moduleId){
  const module=()=>freeState.hospital.interior.find(row=>row.id===moduleId);
  const object=id=>freeView.traffic.medical.interiorModules.get(moduleId)?.userData.hospitalObjects?.get(id);
  const signature=entry=>entry.nodes.flatMap(node=>{
   const ids=[];node.traverse(mesh=>{if(mesh.isMesh&&!mesh.userData.impactDecal)ids.push([mesh.uuid,mesh.geometry.uuid,...(Array.isArray(mesh.material)?mesh.material:[mesh.material]).map(material=>material.uuid)].join(':'));});return ids;
  }).sort();
  const pulseEye=()=>[player.x,player.y+(player.stance==='crouch'?1.02:1.58),player.z];
  const clearShot=(point,id)=>{
   look(point);
   const direction=dir(),obstacles=freeObstacles(freeState);
   const people=(freeState.npcs||[]).concat(freeState.peers||[]).filter(n=>n.hp>0).map(n=>({id:n.slot,hp:100,bounds:[[n.position[0]-.35,n.position[1],n.position[2]-.35],[.7,1.9,.7]]}));
   // The camera is normally 1.65 m high; the authoritative pulse starts at
   // 1.58 m. Both real rays must reach this same original object, without
   // crossing an NPC or another player's conservative body envelope.
   return [playerEye(),pulseEye()].every(eye=>{
    const hit=freeRay(eye,direction,obstacles,FREE_LAYOUT.reach,false,freeState.terrain);
    return hit?.id===id&&!freeRay(eye,direction,people,Math.max(0,hit.dist-.01),false);
   });
  };
  const refreshPeople=async()=>{
   const s=freeState;if(!s||s.editing)throw Error('Concurrent hospital furnishing acceptance operation');
   s.editing=true;
   try{
    if(s.pending)await s.pending;
    const result=await freeRequest(freeMove(s));
    if(freeState!==s||result.life!==s.life)throw Error('Live world changed during furnishing acceptance');
    applyFreeSnapshot(s,result);
   }finally{s.editing=false;}
  };
  let selected=null;
  const candidates=(module()?.parts||[]).filter(part=>part.furniture&&part.hp===100&&part.bounds[0][1]<player.y+1.6)
   .sort((a,b)=>distance(a.bounds[0],position())-distance(b.bounds[0],position()));
  for(const part of candidates){
   for(const piece of part.pieces||[{bounds:part.bounds}]){
    const [b,s]=piece.bounds,point=b.map((v,i)=>v+s[i]/2);
    if(distance(playerEye(),point)>FREE_LAYOUT.reach)continue;
    if(!clearShot(point,part.id))continue;
    selected={id:part.id,point};break;
   }
   if(selected)break;
  }
  if(!selected)throw Error('No reachable original hospital furnishing for live damage/repair acceptance: '+moduleId);
  const before=signature(object(selected.id)),hp=[];
  if(!before.length)throw Error('Original furnishing has no real meshes');
  // The sniper's one-round magazine needs rendered reload frames. Use the
  // ordinary M16 magazine and real elapsed cooldown for all three pulses.
  chooseWeapon('m16');
  if(equipped!=='m16'||ammo.m16<3)throw Error('Normal M16 magazine unavailable for damage/repair acceptance');
  for(let i=0;i<3;i++){
   let clear=false;
   for(let attempt=0;attempt<=12;attempt++){
    await refreshPeople();
    if(clearShot(selected.point,selected.id)){clear=true;break;}
    if(attempt<12)await sleep(200);
   }
   if(!clear)throw Error('Live character or scene blocks the original furnishing pulse: '+selected.id);
   const previousHp=module().parts.find(part=>part.id===selected.id).hp;
   await freeEdit('pulse','m16');
   const current=module().parts.find(part=>part.id===selected.id);hp.push(current.hp);
   if(current.hp>=previousHp)throw Error('Authoritative furnishing pulse was not accepted: '+JSON.stringify({selected,hp,notice:$('notice').textContent}));
   if(current.hp<=0)break;
   await sleep(550);
  }
  if(hp.at(-1)!==0||object(selected.id).nodes.some(node=>node.visible))throw Error('Destroyed furnishing did not disappear independently: '+JSON.stringify({selected,hp}));
  if(freeObstacles(freeState).some(part=>part.id===selected.id))throw Error('Destroyed furnishing still has live collision');
  chooseWeapon('none');look(selected.point);
  if(freeRepairTarget(freeState)?.id!==selected.id)throw Error('Destroyed original cannot be targeted by the real R action');
  await sleep(150);await freeEdit('repair');
  const restored=module().parts.find(part=>part.id===selected.id),after=signature(object(selected.id));
  if(restored.hp!==100||object(selected.id).nodes.some(node=>!node.visible)||JSON.stringify(before)!==JSON.stringify(after))throw Error('Repair did not restore the same original furnishing meshes/materials');
  if(!freeObstacles(freeState).some(part=>part.id===selected.id))throw Error('Repaired original collision is missing');
  return {id:selected.id,hp,restoredHp:restored.hp,originalMeshes:before.length,sameOriginals:true,collisionRestored:true};
 }
 async function observationPoint(candidates){
  const travelled=[position()];
  const clear=point=>!(freeState.npcs||[]).concat(freeState.peers||[]).some(n=>n.hp>0&&!n.vehicle&&Math.abs(n.position[1]-point[1])<2.1&&Math.hypot(n.position[0]-point[0],n.position[2]-point[2])<1.8);
  for(const candidate of candidates){
   const point=[candidate[0],freeGround(freeObstacles(freeState),candidate[0],player.y+.30,candidate[2]),candidate[2]];
   if(Math.abs(point[1]-candidate[1])>.25||!clear(point)||freeWalkBlocked(freeState,...point))continue;
   // approach() yields while planning to keep the live world lease active.
   // Wait for that real path before passing it to the movement protocol.
   let route;
   try{route=await approach(point);}
   catch(error){
    // A different clear vantage may have a route. Never swallow a walking,
    // lease, server collision or other actual game failure here.
    if(/^No physical route from real world spawn to hospital/.test(error.message))continue;
    throw error;
   }
   if(!Array.isArray(route)||route.length<2)throw Error('Hospital observation route was not resolved');
   await walk(route);travelled.push(...route.slice(1));
   if(clear(position()))return {position:position(),returnPath:travelled.reverse()};
  }
  throw Error('No physically reachable hospital observation point clear of live avatars');
 }
 Object.defineProperty(window,'__hospitalQa',{value:Object.freeze({snapshot,join,approach,walk,toggleDoor,look,beginFrames,endFrames,
  camera:target=>{look(target);return snapshot();},
  doorVisibility,furnitureRepairCycle,observationPoint,
  doorState:id=>{const d=doors().find(d=>d.id===id),m=freeView?.traffic?.medical?.interiorModules.get(id);return d&&{open:d.door.open,position:position(),leaves:(m?.userData.hospitalDoors||[]).map(leaf=>({position:leaf.pivot.position.toArray(),quaternion:leaf.pivot.quaternion.toArray()}))};}
 })});
}

const browser=await chromium.launch({headless:true,...(process.env.SECOND_LIVE_CHROMIUM?{executablePath:process.env.SECOND_LIVE_CHROMIUM}:{}),args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
const page=await browser.newPage({viewport:{width:960,height:640},deviceScaleFactor:1,hasTouch:true,isMobile:true});
const input=await page.context().newCDPSession(page);
const browserMetrics=await browser.newBrowserCDPSession().catch(()=>null);
await input.send('Performance.enable').catch(()=>{});
page.setDefaultTimeout(180000);
page.on('pageerror',e=>errors.push(e.message));
page.on('console',message=>{
 const s=message.text();
 if(s.startsWith('Hospital QA progress:'))console.log(s);
 if(/content.security.policy|refused to execute|unsafe.eval|WebGLProgram: Shader Error|GL_INVALID_FRAMEBUFFER_OPERATION|GL_INVALID_OPERATION|WebGL context lost/i.test(s))graphicsErrors.push(s);
 if(/Hospital module|hospital.*(?:failed|error|fallback)/i.test(s))assetErrors.push(s);
});
page.on('request',request=>{const u=new URL(request.url());if(['http:','https:'].includes(u.protocol)&&u.origin!==origin)external.push(request.url());});
page.on('response',response=>{if(!response.ok()&&/hospital.*(?:glb|json)/i.test(response.url()))assetErrors.push(response.status()+' '+response.url());});
await page.route('**/game.js',async route=>{
 const response=await route.fetch();
 assert.ok(response.ok(),'Real game module must be available');
 await route.fulfill({response,body:await response.text()+'\n;('+installHospitalFramePacing.toString()+')(()=>renderer,()=>frame);\n;('+installHospitalQa.toString()+')();\n'});
});
await page.addInitScript(()=>{
 sessionStorage.setItem('sl_quality','1k');
});
const read=async(includeHospital=false)=>lastSnapshot=await page.evaluate(includeHospital=>window.__hospitalQa.snapshot(false,includeHospital),includeHospital);
const stableFrame=async()=>{
 const before=(await read()).rendered;
 await page.waitForFunction(before=>{const s=window.__hospitalQa.snapshot();return s.scene==='free-world'&&s.rendered>=before+2&&s.render?.calls>0&&s.render?.triangles>0;},before,{timeout:120000});
 return read();
};
// Software rendering is functional coverage, not a hardware performance test.
// Between camera stations, only the real game's render loop is held. During rendered
// frames an authenticated, compact stationary walk update keeps the existing
// world lease alive even if SwiftShader blocks the page's JS thread.
// No server timing, state, model, geometry, or collision rule is substituted.
async function renderedPhase(operation){
 const move=await page.evaluate(()=>window.__hospitalQa.beginFrames());
 let lastResult=null,inFlight=null,heartbeatError=null,timer=null;
 const heartbeat=async()=>{
  const response=await page.request.post(origin+'/api/free-world',{data:move,timeout:6000});
  try{
   assert.ok(response.ok(),'Real stationary render update failed: '+await response.text());
   const result=await response.json();
   assert.equal(result.life,move.life,'Life changed during original scene rendering');
   assert.ok(!result.corrected&&result.position.every((v,i)=>Math.abs(v-move.position[i])<.01),'Server rejected the actual rendered standing position');
   lastResult=result;
  }finally{await response.dispose();}
 };
 try{
  await heartbeat();
  timer=setInterval(()=>{if(!inFlight)inFlight=heartbeat().catch(error=>{heartbeatError??=error;}).finally(()=>{inFlight=null;});},1000);
  await page.evaluate(()=>window.__slCiResumeFrame());
  const result=await operation();
  if(heartbeatError)throw heartbeatError;
  return result;
 }finally{
  await deadline('Hold inspected original frame',45000,()=>page.evaluate(()=>window.__slCiHoldFrame())).catch(()=>{});
  if(timer)clearInterval(timer);
  if(inFlight)await inFlight;
  if(lastResult)await page.evaluate(({result,expected})=>window.__hospitalQa.endFrames(result,expected),{result:lastResult,expected:move.position});
  if(heartbeatError)throw heartbeatError;
 }
}
async function capture(name,target){
 if(target)await page.evaluate(target=>window.__hospitalQa.camera(target),target);
 return renderedPhase(async()=>{
 await stableFrame();
 captureBusy=true;
 try{
  const frame=await deadline('Freeze actual hospital frame',45000,()=>page.evaluate(async()=>{await window.__slCiHoldFrame();return window.__hospitalQa.snapshot(true);}));
  const {data}=await deadline('Capture actual hospital compositor',120000,()=>input.send('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false,optimizeForSpeed:true}));
  const png=Buffer.from(data,'base64');
  assert.ok(png.length>1000&&png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),'Invalid real browser screenshot');
  assert.equal(png.readUInt32BE(16),960);assert.equal(png.readUInt32BE(20),640);
  await fs.writeFile(output+'/'+name+'.png',png);
  // Diagnostics must not turn an unsupported CDP metric into a game failure.
  const memory=await deadline('Read-only render memory metrics',10000,async()=>{
   if(!browserMetrics)throw Error('Browser process metrics unsupported');
   const [performanceMetrics,processInfo]=await Promise.all([input.send('Performance.getMetrics'),browserMetrics.send('SystemInfo.getProcessInfo')]);
   const metrics=Object.fromEntries(performanceMetrics.metrics.map(m=>[m.name,m.value]));
   const processes=await Promise.all(processInfo.processInfo.map(async p=>{
    const status=await fs.readFile('/proc/'+p.id+'/status','utf8').catch(()=>''),rss=status.match(/^VmRSS:\s+(\d+)\s+kB/m);
    return {type:p.type,id:p.id,cpuTime:p.cpuTime,rssBytes:rss?Number(rss[1])*1024:null};
   }));
   return {jsHeapUsedBytes:metrics.JSHeapUsedSize,jsHeapTotalBytes:metrics.JSHeapTotalSize,driverRssBytes:process.memoryUsage().rss,processes};
  }).catch(error=>({measurementError:String(error).slice(0,300)}));
  const result={name,bytes:png.length,position:frame.position,camera:frame.camera,yaw:frame.yaw,pitch:frame.pitch,render:frame.render,renderContributions:frame.renderContributions,shaderPrograms:frame.shaderPrograms,hospitalLights:frame.hospitalLights,modelPending:frame.modelPending,textureBudget:frame.textureBudget,memory,hospitalStatus:frame.hospitalStatus,loadedModules:frame.modules.filter(m=>m.loaded).length};
  captures.push(result);console.log('Real hospital frame:',JSON.stringify(result));return frame;
 }finally{captureBusy=false;}
 });
}
const worldPoint=(p,offset)=>p.map((v,i)=>v+offset[i]);
const reversed=p=>p.slice().reverse();
function exteriorSplit(route,remaining=24){
 let distance=0;
 for(let i=route.length-1;i>0;i--){
  const a=route[i-1],b=route[i],length=Math.hypot(...b.map((v,j)=>v-a[j]));
  if(distance+length>=remaining){
   const fraction=(remaining-distance)/length,p=b.map((v,j)=>v+(a[j]-v)*fraction);
   return [route.slice(0,i).concat([p]),[p].concat(route.slice(i))];
  }
  distance+=length;
 }
 return [[route[0]],route];
}
// Collapse only exactly collinear route points; wall/stair clearance remains
// checked every .12 m by walk(), including every intermediate floor support.
function compact(route){
 const out=[];
 for(const point of route){
  if(out.length>=2){const a=out.at(-2),b=out.at(-1),u=[b[0]-a[0],b[2]-a[2]],v=[point[0]-b[0],point[2]-b[2]];
   if(Math.abs(u[0]*v[1]-u[1]*v[0])<1e-7&&u[0]*v[0]+u[1]*v[1]>0&&Math.abs(point[1]-a[1])<.08){out[out.length-1]=point;continue;}}
  out.push(point);
 }
 return out;
}
async function walk(route,label){
 const result=await deadline('Physical route '+label,420000,()=>page.evaluate(route=>window.__hospitalQa.walk(route),compact(route)));
 transportChecks.push({label,steps:result.steps,...result.worldTransport});
 console.log('Server-accepted hospital route:',label,JSON.stringify(result));return result;
}
async function assertDoorMotion(id,viewpoint,aim){
 await page.evaluate(id=>window.__hospitalQa.toggleDoor(id,false),id);
 await renderedPhase(stableFrame);
 const closed=await page.evaluate(id=>window.__hospitalQa.doorState(id),id);
 assert.ok(closed&&!closed.open&&closed.leaves.length,'Closed original hospital leaves missing');
 await page.evaluate(id=>window.__hospitalQa.toggleDoor(id,true),id);
 const observation=await page.evaluate(points=>window.__hospitalQa.observationPoint(points),[viewpoint]);
 await page.evaluate(target=>window.__hospitalQa.camera(target),aim);
 await renderedPhase(()=>page.waitForFunction(({id,closed})=>{
  const state=window.__hospitalQa.doorState(id);
  return state?.open&&state.leaves.every((leaf,i)=>Math.abs(leaf.quaternion.reduce((sum,v,j)=>sum+v*closed.leaves[i].quaternion[j],0))<.96);
 },{id,closed},{timeout:45000}));
 const opened=await page.evaluate(id=>window.__hospitalQa.doorState(id),id);
 const visibility=await page.evaluate(id=>window.__hospitalQa.doorVisibility(id),id);
 assert.ok(visibility.length&&visibility.every(leaf=>leaf.meshes>0&&leaf.samples>0&&leaf.visible>0),'Opened original entrance leaves must remain visible outside their walls: '+JSON.stringify(visibility));
 doorChecks.push({id,closed,opened,visibility});
 console.log('Shared hospital door, native hinge animation and visible original leaves verified:',id);
 return observation;
}

try{
 const health=await page.request.get(origin+'/api/health'),h=await health.json();
 assert.ok(h.ok&&h.accounts&&h.free_world&&h.graphics_assets&&!h.requires_game_token,'Built isolated game server required');
 const credentials={email:'hospital-browser@example.invalid',password:'Hospital-browser-12345'};
 let auth=await page.request.post(origin+'/api/account',{data:{action:'register',nickname:'HospitalTester',...credentials}});
 if(!auth.ok())auth=await page.request.post(origin+'/api/account',{data:{action:'login',...credentials}});
 assert.ok(auth.ok(),'Real hospital QA account login failed: '+await auth.text());
 await page.goto(origin,{waitUntil:'domcontentloaded'});
 await page.waitForFunction(()=>{
  const error=document.getElementById('error');
  if(error&&!error.hidden)throw Error(error.textContent+' / '+document.getElementById('assetstatus').textContent);
  const button=document.getElementById('account-continue');return button&&!button.disabled&&button.offsetParent!==null;
 });
 console.log('Hospital QA: authenticated original game graphics ready');
 await page.locator('#account-continue').click();
 await page.locator('#character-save').waitFor({state:'visible'});await page.locator('#character-save').click();
 await page.waitForFunction(()=>document.body.classList.contains('playing')&&!!window.__hospitalQa);
 await deadline('Actual hotel and world entry',120000,()=>page.evaluate(()=>window.__hospitalQa.join()));
 console.log('Hospital QA: actual hotel corridor and world session entered');
 await page.waitForFunction(()=>{
  const s=window.__hospitalQa.snapshot();
  if(s.hospitalError||s.modules.some(m=>m.error))throw Error(JSON.stringify({shell:s.hospitalError,modules:s.modules.filter(m=>m.error)}));
  return s.hospitalStatus.startsWith('ready')&&s.shellMeshes>0&&s.modules.length>=7&&s.modules.every(m=>m.loaded);
 },null,{timeout:180000,polling:100});
 const profileResponse=await page.request.get(origin+'/assets/polyhaven/hospital-interior-profile.json');
 assert.ok(profileResponse.ok(),'Built hospital profile must be delivered by the real server');
 const profile=await profileResponse.json(),layout=profile.layout;
 assert.equal(layout?.verified,true);assert.ok(layout.levels.length>=2);
 const initial=await read(true),station=initial.hospital,offset=station.origin;
 assert.equal(initial.modules.length,layout.modules.length,'Actual hospital must contain the complete measured layout');
 assert.ok(initial.hospitalStatus.includes('Original'),'Original exterior GLB required');
 assert.ok(initial.staff.length>=4,'Live hospital staff and patients must be present in the world');
 for(const height of layout.levels)assert.ok(initial.staff.some(n=>Math.abs(n.position[1]-offset[1]-height)<.30),'No staff on hospital floor '+height);
 const shell=station.modelFit.hospital,shellBounds=shell.shell?.interiorBounds;
 assert.ok(shellBounds,'Measured enclosed original hospital volume is required');
 assert.ok(initial.shellFit?.scale.every(v=>Math.abs(v-shell.nativeScale)<1e-6),'Displayed original shell scale differs from the measured runtime profile');
 for(const item of station.interior){
  const module=profile.modules[item.asset],rendered=initial.modules.find(m=>m.id===item.id);
  assert.equal(item.hash,module.nativeHash,'Actual module identity '+item.id);
  assert.ok(rendered&&rendered.worldPosition.every((v,i)=>Math.abs(v-item.position[i])<.0001),'Displayed hospital module has a different world transform: '+item.id);
  const quarter=Math.round(item.yaw/(Math.PI/2)),size=quarter%2?[module.size[2],module.size[1],module.size[0]]:module.size;
  const local=item.position.map((v,i)=>v-offset[i]),lo=[local[0]-size[0]/2,local[1],local[2]-size[2]/2];
  for(let i=0;i<3;i++)assert.ok(lo[i]>=shellBounds[0][i]-.11&&lo[i]+size[i]<=shellBounds[0][i]+shellBounds[1][i]+(item.id==='hospital-module:entry'&&i===2?.13:.11),'Actual hospital module lies outside the original enclosed building: '+item.id+' axis '+i);
 }
 console.log('Hospital QA: all original modules loaded and enclosed',JSON.stringify({rendered:initial.rendered,render:initial.render,moduleCount:initial.modules.length,leaseAgeMs:initial.leaseAgeMs}));
 const routes=Object.fromEntries(Object.entries(layout.routes).map(([id,route])=>[id,route.map(p=>worldPoint(p,offset))]));
 assert.ok(routes.entry?.length>=2&&routes.reception?.length>=2,'Main entry and reception routes required');
 const wards=Object.keys(routes).filter(id=>/^ward-\d+$/.test(id)).sort((a,b)=>Number(a.slice(5))-Number(b.slice(5)));
 assert.ok(wards.length>=2,'At least two furnished ward floors required');
 const planningStarted=Date.now();
 const approach=await deadline('Find real world approach',120000,()=>page.evaluate(goal=>window.__hospitalQa.approach(goal),routes.entry[0]));
 console.log('Hospital QA: actual world approach planned',JSON.stringify({elapsedMs:Date.now()-planningStarted,points:approach.length,start:approach[0],end:approach.at(-1)}));
 const [outside,entranceApproach]=exteriorSplit(approach);
 await walk(outside,'world-spawn-to-hospital-exterior');
 const native=station.modelFit.hospital;
 await capture('00-original-hospital',worldPoint(native.center.map((v,i)=>v+(i===1?native.size[1]*.32:0)),offset));
 await walk(entranceApproach,'exterior-to-main-entrance');
 const aim=routes.entry.at(-1).map((v,i)=>v+(i===1?1.4:0));
 await capture('01-original-main-entrance',aim);
 const entryDoor=(await read()).nearbyDoors.find(d=>d.id==='hospital-module:entry');
 assert.ok(entryDoor,'Main entrance must be reachable from outside');
 const entranceAim=worldPoint([0,1.30,-.10],offset);
 const outsideDoorObservation=await assertDoorMotion(entryDoor.id,worldPoint([0,layout.levels[0],2.2],offset),entranceAim);
 await capture('01b-open-entrance-outside',entranceAim);
 await walk(outsideDoorObservation.returnPath,'entrance-outside-observation-to-route');
 await walk(routes.entry,'main-entrance-visible-leaves-inside');
 const insideDoorObservation=await page.evaluate(points=>window.__hospitalQa.observationPoint(points),[worldPoint([0,layout.levels[0],-2.2],offset)]);
 await capture('01c-open-entrance-inside',entranceAim);
 const insideVisibility=await page.evaluate(id=>window.__hospitalQa.doorVisibility(id),entryDoor.id);
 assert.ok(insideVisibility.length&&insideVisibility.every(leaf=>leaf.visible>0),'Opened original entrance must also remain visible from inside: '+JSON.stringify(insideVisibility));
 doorChecks.at(-1).insideVisibility=insideVisibility;
 doorChecks.at(-1).insidePosition=insideDoorObservation.position;
 await walk(insideDoorObservation.returnPath,'entrance-inside-observation-to-route');
 await walk(reversed(routes.entry),'main-entrance-return-to-approach');
 await walk(routes.reception,'main-entrance-to-reception');
 const receptionModule=station.interior.find(item=>item.asset==='hospital-reception');
 assert.ok(receptionModule,'Original reception furnishing required');
 const receptionSize=profile.modules['hospital-reception'].size;
 const observation=await page.evaluate(points=>window.__hospitalQa.observationPoint(points),[[-4,-3],[-3.5,-2.5],[-4.5,-3.5],[-3,-3.5]].map(([x,z])=>worldPoint([x,layout.levels[0],z],offset)));
 console.log('Physically reached unobstructed reception observation point:',JSON.stringify(observation.position));
 // This clear view covers the curved desk, chair and west divider. Aiming at
 // the module's bounding-box centre faces the nearby opaque divider instead.
 await capture('02-reception',[receptionModule.position[0]-receptionSize[0]*.40,receptionModule.position[1]+1.25,receptionModule.position[2]]);
 await capture('02b-floor-seams',worldPoint([-4,layout.levels[0],0],offset));
 await walk(observation.returnPath,'foyer-observation-to-reception');
 await walk(reversed(routes.reception),'reception-to-entry');
 for(const [index,name] of [wards[0],wards.at(-1)].entries()){
  await walk(routes[name],'entry-to-'+name);
  const s=await read();assert.ok(!s.clientBlocked,'Player overlaps actual ward collision');
  const expected=routes[name].at(-1);
  assert.ok(Math.abs(s.position[1]-expected[1])<.10,'Wrong actual ward floor');
  if(index)assert.ok(s.position[1]-routes[wards[0]].at(-1)[1]>3,'Highest ward was not reached by stairs');
  const item=station.interior.find(item=>item.id==='hospital-module:'+name);
  assert.ok(item,'Original ward module missing');
  const wardObservation=await page.evaluate(points=>window.__hospitalQa.observationPoint(points),[[0,-2],[0,-2.4],[-.3,-2.1],[.2,-2.1]].map(([x,z])=>[expected[0]+x,expected[1],expected[2]+z]));
  await capture(index?'04-upper-ward':'03-ground-ward',item.position.map((v,i)=>v+(i===0?1.7:1.1)));
  if(!index){
   const repair=await page.evaluate(id=>window.__hospitalQa.furnitureRepairCycle(id),item.id);
   repairChecks.push(repair);console.log('Real hospital furniture damage and R repair:',JSON.stringify(repair));
  }
  await walk(wardObservation.returnPath,name+'-observation-to-route');
  await walk(reversed(routes[name]),name+'-to-entry');
 }
 const final=await renderedPhase(stableFrame);
 assert.ok(final.render.calls>0&&final.render.triangles>1000&&final.shellMeshes>0);
 assert.ok(final.modules.every(m=>m.loaded&&!m.error));
 const gl=await page.locator('#world').evaluate(canvas=>{const gl=canvas.getContext('webgl2');return !!gl&&!gl.isContextLost();});
 assert.ok(gl,'Actual game WebGL2 context required');
 assert.deepEqual(errors,[],'Uncaught full-game browser error');assert.deepEqual(graphicsErrors,[],'CSP/WebGL error');
 assert.deepEqual(assetErrors,[],'Original hospital asset failure');assert.deepEqual(external,[],'Game assets must remain local');
 await fs.writeFile(output+'/diagnostics.json',JSON.stringify({status:'passed',levels:layout.levels,moduleCount:initial.modules.length,doorChecks,repairChecks,transportChecks,captures,final,errors,graphicsErrors,assetErrors,external},null,2));
 console.log('Actual full-game hospital: original single building, reception, lower/upper wards, shared door animation and server-accepted stair traversal verified.');
}catch(error){
 const diagnostic=await deadline('Hospital failure diagnostics',15000,()=>read(true)).catch(()=>lastSnapshot);
 await fs.writeFile(output+'/diagnostics.json',JSON.stringify({status:'failed',error:String(error),diagnostic,doorChecks,repairChecks,transportChecks,captures,errors,graphicsErrors,assetErrors,external},null,2));
 console.error('Hospital browser regression:',String(error),JSON.stringify({position:diagnostic?.position,notice:diagnostic?.notice,worldTransport:diagnostic?.worldTransport,errors,graphicsErrors,assetErrors}));
 if(!captureBusy&&diagnostic?.scene==='free-world')await capture('failure').catch(()=>{});
 throw error;
}finally{await browser.close();}
