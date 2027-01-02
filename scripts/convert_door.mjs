// Normalize optional door GLBs at build time. No Basis/Emscripten worker in the browser.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { deflateSync, crc32 } from 'node:zlib';

const require = createRequire(import.meta.url);
const BASISU = 'KHR_texture_basisu';
const KTX2 = Buffer.from('ab4b5458203230bb0d0a1a0a', 'hex');
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
const MAX_INPUT = 12 * 1024 * 1024;
const MAX_OUTPUT = 80 * 1024 * 1024;
const MAX_PIXELS = 24 * 1024 * 1024;
const RGBA32 = 13; // Three.js r170 TranscoderFormat.RGBA32
const align4 = n => Math.ceil(n / 4) * 4;
const integer = n => Number.isSafeInteger(n) && n >= 0;
const assert = (ok, message) => { if (!ok) throw new Error(message); };

export function readGLB(raw) {
  assert(raw.length >= 28 && raw.toString('ascii', 0, 4) === 'glTF' && raw.readUInt32LE(4) === 2 && raw.readUInt32LE(8) === raw.length, 'Invalid GLB header');
  const chunks = [];
  for (let p = 12; p < raw.length;) {
    assert(p + 8 <= raw.length, 'Truncated GLB chunk');
    const n = raw.readUInt32LE(p), type = raw.readUInt32LE(p + 4);
    p += 8;
    assert(n % 4 === 0 && p + n <= raw.length, 'Invalid GLB chunk length');
    chunks.push({ type, data: raw.subarray(p, p + n) });
    p += n;
  }
  assert(chunks.length === 2 && chunks[0].type === 0x4e4f534a && chunks[1].type === 0x004e4942, 'Expected JSON and embedded BIN chunks');
  const doc = JSON.parse(chunks[0].data.toString('utf8'));
  assert(doc.asset?.version === '2.0' && Array.isArray(doc.buffers) && doc.buffers.length && Array.isArray(doc.bufferViews), 'Invalid glTF document');
  const len = doc.buffers[0].byteLength;
  assert(integer(len) && len <= chunks[1].data.length && chunks[1].data.length - len < 4, 'Invalid embedded buffer length');
  assert(doc.buffers.every(b => !('uri' in b)) && (doc.images || []).every(i => !('uri' in i)), 'External resources not allowed');
  return { doc, bin: chunks[1].data.subarray(0, len) };
}

export function writeGLB(doc, bin) {
  const json = Buffer.from(JSON.stringify(doc)), j = Buffer.alloc(align4(json.length), 0x20), b = Buffer.alloc(align4(bin.length));
  json.copy(j); bin.copy(b);
  const total = 12 + 8 + j.length + 8 + b.length;
  assert(total <= MAX_OUTPUT, 'Converted GLB exceeds size budget');
  const header = Buffer.alloc(12), jc = Buffer.alloc(8), bc = Buffer.alloc(8);
  header.write('glTF'); header.writeUInt32LE(2, 4); header.writeUInt32LE(total, 8);
  jc.writeUInt32LE(j.length); jc.write('JSON', 4);
  bc.writeUInt32LE(b.length); bc.write('BIN\0', 4);
  return Buffer.concat([header, jc, j, bc, b], total);
}

function pngChunk(type, data) {
  const name = Buffer.from(type, 'ascii'), size = Buffer.alloc(4), checksum = Buffer.alloc(4);
  size.writeUInt32BE(data.length); checksum.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([size, name, data, checksum]);
}

// PNG carries no color profile: GLTFLoader assigns the color space from the material slot.
export function encodePNG(width, height, rgba) {
  assert(integer(width) && integer(height) && width > 0 && height > 0 && width <= 4096 && height <= 4096 && rgba.length === width * height * 4, 'Invalid RGBA texture');
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 6;
  const stride = width * 4, rows = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const input = y * stride, out = y * (stride + 1);
    rows[out] = 1; // lossless PNG Sub filter, good compression for color and normal maps
    for (let x = 0; x < stride; x++) rows[out + 1 + x] = (rgba[input + x] - (x >= 4 ? rgba[input + x - 4] : 0)) & 255;
  }
  return Buffer.concat([PNG, pngChunk('IHDR', head), pngChunk('IDAT', deflateSync(rows, { level: 6 })), pngChunk('IEND', Buffer.alloc(0))]);
}

export function makeDecoder(module) {
  return raw => {
    assert(raw.length >= 80 && raw.subarray(0, 12).equals(KTX2), 'Invalid KTX2 signature');
    const width = raw.readUInt32LE(20), height = raw.readUInt32LE(24);
    assert(width > 0 && height > 0 && width <= 4096 && height <= 4096, 'KTX2 texture exceeds dimension budget');
    const file = new module.KTX2File(new Uint8Array(raw));
    try {
      assert(file.isValid() && (file.isETC1S() || file.isUASTC()) && !file.isHDR(), 'Unsupported Basis texture encoding');
      assert(file.getWidth() === width && file.getHeight() === height && (file.getLayers() || 1) === 1 && file.getFaces() === 1 && file.getLevels() > 0, 'Only 2D LDR textures supported');
      assert(file.startTranscoding(), 'Basis startTranscoding failed');
      const size = file.getImageTranscodedSizeInBytes(0, 0, 0, RGBA32);
      assert(size === width * height * 4, 'Unexpected decoded texture dimensions');
      const rgba = new Uint8Array(size);
      assert(file.transcodeImage(rgba, 0, 0, 0, RGBA32, 0, -1, -1), 'Basis transcodeImage failed');
      return { width, height, rgba };
    } finally { try { file.close(); } finally { file.delete(); } }
  };
}

export async function convertGLB(raw, decode) {
  assert(raw.length <= MAX_INPUT, 'Door GLB exceeds input budget');
  const { doc, bin } = readGLB(raw);
  let size = bin.length, pixels = 0, converted = 0;
  const additions = [bin];
  const images = doc.images || [];
  const targets = new Set();
  for (const tex of doc.textures || []) {
    const basis = tex.extensions?.[BASISU];
    if (basis) {
      assert(integer(basis.source) && basis.source < images.length, 'Invalid Basis texture source');
      targets.add(basis.source);
      tex.source = basis.source;
      delete tex.extensions[BASISU];
      if (!Object.keys(tex.extensions).length) delete tex.extensions;
    }
  }
  for (let i = 0; i < images.length; i++) if (images[i].mimeType === 'image/ktx2') targets.add(i);
  for (const i of targets) {
    const image = images[i], view = doc.bufferViews[image.bufferView];
    const offset = view?.byteOffset || 0, len = view?.byteLength;
    assert(view?.buffer === 0 && integer(offset) && integer(len) && offset + len <= bin.length, 'Invalid embedded KTX2 image view');
    const source = bin.subarray(offset, offset + len);
    assert(source.length >= 80 && source.subarray(0, 12).equals(KTX2), 'Invalid embedded KTX2 image');
    const w = source.readUInt32LE(20), h = source.readUInt32LE(24);
    assert(w > 0 && h > 0 && w <= 4096 && h <= 4096 && (pixels += w * h) <= MAX_PIXELS, 'Door texture pixel budget exceeded');
    const decoded = await decode(source);
    assert(decoded.width === w && decoded.height === h, 'Decoded KTX2 dimensions mismatch');
    const png = encodePNG(w, h, decoded.rgba);
    const padding = align4(size) - size;
    additions.push(Buffer.alloc(padding)); size += padding;
    image.bufferView = doc.bufferViews.length;
    image.mimeType = 'image/png';
    doc.bufferViews.push({ buffer: 0, byteOffset: size, byteLength: png.length });
    additions.push(png); size += png.length; converted++;
    assert(size <= MAX_OUTPUT, 'Door texture size budget exceeded');
  }
  for (const key of ['extensionsUsed', 'extensionsRequired']) {
    if (doc[key]) {
      doc[key] = doc[key].filter(e => e !== BASISU);
      if (!doc[key].length) delete doc[key];
    }
  }
  // Meshopt compressed geometry and its fallback buffer remain untouched.
  // Retain original buffer bytes so unrelated accessors/views keep their offsets.
  doc.buffers[0].byteLength = size;
  return { raw: writeGLB(doc, Buffer.concat(additions, size)), converted };
}

// Re-running the build-stage converter on its own output is safe. Validate
// the already-converted file instead of erasing its manifest entry.
function verifiedOutput(file,record){
  assert(record&&fs.statSync(file).size===record.bytes&&record.bytes<=MAX_OUTPUT,'Converted asset size mismatch');
  const data=fs.readFileSync(file);
  assert(createHash('sha256').update(data).digest('hex')===record.sha256,'Converted asset checksum mismatch');
  const {doc}=readGLB(data);
  assert(!(doc.extensionsUsed||[]).includes(BASISU)&&!(doc.extensionsRequired||[]).includes(BASISU)&&!(doc.images||[]).some(i=>i.mimeType==='image/ktx2'),'Unconverted texture');
  return doc;
}

// Keep original Basis textures only after the compatibility conversion has
// validated every embedded image. The primary file/hash stays unchanged.
function existingCompressed(folder,manifest,allowed){
 const entries=[];
 for(const entry of manifest.compressed_files||[]){
  if(typeof entry.file!=='string'||!entry.file.endsWith('-ktx2.glb')||!allowed(entry.file.replace(/-ktx2\.glb$/,'.glb')))continue;
  try{
   const raw=fs.readFileSync(path.join(folder,entry.file));
   assert(raw.length===entry.bytes&&createHash('sha256').update(raw).digest('hex')===entry.sha256,'Compressed model checksum mismatch');
   assert((readGLB(raw).doc.textures||[]).some(t=>t.extensions?.[BASISU]),'No Basis texture');
   entries.push(entry);
  }catch(e){console.warn('Optional compressed model:',entry.file,e.message);}
 }
 return entries;
}
function keepCompressed(folder,record,source,result,fallback,entries){
 if(!result.converted||!(readGLB(source).doc.textures||[]).some(t=>t.extensions?.[BASISU]))return;
 const file=fallback.replace(/-png\.glb$/,'-ktx2.glb'),out=path.join(folder,file);
 try{
  fs.writeFileSync(out+'.tmp',source);fs.renameSync(out+'.tmp',out);
  entries.push({...record,file,fallback,bytes:source.length,sha256:record.sha256,texture_format:'ktx2'});
 }catch(e){fs.rmSync(out+'.tmp',{force:true});console.warn('Optional compressed model:',file,e.message);}
}
function verifiedVariants(entries,records){
 return [...new Map(entries.filter(c=>records.some(r=>r.file===c.fallback&&r.source_sha256===c.sha256)).map(c=>[c.file,c])).values()];
}

export async function normalizeDoors(root, decode) {
  const manifestPath = path.join(root, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const models = manifest.door_models || {}, output = {};
  const compressed=existingCompressed(root,manifest,file=>/^door\/(?:1k|2k)\.glb$/.test(file));
  let records = manifest.files.filter(f => !f.file.startsWith('door/'));
  for (const quality of ['1k', '2k']) {
    const rel = `door/${quality}.glb`, target = `door/${quality}-png.glb`;
    const original = path.join(root, rel), dest = path.join(root, target);
    if(models[quality]===`/assets/polyhaven/${target}`){
      const record=manifest.files.find(f=>f.file===target);
      try{verifiedOutput(dest,record);records.push(record);output[quality]=models[quality];}
      catch(e){fs.rmSync(dest,{force:true});console.warn('Optional normalized door',quality,e.message);}
      continue;
    }
    if (models[quality] !== `/assets/polyhaven/${rel}`) continue;
    try {
      const source = fs.readFileSync(original);
      const record = manifest.files.find(f => f.file === rel);
      assert(record && createHash('sha256').update(source).digest('hex') === record.sha256, 'Door source checksum mismatch');
      const result = await convertGLB(source, decode);
      fs.writeFileSync(dest, result.raw);
      records.push({ ...record, file: target, bytes: result.raw.length, source_sha256: record.sha256,
        sha256: createHash('sha256').update(result.raw).digest('hex'), md5: createHash('md5').update(result.raw).digest('hex'), texture_format: 'png' });
      keepCompressed(root,record,source,result,target,compressed);
      output[quality] = `/assets/polyhaven/${target}`;
      console.log(`Door ${quality}: ${result.converted} Basis textures converted to PNG; ${result.raw.length} bytes`);
    } catch (error) {
      fs.rmSync(dest, { force: true });
      console.warn(`Optional door ${quality}: ${error.message}; local model active`);
    } finally { fs.rmSync(original, { force: true }); }
  }
  manifest.door_models = output;
  manifest.realism_status = { ...manifest.realism_status, door: Object.keys(output).length ? 'downloaded' : 'local' };
  manifest.files = records;
  manifest.compressed_files=verifiedVariants(compressed,records);
  manifest.bytes = records.reduce((n, f) => n + f.bytes, 0);
  fs.writeFileSync(manifestPath + '.tmp', JSON.stringify(manifest, null, 2));
  fs.renameSync(manifestPath + '.tmp', manifestPath);
  return manifest;
}

// Use the same CSP-safe build-time transcoder for vehicles. The manifest
// retains validated Basis originals as optional compressed GPU variants.
export async function normalizeTraffic(root, decode, folderName='vehicles') {
  assert(['vehicles','premium-vehicles'].includes(folderName),'Invalid vehicle bank');
  const primary=folderName==='premium-vehicles';
  const pattern=primary?/^(boxy-off-roader|grand-tourer|luxury-suv|mid-engine-supercar|muscle-coupe|mustang-fastback)-lod[01]\.glb$/:/^(sedan|hatchback|suv|taxi)-lod[012]\.glb$/;
  const folder=path.join(root,folderName),manifestPath=path.join(folder,'manifest.json');
  if(!fs.existsSync(manifestPath))return null;
  const manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8')),records=[],compressed=[];
  // Rebuilds keep already-verified compressed originals alongside the PNG
  // compatibility bank. The PNG bank remains the source for geometry tests.
  for(const entry of manifest.compressed_files||[]){
    if(typeof entry.file!=='string'||!entry.file.endsWith('-ktx2.glb')||!pattern.test(entry.file.replace(/-ktx2\.glb$/,'.glb')))continue;
    try{
      const raw=fs.readFileSync(path.join(folder,entry.file));
      assert(raw.length===entry.bytes&&createHash('sha256').update(raw).digest('hex')===entry.sha256,'Compressed vehicle checksum mismatch');
      const {doc}=readGLB(raw);assert((doc.textures||[]).some(t=>t.extensions?.[BASISU]),'No Basis texture');
      compressed.push(entry);
    }catch(error){console.warn('Optional compressed vehicle:',entry.file,error.message);}
  }
  for(const record of manifest.files||[]){
    if(typeof record.file==='string'&&record.file.endsWith('-png.glb')&&pattern.test(record.file.replace(/-png\.glb$/,'.glb'))){
      try{verifiedOutput(path.join(folder,record.file),record);records.push(record);}
      catch(e){fs.rmSync(path.join(folder,record.file),{force:true});console.warn('Optional normalized vehicle',record.file,e.message);}
      continue;
    }
    if(!pattern.test(record.file||''))continue;
    const original=path.join(folder,record.file),name=record.file.replace(/\.glb$/,'-png.glb'),dest=path.join(folder,name);
    try{
      const source=fs.readFileSync(original);
      assert(createHash('sha256').update(source).digest('hex')===record.sha256,'Vehicle source checksum mismatch');
      const result=await convertGLB(source,decode),{doc}=readGLB(result.raw);
      assert(!(doc.extensionsRequired||[]).includes(BASISU)&&!(doc.images||[]).some(i=>i.mimeType==='image/ktx2'),'Unconverted vehicle texture');
      const names=new Set((doc.nodes||[]).map(n=>String(n.name||'').toLowerCase()));
      assert(['wheel_fl','wheel_fr','wheel_rl','wheel_rr',...(primary&&record.lod===0?['steering_wheel']:[])].every(n=>names.has(n)),'Missing wheel pivots');
      fs.writeFileSync(dest+'.tmp',result.raw);fs.renameSync(dest+'.tmp',dest);
      records.push({...record,file:name,bytes:result.raw.length,source_sha256:record.sha256,
       sha256:createHash('sha256').update(result.raw).digest('hex'),texture_format:doc.images?.some(i=>i.mimeType==='image/webp')?'webp':doc.images?.some(i=>i.mimeType==='image/jpeg')?'jpeg':'png'});
      // Keep exactly the pinned original bytes, not a second lossy encode.
      // Only publish after the full PNG compatibility conversion validated
      // the embedded images, dimensions and mesh nodes above.
      if(result.converted>0&&(readGLB(source).doc.textures||[]).some(t=>t.extensions?.[BASISU])){
        const file=record.file.replace(/\.glb$/,'-ktx2.glb'),out=path.join(folder,file);
        try{
          fs.writeFileSync(out+'.tmp',source);fs.renameSync(out+'.tmp',out);
          compressed.push({...record,file,fallback:name,bytes:source.length,sha256:record.sha256,texture_format:'ktx2'});
        }catch(error){fs.rmSync(out+'.tmp',{force:true});console.warn('Optional KTX2 variant:',file,error.message);}
      }
      console.log(`Traffic ${name}: ${result.converted} Basis textures converted; ${result.raw.length} bytes`);
    }catch(e){
      fs.rmSync(dest,{force:true});fs.rmSync(dest+'.tmp',{force:true});
      console.warn(`Optional vehicle ${record.file}: ${e.message}; fallback remains active`);
    }finally{fs.rmSync(original,{force:true});}
  }
  if(primary)assert(records.length===12&&new Set(records.map(r=>r.file)).size===12,'Incomplete required primary vehicle bank after conversion');
  manifest.files=records;
  manifest.compressed_files=[...new Map(compressed.filter(c=>records.some(r=>r.file===c.fallback&&r.source_sha256===c.sha256)).map(c=>[c.file,c])).values()];
  manifest.format=primary?'second-live-premium-vehicles-v2':'meshopt-png-v1';manifest.ready=records.length;
  fs.writeFileSync(manifestPath+'.tmp',JSON.stringify(manifest,null,2));fs.renameSync(manifestPath+'.tmp',manifestPath);
  console.log(`Traffic models ready: ${records.length}/${12}`);
  return manifest;
}

// Same validated, CSP-safe conversion for the service fleet and buildings.
export async function normalizeServiceModels(root,decode,folderName='service-models'){
  assert(['service-models','world-models'].includes(folderName),'Invalid model bank');
  const city=folderName==='world-models',pattern=city?/^(annex-(?:wall|window|door|pine|gable|roof|corner|scaffold|bed|shelf)|glass-bus-shelter|power-(?:cooling-tower|factory-hall|substation)|park-(?:rowan|blue-hydrangea|lavender-clump|tulip-cluster|bench|picnic-table)|house-a|house-b|shop-a|shop-b|traffic-light|street-lamp|prop-shelf|prop-checkout|prop-chiller|prop-fridge-row|prop-workbench|prop-wheelchair|construction-frame|construction-excavator|construction-fence|construction-cabin|hotel-radiator|hotel-tv-stand|hospital-ward|hospital-theatre|hospital-reception|hospital-corridor|hospital-corridor-doors|hospital-corridor-tee|hospital-stairs)\.glb$/:/^(fuel|workshop|hospital|ambulance|tow-truck)\.glb$/;
  const folder=path.join(root,folderName),manifestPath=path.join(folder,'manifest.json');
  if(!fs.existsSync(manifestPath))return null;
  const manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8')),records=[],errors=Array.isArray(manifest.errors)?manifest.errors.slice():[];
  const compressed=existingCompressed(folder,manifest,file=>pattern.test(file));
  for(const record of manifest.files||[]){
    if(typeof record.file==='string'&&record.file.endsWith('-png.glb')&&pattern.test(record.file.replace(/-png\.glb$/,'.glb'))){
      try{verifiedOutput(path.join(folder,record.file),record);records.push(record);}
      catch(e){
        fs.rmSync(path.join(folder,record.file),{force:true});
        errors.push({model:record.file.replace(/-png\.glb$/,''),stage:'verification',error:String(e.message||e).slice(0,240)});
      }
      continue;
    }
    if(!pattern.test(record.file||''))continue;
    const original=path.join(folder,record.file),name=record.file.replace(/\.glb$/,'-png.glb'),dest=path.join(folder,name);
    try{
      const source=fs.readFileSync(original);
      assert(createHash('sha256').update(source).digest('hex')===record.sha256,'Service asset checksum mismatch');
      const result=await convertGLB(source,decode),{doc}=readGLB(result.raw);
      assert(!(doc.extensionsRequired||[]).includes(BASISU)&&!(doc.images||[]).some(i=>i.mimeType==='image/ktx2'),'Unconverted service texture');
      fs.writeFileSync(dest+'.tmp',result.raw);fs.renameSync(dest+'.tmp',dest);
      records.push({...record,file:name,bytes:result.raw.length,source_sha256:record.sha256,
        sha256:createHash('sha256').update(result.raw).digest('hex')});
      keepCompressed(folder,record,source,result,name,compressed);
      console.log('Service model ready:',name);
    }catch(e){fs.rmSync(dest,{force:true});fs.rmSync(dest+'.tmp',{force:true});errors.push({model:record.file.replace(/\.glb$/,''),stage:'conversion',error:String(e.message||e).slice(0,240)});console.warn('Optional service model:',record.file,e.message);}
    finally{fs.rmSync(original,{force:true});}
  }
  if(city)for(const key of manifest.expected||[]){
    if(/^(annex-|park-|power-|glass-bus-shelter$)/.test(key))assert(records.some(r=>r.file===key+'-png.glb'),'Missing converted site original: '+key);
  }
  manifest.files=records;manifest.compressed_files=verifiedVariants(compressed,records);manifest.errors=errors;manifest.ready=records.length;manifest.format=folderName+'-v1';
  console.log(folderName+' ready:',records.length,'/',(manifest.expected||[]).length||(city?25:5));
  fs.writeFileSync(manifestPath+'.tmp',JSON.stringify(manifest,null,2));fs.renameSync(manifestPath+'.tmp',manifestPath);
  return manifest;
}

// Plant source files are compressed Tevy GLBs. Reuse the same isolated
// KTX2-to-PNG converter used for doors, buildings and service vehicles.
// Only advertise files after successful validation and conversion.
export async function normalizeVegetation(root,decode){
  const folder=path.join(root,'vegetation'),manifestPath=path.join(folder,'manifest.json');
  const manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
  const keys=['grass','tall','meadow','reeds','cattails','bush','juniper','hedge','daisies','poppies','lily'];
  assert(manifest.version===2&&Array.isArray(manifest.expected)&&manifest.expected.length===keys.length&&keys.every(k=>manifest.expected.includes(k)),'Missing pinned vegetation manifest');
  const records=[],models={},compressed=existingCompressed(folder,manifest,file=>keys.some(k=>file===k+'.glb'));
  for(const record of manifest.files||[]){
    if(!record.kind){records.push(record);continue;} // Poly Haven card records
    const kind=record.kind;
    assert(keys.includes(kind)&&!models[kind]&&record.license==='CC0-1.0'&&record.lod===1&&record.version===1,'Invalid pinned plant record');
    const name=kind+'-png.glb',dest=path.join(folder,name);
    if(record.file===name){
      verifiedOutput(dest,record);records.push(record);models[kind]='/assets/polyhaven/vegetation/'+name;continue;
    }
    assert(record.file===kind+'.glb','Invalid plant filename');
    const sourcePath=path.join(folder,record.file),source=fs.readFileSync(sourcePath);
    assert(source.length===record.bytes&&createHash('sha256').update(source).digest('hex')===record.sha256,'Plant source checksum mismatch');
    const result=await convertGLB(source,decode),{doc}=readGLB(result.raw);
    assert(!(doc.extensionsUsed||[]).includes(BASISU)&&!(doc.extensionsRequired||[]).includes(BASISU)&&!(doc.images||[]).some(i=>i.mimeType==='image/ktx2'),'Unconverted plant texture');
    fs.writeFileSync(dest+'.tmp',result.raw);fs.renameSync(dest+'.tmp',dest);
    records.push({...record,file:name,bytes:result.raw.length,source_sha256:record.sha256,sha256:createHash('sha256').update(result.raw).digest('hex'),texture_format:'png'});
    keepCompressed(folder,record,source,result,name,compressed);
    models[kind]='/assets/polyhaven/vegetation/'+name;
    fs.rmSync(sourcePath);
    console.log('Vegetation model ready:',kind,record.asset_id,result.converted,'converted textures',result.raw.length,'bytes');
  }
  assert(keys.every(k=>models[k]),'Missing prepared vegetation: '+keys.filter(k=>!models[k]).join(', '));
  manifest.files=records;manifest.compressed_files=verifiedVariants(compressed,records);manifest.models=models;manifest.ready=keys.length;manifest.format='vegetation-meshopt-png-v2';
  fs.writeFileSync(manifestPath+'.tmp',JSON.stringify(manifest,null,2));fs.renameSync(manifestPath+'.tmp',manifestPath);
  console.log('All pinned vegetation GLBs ready:',manifest.ready+'/'+keys.length);
  return manifest;
}

async function main() {
  const root = process.argv[2], basisDir = process.argv[3];
  assert(root && basisDir, 'Usage: node convert_door.mjs ASSET_ROOT BASIS_DIR');
  let decoderPromise;
  const decode = async raw => {
    decoderPromise ??= (async () => {
      // Three ships a CommonJS wrapper in an ESM package. Copy only in the build stage.
      const wrapper = path.join(path.dirname(path.resolve(root)), 'door-basis-transcoder.cjs');
      fs.copyFileSync(path.join(basisDir, 'basis_transcoder.js'), wrapper);
      const BASIS = require(wrapper);
      const module = await BASIS({ wasmBinary: fs.readFileSync(path.join(basisDir, 'basis_transcoder.wasm')) });
      module.initializeBasis();
      return makeDecoder(module);
    })();
    return (await decoderPromise)(raw);
  };
  await normalizeDoors(root, decode);
  await normalizeTraffic(root, decode);
  await normalizeTraffic(root, decode,'premium-vehicles');
  await normalizeServiceModels(root,decode);
  await normalizeServiceModels(root,decode,'world-models');
  await normalizeVegetation(root,decode);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
