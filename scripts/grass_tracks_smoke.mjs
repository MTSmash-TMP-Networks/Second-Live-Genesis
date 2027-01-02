import assert from 'node:assert/strict';
import {GrassTracks} from '../web/engine/grass_tracks.js';

const tracks=new GrassTracks();
const {data:layers,width:size,depth:limit}=tracks.pages.image;
const {data:pages,width:cols}=tracks.index.image;
function sample(x,z){
 const u=Math.floor(x/8),v=Math.floor(z/8),k=2*((v+24)*cols+u+32);
 const slot=pages[k]-1;
 if(slot<0)return 0;
 const a=Math.floor((x-u*8)*12)+1,b=Math.floor((z-v*8)*12)+1;
 const seconds=layers[slot*size*size+b*size+a]*(64/255)+pages[k+1]-tracks.clock.value;
 return Math.max(0,seconds);
}
assert.ok(layers.byteLength+pages.byteLength<1.3*1024**2);
tracks.update(120);
tracks.stamp([0,0],[0,0],.22,1);
tracks.stamp([-1,1],[9,1],.22,1);
assert.equal(tracks.pages.layerUpdates.size,0);
for(const x of [-.76,.76])tracks.stamp([x,-1.7],[x,1.7],.22,.85);
assert.equal(tracks.pages.layerUpdates.size,4);
tracks.update(120);
const initial=sample(.76,0);
assert.ok(initial>37&&initial<39);
for(let z=-1.64;z<=1.64;z+=.04){
 for(const x of [-.76,.76])assert.ok(sample(x,z)>37);
 assert.equal(sample(0,z),0);
}
tracks.pages.clearLayerUpdates();
const version=tracks.pages.version;
tracks.update(140);
assert.equal(version,tracks.pages.version,'Recovery uses only the shader clock');
assert.ok(sample(.76,.6)>17&&sample(.76,.6)<19);
tracks.stamp([.76,1.1],[.76,1.9],.22,.85);
tracks.update(140);
assert.equal(tracks.pages.layerUpdates.size,1);
assert.ok(sample(.76,1.4)>37);
assert.ok(sample(.76,.6)>17&&sample(.76,.6)<19,'Repeated passes must not refresh adjacent marks');
tracks.update(166);
assert.equal(sample(.76,.6),0);
assert.ok(sample(.76,1.4)>10);
tracks.update(190);
assert.equal(sample(.76,1.4),0);
tracks.stamp([1,448],[3,448],.23,1);
assert.ok(sample(2,447.97)>40&&sample(2,448.03)>40,'Southern shore and page edge');
for(let i=0;i<limit+15;i++){
 tracks.update(191+i*.01);
 const x=8*(i%20)+1,z=8*Math.floor(i/20)+1;
 tracks.stamp([x,z],[x,z+1],.23,1);
}
assert.equal(sample(2,448),0);
assert.equal(sample(1,1.5),0);
assert.ok(sample(17,57.5)>42);
assert.equal(pages.filter((x,i)=>!(i%2)&&x>0).length,limit);
assert.ok(tracks.pages.layerUpdates.size<=limit);
tracks.clear();
assert.equal(sample(17,57.5),0);
assert.equal(tracks.pages.layerUpdates.size,0);
console.log('Grass tracks: wheel spacing, sparse updates, recovery, southern shore, eviction and reset passed');
