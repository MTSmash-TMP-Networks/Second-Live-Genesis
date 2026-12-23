import * as THREE from 'three';
import {ServiceModelDamage,hospitalStructureDamageZones} from '../web/engine/service_model_damage.js';

const require=(ok,message)=>{if(!ok)throw Error(message);};
const equal=(a,b)=>a.every((v,i)=>Math.abs(v-b[i])<=2);
async function run(){
 const renderer=new THREE.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});
 renderer.setSize(400,400);renderer.setPixelRatio(1);renderer.outputColorSpace=THREE.SRGBColorSpace;
 renderer.debug.onShaderError=(gl,program,vertex,fragment)=>{throw Error('Damage shader: '+gl.getProgramInfoLog(program)+' / '+gl.getShaderInfoLog(fragment));};
 document.body.append(renderer.domElement);
 const gl=renderer.getContext();require(renderer.capabilities.isWebGL2&&!gl.isContextLost(),'WebGL2 is required');
 const scene=new THREE.Scene();scene.background=new THREE.Color(0x102030);
 const camera=new THREE.OrthographicCamera(0,20,20,0,.1,10);camera.position.set(0,0,5);
 const map=new THREE.DataTexture(new Uint8Array([220,164,92,255]),1,1);map.colorSpace=THREE.SRGBColorSpace;map.needsUpdate=true;
 const material=new THREE.MeshBasicMaterial({map}),geometry=new THREE.PlaneGeometry(20,20),model=new THREE.Mesh(geometry,material);
 model.position.set(10,10,0);scene.add(model);
 const pixel=(x,y)=>{const bytes=new Uint8Array(4);gl.readPixels(Math.round(x*20),Math.round(y*20),1,1,gl.RGBA,gl.UNSIGNED_BYTE,bytes);return [...bytes];};
 const render=()=>{renderer.render(scene,camera);require(gl.getError()===gl.NO_ERROR,'Damage rendering generated a WebGL error');};
 render();const baseline=pixel(1,1),background=[16,32,48,255];require(equal(baseline,[220,164,92,255]),'Original texture reference is wrong');
 const parts=Array.from({length:100},(_,i)=>({id:'hospital:section-'+i,hp:i<72?0:i<80?50:100,solid:true,
  bounds:[[i%10*2+.65,Math.floor(i/10)*2+.65,-.05],[.7,.7,.1]]}));
 const mask=new ServiceModelDamage(model,'hospital');mask.update(parts);render();
 for(let i=0;i<100;i++){
  const actual=pixel(i%10*2+1,Math.floor(i/10)*2+1);
  if(i<72)require(equal(actual,background),'Destroyed hospital part '+i+' is still visible: '+actual);
  else if(i<80)require(!equal(actual,background)&&actual[0]<baseline[0]-5,'Partial damage should keep its original textured surface');
  else require(equal(actual,baseline),'An intact hospital part was changed');
 }
 require(equal(pixel(2,2),baseline),'Intact material between damaged parts must remain unchanged');
 mask.update(parts.map(p=>({...p,hp:100})));render();
 for(let i=0;i<100;i++)require(equal(pixel(i%10*2+1,Math.floor(i/10)*2+1),baseline),'Repair did not restore original textured hospital part '+i);
 mask.dispose();require(model.material===material&&material.map===map,'Repair/disposal lost the original material or texture');

 const structural=new ServiceModelDamage(model,'hospital-module',[],{zoneBuilder:hospitalStructureDamageZones});
 const section={id:'hospital-module:ward:structure-0',hp:0,solid:true,bounds:[[2,2,-.05],[8,2,.1]],pieces:[
  {bounds:[[2,2,-.05],[2,2,.1]]},{bounds:[[8,2,-.05],[2,2,.1]]}
 ]};
 structural.update([section]);render();
 require(equal(pixel(3,3),background)&&equal(pixel(9,3),background),'Measured original structural pieces were not removed');
 require(equal(pixel(6,3),baseline),'A gap in measured pieces removed a separate intact surface');
 structural.update([{...section,hp:100}]);render();
 require(equal(pixel(3,3),baseline)&&equal(pixel(9,3),baseline),'Original structural repair failed');
 structural.dispose();
 // A 1m hospital structural tile now uses the HOTEL'S jittered Voronoi
 // boundary, not a rectangular box cut. The center must disappear while
 // the corners of the measured tile retain original material.
 const voronoi=new ServiceModelDamage(model,'hospital-module',[],{zoneBuilder:hospitalStructureDamageZones});
 const cell={id:'hospital-module:ward:structure-0:cell-1-1-0',damageCell:true,hp:0,solid:true,
  bounds:[[5,5,-.05],[2,2,.1]],pieces:[{bounds:[[5,5,-.05],[2,2,.1]]}]};
 voronoi.update([cell]);render();
 require(equal(pixel(6,6),background),'Hospital Voronoi center is not a genuine opening');
 const corners=[[5.05,5.05],[6.95,5.05],[5.05,6.95],[6.95,6.95]].map(([x,y])=>pixel(x,y));
 require(corners.some(c=>equal(c,baseline)),'Hospital damage still has square corners rather than a Voronoi outline: '+JSON.stringify(corners));
 require(voronoi.fractureRims?.geometry.attributes.position.count>0,
  'Hospital cut must expose real inner wall thickness like the hotel');
 voronoi.update([{...cell,hp:100}]);render();
 require(equal(pixel(6,6),baseline),'Hospital Voronoi repair must restore original face');
 voronoi.dispose();
 // The native exterior uses the same measured-piece mask, including its
 // exact storey seam. Its old broad AABB must not erase this middle pane.
 const exterior=new ServiceModelDamage(model,'hospital');
 exterior.update([{...section,id:'hospital:shell-0:storey-1',nativeShell:true}]);render();
 require(equal(pixel(3,3),background)&&equal(pixel(9,3),background),'Measured original exterior pieces were not removed');
 require(equal(pixel(6,3),baseline),'Native exterior mask removed an intact pane between pieces');
 require(equal(pixel(3,1.9),baseline)&&equal(pixel(3,4.1),baseline),'Native exterior mask crossed its storey seam');
 exterior.update([{...section,id:'hospital:shell-0:storey-1',nativeShell:true,hp:100}]);render();
 require(equal(pixel(3,3),baseline)&&equal(pixel(9,3),baseline),'Native exterior repair lost its original texture');
 // Native shot paths, decals and the fragment shader must agree inside
 // and outside the exact same measured wall piece.
 const bounds=[[5,5,-.05],[2,2,.1]],face={id:'hospital:shell-1:cell-0-0-0',nativeShell:true,damageCell:true,solid:true,
  bounds,pieces:[{bounds,axes:[0,1,2],poly:[[5,5],[7,5],[5,7]]}]};
 for(const hp of [75,50,25,0,100]){
  exterior.update([{...face,hp}]);render();
  require(equal(pixel(5.5,5.5),hp?baseline:background),'Partial damage painted a wall patch or the opening failed, HP '+hp);
  require(equal(pixel(6.5,6.5),baseline),'Neighboring surface changed outside the shot polygon');
  require(exterior.intact([5.5,5.5,0])===(hp>0)&&exterior.intact([6.5,6.5,0]),'Decal target disagrees with WebGL');
 }
 exterior.dispose();
 // Physical materials use a different fragment program than unlit GLBs.
 const pbr=new THREE.MeshStandardMaterial({color:0xc8bdad,roughness:.7});model.material=pbr;scene.add(new THREE.AmbientLight(0xffffff,3));
 const physical=new ServiceModelDamage(model,'hospital');physical.update([parts[0]]);render();
 require(equal(pixel(1,1),background),'PBR hospital clipping failed');
 require(!equal(pixel(3,3),background),'PBR intact hospital surface vanished');
 physical.dispose();
 const result={ok:true,renderer:'WebGL2',revision:THREE.REVISION,destroyedParts:72,partialParts:8,intactParts:20,restoredParts:100,originalTexture:baseline,programs:renderer.info.programs.length};
 geometry.dispose();material.dispose();pbr.dispose();map.dispose();renderer.dispose();
 return result;
}
run().then(result=>globalThis.__serviceDamageResult=result).catch(error=>globalThis.__serviceDamageResult={ok:false,error:String(error.stack||error)});
