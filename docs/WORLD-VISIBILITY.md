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

The forest uses spatially batched instanced meshes, conservative bounding boxes and spheres
and Three.js frustum culling. Distant crowns reuse the near vertex buffers, alpha
textures and instance transforms, but draw alternate foliage cards; small branches
are omitted. A hysteresis band avoids rapid LOD oscillation. The range is quantized
and range checks are throttled to avoid repeated scans in changing weather.
A third level replaces distant ground-view tiles with one instanced batch of
crossed, alpha-tested, offline-rendered whole-tree impostors. The atlas contains
six views of the original procedural meshes. Full 3D leaves are retained for
high-altitude and scoped views. Destruction, stumps, regrowth and falling trees
remain in the authoritative world and have no duplicate visual proxy.
The atlas and shader are included in graphics preparation.

At the same longer clear horizon, the six-view local WebGL fixture compares
PR #185 with the new implementation: 714,594 to 471,916 triangles (-34%) and
413 to 292 draws (-29%). Quantized static foliage attributes shrink from
28,864 to 12,464 bytes (-57%) with less than 0.00002 normalized-unit error.
These counts are from an isolated forest, not measured FPS or server time.

## Optimization inventory

| Technique | Current use / next step |
| --- | --- |
| Frustum culling | Three.js culls bounded forest batches; the viewport test counts only intersecting batches. Keep accurate bounds for moving effects before enabling culling there. |
| Occlusion culling | Conservative perspective volumes from 75 verified opaque harbor facade faces. Only fully covered static bounds, maximum eight walls and 192 candidate checks; damaged/partially open walls, dynamic objects, shadow updates, flashlights, XR and hotel previews are excluded. F3 exposes the count. |
| Draw-call batching | Existing forest, street, harbor and debris instancing; one draw per distant living-tree tile including three variants. |
| LOD | Existing cars and NPCs, plus a third distant forest level and distance-dependent crown triangle counts; hysteresis preserves stable transitions. |
| Billboard impostors | Baked whole-tree atlas (2 azimuths × 3 variants), no runtime bake; more skyline and imported-asset impostors can be prepared individually without compromising building damage. |
| Light baking | Static facade trim shading, baked tree impostor shading, and bounded self-occlusion in reusable procedural home-furniture geometry. Dynamic daylight, fires, interiors of imported GLBs and destructible surfaces retain their dynamic lighting. |
| Object pooling | Existing bounded impact, fire and repair batches; audit remaining transient allocations with profiling. |
| Mesh quantization | Existing Meshopt support and Mustang preparation; all immutable village canopy vertex attributes use normalized 16/8-bit buffers. The instance scale preserves original geometry dimensions. Mutable damage, collision and animated models are not blindly requantized. |
| Trim sheets | Existing shared harbor facade atlas and new four-band baked architectural trim texture (bevel, vertical relief, cap, underside) in one material; original GLBs retain their textures. |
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

The advanced regression checks all three tree silhouettes in WebGL, damage and
repair transitions, high-altitude and scope fallback, quantization error and
bytes, baked trim/AO, conservative occlusion in a synthetic scene and real
harbor camera positions, pixel equivalence, and occluder invalidation after
damage. No GPU readback occurs in the game; readbacks are confined to tests.
