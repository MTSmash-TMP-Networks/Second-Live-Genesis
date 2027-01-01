import assert from 'node:assert/strict';
import {TacticalMatch,Navigator,SPAWNS,ZONE,blocked,shotHit,moveActor,WEAPONS,WIN_ROUNDS,clearLine} from '../web/engine/tactical_ops_math.js';
import {build} from 'esbuild';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
// Tests for the real hotel interaction function without relying on Node JSON imports.
const dir=await mkdtemp(join(tmpdir(),'sl-tactical-math-'));
try{
 const file=join(dir,'lobby.mjs');await build({entryPoints:['web/engine/lobby_layout.js'],bundle:true,format:'esm',platform:'node',outfile:file});
 const {tacticalDoorAt,freeWorldDoorAt}=await import(file);
 assert.ok(tacticalDoorAt([0,1.65,64],[0,0,1]));
 assert.ok(!tacticalDoorAt([0,1.65,60],[0,0,1]));
 assert.ok(!tacticalDoorAt([1.5,1.65,64],[0,0,1]));
 assert.ok(!tacticalDoorAt([0,1.65,-64],[0,0,-1]));
 assert.ok(freeWorldDoorAt([0,1.65,-64],[0,0,-1]));
}finally{await rm(dir,{recursive:true,force:true});}
const nav=new Navigator(),field=nav.field(ZONE);
for(const positions of Object.values(SPAWNS))for(const [x,z] of positions){assert.ok(!blocked(x,z));assert.ok(field[nav.nearest({x,z}).id]>=0);}
for(const [x,z] of SPAWNS.red)for(const [u,v] of SPAWNS.blue)assert.ok(!clearLine({x,z},{x:u,z:v}),'teams cannot see each other from spawn');
assert.ok(blocked(-12,-19));assert.ok(!clearLine({x:-13,z:-19},{x:-11,z:-19}),'partition blocks vision');
const m=new TacticalMatch('red',{random:()=>.42});
assert.equal(m.actors.length,10);assert.equal(m.actors.filter(a=>a.player).length,1);assert.equal(m.actors.filter(a=>a.team==='red').length,5);
const p=m.player,b=m.actors.find(a=>a.team==='blue'),friendly=m.actors.find(a=>a.team==='red'&&!a.player);
for(const a of m.actors)if(a!==p&&a!==b&&a!==friendly)a.hp=0;
Object.assign(p,{x:-7,z:0,y:0,yaw:0});Object.assign(b,{x:-7,z:-3,hp:100});Object.assign(friendly,{x:-7,z:-1.6,hp:100});
assert.equal(shotHit(m.actors,p,[-7,1.5,0],[0,0,-1]).actor,friendly);
m.shoot(p,[-7,1.5,0],[0,0,-1]);assert.equal(friendly.hp,100);assert.equal(b.hp,100);
friendly.x=-10;p.cooldown=0;m.shoot(p,[-7,1.5,0],[0,0,-1]);assert.equal(b.hp,100-WEAPONS.m16.damage);
p.ammo=1;m.select('pistol');assert.equal(p.ammo,12);m.select('m16');assert.equal(p.ammo,1);
m.reload();assert.ok(p.reload>0);
const w={x:-13,z:-19,y:0,hp:100};for(let i=0;i<30;i++)moveActor(w,.1,0);assert.ok(w.x<=-12.39);
let peak=0,steps=0;
for(const team of ['red','blue']){
 const game=new TacticalMatch(team,{random:()=>.42});
 let shots=0,travel=false;
 for(let i=0;i<45000&&game.phase!=='finished';i++){
  const t=performance.now();game.update(1/30);peak=Math.max(peak,performance.now()-t);steps++;
  shots+=game.events.length;game.events.length=0;
  travel ||= game.actors.some(a=>!a.player&&Math.abs(a.x)<4);
  for(const a of game.actors)if(a.hp>0)assert.ok(!blocked(a.x,a.z,.25,a.y,a.crouch?1.12:1.6,game.destroyed),'no solid penetration '+a.id);
 }
 assert.ok(shots>10);assert.ok(travel);assert.equal(game.phase,'finished');assert.equal(Math.max(...Object.values(game.score)),WIN_ROUNDS);
 console.log(team,'match finished',game.round,game.score,'shots',shots);
}
const html=await readFile('web/index.html','utf8');for(const id of ['tactical-select','tactical-red','tactical-blue','tactical-hud','tactical-return'])assert.ok(html.includes('id="'+id+'"'));
const version=html.match(/WORLD GENESIS \/ (\d+\.\d+\.\d+)/)?.[1];
const server=await readFile('server.py','utf8');
assert.ok(version,'Missing displayed release version');
assert.equal(version,server.match(/server_version = "SecondLive\/(\d+\.\d+\.\d+)"/)?.[1]);
console.log('Hotel portal, two complete NPC matches, movement, collision, friendly-fire, weapon ammo, HUD verified:',steps,'steps, CPU peak',peak.toFixed(2),'ms');
