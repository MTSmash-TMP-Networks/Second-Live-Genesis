import {frontierLine} from './world_collision_math.js';

// Include the spread of the tips and their wind displacement at obstacles.
const EDGE=.38,CELL=.2;
function mix(n){
 n=Math.imul(n^(n>>>16),0x7feb352d);
 n=Math.imul(n^(n>>>15),0x846ca68b);
 return n^(n>>>16);
}

// Partition each 8×8 block of 20 cm cells once, keeping 48 plants close,
// 12 at medium range, three out to 48 m, and one out to 96 m. All plants
// share the same mesh. No tile contains more than 400 plants.
export const grassScales=[1,2,4,8];
const cells=new Map();
for(const scale of grassScales){
 const list=[];
 for(let j=0;j<20*scale;j++)for(let i=0;i<20*scale;i++){
  const rank=(i|j)&1?1:(i|j)&2?2:(i|j)&4?4:8;
  if(rank===scale)list.push(i,j);
 }
 cells.set(scale,list);
}

// Write world-space matrices and linear tints straight into the tile's
// reusable instance buffers. No scene objects or per-tuft arrays are built.
export function grassSampler(doc,blocked,parks=[]){
 const {half,step,heights,frontier}=doc,south=doc.south??half,stride=Math.round(2*half/step)+1;
 const clearance=blocked.clearance;
 const lawns=parks.map(([[x,,z],[w,,d]])=>({x,z,right:x+w,end:z+d}));
 const lakes=(doc.lakes||[]).map(l=>({...l,dx:1/(l.rx+EDGE),dz:1/(l.rz+EDGE)}));
 const shore=frontier?.shore,river=frontier?.river;
 const beachStart=shore?.length?shore.reduce((min,p)=>Math.min(min,p[1]),Infinity)-8.5:Infinity;
 const riverStart=river?.length?river.reduce((min,p)=>Math.min(min,p[1]-p[2]),Infinity)-2.5:Infinity;
 const riverEnd=river?.length?river.reduce((max,p)=>Math.max(max,p[1]+p[2]),-Infinity)+2.5:-Infinity;
 // Reserve the dry beach plus a small buffer on the banks. Lakes and
 // rivers occupy only the low part of their terrain footprints.
 function wet(x,y,z){
  if(x>=beachStart&&x>=frontierLine(shore,z)-8.5)return true;
  if(z>=riverStart&&z<=riverEnd&&y<=frontier.level+.18&&Math.abs(z-frontierLine(river,x))<=frontierLine(river,x,2)+2.5)return true;
  for(let i=0;i<lakes.length;i++){
   const l=lakes[i];if(y>l.level+.18)continue;
   const dx=(x-l.x)*l.dx,dz=(z-l.z)*l.dz;
   if(dx*dx+dz*dz<=1)return true;
  }
  return false;
 }
 return (tileX,tileZ,target,colors,scale)=>{
  let count=0;
  const sites=cells.get(scale),x0=tileX*20*scale,z0=tileZ*20*scale;
  for(let n=0;n<sites.length;n+=2){
   // Shuffle *within* a world block so the longer-lived roots don't form
   // rows. Tile recycling, new paths and camera motion never reseed a plant.
   let a0=x0+sites[n],b0=z0+sites[n+1];
   // Pass one of each four 48 m plants to the outermost batch. Shuffle
   // the selected quadrant without moving any of the original roots.
   if(scale>=4){
    const quadrant=mix((a0>>3)+(b0>>3)*65536+101);
    a0^=quadrant&4;b0^=(quadrant>>>1)&4;
   }
   const shuffle=mix((a0>>2)+(b0>>2)*65536);
   const i=a0^(shuffle&3),j=b0^((shuffle>>>2)&3);
   const bits=mix(i+j*65536);
   // Query the exact Float32 position the GPU will draw at path edges.
   const x=Math.fround((i+.16+(bits&255)*(.68/256))*CELL);
   const z=Math.fround((j+.16+((bits>>>8)&255)*(.68/256))*CELL);
   if(x<EDGE-half||x>half-EDGE||z<EDGE-half||z>south-EDGE)continue;
   const gap=clearance?clearance(x,z):blocked(x,z)?0:Infinity;
   if(!gap)continue;
   const patch=.5*(Math.sin(.71*x+.39*z)+Math.cos(.67*z-.28*x));
   // Same diagonal as terrainHeight. Recover both derivatives from the
   // triangle under the root so all three planes follow its slope.
   const u=(x+half)/step,v=(z+half)/step,a=Math.floor(u),b=Math.floor(v),k=b*stride+a;
   const f=u-a,g=v-b,lo=f+g<=1;
   const base=heights[lo?k:k+stride+1],sign=lo?1:-1;
   const dx=sign*(heights[lo?k+1:k+stride]-base),dz=sign*(heights[lo?k+stride:k+1]-base);
   let y=(base+dx*(lo?f:f-1)+dz*(lo?g:g-1))*.01,gx=dx/(100*step),gz=dz/(100*step);
   for(let p=0;p<lawns.length;p++){
    const lawn=lawns[p];
    if(x>=lawn.x&&x<=lawn.right&&z>=lawn.z&&z<=lawn.end){
     // PublicParks builds its .025 m slab at y=.025.
     y=.0375;gx=gz=0;break;
    }
   }
   if(wet(x,y,z))continue;
   const slope=Math.sqrt(gx*gx+gz*gz);
   if(slope>.44||(slope-.32)*1.6+Math.max(0,y-12)*.065>.38)continue;
   const style=mix(bits^0x51f15e);
   // Mowed edges grade into full-height tufts over an irregular strip.
   // Narrow the very first rows as well. Half a card, its .40 lean and
   // maximum wind sway fit in a radius of .83 times the instance width.
   let width=.34+(style&255)*(.12/255),height=.14+.018*patch+((style>>>8)&255)*(.06/255),tint=1;
   if(gap<1.6){
    const t=Math.min(1,gap/(1.13+.28*patch+.18*(style>>>24)/255));
    const grown=t*t*(3-2*t);
    width=Math.min(width,(gap-.008)/.83);
    height*=.22+.78*grown;
    tint=.59+.41*grown;
   }
   const yaw=((bits>>>16)&255)*(Math.PI/128),c=Math.cos(yaw)*width,s=Math.sin(yaw)*width;
   const m=count*16,t=count*3;
   target[m]=c;target[m+1]=gx*c-gz*s;target[m+2]=-s;target[m+3]=0;
   target[m+4]=0;target[m+5]=height;target[m+6]=0;target[m+7]=0;
   target[m+8]=s;target[m+9]=gx*s+gz*c;target[m+10]=c;target[m+11]=0;
   target[m+12]=x;target[m+13]=y;target[m+14]=z;target[m+15]=1;
   const clump=Math.sin(4.7*x+patch*4+1.6*z)*Math.cos(3.9*z-2.7*x);
   const shade=tint*(.84+.15*patch+.26*clump+(style>>>24)*(.20/255)),warm=((style>>>16)&255)*(.13/255);
   colors[t]=shade*(.68+warm);colors[t+1]=shade*1.32;colors[t+2]=shade*(.55-warm);
   count++;
  }
  return count;
 };
}
