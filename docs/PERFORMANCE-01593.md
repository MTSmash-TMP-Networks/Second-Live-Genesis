# Performanceprüfung 0.15.93 und Nachprüfung 0.15.94

## Zusätzlicher Befund aus der vollständigen Originalwelt

Die schnelle CI-Prüfung der Korrekturen bestand. Der anschließende vollständige
[Originalwelt-Lauf](https://github.com/MTSmash-TMP-Networks/Second-Live-Genesis/actions/runs/47327248147)
bestand Build, Modellprüfung, Hotelfenster und Avatar-/Waffenkontakt, scheiterte
aber beim ersten Krankenhaus-Fußweg an einem Verbindungsabbruch. Das echte
Krankenhausfeld im Diagnoseartefakt war bereits 13.971.890 Bytes groß; die
bisherige WebSocket-Grenze von 8 MiB wurde vor der Gzip-Kompression geprüft.
Der Transport schloss daher neue vollständige Zustände mit Code 1009 und fiel
wiederholt auf HTTP zurück.

Version 0.15.94 trennt die Grenzen für komprimierte Übertragung und entpacktes
JSON. Die [Transportdokumentation](WORLD-SYNC.md#vollständige-originalwelt-und-antwortgrenzen)
enthält die gemessenen Größen, die begrenzte Rekonstruktion des Anfangszustands
und die ergänzten Regressionen. Die folgenden Fahr-/NPC-Messungen bleiben
separate Befunde; sie allein hätten diesen Transportfehler nicht nachgewiesen.

## Anlass und belegte Fehler

PR #55 scheiterte zunächst im Renderer-Build an `world_input_smoke.mjs`:
Der Test zählte noch `update`-Nachrichten mit eingebetteter Fahrzeugsteuerung.
Der neue Fahrpfad verwendet bereits lesende `observe`-Abfragen und separate
`drive_input`-Nachrichten. Der Test prüft jetzt beide Kanäle einschließlich
Frequenzen, begrenzter Warteschlangen, Besitzerwechsel und sofortiger Freigabe.

Bei der weiteren Untersuchung wurden eigenständige Laufzeitprobleme gefunden:

- Neue Lenkeingaben konnten bei der lokalen Fahrzeugvorhersage bereits
  dargestellte Bewegung bis zum vorherigen 50-ms-Schritt rückwirkend verändern.
  Eingaben teilen den Schritt nun an ihrem tatsächlichen Zeitpunkt.
- Bestätigte alte Eingaben beziehungsweise ungesendete Zwischenvorschauen
  konnten neuere Serversteuerzustände überlagern. Bestätigungen erledigen jetzt
  auch die durch einen späteren Befehl ersetzten Vorschauen; ein Fahrzeugrespawn
  verwirft die vorherigen Eingaben.
- Gasloslassen während des Lenkens und die Handbremse beim Ausrollen wurden
  nicht in allen Fällen als sofortige Steueränderungen behandelt.
- `SkeletonUtils.clone` erzeugte beim Originalmodell Ryan zwölf getrennte
  Skelette für zwölf Kleidungs-/Körpermeshes, obwohl die GLB-Datei ein gemeinsames
  Skelett enthält. Innerhalb einer Figur bleibt diese gemeinsame Identität nun
  erhalten. Verschiedene Figuren verwenden weiterhin unabhängige Skelette.
- Die exakte Vermessung animierter Modellvertices lief synchron außerhalb des
  NPC-Zeitbudgets. Sie erfolgt jetzt in kurzen kooperativen Abschnitten und
  kann beim Verwerfen der Figur abbrechen. Die resultierenden Grenzen bleiben
  identisch zur bisherigen exakten Three.js-Messung.
- Stürzende und besiegte NPCs umgingen das Posebudget. Sie nehmen nun an
  derselben fairen Verteilung teil; ihre Positionen laufen weiterhin pro Bild.
- Der Server baute den unveränderten statischen Kollisionsindex in jedem Tick
  erneut auf. Simulation und Gehprüfungen teilen ihn jetzt bis zur nächsten
  Welt-/Türrevision. Bewegte Fahrzeuge und Servicefahrzeuge werden separat live
  geprüft. Weit entfernte Fahrzeugpaare verlassen die Prüfung früher.

## Gemessene Serverwirkung

Baseline: Commit `19bdcd83ad50a30cdc71579bb4435606d67eaf3c`.
Verglichen wurden seine ursprünglichen Funktionen mit den korrigierten
Funktionen in drei abwechselnden Durchläufen desselben 120-Tick-Szenarios.
Der Profiler war bei den Zeitmessungen ausgeschaltet.

Die Quellenwelt enthält acht NPCs, zwölf Fahrzeuge und zwei Spieler.
Ein Spieler läuft bei den Dorf-NPCs; der andere fährt. Die Simulationsschritte
bleiben 50 ms. Angegeben ist jeweils der Median aus den drei Durchläufen.

| Kennzahl | Vorher | Nachher | Änderung |
| --- | ---: | ---: | ---: |
| Durchschnittliche Tickdauer | 5,338 ms | 4,043 ms | −24,3 % |
| p95 der Tickdauer | 7,049 ms | 5,451 ms | −22,7 % |
| Durchschnittliche Geh-Eingabeverarbeitung | 0,051 ms | 0,038 ms | −25,5 % |

Alle sechs Läufe erzeugten denselben abschließenden Bewegungs- und
Gesundheitszustand: 57,269 m Fahrzeugversatz, keine Gehkorrektur und den
Zustands-Hash
`53004a568ecaee4ff5aa8cd0cf982c3657d772d33267f27c013fe093b65e0295`.

Reproduktion des aktuellen Szenarios:

```bash
python scripts/world_tick_benchmark.py --frames 120
python scripts/world_tick_benchmark.py --frames 120 --profile
python scripts/world_tick_benchmark.py --frames 120 --fresh-solids
```

`--fresh-solids` prüft die gleiche Simulation ohne persistenten Index. Es ist
kein vollständiger Vorhervergleich, weil die verbesserte Fahrzeug-Vorprüfung
dabei aktiv bleibt. Zeiten sind Messwerte, keine festen CI-Grenzwerte.

## Abgedeckte Prüfungen

- Der Scheduler-Test führt die echten Funktionen aus `game.js` mit einer
  kontrollierten Uhr aus: 10 Weltabfragen/s, gehaltene Steuerung alle 200 ms,
  bis zu 20 analoge Steueränderungen/s, sofortige Bremse/Freigabe, begrenzte
  Anfragen und lokale Reaktion während ausstehender Antworten.
- Die Vorhersagetests prüfen Eingabekausalität, Bildratenunabhängigkeit,
  Bestätigungsreihenfolge, zusammengefasste Vorschauen, den 200-ms-Ausfallrahmen,
  dünne Wände, andere Autos sowie Fahrzeug-/Passagierwechsel. Die Antriebs- und
  Federungsrechnung wird in 84 beziehungsweise 35 Fällen mit Python verglichen.
- `npc_frame_smoke.mjs` prüft gemeinsame Skelette innerhalb einer Figur,
  unabhängige Figuren, exakte Modellgrenzen, Abbruch beim Entladen und die faire
  Budgetverteilung zwischen lebenden und stürzenden NPCs. Der vollständige
  Avatar-Build führt diese Prüfung zusätzlich am hashgeprüften Original-Ryan aus.
- Fünf Serverregressionen prüfen die Wiederverwendung des Kollisionsindex,
  Tür-/Schadensänderungen, frische manuelle Testwelten, bewegte Servicefahrzeuge
  und identische simulierte Zustände mit und ohne Cache.
- Der echte Browser-Worker kommuniziert mit dem Python-Host über WebSocket:
  vollständiger Zustand, exakte Deltas, Gzip, HTTP-Fallback, Wiederverbindung
  sowie keine Wiederholung einer bereits ausgeführten Aktion bei Antwortverlust.
  Der zusätzliche Fahrabschnitt verwendet die zeitgesteuerte Serversimulation
  und prüft tatsächliche Vorwärtsbewegung und Bremsen bis zum Stillstand.

## Aussagegrenzen

Die Servermessung enthält keine heruntergeladenen Gebäudeprofile, GPU-Arbeit
oder Netzwerkverzögerung. Der Netzwerk-Browsertest lädt keine vollständige
Grafikszene. Die Skeleton-Prüfung beweist weniger redundante Bone-Arbeit,
aber keine bestimmte FPS-Zahl. Das weiche Posebudget kann um die Arbeit einer
einzelnen Figur überschritten werden. GLB-Parsing und erster Textur-Upload sind
weiterhin mögliche Ladeaufwände.

Für die praktische Abnahme bleibt deshalb derselbe Fahr-/Laufweg mit zwei
angemeldeten Clients, mehreren nahen NPCs und den vollständigen Originalassets
maßgeblich. F3 trennt Server-Tickzeit, Snapshotaufwand, Steuerlatenz,
Fahrdarstellungsmodus, NPC-Posezeit und Positionskorrekturen.

## Primärquellen

- [Gambetta: Client-Side Prediction and Server Reconciliation](https://www.gabrielgambetta.com/client-side-prediction-server-reconciliation.html)
- [Fiedler: Fix Your Timestep!](https://gafferongames.com/post/fix_your_timestep/)
- [Three.js: SkinnedMesh](https://threejs.org/docs/pages/SkinnedMesh.html)
- [MDN: WebSocket](https://developer.mozilla.org/en-US/docs/Web/API/WebSocket)

Die Quellen begründen die Trennung von Eingabe, Simulation, Netztransport und
Darstellung. Die genannten Fehler und Messwerte stammen aus der Prüfung dieses
Repositories; sie sind keine Leistungsversprechen dieser Quellen.
