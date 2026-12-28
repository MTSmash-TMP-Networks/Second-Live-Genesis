import {setStructuralCuts,restoreCuts} from './structure_fracture.js';
// The original GLB owns the structure and stairwell. Only the bays installed
// by the crew get infill, using the same world-space boxes as collision.
import * as THREE from 'three';
import {tintStructure} from './structure_damage.js';
import {snowSurface,streetReflection} from './street_finish.js';
import {vehicleBatch} from './vehicle_batch.js';
import {createSiteVehicles} from './site_vehicles.js';

const box=new THREE.BoxGeometry(),graphite=0x253039,zinc=0x93a0a5,copper=0xc67c43;

// A small repeating running bond, with an offset course, recessed mortar
// and fired clay variation. Mipmaps keep distant joints from shimmering.
function brickwork(){
 const w=256,h=128,data=new Uint8ClampedArray(w*h*4);
 let seed=3819;
 const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
 const batch=Array.from({length:64},()=>.82+.28*rand());
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const i=4*(y*w+x),course=y>>4,u=(x+16*(course%2))%w,across=u%32,up=y%16;
  const joint=across<1||up<2;
  const fired=batch[course*8+(u>>5)]*(up===2||across===1 ? .75 : up===15 ? 1.1 : 1);
  const grain=19*(rand()-.5);
  data[i]=(joint?177:180*fired)+grain;
  data[i+1]=(joint?163:90*fired)+grain;
  data[i+2]=(joint?145:57*fired)+grain;
  data[i+3]=255;
 }
 const map=new THREE.DataTexture(new Uint8Array(data.buffer),w,h);
 map.colorSpace=THREE.SRGBColorSpace;map.wrapS=map.wrapT=THREE.RepeatWrapping;
 map.magFilter=THREE.LinearFilter;map.minFilter=THREE.LinearMipmapLinearFilter;
 map.generateMipmaps=true;map.anisotropy=4;map.needsUpdate=true;
 return map;
}

function finishes(snow){
 const brick=new THREE.MeshStandardMaterial({name:'Site masonry',map:brickwork(),vertexColors:true,roughness:.92});
 const metal=new THREE.MeshStandardMaterial({name:'Site frames and roof',vertexColors:true,roughness:.42,metalness:.39});
 const glass=new THREE.MeshStandardMaterial({name:'Site glazing',vertexColors:true,roughness:.14,metalness:.32,
  transparent:true,opacity:.61,depthWrite:false,envMap:streetReflection(),envMapIntensity:.91});
 snowSurface(metal,snow);snowSurface(brick,snow);
 return {brick,metal,glass};
}

// One mesh per finish across all storeys. The clear entrance is an omitted
// bay, never inferred from the parcel dimensions or filled by a fake wall.
function facade(group,parts,materials){
 const batch=vehicleBatch();
 const trim=(x,y,z,w,h,d,c)=>batch.part(group,materials.metal,box,c,[x,y,z],[w,h,d]);
 for(const part of parts){
  const [[left,bottom,back],[w,h,d]]=part.bounds;
  const x=left+w/2,y=bottom+h/2,z=back+d/2,top=bottom+h,front=back+d;
  if(part.kind==='wall'){
   batch.part(group,materials.brick,box,0xffffff,[x,y,z],[w,h,d],[0,0,0],[0,0,w*512,h*512]);
   trim(x,top-.036,z,w,.073,d+.092,graphite);
   trim(x,top-.009,front+.042,w,.03,.021,zinc);
   trim(x,bottom+.025,front,w,.05,.028,graphite);
  }else if(part.kind==='window'){
   const panes=Math.max(1,Math.round(w/1.3)),pitch=w/panes;
   // Recessed sky-reflecting panes, a transom and a copper reveal on
   // alternate opening sashes. The same frames read from the stair side.
   batch.part(group,materials.glass,box,0x6799ac,[x,y,z],[w-.06,h-.06,.026]);
   for(const at of [bottom+.045,top-.045])trim(x,at,z,w,.09,d,graphite);
   trim(x,top-.345,z,w,.055,d*.72,graphite);
   for(let j=0;j<=panes;j++){
    const edge=!j||j===panes,cx=left+j*pitch+(edge?(j?-.05:.05):0);
    trim(cx,y,z,edge ? .10 : .063,h,d*.91,graphite);
    trim(cx,y,z+d*.46,.018,h,.017,edge?copper:zinc);
    if(j%3===1&&j<panes){
     trim(cx+pitch*.5,top-.405,z,pitch-.07,.035,d*.6,copper);
     trim(cx+.065,y,back+.023,.025,.17,.054,zinc);
    }
   }
  }else if(part.kind==='roof'){
   trim(x,y,z,w,h,d,0x556774);
   // Raised standing seams, fascia and drip edge stay close to the slab.
   for(let n=1;n<w/.67;n++)trim(left+n*.67,top+.011,z,.028,.023,d,0x334149);
   for(const end of [back,front]){
    trim(x,y,end,w,h+.07,.084,graphite);
    trim(x,top+.041,end,w,.038,.106,zinc);
   }
   for(const side of [left,left+w])trim(side,top+.014,z,.06,.044,d,zinc);
  }
 }
 batch.finish();
 for(const mesh of group.children){mesh.updateMatrix();mesh.matrixAutoUpdate=false;}
}

export class ConstructionWorkView{
 constructor(scene){
  this.scene=scene;this.snow={value:0};this.state=null;
 }
 setDamage(damage={},fractures={}){
  this.fractures=fractures;
  this.damage=damage;
  this.vehicles?.setDamage(damage,fractures);
  if(this.shell){
   this.shell.visible=damage.construction!==0;
   tintStructure(this.shell,damage.construction);
   setStructuralCuts(this.shell,fractures.construction);
  }
 }
 sync(state){
  if(!state?.bounds){this.clear();return;}
  if(!this.root){
   this.root=new THREE.Group();this.root.name='Construction project';
   this.shell=new THREE.Group();this.shell.name='Installed facade';
   this.root.add(this.shell);this.scene.add(this.root);
  }
  const {equipment=[],parts=[],bounds:[[x,,z],[w,,d]]}=state;
  this.cx=x+w*.5;this.cz=z+d*.5;this.extent=Math.hypot(w,d)*.5;
  // Time and crane progress change independently of the installed geometry.
  if(this.state?.equipment!==equipment){
   const key=JSON.stringify(equipment);
   if(key!==this.equipmentKey){
    this.vehicles?.dispose();
    this.vehicles=equipment.length?createSiteVehicles(this.root,equipment):null;
    this.vehicles?.setDamage(this.damage,this.fractures);
    this.equipmentKey=key;
   }
  }
  if(this.state?.parts!==parts||this.state?.stage!==state.stage){
   const key=JSON.stringify(parts);
   if(key!==this.partsKey){
    this.clearShell();
    if(parts.length)facade(this.shell,parts,this.materials??=finishes(this.snow));
    delete this.shell.userData.structuralHp;
    this.setDamage(this.damage,this.fractures);
    this.partsKey=key;
   }
  }
  this.state=state;
 }
 update(player,now,radius=140,weather){
  if(!this.root||!player)return;
  const dist=Math.hypot(player.x-this.cx,player.z-this.cz);
  this.root.visible=dist<radius+this.extent;
  if(!this.root.visible)return;
  this.snow.value=weather?.cover||0;
  for(const mesh of this.shell.children)mesh.castShadow=!mesh.material.transparent&&dist<36+this.extent;
  this.vehicles?.update(now*.001,true,this.state);
 }
 clearShell(){
  restoreCuts(this.shell);
  for(const mesh of this.shell.children)mesh.geometry.dispose();
  this.shell.clear();
 }
 clear(){
  this.damage=this.fractures=undefined;
  if(!this.root)return;
  this.vehicles?.dispose();this.vehicles=null;this.clearShell();
  if(this.materials){
   this.materials.brick.map.dispose();
   for(const m of Object.values(this.materials))m.dispose();
   this.materials=null;
  }
  this.root.removeFromParent();this.root=this.shell=this.state=null;
  this.equipmentKey=this.partsKey=null;this.snow.value=0;
 }
}
