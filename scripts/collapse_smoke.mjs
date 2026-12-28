// Run from the repository root with esbuild, Three and playwright-core.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {resolve} from 'node:path';

const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
 import * as THREE from 'three';
 import {buildHarbor} from './web/engine/harbor.js';
 import layout from './web/engine/harbor_layout.json';
 window.checkCollapse=async()=>{
  const city=buildHarbor({...layout,models:['tree','pizzeria']});
  const renderer=new THREE.WebGLRenderer();
  renderer.setSize(360,240);
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(54,1.5,.1,480);
  scene.add(city,new THREE.HemisphereLight(0xfffaff,0xccc6c0,1.3));
  let clock=performance.now(),count=0;
  performance.now=()=>clock;
  city.userData.setDamage({});
  for(const [i,site] of layout.buildings.entries()){
   if(site.style==='tower')continue;
   const {x,z,d,w,h}=site,key='harbor:'+i,name='Collapse '+key;
   const check=(ok,message)=>{if(!ok)throw Error(key+' '+message);};
   camera.position.set(x-5,3.8,z-d/2-14);camera.lookAt(x,4.7,z-d/2);
   const update=()=>city.userData.update(1,camera.position,{radius:110});
   update();await city.userData.details.ready;update();
   const point=[x+1,1.5,z-d/2],cut=[x,0,z-d/2-.2,w*.16,3.8,4.1],strip=[x-.2,0,z-d/2-.2,w*.4,h+.3,4.1];
   const draw=()=>renderer.render(scene,camera);
   const focused=['hotel','pizzeria'].includes(site.role);
   if(focused)draw();
   const memory={...renderer.info.memory};
   city.userData.setDamage({[key]:76},{[key]:{point,cuts:[cut]}});
   check(!city.getObjectByName(name),'ordinary breach must not generate a collapse');
   for(const partial of [true,false]){
    if(partial){
     const next=[x-w*.1,0,z-d/2-.2,w*.16,3.8,4.1];
     city.userData.setDamage({[key]:36},{[key]:{point,cuts:[cut,next,strip]}});
    }
    else city.userData.setDamage({[key]:0});
    const effect=city.getObjectByName(name);
    check(effect&&effect.children.length<=3,'missing effect or draw budget exceeded');
    const skin=effect.getObjectByName('Fractured facade'),blocks=effect.getObjectByName('Broken slabs');
    const pos=skin.geometry.attributes.position;
    if(site.role==='pizzeria')check(skin.material.map===city.getObjectByName('shell').material.map,'GLB texture lost');
    if(partial)for(let j=0;j<pos.count;j++){
     const p=[pos.getX(j),pos.getY(j),pos.getZ(j)];
     check(p.every((v,k)=>strip[k]-.0001<=v&&v<=strip[k]+strip[k+3]+.0001),'fragment outside breach');
    }
    const before=pos.array.slice();
    clock+=950;update();
    check(blocks.instanceMatrix.array.every(Number.isFinite)&&pos.array.every(Number.isFinite),'invalid vertex data');
    check(before.some((v,j)=>Math.abs(v-pos.array[j])>.01),'static wall');
    if(focused)draw();
    clock+=20000;update();
    check(!effect.parent,'effect still running');
    count++;
   }
   city.userData.setDamage({});update();
   if(focused){
    draw();
    for(const k of ['geometries','textures'])check(memory[k]===renderer.info.memory[k],k+' leaked');
   }
  }
  city.userData.dispose();renderer.dispose();
  return count;
 };
`},write:false,bundle:true,platform:'browser',format:'iife'});

const browser=await chromium.launch({executablePath:process.env.SECOND_LIVE_BROWSER_PATH||undefined,
 args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
 const page=await browser.newPage(),errors=[];
 await page.route('http://localhost/**',route=>{
  const file=new URL(route.request().url()).pathname.split('/').pop();
  if(!file)return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
  assert.ok(['pizzeria.glb','tree.glb'].includes(file));
  return route.fulfill({path:resolve('optional-harbor',file)});
 });
 await page.goto('http://localhost/');
 page.on('pageerror',err=>errors.push(err.message));
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.addScriptTag({content:bundle.outputFiles[0].text});
 const cases=await page.evaluate(()=>window.checkCollapse());
 assert.deepEqual(errors,[]);
 console.log('Harbor collapse and recovery',{cases});
}finally{await browser.close();}
