// Run with Playwright installed, against a built development server.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const url=process.argv[2]||'http://127.0.0.1:8765';
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage(),external=[],security=[];
 page.on('request',r=>{const u=new URL(r.url());if(u.protocol.startsWith('http')&&u.origin!==new URL(url).origin)external.push(r.url());});
 page.on('console',m=>{if(/content.security.policy|refused to|unsafe.eval/i.test(m.text()))security.push(m.text());});
 await page.goto(url,{waitUntil:'domcontentloaded'});
 const auth=await page.request.post(new URL('/api/account',url).href,{data:{action:'register',nickname:'GripTester',email:'grip@example.invalid',password:'Grip-test-12345'}});
 assert.ok(auth.ok(),'Authenticated avatar test account: '+await auth.text());
 const result=await page.evaluate(async()=>{
  const {CharacterStudio,DEFAULT_CHARACTER,createHotelNpc,animateCharacter,disposeCharacter,applyRoomAvatarPose,resetRoomAvatarPose,RoomRenderer,updateRoomAvatarProp,clearRoomAvatarProps,syncAvatarWounds,avatarPropGrips}=await import('/engine/renderer.bundle.js');
  const studio=new CharacterStudio();
  const wait=async()=>{for(let i=0;i<600;i++){const u=studio.root?.userData;if(u?.realisticStatus==='ready')return u;if(u?.realisticStatus==='fallback')throw Error(u.realisticError);await new Promise(r=>setTimeout(r,100));}throw Error('Avatar timeout');};
  studio.set(DEFAULT_CHARACTER);
  const a=await wait(),model=a.realistic.model,first=a.realistic.look.model.id;
  studio.set({...DEFAULT_CHARACTER,top:0,topColor:1});
  const b=await wait(),same=b.realistic.model===model;
  const outfit=b.realistic.outfit,visible=b.realistic.parts.filter(p=>p.label==='Top_tee'&&p.mesh.visible).length;
  const avatar=studio.root,rig=b.realistic;
  applyRoomAvatarPose(avatar,{kind:'sit'});const seated=Math.abs(rig.pivot.position.y)>.05;
  resetRoomAvatarPose(avatar);applyRoomAvatarPose(avatar,{kind:'lie'});const lying=Math.abs(rig.pivot.quaternion.x)>0.5||Math.abs(rig.pivot.quaternion.z)>0.5;
  resetRoomAvatarPose(avatar);const reset=rig.pivot.position.length()<1e-6;
  if(!seated||!lying||!reset)throw Error('Actual Rocketbox room pose failed');
  const props=Object.create(RoomRenderer.prototype);
  props.quality='1k';props.realismStatus={};props.propPaths={};props.weaponRoot=studio.scene;
  props.weaponModels={pistol:props.buildPistol(),rifle:props.buildRifle(),m16:props.buildM16()};
  for(const g of Object.values(props.weaponModels)){g.visible=false;props.weaponRoot.add(g);}
  const manifest=await fetch('/assets/polyhaven/manifest.json').then(r=>r.json());
  const path=s=>{if(typeof s!=='string'||!s.startsWith('/assets/polyhaven/'))throw Error('Nonlocal prop');return s;};
  await props.loadRealism(manifest,path);await props.loadM16(manifest,path);
  if(manifest.m16_obj&&props.realismStatus.m16!=='ready')throw Error('Original M16 not delivered');
  const contact=[];
  function check(root){
   for(const kind of ['pistol','rifle','m16']){
    resetRoomAvatarPose(root);animateCharacter(root,.03,false,'walk');
    const grips=avatarPropGrips(props.weaponModels[kind],kind);
    const holder=updateRoomAvatarProp(root,props.weaponModels,kind);
    if(!holder?.visible||!!grips?.left!==(kind!=='pistol'))throw Error('Missing prop contact '+kind);
    if(kind!=='pistol'&&(!Number.isFinite(holder.userData.supportError)||holder.userData.supportError>.14))throw Error('Supporting palm misses displayed '+kind+': '+holder.userData.supportError);
    contact.push({kind,model:root.userData.realistic.look.model.id,supportError:holder.userData.supportError,asset:props.realismStatus[kind]});
   }
   syncAvatarWounds(root,[{id:1,zone:'torso',point:[0,1.3,-.17],direction:[0,0,1]}]);
   if(root.userData.avatarWounds?.size!==1)throw Error('Original avatar hit stain missing');
   clearRoomAvatarProps(root);resetRoomAvatarPose(root);
  }
  check(avatar);
  studio.set({...DEFAULT_CHARACTER,model:2});
  const c=await wait(),second=c.realistic.look.model.id;
  check(studio.root);
  studio.render({render(){}},1.8,.016);studio.clear();
  const npc=createHotelNpc();
  try{
   for(let i=0;i<600&&npc.userData.realisticStatus==='loading';i++)await new Promise(r=>setTimeout(r,100));
   const u=npc.userData,r=u.realistic;if(!r)throw Error(u.realisticError||'Hotel staff not loaded');
   if(!r.actions.greeting)throw Error('Hotel staff upper-body Wave clip missing');
   u.hotelGreeting=1.4;animateCharacter(npc,.05,true,'walk');
   const greeting=r.greetingActive&&r.actions.greeting.isRunning(),walking=r.current===r.actions.walk;
   const staff=r.look.model.id,formal=r.outfit==='original'||r.outfit==='formal';
   u.hotelGreeting=0;animateCharacter(npc,.05,true,'walk');
   return {first,second,same,outfit,visible,staff,formal,greeting,walking,ended:!r.greetingActive,contact};
  }finally{disposeCharacter(npc);}
 });
 assert.equal(result.first,'ryan');assert.equal(result.second,'ethan');assert.equal(result.same,true);assert.equal(result.outfit,'tee');assert.ok(result.visible);
 assert.equal(result.contact.length,6);assert.ok(result.contact.every(v=>v.kind==='pistol'?v.supportError===null:v.supportError<=.14));
 assert.equal(result.staff,'daniel');assert.ok(result.formal&&result.greeting&&result.walking&&result.ended);
 const hospital=await page.evaluate(async()=>{
  const {createHospitalModule,updateHospitalModule,stepHospitalModule,CharacterStudio}=await import('/engine/renderer.bundle.js');
  const response=await fetch('/assets/polyhaven/hospital-interior-profile.json');
  if(!response.ok)throw Error('Missing hospital layout HTTP '+response.status);
  const profile=await response.json(),layout=profile.layout;
  if(!layout?.verified)throw Error('Hospital layout not verified');
  const studio=new CharacterStudio(),nodes=[];
  try{
   for(const item of layout.modules){
    const module=profile.modules[item.asset];
    const node=createHospitalModule({...item,hash:module.nativeHash,yaw:item.quarter*Math.PI/2,doorNames:module.doors.map(d=>d.name),door:{open:false}},[0,0,0]);
    studio.scene.add(node);nodes.push(node);
   }
   for(let i=0;i<600;i++){
    const error=nodes.find(n=>n.userData.modelError);
    if(error)throw Error(error.name+': '+error.userData.modelError);
    if(nodes.every(n=>n.children.length))break;
    await new Promise(r=>setTimeout(r,100));
   }
   if(nodes.some(n=>!n.children.length))throw Error('Hospital browser GLB timeout');
   let leaves=0;
   for(const node of nodes){
    const doors=node.userData.hospitalDoors||[];
    leaves+=doors.length;
    // Hinged original doors rotate around a fixed pivot. Track an actual
    // point on the visible leaf, not translation of the hinge.
    const probes=doors.map(d=>{
     if(d.kind!=='hospital'||!Number.isFinite(d.angle)||Math.abs(d.angle)<1)throw Error('Missing hospital hinge: '+node.name);
     const hinge=d.pivot.getWorldPosition(d.pivot.position.clone());
     let probe=null,radius=0;
     d.leaf.traverseVisible(mesh=>{
      if(!mesh.isMesh||!mesh.geometry)return;
      const g=mesh.geometry;if(!g.boundingBox)g.computeBoundingBox();
      if(!g.boundingBox||g.boundingBox.isEmpty())return;
      const point=g.boundingBox.getCenter(hinge.clone()),before=mesh.localToWorld(point.clone());
      const r=Math.hypot(before.x-hinge.x,before.z-hinge.z);
      if(r>radius){radius=r;probe={mesh,point,before};}
     });
     if(!probe||radius<.18)throw Error('No visible original door leaf geometry: '+node.name);
     return {...probe,d,hinge,closed:d.pivot.quaternion.clone()};
    });
    updateHospitalModule(node,{door:{open:true}});stepHospitalModule(node,.05);
    for(const {d,hinge,closed,mesh,point,before} of probes){
     const angle=closed.angleTo(d.pivot.quaternion);
     if(!d.pivot.visible||!d.leaf.visible||angle<.1||angle>=Math.abs(d.angle)||mesh.localToWorld(point.clone()).distanceTo(before)<.05)throw Error('Original hospital door did not animate: '+node.name);
     if(d.pivot.getWorldPosition(hinge.clone()).distanceTo(hinge)>.001)throw Error('Hospital hinge drift: '+node.name);
    }
    stepHospitalModule(node,1);
    for(const {d,hinge,closed,mesh,point,before} of probes){
     if(!d.pivot.visible||!d.leaf.visible||Math.abs(closed.angleTo(d.pivot.quaternion)-Math.abs(d.angle))>.001||mesh.localToWorld(point.clone()).distanceTo(before)<.20)throw Error('Original hospital door did not open: '+node.name);
     if(d.pivot.getWorldPosition(hinge.clone()).distanceTo(hinge)>.001)throw Error('Hospital hinge drift: '+node.name);
    }
    updateHospitalModule(node,{door:{open:false}});stepHospitalModule(node,1);
    for(const {d,hinge,closed,mesh,point,before} of probes){
     if(closed.angleTo(d.pivot.quaternion)>.001||mesh.localToWorld(point.clone()).distanceTo(before)>.001||d.pivot.getWorldPosition(hinge.clone()).distanceTo(hinge)>.001)throw Error('Hospital door reset: '+node.name);
    }
   }
   return {modules:nodes.length,leaves,levels:layout.levels};
  }finally{for(const node of nodes)node.removeFromParent();studio.clear();}
 });
 assert.ok(hospital.modules>=7&&hospital.leaves>=10&&hospital.levels[1]-hospital.levels[0]>3);
 console.log('Browser original hospital interiors and moving door leaves:',hospital);
 assert.deepEqual(external,[]);assert.deepEqual(security,[]);
 console.log('Browser Rocketbox preview, outfit swap, identity swap and local-only loading:',result);
}finally{await browser.close();}
