import * as THREE from 'three';

// Same disjoint boxes and piece order as harbor_fracture.subtract on the
// server. The first-person controller uses these while awaiting a new grid.
const eps=1e-6;
function subtract(bounds,cut){
 const [p,s]=bounds,lo=p.slice(),hi=p.map((v,i)=>v+s[i]),end=lo.map((_,i)=>cut[i]+cut[i+3]);
 for(let i=0;i<3;i++)if(Math.min(hi[i],end[i])-Math.max(lo[i],cut[i])<=eps)return [bounds];
 const pieces=[];
 for(let i=0;i<3;i++){
  if(cut[i]-lo[i]>eps){
   const edge=hi.slice();edge[i]=cut[i];
   pieces.push([lo.slice(),edge.map((v,j)=>v-lo[j])]);lo[i]=cut[i];
  }
  if(hi[i]-end[i]>eps){
   const edge=lo.slice();edge[i]=end[i];
   pieces.push([edge,hi.map((v,j)=>v-edge[j])]);hi[i]=end[i];
  }
 }
 return pieces;
}
export function carve(bounds,cuts){
 let pieces=[bounds];
 for(const cut of cuts)pieces=pieces.flatMap(b=>subtract(b,cut));
 return pieces;
}
// The same sampled round profiles as the server. Slope subdivisions
// are bounded by radial change, not by the height of the building.
export function roundSolids(site,deck=null){
 const pieces=[],{x,z}=site;
 for(const [y,r,t,s,n] of site.roundBands){
  if(deck!==null&&(y>=41&&y<55.8)!==deck)continue;
  const count=Math.max(1,Math.ceil(Math.abs(s-r)/.26));
  for(let i=0;i<count;i++){
   const a=y+(t-y)*i/count,b=y+(t-y)*(i+1)/count,radius=r+(s-r)*(i+.5)/count;
   const q=v=>Math.round(v*1e6)/1e6;
   const poly=Array.from({length:n},(_,j)=>[q(x+radius*Math.sin(-2*Math.PI*j/n)),q(z+radius*Math.cos(-2*Math.PI*j/n))]);
   const lo=[Math.min(...poly.map(p=>p[0])),a,Math.min(...poly.map(p=>p[1]))];
   const hi=[Math.max(...poly.map(p=>p[0])),b,Math.max(...poly.map(p=>p[1]))];
   pieces.push({bounds:[lo,hi.map((v,k)=>v-lo[k])],axes:[0,2,1],poly});
  }
 }
 return pieces;
}
export function towerSolids(site,deck=false){return roundSolids(site,deck);}
export function roundPart(part,site){
 const pieces=roundSolids(site);
 const lo=[0,1,2].map(i=>Math.min(...pieces.map(p=>p.bounds[0][i])));
 const hi=lo.map((_,i)=>Math.max(...pieces.map(p=>p.bounds[0][i]+p.bounds[1][i])));
 return {...part,roundTower:true,roundProfile:site,pieces,bounds:[lo,hi.map((v,i)=>v-lo[i])]};
}
function clipPlane(poly,distance){
 if(!poly.length)return poly;
 let a=poly.at(-1),d=distance(a);const out=[];
 for(const b of poly){
  const e=distance(b);
  if((d>=0)!==(e>=0))out.push(a.map((v,k)=>v+(b[k]-v)*d/(d-e)));
  if(e>=0)out.push(b);
  a=b;d=e;
 }
 return out;
}
export function cutRoundPart(part,cuts){
 const pieces=[];
 for(const p of part.pieces)for(const bounds of carve(p.bounds,cuts)){
  if(bounds===p.bounds){pieces.push(p);continue;}
  let poly=p.poly;const [lo,size]=bounds;
  for(const [j,k] of [[0,0],[1,2]]){
   poly=clipPlane(poly,v=>v[j]-lo[k]);
   poly=clipPlane(poly,v=>lo[k]+size[k]-v[j]);
  }
  if(poly.length>=3)pieces.push({bounds,axes:p.axes,poly});
 }
 return pieces.length?[{...part,pieces}]:[];
}
export function fracturedSolids(rows,fractures){
 if(!Object.keys(fractures).length)return rows;
 return rows.flatMap(p=>{
  const [type,index]=p.id.split(':',2);
  const cuts=fractures[(type==='harbor-deck'?'harbor':type)+':'+index]?.cuts;
  if(!cuts?.length)return [p];
  if(p.roundTower)return cutRoundPart(p,cuts);
  return carve(p.bounds,cuts).map((bounds,i)=>({...p,bounds,id:i?p.id+':piece:'+i:p.id}));
 });
}

// Interpolate the actual source attributes including the second atlas UV
// for lit windows. This produces real geometry for depth, picking and shadows.
export function clip(polygon,box,insideOnly=false){
 let inside=polygon;
 const outside=[];
 for(let i=0;i<3;i++)for(const side of [1,-1]){
  const edge=box[i]+(side<0?box[i+3]:0);
  let a=inside[inside.length-1],d=(a[i]-edge)*side;
  const keep=[],discard=[];
  for(const b of inside){
   const e=(b[i]-edge)*side;
   if((d<0)!==(e<0)){
    const t=d/(d-e),c=a.map((v,j)=>v+t*(b[j]-v));
    keep.push(c);discard.push(c);
   }
   (e<0?keep:discard).push(b);a=b;d=e;
  }
  if(keep.length>=3)outside.push(keep);
  if(discard.length<3)return insideOnly?[]:outside;
  inside=discard;
 }
 return insideOnly?[inside]:outside;
}

// Follow the clipped edges of the real shell (including projecting signs).
// Three strips per edge model a scorched lip, exposed aggregate and the
// broken face of the masonry. They share one draw per damaged facade.
function rimBuilder(cuts,roundSite){
 const positions=[],colors=[];
 const put=(p,k)=>{
  if(roundSite){
   const dx=p[0]-roundSite.x,dz=p[2]-roundSite.z,y=p[1],angle=Math.atan2(dx,dz);
   let radius=0;
   for(const [a,r,b,s,n] of roundSite.roundBands){
    if(y<a-.001||y>b+.001)continue;
    const step=2*Math.PI/n;
    const delta=angle-(Math.floor(angle/step)+.5)*step;
    radius=Math.max(radius,(r+(s-r)*Math.max(0,Math.min(1,(y-a)/(b-a))))*Math.cos(step/2)/Math.cos(delta));
   }
   const distance=Math.hypot(dx,dz);
   if(radius&&distance>radius+.025){
    const t=(radius+.025)/distance;
    p=[roundSite.x+dx*t,y,roundSite.z+dz*t];
   }
  }
  positions.push(...p);colors.push(k,k*.81,k*.68);
 };
 function trace(poly){
  for(let n=0;n<poly.length;n++){
   const a=poly[n],b=poly[(n+1)%poly.length];
   if(positions.length>57000||Math.max(a[1],b[1])<.06)continue;
   const delta=[b[0]-a[0],b[1]-a[1],b[2]-a[2]];
   if(Math.hypot(...delta)<.024)continue;
   for(const box of cuts){
    let axis=-1,side=0;
    for(let i=0;i<3;i++){
     if(Math.abs(delta[i])>eps)continue;
     const q=a[i]-box[i];
     if(Math.abs(q)<eps||Math.abs(q-box[i+3])<eps){
      axis=i;side=q<eps?1:-1;break;
     }
    }
    if(axis<0)continue;
    let start=a,dir=delta;
    if(roundSite){
     // The split polygon may have an edge extending past a small cut.
     // Clip the rim itself, otherwise a straight spike can run along the
     // outside of the curved facade for several metres.
     let first=0,last=1;
     for(let i=0;i<3;i++){
      if(Math.abs(delta[i])<eps){
       if(a[i]<box[i]-eps||a[i]>box[i]+box[i+3]+eps)last=-1;
       continue;
      }
      const t0=(box[i]-a[i])/delta[i],t1=(box[i]+box[i+3]-a[i])/delta[i];
      first=Math.max(first,Math.min(t0,t1));last=Math.min(last,Math.max(t0,t1));
     }
     if(last<=first)continue;
     start=a.map((v,i)=>v+delta[i]*first);dir=delta.map(v=>v*(last-first));
     const mid=start.map((v,i)=>v+dir[i]*.5);mid[axis]-=side*.002;
     if(cuts.some(other=>other!==box&&mid.every((v,i)=>v>other[i]+eps&&v<other[i]+other[i+3]-eps)))continue;
    }else if(!delta.every((v,i)=>a[i]+v*.5>=box[i]-eps&&a[i]+v*.5<=box[i]+box[i+3]+eps))continue;
    const length=Math.hypot(...dir);
    if(length<.024)continue;
    const u=(axis+1)%3,v=(axis+2)%3;
    // Outward direction from the winding of the surviving polygon.
    const normal=[0,0,0];normal[u]=-side*dir[v]/length;normal[v]=side*dir[u]/length;
    const steps=Math.min(90,Math.ceil(length/.135));
    let last;
    for(let i=0;i<=steps;i++){
     const p=dir.map((d,k)=>start[k]+d*i/steps);
     const noise=Math.sin(47.6*p[u]+28.4*p[v]+7.31*p[axis])*4375.3;
     const k=noise-Math.floor(noise);
     const offset=(width,out)=>{
      const r=p.map((t,j)=>t+out*normal[j]);r[axis]+=width*side;return r;
     };
     const width=.035+.17*k+.052*Math.sin(3.1*p[u]+5.1*p[v]);
     const edge=[offset(-.043-.095*k,.008),offset(.012,.024+k*.04),
       offset(width,.006-.075*k),offset(width*.75,-.18-.14*k)];
     if(last)for(let j=0;j<3;j++){
      const light=[.036,.18,.084][j]*(.55+k);
      put(last[j],light);put(edge[j],light*.76);put(edge[j+1],light*.58);
      put(last[j],light*.84);put(edge[j+1],light);put(last[j+1],light*.56);
     }
     if(k>.82&&i>0&&!roundSite){
      const crack=offset(-.35-(k-.82)*3.1,.011);
      crack[u]+=.15*delta[u]/length;crack[v]+=.15*delta[v]/length;
      const lip=offset(-.07,.017);
      lip[u]-=.047*delta[u]/length;lip[v]-=.047*delta[v]/length;
      put(lip,.006);put(edge[1],.012);put(crack,.025);
     }
     last=edge;
    }
    break;
   }
  }
 }
 function finish(mesh,parent,undo){
  if(!positions.length)return;
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  const lip=new THREE.Mesh(geo,new THREE.MeshStandardMaterial({vertexColors:true,flatShading:true,side:THREE.DoubleSide,roughness:.98}));
  lip.name='Abplatzungen';lip.receiveShadow=true;
  if(parent!==mesh){
   lip.position.copy(mesh.position);lip.quaternion.copy(mesh.quaternion);lip.scale.copy(mesh.scale);
  }
  parent.add(lip);
  undo.push(()=>{lip.removeFromParent();geo.dispose();lip.material.dispose();});
 }
 return {trace,finish};
}

export function cutMesh(mesh,cuts,parent,undo,start=0,end=Infinity,roundSite=null){
 const g=mesh.geometry,idx=g.index,attrs=g.attributes;
 if(!idx||!attrs.position)return;
 const rim=start!==0||end!==Infinity||mesh.name==='shell'?rimBuilder(cuts,roundSite):null;
 const pos=attrs.position.array,indices=idx.array;
 const channels=['position','normal','uv','uv1','color'].filter(k=>attrs[k]);
 const columns=channels.map(k=>attrs[k]),out=channels.map(()=>[]),changed=[];
 const vertex=i=>{
  const row=[];
  for(const attr of columns)for(let k=0;k<attr.itemSize;k++)row.push(attr.getComponent(i,k));
  return row;
 };
 const write=row=>{
  let at=0;
  columns.forEach((attr,j)=>{for(let k=0;k<attr.itemSize;k++)out[j].push(row[at++]);});
 };
 // AABB reject before creating even a single vertex for unaffected triangles.
 for(let k=0;k<idx.count;k+=3){
  const ia=indices[k],ib=indices[k+1],ic=indices[k+2];
  if(ia<start||ia>=end||ia===ib)continue;
  const a=ia*3,b=ib*3,c=ic*3;
  let pieces=null;
  next:for(const box of cuts){
   let swallowed=true;
   for(let j=0;j<3;j++){
    const x=pos[a+j],y=pos[b+j],z=pos[c+j];
    const min=Math.min(x,y,z),max=Math.max(x,y,z),hi=box[j]+box[j+3];
    if(max<box[j]||min>hi)continue next;
    if(min<box[j]||max>hi)swallowed=false;
   }
   // Interior props can have thousands of triangles fully inside one
   // cavity. Only the boundary needs polygon/attribute allocations.
   if(swallowed){pieces=null;changed.push(k,ia,ib,ic);indices[k]=indices[k+1]=indices[k+2]=0;break;}
   pieces??=[[vertex(ia),vertex(ib),vertex(ic)]];
   pieces=pieces.flatMap(poly=>clip(poly,box));
   if(!pieces.length)break;
  }
  if(!pieces)continue;
  changed.push(k,ia,ib,ic);
  indices[k]=indices[k+1]=indices[k+2]=0;
  if(rim)for(const face of pieces)rim.trace(face);
  for(const face of pieces)for(let j=2;j<face.length;j++){
   write(face[0]);write(face[j-1]);write(face[j]);
  }
 }
 if(!changed.length)return;
 idx.needsUpdate=true;
 rim?.finish(mesh,parent,undo);
 let patch;
 if(out[0].length){
  const geo=new THREE.BufferGeometry();
  channels.forEach((name,j)=>geo.setAttribute(name,new THREE.Float32BufferAttribute(out[j],columns[j].itemSize)));
  patch=new THREE.Mesh(geo,mesh.material);
  patch.name='Bruchkante · '+mesh.name;
  patch.castShadow=mesh.castShadow;patch.receiveShadow=mesh.receiveShadow;
  if(parent!==mesh){
   patch.position.copy(mesh.position);patch.quaternion.copy(mesh.quaternion);patch.scale.copy(mesh.scale);
  }
  parent.add(patch);
 }
 undo.push(()=>{
  for(let i=0;i<changed.length;i+=4){
   const k=changed[i];indices[k]=changed[i+1];indices[k+1]=changed[i+2];indices[k+2]=changed[i+3];
  }
  idx.needsUpdate=true;
  if(patch){patch.removeFromParent();patch.geometry.dispose();}
 });
}

// The pizzeria has baked metre geometry in a translated scene. Important:
// keep the cut below its LOD root, so a change of viewing distance never
// brings back the old facade or duplicates the restaurant interior.
export function cutRestaurant(detail,cuts){
 const undo=[],meshes=[];
 detail.updateWorldMatrix(true,true);
 detail.traverse(n=>{if(n.isMesh)meshes.push(n);});
 for(const mesh of meshes){
  const offset=new THREE.Vector3().setFromMatrixPosition(mesh.matrixWorld).toArray();
  const local=cuts.map(b=>b.map((v,i)=>i<3?v-offset[i]:v));
  // Interior patches inherit the same close-range culling as their mesh.
  cutMesh(mesh,local,mesh,undo);
 }
 return ()=>undo.forEach(f=>f());
}

// Trim, balcony slabs and the simple restaurant proxy are axis-aligned.
// Preserve their exact dimensions and instance colours on either side.
function trimPieces(part,cuts,group){
 const mesh=part.group.children[1],[a,b]=part.instances[0],arr=mesh.instanceMatrix.array;
 const matrix=new THREE.Matrix4(),ink=new THREE.Color(),rows=[];
 for(let i=a;i<b;i++){
  const j=16*i,s=[arr[j],arr[j+5],arr[j+10]],p=s.map((v,k)=>arr[j+12+k]-v*.5);
  const original=[p,s],pieces=carve(original,cuts);
  if(pieces[0]===original)continue;
  arr[j+13]=-1000;
  mesh.getColorAt(i,ink);
  for(const [lo,d] of pieces){
   matrix.makeScale(...d).setPosition(...lo.map((v,k)=>v+d[k]*.5));
   rows.push([matrix.clone(),ink.clone()]);
  }
 }
 mesh.instanceMatrix.needsUpdate=true;
 if(!rows.length)return;
 const pieces=new THREE.InstancedMesh(mesh.geometry,mesh.material,rows.length);
 rows.forEach(([m,t],i)=>{pieces.setMatrixAt(i,m);pieces.setColorAt(i,t);});
 pieces.castShadow=pieces.receiveShadow=true;group.add(pieces);
}

export function cutExterior(part,cuts){
 const root=new THREE.Group(),undo=[];
 root.name='Restfassade '+part.key;
 if(part.end>part.start)cutMesh(part.group.children[0],cuts,root,undo,part.start,part.end,part.site.roundBands?part.site:null);
 trimPieces(part,cuts,root);
 part.group.add(root);
 return ()=>{
  for(const f of undo)f();
  for(const child of root.children)if(child.isInstancedMesh)child.dispose();
  root.removeFromParent();
 };
}

// Generate only the *new* surfaces exposed by subtraction. A hole in a thin
// restaurant wall goes all the way through. A hit on a solid high-rise
// exposes the interior of its concrete core, with a much darker back wall.
// Shared scratch space for one synchronous build. The upper bound is the
// last allowed cap start (135000) plus 38 * 44 quads of 18 floats each.
// Each live geometry receives only the populated prefix.
// A cut through a tapered round structure must end exactly at the real
// shell. Intersect each exposed cut face with the original convex frustum,
// then remove regions inside adjoining cuts. No square backing or floors.
function roundCore(part,cuts){
 const {x,z,roundBands}=part.site,positions=[],colors=[];
 let seed=21701;
 const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)>>>8)/16777216;
 const add=(a,b,c,shade)=>{
  positions.push(...a,...b,...c);
  for(let i=0;i<3;i++){const v=shade*(.85+rand()*.22);colors.push(v,v*.91,v*.80);}
 };
 const quad=(lo,hi,axis,side)=>{
  const u=(axis+1)%3,v=(axis+2)%3,p=lo.slice();
  p[axis]=side<0?lo[axis]:hi[axis];
  return [[0,0],[1,0],[1,1],[0,1]].map(([i,j])=>{
   const a=p.slice();a[u]=i?hi[u]:lo[u];a[v]=j?hi[v]:lo[v];return a;
  });
 };
 const refine=(a,b,c,level)=>{
  const length=Math.max(Math.hypot(...a.map((v,i)=>v-b[i])),Math.hypot(...a.map((v,i)=>v-c[i])),Math.hypot(...b.map((v,i)=>v-c[i])));
  if(level>0&&length>.32&&positions.length<95000){
   const middle=(p,q)=>{
    const t=.5+(rand()-.5)*.24;
    return p.map((v,i)=>v+(q[i]-v)*t);
   };
   const ab=middle(a,b),bc=middle(b,c),ca=middle(c,a);
   refine(a,ab,ca,level-1);refine(ab,b,bc,level-1);refine(ca,bc,c,level-1);refine(ab,bc,ca,level-1);return;
  }
  const shade=.10+rand()*.17;
  add(a,b,c,shade);
 };
 for(let i=0;i<cuts.length;i++){
  const box=cuts[i],lo=box.slice(0,3),hi=lo.map((v,k)=>v+box[k+3]);
  for(let axis=0;axis<3;axis++)for(const side of [-1,1]){
   const plane=side<0?lo[axis]:hi[axis];
   for(const [y,r,t,s,n] of roundBands){
    if(hi[1]<y||lo[1]>t)continue;
    let poly=quad(lo,hi,axis,side);
    poly=clipPlane(poly,p=>p[1]-y);poly=clipPlane(poly,p=>t-p[1]);
    for(let j=0;j<n&&poly.length>=3;j++){
     const angle=2*Math.PI*(j+.5)/n,nx=Math.sin(angle),nz=Math.cos(angle),factor=Math.cos(Math.PI/n);
     poly=clipPlane(poly,p=>(r+(s-r)*(p[1]-y)/(t-y))*factor-(p[0]-x)*nx-(p[2]-z)*nz);
    }
    if(poly.length<3)continue;
    let faces=[poly];
    for(let j=0;j<cuts.length&&faces.length;j++){
     if(j===i)continue;
     const b=cuts[j],low=b[axis],high=low+b[axis+3];
     // A shared face between stepped boxes is inside the removed volume.
     if(plane+side*.00001>low&&plane+side*.00001<high)
      faces=faces.flatMap(p=>clip(p,b));
    }
    for(const f of faces)for(let k=2;k<f.length;k++)refine(f[0],f[k-1],f[k],5);
   }
  }
 }
 const geo=new THREE.BufferGeometry();
 geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
 geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));geo.computeVertexNormals();
 const core=new THREE.Mesh(geo,new THREE.MeshStandardMaterial({vertexColors:true,flatShading:true,side:THREE.DoubleSide,roughness:.99}));
 core.name='Freigelegte Wand '+part.key;core.castShadow=core.receiveShadow=true;part.group.add(core);
 return ()=>{core.removeFromParent();geo.dispose();core.material.dispose();};
}
let scratch;
export function exposedCore(part,cuts){
 if(part.site.roundBands)return roundCore(part,cuts);
 const {x,z,w,h,d,parts,style}=part.site,brick=style==='brick'||style==='loft';
 const source=parts?parts.map(([u,y,v,a,b,c])=>[[x+u,y,z+v],[a,b,c]]):[[[x-w*.5,0,z-d*.5],[w,h,d]]];
 const [pos,rgb]=scratch??=[new Float32Array(166000),new Float32Array(166000)];
 let used=0;
 const ink=new THREE.Color(),object=new THREE.Object3D(),v=new THREE.Vector3();
 let seed=(x*71+z*533)|0;
 const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)>>>8)/16777216;
 const chunk=new THREE.IcosahedronGeometry(1,0),rod=new THREE.BoxGeometry();
 function put(a,b,c,light){
  pos[used]=a;rgb[used++]=ink.r*light;
  pos[used]=b;rgb[used++]=ink.g*light;
  pos[used]=c;rgb[used++]=ink.b*light;
 }
 function shard(geo,p,s,tint,angle){
  if(used>106000)return;
  object.position.set(...p);object.scale.set(...s);object.rotation.set(...angle);object.updateMatrix();
  const attr=geo.attributes.position,idx=geo.index;
  ink.setHex(tint).multiplyScalar(.48+rand()*.65);
  for(let i=0;i<(idx?idx.count:attr.count);i++){
   v.fromBufferAttribute(attr,idx?idx.getX(i):i).applyMatrix4(object.matrix);
   put(v.x,v.y,v.z,.85+rand()*.22);
  }
 }
 const depth=p=>Math.max(0,Math.min(w*.5-Math.abs(x-p[0]),d*.5-Math.abs(z-p[2]),h-p[1]));
 function cap(axis,sign,plane,lo,hi){
  const u=(axis+1)%3,v=(axis+2)%3;
  const size=hi[u]-lo[u],span=hi[v]-lo[v];
  if(size<eps||span<eps||used>135000)return;
  // Mark the exposed cross-sections of floor slabs. Interrupt the edge
  // with short broken runs, reinforcement and darker scorch lines below.
  const along=2-axis;
  const floors=Math.max(1,Math.round(h/3.65));
  const front=axis===2?z:x,half=axis===2?d/2:w/2;
  const back=axis!==1&&sign*(plane-front)>0&&half-Math.abs(plane-front)>.7;
  if(back){
   for(let floor=1;floor<floors;floor++){
    const y=parts?3.6+(floor-1)*(h-3.6)/(floors-1):h*floor/floors;
    if(y<lo[1]+.09||y>hi[1]-.06)continue;
    for(let start=lo[along];start<hi[along]-.05;){
     const length=Math.min(hi[along]-start,.35+rand()*.84);
     const p=[0,y,0],s=[0,.14+rand()*.13,0];
     p[along]=start+length*.5;p[axis]=plane+sign*.09;
     s[along]=length+.02;s[axis]=.45+rand()*.58;
     shard(rod,p,s,rand()<.25?0x635a51:0x958779,[.06*rand(),.12*(rand()-.5),.05*rand()]);
     if(rand()<.74){
      s[along]=.028;s[1]=.027;s[axis]+=.55;
      p[axis]+=sign*.22;p[1]-=.1;
      shard(rod,p,s,0x714939,[rand()-.5,rand()-.5,rand()-.5]);
     }
     start+=length;
    }
   }
  }
  const nu=Math.min(38,Math.ceil(size/.28)),nv=Math.min(44,Math.ceil(span/.28));
  const grid=[];
  for(let a=0;a<=nu;a++)for(let b=0;b<=nv;b++){
   const p=lo.slice();
   p[u]+=size*a/nu;p[v]+=span*b/nv;
   const edge=!a||!b||a===nu||b===nv;

   p[axis]=plane+sign*(edge?.004:rand()**1.5*Math.min(.39,Math.min(size,span)*.08));
   if(!edge){p[u]+=(rand()-.5)*size/nu*.62;p[v]+=(rand()-.5)*span/nv*.62;}
   grid.push(p);
   if(edge&&depth(p)<(parts?1:.44)&&rand()<.88){
    // Crumbled brick courses, exposed steel pins and aggregate along the lip.
    const s=.036+rand()**2*.11;
    const corner=(!a||a===nu)&&(!b||b===nv);
    const tint=brick&&rand()<.54?0x9b6248:rand()<.5?0x756960:0x484145;
    shard(brick&&rand()<.6?rod:chunk,p,[s*1.35,s*(corner?1.6:.8),s],tint,[rand(),rand(),rand()]);
    if(rand()<.27){
     const q=p.slice();q[axis]+=sign*.084;
     const length=[.026,.026,.026];length[axis]=.38+rand()*.45;
     shard(rod,q,length,0x56372a,[rand()-.5,rand()-.5,rand()-.5]);
    }
   }
  }
  for(let a=0;a<nu;a++)for(let b=0;b<nv;b++){
   const i=a*(nv+1)+b,j=i+nv+1;
   ink.setHex(0x93887e).multiplyScalar(.48+rand()*.62);
   for(const k of [i,j,i+1,i+1,j,j+1]){
    const p=grid[k],occlusion=1/(1+depth(p)*.65);
    const shadow=back?.3+.7*Math.min(1,(h/floors-p[1]%(h/floors))*1.6):1;
    put(p[0],p[1],p[2],(.42+rand()*.58)*occlusion*shadow);
   }
  }
 }
 for(const src of source)for(const [p,s] of carve(src,cuts)){
  const top=p.map((v,i)=>v+s[i]);
  for(const cut of cuts)for(let k=0;k<3;k++){
   const sign=Math.abs(p[k]-cut[k]-cut[k+3])<eps?-1:Math.abs(top[k]-cut[k])<eps?1:0;
   if(!sign)continue;
   const lo=p.map((n,j)=>Math.max(n,cut[j])),hi=top.map((n,j)=>Math.min(n,cut[j]+cut[j+3]));
   cap(k,sign,sign<0?p[k]:top[k],lo,hi);
  }
 }
 // Debris settles at the foot of the opening. Leave a low, walkable apron.
 for(const box of cuts){
  if(box[1]<.04&&parts){
   const a=Math.max(x-w*.5,box[0]),b=Math.min(x+w*.5,box[0]+box[3]);
   const c=Math.max(z-d*.5,box[2]),e=Math.min(z+d*.5,box[2]+box[5]);
   if(a<b&&c<e)shard(rod,[(a+b)/2,.012,(c+e)/2],[b-a,.052,e-c],0x726456,[0,0,0]);
  }
  const cx=box[0]+box[3]*.5,cz=box[2]+box[5]*.5;
  const front=d*.5-Math.abs(z-cz)<w*.5-Math.abs(x-cx);
  for(let i=0;i<80;i++){
   const spread=(rand()-.5)*1.36,dist=(rand()-.32)*2.75;
   const a=front?cx+spread*box[3]:x+Math.sign(cx-x)*(w*.5+dist);
   const b=front?z+Math.sign(cz-z)*(d*.5+dist):cz+spread*box[5];
   const r=.036+rand()**2*.27/(1+Math.abs(dist));
   shard(chunk,[a,.024+r*.28,b],[r*1.5,r*.68,r],brick&&i%3===0?0x965341:0x5a514c,[rand(),rand(),rand()]);
  }
 }
 chunk.dispose();rod.dispose();
 const geo=new THREE.BufferGeometry();
 geo.setAttribute('position',new THREE.BufferAttribute(pos.slice(0,used),3));
 geo.setAttribute('color',new THREE.BufferAttribute(rgb.slice(0,used),3));
 const core=new THREE.Mesh(geo,new THREE.MeshStandardMaterial({vertexColors:true,flatShading:true,side:THREE.DoubleSide,roughness:.99}));
 core.name='Freigelegte Wand '+part.key;
 core.castShadow=core.receiveShadow=true;
 part.group.add(core);
 return ()=>{core.removeFromParent();geo.dispose();core.material.dispose();};
}
