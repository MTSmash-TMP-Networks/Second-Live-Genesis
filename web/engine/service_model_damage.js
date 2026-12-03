import * as THREE from 'three';

export function servicePartGroup(part){
 const id=part.id||'';
 return /^(hospital:|hospital-module:|hospital-interior:)/.test(id)?'hospital':id.startsWith('fuel:shop-')?'workshop':'fuel';
}

// Apply damage to the original textured model, retaining every authoritative
// damaged part. A fixed uniform array used to silently drop the 25th hole.
export function serviceDamageZones(name,parts,modelBox){
 const zones=[];
 for(const p of parts){
  if(!p.solid||servicePartGroup(p)!==name||(name==='hospital'&&/^hospital:(bed|cabinet)-/.test(p.id))||(p.hp??100)>=100)continue;
  if(p.nativeShell&&p.pieces?.length){
   // Exterior groups contain disjoint measured surfaces too. In particular,
   // an enclosing box must never erase a surviving adjacent storey or pane.
   zones.push(...hospitalStructureDamageZones([p]));continue;
  }
  const [b,s]=p.bounds,lo=b.map((v,i)=>v-(i===1?.12:.28)),hi=b.map((v,i)=>v+s[i]+(i===1?.16:.28));
  if(p.id==='hospital:upper-ward')hi[1]=Math.max(hi[1],modelBox.max.y+.05);
  if(name==='workshop'&&p.id==='fuel:shop-roof')hi[1]=Math.max(hi[1],modelBox.max.y+.08);
  if(name==='fuel'&&p.id==='fuel:canopy')hi[1]=Math.max(hi[1],modelBox.max.y+.08);
  for(let i=0;i<3;i++){
   const k=['x','y','z'][i];
   if(lo[i]<=modelBox.min[k]+.55)lo[i]=Math.min(lo[i],modelBox.min[k]-.08);
   if(hi[i]>=modelBox.max[k]-.55)hi[i]=Math.max(hi[i],modelBox.max[k]+.08);
  }
  zones.push({id:p.id,min:lo,max:hi,wear:1-Math.max(0,Math.min(100,p.hp))/100});
 }
 return zones;
}

// Coalesce only touching boxes with the same wear and identical other axes.
// This preserves gaps and avoids thousands of redundant floor/wall voxels in
// the GPU search. Work happens on damage changes, never in the render loop.
function mergeZones(zones){
 for(const axis of [0,2,1]){
  const groups=new Map(),other=[0,1,2].filter(i=>i!==axis);
  for(const z of zones){
   const key=[z.wear,...other.flatMap(i=>[z.min[i],z.max[i]])].join(':');
   if(!groups.has(key))groups.set(key,[]);groups.get(key).push(z);
  }
  const merged=[];
  for(const group of groups.values()){
   group.sort((a,b)=>a.min[axis]-b.min[axis]);let last=null;
   for(const z of group){
    if(last&&z.min[axis]<=last.max[axis]+.000001)last.max[axis]=Math.max(last.max[axis],z.max[axis]);
    else {last={...z,min:z.min.slice(),max:z.max.slice()};merged.push(last);}
   }
  }
  zones=merged;
 }
 return zones;
}

export function hospitalStructureDamageZones(parts){
 const zones=[];
 for(const part of parts){
  const hp=part.hp??100;
  if(!part.solid||hp>=100)continue;
  const wear=1-Math.max(0,Math.min(100,hp))/100;
  // Use measured pieces, not the enclosing tile: an AABB can contain an
  // intact neighbouring floor, stair opening or separate wall.
  for(const piece of part.pieces?.length?part.pieces:[part]){
   const [b,s]=piece.bounds;
   zones.push({id:part.id,min:b.slice(),max:b.map((v,i)=>v+s[i]),wear});
  }
 }
 return mergeZones(zones).map(z=>({...z,min:z.min.map(v=>v-.00008),max:z.max.map(v=>v+.00008)}));
}

// Balanced, threaded BVH. Each node occupies two RGBA float texels. The
// second texel's W is the next node after its subtree, so both CPU and GPU
// skip empty branches without a stack or a linear scan of every damage box.
// Width <= 256 stays below WebGL2's guaranteed texture size, including a
// fully damaged measured module with tens of thousands of original pieces.
export function buildServiceDamageTree(zones){
 const items=zones.slice(),nodes=[];
 const centre=(z,a)=>z.min[a]+z.max[a];
 function split(start,end,axis,k){
  let low=start,high=end-1;
  while(low<high){
   const pivot=centre(items[(low+high)>>1],axis);let i=low,j=high;
   while(i<=j){
    while(centre(items[i],axis)<pivot)i++;
    while(centre(items[j],axis)>pivot)j--;
    if(i<=j){[items[i],items[j]]=[items[j],items[i]];i++;j--;}
   }
   if(k<=j)high=j;else if(k>=i)low=i;else break;
  }
 }
 function branch(start,end){
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  const cmin=min.slice(),cmax=max.slice();
  for(let i=start;i<end;i++)for(let a=0;a<3;a++){
   min[a]=Math.min(min[a],items[i].min[a]);max[a]=Math.max(max[a],items[i].max[a]);
   const c=centre(items[i],a);cmin[a]=Math.min(cmin[a],c);cmax[a]=Math.max(cmax[a],c);
  }
  const n={min,max,wear:end-start===1?items[start].wear:-1,escape:0};nodes.push(n);
  if(end-start>1){
   let axis=0;for(let a=1;a<3;a++)if(cmax[a]-cmin[a]>cmax[axis]-cmin[axis])axis=a;
   const mid=start+((end-start)>>1);split(start,end,axis,mid);branch(start,mid);branch(mid,end);
  }
  n.escape=nodes.length;
 }
 if(items.length)branch(0,items.length);
 const width=Math.min(256,Math.max(2,nodes.length*2)),height=Math.max(1,Math.ceil(nodes.length*2/width));
 const data=new Float32Array(width*height*4);
 nodes.forEach((n,i)=>{data.set([...n.min,n.wear,...n.max,n.escape],i*8);});
 return {data,width,height,count:nodes.length};
}

export function serviceDamageTreeWear(tree,point,stats=null){
 const p=Array.isArray(point)?point:[point.x,point.y,point.z],data=tree.data;let wear=0,index=0,visits=0;
 while(index<tree.count){
  const at=index*8;visits++;
  const inside=p.every((v,a)=>v>=data[at+a]&&v<=data[at+4+a]);
  if(inside&&data[at+3]>=0)wear=Math.max(wear,data[at+3]);
  if(wear>=.999)break;
  index=inside&&data[at+3]<0?index+1:data[at+7];
 }
 if(stats)stats.visits=visits;
 return wear;
}

export function patchServiceDamageShader(shader,uniforms){
 Object.assign(shader.uniforms,uniforms);
 shader.vertexShader='varying vec3 vServiceWorld;\n'+shader.vertexShader.replace('#include <project_vertex>',`#include <project_vertex>
 vec4 servicePosition=vec4(transformed,1.0);
 #ifdef USE_INSTANCING
  servicePosition=instanceMatrix*servicePosition;
 #endif
 vServiceWorld=(modelMatrix*servicePosition).xyz;`);
 shader.fragmentShader=`varying vec3 vServiceWorld;
 uniform sampler2D serviceDamageTree;
 uniform int serviceTreeWidth;
 uniform int serviceNodeCount;
 float serviceWearAt(vec3 p){
  float wear=0.0;int node=0;
  for(int visited=0;visited<serviceNodeCount;visited++){
   if(node>=serviceNodeCount)break;
   int texel=node*2;
   vec4 lo=texelFetch(serviceDamageTree,ivec2(texel%serviceTreeWidth,texel/serviceTreeWidth),0);
   vec4 hi=texelFetch(serviceDamageTree,ivec2((texel+1)%serviceTreeWidth,(texel+1)/serviceTreeWidth),0);
   bool inside=all(greaterThanEqual(p,lo.xyz))&&all(lessThanEqual(p,hi.xyz));
   if(inside&&lo.w>=0.0){wear=max(wear,lo.w);if(wear>=0.999)return wear;}
   node=inside&&lo.w<0.0?node+1:int(hi.w);
  }
  return wear;
 }
 `+shader.fragmentShader.replace('#include <clipping_planes_fragment>','#include <clipping_planes_fragment>\nfloat serviceWear=serviceWearAt(vServiceWorld);if(serviceWear>=0.999)discard;')
 .replace('#include <color_fragment>','#include <color_fragment>\nfloat serviceGrain=0.83+0.17*sin(vServiceWorld.x*31.0+sin(vServiceWorld.y*27.0)*2.0+vServiceWorld.z*19.0);diffuseColor.rgb*=mix(vec3(1.0),vec3(0.52,0.48,0.44)*serviceGrain,serviceWear);');
}

export class ServiceModelDamage{
 constructor(model,name,clearances=[],{selectMesh=()=>true,zoneBuilder=null}={}){
  this.model=model;this.name=name;this.clearances=clearances;this.zones=[];this.zoneBuilder=zoneBuilder;
  this.bindings=[];this.materials=new Map();this.meshes=[];this.disposed=false;
  this.uniforms={serviceZoneCount:{value:0},serviceNodeCount:{value:0},serviceTreeWidth:{value:2},serviceDamageTree:{value:null}};
  const uniforms=this.uniforms;
  model.traverse(o=>{
   if(!o.isMesh||!selectMesh(o))return;this.meshes.push(o);
   const original=o.material;
   const clone=m=>{
    if(!m)return m;if(this.materials.has(m))return this.materials.get(m);
    const copy=m.clone(),before=m.onBeforeCompile,cache=m.customProgramCacheKey();
    copy.side=THREE.DoubleSide;
    copy.onBeforeCompile=function(shader,renderer){before.call(this,shader,renderer);patchServiceDamageShader(shader,uniforms);};
    copy.customProgramCacheKey=()=>cache+'|service-local-damage-bvh-v2';copy.needsUpdate=true;
    this.materials.set(m,copy);return copy;
   };
   o.material=Array.isArray(original)?original.map(clone):clone(original);
   this.bindings.push({mesh:o,original,assigned:o.material});
  });
  model.updateWorldMatrix(true,true);this.box=new THREE.Box3().setFromObject(model);
  this.update([]);
 }
 update(parts){
  if(this.disposed)return;
  const zones=[...this.clearances,...(this.zoneBuilder?this.zoneBuilder(parts):serviceDamageZones(this.name,parts,this.box))];
  const key=JSON.stringify(zones.map(z=>[z.min,z.max,z.wear]));if(key===this.key)return;this.key=key;this.zones=zones;this.version=(this.version||0)+1;
  const tree=buildServiceDamageTree(zones),old=this.uniforms.serviceDamageTree.value;
  let texture=old;
  if(!texture||texture.image.width!==tree.width||texture.image.height!==tree.height){
   texture=new THREE.DataTexture(tree.data,tree.width,tree.height,THREE.RGBAFormat,THREE.FloatType);
   texture.name='Service damage spatial tree';texture.minFilter=texture.magFilter=THREE.NearestFilter;
   texture.generateMipmaps=false;texture.colorSpace=THREE.NoColorSpace;
   this.uniforms.serviceDamageTree.value=texture;old?.dispose();
  }else texture.image.data=tree.data;
  texture.needsUpdate=true;this.tree=tree;
  this.uniforms.serviceZoneCount.value=zones.length;this.uniforms.serviceNodeCount.value=tree.count;this.uniforms.serviceTreeWidth.value=tree.width;
 }
 intact(point){return serviceDamageTreeWear(this.tree,point)<.999;}
 dispose(){
  if(this.disposed)return;this.disposed=true;
  this.uniforms.serviceDamageTree.value?.dispose();this.uniforms.serviceDamageTree.value=null;
  for(const {mesh,original,assigned} of this.bindings)if(mesh.material===assigned)mesh.material=original;
  for(const material of this.materials.values())material.dispose();
  this.bindings=[];this.materials.clear();this.meshes=[];
 }
}

// Transient fragments use the same local destruction event as the collision
// removal. One instanced draw, at most 80 fragments, and no work while idle.
// Their landing heights come from surviving measured pieces on that storey.
export class ServiceDamageDebris{
 constructor(scene){this.scene=scene;this.items=[];this.mesh=null;this.capacity=80;this.matrix=new THREE.Matrix4();this.quaternion=new THREE.Quaternion();}
 spawn(part,supports=[]){
  if(this.items.length>=this.capacity)return;
  if(!this.mesh){
   this.mesh=new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1,0),new THREE.MeshStandardMaterial({color:0xb5aca3,roughness:.96}),this.capacity);
   this.mesh.name='Service damage fragments';this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);this.mesh.frustumCulled=false;
   this.mesh.count=0;this.scene.add(this.mesh);
  }
  const pieces=part.pieces?.length?part.pieces:[part];
  for(let i=0;i<5&&this.items.length<this.capacity;i++){
   const [b,s]=pieces[Math.floor(i*pieces.length/5)].bounds,r=.08+Math.random()*.13;
   const position=new THREE.Vector3(...b.map((v,j)=>v+s[j]*(.15+Math.random()*.7)));
   let floor=0;
   for(const support of supports){
    if(!support.solid||(support.hp??100)<=0)continue;
    for(const {bounds:[p,t]} of support.pieces?.length?support.pieces:[support]){
     const top=p[1]+t[1];
     if(top<=position.y+.001&&top>floor&&position.x>=p[0]&&position.x<=p[0]+t[0]&&position.z>=p[2]&&position.z<=p[2]+t[2])floor=top;
    }
   }
   this.items.push({id:part.id,position,velocity:new THREE.Vector3((Math.random()-.5)*1.8,Math.random()*1.2,(Math.random()-.5)*1.8),
    rotation:new THREE.Euler(Math.random()*3,Math.random()*3,0),scale:new THREE.Vector3(r,r*.75,r*.8),r,floor,age:0});
  }
  this.update();
 }
 update(){
  if(!this.mesh)return;this.mesh.count=this.items.length;
  this.items.forEach((e,i)=>{this.quaternion.setFromEuler(e.rotation);this.matrix.compose(e.position,this.quaternion,e.scale);this.mesh.setMatrixAt(i,this.matrix);});
  this.mesh.instanceMatrix.needsUpdate=true;
 }
 step(dt){
  if(!this.items.length)return;
  for(let i=this.items.length-1;i>=0;i--){
   const e=this.items[i];e.age+=dt;e.velocity.y-=9.81*dt;e.position.addScaledVector(e.velocity,dt);e.rotation.x+=dt*2;
   if(e.position.y<e.floor+e.r*.65){e.position.y=e.floor+e.r*.65;e.velocity.y=Math.max(0,-e.velocity.y*.23);e.velocity.x*=.6;e.velocity.z*=.6;}
   if(e.age>7)this.items.splice(i,1);
  }
  this.update();
 }
 repair(id){const count=this.items.length;this.items=this.items.filter(e=>e.id!==id);if(count!==this.items.length)this.update();}
 dispose(){this.items=[];if(this.mesh){this.mesh.removeFromParent();this.mesh.geometry.dispose();this.mesh.material.dispose();this.mesh.dispose();this.mesh=null;}}
}
