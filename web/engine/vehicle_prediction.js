// Bounded client prediction of the server's arcade drivetrain and suspension.
// This port consumes authoritative tuning/state. It never grants damage,
// ownership or accepted positions, and never predicts more than 200 ms.
import {terrainHeight} from './world_collision_math.js';
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const approach=(v,t,d)=>v+clamp(t-v,-d,d);
const sign=v=>v<0?-1:1;
const angle=v=>Math.atan2(Math.sin(v),Math.cos(v));
const GEARS=[1,.66,.47,.35,.27],REVERSE=6,G=9.81,RIDE=.085;
const SURFACES={asphalt:1,street:1,paving:.94,yard:.95,parking:.95,gravel:.76,dirt:.70,path:.73,grass:.58,water:.25};
const HARD=new Set(['asphalt','street','paving','yard','parking']);
const TIRES=['wheelSkid','wheelSpin','wheelLock','wheelRoll','wheelSurface','skidRoad','steerAngle'];
const clone=value=>JSON.parse(JSON.stringify(value));
const clearTires=c=>{for(const key of TIRES)delete c[key];};
const dimensions=c=>c.collisionShape?.size||[c.width||1.95,c.height||1.65,c.length||4.8];
export function predictionWheelPoints(c,h){
 if(c.collisionShape?.wheelPoints?.length===4)return c.collisionShape.wheelPoints;
 const [w,,l]=dimensions(c),a=w*.4,b=Math.min(l*.39,h.wheelbase/2);
 return [[-a,-b],[a,-b],[-a,b],[a,b]];
}
function transmission(c,speed,gas,dt,direction,p){
 const [top,,,red,idle]=p,previous=c.gear||0,v=Math.abs(speed);
 let gear=previous,shift=Math.max(0,(c.shiftLeft||0)-dt),lock=Math.max(0,(c.shiftLock||0)-dt),target;
 if(speed<-.12||v<.12&&direction<0)gear=-1;
 else if(v<.12&&gas<.03)gear=0;
 else if(gear<=0)gear=1;
 if(gear>0){
  gear=Math.min(GEARS.length,gear);const scale=red/(top*.23),coupled=v*scale*GEARS[gear-1];
  if(lock<=0&&shift<=0){
   if(gear<GEARS.length&&coupled>red*(.69+.22*gas))gear++;
   else if(gear>1&&coupled<red*(.34+.08*gas)&&v*scale*GEARS[gear-2]<red*.8)gear--;
  }
  target=Math.max(idle+gas*1250*Math.max(0,1-v/5),v*scale*GEARS[gear-1]);
 }else if(gear<0)target=idle+v/REVERSE*(red*.7-idle)+gas*500;
 else target=idle+gas*1600;
 if(previous>0&&gear>0&&previous!==gear){shift=.23;lock=.52;c.shiftSeq=(c.shiftSeq||0)+1;}
 const rpm=approach(c.rpm??idle,clamp(target,idle,red),dt*(shift>0?14000:9500));
 Object.assign(c,{gear,rpm,engineLoad:approach(c.engineLoad||0,gas*(shift>0?.22:1),dt*4),shiftLeft:shift,shiftLock:lock});
 return [gear,rpm,shift];
}
const steering=(steer,speed,p)=>steer*p.steeringLock*Math.PI/180*(.94/(1+(Math.abs(speed)/12)**1.5)+.06);
function tires(c,old,candidate,steerAngle,brake,handbrake,gas,dt,surface,basegrip,wheelbase,emergency,surfaces,requestedDrive,heldSpin,h){
 const contacts=c.bodyPhysics?(c.wheelContact||[true,true,true,true]):[true,true,true,true];
 const front=h.frontWeight,rear=1-front,a=(candidate-old)/dt;
 const bias=clamp(h.tractionBias+clamp(-a*h.comHeight/(G*wheelbase),-.13,.13),.18,.82);
 const previous=c.wheelSkid||[0,0,0,0],burst=c.wheelBurst||[false,false,false,false];
 const grip=(surfaces?surfaces.map(s=>SURFACES[s]??surface):[surface,surface,surface,surface]).map((g,i)=>g*(burst[i]?.28:1));
 surfaces=surfaces||(Array(4).fill(surface>=.9?'asphalt':'grass'));
 const capacities=[bias,bias,1-bias,1-bias].map((weight,i)=>G*basegrip*grip[i]*weight*.5*Number(contacts[i])*(1-(1-h.tractionLoss)*previous[i]));
 const share=brake?(handbrake?.1:h.brakeBias):h.drive==='front'?1:h.drive==='rear'?0:front;
 const demand=brake||gas>.02?Math.abs(a):0;
 const longReq=[demand*share*.5,demand*share*.5,demand*(1-share)*.5,demand*(1-share)*.5];
 const rawYaw=-candidate*Math.tan(steerAngle)/wheelbase,lateralReq=Math.abs(candidate*rawYaw);
 const latReq=[lateralReq*front*.5,lateralReq*front*.5,lateralReq*rear*.5,lateralReq*rear*.5];
 const scale=capacities.map((cap,i)=>Math.min(1,cap/Math.max(1e-8,Math.hypot(longReq[i],latReq[i]))));
 const used=longReq.reduce((s,x,i)=>s+x*scale[i],0),available=latReq.reduce((s,y,i)=>s+y*scale[i],0);
 let speed=demand<=1e-8?candidate:old+sign(a)*Math.min(demand,used)*dt;
 const limit=Math.min(available,basegrip*surface*8.3)/Math.max(Math.abs(speed),.12);
 const desired=clamp(-speed*Math.tan(steerAngle)/wheelbase,-limit,limit);
 let rate=(c.yawRate||0)+(desired-(c.yawRate||0))*(1-Math.exp(-dt*(handbrake?9:12)));
 const points=predictionWheelPoints(c,h),track=Math.max(.6,Math.abs(points[1][0]-points[0][0]));
 if(Math.abs(speed)>.25&&(grip[0]!==grip[1]||grip[2]!==grip[3])){
  const left=longReq[0]*scale[0]+longReq[2]*scale[2],right=longReq[1]*scale[1]+longReq[3]*scale[3];
  rate+=clamp((right-left)*track*.5*sign(a)/((wheelbase*wheelbase+track*track)/12)*dt,-.1,.1);
 }
 let side=c.sideSpeed||0;if(Math.abs(speed)<.12){rate=0;side=0;}
 let delta=rate*dt;
 const rearArm=wheelbase*front,frontArm=wheelbase*rear,targetSide=-rearArm*rate;
 const inertial=side*Math.cos(delta)+speed*Math.sin(delta),rearControl=clamp((scale[2]+scale[3])*.5,0,1);
 const blend=1-Math.exp(-dt*basegrip*surface*(2.5+13*rearControl**2)*(handbrake?.28:1));
 side=clamp(inertial+(targetSide-inertial)*blend,-Math.abs(speed)*.48,Math.abs(speed)*.48);
 if(handbrake&&!emergency&&Math.abs(speed)>2.5&&contacts.slice(0,2).some(Boolean)&&contacts.slice(2).some(Boolean)){
  const oldSide=c.sideSpeed||0,oldRate=c.yawRate||0;
  const fc=(oldSide-frontArm*oldRate)*Math.cos(steerAngle)-speed*Math.sin(steerAngle),rc=oldSide+rearArm*oldRate;
  const budgets=capacities.map((cap,i)=>Math.sqrt(Math.max(0,cap*cap-(longReq[i]*scale[i])**2)));
  const fb=budgets[0]+budgets[1],rb=Math.min(budgets[2]+budgets[3],.22*(capacities[2]+capacities[3]));
  const ff=clamp(-fc*5,-fb,fb),rf=clamp(-rc*4,-rb,rb),inertia=Math.max(.8,(wheelbase*wheelbase+track*track)/12);
  rate=clamp(oldRate+dt*((-frontArm*ff+rearArm*rf)/inertia-.65*oldRate),-1.6,1.6);delta=rate*dt;
  const lateral=oldSide+(ff+rf)*dt,magnitude=Math.hypot(speed,oldSide),norm=Math.hypot(speed,lateral),scaleV=Math.min(1,magnitude/Math.max(1e-8,norm));
  const next=(speed*Math.cos(delta)-lateral*Math.sin(delta))*scaleV;
  const nextSide=(lateral*Math.cos(delta)+speed*Math.sin(delta))*scaleV;
  speed=sign(speed)*Math.max(0,sign(speed)*next);side=clamp(nextSide,-Math.abs(speed)*.85,Math.abs(speed)*.85);
 }
 const frontSlip=Math.abs((side-frontArm*rate)*Math.cos(steerAngle)-speed*Math.sin(steerAngle)),rearSlip=Math.abs(side+rearArm*rate);
 const moving=Math.max(Math.abs(old),Math.abs(speed)),driveShare=h.drive==='front'?1:h.drive==='rear'?0:front,torque=Math.max(0,requestedDrive??demand);
 const driveDemand=[torque*driveShare*.5,torque*driveShare*.5,torque*(1-driveShare)*.5,torque*(1-driveShare)*.5];
 const skids=[],spins=[],locks=[],rolling=[];
 for(let i=0;i<4;i++){
  const axle=Math.floor(i/2),sliding=axle===0?frontSlip:rearSlip,cap=capacities[i];
  const ratio=Math.hypot(longReq[i],latReq[i])/Math.max(.001,cap),longRatio=longReq[i]/Math.max(.001,cap);
  let lateral=clamp((sliding-(.55+.055*Math.abs(speed)))/1.8,0,1)*clamp((ratio-.92)/.3,0,1),lock=0,spin=0;
  if(brake&&!emergency&&moving>.85){
   if(handbrake){if(axle===1)lock=clamp((moving-.85)/1.8,0,1);}
   else lock=clamp((longRatio-1.04)*2.6,0,1)*clamp((moving-.85)/1.5,0,1);
  }
  if((!brake||heldSpin&&driveDemand[i]>0)&&gas>.15&&!emergency){
   const budget=Math.sqrt(Math.max(0,cap*cap-Math.min(cap,latReq[i])**2)),excess=driveDemand[i]-budget;
   spin=driveDemand[i]>budget*1.07?clamp(excess/Math.max(.3,cap*.65),0,1):0;
  }
  if(!contacts[i]||surfaces[i]==='water'){lateral=0;lock=0;spin=0;}
  if(burst[i])spin=0;
  skids.push(Math.max(moving>1.8?lateral:0,lock,spin));spins.push(spin);locks.push(lock);
  const [u,v]=points[i];let longitudinal=speed+rate*u;
  if(axle===0)longitudinal=longitudinal*Math.cos(steerAngle)+(side+rate*v)*Math.sin(steerAngle);
  const direction=speed<-.03||speed<=.03&&(c.gear||0)<0?-1:1;
  rolling.push(clamp(longitudinal*(1-lock)+direction*spin*(4+.55*torque),-40,55));
 }
 const heat=c.wheelHeat||(c.wheelHeat=[0,0,0,0]),burstState=c.wheelBurst||(c.wheelBurst=[false,false,false,false]);
 for(let i=0;i<4;i++){
  heat[i]=clamp(heat[i]+dt*(spins[i]*gas*(HARD.has(surfaces[i])?.11:.045)-.018),0,1);
  if(heat[i]>=1&&!burstState[i]){burstState[i]=true;c.tireBurstSeq=(c.tireBurstSeq||0)+1;}
 }
 Object.assign(c,{wheelSkid:skids,wheelSpin:spins,wheelLock:locks,wheelRoll:rolling,wheelSurface:surfaces.slice(),skidRoad:skids.some((x,i)=>x>.08&&HARD.has(surfaces[i])),steerAngle,slip:Math.max(...skids),sideSpeed:side,yawRate:rate});
 return [speed,side,rate,delta];
}
export function predictionDriveStep(c,throttle,turn,handbrake,dt,p,h,{surface=1,emergency=false,grade=0,surfaces=null,crater=0}={}){
 const [top,launch,grip,red,idle,wheelbase]=p;
 if(surfaces)surface=surfaces.reduce((s,v)=>s+SURFACES[v],0)/4;
 const old=c.speed,yaw=c.yaw,v=Math.abs(old);
 if(c.bodyPhysics&&c.airborne){
  transmission(c,old,Math.abs(throttle),dt,throttle<0?-1:1,p);
  const speed=old*Math.exp(-dt*.025),side=(c.sideSpeed||0)*Math.exp(-dt*.025),rate=(c.yawRate||0)*Math.exp(-dt*.4),delta=rate*dt,mid=yaw+delta*.5;
  clearTires(c);if(c.wheelHeat)c.wheelHeat=c.wheelHeat.map(v=>Math.max(0,v-.018*dt));
  const steer=approach(c.steer||0,turn,dt*3.8);
  Object.assign(c,{steer,steerAngle:steering(steer,old,h),yawRate:rate,sideSpeed:side,slip:0});
  return [speed,angle(yaw+delta),(-Math.sin(mid)*speed+Math.cos(mid)*side)*dt,(-Math.cos(mid)*speed-Math.sin(mid)*side)*dt,false];
 }
 const traction=c.bodyPhysics?clamp(c.traction??1,0,1):1;
 grade=clamp(grade,-1.15,1.15);const gravity=3.2*grade/Math.sqrt(1+grade*grade);
 let condition=.35+.65*clamp((c.hp??100)/100,0,1);if(c.burning)condition*=.45;
 const burstCount=(c.wheelBurst||[]).filter(Boolean).length;if(burstCount)condition*=Math.max(.35,1-.15*burstCount);
 const limit=top*(.68+.32*surface)*condition,brake=emergency||handbrake||throttle*old<-.07,direction=throttle<0?-1:1;
 const heldSpin=handbrake&&!emergency&&throttle>.8&&v<1.4,gas=!brake||heldSpin?Math.abs(throttle):0;
 let requestedDrive=0,hold=Math.max(0,(c.directionHold||0)-dt),speed;
 const [gear,rpm,shift]=transmission(c,old,gas,dt,direction,p);
 if(brake){
  if(heldSpin)requestedDrive=Math.max(launch*condition*gas*1.22,16*gas);
  const rate=emergency?8:handbrake?8.8:h.brakeDeceleration*Math.abs(throttle);
  speed=approach(old,0,rate*dt);if(Math.abs(speed)<.02){speed=0;if(throttle*old<0)hold=.16;}
 }else if(hold>0)speed=approach(old,0,2.3*dt);
 else if(gas>.02){
  const torque=.68+.32*Math.max(0,1-Math.abs(rpm/red-.55)*1.8),ratio=gear>0?GEARS[Math.max(0,gear-1)]:.7,cap=direction>0?limit:REVERSE*condition;
  let force=launch*condition*torque*ratio**.45*gas*(shift>0?.16:1);
  force*=Math.max(0,1-(v/Math.max(.5,cap))**2)**.55;
  force*=1+.26*Math.max(0,(gas-.7)/.3)*Math.max(0,1-v/4);requestedDrive=force;force*=traction;
  force+=Math.max(0,direction*gravity)*gas*condition*.85*Math.max(0,1-v/Math.max(.5,cap));
  speed=old+(direction*(force-(.23+.8*(1-surface)+.0018*v*v))-gravity)*dt;
  if(old*direction>=0)speed=direction*clamp(direction*speed,0,Math.max(v,cap));
  if(v>cap)speed=approach(old,direction*cap,2.4*dt);
 }else{
  speed=approach(old,0,(1.45+.003*v*v)*dt);
  if(Math.abs(old)>.25&&old*gravity<0)speed=sign(old)*Math.min(old>0?limit:REVERSE*condition,Math.abs(speed)+Math.abs(gravity)*.45*dt);
 }
 if(crater)speed=approach(speed,0,crater*Math.min(4,v*.31)*dt);
 const steer=approach(c.steer||0,turn,(Math.abs(turn)>.01?3.8:5.2)*dt),steerAngle=steering(steer,v,h);
 const [nextSpeed,side,rate,delta]=tires(c,old,speed,steerAngle,brake,handbrake,gas,dt,surface,grip,wheelbase,emergency,surfaces,requestedDrive,heldSpin,h);speed=nextSpeed;
 if(Math.max(...c.wheelSpin)>.05&&gas>.15)c.rpm=approach(c.rpm,Math.max(c.rpm,idle+(red-idle)*(.28+.55*Math.max(...c.wheelSpin))*gas),dt*6500);
 const roll=approach(c.roll||0,clamp(speed*rate*.012,-.11,.11),dt*.9),pitch=approach(c.pitch||0,clamp((speed-old)/dt*.012,-.09,.09),dt*.8);
 Object.assign(c,{steer,directionHold:hold});if(!c.bodyPhysics)Object.assign(c,{roll,pitch});
 const mid=yaw+delta*.5;
 return [speed,angle(yaw+delta),(-Math.sin(mid)*speed+Math.cos(mid)*side)*dt,(-Math.cos(mid)*speed-Math.sin(mid)*side)*dt,brake];
}
function heights(terrain,x,z,yaw,points,pitch=0,roll=0){
 const a=Math.cos(yaw),b=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch),cr=Math.cos(roll),sr=Math.sin(roll);
 return points.map(([u,v])=>terrain(x+a*cr*u+b*(sp*sr*u+cp*v),z-b*cr*u+a*(sp*sr*u+cp*v)));
}
function craterResistance(c,h,craters){
 const depths=heights(craters,c.position[0],c.position[2],c.yaw,predictionWheelPoints(c,h),c.pitch||0,c.roll||0);
 return depths.reduce((sum,d,i)=>sum+(c.wheelContact?.[i]===false?0:Math.min(1,d/.32)),0)*.25;
}
export function predictionSuspensionStep(c,terrain,p,x,z,yaw,dt,longAcc,latAcc,startYaw,h,surfaces=null){
 const deck=surfaces?.pavingBounds;
 const wheelGround=deck&&x>deck[0]-4&&x<deck[2]+4&&z>deck[1]-4&&z<deck[3]+4?
  (px,pz)=>{
   const base=terrain(px,pz);
   for(const [a,b,w,d] of surfaces.paving)if(px>=a&&px<=a+w&&pz>=b&&pz<=b+d)return Math.max(base,.12-RIDE);
   return base;
  }:terrain;
 const pts=predictionWheelPoints(c,h),mass=h.mass;
 let pitch=c.pitch||0,roll=c.roll||0;
 if(!c.bodyPhysics){
  const hh=heights(wheelGround,p[0],p[2],startYaw,pts),wb=Math.max(.6,(pts[2][1]+pts[3][1]-pts[0][1]-pts[1][1])/2),track=Math.max(.6,(pts[1][0]+pts[3][0]-pts[0][0])/2);
  pitch=clamp(Math.atan((hh[0]+hh[1]-hh[2]-hh[3])/(2*wb)),-.88,.88);roll=clamp(Math.atan((hh[1]+hh[3]-hh[0]-hh[2])/(2*track)),-.88,.88);
 }
 let vy=c.verticalSpeed||0,pr=c.pitchRate||0,rr=c.rollRate||0,y=p[1],land=0;
 const oldGround=heights(wheelGround,p[0],p[2],startYaw,pts,pitch,roll),ground=heights(wheelGround,x,z,yaw,pts,pitch,roll),center=terrain(x,z),oldCenter=terrain(p[0],p[2]);
 const compression=h.compression,droop=h.droop,omega=2*Math.PI*h.frequency,weights=[h.frontWeight/2,h.frontWeight/2,(1-h.frontWeight)/2,(1-h.frontWeight)/2];
 const zcom=pts.reduce((s,q,i)=>s+weights[i]*q[1],0),xcom=pts.reduce((s,q,i)=>s+weights[i]*q[0],0),[w,bodyH,l]=dimensions(c),ix=mass*(l*l+bodyH*bodyH)/12,iz=mass*(w*w+bodyH*bodyH)/12;
 const count=Math.max(1,Math.ceil(dt/.0125)),step=dt/count,travel=[0,0,0,0],contacts=[false,false,false,false];
 for(let i=0;i<count;i++){
  const t=(i+1)/count;
  let groundNow=oldGround.map((a,j)=>a+(ground[j]-a)*t);
  if(Math.abs(pitch)+Math.abs(roll)>.12)groundNow=heights(wheelGround,p[0]+(x-p[0])*t,p[2]+(z-p[2])*t,startYaw+angle(yaw-startYaw)*t,pts,pitch,roll);
  let fy=-mass*G,tx=0,tz=0,support=0;
  const sp=Math.sin(pitch),cp=Math.cos(pitch),sr=Math.sin(roll),up=Math.max(.35,cp*Math.cos(roll));
  for(let j=0;j<4;j++){
   const [wx,wz]=pts[j],weight=weights[j],ry=cp*sr*wx-sp*wz,delta=RIDE+(groundNow[j]-y-ry)/up;
   travel[j]=clamp(delta,-droop,compression);let contact=delta>=-droop;
   if(contact){
    const k=mass*weight*omega*omega,damper=2*mass*weight*omega*h.damping,speed=vy-pr*(wz-zcom)+rr*(wx-xcom);
    const force=clamp(mass*weight*G+k*delta-damper*speed,0,mass*weight*G*5);contact=force>1e-5;
    if(contact){support+=force;fy+=force;tx-=force*(wz-zcom);tz+=force*(wx-xcom);}
   }
   contacts[j]=contact;
  }
  const load=clamp(support/(mass*G),0,1);
  tx+=mass*h.comHeight*clamp(longAcc,-12,12)*load;tz+=mass*h.comHeight*clamp(latAcc,-10,10)*load;
  pr=clamp((pr+tx/ix*step)*Math.exp(-step*(load>.01?.55:.18)),-2.4,2.4);rr=clamp((rr+tz/iz*step)*Math.exp(-step*(load>.01?.65:.18)),-2.4,2.4);
  vy=clamp(vy+fy/mass*step,-22,12);const previousY=y;y+=vy*step;
  pitch=clamp(pitch+pr*step,-.88,.88);roll=clamp(roll+rr*step,-.88,.88);
  if(Math.abs(pitch)>=.88&&pitch*pr>0)pr=0;if(Math.abs(roll)>=.88&&roll*rr>0)rr=0;
  if(Math.abs(pitch)+Math.abs(roll)>.12)groundNow=heights(wheelGround,p[0]+(x-p[0])*t,p[2]+(z-p[2])*t,startYaw+angle(yaw-startYaw)*t,pts,pitch,roll);
  const up2=Math.max(.35,Math.cos(pitch)*Math.cos(roll));
  let floor=Math.max(...pts.map(([wx,wz],j)=>groundNow[j]+(RIDE-compression)*up2-(Math.cos(pitch)*Math.sin(roll)*wx-Math.sin(pitch)*wz)-.035));
  floor=Math.max(floor,oldCenter*(1-t)+center*t+RIDE-.12);
  if(y<floor){
   land=Math.max(land,Math.max(0,-vy));y=floor;
   const cap=surfaces?.craters?.(x,z)>.01?1.15:5.5;
   vy=Math.max(0,vy,clamp((floor-previousY)/Math.max(step,1e-6),0,cap));
  }
 }
 const finalGround=heights(wheelGround,x,z,yaw,pts,pitch,roll),up=Math.max(.35,Math.cos(pitch)*Math.cos(roll));
 for(let j=0;j<4;j++){
  const [wx,wz]=pts[j],delta=RIDE+(finalGround[j]-y-(Math.cos(pitch)*Math.sin(roll)*wx-Math.sin(pitch)*wz))/up;
  travel[j]=clamp(delta,-droop,compression);contacts[j]=delta>=-droop&&(contacts[j]||delta>=0);
 }
 const driven=h.drive==='front'?[0,1]:h.drive==='rear'?[2,3]:[0,1,2,3];
 return [[x,y,z],{bodyPhysics:true,verticalSpeed:vy,pitchRate:pr,rollRate:rr,pitch,roll,wheelTravel:travel,wheelContact:contacts,airborne:!contacts.some(Boolean),traction:driven.filter(i=>contacts[i]).length/driven.length,landSpeed:land}];
}
// Atlas matches TireSurface.wheels: authored roads/paving plus terrain water.
// Bucket the static map once; each wheel probes only the surrounding 8m cell.
export class PredictionSurfaces{
 constructor(doc,rects=[],parking=null){
  if(doc?.blastVertices?.length){
   const field={half:doc.half,step:doc.step,heights:new Uint8Array(doc.heights.length)};
   for(const [i,base,height] of doc.blastVertices)field.heights[i]=base-height;
   this.craters=(x,z)=>terrainHeight(field,x,z);
  }
  this.bins=new Map();const segment=(a,b,r,s,p)=>{const dx=b[0]-a[0],dz=b[1]-a[1],ll=dx*dx+dz*dz;if(ll<=1e-8)return;this.add([Math.min(a[0],b[0])-r,Math.min(a[1],b[1])-r,Math.max(a[0],b[0])+r,Math.max(a[1],b[1])+r],{p,s,line:[...a,dx,dz,ll,r*r]});};
  for(const road of doc?.roads||[]){const width=(road.width||6)/2;for(let i=1;i<road.points.length;i++){segment(road.points[i-1],road.points[i],width+.65,'gravel',1);segment(road.points[i-1],road.points[i],width,'asphalt',6);}}
  for(const path of doc?.paths||[])for(let i=1;i<path.length;i++)segment(path[i-1],path[i],.85,'dirt',2);
  for(const r of rects){
   // New residential spurs sit on the higher country asphalt grade.
   const s=r.town?'asphalt':{street:'street',crosswalk:'street',walk:'paving',path:'path',parking:'parking'}[r.kind];
   if(s)this.rect([r.x-r.w/2,r.z-r.d/2,r.w,r.d],s,s==='parking'?8:s==='paving'?7:HARD.has(s)?5:2);
  }
  for(const site of [doc?.frontier?.sites?.base,doc?.frontier?.sites?.power]){
   if(!site)continue;
   const [[x,,z],[w,,d]]=site.bounds;
   this.rect([x,z,w,d],'yard',5);
  }
  this.paving=doc?.drivePaving||[];
  if(this.paving.length){
   this.pavingBounds=[Infinity,Infinity,-Infinity,-Infinity];
   for(const rect of this.paving){
    this.rect(rect,'yard');
    for(let i=0;i<2;i++){
     this.pavingBounds[i]=Math.min(this.pavingBounds[i],rect[i]);
     this.pavingBounds[i+2]=Math.max(this.pavingBounds[i+2],rect[i]+rect[i+2]);
    }
   }
  }
  // The station uses a low, flush forecourt. Match server tyre grip
  // without applying the raised hospital deck's suspension offset.
  for(const apron of [doc?.policeStation?.apron,doc?.fireStation?.apron]){
   if(!apron)continue;
   const [[x,,z],[w,,d]]=apron;
   this.rect([x,z,w,d],'yard');
  }
  if(parking?.bounds){const [p,s]=parking.bounds;this.rect([p[0],p[2],s[0],s[2]],'parking',8);}
 }
 add(bounds,row){for(let x=Math.floor(bounds[0]/8);x<=Math.floor(bounds[2]/8);x++)for(let z=Math.floor(bounds[1]/8);z<=Math.floor(bounds[3]/8);z++){const key=x+':'+z,items=this.bins.get(key)||[];items.push(row);this.bins.set(key,items);}}
 rect([x,z,w,d],s='yard',p=7){const bounds=[x,z,x+w,z+d];this.add(bounds,{p,s,rect:bounds});}
 at(x,z){let result='grass',best=0;for(const row of this.bins.get(Math.floor(x/8)+':'+Math.floor(z/8))||[]){if(row.p<=best)continue;let hit=false;if(row.rect){const [a,b,c,d]=row.rect;hit=a<=x&&x<=c&&b<=z&&z<=d;}else{const [a,b,dx,dz,ll,r2]=row.line,t=clamp(((x-a)*dx+(z-b)*dz)/ll,0,1);hit=(x-a-t*dx)**2+(z-b-t*dz)**2<=r2;}if(hit){best=row.p;result=row.s;}}return result;}
 wheels(c,h,terrain,water){const yaw=c.yaw,p=c.position,a=Math.cos(yaw),b=Math.sin(yaw),pitch=c.bodyPhysics?c.pitch||0:0,roll=c.bodyPhysics?c.roll||0:0,cp=Math.cos(pitch),sp=Math.sin(pitch),cr=Math.cos(roll),sr=Math.sin(roll);return predictionWheelPoints(c,h).map(([u,v])=>{const x=p[0]+a*cr*u+b*(sp*sr*u+cp*v),z=p[2]-b*cr*u+a*(sp*sr*u+cp*v),wet=water(x,z);return wet>0&&wet>terrain(x,z)+.025?'water':this.at(x,z);});}
}
export class LocalVehiclePrediction{
 constructor(){this.clear();}
 clear(){this.packet=null;this.state=null;this.render=null;this.input=null;this.inputHistory=[];this.correction=[0,0,0];this.angleCorrection=0;this.correctionAt=0;this.predictedMs=0;this.lastFrame=null;this.blocked=false;this.replaySteps=0;this.contactReuses=0;this.invalidateReplay();}
 invalidateReplay(){this.replay=null;this.lastSafe=null;this.contactUntil=0;this.contactPose=null;}
 setInput(id,payload,now){
  if(!id){this.input=null;this.inputHistory=[];this.invalidateReplay();return;}
  const drive=payload?.drive;if(!Array.isArray(drive)||drive.length!==2||!drive.every(Number.isFinite))return;
  const item={id,drive:drive.map(v=>clamp(v,-1,1)),handbrake:!!payload.handbrake,at:now,seq:Number.isSafeInteger(payload.driveSeq)?payload.driveSeq:null};
  const last=this.input;
  if(!last||last.id!==id||last.drive.some((v,i)=>v!==item.drive[i])||last.handbrake!==item.handbrake){this.invalidateReplay();this.inputHistory.push(item);this.inputHistory=this.inputHistory.filter(p=>p.id===id&&now-p.at<500).slice(-32);}
  else if(item.seq!==null){last.seq=item.seq;const recorded=this.inputHistory.at(-1);if(recorded?.id===id)recorded.seq=item.seq;}
  // Several local previews may be coalesced into one wire command. Its ACK
  // supersedes all of those previews, including intermediate unsent turns.
  if(item.seq!==null)for(const p of this.inputHistory)if(p.id===id&&p.seq===null&&p.at<=now)p.seq=item.seq;
  this.input={...item,seq:item.seq??(last?.id===id?last.seq:null)};
 }
 push(packet,received){
  if(!packet||packet.version!==1||!packet.state?.position?.every(Number.isFinite)||!Number.isFinite(packet.time)||!Number.isFinite(received)||packet.profile?.length!==6||!packet.handling){this.clear();return;}
  if(this.packet&&packet.vehicleId===this.packet.vehicleId&&packet.time<this.packet.time)return;
  if(this.packet&&packet.vehicleId===this.packet.vehicleId&&packet.time===this.packet.time&&packet.ack<this.packet.ack)return;
  if(this.packet&&packet.vehicleId===this.packet.vehicleId&&packet.time===this.packet.time&&JSON.stringify(packet.state)===JSON.stringify(this.packet.state)){
   // An action can acknowledge controls between two simulation ticks. It
   // must not restart the prediction horizon on an unchanged physical seed.
   // Weather can change adhesion between two samples of the same pose.
   const profileChanged=packet.profile.some((v,i)=>v!==this.packet.profile[i]);
   if(profileChanged||this.packet.ack!==packet.ack||this.packet.handbrake!==packet.handbrake||this.packet.input.some((v,i)=>v!==packet.input[i]))this.invalidateReplay();
   if(profileChanged)this.packet.profile=packet.profile.slice();
   this.inputHistory=this.inputHistory.filter(p=>p.seq===null||p.seq>packet.ack);
   this.packet.ack=packet.ack;this.packet.input=packet.input.slice();this.packet.handbrake=packet.handbrake;return;
  }
  const old=this.packet,discontinuity=!old||old.vehicleId!==packet.vehicleId||old.state.spawnSeq!==packet.state.spawnSeq||old.state.impactSeq!==packet.state.impactSeq||packet.time-old.time>.5||Math.hypot(...packet.state.position.map((v,i)=>v-old.state.position[i]))>12;
  const previous=this.blocked?null:this.render;
  this.packet=clone(packet);this.received=received;this.state=clone(packet.state);this.integrated=0;this.blocked=false;this.invalidateReplay();
  if(old?.vehicleId===packet.vehicleId&&old.state.spawnSeq!==packet.state.spawnSeq){this.input=null;this.inputHistory=[];}
  this.inputHistory=this.inputHistory.filter(p=>p.id===packet.vehicleId&&received-p.at<500&&(p.seq===null||p.seq>packet.ack));
  this.correction=[0,0,0];this.angleCorrection=0;
  if(discontinuity||!previous){this.render=null;this.lastFrame=null;}
  else if(received-this.lastFrame<=90){
   // Compare at the same instant. Subtracting the previous frame from a
   // fresh seed cancels a whole frame of travel at every server tick.
   // Only the visual offset advances, within the original replay horizon.
   const dt=clamp(received-this.lastFrame,0,Math.max(0,200-this.predictedMs))/1000;
   const turn=(previous.yawRate||0)*dt,mid=previous.yaw+turn*.5;
   const forward=previous.speed*dt,side=(previous.sideSpeed||0)*dt;
   const delta=previous.position.map((v,i)=>v-packet.state.position[i]);
   delta[0]+=Math.cos(mid)*side-Math.sin(mid)*forward;
   delta[1]+=(previous.verticalSpeed||0)*dt;
   delta[2]-=Math.cos(mid)*forward+Math.sin(mid)*side;
   const yaw=angle(previous.yaw+turn-packet.state.yaw);
   if(Math.hypot(...delta)<1.2&&Math.abs(yaw)<.35){
    this.correction=delta;this.angleCorrection=yaw;this.correctionAt=received;
   }
  }
 }
 frame(now,{terrain,water=()=>0,surfaces=null,blocked=()=>false}={}){
  const packet=this.packet;if(!packet||!terrain)return null;
  // After a confirmed local obstacle contact, the *server* decides the
  // next car pose. Replaying the same expensive 200ms/0.2m SAT search at
  // every rAF callback cannot move the client through the obstacle and can
  // stall the browser exactly while approaching an NPC/building.
  // Refresh within 100ms, or immediately after new input, server pose or
  // changed scenery (each invalidates this contact cache).
  if(this.contactPose&&now<this.contactUntil){
   this.blocked=true;this.replaySteps=0;this.contactReuses++;
   return this.contactPose;
  }
  const elapsed=Math.max(0,now-this.received),target=Math.min(.2,elapsed/1000);
  // Reuse completed 50ms steps from the latest authoritative state. Split a
  // step exactly at input edges: a new brake/turn must not rewrite movement
  // already presented before that key was pressed. Fractional frames remain
  // disposable, so render FPS cannot change the fixed simulation state.
  const cached=this.replay&&this.replay.at<=target+1e-8?this.replay:null;
  const c=clone(cached?.state||packet.state),h=packet.handling;
  let at=cached?.at||0,hit=false,stopPose=null;this.replaySteps=0;
  while(at<target-1e-8){
   this.replaySteps++;
   const when=this.received+at*1000;
   const pending=p=>p.id===packet.vehicleId&&(p.seq===null||p.seq>packet.ack);
   const recent=this.inputHistory.filter(p=>pending(p)&&p.at<=when+1e-6).at(-1);
   const local=recent||(this.input&&pending(this.input)&&this.input.at<=when+1e-6?this.input:null);
   const next=this.inputHistory.find(p=>pending(p)&&p.at>when+1e-6);
   const boundary=(Math.floor((at+1e-8)/.05)+1)*.05;
   const end=Math.min(target,boundary,next?(next.at-this.received)/1000:Infinity);
   // Equivalent fixed boundaries must choose the same suspension substeps;
   // binary subtraction can otherwise turn 50ms into 50.00000000000002ms.
   const dt=Math.round((end-at)*1e12)/1e12;
   const input=local?.drive||packet.input||[0,0],handbrake=local?.handbrake??packet.handbrake;
   const [w,,l]=dimensions(c),a=w*.82/1.95,b=Math.min(2.4,l*1.8/4.8),co=Math.cos(c.yaw),si=Math.sin(c.yaw);
   const height=(x,z)=>terrain(c.position[0]+co*x+si*z,c.position[2]-si*x+co*z);
   const grade=(height(-a,-b)+height(a,-b)-height(-a,b)-height(a,b))/(4*b),old=c.speed,oldSide=c.sideSpeed||0,p=c.position.slice(),yaw=c.yaw;
   const surfaceRows=surfaces?surfaces.wheels(c,h,terrain,water):c.wheelSurface;
   const crater=surfaces?.craters?craterResistance(c,h,surfaces.craters):0;
   const [speed,angleNext,dx,dz,brake]=predictionDriveStep(c,input[0],input[1],handbrake,dt,packet.profile,h,{grade,surfaces:surfaceRows,crater});
   const long=(speed-old)/dt,lat=-speed*(c.yawRate||0)+((c.sideSpeed||0)-oldSide)/dt;
   const count=Math.max(1,Math.ceil((Math.hypot(dx,dz)+Math.abs(angle(angleNext-yaw))*Math.hypot(w,l)/2+Math.abs(c.verticalSpeed||0)*dt)/.2));
   let q=p,actual=yaw;
   for(let i=1;i<=count;i++){
    const fraction=i/count,nextYaw=angle(yaw+angle(angleNext-yaw)*fraction);
    const [probe,body]=predictionSuspensionStep(c,terrain,q,p[0]+dx*fraction,p[2]+dz*fraction,nextYaw,dt/count,long,lat,actual,h,surfaces);
    const trial={...c,...body,position:probe,yaw:nextYaw};
    const ca=Math.cos(nextYaw),sa=Math.sin(nextYaw),hh=(x,z)=>terrain(probe[0]+ca*x+sa*z,probe[2]-sa*x+ca*z);
    const fl=hh(-a,-b),fr=hh(a,-b),rl=hh(-a,b),rr=hh(a,b),center=terrain(probe[0],probe[2]);
    const steep=Math.abs((fl+fr-rl-rr)/(4*b))>1.15||Math.abs((fr+rr-fl-rl)/(4*a))>.85||Math.max(Math.abs(fl-fr-rl+rr)/4,Math.abs(center-(fl+fr+rl+rr)/4))>.72;
    const above=body.airborne&&probe[1]>=Math.max(fl,fr,rl,rr,center)+RIDE-.01;
    if(blocked(trial)||steep&&!above||water(probe[0],probe[2])>Math.max(0,center+.30)){
     // Fractional frames subdivide the last 50 ms differently. The prior
     // checked pose can lie farther along this same final sweep than q.
     // Keep it only for display and only within this seed and scene.
     const safe=this.lastSafe;
     if(safe){
      const x=probe[0]-q[0],z=probe[2]-q[2],sx=safe.position[0]-q[0],sz=safe.position[2]-q[2];
      const along=sx*x+sz*z;
      if(along>0&&along<=x*x+z*z&&sx*sx+sz*sz<=.2*.2&&!blocked(safe))stopPose=safe;
     }
     hit=true;break;
    }
    Object.assign(c,body);q=probe;actual=nextYaw;
   }
   Object.assign(c,{position:q,yaw:actual,speed:hit?0:speed,brake:hit||brake});if(hit){this.invalidateReplay();break;}at=end;
   if(Math.abs(at/.05-Math.round(at/.05))<1e-7)this.replay={at,state:clone(c)};
  }
  this.state=c;this.blocked=hit;this.predictedMs=target*1000;
  const rendered=stopPose?{...stopPose,speed:0,brake:true}:{...c,position:c.position.slice()};
  const decay=Math.exp(-Math.max(0,now-this.correctionAt)/70);
  if(!hit&&elapsed<300&&(this.angleCorrection||this.correction.some(Boolean))){
   const pos=rendered.position.map((v,i)=>v+this.correction[i]*decay),yaw=rendered.yaw+this.angleCorrection*decay;
   if(!blocked({...rendered,position:pos,yaw})){rendered.position=pos;rendered.yaw=yaw;}
  }
  this.render=rendered;this.lastFrame=now;this.lastSafe=target>0?rendered:null;
  if(hit){this.contactPose=rendered;this.contactUntil=now+100;}
  else{this.contactPose=null;this.contactUntil=0;}
  return rendered;
 }
}
