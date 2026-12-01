import fs from 'node:fs';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {orientCityModel} from './village.js';
import {visibleModelBounds,measureBuildingEnvelope,fitOriginalBuilding,nativeDoorLeaves,mountNativeDoors,poseNativeDoors,nativeEntranceProfile} from './model_fit.js';
const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const vec=v=>v.toArray().map(x=>+x.toFixed(3));
function bbox(o){const b=visibleModelBounds(o);return [vec(b.min),vec(b.max)];}
for(const [key,slug,v] of [['house-a','timber-frame-house','v1'],['shop-b','noodle-shop','v1'],['shop-a','supermarket-shell','v2']]){
 const file='/tmp/'+key+'.glb',raw=fs.readFileSync(file),n=raw.readUInt32LE(12),doc=JSON.parse(raw.toString('utf8',20,20+n));
 console.log('RAW NODES',key,JSON.stringify(doc.nodes.map((n,i)=>({i,name:n.name,children:n.children,mesh:n.mesh,translation:n.translation,rotation:n.rotation,scale:n.scale}))));
 const binary=raw.subarray(20+n);
 doc.materials=(doc.materials||[]).map(m=>({name:m.name,doubleSided:true}));
 delete doc.images;delete doc.textures;delete doc.samplers;
 const geometryExtensions=new Set(['EXT_meshopt_compression','KHR_mesh_quantization','EXT_mesh_gpu_instancing']);
 for(const k of ['extensionsUsed','extensionsRequired'])if(doc[k])doc[k]=doc[k].filter(x=>geometryExtensions.has(x));
 const str=Buffer.from(JSON.stringify(doc)),pad=(4-str.length%4)%4,json=Buffer.concat([str,Buffer.alloc(pad,32)]);
 const header=Buffer.alloc(20);header.write('glTF');header.writeUInt32LE(2,4);header.writeUInt32LE(20+json.length+binary.length,8);header.writeUInt32LE(json.length,12);header.write('JSON',16);
 const all=Buffer.concat([header,json,binary]);
 const gltf=await loader.parseAsync(all.buffer.slice(all.byteOffset,all.byteOffset+all.byteLength),'');
 for(const orientation of ['native','auto']){
  const model=orientation==='auto'?orientCityModel(gltf.scene.clone(true)):gltf.scene.clone(true);
  const m=measureBuildingEnvelope(model),d=m.box.getSize(new THREE.Vector3()),sample=fitOriginalBuilding(model,Math.min(1,26.5/d.x),[0,0,0],.12,m);
  const doors=[];
  sample.traverse(o=>{if(/door/i.test(o.name))doors.push({name:o.name,box:bbox(o),pivot:vec(o.getWorldPosition(new THREE.Vector3()))});});
  console.log('GEOMETRY',key,orientation,JSON.stringify({envelope:[vec(m.box.min),vec(m.box.max)],floor:m.floor,outer:[vec(m.outer.min),vec(m.outer.max)],fitted:bbox(sample),doors}));
  const leaves=nativeDoorLeaves(sample,{axis:'z',side:1});console.log('LEAVES',key,orientation,leaves.map(x=>x.node.name));
  const k=key.startsWith('house')?'house':'shop',entry=nativeEntranceProfile(sample,d.x,d.z,.12,k);console.log('PROFILE',key,orientation,JSON.stringify(entry));
  if(!leaves.length)continue;
  for(const motion of [1,-1]){
   const probe=sample.clone(true),moved=mountNativeDoors(probe,{axis:'z',side:1,kind:k,motion});poseNativeDoors(moved,true);probe.updateWorldMatrix(true,true);
   const meshes=[];probe.traverseVisible(o=>{if(o.isMesh)meshes.push(o);});
   const box=leaves[0].box,c=box.getCenter(new THREE.Vector3()),ray=new THREE.Raycaster();
   const hits=[];
   for(const x of [box.min.x+.15,c.x,box.max.x-.15])for(const y of [.34,.92,1.64]){
    ray.set(new THREE.Vector3(x,y,Math.max(d.z/2,box.max.z)+.4),new THREE.Vector3(0,0,-1));ray.near=0;ray.far=Math.max(d.z/2,box.max.z)+.4-box.min.z+.72;
    hits.push({x:+x.toFixed(3),y,hit:ray.intersectObjects(meshes,false).slice(0,3).map(h=>[h.object.name,vec(h.point)])});
   }
   console.log('PROBE',key,orientation,motion,JSON.stringify(hits));
  }
 }
}
