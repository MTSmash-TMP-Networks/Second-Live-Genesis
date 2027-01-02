import {createOriginalInterior,createHospitalModule,disposeHospitalModule,rememberInteriorManifest} from '../web/engine/village_interior.js';
import {check} from './world_visibility_math.mjs';

// A single embedded triangle runs through the real GLB loader without private models.
function triangle(){
 const vertices=new Float32Array([0,0,0,1,0,0,0,1,0]);
 const json=JSON.stringify({asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
  meshes:[{primitives:[{attributes:{POSITION:0}}]}],buffers:[{byteLength:36}],
  bufferViews:[{buffer:0,byteLength:36}],accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[1,1,0]}]});
 const text=new TextEncoder().encode(json.padEnd(Math.ceil(json.length/4)*4));
 const glb=new ArrayBuffer(28+text.length+vertices.byteLength);
 new Uint32Array(glb,0,5).set([0x46546c67,2,glb.byteLength,text.length,0x4e4f534a]);
 new Uint8Array(glb,20,text.length).set(text);
 new Uint32Array(glb,20+text.length,2).set([vertices.byteLength,0x004e4942]);
 new Float32Array(glb,28+text.length).set(vertices);
 return glb;
}

export async function furnitureRecovery(){
 const glb=triangle(),digest=await crypto.subtle.digest('SHA-256',glb);
 const hash=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
 const manifest=(...assets)=>({format:'world-models-v1',files:assets.map(asset=>({file:asset+'-png.glb',bytes:glb.byteLength,sha256:hash}))});
 const prop=(asset,id=hash)=>createOriginalInterior({asset,hash:id,bounds:[[0,0,0],[1,1,1]]});
 const ward=asset=>createHospitalModule({asset,hash,id:asset,position:[0,0,0]},[0,0,0]);
 const ready=roots=>Promise.all(roots.map(r=>r.userData.interiorReady||r.userData.hospitalReady));
 const mounted=r=>!r.userData.modelError&&!r.retryInterior&&r.children.length===1&&r.getObjectByProperty('isMesh',true);
 const original=window.fetch,base='/assets/polyhaven/world-models/',reads=[],models=[];
 let bank=manifest('prop-shelf','hospital-ward');
 try{
  window.fetch=async(url,options)=>{
   if(url===base+'manifest.json'){
    reads.push(options?.cache);
    return reads.length===1||!bank?new Response(null,{status:502}):Response.json(bank);
   }
   if(!String(url).startsWith(base))return original(url,options);
   models.push(url);return new Response(glb);
  };
  const first=[prop('prop-shelf'),prop('prop-shelf'),ward('hospital-ward'),ward('hospital-ward')];
  await ready(first);
  check(first.every(mounted)&&reads.length===2,'Concurrent originals must share the manifest retry after HTTP 502');
  check(models.length===2&&new Set(models).size===2,'Fetch each original once, clone every instance');

  bank=null;
  const failed=[prop('prop-checkout'),ward('hospital-theatre')];
  await ready(failed);
  check(reads.length===5&&reads.every(cache=>cache==='no-store'),'A persistent 502 must stop after three fresh attempts');
  check(failed.every(r=>/502/.test(r.userData.modelError)&&r.retryInterior&&!r.children.length),'Failed preview must stay empty and retryable');
  bank=manifest('prop-checkout','hospital-theatre');
  for(const root of failed)root.retryInterior();
  await ready(failed);
  check(failed.every(mounted)&&reads.length===6&&models.length===4,'Retry on the same roots after the gateway recovers');

  bank=manifest('prop-wheelchair','hospital-reception');
  rememberInteriorManifest(bank);
  const chair=prop('prop-wheelchair'),removed=ward('hospital-reception');
  disposeHospitalModule(removed);
  await ready([chair,removed]);
  check(mounted(chair)&&reads.length===6&&!removed.children.length,'Reuse preloaded records and respect hospital disposal');
  const before=models.length,wrong=prop('prop-wheelchair','0'.repeat(64));
  await ready([wrong]);
  check(wrong.userData.modelError&&!wrong.children.length&&models.length===before,'Reject mismatched profiles before fetching GLBs');
  return {manifestRequests:reads.length,models:models.length};
 }finally{window.fetch=original;}
}
