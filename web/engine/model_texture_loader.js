// One shared local Basis transcoder for all imported model banks. Preserve
// the authoritative identity of the validated PNG/geometry profile.
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {KTX2Loader} from 'three/addons/loaders/KTX2Loader.js';

let decoder=null,rendererRef=null,disabled=false;
const failures=new Map(),loaded=new Map();
export function configureModelTextureCompression(renderer){
 if(typeof window==='undefined'||rendererRef===renderer)return;
 decoder?.dispose();decoder=null;rendererRef=renderer;disabled=false;failures.clear();loaded.clear();
 if(typeof Worker==='undefined'||typeof WebAssembly==='undefined')return;
 try{
  const supported=['WEBGL_compressed_texture_astc','WEBGL_compressed_texture_etc','WEBGL_compressed_texture_s3tc','EXT_texture_compression_bptc'].some(key=>renderer.extensions.has(key));
  if(supported)decoder=new KTX2Loader().setTranscoderPath('/engine/basis/').setWorkerLimit(1).detectSupport(renderer);
 }catch(error){console.warn('GPU model texture compression unavailable:',error.message||error);}
}
export function compressedModelVariant(record,variants=[]){
 if(typeof record?.file!=='string'||!record.file.endsWith('-png.glb')||!Array.isArray(variants))return null;
 const file=record.file.replace(/-png\.glb$/,'-ktx2.glb');
 return variants.find(row=>row?.file===file&&row.fallback===record.file&&row.sha256===record.source_sha256&&/^[a-f0-9]{64}$/.test(row.sha256)&&Number.isSafeInteger(row.bytes)&&row.bytes>0&&row.bytes<=80*1024*1024)||null;
}
function deadline(job,ms){
 let timer;
 return Promise.race([job,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('KTX2 decoder timeout')),ms);})]).finally(()=>clearTimeout(timer));
}
async function verifiedBytes(base,record,fetcher,signal){
 if(typeof record.file!=='string'||!/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*\.glb$/.test(record.file)||!Number.isSafeInteger(record.bytes)||record.bytes<20)throw Error('Invalid model manifest record');
 const response=await fetcher(base+record.file+'?v='+encodeURIComponent(String(record.sha256||'').slice(0,12)),{signal});
 if(!response.ok)throw Error('GLB HTTP '+response.status);
 const raw=await response.arrayBuffer();
 if(raw.byteLength!==record.bytes||new DataView(raw).getUint32(0,true)!==0x46546c67)throw Error('Invalid model GLB length or header');
 return raw;
}
function disposeLateModel(gltf){
 const resources=new Set();
 gltf?.scene?.traverse(o=>{if(o.geometry)resources.add(o.geometry);for(const m of o.material?(Array.isArray(o.material)?o.material:[o.material]):[]){resources.add(m);for(const v of Object.values(m))if(v?.isTexture)resources.add(v);}});
 for(const item of resources)item.dispose?.();
}
export async function loadVerifiedModel(base,record,variants=[],{fetcher=globalThis.fetch,loader=null,compressedLoader=null,timeout=12000}={}){
 const variant=compressedModelVariant(record,variants),key=base+record.file;
 let gltf=null,textureMode='PNG';
 const active=compressedLoader||(!disabled&&decoder);
 if(variant&&active&&!failures.has(base+variant.file)){
  const controller=new AbortController();let expired=false;
  try{
   const job=(async()=>{
    const bytes=await verifiedBytes(base,variant,fetcher,controller.signal);
    const parsed=await (compressedLoader?compressedLoader.parseAsync(bytes,''):new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(active).parseAsync(bytes,''));
    if(expired){disposeLateModel(parsed);throw Error('Late compressed model');}
    return parsed;
   })();
   gltf=await deadline(job,timeout);textureMode='KTX2';
  }catch(error){
   expired=true;controller.abort();failures.set(base+variant.file,String(error?.message||error));
   // A hung worker cannot block the rest of the world-loading queue.
   if(!compressedLoader&&String(error?.message||error).includes('decoder timeout'))disabled=true;
   console.warn('Model KTX2 fallback:',variant.file,error.message||error);
  }
 }
 if(!gltf){
  const bytes=await verifiedBytes(base,record,fetcher);
  gltf=await (loader||new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)).parseAsync(bytes,'');
 }
 if(gltf.scene)gltf.scene.userData.textureMode=textureMode;
 loaded.set(key,textureMode);return gltf;
}
// Models that arrive during gameplay must not upload every new texture
// in the first visible frame. Initial world preparation uses its existing
// loading screen; late assets use the live renderer's serialized queue.
export async function prepareImportedWorldModel(model,owner,alive=()=>true){
 if(typeof window==='undefined'||!model||!alive())return;
 let scene=owner?.worldAssetOwner||owner;
 while(scene&&!scene.isScene)scene=scene.parent;
 const prepare=scene?.userData?.prepareImportedWorldModel;
 if(typeof prepare!=='function')return;
 try{await prepare(model,alive);}catch(error){
  if(alive())console.warn('Late model GPU preparation:',error?.message||error);
 }
}

export function modelTextureStats(){
 let compressed=0,png=0;
 for(const mode of loaded.values())if(mode==='KTX2')compressed++;else png++;
 return {compressed,png,failures:failures.size,enabled:!!decoder&&!disabled};
}
