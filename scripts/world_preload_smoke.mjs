import assert from 'node:assert/strict';
import {mock} from 'node:test';
import {readFileSync,existsSync} from 'node:fs';
import {basename} from 'node:path';
const source=name=>{
 for(const path of [new URL('../web/'+name,import.meta.url),new URL('./'+name,import.meta.url),new URL('./'+basename(name),import.meta.url)])if(existsSync(path))return readFileSync(path,'utf8');
 throw Error('Missing fixture source '+name);
};
const moduleSource=source('world-preload.js');
const {WorldPreloader,DownloadConcurrency,foregroundPreloadOptions,foregroundGraphicsOptions,worldAssetNeeds,buildWorldAssetPlan,backgroundAssetPlan,backgroundAllowed,localAssetURL,nextPaint,checkAbort,abortError,fetchWorldPreparation,fetchHotelPreview,fetchWorldEntry}=await import('data:text/javascript;base64,'+Buffer.from(moduleSource).toString('base64'));
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const pauseTurn=()=>new Promise(resolve=>setImmediate(resolve));
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

// Read-only entry preparation: distinguish slow progressing transfers from
// stalled headers/body, preserve cancel and HTTP authorization errors.
{
 const payload={spawn:[0,0,146],terrain:{name:'Gelände'},scenery:[],blocks:[],vehicles:[]};
 const bytes=new TextEncoder().encode(JSON.stringify(payload)),reports=[];
 const received=await fetchWorldPreparation({lease:'hall',headers:{'X-Test':'kept'},inactivityMs:100,totalMs:1000,
  onProgress:p=>reports.push(p),fetcher:async(url,options)=>{
   assert.equal(url,'/api/free-world/prepare');assert.equal(options.method,'POST');
   assert.equal(options.cache,'no-store');assert.equal(options.credentials,'same-origin');
   assert.equal(options.headers['X-Test'],'kept');assert.deepEqual(JSON.parse(options.body),{lease:'hall'});
   return new Response(new ReadableStream({start(c){
    let cursor=0;const timer=setInterval(()=>{c.enqueue(bytes.slice(cursor,cursor+1));cursor++;if(cursor===5){clearInterval(timer);c.enqueue(bytes.slice(cursor));c.close();}},32);
   }}),{headers:{'Content-Encoding':'gzip','Content-Length':'10'}});
  }});
 assert.deepEqual(received,payload);assert.ok(reports.length);assert.equal(reports[0].ratio,undefined);
 const stall=(_url,{signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(abortError()),{once:true}));
 await assert.rejects(fetchWorldPreparation({fetcher:stall,inactivityMs:20,totalMs:500}),/Server liefert noch keine Weltdaten/);
 let cancelled=false;
 await assert.rejects(fetchWorldPreparation({inactivityMs:20,totalMs:500,fetcher:async()=>new Response(new ReadableStream({start(c){c.enqueue(bytes.slice(0,5));},cancel(){cancelled=true;}}))}),/Übertragung der Weltdaten steht still/);
 assert.equal(cancelled,true);
 const cancel=new AbortController(),pending=fetchWorldPreparation({fetcher:stall,signal:cancel.signal});cancel.abort();
 await assert.rejects(pending,e=>e.name==='AbortError');
 await assert.rejects(fetchWorldPreparation({fetcher:stall,inactivityMs:500,totalMs:20}),/Zeitlimit erreicht/);
 for(const status of [401,409,503])await assert.rejects(fetchWorldPreparation({fetcher:async()=>new Response(JSON.stringify({error:'Test'}),{status})}),e=>e.status===status&&e.message==='Test');
 await assert.rejects(fetchWorldPreparation({fetcher:async()=>new Response('<html>proxy error</html>',{status:502})}),e=>e.status===502);
 await assert.rejects(fetchWorldPreparation({fetcher:async()=>new Response('{}')}),/Ungültige Weltvorbereitung/);
 // Only incoming world bytes extend the idle timer. Four real chunks at
 // 35-second intervals must cross the former two-minute wall deadline.
 mock.timers.enable({apis:['setTimeout']});
 try{
  let stream;
  const body=new ReadableStream({start(c){stream=c;}});
  const slow=fetchWorldPreparation({fetcher:async()=>new Response(body)});
  await pauseTurn();
  for(let i=0;i<4;i++){
   mock.timers.tick(35000);
   stream.enqueue(bytes.slice(i*10,i===3?undefined:(i+1)*10));
   await pauseTurn();
  }
  stream.close();
  assert.deepEqual(await slow,payload);
  const pendingPreview=assert.rejects(fetchHotelPreview({fetcher:stall,inactivityMs:150000}),/Fenstervorschau: Zeitlimit/);
  const pendingEntry=assert.rejects(fetchWorldEntry({lease:'hall',fetcher:stall,inactivityMs:150000}),/Weltbeitritt: Zeitlimit/);
  mock.timers.tick(120000);
  await Promise.all([pendingPreview,pendingEntry]);
 }finally{mock.timers.reset();}
 const compact={assetPlan:true,spawn:payload.spawn,terrain:{harbor:{models:[]}},scenery:[],vehicles:[]};
 const reply=value=>async()=>new Response(JSON.stringify(value));
 assert.deepEqual(await fetchWorldPreparation({assetPlan:true,lease:'hall',fetcher:async(_,opts)=>{
  assert.deepEqual(JSON.parse(opts.body),{lease:'hall',assetPlan:true});
  return new Response(JSON.stringify(compact));
 }}),compact);
 assert.deepEqual(await fetchWorldPreparation({assetPlan:true,fetcher:reply(payload)}),payload,'older servers can return full snapshots');
 await assert.rejects(fetchWorldPreparation({fetcher:reply(compact)}),/Ungültige Weltvorbereitung/);
 let oversizedCancelled=false;
 await assert.rejects(fetchWorldPreparation({maxBytes:bytes.length-1,fetcher:async()=>new Response(new ReadableStream({
  start(c){c.enqueue(bytes.slice(0,10));c.enqueue(bytes.slice(10));},cancel(){oversizedCancelled=true;}
 }),{headers:{'Content-Encoding':'gzip','Content-Length':'10'}})}),/Antwort zu groß/);
 assert.equal(oversizedCancelled,true);
 const buffered=async()=>({ok:true,arrayBuffer:async()=>bytes.buffer});
 assert.deepEqual(await fetchWorldPreparation({fetcher:buffered}),payload);
 await assert.rejects(fetchWorldPreparation({maxBytes:1,fetcher:buffered}),/Antwort zu groß/);
 await assert.rejects(fetchWorldPreparation({maxBytes:1,fetcher:async()=>new Response('denied',{status:409})}),e=>e.status===409);
 const preview={revision:3,terrain:payload.terrain,vehicles:[],npcs:[]};
 assert.deepEqual(await fetchHotelPreview({revision:2,fetcher:async(url,options)=>{
  assert.equal(url,'/api/hotel/preview');assert.equal(options.priority,'low');assert.deepEqual(JSON.parse(options.body),{revision:2});
  return new Response(JSON.stringify(preview));
 }}),preview);
 await assert.rejects(fetchHotelPreview({fetcher:stall,inactivityMs:20,totalMs:500}),/Server liefert noch keine Weltdaten/);
}

// A committed world entry is never retried, even when the subsequent
// compressed snapshot is slow, malformed or disconnected.
{
 const ack={entryProtocol:'deferred-v1',lease:'world'},full={position:[0,0,146],revision:7,terrain:{},sceneCollision:{epoch:9},scenery:[],blocks:[],vehicles:[]};
 const calls=[],reports=[];
 const result=await fetchWorldEntry({lease:'hall',inactivityMs:100,totalMs:1000,headers:{'X-Test':'kept'},onProgress:p=>reports.push(p),
  fetcher:async(url,options)=>{
   assert.equal(url,'/api/free-world');assert.equal(options.headers['X-Test'],'kept');
   calls.push(JSON.parse(options.body));
   if(calls.length===1)return new Response(JSON.stringify(ack));
   const bytes=new TextEncoder().encode(JSON.stringify(full));
   return new Response(new ReadableStream({start(c){
    let cursor=0;const timer=setInterval(()=>{c.enqueue(bytes.slice(cursor,cursor+1));cursor++;if(cursor===5){clearInterval(timer);c.enqueue(bytes.slice(cursor));c.close();}},32);
   }}),{headers:{'Content-Encoding':'gzip','Content-Length':'10'}});
  }});
 assert.deepEqual(result,{...full,lease:'world'});
 assert.deepEqual(calls,[{action:'enter',lease:'hall',entryProtocol:'deferred-v1'},{action:'observe',lease:'world',revision:-1,sceneEpoch:-1,initialEntry:true}]);
 assert.ok(reports.some(p=>p.phase.includes('Spielsitzung bestätigt')));
 let count=0;
 assert.deepEqual(await fetchWorldEntry({lease:'hall',fetcher:async()=>{count++;return new Response(JSON.stringify({...full,lease:'old'}));}}),{...full,lease:'old'});
 assert.equal(count,1,'legacy servers return their full snapshot in one request');
 for(const status of [409,503]){
  count=0;
  await assert.rejects(fetchWorldEntry({lease:'hall',fetcher:async()=>++count===1?new Response(JSON.stringify(ack)):new Response(JSON.stringify({error:'snapshot failed'}),{status})}),e=>e.entryCommitted===true&&e.status===status);
  assert.equal(count,2,'never repeat enter after acknowledgement');
 }
 count=0;
 await assert.rejects(fetchWorldEntry({lease:'hall',fetcher:async()=>{count++;throw Error('lost ACK');}}),/lost ACK/);
 assert.equal(count,1);
 // Exercise the actual transport routing with an initialized worker mock.
 const transportSource=source('free-world-transport.js')
  .replace("import {WorldSocketClient} from './world-socket.js';",'class WorldSocketClient{}')
  .replace("import {fetchWorldEntry} from './world-preload.js';","import {fetchWorldEntry} from 'data:text/javascript;base64,"+Buffer.from(moduleSource).toString('base64')+"';");
 const {WorldTransport}=await import('data:text/javascript;base64,'+Buffer.from(transportSource).toString('base64'));
 const transport=new WorldTransport();transport.start=()=>{throw Error('entry blocked by realtime worker');};
 const originalFetch=globalThis.fetch;
 try{
  let requests=0;globalThis.fetch=async()=>new Response(JSON.stringify(++requests===1?ack:full));
  assert.deepEqual(await transport.request({action:'enter',lease:'hall'}),{...full,lease:'world'});
  assert.equal(requests,2);assert.equal(transport.mode,'HTTP · Weltbeitritt');
 }finally{globalThis.fetch=originalFetch;}
}

const shuttle={id:'bus-1',publicBus:true,kind:'suv',assetModel:'city-shuttle',position:[0,0,145]};
const snapshot={spawn:[0,0,146],serviceStation:{origin:[12,0,135],parts:[{bounds:[[10,0,130],[14,6,16]]}]},hospital:{origin:[100,0,0],parts:[]},
 towTruck:{position:[14,0,138]},ambulance:{position:[100,0,0]},villageRoads:[{}],trafficSignals:[{arms:[{position:[0,0,125]}]}],
 scenery:[{modelKey:'house-a',bounds:[[10,0,120],[12,8,12]]},{modelKey:'shop-b',bounds:[[100,0,-100],[12,8,12]]}],
 vehicles:[shuttle,{kind:'road-truck',assetModel:'road-truck',position:[1,0,145]},{kind:'fire-engine',assetModel:'fire-engine',fireEngine:true,position:[1,0,145]},{kind:'taxi',position:[8,0,135]},{kind:'sedan',assetModel:'luxury-sedan',position:[-10,0,126]},{kind:'suv',position:[120,0,-100]}]};
const records=keys=>keys.map((key,i)=>({file:key+'-png.glb',bytes:10+i,sha256:'f'.repeat(64)}));
const manifests={service:{files:records(['fuel','workshop','tow-truck'])},world:{files:records(['house-a','street-lamp','traffic-light'])},vehicles:{files:[{file:'taxi-lod0-png.glb',bytes:15}]},premium:{files:[{file:'luxury-sedan-lod0-png.glb',bytes:16}]},nature:{textures:{grass:{color:'/assets/polyhaven/nature/grass.jpg'}},files:[{file:'nature/grass.jpg',bytes:17}]}};
const needs=worldAssetNeeds(snapshot),plan=buildWorldAssetPlan(snapshot,manifests);
assert.ok(!needs.cars.some(c=>c.model==='road-truck'),'native maintenance truck needs no external model');
assert.ok(!needs.cars.some(c=>c.model==='fire-engine'),'native fire truck needs no external model');
assert.ok(!needs.cars.some(c=>c.model==='city-shuttle'),'the built-in bus must not occupy a download slot');
{
 const position=shuttle.position;
 const vehicles=[shuttle,{kind:'tank',assetModel:'titan-x01',position},{kind:'tow-service',assetModel:'tow-truck',serviceMachine:true,position},
  {kind:'ambulance',assetModel:'ambulance',serviceMachine:true,position}];
 const service={files:records(['tow-truck','ambulance'])};
 const mixed={spawn:position,vehicles,towTruck:{position},ambulance:{position}};
 for(const options of [{},{publicRadius:125},{fullWorld:true}]){
  const assets=buildWorldAssetPlan(mixed,{service},options);
  assert.deepEqual(assets.map(a=>a.label),['tow-truck','ambulance']);
  assert.ok(assets.every(a=>a.url.includes('/service-models/')));
  const medical={silverado:{file:'silverado.glb',bytes:800,sha256:'f'.repeat(64)}};
  const override=buildWorldAssetPlan(mixed,{service:{...service,medical}},options);
  assert.ok(override.some(a=>a.url.endsWith('/silverado.glb?v=ffffffffffff')));
  assert.ok(!override.some(a=>a.url.includes('ambulance-png')));
 }
 assert.throws(()=>buildWorldAssetPlan({spawn:position,vehicles:[shuttle,{kind:'suv',assetModel:'luxury-suv',position}]},{}),
  /Fahrzeugmodell fehlt im Build: luxury-suv/);
}
// Drive-by originals are local, checksum versioned and deduplicated.
{
 const keys=['park-bench','park-lavender-clump','park-tulip-cluster','park-rowan','park-picnic-table','park-blue-hydrangea',
  'glass-bus-shelter','power-factory-hall','power-cooling-tower','power-substation'];
 const opts=foregroundPreloadOptions(),banks={world:{files:records(keys)}};
 const stop={kind:'transit-stop',platform:{shelter:[1,0,1]}};
 const ride={scenery:[stop,stop,...['west','east','country','central'].map(id=>({
  id:'park-'+id,kind:'park',colliders:id==='country'?[{type:'rowan'},{type:'picnic-table'}]:[{model:'park-bench'}]
 }))],terrain:{frontier:{sites:{power:{}}}}};
 const list=buildWorldAssetPlan(ride,banks,opts);
 assert.deepEqual(worldAssetNeeds(ride,foregroundGraphicsOptions()).world,[],
  'Do not wait for site models in the village status table');
 const compact={assetPlan:true,siteScenery:ride.scenery,powerSite:true};
 assert.deepEqual(buildWorldAssetPlan(compact,banks,opts),list);
 assert.deepEqual(buildWorldAssetPlan({...compact,powerSite:false},banks,opts),list.filter(r=>!r.label.startsWith('power-')));
 assert.deepEqual(list.map(r=>r.label).sort(),[...keys].sort());
 assert.ok(list.every(r=>r.url.startsWith('/assets/polyhaven/world-models/')));
 assert.equal(buildWorldAssetPlan({scenery:[stop]},banks,opts).length,1);
 assert.throws(()=>buildWorldAssetPlan(ride,{world:{files:[]}},opts),/Originalmodell fehlt/);
}
// Production plan includes remote static models, original NPC source bytes,
// the original vehicles and the pinned bus and beach URLs.
{
 const whole={...snapshot,scenery:[...snapshot.scenery,{kind:'house',modelKey:'house-b',bounds:[[900,0,800],[12,8,12]]},{kind:'beach',bounds:[[1200,0,1200],[30,1,50]]}]};
 const full={...manifests,service:{files:[...manifests.service.files,...records(['hospital','ambulance'])]},
  world:{files:[...manifests.world.files,...records(['house-b','shop-b','construction-frame','prop-shelf'])]},
  vehicles:{files:[...manifests.vehicles.files,{file:'suv-lod0-png.glb',bytes:18},{file:'taxi-lod1-png.glb',bytes:19},{file:'taxi-lod2-png.glb',bytes:20}]},
  avatars:{models:[{file:'ryan_smart.glb',size:13017120,sha:'a'.repeat(40)}]},playerAvatars:{models:[{file:'player-jason.glb',size:99,sha256:'a'.repeat(64)}]},
  npcOverrides:{models:[{file:'npc-01-aaaaaaaaaaaa.glb',size:77,sha256:'b'.repeat(64)}]}};
 const opts=foregroundPreloadOptions(),all=worldAssetNeeds(whole,opts),assets=buildWorldAssetPlan(whole,full,opts);
 assert.ok(all.world.includes('house-b'));
 for(const path of ['house-b-png.glb','construction-frame-png.glb','prop-shelf-png.glb','taxi-lod0-png.glb','suv-lod0-png.glb','school-bus.glb?v=59f9c1f65806','tiki-bar.glb?v=bae1973c678a','ryan_smart.glb?v=aaaaaaaaaaaaaaaa','player-jason.glb?v=aaaaaaaaaaaaaaaa','npc-01-aaaaaaaaaaaa.glb?v=bbbbbbbbbbbbbbbb'])
  assert.ok(assets.some(a=>a.url.includes(path)),path);
 assert.ok(!assets.some(a=>/\/vehicles\/.*-lod[12]-/.test(a.url)));
 assert.equal(assets.length,new Set(assets.map(a=>a.url)).size);
 // Stale scenery from a previous server must leave every plan unchanged,
 // even when an old manifest remains in a browser cache.
 const retired=['residence-deck','residence-terrace','residence-concept','football-field'];
 const stale={...whole,scenery:[...whole.scenery,...retired.map(modelKey=>({
  modelKey,kind:modelKey==='football-field'?'park':'house',bounds:[[0,0,146],[12,8,12]]}))]};
 for(const options of [{},{fullWorld:true},opts,foregroundGraphicsOptions()]){
  assert.deepEqual(worldAssetNeeds(stale,options),worldAssetNeeds(whole,options));
  assert.deepEqual(buildWorldAssetPlan(stale,{...full,residential:{files:records(retired)}},options),
   buildWorldAssetPlan(whole,full,options));
 }
}
// Production images no longer generate a legacy vehicles manifest. The
// standalone bus and TITAN files remain in that directory and the civilian
// fleet (including taxis) uses the separate premium manifest.
{
 const position=[0,0,146],vehicles=[shuttle,{kind:'tank',assetModel:'titan-x01',position},
  {kind:'taxi',assetModel:'luxury-suv',position},{kind:'sedan',assetModel:'grand-tourer',position:[900,0,800]}];
 const production={spawn:position,vehicles,scenery:[]},opts=foregroundPreloadOptions(),prefix='/assets/polyhaven/';
 const premium={files:records(['luxury-suv-lod0','luxury-suv-lod1','grand-tourer-lod0','grand-tourer-lod1'])};
 const byURL=new Map([[prefix+'nature/manifest.json',manifests.nature],[prefix+'premium-vehicles/manifest.json',premium],
  [prefix+'world-models/manifest.json',{files:[]}],
  [prefix+'vegetation/manifest.json',{models:{}}],['/engine/rocketbox_manifest.json',{models:[]}],['/engine/player_avatar_manifest.json',{models:[]}]]);
 const calls=[],loader=new WorldPreloader({fetcher:async url=>{
  calls.push(url);return byURL.has(url)?new Response(JSON.stringify(byURL.get(url))):new Response('Not found',{status:404});
 }});
 const assets=await loader.plan(production,opts);
 assert.ok(!calls.some(url=>url.startsWith(prefix+'residential/')));
 assert.ok(!calls.includes(prefix+'vehicles/manifest.json'),'Do not require the removed legacy manifest');
 for(const record of premium.files)assert.equal(assets.some(a=>a.url.includes('/premium-vehicles/'+record.file)),record.file.endsWith('-lod0-png.glb'),record.file);
 const missing={files:premium.files.filter(r=>r.file!=='luxury-suv-lod0-png.glb')};
 for(const options of [{},{fullWorld:true},opts]){
  const selected=buildWorldAssetPlan(production,{premium},options);
  assert.ok(selected.some(a=>a.url.includes('/premium-vehicles/luxury-suv-lod0-png.glb')));
  assert.ok(!selected.some(a=>a.url.includes('/premium-vehicles/')&&a.url.includes('-lod1-')));
  assert.throws(()=>buildWorldAssetPlan(production,{premium:missing},options),/Fahrzeugmodell fehlt im Build: luxury-suv/);
 }
 // A texture fallback must keep the original mesh too.
 const files=premium.files.map(r=>({...r,source_sha256:'a'.repeat(64)}));
 const compressed_files=files.map(r=>({fallback:r.file,file:r.file.replace('-png.glb','-ktx2.glb'),bytes:40,sha256:r.source_sha256}));
 const compressed=buildWorldAssetPlan(production,{premium:{files,compressed_files}},{...opts,preferCompressed:true});
 for(const model of ['luxury-suv','grand-tourer']){
  const matches=compressed.filter(r=>r.url.includes('/premium-vehicles/'+model+'-'));
  assert.equal(matches.length,1);assert.match(matches[0].url,/-lod0-ktx2\.glb/);
  assert.match(matches[0].fallback.url,/-lod0-png\.glb/);
 }
 assert.ok(assets.some(a=>a.url.includes('/vehicles/school-bus.glb?')));
 assert.deepEqual(assets.filter(a=>a.url.includes('/vehicles/titan-')).map(a=>a.url),
  [prefix+'vehicles/titan-lod0.glb?v=60eea077963e']);
 byURL.delete(prefix+'premium-vehicles/manifest.json');
 await assert.rejects(loader.plan(production,opts),/Asset-Verzeichnis nicht erreichbar: premium \(HTTP 404\)/);
 byURL.set(prefix+'premium-vehicles/manifest.json',premium);
 // For a genuinely legacy vehicle a missing manifest remains a real error.
 const legacy={...production,vehicles:[...vehicles,{kind:'taxi',position}]};
 await assert.rejects(loader.plan(legacy,opts),/Asset-Verzeichnis nicht erreichbar: vehicles \(HTTP 404\)/);
 byURL.set(prefix+'vehicles/manifest.json',manifests.vehicles);
 assert.ok((await loader.plan(legacy,opts)).some(a=>a.url.includes('/vehicles/taxi-lod0-png.glb')));
 for(const kind of ['sedan','hatchback','suv','taxi']){
  const legacyOnly={spawn:position,vehicles:[{kind,position}]};
  const files=records([kind+'-lod1',kind+'-lod2']);
  assert.throws(()=>buildWorldAssetPlan(legacyOnly,{vehicles:{files}},opts),/Fahrzeugmodell fehlt im Build/);
  files.push(...records([kind+'-lod0']));
  const selected=buildWorldAssetPlan(legacyOnly,{vehicles:{files}},opts);
  assert.deepEqual(selected.map(a=>a.url),[prefix+'vehicles/'+kind+'-lod0-png.glb?v=ffffffffffff']);
 }
}
const outer={...snapshot,hospital:{origin:[0,0,45]},ambulance:{position:[0,0,44]}};
for(const plan of [
 foregroundPreloadOptions(false,{deviceMemory:4}),
 foregroundPreloadOptions(false,{deviceMemory:8},false),
 foregroundPreloadOptions(false,{deviceMemory:16},true),
 foregroundPreloadOptions(false,{}),
 foregroundPreloadOptions(true,{deviceMemory:8}),
 foregroundPreloadOptions(false,{connection:{saveData:true}})
]){
 const local=worldAssetNeeds(outer,plan);
 assert.equal(local.publicRadius,Infinity);assert.equal(local.fullWorld,false);assert.equal(local.completeWorld,true);
 assert.ok(local.service.includes('hospital')&&local.service.includes('ambulance'),'Remote services must be prepared before entry');
 assert.equal(local.radius,125,'Private block budget must remain bounded');
}
assert.ok(!worldAssetNeeds(outer).service.includes('hospital'),'Background plan stays small');
{
 const distant={...snapshot,spawn:[0,0,146],scenery:[
  {bounds:[[-6,0,100],[12,8,12]],modelKey:'house-a'},
  {bounds:[[350,0,100],[12,8,12]],modelKey:'house-b'}
 ],hospital:{origin:[350,0,146]},trafficSignals:[{arms:[{position:[350,0,100]}]}],vehicles:[]};
 const bytes=worldAssetNeeds(distant,foregroundPreloadOptions()),graphics=worldAssetNeeds(distant,foregroundGraphicsOptions());
 assert.equal(bytes.publicRadius,Infinity);assert.equal(graphics.publicRadius,160);
 assert.ok(bytes.world.includes('house-b')&&bytes.service.includes('hospital'));
 assert.ok(graphics.world.includes('house-a')&&graphics.world.includes('house-b')&&graphics.service.includes('hospital'));
 assert.ok(graphics.world.includes('traffic-light'),'Distant crossings are prepared with the buildings');
 assert.ok(!worldAssetNeeds(distant).world.some(key=>['house-b','traffic-light'].includes(key)),'Partial previews stay local');
 assert.equal(graphics.completeWorld,true,'Complete entry waits for public originals');
}
assert.deepEqual(needs.service,['fuel','workshop','tow-truck']);assert.ok(needs.world.includes('traffic-light'));assert.ok(!needs.world.includes('shop-b'));
assert.ok(plan.some(a=>a.url.endsWith('workshop-png.glb?v='+ 'f'.repeat(12))));
assert.ok(plan.some(a=>a.url==='/assets/polyhaven/vehicles/taxi-lod0-png.glb'));
assert.ok(plan.some(a=>a.url==='/assets/polyhaven/nature/grass.jpg'&&a.bytes===17));
{
 const grassField={file:'grass-field.bin',bytes:12345,sha256:'6'.repeat(64)};
 const lawn=buildWorldAssetPlan(snapshot,{...manifests,nature:{...manifests.nature,grassField}});
 assert.equal(lawn.filter(a=>a.url==='/assets/polyhaven/nature/grass-field.bin?v=666666666666'&&a.bytes===12345).length,1);
 assert.ok(!lawn.some(a=>a.url.endsWith('nature/grass.jpg')),'Installed grass already includes its own ground texture');
}
assert.ok(!plan.some(a=>/hospital|ambulance|shop-b|suv/.test(a.url)),'far-away world assets must not block spawn');
{
 const full={...manifests,service:{files:[...manifests.service.files,...records(['hospital','ambulance'])]},
  world:{files:[...manifests.world.files,...records(['shop-b'])]},
  vehicles:{files:[...manifests.vehicles.files,{file:'suv-lod0-png.glb',bytes:18},{file:'hatchback-lod0-png.glb',bytes:19}]}};
 const whole={...snapshot,vehicles:[...snapshot.vehicles,{kind:'hatchback',position:[-140,0,-140]}]};
 const selection={fullWorld:true};
 const all=worldAssetNeeds(whole,selection),assets=buildWorldAssetPlan(whole,full,selection);
 assert.equal(all.publicRadius,430);assert.equal(all.radius,55,'Private uploads stay local even in full-map mode');
 assert.equal(all.fullWorld,true);assert.equal(all.cars.length,4);
 for(const key of ['hospital','ambulance','shop-b','suv','hatchback'])assert.ok(assets.some(a=>a.label===key),'full foreground missing '+key);
 assert.ok(!worldAssetNeeds(whole).cars.some(c=>c.model==='hatchback'),'hotel background stays local');
 const byPath={'service-models':full.service,'world-models':full.world,vehicles:full.vehicles,'premium-vehicles':full.premium,nature:full.nature};
 let reads=0;
 const loader=new WorldPreloader({fetcher:async(url,{cache})=>{
  assert.equal(cache,'no-store');
  if(url.endsWith('/world-models/manifest.json')&&++reads===1)return new Response(null,{status:502});
  return Response.json(byPath[url.split('/').at(-2)]);
 }});
 assert.deepEqual(await loader.plan(whole,{fullWorld:true}),assets);
 assert.equal(reads,2);
 assert.deepEqual(loader.directories,{world:full.world,nature:full.nature});
 assert.deepEqual(await loader.plan(whole,selection),assets);
 assert.equal(reads,3,'Every new preparation must revalidate the directory');
}

{
 const hash='a'.repeat(64),record={file:'house-a-png.glb',bytes:24,sha256:'b'.repeat(64),source_sha256:hash},variant={file:'house-a-ktx2.glb',fallback:record.file,bytes:20,sha256:hash};
 const extended={...manifests,world:{files:[record,...manifests.world.files.slice(1)],compressed_files:[variant]},vehicles:{files:[{file:'taxi-lod1-png.glb',bytes:21},...manifests.vehicles.files]}};
 const selected=buildWorldAssetPlan(snapshot,extended,{preferCompressed:true});
 const house=selected.find(a=>a.label==='house-a');
 assert.match(house.url,/house-a-ktx2/);assert.match(house.fallback.url,/house-a-png/);
 assert.ok(selected.some(a=>a.url.endsWith('taxi-lod0-png.glb')));
 assert.ok(!selected.some(a=>a.url.endsWith('taxi-lod1-png.glb')));
 const requests=[],preloader=new WorldPreloader({fetcher:async url=>{
  requests.push(url);return url===house.url?new Response('not available',{status:404}):new Response(new Uint8Array(house.fallback.bytes));
 }});
 await preloader.download([house]);assert.deepEqual(requests,[house.url,house.fallback.url]);
 assert.equal(preloader.completed.get(house.fallback.url),24);
}
assert.throws(()=>buildWorldAssetPlan(snapshot,{...manifests,service:{files:[]}}),/Originalmodell fehlt/);
for(const bad of ['https://outside.invalid/model.glb','/api/account','/assets/polyhaven/../private','/assets/polyhaven/%2e%2e/%2e%2e/private','//outside.invalid/a','/assets/polyhaven/a\\b'])assert.equal(localAssetURL(bad),null);
const bounded=backgroundAssetPlan([{url:'large',bytes:33*1024*1024},{url:'one',bytes:20*1024*1024},{url:'two',bytes:12*1024*1024},{url:'overflow',bytes:1},{url:'unknown',bytes:null}]);
assert.deepEqual(bounded.map(a=>a.url),['large','one','two','overflow','unknown']);
assert.equal(backgroundAssetPlan(Array.from({length:25},(_,i)=>({url:String(i),bytes:1}))).length,25);
assert.equal(backgroundAllowed({hidden:false,connection:{saveData:true}}),false);assert.equal(backgroundAllowed({hidden:false,connection:{effectiveType:'2g'}}),false);assert.equal(backgroundAllowed({hidden:true}),false);assert.equal(backgroundAllowed({hidden:false,connection:{effectiveType:'4g'}}),true);

let active=0,peak=0;const requests=[];
const preloader=new WorldPreloader({fetcher:async(url,options)=>{
 requests.push({url,options});active++;peak=Math.max(peak,active);await pause(2);active--;
 const asset=plan.find(a=>a.url===url);return new Response(new Uint8Array(asset.bytes),{headers:{'Content-Length':String(asset.bytes)}});
}});
const reports=[];await preloader.download(plan,{onProgress:p=>reports.push(p)});
assert.equal(peak,plan.length);assert.equal(reports.at(-1).completed,plan.length);assert.equal(reports.at(-1).loaded,plan.reduce((sum,a)=>sum+a.bytes,0));assert.equal(reports.at(-1).ratio,1);
assert.ok(reports.every(p=>p.completed<=p.files&&p.loaded<=p.total&&p.ratio>=0&&p.ratio<=1));
assert.ok([...preloader.completed.values()].every(Number.isFinite),'cache bookkeeping must not retain GLB bytes or decoded scenes');
assert.ok(requests.every(r=>r.options.cache==='default'&&r.options.credentials==='same-origin'));
await preloader.download(plan);assert.equal(requests.length,plan.length*2,'foreground verifies browser HTTP cache, not a stale JS success flag');

// Adaptive request budget: grow only when enough responses are progressing,
// retain a measurable gain, roll back saturation or a browser queue.
{
 const policy=new DownloadConcurrency({effectiveType:'4g'}),MB=1024*1024;
 assert.equal(policy.observe(0,0,12,12,40),12);
 assert.equal(policy.observe(1000,12*MB,12,12,36),16);
 assert.equal(policy.observe(2000,28*MB,16,16,32),16);
 assert.equal(policy.observe(3000,44*MB,16,16,28),16);
 assert.equal(policy.observe(4000,60*MB,16,16,24),20);
 assert.equal(policy.observe(5000,76*MB,20,20,20),20);
 assert.equal(policy.observe(6000,92*MB,20,20,16),16,'No gain rolls back the probe');
 assert.equal(policy.observe(7000,108*MB,16,16,16),16,'Cooldown prevents oscillation');
 const queued=new DownloadConcurrency();
 queued.observe(0,0,12,6,40);
 assert.equal(queued.observe(1000,12*MB,12,6,36),12,'HTTP queue must not prompt increased concurrency');
 queued.observe(2000,24*MB,12,12,36);
 assert.equal(queued.target,16);
 for(let t=3000;t<=6000;t+=1000)queued.observe(t,(t/1000)*12*MB,16,6,32);
 assert.equal(queued.target,12,'Queued probe returns to the previous budget');
 const mobile=new DownloadConcurrency({saveData:true});assert.equal(mobile.target,6);assert.equal(mobile.maximum,12);
 const low=new DownloadConcurrency({effectiveType:'2g'});assert.equal(low.target,6);
 const fast=new DownloadConcurrency({effectiveType:'4g'});fast.observe(0,0,12,12,100);
 let bytes=0;
 for(let t=1000;t<=16000;t+=1000){const active=fast.target;bytes+=active*MB;fast.observe(t,bytes,active,active,100);}
 assert.equal(fast.target,24,'Fast links can grow to 24 active requests, never above');
 // Reproduce the live regression: a previously successful 24-request
 // window later collapses to 0.1 MiB/s. It must not stay at 24.
 for(let t=17000;t<=31000;t+=1000){
  bytes+=100*1024;fast.observe(t,bytes,Math.max(fast.target,4),Math.max(fast.target,4),100);
 }
 assert.equal(fast.target,2,'Sustained slow transfers reduce the window regardless of probe state');
 for(let t=32000;t<=56000;t+=1000){const active=fast.target;bytes+=active*MB;fast.observe(t,bytes,active,active,100);}
 assert.ok(fast.target>2,'Recovered capacity is probed again');
}

// Complete-world downloads preserve unique URLs and all original bytes.
// Simulate a fast stream, verify real in-flight expansion, and cancel it
// without starting queued work or retaining timers.
{
 const files=Array.from({length:48},(_,i)=>({url:'/assets/polyhaven/adaptive-'+i+'.glb',bytes:32*1024*100,label:'Model '+i}));
 const cancellation=new AbortController(),opened=[],progress=[],chunk=new Uint8Array(32*1024);
 let active=0,peak=0,cancelled=0;
 const loader=new WorldPreloader({inactivityMs:10000,fetcher:async(url,{signal})=>{
  opened.push(url);active++;peak=Math.max(peak,active);
  let timer,finished=false;
  const cleanup=()=>{if(finished)return;finished=true;clearInterval(timer);active--;signal.removeEventListener('abort',cleanup);};
  signal.addEventListener('abort',cleanup,{once:true});
  return new Response(new ReadableStream({start(c){timer=setInterval(()=>c.enqueue(chunk),75);},cancel(){cancelled++;cleanup();}}));
 }});
 let watchdog;
 try{
  const loading=loader.download(files,{completeWorld:true,signal:cancellation.signal,onProgress:p=>{
   progress.push(p);if(p.parallel>12)cancellation.abort();
  }});
  watchdog=setTimeout(()=>cancellation.abort(),5000);
  await assert.rejects(loading,e=>e.name==='AbortError');
  await pause(25);
  assert.ok(peak>12&&peak<=24,'Adaptive requests must actually start additional transfers');
  assert.ok(progress.some(p=>p.parallel>12));assert.equal(active,0);
  assert.ok(cancelled>0);assert.ok(opened.length<files.length,'Cancellation must not launch remaining requests');
 }finally{clearTimeout(watchdog);cancellation.abort();}
 const requested=[],complete=new WorldPreloader({fetcher:async url=>{requested.push(url);return new Response(new Uint8Array(4));}});
 const exact=files.map(f=>({...f,bytes:4}));
 await complete.download([...exact,exact[0]],{completeWorld:true});
 assert.equal(requested.length,48);assert.equal(new Set(requested).size,48);assert.equal(complete.completed.size,48);
}

const controller=new AbortController(),started=[];
const cancellable=new WorldPreloader({fetcher:(url,{signal})=>new Promise((resolve,reject)=>{
 started.push(url);signal.addEventListener('abort',()=>reject(abortError()),{once:true});
})});
const cancelled=cancellable.download(plan,{signal:controller.signal});await pause(0);assert.equal(started.length,plan.length);controller.abort();await assert.rejects(cancelled,e=>e.name==='AbortError');assert.equal(started.length,plan.length);
let fail=true;const retry=new WorldPreloader({fetcher:async()=>fail?new Response('error',{status:503}):new Response(new Uint8Array(4),{headers:{'Content-Length':'4'}})}),single=[{url:'/assets/polyhaven/retry.glb',bytes:4,label:'Original'}];
await assert.rejects(retry.download(single),/HTTP 503/);assert.equal(retry.completed.size,0);fail=false;await retry.download(single);assert.equal(retry.completed.size,1);
const invalid=new WorldPreloader({fetcher:async()=>new Response(new Uint8Array(2))});await assert.rejects(invalid.download(single),/Dateigröße/);assert.equal(invalid.completed.size,0);
let streamCancelled=false;
const stalled=new WorldPreloader({inactivityMs:25,fetcher:async()=>new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(1));},cancel(){streamCancelled=true;}}))});
await assert.rejects(stalled.download(single),/Kein Ladefortschritt/);assert.equal(streamCancelled,true);assert.equal(stalled.completed.size,0);
const ticking=new WorldPreloader({inactivityMs:50,fetcher:async()=>new Response(new ReadableStream({start(c){let sent=0;const timer=setInterval(()=>{c.enqueue(new Uint8Array(1));if(++sent===4){clearInterval(timer);c.close();}},20);}}))});
await ticking.download(single);assert.equal(ticking.completed.size,1,'an active transfer may exceed the inactivity duration');
const stalledManifest=new WorldPreloader({inactivityMs:15,fetcher:(_url,{signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(abortError()),{once:true}))});
await assert.rejects(stalledManifest.plan(snapshot),/Kein Ladefortschritt/);
{
 const controller=new AbortController(),caches=[];
 const loader=new WorldPreloader({fetcher:async(url,{cache})=>{
  caches.push(cache);
  return caches.length===1?new Response(null,{status:502}):new Response(new Uint8Array(4));
 }});
 const grass=[{url:'/assets/polyhaven/nature/grass-field.bin?v=123456789abc',bytes:4,label:'Grasflächen'}];
 await loader.download(grass);
 assert.deepEqual(caches,['default','no-store']);
 caches.length=0;
 const loading=loader.download(grass,{signal:controller.signal});
 await pause(5);controller.abort();
 await assert.rejects(loading,e=>e.name==='AbortError');
 assert.deepEqual(caches,['default'],'Cancel during backoff must not launch another request');
}

// Simulate a queued fetch before headers, including a service worker waiting
// for the same URL. Neither case may extend the clock of a stalled body.
{
 const {AssetTransferMonitor}=await import('data:text/javascript;base64,'+Buffer.from(source('engine/startup_assets.js')).toString('base64'));
 const first={url:'/assets/avatars/data/priya_casual.glb?v=1234',bytes:4,label:'Priya'};
 const second={...first,url:'/assets/avatars/data/arjun_smart.glb?v=5678',label:'Arjun'};
 let now=0;
 mock.timers.enable({apis:['setTimeout']});
 try{
  for(const mode of ['queued','shared','wrong-version','stalled-body']){
   const monitor=new AssetTransferMonitor(()=>now),headers=deferred();
   const render=monitor.begin(mode==='wrong-version'?first.url+'0':first.url);
   let stream;
   const loader=new WorldPreloader({monitor,fetcher:async(url,{signal})=>{
    if(url===second.url)return new Response(new ReadableStream({start(c){stream=c;}}));
    if(mode==='stalled-body')return new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(1));}}));
    signal.addEventListener('abort',()=>headers.reject(abortError()),{once:true});
    return headers.promise;
   }});
   const loading=loader.download(mode==='queued'||mode==='stalled-body'?[first,second]:[first],{completeWorld:true});
   const timedOut=mode==='wrong-version'||mode==='stalled-body';
   const done=timedOut?assert.rejects(loading,/Kein Ladefortschritt/):loading;
   await pauseTurn();
   for(let i=0;i<2;i++){
    now+=16000;mock.timers.tick(16000);
    if(i===0){stream?.enqueue(new Uint8Array(1));if(mode!=='queued')render.receive(1);}
    await pauseTurn();
   }
   if(!timedOut){
    headers.resolve(new Response(new Uint8Array(4)));
    if(stream){stream.enqueue(new Uint8Array(3));stream.close();}
   }
   await done;render.end();await pauseTurn();
   assert.equal(monitor.snapshot().active,0);
  }
 }finally{mock.timers.reset();}
}

// Every selected asset is warmed in one pass; completed paths are not repeated.
{
 let active=0,peak=0;const fetched=[],warm=new WorldPreloader({fetcher:async (url,options)=>{assert.equal(options.headers?.['X-SecondLive-Preload'],'background');assert.equal(options.cache,'default');fetched.push(url);active++;peak=Math.max(peak,active);await pause(2);active--;return new Response(new Uint8Array(1));}});
 const assets=Array.from({length:14},(_,i)=>({url:'/assets/polyhaven/background-'+i+'.glb',bytes:1,label:'Model '+i}));
 warm.plan=async()=>assets;warm.idle=async()=>{};
 await warm.warmBackground(snapshot);assert.deepEqual(fetched,assets.map(a=>a.url));assert.equal(peak,2,"Hotel background downloads are bounded to protect interactive rendering");
 warm.backgroundAt=-Infinity;await warm.warmBackground(snapshot);assert.deepEqual(fetched,assets.map(a=>a.url));
 warm.backgroundAt=-Infinity;await warm.warmBackground(snapshot);assert.equal(fetched.length,14,'completed assets must not be downloaded again in idle passes');
}

// A resolved first rAF is still before paint. Require an intervening frame
// before CPU-heavy construction, and clean up scheduled frames on abort.
const oldRAF=globalThis.requestAnimationFrame,oldCancel=globalThis.cancelAnimationFrame;
let nextId=0;const raf=new Map();globalThis.requestAnimationFrame=fn=>{const id=++nextId;raf.set(id,fn);return id;};globalThis.cancelAnimationFrame=id=>raf.delete(id);
let painted=false;const paintedJob=nextPaint().then(()=>painted=true);
const frame=()=>{const entries=[...raf];raf.clear();for(const [,fn] of entries)fn(0);};frame();await Promise.resolve();assert.equal(painted,false);frame();await paintedJob;assert.equal(painted,true);
const paintAbort=new AbortController(),abortedPaint=nextPaint(paintAbort.signal);paintAbort.abort();await assert.rejects(abortedPaint,e=>e.name==='AbortError');assert.equal(raf.size,0);
if(oldRAF)globalThis.requestAnimationFrame=oldRAF;else delete globalThis.requestAnimationFrame;if(oldCancel)globalThis.cancelAnimationFrame=oldCancel;else delete globalThis.cancelAnimationFrame;

// Exercise the actual transition controller with deferred rendering and
// network promises. These tests fail if joining is moved ahead of readiness,
// if a cancelled transition mutates authority, or an uncertain join retries.
const game=source('game.js');
const between=(text,start,end)=>{const a=text.indexOf(start),b=text.indexOf(end,a+start.length);assert.ok(a>=0&&b>a);return text.slice(a,b);};
// Preparation, HTTP entry and the first socket reply arrive as separate
// objects. Exercise the live heightfield mutator with GPU calls stubbed.
{
 const full={terrain:{heights:[10,20]},terrainVisual:{data:'a'},terrainEdits:[],
  groundBlasts:{serial:0,vertices:[],marks:[]}};
 const update=between(source('engine/free_world.js'),' updateEarth(edits,blasts){',' setWeatherObstacles(');
 let builds=0;
 const view={traffic:{terrainRevision:0},setTerrain(doc){
  builds++;this.terrain=doc;this.traffic.terrainRevision++;this.blastSerial=null;this.blastVertices=null;
 },updateEarth:new Function('updateGroundGrade','return ({'+update+'}).updateEarth;')(()=>{}),
 nature:{ground:{geometry:{attributes:{position:{setY(){}}}}},vegetation:{rebuildSites(){}}},
 village:{roads:{rebuildGlows(){}},updateConstructionSurface(){}},sunlight:{shadow:{}},
 blastMarks:{project(){}},townStreets:{setTerrain(){}}};
 const preparation={},state={obstacles:[]};
 const helpers=between(game,'function selectFreeTerrain(','function applyFreeSnapshot(');
 const prepare=between(game,' syncFreeTerrain(worldPreparation,',' freeView.policeStation?.syncLocks(snapshot.cellLocks)');
 const select=between(game,' const terrain=selectFreeTerrain(result,',' s.hp=result.hp;');
 const sync=between(game,' syncFreeTerrain(s,result,terrain);',' freeView.policeStation?.syncLocks(s.cellLocks)');
 const apply=new Function('freeView','worldPreparation','s','snapshot',helpers+prepare+
  'return (result,initial=false)=>{'+select+sync+'};')(view,preparation,state,structuredClone(full));
 const original=view.terrain;
 apply(structuredClone(full),true);apply(structuredClone(full));apply(structuredClone(full));
 assert.equal(builds,1);assert.equal(view.terrain,original);assert.equal(state.obstacles.terrain,original);
 apply({terrainEdits:[[0,15]]});
 assert.equal(state.obstacles.terrain.heights[0],15);assert.equal(builds,1);
 apply(structuredClone(full));
 assert.equal(builds,2,'a reconnect can undo a dig even when its packet matches the old baseline');
 assert.equal(state.obstacles.terrain.heights[0],10);
 apply({groundBlasts:{serial:1,vertices:[[1,20,-5]],marks:[]}});
 assert.equal(state.terrain.heights[1],-5);
 apply({groundBlasts:{serial:2,vertices:[],marks:[]}});
 assert.equal(state.terrain.heights[1],20);assert.equal(builds,2);
 apply(structuredClone(full));assert.equal(view.blastSerial,0);
 apply({groundBlasts:{serial:3,vertices:[],marks:[[1,2]]}});
 apply(structuredClone(full));assert.equal(view.blastSerial,0,'mark-only changes must invalidate reuse');
 for(const change of [{terrain:{heights:[11,20]}},{terrainVisual:{data:'b'}},{terrainEdits:[[0,9]]},
   {groundBlasts:{serial:0,vertices:[],marks:[[2,1]]}}]){
  const before=builds;
  Object.assign(full,change);apply(structuredClone(full));apply(structuredClone(full));
  assert.equal(builds,before+1,'each distinct full terrain needs one installation');
  assert.equal(view.terrain,state.terrain);assert.equal(state.obstacles.terrain,state.terrain);
 }
}
// Exercise the real two-stage controller. A new asset discovered during
// refresh must finish before the full scene is passed to the renderer.
{
 const hall={lease:'hall'},calls=[],compact={...snapshot,assetPlan:true},full={...snapshot,blocks:[],terrain:{},revision:7};
 const c={lobbyState:hall,accountProfile:{},worldPreparation:null,worldBackgroundRequest:null,
  foregroundPreloadOptions,foregroundGraphicsOptions,worldAssetNeeds,mobile:false,navigator:{},modelTextureStats:()=>({enabled:true}),
  checkAbort,abortError,nextPaint:async()=>{},freeTextureHeaders:()=>({}),
  fetchWorldPreparation:async opts=>{assert.equal(opts.lease,'hall');calls.push(opts.assetPlan?'plan':'full');return opts.assetPlan?compact:full;},
  worldPreloader:{stopBackground:async()=>{},plan:async s=>s===compact?[{url:'one'}]:[{url:'one'},{url:'two'}],
   download:async a=>calls.push(a.map(x=>x.url).join(','))},
  prepareWorldView:s=>{assert.equal(s,full);calls.push('view');},
  renderer:{waitForWorldPreparation:async()=>{},prepareWorld:async()=>calls.push('graphics')},
  freeView:{prepareSpawn:async()=>calls.push('spawn')},worldLoading:{open(){},update(){},retry(e){throw e;}}};
 const wrapper=between(game,'async function prepareWorldSnapshot(','async function preloadWorldInHotel(');
 const prepare=between(game,'async function prepareFreeWorld(',"window.addEventListener('sl-account-change'");
 await new Function('context','with(context){'+wrapper+prepare+'return prepareFreeWorld;}')(c)(hall);
 assert.deepEqual(calls,['plan','one','full','two','view','spawn','graphics']);
}
const avatarStatusSource=between(source('engine/free_world.js'),'export function foregroundAvatarStatus(','export function worldRenderFar(').replace(/^export /,'');
const prepareBody=between(source('engine/free_world.js'),' async prepareSpawn(',' async prepareResidentGraphics(').trim().replace(/^async prepareSpawn\(/,'async function prepareSpawn(');
const prepareSource='(()=>{const modelTransferProgress=typeof modelProgress==="function"?modelProgress:()=>0;'+avatarStatusSource+';return ('+prepareBody+');})()';
{
 // Bring the nearest seated actors into the shader pass before driving.
 // A distant car must not lengthen the join, and Cancel must still work.
 const cars=new Map([60,13,3,7,18].map(x=>[x,{row:{position:[x,0,0]},driver:{userData:{character:x}}}]));
 let fitting=0;
 const calls=[],view={nature:{assetReady:Promise.resolve(),vegetation:{assetReady:Promise.resolve()}},
  traffic:{cars,step(){
   const u=cars.get(3).driver.userData;
   if(u.realistic&&++fitting===3)u.vehicleSeatFit={rig:u.realistic};
  }},village:{updateRange(){}},peers:new Map(),models:{entries:new Map()},
  modelRefs:new Map(),textureJobs:new Map(),updateSky(){},step(){}};
 const prepare=new Function('prepareRealistic','CHARACTER_OPTIONS','return ('+prepareSource+');')(
  (g,id)=>{calls.push(id);g.userData.realistic=id===3?{pivot:{}}:{};},{});
 await prepare.call(view,{position:[0,0,0],needs:{}});
 assert.deepEqual(calls,[3,7,13]);
 assert.equal(fitting,3,'Complete incremental seat fit before the shader pass');
 cars.get(3).driver.userData={character:3,realisticStatus:'loading'};
 const controller=new AbortController();
 const pending=prepare.call(view,{position:[0,0,0],needs:{},signal:controller.signal});
 controller.abort();await assert.rejects(pending,e=>e.name==='AbortError');
 assert.deepEqual(calls,[3,7,13]);
}
{
 const texture=deferred(),job={promise:texture.promise,status:'loading',controller:new AbortController()},progress=[];
 const view={nature:{assetReady:Promise.resolve(),vegetation:{assetReady:Promise.resolve()}},traffic:{cars:new Map(),step(){}},village:{updateRange(){}},peers:new Map(),models:{entries:new Map()},modelRefs:new Map(),textureJobs:new Map([['near:100',job]]),materials:new Map(),updateSky(){},step(){}};
 const prepare=new Function('freeBounds','return ('+prepareSource+');')(b=>({p:b.position,s:[1,1,1]}));
 let done=false;const pending=prepare.call(view,{position:[0,0,146],needs:{radius:55},blocks:[{texture:'near',position:[1,0,144]},{texture:'distant',position:[100,0,-100]}],onProgress:p=>progress.push(p)}).then(()=>done=true);
 await pause(5);assert.equal(done,false);assert.ok(progress.at(-1).ratio<1,'near texture must finish before readiness, distant texture must not be a task');job.status='ready';texture.resolve();await pending;assert.equal(done,true);assert.equal(progress.at(-1).ratio,1);
 const controller=new AbortController(),slow=deferred();job.promise=slow.promise;job.status='loading';job.controller=new AbortController();const cancelled=prepare.call(view,{position:[0,0,146],needs:{radius:55},blocks:[{texture:'near',position:[1,0,144]}],signal:controller.signal});controller.abort();await assert.rejects(cancelled,e=>e.name==='AbortError');assert.equal(job.controller.signal.aborted,true);slow.resolve();
}
{
 // Complete preparation includes repeated distant instances even if the
 // spawn-area manifest is empty. A repeat join must reuse the same roots.
 const cars=new Map([4,207,230].map(x=>[x,{row:{id:x,kind:'suv',assetModel:'luxury-suv',position:[x,0,0]},
   originalKey:'premium:luxury-suv:0',assetKey:'premium:luxury-suv:1',loadStatus:'ready',lod:1}]));
 const all=[...cars.values()],loads=[],rigs=[],prepared=[];
 for(const name of ['driver','passenger','escort','bus','service'])rigs.push({userData:{character:name}});
 Object.assign(cars.get(207),{driver:rigs[0],passenger:rigs[1],escort:rigs[2],busRiders:[{root:rigs[3]}]});
 const traffic={cars,step(){},prepareCabinActors:()=>rigs,load(a,lod,preparing){
  loads.push([a.row.id,lod,preparing]);a.wanted=a.row.assetModel+':'+lod;
  a.lod=lod;a.assetKey=a.originalKey;a.loadStatus='ready';
 }};
 const view={performance:{driverRadius:24,carRadius:120},nature:{assetReady:Promise.resolve(),vegetation:{assetReady:Promise.resolve()}},traffic,
  village:{updateRange(){},parks:{beachReady:Promise.resolve(),beachModels:new Map()}},peers:new Map(),
  models:{entries:new Map()},modelRefs:new Map(),textureJobs:new Map(),materials:new Map(),updateSky(){},step(){}};
 const prepare=new Function('selectDetailedActors','prepareRealistic','CHARACTER_OPTIONS','return ('+prepareSource+');')(a=>a,
  (g,id)=>{prepared.push(id);g.userData.realistic={};g.userData.realisticStatus='ready';},{});
 const opts={position:[0,0,0],needs:{radius:55,completeWorld:true,cars:[]}};
 await prepare.call(view,opts);await prepare.call(view,opts);
 assert.deepEqual(loads,all.map(a=>[a.row.id,0,true]));
 assert.deepEqual(prepared,['driver','passenger','escort','bus','service']);
 const car=cars.get(207);car.loadStatus='error';car.loadError='Original LOD0 unavailable';
 await assert.rejects(prepare.call(view,opts),/Original LOD0 unavailable/);
 assert.equal(loads.length,3,'A failed original must not be replaced or trigger a reload storm');
}
{
 const position=[0,0,146],vehicles=['taxi','sedan','suv','hatchback','excavator'].map((kind,i)=>({kind,position:[i,0,-140]}));
 const needs=worldAssetNeeds({spawn:position,vehicles},{fullWorld:true});
 const cars=new Map(vehicles.map(row=>[row.kind,{row,lod:-1}]));
 const peers=new Map([-1,-2,-3,1].map(slot=>[slot,{target:{slot},g:{position:{x:0,z:-100},userData:{}}}]));
 const loads=[],actors=[];
 const view={nature:{assetReady:Promise.resolve(),vegetation:{assetReady:Promise.resolve()}},
  traffic:{cars,step(){},load(a,lod,preparing){loads.push([a.row.kind,lod,preparing]);a.lod=lod;a.loadStatus='ready';}},
  village:{constructionRow:{},modelStatus:{construction:'loading'},modelErrors:{},updateRange(){}},
  peers,replacePeerDetail(a){actors.push(a.target.slot);a.g.userData.realisticStatus='ready';},
  models:{entries:new Map()},modelRefs:new Map(),textureJobs:new Map(),updateSky(){},step(){}};
 const prepare=new Function('freeBounds','return ('+prepareSource+');')(b=>({p:b.position,s:[1,1,1]}));
 const pending=prepare.call(view,{position,needs,blocks:[{texture:'private',position:[0,0,-140]}]});
 await pause(5);view.village.modelStatus.construction='ready';
 await pending;
 assert.deepEqual(loads,vehicles.map(row=>[row.kind,row.kind==='excavator'?1:0,true]),'All current vehicles use the serialized preparation path');
 assert.deepEqual(actors,[-1,-2,-3],'Resident NPCs are promoted while a distant player stays streamed');
 // A failed original NPC download with a visible fallback is not the same
 // as a failed building/vehicle. World entry must remain safe and usable.
 const failed=peers.get(-1);failed.g.userData={realisticStatus:'fallback',realisticError:'The operation was aborted.',body:{visible:true}};
 await prepare.call(view,{position,needs});
 assert.equal(failed.g.userData.realisticStatus,'fallback');
 assert.deepEqual(actors,[-1,-2,-3],'No retry storm during foreground loading');
 // A pending download may continue after the bounded readiness grace.
 failed.g.userData.realisticStatus='loading';
 let clock=0;
 const fastPrepare=new Function('freeBounds','performance','return ('+prepareSource+');')(b=>({p:b.position,s:[1,1,1]}),{now(){clock+=13000;return clock;}});
 await fastPrepare.call(view,{position,needs});
 assert.equal(failed.g.userData.realisticStatus,'loading');

 view.village.modelStatus.construction='error';view.village.modelErrors.construction='Construction unavailable';
 await assert.rejects(prepare.call(view,{position,needs}),/Construction unavailable/);
}
{
 const actor={target:{slot:-1},g:{position:{x:1,z:0},userData:{realisticStatus:'loading'}}};
 const beach=deferred(),progress=[];
 const view={performance:{carRadius:120},nature:{assetReady:Promise.resolve(),vegetation:{assetReady:Promise.resolve()}},
  traffic:{cars:new Map(),prepareCabinActors:()=>[],step(){}},village:{updateRange(){},parks:{beachReady:beach.promise,beachModels:new Map()}},
  peers:new Map([[1,actor]]),models:{entries:new Map()},modelRefs:new Map(),textureJobs:new Map(),updateSky(){},step(){}};
 const prepare=new Function('selectDetailedActors','return ('+prepareSource+');')(a=>a);
 let done=false;const loading=prepare.call(view,{position:[0,0,0],needs:{completeWorld:true},onProgress:p=>progress.push(p)}).then(()=>done=true);
 await pause(5);beach.resolve();await pause(100);assert.equal(done,false,'An actual pending NPC cannot pass the entry gate');
 actor.g.userData.realisticStatus='ready';await loading;assert.equal(done,true);assert.equal(progress.at(-1).ratio,1);
 // Scale the clock so a progressing original crosses the former absolute
 // five-minute preparation limit, while a post-join lease still expires.
 actor.g.userData.realisticStatus='loading';
 let clock=0,transfers=0,updates=0;
 const progressing=new Function('selectDetailedActors','performance','modelProgress','return ('+prepareSource+');')(a=>a,{now(){clock+=110000;return clock;}},()=>transfers);
 await progressing.call(view,{position:[0,0,0],needs:{completeWorld:true},onProgress:()=>{transfers++;if(++updates===5)actor.g.userData.realisticStatus='ready';}});
 assert.ok(clock>300000&&updates>=5,'Slow progressing original preparation must finish');
 actor.g.userData.realisticStatus='loading';clock=0;
 await assert.rejects(progressing.call(view,{position:[0,0,0],needs:{completeWorld:true},maxWaitMs:90000,onProgress:()=>transfers++}),/Grafikvorbereitung dauert zu lange/);
 actor.g.userData.realisticStatus='fallback';actor.g.userData.realisticError='Original NPC unavailable';
 await assert.rejects(prepare.call(view,{position:[0,0,0],needs:{completeWorld:true}}),/Original NPC unavailable/);
 actor.g.userData.realisticStatus='ready';
 const plot={key:'shop-b',imported:{},preparingGraphics:true},furniture=deferred();
 view.village.pendingBuildingInstances=()=>plot.preparingGraphics||plot.installationError?[plot]:[];
 view.village.interior={entries:new Map()};
 const entry={position:[0,0,0],needs:{completeWorld:true},maxWaitMs:2000};
 let stages=0;
 await prepare.call(view,{...entry,onProgress:({ratio})=>{
  if(++stages===2){
   assert.ok(ratio<1,'Installed buildings must finish graphics preparation');
   plot.preparingGraphics=false;
   view.village.interior.entries.set(1,{root:{name:'Counter',userData:{interiorReady:furniture.promise}}});
  }else if(stages===3){
   assert.ok(ratio<1,'Furniture added during installation must be ready too');
   furniture.resolve();
  }
 }});
 assert.ok(stages>=4);
 // A shared hotel preview can already contain an error. Retry each retained
 // root once per entry, and wait for the replacement promises before joining.
 let retries=0;
 const failedRoot=field=>{
  const u={[field]:Promise.resolve(),modelError:'HTTP 502'};
  const root={name:field,userData:u,retryInterior(){
   retries++;
   u[field]=pause(100).then(()=>{delete u.modelError;delete root.retryInterior;});
  }};
  return root;
 };
 const counter=failedRoot('interiorReady'),ward=failedRoot('hospitalReady');
 view.village.interior.entries.set(2,{root:counter});
 view.traffic.medical={interiorModules:new Map([[1,ward]]),partMeshes:new Map([[1,{mesh:counter}]])};
 await prepare.call(view,entry);
 assert.equal(retries,2);
 assert.ok(!ward.userData.modelError&&!counter.userData.modelError);
 const offline=failedRoot('interiorReady');
 offline.retryInterior=()=>{retries++;};
 view.village.interior.entries.set(3,{root:offline});
 await assert.rejects(prepare.call(view,entry),e=>e.preloadRetryable&&/502/.test(e.message));
 assert.equal(retries,3);
 view.village.interior.entries.delete(3);
 plot.installationError='Original shop unavailable';
 await assert.rejects(prepare.call(view,entry),/Original shop unavailable/);
 delete plot.installationError;
 plot.preparingGraphics=true;
 await prepare.call(view,{...entry,onProgress:()=>{plot.ruin=true;}});
}
const entrySource=between(game,'async function enterFreeWorld(){','async function leaveFreeWorld(){');
const recoverySource=between(game,'function recoverWorldTransition(','async function enterFreeWorld(){');
const hallEntrySource=between(game,'async function enterLobby(){','function openTacticalSelection(){');
function entryContext(){
 const order=[],nodes=new Map(),ready=deferred();const node=id=>{if(!nodes.has(id))nodes.set(id,{hidden:true,textContent:''});return nodes.get(id);};
 const c={order,ready,freeEnabled:true,lobbyState:{lease:'hall',sending:false},lobbyTransition:false,worldTransitionRecovery:false,freeState:null,worldPreparation:null,freeView:{clear(){order.push('clear');},setPerformance(){},village:{loadModels(){order.push('stream');}}},roomPreview:null,
  renderer:{quality:'2k',xrMode:{active:false},lobby:{clear(){}},worldWarmupPending:null},mobile:false,worldLoading:{open(){},setCancel(){},update(){},close(){order.push('close');},retry(){order.push('retry-prompt');return Promise.resolve(false);}},
  clearControls(){},resetHotelViews(){},resetGreeting(){},chooseWeapon(){},resetRoomWindow(){},framePacer:{reset(){}},WorldPerformance:class{constructor(){this.profile={};}},document:{body:{classList:{add(){},remove(){}}}},performance,audio:{play(){}},$:node,
  freePerf:null,performanceHudAt:0,freePeaks:null,freeHeld:null,freeSize:0,freeShape:null,freeTexture:null,freeModelSource:null,freeLibrary:null,freeLibraryKey:null,freeHintUntil:0,freeNoticeUntil:0,freeLastNotice:null,
  nextPaint:async()=>{},recoverAccountSession(){order.push('auth-recovery');},location:{reload(){order.push('reload');}},
  prepareFreeWorld:async hall=>{c.worldPreparation={hall,controller:new AbortController(),phase:'graphics'};order.push('prepare');await ready.promise;},
  freeRequest:async data=>{order.push(data.action);return {lease:'world'};},applyFreeSnapshot(){order.push('snapshot');}};
 c.enter=new Function('context','with(context){'+recoverySource+'return ('+entrySource+');}')(c);return c;
}
function hallEntryContext(){
 const c=entryContext();Object.assign(c,{lobbyEnabled:true,lobbyState:null,busy:false,held:null,posture:null,accountProfile:null,state:{},player:{},
  lobbyDoor:()=>({number:101}),lobbyWalkable:()=>true,updateWorldStatus(){},
  nextPaint:async()=>{c.order.push('paint');},
  lobbyRequest:async()=>{c.order.push('enter-hall');return {slot:0,lease:'hall',position:[0,0,0],yaw:0};}});
 Object.assign(c.renderer.lobby,{restoreProjection(){},setOwn(){},setRooms(){},sync(){},syncNpc(){}});c.renderer.syncHallFacades=()=>{};
 c.worldLoading.open=()=>c.order.push('overlay');
 c.enterHall=new Function('context','with(context){'+recoverySource+'return ('+hallEntrySource+');}')(c);return c;
}
{
 const c=hallEntryContext();await c.enterHall();assert.deepEqual(c.order,['overlay','paint','enter-hall','paint','close']);
 assert.equal(c.lobbyState.lease,'hall');assert.equal(c.lobbyTransition,false);assert.equal(c.worldTransitionRecovery,false);
}
{
 const c=hallEntryContext();c.renderer.syncHallFacades=()=>{throw Error('Hall facade setup failed');};await c.enterHall();
 assert.deepEqual(c.order,['overlay','paint','enter-hall','paint','overlay','reload']);assert.equal(c.lobbyTransition,true);assert.equal(c.worldTransitionRecovery,true);
}
{
 const c=entryContext(),p=c.enter();await pause(0);assert.deepEqual(c.order,['prepare']);assert.equal(c.freeState,null);c.ready.resolve();await p;
 assert.deepEqual(c.order,['prepare','enter','snapshot','close']);assert.equal(c.freeState.lease,'world');assert.equal(c.lobbyState,null);assert.equal(c.worldPreparation,null);assert.equal(c.lobbyTransition,false);
}
{
 const c=entryContext(),finalGate=deferred();
 c.prepareFreeWorld=async hall=>{c.worldPreparation={hall,controller:new AbortController(),phase:'graphics',completeWorld:true};c.order.push('prepare');};
 c.freeRequest=async()=>{c.order.push('enter');return {lease:'world',position:[0,0,0],blocks:[]};};
 c.worldAssetNeeds=worldAssetNeeds;c.foregroundPreloadOptions=foregroundPreloadOptions;c.foregroundGraphicsOptions=foregroundGraphicsOptions;c.freeView.village.setModelPreparationRange=()=>{};
 c.freeView.prepareSpawn=async opts=>{assert.equal(opts.maxWaitMs,90000);c.order.push('final-assets');await finalGate.promise;};
 const p=c.enter();await pause(0);
 assert.deepEqual(c.order,['prepare','enter','snapshot','stream','final-assets']);assert.equal(c.lobbyTransition,true);
 finalGate.resolve();await p;
 assert.deepEqual(c.order,['prepare','enter','snapshot','stream','final-assets','close']);assert.equal(c.lobbyTransition,false);
}
{
 const c=entryContext(),p=c.enter();c.ready.reject(abortError());await p;
 assert.ok(!c.order.includes('enter'));assert.equal(c.freeState,null);assert.equal(c.lobbyState.lease,'hall');assert.equal(c.worldPreparation,null);assert.equal(c.lobbyTransition,false);assert.ok(c.order.includes('clear'));
}
{
 const c=entryContext();c.freeRequest=async()=>{c.order.push('enter');throw Error('connection lost after send');};const p=c.enter();c.ready.resolve();await p;
 assert.equal(c.order.filter(x=>x==='enter').length,1);assert.ok(c.order.includes('retry-prompt'));assert.equal(c.freeState,null);assert.equal(c.worldPreparation,null);
}
{
 const c=entryContext(),gpu=deferred();c.renderer.worldWarmupPending=gpu.promise;const p=c.enter();c.ready.reject(abortError());await p;
 assert.ok(!c.order.includes('clear'),'late compile callbacks must not observe disposed materials');gpu.resolve();await pause(0);assert.ok(c.order.includes('clear'));
}
{
 const c=entryContext();c.applyFreeSnapshot=()=>{c.order.push('snapshot');throw Error('Scene failed after server accepted enter');};const p=c.enter();c.ready.resolve();await p;
 assert.deepEqual(c.order,['prepare','enter','snapshot','reload']);
 assert.equal(c.worldTransitionRecovery,true);assert.equal(c.lobbyTransition,true,'controls stay locked until reload after committed entry failure');
 assert.equal(c.order.filter(x=>x==='enter').length,1,'never retry a committed transition');
}
{
 const c=entryContext();c.freeRequest=async()=>{c.order.push('enter');throw Object.assign(Error('Snapshot failed'),{status:503,entryCommitted:true});};const p=c.enter();c.ready.resolve();await p;
 assert.ok(c.order.includes('reload'));assert.ok(c.worldTransitionRecovery);assert.equal(c.order.filter(x=>x==='enter').length,1);
}
const leaveSource=between(game,'async function leaveFreeWorld(){','function freeDriveInput(){');
{
 const c=entryContext(),world={lease:'world',editing:false,pending:null};c.freeState=world;c.lobbyState=null;
 c.audio={stopWeather(){},stopEngine(){},stopTraffic(){},play(){}};
 c.renderer.lobby.restoreProjection=()=>{throw Error('Corridor setup failed after confirmed leave');};
 c.freeRequest=async data=>{c.order.push(data.action);return {lease:'new-hall',slot:0,position:[0,0,0],yaw:0};};
 const leave=new Function('context','with(context){'+recoverySource+'return ('+leaveSource+');}')(c);await leave();
 assert.deepEqual(c.order,['leave','clear','reload']);assert.equal(c.freeState,null);
 assert.equal(c.worldTransitionRecovery,true);assert.equal(c.lobbyTransition,true,'partial corridor must not resume rendering or input');
}
const lobbySource=between(game,'async function updateLobby(){','setInterval(updateLobby,');
{
 const visit={lease:'hall',sending:false,lastOK:performance.now()},calls=[];
 const c={lobbyState:visit,lobbyTransition:true,worldPreparation:{hall:visit,phase:'download'},performance,document:{hidden:false,hasFocus:()=>true},canPlay:()=>false,LOBBY_LAYOUT:{pollMilliseconds:250,leaseSeconds:15},player:{x:1,y:0,z:2,yaw:0,stance:'walk'},
  lobbyRequest:async data=>{calls.push(data);return {peers:[],rooms:[],online:1,capacity:40};},renderer:{lobby:{setRooms(){},sync(){},syncNpc(){}},syncHallFacades(){}},state:{},updateWorldStatus(){},$:()=>({textContent:''}),location:{reload(){}},returnToRoom(){throw Error('Unexpected lost lease');}};
 const update=new Function('context','with(context){return ('+lobbySource+');}')(c);await update();assert.equal(calls.length,1);assert.equal(calls[0].lease,'hall');
 c.worldPreparation.phase='joining';visit.lastPollAt=-Infinity;await update();assert.equal(calls.length,1,'no late corridor mutation during world commit');
}
console.log('World preload: concurrent exact-URL downloads, truthful progress, cancellation/retry, paint boundary, retained shader resources and pre-join lease lifecycle passed');
