import * as THREE from 'three';
import {TacticalArena} from '../web/engine/tactical_ops.js';

const renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});renderer.setSize(800,450);document.body.appendChild(renderer.domElement);
const room=new THREE.Scene(),rig=new THREE.Group();room.add(rig);
const testProp=id=>{const g=new THREE.Group();g.userData.grips={right:[0,-.04,0],left:[0,.015,-.22]};g.userData.front=[0,0,-.3];g.add(new THREE.Mesh(new THREE.BoxGeometry(.06,.08,id==='m16'?.6:.24),new THREE.MeshStandardMaterial({color:0x20262b})));return g;};
const proxy={renderer,scene:room,rig,weaponModels:{pistol:testProp('pistol'),m16:testProp('m16')},shot(){},registerWorldAssetScene(){}};
const camera=new THREE.PerspectiveCamera(65,800/450,.08,50);
window.runTactical=async(team)=>{
 const arena=new TacticalArena(team,proxy);
 try{
  const until=performance.now()+60000;while(arena.readyCount<9){if(arena.error)throw Error(arena.error);if(performance.now()>until)throw Error('NPC load timeout '+arena.readyCount);await new Promise(r=>setTimeout(r,100));}
  arena.syncVisuals(0);arena.scene.add(rig);
  const roots=[...arena.bots.values()];const models=roots.map(r=>r.userData.realistic.model);
  const totals=[];let firstPixels=0;
  for(let i=0;i<24;i++){
   const t=performance.now();arena.update(1/30,{yaw:arena.player.yaw,pitch:0,forward:i<12?1:0,fire:i>12});
   const cpu=performance.now()-t,c=arena.camera(arena.player.yaw,0);
   camera.position.set(...c.eye);camera.lookAt(...c.target);renderer.render(arena.scene,camera);
   const elapsed=performance.now()-t;
   totals.push({cpu,elapsed,drawCalls:renderer.info.render.calls,triangles:renderer.info.render.triangles});
   if(i===2){const gl=renderer.getContext(),pixels=new Uint8Array(4*800*450);gl.readPixels(0,0,800,450,gl.RGBA,gl.UNSIGNED_BYTE,pixels);for(let n=0;n<pixels.length;n+=4)if(pixels[n]+pixels[n+1]+pixels[n+2]>90)firstPixels++;}
  }
  // Render the actual outdoor plaza, ground-floor foyer and upper control
  // room, not merely the spawn building. Each uses the production renderer.
  const places=[];
  for(const [eye,target] of [[[0,1.6,11],[0,2.4,-9]],[[0,1.6,-10],[0,1.3,-20]],[[0,5.2,-17.5],[7,4.9,-23]]]){
   camera.position.set(...eye);camera.lookAt(...target);arena.syncVisuals(0,{eye,target});renderer.render(arena.scene,camera);
   places.push({drawCalls:renderer.info.render.calls,triangles:renderer.info.render.triangles,error:renderer.getContext().getError()});
  }
  const status=roots.every((r,i)=>r.userData.realistic?.model===models[i]&&r.userData.realisticStatus==='ready'&&r.userData.body.visible===false);
  const cameraResult=arena.camera(arena.player.yaw,0);
  arena.player.hp=0;const spec=arena.camera(0,0);
  const result={team,places,actors:arena.match.actors.length,roots:roots.length,status,firstPixels,drawCalls:Math.max(...totals.map(x=>x.drawCalls)),triangles:Math.max(...totals.map(x=>x.triangles)),cpuMax:Math.max(...totals.slice(3).map(x=>x.cpu)),submitMax:Math.max(...totals.slice(3).map(x=>x.elapsed)),spectator:!!spec.spectating,finiteCamera:cameraResult.eye.every(Number.isFinite),webgl:renderer.getContext().getError()};
  arena.dispose();result.released=arena.bots.size===0&&arena.scene.children.length===0&&rig.parent===room;return result;
 }finally{if(arena.bots.size)arena.dispose();}
};
