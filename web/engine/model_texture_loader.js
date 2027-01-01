// One shared local Basis transcoder for all imported model banks. Preserve
// the authoritative identity of the validated PNG/geometry profile.
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {KTX2Loader} from 'three/addons/loaders/KTX2Loader.js';
import {startupFetch,assetTransferMonitor} from './startup_assets.js';

let decoder=null,rendererRef=null,disabled=false,decodeQueue=Promise.resolve();
const failures=new Map(),loaded=new Map(),pendingModels=new Set();
let transferProgress=0;
export function modelTransferProgress(){return transferProgress+assetTransferMonitor.serial;}
export function configureModelTextureCompression(renderer){
 if(typeof window==='undefined'||rendererRef===renderer)return;
 decoder?.dispose();decoder=null;rendererRef=renderer;disabled=false;decodeQueue=Promise.resolve();failures.clear();loaded.clear();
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
function deadline(job,ms,message,worker=false){
 let timer;
 const timeout=new Promise((_,reject)=>{
  const fail=()=>reject(Error(message));
  if(!worker){timer=setTimeout(fail,ms);return;}
  // A blocking WebGL compile can prevent delivery of an already finished
  // worker message. Count responsive time and bound even repeated stalls.
  const start=performance.now(),interval=Math.min(1000,Math.max(1,ms/4));
  let last=start,remaining=ms;
  const tick=()=>{
   const now=performance.now();
   remaining-=Math.min(now-last,interval*1.5);last=now;
   if(remaining<=0||now-start>=ms*3){fail();return;}
   timer=setTimeout(tick,Math.min(interval,remaining));
  };
  timer=setTimeout(tick,interval);
 });
 return Promise.race([job,timeout]).finally(()=>clearTimeout(timer));
}
// A stalled cache body or partial HTTP transfer must release the model slot.
// Keep the content-addressed first request and bypass the optional worker
// on retry. Only a genuinely idle transfer is interrupted.
async function verifiedBytes(base,record,fetcher,timeout,verifyHash=false,progress=null){
 if(typeof record.file!=='string'||!/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*\.glb$/.test(record.file)||!Number.isSafeInteger(record.bytes)||record.bytes<20)throw Error('Invalid model manifest record');
 const url=base+record.file+'?v='+encodeURIComponent(String(record.sha256||'').slice(0,12));
 if(progress)Object.assign(progress,{file:record.file,stage:'Download',loaded:0,total:record.bytes,attempt:1});
 const inactivityMs=timeout===12000?30000:timeout;
 // Manifest-sized originals are bounded by byte count and inactivity, not
 // by a minimum throughput. Even a very slow advancing transfer is valid.
 // The parser still has its independent deadline below.
 const totalMs=null;
 return startupFetch(url,async response=>{
  const raw=await response.arrayBuffer();
  if(raw.byteLength!==record.bytes||new DataView(raw).getUint32(0,true)!==0x46546c67)throw Error('Invalid model GLB length or header');
  if(verifyHash&&globalThis.crypto?.subtle){
   const hash=await crypto.subtle.digest('SHA-256',raw);
   const hex=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('');
   if(hex!==record.sha256)throw Error('GLB-Prüfsumme stimmt nicht überein');
  }
  return raw;
 },{label:record.file,bootAsset:base.startsWith('/assets/polyhaven/'),canonicalBoot:true,fetcher,firstCache:'default',inactivityMs,totalMs,maxBytes:record.bytes,onProgress:({loaded})=>{if(progress){if(loaded>progress.loaded)transferProgress++;progress.loaded=loaded;}},onRetry:()=>{if(progress){progress.loaded=0;progress.attempt++;}}});
}
function disposeLateModel(gltf){
 const resources=new Set();
 gltf?.scene?.traverse(o=>{if(o.geometry)resources.add(o.geometry);for(const m of o.material?(Array.isArray(o.material)?o.material:[o.material]):[]){resources.add(m);for(const v of Object.values(m))if(v?.isTexture)resources.add(v);}});
 for(const item of resources)item.dispose?.();
}
// In Three.js a single visible transmissive pane renders the entire opaque
// scene into a second framebuffer. Use tinted, reflective alpha glass for
// the thin panes and light lenses in the original street models. Do this
// before cloning or batching, for both texture formats. Room assets retain
// their authored refraction.
function prepareStreetGlass(scene){
 scene?.traverse?.(node=>{
  if(!node.isMesh)return;
  for(const m of Array.isArray(node.material)?node.material:[node.material]){
   if(!m?.isMeshPhysicalMaterial||!(m.transmission>0))continue;
   const tint=Math.max(m.color.r,m.color.g,m.color.b);
   m.opacity*=1-m.transmission*(.62+.23*tint);
   m.transmission=0;
   m.transparent=true;
   m.depthWrite=false;
   m.forceSinglePass=true;
   m.needsUpdate=true;
  }
 });
}
// The network deadline ends at the last byte; the decoder has its own
// responsive-time deadline. Release a late result without attaching it.
async function parseOriginal(bytes,loader,timeout){
 let expired=false;
 const job=Promise.resolve().then(()=> (loader||new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)).parseAsync(bytes,'')).then(parsed=>{
  if(expired){disposeLateModel(parsed);throw Error('Verspätetes GLB-Modell');}
  return parsed;
 });
 try{return await deadline(job,timeout===12000?45000:timeout,'Zeitlimit beim GLB-Dekodieren erreicht',true);}
 catch(error){expired=true;throw error;}
}
export async function loadVerifiedModel(base,record,variants=[],{fetcher=globalThis.fetch,loader=null,compressedLoader=null,timeout=12000,reliable=false}={}){
 const variant=compressedModelVariant(record,variants),key=base+record.file;
 const progress={file:record.file,stage:'Vorbereitung',loaded:0,total:record.bytes,attempt:1};pendingModels.add(progress);
 try{
 let gltf=null,textureMode='PNG';
 const active=compressedLoader||(!disabled&&decoder);
 if(variant&&active&&!failures.has(base+variant.file)){
  let expired=false;
  try{
   // Fetch in parallel. There is only one Basis worker, so time each
   // decode from the moment it starts, not from the start of the entire
   // hospital download. A network timeout must not disable the decoder.
   const bytes=await verifiedBytes(base,variant,fetcher,timeout,false,progress);
   progress.stage='KTX2-Warteschlange';
   const decode=async()=>{
    progress.stage='KTX2-Dekodierung';
    if(!compressedLoader&&(active!==decoder||disabled))throw Error('KTX2 worker unavailable');
    const parser=compressedLoader||new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(active);
    const job=parser.parseAsync(bytes,'').then(parsed=>{
     if(expired){disposeLateModel(parsed);throw Error('Late compressed model');}
     return parsed;
    });
    try{return await deadline(job,timeout,'KTX2 decoder timeout',true);}
    catch(error){
     expired=true;
     if(!compressedLoader&&active===decoder&&error.message==='KTX2 decoder timeout')disabled=true;
     throw error;
    }
   };
   const pending=decodeQueue.then(decode);
   decodeQueue=pending.then(()=>{},()=>{});
   gltf=await pending;textureMode='KTX2';
  }catch(error){
   expired=true;failures.set(base+variant.file,String(error?.message||error));
   console.warn('Model KTX2 fallback:',variant.file,error.message||error);
  }
 }
 if(!gltf){
  const bytes=await verifiedBytes(base,record,fetcher,timeout,reliable,progress);
  progress.stage='GLB-Dekodierung';
  gltf=await parseOriginal(bytes,loader,timeout);
 }
 if(/^\/assets\/polyhaven\/(?:premium-vehicles|vehicles|service-models|world-models)\/$/.test(base))prepareStreetGlass(gltf.scene);
 if(gltf.scene)gltf.scene.userData.textureMode=textureMode;
 loaded.set(key,textureMode);return gltf;
 }finally{pendingModels.delete(progress);}
}
// Three 0.170 compileAsync polls material.currentProgram from a timer.
// A concurrently rendered/disposed material can lose that property and
// throw inside the timer without ever settling its promise. Capture the
// actual programs synchronously and make our own polling cancellable.
export async function waitModelShaders(renderer,model,camera,scene,alive,{timeoutMs=12000,pollMs=20}={}){
 if(!alive()||renderer.getContext().isContextLost())return;
 const materials=renderer.compile(model,camera,scene),programs=new Set();
 for(const material of materials){
  const program=renderer.properties.get(material).currentProgram;
  if(program)programs.add(program);
 }
 const started=performance.now();
 while(programs.size&&alive()&&!renderer.getContext().isContextLost()){
  for(const program of programs)if(program.isReady())programs.delete(program);
  if(!programs.size)return;
  if(performance.now()-started>=timeoutMs)throw Error('Zeitlimit bei Modell-Shadern erreicht');
  await new Promise(resolve=>setTimeout(resolve,pollMs));
 }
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
 return {compressed,png,failures:failures.size,enabled:!!decoder&&!disabled,pendingCount:pendingModels.size,pending:[...pendingModels].slice(0,5).map(p=>({...p}))};
}
