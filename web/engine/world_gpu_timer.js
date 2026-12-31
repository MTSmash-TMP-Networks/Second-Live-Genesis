// WebGL2 elapsed GPU work, NOT CPU submission or a requestAnimationFrame
// interval. Never wait for the GPU, use finish(), readPixels(), or read a
// query result until QUERY_RESULT_AVAILABLE is true. Unsupported browsers
// keep all rendering unchanged and report an explicit unavailable status.
export class WorldGpuTimer{
 constructor(gl,{maxPending=8,clock=()=>performance.now()}={}){
  this.gl=gl;this.clock=clock;this.maxPending=maxPending;this.pending=[];this.active=null;
  this.ext=null;this.status='unsupported';this.resetStats();
  try{
   if(typeof gl?.createQuery==='function'&&!gl.isContextLost?.())this.ext=gl.getExtension('EXT_disjoint_timer_query_webgl2');
   if(this.ext)this.status='ready';
  }catch{}
 }
 resetStats(){this.lastMs=null;this.peakMs=null;this.shadowPeakMs=null;this.mainPeakMs=null;this.samples=0;this.over50=0;this.dropped=0;this.lastAt=null;this.disjoint=0;}
 clear(){
  const gl=this.gl,ext=this.ext;
  if(this.active){try{gl.endQuery(ext.TIME_ELAPSED_EXT);gl.deleteQuery(this.active.query);}catch{}this.active=null;}
  for(const item of this.pending)try{gl.deleteQuery(item.query);}catch{}
  this.pending.length=0;
 }
 reset(){this.clear();this.resetStats();if(this.ext)this.status='ready';}
 fail(status){this.clear();this.ext=null;this.status=status;}
 poll(){
  if(!this.ext||!this.pending.length)return;
  const gl=this.gl,ext=this.ext;
  try{
   if(gl.isContextLost?.()){this.fail('context-lost');return;}
   // Bounded polling (at most two completed queries per frame).
   for(let i=0;i<2&&this.pending.length;i++){
    const item=this.pending[0];
    if(!gl.getQueryParameter(item.query,gl.QUERY_RESULT_AVAILABLE))break;
    // A disjoint event invalidates pending GPU timestamps.
    if(gl.getParameter(ext.GPU_DISJOINT_EXT)){
     this.disjoint++;this.clear();this.lastMs=null;this.lastAt=null;this.status='disjoint';return;
    }
    const ns=gl.getQueryParameter(item.query,gl.QUERY_RESULT);
    this.pending.shift();gl.deleteQuery(item.query);
    const ms=ns/1e6;
    if(!Number.isFinite(ms)||ms<0)continue;
    this.status='measuring';this.lastMs=ms;this.lastAt=this.clock();this.samples++;
    this.peakMs=Math.max(this.peakMs??0,ms);this.over50+=Number(ms>=50);
    if(item.shadow)this.shadowPeakMs=Math.max(this.shadowPeakMs??0,ms);
    else this.mainPeakMs=Math.max(this.mainPeakMs??0,ms);
   }
  }catch{this.fail('unavailable');}
 }
 begin(shadow=false){
  if(!this.ext||this.active)return false;
  this.poll();if(!this.ext)return false;
  if(this.pending.length>=this.maxPending){this.dropped++;return false;}
  let query;
  try{
   if(this.gl.isContextLost?.()){this.fail('context-lost');return false;}
   query=this.gl.createQuery();if(!query){this.fail('unavailable');return false;}
   this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT,query);this.active={query,shadow};return true;
  }catch{if(query)try{this.gl.deleteQuery(query);}catch{}this.fail('unavailable');return false;}
 }
 end(){
  if(!this.active)return;
  const item=this.active;this.active=null;
  try{this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);this.pending.push(item);}
  catch{try{this.gl.deleteQuery(item.query);}catch{}this.fail('unavailable');}
 }
 snapshot(){
  return {status:this.status,lastMs:this.lastMs,peakMs:this.peakMs,shadowPeakMs:this.shadowPeakMs,mainPeakMs:this.mainPeakMs,samples:this.samples,over50:this.over50,dropped:this.dropped,disjoint:this.disjoint,
   ageMs:this.lastAt===null?null:Math.max(0,this.clock()-this.lastAt),pending:this.pending.length};
 }
}
