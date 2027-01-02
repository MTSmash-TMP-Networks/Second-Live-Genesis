// From the repository root with esbuild, Three and playwright-core.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {resolve} from 'node:path';

const fixture=JSON.parse(execFileSync(process.env.PYTHON||'python3',['-c',`
import json
from frontier import ENGINE, harbor_solids
layout = json.loads((ENGINE / 'harbor_layout.json').read_text('utf8'))
from harbor_fracture import breach, fragments
solids = list(harbor_solids(layout))
stages = []
for i,b in enumerate(layout['buildings']):
    if b['style']=='tower':
        continue
    x,z,w,h,d=[b[k] for k in ('x','z','w','h','d')]
    key='harbor:'+str(i)
    cuts=[]
    for point in ([x,6,z-d/2],[x,6,z-d/2+2.65]):
        cuts=breach([[x-w/2,0,z-d/2],[w,h,d]],point,130,cuts)
        target=[s for s in solids if s['id'].split(':')[:2]==key.split(':')]
        stages.append(dict(key=key,cuts=cuts,point=point,parts=[r for s in target for r in fragments(s,cuts)]))
print(json.dumps(dict(layout=layout,solids=solids,stages=stages)))
`],{encoding:'utf8'}));
for(const {id,bounds:[[x,,z],[w,,d]]} of fixture.solids){
 for(const axis of [-78,-16,48,112])assert.ok(x+w<=axis-6||x>=axis+6,id+' encroaches on avenue');
 for(const axis of [244,288,332,376])assert.ok(z+d<=axis-6||z>=axis+6,id+' encroaches on cross street');
}
const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
 import * as THREE from 'three';
 import {buildHarbor,harborSolids} from './web/engine/harbor.js';
 window.runHarbor=async(layout,localProps,stages)=>{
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
  check(calls>0&&calls<=27&&triangles<40000,'draw budget '+calls+' '+triangles);
  const tower=layout.buildings.findIndex(b=>b.style==='tower');
  const hotel=layout.buildings.findIndex(b=>b.role==='hotel');
  const pizza=layout.buildings.findIndex(b=>b.role==='pizzeria');
  for(const role of ['bookshop','market']){
   const i=layout.buildings.findIndex(b=>b.role===role),b=layout.buildings[i],front=b.z-b.d/2;
   const rows=harborSolids(layout).filter(p=>p.id.startsWith('harbor:'+i+':'));
   const contains=(x,y,z)=>rows.some(p=>[x,y,z].every((v,k)=>v>=p.bounds[0][k]&&v<=p.bounds[0][k]+p.bounds[1][k]));
   check(!contains(b.x,1.3,front+.10)&&contains(b.x+3,1.3,front+.10),'physical shop doorway '+role);
   check(!contains(b.x,1.3,b.z-1)&&contains(b.x,.8,b.z+.5),'accessible checkout '+role);
  }
  const tree=layout.trees.findIndex(t=>t.detailed);
  const ruined={['harbor:'+tower]:0,['harbor:'+hotel]:0,['harbor:'+pizza]:0,
   ['harbor-tree:'+tree]:0,'harbor-street:1':0};
  check(!harborSolids(layout).some(p=>p.id==='harbor-street:0'),'no duplicate hotel shelter');
  const remaining=harborSolids(layout,ruined);
  check(remaining.length>40&&!remaining.some(p=>p.id==='harbor-deck:'+tower||
   p.id.startsWith('harbor:'+pizza+':')||p.id.startsWith('harbor-street:1')||p.id in ruined),'destroy grouped colliders');
  city.userData.setDamage({['harbor:'+hotel]:25});
  check(brightness(1,0)<day,'blackened hotel');
  city.userData.setDamage(ruined);
  check(city.getObjectByName('Burned foundation harbor:'+hotel)&&city.getObjectByName('Hafentrümmer')&&brightness(1,0)!==day,'collapsed buildings and debris');
  city.userData.setDamage({});
  check(!city.getObjectByName('Hafentrümmer')&&brightness(1,0)===day,'exact facade restoration');
  city.userData.dispose();
  check(!city.parent&&!renderer.info.memory.geometries&&!renderer.info.memory.textures,'district disposal');
  const models=['pizzeria','tree',...(localProps?['props']:[])];
  const close=buildHarbor({...layout,models},snow);
  scene.add(close);
  const view=(x,z)=>close.userData.update(.3,{x,z},{radius:125});
  view(0,0);
  check(!close.userData.details.ready,'no downloads from village');
  camera.position.set(23,1.7,248);camera.lookAt(23,1.8,260);
  const ray=new THREE.Raycaster(new THREE.Vector3(21,6,244),new THREE.Vector3(0,0,1));
  function depth(){
   renderer.render(scene,camera);
   const visible=[];
   close.traverseVisible(mesh=>{if(mesh.isMesh)visible.push(mesh);});
   return ray.intersectObjects(visible,false)[0]?.distance;
  }
  view(23,248);
  check((depth()??Infinity)>10,'substitute storefront during GLB load');
  close.userData.setDamage(ruined);
  await close.userData.details.ready;
  view(23,248);
  const groups=models.map(k=>close.getObjectByName('Hafen · '+k));
  const trunk=groups[1].children[0].instanceMatrix;
  const unchanged=()=>groups.every(g=>close.getObjectByName(g.name)===g&&g.visible&&g.parent.visible);
  check(!groups[0].visible&&trunk.array[13]===-1000&&trunk.array[29]>-1,'damage during asset load');
  if(localProps)check(groups[2].getObjectByName(layout.furniture[1].kind).instanceMatrix.array[13]===-1000,'damaged prop');
  const damagedVersion=trunk.version;
  view(23,130);view(23,248);
  check(!groups[0].visible&&trunk.array[13]===-1000&&trunk.version===damagedVersion,'damage changed with distance');
  close.userData.setDamage({});
  view(23,248);
  check(groups.every(g=>g?.visible)&&trunk.array[13]>-1,'all installed models restored');
  const interior=groups[0].getObjectByName('inside');
  check(interior.visible&&groups[1].children.every(t=>t.isInstancedMesh&&t.count===5),'interior and shared trees');
  renderer.render(scene,camera);
  check(gl.getError()===gl.NO_ERROR&&renderer.info.render.calls<55,'detail budget');
  const batches=groups.slice(1).flatMap(g=>g.children.map(m=>[m,m.instanceMatrix.version,m.instanceColor.version]));
  view(23,210);check(!interior.visible,'hide the dining room beyond the block');
  view(0,0);check(!close.visible,'culled harbor still visible');
  for(const z of [190,130,220,130,248]){
   view(23,z);
   check(unchanged()&&batches.every(([m,a,b])=>groups.includes(m.parent)&&m.instanceMatrix.version===a&&
    m.instanceColor.version===b),'distance swapped a harbor model or uploaded its instances');
  }
  check(interior.visible,'return to harbor');
  // Client-side movement between server packets must use the exact same
  // disjoint boxes and stable piece IDs as the Python simulation.
  for(const {key,cuts,point,parts} of stages){
   const rows=harborSolids(layout,{},{[key]:{cuts,point}}).filter(p=>p.id===key||p.id.startsWith(key+':'));
   check(rows.length===parts.length&&rows.every((r,i)=>r.id===parts[i].id&&
    r.bounds.flat().every((v,k)=>Math.abs(v-parts[i].bounds.flat()[k])<1e-6)),key+' collision mismatch');
  }
  const key='harbor:'+pizza,section=stages.filter(s=>s.key===key)[0];
  const shell=groups[0].getObjectByName('shell'),source=shell.geometry.index.array.slice();
  // The storefront is recessed from the collision envelope. Test the
  // exposed back surface against the actual cut, including aggregate relief.
  const back=section.cuts[0][2]+section.cuts[0][5]-ray.ray.origin.z;
  const open=()=>Math.abs(depth()-back)<.40;
  const original=depth(),memory=renderer.info.memory.geometries;
  check(original>8&&original<10,'expected intact wall');
  const hp={[key]:59};
  close.userData.setDamage(hp,{[key]:section});
  check(open(),'GLB shot blocked by original wall');
  const core=close.getObjectByName('Freigelegte Wand '+key),edge=shell.getObjectByName('Abplatzungen');
  close.userData.setDamage(hp,{[key]:structuredClone(section)});
  check(core&&core===close.getObjectByName(core.name),'rebuilt unchanged mesh');
  for(let n=1;n<=8;n++)close.userData.setDamage({[key]:59-n},{[key]:structuredClone(section)});
  check(edge&&core===close.getObjectByName(core.name)&&edge===shell.getObjectByName(edge.name),'re-cut on small arms fire');
  view(23,130);
  check(unchanged()&&edge===shell.getObjectByName(edge.name)&&open(),'distance changed the breached original');
  view(23,248);
  check(groups[0].visible&&edge===shell.getObjectByName(edge.name)&&open(),'GLB reloaded uncut');
  close.userData.setDamage({});
  check(depth()===original&&shell.geometry.index.array.every((v,i)=>v===source[i]),'restored facade');
  check(renderer.info.memory.geometries===memory&&gl.getError()===gl.NO_ERROR,'leaked breach geometry');
  close.userData.dispose();
  check(!renderer.info.memory.geometries&&!renderer.info.memory.textures,'detail disposal');
  renderer.dispose();
  return {calls,triangles,solids:harborSolids(layout)};
 };
`},write:false,bundle:true,platform:'browser',format:'iife'});

const browser=await chromium.launch({executablePath:process.env.SECOND_LIVE_BROWSER_PATH||undefined,
 args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 const page=await browser.newPage(),errors=[];
 const props=process.env.HARBOR_PROPS;
 const requests=[];
 await page.route('http://localhost/**',route=>{
  const file=new URL(route.request().url()).pathname.split('/').pop();
  if(!file)return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
  assert.ok(['pizzeria.glb','tree.glb','props.glb'].includes(file));
  requests.push(file);
  return route.fulfill({path:file==='props.glb'?resolve(props):resolve('optional-harbor',file)});
 });
 await page.goto('http://localhost/');
 page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.addScriptTag({content:bundle.outputFiles[0].text});
 const {calls,triangles,solids}=await page.evaluate(args=>window.runHarbor(...args),[fixture.layout,!!props,fixture.stages]);
 assert.deepEqual(requests,['pizzeria.glb','tree.glb',...(props?['props.glb']:[])]);
 assert.deepEqual(errors,[]);
 assert.deepEqual(solids,fixture.solids);
 console.log('Harbor WebGL2 and collider parity',{calls,triangles,solids:solids.length});
}finally{await browser.close();}
