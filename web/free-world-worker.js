import {requestWorld} from './free-world-transport.js';
import {WorldSocketClient} from './world-socket.js';
const socket=new WorldSocketClient();
const fastSocket=new WorldSocketClient();
const urgent=data=>data?.action==='drive_input'||data?.action==='walk_sync'||data?.action==='pulse'&&data.fast===true;
self.onmessage=async({data:msg})=>{
 if(msg?.reset){socket.disconnect();fastSocket.disconnect();return;}
 try{
  // Independent network lane: a large world snapshot being encoded or sent
  // must not delay an already-authorized shot or player/vehicle input.
  const client=urgent(msg.data)?fastSocket:socket;
  const result=await client.request(msg.data,msg.headers)||await requestWorld(msg.data,msg.headers,false);
  self.postMessage({id:msg.id,ok:true,result});
 }catch(error){
  self.postMessage({id:msg.id,ok:false,error:String(error.message||error),status:error.status});
 }
};
self.postMessage({ready:true});
