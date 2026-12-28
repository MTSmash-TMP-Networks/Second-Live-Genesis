# Sonnenstrand

## Liegen und Sonnenschirme

Beide Ausgangsmodelle stammen aus der freien 3D-Bibliothek von Mint. Die
Modellseiten weisen [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/)
aus. Die bearbeiteten GLB-Dateien enthalten je ein Netz und eine eingebettete
JPEG-Textur. Der Browser lädt sie vom Spielserver.

| Datei | Quelle | Dreiecke | Größe |
|---|---|---:|---:|
| `lounger.glb` | [Wooden Sun Lounger](https://mint.gg/free-3d-models/wooden-sun-lounger) | 4 128 | 264 736 Byte |
| `umbrella.glb` | [Patio Umbrella](https://mint.gg/free-3d-models/patio-umbrella) | 3 696 | 242 564 Byte |

Die Bearbeitung mit glTF Transform und meshoptimizer reduziert die Geometrie
und entfernt die zusätzlichen Materialtexturen. Die Farbtexturen messen
1 024 × 1 024 Pixel. Nach der Anpassung der Geometrie wurden die Normalen neu
berechnet.

Die Liege misst 2,15 × 0,86 m. Das Kopfende zeigt nach −X, die Lehne folgt der
Liegepose und die Füße auf der Wasserseite reichen tiefer in den abfallenden
Sand. Der Schirm ist ab Bodenniveau 2,38 m hoch. Sein verkleinerter Standfuß
und das knapp zwei Meter breite Dach passen zu den Abständen am Strand.
Die Streifenfarbe wechselt pro Schirm im Spiel.

## Strandbar

[„Tiki Bar“](https://vinish.dev/free-3d-models/tiki-and-polynesia) von
[vinish.dev](https://vinish.dev/free-3d-models/) unter
[Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/).
Für Second Live wurde die Geometrie auf 9 341 Dreiecke vereinfacht.
Die Pfosten reichen tiefer in den Sand. Materialfarben und Dachtextur
teilen sich ein Material. Der Client setzt das Schild separat vor das Dach.
`tiki-bar.glb` (454 284 Byte) enthält die Quellenangabe und wird lokal geladen.

## SHA-256 der Originaldateien

- [tiki-bar.glb](https://vinish-models.pages.dev/tiki-and-polynesia/tiki-bar.glb) `0c64bfbbc7f028c5a93af88e585347751776887f3c5d3dcfe8d70c9b63a0aa94`

- [wooden-sun-lounger.glb](https://mint.gg/free-3d-models/download/wooden-sun-lounger.glb) `41c99f6a5bb61e30ab98d17fc9feda87595c0b95cd32b8a7999fe095866e104d`
- [patio-umbrella.glb](https://mint.gg/free-3d-models/download/patio-umbrella.glb) `7afddc42a8f569563d2113a84b5d81b9483374908cd01a33e0f903099fb07a45`

Bei Änderungen an einer ausgelieferten GLB-Datei in `web/engine/public_parks.js`
den Parameter `v` auf die ersten zwölf Zeichen ihrer neuen SHA-256-Prüfsumme
setzen.
