import * as THREE from 'three';
import {TREE_ATLAS_SIZE,TREE_ATLAS_RLE} from './tree_impostor_atlas.js';
import {snowSurface} from './street_finish.js';

// Quantize immutable foliage attributes only. Local coordinates are scaled
// into the signed normalized range; the instance compensates for that scale.
// Collision, deformable models and mutable damage buffers remain untouched.
export function quantizeFoliage(geometry){
 const p=geometry.attributes.position;
 let scale=1;
 for(const v of p.array)scale=Math.max(scale,Math.abs(v));
 geometry.userData.positionScale=scale;
 const pack=(name,ArrayType,max,divisor=1)=>{
  const a=geometry.attributes[name];if(!a)return;
  geometry.setAttribute(name,new THREE.BufferAttribute(ArrayType.from(a.array,v=>Math.round(Math.max(ArrayType===Uint16Array||ArrayType===Uint8Array?0:-1,Math.min(1,v/divisor))*max)),a.itemSize,true));
 };
 pack('position',Int16Array,32767,scale);pack('normal',Int16Array,32767);
 pack('uv',Uint16Array,65535);pack('color',Uint8Array,255);
 geometry.computeBoundingBox();geometry.computeBoundingSphere();return geometry;
}

let atlas;
export function treeAtlas(){
 if(atlas)return atlas;
 const n=TREE_ATLAS_SIZE,raw=atob(TREE_ATLAS_RLE),words=new Uint16Array(raw.length/2);
 for(let i=0;i<words.length;i++)words[i]=raw.charCodeAt(2*i)|(raw.charCodeAt(2*i+1)<<8);
 const rgba=new Uint8Array(n*n*6*4);let pixel=0;
 const put=v=>{
  const i=pixel++*4;
  if(v&32768){rgba[i]=Math.round(((v>>10)&31)*255/31);rgba[i+1]=Math.round(((v>>5)&31)*255/31);rgba[i+2]=Math.round((v&31)*255/31);rgba[i+3]=255;}
 };
 for(let i=0;i<words.length;){
  const op=words[i++],len=op&32767;
  if(op&32768){for(let j=0;j<len;j++)put(words[i++]);}
  else{const v=words[i++];for(let j=0;j<len;j++)put(v);}
 }
 if(pixel!==n*n*6)throw Error('Tree impostor atlas length');
 atlas=new THREE.DataTexture(rgba,n*2,n*3);atlas.colorSpace=THREE.SRGBColorSpace;
 atlas.magFilter=THREE.LinearFilter;atlas.minFilter=THREE.LinearMipmapLinearFilter;atlas.generateMipmaps=true;atlas.needsUpdate=true;
 return atlas;
}
export function treeImpostorMaterial(snow){
 const material=new THREE.MeshStandardMaterial({map:treeAtlas(),alphaTest:.42,side:THREE.DoubleSide,roughness:1});
 // Each tile has one draw with three tree variants. Two crossed, baked views
 // share the same texture; the instance attribute chooses the atlas row.
 material.onBeforeCompile=shader=>{
  shader.vertexShader='attribute float treeVariant;\n'+shader.vertexShader.replace('#include <uv_vertex>',`#include <uv_vertex>
   #ifdef USE_MAP
    vMapUv.y=(vMapUv.y+treeVariant)/3.;
   #endif`);
 };
 material.customProgramCacheKey=()=> 'tree-impostor-atlas-v1';
 snowSurface(material,snow,'leaf');return material;
}
export function createTreeImpostor(rows,material){
 const living=rows.filter(r=>r.hp>0);
 if(!living.length)return null;
 const geometry=new THREE.BufferGeometry(),p=[],uv=[],norm=[],idx=[];
 for(let card=0;card<2;card++){
  const i=p.length/3,angle=card*Math.PI/2,dx=Math.cos(angle)*.5,dz=Math.sin(angle)*.5;
  p.push(-dx,-.5,-dz,dx,-.5,dz,dx,.5,dz,-dx,.5,-dz);
  // Same half-texel inset on all atlas cells, including mip edges.
  const pad=.5/TREE_ATLAS_SIZE;
  uv.push((card+pad)/2,pad,(card+1-pad)/2,pad,(card+1-pad)/2,1-pad,(card+pad)/2,1-pad);
  for(let j=0;j<4;j++)norm.push(-Math.sin(angle),0,Math.cos(angle));
  idx.push(i,i+1,i+2,i,i+2,i+3);
 }
 geometry.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
 geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
 geometry.setAttribute('normal',new THREE.Float32BufferAttribute(norm,3));geometry.setIndex(idx);
 quantizeFoliage(geometry);
 geometry.setAttribute('treeVariant',new THREE.InstancedBufferAttribute(Uint8Array.from(living,r=>Math.max(0,Math.min(2,r.variant|0))),1));
 const mesh=new THREE.InstancedMesh(geometry,material,living.length),dummy=new THREE.Object3D(),color=new THREE.Color();
 for(let i=0;i<living.length;i++){
  const r=living[i],[b,s]=r.bounds,h=r.height;
  dummy.position.set(b[0]+s[0]/2,b[1]+h/2,b[2]+s[2]/2);
  dummy.scale.setScalar(h*1.1);dummy.updateMatrix();mesh.setMatrixAt(i,dummy.matrix);
  mesh.setColorAt(i,color.setScalar(.76+.24*r.hp/100));
 }
 mesh.name='Forest baked distant impostors';mesh.userData.treePartType='impostor';mesh.visible=false;
 mesh.castShadow=false;mesh.receiveShadow=false;mesh.raycast=()=>{};mesh.computeBoundingSphere();mesh.computeBoundingBox();
 return mesh;
}
export function disposeTreeImpostor(mesh){if(mesh){mesh.removeFromParent();mesh.geometry.dispose();mesh.dispose();}}
