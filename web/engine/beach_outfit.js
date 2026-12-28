// The four beach visitors reuse their own Rocketbox faces, arms and gait.
// Only their cloned clothing slots are fitted. No new scene nodes or draws.
import * as THREE from 'three';

export const suits=[
 ['luca_smart.glb','#123456','#26ced7',0xcf9d7e],
 ['hannah_casual.glb','#ee5055','#74234e',0xd39e84],
 ['ethan_casual.glb','#007f90','#ffd252',0xcc9678],
 ['priya_casual.glb','#573883','#4bdbca',0xb47c5f]
];

// Project one small atlas onto the bind pose so the seams and panel
// detailing stay attached as the character walks, reclines and swims.
function fabric(base,trim,hem,variant){
 const canvas=document.createElement('canvas');canvas.width=384;canvas.height=576;
 const c=canvas.getContext('2d');if(!c)return null;
 c.fillStyle=base;c.fillRect(0,0,canvas.width,canvas.height);
 c.setTransform(512,0,0,-512,192,848);
 const line=(color,width,points)=>{
  c.beginPath();for(const [x,y] of points)c.lineTo(x,y);
  c.strokeStyle=color;c.lineWidth=width;c.stroke();
 };
 const white='#fbfaf3',fitted=variant%2===0,chest=fitted?1.31:1.38;
 // Raglan side panels and piping. Keep high-contrast seams off the
 // tangential edges of the projection, especially on the hip and thigh.
 for(const s of [-1,1]){
  const panel=[[s*.246,chest+.133],[s*.188,chest],[s*.148,1.12],[s*.194,.85],[s*.194,hem]];
  line(trim,.094,panel);
  line(trim,.042,[[s*.21,chest-.156],[s*.35,chest-.016]]);
  line(white,.008,[[s*.21,chest-.12],[s*.35,chest+.02]]);
 }
 const bands=[
  [[-.18,-.126],[.18,.026]],
  [[-.18,-.01],[0,-.093],[.18,-.01]],
  [[-.17,-.07],[.17,-.07]],
  [[-.18,.032],[-.07,-.04],[.08,-.075],[.18,-.065]]
 ][variant-1];
 line(trim,.074,bands.map(([x,y])=>[x,y+chest]));
 line(white,.011,bands.map(([x,y])=>[x,y+chest+(variant===2?-.055:.055)]));
 // Cuffs and waistband.
 for(const [y,width,color] of [[hem+.015,.03,trim],[hem+.05,.008,white],[fitted ? .935 : .98,fitted ? .071 : .026,trim]])
  line(color,width,[[-.2,y],[.2,y]]);
 const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;
 texture.anisotropy=4;return texture;
}

function tailor(part,hem,armature){
 const mesh=part.mesh,geometry=mesh.geometry.clone(),a=geometry.attributes;
 const p=a.position,isShorts=part.label==='Trousers',normal=new THREE.Vector3();
 const fitted=hem>.66,cuff=fitted ? .037 : .12;
 for(let i=0;i<p.count;i++){
  let x=p.getX(i),y=p.getY(i),z=p.getZ(i);
  if(isShorts&&y<.805){
   // Move the leg fabric up onto the thigh. Retain the supplied waist,
   // hip weights and fly, and stop the cuff following the ankle.
   const s=x>0?1:-1,leg=armature[s>0?0:1];
   const level=THREE.MathUtils.clamp((y-cuff)/(.805-cuff),0,1);
   const shift=1-THREE.MathUtils.smoothstep(y,.56,.805);
   const dx=Math.abs(x)-(.116-.021*y),dz=z-leg.ankle.z-.032*y;
   const angle=Math.atan2(dz,dx);
   x=THREE.MathUtils.lerp(x,s*((fitted ? .097 : .104)+(.081+.006*level)*Math.cos(angle)),shift);
   z=THREE.MathUtils.lerp(z,leg.knee.z+(.094+.005*level)*Math.sin(angle),shift);
   y=hem+level*(.805-hem);
   p.setXYZ(i,x,y,z);
   a.skinIndex.setXYZW(i,leg.thigh,0,0,0);a.skinWeight.setXYZW(i,1,0,0,0);
  }else if(isShorts&&fitted&&y>.885){
   const tuck=1-.08*THREE.MathUtils.smoothstep(y,.885,.931);
   x*=tuck;z*=tuck;p.setXYZ(i,x,y,z);
  }else if(!isShorts&&fitted&&y<1.055){
   // Remove the flare of the loose T-shirt over the waistband.
   const f=THREE.MathUtils.clamp((1.055-y)/.13,0,1);
   const angle=Math.atan2(z+.022,x*.74);
   const radius=.133+.044*f;
   x=radius*Math.cos(angle);z=radius*.765*Math.sin(angle)-.022;
   p.setXYZ(i,x,y,z);
   normal.set(Math.cos(angle),.325,Math.sin(angle)/.765).normalize();
   a.normal.setXYZ(i,normal.x,normal.y,normal.z);
  }
  a.uv.setXY(i,.5+x*512/384,(512*y-272)/576);
 }
 if(isShorts)geometry.computeVertexNormals();
 mesh.geometry=geometry;
}

// The original meshes end at the sleeves and omit all skin covered by
// trousers and shoes. Build a single weighted pair of lower legs and feet
// in the vacated shoe slot. Positions are metres in the asset's bind pose.
function bareLegs(armature,hem,color){
 const positions=[],indices=[],weights=[],joints=[],colors=[];
 const skin=new THREE.Color(color);
 function ring(count,first,sample){
  const n=positions.length/3;
  for(let i=0;i<count;i++){
   const t=i*Math.PI*2/count;
   const [x,y,z,shade,a,b,w]=sample(Math.cos(t),Math.sin(t));
   positions.push(x,y,z);colors.push(skin.r*shade,skin.g*shade,skin.b*shade);
   joints.push(a,b,0,0);weights.push(1-w,w,0,0);
   if(first)continue;
   const k=n+i,l=n+(i+1)%count;
   indices.push(k-count,l-count,k,k,l-count,l);
  }
 }
 for(const {thigh,shin,foot,toe,knee,ankle,ball} of armature){
  const s=Math.sign(knee.x),fitted=hem>.66;
  const forward=ball.clone().sub(ankle);forward.y=0;forward.normalize();
  // Height, transverse radius, sagittal radius, fore/aft offset, tint.
  const profile=[
   [hem+.036,.055,.064,0,.68],[hem,.064,.073,0,.82],
   [.57,.059,.068,-.002,1],[.532,.052,.059,.002,1],
   [.501,.051,.056,.005,.96],[.468,.047,.052,0,.9],
   [.41,.049,.058,-.009,1],[.356,.052,.062,-.017,1],
   [.318,.049,.058,-.018,1],[.24,.037,.044,-.012,1],
   [.164,.029,.035,-.007,1],[.116,.031,.037,-.004,.97],
   [.094,.036,.047,.001,.98],[.073,.036,.069,.021,1],
   [.054,.041,.102,.049,1],[.039,.047,.114,.061,1],
   [.021,.046,.115,.061,.9],[.008,.041,.108,.060,.78],[.005,0,0,.04,.74]
  ];
  for(const [y,rx,rz,offset,shade] of profile){
   const f=THREE.MathUtils.clamp((y-ankle.y)/(knee.y-ankle.y),0,1);
   const x0=THREE.MathUtils.lerp(ankle.x,knee.x,f)-s*Math.max(0,y-knee.y)*.048;
   const z0=THREE.MathUtils.lerp(ankle.z,knee.z,f);
   ring(14,y===profile[0][0],(u,v)=>{
    // Broader ball of the foot than the heel.
    if(y<.056&&v>0){u=Math.sign(u)*Math.sqrt(Math.abs(u));v=Math.sqrt(v);}
    const ax=u*rx*(fitted ? .94 : 1),az=offset+v*rz;
    const x=x0+ax*forward.z+az*forward.x,z=z0-ax*forward.x+az*forward.z;
    if(y>.23)return [x,y,z,shade,shin,thigh,THREE.MathUtils.smoothstep(y,.435,.56)];
    return [x,y,z,shade,shin,foot,1-THREE.MathUtils.smoothstep(y,.085,.17)];
   });
  }
  for(let j=0;j<5;j++){
   const offset=s*(j*.0175-.035),size=.012-.0009*j,length=.178-.0018*j*j;
   for(let k=0;k<=4;k++){
    const t=k*Math.PI/4,y=.024+size*Math.cos(t);
    ring(7,k===0,(u,v)=>{
     const x=offset+u*size*Math.sin(t),z=length+v*.03*Math.sin(t);
     return [ankle.x+x*forward.z+z*forward.x,y,ankle.z-x*forward.x+z*forward.z,1-.08*k,foot,toe,.55];
    });
   }
  }
 }
 const geometry=new THREE.BufferGeometry();
 geometry.setIndex(indices);
 for(const [k,v] of [['position',positions],['color',colors],['skinWeight',weights]])
  geometry.setAttribute(k,new THREE.Float32BufferAttribute(v,k==='skinWeight'?4:3));
 geometry.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(joints,4));
 geometry.computeVertexNormals();return geometry;
}

export function fitBeachOutfit(parts,asset,variant){
 const suit=suits[variant-1];
 if(!suit||asset.file!==suit[0]||typeof document==='undefined'||asset.customNpc||asset.customPlayer)return false;
 const [,base,trim,color]=suit,hem=variant%2===0 ? .704 : .604;
 const [top,shorts,legs,arms]=['Top_tee','Trousers','Shoes','Skin_tee'].map(label=>parts.find(p=>p.label===label));
 if(![top,shorts,legs,arms].every(p=>p?.mesh.isSkinnedMesh&&p.materials.length===1&&p.base[0]))return false;
 if(![top,shorts].every(p=>['position','normal','uv','skinIndex','skinWeight'].every(k=>p.mesh.geometry.hasAttribute(k))))return false;
 const skeleton=legs.mesh.skeleton;
 const armature=['Left','Right'].map(side=>{
  const [thigh,shin,foot,toe]=['UpLeg','Leg','Foot','ToeBase'].map(name=>skeleton.bones.findIndex(b=>b.name.endsWith(side+name)));
  if(Math.min(thigh,shin,foot,toe)<0)return null;
  const bind=i=>new THREE.Vector3().setFromMatrixPosition(skeleton.boneInverses[i].clone().invert());
  return {thigh,shin,foot,toe,knee:bind(shin),ankle:bind(foot),ball:bind(toe)};
 });
 if(armature.includes(null))return false;
 const texture=fabric(base,trim,hem,variant);if(!texture)return false;
 tailor(top,hem,armature);tailor(shorts,hem,armature);
 legs.mesh.geometry=bareLegs(armature,hem,color);
 for(const p of [top,shorts,legs]){
  const mat=p.materials[0];mat.map=p===legs?null:texture;
  mat.normalMap=mat.metalnessMap=mat.roughnessMap=mat.aoMap=null;mat.vertexColors=p===legs;
  mat.roughness=p===legs ? .68 : .54;mat.side=p===top ? THREE.FrontSide : THREE.DoubleSide;
  p.base[0].set(0xffffff);
 }
 if(variant===4)arms.base[0].multiply(new THREE.Color(0xd0c1b6));
 return true;
}
