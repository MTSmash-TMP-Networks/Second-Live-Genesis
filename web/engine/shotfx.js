import * as THREE from 'three';

// Presentation-only effects. No simulation of real ammunition or ballistics.
const MAX_EFFECTS=32;
export const meleeContactTime=weapon=>weapon==='kick'?.31:weapon==='punch'?.14:0;
const ember=new THREE.Color(0xbf3406);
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
export class ShotEffects {
  constructor(scene,maxDistance=8){
    this.maxDistance=maxDistance;this.scene=scene;this.items=[];this.light=new THREE.PointLight(0xffb95d,0,2.2,2);scene.add(this.light);
    this.trailGeo=new THREE.CylinderGeometry(.008,.014,1,6);this.trailMat=new THREE.MeshBasicMaterial({color:0xffd68a,toneMapped:false});
    this.caseGeo=new THREE.CylinderGeometry(.013,.013,.065,10);this.caseMat=new THREE.MeshStandardMaterial({color:0xc29d50,metalness:.72,roughness:.38});
    this.glowGeo=new THREE.SphereGeometry(1,12,8);this.glowMat=new THREE.MeshBasicMaterial({color:0xffd8a0,transparent:true,opacity:.9,toneMapped:false,depthWrite:false});
    this.sparkGeo=new THREE.SphereGeometry(.012,6,4);this.sparkMat=new THREE.MeshBasicMaterial({color:0xffca7c,toneMapped:false});
  }
  add(mesh,item){
    if(this.items.length>=MAX_EFFECTS){
      // Old particles can retire early. Keep confirmed airborne effects.
      const disposable=this.items.findIndex(e=>e.kind!=='rocket');
      this.remove(disposable>=0?disposable:0);
    }
    this.scene.add(mesh);this.items.push({age:0,...item,mesh});
  }
  remove(i){const e=this.items[i];e.mesh.removeFromParent();if(e.ownMaterial)e.mesh.material.dispose();this.items.splice(i,1);}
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
    this.add(flash,{kind:'flash',duration:.075,ownMaterial:true});this.light.position.copy(from);this.light.intensity=1.4;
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
  puff(point,color,size,duration,velocity,alpha,hot=false,delay=0,drag=0){
    const m=new THREE.SpriteMaterial({map:smokeMap(),color,transparent:true,opacity:alpha,depthWrite:false,
      rotation:Math.random()*Math.PI,blending:hot?THREE.AdditiveBlending:THREE.NormalBlending});
    const sprite=new THREE.Sprite(m);
    sprite.position.copy(point);sprite.scale.setScalar(size*.3);sprite.visible=!delay;
    this.add(sprite,{kind:'cloud',size,alpha,velocity,hot,duration,age:-delay,drag,ownMaterial:true});
  }
  contact(weapon,shot){
    const age=Math.max(0,shot.age||0),d=shot.direction;
    if(!validPoint(shot.origin)||!validPoint(d)||!Number.isFinite(shot.distance))return;
    const from=vec(shot.origin),point=from.clone().addScaledVector(vec(d),shot.distance);
    if(weapon==='launcher'&&validPoint(shot.explosion?.point)){
      const to=vec(shot.explosion.point),duration=Math.max(.001,Math.min(1.25,shot.flight||0));
      if(age>=duration){if(age-duration<.35)this.blast(to);return;}
      const rocket=new THREE.Mesh(this.trailGeo,this.trailMat);
      rocket.scale.set(4,.59,4);rocket.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),vec(d).normalize());
      rocket.position.lerpVectors(from,to,age/duration);
      this.add(rocket,{kind:'rocket',duration,age,from,to,next:age});return;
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
    const delay=Math.max(0,meleeContactTime(weapon)-age);
    if(melee||shot.target==='avatar'||!shot.target&&(shot.npcHit||shot.playerHit)){
      // A quick cloth/dust release at contact. Characters never spark like metal.
      this.puff(point,0xd3c5b2,melee?.21:.28,.16,new THREE.Vector3(-d[0]*.4,.48,-d[2]*.4),.52,false,delay);
      this.puff(point,0x64615f,.23,.22,new THREE.Vector3(d[0]*.27,.26,d[2]*.27),.37,false,delay);
    }else if(shot.target==='vehicle')this.burst(point);
    else this.puff(point,0xc2b39f,.39,.39,new THREE.Vector3(-d[0]*.54,.48,-d[2]*.54),.62);
  }
  blast(point){
    this.light.position.copy(point);this.light.distance=9;this.light.intensity=85;
    // A broad initial flash separates into rising lobes and slower smoke.
    // Attach no physics bodies. Stretched embers follow short visual arcs.
    const phase=Math.random()*Math.PI*2;
    for(let i=0;i<9;i++){
      const a=phase+i*2.4,r=3.5+Math.random()*5;
      const velocity=new THREE.Vector3(Math.cos(a)*r,2.5+Math.random()*6,Math.sin(a)*r);
      const spark=new THREE.Mesh(this.sparkGeo,this.sparkMat);spark.position.copy(point);
      this.add(spark,{kind:'ember',velocity,duration:.32+Math.random()*.32});
    }
    for(let i=0;i<8;i++){
      const a=phase+i*2.4,r=i%2?1.8+Math.random():4.5+Math.random()*3;
      const d=new THREE.Vector3(Math.cos(a)*r,i%2?5+Math.random()*4:1.1+Math.random()*1.7,Math.sin(a)*r);
      this.puff(point,i%2?0x46413d:0x746558,2.5+i*.15,1.08+i*.1,d,.88,false,.02+i*.012,3.8);
      this.puff(point,i%2?0xffab35:0xff6420,1.7+i*.13,.34+i*.028,d.clone().multiplyScalar(1.63),1,true,i*.009,6);
    }
    this.puff(point,0xfff1cc,4.2,.19,new THREE.Vector3(0,2,0),1,true);
  }
  burst(position){for(let i=0;i<5;i++){const m=new THREE.Mesh(this.sparkGeo,this.sparkMat);m.position.copy(position);this.add(m,{kind:'spark',duration:.20+Math.random()*.09,velocity:new THREE.Vector3((Math.random()-.5)*1.5,Math.random()*.9,(Math.random()-.5)*1.5)});}}
  update(delta){
    const dt=Math.max(0,Math.min(.05,delta||0));this.light.intensity*=Math.exp(-dt*38);
    if(this.light.intensity<.1)this.light.distance=2.2;
    if(!this.items.length)return;
    const impacts=[],plumes=[],blasts=[];
    for(let i=this.items.length-1;i>=0;i--){const e=this.items[i];
      e.age+=e.kind==='rocket'?Math.max(0,delta||0):dt;
      if(e.age<0)continue;
      const t=Math.min(1,e.age/e.duration);
      if(e.kind==='rocket'){
        e.mesh.position.lerpVectors(e.from,e.to,t);
        if(t===1)blasts.push(e.to);
        else if(e.age>=e.next){e.next=e.age+.043;plumes.push(e.mesh.position.clone());}
      }else if(e.kind==='cloud'){
        e.mesh.visible=true;e.mesh.position.addScaledVector(e.velocity,dt);
        e.mesh.material.opacity=e.alpha*(1-t)*(1-t);e.mesh.material.rotation+=dt*.78;
        e.mesh.scale.setScalar(e.size*(.3+.95*Math.sqrt(t)));
        if(e.drag)e.velocity.multiplyScalar(Math.exp(-dt*e.drag));
        if(e.hot)e.mesh.material.color.lerp(ember,dt*3);
      }else if(e.kind==='ember'){
        e.velocity.y-=dt*16;e.mesh.position.addScaledVector(e.velocity,dt);
        e.mesh.lookAt(e.mesh.position.x+e.velocity.x,e.mesh.position.y+e.velocity.y,e.mesh.position.z+e.velocity.z);
        e.mesh.scale.set(1-t,1-t,8*(1-t));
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
    for(const p of plumes)this.puff(p,0xb7b6ac,.52,.52,new THREE.Vector3(0,.16,0),.62);
    for(const p of blasts)this.blast(p);
  }
}
