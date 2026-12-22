# Second Live 0.15.95 im Browser

Verglichen wurden der Stand `dfe9558` und die Änderungen für 0.15.95 am 22. Dezember 2026. Für beide Messungen wurden dieselben vorbereiteten Originalmodelle verwendet. Die beiden Korrekturen am Gebäudebuild waren erforderlich, damit die Profile mit der aktuell verfügbaren Haustür erzeugt werden konnten.

## Verkehr auf dem Server

Der Test nutzt die Spielsimulation mit den echten Gebäude-, Krankenhaus- und Fahrzeugprofilen. Er setzt drei Fahrzeuge eng zusammen. In der Welt sind insgesamt 13 Fahrzeuge, 26 NPCs und zwei Spieler. Einer fährt, einer läuft. Die Uhr der Simulation bewegt sich pro Schritt um 50 ms weiter. Gemessen wurde die Rechenzeit für 200 Schritte ohne Netzwerk und Grafik.

| Kennzahl | Ausgangsstand | 0.15.95, letzter Lauf |
| --- | ---: | ---: |
| Mittelwert | 106,00 ms | 13,20 ms |
| 95. Perzentil | 194,54 ms | 20,12 ms |
| Langsamster Schritt | 253,20 ms | 48,87 ms |
| Positionskorrekturen beim Gehen | 0 | 0 |
| Verschiebung des Fahrzeugs | 14,69 m | 14,69 m |

Ein weiterer Lauf mit denselben Optimierungen ergab 13,64 ms im Mittel, 20,33 ms im 95. Perzentil und einen einzelnen Spitzenwert von 186,81 ms. Die Ergebnisse erlauben keine Zusage für jeden einzelnen Schritt. Der Vergleich erfasst Positionen, Fahrzeugzustände und Gesundheit im Test. Der Prüfwert blieb gleich.

`9778aa92aacaeb1f73d0a9b8d3a23fe77ef377c9317f8d3fd94bdbeb9d3a5a81`

Ein zusätzlicher Test vergleicht 300 zufällige, reproduzierbare Fahrzeuglagen in beiden Reihenfolgen mit einer vollständigen Projektion der Eckpunkte. Er prüft auch den Grenzfall der Berührung sowie nachträglich veränderte Positionen und Umrisse.

## Grafik und Treffer

Chromium mit WebGL 2 und SwiftShader stellte acht Kamerapositionen mit der 1K-Einstellung, dem Profil Performance und einer 480 × 304 Pixel großen Zeichenfläche dar. Für diesen isolierten Vergleich blieben laufende Avatare und die Aktualisierung der Schatten aus. Die Werte erfassen die vom Renderer eingereichte Arbeit. Tatsächliche Bilder pro Sekunde, Lüfterverhalten und Akkulaufzeit auf einem Mac müssen am Gerät gemessen werden.

| Messung | Ausgangsstand | 0.15.95 |
| --- | ---: | ---: |
| Grafikaufrufe, acht Bilder zusammen | 8.280 | 4.515 |
| Eingereichte Dreiecke, acht Bilder zusammen | 11.169.274 | 5.193.821 |
| Grafikaufrufe beim Blick auf die Klinik | 2.222 | 1.177 |
| Dreiecke beim Blick auf die Klinik | 2.809.202 | 1.414.702 |
| Projektion eines Treffers auf 45.000 Dreiecke, Median | 35,73 ms | 1,28 ms |

Bei Straßenmodellen ersetzt getönte Transparenz die Lichtbrechung. Dadurch entfällt die zweite Berechnung der undurchsichtigen Objekte. Straßenabschnitte nutzen dieselben Eckpunkte, Normalen und Texturkoordinaten. Beim Blick zur Eisgrenze stiegen die Aufrufe von 24 auf 27, während die Dreiecke von 264.458 auf 135.552 sanken.

Die Messung der Treffer enthält nur die geometrische Projektion. Die zwölf Vergleiche lieferten exakt dieselben Ausgabedaten einschließlich der Texturkoordinaten. Im vollständigen Chromium-Client funktionierten Kontoanmeldung, Charakterwahl, Hotelzimmer, Hotelflur und der Eintritt in die Free World. Beim Gehen über 2,4 m wurden fünf Delta-Antworten ohne Positionskorrektur verarbeitet. Beim ursprünglichen Test mit einem öffentlichen Laderadius von 125 m meldete der lokale Texturdecoder 35 komprimierte Modelle, vier PNG-Modelle und keinen Dekodierfehler.

Im separaten Zweispielertest in Chromium und Firefox lief der Steuerungskanal weiter, während Antworten der Welt absichtlich um 400 ms verzögert wurden. Diese Prüfung verwendet den echten Server und den Browser-Transport. Sie misst keine Grafikleistung.

## Gemeinsamer Stand von #100 und #101

Das Vorladen der gesamten Karte ließ den Chromium-Tab mit den vollständigen 2K-Texturen aller NPCs beim Laden von 47 der 52 Komponenten abstürzen. Die mitgelieferten NPCs verwenden nun 1K-Texturen. Die Spielerfigur behält das gewählte Profil. Der Test mit sieben Originalfiguren prüft die gemeinsame Nutzung identischer Bilder, die Trennung verschiedener Auflösungen und die Freigabe nach der letzten Nutzung.

Im 2K-Test verzögerte die Shader-Kompilierung die Zustellung von Antworten des Texturdecoders. Der Decoder toleriert nun blockierte Zeit im Hauptthread bis zu einer festen Obergrenze. Ein tatsächlich festhängender Decoder fällt weiter auf PNG zurück. Browser ohne aktive Texturkompression oder mit höchstens 4 GB gemeldetem Arbeitsspeicher erhalten beim Einstieg einen kleineren Bereich von 125 m. Für private Modelle, Mobilgeräte, Hintergrunddownloads und den Datensparmodus bleiben es 55 m.

In den erfolgreichen Chromium-Durchläufen mit 1K und 2K wurden jeweils 26 NPCs, zwölf Fahrzeuge und die Baustelle vorbereitet. Beide erreichten die Free World nach sechs Blickrichtungen mit 37 komprimierten Modellen, vier PNG-Modellen und ohne Dekodierfehler. Das Vorladen hat einen Preis bei Speicher und Ladezeit. Der 2K-Durchlauf brauchte in der Testumgebung rund 44 Sekunden vom Beginn der Vorbereitung bis zum Eintritt. Der Browser lief mit Softwaregrafik und einem 540 × 380 Pixel großen Fenster. Die Tests prüfen außerdem die Wiederherstellung von Sichtbarkeit und Kamera bei einem Abbruch.

## Messungen wiederholen

Die Befehle laufen aus dem Projektverzeichnis mit vorbereiteter nativer Laufzeit, Python 3, Node, dem zum Renderer passenden Three.js 0.170.0 und Playwright mit Chromium. Der Rendertest erzeugt eine temporäre Welt und greift auf lokale Spielmodelle zu. Er verändert keine gespeicherten Spielstände.

```sh
python3 scripts/world_tick_benchmark.py --clustered --frames 200 --assets .sl-native/runtime/web/assets/polyhaven
python3 -m unittest discover -s tests -p test_contact_fast_paths.py
node scripts/world_render_benchmark.mjs .sl-native/runtime/web
node scripts/impact_projection_smoke.mjs
node scripts/world_preload_smoke.mjs
node scripts/world_preload_browser_smoke.mjs
node scripts/world_socket_browser_smoke.mjs
SECOND_LIVE_BROWSER=firefox node scripts/world_socket_browser_smoke.mjs
```

Der Browser-Build erstellt die Bindungen für die mitgelieferte Basis-Version bei der Installation. Ein Wechsel der Three.js-Version erfordert eine neue Prüfung der Bindungen. Die Sicherheitsrichtlinie für Skripte bleibt unverändert. Die Tests liefen auf einem isolierten Linux-System. Ein Docker-Start und eine Messung auf physischer Mac-Hardware waren hier nicht möglich.
