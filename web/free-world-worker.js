import {requestWorld} from './free-world-transport.js';
self.onmessage=async({data:msg})=>{
 try{
  const result=await requestWorld(msg.data,msg.headers,false);
  self.postMessage({id:msg.id,ok:true,result});
 }catch(error){
  self.postMessage({id:msg.id,ok:false,error:String(error.message||error),status:error.status});
 }
};
self.postMessage({ready:true});
