# Optionale Free-World-NPCs
Das Verzeichnis ist absichtlich leer. Es werden keine GTA-Originaldateien oder Modelle ohne bestätigte Weiterverwendungsrechte kopiert. Für Modelle von Meshy, GTAX, Freecreat oder eigenen Quellen:

1. Ein für die Veröffentlichung im Browser-Spiel lizenziertes, generisches Menschenmodell als GLB herunterladen. Maximal 16 MiB, 80.000 Dreiecke, eingebettete PNG/JPEG/WebP-Texturen, keine Draco-/Meshopt-/Basis-Kompression.
2. In Blender mit Mixamo/Rocketbox-kompatiblen Knochen versehen und native Animationsclips `Idle` und `Walk` einbetten. Dateiname z. B. `npc-01.glb`.
3. SHA-256 berechnen und in `manifest.json` eintragen. Beispiel:

```json
{"models":[{"model":1,"file":"npc-01.glb","source":"https://example.com/model","author":"Urheber","license":"CC0-1.0","sha256":"SHA256-DER-DATEI"}]}
```

Zulässig sind CC0-1.0, CC-BY-4.0 oder eigene Modelle mit gesicherten Rechten (`owned`). Die Angabe wird im lokal ausgelieferten Manifest veröffentlicht. Bei CC BY müssen die Angaben die Lizenzbedingungen vollständig erfüllen. Nur Free-World-NPCs mit dem jeweiligen Charakterindex (1–20) nutzen das Modell; Spieler behalten Rocketbox. Fehlerhafte Pakete werden übersprungen. Ein neuer Docker-Build installiert gültige Dateien automatisch. Keine externen Browser-Downloads.

## Sonder-NPC / gelegentliches Dorfereignis

Der Sonder-NPC verwendet vorläufig den vorhandenen männlichen Charakterindex 9. Für diesen Index ist ein eigenes, rechtmäßig auslieferbares, animiertes `npc-09.glb` vorgesehen. Gewünschte Referenz: [GTA V Michael De Santa 2025](https://sketchfab.com/3d-models/gta-v-michael-de-santa-2025-4bdf434225324f3e81928b7287ae42b5). Die konkrete Datei und Lizenz konnten noch nicht geprüft werden. Eine Modell-Upload-Lizenz allein genügt nicht, wenn Rechte an einer fremden Spielfigur fehlen. Keine GTA-Dateien herunterladen oder veröffentlichen, bis die nötigen Rechte und die Rig-Kompatibilität vorliegen. Spieleravatare bleiben unverändert.

## Betreiber-lokaler Sonder-NPC

Ein konvertiertes Modell kann mit `scope: "village-event"` und `model: 9` ausschließlich an den besonderen Dorfbesucher gebunden werden. Dieselbe Datei bleibt beim Fahrzeugwechsel erhalten. Ein normaler Charakter mit Index 9 verwendet dieses Override nicht. Die Modell- und Manifestdateien sind durch .gitignore ausgeschlossen und werden vom Host-Updater bei einem neuen Build übernommen. Für eine ausdrückliche, anderweitig erteilte Nutzungserlaubnis ist `license: "licensed"` mit nichtleerem `permission`-Nachweis zulässig; eine bloße Modell-Datei oder dieser Eintrag begründen keine Nutzungsrechte. Keine privaten Modellbytes im Repository.
