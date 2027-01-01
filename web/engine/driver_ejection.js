// Display-only choreography. The server owns the seat, landing and recovery
// timer; neither frame rate nor animation detail can change collision state.
const ease=t=>{t=Math.max(0,Math.min(1,t));return t*t*(3-2*t);};
const mix=(a,b,t)=>a+(b-a)*t;
export function takeoverTimeline(age){
 const open=ease(age/.30)*(1-ease((age-1.83)/.42));
 const pull=ease((age-.30)/.26)*(1-ease((age-.91)/.25));
 return {door:open,pull,phase:age<.42?.40*ease(age/.42):.40+.60*ease((age-1.10)/1.15)};
}
export function eventAge(event,received,now){return Math.max(0,(event.age||0)+(now-received)/1000);}
export function driverEjectionPose(e,age,seat){
 const {origin,yaw,landing,width,side}=e,c=Math.cos(yaw),s=Math.sin(yaw);
 const sp=seat?.position||[side*width*.24,.27,.15],scale=seat?.scale||.82;
 const dx=landing[0]-origin[0],dz=landing[2]-origin[2],lx=dx*c-dz*s,lz=dx*s+dz*c;
 const slide=ease((age-.26)/.53),flight=ease((age-.79)/.53),rise=ease((age-2.42)/.83);
 const edge=side*(width*.5+.26),x=mix(mix(sp[0],edge,slide),lx,flight),z=mix(mix(sp[2],lz,slide),lz,flight);
 const fall=ease((age-.85)/.46),seated=1-slide;
 const lift=(.20*fall+.22*Math.sin(Math.PI*flight))*(1-rise);
 const y=mix(origin[1]+sp[1],landing[1],slide)+lift;
 return {position:[origin[0]+x*c+z*s,y,origin[2]-x*s+z*c],
  yaw:yaw-side*Math.PI/2*ease((age-.37)/.63),pitch:-Math.PI*.48*fall*(1-rise),roll:0,
  seated,scale:mix(scale,1,slide),reach:0,passenger:false,side,
  kneel:.7*fall*(1-rise)+.45*Math.sin(Math.PI*rise),brace:Math.sin(Math.PI*flight),
  fallReach:.55*fall*(1-rise)};
}
