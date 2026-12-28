// The river, estuary and coastal water share a continuous surface. All animation
// is on the GPU. Neither waves nor spray require an extra scene render.
import * as THREE from 'three';
import {aircraftReceiverUniforms,aircraftReceiverGLSL} from './aircraft_receivers.js';
import {terrainHeight,frontierLine as sample} from './world_collision_math.js';
import {noiseField} from './street_finish.js';

function tile(pixels,n){
 const map=new THREE.DataTexture(pixels,n,n);
 map.wrapS=map.wrapT=THREE.RepeatWrapping;
 map.magFilter=THREE.LinearFilter;map.minFilter=THREE.LinearMipmapLinearFilter;
 map.generateMipmaps=true;map.needsUpdate=true;
 return map;
}

// Periodic height derivatives and two independent bands of froth in one tile.
let wavePixels,sandPixels;
function ripples(){
 const n=128;
 if(wavePixels)return tile(wavePixels,n);
 const field=noiseField(n,[[5,.75],[11,.44],[23,.26],[49,.12],[91,.07]],23791);
 const bubbles=noiseField(n,[[9,.6],[22,.45],[61,.33],[119,.28]],4108);
 const data=new Uint8ClampedArray(n*n*4),at=(x,z)=>field[(x&127)+n*(z&127)];
 for(let z=0;z<n;z++)for(let x=0;x<n;x++){
  const i=x+n*z;
  data[4*i]=128+480*(at(x-1,z)-at(x+1,z));
  data[4*i+1]=128+480*(at(x,z-1)-at(x,z+1));
  data[4*i+2]=128+248*field[i];data[4*i+3]=128+292*bubbles[i];
 }
 wavePixels=new Uint8Array(data.buffer);
 return tile(wavePixels,n);
}

function shader(uniforms,vertexShader,fragmentShader,transparent=false){
 return new THREE.ShaderMaterial({
  uniforms:{...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),...uniforms},
  fog:true,side:THREE.DoubleSide,transparent,depthWrite:!transparent,forceSinglePass:true,
  vertexShader:`
   uniform float clock,storm;
   #include <fog_pars_vertex>
   ${vertexShader}
    gl_Position=projectionMatrix*mvPosition;
    #include <fog_vertex>
   }`,
  fragmentShader:`
   uniform sampler2D tide;
   uniform float clock,daylight,storm;
   uniform vec3 sky,solar;
   #include <fog_pars_fragment>
   ${fragmentShader}
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
   }`
 });
}

export function frontierSurfaceMaterial(uniforms,aircraft=aircraftReceiverUniforms()){
 return shader({...uniforms,...aircraft},`
  attribute vec4 channel;
  varying vec4 vChannel;
  varying vec3 vWorld;
  void main(){
   vChannel=channel;
   vWorld=position;
   float swell=smoothstep(.12,2.4,channel.x)*smoothstep(-2.,8.,channel.y);
   vWorld.y+=swell*(.9+storm)*(sin(position.x*.74+position.z*.24+clock*1.95)*.061
           +sin(position.z*.58-position.x*.42-clock*1.39)*.032);
   vec4 mvPosition=modelViewMatrix*vec4(vWorld,1.0);`,`
  varying vec4 vChannel;
  varying vec3 vWorld;
  uniform vec2 impact;
  ${aircraftReceiverGLSL}
  void main(){
   vec2 p=vWorld.xz;
   float depth=max(0.,vChannel.x),beach=vChannel.y,bank=vChannel.z;
   if(max(bank,beach)<-2.)discard;
   float sea=smoothstep(-18.,5.,beach);
   // Blend two independently moving samples at the estuary. Interpolating
   // velocities first would stretch the texture more with every second.
   vec4 downstream=texture2D(tide,vec2(p.x-.76*clock,vChannel.w)*vec2(.122,.196));
   vec4 incoming=texture2D(tide,(p+clock*vec2(.48,.12))*vec2(.122,.196));
   vec4 a=mix(downstream,incoming,sea);
   vec4 b=texture2D(tide,mat2(.53,.85,-.85,.53)*(p*.257+clock*vec2(.074,-.039)));
   vec4 c=texture2D(tide,p*vec2(.075,.035)+clock*vec2(.056,-.009));
   vec2 slope=(a.rg+b.gr*.58+c.rg*.74-vec2(1.16))*(.21+storm*.16);
   float phase=beach*1.15+clock*2.15+.84*sin(p.y*.78+clock*.9)+c.b*3.1;
   float crestFade=1.-smoothstep(3.,21.,beach);
   slope.x+=sea*(.049*crestFade*cos(phase)+.041*cos(p.x*.62-p.y*.26+clock*1.89+c.a*3.));
   slope.y+=sea*.031*sin(p.y*1.5+clock*1.37+b.b*2.);
   vec3 N=normalize(vec3(slope.x,1.,slope.y));
   vec3 V=normalize(cameraPosition-vWorld);
   float fresnel=.034+.966*pow(1.-clamp(dot(N,V),0.,1.),4.);
   vec3 deep=mix(vec3(.016,.117,.123),vec3(.008,.066,.132),sea);
   vec3 shelf=mix(vec3(.103,.299,.234),vec3(.056,.373,.385),sea);
   vec3 water=mix(shelf,deep,1.-exp(-depth*.59));
   water=mix(vec3(.33,.31,.205),water,smoothstep(.0,.44,depth));
   water*=vec3(.045,.065,.114)+daylight*(.96-storm*.37)*(.87+.22*a.b);
   vec3 reflected=sky*mix(vec3(.43,.64,.85),vec3(.92),fresnel);
   vec3 color=mix(water,reflected,min(.88,fresnel*.87+.08));
   float sparkle=pow(max(0.,dot(V,reflect(-solar,N))),150.);
   float aircraftShade=slAircraftOcclusion(vWorld);
   color+=vec3(1.,.92,.74)*sparkle*1.45*daylight*(1.-storm*.86)*(1.-aircraftShade);
   // A narrow wash at the wet edge, broader broken crests farther out,
   // and turbulence where the cascade hits the pool.
   float foam=smoothstep(.62,1.16,a.a*.78+b.a*.57+.29);
   float surf=sea*(1.-smoothstep(.1,1.18,depth))*(.31+.69*smoothstep(.56,1.,sin(phase)+a.b*.42));
   float edges=(1.-smoothstep(.03,.25,depth))*.8;
   float stream=(1.-sea)*smoothstep(.86,1.27,a.b*.87+b.a*.58)*(.16+.27*(1.-smoothstep(.0,1.35,bank)));
   vec2 delta=(p-impact)*vec2(.81,.69);
   float distanceToBase=length(delta);
   float falls=1.-smoothstep(1.12,3.8,distanceToBase+a.b*.93);
   float crest=(1.-smoothstep(2.,6.,distanceToBase))*.38*smoothstep(.50,1.,sin(6.*distanceToBase-6.*clock+b.a*2.));
   float white=min(.97,foam*(surf+edges+falls+.16*crest)+stream+falls*.41+crest);
   color=mix(color,vec3(.81,.91,.94)*(.064+daylight*.94),white);
   // Preserve the sky reflection and moving waves; dim only this local sun patch.
   color*=1.-aircraftShade*.42;
   gl_FragColor=vec4(color,1.);`);
}

function geometry(positions,index){
 const g=new THREE.BufferGeometry();
 g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
 g.setIndex(index);
 return g;
}

function mesh(group,name,g,material){
 const part=new THREE.Mesh(g,material);
 part.name=name;part.userData.noImpact=true;
 group.add(part);return part;
}

// Keep one set of triangles all the way through the mouth of the river.
// The banks themselves clip the water. Use a coarser grid offshore.
function channelMesh(group,doc,uniforms,aircraft){
 const {half:h,step}=doc,{level,east,river,shore}=doc.frontier;
 const stride=2*h/step+1,n=doc.heights.length/stride,rows=Array.from({length:n},(_,i)=>sample(shore,i*step-h));
 const coastStart=Math.min(...rows)-2*step;
 const pos=[],index=[],channels=[];
 // The vertex index is also the lookup for sparse terrain edits.
 const keys=new Int32Array(n*((east+h)/step+1)).fill(-1);
 let split=0;
 function vertex(x,j,center,radius){
  const key=(x+h)/step*n+j;
  if(keys[key]>=0)return keys[key];
  const i=pos.length/3,z=j*step-h;
  keys[key]=i;pos.push(x,level,z);
  channels.push(level-terrainHeight(doc,x,z),x-rows[j],radius-Math.abs(z-center),z-center);
  return i;
 }
 for(let x=-h;x<east;){
  const next=Math.min(east,x+(x<h+step?step:2*step));
  const center=sample(river,x),radius=sample(river,x,2);
  const end=sample(river,next),width=sample(river,next,2);
  const first=x>=coastStart?0:Math.max(0,Math.floor((center+h-radius)/step)-2);
  const last=x>=coastStart?n-1:Math.min(n-1,Math.ceil((center+h+radius)/step)+2);
  for(let j=first;j<last;j++){
   if(Math.abs(j*step-h+step/2-center)>radius+2*step&&next<rows[j]-step)continue;
   const a=vertex(x,j,center,radius),b=vertex(next,j,end,width);
   const c=vertex(x,j+1,center,radius),d=vertex(next,j+1,end,width);
   index.push(a,c,b,b,c,d);
  }
  if(x<coastStart)split=index.length;
  x=next;
 }
 const g=geometry(pos,index);
 const channel=new THREE.Float32BufferAttribute(channels,4);g.setAttribute('channel',channel);
 const surface=mesh(group,'River and tidal basin',g,frontierSurfaceMaterial(uniforms,aircraft));
 surface.userData.cull=(river,sea)=>{
  surface.visible=river||sea;
  g.setDrawRange(river?0:split,(river?split:0)+(sea?g.index.count-split:0));
 };
 // Continue the last row of the old heightfield into a submerged sandy shelf.
 const bed=[],faces=[];
 for(let z=-h;z<=(doc.south??h);z+=step){
  const i=bed.length/3;
  bed.push(h,terrainHeight(doc,h,z),z,east,terrainHeight(doc,east,z),z);
  if(i)faces.push(i-2,i,i-1,i-1,i,i+1);
 }
 const bottom=geometry(bed,faces);bottom.computeVertexNormals();
 mesh(group,'Sea floor',bottom,new THREE.MeshStandardMaterial({color:0x507474,roughness:.96})).userData.coast=true;
 return (current,changed)=>{
  let dirty=false;
  for(const k of changed){
   if(k<0||k>=current.heights.length)continue;
   const i=keys[(k%stride)*n+Math.floor(k/stride)];
   if(i>=0){channel.setX(i,level-current.heights[k]/100);dirty=true;}
  }
  if(dirty)channel.needsUpdate=true;
 };
}

function sandTexture(){
 const n=128;
 if(!sandPixels){
  const field=noiseField(n,[[4,.72],[11,.53],[32,.31],[83,.24]],7619);
  let grain=38753;
  const data=new Uint8ClampedArray(n*n*4);
  for(let i=0;i<field.length;i++){
   const ripple=Math.cos(i%128*.43+Math.cos(Math.floor(i/128)*Math.PI/32)*2.+field[i]*1.3);
   grain=(Math.imul(grain,1664525)+1013904223)>>>0;
   const t=(grain/4294967296-.5)*53+field[i]*42+ripple*4;
   data[i*4]=220+t;data[i*4+1]=199+t;data[i*4+2]=154+t;data[i*4+3]=255;
  }
  sandPixels=new Uint8Array(data.buffer);
 }
 const sand=tile(sandPixels,n);
 sand.colorSpace=THREE.SRGBColorSpace;sand.anisotropy=4;
 return sand;
}

// Sand follows the exact terrain diagonal, including any subsequently repaired
// craters. A narrower dark strip marks the damp foreshore at the water's edge.
function strand(group,doc,rand){
 const {half:h,step}=doc,{shore,level}=doc.frontier,n=2*h/step+1;
 const start=step*Math.floor((Math.min(...shore.map(k=>k[1]))-12)/step);
 const stride=(h-start)/step+1;
 const p=[],t=[],c=[],indices=[];
 for(let z=-h;z<=(doc.south??h);z+=step){
  const edge=sample(shore,z);
  for(let x=start;x<=h;x+=step){
   const i=p.length/3,dist=edge-x;
   p.push(x,terrainHeight(doc,x,z),z);t.push(x/2.5,z/2.5);
   const wet=.56+.44*THREE.MathUtils.smoothstep(dist+.6*Math.sin(z*1.52),0.,3.2);
   const fade=1-THREE.MathUtils.smoothstep(dist+1.24*Math.sin(z*.43)+rand()*.65,6.6,10.2);
   c.push(wet,wet,wet,fade);
   if(x<h&&z<(doc.south??h))indices.push(i,i+stride,i+1,i+1,i+stride,i+stride+1);
  }
 }
 const g=geometry(p,indices);
 g.setAttribute('uv',new THREE.Float32BufferAttribute(t,2));
 g.setAttribute('color',new THREE.Float32BufferAttribute(c,4));g.computeVertexNormals();
 const sand=mesh(group,'Sand and intertidal zone',g,new THREE.MeshStandardMaterial({
  map:sandTexture(),vertexColors:true,transparent:true,roughness:.89,
  polygonOffset:true,polygonOffsetFactor:-.04,polygonOffsetUnits:-2,depthWrite:false
 }));
 sand.userData.coast=true;sand.receiveShadow=true;sand.renderOrder=-2;
 // Small pebble beds near the high-water mark interspersed with marram grass.
 const leaves=[],colors=[];
 for(let k=0;k<88;k++){
  const z=rand()*((doc.south??h)+h-6)-h+3,x=sample(shore,z)-6.3-rand()*2.6,y=terrainHeight(doc,x,z);
  if(y<level+.05)continue;
  for(let i=0;i<17;i++){
   const a=rand()*6.28,dx=Math.sin(a),dz=Math.cos(a),r=.22*rand(),height=.18+rand()*.46;
   const bx=x+dx*r,bz=z+dz*r,by=terrainHeight(doc,bx,bz)-.02;
   leaves.push(bx+dz*.018,by,bz-dx*.018,bx-dz*.018,by,bz+dx*.018,bx+dx*.26-.1,by+height,bz+dz*.26);
   const v=.65+rand()*.35;
   colors.push(.15,.16,.028,.14,.12,.02,v*.87,v*.71,v*.31);
  }
 }
 const grass=new THREE.BufferGeometry();
 grass.setAttribute('position',new THREE.Float32BufferAttribute(leaves,3));
 grass.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));grass.computeVertexNormals();
 // Keep the installed court clear without changing grass elsewhere.
 let lastCourt;
 group.userData.clearCourt=court=>{
  if(lastCourt===court)return;
  lastCourt=court;
  if(!court){grass.setIndex(null);return;}
  const index=[],p=grass.attributes.position;
  for(let i=0;i<p.count;i+=3){
   if(Math.abs(p.getX(i)-court.x)>court.width/2+.5||Math.abs(p.getZ(i)-court.z)>court.length/2+.5)
    index.push(i,i+1,i+2);
  }
  grass.setIndex(index);
 };
 mesh(group,'Dune grass',grass,new THREE.MeshLambertMaterial({vertexColors:true,side:THREE.DoubleSide})).userData.coast=true;
 return (current,changed)=>{
  let dirty=false;
  for(const k of changed){
   const col=(k%n)-(start+h)/step;
   if(col<0||k>=current.heights.length)continue;
   g.attributes.position.setY(Math.floor(k/n)*stride+col,current.heights[k]/100);
   dirty=true;
  }
  if(dirty){g.attributes.position.needsUpdate=true;g.computeVertexNormals();}
 };
}

// The stream starts on the lip of the west ice wall. Quadratic height in
// travel time makes streaks accelerate under gravity as they approach the pool.
function cascade(group,doc,uniforms,rand,aircraft){
 const {river,level}=doc.frontier,[x,z,r]=river[0];
 const p=[],uv=[],indices=[];
 for(let l=0;l<7;l++){
  const w=r*(l===0?.73:.085+rand()*.18),cx=l===0?0:((l-1)/5-.5)*r*1.67;
  const speed=l===0?3.7:3.85+1.5*rand(),h=27.9+cx*.19+rand()*.46;
  const segments=l===0?24:5,rows=22;
  for(let j=0;j<=rows;j++)for(let i=0;i<=segments;i++){
   const u=i/segments,t=j/rows,v=2*u-1;
   const a=p.length/3;
   const spread=1.-.24*Math.sin(Math.PI*t)+.09*t;
   const dx=.49+t*(speed-1.34)+.34*Math.sin(1.7*cx+u*5.4+t*2.)+.19*Math.cos(u*11+cx);
   const lateral=cx+v*w*spread+.15*Math.sin(9*t+cx);
   // Time parameter starts behind the wall, curving over the lip before
   // descending past the undercut ice shelf.
   const lip=Math.max(0,1.-t*9.);
   p.push(x+dx-5.*lip*lip,level+h*(1.-t*t)-.15+v*w*.19,z+lateral);
   uv.push((z+cx+v*w)*.32,t);
   if(i<segments&&j<rows)indices.push(a,a+segments+1,a+1,a+1,a+segments+1,a+segments+2);
  }
 }
 const g=geometry(p,indices);
 g.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
 const fall=mesh(group,'Glacier cascade',g,shader({...uniforms,...aircraft},`
  varying vec2 vUV;
  varying vec3 vSLAircraftWater;
  void main(){
   vUV=uv;
   vec3 path=position;
   path.x+=.12*uv.y*sin(position.z*3.4+clock*3.9-uv.y*8.);
   vSLAircraftWater=(modelMatrix*vec4(path,1.)).xyz;
   vec4 mvPosition=modelViewMatrix*vec4(path,1.);`,`
  varying vec2 vUV;
  varying vec3 vSLAircraftWater;
  ${aircraftReceiverGLSL}
  void main(){
   vec2 q=vec2(vUV.x,vUV.y-clock*.39);
   vec4 a=texture2D(tide,q*vec2(.65,1.35));
   vec4 b=texture2D(tide,q*vec2(.31,1.2)+vec2(.0,clock*.16));
   float white=smoothstep(.04,.87,.61*a.b+.42*b.a+.3*vUV.y-.18);
   vec3 body=mix(vec3(.037,.257,.311),vec3(.85,.96,1.),white);
   body*=.88+.20*a.a;
   gl_FragColor=vec4(body*(.072+.96*daylight)*(1.-.42*slAircraftOcclusion(vSLAircraftWater)),.79+.2*white);
  `,true));
 fall.renderOrder=2;
 // Billboards use camera space for perspective-correct size. Their positions,
 // opacity and shape change on the GPU with no particle array uploads.
 const spray=new THREE.InstancedBufferGeometry();
 const plane=new THREE.PlaneGeometry(1,1);
 spray.setAttribute('position',plane.attributes.position);spray.setAttribute('uv',plane.attributes.uv);
 spray.setIndex(plane.index);spray.instanceCount=64;
 const seeds=Float32Array.from({length:4*spray.instanceCount},()=>rand());
 spray.setAttribute('seed',new THREE.InstancedBufferAttribute(seeds,4));
 spray.boundingSphere=new THREE.Sphere(new THREE.Vector3(x+4,level+1.5,z),9);
 const mist=mesh(group,'Plunge pool spray',spray,shader(uniforms,`
  attribute vec4 seed;
  uniform vec2 impact;
  varying vec2 vUV;
  varying float opacity;
  void main(){
   float t=fract(clock*(.3+.44*seed.y)+seed.x);
   float arc=sin(t*3.141593);
   vUV=uv;
   vec3 center=vec3(impact.x+t*(.4+seed.z*3.8),.13+arc*(.26+seed.w*2.35),impact.y+(seed.y-.5)*(7.+t*2.7));
   vec4 mvPosition=modelViewMatrix*vec4(center,1.);
   mvPosition.xy+=position.xy*(.75+2.7*t)*(.6+seed.z);
   opacity=arc*(.52-.26*t);`,`
  varying vec2 vUV;
  varying float opacity;
  void main(){
   float noise=texture2D(tide,vUV*.36+vec2(.013,-.059)*clock).b;
   float haze=1.-smoothstep(.0,.51,length(vUV-.5));
   gl_FragColor=vec4(vec3(.86,.95,1.)*(.06+.9*daylight),opacity*haze*(.45+noise));
  `,true));
 mist.renderOrder=3;
}

function stones(group,doc,rand){
 const {river,shore,level}=doc.frontier;
 const [start,center,r]=river[0];
 const rocks=[],ice=[],chips=[],bed=[];
 function rock(list,x,y,z,w,h,d){
  const c=new THREE.Color(list===ice?0x87b4c9:rand()>.46?0x546168:0x736e5f).multiplyScalar(.47+rand()*.84);
  const rotation=new THREE.Quaternion().setFromEuler(new THREE.Euler((rand()-.5)*.8,rand()*6.28,(rand()-.5)*.48));
  const transform=new THREE.Matrix4().compose(new THREE.Vector3(x,y,z),rotation,new THREE.Vector3(w,h,d));
  list.push([transform,c]);
 }
 for(const sign of [-1,1])for(let i=0;i<24;i++){
  const x=start+rand()**2*9,z=center+sign*r*(.64+.57*rand());
  const s=.26+rand()**2*(1.9-.15*(x-start));
  rock(rocks,x,Math.max(level,terrainHeight(doc,x,z))-.12,z,s,s*(.63+rand()),s*.86);
 }
 // Short exposed crags frame the source without covering the falling water.
 for(let i=0;i<34;i++){
  const z=center+(rand()-.5)*r*2.76;
  rock(ice,start-1.97,24.34+(z-center)*.16+rand()*1.34,z,2.4,1.4+rand()*1.6,1.36);
 }
 // Embedded gravel breaks up the waterline in shallow bends.
 for(let k=0;k<132;k++){
  const x=start+9+rand()*269,side=rand()<.5?-1:1;
  if(Math.abs(x)<8)continue;
  const z=sample(river,x)+side*(sample(river,x,2)+.36*(rand()-.5));
  for(let i=0;i<5;i++){
   const px=x+rand()*1.72,pz=z+rand()*.7-.35,y=terrainHeight(doc,px,pz);
   if(Math.abs(y-level)>.33)continue;
   const s=.11+rand()**2*.38;
   rock(bed,px,y-.12*s,pz,s*1.52,s*.58,s);
  }
 }
 for(let i=0;i<124;i++){
  const z=rand()*((doc.south??doc.half)+doc.half-4)-doc.half+2,x=sample(shore,z)-.7-rand()*6.;
  for(let j=0;j<4;j++){
   const px=x+rand()*.55,pz=z+rand()*.61,y=terrainHeight(doc,px,pz),s=.03+.18*rand()**3;
   if(y>level)rock(chips,px,y,pz,s,.47*s,s*.77);
  }
 }
 for(const [list,detail] of [[rocks,1],[ice,0],[chips,0],[bed,0]]){
  const g=new THREE.IcosahedronGeometry(1,detail),m=new THREE.MeshStandardMaterial({roughness:.72,flatShading:true});
  const inst=new THREE.InstancedMesh(g,m,list.length);
  for(let i=0;i<list.length;i++){
   const [transform,color]=list[i];inst.setMatrixAt(i,transform);inst.setColorAt(i,color);
  }
  inst.name=detail?'Plunge pool boulders':list===ice?'Overhanging ice':list===bed?'Streambed stones':'Beach pebbles';inst.receiveShadow=true;
  inst.userData.coast=list===chips;inst.userData.noImpact=true;group.add(inst);
 }
}

function bridge(group,layout){
 if(!layout?.parts?.length)return;
 const pieces=[],rails=[];
 function box(x,y,z,w,h,d,color){
  pieces.push([new THREE.Matrix4().makeScale(w,h,d).setPosition(x,y,z),new THREE.Color(color)]);
 }
 for(const [name,x,y,z,w,h,d] of layout.parts){
  const side=Math.sign(x);
  box(x+side*.99,y-.025,z,2.77,.16,d,0x9c9b8f);
  box(x+side*2.28,y-.175,z,.19,.36,d,0x5d696f);
  box(x+side*2.36,y-.045,z,.11,.08,d,0x879293);
  for(const end of [-1,1]){
   box(x+side*2.36,y-.32,z+end*(d/2-2),.53,.73,1.64,0x7d817f);
  }
  const start=pieces.length;
  box(x,y+.075,z,w+.14,.15,d,0xa9aea8);
  for(const height of [.41,h-.045])box(x,y+height,z,w*.69,.09,d,0x344c50);
  for(let i=0;i<=10;i++){
   const at=z+(i/10-.5)*(d-w);
   box(x,y+h/2,at,w,h,w,0x456367);
   box(x,y+h-.17,at,w+.018,.1,w+.018,0xf7ba4e);
  }
  rails.push({id:'bridge:'+name+':'+rails.length,hp:100,start,end:pieces.length,side,x,y});
 }
 const inst=new THREE.InstancedMesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial({roughness:.68}),pieces.length);
 for(let i=0;i<pieces.length;i++){
  const [m,c]=pieces[i];inst.setMatrixAt(i,m);inst.setColorAt(i,c);
 }
 inst.name='Airfield bridge';inst.castShadow=true;inst.receiveShadow=true;group.add(inst);
 // Leave the deck and support piers untouched. Bent posts fall to the
 // outside of the lane on the surviving footway.
 group.userData.setDamage=damage=>{
  for(const rail of rails){
   const hp=damage[rail.id]??100;
   if(hp===rail.hp)continue;
   rail.hp=hp;
   for(let i=rail.start;i<rail.end;i++){
    const [original,paint]=pieces[i],j=i-rail.start;
    let m=original;
    if(hp<=0){
     const [,,z]=original.elements.slice(12);
     const x=rail.x+rail.side*(.29+(j%4)*.21);
     m=new THREE.Matrix4().makeRotationZ(rail.side*(j%2?1.49:1.67)).multiply(original);
     m.setPosition(x,rail.y+.15,z+Math.sin(j)*.09);
    }
    inst.setMatrixAt(i,m);
    inst.setColorAt(i,paint.clone().multiplyScalar(.25+.75*hp/100));
   }
   inst.instanceMatrix.needsUpdate=true;inst.instanceColor.needsUpdate=true;
  }
 };
}

export function createFrontierWater(doc,aircraft=aircraftReceiverUniforms()){
 const group=new THREE.Group(),frontier=doc?.frontier;
 group.name='Glacial river and coast';
 if(!frontier){group.dispose=()=>group.removeFromParent();return group;}
 const [x,z]=frontier.river[0];
 let seed=298193;
 const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
 const uniforms={
  tide:{value:ripples()},impact:{value:new THREE.Vector2(x+3.68,z)},
  clock:{value:0},daylight:{value:1},storm:{value:0},
  solar:{value:new THREE.Vector3(.58,.8,.18).normalize()},sky:{value:new THREE.Color(0xd3dfeb)}
 };
 const channelUpdate=channelMesh(group,doc,uniforms,aircraft);
 const sandUpdate=strand(group,doc,rand);
 cascade(group,doc,uniforms,rand,aircraft);stones(group,doc,rand);bridge(group,frontier.bridge);
 // Long, narrow features have enormous bounding spheres. Exclude distant
 // banks before Three.js submits all the invisible pebbles and water vertices.
 const edge=Math.min(...frontier.shore.map(k=>k[1]))-14;
 const south=Math.max(...frontier.river.map(k=>k[1]+k[2]))+5;
 const north=Math.min(...frontier.river.map(k=>k[1]-k[2]))-5;
 group.userData.animate=(seconds,daylight=1,storm=0,lightDir,horizon,player,view)=>{
  const radius=view?.fogFar!=null?view.fogFar*1.15+8:(view?.radius??Infinity);
  const sea=!player||player.x+radius>=edge;
  const river=!player||(player.z-radius<=south&&player.z+radius>=north&&player.x-radius<=edge+12);
  for(const part of group.children){
   if(part.userData.cull)part.userData.cull(river,sea);
   else part.visible=part.userData.coast?sea:river;
  }
  uniforms.clock.value=seconds;uniforms.daylight.value=daylight;uniforms.storm.value=storm;
  if(lightDir)uniforms.solar.value.copy(lightDir);
  if(horizon)uniforms.sky.value.copy(horizon);
 };
 group.userData.update=(current,changed)=>{
  if(changed?.size){channelUpdate(current,changed);sandUpdate(current,changed);}
 };
 group.dispose=()=>{
  group.removeFromParent();uniforms.tide.value.dispose();
  for(const part of group.children){
   part.dispose?.();part.geometry.dispose();part.material.map?.dispose();part.material.dispose();
  }
  group.clear();
 };
 return group;
}

