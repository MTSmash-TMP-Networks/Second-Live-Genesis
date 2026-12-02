import assert from 'node:assert/strict';
import * as THREE from 'three';
import {normalizeRoomModel,modelCollision,withMirrorActors,buildRoomMirror,RoomModels,importedMaterialPair} from './room_customization.js';
const mesh=new THREE.Mesh(new THREE.BoxGeometry(2,4,1),new THREE.MeshStandardMaterial());
mesh.position.set(12,9,-4);const raw=new THREE.Group();raw.add(mesh);
const fitted=normalizeRoomModel(raw);
const bounds=new THREE.Box3().setFromObject(fitted.root,true);
assert.ok(Math.abs(bounds.min.y)<1e-8);assert.ok(Math.abs(bounds.max.y-1)<1e-8);
assert.ok(Math.abs(bounds.getCenter(new THREE.Vector3()).x)<1e-8);
assert.deepEqual(fitted.size,[.5,1,.25]);
const collision=modelCollision({id:'a',x:2,y:.3,z:-1,extent:2,rotation:90},fitted.size);
assert.equal(collision.id,'a');
assert.ok(Math.abs(collision.s[0]-.5)<1e-8&&Math.abs(collision.s[2]-1)<1e-8);
assert.ok(Math.abs(collision.p[1]-1.3)<1e-8);
const owner={scene:new THREE.Scene(),quality:'1k',localCharacter:new THREE.Group(),weaponRoot:new THREE.Group(),reflectPlayer:true};
owner.localCharacter.visible=false;owner.weaponRoot.visible=true;
assert.throws(()=>withMirrorActors(owner,()=>{assert.equal(owner.localCharacter.visible,true);assert.equal(owner.weaponRoot.visible,false);throw Error('test');}));
assert.equal(owner.localCharacter.visible,false);assert.equal(owner.weaponRoot.visible,true);
const mirror=buildRoomMirror(owner);owner.scene.updateMatrixWorld(true);
assert.equal(mirror.root.parent,owner.scene);
assert.ok(new THREE.Vector3(0,0,1).transformDirection(mirror.reflector.matrixWorld).distanceTo(new THREE.Vector3(1,0,0))<1e-8);
assert.equal(mirror.reflector.getRenderTarget().width,512);
mirror.reflector.dispose();
const imports=new RoomModels(owner.scene);imports.sync([],()=>{throw Error('Unexpected fetch');});
assert.deepEqual(imports.colliders(),[]);imports.clear();
console.log('Room customization: normalized floor placement, rotated collision, mirror orientation and visibility restoration OK');

import {roomRig,resetRoomAvatarPose,applyRoomAvatarPose,updateRoomAvatarProp,clearRoomAvatarProps} from './avatar_room_pose.js';
// Test the real Three.js hierarchy and Rocketbox-style bone names.
{
 const avatar=new THREE.Group(),pivot=new THREE.Group(),model=new THREE.Group();
 avatar.add(pivot);pivot.add(model);avatar.rotation.y=.7;avatar.position.set(2,.05,-1);
 const bone=(parent,name,x,y,z)=>{const b=new THREE.Bone();b.name='mixamorig'+name;b.position.set(x,y,z);parent.add(b);return b;};
 const hips=bone(model,'Hips',0,.96,0),head=bone(hips,'Head',0,.65,0);
 for(const [side,sign] of [['Left',-1],['Right',1]]){
  const thigh=bone(hips,side+'UpLeg',sign*.10,-.04,0),shin=bone(thigh,side+'Leg',0,-.43,0),foot=bone(shin,side+'Foot',0,-.42,0);bone(foot,side+'ToeBase',0,-.04,-.15);
  const arm=bone(hips,side+'Arm',sign*.20,.48,0),elbow=bone(arm,side+'ForeArm',0,-.29,0);bone(elbow,side+'Hand',0,-.26,0);
 }
 avatar.userData.realistic={model,pivot,morphMeshes:[]};
 const local=b=>avatar.worldToLocal(b.getWorldPosition(new THREE.Vector3()));
 const rig=roomRig(avatar);
 applyRoomAvatarPose(avatar,{kind:'sit'},null,.3);
 assert.ok(Math.abs(local(hips).y-.69)<1e-6);
 assert.ok(local(rig.RightLeg).z<local(rig.RightUpLeg).z-.30);
 assert.ok(local(rig.RightFoot).y<local(rig.RightLeg).y-.30);
 resetRoomAvatarPose(avatar);assert.ok(Math.abs(local(hips).y-.96)<1e-6);
 applyRoomAvatarPose(avatar,{kind:'lie'});
 assert.ok(Math.abs(local(head).y-.86)<1e-6&&Math.abs(local(head).z)<1e-6);
 assert.ok(local(hips).z<local(head).z-.55);
 resetRoomAvatarPose(avatar);assert.ok(Math.abs(local(head).y-1.61)<1e-6);
 const material=new THREE.MeshStandardMaterial(),source=new THREE.Group();
 source.add(new THREE.Mesh(new THREE.BoxGeometry(.10,.15,.35),material));source.visible=false;
 const props={pistol:source,rifle:source,m16:source};
 applyRoomAvatarPose(avatar,null,'pistol');
 const display=updateRoomAvatarProp(avatar,props,'pistol');
 assert.ok(display.visible&&display.parent===avatar&&display.position.distanceTo(local(rig.RightHand))<1e-6);
 assert.equal(source.visible,false);assert.equal(source.children.length,1);
 assert.equal(display.children[0].children[0].material,material);
 const reflected={localCharacter:avatar,weaponRoot:source,reflectPlayer:true};avatar.visible=false;source.visible=true;
 withMirrorActors(reflected,()=>{assert.equal(avatar.visible,true);assert.equal(display.visible,true);assert.equal(source.visible,false);});
 assert.equal(avatar.visible,false);assert.equal(source.visible,true);
 resetRoomAvatarPose(avatar);applyRoomAvatarPose(avatar,null,'rifle');const long=updateRoomAvatarProp(avatar,props,'rifle');
 assert.equal(display.visible,false);assert.equal(long.visible,true);
 updateRoomAvatarProp(avatar,props,null);assert.equal(long.visible,false);
 clearRoomAvatarProps(avatar);assert.equal(display.parent,null);assert.equal(long.parent,null);
 resetRoomAvatarPose(avatar);assert.ok(Math.abs(local(hips).y-.96)<1e-6);
}
console.log('Room avatar: seated and lying bone poses, restoration, hand-attached cosmetic props and mirror visibility verified');

{
 const imports=new RoomModels(new THREE.Scene());
 const raw=new THREE.Group();raw.add(new THREE.Mesh(new THREE.BoxGeometry(1,2,1),new THREE.MeshStandardMaterial({color:0xffffff})));
 const f=normalizeRoomModel(raw),e={row:{id:'item',extent:2,hp:100},root:f.root,size:f.size,status:'ready'};
 imports.entries.set('item',e);imports.root.add(e.root);
 imports.drawBody('item',{p:[1,1,2],q:[0,0,0,1]},100);
 assert.ok(Math.abs(e.root.position.y)<1e-8);
 imports.drawBody('item',{p:[1,.5,2],q:[0,0,0,1]},100,1);
 assert.ok(Math.abs(e.root.position.y)<1e-8);assert.equal(e.root.scale.x,1);assert.equal(e.row.extent,2);
 const material=raw.children[0].material,initial=material.color.r;
 imports.drawBody('item',{p:[1,1,2],q:[0,0,0,1]},50);assert.ok(material.color.r<initial);
 imports.drawBody('item',{p:[1,1,2],q:[0,0,0,1]},0);assert.equal(e.root.visible,false);
 imports.drawBody('item',{p:[1,1,2],q:[0,0,0,1]},100);assert.equal(e.root.visible,true);assert.equal(material.color.r,initial);
 imports.clear();
}
console.log('Imported model world pose, damage tint, destruction and repair verified');

// A synthetic real GLB, decoded by the actual GLTFLoader, exercises both
// skin-tone baseColorFactor and normalized integer vertex colors. The
// loaded source bytes are never rewritten to a guessed replacement color.
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
{
 const bin=Buffer.alloc(48);
 const vertices=[-1,0,0,1,0,0,0,1,0];
 vertices.forEach((v,i)=>bin.writeFloatLE(v,4*i));
 for(let i=0;i<3;i++){bin[36+i*4]=218;bin[37+i*4]=164;bin[38+i*4]=135;bin[39+i*4]=255;}
 const doc={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
 meshes:[{primitives:[{attributes:{POSITION:0,COLOR_0:1},material:0}]}],
 materials:[{pbrMetallicRoughness:{baseColorFactor:[.82,.69,.60,1],metallicFactor:.1,roughnessFactor:.7}}],
 buffers:[{byteLength:bin.length}],bufferViews:[{buffer:0,byteLength:36},{buffer:0,byteOffset:36,byteLength:12}],
 accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[-1,0,0],max:[1,1,0]},
 {bufferView:1,componentType:5121,count:3,type:'VEC4',normalized:true}]};
 const json=Buffer.from(JSON.stringify(doc)),padded=Buffer.concat([json,Buffer.alloc((4-json.length%4)%4,32)]);
 const glb=Buffer.alloc(28+padded.length+bin.length);glb.writeUInt32LE(0x46546c67,0);glb.writeUInt32LE(2,4);glb.writeUInt32LE(glb.length,8);
 glb.writeUInt32LE(padded.length,12);glb.writeUInt32LE(0x4e4f534a,16);padded.copy(glb,20);
 glb.writeUInt32LE(bin.length,20+padded.length);glb.writeUInt32LE(0x004e4942,24+padded.length);bin.copy(glb,28+padded.length);
 const {scene}=await new GLTFLoader().parseAsync(glb.buffer.slice(glb.byteOffset,glb.byteOffset+glb.byteLength),'');
 const mesh=scene.children[0],source=mesh.material,color=source.color.clone(),vertex=mesh.geometry.attributes.color;
 assert.ok(source.vertexColors&&vertex.normalized);
 assert.ok(Math.abs(vertex.getY(0)-164/255)<1e-6);
 const tex=new THREE.DataTexture(new Uint8Array([218,164,135,255]),1,1);
 source.map=tex;const dataMap=new THREE.DataTexture(new Uint8Array([128,128,255,255]),1,1);source.normalMap=dataMap;
 const {root,size}=normalizeRoomModel(scene),imports=new RoomModels(new THREE.Scene());
 const row={id:'skin-color',extent:1,hp:100};imports.entries.set(row.id,{root,size,row,status:'ready'});
 imports.setColorMode('original');
 assert.ok(mesh.material.isMeshBasicMaterial&&mesh.material.toneMapped===false&&mesh.material.vertexColors);
 assert.ok(mesh.material.color.equals(color)&&mesh.material.map===tex&&tex.colorSpace===THREE.SRGBColorSpace);
 assert.equal(dataMap.colorSpace,THREE.NoColorSpace);
 imports.setColorMode('texture');
 const reference=mesh.material;
 assert.ok(reference.color.equals(new THREE.Color(1,1,1))&&reference.map===tex&&reference.vertexColors&&!reference.fog);
 const shader={fragmentShader:'#include <color_fragment>'};reference.onBeforeCompile(shader);
 assert.ok(shader.fragmentShader.includes('diffuseColor.a *= vColor.a'));
 assert.ok(!shader.fragmentShader.includes('diffuseColor.rgb'));
 assert.ok(source.color.equals(color)&&source.vertexColors);
 imports.setColorMode('untinted');
 assert.ok(mesh.material.color.equals(new THREE.Color(1,1,1))&&mesh.material.vertexColors&&mesh.material!==reference);
 imports.setColorMode('original');
 assert.ok(mesh.material.color.equals(color));
 const pose={p:[0,.5,0],q:[0,0,0,1]};
 imports.drawBody(row.id,pose,40);imports.setColorMode('scene');
 assert.equal(mesh.material,source);assert.ok(source.color.r<color.r&&source.color.g<color.g);
 imports.drawBody(row.id,pose,100);assert.ok(source.color.equals(color));
 imports.setColorMode('original');assert.ok(mesh.material.color.equals(color));
 imports.setColorMode('texture');imports.drawBody(row.id,pose,40);
 assert.ok(reference.color.r<1);
 imports.drawBody(row.id,pose,100);assert.ok(reference.color.equals(new THREE.Color(1,1,1)));
 imports.clear();
 // Untextured material-only and vertex-only models retain the color source.
 const plain=new THREE.MeshStandardMaterial({color:0x286b98}),p=importedMaterialPair(plain);
 assert.ok(p.texture.color.equals(plain.color)&&p.untinted.color.equals(plain.color));
 const vertexOnly=new THREE.MeshStandardMaterial({color:0xd98655,vertexColors:true}),v=importedMaterialPair(vertexOnly);
 assert.ok(v.texture.vertexColors&&v.texture.color.equals(new THREE.Color(1,1,1)));
 assert.ok(v.original.color.equals(vertexOnly.color));
 for(const pair of [p,v])for(const m of Object.values(pair.variants))m.dispose();
}
console.log('Real GLB color factor, vertex color, sRGB texture, reference/PBR switch and damage restoration verified');
