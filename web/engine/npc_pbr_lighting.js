import * as THREE from 'three';

// Three's physical BRDF still executes the full GGX/clearcoat/sheen math
// when a point/spot light is outside its authored range, switched off,
// or fully shadowed. With exactly zero RGB incident light every term it
// would accumulate is zero. Keep the native light count, attenuation,
// shadow sampling and all nonzero contributions unchanged.
const include='#include <lights_physical_pars_fragment>';
const physical=THREE.ShaderChunk.lights_physical_pars_fragment;
const entry=physical.indexOf('void RE_Direct_Physical(');
const body=entry<0?-1:physical.indexOf('{',entry);
const optimized=body<0?null:physical.slice(0,body+1)+
 '\n\tif ( all( equal( directLight.color, vec3( 0.0 ) ) ) ) return;\n'+physical.slice(body+1);
export function skipZeroNpcLight(shader){
 if(optimized)shader.fragmentShader=shader.fragmentShader.replace(include,optimized);
}
