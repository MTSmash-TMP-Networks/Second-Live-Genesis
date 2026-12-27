// Adapt only the explicitly supplied model. Original GLB is never overwritten.
// Dependencies: @gltf-transform/{core,extensions,functions}@4.2.1, meshoptimizer@0.22.0.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {NodeIO} from '@gltf-transform/core';
import {ALL_EXTENSIONS} from '@gltf-transform/extensions';
import {compactPrimitive,dedup,prune,weld,simplify,meshopt,transformPrimitive} from '@gltf-transform/functions';
import {MeshoptSimplifier,MeshoptEncoder,MeshoptDecoder} from 'meshoptimizer';

const [source,output]=process.argv.slice(2);
if(!source||!output)throw Error('Usage: node scripts/prepare_mustang.mjs INPUT.glb OUTPUT_DIR');
const raw=await fs.readFile(source),sha=createHash('sha256').update(raw).digest('hex');
assert.equal(sha,'c65a950c9026175479a8e20e91be888c88f8daec671da12e4c5cd4820e74cb65','Unexpected original Mustang source');
await Promise.all([MeshoptSimplifier.ready,MeshoptEncoder.ready,MeshoptDecoder.ready]);
const io=new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'meshopt.encoder':MeshoptEncoder,'meshopt.decoder':MeshoptDecoder});
const wheelNames={'3DWheel Front L':'wheel_FL','3DWheel Front R':'wheel_FR','3DWheel Rear L':'wheel_RL','3DWheel Rear R':'wheel_RR'};
const inside=(lo,hi,a,b)=>lo.every((v,i)=>v>=a[i]&&hi[i]<=b[i]);
function components(prim){
 const pos=prim.getAttribute('POSITION').getArray(),indices=prim.getIndices().getArray();
 const map=new Map(),vertex=new Uint32Array(pos.length/3),parents=[];
 for(let i=0;i<vertex.length;i++){
  const key=[0,1,2].map(j=>Math.round(pos[3*i+j]*1e5)).join(',');
  if(!map.has(key)){map.set(key,parents.length);parents.push(parents.length);}
  vertex[i]=map.get(key);
 }
 const root=i=>{while(parents[i]!==i){parents[i]=parents[parents[i]];i=parents[i];}return i;};
 for(let i=0;i<indices.length;i+=3){const a=root(vertex[indices[i]]),b=root(vertex[indices[i+1]]),c=root(vertex[indices[i+2]]);parents[b]=a;parents[c]=a;}
 const groups=new Map();
 for(let i=0;i<indices.length;i+=3){
  const k=root(vertex[indices[i]]),g=groups.get(k)||{idx:[],lo:[Infinity,Infinity,Infinity],hi:[-Infinity,-Infinity,-Infinity]};
  groups.set(k,g);
  for(let j=0;j<3;j++){const v=indices[i+j];g.idx.push(v);for(let a=0;a<3;a++){g.lo[a]=Math.min(g.lo[a],pos[3*v+a]);g.hi[a]=Math.max(g.hi[a],pos[3*v+a]);}}
 }
 return [...groups.values()];
}
function split(doc,node,select,name,pivot=null,materialName=null){
 const prim=node.getMesh().listPrimitives()[0],groups=components(prim),chosen=groups.filter(select),others=groups.filter(g=>!chosen.includes(g));
 const index=prim.getIndices(),buffer=index.getBuffer();
 assert.ok(chosen.length&&others.length,name+' cannot split original geometry');
 const next=doc.createPrimitive().setMaterial(prim.getMaterial()).setMode(prim.getMode());
 for(const key of prim.listSemantics())next.setAttribute(key,prim.getAttribute(key));
 const acc=g=>doc.createAccessor().setType('SCALAR').setArray(Uint32Array.from(g.flatMap(c=>c.idx))).setBuffer(buffer);
 next.setIndices(acc(chosen));compactPrimitive(next);
 prim.setIndices(acc(others));compactPrimitive(prim);
 if(materialName){const m=prim.getMaterial().clone().setName(materialName);next.setMaterial(m);}
 const child=doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(next));node.addChild(child);
 if(pivot){child.setTranslation(pivot);const [x,y,z]=pivot;transformPrimitive(next,[1,0,0,0,0,1,0,0,0,0,1,0,-x,-y,-z,1]);}
 return {triangles:next.getIndices().getCount()/3,node:child};
}
async function prepare(lod){
 const doc=await io.readBinary(raw),root=doc.getRoot();
 const extras=root.getAsset().extras;
 assert.equal(extras.author,'Ddiaz Design (https://sketchfab.com/ddiaz-design)');
 assert.equal(extras.license,'CC-BY-NC-SA-4.0 (http://creativecommons.org/licenses/by-nc-sa/4.0/)');
 assert.equal(root.listScenes().length,1);
 const model=root.listScenes()[0].listChildren()[0];model.setScale(model.getScale().map(x=>x*100));
 let renamed=0;
 for(const n of root.listNodes())if(wheelNames[n.getName()]){n.setName(wheelNames[n.getName()]);renamed++;}
 assert.equal(renamed,4);
 const interior=root.listNodes().find(n=>n.getMesh()&&n.getName().includes('Interior_Geo_lodA'));
 assert.ok(interior);
 const steering=split(doc,interior,g=>[2358,1924,544,288].includes(g.idx.length/3)&&inside(g.lo,g.hi,[.155,.50,.12],[.575,.89,.41]),'steering_wheel',[.3645,.7015,.2555]);
 assert.equal(steering.triangles,5114,'unexpected wheel parts');
 const seat=split(doc,interior,g=>g.idx.length===292*3&&inside(g.lo,g.hi,[.16,.18,-.36],[.57,.30,.20]),'driver_seat');
 assert.equal(seat.triangles,292);
 // Isolate real head- and rear-lamp geometry so their emissive state is independent.
 const light=root.listNodes().find(n=>n.getMesh()&&n.getName().includes('Light_Geo_lodA'));
 assert.ok(light);
 split(doc,light,g=>g.lo[2]>1.8,'headlight',null,'light_front');
 light.getMesh().listPrimitives()[0].getMaterial().setName('light_rear');
 light.setName('taillight');
 const glass=root.listMaterials().find(m=>m.getName().includes('Window_Material1'));
 if(glass)glass.setName('glass');
 const paint=root.listMaterials().find(m=>m.getName().includes('Paint_Material1'));
 assert.ok(paint);paint.setName('paint_body');
 // Remove unreachable skin metadata and consolidate identical textures.
 await doc.transform(prune({keepAttributes:true}),dedup(),weld());
 // Use a modest near simplification, then a smaller distant model. Do not
 // collapse original nodes or combine animated hinges/steering/rims.
 await doc.transform(simplify({simplifier:MeshoptSimplifier,ratio:lod===0?.34:.105,error:lod===0?.0035:.014}),prune({keepAttributes:true}),dedup());
 const tris=root.listMeshes().reduce((sum,m)=>sum+m.listPrimitives().reduce((a,p)=>a+p.getIndices().getCount()/3,0),0);
 await doc.transform(meshopt({encoder:MeshoptEncoder,level:'high',quantizePosition:15,quantizeNormal:10,quantizeTexcoord:12}));
 root.getAsset().extras={...extras,adaptation:'Second Live: metres, animated wheel and steering pivots, seat, separated light geometry, mesh simplification and meshopt compression.',original_sha256:sha,lod};
 const target=path.join(output,'mustang-fastback-lod'+lod+'.glb');
 await io.write(target,doc);
 console.log('LOD',lod,tris,'triangles',(await fs.stat(target)).size,'bytes');
 return {file:path.basename(target),triangles:tris};
}
await fs.mkdir(output,{recursive:true});
await prepare(0);await prepare(1);
