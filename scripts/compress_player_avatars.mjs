// Offline lossless meshopt packing of the prepared supplied avatars.
// npm install --no-save @gltf-transform/core@4.2.1 @gltf-transform/extensions@4.2.1 @gltf-transform/functions@4.2.1 meshoptimizer@0.22.0
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {NodeIO} from '@gltf-transform/core';
import {ALL_EXTENSIONS,EXTMeshoptCompression} from '@gltf-transform/extensions';
import {dedup,weld,reorder,resample,quantize} from '@gltf-transform/functions';
import {MeshoptEncoder,MeshoptDecoder} from 'meshoptimizer';
const [src,dest]=process.argv.slice(2);
if(!src||!dest)throw Error('Usage: node scripts/compress_player_avatars.mjs RIGGED_DIR OUTPUT_DIR');
await Promise.all([MeshoptEncoder.ready,MeshoptDecoder.ready]);
const io=new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'meshopt.encoder':MeshoptEncoder,'meshopt.decoder':MeshoptDecoder});
await fs.mkdir(dest,{recursive:true});
for(const id of ['jason','johnson','lucia','franklin','tommy']){
 const doc=await io.read(path.join(src,id+'.glb')),root=doc.getRoot();
 assert.equal(root.listSkins().length,1);assert.equal(root.listAnimations().length,5);
 await doc.transform(resample(),dedup(),weld(),quantize({pattern:/^(NORMAL|TEXCOORD|WEIGHTS)(_\d+)?$/,quantizeNormal:10,quantizeTexcoord:12,quantizeWeight:8}),reorder({encoder:MeshoptEncoder,target:'size'}));
 // Keep position and inverse bind matrix precision. The rig uses model-space
 // anatomical landmarks, so do not quantize or rescale the skinned mesh node.
 doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({method:EXTMeshoptCompression.EncoderMethod.FILTER});
 const out=path.join(dest,'player-'+id+'.glb');await io.write(out,doc);
 console.log(id,(await fs.stat(out)).size,'bytes');
}
