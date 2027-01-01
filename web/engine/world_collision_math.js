// Shared exact terrain and prism collision queries; safe in workers.
// The decoder structurally shares unchanged rows and cell lists. A new
// packet alone does not imply a different roof or driving corridor.
export function sameCollisionCell(before,after,key){
 const old=before.spatial.cells[key],indices=after.spatial.cells[key];
 if(old!==indices)return false;
 if(!indices)return true;
 for(const i of indices){
  const a=before[i],b=after[i];
  if(a===b)continue;
  // bindSceneIndex wraps fixed tree slots anew even on door-only edits.
  if(a?.kind!=='tree'||b?.kind!=='tree'||a.id!==b.id||a.bounds!==b.bounds||
     a.collisionInactive!==b.collisionInactive||a.hp!==b.hp)return false;
 }
 return true;
}

export function terrainHeight(doc,x,z){
 if(!doc)return 0;
 if(x>doc.half&&doc.frontier)return -5;
 const {half:h,step:s,heights:a}=doc,n=Math.round(h*2/s)+1,rows=a.length/n;
 const u=Math.max(0,Math.min(n-1,(x+h)/s)),v=Math.max(0,Math.min(rows-1,(z+h)/s)),i=Math.min(n-2,Math.floor(u)),j=Math.min(rows-2,Math.floor(v)),f=u-i,g=v-j,k=j*n+i;
 const A=a[k],B=a[k+1],C=a[k+n],D=a[k+n+1];
 const base=(f+g<=1?A+(B-A)*f+(C-A)*g:D+(C-D)*(1-f)+(B-D)*(1-g))/100;
 const e=doc.estateGrade;if(!e)return base;
 const [cx,cz]=e.center,[ox,oz]=e.origin,[nx,nz]=e.size,d=e.step;
 const p=(z-cz-ox)/d,q=(cx-x-oz)/d;
 if(p<0||q<0||p>nx-1||q>nz-1)return base;
 const ix=Math.min(nx-2,Math.floor(p)),iz=Math.min(nz-2,Math.floor(q)),r=p-ix,t=q-iz,k2=iz*nx+ix,b=e.heights;
 const a0=b[k2],b0=b[k2+1],c0=b[k2+nx],d0=b[k2+nx+1];
 return Math.max(base,(r+t<=1?a0+(b0-a0)*r+(c0-a0)*t:d0+(c0-d0)*(1-r)+(b0-d0)*(1-t))/100);
}
export function frontierLine(points,value,column=1){
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i];
  if(value<=b[0])return a[column]+(b[column]-a[column])*Math.max(0,value-a[0])/(b[0]-a[0]);
 }
 return points[points.length-1][column];
}
export function terrainWater(doc,x,z){
 if(!doc)return 0;
 const coast=doc.frontier;
 if(coast&&(x>=131||z< -40)&&x<=coast.east&&z>=-doc.half&&z<=(doc.south??doc.half)){
  const r=coast.river;
  if(((x>=131&&x>=frontierLine(coast.shore,z)-2)||
     (z> -103&&z< -40&&x>=-doc.half&&x<=155&&Math.abs(z-frontierLine(r,x))<frontierLine(r,x,2)+2))&&
     terrainHeight(doc,x,z)<coast.level-.025)return coast.level;
 }
 for(const l of doc.lakes||[])if(Math.hypot((x-l.x)/l.rx,(z-l.z)/l.rz)<1&&terrainHeight(doc,x,z)<l.level-.025)return l.level;
 return 0;
}

export function villagePrismOverlap(a,s,part){
 if(part.pieces)return part.pieces.some(p=>villagePrismOverlap(a,s,p));
 const [b,t]=part.bounds;
 if(!a.every((x,j)=>x<b[j]+t[j]-1e-8&&x+s[j]>b[j]+1e-8))return false;
 if(!part.poly)return true;
 const [u,v]=part.axes,poly=part.poly;
 for(let i=0;i<poly.length;i++){
  const p=poly[i],q=poly[(i+1)%poly.length],nx=q[1]-p[1],ny=p[0]-q[0];
  if(Math.abs(nx)+Math.abs(ny)<1e-10)continue;
  const nearest=nx*(nx>=0?a[u]:a[u]+s[u])+ny*(ny>=0?a[v]:a[v]+s[v]);
  if(nearest>=nx*p[0]+ny*p[1]-1e-8)return false;
 }
 return true;
}
