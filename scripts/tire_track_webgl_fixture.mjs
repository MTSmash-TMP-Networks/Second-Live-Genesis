// Test the production tire decal shader against the actual road elevations.
// The fixture uses synthetic flat ground only, no optional downloaded assets.
import * as THREE from 'three';
import {BrakeTrails} from '../web/engine/free_traffic.js';
function require(ok,msg){if(!ok)throw Error(msg);}
function run(){
 const renderer=new THREE.WebGLRenderer({antialias:false,preserveDrawingBuffer:true});
 renderer.setSize(128,128);renderer.setPixelRatio(1);
 renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.NoToneMapping;
 renderer.debug.onShaderError=(gl,program,vertex,fragment)=>{throw Error('Tire shader: '+gl.getProgramInfoLog(program)+' '+gl.getShaderInfoLog(vertex)+' '+gl.getShaderInfoLog(fragment));};
 document.body.append(renderer.domElement);
 const scene=new THREE.Scene(),camera=new THREE.OrthographicCamera(-2,2,2,-2,.1,10);
 camera.position.set(0,4,0);camera.up.set(0,0,-1);camera.lookAt(0,0,0);
 const ground=new THREE.MeshBasicMaterial({color:0xb0b0b0}),geo=new THREE.PlaneGeometry(1.9,3.8);
 for(const [x,y] of [[-1,.085],[1,.065]]){
  const mesh=new THREE.Mesh(geo,ground);mesh.rotation.x=-Math.PI/2;mesh.position.set(x,y,0);scene.add(mesh);
 }
 const terrain={half:2,step:2,heights:Array(9).fill(0),lakes:[]},gl=renderer.getContext();
 const read=()=>{renderer.render(scene,camera);const out=[];for(const x of [32,96]){
  const pixel=new Uint8Array(4);gl.readPixels(x,64,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);out.push(Array.from(pixel.slice(0,3)));
 }require(gl.getError()===gl.NO_ERROR,'WebGL pixel read error');return out;};
 const baseline=read(),marks=new BrakeTrails(scene,8);
 require(marks.emit([-1,-1],[-1,1],terrain,.5,1,'asphalt'),'asphalt strip missing');
 require(marks.emit([1,-1],[1,1],terrain,.5,1,'dirt'),'dirt strip missing');
 const visible=read();
 require(visible[0][0]<baseline[0][0]-10,'asphalt decal is hidden under its road mesh');
 require(visible[1][0]<baseline[1][0]-4,'soil decal is hidden under its trail mesh');
 require(visible[1][0]>visible[1][2]+4,'soil decal is not brown');
 require(visible[0][0]>visible[0][2]-5&&Math.abs(visible[0][0]-visible[0][2])<8,'asphalt decal not neutral');
 marks.clock.value=50;
 const faded=read();
 require(faded.every((p,i)=>p.every((v,j)=>Math.abs(v-baseline[i][j])<=2)),'expired decals remain visible');
 marks.dispose();geo.dispose();ground.dispose();renderer.dispose();
 return {baseline,visible,faded};
}
try{globalThis.__tireTrackResult={ok:true,...run()};}catch(error){globalThis.__tireTrackResult={ok:false,error:String(error?.stack||error)};}
