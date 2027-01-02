import * as THREE from 'three';
import {ModelBank} from './park_models.js';
import {prepareImportedWorldModel} from './model_texture_loader.js';

const keys=['wall','window','door','pine','corner','gable','roof','scaffold','bed','shelf'];
const turn=Math.PI/2;
const floor=.026;

// Authored 2 m grid, ridge along +Z, entry on the free end. The green
// door uses the imported hinge and rests against the inside of its jamb.
function build(assets,phase){
 const batches=new Map(),group=new THREE.Group();
 function add(key,x,z,yaw=0,y=floor){
  const at=new THREE.Matrix4().makeRotationY(yaw).setPosition(x,y,z);
  for(const src of assets.get(key)){
   const world=at.clone();
   if(key==='door'&&src.parent?.name==='door'){
    const hinge=src.parent.position;
    world.multiply(new THREE.Matrix4().makeTranslation(hinge))
         .multiply(new THREE.Matrix4().makeRotationY(turn))
         .multiply(new THREE.Matrix4().makeTranslation(-hinge.x,-hinge.y,-hinge.z));
   }
   if(!batches.has(src))batches.set(src,{key,poses:[]});
   batches.get(src).poses.push(world.multiply(src.matrixWorld));
  }
 }
 for(const x of [-2,0])for(const z of [-2,0])add('pine',x,z);
 if(phase!=='done')add('scaffold',0,.32,0,.09);
 if(phase!=='base'){
  add('door',1,2);add('window',-1,2);
  for(const sign of [-1,1]){
   add('wall',sign,-2,Math.PI);
   add('wall',2*sign,-1,turn*sign);
   add('window',2*sign,1,turn*sign);
  }
  for(let i=0;i<4;i++)add('corner',i<2?2:-2,i===0||i===3?2:-2,i*turn);
 }
 if(phase==='roof'||phase==='done'){
  add('gable',0,2,0,2.8+floor);add('gable',0,-2,Math.PI,2.8+floor);
  add('roof',0,1,turn,2.8+floor);add('roof',0,-1,-turn,2.8+floor);
 }
 if(phase==='done'){
  add('bed',-1.24,-.58);add('shelf',.84,-1.7);
 }
 for(const [src,{key,poses}] of batches){
  const mesh=new THREE.InstancedMesh(src.geometry,src.material,poses.length);
  mesh.name='annex-'+key;
  poses.forEach((p,i)=>mesh.setMatrixAt(i,p));
  mesh.castShadow=mesh.receiveShadow=true;
  mesh.computeBoundingSphere();mesh.matrixAutoUpdate=false;
  group.add(mesh);
 }
 return group;
}

function release(group){
 group.removeFromParent();
 for(const mesh of group.children)mesh.dispose();
}

export class HomeExtensions {
 constructor(scene,snow){
  this.scene=scene;this.rows=new Map();this.bank=new ModelBank(snow);
  this.ready=this.load().catch(error=>{this.error=error;});
 }
 async load(){
  const assets=await Promise.all(keys.map(async key=>[key,await this.bank.load('annex-'+key)]));
  if(this.disposed)return;
  this.assets=new Map(assets);
  this.apply();
 }
 sync(rows){
  this.pending=rows;
  if(this.assets)this.apply();
 }
 apply(){
  const keep=new Set();
  for(const row of this.pending||[]){
   keep.add(row.id);
   const prior=this.rows.get(row.id);
   if(prior?.userData.phase===row.phase)continue;
   if(prior)release(prior);
   const group=build(this.assets,row.phase);
   group.name=row.id;group.userData.phase=row.phase;
   group.position.set(row.center[0],0,row.center[1]);
   group.rotation.y=Math.atan2(...row.out);
   group.updateMatrix();group.matrixAutoUpdate=false;
   this.scene.add(group);this.rows.set(row.id,group);
   void prepareImportedWorldModel(group,this.scene,()=>group.parent===this.scene);
  }
  for(const [id,group] of this.rows)if(!keep.has(id)){
   release(group);this.rows.delete(id);
  }
 }
 update(player,radius=140){
  for(const group of this.rows.values()){
   const d=(player.x-group.position.x)**2+(player.z-group.position.z)**2;
   group.visible=d<(radius+4)**2;
   const shadow=d<38**2;
   if(group.userData.shadow!==shadow){
    group.userData.shadow=shadow;
    for(const mesh of group.children)mesh.castShadow=shadow;
   }
  }
 }
 dispose(){
  this.disposed=true;
  for(const group of this.rows.values())release(group);
  this.rows.clear();this.bank.dispose();this.assets=null;
 }
}
