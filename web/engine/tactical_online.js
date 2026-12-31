// Server snapshots are the only source of damage, ammunition, outcomes and
// membership. Client motion prediction hides round-trip latency without
// granting authority over position or hit results.
import {movePlayer,blocked} from './tactical_ops_math.js';
const INTERVAL=67;
const angle=(a,b)=>Math.atan2(Math.sin(b-a),Math.cos(b-a));
const wrap=x=>Math.atan2(Math.sin(x),Math.cos(x));
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const pose=a=>({x:a.x,y:a.y,z:a.z,yaw:a.yaw});
export class TacticalOnline{
 constructor(arena,initial,request){
  this.arena=arena;this.request=request;this.lease=initial.lease;this.id=initial.player;this.matchId=initial.match;
  this.seq=0;this.since=initial.eventSeq;this.targets=new Map();this.history=[];this.correction={x:0,y:0,z:0};
  this.current={};this.tap=false;this.reload=false;this.weapon=null;this.lastFrame=-Infinity;this.error=null;this.closed=false;
  this.accept(initial,true);
  this.timer=setInterval(()=>void this.poll(),INTERVAL);void this.poll();
 }
 get match(){return this.arena.match;}
 get player(){return this.match.player;}
 choose(id){if(id==='m16'||id==='pistol')this.weapon=id;}
 requestReload(){this.reload=true;}
 accept(s,initial=false,sentAt=performance.now()){
  if(this.closed||s.match!==this.matchId||s.player!==this.id||!Array.isArray(s.actors)||s.actors.length!==10)return;
  const m=this.match,reset=initial||m.round!==s.round;m.destroyed=new Set(s.destroyed||[]);
  const oldPlayer=m.player,oldActors=new Map(m.actors.map(x=>[x.id,x]));
  if(initial&&oldPlayer.id!==s.player){
   const root=this.arena.bots.get(s.player);
   if(root){this.arena.bots.delete(s.player);this.arena.bots.set(oldPlayer.id,root);}
  }
  if(reset){this.targets.clear();this.history=[];this.correction={x:0,y:0,z:0};this.tap=false;this.reload=false;this.weapon=null;}
  const receipt=performance.now(),sampleAt=sentAt-INTERVAL*.5;
  let sample=null;for(const h of this.history)if(!sample||Math.abs(h.at-sampleAt)<Math.abs(sample.at-sampleAt))sample=h;
  const actors=s.actors.map(raw=>{
   const a=oldActors.get(raw.id)||{},old=pose(a);
   const p={...raw};if(p.hitTime===null)delete p.hitTime;
   if(!reset&&raw.hp>0&&a.hp>0&&Number.isFinite(old.x)){
    if(raw.id===this.id){
     // Compare against a recent predicted position at the server's sampling
     // time; smooth only small corrections, hard-correct invalid positions.
     const base=sample||old,ex=raw.x-base.x,ey=raw.y-base.y,ez=raw.z-base.z;
     if(Math.hypot(ex,ey,ez)<1.25&&!blocked(old.x,old.z,.29,old.y,raw.crouch?1.12:1.65,m.destroyed)){
      Object.assign(p,old,{vy:a.vy});this.correction={x:ex,y:ey,z:ez};
     }else this.correction={x:0,y:0,z:0};
    }else{
     this.targets.set(raw.id,{from:old,to:pose(raw),at:receipt});
     Object.assign(p,old);
    }
   }else this.targets.delete(raw.id);
   return p;
  });
  Object.assign(m,{team:s.team,round:s.round,phase:s.phase,remaining:s.remaining,time:s.time,winner:s.winner,score:s.score,control:s.control,humans:s.humans,actors,player:actors.find(a=>a.id===this.id)});
  if(reset)m.events.length=0;
  for(const e of s.events||[]){const actor=actors.find(a=>a.id===e.actor);if(actor&&e.seq>this.since&&e.round===m.round)m.events.push({...e,actor:{...actor,weapon:e.weapon}});}
  this.since=Math.max(this.since,s.eventSeq);this.error=null;
 }
 async poll(){
  if(this.closed||this.inflight||this.expired)return;
  const now=performance.now(),active=now-this.lastFrame<250;
  const c=active?this.current:{yaw:this.player.yaw,pitch:0};
  const input={...c,yaw:wrap(c.yaw||0),tap:active&&this.tap,reload:active&&this.reload,weapon:active?this.weapon:null};
  this.tap=false;this.reload=false;this.weapon=null;
  const data={action:'update',lease:this.lease,seq:++this.seq,since:this.since,round:this.match.round,input};
  const controller=new AbortController();this.inflight=controller;
  const timeout=setTimeout(()=>controller.abort(),2500);
  try{const s=await this.request(data,controller.signal);this.accept(s,false,now);}
  catch(e){if(!this.closed){this.expired=[401,403,409].includes(e.status);this.error=this.expired?'Sitzung abgelaufen · zurück ins Hotel':'Verbindung wird wiederhergestellt …';}}
  finally{clearTimeout(timeout);if(this.inflight===controller)this.inflight=null;}
 }
 update(dt,input){
  const now=performance.now(),m=this.match,p=m.player;
  this.current={...input,fire:!!input.fire};this.lastFrame=now;this.tap||=!!input.tap;
  delete this.current.tap;
  if(m.phase==='live'&&!this.expired&&p.hp>0){
   movePlayer(p,Math.min(dt,.05),input,m.actors,m.destroyed);
   const c=this.correction,k=1-Math.exp(-dt*12);
   const x=p.x+c.x*k,y=Math.max(0,p.y+c.y*k),z=p.z+c.z*k;
   if(!blocked(x,z,.29,y,p.crouch?1.12:1.65,m.destroyed)){Object.assign(p,{x,y,z});}
   c.x*=1-k;c.y*=1-k;c.z*=1-k;
  }
  this.history.push({...pose(p),at:now});while(this.history.length>45||this.history[0].at<now-900)this.history.shift();
  for(const a of m.actors){
   if(a===p||!a.hp)continue;const t=this.targets.get(a.id);if(!t)continue;
   const k=clamp((now-t.at)/INTERVAL,0,1);
   a.x=t.from.x+(t.to.x-t.from.x)*k;a.y=t.from.y+(t.to.y-t.from.y)*k;a.z=t.from.z+(t.to.z-t.from.z)*k;
   a.yaw=t.from.yaw+angle(t.from.yaw,t.to.yaw)*k;
  }
  m.time+=Math.min(dt,.05);
 }
 dispose(){this.closed=true;clearInterval(this.timer);this.inflight?.abort();this.targets.clear();}
}
