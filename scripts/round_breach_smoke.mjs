// Server/collision and WebGL regression for a cut in the tapered lookout.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const fixture=JSON.parse(execFileSync(process.env.PYTHON||'python3',['-c',`
import json
from frontier import ENGINE,harbor_solids
from harbor_fracture import round_breach,fragments
from village_structure import prism_ray
from world_damage import envelope
layout=json.loads((ENGINE/'harbor_layout.json').read_text('utf8'))
i,site=next((i,b) for i,b in enumerate(layout['buildings']) if b.get('roundBands'))
key='harbor:'+str(i)
rows=[r for r in harbor_solids(layout) if r.get('roundTower')]
x,z=site['x'],site['z']
cuts=[]
stages=[]
for origin,direction in (([x,20,z-15],[0,0,1]),([x-15,47,z],[1,0,0])):
    distance=min(prism_ray(origin,direction,p,50) for p in rows)
    point=[a+b*distance for a,b in zip(origin,direction)]
    cuts=round_breach(envelope(rows),point,130,cuts,site)
    active=[r for p in rows for r in fragments(p,cuts)]
    probes=[]
    for y in (1.5,19,20,21,32,43,47,51,59,68):
        for dx in (-8,-3,-1,0,1,3,8):
            for o,v in (([x+dx,y,z-15],[0,0,1]),([x-15,y,z+dx],[1,0,0])):
                t=min(prism_ray(o,v,p,40) for p in active)
                probes.append([o,v,t if t<float('inf') else None])
    stages.append(dict(point=point,cuts=cuts,probes=probes))
print(json.dumps(dict(layout=layout,key=key,stages=stages)))
`],{encoding:'utf8'}));
const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
import * as THREE from 'three';
import {buildHarbor,harborSolids} from './web/engine/harbor.js';
import {villagePrismRay} from './web/engine/village_damage.js';
window.run=(fixture)=>{
 const {layout,key,stages}=fixture,site=layout.buildings.find(b=>b.roundBands);
 const check=(ok,message)=>{if(!ok)throw Error(message);};
 const city=buildHarbor(layout),scene=new THREE.Scene();
 scene.add(city,new THREE.HemisphereLight(0xfffaff,0xccc6c0,2));
 const sun=new THREE.DirectionalLight(0xfff5dc,2);sun.position.set(-20,80,40);scene.add(sun);
 const camera=new THREE.PerspectiveCamera(54,800/500,.1,450);
 camera.position.set(site.x-3,13,site.z-17);camera.lookAt(site.x,20,site.z);
 const renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
 renderer.setSize(800,500);renderer.setClearColor(0xa6c9e6);
 city.userData.update(1,camera.position,{radius:125});
 city.userData.setDamage({});
 const draw=()=>renderer.render(scene,camera);
 draw();const memory=renderer.info.memory.geometries;
 let probes=0,vertices=0;
 for(const [i,record] of stages.entries()){
  city.userData.setDamage({[key]:59-41*i},{[key]:record});
  const rows=harborSolids(layout,{},{[key]:record}).filter(p=>p.roundTower);
  for(const [origin,direction,dist] of record.probes){
   const actual=Math.min(...rows.map(p=>villagePrismRay(origin,direction,p,40)?.dist??Infinity));
   check(dist===null?actual===Infinity:Math.abs(actual-dist)<.00001,'round collision mismatch '+JSON.stringify([origin,direction,dist,actual]));
   probes++;
  }
  const cap=city.getObjectByName('Freigelegte Wand '+key);
  check(cap,'missing physical cut surface');
  const pos=cap.geometry.attributes.position;
  check(pos.count>0&&pos.count<100000,'cap mesh budget');
  vertices=pos.count;
  for(let j=0;j<pos.count;j++){
   const y=pos.getY(j),r=Math.hypot(pos.getX(j)-site.x,pos.getZ(j)-site.z);
   const max=Math.max(0,...site.roundBands.filter(b=>y>=b[0]-.00002&&y<=b[2]+.00002)
    .map(b=>b[1]+(b[3]-b[1])*(y-b[0])/(b[2]-b[0])));
   // No rectangular back walls may protrude past the true round profile.
   check(r<=max+.0002,'cap outside round shell '+JSON.stringify([y,r,max]));
  }
  draw();
  check(!renderer.getContext().isContextLost()&&renderer.getContext().getError()===0,'WebGL');
  if(i===0)window.preview=renderer.domElement.toDataURL('image/png').split(',')[1];
 }
 city.userData.setDamage({});draw();
 check(!city.getObjectByName('Freigelegte Wand '+key),'repair did not remove cut');
 check(renderer.info.memory.geometries===memory,'geometry leaked on repair');
 city.userData.dispose();renderer.dispose();
 return {probes,vertices};
};
`},write:false,bundle:true,platform:'browser',format:'iife'});
const browser=await chromium.launch({executablePath:process.env.SECOND_LIVE_BROWSER_PATH,
 args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
 const page=await browser.newPage(),errors=[];
 page.on('pageerror',err=>errors.push(String(err)));
 await page.addScriptTag({content:bundle.outputFiles[0].text});
 const stats=await page.evaluate(f=>window.run(f),fixture);
 assert.deepEqual(errors,[]);
 console.log('Round tower WebGL, cap envelope, collision parity and repair',stats);
 if(process.env.ROUND_PREVIEW){
  const fs=await import('node:fs/promises');
  await fs.writeFile(process.env.ROUND_PREVIEW,Buffer.from(await page.evaluate(()=>window.preview),'base64'));
 }
}finally{await browser.close();}
