import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {ImpactFragments,impactMaterial} from './impact_fragments.js';
import {noiseField,streetMaterial} from './street_finish.js';
import layout from './free_world_layout.json';

// Presentation-only effects. No simulation of real ammunition or ballistics.
const MAX_EFFECTS=32;
export const meleeContactTime=weapon=>weapon==='kick'?.31:weapon==='punch'?.14:0;
const vec=a=>new THREE.Vector3(...a);
const validPoint=a=>Array.isArray(a)&&a.length===3&&a.every(Number.isFinite);
let smoke=null;
function smokeMap(){
  if(smoke)return smoke;
  const n=64,data=new Uint8Array(4*n*n);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const u=x/n*2-1,v=y/n*2-1,r=Math.hypot(u,v),i=4*(y*n+x);
    const curl=Math.sin(9*u+3*Math.sin(7*v))*Math.cos(11*v-1.6*Math.cos(8*u));
    const grain=.09*Math.sin(24*u+Math.sin(30*v))*Math.sin(30*v);
    data[i]=data[i+1]=data[i+2]=255;
    data[i+3]=255*Math.max(0,Math.min(1,(1-r)*1.45*(.77+.22*curl+grain)));
  }
  smoke=new THREE.DataTexture(data,n,n);smoke.magFilter=smoke.minFilter=THREE.LinearFilter;
  smoke.needsUpdate=true;return smoke;
}
// The projectile, its wake and the burst share one short, host-timed
// sequence. Replaying a late packet samples this sequence at its real age.
const blastLifetime=2.65,flightPoolLimit=6;
const forward=new THREE.Vector3(0,0,1);
const clamp=x=>Math.min(1,Math.max(0,x));
const fract=x=>x-Math.floor(x);
let projectileAssets;
function flightAssets(){
  if(projectileAssets)return projectileAssets;
  // Original fictional prop. Bake the coloured bands, casing and swept
  // fins into a single mesh. No extra light sources or shadow casters.
  const positions=[],colors=[];
  function vertex(x,y,z,c,light=1){
    positions.push(x,y,z);colors.push(c.r*light,c.g*light,c.b*light);
  }
  function section(z0,z1,r0,r1,color){
    const c=new THREE.Color(color);
    for(let i=0;i<16;i++){
      const a=i*Math.PI/8,b=a+Math.PI/8;
      const x=Math.cos(a),y=Math.sin(a),u=Math.cos(b),v=Math.sin(b);
      const shade=.55+.35*y+.21*x*x;
      vertex(r0*x,r0*y,z0,c,shade);vertex(r0*u,r0*v,z0,c,shade);vertex(r1*x,r1*y,z1,c,shade);
      vertex(r1*x,r1*y,z1,c,shade);vertex(r0*u,r0*v,z0,c,shade);vertex(r1*u,r1*v,z1,c,shade);
    }
  }
  section(-.44,-.36,.083,.061,0x596573);
  section(-.36,-.31,.064,.076,0xffbb33);
  section(-.31,.09,.076,.076,0x758363);
  section(.09,.136,.083,.083,0x262b32);
  section(.136,.17,.086,.086,0xf6c041);
  section(.17,.30,.087,.072,0x899967);
  section(.30,.46,.072,0,0x464d59);
  for(let i=0;i<4;i++){
    const a=i*Math.PI/2+.63,x=Math.cos(a),y=Math.sin(a),c=new THREE.Color(0x515e65);
    vertex(.055*x,.055*y,-.36,c);vertex(.174*x,.174*y,-.412,c);vertex(.158*x,.158*y,-.32,c);
    vertex(.055*x,.055*y,-.36,c);vertex(.158*x,.158*y,-.32,c);vertex(.057*x,.057*y,-.108,c);
    vertex(.070*x-.016*y,.070*y+.016*x,-.39,c);vertex(.175*x,.175*y,-.412,c);vertex(.07*x+.016*y,.07*y-.016*x,-.39,c);
  }
  const hull=new THREE.BufferGeometry();
  hull.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  hull.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  const hullMat=new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide});
  const plume=new THREE.ConeGeometry(.10,1,12).rotateX(-Math.PI/2).translate(0,0,-.5);
  const fireColors=[];
  for(let i=0;i<plume.attributes.position.count;i++){
    const tail=-plume.attributes.position.getZ(i);
    fireColors.push(1,1-.86*tail,.63-.62*tail,1-.90*tail);
  }
  plume.setAttribute('color',new THREE.Float32BufferAttribute(fireColors,4));
  const plumeMat=new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,depthWrite:false,toneMapped:false,blending:THREE.AdditiveBlending});
  // Pack density, two independent warp directions and a baked light gradient
  // into one periodic tile. No noise loops on overlapping smoke fragments.
  const size=128,field=noiseField(size,[[4,.70],[9,.50],[17,.26],[35,.15],[62,.07]],472);
  const rgba=new Uint8Array(size*size*4);
  const density=(x,y)=>field[(x&127)+size*(y&127)];
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const i=4*(y*size+x);
    rgba[i]=255*clamp(.5+density(x,y));
    rgba[i+1]=255*clamp(.5+density(y+39,-x));
    rgba[i+2]=255*clamp(.5+density(61-x,y+41));
    rgba[i+3]=255*clamp(.5+density(x+2,y-3)-density(x-2,y+3));
  }
  const noise=new THREE.DataTexture(rgba,size,size,THREE.RGBAFormat);
  noise.magFilter=THREE.LinearFilter;noise.minFilter=THREE.LinearMipmapLinearFilter;noise.generateMipmaps=true;
  noise.wrapS=noise.wrapT=THREE.RepeatWrapping;noise.needsUpdate=true;
  const particles=new THREE.ShaderMaterial({
    uniforms:{turbulence:{value:noise}},transparent:true,depthWrite:false,toneMapped:false,
    vertexShader:`
      attribute vec4 centerSize, tint, motion;
      varying vec3 local;
      varying vec4 color, data;
      varying float facing;
      void main(){
        data=motion; color=tint; local=position; facing=1.;
        vec4 mv=modelViewMatrix*vec4(centerSize.xyz,1.);
        if(motion.w==1.){
          // Distort a closed volume, preserving parallax between lobes.
          float radius=1.+.065*sin(dot(position,vec3(3.,7.,-4.))+motion.x*8.)
                            +.06*sin(dot(position,vec3(6.,-3.,6.))+motion.y*6.);
          mv+=modelViewMatrix*vec4(position*centerSize.w*radius,0.);
          facing=clamp(dot(normalize(mat3(modelViewMatrix)*position),normalize(-mv.xyz)),0.,1.);
        }else if(motion.w>=5.&&motion.w<6.5){
          // The plume leans in a shared world direction. Maintain a small
          // visible cross section when looking down from an aircraft.
          float h=(position.y+1.)*.5;
          vec3 up=mat3(modelViewMatrix)*vec3(0.,1.,0.);
          vec3 wind=mat3(modelViewMatrix)*vec3(.16,0.,.044);
          mv.xyz+=motion.y*h*(up+wind*h);
          mv.x+=centerSize.w*position.x;
          mv.y+=centerSize.w*h*smoothstep(.82,1.,abs(up.z));
        }else if(motion.w==2.){
          vec2 dir=(modelViewMatrix*vec4(motion.xyz,0.)).xy;
          vec2 side=normalize(vec2(dir.y,-dir.x)+vec2(.00001));
          mv.xy+=dir*position.y+centerSize.w*side*position.x;
        }else if(motion.w>7.5){
          // Project local up onto the billboard. Fade through its estimated
          // contact with terrain without needing to read the depth buffer.
          vec2 offset=position.xy*vec2(1.,motion.y);
          facing=motion.x+dot(offset,modelViewMatrix[1].xy);
          mv.xy+=offset*centerSize.w;
        }else{
          float c=cos(motion.x),s=sin(motion.x);
          mv.xy+=mat2(c,s,-s,c)*(position.xy*vec2(1.,motion.y))*centerSize.w;
        }
        // Wisps beside the muzzle must not paint an opaque screen at the eye.
        color.a*=smoothstep(.20,1.05,-mv.z);
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader:`
      uniform sampler2D turbulence;
      varying vec3 local;
      varying vec4 color, data;
      varying float facing;
      void main(){
        float r2=dot(local.xy,local.xy),alpha=color.a;
        vec3 rgb=color.rgb;
        if(data.w>.5&&data.w<1.5){
          // Advect two projections around each lobe. The cooler outer layer
          // rolls over the core, leaving hot seams as the surface darkens.
          vec2 q=local.xy*.58+local.z*vec2(.27,-.23)+vec2(data.y,-data.x*.45);
          vec2 uv=local.yz*.65+local.x*vec2(-.39,.42)+vec2(-data.x*.46,data.y);
          vec3 curl=texture2D(turbulence,uv).rgb;
          vec3 billow=texture2D(turbulence,q+(curl.gb-.5)*.24).rgb;
          float detail=texture2D(turbulence,q*2.7+billow.gb*.35).r;
          float n=.26*curl.r+.57*billow.r+.17*detail;
          float heat=data.z+1.42*(n-.5)+.22*facing-.19*local.y-.21;
          rgb=mix(vec3(.095,.083,.086),vec3(.49,.115,.029),smoothstep(-.21,.1,heat));
          rgb=mix(rgb,vec3(1.,.31,.026),smoothstep(.06,.27,heat));
          rgb=mix(rgb,vec3(1.,.76,.18),smoothstep(.23,.53,heat));
          rgb=mix(rgb,vec3(1.,.99,.85),smoothstep(.51,.81,heat));
          alpha*=smoothstep(.16,.64,n+.46*facing)*smoothstep(.03,.65,facing);
        }else if(data.w>1.5&&data.w<2.5){
          alpha*=(1.-smoothstep(.10,1.,r2))*(.68+.46*local.y);
          rgb.gb*=.93+local.y*.60;
        }else if(data.w>6.5){
          if(r2>1.)discard;
          bool dust=data.w>7.5;
          vec2 uv=local.xy*vec2(.46,dust?.28:.49)+vec2(data.z,-data.z*.78);
          vec3 warp=texture2D(turbulence,uv*.76).rgb;
          vec4 billow=texture2D(turbulence,uv+(warp.gb-.5)*.21);
          float fine=texture2D(turbulence,uv*2.8+billow.gb*.19).r;
          float n=.28*warp.r+.52*billow.r+.20*fine;
          float density=.68-r2+.82*(n-.5);
          float light=.89+.29*local.y-.16*local.x+.62*(billow.a-.5)+.31*(fine-.5);
          if(!dust)rgb=color.ggb;
          rgb*=max(.25,light);
          // Soft skylight on the torn edges. For soot, the warm underside
          // is lit from within by the same pulse that cools the fireball.
          rgb+=vec3(.16,.16,.17)*max(0.,local.y+.35)*(1.-smoothstep(.0,.55,density));
          if(dust){
            alpha*=smoothstep(-.025,.11,facing);
            rgb*=.76+.24*smoothstep(.02,.24,facing);
          }else rgb+=vec3(1.,.30,.045)*color.r*(.75-local.y)*(.24+n);
          alpha*=smoothstep(-.16,.52,density)*(.52+.70*n)*(1.-smoothstep(.70,1.,r2));
        }else if(data.w>4.5){
          // Two independently moving flows tear holes in a hot sheet.
          // Broad eddies bend the column before the faster tips break off.
          float h=local.y*.5+.5;
          float time=data.x;
          vec2 uv=vec2(.34*local.x+data.z*2.7,.54*h-time);
          vec3 wave=texture2D(turbulence,uv*vec2(.89,.74)+data.z).rgb-.5;
          vec2 flow=uv+wave.gb*vec2(.25,.095)*(.55+h);
          vec3 fuel=texture2D(turbulence,flow*vec2(1.7,1.21)).rgb-.5;
          float detail=texture2D(turbulence,flow*vec2(3.2,2.4)+fuel.gb*.21).r-.5;
          float x=local.x+(.10+.58*h)*wave.g+fuel.b*.18;
          float edge=1.-smoothstep(.62,1.,abs(local.x));
          float mixHeat=wave.r*.55+fuel.r*.82+detail*.32;
          float heat=.64-.82*h-x*x*(.97+.39*h)+mixHeat;
          // Translucent red edges and pale folds, with a dark pocket
          // just above the fuel. Feather all four sides of the quad.
          float foot=smoothstep(.0,data.w>5.5?.22:.105,h+wave.r*.062);
          float body=heat-.15*(1.-smoothstep(.04,.31,h));
          rgb=mix(vec3(.64,.056,.008),vec3(1.,.345,.026),smoothstep(-.11,.15,body));
          rgb=mix(rgb,vec3(1.,.78,.24),smoothstep(.14,.46,body));
          rgb=mix(rgb,vec3(1.,.985,.80),smoothstep(.41,.78,body));
          alpha*=edge*foot*(1.-smoothstep(.77,1.,h))*smoothstep(-.12,.26,heat);
        }else if(data.w>3.5){
          float rim=abs(local.x+.21*local.y)+.71*abs(local.y-.12*local.x);
          if(rim>.83 || local.x-local.y>.96)discard;
          rgb*=.73+.42*step(local.x,local.y+.15);
        }else if(data.w>2.5){
          alpha*=pow(max(0.,1.-r2),3.);
        }else{
          vec2 q=local.xy*.34+vec2(data.z,-data.x*.23);
          float n=texture2D(turbulence,q).r*.76+texture2D(turbulence,q.yx*2.5-data.z*.53).r*.24;
          rgb*=.68+n*.54+local.y*.16;
          alpha*=smoothstep(.0,.73,.60-r2+n*.67)*(.53+.47*n);
        }
        gl_FragColor=vec4(rgb,alpha);
      }`
  });
  return projectileAssets={hull,hullMat,plume,plumeMat,particles};
}
function particleBatch(source,count,name){
  const g=new THREE.InstancedBufferGeometry();
  g.setAttribute('position',source.attributes.position);g.setIndex(source.index);g.instanceCount=0;
  for(const key of ['centerSize','tint','motion'])g.setAttribute(key,
    new THREE.InstancedBufferAttribute(new Float32Array(count*4),4).setUsage(THREE.DynamicDrawUsage));
  const mesh=new THREE.Mesh(g,flightAssets().particles);
  mesh.name=name;mesh.frustumCulled=false;return mesh;
}
// Submit an entire wake, dust front, smoke cloud and all sparks in one call.
function particle(mesh,x,y,z,size,r,g,b,alpha,u,v,w,kind=0){
  if(alpha<.006||size<=0)return;
  const geometry=mesh.geometry,attrs=geometry.attributes,i=geometry.instanceCount;
  if(i>=attrs.centerSize.count)return;
  // Vehicle bursts share a world-space batch, while a rocket uses the local
  // transform of its flight mesh. Only streaks encode offsets in motion.
  const burst=mesh.burst;
  if(burst){
    const {to,scale}=burst;
    x=to.x+scale*x;y=to.y+scale*y;z=to.z+scale*z;size*=scale;
    if(kind===2){u*=scale;v*=scale;w*=scale;}
  }
  attrs.centerSize.setXYZW(i,x,y,z,size);attrs.tint.setXYZW(i,r,g,b,alpha);
  attrs.motion.setXYZW(i,u,v,w,kind);geometry.instanceCount++;
}
function uploadBatch(mesh){
  const g=mesh.geometry;mesh.visible=!!g.instanceCount;
  if(!mesh.visible)return;
  const a=g.attributes;
  for(const key of ['centerSize','tint','motion']){
    const attr=a[key];attr.clearUpdateRanges();attr.addUpdateRange(0,g.instanceCount*4);attr.needsUpdate=true;
  }
}
function blastBatches(count){
  const fire=particleBatch(new THREE.IcosahedronGeometry(1,3),10*count,'Rolling fire');
  const clouds=particleBatch(new THREE.PlaneGeometry(2,2),128*count,'Smoke, dust and embers');
  fire.renderOrder=6;clouds.renderOrder=7;
  return {fire,clouds};
}
function makeFlight(){
  const {hull,hullMat,plume,plumeMat}=flightAssets();
  const mesh=new THREE.Group(),body=new THREE.Mesh(hull,hullMat),flame=new THREE.Mesh(plume,plumeMat);
  mesh.name='Kestrel flight';body.name='Finned projectile';flame.name='Exhaust core';
  flame.position.z=-.43;
  const {fire,clouds}=blastBatches(1);
  flame.renderOrder=5;
  body.add(flame);mesh.add(body,fire,clouds);
  return {mesh,body,flame,fire,clouds};
}
function flightWake(e,t){
  const {clouds,body,flame}=e.fx,d=e.axis;
  const distance=Math.min(1,t/e.flight)*e.length;
  body.visible=t<e.flight;
  if(body.visible){
    body.quaternion.setFromUnitVectors(forward,d);body.rotateZ(t*5);
    const pulse=.94+.15*Math.sin(t*114);
    flame.scale.z=pulse*Math.min(1,distance*1.1);
    particle(clouds,-d.x*.48,-d.y*.48,-d.z*.48,.29*pulse,1,.84,.34,.95,0,1,0,3);
  }
  if(e.length<.05)return;
  // Evaluate the wake at fixed distances along the confirmed path. A late
  // frame fills the space between samples rather than leaving a dotted line.
  const step=Math.max(.009,e.flight*.92/e.length);
  const last=Math.floor(Math.min(t,e.flight)/step);
  for(let i=last;i>=0&&i>last-56;i--){
    const ago=t-i*step;if(ago>.54)break;
    const back=distance-i*step*e.length/e.flight+.56;
    if(back>distance+.05)continue;
    const seed=fract(i*.618+e.seed),lift=ago*(.34+seed*.66);
    const size=.38+.31*seed+.49*ago;
    particle(clouds,-d.x*back+lift*.30,-d.y*back+lift,-d.z*back+lift*(seed-.5),size,
      .79,.78,.74,.34*(1-ago/.54)**2,i*.77+ago*1.2,.73+seed*.3,seed+ago*.25);
    if(ago<.093){
      const vx=Math.sin(i*2.4),vz=Math.cos(i*2.4);
      particle(clouds,-d.x*back+vx*ago*2,-d.y*back+ago*(seed-.5)*5,-d.z*back+vz*ago*2,.012,
        1,.5+.36*seed,.12,1-ago/.093,d.x*.12,d.y*.12,d.z*.12,2);
    }
  }
}
function floorOffset(e,x,z){
  if(!e.groundHeight)return 0;
  const {to,scale}=e;
  return (e.groundHeight(to.x+x*scale,to.z+z*scale)-to.y)/scale;
}
function explosion(e,t){
  const {fire,clouds}=e.fx;
  // Individually expanding volumes stagger ignition, cooling from a bright
  // centre to dim, ragged edges before the smoke takes over.
  for(let i=0;i<10;i++){
    const n=fract(i*.724+e.seed),a=i*2.4+e.seed*5.8,age=t-i*.013;
    const w=age/(.55+n*.29);
    if(w<0||w>1)continue;
    const spread=1-Math.exp(-age*10),r=i===0?0:spread*(1.18+n*2.06);
    const y=.18+spread*(i%3===0?2.17+n:.4+n*1.17)+age*1.72;
    const radius=(i===0?2.72:1.37+.82*n)*(.22+.78*spread);
    particle(fire,r*Math.cos(a),y,r*Math.sin(a),radius,1,1,1,clamp((1-w)*2.7),
      age,n,.87-w*1.05,1);
  }
  // Rising soot curls over the cooler lobes. Red carries the short-lived
  // internal glow, leaving a grey smoke column after the fire disappears.
  for(let i=0;i<15;i++){
    const age=t-.08-i*.013;
    if(age<=0)break;
    const a=i*2.4+e.seed*6.28,n=fract(.382*i+e.seed),tall=i%3===0;
    const rise=Math.sqrt(age),r=(tall?.53+n:1.1+n*2.1)*(1-Math.exp(-age*5));
    const life=age/(1.74+n*.61),grey=.16+.15*life+.08*n;
    const alpha=clamp(age*2.52)**2*clamp((1-life)*1.88);
    particle(clouds,r*Math.cos(a)+age*.57,.53+rise*(tall?3.7:1.5+n)+age*(tall?1.46:.86),r*Math.sin(a),
      .95+rise*1.41+n*.47,clamp(1.34-t*1.69),grey,grey*.97,alpha*.94,
      (n-.5)*(.46+age*.84),.76+n*.36,n+age*.19,7);
  }
  // A fast, low pressure front kicks up a second, slower bank of dust.
  // Sample the surface under each billow instead of floating a horizontal
  // ring beneath an airborne impact or burying one in a hillside.
  const ground=floorOffset(e,0,0),contact=clamp(1.35+ground*.45);
  if(contact>0&&t<2.22)for(let i=0;i<26;i++){
    const inner=i>=16,a=i*2.4+e.seed*6.28,n=fract(.618*i+e.seed);
    const age=t-(inner?.118:0);
    if(age<=0)break;
    const life=age/(inner?1.52+.56*n:1.04+.72*n);
    if(life>=1)continue;
    const r=(1-Math.exp(-(inner?3.5:6.8)*age))*(inner?2+n*1.7:4.96+1.67*n);
    const x=Math.cos(a)*r+age*.42,z=Math.sin(a)*r;
    const lift=(inner?.55:.32)+age*(.13+n*.25),y=floorOffset(e,x,z)+lift;
    const w=1.16+Math.sqrt(age)*1.31+.52*n;
    const alpha=clamp(age*11)*clamp((1-life)*1.63)*contact;
    const light=clamp(1-t*2.4);
    particle(clouds,x,y,z,w,.64+.32*light,.59+.14*light,.53,.88*alpha,
      lift/w,(inner?.54:.27)+n*.16+age*.14,n+age*.18,8);
  }
  if(t<.23)particle(clouds,0,.61,0,3.1+8*t,1,.96,.78,clamp(1.34-t*6),0,.87,0,3);
  if(t<.57)particle(clouds,0,1.3,0,3.8,1,.51,.09,.38*(1-t/.57),0,.78,0,3);
  // Crushed material follows the ejecta cone out of the contacted wall.
  // This dust can form high above the ground, unlike the pressure ring.
  if((e.material==='stone'||e.material==='wood'||e.material==='earth')&&t<1.6){
    const warm=e.material==='wood'||e.material==='earth';
    for(let i=0;i<9;i++){
      const n=fract(.618*i+e.seed),a=i*2.4+e.seed,life=t/(.88+n*.72);
      if(life>=1)continue;
      const r=(1-Math.exp(-4*t))*(.85+n*2.3);
      const x=r*(.58*Math.cos(a)-e.axis.x),z=r*(.58*Math.sin(a)-e.axis.z);
      particle(clouds,x,r*(.75-n*.53-e.axis.y)+t*.26,z,.24+Math.sqrt(t)*(1+n),
        .69,warm?.48:.65,warm?.32:.61,clamp(t*16)*(1-life)*.76,a+t*.5,.76+n*.37,n+t*.17);
    }
  }
  // Vehicle chain reactions keep cheap silhouettes in the smoke batch.
  // A rocket instead emits surface-specific 3D fragments once on contact.
  if(e.kind!=='blast'&&t<2.25)for(let i=0;i<23;i++){
    const n=fract(i*.618+e.seed),a=2.4*i+e.seed*9+n*.46,lift=3.1+n*7;
    const r=(3.9+fract(i*.742)*7.2)*(1-Math.exp(-t*2.31));
    const x=Math.cos(a)*r,z=Math.sin(a)*r;
    const bounce=t-(lift+Math.sqrt(lift*lift+25.2*Math.max(0,.22-ground)))/12.6;
    const y=bounce<=0?.22+t*(lift-6.3*t):floorOffset(e,x,z)+bounce*(lift*.31-6.3*bounce);
    const alpha=bounce<=0?1:clamp((lift*.31-6.3*bounce)*2);
    particle(clouds,x,y,z,.037+n*.088,.16+n*.085,.119+n*.068,.089+n*.05,
      alpha*clamp((2.25-t)*4),a+t*(6+n*16),.44+n*.67,n,4);
  }
  if(t<1.24)for(let i=0;i<41;i++){
    const n=fract(i*.427+e.seed),life=.38+.84*n;
    if(t>life)continue;
    const a=i*2.40+e.seed,radial=7+fract(.827*i)*16,vy=1+11*n;
    const vx=Math.cos(a)*radial,vz=Math.sin(a)*radial;
    const drag=Math.exp(-1.7*t),pos=(1-drag)/1.7,streak=.034*drag;
    const y=.22+vy*t-7.5*t*t;
    if(y<ground)continue;
    particle(clouds,vx*pos,y,vz*pos,.014+.01*n,1,.38+.51*n,.09,
      clamp((life-t)*4),vx*streak,(vy-15*t)*streak,vz*streak,2);
  }
}
// Two draws for the entire nearby vehicle pile-up. The traffic renderer
// keeps its cheaper point sprites for distant or excess simultaneous hits.
export class VehicleBursts{
  constructor(root,groundHeight){
    const {fire,clouds}=this.fx=blastBatches(2);
    this.to=new THREE.Vector3();this.scale=.79;this.groundHeight=groundHeight;
    fire.burst=clouds.burst=this;fire.visible=clouds.visible=false;
    root.add(fire,clouds);this.reset();
  }
  reset(){
    this.count=0;this.fx.fire.geometry.instanceCount=this.fx.clouds.geometry.instanceCount=0;
  }
  add(origin,t,seed){
    if(this.count>=2)return false;
    this.count++;this.to.fromArray(origin);this.seed=fract(seed);
    // Fit the dissipating tail into the existing 1.6 s vehicle blast window.
    explosion(this,t+Math.max(0,t-.7)**2*1.3);
    return true;
  }
  finish(){uploadBatch(this.fx.fire);uploadBatch(this.fx.clouds);}
  dispose(){
    // Shared shader and turbulence texture also belong to the live rockets.
    this.fx.fire.geometry.dispose();this.fx.clouds.geometry.dispose();
  }
}
function sampleFlight(e){
  const {fire,clouds}=e.fx;
  fire.geometry.instanceCount=clouds.geometry.instanceCount=0;
  const t=e.age-e.flight;
  e.mesh.position.lerpVectors(e.from,e.to,Math.min(1,e.age/e.flight));
  flightWake(e,e.age);
  if(t>=0)explosion(e,t);
  e.hot=t>=0&&t<.84;
  uploadBatch(fire);uploadBatch(clouds);
}
// The terrain has one vertex every two metres. Each patch follows the same
// triangle diagonal, including on slopes, so even a grazing view stays flush.
export class BlastMarks{
 constructor(scene){
  const n=192,rgba=new Uint8Array(n*n*8);
  const field=noiseField(n,[[6,.37],[18,.25],[43,.23],[96,.16],[175,.13]],1256);
  for(let i=0;i<field.length;i++){
   const x=(i%n+.5)*2/n-1,z=(Math.floor(i/n)+.5)*2/n-1,a=Math.atan2(z,x);
   const v=field[i],r=Math.hypot(x,z)+v*.42+.032*Math.sin(10*a)+.035*Math.sin(19*a);
   const grit=fract(i*.618034+v*777),edge=clamp(1-Math.abs(r-.59)*6);
   const ash=clamp(.17+.37*r+v*.74+edge*.33+grit*.22);
   const ray=Math.pow(.5+.5*Math.sin(29*a+1.6*Math.sin(17*a)+v*4),5);
   const fade=clamp((1-Math.hypot(x,z))*9);
   const k=i*4;
   rgba[k]=22+ash*105;rgba[k+1]=20+ash*78;rgba[k+2]=20+ash*55;
   rgba[k+3]=255*fade*clamp((.85-r+ray*.09)*4)*clamp(.96-.12*r+v*.38+edge*.08);
   // The upper atlas half contains an irregular broken aggregate rim.
   // A narrow inner shadow and fractured facets expose the cut through
   // the asphalt without adding meshes, draw calls or texture lookups.
   const j=k+n*n*4,rim=Math.hypot(x,z)+v*.21+.029*Math.sin(13*a)+.02*Math.cos(23*a);
   const sector=fract((a+.08*v)*5.7),slab=fract(Math.sin(Math.floor((a+.08*v)*5.7))*962.4);
   const lip=clamp(1-Math.abs(rim-.61)*11)*clamp(sector*12);
   const shade=clamp(1-Math.abs(rim-.5)*18);
   const gravel=(38+ash*95)*(1-.68*shade)+lip*(85+90*slab+grit*35);
   rgba[j]=Math.min(255,gravel);rgba[j+1]=Math.min(255,gravel*.91);rgba[j+2]=Math.min(255,gravel*.78);
   rgba[j+3]=255*fade*clamp((.86-r+ray*.09)*4)*clamp(.95-.1*r+v*.38+lip+.5*clamp((.56-rim)*8));
  }
  const map=new THREE.DataTexture(rgba,n,n*2);map.colorSpace=THREE.SRGBColorSpace;
  map.generateMipmaps=true;map.minFilter=THREE.LinearMipmapLinearFilter;map.magFilter=THREE.LinearFilter;map.needsUpdate=true;
  const geometry=new THREE.BufferGeometry(),cap=32*121;
  this.points=new THREE.BufferAttribute(new Float32Array(3*cap),3);
  this.uv=new THREE.BufferAttribute(new Float32Array(2*cap),2);
  this.tint=new THREE.BufferAttribute(new Float32Array(3*cap),3);
  const faces=[];
  for(let p=0;p<32;p++)for(let j=0;j<10;j++)for(let i=0;i<10;i++){
   const a=p*121+j*11+i;faces.push(a,a+11,a+1,a+1,a+11,a+12);
  }
  geometry.setIndex(faces);geometry.setAttribute('position',this.points);
  geometry.setAttribute('color',this.tint);geometry.setAttribute('uv',this.uv);
  const material=new THREE.MeshStandardMaterial({map,vertexColors:true,transparent:true,alphaTest:.03,
   depthWrite:false,roughness:1,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1});
  const mesh=this.mesh=new THREE.Mesh(geometry,material);
  mesh.name='Scorched earth';mesh.renderOrder=2;mesh.receiveShadow=true;mesh.frustumCulled=false;
  mesh.userData.noImpact=mesh.userData.prepareWeather=true;scene.add(mesh);mesh.visible=false;
  const rock=new THREE.IcosahedronGeometry(1,0);
  this.rubble=new THREE.InstancedMesh(rock,new THREE.MeshStandardMaterial({roughness:1,flatShading:true}),32*28);
  this.rubble.receiveShadow=true;this.rubble.userData.noImpact=true;this.rubble.count=0;
  this.rubble.frustumCulled=false;this.rubble.setColorAt(0,new THREE.Color(0x48382a));
  mesh.add(this.rubble);(scene.prepareBlastMarks??=[]).push(this.rubble);
 }
 project(marks,surface){
  this.marks=marks;
  const n=Math.min(32,marks.length);
  this.mesh.visible=n>0;this.mesh.geometry.setDrawRange(0,n*600);this.rubble.count=0;
  if(!n)return;
  let index=0;const stone=new THREE.Object3D(),color=new THREE.Color();
  for(let k=0;k<n;k++){
   const [x,z,r,depth,kind]=marks[k],c=Math.cos(x*7+z),s=Math.sin(x*7+z);
   const asphalt=kind==='asphalt',earth=depth&&!asphalt;
   // Seed the resting clods from the contact, so clients and reloads agree.
   for(let i=0;i<28;i++){
    const az=c*7+i*2.4,grain=fract(Math.sin(x+z+i*17.17)*537.72);
    const dist=r*((asphalt?.51:.43)+.58*fract(grain*4.78));
    const px=x+Math.sin(az)*dist,pz=z+Math.cos(az)*dist;
    const size=(depth?.08:.04)+grain*grain*(depth?(asphalt?.29:.21):.12);
    stone.position.set(px,surface(px,pz)+size*.046,pz);
    stone.rotation.set(.16*grain,az*4,grain*.47);
    stone.scale.set(size,(asphalt?.26:.48)*size,size*(.55+grain*.29));
    stone.updateMatrix();
    this.rubble.setMatrixAt(this.rubble.count,stone.matrix);
    this.rubble.setColorAt(this.rubble.count++,color.setHex(earth?0x664635:0x444347).multiplyScalar(.39+grain*.82));
   }
   for(let j=-5;j<=5;j++)for(let i=-5;i<=5;i++){
    const X=Math.round(x)+i,Z=Math.round(z)+j,dx=(X-x)/(r*2.35),dz=(Z-z)/(r*2.35);
    this.points.setXYZ(index,X,surface(X,Z)+(asphalt?.019:.007),Z);
    this.uv.setXY(index,.5+c*dx-s*dz,.5*(clamp(.5+c*dz+s*dx)+(asphalt&&depth?1:0)));
    this.tint.setXYZ(index,earth?1:.27,earth?.88:.36,earth?.81:.51);index++;
   }
   if(asphalt){
    // The rural strips have 45 cm spans that bridge a sharp fold in the
    // heightfield. Compensate only for concave folds, so the scorch does
    // not intersect exposed paint or hover above the flat edges.
    const base=index-121,p=this.points;
    for(let j=1;j<10;j++)for(let i=1;i<10;i++){
     const v=base+11*j+i,y=p.getY(v);
     const fold=Math.max(0,p.getY(v-1)+p.getY(v+1)-2*y,p.getY(v-11)+p.getY(v+11)-2*y);
     if(fold>0)p.setY(v,y+Math.min(.11,fold*.27));
    }
   }
  }
  this.rubble.instanceMatrix.needsUpdate=this.rubble.instanceColor.needsUpdate=true;
  this.points.needsUpdate=this.tint.needsUpdate=this.uv.needsUpdate=true;
  this.mesh.geometry.computeVertexNormals();
 }
}

// One pooled work zone for the workshop crew. All cones share one draw,
// including their rubber feet and both reflective bands.
function roadCone(){
 const parts=[];
 function add(geometry,hex){
  const c=new THREE.Color(hex),n=geometry.attributes.position.count;
  const colors=new THREE.BufferAttribute(new Float32Array(3*n),3);
  for(let i=0;i<n;i++)colors.setXYZ(i,c.r,c.g,c.b);
  geometry.setAttribute('color',colors);parts.push(geometry);
 }
 add(new THREE.BoxGeometry(.4,.055,.4).translate(0,.026,0),0x212327);
 const radius=y=>.165-y*.205;
 let low=0;
 for(const [high,color] of [[.18,0xff5605],[.29,0xfafbf8],[.42,0xff5605],[.53,0xfafbf8],[.66,0xff5605]]){
  add(new THREE.CylinderGeometry(radius(high),radius(low),high-low,12,1,true)
   .translate(0,.053+(low+high)/2,0),color);
  low=high;
 }
 const geometry=mergeGeometries(parts);
 for(const part of parts)part.dispose();
 return geometry;
}

export class RoadWorks{
 constructor(scene,blasts,surface){
  this.blasts=blasts;this.surface=surface;
  this.cones=new THREE.InstancedMesh(roadCone(),new THREE.MeshStandardMaterial({vertexColors:true,roughness:.65}),10);
  this.fill=new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1,0),streetMaterial(),144);
  this.cones.name='Werkstatt · Leitkegel';this.fill.name='Werkstatt · Füllmaterial';
  for(const mesh of [this.cones,this.fill]){
   mesh.userData.noImpact=mesh.userData.prepareWeather=true;
   mesh.receiveShadow=true;scene.add(mesh);
  }
  this.fill.setColorAt(0,new THREE.Color());
  this.clear();
 }
 clear(){
  this.cones.visible=this.fill.visible=false;
  this.cones.count=this.fill.count=0;this.site=null;
 }
 sync(job,serial){
  const site=job?.crater;
  if(!site||!['planning','walking','waiting','repairing','excavating'].includes(job.phase)){
   if(this.site)this.clear();
   return;
  }
  const {x,z,radius:r,surface}=site;
  if(!this.site||this.serial!==serial||this.site.x!==x||this.site.z!==z||this.site.radius!==r){
   this.clear();
   const marks=this.blasts.marks;
   const here=([px,pz,radius])=>px===x&&pz===z&&radius===r;
   if(!marks?.some(here))return;
   this.site=site;this.serial=serial;
   const neighbours=marks.filter(m=>!here(m));
   const free=(u,v,pad)=>Math.abs(u)<layout.half-pad&&v>-layout.half+pad&&v<layout.south-pad&&
    !neighbours.some(([px,pz,radius])=>(px-u)**2+(pz-v)**2<(radius+pad)**2);
   const obj=new THREE.Object3D(),color=new THREE.Color();
   for(let i=0;i<10;i++){
    const a=2*Math.PI*(i+.25)/10,u=x+Math.sin(a)*(r+.65),v=z+Math.cos(a)*(r+.65);
    if(!free(u,v,.29))continue;
    obj.position.set(u,this.surface(u,v),v);obj.rotation.y=a;obj.updateMatrix();
    this.cones.setMatrixAt(this.cones.count++,obj.matrix);
   }
   this.cones.visible=this.cones.count>0;
   // Lay aggregate on the actual crater bed, without altering wheel or
   // character height. Only the server can lift the completed road.
   this.grains=0;
   const capacity=this.fill.instanceMatrix.count;
   for(let i=0;i<capacity;i++){
    const a=i*2.39996,d=r*.69*Math.sqrt(i/capacity),u=x+Math.sin(a)*d,v=z+Math.cos(a)*d;
    const seed=fract(Math.sin(i*9.31)*134.7),size=r*(.06+.033*seed);
    if(!free(u,v,size))continue;
    const y=this.surface(u,v);
    // BlastMarks lifts the centre texture over concave road folds.
    // Keep loose fill above that layer and embedded in the ground.
    obj.position.set(u,y+.076,v);
    obj.rotation.set(-Math.atan2(this.surface(u,v+.1)-y,.1),0,Math.atan2(this.surface(u+.1,v)-y,.1));
    obj.scale.set(size,.098+seed*.035,size*(.85+.22*seed));obj.updateMatrix();
    this.fill.setMatrixAt(this.grains,obj.matrix);
    this.fill.setColorAt(this.grains++,color.setHex(surface==='asphalt'?0xc5c5c5:0xffb473).multiplyScalar(.7+seed*.55));
   }
   this.fill.count=this.grains;
   for(const mesh of [this.cones,this.fill]){
    mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingSphere();
   }
   this.fill.instanceColor.needsUpdate=true;
  }
  // Progress packets only change a draw count. No per-frame terrain
  // queries, allocations or geometry uploads during the repair.
  this.fill.count=Math.floor(this.grains*clamp(job.aggregate??job.progress??0));
  this.fill.visible=this.fill.count>0;
 }
}

// All residual fires share one draw call. A late snapshot supplies the age
// of the fire, never another launch, explosion, dynamic light or damage tick.
export class BlastFires{
 constructor(scene,surfaceHeight,clock=()=>performance.now()){
  this.surfaceHeight=surfaceHeight;this.clock=clock;this.sites=new Map();
  this.mesh=particleBatch(new THREE.PlaneGeometry(2,2),6*40,'Residual impact fire');
  this.mesh.renderOrder=6;this.mesh.visible=false;scene.add(this.mesh);
 }
 clear(){this.sites.clear();this.mesh.visible=false;this.mesh.geometry.instanceCount=0;}
 sync(rows,revision=0){
  if(!Array.isArray(rows))return;
  if(!rows.length){if(this.sites.size)this.clear();return;}
  const now=this.clock();
  for(const id of this.sites.keys())if(!rows.some(r=>r.id===id))this.sites.delete(id);
  for(const row of rows){
   const {id,point,age,ground}=row;
   if(!Number.isSafeInteger(id)||!validPoint(point)||!Number.isFinite(age)||age<0||age>=12)continue;
   let site=this.sites.get(id);
   if(!site){
    if(this.sites.size>=6)break;
    site={start:now-age*1000,point,roots:[]};this.sites.set(id,site);
   }
   site.start=Math.min(site.start,now-age*1000);
   if(site.revision===revision)continue;
   site.revision=revision;site.roots.length=0;
   const [x,y,z]=point,base=this.surfaceHeight(x,z);
   // Follow a newly lowered crater. A floor several metres above the
   // terrain keeps its own support instead of dropping down to the road.
   const onTerrain=ground&&Math.abs(base-y)<1.;
   for(let i=0;i<10;i++){
    const seed=fract(id*.341+i*.618),a=i*2.4+id;
    const r=(ground?1.42:.29)*Math.sqrt(i/10);
    const px=x+r*Math.cos(a),pz=z+r*Math.sin(a);
    const py=onTerrain?this.surfaceHeight(px,pz):y;
    if(Math.abs(py-(onTerrain?base:y))>.95)continue;
    site.roots.push({x:px,y:py-.025,z:pz,seed,scale:(.9+seed*.5)*(1-i*.044)});
   }
  }
 }
 step(player){
  if(!this.sites.size)return;
  const now=this.clock(),mesh=this.mesh;
  mesh.geometry.instanceCount=0;
  for(const [id,site] of this.sites){
   const age=(now-site.start)*.001;
   if(age>=12){this.sites.delete(id);continue;}
   const [x,y,z]=site.point;
   const range=clamp((98-Math.hypot(player.x-x,player.z-z))/24);
   if(!range||age<.32)continue;
   const start=clamp((age-.32)*1.5)*range;
   const flame=clamp((9-age)/6),ember=clamp((10.7-age)/5),haze=clamp((12-age)/4);
   for(const root of site.roots){
    const {x,y,z,seed,scale}=root;
    const phase=age*(.91+.3*seed)+seed*31;
    const pulse=.83+.17*Math.sin(phase*5)+.11*Math.sin(phase*9.1);
    // Mix a few tall surges with a low, broad bed of burning material.
    // The smoke above the hottest pockets is denser and lit from below.
    const u=fract(age*.34+seed),drift=u*u*1.72,roll=phase*.87+u*5;
    const shade=.10+.13*u+.19*(1-flame),lit=flame*(1-u)**4;
    particle(mesh,x+drift+u*.36*Math.cos(roll),y+.49+u*4.8,z+.42*u+u*.35*Math.sin(roll),.58+u*1.28,
      shade+.41*lit,shade+.12*lit,shade*.96,
      start*haze*.57*Math.sin(Math.PI*u),phase*.25,1.23,seed+u*.54);
    particle(mesh,x,y+.11,z,1.05*scale,1,.23,.012,start*ember*pulse*.42,0,.68,0,3);
    if(flame>0){
     particle(mesh,x,y,z,.77*scale*(.44+.56*flame),1,.49,.06,start*clamp(flame*2)*.94,
       phase*.31,(.16+2.55*flame)*scale*pulse,seed,5);
    }
    const v=fract(phase*.47);
    particle(mesh,x+.48*v*v+Math.sin(phase*3)*.10,y+.07+v*(.93+seed*1.63)*ember,z+.13*v,
      .012,1,.41,.035,start*ember*(1-v),.005,.034,0,2);
   }
  }
  uploadBatch(mesh);
 }
}

// A building fire survives its impact effect. Cache world-space emitters at
// ignition, including real window sills, so snapshots never rebuild geometry.
const burningHouses=32,houseRoots=40;
// The unfinished frame's bounding box includes protruding rebar and a
// partial roof. At ignition snap flames to actual slabs, never the box top.
function anchorFrameFire(roots,site){
 const slabs=[];
 for(const tile of site?.colliders||[]){
  if(!tile.constructionTile||tile.cabinTile)continue;
  for(const piece of tile.pieces||[]){
   const [[x,y,z],[w,h,d]]=piece.bounds;
   if(h<=.65&&Math.min(w,d)>.4)slabs.push({x,y:y+h,z,x1:x+w,z1:z+d});
  }
 }
 for(const root of roots){
  const {x,y,z}=root;
  let best=Infinity;
  for(const slab of slabs){
   const u=Math.max(slab.x,Math.min(x,slab.x1)),v=Math.max(slab.z,Math.min(z,slab.z1));
   const dist=(x-u)**2+(y-slab.y)**2+(z-v)**2;
   if(dist<best){best=dist;root.x=u;root.y=slab.y;root.z=v;}
  }
 }
}
function houseEmitters({id,point,bounds,fronts,spreadFrom},building,construction){
 const [[x,y,z],[w,h,d]]=bounds,cx=x+w/2,cz=z+d/2,roots=[];
 const base=y+(building?.door?.floor??.1),upper=y+(building?.fit?.nativeWalk?.upper??h*.42);
 const side=([a,,b])=>Math.abs(a-cx)/w>=Math.abs(b-cz)/d?(a>=cx?0:1):(b>=cz?2:3);
 const face=side(point),offset=i=>i%2?-.18:.18;
 const add=(a,b,c,stage,scale,pane=null)=>{
  if(roots.length<houseRoots)roots.push({x:a,y:b,z:c,stage,scale,pane,seed:fract(.618*roots.length+Math.abs(cx+cz)*.37)});
 };
 const [a,b,c]=point;
 const dx=face<2?0:1,dz=1-dx;
 // Anchor fire in a breached wall to the floor below the actual strike.
 // Roof hits still start above the upper floor.
 const shell=!id.startsWith('building-');
 const strike=shell?Math.max(base,b-.72):b>y+h*.8?b-.9:b>=upper?upper:base;
 add(a,strike,c,0,1.26);
 for(const sign of [-1,1])add(a+.38*sign*dx,strike,c+.38*sign*dz,0,.81);
 const [fx,,fz]=fronts[face];
 for(const sign of [-1,0,1])add(fx+sign*dx*1.17,base,fz+sign*dz*1.17,1,1.18);
 for(const sign of [-1,1])add(fx+sign*dx*.95,upper,fz+sign*dz*.95,2,1.3);
 for(let i=0;i<4;i++){
  const [u,,v]=fronts[i],stage=i===face?2:i===(face^1)?4:3;
  // Whole-storey runs of fire still work for older houses without panes.
  add(cx+(u-cx)*.58,upper,cz+(v-cz)*.58,stage,1.52);
  if(i!==face)add(u,base,v,stage,1.25);
  add(cx+(u-cx)*.34,base,cz+(v-cz)*.34,Math.min(3,stage),1.43);
 }
 if(!shell)add(cx,upper,cz,3,1.86);
 for(const pane of building?.windows||[]){
  const [[u,l,v],[sw,,sd]]=pane.bounds,p=[u+sw/2,l,v+sd/2],i=side(p);
  add(p[0]+(i<2?offset(i):0),l,p[2]+(i<2?0:offset(i)),
   i===face?(l<y+h*.37?1:2):i===(face^1)?4:3,.9,pane.index);
 }
 // Service buildings keep their outer shell until collapse. Use the real
 // height of each facade instead of projecting all fires onto two floors.
 const roof=y+h;
 if(shell){
  for(let i=0;i<4;i++){
   const [u,,v]=fronts[i],start=i===face?1:i===(face^1)?3:2;
   const lateral=Math.min(5,(i<2?d:w)*.27);
   for(const sign of [-1,1]){
    const px=u+(i<2?0:sign*lateral),pz=v+(i<2?sign*lateral:0);
    add(px,base,pz,start,1.08);
    add(px,y+h*.63,pz,start+1,1.32);
   }
   add(u,roof-.18,v,start+1,1.56);
  }
  add(cx,roof,cz,4,1.9);
 }
 const columns=[point,[.5*(fx+cx),shell?roof:upper+1,.5*(fz+cz)],[cx,shell?roof:upper,cz]];
 if(id==='construction'){
  anchorFrameFire(roots,construction);
  const highest=roots.reduce((a,b)=>a.y>b.y?a:b);
  columns[1][1]=columns[2][1]=highest.y;
 }
 return {roots,cx,cz,base,upper,columns,shell,spreadFrom:validPoint(spreadFrom)?spreadFrom:null};
}
export class HouseFires{
 constructor(scene,clock=()=>performance.now()){
  this.clock=clock;this.sites=new Map();
  // One draw for all plumes, flames, reflected glow and flying embers.
  this.mesh=particleBatch(new THREE.PlaneGeometry(2,2),burningHouses*(houseRoots*3+32),'House fires');
  this.mesh.renderOrder=6;scene.add(this.mesh);this.clear();
 }
 clear(){
  this.sites.clear();this.time=-Infinity;
  this.mesh.visible=false;this.mesh.geometry.instanceCount=0;
 }
 sync(rows,time,buildings,construction){
  if(!Array.isArray(rows)||time<this.time)return false;
  const newer=Number.isFinite(time)&&time>this.time;
  if(newer)this.time=time;
  const now=this.clock();
  for(const [id,site] of this.sites)if(!rows.some(r=>r.id===id))site.off??=now;
  for(const row of rows){
   const {id,age,stage,point,bounds,fronts}=row;
   if(!Number.isFinite(age)||age<0||!Number.isInteger(stage)||stage<0||stage>4||
      typeof id!=='string'||!validPoint(point)||bounds?.length!==2||!bounds.every(validPoint)||
      fronts?.length!==4||!fronts.every(validPoint))continue;
   const building=buildings?.get(id)?.row;
   let site=this.sites.get(id);
   // A slow observer may miss the empty snapshot between two different
   // fires at the same address. Age only resets after a new ignition.
   if(!site||site.off!=null||(newer&&age<site.age)){
    if(!site&&this.sites.size>=burningHouses){
     // A new fire takes precedence over a few seconds of fading smoke.
     const cooling=[...this.sites].find(([,s])=>s.off!=null);
     if(!cooling)continue;
     this.sites.delete(cooling[0]);
    }
    site={...houseEmitters(row,building,construction),start:now-age*1000,stage,since:-Infinity};
    this.sites.set(id,site);
   }
   site.damage=building?.damage;
   site.age=age;site.start=Math.min(site.start,now-age*1000);
   if(stage>site.stage){site.stage=stage;site.since=now;}
  }
  return true;
 }
 step(player,far=90,resolution=1){
  if(!this.sites.size)return;
  const now=this.clock(),mesh=this.mesh;
  mesh.geometry.instanceCount=0;
  for(const [id,site] of this.sites){
   const {cx,cz,base,upper,stage,roots}=site;
   const cooling=site.off==null?0:(now-site.off)*.001;
   if(cooling>=4){this.sites.delete(id);continue;}
   const distance=Math.hypot(player.x-cx,player.z-cz);
   const age=(now-site.start)*.001,range=clamp((far-distance)/24)*clamp((age-.18)*1.25);
   if(!range)continue;
   const spread=clamp((now-site.since)/1600),heat=range*clamp(1-cooling*1.65);
   // Charcoal smoke rolls above the seat of the fire, turning light
   // grey and drifting apart briefly when the water succeeds.
   const collapse=stage===4&&!site.shell?spread:0;
   // Reduce overlapping transparent layers on mobile and distant views.
   const coarse=resolution<.8||distance>42;
   const columns=stage<2?1:stage<4||coarse?2:3;
   for(let j=0;j<columns;j++){
    const [x,y,z]=site.columns[j];
    for(let i=0;i<10;i+=coarse?2:1){
     const seed=fract(i*.618+j*.424),u=fract(age/(4.8+stage*.43)+i*.1+j*.21);
     const phase=u*8+seed*6,wind=u*u*(3.2+stage*1.1),swirl=.28+u*.88;
     const height=u*(8+stage*2.15),lift=cooling*1.6;
     const shade=.097+.10*u+.055*seed+.24*clamp(cooling);
     const haze=range*(1-cooling*.25)*Math.sin(Math.PI*u)*(.61+stage*.06)*clamp((age-u*5)*.8);
     particle(mesh,x+wind+Math.sin(phase)*swirl,y+.6+height+lift,z+wind*.31+Math.cos(phase)*swirl,
      (.76+stage*.21+u*(2.1+stage*.32))*(.87+.28*seed),shade+.19*(1-u)**5,shade,shade*.91,
      haze*(coarse?1.28:1),phase*.53+age*.18,1.09,seed+u*.36);
    }
   }
   if(!heat)continue;
   // Animate just the first windborne sparks. Late joiners see the current
   // stage, never a delayed replay of the jump between the two facades.
   if(site.spreadFrom&&age<3){
    const from=site.spreadFrom,to=site.columns[0];
    for(let i=0;i<18;i+=coarse?3:1){
     const u=(age-i*.087)*.78;
     if(u<=0||u>=1)continue;
     const lift=Math.sin(u*Math.PI);
     particle(mesh,from[0]+u*(to[0]-from[0])+lift*Math.sin(i*9)*.39,
       from[1]+u*(to[1]-from[1])+lift*(.9+fract(i*.61)*1.5),
       from[2]+u*(to[2]-from[2])+lift*Math.cos(i*11)*.39,
       .039,1,.59,.08,heat*lift,.01,.071,0,2);
    }
   }
   for(const root of roots){
    if(root.stage>stage)continue;
    const {x,z,seed}=root,phase=age*(.85+.22*seed)+seed*31;
    const strength=heat*(root.stage===stage?spread:1);
    const pulse=.94+.13*Math.sin(phase*6)+.10*Math.sin(phase*13);
    // When the floor gives way, carry its fire down into the debris
    // rather than leaving floating rows of flames in the missing facade.
    const broken=root.pane!=null&&site.damage?.[root.pane]===4;
    const level=broken?(root.y>=upper?upper:base):root.y;
    const y=level+(base-level)*collapse;
    const scale=root.scale*(1+stage*.095)*(.92+seed*.19)+(root.y-y)*.19;
    if(!coarse||seed<.36)particle(mesh,x,y+.55,z,1.26*scale,1,.22,.025,strength*pulse*.60,0,1.1,0,3);
    particle(mesh,x,y,z,.77*scale,1,.45,.06,strength*.98,
     phase*.33,2.38*scale*pulse,seed,6);
    if(!coarse){
     const u=fract(phase*.55);
     particle(mesh,x+.98*u+.16*Math.sin(phase*4),y+.5+u*scale*3,z+.39*u,.023,
      1,.58,.06,strength*(1-u),.018,.072,0,2);
    }
   }
  }
  // Only upload visible instances, even when the host tracks many plots.
  const g=mesh.geometry;
  if(g.instanceCount)for(const attr of [g.attributes.centerSize,g.attributes.tint,g.attributes.motion]){
   attr.clearUpdateRanges();attr.addUpdateRange(0,g.instanceCount*4);
  }
  uploadBatch(mesh);
 }
}

export class ShotEffects {
  constructor(scene,maxDistance=8,clock=()=>performance.now()){
    this.clock=clock;this.lightAt=0;
    this.freeFlights=[];this.flightCount=0;
    if(maxDistance>8){
      const fx=makeFlight();this.freeFlights.push(fx);
      scene.prepareShots=[fx.body,fx.flame,fx.fire,fx.clouds];
      this.fragments=new ImpactFragments(scene);
    }
    this.maxDistance=maxDistance;this.scene=scene;this.items=[];this.light=new THREE.PointLight(0xffb95d,0,2.2,2);scene.add(this.light);
    this.trailGeo=new THREE.CylinderGeometry(.008,.014,1,6);this.trailMat=new THREE.MeshBasicMaterial({color:0xffd68a,toneMapped:false});
    this.caseGeo=new THREE.CylinderGeometry(.013,.013,.065,10);this.caseMat=new THREE.MeshStandardMaterial({color:0xc29d50,metalness:.72,roughness:.38});
    this.glowGeo=new THREE.SphereGeometry(1,12,8);this.glowMat=new THREE.MeshBasicMaterial({color:0xffd8a0,transparent:true,opacity:.9,toneMapped:false,depthWrite:false});
    this.sparkGeo=new THREE.SphereGeometry(.012,6,4);this.sparkMat=new THREE.MeshBasicMaterial({color:0xffca7c,toneMapped:false});
  }
  add(mesh,item){
    if(this.items.length>=MAX_EFFECTS){
      // Old particles can retire early. Keep confirmed airborne effects.
      let disposable=this.items.findIndex(e=>!e.fx);
      if(disposable<0)disposable=this.items.findIndex(e=>e.kind!=='rocket');
      this.remove(disposable>=0?disposable:0);
    }
    this.scene.add(mesh);this.items.push({age:0,...item,mesh});
  }
  remove(i){
    const e=this.items[i];e.mesh.removeFromParent();
    if(e.ownMaterial)e.mesh.material.dispose();
    if(e.fx){this.freeFlights.push(e.fx);this.flightCount--;}
    this.items.splice(i,1);
  }
  fire({origin,direction,distance,impact,source=null,caseSource=null,weapon}){
    if(!Array.isArray(origin)||!Array.isArray(direction)||![...origin,...direction,distance].every(Number.isFinite))return;
    const from=source?vec(source):vec(origin),d=vec(direction).normalize();if(d.lengthSq()<.5)return;
    if(weapon==='launcher'){
      this.puff(from,0xffc478,.55,.13,d.clone().multiplyScalar(1.7),.76);
      this.puff(from,0xadada5,.92,.44,new THREE.Vector3(.13,.5,0),.35);
      return;
    }
    const to=vec(origin).addScaledVector(d,Math.min(this.maxDistance,Math.max(0,distance)));
    const path=to.clone().sub(from),length=path.length();if(length<.03)return;
    const duration=.12+Math.min(.13,length*.012)+Math.min(.19,Math.max(0,length-8)*.0015); // deliberately stylized game VFX
    if(weapon!=='shotgun')this.trace(from,to,duration,impact);
    const flash=new THREE.Mesh(this.glowGeo,this.glowMat.clone());flash.position.copy(from);flash.scale.set(.07,.07,.07);
    this.add(flash,{kind:'flash',duration:.075,ownMaterial:true});
    if(this.light.intensity<=1.4){
      this.light.position.copy(from);this.light.intensity=1.4;this.light.distance=2.2;this.lightAt=this.clock();
    }
    const shell=new THREE.Mesh(this.caseGeo,this.caseMat);shell.position.copy(caseSource?vec(caseSource):vec(origin));shell.rotation.z=.7;
    const side=new THREE.Vector3().crossVectors(d,new THREE.Vector3(0,1,0));if(side.lengthSq()<.001)side.set(1,0,0);side.normalize();
    this.add(shell,{kind:'case',duration:5,velocity:side.multiplyScalar(.85).add(new THREE.Vector3(0,.7,0)),spin:5});
  }
  trace(from,to,duration,impact){
    const path=to.clone().sub(from),length=path.length();
    if(length<.03)return;
    const trail=new THREE.Mesh(this.trailGeo,this.trailMat);
    trail.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),path.normalize());
    trail.position.copy(from);trail.scale.y=.02;
    this.add(trail,{kind:'trail',from,to,length,duration,impact});
  }
  puff(point,color,size,duration,velocity,alpha,delay=0){
    const m=new THREE.SpriteMaterial({map:smokeMap(),color,transparent:true,opacity:alpha,depthWrite:false,
      rotation:Math.random()*Math.PI});
    const sprite=new THREE.Sprite(m);
    sprite.position.copy(point);sprite.scale.setScalar(size*.3);sprite.visible=!delay;
    this.add(sprite,{kind:'cloud',size,alpha,velocity,duration,age:-delay,ownMaterial:true});
  }
  contact(weapon,shot){
    const age=Math.max(0,shot.age||0),d=shot.direction;
    if(!validPoint(shot.origin)||!validPoint(d)||!Number.isFinite(shot.distance))return;
    const material=this.fragments&&impactMaterial(shot);
    const from=vec(shot.origin),point=from.clone().addScaledVector(vec(d),shot.distance);
    if(weapon==='launcher'&&validPoint(shot.explosion?.point)){
      const to=vec(shot.explosion.point),flight=Number.isFinite(shot.flight)?Math.max(.001,Math.min(1.25,shot.flight)):.001;
      if(age>=flight+blastLifetime)return;
      // The visual muzzle can be off-axis. The destination and timing are
      // authoritative, including when a wall is closer than the muzzle.
      if(validPoint(shot.source)){
        const source=vec(shot.source);
        if(source.distanceToSquared(from)<6.25&&to.clone().sub(source).dot(vec(d))>0)from.copy(source);
      }
      if(this.flightCount>=flightPoolLimit){
        const spent=this.items.findIndex(e=>e.kind==='blast');
        this.remove(spent>=0?spent:this.items.findIndex(e=>e.kind==='rocket'));
      }
      const fx=this.freeFlights.pop()||makeFlight(),axis=to.clone().sub(from),length=axis.length();
      if(length<.0001)axis.set(0,0,-1);else axis.divideScalar(length);
      const start=this.clock()-age*1000;
      const seed=fract(Math.sin(to.x*19.31+to.z*17.73+to.y*29.12)*43758.5453);
      this.add(fx.mesh,{kind:'rocket',fx,age,start,from,to,flight,length,axis,duration:flight+blastLifetime,
        seed,scale:1,groundHeight:this.groundHeight,material});
      this.flightCount++;this.showFlight(this.items.at(-1));return;
    }
    if(age>.42)return;
    if(weapon==='shotgun'&&Array.isArray(shot.pellets)){
      for(const pellet of shot.pellets.slice(0,5)){
        if(!validPoint(pellet.direction)||!Number.isFinite(pellet.distance))continue;
        const end=from.clone().addScaledVector(vec(pellet.direction),pellet.distance);
        this.trace(from,end,.088,false);
        if(pellet.impact&&shot.target!=='avatar')this.puff(end,0xcac1b2,.26,.23,new THREE.Vector3(0,.35,0),.45);
      }
    }
    if(weapon==='shotgun'&&Array.isArray(shot.victims)){
      let hits=0;
      for(const victim of shot.victims){
        if(!validPoint(victim?.point))continue;
        this.puff(vec(victim.point),0xd3c5b2,.33,.2,new THREE.Vector3(-d[0]*.4,.48,-d[2]*.4),.58);
        if(++hits===6)break;
      }
      if(hits&&shot.target==='avatar')return;
    }
    if(!shot.impact)return;
    const melee=weapon==='kick'||weapon==='punch';
    if(material&&!melee)this.fragments.emit(material,point,vec(d).normalize(),false,this.fragmentHeight??this.groundHeight,age);
    const delay=Math.max(0,meleeContactTime(weapon)-age);
    if(melee||shot.target==='avatar'||!shot.target&&(shot.npcHit||shot.playerHit)){
      // A quick cloth/dust release at contact. Characters never spark like metal.
      this.puff(point,0xd3c5b2,melee?.21:.28,.16,new THREE.Vector3(-d[0]*.4,.48,-d[2]*.4),.52,delay);
      this.puff(point,0x64615f,.23,.22,new THREE.Vector3(d[0]*.27,.26,d[2]*.27),.37,delay);
    }else if(material==='metal'||material==='vehicle')this.burst(point);
    else{
      const dust=material==='wood'?0xb38d5f:material==='earth'?0x806349:material==='glass'?0xc9dce6:0xc2b39f;
      this.puff(point,dust,.39,.39,new THREE.Vector3(-d[0]*.54,.48,-d[2]*.54),material==='glass'?.21:.62);
    }
  }
  showFlight(e){
    if(e.kind==='rocket'&&e.age>=e.flight){
      e.kind='blast';
      const age=e.age-e.flight;
      if(e.material)this.fragments.emit(e.material,e.to,e.axis,true,this.fragmentHeight??e.groundHeight,age);
      // Reuse the one existing transient light. Never replay a stale flash.
      const intensity=271*Math.exp(-age*31);
      if(age<.17&&this.light.intensity<intensity){
        this.light.position.copy(e.to);this.light.position.y+=.58;
        this.light.distance=12;this.light.intensity=intensity;this.lightAt=this.clock();
      }
    }
    sampleFlight(e);
  }
  burst(position){for(let i=0;i<5;i++){const m=new THREE.Mesh(this.sparkGeo,this.sparkMat);m.position.copy(position);this.add(m,{kind:'spark',duration:.20+Math.random()*.09,velocity:new THREE.Vector3((Math.random()-.5)*1.5,Math.random()*.9,(Math.random()-.5)*1.5)});}}
  update(delta){
    const elapsed=Number.isFinite(delta)?Math.max(0,delta):0,dt=Math.min(.05,elapsed);
    this.fragments?.update(elapsed);
    const now=this.flightCount||this.light.intensity?this.clock():0;
    if(this.light.intensity){
      this.light.intensity*=Math.exp(-Math.max(elapsed,(now-this.lightAt)*.001)*31);
      this.lightAt=now;
      if(this.light.intensity<.1){this.light.intensity=0;this.light.distance=2.2;}
    }
    if(!this.items.length)return;
    const impacts=[];
    for(let i=this.items.length-1;i>=0;i--){const e=this.items[i];
      if(e.fx){
        // Frame deltas can be capped during a long frame or background tab.
        // Keep host time as a lower bound while allowing explicit fast-forward.
        e.age=Math.max(e.age+elapsed,(now-e.start)*.001);
        if(e.age>=e.duration)this.remove(i);else this.showFlight(e);
        continue;
      }
      e.age+=dt;
      if(e.age<0)continue;
      const t=Math.min(1,e.age/e.duration);
      if(e.kind==='cloud'){
        e.mesh.visible=true;e.mesh.position.addScaledVector(e.velocity,dt);
        e.mesh.material.opacity=e.alpha*(1-t)*(1-t);e.mesh.material.rotation+=dt*.78;
        e.mesh.scale.setScalar(e.size*(.3+.95*Math.sqrt(t)));
      }else if(e.kind==='trail'){
        const head=e.length*t,tail=Math.max(0,head-Math.max(.24,Math.min(3.5,e.length*.04))),mid=(head+tail)*.5/e.length;
        e.mesh.position.lerpVectors(e.from,e.to,mid);e.mesh.scale.y=Math.max(.001,head-tail);
        if(t===1&&e.impact)impacts.push(e.to);
      }else if(e.kind==='flash'){e.mesh.scale.setScalar(.07*(1+t));e.mesh.material.opacity=.9*(1-t);}
      else if(e.kind==='case'){
        // A world-space visual prop with a simple floor bounce, not a Rapier body.
        e.velocity.y-=4*dt;e.mesh.position.addScaledVector(e.velocity,dt);e.mesh.rotation.z+=e.spin*dt;
        if(e.mesh.position.y<.022){e.mesh.position.y=.022;e.velocity.y=Math.max(0,-e.velocity.y*.28);e.velocity.x*=.65;e.velocity.z*=.65;e.spin*=.65;}
      }else if(e.kind==='spark'){e.mesh.position.addScaledVector(e.velocity,dt);e.mesh.scale.setScalar(Math.max(.01,1-t));}
      if(t===1)this.remove(i);
    }
    for(const p of impacts)this.burst(p);
  }
}
