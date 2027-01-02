import * as THREE from 'three';
import {aircraftReceiverUniforms,aircraftReceiverGLSL} from './aircraft_receivers.js';

export function lakeShader(){
 const uniforms=THREE.UniformsUtils.merge([THREE.UniformsLib.fog,{
  color:{value:new THREE.Color(0xffffff)},tDiffuse:{value:null},textureMatrix:{value:new THREE.Matrix4()},
  clock:{value:0},daylight:{value:1},storm:{value:0},rain:{value:0},
  skyTop:{value:new THREE.Color(0x448cca)},
  skyColor:{value:new THREE.Color(0xb0cfe0)},lightDir:{value:new THREE.Vector3(0,1,0)}
 }]);
 Object.assign(uniforms,aircraftReceiverUniforms());
 return {uniforms,vertexShader:`
 attribute float lakeDepth;
 varying vec3 vWorld;
 varying vec4 vReflection;
 varying float vDepth;
 uniform mat4 textureMatrix;
 #include <fog_pars_vertex>
 void main(){
  vWorld=(modelMatrix*vec4(position,1.0)).xyz;
  vReflection=textureMatrix*vec4(position,1.0);
  vDepth=lakeDepth;
  vec4 mvPosition=modelViewMatrix*vec4(position,1.0);
  gl_Position=projectionMatrix*mvPosition;
  #include <fog_vertex>
 }
 `,fragmentShader:`
 varying vec3 vWorld;
 varying vec4 vReflection;
 varying float vDepth;
 uniform sampler2D tDiffuse;
 uniform float clock,daylight,storm,rain;
 uniform vec3 skyColor,skyTop,lightDir;
 #include <fog_pars_fragment>
 ${aircraftReceiverGLSL}
 float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
 vec2 drop(vec2 p,float spacing,float offset){
  vec2 g=p*spacing+vec2(offset,offset*.73),cell=floor(g);
  vec2 center=vec2(hash(cell+vec2(6.2,1.9)),hash(cell+vec2(4.7,8.1)))*.64+.18;
  vec2 d=fract(g)-center;
  float dist=length(d),age=fract(clock*.83+hash(cell+offset)),r=age*.66;
  float ring=(dist-r)*20.0;
  float envelope=exp(-ring*ring)*(1.0-age)*smoothstep(.02,.08,dist);
  return d/max(.001,dist)*sin((dist-r)*83.0)*envelope;
 }
 void main(){
  vec2 p=vWorld.xz;
  float a=sin(dot(p,vec2(6.7,3.4))+clock*1.72);
  float b=sin(dot(p,vec2(-4.3,9.1))-clock*2.02);
  float c=sin(dot(p,vec2(17.1,-9.3))+clock*2.9);
  float d=sin(dot(p,vec2(2.7,-15.9))-clock*2.4);
  vec2 ripple=vec2(0.0);if(rain>0.008)ripple=(drop(p,2.7,0.0)+drop(p,3.8,7.2))*.048*rain;
  vec2 slope=vec2(a*.014+b*.010+c*.005,b*.014-a*.008+d*.005)*(1.0+storm*1.8)+ripple;
  vec3 n=normalize(vec3(slope.x,1.0,slope.y));
  vec3 v=normalize(cameraPosition-vWorld);
  float facing=clamp(dot(n,v),0.0,1.0);
  float fresnel=.025+.975*pow(1.0-facing,4.0);
  // Reflect the same horizon and zenith as the sky dome. Restrict the
  // projected scene to its footprint, so motion between captures never
  // smears the last row of pixels over the rest of the lake.
  float elevation=clamp(reflect(-v,n).y,0.,1.);
  vec3 sky=mix(skyColor,skyTop,pow(elevation,.58)*smoothstep(.085,.42,elevation));
  vec2 proj=vReflection.xy/max(.0001,vReflection.w)+slope*.22;
  vec2 edgeUV=min(proj,1.-proj);
  float coverage=step(.0001,vReflection.w)*smoothstep(0.,.04,min(edgeUV.x,edgeUV.y));
  vec3 image=texture2D(tDiffuse,clamp(proj,vec2(.003),vec2(.997))).rgb;
  vec3 reflected=mix(sky,image,.92*coverage);
  float depth=max(vDepth,0.0),absorb=1.0-exp(-depth*4.8);
  vec3 shallow=mix(vec3(.033,.047,.041),vec3(.115,.166,.098),daylight);
  vec3 deep=mix(vec3(.008,.022,.029),vec3(.020,.092,.079),daylight);
  vec3 water=mix(shallow,deep,absorb);
  vec3 color=mix(water,reflected,clamp(fresnel*.85+.06,.0,.92));
  float spec=pow(max(dot(reflect(-lightDir,n),v),0.0),112.0)*daylight*(1.0-storm*.86);
  float aircraftShade=slAircraftOcclusion(vWorld);
  color+=vec3(.95,.83,.62)*spec*.39*(1.-aircraftShade);
  color*=1.-aircraftShade*.42;
  float edge=smoothstep(0.0,.13,depth);
  float alpha=edge*clamp(.12+.78*absorb+.50*fresnel,.10,.98);
  gl_FragColor=vec4(color,alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
 }
 `};
}
