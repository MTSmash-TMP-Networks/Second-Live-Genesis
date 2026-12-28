// From the repository root with esbuild, Three and playwright-core.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const fixture=JSON.parse(execFileSync(process.env.PYTHON||'python3',['-c',`
import json
from frontier import ENGINE, harbor_solids
layout = json.loads((ENGINE / 'harbor_layout.json').read_text('utf8'))
print(json.dumps(dict(layout=layout,solids=list(harbor_solids(layout)))))
`],{encoding:'utf8'}));
for(const {id,bounds:[[x,,z],[w,,d]]} of fixture.solids){
 for(const axis of [-78,-16,48,112])assert.ok(x+w<=axis-6||x>=axis+6,id+' encroaches on avenue');
 for(const axis of [244,288,332,376])assert.ok(z+d<=axis-6||z>=axis+6,id+' encroaches on cross street');
}
const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
 import * as THREE from 'three';
 import {buildHarbor,harborSolids} from './web/engine/harbor.js';
 window.runHarbor=layout=>{
  const check=(ok,message)=>{if(!ok)throw Error(message);};
  const renderer=new THREE.WebGLRenderer({preserveDrawingBuffer:true});
  renderer.setSize(480,270);
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(60,480/270,.1,450);
  camera.position.set(17,114,165);camera.lookAt(17,15,310);
  const snow={value:0},city=buildHarbor(layout,snow);
  scene.add(city,new THREE.HemisphereLight(0xfffaff,0xccc6c0,1.3));
  city.userData.update(1,{x:0,z:0},{radius:125});
  check(!city.visible,'district should cull from the old town');
  city.userData.update(1,{x:0,z:0},{radius:125,fogFar:315});
  check(city.visible,'distant blocks must appear within the extended flight horizon');
  city.userData.update(1,{x:245,z:310},{radius:125});
  check(city.visible,'promenade must remain visible from just inside the offshore horizon');
  city.userData.update(1,{x:16,z:310},{radius:125});
  check(city.visible&&city.children.length===9,'all blocks mounted');
  const materialSet=new Set(),promenade=new Set();
  city.traverse(node=>{
   if(!node.isMesh)return;
   materialSet.add(node.material);
   const attrs=node.geometry.attributes;
   for(const a of Object.values(attrs))check(a.array.every(Number.isFinite),'invalid vertex data');
   if(node.isInstancedMesh)check(node.instanceMatrix.array.every(Number.isFinite),'invalid instance data');
   else{
    const p=attrs.position;
    check(attrs.uv1.count===p.count,'missing emissive UV channel');
    for(let i=0;i<p.count;i++){
     if(p.getX(i)<=112)continue;
     check(p.getX(i)>=116.649&&p.getX(i)<=122&&p.getY(i)<.04,'stay between road and dunes');
     promenade.add(p.getZ(i));
    }
   }
  });
  check([244,288,332,376].every(z=>promenade.has(z)),'promenade spans the waterfront');
  check(materialSet.size===3,'material sharing');
  const gl=renderer.getContext(),pixels=new Uint8Array(480*270*4);
  function brightness(day,cover){
   city.userData.update(day,camera.position,{radius:345});
   snow.value=cover;
   renderer.render(scene,camera);
   gl.readPixels(0,0,480,270,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
   check(!gl.isContextLost()&&gl.getError()===gl.NO_ERROR,'WebGL');
   let sum=0;
   for(let i=0;i<pixels.length;i+=4)sum+=pixels[i]+pixels[i+1]+pixels[i+2];
   return sum;
  }
  // Constant light isolates window emission from weather and sunlight.
  const day=brightness(1,0),lights=brightness(0,0),snowy=brightness(1,.95);
  check(day>0&&lights>day&&snowy>day,'window and snow response');
  const {calls,triangles}=renderer.info.render;
  check(calls>0&&calls<=27&&triangles<40000,'draw budget');
  city.userData.dispose();
  check(!city.parent&&!renderer.info.memory.geometries&&!renderer.info.memory.textures,'district disposal');
  renderer.dispose();
  return {calls,triangles,solids:harborSolids(layout)};
 };
`},write:false,bundle:true,platform:'browser',format:'iife'});

const browser=await chromium.launch({executablePath:process.env.SECOND_LIVE_BROWSER_PATH||undefined,
 args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.addScriptTag({content:bundle.outputFiles[0].text});
 const {calls,triangles,solids}=await page.evaluate(layout=>window.runHarbor(layout),fixture.layout);
 assert.deepEqual(errors,[]);
 assert.deepEqual(solids,fixture.solids);
 console.log('Harbor WebGL2 and collider parity',{calls,triangles,solids:solids.length});
}finally{await browser.close();}
