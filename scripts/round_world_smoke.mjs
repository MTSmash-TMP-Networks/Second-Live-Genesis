import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const fixture=JSON.parse(execFileSync(process.env.PYTHON||'python3',['-c',`
import json
from frontier import SITES,solids
from village_structure import prism_ray
from harbor_fracture import round_breach,fragments
row=next(p for p in solids({'sites':{'base':SITES['base']},'bridge':{'parts':[]}}) if ':radar:' in p['id'])
point=[51,3,130+prism_ray([51,3,130],[0,0,1],row,10)]
cuts=round_breach(row['bounds'],point,130,[],row['roundProfile'])
rows=list(fragments(row,cuts))
probes=[]
for y in (1,2.1,3,4,5,6.6,7.9):
    for dx in (-2.5,-1.7,-.5,0,.5,1.7,2.5):
        for o,d in (([51+dx,y,130],[0,0,1]),([46,y,135+dx],[1,0,0])):
            t=min(prism_ray(o,d,p,15) for p in rows)
            probes.append([o,d,t if t<float('inf') else None])
print(json.dumps(dict(id=row['id'],profile=row['roundProfile'],point=point,cuts=cuts,probes=probes)))
`],{encoding:'utf8'}));
const bundle=await build({stdin:{resolveDir:process.cwd(),contents:`
import * as THREE from 'three';
import {CurvedImpacts,curvedImpact,meshSources} from './web/engine/curved_impact.js';
import {buildHarbor} from './web/engine/harbor.js';
import {PublicParks} from './web/engine/public_parks.js';
import {createFrontierSites} from './web/engine/frontier_sites.js';
import {frontierSolids} from './web/engine/flight.js';
import {villagePrismRay} from './web/engine/village_damage.js';
import {createSiteVehicles} from './web/engine/site_vehicles.js';
import {stepFractures} from './web/engine/structure_fracture.js';
import sites from './web/engine/frontier_sites.json';
import layout from './web/engine/harbor_layout.json';
window.run=async fixture=>{
 const check=(v,m)=>{if(!v)throw Error(m);};
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(54,1.5,.1,260);
 const renderer=new THREE.WebGLRenderer();renderer.setSize(300,200);
 scene.add(new THREE.HemisphereLight(0xfffcfb,0xd4e7ef,1.5));
 function draw(x,y,z){camera.position.set(x,y,z);camera.lookAt(x,y,z+1);renderer.render(scene,camera);}
 const key=fixture.id,record={point:fixture.point,cuts:fixture.cuts};
 const coast=createFrontierSites({base:sites.base});scene.add(coast);coast.userData.setDamage({});
 draw(51,3,126);const memory=renderer.info.memory.geometries;
 coast.userData.setDamage({[key]:59},{[key]:record});
 const rows=frontierSolids({sites:{base:sites.base},bridge:{parts:[]}},{[key]:59},{[key]:record});
 const radar=rows.find(p=>p.id===key);
 for(const [origin,direction,dist] of fixture.probes){
  const found=villagePrismRay(origin,direction,radar,15)?.dist??Infinity;
  check(dist===null?found===Infinity:Math.abs(found-dist)<1e-5,'radar ray parity');
 }
 const cap=coast.getObjectByName('Freigelegte Wand '+key);
 check(cap?.geometry.attributes.position.count>0,'radar cut cap');
 const p=cap.geometry.attributes.position;
 for(let i=0;i<p.count;i++){
  const y=p.getY(i),rad=Math.hypot(p.getX(i)-51,p.getZ(i)-135);
  const max=Math.max(0,...fixture.profile.roundBands.filter(b=>y>=b[0]-.00002&&y<=b[2]+.00002).map(b=>b[1]+(b[3]-b[1])*(y-b[0])/(b[2]-b[0])));
  check(rad<=max+.0002,'radar rectangular overhang');
 }
 draw(51,3,126);coast.userData.setDamage({});
 stepFractures(scene,Infinity);draw(51,3,126);
 check(!coast.getObjectByName('Freigelegte Wand '+key),'radar repair');
 check(renderer.info.memory.geometries===memory,'radar geometry leak');
 coast.userData.clearDamage();coast.removeFromParent();

 // On a rotated, scaled original mesh, newly generated positions must lie
 // on the target triangles, not float on a billboard in front of them.
 const target=new THREE.Group(),source=new THREE.InstancedMesh(new THREE.CylinderGeometry(.3,.3,1,24),new THREE.MeshStandardMaterial(),2);
 const matrix=new THREE.Matrix4();source.setMatrixAt(0,matrix.makeTranslation(0,.5,0));source.setMatrixAt(1,matrix.makeTranslation(4,.5,0));target.add(source);scene.add(target);
 const scars=new CurvedImpacts(),impact={point:[4,.5,.3],cuts:[]};
 scars.set('other',target,[{mesh:source,instance:1}],impact,70,.15);
 let scar=target.getObjectByName('Oberflächentreffer');check(scar,'cylinder local patch');
 const positions=scar.geometry.attributes.position;
 for(let i=0;i<positions.count;i++){
  const x=positions.getX(i)-4,z=positions.getZ(i),r=Math.hypot(x,z);
  check(r<.30001&&r>.29&&z>.1,'decal not on actual cylinder');
 }
 scars.set('other',target,[{mesh:source,instance:1}],structuredClone(impact),70,.15);
 check(scar===target.getObjectByName('Oberflächentreffer'),'unchanged update regenerated patch');
 scars.set('other',target,[{mesh:source,instance:1}],null,100,.15);check(!scar.parent,'repair leaves decal');
 const rotated=new THREE.Mesh(new THREE.CylinderGeometry(.4,.26,2,24),new THREE.MeshStandardMaterial());rotated.rotation.x=Math.PI/2;rotated.position.set(6,1,0);target.add(rotated);
 scar=curvedImpact(target,meshSources(rotated),{point:[6.34,1,0],cuts:[]},60,.2);
 check(scar?.parent===rotated,'rotating barrel attachment');
 scar.removeFromParent();scar.geometry.dispose();
 target.removeFromParent();

 // Harbor fallback (no private prop assets in CI) and real curved GLB canopy.
 const city=buildHarbor(layout);scene.add(city);city.userData.update(1,{x:-7,y:2,z:248},{radius:125});
 const bin='harbor-street:5',hit={point:[-7,.5,255.155],cuts:[]};
 city.userData.setDamage({[bin]:70},{[bin]:hit});
 scar=city.getObjectByName('Oberflächentreffer');check(scar,'harbor bin impact');
 draw(-7,1,249);
 city.userData.setDamage({});check(!scar.parent,'harbor repair');
 city.userData.dispose();city.removeFromParent();

 const root=new THREE.Group(),parks=new PublicParks(root,{value:0});scene.add(root);
 const id='beach-east:umbrella-0',part={id,type:'umbrella',bounds:[[-.06,0,-.06],[.12,2.38,.12]],hp:100,color:0};
 parks.set([{kind:'beach',paths:[],colliders:[part]}]);
 parks.setDamage({[id]:58},{[id]:{point:[.79,2.04,0],cuts:[]}});
 // A hit received before the model arrives waits for its real surface.
 check(!root.children[0].children.length&&!root.getObjectByName('Oberflächentreffer'),'temporary umbrella or impact');
 await parks.beachReady;
 scar=root.getObjectByName('Oberflächentreffer');check(scar,'native canvas impact');
 const native=root.getObjectByName('beach-umbrella');check(native,'GLB missing');
 draw(0,2,-4);
 const count=()=>{let n=0;root.traverse(o=>{if(o.name==='Oberflächentreffer')n++;});return n;};
 check(count()===1,'duplicate umbrella impact');
 parks.setDamage({[id]:0},{});check(count()===0,'destroyed umbrella ghost patch');
 parks.setDamage({},{});check(count()===0,'repaired umbrella ghost patch');
 parks.set([]);
 check(!renderer.getContext().isContextLost()&&renderer.getContext().getError()===0,'WebGL');
 renderer.dispose();return {radarProbes:fixture.probes.length,radarCoreVertices:p.count,cylinderPatchVertices:positions.count};
};
`},write:false,bundle:true,platform:'browser',format:'iife'});
const browser=await chromium.launch({executablePath:process.env.SECOND_LIVE_BROWSER_PATH||undefined,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
 const page=await browser.newPage(),errors=[];
 await page.route('http://localhost/**',r=>new URL(r.request().url()).pathname==='/'?
  r.fulfill({contentType:'text/html',body:'<!doctype html>'}):r.fulfill({path:resolve('optional-beach/umbrella.glb')}));
 await page.goto('http://localhost/');
 page.on('pageerror',err=>errors.push(String(err)));
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.addScriptTag({content:bundle.outputFiles[0].text});
 const stats=await page.evaluate(f=>window.run(f),fixture);
 assert.deepEqual(errors,[]);
 console.log('Round world WebGL, radar parity, local impact, LOD, repair',stats);
}finally{await browser.close();}
