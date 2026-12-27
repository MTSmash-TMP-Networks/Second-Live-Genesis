// Real WebGL regression with the original procedural airframes (no assets).
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
 import * as THREE from 'three';
 import {createAircraft} from './web/engine/frontier_sites.js';
 import {AircraftShadow} from './web/engine/aircraft_shadow.js';
 window.runShadowTest=()=>{
  const check=(v,m)=>{if(!v)throw Error(m);};
  const renderer=new THREE.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});
  renderer.setSize(512,512);renderer.shadowMap.enabled=true;
  const scene=new THREE.Scene();scene.background=new THREE.Color(0xffffff);
  const ground=new THREE.Mesh(new THREE.PlaneGeometry(120,120).rotateX(-Math.PI/2),new THREE.MeshBasicMaterial({color:0xffffff}));
  scene.add(ground);
  const camera=new THREE.OrthographicCamera(-32,32,32,-32,.1,120);
  camera.position.set(0,60,0);camera.up.set(0,0,-1);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);
  const doc={half:60,step:2,heights:new Array(61*61).fill(0)};
  const d=new THREE.Vector3(.6,.8,0),view={radius:100,fogNear:100,fogFar:150},player={x:0,z:0};
  const model=createAircraft('helicopter'),shadow=new AircraftShadow(model,doc);
  scene.add(shadow.mesh);
  const gl=renderer.getContext();
  const draw=()=>{
   if(shadow.prepare(d,1,player,view,1))shadow.render(renderer);
   renderer.render(scene,camera);
   check(gl.getError()===gl.NO_ERROR,'WebGL error');
  };
  const sample=(x,z)=>{
   const p=new THREE.Vector3(x,0,z).project(camera),a=new Uint8Array(4);
   gl.readPixels(Math.floor((p.x*.5+.5)*512),Math.floor((p.y*.5+.5)*512),1,1,gl.RGBA,gl.UNSIGNED_BYTE,a);
   return a[0];
  };
  const pixels=()=>{
   const a=new Uint8Array(shadow.target.width*shadow.target.height*4);
   renderer.readRenderTargetPixels(shadow.target,0,0,shadow.target.width,shadow.target.height,a);
   return a;
  };
  model.position.set(0,8,0);
  draw();
  const oldX=-(8+1.43)*.75;
  check(sample(oldX,0)<220,'fuselage shadow missing at sun-projected location');
  check(sample(1.5,0)>245,'ghost shadow directly under airborne craft');
  const first=pixels(),white=first.filter((v,i)=>i%4===0&&v>200).length;
  check(white>100&&white<first.length/8,'silhouette must not be blank or a solid disc');
  const passes=shadow.passes;
  draw();check(shadow.passes===passes,'stationary shadow redrawn');
  model.position.set(25,8,0);draw();
  check(shadow.passes===passes,'translation triggered unnecessary texture render');
  check(sample(oldX,0)>245,'old position still casts a shadow');
  check(sample(oldX+25,0)<220,'live shadow failed to follow position');
  model.userData.animate(1,1);model.userData.animate(1.1,1);draw();
  const second=pixels();let changed=0;
  for(let i=0;i<second.length;i+=4)if(Math.abs(second[i]-first[i])>50)changed++;
  check(shadow.passes===passes+1&&changed>30,'rotor shadow does not follow actual rotor');
  model.rotation.set(.18,.7,-.25,'YXZ');draw();
  check(shadow.passes===passes+2,'bank/pitch shadow not refreshed');
  renderer.autoClear=false;
  shadow.prepare(new THREE.Vector3(-.6,.8,0),1,player,view,1);
  shadow.render(renderer);
  check(renderer.shadowMap.enabled&&renderer.autoClear===false&&renderer.getRenderTarget()===null,'offscreen pass did not restore renderer state');
  renderer.autoClear=true;
  shadow.prepare(new THREE.Vector3(0,-1,0),0,player,view,1);
  renderer.render(scene,camera);
  check(sample(oldX+25,0)>245,'night still shows a sun shadow');
  shadow.dispose();ground.geometry.dispose();ground.material.dispose();
  check(!shadow.mesh.parent,'receiver not disposed');
  model.traverse(o=>{if(o.isMesh){o.geometry.dispose();o.material.dispose();}});
  renderer.dispose();
  return {white,changed,passes:shadow.passes};
 };
`},write:false,bundle:true,platform:'browser',format:'iife'});
const browser=await chromium.launch({executablePath:process.env.SECOND_LIVE_BROWSER_PATH||undefined,
 args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-sandbox']});
try{
 const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(String(e)));
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.addScriptTag({content:bundle.outputFiles[0].text});
 const result=await page.evaluate(()=>window.runShadowTest());
 assert.deepEqual(errors,[]);
 console.log('WebGL aircraft shadow verified:',result);
}finally{await browser.close();}
