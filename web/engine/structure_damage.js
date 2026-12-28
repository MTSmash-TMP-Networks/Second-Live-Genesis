import {collapseSections,setStructuralCuts,shedSections,stopSections} from './structure_fracture.js';
// Take one pristine colour copy on the first hit. Tint only the affected
// batch, even when the mixer, crane or other lots share the same material.
const pristine=new WeakMap();
export function tintStructure(root,hp=100,skipInstances=0){
 if(!root||(root.userData.structuralHp??100)===hp)return;
 root.userData.structuralHp=hp;
 const loss=1-hp*.01;
 root.traverse(node=>{
  if(!node.isMesh)return;
  const colors=node.instanceColor||node.geometry.attributes.color;
  if(!colors)return;
  if(!pristine.has(colors))pristine.set(colors,colors.array.slice());
  const src=pristine.get(colors),dst=colors.array;
  // Vary the soot from panel to panel. Skip both station aprons.
  for(let i=skipInstances*3;i<dst.length;i+=3){
   const soot=loss*(.51+.39*((Math.imul(i,2654435761)>>>0)/4294967296));
   dst[i]=src[i]*(1-soot);dst[i+1]=src[i+1]*(1-1.04*soot);dst[i+2]=src[i+2]*(1-1.09*soot);
  }
  colors.needsUpdate=true;
  if(!loss)pristine.delete(colors);
 });
}

// The native cabin and concrete frame use textured materials, shared with
// their asset caches. Restore these before unmounting a damaged clone.
export function tintNativeStructure(root,hp=100){
 if((root.userData.structuralHp??100)===hp)return;
 root.userData.structuralHp=hp;
 root.visible=hp>0;
 root.traverse(node=>{
  if(!node.isMesh)return;
  for(const material of Array.isArray(node.material)?node.material:[node.material]){
   const color=material.color;
   if(!color)continue;
   if(!pristine.has(color))pristine.set(color,color.clone());
   color.copy(pristine.get(color));
   if(hp===100)pristine.delete(color);
   else color.multiplyScalar(.22+.0078*hp);
  }
 });
}

// Physical damage and fire share a single shell. Either packet may arrive
// first. Both must be repaired before the aprons gain their building again.
export function syncStationDamage(station){
 const {model,root,hp=100,ruined}=station;
 if(!model)return;
 const collapsed=!!ruined||hp===0;
 const fracture=collapsed?null:station.fracture;
 const count=fracture?.cuts?.length||0,key=station.structureKey;
 if(model.damageReady&&root.visible&&((collapsed&&!model.collapsed)||count>model.previousCuts)){
  if(collapsed){
   const batches=[];
   root.traverseVisible(mesh=>{
    if(mesh.isMesh)batches.push({mesh,start:mesh===model.exterior?model.apronCount:0});
   });
   const bounds=station.station.building||station.station.bounds;
   if(bounds&&!collapseSections(root,key,bounds,batches))shedSections(root,key,[bounds.flat()]);
  }else shedSections(root,key,fracture.cuts.slice(model.previousCuts),fracture.point);
 }else if(!collapsed&&hp===100)stopSections(root,key);
 model.damageReady=true;model.previousCuts=count;
 tintStructure(model.exterior,collapsed?100:count?Math.max(hp,72):hp,model.apronCount);
 setStructuralCuts(root,fracture,{skip:new Map([[model.exterior,model.apronCount]])});
 if(collapsed===!!model.collapsed)return;
 model.collapsed=collapsed;
 for(const node of root.children)node.visible=!collapsed||node===model.exterior;
 model.exterior.count=collapsed?model.apronCount:model.exterior.instanceMatrix.count;
}
