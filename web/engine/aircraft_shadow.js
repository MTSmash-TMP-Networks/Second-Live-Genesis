import * as THREE from 'three';
import {terrainHeight} from './world_collision_math.js';
import {AIRCRAFT_SHADOW_SIZE as SIZE} from './aircraft_receivers.js';

const MIN_SUN=.12,MARGIN=.5;
export function aircraftShadowBounds(origin,d,r,low,high){
 const slopeX=d.x/d.y,slopeZ=d.z/d.y;
 const x0=origin.x-(origin.y-low)*slopeX,x1=origin.x-(origin.y-high)*slopeX;
 const z0=origin.z-(origin.y-low)*slopeZ,z1=origin.z-(origin.y-high)*slopeZ;
 const rx=r*Math.hypot(1,slopeX)+MARGIN,rz=r*Math.hypot(1,slopeZ)+MARGIN;
 return [Math.min(x0,x1)-rx,Math.min(z0,z1)-rz,Math.max(x0,x1)+rx,Math.max(z0,z1)+rz];
}

export class AircraftShadow{
 constructor(root,doc,receivers,slot){
  this.root=root;this.doc=doc;this.receivers=receivers;this.slot=slot;
  this.origin=new THREE.Vector3();this.direction=new THREE.Vector3();
  this.lightMatrix=new THREE.Matrix4();this.worldMatrix=new THREE.Matrix4();
  this.translation=new THREE.Matrix4();this.passes=0;this.valid=false;
  root.updateWorldMatrix(true,true);root.getWorldPosition(this.origin);
  this.silhouette=new THREE.Scene();this.silhouette.background=new THREE.Color(0);
  // Real depth, not a flat silhouette: roofs higher than the aircraft
  // remain sunlit, and walls/sloping tiles receive the correct projection.
  this.maskMaterial=new THREE.MeshBasicMaterial({color:0xffffff,toneMapped:false,
   side:THREE.DoubleSide,depthTest:true,depthWrite:true});
  this.parts=[];let radius=0;
  const point=new THREE.Vector3();
  root.traverse(source=>{
   if(!source.isMesh)return;
   source.castShadow=false;
   const mask=new THREE.Mesh(source.geometry,this.maskMaterial);
   mask.matrixAutoUpdate=false;mask.frustumCulled=false;
   this.silhouette.add(mask);this.parts.push({source,mask});
   source.geometry.computeBoundingSphere();
   const sphere=source.geometry.boundingSphere;
   source.getWorldPosition(point);point.sub(this.origin);
   radius=Math.max(radius,point.length()+sphere.center.length()+sphere.radius);
  });
  this.radius=radius+MARGIN;
  this.camera=new THREE.OrthographicCamera(-this.radius,this.radius,this.radius,-this.radius,.1,this.radius*6);
  this.camera.up.set(0,0,1);
  this.low=Math.min(-5,doc.frontier?.level??0,...(doc.lakes||[]).map(l=>l.level));
  for(const height of doc.heights)this.low=Math.min(this.low,height/100);
 }
 prepare(d,strength,player,view){
  this.receivers.disable(this.slot);
  if(!this.root.visible||strength<=.005||d.y<=MIN_SUN)return false;
  this.root.updateWorldMatrix(true,true);this.root.getWorldPosition(this.origin);
  let dirty=!this.valid;
  if(!this.valid||this.direction.distanceToSquared(d)>1e-7){
   this.direction.copy(d);
   this.camera.position.copy(d).multiplyScalar(this.radius*2.5);
   this.camera.lookAt(0,0,0);this.camera.updateMatrixWorld(true);
   this.lightMatrix.multiplyMatrices(this.camera.projectionMatrix,this.camera.matrixWorldInverse);
   dirty=true;
  }
  // Include all actual receivers below the aircraft (including raised roofs
  // and offshore water), not only the old terrain grid or runway.
  const bounds=aircraftShadowBounds(this.origin,this.direction,this.radius,this.low,this.origin.y+this.radius);
  const range=view.radius+8;
  if(bounds[2]<player.x-range||bounds[0]>player.x+range||bounds[3]<player.z-range||bounds[1]>player.z+range){
   if(dirty)this.valid=false;return false;
  }
  for(const {source,mask} of this.parts){
   const from=source.matrixWorld.elements,to=mask.matrix.elements;
   for(let i=0;i<16;i++){
    const value=from[i]-(i===12?this.origin.x:i===13?this.origin.y:i===14?this.origin.z:0);
    if(Math.abs(to[i]-value)>1e-6)dirty=true;
    to[i]=value;
   }
   mask.matrixWorldNeedsUpdate=true;
   if(mask.visible!==source.visible){mask.visible=source.visible;dirty=true;}
  }
  // Translation changes world-to-light projection without repainting atlas.
  this.translation.makeTranslation(-this.origin.x,-this.origin.y,-this.origin.z);
  this.worldMatrix.multiplyMatrices(this.lightMatrix,this.translation);
  const altitude=Math.max(0,this.origin.y-terrainHeight(this.doc,this.origin.x,this.origin.z));
  const strengthScaled=.88*strength,softness=Math.min(2.6,.65+altitude*.018)/SIZE;
  this.receivers.set(this.slot,this.worldMatrix,bounds,strengthScaled,softness,.045/(this.camera.far-this.camera.near));
  return dirty;
 }
 render(renderer){
  try{this.receivers.render(this.slot,renderer,this.silhouette,this.camera);this.valid=true;this.passes++;}
  catch(e){this.valid=false;this.receivers.disable(this.slot);throw e;}
 }
 dispose(){
  this.receivers.disable(this.slot);this.maskMaterial.dispose();this.silhouette.clear();this.parts=[];
 }
}
