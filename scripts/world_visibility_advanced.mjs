import * as THREE from 'three';
import {PublicParks} from '../web/engine/public_parks.js';
import {VillageForest} from '../web/engine/village_landscape.js';
import {foliageCluster,quantizeFoliage} from '../web/engine/free_nature.js';
import {treeAtlas} from '../web/engine/tree_impostors.js';
import {bakedTrimSheet,trimCube,bakeFurnitureAmbient} from '../web/engine/baked_trim.js';
import {facadeOccluders,WorldOcclusion} from '../web/engine/world_occlusion.js';
import {buildHarbor} from '../web/engine/harbor.js';
import {plantSites,vegetationClearance} from '../web/engine/free_vegetation.js';
import {grassSampler,grassScales} from '../web/engine/grass_sites.js';
import layout from '../web/engine/harbor_layout.json';
import {check} from './world_visibility_math.mjs';

function promenadeClearance(harbor){
 // Isolate the paved strip from tree and building masks. A flat fixture
 // should permit grass on the entire adjoining meadow.
 const doc={half:150,south:450,step:2,heights:new Int16Array(151*301),harbor:layout,
  roads:[{width:8,points:[[112,244],[112,376]]},
   ...[244,288,332,376].map(z=>({width:8,points:[[-78,z],[112,z]]}))]};
 const blocked=vegetationClearance(doc),sample=grassSampler(doc,blocked);
 let vertices=0;
 harbor.traverse(node=>{
  if(!node.isMesh||node.isInstancedMesh)return;
  const p=node.geometry.attributes.position;
  for(let i=0;i<p.count;i++)if(p.getX(i)>112){
   check(blocked(p.getX(i),p.getZ(i)),'Unprotected promenade tile');
   vertices++;
  }
 });
 check(vertices>0&&!vegetationClearance({})(119.4,266),'Unexpected harbor mask outside district');
 for(const z of [244,251,266,288,310,332,354,376]){
  check(blocked(122.5,z)&&!blocked(123,z),'Promenade edge or meadow clearance');
 }
 for(const z of [266,310,354]){
  const ray=new THREE.Raycaster(new THREE.Vector3(117,.048,z),new THREE.Vector3(-1,0,0),0,.38);
  check(ray.intersectObject(harbor,true).length,'Visible soil between shoulder and paving');
 }
 const paved=(x,z)=>x>=116.65&&x<=122&&z>=244&&z<=376;
 check(!plantSites(doc).some(p=>paved(p.x,p.z)),'Wild plants on promenade');
 const matrices=new Float32Array(400*16),colors=new Float32Array(400*3);
 let meadow=0;
 for(const scale of grassScales){
  const size=4*scale;
  for(let tx=Math.floor(116.65/size);tx<126/size;tx++)for(let tz=Math.floor(244/size);tz<376/size;tz++){
   const count=sample(tx,tz,matrices,colors,scale);
   for(let i=0;i<count;i++){
    const x=matrices[16*i+12],z=matrices[16*i+14];
    check(!paved(x,z),'Grass on paved promenade at scale '+scale);
    if(x>=123&&x<126&&z>=244&&z<376)meadow++;
   }
  }
 }
 check(meadow===15*660,'Grass lost beside promenade');
 return {vertices,meadow};
}

function parkDetails(renderer){
 const group=new THREE.Group(),snow={value:0},view=new PublicParks(group,snow);
 const park={kind:'park',side:1,label:'Lindenpark',bounds:[[-5,0,-4],[10,.02,8]],
  paths:[[[-3,0,-.7],[5,.02,1.4]],[[0,0,-3],[1.3,.02,6]]],
  colliders:[{type:'sign',id:'park-sign',bounds:[[-4,0,-1],[.22,1.55,1.1]]}]};
 for(const side of [-1,1]){
  park.colliders.push({type:'sofa',side,id:'bench'+side,bounds:[[-side*2-.32,0,-1.08],[.64,.94,2.16]]},
   {type:'planter',id:'flowers'+side,bounds:[[-1.05,0,side*3-.42],[2.1,.45,.84]]});
 }
 const stop={kind:'transit-stop',side:1,label:'Ortsrand',paths:[],
  platform:{position:[7,0,1],board:[9,0,1],yaw:.18,destination:'Landpark'},
  colliders:[{type:'sign',id:'stop-sign',bounds:[[10,0,1],[.24,1.55,1.12]]}]};
 view.set([park,stop]);group.updateMatrixWorld(true);
 const batches=group.children[0].children.filter(m=>m.isInstancedMesh);
 const batch=key=>batches.find(m=>m.material===view.materials[key]);
 const petals=batch('flower'),leaves=batch('foliage'),boards=batch('wood');
 const triangles=batches.reduce((n,m)=>n+m.count*(m.geometry.index?.count??m.geometry.attributes.position.count)/3,0);
 check(batches.length<=9&&triangles<8200,'Park details over budget');
 check(boards.material.map?.generateMipmaps&&boards.geometry.attributes.position.count>24&&batch('metal').geometry instanceof THREE.CylinderGeometry,'Missing bevelled wood or tube frame');
 check(petals.geometry.attributes.color&&leaves.geometry.attributes.color&&petals.count===leaves.count,'Missing flower heads or leaves');
 const height=(x,z)=>new THREE.Raycaster(new THREE.Vector3(x,1.6,z),new THREE.Vector3(0,-1,0)).intersectObject(group,true)[0]?.point.y;
 for(const side of [-1,1]){
  const center=height(-side*2,0),edge=height(-side*1.744,0);
  check(center>.49&&center<.55&&edge>.45&&edge<center,'Seat support or orientation changed');
 }
 if(renderer){
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(51,240/135,.02,30);
  scene.add(group,new THREE.HemisphereLight(0xfffaf0,0xb7bdad,2));
  camera.position.set(1,1.6,4.7);camera.lookAt(0,.31,2.8);
  renderer.render(scene,camera);
  const gl=renderer.getContext();
  check(gl.getError()===gl.NO_ERROR&&renderer.info.render.calls>0,'Planting WebGL');
  const signs=view.fixtures.get('stop-sign').labels;
  check(signs.length===2&&signs[0].material.map===signs[1].material.map,'Double-sided bus sign atlas');
  view.setDamage({'stop-sign':0});check(signs.every(s=>!s.visible),'Detached bus sign');
  view.setDamage({});check(signs.every(s=>s.visible),'Bus sign repair');
 }
 const matrix=petals.instanceMatrix.array.slice(),colors=petals.instanceColor.array.slice(),woodVersion=boards.instanceMatrix.version;
 view.setDamage({'flowers-1':0});
 check(petals.count*2===matrix.length/16&&leaves.count===petals.count&&boards.instanceMatrix.version===woodVersion,'Plant compaction touched benches');
 view.setDamage({});
 check(matrix.every((v,i)=>v===petals.instanceMatrix.array[i])&&colors.every((v,i)=>v===petals.instanceColor.array[i]),'Plant repair lost pose or tint');
 view.set([]);check(!group.children.length&&!view.fixtures.size,'Park exit retained fixtures');
 return {batches:batches.length,triangles};
}

export function advancedVisibility(renderer){
 let originalBytes=0,packedBytes=0,maxError=0;
 for(const [pine,v] of [[false,0],[false,1],[true,0]]){
  const original=foliageCluster(pine,v),packed=quantizeFoliage(original.clone()),a=original.attributes.position,b=packed.attributes.position;
  for(const name of Object.keys(original.attributes)){
   originalBytes+=original.attributes[name].array.byteLength;packedBytes+=packed.attributes[name].array.byteLength;
  }
  for(let i=0;i<a.count;i++)for(const key of ['getX','getY','getZ'])maxError=Math.max(maxError,Math.abs(a[key](i)-b[key](i)*packed.userData.positionScale));
  check(b.normalized&&b.array instanceof Int16Array,'position quantization');
  original.dispose();packed.dispose();
 }
 check(maxError<.0001&&packedBytes<originalBytes*.52,'submillimetre foliage quantization');
 const atlas=treeAtlas(),{data,width,height}=atlas.image;
 check(width===192&&height===288,'shared two-view atlas');
 for(let row=0;row<3;row++)for(let side=0;side<2;side++){
  let opaque=0;
  for(let y=row*96;y<(row+1)*96;y++)for(let x=side*96;x<(side+1)*96;x++)opaque+=data[(y*width+x)*4+3]>0?1:0;
  check(opaque>600&&opaque<6000,'nonempty tree silhouette for variant '+row+':'+side);
 }
 const n=new THREE.Group(),forest=new VillageForest(n);
 const tree={id:'test-tree',kind:'tree',hp:100,variant:0,height:10,bounds:[[-.5,0,-.5],[1,10,1]]};
 const profile={shadowActorRadius:24,carRadius:120};
 forest.set([tree]);let tile=[...forest.tiles.values()][0];
 const originals=tile.meshes.map(m=>({mesh:m,geometry:m.geometry,index:m.geometry.index,material:m.material,matrix:m.instanceMatrix,count:m.count}));
 check(originals.length===3&&n.children.length===3,'one original trunk, branch and crown batch');
 let time=0;
 for(const [z,y,scoped,visible] of [[0,1.6,false,true],[76,1.6,false,true],[110,1.6,false,true],[110,35,false,true],[255,1.6,false,false],[255,1.6,true,true],[0,1.6,false,true]]){
  forest.update({x:0,y,z},profile,time+=300,scoped?345:176,scoped);
  for(const {mesh,geometry,index,material,matrix,count} of originals){
   check(n.children.length===3&&mesh.parent===n&&mesh.visible===visible,'whole tree enters and leaves range together');
   check(mesh.geometry===geometry&&mesh.geometry.index===index&&mesh.material===material&&mesh.instanceMatrix===matrix&&mesh.count===count,'unchanged original tree batches across ground, flight and scope views');
  }
 }
 const silhouette=[];
 if(renderer){
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(45,240/135,.1,180);
  scene.background=new THREE.Color(0x9ca9b3);scene.add(n,new THREE.HemisphereLight(0xffffff,0x89917b,2));
  camera.position.set(0,3,110);camera.lookAt(0,5,0);
  const gl=renderer.getContext(),pixels=new Uint8Array(240*135*4);
  function sample(){
   renderer.render(scene,camera);gl.readPixels(0,0,240,135,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
   const count=Array.from({length:pixels.length/4},(_,i)=>Math.abs(pixels[i*4]-156)+Math.abs(pixels[i*4+1]-169)+Math.abs(pixels[i*4+2]-179)>25?1:0).reduce((a,b)=>a+b,0);
   return {count,calls:renderer.info.render.calls};
  }
  for(let variant=0;variant<3;variant++){
   forest.set([{...tree,variant}]);forest.update({x:0,y:1.6,z:0},profile,time+=300,176);
   // Keep the camera fixed. Vary only the distance used by the forest
   // so even subtle changes to the crown or branches alter the image.
   const near=sample(),reference=pixels.slice();
   forest.update({x:0,y:1.6,z:110},profile,time+=300,176);
   const far=sample();silhouette.push({variant,near,far});
   check(near.calls===3&&near.count>0&&far.calls===near.calls&&pixels.every((v,i)=>v===reference[i]),'stable tree silhouette '+JSON.stringify(silhouette.at(-1)));
  }
  forest.snowCover.value=1;sample();check(gl.getError()===gl.NO_ERROR,'original foliage snow shader');
 }
 forest.patch([{...tree,variant:2,hp:0}]);tile=[...forest.tiles.values()][0];
 check(tile.meshes.length===1&&tile.meshes[0].userData.treePartType==='stump','destroyed tree leaves just the stump');
 forest.patch([{...tree,variant:2,hp:0,clearStump:true}]);check(![...forest.tiles.values()][0].meshes.length,'stump removal');
 forest.patch([tree]);check(n.children.length===3&&n.children.every(m=>m.geometry===forest.geometry[m.userData.treePartType]),'repair restores original tree');

 const sheet=bakedTrimSheet(),cube=trimCube(),s=sheet.image;
 check(s.data[0]<s.data[(16*128+64)*4],'baked relief edges darker than face interior');
 check(new Set(Array.from({length:cube.attributes.uv.count},(_,i)=>Math.floor(cube.attributes.uv.getY(i)*4))).size===4,'four trim strips');
 const a=new THREE.BoxGeometry(1,1,1),b=new THREE.BoxGeometry(1,1,1).translate(1.1,0,0);
 for(const g of [a,b])g.setAttribute('color',new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count*3).fill(1),3));
 bakeFurnitureAmbient([a,b]);
 check(a.attributes.color.array.some(x=>x<.95)&&a.attributes.color.array.every(x=>x>=.84&&x<=1),'bounded furniture baked contact light');
 a.dispose();b.dispose();sheet.dispose();cube.dispose();

 const wallGroup=new THREE.Group(),part={site:{x:0,z:0,w:18,d:12,h:20,style:'brick'},hp:100,group:wallGroup};
 const walls=facadeOccluders(part),camera=new THREE.PerspectiveCamera(65,240/135,.1,180),occlusion=new WorldOcclusion();
 camera.position.set(0,5,-45);camera.lookAt(0,5,25);
 const make=(x,y,z)=>{
  const mesh=new THREE.Mesh(new THREE.SphereGeometry(1,8,6),new THREE.MeshBasicMaterial({color:0xff2211}));
  mesh.geometry.translate(x,y,z);mesh.geometry.computeBoundingSphere();return mesh;
 };
 const covered=make(0,5,30),edge=make(18,5,30),front=make(0,5,-8);
 const fakeForest={tiles:new Map([['one',{meshes:[covered,edge,front]}]])};
 check(occlusion.apply(camera,walls,fakeForest,[])===1&&!covered.visible&&edge.visible&&front.visible,'only fully hidden far target culled');
 occlusion.restore();check(covered.visible,'scene visibility restored for collision and other cameras');
 const occlusionPixels=[];
 if(renderer){
  const scene=new THREE.Scene();scene.background=new THREE.Color(0x9ca9b3);
  const wall=new THREE.Mesh(new THREE.BoxGeometry(18,20,12),new THREE.MeshBasicMaterial({color:0x666666}));wall.position.y=10;
  wallGroup.add(wall);scene.add(wallGroup,covered,edge,front);
  const pixels=()=>{renderer.render(scene,camera);const out=new Uint8Array(240*135*4),gl=renderer.getContext();gl.readPixels(0,0,240,135,gl.RGBA,gl.UNSIGNED_BYTE,out);return {out,calls:renderer.info.render.calls};};
  const before=pixels();occlusion.apply(camera,walls,fakeForest,[]);const after=pixels();occlusion.restore();
  check(before.out.every((v,i)=>v===after.out[i])&&after.calls===before.calls-1,'occlusion preserves rendered pixels');
  occlusionPixels.push(before.calls,after.calls);
 }
 part.hp=90;check(occlusion.apply(camera,walls,fakeForest,[])===0&&covered.visible,'damage immediately invalidates occluder');
 part.hp=100;part.fracture={cuts:[[0,0,0,2,2,2]]};
 check(!occlusion.apply(camera,walls,fakeForest,[]),'breach not an occluder');
 part.fracture=null;camera.position.x=30;camera.lookAt(0,5,30);
 check(occlusion.apply(camera,walls,fakeForest,[])===0&&covered.visible,'new camera position evaluated, no stale cull');
 occlusion.restore();
 check(!facadeOccluders({...part,site:{...part.site,shop:true}}).length,'open shops excluded');
 const harbor=buildHarbor({...layout,models:[]});
 const promenade=promenadeClearance(harbor);
 const actual=harbor.userData.occlusionWalls,harborWalls=actual.length;
 check(actual.length>40&&!actual.some(w=>w.part.site.shop||w.part.site.style==='tower'||w.part.site.role==='pizzeria'),'registered real opaque harbor faces only');
 const sampleWall=actual[0],key=sampleWall.part.key;
 harbor.userData.setDamage({[key]:25});check(sampleWall.part.hp===25,'occlusion tracks actual damage');
 harbor.userData.setDamage({});check(sampleWall.part.hp===100,'occluder repairs');
 // Exercise the real map: walking camera just around the harbour fronts.
 let harborCulls=0,harborCheckMax=0,harborPixelChecks=0;
 const harborScene=renderer?new THREE.Scene():null;
 if(harborScene){harborScene.add(harbor,new THREE.HemisphereLight(0xfffaf0,0x89917b,2));harborScene.background=new THREE.Color(0x9ca9b3);}
 const pixels=()=>{
  renderer.render(harborScene,camera);const out=new Uint8Array(240*135*4),gl=renderer.getContext();
  gl.readPixels(0,0,240,135,gl.RGBA,gl.UNSIGNED_BYTE,out);return out;
 };
 for(const x of [-70,-50,-15,0,45,65,112])for(const z of [245,266,285,311,331,356]){
  camera.position.set(x,2,z);
  for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
   camera.lookAt(x+dx,2,z+dz);harbor.userData.update(1,camera.position,{radius:125,fogFar:128});
   const hidden=occlusion.apply(camera,actual,null,harbor.userData.occlusionMeshes);
   harborCulls+=hidden;harborCheckMax=Math.max(harborCheckMax,occlusion.checked);
   if(renderer&&hidden&&harborPixelChecks<4){
    const optimized=pixels();occlusion.restore();const original=pixels();
    check(optimized.every((v,i)=>v===original[i]),'real harbor occlusion preserves every pixel');
    harborPixelChecks++;
   }else occlusion.restore();
  }
 }
 check(harborCulls>0&&harborCheckMax<=192&&(!renderer||harborPixelChecks===4),'real harbor occlusion reduces batches');
 harbor.userData.dispose();check(harbor.userData.occlusionWalls.length===0,'clear occluder registry');
 return {promenade,park:parkDetails(renderer),originalBytes,packedBytes,maxError,atlasPixels:width*height,silhouette,occlusionPixels,harborWalls,harborCulls,harborCheckMax,harborPixelChecks};
}
