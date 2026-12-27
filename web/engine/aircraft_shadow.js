import * as THREE from 'three';
import {terrainHeight} from './world_collision_math.js';

// The city sun map is deliberately refreshed at a low rate. Aircraft use a
// separate 384px silhouette of the actual animated meshes instead, so no old
// rotor/body position remains in that map. The receiver follows the exact
// triangulated terrain and samples the silhouette along the sun direction.
const SIZE=384,MIN_SUN=.12,MARGIN=.5;

export function aircraftShadowBounds(origin,d,r,low,high){
 const slopeX=d.x/d.y,slopeZ=d.z/d.y;
 const x0=origin.x-(origin.y-low)*slopeX,x1=origin.x-(origin.y-high)*slopeX;
 const z0=origin.z-(origin.y-low)*slopeZ,z1=origin.z-(origin.y-high)*slopeZ;
 const rx=r*Math.hypot(1,slopeX)+MARGIN,rz=r*Math.hypot(1,slopeZ)+MARGIN;
 return [Math.min(x0,x1)-rx,Math.min(z0,z1)-rz,Math.max(x0,x1)+rx,Math.max(z0,z1)+rz];
}

function floorY(doc,i,j,n){
 const x=i*doc.step-doc.half,z=j*doc.step-doc.half;
 let y=doc.heights[j*n+i]/100;
 // The painted runway and yard are separate, slightly elevated receivers.
 for(const [kind,level] of [['airport',.016],['base',.078]]){
  const bounds=doc.frontier?.sites?.[kind]?.bounds;
  if(bounds){const [[a,,b],[w,,h]]=bounds;
   if(x>=a&&x<=a+w&&z>=b&&z<=b+h)y=Math.max(y,level);}
 }
 return y+.024;
}

export class AircraftShadow{
 constructor(root,doc){
  this.root=root;this.doc=doc;this.origin=new THREE.Vector3();this.direction=new THREE.Vector3();
  this.lightMatrix=new THREE.Matrix4();this.passes=0;this.patchKey=null;this.valid=false;
  root.updateWorldMatrix(true,true);root.getWorldPosition(this.origin);
  this.silhouette=new THREE.Scene();this.silhouette.background=new THREE.Color(0);
  this.maskMaterial=new THREE.MeshBasicMaterial({color:0xffffff,toneMapped:false,side:THREE.DoubleSide,depthTest:false,depthWrite:false});
  this.parts=[];let radius=0;
  const point=new THREE.Vector3();
  root.traverse(source=>{
   if(!source.isMesh)return;
   // Same geometry as the visible airframe; no substitute car/oval/rotor disc.
   source.castShadow=false;
   const mask=new THREE.Mesh(source.geometry,this.maskMaterial);
   mask.matrixAutoUpdate=false;mask.frustumCulled=false;
   this.silhouette.add(mask);this.parts.push({source,mask});
   source.geometry.computeBoundingSphere();
   const sphere=source.geometry.boundingSphere;
   source.getWorldPosition(point);point.sub(this.origin);
   // Safe for any spinning child orientation.
   radius=Math.max(radius,point.length()+sphere.center.length()+sphere.radius);
  });
  this.radius=radius+MARGIN;
  this.camera=new THREE.OrthographicCamera(-this.radius,this.radius,this.radius,-this.radius,.1,this.radius*6);
  this.camera.up.set(0,0,1);
  this.target=new THREE.WebGLRenderTarget(SIZE,SIZE,{depthBuffer:false,stencilBuffer:false,
   minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,generateMipmaps:false});
  this.target.texture.generateMipmaps=false;
  const n=Math.round(doc.half*2/doc.step)+1;
  this.n=n;
  // A bounded active patch, using the same grid/diagonal as terrainHeight.
  // Allocate once, then update only when its bounds or terrain revision change.
  const g=new THREE.BufferGeometry(),pos=new THREE.BufferAttribute(new Float32Array(n*n*3),3),
   idx=new THREE.BufferAttribute(new Uint32Array((n-1)*(n-1)*6),1);
  pos.setUsage(THREE.DynamicDrawUsage);idx.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('position',pos);g.setIndex(idx);g.setDrawRange(0,0);
  this.low=-5;this.high=22;
  for(const height of doc.heights){this.low=Math.min(this.low,height/100);this.high=Math.max(this.high,height/100);}
  const mat=new THREE.ShaderMaterial({
   transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,
   uniforms:{mask:{value:this.target.texture},lightMatrix:{value:this.lightMatrix},origin:{value:this.origin},
    sun:{value:this.direction},radius:{value:this.radius},strength:{value:0},softness:{value:1/SIZE},
    fogStart:{value:45},fogEnd:{value:95}},
   vertexShader:`
    uniform mat4 lightMatrix;
    uniform vec3 origin,sun;
    varying vec2 shadowUv;
    varying float depth,alongSun;
    void main(){
     vec4 world=modelMatrix*vec4(position,1.);
     vec3 relative=world.xyz-origin;
     shadowUv=(lightMatrix*vec4(relative,1.)).xy*.5+.5;
     alongSun=dot(relative,sun);
     vec4 mvPosition=viewMatrix*world;
     depth=-mvPosition.z;
     gl_Position=projectionMatrix*mvPosition;
    }`,
   fragmentShader:`
    uniform sampler2D mask;
    uniform float radius,strength,softness,fogStart,fogEnd;
    varying vec2 shadowUv;
    varying float depth,alongSun;
    void main(){
     if(any(lessThan(shadowUv,vec2(0.)))||any(greaterThan(shadowUv,vec2(1.)))||alongSun>radius)discard;
     vec2 o=vec2(softness,0.);
     float coverage=.4*texture2D(mask,shadowUv).r+
      .15*(texture2D(mask,shadowUv+o).r+texture2D(mask,shadowUv-o).r+
           texture2D(mask,shadowUv+o.yx).r+texture2D(mask,shadowUv-o.yx).r);
     float alpha=coverage*strength*(1.-smoothstep(fogStart,fogEnd,depth));
     if(alpha<.005)discard;
     gl_FragColor=vec4(0.,0.,0.,alpha);
    }`
  });
  this.mesh=new THREE.Mesh(g,mat);this.mesh.name='Live aircraft ground shadow';this.mesh.frustumCulled=false;
  this.mesh.castShadow=false;this.mesh.receiveShadow=false;this.mesh.renderOrder=1;this.mesh.visible=false;
  this.mesh.userData.noImpact=true;
 }

 patch(bounds,player,range,revision){
  const {doc,n}=this,{half:h,step:s}=doc;
  const x0=Math.max(0,Math.floor((Math.max(bounds[0],player.x-range)+h)/s)),
   z0=Math.max(0,Math.floor((Math.max(bounds[1],player.z-range)+h)/s)),
   x1=Math.min(n-1,Math.ceil((Math.min(bounds[2],player.x+range)+h)/s)),
   z1=Math.min(n-1,Math.ceil((Math.min(bounds[3],player.z+range)+h)/s));
  if(x1<=x0||z1<=z0)return false;
  const key=[x0,z0,x1,z1,revision].join(':');
  if(key===this.patchKey)return true;
  this.patchKey=key;
  const geometry=this.mesh.geometry,p=geometry.attributes.position,index=geometry.index,
   width=x1-x0+1;
  let k=0,t=0;
  for(let j=z0;j<=z1;j++)for(let i=x0;i<=x1;i++){
   p.setXYZ(k++,i*s-h,floorY(doc,i,j,n),j*s-h);
   if(i<x1&&j<z1){
    const a=(j-z0)*width+i-x0,b=a+1,c=a+width,d=c+1;
    const arr=index.array;arr[t++]=a;arr[t++]=c;arr[t++]=b;arr[t++]=b;arr[t++]=c;arr[t++]=d;
   }
  }
  p.clearUpdateRanges();p.addUpdateRange(0,k*3);p.needsUpdate=true;
  index.clearUpdateRanges();index.addUpdateRange(0,t);index.needsUpdate=true;
  geometry.setDrawRange(0,t);
  return true;
 }

 prepare(d,strength,player,view,revision){
  this.mesh.visible=false;
  if(!this.root.visible||strength<=.005||d.y<=MIN_SUN)return false;
  this.root.updateWorldMatrix(true,true);this.root.getWorldPosition(this.origin);
  // Cache exact animated pose (including rotor pivots) and local light camera.
  // Translation only moves the receiver/projection origin, not its texture.
  let dirty=!this.valid;
  if(!this.valid||this.direction.distanceToSquared(d)>1e-7){
   this.direction.copy(d);
   this.camera.position.copy(d).multiplyScalar(this.radius*2.5);this.camera.lookAt(0,0,0);
   this.camera.updateMatrixWorld(true);
   this.lightMatrix.multiplyMatrices(this.camera.projectionMatrix,this.camera.matrixWorldInverse);
   dirty=true;
  }
  const bounds=aircraftShadowBounds(this.origin,this.direction,this.radius,this.low,this.high);
  if(!this.patch(bounds,player,view.radius+8,revision)){if(dirty)this.valid=false;return false;}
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
  const u=this.mesh.material.uniforms,altitude=Math.max(0,this.origin.y-terrainHeight(this.doc,this.origin.x,this.origin.z));
  u.strength.value=.57*strength;u.softness.value=Math.min(2.6,.65+altitude*.018)/SIZE;
  u.fogStart.value=view.fogNear;u.fogEnd.value=view.fogFar;
  this.mesh.visible=true;
  // A parked craft does not trigger a render pass every frame.
  return dirty;
 }

 render(renderer){
  // Offscreen render of only 2–3 airframe meshes, not a second world pass.
  const previous=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),mip=renderer.getActiveMipmapLevel(),
   shadow=renderer.shadowMap.enabled,auto=renderer.autoClear,xr=renderer.xr.enabled;
  try{
   renderer.shadowMap.enabled=false;renderer.xr.enabled=false;renderer.autoClear=true;
   renderer.setRenderTarget(this.target);
   renderer.render(this.silhouette,this.camera);
   this.valid=true;this.passes++;
  }finally{
   renderer.setRenderTarget(previous,face,mip);renderer.shadowMap.enabled=shadow;
   renderer.xr.enabled=xr;renderer.autoClear=auto;
  }
 }

 dispose(){
  this.mesh.removeFromParent();this.mesh.geometry.dispose();this.mesh.material.dispose();
  this.target.dispose();this.maskMaterial.dispose();this.silhouette.clear();
  // Mask geometry is shared; the aircraft owns and disposes it.
  this.parts=[];
 }
}
