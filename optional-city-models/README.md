# Lizenzierte Stadt- und Service-GLBs (Update-only)
Dieses Verzeichnis enthält absichtlich keine Rockstar-Spieldateien. GTAX/FiveM-Kompatibilität ist keine Lizenz für ein unabhängiges Spiel. Nutze selbst erstellte oder ausdrücklich für die Einbindung und Auslieferung in Second Live freigegebene Modelle. Die Modelle werden beim regulären Docker-Build lokal verarbeitet und an Spielclients ausgeliefert; ein Kauf von GTA allein erteilt keine solche Freigabe.

Dateinamen: `house-a.glb`, `house-b.glb`, `shop-a.glb`, `shop-b.glb`, `fuel.glb`, `workshop.glb`, `hospital.glb`, `ambulance.glb`, `tow-truck.glb`, `traffic-light.glb`, `street-lamp.glb`.

Voraussetzungen: GLB 2.0, eingebettete Texturen, höchstens 12 MiB und 180.000 Dreiecke pro Modell, keine Draco-Kompression. Gebäude mit Vorderseite +Z, möglichst zentrierter Eingang, separate benannte Türflügel und leere spielbare Erdgeschossfläche. Abschleppwagen: freies, durchgehendes Pritschendeck, Räder auf Bodenhöhe und möglichst getrennte Räder/Ladefläche. Die Geometrie wird auf die vorhandenen Spielmaße und den Boden ausgerichtet.

Beispiel für `manifest.json` (SHA-256 des tatsächlichen GLB einsetzen):
```json
{"models":{"tow-truck":{"author":"Urheber","source":"https://example.com/asset","license":"CC-BY-4.0","sha256":"SHA256-DER-DATEI"}}}
```
Zulässige Lizenzkennungen: CC0-1.0, CC-BY-4.0, owned (eigene Rechte zur Veröffentlichung), licensed (ausdrückliche Erlaubnis zur Verwendung und Auslieferung). Quellen/Urheber/Lizenzen bleiben in der ausgelieferten Modellliste erhalten. Bei CC BY müssen vollständige vorgeschriebene Angaben mitgeliefert werden. Für andere Lizenzbedingungen gilt die jeweilige Erlaubnis; die Kennung selbst begründet keine Rechte.

Der reguläre Docker-Build verwendet geprüfte lokale Modelle vor den automatischen Quellen. Ein fehlerhaftes Paket wird übersprungen; der normale Download bleibt verfügbar. Die Dateien stehen in .gitignore. Ein Host-Updater mit dieser Version übernimmt die festen lokalen Dateien in die Release-Checkouts. Bei einem älteren lokalen Host-Updater zunächst die Projektdateien aktualisieren und den Agenten über start.sh neu starten. Kein Modellpaket-Upload im Handy.

## Ausgewählte Dorfgebäude

- `house-a.glb`: [Suburban House](https://sketchfab.com/3d-models/suburban-house-efcc220c62f641d29a1480e8b221c7b3)
- `shop-a.glb`: [Stone Atelier — Two-Storey Shop with Terrace](https://sketchfab.com/3d-models/stone-atelier-two-storey-shop-with-terrace-1c17febb34cd4953baf8580a0f842b45)

Nur Dorf, nicht Hotel oder Servicegebäude. Vor dem Austausch müssen die tatsächlichen GLBs, Urheber/Lizenzen, eingebetteten Texturen, Bodenkontakt, Eingänge, Kollisionsprofil und Performance geprüft werden. Die Originaldateien liegen noch nicht vor.

## Moderne Alternativen – Build-Kandidaten

- `house-a`: [House Suburban A Kit](https://3d.freegameui.net/en/models/house-suburban-a-kit)
- `house-b`: [House Tokyo Box B Kit](https://3d.freegameui.net/en/models/house-tokyo-box-b-kit)
- `shop-a`: [Tokyo Convenience Store Kit](https://3d.freegameui.net/en/models/tokyo-convenience-store-kit)

Die drei CC0-Modelle werden im Docker-Build über die dokumentierte Detail-API mit Originalgröße und SHA-256-Prüfung heruntergeladen. Texturen werden auf maximal 1024 Pixel (bei Bedarf 768/512) optimiert; Meshes, Node-Namen und Materialkanäle bleiben erhalten. Herkunft, Originalhash und optimierter Hash werden gespeichert. Die bisherigen strengen Prüfungen der Türen, Bodenkontakte, Einrichtung und GLB-Auslieferung bleiben bestehen. Ein Fehler blockiert den Kandidaten-Build statt einen anderen Gebäudeersatz auszuliefern. Explizite lizenzierte Betreiber-Overrides behalten Vorrang. Das bestehende Café bleibt vorläufig erhalten: Die Grab3D- und Vinish-Fassaden besitzen laut Anbieter keinen bestätigten vollständigen Innenraum. Keine Michael-De-Santa-Datei ohne bestätigte Weiterverwendungsrechte.
