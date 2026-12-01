# Optionale Free-World-NPCs
Das Verzeichnis ist absichtlich leer. Es werden keine GTA-Originaldateien oder Modelle ohne bestätigte Weiterverwendungsrechte kopiert. Für Modelle von Meshy, GTAX, Freecreat oder eigenen Quellen:

1. Ein für die Veröffentlichung im Browser-Spiel lizenziertes, generisches Menschenmodell als GLB herunterladen. Maximal 16 MiB, 80.000 Dreiecke, eingebettete PNG/JPEG/WebP-Texturen, keine Draco-/Meshopt-/Basis-Kompression.
2. In Blender mit Mixamo/Rocketbox-kompatiblen Knochen versehen und native Animationsclips `Idle` und `Walk` einbetten. Dateiname z. B. `npc-01.glb`.
3. SHA-256 berechnen und in `manifest.json` eintragen. Beispiel:

```json
{"models":[{"model":1,"file":"npc-01.glb","source":"https://example.com/model","author":"Urheber","license":"CC0-1.0","sha256":"SHA256-DER-DATEI"}]}
```

Zulässig sind CC0-1.0, CC-BY-4.0 oder eigene Modelle mit gesicherten Rechten (`owned`). Die Angabe wird im lokal ausgelieferten Manifest veröffentlicht. Bei CC BY müssen die Angaben die Lizenzbedingungen vollständig erfüllen. Nur Free-World-NPCs mit dem jeweiligen Charakterindex (1–20) nutzen das Modell; Spieler behalten Rocketbox. Fehlerhafte Pakete werden übersprungen. Ein neuer Docker-Build installiert gültige Dateien automatisch. Keine externen Browser-Downloads.
