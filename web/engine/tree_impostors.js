import * as THREE from 'three';
import {TREE_ATLAS_SIZE,TREE_ATLAS_RLE} from './tree_impostor_atlas.js';

// The offline atlas check still decodes the archived bake. Gameplay
// imports only the original geometry from free_nature.js.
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
