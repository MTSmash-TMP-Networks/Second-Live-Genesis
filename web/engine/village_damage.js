import * as THREE from 'three';
import {bindCollapseMask,collapseSettlement} from './settlement_collapse.js';
import {DebrisContacts} from './debris_physics.js';
import {villagePrismOverlap} from './world_collision_math.js';
import {polygons,site,boundary} from './wall_layout.js';

// The hotel Voronoi algorithm, with stable IDs from the previous village grid.
export const VILLAGE_XZ=[0,.085,.25,.375,.5,.625,.75,.915,1];
export const VILLAGE_Y=[0,.025,.20,.375,.55,.725,.86,1];
const NX=8,NY=7,WIDTH=64;
export const villagePartIndex=(x,y,z)=>x+NX*z+WIDTH*y;
const FACE_SPECS=[[1,0,0,2,0,8,0,8],[1,6,0,2,0,8,0,8],[0,0,2,1,0,8,1,6],[0,7,2,1,0,8,1,6],[2,0,0,1,1,7,1,6],[2,7,0,1,1,7,1,6]];
const EDGES=[VILLAGE_XZ,VILLAGE_Y,VILLAGE_XZ],faceCache=new Map();
export function villageFaces(row){
 const key=JSON.stringify([row.bounds,row.fit?.nativeAccess?row.door?.floor:null]);if(faceCache.has(key))return faceCache.get(key);
 const [origin,size]=row.bounds;
 let edges=EDGES;
 if(row.fit?.nativeAccess){
  const x=VILLAGE_XZ.slice(),z=VILLAGE_XZ.slice(),y=VILLAGE_Y.slice();
  for(const [axis,values] of [[0,x],[2,z]]){const wall=Math.min(.085,.18/size[axis]);values[1]=wall;values[values.length-2]=1-wall;}
  y[1]=Math.max(.001,Math.min(.19,((row.door?.floor??origin[1]+.12)-origin[1])/size[1]));edges=[x,y,z];
 }
 const result=FACE_SPECS.map(([axis,layer,u,v,cs,ce,rs,re],face)=>{
  const a=[0,0,0],b=[0,0,0];
  for(const [j,start,end] of [[axis,layer,layer+1],[u,cs,ce],[v,rs,re]]){a[j]=origin[j]+size[j]*edges[j][start];b[j]=origin[j]+size[j]*edges[j][end];}
  const w={axis:u,verticalAxis:v,p:a.map((x,j)=>(x+b[j])/2),s:a.map((x,j)=>b[j]-x),cols:ce-cs,rows:re-rs,kind:axis===1?'floor':'wall'};
  const parts=polygons(w).map(({c,r,point,poly})=>{
   const cell=[0,0,0];cell[axis]=layer;cell[u]=cs+c;cell[v]=rs+r;
   const points=poly.map(([x,y])=>[x+w.p[u],y+w.p[v]]),lo=[...a],hi=[...b];
   for(const [dim,i] of [[u,0],[v,1]]){lo[dim]=Math.min(...points.map(p=>p[i]));hi[dim]=Math.max(...points.map(p=>p[i]));}
   return {index:villagePartIndex(...cell),bounds:[lo,hi.map((n,j)=>n-lo[j])],axes:[u,v,axis],poly:points,site:[point[0]+w.p[u],point[1]+w.p[v]],c,r,face};
  });
  return {w,bounds:[a,b.map((n,j)=>n-a[j])],parts};
 });
 if(faceCache.size>=48)faceCache.delete(faceCache.keys().next().value);
 faceCache.set(key,result);return result;
}
export const VILLAGE_DOOR_INDEX=448;
// This reserved cell also removes non-fracturable GLB partitions and stairs.
export const burnedOut=row=>row.damage?.[-1]===4;
export function villageDoorPart(row){
 if(!row.door)return null;
 const stage=row.damage?.[VILLAGE_DOOR_INDEX]||0;
 return {id:row.id+':'+VILLAGE_DOOR_INDEX,building:row.id,kind:'building-part',index:VILLAGE_DOOR_INDEX,stage,hp:row.door.enabled===false?0:100-25*stage,bounds:row.door.bounds,doorLeaf:true};
}
function entranceClip(poly,n,k){
 const out=[];
 for(let i=0;i<poly.length;i++){
  const a=poly[i],b=poly[(i+1)%poly.length],da=a[0]*n[0]+a[1]*n[1]-k,db=b[0]*n[0]+b[1]*n[1]-k,ia=da<=1e-10,ib=db<=1e-10;
  if(ia)out.push(a);if(ia!==ib){const t=da/(da-db);out.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);}
 }
 return out;
}
function cutEntrance(part,row,face){
 const d=row.door;if(!d||d.usable===false||face!==(d.side===1?3:2))return part;
 const [b,s]=part.bounds,z0=d.z-d.width/2,z1=d.z+d.width/2,h=d.height;
 if(b[2]>=z1||b[2]+s[2]<=z0||b[1]>=h)return part;
 const pieces=[];
 for(const [low,high,bottom] of [[b[2],Math.min(z0,b[2]+s[2]),b[1]],[Math.max(z1,b[2]),b[2]+s[2],b[1]],[Math.max(z0,b[2]),Math.min(z1,b[2]+s[2]),Math.max(h,b[1])]]){
  if(high-low<1e-8||b[1]+s[1]-bottom<1e-8)continue;
  if(part.poly){
   let poly=part.poly;
   for(const [n,k] of [[[-1,0],-low],[[1,0],high],[[0,-1],-bottom]])if(poly.length)poly=entranceClip(poly,n,k);
   if(poly.length<3)continue;
   const lo=[b[0],Math.min(...poly.map(p=>p[1])),Math.min(...poly.map(p=>p[0]))],hi=[b[0]+s[0],Math.max(...poly.map(p=>p[1])),Math.max(...poly.map(p=>p[0]))];
   pieces.push({bounds:[lo,hi.map((n,j)=>n-lo[j])],axes:part.axes,poly});
  }else pieces.push({bounds:[[b[0],bottom,low],[s[0],b[1]+s[1]-bottom,high-low]]});
 }
 return {...part,pieces};
}
function cutWindows(part,row,face){
 if(face<2)return part;
 const axis=face<4?0:2,u=2-axis,v=1;
 let pieces=part.pieces||[part],changed=false;
 for(const pane of row.windows||[]){
  if(pane.face!==face)continue;
  const [lo,sz]=pane.bounds,a=lo[u],c=lo[v],b=a+sz[u],d=c+sz[v],next=[];
  for(const piece of pieces){
   const [p,s]=piece.bounds,x0=p[u],y0=p[v],x1=x0+s[u],y1=y0+s[v];
   if(x1<=a||x0>=b||y1<=c||y0>=d){next.push(piece);continue;}
   changed=true;
   for(const [l,r,k,t] of [[x0,Math.min(a,x1),y0,y1],[Math.max(b,x0),x1,y0,y1],[Math.max(a,x0),Math.min(b,x1),y0,Math.min(c,y1)],[Math.max(a,x0),Math.min(b,x1),Math.max(d,y0),y1]]){
    if(r-l<1e-8||t-k<1e-8)continue;
    const q=[...p],end=p.map((n,j)=>n+s[j]),out={};q[u]=l;q[v]=k;end[u]=r;end[v]=t;
    if(piece.poly){
     let poly=piece.poly;
     for(const [n,edge] of [[[-1,0],-l],[[1,0],r],[[0,-1],-k],[[0,1],t]])if(poly.length)poly=entranceClip(poly,n,edge);
     if(poly.length<3)continue;
     q[u]=Math.min(...poly.map(p=>p[0]));q[v]=Math.min(...poly.map(p=>p[1]));
     end[u]=Math.max(...poly.map(p=>p[0]));end[v]=Math.max(...poly.map(p=>p[1]));
     Object.assign(out,{axes:piece.axes,poly});
    }
    out.bounds=[q,end.map((n,j)=>n-q[j])];next.push(out);
   }
  }
  pieces=next;
 }
 return changed?{...part,pieces}:part;
}
function cutBuildingOpenings(part,row,face){return cutWindows(cutEntrance(part,row,face),row,face);}
export function villageWindowSwing(pane){
 const [b,s]=pane.bounds,axis=pane.face<4?0:2,across=2-axis,sign=[3,5].includes(pane.face)?1:-1;
 const hinge=b.map((v,i)=>v+s[i]/2);hinge[across]=b[across];
 const lo=b.slice(),size=s.slice();
 lo[axis]=sign>0?hinge[axis]:hinge[axis]-s[across];
 lo[across]=hinge[across]-s[axis]/2;
 size[axis]=s[across];size[across]=s[axis];
 return {hinge,yaw:sign*(axis===0?1:-1)*Math.PI/2,bounds:[lo,size]};
}
export function villageWindowParts(row){
 return (row.windows||[]).map(p=>{const stage=row.damage?.[p.index]||0,open=!!row.openWindows?.[p.index];return {...p,bounds:open?villageWindowSwing(p).bounds:p.bounds,closedBounds:p.bounds,open,id:row.id+':'+p.index,building:row.id,kind:'building-part',windowPane:true,stage,hp:100-25*stage};});
}
export function villageFurnitureParts(row){
 return (row.interior||[]).map(p=>{const stage=row.damage?.[p.index]||0;return {...p,id:row.id+':'+p.index,building:row.id,kind:'building-part',furniture:true,stage,hp:100-25*stage};});
}
export function villageParts(row){
 const parts=villageFaces(row).flatMap((f,i)=>f.parts.map(p=>{const stage=row.damage?.[p.index]||0;return cutBuildingOpenings({...p,id:row.id+':'+p.index,building:row.id,kind:'building-part',stage,hp:100-25*stage},row,i);}));
 const door=villageDoorPart(row);if(door)parts.push(door);return parts.concat(villageFurnitureParts(row),villageWindowParts(row));
}
export function nativeInteriorColliders(row){
 // Legacy shells and synthetic regression rows need no native-door transform.
 if(burnedOut(row)||!row.fit?.nativeObstacles?.length)return [];
 if(!row.door||![-1,1].includes(row.door.side))throw Error('Missing native interior orientation '+row.id);
 const [b,s]=row.bounds,cx=b[0]+s[0]/2,cz=b[2]+s[2]/2,side=row.door.side;
 return (row.fit?.nativeObstacles||[]).map((part,i)=>{
  const id=row.id+':native-interior:'+i;
  if(row.roomDoors?.[id])return row.roomDoors[id];
  if(row.roomDoors&&part.node.endsWith('_Lever'))return null;
  const [lo,sz]=part.bounds,[x,y,z]=lo.map((v,j)=>v+sz[j]/2);
  const center=[cx+side*z,b[1]+y,cz-side*x],size=[sz[2],sz[1],sz[0]];
  return {id,building:row.id,kind:'building-solid',nativeInterior:true,node:part.node,hp:100,bounds:[center.map((v,j)=>v-size[j]/2),size]};
 }).filter(Boolean);
}
export function nativeWalkColliders(row){
 const p=row.fit?.nativeWalk;if(burnedOut(row)||!p)return [];
 const [b,s]=row.bounds,cx=b[0]+s[0]/2,cz=b[2]+s[2]/2,side=row.door.side;
 const point=(x,z)=>[cx+side*z,cz-side*x];
 const extent=pieces=>{
  const lo=[0,1,2].map(i=>Math.min(...pieces.map(p=>p.bounds[0][i])));
  return [lo,lo.map((v,i)=>Math.max(...pieces.map(p=>p.bounds[0][i]+p.bounds[1][i]))-v)];
 };
 let previous=p.base;
 const steps=p.steps.map(([x0,z0,x1,z1,top],i)=>{
  const a=point(x0,z0),c=point(x1,z1);
  const bounds=[[Math.min(a[0],c[0]),b[1]+previous,Math.min(a[1],c[1])],[Math.abs(a[0]-c[0]),top-previous,Math.abs(a[1]-c[1])]];
  previous=top;return {bounds,...(p.stepPolygons?{axes:[0,2,1],poly:p.stepPolygons[i].map(q=>point(...q))}:{})};
 });
 const slab=p.triangles.map(tri=>{
  const poly=tri.map(q=>point(...q)),x0=Math.min(...poly.map(q=>q[0])),z0=Math.min(...poly.map(q=>q[1]));
  return {bounds:[[x0,b[1]+p.bottom,z0],[Math.max(...poly.map(q=>q[0]))-x0,p.upper-p.bottom,Math.max(...poly.map(q=>q[1]))-z0]],axes:[0,2,1],poly};
 });
 const common={kind:'building-solid',hp:100,building:row.id};
 const result=[{...common,id:row.id+':native-stairs',bounds:extent(steps),pieces:steps,stairAxis:p.axis===0?2:0,stairBase:b[1]+p.base,...(p.stepPolygons?{turningStair:true}:{})},
  {...common,id:row.id+':native-upper-floor',bounds:extent(slab),pieces:slab,nativeFloor:true,stairLanding:steps.at(-1).bounds}];
 if(p.basePatches?.length){
  const pieces=p.basePatches.map(([x0,z0,x1,z1])=>{const a=point(x0,z0),c=point(x1,z1);return {bounds:[[Math.min(a[0],c[0]),b[1],Math.min(a[1],c[1])],[Math.abs(a[0]-c[0]),p.base,Math.abs(a[1]-c[1])]]};});
  result.push({...common,id:row.id+':native-ground-floor',bounds:extent(pieces),pieces,nativeFloor:true});
 }
 return result;
}
export function stairSurface(part,x,z,limit=Infinity){
 let top=-Infinity;
 for(const piece of part.pieces){
  const [b,s]=piece.bounds;const h=b[1]+s[1];
  if(h<=limit+.025&&x>=b[0]-.008&&x<=b[0]+s[0]+.008&&z>=b[2]-.008&&z<=b[2]+s[2]+.008)if(!part.turningStair||villagePrismOverlap([x-.005,h-.01,z-.005],[.01,.02,.01],piece))top=Math.max(top,h);
 }
 // Keep the 25 mm landing seam in sync with village_structure.stair_surface.
 if(!Number.isFinite(top)&&part.stairAxis!==undefined){
  const axis=part.stairAxis,lateral=2-axis,[b,s]=part.pieces.at(-1).bounds,p=[x,0,z];
  if(b[1]+s[1]<=limit+.025&&p[lateral]>=b[lateral]-.008&&p[lateral]<=b[lateral]+s[lateral]+.008&&
     p[axis]>=b[axis]-.025&&p[axis]<=b[axis]+s[axis]+.025)return b[1]+s[1];
 }
 return top;
}
export function constructionSupport(part,x,z,limit){
 const [b,d]=part.bounds;
 if(x<b[0]-.008||x>b[0]+d[0]+.008||z<b[2]-.008||z>b[2]+d[2]+.008)return -Infinity;
 if(part.pieces.length===1&&part.pieces[0].poly){
  const top=b[1]+d[1]+.01,hit=villagePrismRay([x,top,z],[0,-1,0],part.pieces[0],d[1]+.02);
  return hit&&top-hit.dist<=limit+.025?top-hit.dist:-Infinity;
 }
 return stairSurface(part,x,z,limit);
}
export function walkerPrismOverlap(a,s,part){
 if(part.constructionTile){
  const [b,d]=part.bounds,foot=a[1]-.015;
  if(!a.every((x,j)=>x<b[j]+d[j]-1e-8&&x+s[j]>b[j]+1e-8))return false;
  const cx=a[0]+s[0]/2,cz=a[2]+s[2]/2,radius=Math.min(s[0],s[2])/2;
  return part.pieces.some(q=>{
   const [p,t]=q.bounds,top=p[1]+t[1];
   if(top<=foot+.301)return false;
   if(q.cabinTread&&t[1]<=.151&&top<=foot+.55&&
      !(cx>=p[0]-.008&&cx<=p[0]+t[0]+.008&&cz>=p[2]-.008&&cz<=p[2]+t[2]+.008))return false;
   if(part.cabinTile){
    if(a[1]>=top-1e-8||a[1]+s[1]<=p[1]+1e-8)return false;
    const dx=Math.max(p[0]-cx,0,cx-p[0]-t[0]),dz=Math.max(p[2]-cz,0,cz-p[2]-t[2]);
    return dx*dx+dz*dz<radius*radius-1e-8&&(!q.poly||villagePrismOverlap(a,s,q));
   }
   return villagePrismOverlap(a,s,q);
  });
 }
 if(part.turningStair){const foot=a[1]-.015;return part.pieces.some(p=>p.bounds[0][1]+p.bounds[1][1]>foot+.301&&villagePrismOverlap(a,s,p));}
 if(part.stairAxis===undefined){
  if(part.nativeFloor&&part.stairLanding){
   const x=a[0]+s[0]/2,y=a[1]-.015,z=a[2]+s[2]/2,top=part.bounds[0][1]+part.bounds[1][1],[b,t]=part.stairLanding;
   if(y>=top-.48&&y<top&&x>=b[0]-.32&&x<=b[0]+t[0]+.32&&z>=b[2]-.32&&z<=b[2]+t[2]+.32&&
      !villagePrismOverlap([x-.005,a[1],z-.005],[.01,s[1],.01],part))return false;
  }
  return villagePrismOverlap(a,s,part);
 }
 const p=[a[0]+s[0]/2,a[1]-.015,a[2]+s[2]/2],axis=part.stairAxis,lateral=2-axis,[b,t]=part.bounds;
 if(p[lateral]>=b[lateral]-.008&&p[lateral]<=b[lateral]+t[lateral]+.008){
  const top=stairSurface(part,p[0],p[2]);
  if(Number.isFinite(top)){if(p[1]>=top-.025)return false;}
  else{
   const [first,sz]=part.pieces[0].bounds,[end,ez]=part.pieces.at(-1).bounds;
   if(p[axis]>=first[axis]-.26&&p[axis]<=first[axis]+sz[axis]+.26&&p[1]>=part.stairBase-.025)return false;
   if(p[axis]>=end[axis]-.26&&p[axis]<=end[axis]+ez[axis]+.26&&p[1]>=end[1]+ez[1]-.025)return false;
  }
 }
 return villagePrismOverlap(a,s,part);
}
export function villageColliders(row){
 if(burnedOut(row))return [];
 const parts=villageFaces(row).flatMap((f,i)=>row.fit?.expansion&&i===0?[]:f.parts.some(p=>(row.damage?.[p.index]||0)>=4)?
  f.parts.filter(p=>(row.damage?.[p.index]||0)<4).map(p=>cutBuildingOpenings({...p,id:row.id+':'+p.index,kind:'building-solid',hp:100},row,i)):
  [cutBuildingOpenings({id:row.id+':solid:'+i,kind:'building-solid',hp:100,bounds:f.bounds},row,i)]);
 const door=villageDoorPart(row);if(door&&door.hp>0&&!row.door.open)parts.push(door);
 return parts.concat(villageFurnitureParts(row).filter(p=>p.hp>0),villageWindowParts(row).filter(p=>p.hp>0),nativeWalkColliders(row),nativeInteriorColliders(row));
}
export {villagePrismOverlap} from './world_collision_math.js';
export function villagePrismRay(origin,direction,part,limit){
 if(part.pieces){let best=null;for(const p of part.pieces){const hit=villagePrismRay(origin,direction,p,limit);if(hit&&(!best||hit.dist<best.dist))best=hit;}return best;}
 if(!part.poly){const [b,s]=part.bounds;let lo=0,hi=limit,normal=null;for(let i=0;i<3;i++){const o=origin[i],v=direction[i];if(Math.abs(v)<1e-9){if(o<b[i]||o>b[i]+s[i])return null;continue;}const t0=(b[i]-o)/v,t1=(b[i]+s[i]-o)/v,t=Math.min(t0,t1);if(t>=lo){lo=t;normal=[0,0,0];normal[i]=v>0?-1:1;}hi=Math.min(hi,Math.max(t0,t1));if(lo>hi)return null;}return normal&&lo<=limit?{dist:lo,normal,point:origin.map((o,i)=>o+direction[i]*lo)}:null;}
 const [u,v,axis]=part.axes,[b,s]=part.bounds;let lo=0,hi=limit,normal=null;
 function plane(value,slope,n){
  if(Math.abs(slope)<1e-10)return value>=-1e-8;
  const t=-value/slope;if(slope>0){if(t>=lo){lo=t;normal=n;}}else hi=Math.min(hi,t);return lo<=hi+1e-9;
 }
 const neg=[0,0,0],pos=[0,0,0];neg[axis]=-1;pos[axis]=1;
 if(!plane(origin[axis]-b[axis],direction[axis],neg)||!plane(b[axis]+s[axis]-origin[axis],-direction[axis],pos))return null;
 const poly=part.poly;
 for(let i=0;i<poly.length;i++){
  const p=poly[i],q=poly[(i+1)%poly.length],dx=q[0]-p[0],dy=q[1]-p[1],len=Math.hypot(dx,dy);
  if(len<1e-10)continue;
  const n=[0,0,0];n[u]=dy/len;n[v]=-dx/len;
  if(!plane(dx*(origin[v]-p[1])-dy*(origin[u]-p[0]),dx*direction[v]-dy*direction[u],n))return null;
 }
 return normal&&lo<=limit?{dist:lo,normal,point:origin.map((x,j)=>x+direction[j]*lo)}:null;
}
export function villagePrismTop(part,x,y,z){
 if(part.pieces)return part.pieces.reduce((top,p)=>Math.max(top,villagePrismTop(p,x,y,z)),0);
 const [b,s]=part.bounds,top=b[1]+s[1],a=[x-.25,b[1]-.001,z-.25],size=[.50,s[1]+.002,.50];
 if(!villagePrismOverlap(a,size,part))return 0;
 if(!part.poly||part.axes[2]===1)return top<=y+.025?top:0;
 // Clip the upright polygon to the character's horizontal support strip.
 const [u,v]=part.axes,vertical=u===1?0:1,horizontal=1-vertical,coord=(u===1?v:u)===0?x:z;
 let points=part.poly;
 for(const [sign,edge] of [[1,coord-.25],[-1,coord+.25]]){
  const clipped=[];
  for(let i=0;i<points.length;i++){
   const p=points[i],q=points[(i+1)%points.length],da=sign*(p[horizontal]-edge),db=sign*(q[horizontal]-edge);
   if(da>=-1e-9)clipped.push(p);
   if((da>=0)!==(db>=0)){const t=da/(da-db);clipped.push(p.map((n,j)=>n+(q[j]-n)*t));}
  }
  points=clipped;
 }
 const height=points.length?Math.max(...points.map(p=>p[vertical])):0;
 return height<=y+.025?height:0;
}

// Sample a delayed server timeline instead of chasing each arriving position.
// A small rate adjustment absorbs network jitter without stopping the walk cycle.
const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
export class VillageNpcMotion {
 constructor(){this.samples=[];this.time=null;this.speed=0;this.walking=false;this.still=0;this.delay=.50;this.offset=null;this.received=null;}
 push(packet,received){
  const stamp=Number.isFinite(packet.motionTime)?packet.motionTime:received/1000,eps=1e-7;
  const reset=Number.isInteger(packet.motionReset)?packet.motionReset:0;
  if(this.motionReset!==undefined&&reset<this.motionReset)return;
  if(this.motionReset!==undefined&&reset!==this.motionReset){
   this.samples=[];this.time=null;this.offset=null;this.received=null;
   this.speed=0;this.walking=false;this.still=0;this.lastFrame=undefined;
  }
  this.motionReset=reset;
  const previous=this.samples.at(-1);
  if(previous&&stamp<=previous.stamp+eps)return;
  // The snapshot's clock is independent of the last movement step. A first
  // snapshot from an idle world may contain a much older simulation timestamp.
  const serverTime=Number.isFinite(packet.serverTime)?Math.max(stamp,packet.serverTime):stamp;
  const measuredOffset=serverTime-received/1000;
  const history=(Array.isArray(packet.motionTrail)?packet.motionTrail:[])
   .filter(q=>Array.isArray(q)&&q.length===6&&q.every(Number.isFinite)&&q[0]<=stamp+eps);
  const receiptGap=this.received===null?0:Math.max(0,(received-this.received)/1000);
  const jumped=previous&&stamp-previous.stamp>receiptGap+.75;
  const missingHistory=previous&&stamp-previous.stamp>1.6&&(!history.length||history[0][0]>previous.stamp+.10);
  // Recover a cold/expired timeline immediately. Do not spend minutes running
  // a clock that starts before all the confirmed positions in the new buffer.
  if(jumped||missingHistory){
   this.samples=[];this.time=null;this.offset=measuredOffset;
   this.speed=0;this.walking=false;this.still=0;this.lastFrame=undefined;
  }
  if(this.offset===null)this.offset=measuredOffset;
  else this.offset+=clamp(measuredOffset-this.offset,-.008,.025);
  for(const q of history){
   if(this.samples.length&&q[0]<=this.samples.at(-1).stamp+eps)continue;
   this.samples.push({stamp:q[0],position:q.slice(1,4),yaw:q[4],pace:Math.max(0,q[5])});
  }
  const v=packet.velocity||[0,0,0],pace=packet.moving?Math.hypot(v[0],v[2]):0;
  if(!this.samples.length||stamp>this.samples.at(-1).stamp+eps)this.samples.push({stamp,position:[...packet.position],yaw:packet.yaw,pace});
  this.received=received;
  if(this.time===null)this.time=Math.max(this.samples[0].stamp,stamp-this.delay);
  while(this.samples.length>96)this.samples.shift();
  // A throttled render loop can also lose the start of its buffered timeline.
  if(this.time<this.samples[0].stamp-eps)this.time=Math.max(this.samples[0].stamp,stamp-this.delay);
 }
 frame(now,dt,sharedTime=null){
  const samples=this.samples,last=samples.at(-1);if(!last)return null;
  const step=clamp(this.lastFrame===undefined?dt:(now-this.lastFrame)/1000,0,.25);this.lastFrame=now;
  const desired=now/1000+this.offset-this.delay;
  const rate=clamp(1+(desired-this.time)*.85,.88,1.12);
  const before=this.time;
  this.time=Number.isFinite(sharedTime)?clamp(sharedTime,samples[0].stamp,last.stamp):Math.min(last.stamp,Math.max(before,before+step*rate));
  while(samples.length>2&&samples[1].stamp<=this.time)samples.shift();
  let a=samples[0],b=a;
  // At the latest confirmed timestamp the last segment still describes
  // this frame's stride. A subsequent stalled clock yields zero below.
  if(this.time>=last.stamp){a=samples.at(-2)||last;b=last;}
  else if(this.time>a.stamp){for(let i=1;i<samples.length;i++){b=samples[i];if(b.stamp>=this.time)break;a=b;}}
  const span=b.stamp-a.stamp,t=span>1e-7?clamp((this.time-a.stamp)/span,0,1):0;
  const position=a.position.map((p,j)=>p+(b.position[j]-p)*t);
  const heading=a.yaw+Math.atan2(Math.sin(b.yaw-a.yaw),Math.cos(b.yaw-a.yaw))*t;
  const segmentSpeed=span>1e-7?Math.hypot(b.position[0]-a.position[0],b.position[2]-a.position[2])/span:0;
  const pace=span>1e-7?(a.pace+(b.pace-a.pace)*t):0;
  const speed=this.time>before+1e-7&&segmentSpeed>.025?Math.min(2.6,Math.max(segmentSpeed,pace*.8))*rate:0;
  this.speed+=(speed-this.speed)*(1-Math.exp(-step*6));
  if(speed>.12){this.walking=true;this.still=0;}else if((this.still+=step)>.30)this.walking=false;
  return {position,yaw:heading,moving:this.walking,speed:this.speed,playback:clamp(this.speed/1.35,.8,1.5),delta:step};
 }
}
// Live player poses are not played from the delayed NPC or traffic timeline.
 // Use the newest confirmed position immediately, with at most 75 ms of
 // bounded horizontal prediction between packets. Never replay old samples.
export class RemotePlayerMotion{
 constructor(){this.sample=null;this.velocity=[0,0];this.offset=[0,0];}
 push(p,received){
  const stamp=Number.isFinite(p.motionTime)?p.motionTime:received/1000;
  const server=Number.isFinite(p.serverTime)?Math.max(stamp,p.serverTime):stamp;
  const prev=this.sample;
  if(prev&&(stamp<prev.stamp||stamp===prev.stamp&&server<prev.server))return;
  if(prev&&stamp===prev.stamp&&p.position.every((v,i)=>v===prev.position[i])&&p.yaw===prev.yaw)return;
  // A displacement is a single contact, not a velocity to extrapolate.
  const pushed=p.hitDisplacement?.some(Boolean)&&p.hitSeq!==prev?.hitSeq;
  const dt=prev&&!pushed?stamp-prev.stamp:0,dx=prev?p.position[0]-prev.position[0]:0,dz=prev?p.position[2]-prev.position[2]:0,dist=Math.hypot(dx,dz);
  const old=prev?this.frame(received):null;
  this.velocity=dt>=.015&&dt<=.35&&dist<=dt*6.4+.12&&dist>.008?[dx/dt,dz/dt]:[0,0];
  const speed=Math.hypot(...this.velocity);if(speed>6.4)this.velocity=this.velocity.map(v=>v*6.4/speed);
  if(Math.abs(p.position[1]-(prev?.position[1]??p.position[1]))>.12)this.velocity=[0,0];
  this.sample={stamp,server,hitSeq:p.hitSeq,position:p.position.slice(),yaw:p.yaw,received,age:clamp(server-stamp,0,.075)};
  // Only soften a small prediction overshoot. Never hold a newer confirmed
  // pose back behind the old rendered pose, and never smooth teleport/reset.
  const projected=this.frame(received,null,true);
  const error=old?[old.position[0]-projected.position[0],old.position[2]-projected.position[2]]:[0,0];
  const overshot=error[0]*this.velocity[0]+error[1]*this.velocity[1]>0||!speed;
  this.offset=dt>0&&dt<=.35&&dist<2&&overshot&&Math.hypot(...error)<.22?error:[0,0];
 }
 frame(now,blocked=null,ignoreOffset=false){
  const s=this.sample;if(!s)return null;
  const elapsed=Math.max(0,(now-s.received)/1000),ahead=Math.min(.075,s.age+elapsed);
  const f=ignoreOffset?0:Math.exp(-elapsed/.030);
  let position=[s.position[0]+this.velocity[0]*ahead+this.offset[0]*f,s.position[1],s.position[2]+this.velocity[1]*ahead+this.offset[1]*f];
  if(blocked&&(position[0]!==s.position[0]||position[2]!==s.position[2])&&blocked(position))position=s.position.slice();
  return {position,yaw:s.yaw,moving:elapsed<.14&&Math.hypot(...this.velocity)>.12};
 }
}
export function villageFallPose(age,side=1,duration=.78){
 const t=clamp(age/Math.max(.1,duration),0,1),e=t*t*(3-2*t),bounce=t===1?0:Math.sin(Math.PI*t)*.035;
 return {tilt:side*Math.PI/2*e,lift:.19*e+bounce,fallen:t===1};
}
// A game avatar reacts, loses balance, bends its knees and settles.
export function villageDefeatPose(age,zone,side=1,impact=null){
 // A fatal impact tips the body around the horizontal axis perpendicular
 // to the shot. Preserve yaw, including oblique falls, without spinning the
 // avatar to face a compass direction before it can react.
 if(impact?.fatalHit&&Array.isArray(impact.hitDirection)){
  const [dx,,dz]=impact.hitDirection,len=Math.hypot(dx,dz);
  if(len>.001){
   const f=clamp(impact.hitStrength||0,0,1),blast=impact.hitWeapon==='launcher';
   const yaw=impact.yaw||0,c=Math.cos(yaw),s=Math.sin(yaw);
   const x=(dx*c-dz*s)/len,z=(dx*s+dz*c)/len;
   const duration=blast?.71:zone==='head'?.59:zone?.endsWith('-leg')?.94:.84;
   const t=clamp(age/duration,0,1),start=clamp(t/.27,0,1);
   const contact=clamp((t-.05)/.77,0,1),settle=clamp((t-.82)/.18,0,1);
   const kick=Math.sin(Math.PI*start),drop=contact*contact*(2-contact);
   const rebound=Math.sin(Math.PI*settle);
   const knee=Math.sin(Math.PI*clamp((t-.04)/.76,0,1));
   const lift=blast?.34*f*Math.sin(Math.PI*clamp(t/.77,0,1)):0;
   // Roll around the spine while falling so the lower arm doesn't end up
   // below the ground. The bent legs need a small extra pitch when prone.
   const prone=z<0,twist=Math.atan2(prone?-x:x,Math.abs(z))*drop;
   return {axisX:z,axisZ:-x,tilt:drop*(Math.PI*.5+(prone?.075:0))+kick*(.072+.18*f)-rebound*.052,
    roll:0,twist,lift:(prone?.185:.195)*drop+lift+.037*rebound,fallen:t===1,
    kneel:knee*(blast?.29:.56)+.19*drop,reach:(.72+.35*f)*kick-.11*knee+.18*drop,
    brace:(.27+.38*f)*knee+.21*drop,side:Math.sign(x||side)};
  }
 }
 const duration=zone==='head' ? .55 : zone==='left-leg'||zone==='right-leg' ? 1.06 : .86;
 const t=clamp(age/duration,0,1),recoil=Math.sin(Math.PI*clamp(t/.31,0,1));
 const kneel=Math.sin(Math.PI*clamp((t-.12)/.65,0,1));
 const a=clamp((t-.12)/.88,0,1),e=a*a*(3-2*a);
 return {tilt:side*(Math.PI/2*e-.10*recoil),lift:.19*e-.055*kneel+Math.sin(Math.PI*a)*.025,
  roll:side*.19*recoil*(1-e),kneel:.58*kneel+.20*e,reach:.85*recoil+.18*e,fallen:t===1};
}
// Site coordinates and the four damage stages are in a small floating-point
// texture. Only damaged faces evaluate nearest sites; original GLB UVs stay intact.
const fragmentHeader=`
varying vec3 vVillageWorld;
uniform vec3 villageOrigin;
uniform vec3 villageSize;
uniform sampler2D villageSites;
uniform float villageChanged;
uniform float villageHasDoor;
uniform vec3 villageDoorMin;
uniform vec3 villageDoorMax;
uniform float villageInteriorClear;
uniform vec3 villageInteriorMin;
uniform vec3 villageInteriorMax;
uniform float villageFacadeClear;
uniform vec3 villageFacadeMin;
uniform vec3 villageFacadeMax;
bool villageFacadeHole(vec3 p){return villageFacadeClear>0.5&&all(greaterThanEqual(p,villageFacadeMin))&&all(lessThanEqual(p,villageFacadeMax));}
bool villageInteriorHole(vec3 p){return villageInteriorClear>0.5&&all(greaterThanEqual(p,villageInteriorMin))&&all(lessThanEqual(p,villageInteriorMax));}
bool villageDoorHole(vec3 p){return villageHasDoor>0.5&&all(greaterThanEqual(p,villageDoorMin))&&all(lessThanEqual(p,villageDoorMax));}
float villageStageAt(vec3 p){
 if(villageChanged<0.5)return 0.0;
 vec3 q=clamp((p-villageOrigin)/villageSize,0.0,0.999999);
 float face=-1.0;
 if(q.y<0.025)face=0.0;
 else if(q.y>=0.86)face=1.0;
 else if(q.x<0.085)face=2.0;
 else if(q.x>=0.915)face=3.0;
 else if(q.z<0.085)face=4.0;
 else if(q.z>=0.915)face=5.0;
 else {
  vec3 d=min(q,1.0-q)*villageSize;
  if(d.x<=d.y&&d.x<=d.z)face=q.x<0.5?2.0:3.0;
  else if(d.y<=d.z)face=q.y<0.5?0.0:1.0;
  else face=q.z<0.5?4.0:5.0;
 }
 float fy=(face+0.5)/6.0;
 vec4 meta=texture2D(villageSites,vec2(0.5/65.0,fy));
 if(meta.y<0.5)return 0.0;
 vec3 local=p-villageOrigin;
 vec2 uv=face<1.5?local.xz:face<3.5?local.zy:local.xy;
 float nearest=1e20,stage=0.0;
 for(int i=0;i<64;i++){
  if(float(i)>=meta.x)break;
  vec4 sampleSite=texture2D(villageSites,vec2((float(i)+1.5)/65.0,fy));
  vec2 delta=uv-sampleSite.xy;float dist=dot(delta,delta);
  if(dist<nearest){nearest=dist;stage=sampleSite.w;}
 }
 return stage;
}
`;
export function patchVillageShader(shader,uniforms){
 Object.assign(shader.uniforms,uniforms);
 shader.vertexShader='varying vec3 vVillageWorld;\n'+shader.vertexShader.replace('#include <project_vertex>',`#include <project_vertex>
 #ifdef SETTLEMENT_FALL
  vVillageWorld=priorPosition;
 #else
  vVillageWorld=(modelMatrix*vec4(transformed,1.0)).xyz;
 #endif`);
 shader.fragmentShader=fragmentHeader+shader.fragmentShader.replace('#include <clipping_planes_fragment>','#include <clipping_planes_fragment>\nif(villageDoorHole(vVillageWorld)||villageInteriorHole(vVillageWorld)||villageFacadeHole(vVillageWorld))discard;float villageStage=villageStageAt(vVillageWorld);if(villageStage>3.5)discard;');
 // Baked contact falloff near the footing. Reuse the damage mask's
 // existing world coordinate, with no extra texture or shadow pass.
 if(shader.fragmentShader.includes('#include <aomap_fragment>')){
  // Only upward-facing surfaces above the occupied storey collect snow.
  shader.fragmentShader='uniform float villageSnow;\n'+shader.fragmentShader.replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
   if(villageSnow>.001){
    float roofHeight=(vVillageWorld.y-villageOrigin.y)/max(.1,villageSize.y);
    float snow=villageSnow*smoothstep(.59,.78,roofHeight)*smoothstep(.12,.78,dot(normal,viewMatrix[1].xyz));
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.69,.77,.87),.91*snow);
   }`);
  shader.fragmentShader=shader.fragmentShader.replace('#include <aomap_fragment>',`#include <aomap_fragment>
   reflectedLight.indirectDiffuse *= .65+.35*smoothstep(0.,.68,abs(vVillageWorld.y-villageOrigin.y));`);
 }
 // Only fully destroyed cells change the surface silhouette. Intact fragments
 // retain their original texture; local impact decals show individual hits.
}
// Both the shader and decal projection use the actual shared door prism.
export function villageDoorClearance(row){
 const d=row.door,[p,s]=row.bounds;
 if(!d)return [new THREE.Vector3(),new THREE.Vector3()];
 const x0=d.side===1?d.front-s[0]*.085:d.front,x1=d.side===1?d.front:d.front+s[0]*.085;
 return [new THREE.Vector3(x0-.14,p[1]+s[1]*.025+.001,d.z-d.width/2),
         new THREE.Vector3(x1+.14,d.height+.001,d.z+d.width/2)];
}
export function villageMaskAccept(u,p){
 const inside=(lo,hi)=>p.x>=lo.value.x&&p.x<=hi.value.x&&p.y>=lo.value.y&&p.y<=hi.value.y&&p.z>=lo.value.z&&p.z<=hi.value.z;
 return !(u.villageHasDoor.value&&inside(u.villageDoorMin,u.villageDoorMax))
     &&!(u.villageInteriorClear.value&&inside(u.villageInteriorMin,u.villageInteriorMax))
     &&!(u.villageFacadeClear.value&&inside(u.villageFacadeMin,u.villageFacadeMax));
}
// Mirror the shader's face selection when raycasting a visual surface for a decal.
export function villageSurfaceIntact(row,point){
 if(burnedOut(row))return false;
 if(row.door){const [lo,hi]=villageDoorClearance(row);if(new THREE.Box3(lo,hi).containsPoint(point))return false;}
 const [origin,size]=row.bounds,p=point.toArray(),q=p.map((x,j)=>clamp((x-origin[j])/size[j],0,.999999));
 let face;
 if(q[1]<.025)face=0;else if(q[1]>=.86)face=1;
 else if(q[0]<.085)face=2;else if(q[0]>=.915)face=3;
 else if(q[2]<.085)face=4;else if(q[2]>=.915)face=5;
 else{const d=q.map((x,j)=>Math.min(x,1-x)*size[j]);face=d[0]<=d[1]&&d[0]<=d[2]?(q[0]<.5?2:3):d[1]<=d[2]?(q[1]<.5?0:1):(q[2]<.5?4:5);}
 let nearest=Infinity,part=null;
 for(const cell of villageFaces(row)[face].parts){
  const distance=(p[cell.axes[0]]-cell.site[0])**2+(p[cell.axes[1]]-cell.site[1])**2;
  if(distance<nearest){nearest=distance;part=cell;}
 }
 return !!part&&(row.damage?.[part.index]||0)<4;
}
// Exposed stone/mortar sides generated from precisely the hotel's fracture boundary.
export function villageCutGeometry(row){
 const pos=[],norm=[],uv=[];
 for(const {w,parts} of villageFaces(row)){
  const cells=parts.filter(p=>(row.damage?.[p.index]||0)>=4).map(p=>[p.c,p.r,4]);
  if(!cells.length)continue;
  for(const f of boundary(w,cells).cuts){
   const points=f.points,n=f.n;
   for(let i=1;i<points.length-1;i++){
    let a=points[0],b=points[i],c=points[i+1];
    const ab=new THREE.Vector3(...b).sub(new THREE.Vector3(...a)),ac=new THREE.Vector3(...c).sub(new THREE.Vector3(...a));
    if(ab.cross(ac).dot(new THREE.Vector3(...n))<0)[b,c]=[c,b];
    for(const p of [a,b,c]){const q=p.map((x,j)=>x+w.p[j]);pos.push(...q);norm.push(...n);uv.push((Math.abs(n[0])>.5?q[2]:q[0])/.7,(Math.abs(n[1])>.5?q[2]:q[1])/.7);}
   }
  }
 }
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(norm,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));if(pos.length)g.computeBoundingSphere();return g;
}
function cutTexture(){
 const n=64,data=new Uint8Array(n*n*4);let seed=90871;
 for(let i=0;i<n*n;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;const x=i%n,y=Math.floor(i/n),v=128+Math.round(seed/4294967296*70+14*Math.sin(x*1.7+y*.9));data.set([v,Math.round(v*.91),Math.round(v*.81),255],i*4);}
 const map=new THREE.DataTexture(data,n,n,THREE.RGBAFormat);map.colorSpace=THREE.SRGBColorSpace;map.wrapS=map.wrapT=THREE.RepeatWrapping;map.needsUpdate=true;return map;
}
export class VillageDamageMask{
 constructor(row,{nativeOnly=false,snowCover={value:0}}={}){
  this.nativeOnly=nativeOnly;
  this.data=new Float32Array(65*6*4);this.texture=new THREE.DataTexture(this.data,65,6,THREE.RGBAFormat,THREE.FloatType);
  this.texture.minFilter=this.texture.magFilter=THREE.NearestFilter;this.texture.generateMipmaps=false;this.texture.flipY=false;
  const [doorMin,doorMax]=villageDoorClearance(row);
  this.uniforms={villageSnow:snowCover,villageOrigin:{value:new THREE.Vector3(...row.bounds[0])},villageSize:{value:new THREE.Vector3(...row.bounds[1])},villageSites:{value:this.texture},villageChanged:{value:0},
   villageInteriorClear:{value:0},villageInteriorMin:{value:new THREE.Vector3()},villageInteriorMax:{value:new THREE.Vector3()},
   villageFacadeClear:{value:0},villageFacadeMin:{value:new THREE.Vector3()},villageFacadeMax:{value:new THREE.Vector3()},
   villageHasDoor:{value:row.door?1:0},villageDoorMin:{value:doorMin},villageDoorMax:{value:doorMax}};
  // Only the imported shell is cleared. New physical facade panels, floor
  // and cut surfaces share damage but never inherit the native-model crop.
  this.nativeUniforms={...this.uniforms,villageHasDoor:{value:0},villageInteriorClear:{value:0},villageInteriorMin:{value:new THREE.Vector3()},villageInteriorMax:{value:new THREE.Vector3()},
   villageFacadeClear:{value:0},villageFacadeMin:{value:new THREE.Vector3()},villageFacadeMax:{value:new THREE.Vector3()}};
  this.cuts=nativeOnly?new THREE.Group():new THREE.Mesh(new THREE.BufferGeometry(),new THREE.MeshStandardMaterial({color:0xc3b2a0,map:cutTexture(),roughness:.98,side:THREE.DoubleSide}));
  if(!nativeOnly){
  this.cuts.material.onBeforeCompile=shader=>{patchVillageShader(shader,this.uniforms);shader.fragmentShader=shader.fragmentShader.replace('float villageStage=villageStageAt(vVillageWorld);if(villageStage>3.5)discard;','');};
  this.cuts.material.customProgramCacheKey=()=> 'village-cut-door-v2-fitted';
  this.cuts.castShadow=true;this.cuts.receiveShadow=true;
  }else this.cuts.visible=false;
  this.key=null;this.update(row);
 }
 update(row){
  const key=JSON.stringify(row.damage||{});if(key===this.key)return;
  this.key=key;
  if(burnedOut(row)){this.cuts.visible=false;return;}
  this.data.fill(0);let changed=false;
  for(const [face,f] of villageFaces(row).entries()){
   const offset=face*65*4;
   this.data[offset]=f.parts.length;
   for(let j=0;j<f.parts.length;j++){
    const p=f.parts[j],stage=Math.max(0,Math.min(4,row.damage?.[p.index]||0)),k=offset+(j+1)*4;
    this.data.set([p.site[0]-row.bounds[0][p.axes[0]],p.site[1]-row.bounds[0][p.axes[1]],p.index,stage],k);
    if(stage){changed=true;this.data[offset+1]=1;}
   }
  }
  this.uniforms.villageChanged.value=changed?1:0;this.texture.needsUpdate=true;
  // Native assets originally discarded damaged pixels without giving the
  // opened plaster a thickness. Only allocate the Voronoi rim once a cell
  // has actually broken. Keep an undamaged original free of extra meshes.
  if(this.nativeOnly){
   const open=Object.values(row.damage||{}).some(v=>v>=4);
   const geometry=open?villageCutGeometry(row):null;
   if(geometry?.attributes.position.count){
    if(!this.rim){
     const material=new THREE.MeshStandardMaterial({color:0xb5a290,map:cutTexture(),roughness:.99,side:THREE.DoubleSide});
     // Keep the doorway clear in the exposed layer.
     material.onBeforeCompile=shader=>{
      patchVillageShader(shader,this.uniforms);
      shader.fragmentShader=shader.fragmentShader.replace('if(villageStage>3.5)discard;','');
     };
     material.customProgramCacheKey=()=> 'village-native-fracture-rim';
     this.rim=new THREE.Mesh(geometry,material);
     this.rim.name='Exposed masonry '+row.id;
     this.rim.receiveShadow=true;this.rim.userData.noImpact=true;this.cuts.add(this.rim);
    }else{this.rim.geometry.dispose();this.rim.geometry=geometry;}
   }else{geometry?.dispose();this.clearRim();}
   this.cuts.visible=!!this.rim;
  }else{
   this.cuts.geometry.dispose();this.cuts.geometry=villageCutGeometry(row);
   this.cuts.visible=this.cuts.geometry.attributes.position.count>0;
  }
 }
 clearRim(){
  const target=this.rim;if(!target)return;
  target.removeFromParent();target.geometry.dispose();target.material.map.dispose();target.material.dispose();this.rim=null;
 }
 attach(root,native=false){
  const copies=new Map(),owned=new Set(),uniforms=native?this.nativeUniforms:this.uniforms;
  function patch(m,visible){
   if(!native){m.side=THREE.DoubleSide;m.shadowSide=THREE.DoubleSide;}
   const before=m.onBeforeCompile,cache=m.customProgramCacheKey();
   m.onBeforeCompile=function(shader,renderer){before.call(this,shader,renderer);patchVillageShader(shader,uniforms);};
   m.customProgramCacheKey=()=>cache+'|village-voronoi-v7-native|'+native+'|'+visible;m.needsUpdate=true;owned.add(m);return m;
  }
  function clone(m){if(!copies.has(m))copies.set(m,patch(m.clone(),true));return copies.get(m);}
  root.traverse(o=>{
   if(!o.isMesh)return;
   if(o.userData.villageWindow){o.castShadow=false;o.receiveShadow=true;return;}
   const original=Array.isArray(o.material)?o.material[0]:o.material;
   o.material=Array.isArray(o.material)?o.material.map(clone):clone(o.material);
   const alpha={map:original.map||null,alphaMap:original.alphaMap||null,alphaTest:original.alphaTest||0};
   o.customDepthMaterial=patch(new THREE.MeshDepthMaterial({...alpha,depthPacking:THREE.RGBADepthPacking}),false);
   o.customDistanceMaterial=patch(new THREE.MeshDistanceMaterial(alpha),false);
   o.castShadow=!o.userData.noodleShopDetail;o.receiveShadow=true;
  });
  const detach=bindCollapseMask(root,'village',shader=>patchVillageShader(shader,uniforms));
  return ()=>{detach();for(const m of owned)m.dispose();};
 }
 dispose(){this.clearRim();this.texture.dispose();this.cuts.removeFromParent();this.cuts.geometry?.dispose();this.cuts.material?.map?.dispose();this.cuts.material?.dispose();}
}
export class VillageRubble{
 constructor(scene){
  this.contacts=new DebrisContacts();this.scene=scene;this.items=[];
  const pane=new THREE.BufferGeometry();
  pane.setAttribute('position',new THREE.Float32BufferAttribute([-.5,-.4,0,.5,-.25,0,-.18,.65,0],3));
  pane.computeVertexNormals();
  const stone=new THREE.MeshStandardMaterial({color:0x9d8873,roughness:.96});
  const glass=new THREE.MeshStandardMaterial({color:0xc2e8ee,metalness:.12,roughness:.15,transparent:true,opacity:.76,side:THREE.DoubleSide,depthWrite:false});
  this.batches=[new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1,0),stone,80),new THREE.InstancedMesh(pane,glass,80)];
  for(const mesh of this.batches){
   mesh.name='Village debris';mesh.userData.noImpact=true;mesh.count=0;
   mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);mesh.frustumCulled=false;
  }
 }
 spawn(part){
  const [b,s]=part.bounds,glass=!!part.windowPane;
  // Even a multi-cell vehicle impact draws at most two batches.
  const mesh=this.batches[glass?1:0];
  for(let i=0;i<(glass?15:5)&&this.items.length<80;i++){
   const pose=new THREE.Object3D(),r=glass?(.045+Math.random()*.09):(.08+Math.random()*.13);
   pose.position.set(...b.map((n,j)=>n+s[j]*(.15+Math.random()*.7)));
   pose.scale.set(r,r*.75,r*.8);pose.rotation.set(Math.random()*3,Math.random()*3,0);
   this.items.push({pose,mesh,velocity:new THREE.Vector3((Math.random()-.5)*1.8,Math.random()*1.2,(Math.random()-.5)*1.8),age:0,r,life:glass?4.5:7});
   pose.updateMatrix();mesh.setMatrixAt(mesh.count++,pose.matrix);
  }
  if(mesh.count&&!mesh.parent)this.scene.add(mesh);
  mesh.instanceMatrix.needsUpdate=true;
 }
 step(dt){
  if(!this.items.length)return;
  this.contacts.begin(dt);
  for(let i=this.items.length-1;i>=0;i--){
   const e=this.items[i],p=e.pose.position;e.age+=dt;
   if(e.age>e.life){this.items.splice(i,1);continue;}
   e.velocity.y-=9.81*dt;p.addScaledVector(e.velocity,dt);e.pose.rotation.x+=dt*2;
   if(p.y<e.r*.65){p.y=e.r*.65;e.velocity.y=Math.max(0,-e.velocity.y*.23);e.velocity.x*=.6;e.velocity.z*=.6;}
   this.contacts.addPosition(e.pose.id,p,e.r*.77,1/e.r,e.velocity);
  }
  this.contacts.solve(this.scene);
  if(!this.items.length||this.contacts.bodies.size>256)this.contacts.clear();
  for(const mesh of this.batches)mesh.count=0;
  for(const {mesh,pose} of this.items){pose.updateMatrix();mesh.setMatrixAt(mesh.count++,pose.matrix);}
  for(const mesh of this.batches){
   if(mesh.count)mesh.instanceMatrix.needsUpdate=true;
   else if(mesh.parent){mesh.removeFromParent();mesh.dispose();}
  }
 }
 clear(){
  this.contacts.clear();this.items=[];
  for(const mesh of this.batches){mesh.count=0;mesh.removeFromParent();mesh.dispose();}
 }
}

// Two static batches per burned plot. Only witnesses of the collapse see the
// falling timbers and cooling embers. A rejoin gets the identical settled ruin.
export function burnedPlot(row,falling,source=null){
 const [[x,y,z],[width,h,depth]]=row.bounds;
 // Scale broken beams to fit small cabins and player-built structures.
 const w=Math.max(5,width),d=Math.max(5,depth);
 let seed=0;
 for(const ch of row.id)seed=(Math.imul(seed,31)+ch.charCodeAt(0))>>>0;
 const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
 const root=new THREE.Group(),pose=new THREE.Object3D(),color=new THREE.Color();
 root.name='Burned foundation '+row.id;
 const apron=['police','firehouse','fuel','workshop','hospital'].includes(row.id);
 root.position.set(x+width/2,apron?Math.max(y,.06):y,z+depth/2);
 root.scale.set(width/w,1,depth/d);
 const boxes=[],stones=[],embers=[],drops=[];
 let collapse=falling&&source?collapseSettlement(row,source,root):null;
 function add(batch,rgb,x,y,z,a,b,c,yaw=0,tilt=0,roll=0,drop=0){
  pose.position.set(x,y,z);pose.scale.set(a,b,c);pose.rotation.set(tilt,yaw,roll,'YXZ');
  pose.updateMatrix();
  batch.push({matrix:pose.matrix.clone(),tint:color.setHex(rgb).multiplyScalar(.62+rand()*.65).clone(),drop});
 }
 // Soot-stained footprint and interrupted courses of masonry at the corners.
 add(boxes,0x262221,0,.013,0,w,.04,d);
 for(const side of [-1,1])for(const axis of [0,1]){
  const length=axis?d:w,offset=side*((axis?w:d)/2-.17);
  for(let i=0;i<5;i++)for(let j=0;j<Math.floor(length/.42);j++){
   const u=(j+.5+(i%2)*.5)*.42-length/2;
   if(i+.45>5.6*(2*Math.abs(u)/length)**3)continue;
   add(boxes,rand()>.42?0x645347:0x484441,axis?offset:u,.085+i*.166,axis?u:offset,
       .40,.156,.29,(axis?Math.PI/2:0)+rand()*.12-.06,0,rand()*.06-.03);
  }
 }
 // Cracked slate sheets slump inward, still attached to scorched rafters.
 for(const side of [-1,1]){
  const cx=side*w*.21,cz=-side*d*.18,angle=side*(.35+rand()*.5),slope=.27+rand()*.18;
  for(let i=-5;i<=5;i++){
   const u=i*.235,v=(rand()-.5)*.23,depth=1.3+rand()*.85;
   add(boxes,i%4?0x5c595a:0x3e3024,cx+u*Math.cos(angle)+v*Math.sin(angle),.46-v*slope,cz-u*Math.sin(angle)+v*Math.cos(angle),
       .238,i%4?.08:.19,depth,angle,slope,rand()*.15,h*.66);
  }
 }
 for(let i=0;i<32;i++){
  const length=.45+rand()*2.9,roll=rand()*.68-.34;
  add(boxes,i%5?0x392d25:0x765741,(rand()-.5)*(w-length),.12+Math.abs(roll)*length*.5,(rand()-.5)*(d-length),
      length,.12,.16,rand()*Math.PI,0,roll,h*(.3+rand()*.55));
 }
 for(let i=0;i<300;i++){
  const u=(rand()-.5)*(w+.65),v=(rand()-.5)*(d+.65);
  const mound=Math.max(0,1-1.6*Math.hypot(u/w,v/d)),r=.065+rand()**2*(.22+mound*.43);
  add(stones,[0x312c29,0x514b44,0x73655a,0x403936,0x857a72][i%5],u,r*.34,v,r*1.35,r*.77,r,rand()*6,rand(),rand(),rand()*h*.55);
  if(i%5===0)add(embers,0xff4711,u,r*1.06,v,r*.37,.016,.018,rand()*6);
 }
 function batch(items,geometry,material){
  const mesh=new THREE.InstancedMesh(geometry,material,items.length);
  mesh.receiveShadow=true;mesh.userData.noImpact=true;
  items.forEach(({matrix,tint,drop},i)=>{
   mesh.setMatrixAt(i,matrix);mesh.setColorAt(i,tint);
   if(falling&&!collapse&&drop)drops.push({mesh,index:16*i+13,y:matrix.elements[13],drop});
  });
  root.add(mesh);
  return mesh;
 }
 batch(boxes,new THREE.BoxGeometry(),new THREE.MeshStandardMaterial({roughness:1,map:cutTexture()}));
 batch(stones,new THREE.IcosahedronGeometry(1),new THREE.MeshStandardMaterial({roughness:1}));
 let glow=null,age=0;
 if(falling)glow=batch(embers,new THREE.BoxGeometry(),new THREE.MeshBasicMaterial({transparent:true,opacity:0,depthWrite:false}));
 function release(mesh){mesh.removeFromParent();mesh.dispose();mesh.material.map?.dispose();mesh.material.dispose();mesh.geometry.dispose();}
 function step(dt){
  if(collapse&&!collapse.step(dt)){collapse.dispose();collapse=null;}
  if(!glow)return;
  age+=dt;
  if(drops.length){
   // Instance matrices are column-major. Only the vertical offset changes.
   const distance=4.905*age*age;
   for(const {mesh,index,y,drop} of drops)mesh.instanceMatrix.array[index]=y+Math.max(0,drop-distance);
   for(const mesh of root.children)if(mesh!==glow)mesh.instanceMatrix.needsUpdate=true;
   if(distance>=h){drops.length=0;for(const mesh of root.children)mesh.computeBoundingSphere();}
  }
  glow.material.opacity=clamp((age-1)*3,0,1)*clamp(1-age/9,0,1)*(.84+.13*Math.sin(age*12));
  if(age>=9){release(glow);glow=null;}
 }
 step(0);
 return {root,step,dispose(){collapse?.dispose();collapse=null;root.removeFromParent();for(const mesh of [...root.children])release(mesh);}};
}

// Municipal halls and site buildings have no interchangeable damage panels.
// Darken the actual meshes at the point of origin, including instanced walls.
// Loaded construction templates share material instances across rebuilds.
const scorchUniforms=new WeakMap();
export function buildingScorch(root,scar){
 if(!root)return;
 const key=scar?scar.point.join(',')+':'+scar.stage:'';
 if(root.userData.scorchKey===key)return;
 root.userData.scorchKey=key;
 root.traverse(node=>{
  if(!node.isMesh)return;
  for(const material of Array.isArray(node.material)?node.material:[node.material]){
   let uniform=scorchUniforms.get(material);
   if(!scar){if(uniform)uniform.value.w=0;continue;}
   if(!uniform){
    uniform={value:new THREE.Vector4()};
    scorchUniforms.set(material,uniform);
    const before=material.onBeforeCompile,prior=material.customProgramCacheKey();
    material.onBeforeCompile=function(shader,renderer){
     before.call(this,shader,renderer);
     shader.uniforms.fireScar=uniform;
     shader.vertexShader='varying vec3 vSoot;\n'+shader.vertexShader.replace('#include <project_vertex>',`#include <project_vertex>
      vec4 sootPosition=vec4(transformed,1.);
      #ifdef USE_INSTANCING
       sootPosition=instanceMatrix*sootPosition;
      #endif
      vSoot=(modelMatrix*sootPosition).xyz;`);
     shader.fragmentShader='varying vec3 vSoot;uniform vec4 fireScar;\n'+shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
      if(fireScar.w>0.){
       vec3 v=vSoot-fireScar.xyz;
       float n=sin((v.x+v.z)*8.2+sin(v.y*3.1))*.13+sin((v.x-v.z)*17.2-v.y)*.048;
       if(v.y>0.)v.y*=.54;
       float soot=1.-smoothstep(.20,1.,length(v)/fireScar.w+n);
       diffuseColor.rgb*=mix(vec3(1.),vec3(.11,.072,.054),soot);
      }`);
    };
    material.customProgramCacheKey=()=>prior+'|building-scorch-v1';
    material.needsUpdate=true;
   }
   uniform.value.set(...scar.point,1.8+scar.stage*1.35);
  }
 });
}
