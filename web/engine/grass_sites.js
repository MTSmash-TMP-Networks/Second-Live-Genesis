import {frontierLine} from './world_collision_math.js';

// 20 × 20 jittered roots in a 4 m tile. The widest tuft reaches .47 × .55 m
// plus .035 m of wind. The clearance grid already pads roads and obstacles.
const EDGE=.30,CELL=.2;
function mix(n){
 n=Math.imul(n^(n>>>16),0x7feb352d);
 n=Math.imul(n^(n>>>15),0x846ca68b);
 return n^(n>>>16);
}

// Write world-space matrices and linear tints straight into the tile's
// reusable instance buffers. No scene objects or per-tuft arrays are built.
export function grassSampler(doc,blocked,parks=[]){
 const {half,step,heights,frontier}=doc,south=doc.south??half,stride=Math.round(2*half/step)+1;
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
 return (tileX,tileZ,target,colors)=>{
  let count=0;
  const seed=mix(tileX+tileZ*65536);
  for(let j=0;j<20;j++)for(let i=0;i<20;i++){
   // Address randomness by cell. Clearing a single path never changes
   // the positions, sizes or colors of the surrounding blades.
   const bits=mix(seed+20*j+i);
   // Query the exact Float32 position the GPU will draw at path edges.
   const x=Math.fround(tileX*4+(i+.1+(bits&255)*(.8/256))*CELL);
   const z=Math.fround(tileZ*4+(j+.1+((bits>>>8)&255)*(.8/256))*CELL);
   if(x<EDGE-half||x>half-EDGE||z<EDGE-half||z>south-EDGE||blocked(x,z))continue;
   const patch=.5*(Math.sin(.71*x+.39*z)+Math.cos(.67*z-.28*x));
   if((bits>>>24)>245+Math.min(0,patch+.52)*295)continue;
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
   const width=.27+(style&255)*(.20/255),height=.08+((style>>>8)&255)*(.11/255);
   const yaw=((bits>>>16)&255)*(Math.PI/128),c=Math.cos(yaw)*width,s=Math.sin(yaw)*width;
   const m=count*16,t=count*3;
   target[m]=c;target[m+1]=gx*c-gz*s;target[m+2]=-s;target[m+3]=0;
   target[m+4]=0;target[m+5]=height;target[m+6]=0;target[m+7]=0;
   target[m+8]=s;target[m+9]=gx*s+gz*c;target[m+10]=c;target[m+11]=0;
   target[m+12]=x;target[m+13]=y;target[m+14]=z;target[m+15]=1;
   const shade=.83+.06*patch+(style>>>24)*(.15/255),warm=((style>>>16)&255)*(.09/255);
   colors[t]=shade*(.94+warm);colors[t+1]=shade;colors[t+2]=shade*(.97-warm);
   count++;
  }
  return count;
 };
}
