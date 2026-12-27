import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
 import * as THREE from 'three';
 import {createAircraft} from './web/engine/frontier_sites.js';
 import {AircraftShadow} from './web/engine/aircraft_shadow.js';
 import {AircraftReceivers} from './web/engine/aircraft_receivers.js';
 import {frontierSurfaceMaterial} from './web/engine/frontier_water.js';
 import {lakeShader} from './web/engine/lake_surface_shader.js';
 window.runShadowTest=()=>{
  const check=(v,m)=>{if(!v)throw Error(m);};
  const renderer=new THREE.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});
  renderer.setSize(512,512);renderer.shadowMap.enabled=true;
  const scene=new THREE.Scene();scene.background=new THREE.Color(0xffffff);
  const d=new THREE.Vector3(.6,.8,0),sun=new THREE.DirectionalLight(0xffffff,2.4);
  sun.position.copy(d).multiplyScalar(40);scene.add(sun,new THREE.AmbientLight(0xffffff,.2));
  const receivers=new AircraftReceivers(),u=receivers.uniforms;
  const mat=new THREE.MeshStandardMaterial({color:0xbcbcbc,roughness:1});
  const group=new THREE.Group();scene.add(group);receivers.watch(group);
  const horizontal=(width,y,x=0)=>new THREE.PlaneGeometry(width,width).rotateX(-Math.PI/2).translate(x,y,0);
  const ground=new THREE.Mesh(horizontal(120,0),mat);
  ground.receiveShadow=true;group.add(ground);
  const camera=new THREE.OrthographicCamera(-32,32,32,-32,.1,120);
  camera.position.set(0,60,0);camera.up.set(0,0,-1);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);
  const doc={half:60,step:2,heights:new Array(61*61).fill(0)};
  const view={radius:100},player={x:0,z:0};
  const model=createAircraft('helicopter'),shadow=new AircraftShadow(model,doc,receivers,0);
  const plane=createAircraft('plane'),other=new AircraftShadow(plane,doc,receivers,1);
  model.position.set(0,8,0);plane.position.set(21,8,0);
  const render=()=>{renderer.render(scene,camera);check(renderer.getContext().getError()===0,'WebGL error');};
  const draw=()=>{for(const s of [shadow,other])if(s.prepare(d,1,player,view))s.render(renderer);render();};
  const sample=(x,y,z=0)=>{
   const p=new THREE.Vector3(x,y,z).project(camera),a=new Uint8Array(4),gl=renderer.getContext();
   gl.readPixels(Math.floor((p.x*.5+.5)*512),Math.floor((p.y*.5+.5)*512),1,1,gl.RGBA,gl.UNSIGNED_BYTE,a);
   return a[0]+a[1]+a[2];
  };
  const maskPixels=(slot=0)=>{
   const a=new Uint8Array(384*384*4);
   renderer.readRenderTargetPixels(receivers.target,slot*384,0,384,384,a);return a;
  };
  const baseline=(x,y)=>{receivers.disableAll();render();return sample(x,y);};
  const shadowAt=(x,y)=>{draw();return sample(x,y);};
  const darker=(x,y,message)=>{const a=baseline(x,y),calls=renderer.info.render.calls,b=shadowAt(x,y);check(b<a*.92,message+': '+a+' → '+b);check(renderer.info.render.calls===calls,'unexpected extra receiver draw');return [a,b];};
  const oldX=-(8+1.43)*.75;
  const land=darker(oldX,0,'ground fuselage shadow missing');
  const noGhost=baseline(1.5,0);check(Math.abs(shadowAt(1.5,0)-noGhost)<7,'ghost directly below craft');
  const otherX=21-(8+1.32)*.75;
  const secondTile=darker(otherX,0,'independent plane atlas slot missing');
  const first=maskPixels(),planeFirst=maskPixels(1),white=first.filter((v,i)=>i%4===0&&v>200).length;
  check(white>100&&white<first.length/8,'airframe silhouette invalid');
  const passes=shadow.passes,planePasses=other.passes;
  draw();check(shadow.passes===passes&&other.passes===planePasses,'stationary atlas redrawn');
  // Sloped original-style roof, then same light ray on a surface ABOVE the flight.
  const roofX=-(8+1.43-3)*.75;
  const roof=new THREE.Mesh(new THREE.PlaneGeometry(10,10).rotateX(-Math.PI/2).rotateZ(.23).translate(roofX,3,0),mat);
  roof.receiveShadow=true;group.add(roof);
  const roofResult=darker(roofX,3,'sloped roof not shadowed');
  roof.visible=false;
  // Police/fire station roofs are instances. Verify actual world-space
  // instance transforms, as well as native material shader composition.
  const instanceGeo=horizontal(9,0);
  const instance=new THREE.InstancedMesh(instanceGeo,mat,1);
  instance.setMatrixAt(0,new THREE.Matrix4().makeTranslation(roofX,3,0));
  instance.instanceMatrix.needsUpdate=true;instance.receiveShadow=true;group.add(instance);
  const instanceResult=darker(roofX,3,'instanced roof not shadowed');instance.visible=false;
  const highX=(20-8-1.43)*.75;
  const high=new THREE.Mesh(horizontal(10,20,highX),mat);high.receiveShadow=true;group.add(high);
  const highBase=baseline(highX,20);check(Math.abs(shadowAt(highX,20)-highBase)<7,'roof above aircraft erroneously shadowed');high.visible=false;
  // Actual water shaders, not a mock overlay. Keep the same sun ray and
  // sample each receiver on its own surface, including offshore coordinates.
  const tide=new THREE.DataTexture(new Uint8Array([128,128,128,128]),1,1);tide.needsUpdate=true;
  const waterMat=frontierSurfaceMaterial({tide:{value:tide},impact:{value:new THREE.Vector2(100,100)},clock:{value:0},daylight:{value:1},storm:{value:0},solar:{value:d},sky:{value:new THREE.Color(0xb0cfe0)}},u);
  const waterGeo=horizontal(20,1),channel=new Float32Array(waterGeo.attributes.position.count*4);
  for(let i=0;i<channel.length;i+=4)channel.set([2,10,3,0],i);
  waterGeo.setAttribute('channel',new THREE.BufferAttribute(channel,4));
  const water=new THREE.Mesh(waterGeo,waterMat);scene.add(water);ground.visible=false;
  const waterX=-(8+1.43-1)*.75,waterResult=darker(waterX,1,'river/sea sunlight not attenuated');
  water.visible=false;
  const lakeDescription=lakeShader();Object.assign(lakeDescription.uniforms,u);
  const lakeMat=new THREE.ShaderMaterial(lakeDescription);lakeMat.uniforms.daylight.value=1;lakeMat.uniforms.lightDir.value.copy(d);
  lakeMat.transparent=true;lakeMat.depthWrite=false;
  const lakeGeo=horizontal(20,2);lakeGeo.setAttribute('lakeDepth',new THREE.Float32BufferAttribute(new Array(lakeGeo.attributes.position.count).fill(2),1));
  const lake=new THREE.Mesh(lakeGeo,lakeMat);scene.add(lake);
  const lakeX=-(8+1.43-2)*.75,lakeResult=darker(lakeX,2,'lake sunlight not attenuated');
  lake.visible=false;ground.visible=true;
  // Movement keeps cached atlas; old projection disappears. Only the
  // animated tile updates, the second tile must retain every pixel.
  model.position.set(-20,8,0);draw();
  check(shadow.passes===passes,'translation unnecessarily redrew atlas');
  const oldBase=baseline(oldX,0);check(Math.abs(shadowAt(oldX,0)-oldBase)<7,'stale shadow remains');
  darker(oldX-20,0,'translated projection missing');
  model.userData.animate(1,1);model.userData.animate(1.1,1);draw();
  const second=maskPixels();let changed=0,otherChanged=0;
  for(let i=0;i<second.length;i+=4){if(Math.abs(second[i]-first[i])>50)changed++;}
  const planeAfter=maskPixels(1);for(let i=0;i<planeAfter.length;i+=4)if(planeAfter[i]!==planeFirst[i])otherChanged++;
  check(shadow.passes===passes+1&&changed>30,'rotor did not update');
  check(other.passes===planePasses&&otherChanged===0,'unchanged aircraft tile overwritten');
  model.rotation.set(.18,.7,-.25,'YXZ');draw();check(shadow.passes===passes+2,'bank/pitch shadow not refreshed');
  renderer.autoClear=false;
  shadow.prepare(new THREE.Vector3(-.6,.8,0),1,player,view);shadow.render(renderer);
  check(renderer.shadowMap.enabled&&renderer.autoClear===false&&renderer.getRenderTarget()===null,'offscreen state not restored');
  renderer.autoClear=true;
  receivers.disableAll();render();check(u.slAircraftParams0.value.x===0&&u.slAircraftParams1.value.x===0,'night shadow still active');
  shadow.dispose();other.dispose();receivers.dispose();
  for(const g of [ground.geometry,roof.geometry,high.geometry,instanceGeo,waterGeo,lakeGeo])g.dispose();
  for(const m of [mat,waterMat,lakeMat])m.dispose();tide.dispose();
  for(const m of [model,plane])m.traverse(o=>{if(o.isMesh){o.geometry.dispose();o.material.dispose();}});
  renderer.dispose();
  return {land,roof:roofResult,instancedRoof:instanceResult,water:waterResult,lake:lakeResult,secondTile,white,changed,otherChanged,passes:shadow.passes};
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
 console.log('WebGL aircraft depth atlas verified:',result);
}finally{await browser.close();}
