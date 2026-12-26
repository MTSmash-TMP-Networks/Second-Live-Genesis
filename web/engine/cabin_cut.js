// This module is shared by the vehicle worker and the synchronous fallback.
// Interleaved or quantized GLB buffers must be decoded before interpolation.
function value(a,i,j){
 const v=a.array[a.offset+i*a.stride+j];
 if(!a.normalized)return v;
 const signed=a.array instanceof Int16Array||a.array instanceof Int8Array||a.array instanceof Int32Array;
 return Math.max(-1,v/(2**(8*a.array.BYTES_PER_ELEMENT-Number(signed))-1));
}

// Split intersecting triangles at the actual seam. Interpolate *all*
// vertex attributes, including printed lettering, metallic finish and UVs.
// Most triangles are entirely inside/outside, handled by the bit masks.
export function splitGeometry(source){
 const t=source.transform,cuts=source.cuts;
 const pos=source.attributes.position,count=pos.count;
 const mask=new Uint8Array(count);
 let common=255;
 const points=new Float32Array(count*3);
 for(let i=0;i<count;i++){
  const u=value(pos,i,0),v=value(pos,i,1),w=value(pos,i,2);
  const x=t[0]*u+t[4]*v+t[8]*w+t[12];
  const y=t[1]*u+t[5]*v+t[9]*w+t[13];
  const z=t[2]*u+t[6]*v+t[10]*w+t[14];
  points[i*3]=x;points[i*3+1]=y;points[i*3+2]=z;
  let m=0;
  for(let k=0;k<cuts.length;k++){
   const p=cuts[k];
   if(x*p[0]+y*p[1]+z*p[2]+p[3]<0)m|=1<<k;
  }
  mask[i]=m;common&=m;
 }
 if(common)return null;
 const intersections=[],extra=[],fixed=[],moving=[];
 function distance(i,p){
  const coords=i<count?points:extra,o=3*(i<count?i:i-count);
  return coords[o]*p[0]+coords[o+1]*p[1]+coords[o+2]*p[2]+p[3];
 }
 function fan(to,poly){
  for(let j=2;j<poly.length;j++)to.push(poly[0],poly[j-1],poly[j]);
 }
 function clip(poly,k){
  const cut=cuts[k],inside=[],outside=[];
  let a=poly.at(-1),d=distance(a,cut);
  for(const b of poly){
   const e=distance(b,cut);
   if((d<0)!==(e<0)){
    const index=count+intersections.length,t=d/(d-e);
    intersections.push([a,b,t]);
    for(let i=0;i<3;i++){
     const x=a<count?points[3*a+i]:extra[3*(a-count)+i];
     const y=b<count?points[3*b+i]:extra[3*(b-count)+i];
     extra.push(x+(y-x)*t);
    }
    inside.push(index);outside.push(index);
   }
   (e<0?outside:inside).push(b);a=b;d=e;
  }
  fan(fixed,outside);
  return inside;
 }
 const index=source.index,n=index?.length||count;
 for(let i=0;i<n;i+=3){
  const a=index?index[i]:i,b=index?index[i+1]:i+1,c=index?index[i+2]:i+2;
  const bits=mask[a]|mask[b]|mask[c];
  if(!bits)moving.push(a,b,c);
  else if(mask[a]&mask[b]&mask[c])fixed.push(a,b,c);
  else{
   let poly=[a,b,c];
   for(let k=0;k<cuts.length&&poly.length>=3;k++)if(bits&(1<<k))poly=clip(poly,k);
   fan(moving,poly);
  }
 }
 if(!moving.length)return null;
 const attributes={};
 for(const [name,attr] of Object.entries(source.attributes)){
  const size=attr.itemSize,buffer=new Float32Array(size*(count+intersections.length));
  if(attr.stride===size&&!attr.offset&&!attr.normalized)buffer.set(attr.array);
  else for(let i=0;i<count;i++)for(let j=0;j<size;j++)buffer[i*size+j]=value(attr,i,j);
  let cursor=count*size;
  for(const [a,b,t] of intersections)for(let j=0;j<size;j++){
   const x=buffer[a*size+j];buffer[cursor++]=x+(buffer[b*size+j]-x)*t;
  }
  attributes[name]=buffer;
 }
 const Index=count+intersections.length>=65535?Uint32Array:Uint16Array;
 return {attributes,fixed:new Index(fixed),moving:new Index(moving)};
}
