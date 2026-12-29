import * as THREE from 'three';

// Four reusable trim bands with baked, orientation-independent contact
// shading: bevel recess, brushed vertical relief, flat cap, underside.
// This lives in the colour texture, so no additional runtime light or
// shadow pass is needed. The dynamic sun/weather/light still illuminates it.
export function bakedTrimSheet(){
 const n=128,band=n/4,data=new Uint8Array(n*n*4);
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  const type=Math.floor(y/band),u=(x+.5)/n,v=((y%band)+.5)/band;
  const edge=Math.exp(-Math.min(v,1-v)*27),seam=Math.exp(-Math.min(u,1-u)*30);
  const grain=((Math.imul(x+97*y,1664525)>>>14)&31)/31-.5;
  const bevel=type===0?.12:type===1?.07:type===2?.035:.09;
  const ambient=1-bevel*edge-.035*seam-(type===3?.10:0);
  const v8=Math.round(255*Math.max(.65,Math.min(1,ambient+grain*.022)));
  const i=(y*n+x)*4;data.set([v8,v8,v8,255],i);
 }
 const map=new THREE.DataTexture(data,n,n);map.colorSpace=THREE.SRGBColorSpace;
 map.generateMipmaps=true;map.minFilter=THREE.LinearMipmapLinearFilter;map.magFilter=THREE.LinearFilter;
 map.needsUpdate=true;map.name='Shared baked architectural trim sheet';return map;
}
export function trimCube(){
 const geometry=new THREE.BoxGeometry(),uv=geometry.attributes.uv,normal=geometry.attributes.normal;
 for(let i=0;i<uv.count;i++){
  const y=normal.getY(i),strip=y>.5?2:y<-.5?3:Math.abs(normal.getX(i))>.5?0:1;
  uv.setXY(i,.015+.97*uv.getX(i),(strip+.055+.89*uv.getY(i))/4);
 }
 geometry.computeBoundingSphere();return geometry;
}

// Bake bounded self-occlusion of assembled, immutable furnishing parts into
// their existing vertex colour. All pieces keep their original material,
// collision envelope and individual item ID; no additional lightmap sample.
// The approximating boxes are used only during template generation, never
// as colliders or as occluders for scene visibility.
export function bakeFurnitureAmbient(geometries){
 if(geometries.length<2||geometries.length>48)return;
 const boxes=geometries.map(g=>{g.computeBoundingBox();return g.boundingBox;});
 const point=new THREE.Vector3(),normal=new THREE.Vector3(),nearest=new THREE.Vector3(),delta=new THREE.Vector3(),expanded=new THREE.Box3();
 for(let i=0;i<geometries.length;i++){
  const g=geometries[i],p=g.attributes.position,n=g.attributes.normal,c=g.attributes.color;
  if(!p||!n||!c||p.count>9000)continue;
  const own=boxes[i],near=[];
  expanded.copy(own).expandByScalar(.20);
  for(let j=0;j<boxes.length&&near.length<8;j++)if(i!==j&&expanded.intersectsBox(boxes[j]))near.push(boxes[j]);
  if(!near.length)continue;
  for(let k=0;k<p.count;k++){
   point.fromBufferAttribute(p,k);normal.fromBufferAttribute(n,k);let shade=0;
   for(const box of near){
    box.clampPoint(point,nearest);delta.subVectors(nearest,point);const distance=delta.length();
    // Gentle contact shading only in the outward hemisphere; skip
    // nearly coincident joins and never bake moving room illumination.
    if(distance<.002||distance>.20)continue;
    const facing=normal.dot(delta)/distance;
    if(facing>.15)shade=Math.max(shade,(1-distance/.20)*facing*.16);
   }
   c.setXYZ(k,c.getX(k)*(1-shade),c.getY(k)*(1-shade),c.getZ(k)*(1-shade));
  }
  c.needsUpdate=true;
 }
}
