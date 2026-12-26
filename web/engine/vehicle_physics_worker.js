// Dedicated client physics lane. It owns no WebGL/DOM resources and never
// grants gameplay authority. All timestamps come from the browser main thread.
import {splitGeometry} from './cabin_cut.js';
import {LocalVehiclePrediction,PredictionSurfaces} from './vehicle_prediction.js';
import {PredictionObstacles,predictionCollisionGuard} from './vehicle_collision.js';
import {terrainHeight,terrainWater} from './world_collision_math.js';

// Decode on the worker, off the animation thread. Player blocks without
// explicit bounds still use the standard cell/pose conversion.
function collisionScene({rows,spatial,packed,coverage}){
 if(!packed)return new PredictionObstacles(rows,spatial);
 for(let i=0;i<packed.length;){
  const part={bounds:[[packed[i],packed[i+1],packed[i+2]],[packed[i+3],packed[i+4],packed[i+5]]]};
  const size=packed[i+6];i+=7;
  if(size){
   part.axes=[packed[i],packed[i+1],packed[i+2]];i+=3;part.poly=[];
   for(let j=0;j<size;j++,i+=2)part.poly.push([packed[i],packed[i+1]]);
  }
  rows.push(part);
 }
 const scene=new PredictionObstacles(rows);
 scene.coverage=coverage;
 return scene;
}

export class VehiclePhysicsRuntime{
 constructor(){this.prediction=new LocalVehiclePrediction();this.obstacles=null;this.terrain=null;this.surfaces=null;this.rows=[];this.guard=null;this.builds=0;}
 receive(msg){
  switch(msg.type){
   case 'geometry':
    this.obstacles=collisionScene(msg);this.builds++;
    this.guard=null;this.prediction.invalidateReplay();return;
   case 'environment':
    this.terrain=msg.terrain;this.surfaces=new PredictionSurfaces(this.terrain,msg.roads||[],msg.parking);
    for(const court of msg.courts||[])this.surfaces.rect(court,'yard');
    this.prediction.invalidateReplay();return;
   case 'snapshot':
    this.rows=msg.rows||[];this.guard=null;this.prediction.invalidateReplay();
    this.prediction.push(msg.packet,msg.received);return;
   case 'input':
    this.prediction.setInput(msg.vehicle,msg.payload,msg.now);return;
   case 'frame':{
    const started=performance.now(),p=this.prediction;
    const before=this.obstacles?.queryCount||0,exact=this.obstacles?.exactCount||0;
    let pose=null;
    if(this.terrain&&this.obstacles&&p.packet?.vehicleId===msg.vehicle){
     this.guard??=predictionCollisionGuard(this.obstacles,this.rows,msg.vehicle);
     pose=p.frame(msg.now,{terrain:(x,z)=>terrainHeight(this.terrain,x,z),water:(x,z)=>terrainWater(this.terrain,x,z),surfaces:this.surfaces,blocked:this.guard});
    }
    return {type:'frame',id:msg.id,generation:msg.generation,vehicle:msg.vehicle,now:msg.now,pose,blocked:!!pose&&p.blocked,
     contactReuses:p.contactReuses,queries:(this.obstacles?.queryCount||0)-before,exact:(this.obstacles?.exactCount||0)-exact,
     leaves:this.obstacles?.leafCount||0,builds:this.builds,ms:performance.now()-started};
   }
  }
 }
}
if(typeof self!=='undefined'&&typeof self.postMessage==='function'&&typeof window==='undefined'){
 const runtime=new VehiclePhysicsRuntime();
 self.onmessage=({data})=>{
  try{
   if(data.type==='cabin'){
    const doors=data.items.map(splitGeometry),buffers=[];
    for(const d of doors)if(d)buffers.push(d.moving.buffer,d.fixed.buffer,...Object.values(d.attributes).map(a=>a.buffer));
    self.postMessage({type:'cabin',doors},buffers);return;
   }
   const response=runtime.receive(data);if(response)self.postMessage(response);
  }
  catch(error){self.postMessage({type:'error',message:String(error?.message||error)});}
 };
 self.postMessage({type:'ready'});
}
