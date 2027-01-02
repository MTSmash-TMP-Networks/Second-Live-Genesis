import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import profiles from './round_objects.json' with { type: 'json' };
import {CurvedImpacts} from './curved_impact.js';
import {prepareImportedWorldModel} from './model_texture_loader.js';
import {recordPart,attachRestaurant} from './harbor_damage.js';
import {tintNativeStructure} from './structure_damage.js';
import {prepareShell} from './collapse.js';
import {snowSurface} from './street_finish.js';

// Built-in street furniture for layouts authored without the local pack.
function street(batch,{kind,x,z}){
 const steel=0x203b47,brass=0xc9a160,oak=0xab6742;
 const box=(u,y,v,w,h,d,c)=>batch.box(x+u,y+.02,z+v,w,h,d,c);
 const at=(a,h,r)=>[x+Math.sin(a)*r,h+.019,z+Math.cos(a)*r];
 // Close exposed shoulders only. Adjacent rings already meet, so interior
 // discs can be spent on the seating frames and recessed bin openings.
 const bands=profiles.harbor[kind];
 function band([lo,r,hi,s,n],color,index){
  const next=bands[index+1],aperture=kind==='bin'&&!next;
  for(let i=0;i<n;i++){
   const a=2*Math.PI*i/n,b=2*Math.PI*(i+1)/n;
   batch.face(at(a,lo,r),at(b,lo,r),at(b,hi,s),at(a,hi,s),56,color);
   if(aperture){
    batch.face(at(a,hi,.19),at(a,hi,s),at(b,hi,s),at(b,hi,.19),56,color);
    batch.face(at(a,.61,.19),at(a,hi,.19),at(b,hi,.19),at(b,.61,.19),56,steel,.48);
    batch.face(at(a,.61,0),at(a,.61,.19),at(b,.61,.19),at(b,.61,0),56,steel,.28);
   }else if(!next||next[1]!==s){
    const inner=next?.[1]??0;
    batch.face(at(a,hi,inner),at(a,hi,s),at(b,hi,s),at(b,hi,inner),56,color);
   }
  }
 }
 if(kind==='shelter'){
  for(const s of [-1,1]){
   for(const v of [-.64,.91])box(1.72*s,1.12,v,.09,2.24,.09,steel);
   box(1.72*s,1.3,.14,.08,1.68,1.46,0x597682);
   box(1.72*s,.23,.14,.12,.44,1.57,steel);
  }
  box(0,2.29,0,3.66,.19,2.28,steel);
  box(0,2.21,-1.15,3.66,.07,.05,brass);
  box(0,2.41,0,3.55,.09,2.18,0x6a8390);
  box(0,1.39,.94,3.42,1.6,.09,0x74939b);
  for(const u of [-1,0,1])box(u,1.35,.86,.06,1.8,.08,steel);
  for(let j=0;j<4;j++)box(0,.517,.534+j*.111,3.26,.072,.097,j%2?oak:0xa86138);
  for(const height of [.74,.921])box(0,height,.83,3.26,.153,.074,oak);
  for(const u of [-1.4,1.4])box(u,.24,.71,.12,.48,.4,steel);
  for(const side of [-1,1])box(1.72*side,1.21,.14,.085,.081,1.47,brass);
 }else if(kind==='bench'){
  for(const u of [-.78,.78]){
   box(u,.229,0,.068,.418,.73,steel);
   box(u,.684,.428,.067,.65,.056,steel);
   box(u,.576,-.207,.044,.314,.044,steel);
   box(u,.737,.054,.072,.044,.603,steel);
   box(u,.028,0,.108,.056,.758,steel);
  }
  for(let i=0;i<5;i++)box(0,i===0?.464:.48,-.41+i*.17,1.9,.083,.15,i%2?0xa66038:oak);
  for(const y of [.677,.812,.947])box(0,y,.371,1.9,.115,.07,oak);
 }else if(kind==='lamp'){
  bands.forEach((b,i)=>band(b,i===5?0xffe6aa:i===3?brass:steel,i));
 }else if(kind==='bin'){
  bands.forEach((b,i)=>band(b,i===2?brass:steel,i));
 }else if(kind==='hydrant'){
  bands.forEach((b,i)=>band(b,i===1||i===5?0x932423:0xb33e28,i));
  for(const side of [-1,1])box(side*.22,.699,0,.079,.153,.148,brass);
 }
}
function restaurant(batch,site){
 for(const [dx,y,dz,w,h,d] of site.parts){
  batch.box(site.x+dx+w/2,y+h/2,site.z+dz+d/2,w,h,d,y>3?0xb46a4b:h<2?0x764635:0xedd5ad);
 }
 batch.box(site.x,.025,site.z,site.w,.04,site.d,0xa38b72);
 for(let i=0;i<15;i++)batch.box(site.x+2.35+(i-7)*.32,3.23,site.z-9.83,.32,.27,1.06,i%2?0xf9dfba:0xa32622);
 for(const y of [5.36,8.88])for(const x of [-3.6,-1.2,1.2,3.6]){
  batch.box(site.x+x,y,site.z-10.3,1.54,2.04,.13,0x284452);
 }
}

// Choose once from the server layout. Imported objects keep their damage
// records, but never allocate a second set of geometry in the block.
export function detailRanges(batch,layout,site){
 const trees=layout.trees.filter(t=>t.detailed),items=layout.furniture||[];
 const slot=(kind,key,row,build)=>recordPart(batch,key,row,layout.models?.includes(kind)?null:build);
 return {
  site,
  pizzeria:[slot('pizzeria','harbor:'+layout.buildings.indexOf(site),site,()=>restaurant(batch,site))],
  tree:trees.map(t=>slot('tree','harbor-tree:'+layout.trees.indexOf(t),t,()=>batch.tree(t.x,t.z))),
  props:items.map((item,i)=>slot('props','harbor-street:'+i,item,()=>street(batch,item)))
 };
}

function disposeScene(scene){
 const geo=new Set(),mats=new Set(),maps=new Set();
 scene.traverse(n=>{
  if(!n.isMesh)return;
  geo.add(n.geometry);mats.add(n.material);
  if(n.isInstancedMesh)n.dispose();
 });
 for(const mat of mats){
  if(mat.map)maps.add(mat.map);
  if(mat.emissiveMap)maps.add(mat.emissiveMap);
  mat.dispose();
 }
 for(const tex of maps){tex.dispose();tex.image?.close?.();}
 for(const g of geo)g.dispose();
 scene.removeFromParent();
}

const versions={pizzeria:'a51cd6e71c61',tree:'9bf432c8aea5',props:'38e4e41077bb'};
export function harborDetails(group,slots,models,snow){
 const loader=new GLTFLoader(),sets=[];
 let stopped=false,loading=null;const errors=[];
 const impacts=new CurvedImpacts();
 function refresh(entry){
  if(entry.kind==='pizzeria'){
   const hp=slots.pizzeria[0].hp;
   tintNativeStructure(entry.root,slots.pizzeria[0].fracture?.cuts?.length?Math.max(hp,78):hp);
   entry.root.visible=hp>0;
  }
  for(const {mesh,rows,baseline} of entry.batches){
   for(let i=0;i<rows.length;i++){
    const hp=rows[i].hp,j=i*16+13;
    mesh.instanceMatrix.array[j]=hp?baseline[i]:-1000;
    mesh.setColorAt(i,shade.setScalar(.2+hp*.008));
   }
   mesh.instanceMatrix.needsUpdate=mesh.instanceColor.needsUpdate=true;
  }
  if(entry.kind!=='pizzeria'){
   // Resolve the impact against the affected original instance.
   const rows=entry.kind==='tree'?slots.tree:slots.props;
   for(const part of rows){
    if(!part.hp||!part.fracture?.point){impacts.delete(part.key);continue;}
    const sources=entry.batches.flatMap(({mesh,rows})=>{
     const instance=rows.indexOf(part);return instance<0?[]:[{mesh,instance}];
    });
    impacts.set(part.key,entry.root,sources,part.fracture,part.hp,part.site.kind==='lamp'?.095:.18);
   }
  }
 }
 const shade=new THREE.Color();
 const controller=new AbortController();
 async function load(kind){
  const res=await fetch('/assets/polyhaven/harbor/'+kind+'.glb?v='+versions[kind],{signal:controller.signal});
  if(!res.ok)throw Error(kind+' '+res.status);
  const {scene}=await loader.parseAsync(await res.arrayBuffer(),'');
  if(stopped){disposeScene(scene);return;}
  const root=new THREE.Group(),site=slots.site;
  const entry={kind,root,lights:[],batches:[]};
  root.name='Hafen · '+kind;
  if(kind==='pizzeria'){
   scene.position.set(site.x,.027,site.z);
   root.add(scene);
   entry.inside=scene.getObjectByName('inside');
   scene.traverse(n=>{
    if(!n.isMesh)return;
    n.receiveShadow=true;n.castShadow=n.name==='shell';
    if(n.name==='shell'){
     // Partition the pristine shell once, before the first index cut.
     prepareShell(n.geometry);snowSurface(n.material,snow);
    }
    if(n.name==='windows'){n.material.depthWrite=false;n.material.forceSinglePass=true;}
    if(n.name==='lights'||n.name==='inside'){
     n.material.emissiveMap=n.material.map;n.material.emissive.setHex(0xffebcf);
     entry.lights.push(n);
    }
   });
  }else{
   // Models are grounded, with transforms already baked in metres.
   for(const model of scene.children){
    const rows=kind==='tree'?slots.tree:slots.props.filter(r=>r.site.kind===model.name);
    if(!rows.length)continue;
    model.traverse(part=>{
     if(!part.isMesh)return;
     const mesh=new THREE.InstancedMesh(part.geometry,part.material,rows.length);
     mesh.name=model.name;
     const p=new THREE.Object3D();
     // The vendor baked a diagonal layout into the street collection.
     // Unrotate in mesh space before applying non-uniform metre scales.
     const align=new THREE.Matrix4().makeRotationY(model.name==='shelter' ? .2981584 : model.name==='bench' ? -.16 : 0);
     rows.forEach(({site:{x,z,scale}},i)=>{
      p.position.set(x,.019,z);
      if(kind==='tree'){
       p.rotation.y=x*3.4;p.scale.setScalar(.91+.034*i);
      }else{
       p.rotation.y=Math.PI;p.scale.set(...scale);
      }
      p.updateMatrix();mesh.setMatrixAt(i,p.matrix.multiply(align));
     });
     mesh.castShadow=!mesh.material.transparent;mesh.receiveShadow=true;
     if(mesh.material.transparent){mesh.material.depthWrite=false;mesh.material.forceSinglePass=true;}
     else snowSurface(mesh.material,snow,kind==='tree'?'leaf':'ground');
     mesh.setColorAt(0,shade.setScalar(1)); // Compile the damage colour variant.
     mesh.computeBoundingSphere();root.add(mesh);
     entry.batches.push({mesh,rows,baseline:rows.map((_,i)=>mesh.instanceMatrix.array[i*16+13])});
    });
   }
  }
  await prepareImportedWorldModel(root,group,()=>!stopped);
  if(stopped){disposeScene(root);return;}
  if(kind==='pizzeria')attachRestaurant(slots.pizzeria[0],root);
  refresh(entry);
  sets.push(entry);group.add(root);
 }
 function prepare(){
  if(!loading){
   loading=(async()=>{
    for(const key of Object.keys(versions)){
     if(stopped||!models.includes(key))continue;
     try{await load(key);}catch(err){if(!stopped){errors.push(key+': '+err.message);console.warn('Hafenmodell',key,err.message);}}
    }
   })();
  }
  return loading.then(()=>{if(errors.length)throw Error(errors.join('; '));});
 }
 function update(day,p){
  const dist=Math.hypot(p.x-slots.site.x,p.z-slots.site.z);
  if(!loading&&group.visible)void prepare().catch(()=>{});
  for(const entry of sets){
   if(entry.root.visible&&entry.inside){
    entry.inside.visible=dist<38;
    for(const n of entry.lights){
     n.material.emissiveIntensity=slots.pizzeria[0].hp*.01*(n===entry.inside ? .16+.34*(1-day) : .24+.78*(1-day));
    }
   }
  }
 }
 return {update,prepare,setDamage(){for(const entry of sets)refresh(entry);},get ready(){return loading;},dispose(){
  stopped=true;controller.abort();impacts.clear();for(const {root} of sets)disposeScene(root);sets.length=0;
 }};
}
