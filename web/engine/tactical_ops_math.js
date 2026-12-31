// Shared original arena blueprint. Renderer and authoritative server use identical collision geometry.
import layout from './tactical_layout.json' with {type:'json'};
export const WIDTH=layout.width, DEPTH=layout.depth, ROUND_SECONDS=layout.roundSeconds, WIN_ROUNDS=layout.winRounds;
export const TEAMS=['red','blue'];
export const WEAPONS=layout.weapons,WALLS=layout.walls,FURNITURE=layout.furniture,SPAWNS=layout.spawns,ZONE=layout.zone;
export const SLABS=layout.slabs,UPPER=layout.upper,STAIRS=layout.stairs,OPENINGS=layout.openings,AREAS=layout.areas,LIGHTS=layout.lights;
export const SOLIDS=[...WALLS,...FURNITURE,...SLABS];
export const BREAKABLES=new Map(SOLIDS.filter(b=>b.id).map(b=>[b.id,b.hp]));
export const STAIR_SOLIDS=STAIRS.flatMap(s=>Array.from({length:s.steps},(_,i)=>{const a=s.z0+(s.z1-s.z0)*i/s.steps,b=s.z0+(s.z1-s.z0)*(i+1)/s.steps,h=s.height*(i+1)/s.steps;return {x:s.x,z:(a+b)/2,w:s.w,d:Math.abs(b-a),h,y:h/2,kind:'stair'};}));
export const SHOT_SOLIDS=[...SOLIDS,...STAIR_SOLIDS];
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),SIZE=4,EMPTY=new Set();
const grid=new Map(),cell=(x,z)=>[Math.floor(x/SIZE),Math.floor(z/SIZE)],key=(x,z)=>x+','+z;
SHOT_SOLIDS.forEach((b,i)=>{const [x,z]=cell(b.x-b.w/2-.42,b.z-b.d/2-.42),[X,Z]=cell(b.x+b.w/2+.42,b.z+b.d/2+.42);for(let u=x;u<=X;u++)for(let v=z;v<=Z;v++){const k=key(u,v);if(!grid.has(k))grid.set(k,[]);grid.get(k).push(i);}});
export const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
export function stairHeight(x,z){for(const s of STAIRS)if(Math.abs(x-s.x)<=s.w/2+1e-7&&z>=Math.min(s.z0,s.z1)-1e-7&&z<=Math.max(s.z0,s.z1)+1e-7){const t=clamp((z-s.z0)/(s.z1-s.z0),0,1);return Math.max(0,Math.ceil(t*s.steps-1e-8)*s.height/s.steps);}return null;}
export function floors(x,z){const stair=stairHeight(x,z);if(stair!==null)return [stair];return Math.abs(x-UPPER.x)<=UPPER.w/2+1e-7&&Math.abs(z-UPPER.z)<=UPPER.d/2+1e-7?[0,UPPER.y]:[0];}
export function support(x,z,limit){let high=0;for(const y of floors(x,z))if(y<=limit+1e-6)high=Math.max(high,y);return high;}
export function blocked(x,z,r=.32,y=0,height=1.65,destroyed=EMPTY){
 if(Math.abs(x)>WIDTH/2-r||Math.abs(z)>DEPTH/2-r)return true;
 const stair=stairHeight(x,z);if(stair!==null&&y<stair-.035)return true;
 for(const i of grid.get(key(...cell(x,z)))||[]){if(i>=SOLIDS.length)continue;const b=SOLIDS[i];if(destroyed.has(b.id))continue;if(y<b.y+b.h/2-.015&&y+height>b.y-b.h/2&&Math.abs(x-b.x)<b.w/2+r&&Math.abs(z-b.z)<b.d/2+r)return true;}return false;
}
export function rayBox(origin,d,b,max=Infinity){
 let lo=0,hi=max;
 for(let i=0;i<3;i++){const c=i===0?b.x:i===1?b.y:b.z,s=(i===0?b.w:i===1?b.h:b.d)/2;
  if(Math.abs(d[i])<1e-8){if(origin[i]<c-s||origin[i]>c+s)return Infinity;continue;}
  let a=(c-s-origin[i])/d[i],z=(c+s-origin[i])/d[i];if(a>z)[a,z]=[z,a];lo=Math.max(lo,a);hi=Math.min(hi,z);if(lo>hi)return Infinity;
 }return lo;
}
export function solidRay(o,d,length=80,destroyed=EMPTY){let best=length,hit=null,[x,z]=cell(o[0],o[2]);const [ex,ez]=cell(o[0]+d[0]*length,o[2]+d[2]*length),sx=d[0]>0?1:-1,sz=d[2]>0?1:-1;
 let tx=Math.abs(d[0])>1e-8?((x+(sx>0?1:0))*SIZE-o[0])/d[0]:Infinity,tz=Math.abs(d[2])>1e-8?((z+(sz>0?1:0))*SIZE-o[2])/d[2]:Infinity;
 const dx=Math.abs(d[0])>1e-8?SIZE/Math.abs(d[0]):Infinity,dz=Math.abs(d[2])>1e-8?SIZE/Math.abs(d[2]):Infinity,seen=new Set();
 for(let i=0;i<64;i++){for(const n of grid.get(key(x,z))||[]){if(seen.has(n))continue;seen.add(n);const b=SHOT_SOLIDS[n];if(destroyed.has(b.id))continue;const v=rayBox(o,d,b,best);if(v<best){best=v;hit=b;}}if(x===ex&&z===ez||Math.min(tx,tz)>best)break;if(tx<=tz){x+=sx;tx+=dx;}else{z+=sz;tz+=dz;}}
 return {distance:best,solid:hit};}
export function solidDistance(origin,d,max=80,destroyed=EMPTY){return solidRay(origin,d,max,destroyed).distance;}
export function clearLine(a,b,destroyed=EMPTY){const o=[a.x,a.y??1.48,a.z],v=[b.x-a.x,(b.y??1.48)-o[1],b.z-a.z],len=Math.hypot(...v);return len<.01||solidDistance(o,v.map(x=>x/len),len,destroyed)>=len-.015;}
export function shotHit(actors,shooter,origin,d,max=80,destroyed=EMPTY){
 let {distance:best,solid}=solidRay(origin,d,max,destroyed),actor=null;
 for(const a of actors){if(a===shooter||a.hp<=0)continue;const h=a.crouch?1.12:1.75,box={x:a.x,y:(a.y||0)+h/2,z:a.z,w:.54,h,d:.54};const dist=rayBox(origin,d,box,best);if(dist<best){best=dist;actor=a;solid=null;}}
 return {actor,distance:best,solid};
}
export function moveActor(a,dx,dz,actors=[],destroyed=EMPTY){
 const axis=(x,z)=>{const y=a.y||0,grounded=Math.abs(y-support(a.x,a.z,y+.035))<.035&&(a.vy||0)<=0,floor=support(x,z,y+.29),ny=grounded&&Math.abs(floor-y)<=.29?floor:y;
  if(blocked(x,z,.29,ny,a.crouch?1.12:1.65,destroyed)||actors.some(b=>b!==a&&b.hp>0&&Math.abs(ny-(b.y||0))<1.45&&Math.hypot(x-b.x,z-b.z)<.55&&Math.hypot(x-b.x,z-b.z)<distance(a,b)))return;Object.assign(a,{x,z,y:ny});};axis(a.x+dx,a.z);axis(a.x,a.z+dz);
}
export function gravity(a,dt,jump=false,destroyed=EMPTY){const floor=support(a.x,a.z,a.y+.035);if(jump&&!a.crouch&&Math.abs(a.y-floor)<.035)a.vy=3.5;a.vy=(a.vy||0)-9.81*dt;const ny=Math.max(floor,a.y+a.vy*dt);if(!blocked(a.x,a.z,.29,ny,a.crouch?1.12:1.65,destroyed))a.y=ny;else a.vy=0;if(Math.abs(a.y-floor)<.035&&a.vy<0)a.vy=0;}
export function movePlayer(p,dt,input,actors=[],destroyed=EMPTY){
 if(p.hp>0){p.yaw=input.yaw??p.yaw;p.crouch=(!!input.crouch||p.crouch&&blocked(p.x,p.z,.29,p.y,1.65,destroyed))&&Math.abs(p.y-support(p.x,p.z,p.y+.035))<.035;p.moving=false;const f=input.forward||0,s=input.side||0,m=(p.crouch?1.65:input.sprint?4.7:3.1)*dt/Math.max(1,Math.hypot(f,s));let x=p.x,z=p.z;moveActor(p,(-Math.sin(p.yaw)*f+Math.cos(p.yaw)*s)*m,(-Math.cos(p.yaw)*f-Math.sin(p.yaw)*s)*m,actors,destroyed);p.moving=distance(p,{x,z})>.001;gravity(p,dt,input.jump,destroyed);}
}
export class Navigator{
 constructor(){this.nodes=[];this.byKey=new Map();
  for(let j=0;j<=Math.floor((DEPTH-1.2)/.75);j++)for(let i=0;i<=Math.floor((WIDTH-1.2)/.75);i++){const x=-WIDTH/2+.6+i*.75,z=-DEPTH/2+.6+j*.75;for(const y of floors(x,z)){if(blocked(x,z,.38,y))continue;const n={x,z,y,id:this.nodes.length,edges:[]};this.nodes.push(n);const k=key(i,j);if(!this.byKey.has(k))this.byKey.set(k,[]);this.byKey.get(k).push(n);}}
  for(const n of this.nodes){const i=Math.round((n.x+WIDTH/2-.6)/.75),j=Math.round((n.z+DEPTH/2-.6)/.75);for(const [a,b] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]])for(const m of this.byKey.get(key(i+a,j+b))||[]){if(Math.abs(n.y-m.y)>.56)continue;const x=(n.x+m.x)/2,z=(n.z+m.z)/2,h=Math.max(n.y,m.y)+.10,y=support(x,z,h);if(Math.abs(y-n.y)>.4||Math.abs(y-m.y)>.4||blocked(x,z,.38,y))continue;if(a&&b){const u=support(m.x,n.z,h),v=support(n.x,m.z,h);if(Math.abs(u-n.y)>.56||Math.abs(v-n.y)>.56||blocked(m.x,n.z,.38,u)||blocked(n.x,m.z,.38,v))continue;}n.edges.push(m);}}
 }
 nearest(p){const i=Math.round((p.x+WIDTH/2-.6)/.75),j=Math.round((p.z+DEPTH/2-.6)/.75),y=p.y||0;let best=null,d=Infinity;const consider=n=>{const v=(p.x-n.x)**2+(p.z-n.z)**2+4*(y-n.y)**2;if(v<d){best=n;d=v;}};for(let r=0;r<=4;r++){for(let u=i-r;u<=i+r;u++)for(let v=j-r;v<=j+r;v++)for(const n of this.byKey.get(key(u,v))||[])if(Math.abs(n.y-y)<.7)consider(n);if(best)return best;}for(const n of this.nodes)consider(n);return best;}
 field(p){const goal=this.nearest(p),next=new Int32Array(this.nodes.length).fill(-1),q=[goal];next[goal.id]=goal.id;for(let i=0;i<q.length;i++)for(const n of q[i].edges)if(next[n.id]===-1){next[n.id]=q[i].id;q.push(n);}return next;}
 step(p,field){const n=this.nearest(p),next=field[n.id];return next<0?null:this.nodes[next];}
}
let sharedNav=null,sharedApproaches=null;
export class TacticalMatch{
 constructor(team,{random=Math.random}={}){if(!TEAMS.includes(team))throw Error('Ungültiges Team');this.team=team;this.random=random;this.nav=sharedNav??=new Navigator();this.field=this.nav.field(ZONE);this.approaches=sharedApproaches??=Object.fromEntries(TEAMS.map(t=>[t,layout.approaches[t].map(p=>this.nav.field(p))]));this.score={red:0,blue:0};this.round=0;this.events=[];this.startRound();}
 startRound(){this.round++;this.phase='live';this.remaining=ROUND_SECONDS;this.phaseTime=0;this.control={red:0,blue:0};this.events.length=0;this.time=0;this.actors=[];this.damage=new Map(BREAKABLES);this.destroyed=new Set();
  for(const team of TEAMS)for(let i=0;i<5;i++){const [x,z]=SPAWNS[team][i];this.actors.push({id:team+i,team,x,z,y:0,yaw:team==='red'?-Math.PI/2:Math.PI/2,hp:100,player:team===this.team&&i===0,crouch:false,weapon:i===0?'m16':'pistol',ammo:i===0?30:12,cooldown:0,reload:0,decision:i*.09+(team==='blue'?.045:0),moving:false,vy:0});}
  this.player=this.actors.find(a=>a.player);
 }
 select(id){const p=this.player;if(p.hp<=0||!WEAPONS[id]||p.weapon===id)return; p.savedAmmo??={};p.savedAmmo[p.weapon]=p.ammo;p.weapon=id;p.ammo=p.savedAmmo[id]??WEAPONS[id].clip;p.reload=0;p.cooldown=.18;}
 reload(a=this.player){if(this.phase==='live'&&a.hp>0&&!a.reload&&a.ammo<WEAPONS[a.weapon].clip)a.reload=WEAPONS[a.weapon].reload;}
 shoot(a,origin,d){if(this.phase!=='live'||a.hp<=0||a.cooldown>0||a.reload>0)return false;const w=WEAPONS[a.weapon];if(!a.ammo){this.reload(a);return false;}a.ammo--;a.cooldown=w.interval;
  const hit=shotHit(this.actors,a,origin,d,80,this.destroyed);if(hit.solid?.id&&this.damage.has(hit.solid.id)){const id=hit.solid.id,hp=this.damage.get(id)-w.damage;this.damage.set(id,hp);if(hp<=0)this.destroyed.add(id);}if(hit.actor&&hit.actor.team!==a.team){hit.actor.hp=Math.max(0,hit.actor.hp-w.damage);hit.actor.hitTime=this.time;if(!hit.actor.hp)hit.actor.moving=false;}
  if(this.events.length>=40)this.events.shift();this.events.push({kind:'shot',actor:a,origin,direction:d,distance:hit.distance,hit:hit.actor?.id||null});return true;
 }
 finish(team){if(this.phase!=='live')return;if(team)this.score[team]++;this.winner=team;this.phase=this.score.red>=WIN_ROUNDS||this.score.blue>=WIN_ROUNDS?'finished':'between';this.phaseTime=4;}
 update(dt,input={}){dt=clamp(dt,0,.05);
  if(this.phase!=='live'){this.time+=dt;if(this.phase==='between'&&(this.phaseTime-=dt)<=0)this.startRound();return;}
  this.time+=dt;this.remaining=Math.max(0,this.remaining-dt);
  const p=this.player;for(const a of this.actors){a.cooldown=Math.max(0,a.cooldown-dt);if(a.reload>0&&(a.reload=Math.max(0,a.reload-dt))===0)a.ammo=WEAPONS[a.weapon].clip;}
  movePlayer(p,dt,input,this.actors,this.destroyed);
  if(p.hp>0&&input.fire){const pitch=input.pitch||0;this.shoot(p,[p.x,p.y+(p.crouch?1.05:1.6),p.z],[-Math.sin(p.yaw)*Math.cos(pitch),-Math.sin(pitch),-Math.cos(p.yaw)*Math.cos(pitch)]);}
  for(const a of this.actors){if(a.player||a.hp<=0)continue;let x=a.x,z=a.z;a.decision-=dt;
   if(a.decision<=0){a.decision=.24+this.random()*.12;const enemies=this.actors.filter(b=>b.hp>0&&b.team!==a.team&&distance(a,b)<22&&clearLine({x:a.x,z:a.z,y:a.y+1.52},{x:b.x,z:b.z,y:(b.y||0)+(b.crouch?.85:1.3)},this.destroyed)).sort((b,c)=>distance(a,b)-distance(a,c));a.target=enemies[0]||null;a.next=this.nav.step(a,this.approaches[a.team][Number(a.id.slice(-1))%2]);
    // Find a nearby screened navigation cell when wounded or reloading.
    a.cover=null;if(a.target&&(a.reload||a.hp<45)){let best=Infinity;
     for(const n of this.nav.nearest(a).edges){const d=distance(a,n);if(d<best&&!clearLine({x:n.x,z:n.z,y:n.y+1.52},{x:a.target.x,z:a.target.z,y:a.target.y+1.3},this.destroyed)){best=d;a.cover=n;}}
    }
   }
   const t=a.target&&a.target.hp>0?a.target:null;
   if(t&&clearLine({x:a.x,z:a.z,y:a.y+1.52},{x:t.x,z:t.z,y:(t.y||0)+(t.crouch?.85:1.3)},this.destroyed)){
    a.yaw=Math.atan2(a.x-t.x,a.z-t.z);const len=distance(a,t);
    if(a.ammo===0)this.reload(a);
    if(!a.reload&&a.cooldown===0){const spread=.10+len*.006;const v=[t.x-a.x+(this.random()-.5)*spread*len,(t.y||0)+(t.crouch?.8:1.28)-a.y-1.52+(this.random()-.5)*spread*len,t.z-a.z+(this.random()-.5)*spread*len],l=Math.hypot(...v);this.shoot(a,[a.x,a.y+1.52,a.z],v.map(n=>n/l));a.cooldown+=.25+this.random()*.32;}
    // Reposition while reloading or wounded instead of remaining stationary.
    if(a.cover){const d=distance(a,a.cover);if(d>.05)moveActor(a,(a.cover.x-a.x)/d*Math.min(d,dt*1.8),(a.cover.z-a.z)/d*Math.min(d,dt*1.8),this.actors,this.destroyed);}else if(a.reload||a.hp<45){const side=a.id.charCodeAt(a.id.length-1)%2?1:-1;moveActor(a,Math.cos(a.yaw)*side*dt*1.5,-Math.sin(a.yaw)*side*dt*1.5,this.actors,this.destroyed);}
   }else if(a.next){if(distance(a,a.next)<.24)a.next=this.nav.step(a,this.approaches[a.team][Number(a.id.slice(-1))%2]);const n=a.next,l=n&&distance(a,n);if(l>.04){a.yaw=Math.atan2(a.x-n.x,a.z-n.z);moveActor(a,(n.x-a.x)/l*Math.min(l,dt*2.35),(n.z-a.z)/l*Math.min(l,dt*2.35),this.actors,this.destroyed);}}
   gravity(a,dt,false,this.destroyed);a.moving=Math.hypot(a.x-x,a.z-z)>.002;
  }
  const counts={red:0,blue:0},inside={red:0,blue:0};for(const a of this.actors){if(!a.hp)continue;counts[a.team]++;if(Math.abs(a.y-ZONE.y)<.7&&distance(a,ZONE)<ZONE.r)inside[a.team]++;}
  for(const team of TEAMS)if(inside[team]&&!inside[TEAMS.find(t=>t!==team)])this.control[team]+=dt;
  if(!counts.red&&!counts.blue)this.finish(null);else if(!counts.red||this.control.blue>=14)this.finish('blue');else if(!counts.blue||this.control.red>=14)this.finish('red');else if(!this.remaining){const r=this.control.red,b=this.control.blue;this.finish(r>b+.01?'red':b>r+.01?'blue':counts.red>counts.blue?'red':counts.blue>counts.red?'blue':null);}
 }
}
