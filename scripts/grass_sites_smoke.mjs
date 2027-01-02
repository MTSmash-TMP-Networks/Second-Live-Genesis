import assert from 'node:assert/strict';
import {grassSampler,grassScales} from '../web/engine/grass_sites.js';
import {terrainHeight} from '../web/engine/world_collision_math.js';

const open=()=>false;
function terrain(height=()=>0){
 const heights=[];
 for(let z=-16;z<=32;z+=2)for(let x=-16;x<=16;x+=2)heights.push(height(x,z));
 return {half:16,south:32,step:2,heights};
}
function read(sample,tx=0,tz=0,scale=1){
 const m=new Float32Array(400*16).fill(NaN),rgb=new Float32Array(400*3).fill(NaN);
 const n=sample(tx,tz,m,rgb,scale),out=[];
 assert.ok(Number.isInteger(n)&&n>=0&&n<=400);
 for(let i=0;i<n;i++){
  const matrix=m.slice(i*16,i*16+16),color=rgb.slice(i*3,i*3+3);
  const [x,y,z]=matrix.subarray(12);
  assert.ok(matrix.every(Number.isFinite)&&matrix[15]===1);
  assert.ok(x>=tx*4*scale&&x<(tx+1)*4*scale&&z>=tz*4*scale&&z<(tz+1)*4*scale);
  const width=Math.hypot(matrix[0],matrix[2]);
  assert.ok(width>=.33999&&width<=.46001&&matrix[5]>=.12199&&matrix[5]<=.21801);
  assert.ok(color.every(v=>v>.16&&v<2)&&color[1]>color[0]&&color[1]>color[2]);
  out.push({x,y,z,matrix,color});
 }
 return out;
}

const doc=terrain(),sample=grassSampler(doc,open);
const first=read(sample,-1,0);
assert.equal(first.length,300);
// A 32 m patch represents a complete outer tile. Verify the partition
// for negative tile indices too, with no gaps or duplicate plants.
const plain=grassSampler({half:64,step:2,heights:new Array(65**2).fill(0)},open);
assert.deepEqual(grassScales,[1,2,4,8]);
for(const tx of [-1,0]){
 const occupied=new Set(),outer=new Set(),mid=new Set();
 for(const scale of grassScales){
  const n=8/scale;
  for(let i=tx*n;i<(tx+1)*n;i++)for(let j=0;j<n;j++){
   const batch=read(plain,i,j,scale);
   assert.equal(batch.length,scale===8?400:300);
   for(const {x,z} of batch){
    const key=Math.floor(x*5)+':'+Math.floor(z*5);
    assert.ok(!occupied.has(key),'No duplicate plants at different ranges');
    occupied.add(key);
    if(scale>=4)mid.add(Math.floor(x/.8)+':'+Math.floor(z/.8));
    if(scale===8)outer.add(Math.floor(x/1.6)+':'+Math.floor(z/1.6));
   }
  }
 }
 assert.equal(occupied.size,160**2,'Every 20 cm cell keeps its plant');
 assert.equal(mid.size,40**2,'Every 80 cm block keeps a plant out to 48 m');
 assert.equal(outer.size,20**2,'Every 1.6 m block keeps a plant in the longest batch');
}
assert.ok(new Set(first.map(r=>r.color[1])).size>100);
assert.ok(read(sample,1,7).length>200,'include the southern extension');
assert.equal(read(sample,0,8).length,0);
assert.equal(read(sample,-5,0).length,0);
assert.deepEqual(read(sample,-1,0),first,'revisiting a tile recreates identical roots and colors');
const path=(x,z)=>x< -2||z>3;
assert.deepEqual(read(grassSampler(doc,path),-1,0),first.filter(r=>!path(r.x,r.z)),'a new path only removes obstructed tufts');
assert.equal(read(grassSampler(doc,()=>true)).length,0);

// Compare each clipped plant to the very same root on unobstructed ground.
const curb=x=>x<=.11;
curb.clearance=x=>curb(x)?0:x;
const full=read(sample),cut=grassSampler(doc,curb);
const matrices=new Float32Array(400*16),colors=new Float32Array(400*3);
const keep=full.filter(root=>!curb(root.x));
assert.equal(cut(0,0,matrices,colors,1),keep.length);
let short=0,medium=0;
for(let i=0;i<keep.length;i++){
 const root=keep[i],m=matrices.slice(16*i,16*i+16),t=colors.slice(i*3,i*3+3);
 assert.equal(m[12],root.x);assert.equal(m[14],root.z);
 assert.ok(.83*Math.hypot(m[0],m[2])<root.x,'tips and wind clear of the curb');
 assert.ok(m[5]>0&&m[5]<=root.matrix[5]);
 assert.ok(t.every((v,k)=>v>0&&v<=root.color[k]));
 if(root.x<.35){
  assert.ok(m[5]<root.matrix[5]*.55&&t[1]<root.color[1]*.79);
  short++;
 }else if(root.x<.8){
  assert.ok(m[5]<root.matrix[5]);medium++;
 }else if(root.x>=1.6){
  assert.deepEqual(m,root.matrix);
  assert.deepEqual(t,root.color);
 }
}
assert.ok(short>10&&medium>20,'short and intermediate plants cover the verge');

const lawn=read(grassSampler(doc,(x,z)=>z<1,[[[0,0,0],[2,.02,4]]]));
assert.ok(lawn.some(r=>r.x<2)&&lawn.some(r=>r.x>2));
for(const r of lawn)assert.ok(r.z>=1&&Math.abs(r.y-(r.x<2?.0375:0))<1e-6);
const lake={x:2,z:2,level:.72,rx:1,rz:1};
const bank=read(grassSampler({...doc,lakes:[lake]},open));
assert.ok(bank.length>120&&bank.every(r=>Math.hypot(r.x-2,r.z-2)>=1.38));
const frontier={level:.12,shore:[[-16,14],[32,14]],river:[[-16,2,1],[16,2,1]]};
const coast=grassSampler({...doc,frontier},open);
assert.equal(read(coast,0,0).length,0,'river');
assert.equal(read(coast,2,3).length,0,'beach');
assert.ok(read(coast,0,3).length>200,'dry inland');

const hill=terrain((x,z)=>100+15*x-20*z),hillSampler=grassSampler(hill,open);
const slopes=read(hillSampler);
assert.ok(slopes.length>200);
for(const {x,y,z,matrix:m} of slopes){
 assert.ok(Math.abs(y-terrainHeight(hill,x,z))<1e-6);
 for(const i of [0,8])assert.ok(Math.abs(m[i+1]-(.15*m[i]-.20*m[i+2]))<1e-6,'both horizontal axes follow the grade');
}
hill.heights.fill(70);
assert.ok(read(hillSampler).every(r=>Math.abs(r.y-.7)<1e-6),'terrain edits are sampled on rebuild');
const uneven=terrain((x,z)=>(x*z)%14);
for(const r of read(grassSampler(uneven,open)))assert.ok(Math.abs(r.y-terrainHeight(uneven,r.x,r.z))<1e-6,'both terrain triangles');
assert.equal(read(grassSampler(terrain(x=>90*x),open)).length,0,'steep rock');
console.log('Grass placement, clearance, terrain alignment and stable tiles passed');
