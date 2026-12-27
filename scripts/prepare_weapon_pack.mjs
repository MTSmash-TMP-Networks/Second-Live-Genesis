// Adapt only the user-supplied CC BY 4.0 low-poly display assets.
// Dependencies: @gltf-transform/{core,extensions,functions}@4.2.1.
// This extracts display meshes and textures, not mechanical or functional models.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {NodeIO} from '@gltf-transform/core';
import {ALL_EXTENSIONS} from '@gltf-transform/extensions';
import {prune,dedup,weld} from '@gltf-transform/functions';

const [input,out]=process.argv.slice(2);
if(!input||!out)throw Error('Usage: node scripts/prepare_weapon_pack.mjs SOURCE.glb OUTPUT_DIR');
const source=await fs.readFile(input),hash=createHash('sha256').update(source).digest('hex');
assert.equal(hash,'5ac48902ed2d76c97c0ed2c4abcd0cc9d6b919cf1f2f5e2c304ef1c0a7aa6e58');
const extra=JSON.parse(await fs.readFile(new URL('../web/engine/weapon_pack.json',import.meta.url)));
const standard=JSON.parse(await fs.readFile(new URL('../web/engine/weapon_pack_standard.json',import.meta.url)));
const pack={...extra,...standard};
const io=new NodeIO().registerExtensions(ALL_EXTENSIONS);
await fs.mkdir(out,{recursive:true});
for(const [id,spec] of Object.entries(pack)){
 const doc=await io.readBinary(source),root=doc.getRoot();
 const parent=root.listNodes().find(n=>n.getName()===spec.node);
 assert.equal(parent?.listChildren().length,1,id+' original assembly missing');
 const mesh=parent.listChildren()[0];assert.ok(mesh.getMesh());
 const old=mesh.getParentNode();old.removeChild(mesh);
 for(const scene of root.listScenes())scene.dispose();
 const scene=doc.createScene(id);root.setDefaultScene(scene);
 // Remove the original display-grid translation. The source visual models
 // face left along -X; rotate into the game's -Z display convention.
 mesh.setName(id).setTranslation([0,0,0]).setScale([.01,.01,.01])
     .setRotation([0,-Math.SQRT1_2,0,Math.SQRT1_2]);
 scene.addChild(mesh);
 await doc.transform(prune({keepAttributes:true}),dedup(),weld());
 const tris=root.listMeshes().reduce((s,m)=>s+m.listPrimitives().reduce((n,p)=>n+p.getIndices().getCount()/3,0),0);
 assert.ok(tris>0&&tris<12000,id+' unexpected visual complexity');
 root.getAsset().extras={...root.getAsset().extras,original_sha256:hash,source_node:spec.node,
   adaptation:'Second Live: isolate original display mesh, orient to game coordinates, weld duplicate vertices.'};
 const file=path.join(out,id+'.glb');await io.write(file,doc);
 console.log(id,tris,'triangles',(await fs.stat(file)).size,'bytes');
}
