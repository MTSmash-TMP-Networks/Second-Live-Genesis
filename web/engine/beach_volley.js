import * as THREE from 'three';
import {terrainHeight} from './world_collision_math.js';

// Fit narrow webbing to the actual sand, including the slope toward the sea.
export function courtLines(part){
 const [[bx,,bz],[w,,d]]=part.bounds,x=bx+w/2,z=bz+d/2;
 const vertices=[],indices=[],corners=[[-1,-1],[1,-1],[1,1],[-1,1]];
 for(let i=0;i<4;i++){
  const [a,b]=corners[i],[c,e]=corners[(i+1)%4];
  const steps=Math.ceil(4*(a===c?part.length:w));
  for(let j=0;j<=steps;j++){
   const k=vertices.length/3,dx=a+(c-a)*j/steps,dz=b+(e-b)*j/steps;
   for(const inset of [0,.072])vertices.push(x+dx*(w*.5-inset),0,z+dz*(part.length*.5-inset));
   if(j)indices.push(k-2,k-1,k,k,k-1,k+1);
  }
 }
 const geo=new THREE.BufferGeometry();
 geo.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));geo.setIndex(indices);
 const mesh=new THREE.Mesh(geo,new THREE.MeshStandardMaterial({color:0x1071b6,roughness:.86,side:THREE.DoubleSide}));
 mesh.name='Beach volleyball boundaries';mesh.receiveShadow=true;
 mesh.userData.court={x,z,width:w,length:part.length};
 mesh.userData.fit=doc=>{
  const p=geo.attributes.position;
  for(let i=0;i<p.count;i++)p.setY(i,doc?terrainHeight(doc,p.getX(i),p.getZ(i))+.025:part.bounds[0][1]-1.225);
  p.needsUpdate=true;geo.computeVertexNormals();geo.computeBoundingSphere();
 };
 return mesh;
}

function ballMaterial(){
 const canvas=document.createElement('canvas');canvas.width=512;canvas.height=256;
 const c=canvas.getContext('2d');
 c.fillStyle='#15394b';c.fillRect(0,0,512,256);
 // Curved sewn panels meet at the poles. The pattern reveals spin.
 const colors=['#ffcf30','#ffffff','#1766af','#fffefa','#ff8a28','#fffefa'];
 for(let j=-1;j<12;j++){
  const step=512/12;
  c.beginPath();
  for(let i=0;i<=40;i++){
   const y=i*256/40,px=step*j+32*Math.sin(i*Math.PI/40);
   if(i)c.lineTo(px,y);else c.moveTo(px,y);
  }
  for(let i=40;i>=0;i--)c.lineTo(step*(j+1)+32*Math.sin(i*Math.PI/40),i*256/40);
  c.closePath();c.fillStyle=colors[(j+6)%6];c.fill();
  c.strokeStyle='#384753';c.lineWidth=1.6;c.stroke();
 }
 const map=new THREE.CanvasTexture(canvas);map.colorSpace=THREE.SRGBColorSpace;
 return new THREE.MeshStandardMaterial({map,roughness:.57});
}

export class BeachBall{
 constructor(scene){
  this.mesh=new THREE.Mesh(new THREE.SphereGeometry(.108,24,16),ballMaterial());
  this.mesh.name='Beach volleyball';this.mesh.visible=false;
  this.shadow=new THREE.Mesh(new THREE.CircleGeometry(1,16),new THREE.MeshBasicMaterial({color:0x392c1f,transparent:true,depthWrite:false}));
  this.shadow.rotation.x=-Math.PI*.5;this.shadow.visible=false;
  scene.add(this.mesh,this.shadow);
 }
 sync(arc,at,now){
  if(arc?.start!==this.arc?.start)this.previous=arc?this.arc:null;
  this.arc=arc;this.at=at;this.now=now;
  if(!arc)this.mesh.visible=this.shadow.visible=false;
 }
 step(now,presentation,terrain,player,radius){
  if(!this.arc)return;
  // Match the interpolated pedestrian timeline while the next arc buffers.
  const time=Number.isFinite(presentation)?presentation:this.at+(now-this.now)*.001;
  const arc=time<this.arc.start&&this.previous?this.previous:this.arc;
  const {start,duration,from,to,rise}=arc;
  const visible=time<start+duration+.35&&Math.hypot(player.x-from[0],player.z-from[2])<radius;
  this.mesh.visible=this.shadow.visible=visible;
  if(!visible)return;
  const t=THREE.MathUtils.clamp((time-start)/duration,0,1);
  const x=from[0]+t*(to[0]-from[0]),z=from[2]+t*(to[2]-from[2]);
  const y=from[1]+t*(to[1]-from[1])+4*rise*t*(1-t);
  this.mesh.position.set(x,y,z);
  this.mesh.rotation.set(.64+time*3.1,time*2.7,.45);
  const ground=terrainHeight(terrain,x,z);
  this.shadow.position.set(x,ground+.025,z);this.shadow.scale.setScalar(.105+(y-ground)*.029);
  this.shadow.material.opacity=.35/(1+(y-ground)*.59);
 }
 dispose(){
  for(const item of [this.mesh,this.shadow]){
   item.removeFromParent();item.geometry.dispose();item.material.map?.dispose();item.material.dispose();
  }
 }
}
