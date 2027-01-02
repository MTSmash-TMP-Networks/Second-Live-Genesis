import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {splitSolids} from './structure_fracture.js';
import {bindSceneIndex} from './free_world.js';
import {soundWave} from './audio.js';
import {isAutomaticWeapon,weaponSoundVariant} from './weapon_pack.js';
const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
const game=readFileSync(new URL('./game.js',import.meta.url),'utf8');
const updater=readFileSync(new URL('./updater.js',import.meta.url),'utf8');
const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
assert.equal(new Set(ids).size,ids.length);
for(const [,id] of (game+'\n'+updater).matchAll(/\$\('([^']+)'\)/g))assert.ok(ids.includes(id),'Missing DOM element '+id);
for(const obsolete of ['phone-app-capture','start-gps','/scanner.html','/panorama.html','/api/capture/locate','locationFix'])assert.ok(!(html+game).includes(obsolete),obsolete);
assert.ok(game.includes('health.personal_world===true'));
assert.ok(game.includes("api('/api/session',{})"));
assert.ok(ids.includes('phone-app-world')&&ids.includes('phone-page-world')&&ids.includes('update-open-phone'));
assert.ok(html.includes('Eigene Welten')&&html.includes('3D-Modelle importieren'));
assert.ok(ids.includes('phone-app-models')&&ids.includes('phone-page-models')&&ids.includes('room-model-file')&&ids.includes('room-model-save'));
assert.ok(html.includes('https://polyhaven.com/models/furniture'));
assert.ok(game.includes("fetch('/api/room-models/upload?name="));
// Run the actual pure interaction-selection functions with a minimal room state.
// Function construction is test-only, never delivered to the browser.
const start=game.indexOf('const CURTAIN_TARGETS='),end=game.indexOf('function updateInteractionHint(',start);
assert.ok(start>=0&&end>start);
const testState={curtains_closed:false,lights_on:true,decor:{},objects:{table:100,window:35,sofa:150,surface_bed:4,surface_rug:4,tv_stand:100},walls:{},marks:[]};
const options=new Function('state','spec','WALLS','REMOVED','movable','movableDecor',game.slice(start,end)+';return {primaryInteraction,damaged,objectName};')(
 testState,{table:{max:100},window:{max:35}},{surface_0:{},surface_8:{}},4,id=>['table','sofa','surface_bed','surface_rug','tv_stand'].includes(id)&&testState.objects[id]>0,id=>id==='surface_bed'||id==='surface_rug');
const hit=id=>({id,dist:1.5});
assert.equal(options.primaryInteraction(hit('surface_curtain_l')).label,'Vorhänge schließen');
testState.curtains_closed=true;
assert.equal(options.primaryInteraction(hit('surface_curtain_r')).label,'Vorhänge öffnen');
assert.equal(options.primaryInteraction(hit('window')).op,'toggle_window');
assert.equal(options.primaryInteraction(hit('window')).label,'Fenster öffnen');
testState.window_open=true;assert.equal(options.primaryInteraction(hit('surface_windowframe')).label,'Fenster schließen');
assert.equal(options.primaryInteraction(hit('surface_switch')).label,'Licht ausschalten');
assert.equal(options.primaryInteraction(hit('table')).op,'pick_up');
assert.equal(options.primaryInteraction(hit('tv_stand')).op,'hotel_tv');
assert.equal(options.primaryInteraction(hit('tv_stand')).secondary,'Aufheben');
assert.equal(options.primaryInteraction({id:'tv_stand',dist:3.1}),null);
testState.objects.tv_stand=0;assert.equal(options.primaryInteraction(hit('tv_stand')),null);
assert.equal(options.primaryInteraction({id:'table',dist:3.1}),null);
assert.equal(options.primaryInteraction(hit('surface_8')),null);
assert.equal(options.damaged('table'),false);
testState.objects.table=75;
assert.equal(options.damaged('table'),true);
testState.decor.surface_curtain_l=4;
assert.equal(options.primaryInteraction(hit('surface_curtain_r')).op,'toggle_curtains');
testState.decor.surface_curtain_r=4;
assert.equal(options.primaryInteraction(hit('window')).op,'toggle_window');
testState.decor.surface_curtain_r=0;testState.decor.surface_curtainrod=4;
assert.equal(options.primaryInteraction(hit('window')).op,'toggle_window');
testState.objects.window=0;assert.equal(options.primaryInteraction(hit('window')),null);testState.objects.window=35;
assert.equal(options.objectName('surface_curtain_l'),'Vorhänge');
assert.equal(options.primaryInteraction(hit('sofa')).op,'sit');
assert.equal(options.primaryInteraction(hit('surface_bed')).op,'lie');
assert.equal(options.primaryInteraction(hit('surface_bed')).secondary,'Aufheben');
assert.equal(options.primaryInteraction(hit('surface_rug')).op,'pick_up');
testState.objects.surface_rug=0;assert.equal(options.primaryInteraction(hit('surface_rug')),null);
testState.objects.sofa=0;assert.equal(options.primaryInteraction(hit('sofa')),null);

const getPart=(a,b)=>{const i=game.indexOf(a),j=game.indexOf(b,i+a.length);assert.ok(i>=0&&j>i,a);return game.slice(i,j);};
const modelFront=new Function(getPart("function modelFrontPlacement(","function readRoomModelPlacement(")+"return modelFrontPlacement;")();
for(const size of [.1,.8,2.4])for(const yaw of [0,Math.PI/2,Math.PI,Math.PI*1.5]){
 const p=modelFront({x:4.6,z:4.6,yaw},size);
 assert.ok(Math.abs(p.x)+size*Math.SQRT2/2<=4.72);
 assert.ok(Math.abs(p.z)+size*Math.SQRT2/2<=4.72);
 assert.equal(p.y,0);assert.equal(p.solid,false);
}
const ahead=modelFront({x:0,z:0,yaw:0},.8);
assert.equal(ahead.x,0);assert.ok(ahead.z< -1);
console.log('Room model placement and phone UI checks passed');
// The room and base inventory tests run without the optional weapon pack.
// Keep the real trigger and sound mappings when evaluating game.js in isolation.
function baseInventoryTest(...args){
 const test=new Function('EXTRA_WEAPONS','PACK_WEAPONS','isAutomaticWeapon','weaponSoundVariant','tacticalArena',...args);
 return test.bind(null,{},{},isAutomaticWeapon,weaponSoundVariant,null);
}
const cycle=baseInventoryTest(getPart("const weaponIds=","const clipSize=")+"return nextWeapon;")();
assert.equal(cycle(null,1),'pistol');assert.equal(cycle('pistol',1),'rifle');
assert.equal(cycle('rifle',1),'m16');assert.equal(cycle('m16',1),'none');
assert.equal(cycle('none',-1),'m16');assert.equal(cycle('rifle',-1),'pistol');


// Exercise the actual client fire/reload functions with mocked game objects.
const weaponTest=baseInventoryTest('assert',"const weaponIds=['pistol','rifle','m16'];\nlet equipped='rifle',posture=null,lobbyState=null,freeState=null,lobbyTransition=false,busy=false,held=null;\nlet shots=[],mutations=[],notices={},impulses=[];\nconst $=id=>notices[id]??={textContent:'',classList:{add(){},remove(){}}};\nconst canPlay=()=>true,setScopeZoom=()=>{},setTimeout=()=>{};\nconst renderer={surfaceHit:()=>({id:'surface_0',dist:1,mark:{point:[0,0,0],normal:[0,0,1]}}),shot:id=>shots.push(id),reload(){}};\nconst audio={play(){}},physicsWorld={impulse(...a){impulses.push(a)}},state={objects:{}},WALLS={surface_0:{}},DECOR_BOUNDS={};\nconst dir=()=>[0,0,-1],playerEye=()=>[0,1,0],movableDecor=()=>false;\nconst action=(op,id,mark,extra)=>mutations.push({op,id,extra});\n"+getPart("const clipSize=","const rgb=")+getPart("function fire(ray=null){","function repairTarget(")+"assert.equal(clipSize.rifle,1);\npressTrigger();assert.equal(shots.length,1);assert.equal(ammo.rifle,0);assert.equal(reloadId,'rifle');assert.equal(triggerHeld,false);\nstepTrigger(1);pressTrigger();assert.equal(shots.length,1);\nstepReload(.1);pressTrigger();assert.equal(shots.length,1);\nstepReload(10);stepTrigger(1);assert.equal(ammo.rifle,1);assert.equal(shots.length,1);\npressTrigger();assert.equal(shots.length,2);assert.equal(reloadId,'rifle');\nassert.equal(mutations[0].extra.weapon,'rifle');\nstepReload(10);stepTrigger(1);\nequipped='pistol';pressTrigger();stepTrigger(1);assert.equal(shots.length,3);assert.equal(triggerHeld,false);\nammo.pistol=1;pressTrigger();assert.equal(shots.length,4);assert.equal(reloadId,'pistol');\nstepReload(10);stepTrigger(1);assert.equal(ammo.pistol,clipSize.pistol);\nequipped='m16';pressTrigger();assert.equal(shots.length,5);assert.equal(triggerHeld,true);\nfor(let i=0;i<10;i++)stepTrigger(.1);\nassert.equal(shots.length,15);assert.ok(mutations.slice(4).every(x=>x.extra.weapon==='m16'));\nbusy=true;stepTrigger(1);assert.equal(shots.length,15);busy=false;\nreleaseTrigger();stepTrigger(1);assert.equal(shots.length,15);\nammo.m16=1;pressTrigger();assert.equal(shots.length,16);assert.equal(reloadId,'m16');assert.equal(triggerHeld,true);\nstepTrigger(1);assert.equal(shots.length,16);stepReload(10);stepTrigger(1);assert.equal(shots.length,17);\nreleaseTrigger();stepTrigger(1);assert.equal(shots.length,17);\nammo.m16=1;pressTrigger();assert.equal(reloadId,'m16');releaseTrigger();stepReload(10);stepTrigger(1);assert.equal(shots.length,18);\nequipped='rifle';ammo.rifle=0;stepTrigger(1);assert.equal(reloadId,'rifle');stepReload(10);\nlobbyState={};pressTrigger();assert.equal(shots.length,18);\n");
weaponTest(assert);
console.log('Automatic reload, single-shot rifle and held-fire regression checks passed');

// Test actual posture state transitions with minimal DOM/room stand-ins.
const postureTest=new Function('assert',`
let held=null,posture=null,first=false,renderer=null,freeState=null;
let freeEnabled=false,started=false,roomWorldDirty=false,roomWorld=null;
const setInterval=()=>{},FREE_LAYOUT={daySeconds:1200};
let player={x:0,y:0,z:0,vy:0,yaw:1,pitch:0},nodes={};
const $=id=>nodes[id]??=( {hidden:true,textContent:''} );
const spec={sofa:{s:[2.5,1.1,1.4]},surface_bed:{s:[1.56,1.2,2.26]}};
const bodies={sofa:{p:[2,.55,-2],v:[0,0,0],q:[0,0,0,1]},surface_bed:{p:[-1,.6,2],v:[0,0,0],q:[0,Math.SQRT1_2,0,Math.SQRT1_2]}};
const HOTEL_LAYOUT={spawn:{p:[.8,0,.55]}};
const movable=id=>!!bodies[id],groundAt=()=>0,coll=(x,z)=>Math.abs(x)+Math.abs(z)>10;
const chooseWeapon=()=>{},clearControls=()=>{};
`+getPart("function furniturePose(","function secondaryInteraction(")+`
assert.ok(enterPosture('sofa','sit'));assert.equal(posture.kind,'sit');assert.equal(posture.yaw,furniturePose('sofa',bodies.sofa).yaw);
assert.ok(Math.abs(playerEye()[1]-1.18)<.001);
assert.ok(leavePosture());assert.equal(player.x,0);assert.equal(first,false);
const p=furniturePose('surface_bed',bodies.surface_bed);
assert.ok(Math.abs(p.x-(-.34))<.001);assert.ok(Math.abs(p.z-1.92)<.001);
assert.ok(enterPosture('surface_bed','lie'));assert.ok(player.pitch<0);assert.equal(posture.yaw,p.yaw);
setSleeping(true);assert.equal(posture.sleeping,true);assert.equal($('sleep-overlay').hidden,false);
setSleeping(false);assert.equal($('sleep-overlay').hidden,true);
assert.ok(leavePosture());assert.equal(posture,null);assert.equal(player.z,0);
freeEnabled=true;roomWorld={dayPhase:.95,received:performance.now()};
assert.ok(enterPosture('surface_bed','lie'));assert.equal(posture.sleeping,true);
assert.equal($('sleep-overlay').hidden,false);assert.ok(leavePosture());
roomWorld={dayPhase:.5,received:performance.now()};
assert.ok(enterPosture('surface_bed','lie'));assert.equal(posture.sleeping,false);assert.ok(leavePosture());
bodies.sofa.v=[1,0,0];assert.equal(furniturePose('sofa',bodies.sofa),null);
`);postureTest(assert);

// Scope mode is visual only: toggle and reject wrong weapon / reload / posture.
const zoomTest=new Function('assert',`
let tacticalArena=null,equipped='rifle',scopeZoom=false,held=null,posture=null,reloadId=null,first=true,renderer=null;
const nodes={},$=id=>nodes[id]??={hidden:true,textContent:'',setAttribute(){}};
const canPlay=()=>true,document={body:{classList:{toggle(){}}}};
`+getPart("function setScopeZoom(","function chooseWeapon(")+`
toggleScope();assert.equal(scopeZoom,true);assert.equal($('scope-overlay').hidden,false);
toggleScope();assert.equal(scopeZoom,false);
equipped='pistol';toggleScope();assert.equal(scopeZoom,false);
equipped='rifle';reloadId='rifle';toggleScope();assert.equal(scopeZoom,false);
reloadId=null;first=false;toggleScope();assert.equal(first,true);assert.equal(scopeZoom,true);
setScopeZoom(false);posture={kind:'sit'};toggleScope();assert.equal(scopeZoom,false);
`);zoomTest(assert);

// Initial UI must not reveal update actions; server authorization is always required.
for(const id of ['update-open-welcome','update-open-phone']){
 const button=html.match(new RegExp('<button[^>]*id="'+id+'"[^>]*>'))?.[0];
 assert.ok(button&&/\bhidden\b/.test(button),id+' hidden before authorization');
}
assert.ok(!html.includes('id="update-token"'));
assert.ok(!updater.includes('X-SecondLive-Admin'));
assert.ok(updater.includes("credentials:'same-origin'"));
assert.ok(updater.includes("api('/api/update/status')")&&updater.includes("api('/api/update',body)"));
assert.ok(game.includes("new Event('sl-account-change')"));
// Movement modes, speed, safe standing and one greeting per encounter.
const movement=new Function(getPart("function movementStance(","function wantsCrouch(")+"return {movementStance,movementSpeed};")();
assert.equal(movement.movementStance(false,true,true,true,false),'sprint');
assert.equal(movement.movementStance(false,true,false,true,false),'walk');
assert.equal(movement.movementStance(true,true,true,true,false),'crouch');
assert.equal(movement.movementStance(false,true,true,false,false),'crouch');
assert.equal(movement.movementStance(false,true,true,true,true),'walk');
assert.ok(movement.movementSpeed('sprint')>movement.movementSpeed('walk'));
assert.ok(movement.movementSpeed('crouch')<movement.movementSpeed('walk'));
assert.equal(movement.movementSpeed('sprint',true),1.6);
const greet=new Function(getPart("function encounterGreeting(","function resetGreeting(")+"return encounterGreeting;")();
const greeting={near:false,last:-Infinity};
assert.equal(greet(greeting,5,0),false);assert.equal(greet(greeting,2,100),true);
assert.equal(greet(greeting,2,200),false);assert.equal(greet(greeting,3,13000),false);
assert.equal(greet(greeting,2,14000),false);assert.equal(greet(greeting,5,15000),false);
assert.equal(greet(greeting,2,16000),true);assert.equal(greet(greeting,5,17000),false);
assert.equal(greet(greeting,2,18000),false);
assert.ok(game.includes("yaw:player.yaw,stance:player.stance"));
assert.ok(game.includes("audio.play('greeting'"));
assert.ok(game.includes("player.stance!=='crouch'&&keys.has('Space')"));
console.log('Game-only UI, movement and proximity greetings passed');

assert.ok(game.includes('posture.yaw=pose.yaw'));
assert.ok(game.includes('started&&!vr,{posture,weapon:equipped}'));
console.log('Room avatar receives furniture direction, posture and equipped cosmetic prop state');


// Session recovery is distinct from wrong passwords or the protected-game key.
// Exercise the actual production functions with controlled account responses.
const sessionTest=new Function('assert',getPart('let enteringGame=false,pendingAvatar=null;','function authButtons(){')+`
 let accountsEnabled=true,started=false,active=true,studioOpen=true,editingFromGame=false;
 let accountProfile={slot:0,nickname:'Alpha',avatar:{model:1}},characterDraft={model:8};
 const first={...accountProfile},second={slot:1,nickname:'Beta',avatar:{model:2}};
 let reply=first,failure=null,cleared=0,notified=0,resetMode=null,reloads=0;
 const api=async()=>{if(failure)throw failure;return reply;};
 const nodes=new Map(),$=id=>{if(!nodes.has(id))nodes.set(id,{hidden:false,value:'',textContent:''});return nodes.get(id);};
 const renderer={studio:{clear(){cleared++;}},roomModels:{clear(){cleared++;}}};
 const clearControls=()=>{},updateWorldStatus=()=>{},setAuthMode=mode=>{resetMode=mode;};
 const showPhonePage=page=>{assert.equal(page,'welcome');$('welcome').hidden=false;$('character-editor').hidden=true;$('phone').hidden=false;};
 const document={exitPointerLock(){},body:{classList:{remove(){}}}},location={reload(){reloads++;}};
 const window={dispatchEvent(){notified++;}},Event=class{};
 const expired=Object.assign(Error('expired'),{status:401,code:'session_required'});
 const wrong=Object.assign(Error('E-Mail oder Passwort falsch'),{status:401});
 const tokenError=Object.assign(Error('Zugriffsschluessel fehlt oder ist falsch'),{status:401});
 return (async()=>{
  assert.ok(isPersonalSessionError(expired));assert.ok(!isPersonalSessionError(wrong));assert.ok(!isPersonalSessionError(tokenError));
  assert.ok(isPersonalSessionError({status:401,message:'Persoenliche Sitzung fehlt; Spiel erneut betreten'}));
  assert.equal(await verifyAccountSession(first),first);
  reply=second;
  try{await verifyAccountSession(first);throw Error('account mismatch accepted');}catch(e){assert.ok(isPersonalSessionError(e));}
  failure=expired;
  try{await verifyAccountSession(first);throw Error('expired session accepted');}catch(e){assert.equal(e,expired);}
  assert.equal(recoverAccountSession(wrong),false);assert.equal(recoverAccountSession(expired),true);
  assert.equal(accountProfile,null);assert.equal(studioOpen,false);assert.equal($('welcome').hidden,false);
  assert.equal($('character-editor').hidden,true);assert.equal(resetMode,'login');assert.equal(cleared,2);assert.equal(notified,1);
  assert.equal(resumePendingAvatar(first).model,8);
  pendingAvatar={profile:first,avatar:{model:8}};assert.equal(resumePendingAvatar(second),null);
  pendingAvatar={profile:first,avatar:{model:8}};assert.equal(resumePendingAvatar({...first,nickname:'Someone else'}),null);
  started=true;active=true;assert.equal(recoverAccountSession(expired),true);assert.equal(active,false);assert.equal(started,false);assert.equal(reloads,1);
 })();
`);
await sessionTest(assert);
assert.ok(game.includes("credentials:'same-origin'")&&game.includes("cache:'no-store'"));
assert.ok(game.includes("expected_slot:accountProfile.slot"));
console.log('Account session verification, reauthentication, draft ownership and restart recovery checks passed');

assert.ok(ids.includes('room-model-repair'));
const importBody=new Function('yawQuat',getPart('function importedSavedBody(','function syncRoomModelBodies(')+'return importedSavedBody;')(a=>[0,Math.sin(a*Math.PI/360),0,Math.cos(a*Math.PI/360)]);
const normal=importBody({x:1,y:.3,z:2,rotation:90},[.4,.6,.5]);
assert.equal(normal.p[1],.6);assert.ok(Math.abs(normal.q[1]-Math.SQRT1_2)<.001);
const fallen=importBody({pose:{p:[2,.4,3],q:[1,0,0,0]}},[.4,.6,.5]);
assert.equal(fallen.p[0],2);assert.equal(fallen.q[0],1);
assert.ok(game.includes('syncRoomModelBodies();')&&game.includes('renderer.roomModels.drawBody(id,b,hp,o.extent)'));
assert.ok(game.includes("action('drop_import',id,null,motion)")&&game.includes("action('motion',id,null,motion)"));
console.log('Imported rigid-body state, saved poses, drop and repair UI checks passed');

const importedLifecycle=new Function('assert',`
 const spec={},bodies={},state={objects:{}};let debris=[],held=null;
 let rows=[{row:{id:'x',name:'Test',x:1,y:0,z:2,extent:1,rotation:0,hp:100,revision:0,solid:true},size:[.5,1,.5]}];
 const renderer={roomModels:{physicsModels:()=>rows}},rgb=()=>[.5,.5,.5];
 const yawQuat=a=>[0,Math.sin(a*Math.PI/360),0,Math.cos(a*Math.PI/360)];
 `+getPart('function importedSavedBody(','function importedMotion(')+`
 syncRoomModelBodies();assert.equal(state.objects.x,100);assert.equal(bodies.x.p[1],.5);
 const live=bodies.x;live.p[0]=1.4;live.v[0]=.7;
 // A hit acknowledgement stores a physical snapshot, not a body reset.
 rows[0].row={...rows[0].row,hp:75,revision:1,pose:{p:[1.1,.5,2],q:[0,0,0,1]}};
 syncRoomModelBodies('x');assert.equal(bodies.x,live);assert.equal(bodies.x.v[0],.7);assert.equal(state.objects.x,75);
 syncRoomModelBodies();assert.equal(bodies.x,live);
 // A remote resize/placement must recreate the collider.
 rows[0].row={...rows[0].row,extent:.8,pose:null,x:2,revision:2};
 syncRoomModelBodies();assert.ok(bodies.x!==live);assert.equal(bodies.x.p[0],2);
 held='x';rows[0].row={...rows[0].row,hp:0,revision:3};
 syncRoomModelBodies();assert.equal(state.objects.x,0);assert.equal(held,null);assert.equal(debris.length,6);
 syncRoomModelBodies();assert.equal(debris.length,6);
 rows[0].row={...rows[0].row,hp:100,revision:4};
 syncRoomModelBodies();assert.equal(state.objects.x,100);assert.equal(debris.length,0);
 rows=[];syncRoomModelBodies();assert.equal(bodies.x,undefined);assert.equal(spec.x,undefined);assert.equal(state.objects.x,undefined);
 `);
importedLifecycle(assert);
console.log('Imported object lifecycle: preserve live motion, remote edit, destroy, repair and remove passed');

assert.ok(ids.includes('held-size-minus')&&ids.includes('held-size-plus')&&ids.includes('held-model-extent'));
const scaling=new Function('assert',`
 const spec={},bodies={},state={objects:{}};let held=null,debris=[],busy=false,roomModelBusy=false,lobbyState=null,lobbyTransition=false,freeState=null;
 let rows=[{row:{id:'x',name:'Test',x:1,y:0,z:2,extent:.8,rotation:0,hp:100,revision:0,solid:true},size:[.5,1,.5]}];
 const renderer={roomModels:{physicsModels:()=>rows}},rgb=()=>[.5,.5,.5],canPlay=()=>true,updateInteractionHint=()=>{};
 const yawQuat=a=>[0,Math.sin(a*Math.PI/360),0,Math.cos(a*Math.PI/360)];
 `+getPart('function nextModelExtent(','let mobile=')+getPart('function importedSavedBody(','function importedMotion(')+`
 syncRoomModelBodies();held='x';
 assert.equal(nextModelExtent(.1,-1),.1);assert.equal(nextModelExtent(2.4,1),2.4);
 const body=bodies.x;resizeHeld(1);
 assert.equal(spec.x.extent,.9);assert.equal(spec.x.row.extent,.8);
 assert.equal(spec.x.s[1],.9);assert.equal(bodies.x,body);
 syncRoomModelBodies();assert.equal(spec.x.extent,.9);
 resizeHeld(-1);assert.equal(spec.x.extent,.8);
 resizeHeld(1);assert.ok(importedPlacementAllowed(spec.x,[1,.45,2]));
 assert.ok(!importedPlacementAllowed(spec.x,[4.6,.45,0]));
 assert.ok(!importedPlacementAllowed(spec.x,[0,.45,-3.6]));
 held=null;syncRoomModelBodies();assert.equal(spec.x.extent,.8);
 held='x';resizeHeld(1);rows[0].row={...rows[0].row,extent:1.2,revision:1};
 syncRoomModelBodies();assert.equal(held,null);assert.equal(spec.x.extent,1.2);
 held='x';resizeHeld(-1);assert.equal(spec.x.extent,1.1);
 assert.equal(rows[0].row.extent,1.2);
 `);
scaling(assert);
console.log('Imported model resize: limits, live preview, unchanged saved extent, placement envelope, cancellation and remote revision passed');

assert.ok(ids.includes('held-mount')&&game.includes("e.code==='KeyB'"));
const mountPose=new Function('turnedSize',getPart('function wallMountPose(','function mountCandidate(')+'return wallMountPose;')((s,a)=>a===90||a===270?[s[2],s[1],s[0]]:s);
const west={p:[-5,1.5,2.65],s:[.24,3,4.7],axis:2};
const m=mountPose(west,[-4.88,1.7,2],[.8,.6,.1]);
assert.equal(m.rotation,90);assert.ok(Math.abs(m.center[0]+4.818)<1e-6);assert.equal(m.center[1],1.7);assert.equal(m.size[0],.1);
assert.equal(mountPose(west,[-5.12,1.7,2],[.8,.6,.1]),null);
assert.equal(mountPose(west,[-4.88,2.95,2],[.8,.6,.1]),null);
assert.equal(mountPose(west,[-4.88,1.7,.31],[.8,.6,.1]),null);
const north=mountPose({p:[-3,1.5,-5],s:[4,3,.2],axis:0},[-3,1.4,-4.9],[.8,.6,.1]);
assert.equal(north.rotation,0);assert.ok(Math.abs(north.center[2]+4.838)<1e-6);
assert.equal(mountPose({kind:'floor'},[0,0,0],[1,1,1]),null);
console.log('Wall mounting: inner face, orientation, height, fit and opening checks passed');

const phoneMarkup=html.slice(html.indexOf('<section id="phone"'),html.indexOf('</body>'));
for(const id of ['welcome','character-editor','arsenal','updater','account-form','phone-page-home'])assert.ok(phoneMarkup.includes('id="'+id+'"'),id+' is inside phone');
assert.ok(ids.includes('character-preview')&&ids.includes('minimap-canvas'));
assert.ok(!/<section id="phone"[^>]*\bhidden\b/.test(html),'phone initially visible');
const phoneRouting=getPart('const phonePages=','let assetCacheBusy=');
const nav=new Function(phoneRouting+'return allowedPhonePage;')();
assert.equal(nav('home',false,false),'welcome');assert.equal(nav('models',false,false),'welcome');
assert.equal(nav('settings',true,true),'character');assert.equal(nav('character',false,true),'character');
assert.equal(nav('inventory',true,false),'inventory');assert.equal(nav('settings',true,false),'settings');
assert.equal(nav('welcome',true,false),'home');
assert.equal(nav('sms',true,false),'sms');assert.equal(nav('sms',false,false),'welcome');assert.equal(nav('sms',true,true),'character');
for(const id of ['phone-app-sms','phone-page-sms','sms-contact','sms-text','sms-thread','sms-send','sms-unread','sms-toast'])assert.ok(ids.includes(id),id);
assert.ok(game.includes("api('/api/sms'"));assert.ok(game.includes("audio.play('sms'"));
assert.equal(nav('town',true,false),'town');assert.equal(nav('town',false,false),'welcome');assert.equal(nav('town',true,true),'character');
for(const id of ['phone-app-town','phone-page-town','town-news','town-work','town-families'])assert.ok(phoneMarkup.includes('id="'+id+'"'),id);
{
 const nodes={},$=id=>nodes[id]??={dataset:{},querySelector:()=>({})};
 let refreshed=0;
 const show=new Function('$','refreshNeighbourhood','updateFlashlightUI',
  'const started=true,studioOpen=false;let freeState;'+phoneRouting+getPart('function showPhonePage(','function updatePhone(')+
  "return state=>{freeState=state;showPhonePage('town');};")($,()=>refreshed++,()=>{});
 show({population:{}});assert.equal($('phone-app-town').hidden,false);assert.equal($('phone-page-town').hidden,false);
 assert.equal($('phone-nav-title').textContent,'Stadtleben');assert.equal(refreshed,1);
 for(const state of [{},null]){
  show(state);assert.equal($('phone-app-town').hidden,true);assert.equal($('phone-page-town').hidden,true);
  assert.equal($('phone').dataset.page,'home');assert.equal(refreshed,1);
 }
}
const mapMath=new Function(getPart('function minimapProject(','function minimapRoomShapes(')+'return {minimapProject,minimapEdge};')();
let mp=mapMath.minimapProject(2,2,{x:2,z:2,yaw:0},10);assert.equal(mp[0],96);assert.equal(mp[1],96);
mp=mapMath.minimapProject(0,-1,{x:0,z:0,yaw:0},10);assert.equal(mp[0],96);assert.equal(mp[1],86);
mp=mapMath.minimapProject(-1,0,{x:0,z:0,yaw:Math.PI/2},10);assert.ok(Math.abs(mp[0]-96)<1e-8);assert.equal(mp[1],86);
mp=mapMath.minimapEdge([96,996]);assert.equal(mp[0],96);assert.equal(mp[1],173);
assert.ok(game.includes('updateMinimap(now,vr)')&&game.includes("renderer.renderStudio(canvas,dt,$('character-preview'))"));
console.log('Unified phone navigation and heading-up minimap projection passed');
{
 const {FramePacer,presentationPolicy,normalizedFrameLimit,freeSnapshotInterval,freeControlInterval}=new Function(
  getPart('class FramePacer{','const framePacer=new FramePacer();')+
  'return {FramePacer,presentationPolicy,normalizedFrameLimit,freeSnapshotInterval,freeControlInterval};')();
 assert.equal(normalizedFrameLimit(null),-1);assert.equal(normalizedFrameLimit('-1'),-1);
 assert.equal(normalizedFrameLimit('120'),120);
 assert.equal(normalizedFrameLimit('0'),0);assert.equal(normalizedFrameLimit('garbage'),-1);
 for(const hz of [59.94,60,90,120,144,165,240]){
  for(const cap of [60,120,0]){
   const p=new FramePacer(),duration=10000;
   let rendered=0,elapsed=0;
   for(let i=0;i<Math.floor(duration*hz/1000);i++){
    if(p.allow(i*1000/hz,'play',cap)){rendered++;elapsed+=p.rawMs;}
   }
   const expected=Math.min(hz,cap||hz)*duration/1000;
   assert.ok(Math.abs(rendered-expected)<=2,'cadence '+hz+'/'+cap+' got '+rendered+' expected '+expected);
   assert.ok(Math.abs(elapsed-duration)<75,'accepted frames preserve elapsed time');
  }
 }
 // AUTO measures the rAF display clock, then presents at an exact refresh
 // divisor instead of alternating 13.9/20.8ms frames on a 144Hz monitor.
 for(const hz of [60,90,120,144,165,240]){
  const p=new FramePacer(),ticks=[],rate=hz/Math.max(1,Math.round(hz/75));
  for(let i=0;i<Math.floor(4*hz);i++){
   const now=i*1000/hz;
   if(p.allow(now,'play',-1)&&now>1000)ticks.push(now);
  }
  const intervals=ticks.slice(1).map((v,i)=>v-ticks[i]);
  assert.ok(Math.abs(p.displayRate-rate)<.5,'measured refresh '+hz+' became '+p.displayRate);
  assert.ok(intervals.every(dt=>Math.abs(dt-1000/rate)<.3),
   'AUTO uneven at '+hz+' Hz: '+JSON.stringify(intervals.slice(0,14)));
 }
 for(const hz of [60,90,120,144,165,240]){
  const sync=new FramePacer(),ticks=[],divisor=Math.max(1,Math.round(hz/75));
  let last=0;
  for(let i=0;i<500;i++){
   const now=i*1000/hz+Math.sin(i*1.1)*.84;
   if(!sync.allow(now,'play',-1))continue;
   if(i>100){
    ticks.push(i);
    assert.ok(Math.abs(sync.rawMs-(now-last))<1e-6,'AUTO keeps elapsed time through a refresh estimate change');
   }
   last=now;
  }
  assert.ok(ticks.length>100&&ticks.slice(1).every((n,i)=>n-ticks[i]===divisor),'rAF jitter at '+hz+' Hz');
  assert.ok(sync.allow(last+100,'play',-1),'render immediately after a dropped frame');
 }
 // A correct average FPS can hide 8/25 ms intervals at a 60 FPS cap.
 // Exercise coarse browser clocks and check the actual presented ticks.
 for(const hz of [59.94,60,90,119.88,120,125,144,165,240,280,300])for(const precision of [1,2]){
  for(const cap of [-1,60,120]){
   const pacer=new FramePacer(),ticks=[];
   const divisor=cap===-1?Math.max(1,Math.round(hz/75)):Math.max(1,Math.round(hz/cap));
   const aligned=cap===-1||hz<=cap||Math.abs(hz-divisor*cap)<1;
   for(let i=0;i<1200;i++){
    const now=precision*Math.floor((i*1000/hz+Math.sin(i*1.1)*.84)/precision);
    if(pacer.allow(now,'play',cap)&&i>=96)ticks.push(i);
   }
   const expected=(1200-96)*(cap===-1?1/divisor:Math.min(1,cap/hz));
   assert.ok(Math.abs(ticks.length-expected)<=2,'rounded clock rate '+[hz,precision,cap]);
   if(aligned)assert.ok(ticks.slice(1).every((n,i)=>n-ticks[i]===divisor),
    'uneven ticks on rounded clock '+[hz,precision,cap]);
  }
 }
 // At 120 Hz a busy renderer can miss more than half of the callbacks.
 // Keep the correct refresh estimate and present on the first eligible tick.
 for(const cap of [-1,60]){
  const pacer=new FramePacer();let tick=0,last=0,now=0;
  for(let i=0;i<600;i++){
   tick+=i<120||i%3===0?1:2;
   now=2*Math.floor(tick*500/120);
   const render=pacer.allow(now,'play',cap);
   if(i>=120)assert.equal(render,tick-last>=2,'120 Hz under load '+[i,cap]);
   if(render)last=tick;
  }
  assert.ok(Math.abs(pacer.displayHz-120)<1);
  assert.ok(pacer.allow(now+825.7,'play',cap));
  assert.equal(pacer.allow(now+834,'play',cap),false,'no catch-up after a stall');
 }
 const p=new FramePacer();
 assert.ok(p.allow(0,'play',60));assert.equal(p.allow(5,'play',60),false);
 assert.ok(p.allow(5000,'play',60));assert.equal(p.allow(5001,'play',60),false,'no catch-up burst');
 assert.equal(p.allow(5010,'hidden',0),false);
 assert.equal(p.allow(60000,'hidden',0),false);
 assert.ok(p.allow(60001,'play',60));assert.ok(p.rawMs<=17,'no accumulated background time');
 assert.ok(p.allow(60002,'menu',20));assert.equal(p.allow(60020,'menu',20),false);
 assert.ok(p.allow(60003,'xr',0));assert.ok(p.allow(60004,'xr',0));
 const policy={hidden:false,focused:true,playing:true,studio:false,vr:false,limit:120};
 assert.deepEqual(presentationPolicy(policy),{mode:'play',rate:120});
 assert.deepEqual(presentationPolicy({...policy,playing:false}),{mode:'menu',rate:20});
 assert.deepEqual(presentationPolicy({...policy,studio:true}),{mode:'studio',rate:60});
 assert.deepEqual(presentationPolicy({...policy,limit:-1,studio:true}),{mode:'studio',rate:60});
 assert.deepEqual(presentationPolicy({...policy,hidden:true}),{mode:'hidden',rate:0});
 assert.deepEqual(presentationPolicy({...policy,hidden:true,vr:true}),{mode:'xr',rate:0});
 assert.equal(freeSnapshotInterval(true,false,false,250),100);
 assert.equal(freeSnapshotInterval(false,false,false,250),250);
 assert.equal(freeSnapshotInterval(true,true,false,250),500);
 assert.equal(freeSnapshotInterval(true,true,true,250),1000);
 assert.equal(freeControlInterval(false),200);assert.equal(freeControlInterval(true),500);
}
console.log('Frame deadline pacing, actual elapsed time, idle/hidden behavior, XR bypass and poll cadence verified');

assert.ok(ids.includes('phone-app-free')&&ids.includes('phone-page-free')&&ids.includes('free-texture-upload')&&ids.includes('free-hud'));
assert.ok(game.includes("freeEnabled=health.free_world===true"));
assert.ok(game.includes("freeState=null")&&game.includes("freeView.scene"));
assert.equal(nav('free',false,false),'welcome');assert.equal(nav('free',true,false),'free');
const blockDims=new Function(getPart('function freeDims(','function freeShapeLabel(')+'return freeDims;')();
assert.equal(JSON.stringify(blockDims(8,'cube')),'[8,8,8]');
assert.equal(JSON.stringify(blockDims(4,'wall-z')),'[4,4,1]');
assert.equal(JSON.stringify(blockDims(4,'wall-x')),'[1,4,4]');
assert.equal(JSON.stringify(blockDims(2,'floor')),'[2,1,2]');
console.log('Free World UI, separate scene, block presets and phone access checks passed');

assert.ok(ids.includes('free-inventory')&&ids.includes('equip-block')&&ids.includes('free-model-take'));
assert.ok(!game.includes('freeTool')&&!html.includes('free-pvp-mode'));
assert.ok(game.includes("if(freeState){phone('inventory');return;}"));
const freeKeyTest=baseInventoryTest('assert',`
let blocks=0,removals=0,freeState=null;
const selected=[],attacks=[],chooseWeapon=id=>selected.push(id),freeStrike=kind=>attacks.push(kind);
const ridingTaxi=()=>freeState?.vehicleRole==='passenger',freeVehicleTarget=()=>null;let maps=0;const openTaxiMap=()=>maps++;
const performance={now:()=>1000};
const freeTakeBlock=()=>{blocks++;},freeEdit=op=>{if(op==='remove')removals++;};
`+getPart('function freeKey(','let freeTextureKey=')+`
for(const key of ['Digit0','Digit1','Digit2','Digit3','KeyI','KeyT','KeyE','KeyB','KeyQ','KeyF','KeyG','KeyR'])assert.equal(freeKey(key),false);
assert.equal(freeKey('Digit4'),true);assert.equal(blocks,1);
assert.equal(freeKey('Delete'),true);assert.equal(removals,1);
freeState={vehicle:null};assert.equal(freeKey('Digit4'),true);assert.equal(blocks,2);
for(const key of ['Digit5','Digit6','KeyJ','KeyK'])assert.equal(freeKey(key),true);
freeState.vehicle='car-1';
for(const key of ['Digit5','Digit6','KeyJ','KeyK'])assert.equal(freeKey(key),true);
assert.deepEqual(selected,['shotgun','launcher']);assert.deepEqual(attacks,['punch','kick']);
for(const key of ['Digit0','Digit1','Digit2','Digit3','Digit4','Delete','KeyT','KeyB','KeyQ','KeyF','KeyG','KeyR','KeyW','Space'])assert.equal(freeKey(key),true);
for(const key of ['KeyE','KeyV','KeyP','KeyI'])assert.equal(freeKey(key),false);
assert.equal(freeKey('KeyH'),true);assert.equal(freeState.vehicleHintUntil,5000);
freeState.vehicleRole='passenger';assert.equal(freeKey('KeyM'),true);assert.equal(maps,1);
assert.equal(blocks,2);assert.equal(removals,1);
freeState.vehicle=null;assert.equal(freeKey('Delete'),true);assert.equal(removals,2);
`);
freeKeyTest(assert);
const resizeFreeTest=new Function('assert',getPart('function resizeFreeObject(','function freeCandidate(')+`
const m={kind:'model',extent:.8};resizeFreeObject(m,1);assert.equal(m.extent,.9);resizeFreeObject(m,-1);assert.equal(m.extent,.8);
m.extent=.1;resizeFreeObject(m,-1);assert.equal(m.extent,.1);m.extent=4;resizeFreeObject(m,1);assert.equal(m.extent,4);
const b={kind:'block',shape:'cube',dims:[2,2,2]};resizeFreeObject(b,1);assert.equal(JSON.stringify(b.dims),'[3,3,3]');
const w={kind:'block',shape:'wall-x',dims:[1,4,4]};resizeFreeObject(w,-1);assert.equal(JSON.stringify(w.dims),'[1,3,3]');
`);resizeFreeTest(assert);
assert.ok(game.includes("weapon:s.vehicle?null:equipped"));
assert.ok(game.includes("void freeEdit('pulse',weapon)"));
assert.ok(game.includes("action='relocate';extra.id=h.id;extra.version=h.version"));
console.log('Unified inventory and independent 10 cm model / 50 cm block sizing checks passed');

assert.ok(ids.includes('free-model-select')&&ids.includes('free-model-upload')&&ids.includes('free-time'));
assert.ok(game.includes("extra.sourceModel=h.source")&&game.includes("freeView.syncClock(result.dayPhase"));
assert.ok(game.includes("renderer.shot(weapon,{origin,direction:command.direction,"),
 'A free-world shot must play its tracer immediately, without awaiting the damage response');
assert.ok(game.includes('if(local)freeView.effects.contact(weapon,shot)'),
 'Only confirmed local contact creates an impact');
assert.ok(!game.includes("renderer.shot(weapon,result.shot,freeView.effects)"),
 'Delayed server ACKs must not replay the shot animation');
assert.ok(game.includes("now>=freeHintUntil")&&game.includes("freeNoticeUntil=now+3500"));
console.log('Free World private model selection, shared damage effects, clock and timed hints checks passed');

const repeatBlockPlacement=new Function('assert',`
 return (async()=>{
 let freeState={life:1,lease:'test',revision:0,editing:false,pending:null},freeHeld=null,lobbyTransition=false;
 const canPlay=()=>true,freeMove=()=>({action:'update'}),applyFreeSnapshot=()=>{},audio={play(){}},notice={textContent:''},$=()=>notice;
 const requests=[];let reject=false,valid=true;
 const freeCandidate=h=>valid?{cell:[0,0,0],dims:h.dims||[2,2,2]}:null;
 const freeRequest=async data=>{if(data.action==='update')return {};if(reject)throw Error('placement denied');requests.push(data);return {};};
 `+getPart('async function freeEdit(','function freePrimary(')+`
 const preset={kind:'block',dims:[1,5,5],shape:'wall-x',texture:'image',name:'Wand'};
 freeHeld=preset;await freeEdit('place');assert.equal(freeHeld,preset);
 await freeEdit('place');assert.equal(freeHeld,preset);assert.equal(requests.length,2);
 assert.deepEqual(requests[1].dims,[1,5,5]);assert.equal(requests[1].texture,'image');
 reject=true;await freeEdit('place');assert.equal(freeHeld,preset);assert.equal(requests.length,2);
 reject=false;valid=false;await freeEdit('place');assert.equal(freeHeld,preset);assert.equal(requests.length,2);
 valid=true;freeHeld={...preset,id:10,version:3};await freeEdit('place');assert.equal(freeHeld,null);assert.equal(requests[2].action,'relocate');assert.equal(requests[2].id,10);
 freeHeld={kind:'model',source:'glb'};await freeEdit('place');assert.equal(freeHeld,null);assert.equal(requests[3].sourceModel,'glb');
 assert.equal(freeState.editing,false);
 })();
`);await repeatBlockPlacement(assert);
console.log('Free World repeat placement and one-shot object handling passed');
const combinedPulse=baseInventoryTest('assert',`
 return (async()=>{
 let freeState={life:1,lease:'test',revision:0,editing:false,pending:null},freeHeld=null,lobbyTransition=false;
 let equipped='m16',ammo={m16:2},fireCooldown=0,reloadId=null;
 const MAX_PENDING_SHOTS=8,clipSize={m16:40},FREE_LAYOUT={weaponReach:{m16:120}};
 const FIRE_INTERVAL={m16:.08},canPlay=()=>true,dir=()=>[0,0,-1],freeMove=()=>({action:'update',position:[1,0,2],yaw:0,stance:'walk'}),applyFreeSnapshot=()=>{};
 const audio={play(){}},renderer={shot(){}},freeView={effects:{},fireAvatar(){}},weaponIds=['pistol','rifle','m16'],updateAmmo=()=>{},startReload=()=>{};
 const $=()=>({textContent:'',classList:{add(){},remove(){}}}),setTimeout=()=>{},requests=[];
 const freeRequest=async data=>{requests.push(data);return {shot:{}};};
 `+getPart('async function freeEdit(','function freePrimary(')+`
 await freeEdit('pulse','m16');assert.equal(requests.length,1);assert.equal(requests[0].action,'pulse');assert.equal(requests[0].fast,true);assert.equal(requests[0].syncMove,true);
 assert.deepEqual(requests[0].position,[1,0,2]);assert.equal(ammo.m16,1);assert.ok(fireCooldown>0);assert.equal(freeState.editing,false);
 })();
`);await combinedPulse(assert);
console.log('Single validated movement-and-shot request verified');

// Exercise the actual trigger path, including transient actions that are
// never equipped, remote effects, stale events, and delayed launcher audio.
for(const id of ['shotgun','launcher']){
 for(const prefix of ['equip','photo','fallback','model'])assert.ok(ids.includes(prefix+'-'+id));
}
const testCombatInput=baseInventoryTest('assert',`
 return (async()=>{
 let freeState={life:1,lease:'test',revision:0,editing:false,pending:null},freeHeld=null,lobbyTransition=false;
 let held=null,posture=null,lobbyState=null,equipped=null,busy=false,playing=true,now=0;
 const requests=[],motion=[],traces=[],contacts=[],sounds=[],timers=[],flashes=[],points=[],player={x:0,z:0};
 const FREE_LAYOUT={weaponReach:{}},canPlay=()=>playing,dir=()=>[0,0,-1],freeMove=()=>({position:[0,0,0],stance:'walk',life:1,weapon:equipped});
 const muzzle=[.21,1.42,-.8];
 const renderer={melee:id=>motion.push('local-'+id),shot:(id,shot,fx,remote)=>{traces.push([id,!!remote]);return muzzle;},reload(){}};
 const npc={slot:-1,hitSeq:5,hitAge:3},reactions=[];
 freeState.npcs=[npc];
 const freeView={fireAvatar(){},melee:id=>motion.push('body-'+id),effects:{contact:(id,shot)=>{if(id==='launcher')assert.deepEqual(shot.source,muzzle);contacts.push(id);}},
  sync:rows=>reactions.push([rows[0].hitSeq,rows[0].hitAge])};
 const $=()=>({textContent:'',classList:{add:id=>flashes.push(id),remove(){}}}),setScopeZoom=()=>{},updateFreeUI=()=>{};
 const setTimeout=(fn,ms)=>timers.push({fn,ms}),clearTimeout=()=>{},performance={now:()=>now},audio={play:(id,p)=>{sounds.push(id);points.push(p);}};
 const freeRequest=async data=>{
  requests.push(data);
  const shot={origin:[0,1.58,0],direction:[0,0,-1],distance:1.2,impact:true,target:'avatar'};
  if(data.weapon==='shotgun'){
   now+=80;shot.worldRevision=0;shot.npcHit={slot:-1,hitSeq:6,zone:'torso',hp:50};
   shot.victims=[{point:[.4,1,-2]}];
  }
  if(data.weapon==='launcher')Object.assign(shot,{flight:.5,explosion:{point:[0,0,-8]}});
  return {shot};
 };
 `+getPart('const weaponIds=','const rgb=')+getPart('function chooseWeapon(','function arsenal(')+
 getPart('function applyFreeRemoteShotEvents(','function vehicleHintVisible(')+`
 const settle=()=>Promise.resolve();
 freePrimary();freeSecondary();await settle();
 assert.equal(requests.length,1);assert.equal(requests[0].weapon,'punch');assert.equal(requests[0].fast,true);
 assert.equal(requests[0].syncMove,true);assert.equal(equipped,null);
 assert.deepEqual(motion,['local-punch','body-punch']);assert.deepEqual(contacts,['punch']);assert.deepEqual(traces,[]);
 assert.equal(sounds.at(-1),'swing');timers.find(t=>t.ms===140).fn();assert.equal(sounds.at(-1),'body-hit');
 assert.equal(fireCooldown,.38);stepTrigger(.39);freeSecondary();await settle();
 assert.equal(requests[1].weapon,'kick');assert.equal(fireCooldown,.72);assert.deepEqual(ammo,clipSize);
 assert.deepEqual(motion.slice(-2),['local-kick','body-kick']);
 stepTrigger(1);
 for(const key of ['seat','editing','vehicle']){freeState[key]=true;freeStrike('kick');freeState[key]=null;}
 freeHeld={kind:'model'};freeStrike('kick');freeHeld=null;playing=false;freeStrike('punch');playing=true;
 chooseWeapon('shotgun');freeStrike('kick');assert.equal(requests.length,2);
 assert.equal(await freePulse('shotgun'),true);assert.equal(ammo.shotgun,5);assert.equal(fireCooldown,.72);
 assert.deepEqual(reactions,[[6,.04]],'The local reaction uses half the RTT, not the previous hit age');
 assert.deepEqual(points.at(-1),[.4,1,-2]);
 stepTrigger(1);chooseWeapon('launcher');assert.equal(await freePulse('launcher'),true);
 assert.deepEqual(traces,[['shotgun',false],['launcher',false]]);
 assert.equal(contacts.at(-1),'launcher');assert.equal(ammo.launcher,0);assert.equal(reloadId,'launcher');stepReload(2.5);assert.equal(ammo.launcher,1);
 assert.equal(sounds.includes('explosion'),false);timers.find(t=>t.ms===500).fn();assert.equal(sounds.at(-1),'explosion');
 assert.equal(flashes.filter(id=>id==='hit-confirmed').length,2,'A projectile in flight is not a confirmed hit');
 assert.equal(freeState.shotErrors,undefined);assert.equal(freeState.shotsInFlight,0);
 const event={seq:1,age:.05,weapon:'punch',shot:{origin:[0,1,1],impact:false}};
 event.damage={worldRevision:0,eventSequence:1,npcHit:{slot:-1,hitSeq:7,zone:'torso',hp:34}};
 const remote={shotCursor:1,shotEvents:[event]};applyFreeRemoteShotEvents(freeState,remote);applyFreeRemoteShotEvents(freeState,remote);
 assert.deepEqual(traces.slice(2),[['punch',true]]);assert.equal(motion.length,4);
 assert.deepEqual(reactions,[[6,.04],[7,.05]],'A remote reaction uses the actual event age exactly once');
 const other={slot:-2,hitSeq:0,life:3};
 freeState.npcs.push(other);
 const hit={slot:-2,kind:'npc',life:3,hitSeq:1,zone:'torso',hp:0,position:[2,0,1],
  dead:true,fatalHit:true,hitWeapon:'shotgun',hitDisplacement:[.32,0,0],motionReset:4};
 applyFreeConfirmedShot(freeState,{worldRevision:0,age:.1,victims:[{...hit,life:2}]});
 assert.equal(other.hitSeq,0);
 applyFreeConfirmedShot(freeState,{worldRevision:0,age:.1,victims:[hit]});
 assert.equal(other.deadAge,.1);assert.equal(other.fatalHit,true);assert.equal(other.motionReset,4);
 assert.deepEqual(other.position,[2,0,1]);
 chooseWeapon('none');freeState=null;chooseWeapon('launcher');chooseWeapon('shotgun');assert.equal(equipped,null);
 })();
`);
await testCombatInput(assert);
for(const [id,variant] of [['swing',0],['swing',1],['body-hit',1],['shot',3],['shot',4]]){
 const samples=soundWave(id,16000,variant);
 assert.ok(samples.every(v=>Number.isFinite(v)&&Math.abs(v)<1));assert.ok(samples.some(v=>Math.abs(v)>.04));
}
console.log('Free World unarmed and ranged input, cooldown, synchronized impacts and audio verified');

for(const id of ['phone-app-flashlight','phone-page-flashlight','flashlight-toggle','flashlight-status'])assert.ok(ids.includes(id));
assert.equal(nav('flashlight',true,false),'flashlight');assert.equal(nav('flashlight',false,false),'welcome');assert.equal(nav('flashlight',true,true),'character');
const wheelSlot=baseInventoryTest(getPart('const weaponIds=','const clipSize=')+'return wheelInventorySlot;')();
const blockPreset={kind:'block',dims:[2,2,2]},heldModel={kind:'model',source:'model'},existingBlock={...blockPreset,id:3};
assert.equal(wheelSlot('m16',null,true,1),'block');
assert.equal(wheelSlot(null,blockPreset,true,1),'shotgun');
assert.equal(wheelSlot('shotgun',null,true,1),'launcher');
assert.equal(wheelSlot('launcher',null,true,1),'none');
assert.equal(wheelSlot(null,blockPreset,true,-1),'m16');
assert.equal(wheelSlot(null,null,true,-1),'launcher');
assert.equal(wheelSlot('m16',null,false,1),'none');
assert.equal(wheelSlot(null,null,false,-1),'m16');
assert.equal(wheelSlot(null,heldModel,true,1),null);assert.equal(wheelSlot(null,existingBlock,true,-1),null);
assert.ok(game.includes("if(slot==='block')freeTakeBlock();else chooseWeapon(slot);"));
assert.ok(game.includes("freeView.scene,torch")&&game.includes("false,true,null,torch")&&game.includes("scopeZoom,false,null,torch"));
const flashlightUiTest=new Function('assert',`
 let flashlightOn=false,started=true,studioOpen=false;
 const listeners=new Map(),timers=[];
 const window={addEventListener(type,callback){listeners.set(type,callback);}};
 const setInterval=(callback,delay)=>{timers.push({callback,delay});};
 const nodes={},$=id=>nodes[id]??={textContent:'',setAttribute(key,v){this[key]=v;},classList:{toggle(key,v){this[key]=v;}}};
 const showPhonePage=()=>{};
 `+getPart('function updateFlashlightUI(','// Free World is a separate')+`
 assert.equal(listeners.get('sl-account-change'),resetSms);assert.equal(timers.length,1);assert.equal(timers[0].delay,2500);
 $('flashlight-toggle').onclick();assert.equal(flashlightOn,true);assert.equal($('flashlight-toggle')['aria-pressed'],'true');assert.equal($('phone-app-flashlight').classList['torch-active'],true);
 updateFlashlightUI();assert.equal(flashlightOn,true);
 $('flashlight-toggle').onclick();assert.equal(flashlightOn,false);assert.equal($('flashlight-toggle')['aria-pressed'],'false');
 started=false;$('flashlight-toggle').onclick();assert.equal(flashlightOn,false);
 `);flashlightUiTest(assert);
console.log('Free World wheel inventory and smartphone flashlight toggle checks passed');

const buildMouseTest=new Function('assert',`
 let freeHeld=null,equipped=null,freeState=null;const calls=[];
 const freeEdit=op=>calls.push(op),pressTrigger=()=>calls.push('fire'),toggleScope=()=>calls.push('zoom');
 `+getPart('function freePrimary(','function freeKey(')+`
 freeHeld={kind:'block'};freePrimary();freeSecondary();assert.deepEqual(calls,['place','remove']);
 freeHeld={kind:'block',id:2};freePrimary();freeSecondary();assert.deepEqual(calls.slice(2),['place','place']);
 freeHeld={kind:'model'};freePrimary();freeSecondary();assert.deepEqual(calls.slice(4),['place']);
 freeHeld=null;equipped='rifle';freePrimary();freeSecondary();assert.deepEqual(calls.slice(5),['fire','zoom']);
 freeState={vehicle:'car-1'};freePrimary();freeSecondary();freeHeld={kind:'block'};freePrimary();freeSecondary();assert.equal(calls.length,7);
 freeState.vehicle=null;freePrimary();assert.equal(calls.at(-1),'place');
 `);buildMouseTest(assert);
const buildRemoveTest=new Function('assert',`
 return (async()=>{
 const own={id:3,ownerSlot:1,version:2},foreign={id:4,ownerSlot:2,version:0},model={id:5,ownerSlot:1,version:0,model:'glb'};
 let freeState={life:1,lease:'test',revision:0,editing:false,pending:null,blocks:[own,foreign,model]},freeHeld={kind:'block',dims:[2,2,2],texture:'image'},lobbyTransition=false;
 const preset=freeHeld,requests=[];let aimed=own,afterUpdate=null,reject=false;
 const canPlay=()=>true,freeMove=()=>({action:'update'}),applyFreeSnapshot=()=>{},audio={play(){}},notice={textContent:''},$=()=>notice;
 const freeOwn=b=>!!b&&b.ownerSlot===1,freeTarget=()=>aimed;
 const freeRequest=async data=>{if(data.action==='update'){afterUpdate?.();return {};}if(reject)throw Error('denied');requests.push(data);return {};};
 `+getPart('async function freeEdit(','function freePrimary(')+`
 await freeEdit('remove');assert.equal(requests.length,1);assert.equal(requests[0].id,3);assert.equal(requests[0].version,2);assert.equal(freeHeld,preset);
 aimed=foreign;await freeEdit('remove');aimed=model;await freeEdit('remove');aimed=null;await freeEdit('remove');assert.equal(requests.length,1);
 aimed=own;afterUpdate=()=>{aimed=foreign;};await freeEdit('remove');assert.equal(requests[1].id,3);assert.equal(freeHeld,preset);
 aimed=own;afterUpdate=()=>{freeState.blocks=[{...own,version:3},foreign,model];};await freeEdit('remove');assert.equal(requests.length,2);
 freeState.blocks=[own,foreign,model];afterUpdate=null;reject=true;await freeEdit('remove');assert.equal(requests.length,2);assert.equal(freeHeld,preset);assert.equal(freeState.editing,false);
 })();
 `);await buildRemoveTest(assert);
console.log('Mouse build/place/remove routing, ownership, revision and reusable selection checks passed');

const obstacles=new Function(getPart('function freeObstacles(','function freeTarget(')+'return freeObstacles;')();
const placed={id:1,hp:100},aliveTree={id:'tree-1',hp:100},deadTree={id:'tree-2',hp:0},building={id:'building-1',hp:100};
assert.deepEqual(obstacles({blocks:[placed],scenery:[aliveTree,deadTree,building]}),[placed,aliveTree,building]);
assert.deepEqual(obstacles({blocks:[placed]}),[placed]);
assert.ok(game.includes('freeView.village.set(s.scenery,s.villageRoads||[])'));
assert.ok(game.includes('freeView.sync([...s.peers.filter(p=>!p.vehicle),...s.npcs,...s.corpses])'));
assert.ok(game.includes('s.npcs=result.npcs||[];'));
assert.ok(game.includes('freeWalkBlocked(freeState,x,player.y,z,height)'));
assert.ok(game.includes('vehicleBlocked(s.vehicles,x,y,z,height)'));
assert.ok(game.includes('renderer.shot(\'pistol\',npc.shot,freeView.effects,true)'));
console.log('Hidden village client scenery, dead tree collision and NPC snapshot checks passed');

for(const id of ['village-asset-file','village-asset-upload','village-asset-status','village-asset-reload'])assert.ok(!ids.includes(id));
assert.ok(!updater.includes('/api/admin/village-assets'));
assert.ok(!/villageImporting|syncVillageImport|refreshVillageAssets|importVillageAssets|village-asset-/.test(updater));
for(const id of ['update-check','update-install','update-reload','room-model-file','free-model-file'])assert.ok(ids.includes(id),id);
assert.ok(updater.includes("submit({action:'check'})"));
assert.ok(updater.includes("submit({action:'install',revision:latest})"));
console.log('Village ZIP import removed; normal updater and individual GLB imports retained');

const villageRepairRouting=new Function('assert',`
 let picked=null,freeHeld=null,lobbyTransition=false;
 const player={x:0,y:0,z:0},nearestVehicle=rows=>rows[0]||null;
 const freeState={life:1,lease:'test',revision:0,editing:false,pending:null,blocks:[],vehicles:[],scenery:[{id:'building-0',kind:'house',damage:{1:4}}],structureParts:[]};
 const calls=[],canPlay=()=>true,freeMove=()=>({action:'update'}),applyFreeSnapshot=()=>{},audio={play(){}},$=()=>({textContent:''});
 const playerEye=()=>[0,1,0],dir=()=>[1,0,0],FREE_LAYOUT={reach:8},freeOwn=b=>b?.ownerSlot===1;
 const freeObstacles=s=>s.obstacles||s.blocks,freeNearbyObstacles=rows=>rows,freeRay=()=>picked?{id:picked.id}:null,freeRequest=async data=>{if(data.action!=='update')calls.push(data);return {};};
 `+getPart('function rideTarget(','function freeTarget(')+getPart('function freeRepairTarget(','function rebuildFreeObstacles(')+getPart('async function freeEdit(','function freePrimary(')+`
 return (async()=>{
 const damaged={id:'building-0:1',building:'building-0',kind:'building-part',stage:4,bounds:[[1,0,0],[1,2,1]]};
 const intact={...damaged,id:'building-0:2',stage:0};
 freeState.structureParts=[damaged,intact];picked=damaged;
 assert.equal(freeRepairTarget(freeState),damaged);await freeEdit('repair');assert.equal(calls[0].id,damaged.id);assert.equal(calls[0].whole,false);
 picked=intact;assert.equal(freeRepairTarget(freeState),null);assert.equal(freeRepairTarget(freeState,true),intact);
 await freeEdit('repair',null,'whole');assert.equal(calls[1].id,intact.id);assert.equal(calls[1].whole,true);
 picked={id:3,ownerSlot:2,hp:0};freeState.blocks=[picked];await freeEdit('repair');assert.equal(calls.length,2);
 picked={id:4,ownerSlot:1,hp:50,version:3};freeState.blocks=[picked];await freeEdit('repair');assert.equal(calls[2].id,4);assert.equal(calls[2].version,3);
 const servicePart={id:'fuel:shop-roof',building:'workshop',kind:'service-station',solid:true,hp:0,stage:4,bounds:[[2,1,0],[2,1,2]]};
 freeState.serviceStation={parts:[servicePart]};picked=servicePart;
 assert.equal(freeRepairTarget(freeState).id,servicePart.id);
 await freeEdit('repair',null,'whole');assert.equal(calls[3].id,servicePart.id);assert.equal(calls[3].whole,true);
 picked=null;
 const car={id:'car-1',hp:100,speed:0,condition:'normal',wheelBurst:[false,true,false,false]};
 freeState.vehicles=[car];
 assert.equal(vehicleNeedsRepair(car),true);assert.equal(tireDamageCount(car),1);
 assert.ok(vehicleConditionLabel(car).includes('Reifen geplatzt'));
 await freeEdit('repair');assert.equal(calls[4].action,'vehicle_repair');assert.equal(calls[4].id,car.id);
 car.wheelBurst.fill(false);assert.equal(vehicleNeedsRepair(car),false);
 await freeEdit('repair');assert.equal(calls.length,5);
 car.hp=80;assert.equal(vehicleNeedsRepair(car),true);
 await freeEdit('repair');assert.equal(calls[5].action,'vehicle_repair');
 car.hp=100;car.wheelBurst[0]=true;car.speed=5;
 await freeEdit('repair');assert.equal(calls.length,6);
 car.speed=0;car.condition='burning';await freeEdit('repair');assert.equal(calls.length,6);
 freeState.vehicles=[];
 const hospitalPart={id:'hospital-module:ward-3:bed_1',building:'hospital',solid:true,hospitalDamage:true,hp:0,stage:4,bounds:[[2,0,0],[1,1,2]]};
 freeState.hospital={parts:[],interior:[{id:'hospital-module:ward-3',parts:[hospitalPart]}],interiorArchitecture:[]};picked=hospitalPart;
 assert.equal(freeRepairTarget(freeState).id,hospitalPart.id);
 await freeEdit('repair');assert.equal(calls[6].id,hospitalPart.id);assert.equal(calls[6].whole,false);
 const streetPart={id:'lamp:0',kind:'street-furniture',asset:'street-lamp',hp:0,solid:true,bounds:[[1,0,0],[.24,4,.24]]};
 freeState.streetObjects=[streetPart];picked=streetPart;
 assert.equal(freeRepairTarget(freeState),streetPart);
 await freeEdit('repair');assert.equal(calls[7].id,streetPart.id);assert.equal(calls[7].whole,undefined);
 streetPart.hp=100;assert.equal(freeRepairTarget(freeState),null);
 const hospitalWall={id:'hospital-module:ward-3:structure-4',building:'hospital',solid:true,hospitalDamage:true,hospitalStructure:true,hp:0,stage:4,bounds:[[2,0,0],[.12,2.8,2]]};
 freeState.hospital.interior[0].structureParts=[hospitalWall];picked=hospitalWall;
 assert.equal(freeRepairTarget(freeState).id,hospitalWall.id);
 await freeEdit('repair');assert.equal(calls[8].id,hospitalWall.id);assert.equal(calls[8].whole,false);
 const fence={id:'construction:3',asset:'construction-fence',hp:0,fallSign:1,bounds:[[2,0,0],[2,2,.25]]};
 const fallen={id:fence.id+':fallen',hp:100,bounds:[[2,0,0],[2,.12,2]],fallenFence:true};
 freeState.scenery.push({id:'village-construction',kind:'construction-site',parts:[fence],colliders:[fallen]});picked=fence;
 assert.equal(freeRepairTarget(freeState).id,fence.id);
 await freeEdit('repair');assert.equal(calls[9].id,fence.id);assert.equal(calls[9].whole,undefined);
 fence.hp=100;delete fence.fallSign;assert.equal(freeRepairTarget(freeState),null);
 picked=damaged;freeState.houseFires=[{id:damaged.building}];
 assert.equal(freeRepairTarget(freeState).burning,true);
 await freeEdit('repair');await freeEdit('repair',null,'whole');assert.equal(calls.length,10);
 freeState.houseFires=[];assert.equal(freeRepairTarget(freeState),damaged);
 freeState.scenery[0].damage[-1]=4;
 assert.equal(freeRepairTarget(freeState).collapsed,true);
 // Touch and ordinary R both invoke the default action without Shift.
 await freeEdit('repair');assert.equal(calls[10].id,damaged.id);assert.equal(calls[10].whole,true);
 picked=hospitalWall;freeState.houseFires=[{id:'hospital'}];
 assert.equal(freeRepairTarget(freeState).burning,true);
 await freeEdit('repair');assert.equal(calls.length,11);
 freeState.houseFires=[];freeState.buildingRuins=[{id:'hospital',bounds:hospitalWall.bounds}];
 assert.equal(freeRepairTarget(freeState),null,'No repair ray on a collapsed hospital module');
 picked={id:'ruin:hospital'};
 await freeEdit('repair');assert.equal(calls[11].id,picked.id);assert.equal(calls[11].whole,true);
 const office={id:'police:wall:1',kind:'police-station',bounds:damaged.bounds};
 picked=office;freeState.obstacles=[office];freeState.buildingScars=[{id:'police',bounds:office.bounds}];
 assert.ok(freeRepairTarget(freeState).scorched);
 await freeEdit('repair');assert.equal(calls[12].id,'ruin:police');assert.equal(calls[12].whole,true);
 picked=freeState.blocks[0];freeState.buildingRuins=[{id:'block-4',blocks:[4,5],bounds:damaged.bounds,ownerSlot:2}];
 assert.equal(freeRepairTarget(freeState),null,'Cannot rebuild another player’s structure');
 freeState.buildingRuins[0].ownerSlot=1;
 await freeEdit('repair');assert.equal(calls[13].id,'ruin:block-4');assert.equal(calls[13].whole,true);

 assert.equal(freeState.editing,false);
 })();
 `);await villageRepairRouting(assert);
assert.ok(game.includes('s.structureParts=s.structureGroups.flatMap(group=>group.parts)'));
assert.ok(game.includes('buildings.flatMap(villageColliders)'));
{
 let parts=0,colliders=0;
 const rebuild=new Function('villageParts','villageColliders','bindSceneIndex','splitSolids',
  getPart('function rebuildFreeObstacles(','function freeHeldExtent(')+'return rebuildFreeObstacles;')(
  row=>{parts++;return [{id:row.id+':1',stage:0}];},row=>{colliders++;return [{id:row.id+':solid'}];},bindSceneIndex,splitSolids);
 const house={id:'house',kind:'house',bounds:[[0,0,0],[4,4,4]],damage:{},door:{open:false}};
 const s={blocks:[{id:1}],scenery:[house],terrain:{}};
 const packet={version:1,cellSize:8,epoch:1,count:2,buildings:[{id:'house:solid'}],cells:{'0:0':[0,1]}};
 s.collisionPacket=packet;rebuild(s);assert.equal(parts,1);assert.equal(colliders,0);
 assert.equal(s.obstacles.spatial,packet);assert.deepEqual(s.obstacles.map(b=>b.id),[1,'house:solid']);
 rebuild(s);assert.equal(parts,1);assert.equal(colliders,0);
 s.scenery=[{...house,door:{open:true}}];s.collisionPacket=null;rebuild(s);
 assert.equal(parts,2);assert.equal(colliders,1);
}
assert.ok(game.includes('sceneEpoch:freeState.collisionPacket?.epoch??-1'));
{
 const sent=[],s={collisionPacket:null};
 let requestMs=0;
 const {WorldTransport}=await import('./free-world-transport.js');
 const transport=new WorldTransport();
 const originalFetch=globalThis.fetch;
 globalThis.fetch=async (url,options)=>{
  sent.push(JSON.parse(options.body));assert.equal(url,'/api/free-world');
  assert.equal(options.credentials,'same-origin');assert.equal(options.headers['X-SecondLive-Token'],'test-token');
  const body=sent.at(-1).action==='enter'?JSON.stringify({lease:'test',position:[0,0,0],revision:0,
   terrain:{},sceneCollision:{},scenery:[],blocks:[],vehicles:[]}):'{}';
  return new Response(body,{headers:{'Content-Length':String(body.length)}});
 };
 try{
  const request=new Function('freeState','performance','worldTransport','freeTextureHeaders','freeRequestMs','scopeZoom',
   'worldPreparation','worldLoading','sendClientPerformance',
   getPart('async function freeRequest(','async function loadFreeModel(')+'return freeRequest;')(
   s,{now:()=>1},transport,()=>({'X-SecondLive-Token':'test-token'}),requestMs,false,null,{update(){}},()=>{});
  await request({action:'update'});assert.equal(sent[0].sceneEpoch,-1);
  s.collisionPacket={epoch:7};await request({action:'update'});assert.equal(sent[1].sceneEpoch,7);
  assert.equal(transport.mode,'direkt');assert.equal(transport.snapshotBytes,2);
  await request({action:'enter'});assert.ok(!Object.hasOwn(sent[2],'sceneEpoch'));
  assert.equal(transport.mode,'HTTP · Weltbeitritt');
 }finally{globalThis.fetch=originalFetch;transport.close();}
}
assert.ok(game.includes('syncFreeTerrain(s,result,terrain);'));
{
 const calls=[],view={traffic:{terrainRevision:0},blastSerial:0,setTerrain(doc,visual){this.terrain=doc;calls.push([doc,visual]);}};
 const sync=new Function('freeView',getPart('function selectFreeTerrain(','function applyFreeSnapshot(')+
  'return (s,r)=>syncFreeTerrain(s,r,selectFreeTerrain(r,s.terrainSnapshot));')(view);
 const s={},packet={terrain:{heights:[1]},terrainVisual:{color:'green'}};
 sync(s,packet);assert.deepEqual(calls,[[packet.terrain,packet.terrainVisual]]);
 sync(s,structuredClone(packet));assert.equal(calls.length,1);
 view.traffic.terrainRevision++;sync(s,packet);assert.equal(calls.length,2);
}
console.log('Server collision cache, per-building repair cache and old-server fallback verified');
console.log('Village repair targeting, full rebuild and own block repair routing passed');

assert.ok(game.includes('freeView.syncImpactMarks(s.impacts||[],s.blocks,s.scenery||[])'));

assert.ok(game.includes("else if(freeDoorTarget(freeState))await freeEdit('door')"));
assert.ok(game.includes("else if(op==='door')"));
const targetDoor=new Function('freeObstacles','freeRay','playerEye','dir','freeNearbyObstacles','player',getPart('function freeDoorTarget(','function freeRepairTarget(')+'return freeDoorTarget;')(
 s=>s.obstacles,(o,d,rows)=>({id:rows.at(-1)?.id}),()=>[0,1,0],()=>[1,0,0],rows=>rows,{x:0,z:0});
const leaf='house:native-interior:17';
assert.equal(targetDoor({scenery:[{roomDoors:{[leaf]:{open:false}}}],obstacles:[{id:leaf}]}).id,leaf);
assert.equal(targetDoor({scenery:[{damage:{'-1':4},roomDoors:{[leaf]:{open:false}}}],obstacles:[{id:leaf}]}),null);
const demoDoor={id:'house',door:{bounds:[[1,0,0],[.85,2.4,1.06]]},damage:{}};
assert.equal(targetDoor({scenery:[demoDoor],obstacles:[]}),demoDoor);
demoDoor.damage[448]=4;assert.equal(targetDoor({scenery:[demoDoor],obstacles:[]}),null);
const cabinDoor={id:'village-construction',doors:{lower:{bounds:[[0,.3,0],[.9,2,.1]],open:false},upper:{bounds:[[0,3,0],[.9,2,.1]],open:true}}};
const upperTarget=targetDoor({scenery:[cabinDoor],obstacles:[]});
assert.equal(upperTarget.id,'village-construction:upper');assert.equal(upperTarget.door.open,true);
assert.equal(cabinDoor.doors.lower.open,false);

assert.ok(!html.includes('Eigenes Modellpaket importieren (optional)'));
assert.ok(!html.includes('<strong>Dorfmodelle</strong>'));

{
 const chair={id:'house:519',furniture:true,type:'chair',hp:100},s={structureParts:[chair]};
 let target=chair.id,reach=0,dist=2;
 const {select,find,hint}=new Function('freeHeld','freeRay','playerEye','dir','freeObstacles',getPart('function freeChairTarget(','function freeRepairTarget(')+'return {select:freeChairTarget,find:freeFurnitureTarget,hint:furnitureHint};')(null,(o,d,rows,max)=>{reach=max;return {id:target,dist};},()=>[0,1,0],()=>[1,0,0],()=>[]);
 assert.equal(select(s),chair);assert.equal(reach,2.5);
 target='wall';assert.equal(find(s),null);target=chair.id;chair.hp=0;assert.equal(select(s),null);
 chair.hp=100;s.seat={id:chair.id,type:'chair'};assert.equal(select(s),null);s.seat=null;
 const items=['chair','bed','sofa','toilet','media','desk','dresser','lamp','bookcase','kitchen','dining','basin','plant','coffee'];
 s.furnitureById=new Map(items.map(type=>[type,{...chair,id:type,theme:'home',type}]));
 for(target of items){
  const item=s.furnitureById.get(target);
  assert.equal(find(s),item);assert.equal(Boolean(select(s)),items.indexOf(target)<4);
  assert.equal(!!hint(s,item).disabled,target==='dining');
 }
 target='sofa';s.peers=[{seat:{id:target,capacity:2}}];
 assert.equal(hint(s,find(s)).label,'Hinsetzen');s.npcs=[{seat:{id:target,capacity:2}}];
 assert.equal(hint(s,find(s)).label,'Besetzt');
 s.seat={id:target,type:target};dist=3.5;target='desk';assert.equal(find(s),null);
 target='media';assert.equal(hint(s,find(s)).label,'Einschalten');assert.equal(reach,4.5);
 s.houseActions=[{id:target}];assert.equal(hint(s,find(s)).label,'Ausschalten');
 s.seat={type:'bed'};assert.equal(find(s),null);
 s.seat=null;dist=1;target='kitchen';s.houseActions=[{id:target,ready:false}];
 assert.equal(hint(s,find(s)).disabled,true);s.houseActions[0].ready=true;assert.equal(hint(s,find(s)).label,'Essen');
 assert.ok(game.includes("if(freeState.seat)await freeEdit('stand')"));
 assert.ok(game.includes("freeEdit(freeChairTarget(freeState,item)?'sit':'furniture')"));
 assert.ok(game.includes('!posture&&!freeState?.seat&&!freeState?.vehicle&&!freeState?.parachute&&!lobbyTransition'));
 assert.ok(game.includes('renderer.weaponModels,equipped,freeState.seat,freeState.wounds||[],freeState.transfer,!!freeState.vehicle,freeState.parachute,freeState.swimming)'));
}

assert.ok(ids.includes('free-weather'));
assert.ok(game.includes('freeView.syncClock(result.dayPhase,s.lastOK,result.weatherTime)'));
assert.ok(game.includes('freeView.setWeatherObstacles(s.obstacles)'));
assert.ok(game.includes('audio.weather(weather.rain,weather.sheltered||!!carPose&&first,weather.thunder,weather.snow,weather.wind)'));
assert.ok(game.includes('freeState=null;audio.stopWeather()'));

const driveTest=new Function('assert',`
 let keys=new Set(),touchMove=[0,0],freeState={vehicle:'car-1'},playing=true;
 let document={hidden:false,hasFocus:()=>true},player={x:1,y:2,z:3,yaw:0,stance:'walk'},equipped='rifle';
 const freeView={traffic:{setDriveInput(){}}};
 const canPlay=()=>playing;
 `+getPart('function applyFreePosition(','async function prepareWorldSnapshot(')+getPart('function freeDriveInput(){','async function freeVehicleAction(')+`
 const state={vehicle:'car-1',lease:'test',revision:4,life:1};
 keys.add('KeyW');keys.add('KeyD');assert.deepEqual(freeDriveInput(),[1,1]);
 let data=freeMove(state);assert.deepEqual(data.drive,[1,1]);assert.equal(data.weapon,null);assert.equal(data.handbrake,false);assert.equal(data.driveSeq,1);assert.equal(data.vehicleId,'car-1');
 keys.add('Space');assert.deepEqual(freeDriveInput(),[1,1]);const braking=freeMove(state);assert.deepEqual(braking.drive,[1,1]);assert.equal(braking.handbrake,true);assert.equal(braking.driveSeq,2);
 keys.delete('KeyW');assert.deepEqual(freeDriveInput(),[0,1]);assert.equal(freeHandbrake(),true);
 keys.clear();touchMove=[-.6,-.4];assert.deepEqual(freeDriveInput(),[-.4,-.6]);
 document.hidden=true;assert.deepEqual(freeDriveInput(),[0,0]);assert.equal(freeMove(state).handbrake,true);
 document.hidden=false;document.hasFocus=()=>false;assert.deepEqual(freeDriveInput(),[0,0]);
 document.hasFocus=()=>true;playing=false;assert.deepEqual(freeDriveInput(),[0,0]);
 playing=true;freeState.editing=true;assert.deepEqual(freeDriveInput(),[0,0]);
 freeState.editing=false;state.vehicleRole='passenger';data=freeMove(state);assert.ok(!Object.hasOwn(data,'drive'));assert.equal(data.weapon,null);
 state.vehicleRole=null;state.vehicle=null;data=freeMove(state);
 assert.equal(data.weapon,'rifle');assert.ok(!Object.hasOwn(data,'drive'));
 const hit={life:1,hitAge:.05,hitWeapon:'rifle',hitStrength:.65,hitDirection:[1,0,0],hitSeq:1,
  corrected:true,correctionReason:'hit-impulse',position:[2.2,2,3]};
 receivePlayerImpact(state,hit);applyFreePosition(state,hit,true);
 assert.equal(state.correctionCount,undefined);assert.equal(freeMove(state).hitAck,1);
 assert.ok(Math.abs(state.presentationOffset[0]+1.2)<1e-6);assert.equal(player.x,2.2);
 const first=state.cameraImpact,target=[1,0,-1];
 receivePlayerImpact(state,hit);assert.equal(state.cameraImpact,first);
 applyHitCamera(state,[0,0,0],target,first.at+40);assert.notEqual(target[1],0);assert.equal(player.yaw,0);
 applyHitCamera(state,[0,0,0],target,first.at+560);assert.equal(state.cameraImpact,null);
 receivePlayerImpact(state,{...hit,hitSeq:2,hitAge:2});assert.equal(state.cameraImpact,null);
 const burn={life:1,hitAge:.05,hitWeapon:'fire',hitZone:'fire',hitSeq:3};
 receivePlayerImpact(state,burn);
 const until=state.fireDamageUntil;
 assert.equal(freeMove(state).hitAck,3);assert.equal(state.cameraImpact,null);
 assert.equal(freeView.localImpact.zone,'fire');assert.equal(freeView.localImpact.wound,undefined);
 assert.ok(until>performance.now());assert.equal(until,freeView.localImpact.at+1200);
 receivePlayerImpact(state,{...burn,hitAge:0});
 receivePlayerImpact(state,{...burn,hitSeq:4,hitAge:2});
 assert.equal(state.fireDamageUntil,until,'Duplicate or expired burns cannot restart the warning');
 receivePlayerImpact(state,{life:2,hitSeq:0});assert.equal(freeMove(state).hitAck,0);assert.equal(freeView.localImpact,null);
 assert.equal(state.fireDamageUntil,0);
 `);
driveTest(assert);
console.log('Vehicle driving input, braking, focus loss and weapon restoration checks passed');

const vehicleHintTest=new Function('assert',getPart('function vehicleHintVisible(','function freeKey(')+`
 const s={vehicle:'car-1',vehicleHintUntil:5000};
 assert.equal(vehicleHintVisible(s,1000),true);
 assert.equal(vehicleHintVisible(s,4999),true);
 assert.equal(vehicleHintVisible(s,5000),false);
 assert.equal(vehicleHintVisible(s,15000),false);
 assert.equal(vehicleHintVisible({...s,vehicle:null},1000),false);
 assert.equal(vehicleHintVisible({vehicle:'car-1'},1000),false);
 `);
vehicleHintTest(assert);
assert.ok(game.includes("hidden=!playing||(!vehicleHintVisible(s,now)&&s.vehicleRole!==\'passenger\')"));
assert.ok(game.includes("s.vehicleHintUntil=performance.now()+4000"));
assert.ok(game.includes("s.vehicleHintUntil=0"));
console.log('Vehicle control introduction expires and can be recalled without resetting on polling');

// Exercise the real HUD functions, including view changes within one update
// interval and the gap before the native cockpit has finished loading.
const gaugeTest=new Function('assert',getPart('function vehicleFireActive(','function freeTarget(')+
 getPart('function updateFreeStatus(','function updateFreeUI(')+`
 let first=true,studioOpen=false,playing=true;
 const canPlay=()=>playing,flags=new Set(),elements={};
 const $=id=>elements[id]??={textContent:'',hidden:true,style:{setProperty(){}},
  classList:{toggle:(key,on)=>on?flags.add(key):flags.delete(key)}};
 const car={id:'gt',kind:'sedan',hp:65,speed:15,gear:3,rpm:2480};
 const freeState={vehicle:'gt',vehicleRole:'driver',vehicles:[car],hp:83,score:4};
 const gauge=$('vehicle-gauge'),detail=$('free-hud-detail');
 updateVehicleGauge(null,1000);
 assert.equal(gauge.hidden,false);assert.equal($('vehicle-gauge-speed').textContent,'54');
 assert.ok(detail.textContent.includes('54 km/h · D3 · 2500 U/min'));
 const ready={...car,dashboardActive:true};
 updateVehicleGauge(ready,1001);
 assert.equal(gauge.hidden,true);assert.ok(flags.has('has-dashboard'));
 assert.equal(detail.textContent,'Auto 65% · 83 HP');
 car.condition='burning';updateFreeStatus(freeState);
 assert.equal(detail.textContent,'Auto 65% · 83 HP\\nBRENNT – AUSSTEIGEN');assert.ok(flags.has('vehicle-warning'));
 first=false;updateVehicleGauge(ready,1002);
 assert.equal(gauge.hidden,false);assert.ok(detail.textContent.includes('2500 U/min'));
 first=true;updateVehicleGauge(ready,1003);updateVehicleGauge(car,1004);
 assert.equal(gauge.hidden,false,'Cockpit unavailable');
 freeState.vehicleRole='passenger';updateVehicleGauge(ready,1100);
 assert.equal(gauge.hidden,false,'The driver display is not a passenger gauge');
 freeState.vehicleRole='driver';car.kind='excavator';car.bucketSoil=24;
 updateVehicleGauge({...car,dashboardActive:true},1200);
 assert.equal(gauge.hidden,false);assert.match($('vehicle-gauge-info').textContent,/Schaufel 50%/);
 freeState.vehicle=null;updateVehicleGauge(null,1201);updateFreeStatus(freeState);
 assert.equal(gauge.hidden,true);assert.equal(flags.size,0);assert.equal(detail.textContent,'83 HP · 4 Punkte');
 freeState.fireDamageUntil=performance.now()+1200;updateFreeStatus(freeState);
 assert.equal(detail.textContent,'83 HP · Feuerschaden');assert.ok(flags.has('fire-damage'));
 freeState.fireDamageUntil=performance.now()-1;updateFreeStatus(freeState);
 assert.equal(detail.textContent,'83 HP · 4 Punkte');assert.equal(flags.size,0);
 `);
gaugeTest(assert);
console.log('Live cockpit, vehicle warnings, external HUD and control fallback verified');

// The actual cockpit transform is verified against the rendered chassis in
// visual_smoke.mjs, including the original flat-road anchor.
assert.ok(game.includes("({eye,target}=vehicleCameraPose(carPose,freeState.lookYaw||0,freeState.lookPitch||0))"));
assert.ok(game.includes("vehicleOrbitPose(carPose,camYaw+(freeState.lookYaw||0),freeState.lookPitch||0)"));
const independentLookTest=new Function('assert',`
 let tacticalArena=null,posture=null,first=false,footCameraMode=0,footCameraDistance=4,freeState={vehicle:'car',lookYaw:0,lookPitch:0,cameraDistance:4},player={yaw:.75,pitch:0};
 const setScopeZoom=()=>{};
 `+getPart('function changeView(){','function freeKey(')+`
 changeLook(120,50,.003);assert.ok(Math.abs(freeState.lookYaw+.36)<1e-8);
 assert.ok(Math.abs(freeState.lookPitch-.15)<1e-8);assert.equal(player.yaw,.75);assert.equal(player.pitch,0);
 changeView();assert.equal(first,true);assert.equal(freeState.cameraDistance,null);
 changeLook(10000,10000,.003);assert.ok(Math.abs(freeState.lookYaw)<=Math.PI);assert.equal(freeState.lookPitch,1.25);
 freeState.vehicle=null;changeLook(10,20,.003);assert.ok(Math.abs(player.yaw-.72)<1e-8);assert.ok(Math.abs(player.pitch-.06)<1e-8);
 changeView();assert.equal(first,false);assert.equal(footCameraMode,1);assert.equal(footCameraDistance,null);
 changeView();assert.equal(first,false);assert.equal(footCameraMode,2);
 changeView();assert.equal(first,true);assert.equal(footCameraMode,0);
 `);
independentLookTest(assert);
{
 let wall=null;
 const orbit=new Function('freeRay',getPart('function cabinCamera(','function freeWalkPoll(')+'return cabinCamera;')(()=>wall);
 const from={eye:[.1,2,-3],focus:[0,1.5,0],target:[0,1.5,12]};
 for(const side of [-1,1]){
  const transfer={from,anchor:[0,0,0],side,yaw:0,long:0};
  let prior;
  for(let i=0;i<=100;i++){
   const t=i/100,eye=[-.1,3,-7],target=[0,1.5,0];
   orbit({...transfer,t},[0,1.5,0],eye,target,[],null);
   assert.ok([...eye,...target].every(Number.isFinite));
   assert.ok(Math.hypot(eye[0],eye[2])>2.8,'Stay outside the cabin through the yaw seam');
   if(t===0)assert.ok(Math.abs(eye[0]-.1)<1e-6&&Math.abs(eye[1]-2)<1e-6);
   if(t===1)assert.ok(Math.abs(eye[0]+.1)<1e-6&&Math.abs(eye[1]-3)<1e-6);
   if(t===.5)assert.ok(eye[0]*side>3&&(target[0]-eye[0])*side<-.6,'Look toward the active door');
   if(prior)assert.ok(Math.hypot(...eye.map((v,k)=>v-prior[k]))<.65,'Continuity through the door-side orbit');
   prior=eye;
  }
  const flip={...transfer,t:.5},views=[];
  for(const x of [-.12,.12]){
   const eye=[x,3,7],target=[0,1.5,0];
   orbit(flip,[0,1.5,0],eye,target,[],null);
   assert.ok((target[0]-eye[0])*eye[0]<-3,'Look direction still faces subject in opposite camera handoff');
   views.push(eye);
  }
  assert.ok(Math.abs(views[0][0]-views[1][0])<.1,'No spin when the destination crosses 180 degrees');
  wall={dist:1.5};
  const eye=[0,3,-7];
  orbit(flip,[0,1.5,0],eye,[0,1.5,0],[],null);
  assert.ok(Math.hypot(eye[0]-.8*side,eye[1]-1.03,eye[2])<1.4,'Door camera clipped to wall');
  wall=null;
 }
}
console.log('Vehicle mouse/touch look never modifies steering heading; view switch and pitch clamp verified');
assert.ok(html.includes('Vinish.dev')&&html.includes('creativecommons.org/licenses/by/4.0/'));
console.log('Premium vehicle camera anchor and attribution checks passed');

// Exercise the actual vegetation synchronization call, not its old argument
// spelling. A fuel station must reserve its full footprint from vegetation.
const vegetationCall=getPart('function applyFreeSnapshot(','async function enterFreeWorld(').match(/^\s*freeView\.setVegetationObstacles\([^\n]*\);\s*$/m)?.[0];
assert.ok(vegetationCall,'Missing Free World vegetation synchronization');
{
 const syncVegetation=new Function('freeView','s',vegetationCall);
 const block={id:'block'},tree={id:'tree'},station={id:'fuel-service',bounds:[[3,0,66.5],[27,5.3,23]]},roads=[{id:'road'}];
 const calls=[],view={setVegetationObstacles(...args){calls.push(args);}};
 syncVegetation(view,{blocks:[block],scenery:[tree],serviceStation:station,villageRoads:roads});
 assert.deepEqual(calls.pop(),[[block,tree,station],roads]);
 syncVegetation(view,{blocks:[block],scenery:[tree],serviceStation:null,villageRoads:roads});
 assert.deepEqual(calls.pop(),[[block,tree],roads]);
 const hospital={id:'medical-hospital',bounds:[[10,0,10],[22,5,22]]};
 syncVegetation(view,{blocks:[block],scenery:[tree],serviceStation:station,hospital,villageRoads:roads});
 assert.deepEqual(calls.pop(),[[block,tree,station,hospital],roads]);
 syncVegetation(view,{blocks:[block]});
 assert.deepEqual(calls.pop(),[[block],[]]);
}
assert.ok(html.includes('Pflanzen-Texturen')&&html.includes('Poly Haven'));
console.log('Free World vegetation obstacle synchronization and source credits verified');

assert.ok(game.includes('new WorldPerformance(')&&game.includes('freePerf.sample(rawMs)'));
assert.ok(game.includes("e.code==='F3'&&freeState")&&html.includes('id="free-performance-hud"')&&html.includes('id="free-performance-toggle"'));
assert.ok(game.includes('renderer.worldStats')&&game.includes('freeRequestMs=performance.now()-requestStart'));
console.log('Free World adaptive quality and F3 diagnostics wired');

// The handset boot screen must exist before the dynamic engine import and
// must never replace genuine readiness with an artificial timeout.
for(const id of ['phone-boot','phone-boot-progress','phone-boot-status','phone-nav-title'])assert.ok(ids.includes(id),id);
assert.ok(html.indexOf('id="phone-boot"')<html.indexOf('id="welcome"'));
assert.ok(game.includes("bootPhase(4,'Bereit');finishPhoneBoot();"));
assert.ok(game.includes("async function reportStartupFailure(stage,e)"));
assert.ok(game.includes("async function ensureGraphics()"));
assert.ok(game.includes("const ready=loginReady&&!accountBusy;"));
assert.ok(html.includes('class="sl-app-dock"'));
console.log('Handset boot and app launcher markup checks passed');

// The fast player timeline is independent of NPC/traffic playback.
{
 const source=readFileSync(new URL('./village_damage.js',import.meta.url),'utf8');
 const a=source.indexOf('export class RemotePlayerMotion'),b=source.indexOf('export function villageFallPose',a);
 const Motion=new Function('clamp',source.slice(a,b).replace('export class','class')+';return RemotePlayerMotion;')((v,a,b)=>Math.max(a,Math.min(b,v)));
 const m=new Motion();m.push({position:[0,0,0],yaw:0,motionTime:10,serverTime:10},1000);m.push({position:[.4,0,0],yaw:0,motionTime:10.1,serverTime:10.1},1100);m.push({position:[.8,0,0],yaw:0,motionTime:10.2,serverTime:10.2},1200);
 const p=m.frame(1200);assert.ok(p.position[0]>=.8,'newest confirmed position is visible immediately');assert.ok(p.moving);
 const q=m.frame(1240);assert.ok(q.position[0]>.8&&q.position[0]<1.11);
 assert.ok(m.frame(1500).position[0]<=1.100001);assert.equal(m.frame(1500).moving,false);
 assert.equal(m.frame(1240,()=>true).position[0],.8,'never predict through a collision');
 m.push({position:[.8,0,0],yaw:1,motionTime:10.3,serverTime:10.3},1300);assert.equal(m.frame(1300).yaw,1);assert.equal(m.frame(1400).moving,false);
 m.push({position:[.4,0,0],yaw:0,motionTime:10.1,serverTime:10.4},1400);assert.equal(m.frame(1500).yaw,1,'stale packets never rewind live pose');
 m.push({position:[1,0,0],yaw:2,motionTime:10.3,serverTime:10.31},1510);assert.equal(m.frame(1510).yaw,2);
 m.push({position:[.8,0,0],yaw:1,motionTime:10.3,serverTime:10.3},1520);assert.equal(m.frame(1520).yaw,2,'stale same-tick snapshot must not undo corrected pose');
}
