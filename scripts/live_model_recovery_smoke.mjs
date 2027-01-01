import assert from 'node:assert/strict';
import * as THREE from 'three';
import {loadVerifiedModel,waitModelShaders} from '../web/engine/model_texture_loader.js';
import {VillageView} from '../web/engine/village.js';

const raw=new ArrayBuffer(24);new DataView(raw).setUint32(0,0x46546c67,true);
const record={file:'house-a-png.glb',bytes:24};
const base='/assets/polyhaven/world-models/';
const group=()=>({scene:new THREE.Group()});
const pause=ms=>new Promise(r=>setTimeout(r,ms));
{
 // A cache body that never finishes (Firefox after a cold update) must
 // abort its request and retry the original directly, not use a proxy.
 const requests=[];let cancelled=false;
 const result=await loadVerifiedModel(base,record,[],{
  timeout:40,loader:{parseAsync:async bytes=>{assert.equal(bytes.byteLength,24);return group();}},
  fetcher:async(url,options)=>{
   requests.push([url,options.cache]);
   if(requests.length>1)return new Response(raw);
   return new Response(new ReadableStream({start(controller){
    controller.enqueue(new Uint8Array(raw,0,8));
    options.signal.addEventListener('abort',()=>{cancelled=true;try{controller.error(Error('aborted'));}catch{}},{once:true});
   }}),{headers:{'Content-Length':'24'}});
  }
 });
 assert.ok(cancelled);assert.equal(result.scene.userData.textureMode,'PNG');
 assert.deepEqual(requests.map(([u,c])=>[u.includes('sl_retry=1'),c]),[[false,'default'],[true,'no-store']]);
}
{
 // An uninterrupted original transfer may exceed the old total timeout
 // (3x the idle timeout). It must finish on the preloaded canonical URL.
 const requests=[],progress=[];let sent=0,parses=0;
 const manifest={...record,file:'traffic-light-png.glb',sha256:'a'.repeat(64)};
 const result=await loadVerifiedModel(base,manifest,[],{
  timeout:100,loader:{parseAsync:async bytes=>{parses++;assert.deepEqual(new Uint8Array(bytes),new Uint8Array(raw));return group();}},
  fetcher:async(url,options)=>{
   requests.push([url,options.cache,options.headers?.['X-SecondLive-Boot-Asset']]);
   return new Response(new ReadableStream({async pull(c){
    await pause(55);c.enqueue(new Uint8Array(raw,sent,3));sent+=3;progress.push(sent);if(sent===24)c.close();
   }}),{headers:{'Content-Length':'24'}});
  }
 });
 assert.equal(result.scene.userData.textureMode,'PNG');assert.equal(parses,1);
 assert.equal(progress.length,8);assert.deepEqual(requests,[[base+manifest.file+'?v=aaaaaaaaaaaa','default','1']]);
}
{
 // Bad HTTP response and a stalled PNG parser are both bounded.
 let tries=0;
 await assert.rejects(loadVerifiedModel(base,record,[],{timeout:20,fetcher:async()=>{tries++;return new Response('missing',{status:404});}}),/HTTP 404/);
 assert.equal(tries,2);
 let late,disposed=0;
 await assert.rejects(loadVerifiedModel(base,record,[],{timeout:20,fetcher:async()=>new Response(raw),loader:{parseAsync:()=>new Promise(r=>late=r)}}),/Dekodieren/);
 const result=group(),mesh=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial());
 mesh.geometry.addEventListener('dispose',()=>disposed++);result.scene.add(mesh);late(result);
 await pause(0);assert.equal(disposed,1,'Late decoded geometry must be released');
}
{
 const material={},prog={isReady:()=>false};let alive=true;
 const renderer={getContext:()=>({isContextLost:()=>false}),compile:()=>new Set([material]),properties:{get:()=>({currentProgram:prog})}};
 await assert.rejects(waitModelShaders(renderer,null,null,null,()=>alive,{timeoutMs:25,pollMs:5}),/Shadern/);
 // Changing material state while another frame renders cannot leave a
 // dangling timer promise. Cancellation must also release the queue.
 const pending=waitModelShaders(renderer,null,null,null,()=>alive,{timeoutMs:1000,pollMs:5});
 renderer.properties.get=()=>({});alive=false;await pending;
 alive=true;prog.isReady=()=>true;renderer.properties.get=()=>({currentProgram:prog});
 await waitModelShaders(renderer,null,null,null,()=>alive,{timeoutMs:25,pollMs:5});
}
{
 // A failed base house used to remain in modelRequested forever. Ensure
 // both house variants complete and can be requested again after backoff.
 const f=Object.create(VillageView.prototype);
 Object.assign(f,{modelRequested:new Set(),assetBank:new Map(),modelRetries:new Map(),modelStatus:{},modelErrors:{},modelQueue:Promise.resolve(),originalOnly:true});
 const fetchBefore=globalThis.fetch,windowBefore=globalThis.window;
 try{
  const requested=[];
  globalThis.window={};globalThis.fetch=async url=>{
   requested.push(url);
   return Response.json({format:'world-models-v1',files:[]});
  };
  await f.loadModels(['house-a','house-a','house-b']);
  for(const key of ['house-a','house-b']){
   assert.equal(f.modelStatus[key],'error');
   assert.match(f.modelErrors[key],/Kein Stadtmodell/);
  }
  assert.equal(f.assetBank.size,0,'Missing originals must not install substitute buildings');
  assert.equal(f.modelRequested.size,0);
  assert.equal(f.modelRetries.get('house-a').n,1);
  f.modelRetries.get('house-a').at=0;
  const retry=f.loadModels(['house-a']);assert.equal(f.modelStatus['house-a'],'queued');await retry;
  assert.equal(f.modelRetries.get('house-a').n,2);assert.equal(f.modelRequested.size,0);
  assert.deepEqual(requested,[base+'manifest.json',base+'manifest.json'],'Retry must only consult the original model bank');
 }finally{globalThis.fetch=fetchBefore;if(windowBefore===undefined)delete globalThis.window;else globalThis.window=windowBefore;}
}
console.log('Live GLB cache/HTTP stall, late parse, shader timeout/cancellation, and standard house retry verified.');
