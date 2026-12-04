# Performanceprüfung 0.15.94

## Beobachtung und getrennte Ursachen

Beim Laufen erschienen wiederholt „Verbindung wird wiederhergestellt“ und
„Position korrigiert“, auch auf localhost und mit HTTPS. Die Untersuchung
reproduzierte einen Verbindungsfehler und einen davon unabhängigen Fehler der
Bewegungsprüfung. Ein Wechsel zwischen HTTP und HTTPS behebt diese beiden
Fehler nicht.

### Große Originalwelt wird vom eigenen Transport abgewiesen

Das Diagnoseartefakt des vollständigen CI-Laufs
[47327248147](https://github.com/MTSmash-TMP-Networks/Second-Live-Genesis/actions/runs/47327248147)
enthielt allein im Feld `hospital` 13.971.890 Bytes kompaktes UTF-8-JSON.
Der bisherige Server und der Browser begrenzten den entpackten Zustand auf
8 MiB. Der Server brach deshalb den vollständigen Abgleich mit Code 1009 ab,
bevor Gzip überhaupt angewendet wurde. Wiederverbindung und HTTP-Fallback
führten immer wieder in denselben Fehler.

Eine Rekonstruktion aus diesem Originalkrankenhaus, dem produktiven
Kollisionspaket und dem übrigen Inhalt der Quellenfixture bestand im echten
Browser mit **28.247.172 Bytes JSON / 1.754.334 Bytes Gzip**. Dabei wurden
vollständiger Abgleich, kleines Folgedelta, vollständiger Neuabgleich und
Übertragung ohne Gzip geprüft. Diese Größe beschreibt die Rekonstruktion,
nicht sämtliche heruntergeladenen Originalmodelle der ausgelieferten Welt.

Die endlichen Grenzen sind jetzt getrennt: 64 MiB entpacktes JSON oder Text,
8 MiB komprimierte Binärframes und weiterhin 16 KiB Clientbefehle. Übergroße
entpackte Streams werden tatsächlich abgebrochen. Der erste Zustand geht
danach in kleine Folgeänderungen über; Pollraten wurden nicht erhöht.

### Verspätete Positionsmeldungen verbrauchen die falsche Zeitspanne

Eine langsame Weltantwort konnte eine alte Gehposition im geordneten Socket
aufhalten. Der bisherige Server setzte deren Bewegungszeit bei der späten
Verarbeitung auf den aktuellen Zeitpunkt. Die folgende aktuelle Position
enthielt die reguläre Bewegung aus der Wartezeit, erhielt aber nur das kleine
Zeitbudget seit der unmittelbar vorherigen Verarbeitung.

Die Regression verwendet zwei echte Konten und Browserclients, den
Produktionsworker, den Python-Host und die tatsächlichen Funktionen
`freePoll`, `freeWalkPoll`, `freeMove`, `applyFreeSnapshot` und `freeRequest`.
Die Netzwerk- und Korrekturfunktionen laufen unverändert. Die begrenzte
Fixture erzeugt gültige Gehpositionen und ersetzt Darstellung, UI, Fokus und
clientseitige Szenenkollision. Die verbindliche Kollisionsprüfung bleibt im
echten Host.

| Versuch | Alter Server | Korrigierter Server |
| --- | --- | --- |
| Normales Gehen ohne verzögerte Antworten | Keine falschen Korrekturen | Keine falschen Korrekturen |
| 400 ms verzögerte Weltantworten, 2,4 Sekunden Gehen | Je Client 5 falsche `movement-limit`-Korrekturen | Je Client 0 falsche Korrekturen |
| Tatsächlicher Weg bei rund 8,15 m lokaler Bewegung im verzögerten alten Lauf | Nur 1,73 / 1,80 m Fortschritt | Abweichung von integrierter gültiger Bewegung unter 0,001 m |
| Verbindungsabbrüche / Transportfehler im verzögerten Lauf | 0 / 0 | 0 / 0 |

Der Server führt nun pro Spieler ein begrenztes Bewegungsguthaben auf seiner
eigenen monotonen Uhr. Er verbraucht es für angenommene Bewegung, statt
ungenutzte Zeit bei einer verspäteten alten Position zu verlieren. Die
bisherige maximale Zeitreserve von 1,5 Sekunden bleibt erhalten. Lebenswechsel
und verbindliche Positionsänderungen setzen das alte Guthaben zurück.
Clientzeitstempel werden dafür nicht benötigt.

Die acht zusätzlichen Serverprüfungen decken verzögerte geordnete Positionen,
zwei unabhängige Spieler, diagonalen Sprint, zu schnelle und zeitgleiche Pakete,
langes Stehen, Respawn, Positionswechsel, bestehende Falltoleranz, echte Wände,
sichere Teilstrecken und ungültige oder abgelaufene Leases ab.

### HTTP-Fallback hat eine kleinere Grenze als der Socket

Ein gültiger Laufpfad mit 64 Punkten und normalen Gleitkommazahlen kann die
bisherige HTTP-Grenze von 4.096 Bytes überschreiten. Derselbe Befehl passt in
die bereits vorhandenen 16 KiB des Sockets. Der neue Hosttest reproduziert die
alte HTTP-Antwort 413 und prüft nach der Korrektur die tatsächlich akzeptierte
Endposition. Ein Befehl über 16 KiB wird weiterhin abgewiesen. Die Änderung
betrifft ausschließlich die Weltbefehle; andere Endpunkte behalten ihre
eigenen Grenzen.

## Unnötige CPU-Arbeit beim Laden von NPC-Bildern

Der hashgeprüfte Original-Ryan enthält 21 eingebettete Bilder mit zusammen
5.238.580 komprimierten Bildbytes. Deren FNV32-Hash und exakter Vergleich
verwendeten bisher einen Iterator beziehungsweise einen Callback pro Byte.
Indexierte Schleifen liefern identische Werte mit wesentlich weniger Aufwand.

Messung im echten Chromium, acht abwechselnde Durchläufe beider Varianten:

| Isolierte Verarbeitung der Originalbilder | Vorher | Nachher |
| --- | ---: | ---: |
| FNV32-Hash | 47–51 ms | 5,8–8,7 ms |
| Exakter Bytevergleich einschließlich Vergleichskopie | 46,7–49,3 ms | 5,8–7,6 ms |

Diese Arbeit tritt bei der Bildvorbereitung und Wiederverwendung auf, nicht
bei jedem Renderbild. Die Messung enthält weder GLTF-Aufbau noch GPU-Uploads
und ist kein Gesamt-FPS-Vergleich. Regressionen prüfen feste Hashwerte,
unterschiedliche Längen und eine echte FNV-Kollision: verschiedene Bildbytes
bleiben auch bei gleichem Hash getrennt. Das tatsächliche Originalmodell wurde
zweimal geparst; die 21 Bilder teilen weiterhin die erwarteten 19 Sources und
geben sie erst nach dem letzten Besitzer frei.

## Weniger Vergleichsarbeit unter der gemeinsamen Serversperre

Eine globale Weltrevision konnte das unveränderte große Krankenhaus erneut
an die Deltaermittlung liefern. Die bisherige Python-Rekursion durchlief
Geometrie und Reparaturmetadaten dabei auch dann vollständig, wenn nur eine
Straßenlaterne beschädigt war. Währenddessen mussten andere Spieler auf die
gemeinsame Weltsperre warten.

Ein begrenzter Cache vergleicht jetzt vollständige typgetreue Bytes der
statischen Komponenten. Identische Daten verwenden den bereits abgetrennten
Ausgangszustand. Bei tatsächlichen Änderungen überspringt derselbe exakte
Vergleich unveränderte Geometriezeilen. Die Quelldaten werden bei jeder
Lieferung erneut geprüft; eine Änderung am selben Objekt bleibt sichtbar.
Boolean und Zahl bleiben unterscheidbar. Das JSON-Protokoll ändert sich nicht.

Die folgenden einzelnen Vorher-/Nachherpaare stammen aus der echten
`FreeWorld` mit dem rekonstruierten Originalkrankenhaus und einem gleichzeitig
wartenden zweiten Fußgänger. Sie sind isolierte Messungen, keine garantierten
Latenzgrenzen. Die jeweiligen Deltaantworten waren bytegleich.

| Weltänderung | Deltaermittlung vorher → nachher | Anfrage des zweiten Fußgängers vorher → nachher |
| --- | ---: | ---: |
| Straßenlaterne beschädigt | 344,1 → 67,7 ms | 377,6 → 109,3 ms |
| Dorftür geöffnet | 693,7 → 236,9 ms | 752,4 → 300,0 ms |
| Interne Krankenhaustür geändert | 643,6 → 358,5 ms | 701,7 → 412,1 ms |

Gewöhnliche Abgleiche ohne Szenenänderung blieben praktisch gleich:
0,38–0,63 ms vorher und 0,38–0,56 ms nachher in acht Messungen. Der erste
vollständige Zustand benötigt zusätzliche Zeit zum Aufbau der Vergleichswerte:
etwa 1,25–1,44 Sekunden vorher und 1,50–1,64 Sekunden nachher in diesen Läufen.
Der gespeicherte Vergleichscache ist auf 64 MiB pro Verbindung begrenzt; dieser
Originalfall belegte rund 32,2 MiB. Das ist eine Grenze für gespeicherte
Vergleichsbytes, keine Zusicherung über den gesamten Prozessspeicher.

Zwanzig WorldSync-Tests einschließlich Python-/JavaScript-Abgleich sowie eine
unabhängige Folge von 1.000 veränderten Zuständen lieferten dieselben
JSON-Antworten wie zuvor. Geprüft wurden Änderungen am gleichen Objekt,
Typwechsel, Listenreihenfolge, Schlüsselnormalisierung, Wiederabgleich,
Cacheverdrängung, Fehler und Reset.

Ein weiterer Versuch kopierte den ganzen Snapshot, um die Deltaermittlung
außerhalb der Weltsperre auszuführen. Er verkürzte zwar die Sperre, erhöhte
aber durch zusätzliche Allokationen und Verarbeitung die gemessene Wartezeit
des zweiten Spielers von etwa 496 auf 2.187 ms. Diese Variante wurde verworfen.
Bei tatsächlich veränderter großer Geometrie bleibt weiterhin messbarer
Serveraufwand bestehen.

## Geprüfte Taktungen

| Bereich | Ergebnis der Prüfung |
| --- | --- |
| Aktives, fokussiertes Spiel | Gewählte 60 / 120 / unbegrenzte FPS; keine unbeabsichtigte 20-FPS-Grenze |
| Menü und Fokusverlust | Eigene sparsame Darstellung; keine versteckte Begrenzung des fokussierten Spiels |
| Laufbewegung | Bis zu 20 kompakte Positionsmeldungen und 4 lesende Weltzustände pro Sekunde |
| Socket-Ratelimit | 40 Aufträge/s plus begrenzter Burst; normale Laufbewegung liegt darunter |
| Netzwerkplanung | Separater 25-ms-Timer, unabhängig vom Render-Pacer |
| NPC-Posen | Begrenzte Skelettarbeit; Positionen und echte Spieler bleiben pro Frame aktuell |
| Minimap und Interaktionshinweise | Begrenzen HUD-Arbeit, verändern keine Spielerkoordinaten |

Die gefundenen Fehler lagen in Größenprüfung, Zeitzuordnung und vermeidbarer
CPU-Arbeit. Bestehende Grenzen für Warteschlangen, Kollisionsprüfungen und
unzulässige Bewegung bleiben wirksam.

## Reproduktion und Aussagegrenzen

```bash
python -B -m unittest discover -s tests -p test_walk_timing.py
python -B -m unittest discover -s tests -p test_world_socket.py
node scripts/world_socket_browser_smoke.mjs
```

Die Browserprüfung benötigt den bestehenden Playwright-/Chromium-Testaufbau.
`SECOND_LIVE_LARGE_WORLD_FIXTURE` kann auf eine passende rekonstruierte
Weltantwort zeigen. Die gewöhnliche CI verwendet eine selbst erzeugte große
Geometriefixture; die vollständige CI prüft die tatsächliche Originalwelt,
Krankenhaustüren, Etagen und Gehen durch deren Kollisionen.

Der vollständige Lauf des ersten 0.15.94-Stands absolvierte bereits 125,064 m
in 263 Schritten mit 263 Deltaantworten und ohne Positionskorrekturen. Er
scheiterte danach am HTTP-Heartbeat während eines langsamen SwiftShader-Bilds;
das ist kein bestandener vollständiger Lauf. Im Prüfskript werden gewöhnliche
Frame-Abfragen deshalb von unnötigen Kopien des gesamten Krankenhausgraphen
befreit. Der stationäre Heartbeat verwendet die vorhandene kompakte
`walk_sync`-Aktion, anschließend folgt ein gewöhnlicher Weltabgleich. Die
vollständige Geometrie bleibt für Gebäudeprüfungen und Fehlerdiagnosen
verfügbar; Fristen und funktionale Prüfungen bleiben erhalten. Die vollständige
CI führt diesen Prüfablauf gemeinsam mit den Produktionsänderungen aus.

Für die Framerate auf konkreter Hardware bleibt ein Durchlauf mit zwei
vollständig gerenderten Clients maßgeblich. F3 trennt Server-Tickzeit,
Weltantwort, Steuerlatenz, NPC-Posezeit und Positionskorrekturen. Die
[Fahr-/NPC-Prüfung 0.15.93](PERFORMANCE-01593.md) dokumentiert die zusätzlich
übernommenen Korrekturen der Fahrzeugvorhersage und Skelettarbeit.

## Primärquellen

- [MDN: WebSocket](https://developer.mozilla.org/en-US/docs/Web/API/WebSocket)
- [RFC 6455, Abschnitt 10.4](https://datatracker.ietf.org/doc/html/rfc6455#section-10.4)
- [MDN: CloseEvent.code](https://developer.mozilla.org/en-US/docs/Web/API/CloseEvent/code)
- [web.dev: Optimize long tasks](https://web.dev/articles/optimize-long-tasks)
- [MDN: requestAnimationFrame](https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame)
- [Gambetta: Client-Side Prediction and Server Reconciliation](https://www.gabrielgambetta.com/client-side-prediction-server-reconciliation.html)
- [Fiedler: Fix Your Timestep!](https://gafferongames.com/post/fix_your_timestep/)

Die Quellen erklären die technischen Zusammenhänge. Fehlernachweise und
Messwerte in diesem Bericht stammen aus diesem Repository und seinen Tests.
