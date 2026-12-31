import * as THREE from 'three';
import {loadVerifiedModel} from './model_texture_loader.js';
import {startupError} from './startup_assets.js';

const MODELS=[
 {file:'titan-lod0.glb',bytes:3716704,sha256:'60eea077963e399c2043ed076b9119da549010a2056769209273e80d71f78748'},
 {file:'titan-lod1.glb',bytes:844744,sha256:'37e17e4f327120a7c408a68a7b4ef2074ce230bffaaaa1a8628cc9b0d7a91fd1'}
];
const AXLE=new THREE.Vector3(1,0,0);

// Each batch stores its original poses once. Movement is in chassis space
// (+Z forward, +X left), below the fixed conversion to the game's -Z.
function runningGear(mesh,radius){
 const matrix=new THREE.Matrix4(),rotation=new THREE.Quaternion(),position=new THREE.Vector3();
 const poses=[];
 for(let i=0;i<mesh.count;i++){
  const p=new THREE.Vector3(),q=new THREE.Quaternion(),s=new THREE.Vector3();
  mesh.getMatrixAt(i,matrix);matrix.decompose(p,q,s);
  poses.push({p,q,s,spin:0});
 }
 mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
 mesh.computeBoundingSphere();
 mesh.boundingSphere.radius+=.2;
 if(radius)return (left,right)=>{
  for(let i=0;i<poses.length;i++){
   const wheel=poses[i],distance=wheel.p.x>0?left:right;
   if(!distance)continue;
   wheel.spin=(wheel.spin+distance/radius)%(Math.PI*2);
   rotation.setFromAxisAngle(AXLE,wheel.spin).multiply(wheel.q);
   mesh.setMatrixAt(i,matrix.compose(wheel.p,rotation,wheel.s));
  }
  mesh.instanceMatrix.needsUpdate=true;
 };
 // The authored loop has one pivot per identical shoe. A whole pitch is
 // a cyclic permutation, so only its fractional phase needs to be drawn.
 let phase=0,pitch=0;
 const isLeft=mesh.name==='TrackL';
 for(let i=0;i<poses.length;i++)pitch+=poses[i].p.distanceTo(poses[(i+1)%poses.length].p);
 pitch/=poses.length;
 return (left,right)=>{
  const distance=isLeft?left:right;
  if(!distance)return;
  phase+=distance/pitch;phase-=Math.floor(phase);
  for(let i=0;i<poses.length;i++){
   const current=poses[i],next=poses[(i+1)%poses.length];
   position.lerpVectors(current.p,next.p,phase);
   rotation.slerpQuaternions(current.q,next.q,phase);
   mesh.setMatrixAt(i,matrix.compose(position,rotation,current.s));
  }
  mesh.instanceMatrix.needsUpdate=true;
 };
}

export async function createTitan(lod=0,{residentLod=-1}={}){
 const preferred=lod>0?1:0;
 let level=preferred,gltf,warning='';
 for(const candidate of [preferred,1-preferred]){
  // If the other original is already displayed, keep it rather than
  // reparsing and uploading the very same geometry after a failed swap.
  if(candidate===residentLod)break;
  try{
   gltf=await loadVerifiedModel('/assets/polyhaven/vehicles/',MODELS[candidate],[],{reliable:true});
   level=candidate;break;
  }catch(error){warning+=(warning?'; ':'')+startupError(error);}
 }
 if(!gltf)throw Error('TITAN X01: '+warning);
 const {scene:root}=gltf;
 const owned=new Set(),images=new Set(),motion=[];
 const radii={Road:.331,Drive:.359,Idler:.290};
 root.traverse(node=>{
  if(!node.isMesh)return;
  node.receiveShadow=true;
  owned.add(node.geometry);
  if(node.isInstancedMesh){
   owned.add(node);
   motion.push(runningGear(node,radii[node.name]));
  }
  for(const mat of Array.isArray(node.material)?node.material:[node.material]){
   owned.add(mat);
   if(mat.transparent){mat.depthWrite=false;mat.forceSinglePass=true;}
   for(const value of Object.values(mat)){
    if(!value?.isTexture)continue;
    owned.add(value);
    if(value.image?.close)images.add(value.image);
   }
  }
 });
 return {
  root,lod:level,warning,
  // Inputs are signed metres travelled this frame, including turns in place.
  update(leftDistance,rightDistance,dt){
   if((!leftDistance&&!rightDistance)||!Number.isFinite(leftDistance)||!Number.isFinite(rightDistance))return;
   for(const move of motion)move(leftDistance,rightDistance);
  },
  dispose(){
   root.removeFromParent();
   for(const item of owned)item.dispose();
   for(const image of images)image.close();
   owned.clear();images.clear();motion.length=0;
  }
 };
}
