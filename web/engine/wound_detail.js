import * as THREE from 'three';

// A stable weave, uneven absorption and a small split across the grain.
// Generate these limited-size maps once, never during an animation frame.
const materials=new Map();
const clamp=x=>Math.min(1,Math.max(0,x));
function noiseField(rand){
 const grid=Float32Array.from({length:4096},()=>rand()-.5);
 const at=(x,y)=>grid[(x&63)+(y&63)*64];
 return (x,y)=>{
  const i=Math.floor(x),j=Math.floor(y),u=x-i,v=y-j;
  return (at(i,j)*(1-u)+at(i+1,j)*u)*(1-v)+(at(i,j+1)*(1-u)+at(i+1,j+1)*u)*v;
 };
}
export function impactStainMaterial(kind,variant=0){
 const key=kind+'-'+variant;
 if(materials.has(key))return materials.get(key);
 const n=96,pixels=new Uint8Array(n*n*4);
 let seed=8735+variant*1921;
 const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
 const noise=noiseField(rand);
 const slant=[.38,-.72,.1][variant],lean=[-.21,.17,-.03][variant];
 for(let j=0;j<n;j++)for(let i=0;i<n;i++){
  const u=(i+.5)/n*2-1,v=(j+.5)/n*2-1,off=4*(j*n+i);
  const grain=rand()-.5,warp=noise(i*.093,j*.076),weft=noise(i*.28,j*.22);
  const thread=(i%3===0?1:0)+(j%3===0?1:0);
  const x=u+lean*v+.16*warp,y=v+.09+.09*weft;
  const r=Math.hypot(x*(variant===1?1.26:1),y*(variant===2?1.12:.9));
  const irregular=.24*warp+.17*weft+.072*grain;
  const density=clamp(1.13-r+.16*grain-.055*thread);
  let red,green,blue,alpha;
  if(kind==='bruise'){
   // Soft muted discolouration for blunt contact.
   alpha=clamp((.71+irregular-r)*1.7)*.57;
   red=149-72*density;green=91-55*density;blue=79-23*density;
  }else if(kind==='blast'){
   alpha=clamp((.62+irregular-r)*3.2)*(.72+grain*.35);
   red=98-75*density;green=86-69*density;blue=74-51*density;
  }else{
   // Liquid wicks further along individual threads. A thin diffuse fringe
   // lets the original jacket colour and shading remain visible.
   const wick=noise(i*.39,j*.038),cross=noise(i*.043,j*.37);
   const absorb=.4-r+irregular+.11*wick+.08*cross;
   const seep=clamp(.24+absorb*4.4);
   const veil=clamp(.27+absorb*1.6);
   alpha=.67*seep+.25*veil;
   const trail=Math.abs(u+lean*v*.46+.06*warp+.013*grain);
   if(v<-.16){
    const lower=[.82,.61,.71][variant];
    alpha=Math.max(alpha,clamp((.077+wick*.14-trail)*12)*clamp((lower+v+.09*weft)*6)*.66);
   }
   const shade=clamp(.38*seep+.46*veil+.1*grain+.22*weft-.045*thread);
   red=131-70*shade;green=45-34*shade;blue=36-21*shade;
   // Small recessed seam and a raised frayed edge with a local shadow.
   const split=v-slant*u-.037*weft+.021*grain;
   const rim=Math.hypot(u*1.25,split*2.35)+.052*warp+.035*grain;
   if(rim<.19){
    const inside=clamp((.124-rim)*54);
    const lit=split<0?105+82*weft+34*grain:43+39*grain;
    red=lit*(1-inside)+14*inside;green=red*.77;blue=red*.69;
    alpha=.84+.16*inside;
   }
   const fold=Math.abs(v-slant*u*.76-.045*warp);
   if(rim>.19&&fold<.13&&Math.abs(u)<.65){
    const weight=clamp((.65-Math.abs(u))*2.4)*clamp((.13-fold)*8);
    if(split<0){red+=42*weight;green+=25*weight;blue+=19*weight;}
    else{red*=1-.28*weight;alpha+=.16*weight;}
   }
  }
  pixels[off]=red;pixels[off+1]=green;pixels[off+2]=blue;
  pixels[off+3]=255*clamp(alpha)*clamp((.97-Math.max(Math.abs(u),Math.abs(v)))*22);
 }
 const map=new THREE.DataTexture(pixels,n,n);
 map.colorSpace=THREE.SRGBColorSpace;map.generateMipmaps=true;
 map.minFilter=THREE.LinearMipmapLinearFilter;map.magFilter=THREE.LinearFilter;map.needsUpdate=true;
 const material=new THREE.MeshLambertMaterial({map,transparent:true,depthWrite:false,alphaTest:.016,
  polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2,side:THREE.DoubleSide});
 material.forceSinglePass=true;materials.set(key,material);return material;
}
export function woundAppearance(w){
 const kind=w.kind==='blast'?'blast':w.kind==='bruise'||w.zone==='head'?'bruise':'shot';
 const size=w.zone==='head'?.111:kind==='blast'?.36:kind==='bruise'?.18:w.weapon==='shotgun'?.14:.109;
 const variant=kind==='shot'?Math.abs(w.id-1)%3:0;
 return {kind,size,variant};
}
function region(label,zone){
 if(!label||!/^(Body|Hair|Outfit_|Skin_|Shoes|Top_|Trousers)/.test(label))return true;
 if(zone==='head')return label==='Body';
 if(zone==='left-leg'||zone==='right-leg')return /^(Outfit_|Shoes|Trousers)/.test(label);
 return /^(Outfit_|Top_)/.test(label);
}
// Rocketbox disables avatar raycasting for normal gameplay. Sample just the
// visible garment in actor coordinates. A missed capsule edge is projected
// onto the nearest facing triangle instead of painting a floating quad.
const pts=[],mapped=new Int32Array(4096);
function project(mesh,rootInverse,query,dir,radius){
 const source=mesh.geometry,attrs=source.attributes,count=attrs.position.count;
 if(!mesh.isSkinnedMesh||count>mapped.length||!attrs.normal||!attrs.skinWeight||!attrs.skinIndex)return null;
 mesh.updateMatrixWorld(true);
 const transform=new THREE.Matrix4().multiplyMatrices(rootInverse,mesh.matrixWorld);
 const a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3();
 for(let i=0;i<count;i++)mesh.getVertexPosition(i,pts[i]??=new THREE.Vector3()).applyMatrix4(transform);
 const index=source.index?.array,n=index?.length??count,ray=new THREE.Ray(query.clone().addScaledVector(dir,-.48),dir);
 const tri=new THREE.Triangle(a,b,c),p=new THREE.Vector3(),normal=new THREE.Vector3(),origin=new THREE.Vector3();
 let best=Infinity,found=false;
 const selected=[];
 for(let i=0;i<n;i+=3){
  const ia=index?index[i]:i,ib=index?index[i+1]:i+1,ic=index?index[i+2]:i+2;
  tri.set(pts[ia],pts[ib],pts[ic]);
  if(Math.max(a.y,b.y,c.y)<query.y-.44||Math.min(a.y,b.y,c.y)>query.y+.44)continue;
  tri.getNormal(normal);
  if(normal.dot(dir)>-.01)continue;
  tri.closestPointToPoint(query,p);
  const distance=p.distanceToSquared(query);
  if(distance>.36)continue;
  selected.push(ia,ib,ic);
  const hit=ray.intersectTriangle(a,b,c,false,p);
  const score=hit?ray.origin.distanceToSquared(p):1+distance;
  if(score<best){
   if(!hit)tri.closestPointToPoint(query,p);
   origin.copy(p);best=score;found=true;
  }
 }
 if(!found||origin.distanceToSquared(query)>.16)return null;
 const x=dir.clone().cross(Math.abs(dir.y)>.9?new THREE.Vector3(0,0,1):new THREE.Vector3(0,1,0)).normalize();
 const y=x.clone().cross(dir).normalize();
 // Copy only the affected triangles, including authored skin weights. This
 // follows the shoulder, spine or knee across every subsequent animation.
 const positions=[],normals=[],bones=[],weights=[],uv=[],faces=[];
 mapped.fill(-1,0,count);
 for(let i=0;i<selected.length;i+=3){
  tri.set(pts[selected[i]],pts[selected[i+1]],pts[selected[i+2]]);
  tri.closestPointToPoint(origin,p);
  if(p.distanceToSquared(origin)>radius*radius*.5)continue;
  for(let k=i;k<i+3;k++){
   const j=selected[k];
   if(mapped[j]>=0){faces.push(mapped[j]);continue;}
   mapped[j]=positions.length/3;faces.push(mapped[j]);p.copy(pts[j]).sub(origin);
   uv.push(.5+p.dot(x)/radius,.5+p.dot(y)/radius);
   for(let d=0;d<3;d++){
    positions.push(attrs.position.getComponent(j,d));normals.push(attrs.normal.getComponent(j,d));
   }
   for(let d=0;d<4;d++){
    bones.push(attrs.skinIndex.getComponent(j,d));weights.push(attrs.skinWeight.getComponent(j,d));
   }
  }
 }
 if(!positions.length)return null;
 const geometry=new THREE.BufferGeometry();geometry.setIndex(faces);
 geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
 geometry.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
 geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
 geometry.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(bones,4));
 geometry.setAttribute('skinWeight',new THREE.Float32BufferAttribute(weights,4));
 return {geometry,best};
}
export function skinnedWound(root,w,dir){
 const parts=root.userData.realistic?.parts;
 if(!parts)return null;
 const {size,kind,variant}=woundAppearance(w),point=new THREE.Vector3(...w.point);
 const inverse=root.matrixWorld.clone().invert();
 let mark=null,score=Infinity,source=null;
 for(const {mesh,label} of parts){
  if(!mesh.visible||!region(label,w.zone))continue;
  const patch=project(mesh,inverse,point,dir,size);
  if(!patch)continue;
  if(patch.best>=score){patch.geometry.dispose();continue;}
  mark?.dispose();mark=patch.geometry;score=patch.best;source=mesh;
 }
 if(!mark)return null;
 const result=new THREE.SkinnedMesh(mark,impactStainMaterial(kind,variant));
 result.frustumCulled=false;result.bindMode=source.bindMode;
 result.bind(source.skeleton,source.bindMatrix);
 result.userData.ownedGeometry=true;
 source.add(result);return result;
}
