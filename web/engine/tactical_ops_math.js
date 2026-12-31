// Original Second Live office arena. No external level or game assets.
// Every collision, visibility and navigation query uses the same authored boxes.
export const WIDTH=30, DEPTH=24, ROUND_SECONDS=100, WIN_ROUNDS=5;
export const TEAMS=['red','blue'];
export const WEAPONS={pistol:{clip:12,damage:26,interval:.29,reload:1.35},m16:{clip:30,damage:19,interval:.12,reload:1.9}};
const f=(x,z,w,d,h=3.25,y=h/2,kind='wall')=>({x,z,w,d,h,y,kind});
export const WALLS=[
 f(-15,0,.24,24.24),f(15,0,.24,24.24),f(0,-12,30,.24),f(0,12,30,.24),
 // Two staggered office wings, a cross-corridor and a central records hub.
 f(-10,-5.5,10,.23),f(-7,5.5,16,.23),f(8,-5.5,14,.23),f(11,5.5,8,.23),
 f(-5,-9.6,.23,4.7),f(1,-8.3,.23,6.6),f(5,9.3,.23,5.4),f(-5,9.5,.23,5),
 f(-3,-.4,.23,4.5),f(3,.4,.23,4.5),
];
export const FURNITURE=[
 // Desks, low storage, reception desks and meeting tables; cover collides.
 f(-11,-9,4,1.5,.82,.41,'desk'),f(-8.2,-7,1.1,.65,1.25,.625,'cabinet'),
 f(-11,9,3.3,1.3,.78,.39,'desk'),f(-13,6.8,.65,2.1,1.45,.725,'cabinet'),
 f(9,-9,4.2,1.35,.8,.4,'desk'),f(13,-7.2,.65,2.1,1.45,.725,'cabinet'),
 f(10,9,4.1,1.45,.8,.4,'desk'),f(7,7,.8,2,1.45,.725,'cabinet'),
 f(-9,0,2.4,.85,1.15,.575,'counter'),f(9,0,2.4,.85,1.15,.575,'counter'),
 f(0,0,1.8,.8,1.05,.525,'server'),f(-13.1,-2.5,.65,1.7,1.45,.725,'cabinet'),
 f(13.1,2.5,.65,1.7,1.45,.725,'cabinet')
];
export const SOLIDS=[...WALLS,...FURNITURE];
const SHOT_SOLIDS=[...SOLIDS,f(0,0,30,24,.14,-.07),f(0,0,30,24,.1,3.30)];
export const SPAWNS={red:[[-12,-3],[-13,-.7],[-12,2],[-10,3.8],[-13,4.1]],blue:[[12,3],[13,.7],[12,-2],[10,-3.8],[13,-4.1]]};
export const ZONE={x:0,z:0,r:2.5};
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
export const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
export function blocked(x,z,r=.32,y=0,height=1.65){
 if(Math.abs(x)>15-r||Math.abs(z)>12-r)return true;
 return SOLIDS.some(b=>y<b.y+b.h/2-.015&&y+height>b.y-b.h/2&&Math.abs(x-b.x)<b.w/2+r&&Math.abs(z-b.z)<b.d/2+r);
}
export function rayBox(origin,d,b,max=Infinity){
 let lo=0,hi=max;
 for(let i=0;i<3;i++){const c=i===0?b.x:i===1?b.y:b.z,s=(i===0?b.w:i===1?b.h:b.d)/2;
  if(Math.abs(d[i])<1e-8){if(origin[i]<c-s||origin[i]>c+s)return Infinity;continue;}
  let a=(c-s-origin[i])/d[i],z=(c+s-origin[i])/d[i];if(a>z)[a,z]=[z,a];lo=Math.max(lo,a);hi=Math.min(hi,z);if(lo>hi)return Infinity;
 }return lo;
}
export function solidDistance(origin,d,max=60){let best=max;for(const b of SHOT_SOLIDS)best=Math.min(best,rayBox(origin,d,b,best));return best;}
export function clearLine(a,b){const o=[a.x,a.y??1.48,a.z],v=[b.x-a.x,(b.y??1.48)-o[1],b.z-a.z],len=Math.hypot(...v);return len<.01||solidDistance(o,v.map(x=>x/len),len)>=len-.015;}
export function shotHit(actors,shooter,origin,d,max=60){
 let best=solidDistance(origin,d,max),actor=null;
 for(const a of actors){if(a===shooter||a.hp<=0)continue;const h=a.crouch?1.12:1.75,box={x:a.x,y:(a.y||0)+h/2,z:a.z,w:.54,h,d:.54};const dist=rayBox(origin,d,box,best);if(dist<best){best=dist;actor=a;}}
 return {actor,distance:best};
}
export function moveActor(a,dx,dz,actors=[]){
 const can=(x,z)=>!blocked(x,z,.29,a.y||0,a.crouch?1.12:1.65)&&!actors.some(b=>b!==a&&b.hp>0&&Math.hypot(x-b.x,z-b.z)<.55&&Math.hypot(x-b.x,z-b.z)<distance(a,b));
 if(can(a.x+dx,a.z))a.x+=dx;if(can(a.x,a.z+dz))a.z+=dz;
}
export class Navigator{
 constructor(){this.nodes=[];this.byKey=new Map();
  for(let z=-11.4;z<=11.41;z+=.75)for(let x=-14.4;x<=14.41;x+=.75){if(blocked(x,z,.38))continue;const n={x,z,id:this.nodes.length,edges:[]};this.nodes.push(n);this.byKey.set(this.key(x,z),n);}
  for(const n of this.nodes)for(const [dx,dz] of [[.75,0],[-.75,0],[0,.75],[0,-.75],[.75,.75],[-.75,.75],[.75,-.75],[-.75,-.75]]){const m=this.byKey.get(this.key(n.x+dx,n.z+dz));if(m&&!blocked(n.x+dx/2,n.z+dz/2,.38)&&(!dx||!dz||(!blocked(n.x+dx,n.z,.38)&&!blocked(n.x,n.z+dz,.38))))n.edges.push(m);}
 }
 key(x,z){return Math.round(x*100)+','+Math.round(z*100);}
 nearest(p){let best=null,d=Infinity;for(const n of this.nodes){const v=(p.x-n.x)**2+(p.z-n.z)**2;if(v<d){best=n;d=v;}}return best;}
 // Reusable destination field: at most one graph traversal per goal, not per bot.
 field(p){const goal=this.nearest(p),next=new Int32Array(this.nodes.length).fill(-1),q=[goal];next[goal.id]=goal.id;for(let i=0;i<q.length;i++)for(const n of q[i].edges)if(next[n.id]===-1){next[n.id]=q[i].id;q.push(n);}return next;}
 step(p,field){const n=this.nearest(p),next=field[n.id];return next<0?null:this.nodes[next];}
}
export class TacticalMatch{
 constructor(team,{random=Math.random}={}){if(!TEAMS.includes(team))throw Error('Ungültiges Team');this.team=team;this.random=random;this.nav=new Navigator();this.field=this.nav.field(ZONE);this.approaches={red:[this.nav.field({x:-1.55,z:1.55}),this.nav.field({x:-1.55,z:-1.55})],blue:[this.nav.field({x:1.55,z:-1.55}),this.nav.field({x:1.55,z:1.55})]};this.score={red:0,blue:0};this.round=0;this.events=[];this.startRound();}
 startRound(){this.round++;this.phase='live';this.remaining=ROUND_SECONDS;this.phaseTime=0;this.control={red:0,blue:0};this.events.length=0;this.time=0;this.actors=[];
  for(const team of TEAMS)for(let i=0;i<5;i++){const [x,z]=SPAWNS[team][i];this.actors.push({id:team+i,team,x,z,y:0,yaw:team==='red'?-Math.PI/2:Math.PI/2,hp:100,player:team===this.team&&i===0,crouch:false,weapon:i===0?'m16':'pistol',ammo:i===0?30:12,cooldown:0,reload:0,decision:i*.09+(team==='blue'?.045:0),moving:false,vy:0});}
  this.player=this.actors.find(a=>a.player);
 }
 select(id){const p=this.player;if(p.hp<=0||!WEAPONS[id]||p.weapon===id)return; p.savedAmmo??={};p.savedAmmo[p.weapon]=p.ammo;p.weapon=id;p.ammo=p.savedAmmo[id]??WEAPONS[id].clip;p.reload=0;p.cooldown=.18;}
 reload(a=this.player){if(this.phase==='live'&&a.hp>0&&!a.reload&&a.ammo<WEAPONS[a.weapon].clip)a.reload=WEAPONS[a.weapon].reload;}
 shoot(a,origin,d){if(this.phase!=='live'||a.hp<=0||a.cooldown>0||a.reload>0)return false;const w=WEAPONS[a.weapon];if(!a.ammo){this.reload(a);return false;}a.ammo--;a.cooldown=w.interval;
  const hit=shotHit(this.actors,a,origin,d);if(hit.actor&&hit.actor.team!==a.team){hit.actor.hp=Math.max(0,hit.actor.hp-w.damage);hit.actor.hitTime=this.time;if(!hit.actor.hp)hit.actor.moving=false;}
  if(this.events.length>=40)this.events.shift();this.events.push({kind:'shot',actor:a,origin,direction:d,distance:hit.distance,hit:hit.actor?.id||null});return true;
 }
 finish(team){if(this.phase!=='live')return;if(team)this.score[team]++;this.winner=team;this.phase=this.score.red>=WIN_ROUNDS||this.score.blue>=WIN_ROUNDS?'finished':'between';this.phaseTime=4;}
 update(dt,input={}){dt=clamp(dt,0,.05);
  if(this.phase!=='live'){this.time+=dt;if(this.phase==='between'&&(this.phaseTime-=dt)<=0)this.startRound();return;}
  this.time+=dt;this.remaining=Math.max(0,this.remaining-dt);
  const p=this.player;for(const a of this.actors){a.cooldown=Math.max(0,a.cooldown-dt);if(a.reload>0&&(a.reload=Math.max(0,a.reload-dt))===0)a.ammo=WEAPONS[a.weapon].clip;}
  if(p.hp>0){p.yaw=input.yaw??p.yaw;p.crouch=(!!input.crouch||p.crouch&&blocked(p.x,p.z,.29,p.y,1.65))&&p.y<.01;p.moving=false;const f=input.forward||0,s=input.side||0,m=(p.crouch?1.65:input.sprint?4.7:3.1)*dt/Math.max(1,Math.hypot(f,s));let x=p.x,z=p.z;moveActor(p,(-Math.sin(p.yaw)*f+Math.cos(p.yaw)*s)*m,(-Math.cos(p.yaw)*f-Math.sin(p.yaw)*s)*m,this.actors);p.moving=distance(p,{x,z})>.001;
   if(input.jump&&!p.crouch&&p.y===0)p.vy=3.5;p.vy-=9.81*dt;const nextY=Math.max(0,p.y+p.vy*dt);if(!blocked(p.x,p.z,.29,nextY,p.crouch?1.12:1.65)){p.y=nextY;}else{p.vy=0;}if(!p.y)p.vy=0;
   if(input.fire){const pitch=input.pitch||0;this.shoot(p,[p.x,p.y+(p.crouch?1.05:1.6),p.z],[-Math.sin(p.yaw)*Math.cos(pitch),-Math.sin(pitch),-Math.cos(p.yaw)*Math.cos(pitch)]);}
  }
  for(const a of this.actors){if(a.player||a.hp<=0)continue;let x=a.x,z=a.z;a.decision-=dt;
   if(a.decision<=0){a.decision=.24+this.random()*.12;const enemies=this.actors.filter(b=>b.hp>0&&b.team!==a.team&&distance(a,b)<22&&clearLine({x:a.x,z:a.z,y:1.52},{x:b.x,z:b.z,y:(b.y||0)+(b.crouch?.85:1.3)})).sort((b,c)=>distance(a,b)-distance(a,c));a.target=enemies[0]||null;a.next=this.nav.step(a,this.approaches[a.team][Number(a.id.slice(-1))%2]);
    // Find a nearby screened navigation cell when wounded or reloading.
    a.cover=null;if(a.target&&(a.reload||a.hp<45)){let best=Infinity;
     for(const n of this.nav.nearest(a).edges){const d=distance(a,n);if(d<best&&!clearLine({x:n.x,z:n.z,y:1.52},{x:a.target.x,z:a.target.z,y:1.3})){best=d;a.cover=n;}}
    }
   }
   const t=a.target&&a.target.hp>0?a.target:null;
   if(t&&clearLine({x:a.x,z:a.z,y:1.52},{x:t.x,z:t.z,y:(t.y||0)+(t.crouch?.85:1.3)})){
    a.yaw=Math.atan2(a.x-t.x,a.z-t.z);const len=distance(a,t);
    if(a.ammo===0)this.reload(a);
    if(!a.reload&&a.cooldown===0){const spread=.10+len*.006;const v=[t.x-a.x+(this.random()-.5)*spread*len,(t.y||0)+(t.crouch?.8:1.28)-1.52+(this.random()-.5)*spread*len,t.z-a.z+(this.random()-.5)*spread*len],l=Math.hypot(...v);this.shoot(a,[a.x,1.52,a.z],v.map(n=>n/l));a.cooldown+=.25+this.random()*.32;}
    // Reposition while reloading or wounded instead of remaining stationary.
    if(a.cover){const d=distance(a,a.cover);if(d>.05)moveActor(a,(a.cover.x-a.x)/d*Math.min(d,dt*1.8),(a.cover.z-a.z)/d*Math.min(d,dt*1.8),this.actors);}else if(a.reload||a.hp<45){const side=a.id.charCodeAt(a.id.length-1)%2?1:-1;moveActor(a,Math.cos(a.yaw)*side*dt*1.5,-Math.sin(a.yaw)*side*dt*1.5,this.actors);}
   }else if(a.next){if(distance(a,a.next)<.24)a.next=this.nav.step(a,this.approaches[a.team][Number(a.id.slice(-1))%2]);const n=a.next,l=n&&distance(a,n);if(l>.04){a.yaw=Math.atan2(a.x-n.x,a.z-n.z);moveActor(a,(n.x-a.x)/l*Math.min(l,dt*2.35),(n.z-a.z)/l*Math.min(l,dt*2.35),this.actors);}}
   a.moving=Math.hypot(a.x-x,a.z-z)>.002;
  }
  const counts={red:0,blue:0},inside={red:0,blue:0};for(const a of this.actors){if(!a.hp)continue;counts[a.team]++;if(distance(a,ZONE)<ZONE.r)inside[a.team]++;}
  for(const team of TEAMS)if(inside[team]&&!inside[TEAMS.find(t=>t!==team)])this.control[team]+=dt;
  if(!counts.red&&!counts.blue)this.finish(null);else if(!counts.red||this.control.blue>=14)this.finish('blue');else if(!counts.blue||this.control.red>=14)this.finish('red');else if(!this.remaining){const r=this.control.red,b=this.control.blue;this.finish(r>b+.01?'red':b>r+.01?'blue':counts.red>counts.blue?'red':counts.blue>counts.red?'blue':null);}
 }
}
