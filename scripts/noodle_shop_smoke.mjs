import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {readGLB,writeGLB} from './convert_door.mjs';
import {prepareModernVillageKit,measureBuildingEnvelope,fitOriginalBuilding,visibleModelBounds,nativeApertureRepair,applyNativeAperture,nativeEntranceProfile} from '../web/engine/model_fit.js';
import {NOODLE_SOURCE,noodleShopObstacles,noodleShopLights} from '../web/engine/noodle_shop.js';
import {villageColliders,villagePrismOverlap} from '../web/engine/village_damage.js';

const asset=process.argv[2],profilePath=process.argv[3];
if(!asset||!profilePath)throw Error('Usage: noodle_shop_smoke.mjs ORIGINAL_GLB PROFILE_JSON');
const raw=fs.readFileSync(asset),{doc,bin}=readGLB(raw);
const record={file:'shop-b-png.glb',source:NOODLE_SOURCE,provider:'Tevy',license:'CC0-1.0',sha256:createHash('sha256').update(raw).digest('hex')};
// Both the PNG build and the compressed GLB use this exact meshopt geometry.
// Strip only texture decoding for the offline geometry and movement tests.
doc.materials=doc.materials.map(m=>({name:m.name,alphaMode:m.alphaMode,doubleSided:m.doubleSided,pbrMetallicRoughness:{baseColorFactor:m.pbrMetallicRoughness?.baseColorFactor||[1,1,1,1]}}));
delete doc.textures;delete doc.images;delete doc.samplers;
for(const k of ['extensionsUsed','extensionsRequired'])if(doc[k])doc[k]=doc[k].filter(x=>['EXT_meshopt_compression','KHR_mesh_quantization','EXT_mesh_gpu_instancing'].includes(x));
const glb=writeGLB(doc,bin),root=(await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(glb.buffer.slice(glb.byteOffset,glb.byteOffset+glb.byteLength),'')).scene;
const original=root.getObjectByName('noodle_shop').geometry,other=root.getObjectByName('noodle_lit').geometry;
const count=original.index.count;
const old=visibleModelBounds(root);
prepareModernVillageKit(root,{...record,provider:'local-licensed'});
assert.equal(root.getObjectByName('noodle_shop').geometry,original,'Licensed overrides untouched');
prepareModernVillageKit(root,record);
const shell=root.getObjectByName('noodle_shop').geometry,details=root.getObjectByName('NoodleShopDiningDetails');
assert.equal(original.index.count,count,'Source geometry mutated');
assert.equal(shell.index.count,count-112*3,'Only the two original 56-triangle cables should be removed');
assert.equal(shell.userData.noodleCablesRemoved,112);
assert.equal(root.getObjectByName('noodle_lit').geometry.index.count,other.index.count,'Original counter, kitchen and all six stools retained');
assert.notEqual(root.getObjectByName('noodle_lit').geometry,other,'Stool layout is a non-destructive copy');
assert.equal(root.getObjectByName('noodle_lit').material.length,2,'Independent sign and interior illumination');
assert.ok(details?.isMesh&&details.geometry.attributes.color,'Single vertex-colored furnished detail batch');
const lettering=root.getObjectByName('NoodleShopLettering');
assert.ok(lettering?.isMesh&&lettering.material.map?.isDataTexture,'Shared sign and menu atlas');
assert.equal(lettering.geometry.index.count,12,'Two signs in one mesh');
const detailTriangles=details.geometry.attributes.position.count/3;
assert.ok(detailTriangles<12000,'Detail triangle budget: '+detailTriangles);
const detailBox=visibleModelBounds(details);
assert.ok(detailBox.min.x>-2.15&&detailBox.max.x<2.15&&detailBox.min.z>-1.50&&detailBox.max.z<4.81&&detailBox.min.y>=.85&&detailBox.max.y<2.38,'Details inside original room');
assert.ok(old.max.z>7.4&&visibleModelBounds(root).max.z<6.1,'Loose wires still protrude into the street');
prepareModernVillageKit(root,record);
assert.equal(root.getObjectByName('noodle_shop').geometry,shell,'Preparation must be idempotent');
const measured=measureBuildingEnvelope(root),d=measured.box.getSize(new THREE.Vector3()),height=measured.outer.max.y-measured.floor;
const floor=.12,scale=Math.min(1,14/d.x,9*.975/height,15/d.z),size=[d.z*scale,height*scale+floor,d.x*scale];
const sample=fitOriginalBuilding(root.clone(true),scale,[0,0,0],floor,measured);
const repair=nativeApertureRepair(sample,'shop-b',record.source);
assert.ok(applyNativeAperture(sample,repair).length,'Original moving entrance remains usable');
const entrance=nativeEntranceProfile(sample,size[2],size[0],floor,'shop');
assert.ok(entrance.usable&&entrance.enabled&&entrance.width>=.80,'Verified opening after furnishing');
const nativeObstacles=noodleShopObstacles(sample),interiorLights=noodleShopLights(sample);
assert.equal(nativeObstacles.length,10);assert.equal(interiorLights.length,2);
assert.ok(interiorLights.every(([x,y,z])=>x>.75&&y>2&&z>0&&z<4));
const fit={nativeOnly:true,nativeAccess:true,nativeScale:scale,nativeHash:record.sha256,size,entrance,apertureRepair:repair,nativeObstacles,interiorLights};
const localBlocked=[];
for(const side of [-1,1]){
 const c=[-70,0,-30],origin=[c[0]-size[0]/2,0,c[2]-size[2]/2];
 const leafX=c[0]+side*entrance.z,doorZ=c[2]-side*entrance.x;
 const row={id:'noodle-test-'+side,kind:'shop',modelKey:'shop-b',bounds:[origin,size],fit,damage:{},door:{side,front:c[0]+side*size[0]/2,z:doorZ,width:entrance.width,height:entrance.height,floor,open:true,usable:true,enabled:true,bounds:[[leafX-.09,0,doorZ-entrance.width/2],[.18,entrance.height,entrance.width]]}};
 const colliders=villageColliders(row);
 const blocked=(x,z)=>{const a=[c[0]+side*z-.29,floor+.015,c[2]-side*x-.29];return colliders.some(p=>villagePrismOverlap(a,[.58,1.66,.58],p));};
 // Walk through the entrance, turn into the customer aisle, and travel
 // the entire room without going through a stool or counter.
 for(let z=5.5;z>=3.84;z-=.05)assert.equal(blocked(entrance.x,z),false,'Blocked entrance '+side+'/'+z);
 for(let x=entrance.x;x<=1.35;x+=.05)assert.equal(blocked(x,3.84),false,'Blocked turn '+side+'/'+x);
 for(let z=3.84;z>=-.90;z-=.05)assert.equal(blocked(1.35,z),false,'Blocked customer aisle '+side+'/'+z);
 for(const x of [-1.6,-.8,0,.8,1.6])assert.ok(blocked(x,-1.54),'Passable rear partition '+side+'/'+x);
 assert.ok(blocked(0,2)&&blocked(-1.7,2)&&blocked(.55,2.58)&&blocked(1.6,4.45),'Missing original fixture collider');
 row.door.open=false;
 assert.ok(villageColliders(row).some(p=>p.doorLeaf),'The original closed door still collides');
 localBlocked.push(side);
}
fs.writeFileSync(profilePath,JSON.stringify({record,fit},null,2));
console.log('Noodle shop:',detailTriangles,'new triangles in 1 draw; 112 loose cable triangles removed; 10 original obstacle volumes, open entrance and clear aisle on both orientations.');
