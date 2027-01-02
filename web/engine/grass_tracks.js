import * as THREE from 'three';

// Sparse, world-anchored wheel impressions. An 8 m page includes one
// overlapping texel on all sides for bilinear filtering across page edges.
// Only touched pages are uploaded. Neither camera travel nor recovery
// invalidates an instance buffer or needs a full texture upload.
const METRES=8, DENSITY=12, SIZE=METRES*DENSITY+2, AREA=SIZE*SIZE;
const PAGES=128, COLS=64, ROWS=96, ORIGIN_X=32, ORIGIN_Z=24;
const UNIT=64, LIFE=45, REBASE=UNIT-LIFE-1;

export class GrassTracks{
 constructor(){
  const pages=this.pages=new THREE.DataArrayTexture(new Uint8Array(AREA*PAGES),SIZE,SIZE,PAGES);
  pages.format=THREE.RedFormat;
  pages.magFilter=pages.minFilter=THREE.LinearFilter;
  pages.needsUpdate=true;
  // Entries are (layer + 1, time origin). Nearest lookups need no
  // floating-point filtering support. Zero identifies untouched ground.
  this.index=new THREE.DataTexture(new Float32Array(COLS*ROWS*2),COLS,ROWS,THREE.RGFormat,THREE.FloatType);
  this.index.needsUpdate=true;
  this.slots=new Int32Array(PAGES).fill(-1);
  this.last=new Float64Array(PAGES).fill(-Infinity);
  this.clock={value:0};this.until={value:-1};
  this.uniforms={rutPages:{value:pages},rutIndex:{value:this.index},rutTime:this.clock,rutUntil:this.until};
 }
 page(key){
  const index=this.index.image.data,now=this.clock.value;
  let slot=index[key]-1;
  if(slot<0){
   slot=0;
   for(let i=1;i<PAGES&&this.slots[slot]!==-1;i++)if(this.last[i]<this.last[slot])slot=i;
   const old=this.slots[slot];
   if(old!==-1)index[old]=0;
   this.slots[slot]=key;
   index[key]=slot+1;
   index[key+1]=now;
   this.pages.image.data.fill(0,slot*AREA,(slot+1)*AREA);
   this.indexDirty=true;
  }else if(now-index[key+1]>=REBASE){
   // The byte at each contact encodes a local recovery deadline. Rebase
   // occasionally on a new pass so a fresh mark never revives older ones.
   const elapsed=Math.round((now-index[key+1])*255/UNIT),data=this.pages.image.data;
   for(let i=slot*AREA,end=i+AREA;i<end;i++)data[i]=Math.max(0,data[i]-elapsed);
   index[key+1]=now;
   this.indexDirty=true;
  }
  this.last[slot]=now;
  return slot;
 }
 stamp(from,to,width,strength){
  const x=from[0],z=from[1],dx=to[0]-x,dz=to[1]-z,len2=dx*dx+dz*dz;
  if(!(len2>0&&len2<=3.5**2&&width>0&&width<1&&strength>0))return;
  const radius=width*.5+.105,span=radius+.5/DENSITY;
  const left=Math.min(x,to[0])-span,right=Math.max(x,to[0])+span;
  const top=Math.min(z,to[1])-span,bottom=Math.max(z,to[1])+span;
  const now=this.clock.value,data=this.pages.image.data,life=LIFE*Math.min(strength,1);
  for(let j=Math.floor(top/METRES);j<=Math.floor(bottom/METRES);j++){
   for(let i=Math.floor(left/METRES);i<=Math.floor(right/METRES);i++){
    if(i< -ORIGIN_X||i>=COLS-ORIGIN_X||j< -ORIGIN_Z||j>=ROWS-ORIGIN_Z)continue;
    const key=((j+ORIGIN_Z)*COLS+i+ORIGIN_X)*2,slot=this.page(key);
    const age=now-this.index.image.data[key+1];
    const x0=i*METRES,z0=j*METRES;
    const minX=Math.max(0,Math.ceil((left-x0)*DENSITY+.5)),maxX=Math.min(SIZE-1,Math.floor((right-x0)*DENSITY+.5));
    const minZ=Math.max(0,Math.ceil((top-z0)*DENSITY+.5)),maxZ=Math.min(SIZE-1,Math.floor((bottom-z0)*DENSITY+.5));
    for(let b=minZ;b<=maxZ;b++)for(let a=minX;a<=maxX;a++){
     const u=x0+(a-.5)/DENSITY-x,v=z0+(b-.5)/DENSITY-z;
     const t=Math.max(0,Math.min(1,(u*dx+v*dz)/len2));
     const d2=(u-t*dx)**2+(v-t*dz)**2;
     if(d2>=radius*radius)continue;
     const k=slot*AREA+b*SIZE+a;
     // Sweep the entire contact segment. Following wheels renew the
     // deepest impression instead of adding another layer of darkness.
     const pressure=Math.min(1,(radius-Math.sqrt(d2))/.13);
     data[k]=Math.max(data[k],Math.round((age+pressure*life)*255/UNIT));
    }
    this.pages.addLayerUpdate(slot);
    this.dirty=true;
   }
  }
  this.until.value=now+LIFE;
 }
 update(seconds){
  this.clock.value=seconds;
  if(this.indexDirty){this.index.needsUpdate=true;this.indexDirty=false;}
  if(this.dirty){this.pages.needsUpdate=true;this.dirty=false;}
 }
 clear(){
  this.slots.fill(-1);this.last.fill(-Infinity);
  this.index.image.data.fill(0);this.index.needsUpdate=true;
  this.pages.clearLayerUpdates();
  this.dirty=this.indexDirty=false;
  this.until.value=-1;
  this.pages.dispose();this.index.dispose();
 }
}

export const trackShader=`
 uniform highp sampler2DArray rutPages;
 uniform highp sampler2D rutIndex;
 uniform float rutTime,rutUntil;
 float grassPressure(vec2 pointXZ){
  vec2 cell=floor(pointXZ/${METRES}.);
  vec2 entry=texelFetch(rutIndex,ivec2(cell)+ivec2(${ORIGIN_X},${ORIGIN_Z}),0).rg;
  if(entry.r<.5)return 0.;
  vec2 uv=((pointXZ-cell*${METRES}.)*${DENSITY}.+1.)/${SIZE}.;
  float until=texture(rutPages,vec3(uv,entry.r-1.)).r*${UNIT}.;
  return smoothstep(0.,${LIFE*.85},until-(rutTime-entry.g));
 }`;
