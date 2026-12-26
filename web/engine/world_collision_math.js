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
 const {half:h,step:s,heights:a}=doc,n=Math.round(h*2/s)+1;
 const u=Math.max(0,Math.min(n-1,(x+h)/s)),v=Math.max(0,Math.min(n-1,(z+h)/s)),i=Math.min(n-2,Math.floor(u)),j=Math.min(n-2,Math.floor(v)),f=u-i,g=v-j,k=j*n+i;
 const A=a[k],B=a[k+1],C=a[k+n],D=a[k+n+1];
 return (f+g<=1?A+(B-A)*f+(C-A)*g:D+(C-D)*(1-f)+(B-D)*(1-g))/100;
}
export function terrainWater(doc,x,z){
 if(!doc)return 0;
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
