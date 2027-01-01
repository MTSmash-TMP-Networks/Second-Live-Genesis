# Residential expansion – original model credits

All four models were supplied by the user with embedded CC BY 4.0 author and
source metadata. The prepared game GLBs are adaptations (canonical metric
coordinates, batched and welded geometry, retained original source textures,
localized entrance/ground adjustments and omission of the source street or unrelated landscape).
They retain the same CC BY 4.0 attribution. License:
https://creativecommons.org/licenses/by/4.0/

| Game asset | Original model and author |
| --- | --- |
| residence-deck | [Double storey gabled house with timber deck](https://sketchfab.com/3d-models/double-storey-gabled-house-with-timber-deck-5154198a81084b22bc27b7c919797c13) by [Richard O](https://sketchfab.com/bladesmoker) |
| residence-terrace | [Gabled house with timber terrace](https://sketchfab.com/3d-models/gabled-house-with-timber-terrace-0c08091a0e6346ae89827932492de4a6) by [uliana](https://sketchfab.com/uliana-) |
| residence-concept | [Concept large double storey house](https://sketchfab.com/3d-models/concept-large-double-storey-house-9963650f8dd14621ad6ee217d31e982b) by [Richard O](https://sketchfab.com/bladesmoker) |
| football-field | [Football field](https://sketchfab.com/3d-models/football-field-60331aee1f2e4c7fb545c464855bb378) by [Gazi Akviran](https://sketchfab.com/akviran) |

For reproducible asset preparation run
`python scripts/prepare_residential_assets.py /path/to/originals optional-residential`
with NumPy and SciPy installed. Production builds copy the existing prepared bank;
no downloads from Sketchfab are attempted at game startup or build time.

The V0.17.5 Concept villa retains the authored garage, courtyard, roofs, driveway and site landscaping. Its separate embedded street is replaced by a Free World road connection. The manifest includes an offline metric grade cache for the parcel.
