import assert from 'node:assert/strict';
import * as THREE from 'three';
import {retainUnchangedNpcPalette,npcPaletteCounters} from '../web/engine/npc_skin_palette.js';
import {WorldGpuTimer} from '../web/engine/world_gpu_timer.js';
import {withOffscreenShadowCasters} from '../web/engine/world_render_pass.js';
import {skipZeroNpcLight} from '../web/engine/npc_pbr_lighting.js';

const root=new THREE.Group(),bones=Array.from({length:52},(_,i)=>{
 const b=new THREE.Bone();b.position.set(i*.011,i*.021,-i*.006);root.add(b);return b;
});
root.updateMatrixWorld(true);
const skeleton=new THREE.Skeleton(bones),reference=new THREE.Skeleton(bones);
skeleton.computeBoneTexture();reference.computeBoneTexture();
retainUnchangedNpcPalette(skeleton);
let version=skeleton.boneTexture.version;
for(let i=0;i<200;i++){
 // Include arbitrary root movement, inverse edits, missing bones, and
 // repeated frames as in a worker-driven skeleton.
 if(i%4===0){root.rotation.y=i*.017;root.position.x=i*.033;bones[i%52].rotation.z=i*.023;root.updateMatrixWorld(true);}
 if(i===100){skeleton.boneInverses[7].elements[12]+=.07;reference.boneInverses[7].elements[12]+=.07;}
 if(i===144){skeleton.bones[2]=reference.bones[2]=null;}
 reference.update();skeleton.update();
 assert.deepEqual(skeleton.boneMatrices,reference.boneMatrices,'exact Float32 bone palette '+i);
 if(i%4===1)assert.equal(skeleton.boneTexture.version,version,'unchanged frame uploads');
 version=skeleton.boneTexture.version;
}
assert.ok(npcPaletteCounters.unchanged>=140);
skeleton.dispose();reference.dispose();
console.log('Exact palettes including changed transforms and inverse edits; '+npcPaletteCounters.unchanged+' redundant updates skipped');

// Fake driver: no blocking result access, bounded queue, disjoint recovery.
let now=0,id=0,ready=false,disjoint=false,reads=0,deleted=0,active=null;
const ext={TIME_ELAPSED_EXT:1,GPU_DISJOINT_EXT:2};
const gl={QUERY_RESULT_AVAILABLE:3,QUERY_RESULT:4,getExtension:name=>name==='EXT_disjoint_timer_query_webgl2'?ext:null,isContextLost:()=>false,
 createQuery:()=>({id:++id}),beginQuery:(k,q)=>{assert.equal(k,1);assert.equal(active,null);active=q;},endQuery:()=>{assert.ok(active);active=null;},
 getQueryParameter:(q,k)=>{if(k===3)return ready;assert.equal(k,4);assert.ok(ready);reads++;return q.id%2?25e6:65e6;},
 getParameter:()=>disjoint,deleteQuery:()=>deleted++};
const timer=new WorldGpuTimer(gl,{maxPending:2,clock:()=>now});
assert.ok(timer.begin(false));timer.end();assert.ok(timer.begin(true));timer.end();
assert.equal(timer.begin(),false);assert.equal(reads,0);assert.equal(timer.snapshot().dropped,1);
ready=true;now=100;timer.poll();assert.equal(reads,2);assert.equal(timer.snapshot().samples,2);assert.equal(timer.snapshot().shadowPeakMs,65);assert.equal(timer.snapshot().mainPeakMs,25);assert.equal(timer.snapshot().over50,1);
assert.ok(timer.begin());timer.end();disjoint=true;timer.poll();assert.equal(timer.snapshot().status,'disjoint');assert.equal(reads,2);assert.equal(timer.snapshot().pending,0);assert.equal(timer.snapshot().lastMs,null);
disjoint=false;assert.ok(timer.begin());timer.end();timer.poll();assert.equal(timer.snapshot().status,'measuring');
timer.reset();assert.equal(timer.snapshot().samples,0);assert.equal(timer.snapshot().pending,0);assert.equal(deleted,id);
assert.equal(new WorldGpuTimer({}).snapshot().status,'unsupported');

// Scoped hook: preserve shadows, other scenes and renderer state on errors.
const a={visible:false},b={visible:false},scene={},other={};
let calls=0;
const map={render(l,s){calls++;assert.equal(a.visible,s===scene);assert.equal(b.visible,s===scene);}};
const original=map.render;
withOffscreenShadowCasters({shadowMap:map},scene,[a,b],()=>{assert.equal(a.visible,false);map.render([],scene);map.render([],other);assert.equal(a.visible,false);});
assert.equal(calls,2);assert.equal(map.render,original);
assert.throws(()=>withOffscreenShadowCasters({shadowMap:map},scene,[a,b],()=>{map.render([],scene);throw Error('test');}),/test/);
assert.equal(map.render,original);assert.equal(a.visible,false);
console.log('Bounded asynchronous GPU queries, unsupported/disjoint handling and shadow visibility verified');

const shader={fragmentShader:'#include <lights_physical_pars_fragment>'};
skipZeroNpcLight(shader);
assert.ok(shader.fragmentShader.includes('if ( all( equal( directLight.color, vec3( 0.0 ) ) ) ) return;'));
assert.ok(shader.fragmentShader.includes('BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material )'));
assert.equal(shader.fragmentShader.replace('\n\tif ( all( equal( directLight.color, vec3( 0.0 ) ) ) ) return;\n',''),THREE.ShaderChunk.lights_physical_pars_fragment);
console.log('Native physical shader retained verbatim apart from the exact zero-light branch');
