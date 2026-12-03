// Build a connected hospital inside the measured original exterior. The room
// and stair meshes retain their authored metre dimensions and door pivots.
import {freeBlocked,freeGround} from './free_world.js';

const round=v=>Math.round(v*100000)/100000;
const rot=(p,q)=>{const [c,s]=[[1,0],[0,1],[-1,0],[0,-1]][q];return [c*p[0]+s*p[2],p[1],-s*p[0]+c*p[2]];};
const point=(p,row)=>rot(p,row.quarter).map((v,i)=>round(v+row.position[i]));
function box(bounds,row){
 const [b,d]=bounds,corners=[];
 for(const x of [0,1])for(const y of [0,1])for(const z of [0,1])corners.push(point([b[0]+x*d[0],b[1]+y*d[1],b[2]+z*d[2]],row));
 const lo=[0,1,2].map(i=>Math.min(...corners.map(p=>p[i]))),hi=[0,1,2].map(i=>Math.max(...corners.map(p=>p[i])));
 return [lo,hi.map((v,i)=>round(v-lo[i]))];
}
function index(obstacles){
 const cells={};
 for(const [i,g] of obstacles.entries()){
  const [b,d]=g.bounds;
  for(let x=Math.floor(b[0]);x<=Math.floor(b[0]+d[0]);x++)for(let z=Math.floor(b[2]);z<=Math.floor(b[2]+d[2]);z++)(cells[x+':'+z]??=[]).push(i);
 }
 obstacles.spatial={cellSize:1,cells};
}
function subtract(rectangles,[cx0,cx1,cz0,cz1]){
 const out=[];
 for(const [x0,x1,z0,z1] of rectangles){
  const ax=Math.max(x0,cx0),bx=Math.min(x1,cx1),az=Math.max(z0,cz0),bz=Math.min(z1,cz1);
  if(ax>=bx||az>=bz){out.push([x0,x1,z0,z1]);continue;}
  for(const r of [[x0,ax,z0,z1],[bx,x1,z0,z1],[ax,bx,z0,az],[ax,bx,bz,z1]])if(r[1]-r[0]>.00001&&r[3]-r[2]>.00001)out.push(r);
 }
 return out;
}

export function buildHospitalInterior(bank,hospital){
 const shell=hospital?.shell;
 if(!shell?.interiorBounds||!shell?.colliders?.length)return {error:'Missing measured original hospital shell'};
 const ward=bank['hospital-ward'],theatre=bank['hospital-theatre'],entry=bank['hospital-corridor-doors'],stairs=bank['hospital-stairs'],reception=bank['hospital-reception'];
 if([ward,theatre,entry,stairs,reception].some(m=>!m.walking?.path?.length)||[ward,theatre,entry].some(m=>m.closedWalk?.path))return {error:'A required original module lacks a verified doorway or stair route'};
 const [inside,size]=shell.interiorBounds,far=inside.map((v,i)=>v+size[i]);
 const groundTop=shell.entrance.center[1],rise=stairs.floor?.rise;
 const count=Math.floor((far[1]-groundTop-Math.max(ward.size[1],theatre.size[1]))/rise)+1;
 if(count!==6||rise<3.3||rise>3.7)return {error:'Original facade, room and stair storeys no longer agree'};
 const modules=[],architecture=[],targets=[],obstacles=shell.colliders.map((g,i)=>({...g,id:'shell:'+i,hp:100,solid:true,constructionTile:true,cabinTile:true}));
 function add(id,asset,position,quarter=0,visit=true,terminal=false){
  const row={id,asset,position:position.map(round),quarter,...(terminal?{terminal:true}:{})};modules.push(row);
  const m=bank[asset];
  for(const [i,g] of (terminal?m.terminal.open:m.open).entries())obstacles.push({id:id+':'+i,bounds:box(g.bounds,row),pieces:g.pieces.map(p=>({...p,bounds:box(p.bounds,row)})),hp:100,solid:true,constructionTile:true,cabinTile:true});
  if(visit)targets.push({id,point:point(m.walking.path.at(-1),row)});
  return row;
 }
 function slab(id,x0,x1,z0,z1,top,thickness=.10,color='#d1dce0',floor=false){
  if(x1-x0<.00001||z1-z0<.00001)return;
  const bounds=[[x0,top-thickness,z0],[x1-x0,thickness,z1-z0]].map(v=>v.map(round));
  architecture.push({id,bounds,color,solid:true,...(floor?{floor:true}:{})});
  obstacles.push({id:'arch:'+id,bounds,pieces:[{bounds}],hp:100,solid:true,constructionTile:true,cabinTile:true});
 }
 function wall(id,x0,x1,z0,z1,bottom,height,color='#e0e6e3'){slab(id,x0,x1,z0,z1,bottom+height,height,color);}
 function room(id,asset,x,front,top){
  const m=bank[asset],door=m.doors.reduce((v,d)=>v+(d.min[2]+d.max[2])/2/m.doors.length,0);
  const base=top-m.floor.height;
  const row=add(id,asset,[x,base,front-door]);
  const back=row.position[2]-m.size[2]/2,w=m.size[0]/2;
  // The provider's preview rooms have open backs/sides. Finish those walls
  // inside the exterior, while retaining the original furnished room front.
  wall(id+'-back',x-w,x+w,back-.08,back+.02,top,3.18);
  wall(id+'-left',x-w-.08,x-w+.02,back,front-.22,top,3.18);
  wall(id+'-right',x+w-.02,x+w+.08,back,front-.22,top,3.18);
  return row;
 }
 // Keep the entire playable slab inside the wall faces, not the paving or
 // canopy envelope. A single repeated stair shaft joins all six storeys.
 const xmin=inside[0],xmax=far[0],zmin=inside[2],zmax=far[2];
 // The source landing ends at the stair envelope. Extra shaft padding here
 // would leave a real unsupported gap before the surrounding floor starts.
 const sx=12,sz=-9,sw=stairs.size[0],sd=stairs.size[2],pad=0;
 const hx0=sx-sw/2-pad,hx1=sx+sw/2+pad,hz0=sz-sd/2-pad,hz1=sz+sd/2+pad;
 const levels=[];
 for(let level=0;level<count;level++){
  const top=round(groundTop+level*rise);levels.push(top);
  const front=level===0?-7.50:-6.60; // Ground-floor reception circulation.
  room('ward-'+level,'hospital-ward',-5.75,front,top);
  room('theatre-'+level,'hospital-theatre',1.80,front,top);
  room('ward-rear-'+level,'hospital-ward',-5.75,-15.00,top);
  room('theatre-rear-'+level,'hospital-theatre',1.80,-15.00,top);
  if(level<count-1)add('stair-'+level,'hospital-stairs',[sx,top-stairs.floor.height,sz],0,false,level===count-2);
  if(level){
   // The original core protects its own flights; these short rails guard
   // the outer slab cut, leaving the measured front landing fully open.
   wall('shaft-west-'+level,hx0-.06,hx0+.02,hz0,hz1,top,1.05,'#768b92');
   wall('shaft-east-'+level,hx1-.02,hx1+.06,hz0,hz1,top,1.05,'#768b92');
   wall('shaft-back-'+level,hx0,hx1,hz0-.06,hz0+.02,top,1.05,'#768b92');
  }
 }
 const doorZ=entry.doors.reduce((v,d)=>v+(d.min[2]+d.max[2])/2/entry.doors.length,0);
 const entrance=add('entry','hospital-corridor-doors',[shell.entrance.center[0],groundTop-entry.floor.height,shell.entrance.center[2]+doorZ-.10],2,false);
 add('reception','hospital-reception',[-9.00,groundTop,-3.55],2);

 // Floor fill meets the original textured module planes at the same exact
 // height. Their footprints and the upper stair shaft are excluded, so no
 // white plate covers an original floor and no coplanar faces overlap.
 // Four-metre cells bound individual damage and leave neighbouring support
 // for a repair crew; exact box edges have no stretched rounded bevels.
 const floorAudit=[];
 for(const [level,top] of levels.entries()){
  const cuts=level?[[hx0,hx1,hz0,hz1]]:[];
  for(const row of modules){
   const floor=bank[row.asset].floor;
   if(!floor||floor.rendered===false||Math.abs(row.position[1]+floor.height-top)>.001)continue;
   const [b,s]=box(floor.bounds,row);cuts.push([b[0],b[0]+s[0],b[2],b[2]+s[2]]);
  }
  let area=0,tiles=0;
  for(let ix=0,x=xmin;x<xmax-.00001;ix++,x=xmin+ix*4)for(let iz=0,z=zmin;z<zmax-.00001;iz++,z=zmin+iz*4){
   let cells=[[x,Math.min(x+4,xmax),z,Math.min(z+4,zmax)]];
   for(const cut of cuts)cells=subtract(cells,cut);
   for(const [i,[x0,x1,z0,z1]] of cells.entries()){
    slab('floor-'+level+'-'+ix+'-'+iz+'-'+i,x0,x1,z0,z1,top,.10,'#d1dce0',true);
    area+=(x1-x0)*(z1-z0);tiles++;
   }
  }
  const uncovered=cuts.reduce((rows,cut)=>subtract(rows,cut),[[xmin,xmax,zmin,zmax]]);
  const expected=uncovered.reduce((n,[x0,x1,z0,z1])=>n+(x1-x0)*(z1-z0),0);
  if(Math.abs(area-expected)>.0001)return {error:'Hospital floor fill has a gap or overlap',level,area,expected};
  const seals=shell.facadeSeals?.find(row=>Math.abs(row.height-top)<.00001);
  if(!seals?.rectangles?.length)return {error:'Missing measured hospital floor facade contour',level};
  let facadeArea=0,facadeTiles=0;
  for(const [segment,{rect}] of seals.rectangles.entries()){
   const [x0,x1,z0,z1]=rect,nx=Math.ceil((x1-x0)/4),nz=Math.ceil((z1-z0)/4);
   for(let ix=0;ix<nx;ix++)for(let iz=0;iz<nz;iz++){
    let cells=[[x0+ix*(x1-x0)/nx,x0+(ix+1)*(x1-x0)/nx,z0+iz*(z1-z0)/nz,z0+(iz+1)*(z1-z0)/nz]];
    for(const cut of cuts)cells=subtract(cells,cut);
    for(const [piece,[a,b,c,d]] of cells.entries()){
     slab('floor-facade-'+level+'-'+segment+'-'+ix+'-'+iz+'-'+piece,a,b,c,d,top,.10,'#d1dce0',true);
     facadeArea+=(b-a)*(d-c);facadeTiles++;
    }
   }
  }
  floorAudit.push({level,height:top,tiles:tiles+facadeTiles,fillArea:round(area+facadeArea),facadeSeals:facadeTiles,facadeArea:round(facadeArea)});
 }

 // Module containment uses the enclosed volume. Only the original entrance
 // frame may occupy the measured facade thickness at the actual opening.
 for(const row of modules){
  const m=bank[row.asset],bounds=box([[-m.size[0]/2,0,-m.size[2]/2],m.size],row),[lo,d]=bounds;
  for(let i=0;i<3;i++)if(lo[i]<inside[i]-.10||lo[i]+d[i]>far[i]+(row.id==='entry'&&i===2?.12:.10))return {error:'Hospital module outside original enclosed building: '+row.id,axis:i,bounds,interior:shell.interiorBounds};
  if(row.id==='entry')continue; // Authored doorway occupies the facade skin.
  // The enclosure also contains the original facade cores. Test actual
  // surface pieces, so furniture/backdrops cannot be embedded in a core
  // merely because an entrance path remains clear beside the overlap.
  const overlap=(a,b)=>a[0].every((v,i)=>Math.min(v+a[1][i],b[0][i]+b[1][i])-Math.max(v,b[0][i])>.025);
  const source=row.terminal?m.terminal:m;
  for(const group of source.open){
   const groupBox=box(group.bounds,row);
   for(const original of shell.colliders){
    if(!overlap(groupBox,original.bounds))continue;
    for(const piece of group.pieces){
     const placed=box(piece.bounds,row);
     for(const wall of original.pieces){
      if(Math.min(placed[0][1]+placed[1][1],wall.bounds[0][1]+wall.bounds[1][1])<=groundTop+.15)continue;
      if(overlap(placed,wall.bounds))return {error:'Hospital module intersects original structural geometry: '+row.id,module:placed,shell:wall.bounds};
     }
    }
   }
  }
 }
 index(obstacles);
 // The outside lead-in uses the real shell pavement and original door.
 // Every later destination is reached by the same ground/collision solver
 // used by the running client, including each repeated stair core.
 const doorStart=point(entry.walking.path[0],entrance),start=[doorStart[0],0,Math.max(doorStart[2],shell.entrance.center[2]+1.1)];
 start[1]=freeGround(obstacles,start[0],.30,start[2]);
 const step=.10,x0=start[0],z0=start[2],queue=[],seen=new Set(),found={};
 const entryTarget=point(entry.walking.path.at(-1),entrance);targets.unshift({id:'entry',point:entryTarget});
 function push(x,z,y,parent=-1){
  const key=x+':'+z+':'+Math.round(y*1000);if(seen.has(key))return;
  seen.add(key);queue.push({x,z,y,parent});
 }
 if(!freeBlocked(obstacles,...start))push(0,0,start[1]);
 for(let i=0;i<queue.length&&i<900000;i++){
  const q=queue[i],p=[x0+q.x*step,q.y,z0+q.z*step];
  for(const target of targets)if(!found[target.id]&&Math.hypot(p[0]-target.point[0],p[2]-target.point[2])<.17&&Math.abs(p[1]-target.point[1])<.17){
   const route=[];let at=i;
   while(at>=0){const v=queue[at];route.push([round(x0+v.x*step),round(v.y),round(z0+v.z*step)]);at=v.parent;}
   found[target.id]=route.reverse();
  }
  if(Object.keys(found).length===targets.length)break;
  for(const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]){
   const x=q.x+dx,z=q.z+dz,wx=x0+x*step,wz=z0+z*step;
   if(wx<xmin-.15||wx>xmax+.15||wz<zmin-.15||wz>start[2]+.10)continue;
   const y=freeGround(obstacles,wx,q.y+.30,wz);
   if(y-q.y>.301||q.y-y>.301||freeBlocked(obstacles,wx,y,wz))continue;
   push(x,z,y,i);
  }
 }
 const missing=targets.map(t=>t.id).filter(id=>!found[id]);
 if(missing.length)return {error:'Connected original hospital route missing: '+missing.join(', '),visited:queue.length,found:Object.keys(found),highest:queue.reduce((h,q)=>Math.max(h,q.y),0)};
 // Check both directions at actual movement-sized substeps. The route grid
 // alone can skip a narrow shaft gap or a riser collision between samples.
 for(const [id,route] of Object.entries(found))for(const path of [route,route.slice().reverse()]){
  let prior=path[0],y=prior[1];
  for(const p of path){
   const steps=Math.max(1,Math.ceil(Math.hypot(p[0]-prior[0],p[2]-prior[2])/.025));
   for(let i=1;i<=steps;i++){
    const x=prior[0]+(p[0]-prior[0])*i/steps,z=prior[2]+(p[2]-prior[2])*i/steps,next=freeGround(obstacles,x,y+.30,z);
    if(Math.abs(next-y)>.301||(i===steps&&Math.abs(next-p[1])>.03)||freeBlocked(obstacles,x,next,z))return {error:'Hospital route cannot be walked continuously both ways: '+id,point:[round(x),round(next),round(z)],expected:p,previous:y};
    y=next;
   }
   prior=p;
  }
 }
 const occupied=[...architecture.map(a=>a.bounds),...modules.map(row=>{const m=bank[row.asset];return box([[-m.size[0]/2,0,-m.size[2]/2],m.size],row);})];
 const lo=[0,1,2].map(i=>Math.min(...occupied.map(b=>b[0][i]))),hi=[0,1,2].map(i=>Math.max(...occupied.map(b=>b[0][i]+b[1][i])));
 return {verified:true,levels,modules,architecture,floorAudit,routes:found,bounds:[lo,hi.map((v,i)=>round(v-lo[i]))]};
}
