import * as THREE from 'three';
import {CurvedImpacts} from './curved_impact.js';
import {cutExterior,cutRestaurant,exposedCore} from './harbor_fracture.js';
import {startCollapse} from './collapse.js';
import {burnedPlot} from './village_damage.js';

// Remain batched with the original block. Only retain the affected portion
// of a GPU buffer, and only on first impact or when switching to a GLB.
function remember(attribute,begin,end){
 const stride=attribute.itemSize,offset=begin*stride;
 const original=attribute.array.slice(offset,end*stride);
 return ()=>{
  attribute.array.set(original,offset);
  attribute.needsUpdate=true;
 };
}

export function recordPart(batch,key,site,build){
 const start=batch.pos.length/3,trim=batch.trim.length,leaves=batch.canopy.length;
 build();
 const part={key,site,hp:100,masked:false,start,end:batch.pos.length/3,
  instances:[[trim,batch.trim.length],[leaves,batch.canopy.length]]};
 batch.parts.push(part);
 return part;
}

function instanceRange(mesh,a,b){
 const matrices=mesh.instanceMatrix,colors=mesh.instanceColor;
 const reset=remember(matrices,a,b),repaint=remember(colors,a,b);
 return (hp,masked)=>{
  reset();repaint();
  for(let i=a;i<b;i++){
   if(masked||hp===0)matrices.array[i*16+13]=-1000;
   else if(hp<100){
    const dark=1-(100-hp)*(.004+.005*(i%7)/6);
    for(let j=0;j<3;j++)colors.array[i*3+j]*=dark;
   }
  }
 };
}

function facadeRange(geometry,a,b){
 const {position,color,uv1}=geometry.attributes;
 const restore=[position,color,uv1].map(attr=>remember(attr,a,b));
 return (hp,masked=false)=>{
  for(const reset of restore)reset();
  if(masked){for(let i=a;i<b;i++)position.setY(i,-1000);position.needsUpdate=true;return;}
  if(hp===100)return;
  for(let i=a;i<b;i++){
   // Panel-sized patches of blackened cladding and failed windows.
   const char=(Math.imul(i>>2,2654435761)>>>0)/4294967296;
   const dark=1-(1-hp*.01)*(.47+.51*char);
   for(let j=0;j<3;j++)color.array[3*i+j]*=dark;
   if(hp<100*char)uv1.setXY(i,.0625,.1875);
   if(!hp)position.setY(i,-1000);
  }
 };
}

function restoreSurface(part,keepDetail=false){
 part.undoExterior?.();part.undoExterior=null;
 if(!keepDetail){
  part.undoRestaurant?.();part.undoRestaurant=null;
 }
}

function paint(part,keepDetail=false){
 restoreSurface(part,keepDetail);
 if(!part.painters){
  const {group,start,end,instances}=part;
  part.painters=[];
  if(start<end)part.painters.push(facadeRange(group.children[0].geometry,start,end));
  instances.forEach(([a,b],i)=>{
   if(a<b)part.painters.push(instanceRange(group.children[i+1],a,b));
  });
 }
 const cuts=part.fracture?.cuts;
 // Keep the remaining facade recognisable around a local breach.
 const hp=cuts?.length?Math.max(part.hp,74):part.hp;
 for(const apply of part.painters)apply(hp,part.masked);
 if(cuts?.length){
  if(part.masked&&part.detail)part.undoRestaurant??=cutRestaurant(part.detail,cuts);
  else part.undoExterior=cutExterior(part,cuts);
 }
}

export function showDetail(parts,shown){
 for(const part of parts){
  if(part.masked===shown)continue;
  // Keep the already clipped restaurant while it is out of range.
  // Show/hide only the simple proxy on repeated crossings of the LOD.
  part.masked=shown;paint(part,true);part.syncImpact?.();
 }
}

// A single debris draw for all broken street fixtures per block. Coordinates
// seed the rubble so reconnecting players see the same layout.
function debris(parts,cube,material,impacts){
 const pieces=[],o=new THREE.Object3D();
 for(const part of parts){
  const {key,site,hp}=part;
  if(hp||site.w)continue;
  const {x,z}=site,tree=key.startsWith('harbor-tree:');
  let seed=Math.floor(x*713+z*381);
  const next=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)>>>8)/16777216;
  const palette=tree?[0x503b28,0x806340,0x59613e]:[0x4c575c,0x443b32,0x9d7550];
  const count=tree?7:5;
  for(let i=0;i<count;i++){
   const u=next()-.5,v=next()-.5,r=next(),beam=i%5===0;
   const size=tree ? .24+r*.28:.09+r*.22;
   const height=.055+.064*r;
   o.position.set(x+u*1.7,.025+height*.4,z+v*1.5);
   o.scale.set(size*(beam?1.9:1),height,beam ? .11:size*(.36+next()*.41));
   o.rotation.set((next()-.5)*.51,next()*6.28,(next()-.5)*.35);
   o.updateMatrix();
   pieces.push([o.matrix.clone(),palette[i%palette.length],impacts?.has(part)]);
  }
 }
 if(!pieces.length)return null;
 const mesh=new THREE.InstancedMesh(cube,material,pieces.length),color=new THREE.Color();
 mesh.name='Hafentrümmer';mesh.receiveShadow=mesh.castShadow=true;
 const heights=impacts?new Float32Array(pieces.length):null;
 pieces.forEach(([matrix,tint,active],i)=>{
  mesh.setMatrixAt(i,matrix);mesh.setColorAt(i,color.setHex(tint));
  if(active)heights[i]=matrix.elements[13];
 });
 if(heights)mesh.userData.heights=heights;
 return mesh;
}

export function harborDamage(root,blocks,cube,material){
 let initialized=false;
 const impacts=new CurvedImpacts();
 for(const {parts} of blocks)for(const part of parts){
  if(part.site.w)continue;
  part.syncImpact=()=>{
   if(part.masked||!part.hp||!part.fracture?.point){impacts.delete(part.key);return;}
   const sources=[];
   if(part.start<part.end)sources.push({mesh:part.group.children[0],start:part.start,end:part.end,first:part.start*1.5,last:part.end*1.5});
   part.instances.forEach(([a,b],j)=>{
    for(let i=a;i<b&&sources.length<80;i++)sources.push({mesh:part.group.children[j+1],instance:i});
   });
   const size=part.site.kind==='lamp'?.095:part.site.kind==='hydrant'?.14:part.site.kind==='bin'?.19:.16;
   impacts.set(part.key,part.group,sources,part.fracture,part.hp,size);
  };
 }
 const falling=new Set(),plots=new Map(),moving=new Map();
 let observer=null;
 function stopCollapse(part){
  moving.get(part)?.dispose();moving.delete(part);
 }
 root.userData.clearDamage=()=>{
  for(const plot of plots.values())plot.dispose();
  for(const {parts} of blocks)for(const part of parts){
   stopCollapse(part);restoreSurface(part);part.clearCore?.();
  }
  plots.clear();falling.clear();impacts.clear();
 };
 root.userData.setDamage=(damage={},fractures={})=>{
  let dirty=false;
  for(const block of blocks){
   const {group,parts}=block;
   let changed=false,impacts=null;
   for(const part of parts){
    const hp=damage[part.key]??100;
    const fracture=hp>0?fractures[part.key]:null;
    const before=part.fracture?.cuts||[],cuts=fracture?.cuts||[];
    if(!before.length&&!cuts.length&&hp===part.hp&&JSON.stringify(fracture?.point)===JSON.stringify(part.fracture?.point))continue;
    // Small arms can lower HP without changing the existing holes. Avoid
    // re-clipping a GLB, allocating rubble and uploading buffers every shot.
    if(before.length&&before.length===cuts.length&&JSON.stringify(before)===JSON.stringify(cuts)){
     dirty ||= hp!==part.hp;part.hp=hp;part.fracture=fracture;continue;
    }
    dirty=true;
    const animate=initialized&&group.visible&&root.visible;
    if(part.site.w){
     const {x,z,w,d,h}=part.site,point=fracture?.point||part.fracture?.point;
     // The first new box is the crater. Only additional boxes are
     // losses of support, even if the crater itself clips the roofline.
     const onlyCuts=part.site.roundBands?[]:cuts.slice(before.length+1);
     if(!hp||hp===100)stopCollapse(part);
     if(animate&&observer&&Math.hypot(observer.x-x,observer.z-z)<92&&
        (!hp||onlyCuts.length)&&moving.size<3){
      stopCollapse(part);
      restoreSurface(part);
      const effect=startCollapse({...part,point,cuts:before,onlyCuts:hp?onlyCuts:undefined});
      effect.at=performance.now();moving.set(part,effect);
     }
     if(!hp){
      const plot=burnedPlot({id:part.key,bounds:[[x-w/2,.035,z-d/2],[w,h,d]]},animate&&!moving.has(part));
      group.add(plot.root);plots.set(part,plot);
      if(animate&&!moving.has(part))plot.start=performance.now();
     }else if(!part.hp){
      plots.get(part).dispose();plots.delete(part);
     }
     part.clearCore?.();part.clearCore=cuts.length?exposedCore(part,cuts):null;
     part.fracture=fracture;
    }else{
     if(!hp&&animate)(impacts??=new Set()).add(part);
     if(!part.hp||!hp)changed=true;
    }
    part.fracture=fracture;part.hp=hp;paint(part);part.syncImpact?.();
   }
   if(!changed)continue;
   if(block.fragments){
    falling.delete(block.fragments);
    block.fragments.removeFromParent();block.fragments.dispose();
   }
   const mesh=block.fragments=debris(parts,cube,material,impacts);
   if(!mesh)continue;
   group.add(mesh);
   if(impacts){
    mesh.userData.start=performance.now();falling.add(mesh);
   }
  }
  initialized=true;
  if(dirty)root.userData.details?.setDamage();
 };
 return player=>{
  observer=player;
  if(!falling.size&&!plots.size&&!moving.size)return;
  const now=performance.now();
  for(const [part,effect] of moving){
   if(!effect.step((now-effect.at)*.001))stopCollapse(part);
   else effect.at=now;
  }
  for(const plot of plots.values()){
   if(plot.start===undefined)continue;
   plot.step((now-plot.start)*.001);
   plot.start=now;
  }
  for(const mesh of falling){
   const t=Math.min(1,(now-mesh.userData.start)/850);
   // Ballistic arcs. Each block remains one draw during the burst.
   for(let i=0;i<mesh.count;i++){
    const a=mesh.instanceMatrix.array,j=i*16+13;
    const h=mesh.userData.heights;
    if(!h[i])continue;
    const f=Math.min(1,t*(1+(i%7)*.13));
    a[j]=h[i]+3.54*f*(1-f);
   }
   mesh.instanceMatrix.needsUpdate=true;
   if(t===1)falling.delete(mesh);
  }
 };
}
