# Primary vehicle assets (Tevy)

The Docker build downloads the five selected CC0 1.0 models directly from their fixed versioned Tevy GLB URLs. No Vinish archive or optional local ZIP is used anymore. LOD0 and LOD1 are detail levels of the same original model, not substitute cars.

| Stable world ID | Tevy asset | Version |
| --- | --- | --- |
| boxy-off-roader | [Crew-Cab Pickup](https://tevy.dev/models/pickup-truck) | 1 |
| grand-tourer | [Electric Grand Tourer](https://tevy.dev/models/electric-gt) | 1 |
| luxury-suv | [Mid-Size SUV](https://tevy.dev/models/suv) | 1 |
| mid-engine-supercar | [Mid-Engine Supercar](https://tevy.dev/models/supercar) | 2 |
| muscle-coupe | [Muscle Car](https://tevy.dev/models/muscle-car) | 1 |

All ten files are required. The build validates the versioned unique-mesh triangle counts (catalogue limits for as-yet unmeasured LOD1 files), four wheel nodes, LOD0 steering, embedded GLB data, and SHA-256 integrity through build-time texture conversion and HTTP delivery. Native vehicle geometry is used to measure the ground plane, size and driver anchor. No browser-side external fetch or procedural vehicle substitution is allowed.
