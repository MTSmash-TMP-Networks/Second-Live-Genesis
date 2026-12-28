# Asset-Herkunft und Lizenzen

## Fuhrpark

- [Fahrzeugmodelle und Lizenzen](optional-vehicles/fleet/README.md) für beide Golf, Malibu, Corvette, Silverado und Alpina. Die sechs internen Kennungen stehen weiterhin für dieselben Stellplätze. Die früheren Pkw sind im aktiven Build ersetzt.
- [TITAN X01 Military Tank](https://sketchfab.com/3d-models/titan-x01-military-tank-animated-3d-model-c19d61ee531e4de894defdeb41d54b1a) von [Arif | 3D Assets](https://sketchfab.com/arifxten3d) unter [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Für die zwei Detailstufen wurden Geometrie und Texturen reduziert, Kettenglieder nachmodelliert und Drehpunkte neu verankert.
- [Rettungsdienst](optional-vehicles/medical/README.md) mit lokalem Import des Krankenwagens und der Trage.

## Hafenviertel

Die folgenden beiden Modelle stehen unter [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
Die bearbeiteten Fassungen liegen in [optional-harbor](optional-harbor/).

- [Pizzeria](https://sketchfab.com/3d-models/pizzeria-82bd5312fe3c45f1ae4a6e93fe9dc89c) von [Elbolillo](https://sketchfab.com/Elbolilloduro). Das Gebäude wurde aus dem Straßenzug ausgeschnitten, der Eingang geöffnet und die Texturen in einem Atlas zusammengefasst. Gastraum, Fassade, Lichtflächen und Glas werden getrennt dargestellt.
- [Low Poly Tree Scene Free](https://sketchfab.com/3d-models/low-poly-tree-scene-free-89daa5e21f0d4f08a59dba0d566e88bd) von [Nicholas-3D](https://sketchfab.com/Nicholas01). Ein Baum wurde herausgelöst, skaliert und mit verkleinerten Texturen und vereinfachten Materialien für die Mehrfachverwendung aufbereitet.

Das optionale lokale Modellpaket [City Props Collection volume 1](https://sketchfab.com/3d-models/city-props-collection-volume-1-32b8b82bb1e9489c993799c91967a916) von [TampaJoey](https://sketchfab.com/TampaJoey)
steht unter der [Sketchfab Standard License](https://sketchfab.com/licenses).
Der öffentliche Build enthält eigene Modelle für Haltestelle, Bänke, Lampen, Abfalleimer und Hydrant.

## Buslinie und Sonnenstrand

Drei bearbeitete Modelle von Mint unter CC0 1.0 liegen im Repository.
Docker und der native Build übernehmen sie direkt aus dem Checkout.

- [Short School Bus](https://mint.gg/free-3d-models/short-school-bus) – [Anpassung für Linie 1](optional-vehicles/school-bus/README.md)
- [Wooden Sun Lounger](https://mint.gg/free-3d-models/wooden-sun-lounger) und [Patio Umbrella](https://mint.gg/free-3d-models/patio-umbrella) – [Maße und Bearbeitung](optional-beach/README.md)

Die [Tiki Bar von vinish.dev](https://vinish.dev/free-3d-models/tiki-and-polynesia)
steht unter [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
Die [bearbeitete Strandbar](optional-beach/README.md#strandbar) wird ebenfalls mitgeliefert.

## Startraum

Die Originaldateien für den Startraum werden erst beim Docker-Build heruntergeladen. Inventarfotos sind weiterhin optional. Die nachstehenden Asset-Seiten wurden fuer den v0.6-Startraum ausgewaehlt und recherchiert.

- [Wooden Floor 01](https://polyhaven.com/a/wooden_floor_01) — Charlotte Baglioni, Rico Cilliers; CC0, 2 m
- [White Plaster 02](https://polyhaven.com/a/white_plaster_02) — Rob Tuytel; CC0, 1 m
- [Oak Veneer 01](https://polyhaven.com/a/oak_veneer_01)
- [Rough Linen](https://polyhaven.com/a/rough_linen)
- [Sofa 02](https://polyhaven.com/a/sofa_02)
- [Modern Coffee Table 01](https://polyhaven.com/a/modern_coffee_table_01)
- [Modern Arm Chair 01](https://polyhaven.com/a/modern_arm_chair_01)
- [Wooden Table 02](https://polyhaven.com/a/wooden_table_02)
- [Lebombo](https://polyhaven.com/a/lebombo)
- [Kiara Interior](https://polyhaven.com/a/kiara_interior)
- [Brown Photostudio 04](https://polyhaven.com/a/brown_photostudio_04)

[Poly Haven Asset-Lizenz (CC0)](https://polyhaven.com/license) | [API-Dokumentation](https://polyhaven.com/our-api) | [API-Nutzungsbedingungen](https://github.com/Poly-Haven/Public-API/blob/master/ToS.md)

Three.js 0.170.0 (MIT): die Lizenzdatei aus dem npm-Paket wird beim Build als `web/engine/THREE-LICENSE.txt` mitgeliefert. esbuild 0.25.10 wird ausschliesslich als Build-Werkzeug eingesetzt.

## Originalfotos fuer das virtuelle Testinventar

- [Pistolenfoto](https://commons.wikimedia.org/wiki/File:Kel-Tec_PF-9.png), Jchance, Public Domain (weltweite Freigabe durch Urheber).
- [Gewehrfoto](https://commons.wikimedia.org/wiki/File:Vahan2.JPG), Manasian, Bearbeitung Hohum, Public Domain (weltweite Freigabe durch Urheber).

Die Originalbilder werden beim Build lokal gespeichert, wenn verfuegbar. Bei einem Ausfall bleibt das vorhandene virtuelle 3D-Testmodell aktiv. Die gewuenschten Originalbilder koennen alternativ aus den oben verlinkten Dateiseiten geladen und als `optional-photos/pistol.png` bzw. `optional-photos/rifle.jpg` abgelegt werden. Bei lokalen Dateien wird die Herkunft nicht automatisch verifiziert. Fotos dienen nur dem Inventar, nicht der 3D-Spielansicht.

[Rapier 3D JavaScript](https://rapier.rs/docs/user_guides/javascript/getting_started_js/) 0.17.3, Apache-2.0, Lizenz `web/engine/RAPIER-LICENSE.txt`.

## Optionale v0.6.1-Assets

Die ausgewählten Poly-Haven-IDs `residential_garden`, `service_pistol` und `bolt_action_rifle_7_62` werden im optionalen Importer geprüft; falls die API sie nicht liefert oder ein Download fehlschlägt, bleibt die lokale Ersatzdarstellung aktiv. Die tatsächliche Live-Verfügbarkeit wurde hier nicht getestet.

## v0.6.4 – optionale Schlafzone

- [Vintage Day Bed](https://polyhaven.com/a/vintage_day_bed) – Aron Łyczek, CC0; 1K-glTF und lokale Abhängigkeiten, für beide Profile.
- [Painted Wooden Nightstand](https://polyhaven.com/a/painted_wooden_nightstand) – Kirill Sannikov, CC0; 1K-glTF.
- Lokale Stoff-, Lampen-, Requisiten- und VFX-Geometrie: im Projektcode erzeugt. Bestehende PBR-Stofftexturen werden weiterverwendet.
- Der optionale Downloader lädt diese Dateien beim Docker-Build, validiert Größe/Prüfsummen und fällt bei Fehlern auf die lokale Geometrie zurück. Die Modellseite wurde geprüft, die echten Downloads und visuelle Darstellung konnten in der Entwicklungsumgebung nicht geprüft werden.
- In v0.6.4 wurden externe Mehrfach-Waffenmodelle nicht im Viewmodel benutzt; ab v0.6.6 wird eine einzelne Darstellungsgruppe gefiltert. Fotos bleiben ausschließlich Inventarbilder.

## v0.6.6 – Original-Spielrequisiten und Oberflächenmarkierungen

- [Service Pistol](https://polyhaven.com/a/service_pistol) und [Bolt Action Rifle](https://polyhaven.com/a/bolt_action_rifle_7_62), Mateusz Sadek, laut jeweiligen Modellseiten CC0; rein visuelle Spielassets.
- Diese bereits im optionalen Importer vorhandenen Originalmodelle werden jetzt tatsächlich für die Darstellung geladen. Die Szenen können Varianten und loses Zubehör enthalten. Der Renderer wählt eine zusammenhängende Mesh-Gruppe, skaliert sie auf die bisherige visuelle Referenz und verwirft nicht passende Importdaten. Die tatsächliche Gruppierung der Originaldateien konnte mangels DNS-Zugriff noch nicht visuell geprüft werden.
- Alternative für eine spätere stilisierte Asset-Auswahl: [Quaternius Sci-Fi Modular Gun Pack](https://quaternius.com/packs/scifimodularguns.html) (CC0, glTF, zusammengebaute fiktive Spielmodelle); nicht in diesem Build integriert.
- Poly Haven weist in seiner [FAQ](https://docs.polyhaven.com/de/faq) auf mögliche Rechte an realen Designs hin. CC0 betrifft das bereitgestellte Asset, nicht automatisch fremde Marken-/Designrechte.
- Treffermarkierungen: selbst erzeugte kosmetische Texturen, [Three.js DecalGeometry](https://threejs.org/docs/pages/DecalGeometry.html) (MIT). Keine realen Waffendaten oder Ballistik.

## v0.6.7 – Recherche und Darstellung

- Die in v0.6.6 verwendeten Poly-Haven-Originalspielmodelle bleiben erhalten. Inventarbilder werden jetzt lokal aus ihnen bzw. dem Ersatzmodell gerendert.
- Geprüfte Kandidaten für spätere echte Avatar-Rigs: [FPS arms, rigged only (para, CC0)](https://opengameart.org/content/fps-arms-rigged-only), FBX/Blend, keine fertige Produktionsanimation; [Posable anatomical right hand (CC0)](https://www.innerscene.com/tools/library/3d-parts/posable-anatomical-right-hand-f6098b4f), GLB. Die Dateien und Posen konnten hier nicht geladen und geprüft werden und werden deshalb noch nicht eingebunden.
- Technikreferenz (keine übernommenen Spielassets): [EA über teilbasierte Frostbite-Zerstörung](https://www.ea.com/news/how-battlefield-6-redefined-destruction), [Rapier World API](https://www.rapier.rs/javascript3d/classes/World.html). Eigenständige abstrakte Spielzell-Implementierung, kein Frostbite-Code.

## WebXR-Originalhandmodelle (v0.6.8)

- Quelle: https://github.com/immersive-web/webxr-input-profiles/tree/f4992299601614adbfefd398dc8e281556bb7444/packages/assets/profiles/generic-hand
- MIT-Lizenz des Assets-Pakets, Copyright (c) 2019 Amazon; Lizenztext in `optional-hands/LICENSE.txt`. Die standardisierten Handmodelle wurden laut Meta-WebXR-Dokumentation von Meta zur Bibliothek beigetragen: https://developers.meta.com/vr/documentation/web/webxr-hands/
- Linkes GLB: Git-Blob SHA `670ec9bed67d3e509859641d2194a9cab7d9fc29` (94572 Bytes).
- Rechtes GLB: Git-Blob SHA `215f50d70fb7a5a884025b508cf5c58230913371` (94004 Bytes).
- Die Originaldateien enthalten je 25 Skelettgelenke und ein Material ohne Bildtexturen. Die Spielpose und Hautmaterialien werden im Renderer angepasst. Die Dateien werden beim Build lokal übernommen oder von der festgelegten Revision geladen und verifiziert.
- Recherchierte Alternative für fototexturierte Arme: https://opengameart.org/content/fps-arms-rigged-only (para / MakeHuman, CC0, FBX/Blend). Nicht integriert, da Konvertierung und Posen noch nicht geprüft sind.

### M16-Spielrequisite (v0.6.9)
- Bevorzugt: „M16 rifle“ von Osmic (CC BY 3.0), https://opengameart.org/content/m16-rifle, Originalarchiv https://opengameart.org/sites/default/files/m16.zip, https://creativecommons.org/licenses/by/3.0/. Anpassungen: bereinigtes OBJ, Darstellungsmaterial und Skalierung für Second Live. Namensnennung im Inventar und Asset-Manifest.
- Ersatzquelle: „Low Poly Weapon Pack“ von byzmod3d, CC0, https://opengameart.org/content/low-poly-weapon-pack, https://opengameart.org/sites/default/files/m16.obj.
- Beide Downloads sind optional und finden ausschließlich im Docker-Build statt. Archive werden ohne Extraktion beliebiger Dateipfade gelesen; Größen und Geometrie begrenzt, externe Materialbibliotheken entfernt und lokale Prüfsummen erzeugt. Bei Ausfall beider Quellen bleibt eine stilisierte lokale Spielrequisite verfügbar. Kein Fertigungsmodell oder reale Waffensimulation.

## World Capture: KI-Modelle

- Depth Anything V2 Small: https://github.com/DepthAnything/Depth-Anything-V2 (Apache 2.0 für Small), ONNX-Konvertierung https://huggingface.co/onnx-community/depth-anything-v2-small. Modell-URL und SHA256 in capture_compute.py fixiert.
- SegFormer B0 ADE20K: https://huggingface.co/Xenova/segformer-b0-finetuned-ade-512-512 und https://huggingface.co/nvidia/segformer-b0-finetuned-ade-512-512. Nichtkommerzielle Forschung/Evaluation, ausdrücklich optional und standardmäßig deaktiviert. Vor kommerzieller Nutzung durch ein entsprechend lizenziertes Modell ersetzen.
- Modelle werden nicht im Git-Repository verteilt, sondern vom lokalen Worker bei Bedarf heruntergeladen und geprüft. Bilddaten bleiben im lokalen Datenvolume.

## v0.7.1 – Tür und Audio

- Wooden Interior Door (tevy), CC0 1.0, https://tevy.dev/models/wooden-interior-door – gepinnte GLB-Version v1 (LOD0 und LOD1). Optionaler Download beim Docker-Build; externe Originaldateien konnten in der Entwicklungsumgebung nicht abgerufen werden. Keine Pflichtabhängigkeit.
- Spielgeräusche: eigene prozedurale Spiel-Soundeffekte in web/audio.js; keine Originalaufnahmen realer Waffen, keine externen Audiodateien.
- Virtuelles Smartphone: eigenes UI, keine Apple-Grafikdateien.

### Door decoder update (0.7.4)
The pinned CC0 door source documents meshopt geometry and KTX2 textures: https://tevy.dev/docs . The matching Three.js 0.170.0 decoder and Basis transcoder are served locally; Draco remains unsupported. The original GLB is optional and the local door remains available. Actual source GLB/WebGL validation still requires a live Docker/browser test.

### Door texture hotfix (0.7.5)
The optional Tevy GLBs are normalized during the Docker build by `scripts/convert_door.mjs`, using the Basis Universal transcoder shipped with Three.js 0.170.0 only inside the Node build stage. LDR KTX2 textures become embedded RGBA PNGs; Meshopt geometry, source/license metadata and material references are retained. Output records include checksums and the original source SHA-256. The browser does not receive a Basis transcoder, so its existing CSP does not require `unsafe-eval`. File names change to `1k-png.glb` and `2k-png.glb`. Conversion failures omit the affected optional model; browser load timeouts preserve the procedural door. The synthetic conversion test checks PNG fidelity and GLB/manifest integrity; the actual source asset and native WebGL rendering have not been tested in the restricted development environment.

### Mustang Fastback (Archiv für Regressionstests)

The optional-vehicles/mustang bank contains optimized derivatives of the user-supplied “2022 Shotgun '67 Mustang Fastback Weaver Customs” by [Ddiaz Design](https://sketchfab.com/ddiaz-design), [original model](https://sketchfab.com/3d-models/2022-shotgun-67-mustang-fastback-weaver-customs-ee5465ab99074eaeb3e1fa9930e93ebe), [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). The project owner confirmed the necessary rights for use and publication. See the accompanying LICENSE.txt; the original file is not modified. The supplied Mustang is not part of the Tevy CC0 model bank.

### Weapons Pack Lowpoly Pro

Eight isolated visual assets from the user-supplied [Weapons Pack Lowpoly Pro](https://sketchfab.com/3d-models/weapons-pack-lowpoly-pro-094a428a5dc54bb1a7a06eabae6b7f87) by [00amza](https://sketchfab.com/00amza), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The eight local GLBs retain their textures and attribution; see optional-weapons/LICENSE.txt. Changes are extraction, game-art orientation and vertex welding. The original upload remains unchanged. The visual replacements for the established slots are M9 (pistol), AWP (rifle), M4A1 (m16), and M1014 (shotgun); server IDs, gameplay and saved inventories are unchanged. The earlier downloaded standard props are not selected by the renderer for these slots. The launcher retains its existing appearance.

### Additional player profile models

Jason, Johnson, Lucia, Franklin and Tommy: user-supplied **Tommy Jason Lucia Lowpoly GTA** by [00amza](https://sketchfab.com/00amza), [source](https://sketchfab.com/3d-models/tommy-jason-lucia-lowpoly-gta-dbf1b3bd2110464b852bf450deee5f59), CC BY 4.0; project owner confirmed necessary rights to use and publish the supplied figures. Original GLB SHA-256 `9a100318dba219ed83cd6f3cbf0ceb6fc5535d935c7420b0c899df114b7110f9`. Adaptations: individual extraction, metre scaling, fitted humanoid skin weights and original animation clips, JPEG texture conversion and meshopt compression. The supplied original is unmodified. Source names appear swapped for Jason/Tommy and Johnson/Franklin; the catalog labels follow the model appearance while file keys and metadata preserve the original source nodes. See `optional-player-avatars/LICENSE.txt`. Models are only selected by player profiles; no additional NPC population.

### Additional Free World NPC

**Blonde Confidence** by [Grauwolf](https://sketchfab.com/Grauwolf), [original model](https://sketchfab.com/3d-models/blonde-confidence-ceff618b423244368bc5a86487236db9), CC BY 4.0 ([license](https://creativecommons.org/licenses/by/4.0/)). The user-provided standing scan was reduced from 891,443 to 23,999 triangles, fitted with a 24-bone humanoid skeleton and original idle/walk clips; the embedded color, normal and metallic/roughness texture atlas is resized to 1024 px. See `bundled-npcs/LICENSE.txt` and `scripts/prepare_blonde_npc.py`. The unmodified source is retained by the operator. Additional resident slot -108; shares no player profile index or operator-local NPC override. Both native and Docker builds verify and include the adapted GLB automatically.
