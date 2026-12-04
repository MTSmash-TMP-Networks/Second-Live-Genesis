import {requestWorld} from './free-world-transport.js';
import {WorldSocketClient} from './world-socket.js';
const socket=new WorldSocketClient();
self.onmessage=async({data:msg})=>{
 if(msg?.reset){socket.disconnect();return;}
 try{
  const result=await socket.request(msg.data,msg.headers)||await requestWorld(msg.data,msg.headers,false);
  self.postMessage({id:msg.id,ok:true,result});
 }catch(error){
  self.postMessage({id:msg.id,ok:false,error:String(error.message||error),status:error.status});
 }
};
self.postMessage({ready:true});
