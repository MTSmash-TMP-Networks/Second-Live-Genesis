# World visibility and performance

Clear-weather fog (metres, view-space depth):

| Adaptive tier | Previous start/end | New start/end | Near forest detail radius |
| --- | --- | --- | --- |
| Performance | 40 / 75 | 72 / 110 | 50 |
| Balanced | 45 / 85 | 88 / 128 | 60 |
| Details | 50 / 95 | 100 / 145 | 76 |

The camera clips a few metres behind opaque fog. Rain, snowfall and storms still
reduce visibility; the existing coastal and aviation extensions remain. The
additional landscape range does not extend the active actor, shadow, interior,
ground-detail, or fire effect budgets. F3 displays the actual camera clip distance.

The forest uses spatially batched instanced meshes, conservative bounding spheres
and Three.js frustum culling. Distant crowns reuse the near vertex buffers, alpha
textures and instance transforms, but draw alternate foliage cards; small branches
are omitted. A hysteresis band avoids rapid LOD oscillation. The range is quantized
and range checks are throttled to avoid repeated scans in changing weather.

## Optimization inventory

| Technique | Current use / next step |
| --- | --- |
| Frustum culling | Three.js culls bounded forest batches; the viewport test counts only intersecting batches. Keep accurate bounds for moving effects before enabling culling there. |
| Occlusion culling | Candidate for dense city blocks; profile GPU/CPU first. Don't synchronously read back occlusion queries or hide dynamic colliders. |
| Draw-call batching | Existing forest, street, harbor and debris instancing; distant tree branches now omitted. |
| LOD | Existing cars and NPCs, plus distance-dependent crown triangle counts. |
| Billboard impostors | Existing alpha-tested foliage cards; whole-tree or skyline impostors are a future, independently tested asset pipeline. |
| Light baking | Existing cached sunlight shadow map; bake static interior ambient occlusion where appropriate, not changing daylight, fire or destructible surfaces. |
| Object pooling | Existing bounded impact, fire and repair batches; audit remaining transient allocations with profiling. |
| Mesh quantization | Existing Meshopt support and quantized Mustang preparation; assess remaining GLBs individually, preserving collision and door/seat anchors. |
| Trim sheets | Existing shared harbor atlases; extend reusable facade materials when preparing assets. |
| Tree shaking | Existing ESM esbuild bundled/minified renderer and workers; review bundle size as assets/code grow. |
| Audio synthesis | Existing procedural engine/weather/effect sounds; keep generated buffers cached and sound source counts bounded. |
| Procedural generation | Existing deterministic foliage, settlement and facade construction. Generate/bake static details outside hot render loops. |

## Regression checks

The visibility fixture takes 629 tree rows (from a fresh server world, not a
handpicked synthetic scene), tests near-to-far-to-near transitions and compares
six viewpoints in the village and coastal region. Compare the old clear clip,
the extended clip without LOD, and the optimized clear/rain clip. The browser
test also reads a WebGL pixel from a target 100 m ahead in clear weather and
storm conditions. These are geometry/workload and rendering correctness checks,
not a whole-game frame-time benchmark; client GPU, crowded traffic, assets,
shadows and other active effects must still be measured in live gameplay.
