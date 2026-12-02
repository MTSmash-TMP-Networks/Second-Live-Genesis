// Real browser test of the same RoomModels loader used in the hotel and
// Free World. All GLBs, PNGs and expected colors are generated locally.
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {RoomModels} from '../web/engine/room_customization.js';

function require(ok,message){if(!ok)throw Error(message);}
const rgb=(r,g,b)=>[r,g,b,255];
const pad=n=>(4-n%4)%4;
async function pngBytes(rgba){
 const canvas=document.createElement('canvas');canvas.width=canvas.height=2;
 const ctx=canvas.getContext('2d',{alpha:true,colorSpace:'srgb'});
 const image=ctx.createImageData(2,2);
 for(let i=0;i<4;i++)image.data.set(rgba,i*4);
 ctx.putImageData(image,0,0);
 const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
 require(blob,'PNG fixture creation failed');
 return new Uint8Array(await blob.arrayBuffer());
}
async function fixture({factor=[1,1,1,1],texture=null,vertex=null,unlit=true,mask=false}={}){
 const doc={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
  meshes:[{primitives:[{attributes:{},material:0}]}],materials:[],buffers:[],bufferViews:[],accessors:[]};
 const parts=[];let offset=0;
 function view(data,target){
  const bytes=new Uint8Array(data.buffer,data.byteOffset,data.byteLength);
  const id=doc.bufferViews.length;
  doc.bufferViews.push({buffer:0,byteOffset:offset,byteLength:bytes.length,...(target?{target}:{})});
  parts.push(bytes,new Uint8Array(pad(bytes.length)));offset+=bytes.length+pad(bytes.length);return id;
 }
 function attribute(name,data,type,componentType,extra={}){
  const id=doc.accessors.length;
  doc.accessors.push({bufferView:view(data,34962),componentType,count:6,type,...extra});
  doc.meshes[0].primitives[0].attributes[name]=id;
 }
 attribute('POSITION',new Float32Array([-1,0,0,1,0,0,1,2,0,-1,0,0,1,2,0,-1,2,0]),
  'VEC3',5126,{min:[-1,0,0],max:[1,2,0]});
 attribute('NORMAL',new Float32Array(Array.from({length:6},()=>[0,0,1]).flat()),'VEC3',5126);
 if(vertex)attribute('COLOR_0',new Uint8Array(Array.from({length:6},()=>vertex).flat()),'VEC4',5121,{normalized:true});
 const material={pbrMetallicRoughness:{baseColorFactor:factor,metallicFactor:.15,roughnessFactor:.65}};
 if(texture){
  attribute('TEXCOORD_0',new Float32Array([0,0,1,0,1,1,0,0,1,1,0,1]),'VEC2',5126);
  doc.images=[{bufferView:view(await pngBytes(texture)),mimeType:'image/png'}];
  doc.samplers=[{magFilter:9729,minFilter:9729,wrapS:33071,wrapT:33071}];
  doc.textures=[{source:0,sampler:0}];
  material.pbrMetallicRoughness.baseColorTexture={index:0};
 }
 if(unlit){
  doc.extensionsUsed=['KHR_materials_unlit'];material.extensions={KHR_materials_unlit:{}};
 }else{
  doc.extensionsUsed=['KHR_materials_clearcoat'];material.extensions={KHR_materials_clearcoat:{clearcoatFactor:.32,clearcoatRoughnessFactor:.4}};
 }
 if(mask){material.alphaMode='MASK';material.alphaCutoff=.5;}
 doc.materials.push(material);doc.buffers=[{byteLength:offset}];
 const json=new TextEncoder().encode(JSON.stringify(doc)),jsonLength=json.length+pad(json.length);
 const bytes=new Uint8Array(28+jsonLength+offset),d=new DataView(bytes.buffer);
 d.setUint32(0,0x46546c67,true);d.setUint32(4,2,true);d.setUint32(8,bytes.length,true);
 d.setUint32(12,jsonLength,true);d.setUint32(16,0x4e4f534a,true);
 bytes.fill(32,20,20+jsonLength);bytes.set(json,20);
 d.setUint32(20+jsonLength,offset,true);d.setUint32(24+jsonLength,0x004e4942,true);
 let at=28+jsonLength;for(const part of parts){bytes.set(part,at);at+=part.length;}
 return bytes.buffer;
}
const fromSRGB=x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
const toSRGB=x=>x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055;
function expectedColor({texture=null,factor=[1,1,1,1],vertex=null}){
 return [0,1,2].map(i=>Math.round(255*toSRGB((texture?fromSRGB(texture[i]/255):1)*factor[i]*(vertex?vertex[i]/255:1))));
}
function assertPixel(actual,expected,label,tolerance=2){
 require(expected.every((n,i)=>Math.abs(n-actual[i])<=tolerance),
  label+': rendered ['+actual+'] expected ['+expected+']');
}
async function waitReady(models,id){
 const deadline=performance.now()+15000;
 while(performance.now()<deadline){
  const entry=models.status(id);
  if(entry?.status==='ready')return entry;
  if(entry?.status==='error')throw Error('GLB import failed: '+entry.error);
  await new Promise(resolve=>setTimeout(resolve,10));
 }
 throw Error('GLB import timed out');
}
function firstMesh(root){
 let mesh=null;root.traverse(o=>{if(!mesh&&o.isMesh)mesh=o;});
 require(mesh,'Missing imported mesh');return mesh;
}

async function run(){
 const renderer=new THREE.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});
 renderer.setSize(64,64);renderer.setPixelRatio(1);
 renderer.outputColorSpace=THREE.SRGBColorSpace;
 // Use the actual game's filmic settings. Native unlit assets must still
 // match their specified colors; native PBR must match the loader reference.
 renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.02;
 document.body.append(renderer.domElement);
 const gl=renderer.getContext();
 require(renderer.capabilities.isWebGL2&&!gl.isContextLost(),'WebGL2 unavailable');
 const camera=new THREE.OrthographicCamera(-.6,.6,.6,-.6,.01,10);
 camera.position.set(0,.5,2);camera.lookAt(0,.5,0);
 const scene=new THREE.Scene();scene.background=new THREE.Color(0);
 scene.add(new THREE.AmbientLight(0xffe6ce,.8));
 const light=new THREE.DirectionalLight(0xffffff,2);light.position.set(1,2,3);scene.add(light);
 function sample(){
  renderer.render(scene,camera);
  const pixel=new Uint8Array(4);gl.readPixels(32,32,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
  require(gl.getError()===gl.NO_ERROR,'WebGL pixel read failed');
  return Array.from(pixel.slice(0,3));
 }
 const results=[];
 const cases=[
  {name:'embedded PNG skin color',texture:rgb(218,164,135)},
  {name:'linear material factor',factor:[.52,.31,.17,1]},
  {name:'normalized linear vertex colors',vertex:rgb(128,190,224)},
  {name:'authored combined texture/factor/vertex',texture:rgb(218,164,135),factor:[.82,.69,.60,1],vertex:rgb(192,225,240)},
  {name:'authored alpha mask',texture:rgb(218,164,135),factor:[1,1,1,.3],mask:true},
  {name:'native lit PBR reference',texture:rgb(218,164,135),factor:[.82,.69,.60,1],vertex:rgb(192,225,240),unlit:false}
 ];
 try{
  for(const test of cases){
   const bytes=await fixture(test),models=new RoomModels(scene);
   const row={id:'color-fixture',name:'color-fixture.glb',bytes:bytes.byteLength,placed:true,
    solid:false,x:0,y:0,z:0,extent:1,rotation:0,hp:100};
   models.sync([row],async()=>bytes.slice(0));const entry=await waitReady(models,row.id);
   const mesh=firstMesh(entry.root),material=mesh.material;
   require(material.vertexColors===!!test.vertex,test.name+' vertex-color flag changed');
   if(test.texture)require(material.map?.colorSpace===THREE.SRGBColorSpace,test.name+' invalid decoded color texture');
   const original=sample();let expected;
   if(test.unlit!==false){
    require(material.isMeshBasicMaterial&&!material.toneMapped,test.name+' native unlit material not retained');
    expected=test.mask?[0,0,0]:expectedColor(test);
   }else{
    require(material.isMeshPhysicalMaterial&&Math.abs(material.clearcoat-.32)<1e-6,'Native PBR properties changed');
    const native=(await new GLTFLoader().parseAsync(bytes.slice(0),'')).scene;
    native.scale.setScalar(.5);models.root.visible=false;scene.add(native);
    expected=sample();native.removeFromParent();models.root.visible=true;
    require(expected.some(n=>n>20),'Native lit reference did not render');
    const nativeMesh=firstMesh(native),nativeMap=nativeMesh.material.map;
    nativeMesh.geometry.dispose();nativeMesh.material.dispose();nativeMap?.dispose();nativeMap?.image?.close?.();
   }
   assertPixel(original,expected,test.name);
   const pose={p:[0,.5,0],q:[0,0,0,1]};
   models.drawBody(row.id,pose,40);
   require(mesh.material===material,'Damage replaced the authored material');
   assertPixel(sample(),original,test.name+' after damage');
   models.sync([{...row,hp:15}],async()=>{throw Error('Model unexpectedly reloaded');});
   assertPixel(sample(),original,test.name+' after server sync');
   models.drawBody(row.id,pose,0);assertPixel(sample(),[0,0,0],test.name+' destroyed');
   models.drawBody(row.id,pose,100);assertPixel(sample(),original,test.name+' restored');
   results.push({name:test.name,actual:original,expected});
   models.clear();models.root.removeFromParent();
  }
  return results;
 }finally{renderer.dispose();}
}
run().then(results=>{globalThis.__glbColorResult={ok:true,results};}).catch(error=>{
 globalThis.__glbColorResult={ok:false,error:String(error?.stack||error)};
});
