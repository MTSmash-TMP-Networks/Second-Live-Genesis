// Bundle with esbuild (platform=node, format=esm), then run from the project
// root. Optional args: original workshop GLB, measured profile JSON output.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {createTaxiParking,TrafficView,fitServiceModel,premiumModelSpec} from '../web/engine/free_traffic.js';
import {mountNativeDoors,poseNativeDoors} from '../web/engine/model_fit.js';

function world(profile){
 const result=spawnSync(process.env.PYTHON||'python',['-B','-c',[
  'import json,sys,tempfile',
  'from free_world import FreeWorld',
  'with tempfile.TemporaryDirectory() as tmp:',
  ' w=FreeWorld(tmp,lambda:100.,native_buildings=json.load(sys.stdin))',
  ' print(json.dumps({"station":w.traffic.service.station,"taxi":{k:w.traffic.cars["car-11"][k] for k in ("position","yaw")}},allow_nan=False))'
 ].join('\n')],{input:JSON.stringify(profile),encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);
 return JSON.parse(result.stdout);
}
function verifyView(data){
 const parking=data.station.taxiParking;assert.ok(parking,'Missing shared parking');
 const root=createTaxiParking(parking),marks=root.getObjectByName('Taxi parking markings');
 assert.deepEqual(marks.position.toArray(),[data.taxi.position[0],parking.ground,data.taxi.position[2]]);
 assert.equal(marks.rotation.y,data.taxi.yaw);
 root.updateWorldMatrix(true,true);
 const paved=new THREE.Box3().setFromObject(root.getObjectByName('Taxi paved access')),[b,s]=parking.bounds;
 for(const axis of [0,2]){
  assert.ok(Math.abs(paved.min.getComponent(axis)-b[axis])<1e-6,'Paving outside authoritative reservation');
  assert.ok(Math.abs(paved.max.getComponent(axis)-b[axis]-s[axis])<1e-6,'Paving short of authoritative reservation');
 }
 assert.equal(root.getObjectByName('Taxi paved access').geometry.type,'BoxGeometry');
 const scene=new THREE.Scene(),view=new TrafficView(scene);
 view.syncParking(parking);const first=view.parking;
 view.syncParking(structuredClone(parking));assert.equal(view.parking,first,'Unchanged snapshots must reuse parking meshes');
 let materialDisposed=false,geometryDisposed=false;
 first.userData.parkingMaterial.addEventListener('dispose',()=>materialDisposed=true);
 first.userData.parkingGeometry.addEventListener('dispose',()=>geometryDisposed=true);
 view.clear();assert.equal(view.parking,null);assert.ok(materialDisposed&&geometryDisposed);
 root.userData.parkingMaterial.dispose();root.userData.parkingGeometry.dispose();
 assert.equal(createTaxiParking(null),null);
 return parking;
}

verifyView(world({}));
console.log('Taxi renderer: server position, orientation, full paved approach, snapshot reuse and disposal passed');

if(process.argv[2]){
 const raw=fs.readFileSync(process.argv[2]),jsonLength=raw.readUInt32LE(12);
 const source=JSON.parse(raw.toString('utf8',20,20+jsonLength)),binStart=20+jsonLength+8;
 const bin=raw.subarray(binStart,binStart+source.buffers[0].byteLength);
 // Keep all original geometry and transforms. As in building_model_smoke,
 // omit texture decoding only, so the real GLB can be measured without a GPU.
 source.materials=(source.materials||[]).map(m=>({name:m.name,alphaMode:m.alphaMode,doubleSided:m.doubleSided,
  pbrMetallicRoughness:{baseColorFactor:m.pbrMetallicRoughness?.baseColorFactor||[1,1,1,1]}}));
 const geometryExtensions=new Set(['EXT_meshopt_compression','KHR_mesh_quantization','EXT_mesh_gpu_instancing']);
 for(const key of ['extensionsUsed','extensionsRequired'])if(source[key])source[key]=source[key].filter(x=>geometryExtensions.has(x));
 delete source.textures;delete source.images;delete source.samplers;
 const json=Buffer.from(JSON.stringify(source)),j=Buffer.alloc(Math.ceil(json.length/4)*4,32),b=Buffer.alloc(Math.ceil(bin.length/4)*4);
 json.copy(j);bin.copy(b);
 const glb=Buffer.alloc(28+j.length+b.length);glb.write('glTF');glb.writeUInt32LE(2,4);glb.writeUInt32LE(glb.length,8);
 glb.writeUInt32LE(j.length,12);glb.writeUInt32LE(0x4e4f534a,16);j.copy(glb,20);
 glb.writeUInt32LE(b.length,20+j.length);glb.writeUInt32LE(0x004e4942,24+j.length);b.copy(glb,28+j.length);
 const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
 const load=async()=> (await loader.parseAsync(glb.buffer.slice(glb.byteOffset,glb.byteOffset+glb.byteLength),'')).scene;
 const base=JSON.parse(fs.readFileSync('web/engine/building_layout.json','utf8')).service.workshop;
 const probe=fitServiceModel(await load(),'workshop',base.size,[0,0,0],base.floor,1);
 const [w,h,d]=probe.userData.buildingFit.source,scale=Math.min(1,14.5/w,15/d,7.2/h);
 const spec={...base,nativeOnly:true,nativeHash:createHash('sha256').update(raw).digest('hex'),nativeScale:scale,size:[w*scale,h*scale+base.floor,d*scale]};
 spec.center=[2.7+spec.size[0]/2,0,1.55+spec.size[2]/2];spec.openingHeight=Math.min(3.35,spec.size[1]-.45);
 const original=fitServiceModel(await load(),'workshop',spec.size,spec.center,spec.floor,spec.nativeScale);
 const doors=mountNativeDoors(original,{axis:'x',side:-1,kind:'workshop'});if(doors.length)poseNativeDoors(doors,true);
 original.updateWorldMatrix(true,true);
 const meshes=[];original.traverseVisible(o=>{if(o.isMesh)meshes.push(o);});
 const ray=new THREE.Raycaster(),[width,,depth]=spec.size,[cx,,cz]=spec.center,front=cx-width/2,candidates=[];
 for(let z=cz-depth/2+1.4;z<=cz+depth/2-1.4;z+=.35){
  let clear=true;const park=front+Math.min(width-2.8,Math.max(3.8,width*.50));
  for(const dz of [-1.03,0,1.03])for(const y of [.35,1.,1.65]){
   ray.set(new THREE.Vector3(front-1.1,spec.floor+y,z+dz),new THREE.Vector3(1,0,0));ray.near=0;ray.far=park-front+3.3;
   if(ray.intersectObjects(meshes,false).some(hit=>hit.face))clear=false;
  }
  if(clear)candidates.push({z,park});
 }
 candidates.sort((a,b)=>Math.abs(a.z-cz)-Math.abs(b.z-cz));spec.driveable=!!candidates.length;
 if(candidates.length){spec.bayX=candidates[0].park;spec.bayZ=candidates[0].z;}
 const profile={service:{workshop:spec},vehicles:{'luxury-suv':{size:premiumModelSpec('luxury-suv').size,base:0.}}};
 const data=world(profile),parking=verifyView(data);original.position.add(new THREE.Vector3(...data.station.origin));original.updateWorldMatrix(true,true);
 const actual=new THREE.Box3().setFromObject(original),[lo,size]=parking.bounds;
 const pad=new THREE.Box3(new THREE.Vector3(...lo),new THREE.Vector3(...lo.map((v,i)=>v+size[i])));
 assert.ok(!actual.intersectsBox(pad),'Reserved apron intersects original workshop GLB');
 assert.ok(pad.min.z>actual.max.z+.75,'Taxi bay must be beside the actual outer wall');
 if(process.argv[3])fs.writeFileSync(process.argv[3],JSON.stringify(profile,null,2)+'\n');
 console.log('Original workshop taxi survey:',JSON.stringify({size:spec.size,center:spec.center,scale,driveable:spec.driveable,
  station:data.station.origin,originalMin:actual.min.toArray(),originalMax:actual.max.toArray(),taxi:parking.position,apron:parking.bounds}));
}
