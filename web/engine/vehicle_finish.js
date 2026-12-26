import * as THREE from 'three';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';

// These are material slots, not mesh names. "rim_paint" and "rim_paint_body"
// denote alloy trim. Recolouring either one turns the wheels and grille yellow.
export function vehicleLampRole(name,label){
 if(/^(?:light_front(?:_body)?|light_drl|led)$/i.test(name)||/head.?light|head.?lamp|front.?light/i.test(label))return 'head';
 if(/^(?:light_rear(?:_body)?|led_red)$/i.test(name)||/tail.?light|rear.?light|brake.?light|stop.?lamp/i.test(label))return 'rear';
 if(/^(?:lamp|light)_amber(?:_body)?$/i.test(name)||/indicator|turn.?signal|blinker/i.test(label))return 'blink';
 return 'body';
}

// The five normalized original GLBs share a wheel coordinate convention:
// the axle is X and tire radius is 1. The detail rotates with the authored
// mesh, including on a steering wheel pivot. No extra meshes or map uploads.
const wheelFinish={
 tire:`
  float r=length(vWheel.yz);
  float side=1.-smoothstep(.88,.97,r);
  float edge=smoothstep(.005,.04,abs(r-.866));
  float bead=1.-.24*(1.-edge);
  float embossed=smoothstep(.79,.81,r)*(1.-smoothstep(.86,.88,r));
  float grooves=1.-smoothstep(.015,.028,abs(fract(vWheel.x*8.+.5)-.5));
  float fade=1.-smoothstep(.003,.018,fwidth(r));
  diffuseColor.rgb*=mix(1.-.38*grooves,bead+.075*embossed*sin(r*274.)*fade,side);
  roughnessFactor=mix(.84,.71,side);`,
 rim_paint:`
  vec2 p=vWheel.yz;
  float r=length(p);
  float face=smoothstep(.09,.27,abs(vWheel.x));
  float cap=1.-smoothstep(.082,.092,r);
  float rim=1.-smoothstep(.002,.012,abs(r-.091));
  float lug=atan(p.y,p.x)*.795774715;
  float bolt=length(vec2((fract(lug+.5)-.5)*.167,r-.133));
  float recess=1.-smoothstep(.021,.028,bolt);
  float stud=1.-smoothstep(.010,.016,bolt);
  diffuseColor.rgb*=mix(.48,1.,face);
  diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.039,.046,.054),cap+recess);
  diffuseColor.rgb+=vec3(.48,.50,.52)*(rim+stud)*face;
  roughnessFactor=mix(roughnessFactor,.24,face);`,
 brake_disc:`
  float r=length(vWheel.yz);
  float grooves=cos(364.*r)*(1.-smoothstep(.002,.014,fwidth(r)));
  diffuseColor.rgb*=.72+.12*grooves;`
};
function detailWheel(material,part){
 material.onBeforeCompile=shader=>{
  shader.vertexShader='varying vec3 vWheel;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvWheel=position;');
  shader.fragmentShader='varying vec3 vWheel;\n'+shader.fragmentShader
   .replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\n'+wheelFinish[part]);
 };
 material.customProgramCacheKey=()=> 'vehicle-wheel-'+part;
}

function tintedGlass(m,front){
 // Reflect the sky at grazing angles but keep the driver visible. Never
 // trigger Three's full-scene refraction pass for thin automotive glass.
 if(m.isMeshPhysicalMaterial)m.transmission=0;
 m.transparent=true;m.depthWrite=false;m.forceSinglePass=true;
 m.color.setHex(front?0x344653:0x233440);m.roughness=.08;m.metalness=.18;
 m.opacity=front?.49:.62;
 m.onBeforeCompile=shader=>{
  shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
   float edge=1.-clamp(abs(dot(normal,normalize(vViewPosition))),0.,1.);
   diffuseColor.a+=.30*edge*edge;
   #include <opaque_fragment>`);
 };
 m.customProgramCacheKey=()=> 'vehicle-reflective-glass';
}

export function finishVehicleMaterial(m,row,spec,part,lod){
 if(!m.isMeshStandardMaterial)return;
 const name=m.name.toLowerCase(),slot=name.replace(/\.\d+$/,'');
 let reflection=1;
 if(m.name===spec.paint||/^(paint|paint_body|body_color|bodywork|exterior_body)$/.test(slot)){
  m.color.set(row.kind==='taxi'?'#f6bd31':row.color);
  m.metalness=row.kind==='taxi'?.27:.42;
  m.roughness=.235;
  if(m.isMeshPhysicalMaterial){m.clearcoat=.95;m.clearcoatRoughness=.105;}
  reflection=1.13;
 }else if(slot==='glass'||slot==='glass_clear'){
  tintedGlass(m,part==='windshield');reflection=1.22;
  if(row.police)m.opacity=part==='windshield'?.23:.31;
 }else if(slot==='rim_paint'||slot==='rim_paint_body'){
  m.color.setHex(slot==='rim_paint'?0x959ea8:0xb1b8c0);m.metalness=.87;m.roughness=.31;reflection=1.38;
 }else if(slot==='rim_machined'||slot==='chrome'||slot==='chrome_body'||slot==='mirror_glass'){
  m.color.setHex(0xd4dce2);m.metalness=.95;m.roughness=slot==='mirror_glass'?.042:.18;reflection=1.34;
 }else if(slot==='tire'){
  m.color.setHex(0x252731);m.roughness=.78;m.metalness=0;reflection=.42;
 }else if(slot==='brake_disc'){
  m.color.setHex(0x777e84);m.roughness=.43;m.metalness=.74;
 }else if(slot==='leather'||slot==='interior'){
  m.roughness=.72;reflection=.21;
 }
 if(lod===0&&Object.hasOwn(wheelFinish,slot))detailWheel(m,slot);
 m.userData.automotiveReflection=reflection;
}

// The workshop stand can load before any taxi. Both signs share this
// material, independently of vehicle loading and parking mesh disposal.
let taxiLabel;
export function taxiLabelMaterial(){
 if(!taxiLabel){
  const w=256,h=64,pixels=new Uint8Array(w*h*4);
  const glyphs=['11111/00100/00100/00100/00100/00100/00100','01110/10001/10001/11111/10001/10001/10001','10001/10001/01010/00100/01010/10001/10001','11111/00100/00100/00100/00100/00100/11111'].map(c=>c.split('/'));
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   const k=(y*w+x)*4,dx=Math.floor((x-47)/7),dy=Math.floor((h-1-y-8)/7);
   const ink=glyphs[Math.floor(dx/6)]?.[dy]?.[dx%6]==='1';
   const shade=1-.19*((y-32)/32)**2;
   pixels[k]=ink?21:255*shade;pixels[k+1]=ink?23:201*shade;pixels[k+2]=ink?25:49*shade;pixels[k+3]=255;
  }
  const map=new THREE.DataTexture(pixels,w,h);map.colorSpace=THREE.SRGBColorSpace;
  map.magFilter=THREE.LinearFilter;map.minFilter=THREE.LinearMipmapLinearFilter;map.generateMipmaps=true;map.needsUpdate=true;
  taxiLabel=new THREE.MeshStandardMaterial({map,emissiveMap:map,emissive:0xffdd9b,emissiveIntensity:.22,roughness:.38});
 }
 return taxiLabel;
}

// The base follows the roof skin rather than the luggage rails.
let taxiSign;
export function taxiRoofSign(root,roof){
 if(!taxiSign){
  const housing=new THREE.MeshStandardMaterial({color:0x14191c,roughness:.36,metalness:.27});
  const amber=new THREE.MeshStandardMaterial({color:0xffc937,emissive:0xc38a20,emissiveIntensity:.19,roughness:.46});
  const face=taxiLabelMaterial();
  const group=new THREE.Group();group.name='Premium taxi roof sign';
  const base=new THREE.Mesh(new RoundedBoxGeometry(.50,.042,.195,2,.014),housing);
  base.position.y=.008;group.add(base);
  const box=new THREE.Mesh(new RoundedBoxGeometry(.474,.117,.157,3,.023),amber);
  box.position.y=.077;group.add(box);
  const lens=new THREE.PlaneGeometry(.426,.096);
  for(const z of [-1,1]){
   const label=new THREE.Mesh(lens,face);
   label.position.set(0,.077,z*.079);label.rotation.y=z<0?Math.PI:0;group.add(label);
  }
  taxiSign=group;
 }
 const sign=taxiSign.clone();sign.position.set(0,roof-.045,.06);root.add(sign);
}
