import assert from 'node:assert/strict';
import options from './character_options.json';
import {ROCKETBOX_CATALOG,resolveRocketboxLook,outfitParts,hotelNpcProfile,isGreetingTrack} from './rocketbox_look.js';
const defaults=Object.fromEntries(Object.entries(options).map(([k,v])=>[k,v.default]));
assert.equal(ROCKETBOX_CATALOG.models.length,20);
assert.equal(options.model.values.length,26);
assert.equal(resolveRocketboxLook(defaults,options).model.id,'ryan');
assert.equal(resolveRocketboxLook({...defaults,body:3},options).model.id,'emma');
const chosen=new Set();
for(let model=1;model<options.model.playerOnlyFrom;model++){
 const look=resolveRocketboxLook({...defaults,model},options);
 assert.match(look.model.file,/^[a-z]+_(formal|casual|smart)\.glb$/);
 assert.match(look.model.sha,/^[a-f0-9]{40}$/);
 assert.ok(look.model.size>1000000);chosen.add(look.model.file);
}
assert.equal(chosen.size,20);
for(const key of ['height','top','topColor','trousersColor']){
 const results=new Set();
 for(let i=0;i<options[key].values.length;i++)results.add(JSON.stringify(resolveRocketboxLook({...defaults,[key]:i},options)));
 assert.equal(results.size,options[key].values.length,key);
}
const parts=new Set(['Outfit_original','Skin_original','Outfit_formal','Skin_formal','Top_shirt','Skin_shirt','Top_tee','Skin_tee','Trousers','Shoes']);
assert.deepEqual([...outfitParts('tee',parts).visible],['Top_tee','Skin_tee','Trousers','Shoes']);
assert.deepEqual([...outfitParts('formal',parts).visible],['Outfit_formal','Skin_formal']);
parts.delete('Outfit_formal');assert.equal(outfitParts('formal',parts).top,'original');
console.log('Rocketbox: 20 identities, supported outfit controls and old profile mapping validated');

const npc=hotelNpcProfile(defaults,ROCKETBOX_CATALOG),staff=resolveRocketboxLook(npc,options);
assert.equal(staff.model.id,'daniel');assert.equal(staff.top,'formal');assert.equal(staff.tint,null);
for(const key of Object.keys(options))assert.ok(Number.isInteger(npc[key])&&npc[key]>=0&&npc[key]<options[key].values.length,key);
for(const name of ['mixamorigRightArm.quaternion','mixamorig:LeftForeArm.quaternion','mixamorigRightHandThumb1.quaternion','mixamorigRightShoulder.quaternion'])assert.ok(isGreetingTrack(name),name);
for(const name of ['mixamorigHips.position','mixamorigRightLeg.quaternion','mixamorigRightArm.position','mixamorigSpine.quaternion','Root.position'])assert.ok(!isGreetingTrack(name),name);
console.log('Hotel staff: fixed formal identity and upper-body-only greeting mask validated');

for(let model=21;model<=25;model++){
 const a=resolveRocketboxLook({...defaults,model,top:0,topColor:1},options);
 assert.ok(a.model.customPlayer);assert.equal(a.top,'original');assert.equal(a.tint,null);
 assert.equal(a.model.index,model);
}
console.log('Additional player catalog indices are separate from the 20 Rocketbox identities');
