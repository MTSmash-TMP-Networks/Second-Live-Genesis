import {Source,Texture} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';

// Original avatar GLBs repeat identical skin/outfit images, including across
// identities. Share their decoded pixels, never their texture settings. A
// byte comparison after the hash also makes hash collisions harmless.
function imageKey(bytes,mime,options){
 let hash=2166136261;
 // Original avatars contain megabytes of compressed images. Indexed byte
 // loops keep the identical hash without iterator/callback work per byte.
 for(let i=0;i<bytes.length;i++)hash=Math.imul(hash^bytes[i],16777619);
 return mime+':'+JSON.stringify(Object.keys(options).sort().map(k=>[k,options[k]]))+':'+bytes.length+':'+(hash>>>0);
}
function sameBytes(a,b){
 if(a.length!==b.length)return false;
 for(let i=0;i<a.length;i++)if(a[i]!==b[i])return false;
 return true;
}
const decodeImage=(bytes,mime,options)=>createImageBitmap(new Blob([bytes],{type:mime}),options);
export class AvatarImagePool{
 constructor(decode=decodeImage){this.decode=decode;this.entries=new Map();}
 owner(){
  const held=new Set(),pool=this;let released=false;
  return {
   async acquire(buffer,mime,options){
    if(released)throw Error('Avatar image owner was released');
    const bytes=new Uint8Array(buffer),key=imageKey(bytes,mime,options);
    let bucket=pool.entries.get(key),entry=bucket?.find(e=>sameBytes(e.bytes,bytes));
    if(!entry){
     entry={key,bytes:bytes.slice(),users:0,source:null,closed:false};
     if(!bucket){bucket=[];pool.entries.set(key,bucket);}bucket.push(entry);
     entry.promise=Promise.resolve().then(()=>pool.decode(entry.bytes,mime,options)).then(bitmap=>{
      entry.source=new Source(bitmap);
      if(!entry.users)pool.close(entry);
      return entry.source;
     }).catch(error=>{pool.remove(entry);throw error;});
    }
    if(!held.has(entry)){held.add(entry);entry.users++;}
    const source=await entry.promise;
    if(released)throw Error('Avatar image owner was released');
    return source;
   },
   release(){
    if(released)return;released=true;
    for(const entry of held)if(--entry.users===0){pool.remove(entry);pool.close(entry);}
    held.clear();
   }
  };
 }
 remove(entry){
  const bucket=this.entries.get(entry.key),i=bucket?.indexOf(entry)??-1;
  if(i>=0){bucket.splice(i,1);if(!bucket.length)this.entries.delete(entry.key);}
 }
 close(entry){
  if(!entry.source||entry.closed)return;
  entry.closed=true;entry.source.data.close?.();
 }
}
const avatarImages=new AvatarImagePool(),sceneOwners=new WeakMap();
// The original Rocketbox WebPs are 1024 or 2048 px wide. Setting only
// resizeWidth keeps the aspect ratio, including the non-square clothing map.
// The pool key includes the decode settings, so a full-size player texture
// cannot be replaced by a resident NPC's lower-resolution source.
let compactAvatars=false;
export function configureAvatarQuality(quality){compactAvatars=quality==='1k';}

// Keep GLTFLoader's material, sampler, color-space and UV-transform handling.
// Only its embedded ImageBitmap source loader is replaced for this parse.
// Other image formats/loaders keep their existing supported fallback path.
export async function parseAvatar(bytes,pool=avatarImages,{compact=compactAvatars}={}){
 const owner=pool.owner(),loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
 loader.register(parser=>{
  const original=parser.loadImageSource.bind(parser);
  parser.loadImageSource=(index,imageLoader)=>{
   const definition=parser.json.images[index];
   if(!imageLoader.isImageBitmapLoader||definition.bufferView===undefined||
      !/^image\/(?:png|jpeg|webp)$/.test(definition.mimeType||''))return original(index,imageLoader);
   if(parser.sourceCache[index])return parser.sourceCache[index].then(texture=>texture.clone());
   const options={...imageLoader.options,colorSpaceConversion:'none'};
   if(compact&&definition.mimeType==='image/webp')options.resizeWidth=1024;
   const pending=parser.getDependency('bufferView',definition.bufferView)
    .then(buffer=>owner.acquire(buffer,definition.mimeType,options)).then(source=>{
     const texture=new Texture();texture.source=source;texture.needsUpdate=true;
     if(definition.extras&&typeof definition.extras==='object')Object.assign(texture.userData,definition.extras);
     texture.userData.mimeType=definition.mimeType;
     return texture;
    });
   parser.sourceCache[index]=pending;return pending;
  };
  return {name:'SECOND_LIVE_shared_avatar_images'};
 });
 try{
  const gltf=await loader.parseAsync(bytes,'');
  sceneOwners.set(gltf.scene,owner);return gltf;
 }catch(error){owner.release();throw error;}
}
export function releaseAvatarImages(scene){
 const owner=sceneOwners.get(scene);
 if(owner){sceneOwners.delete(scene);owner.release();}
}
