# Second Live – World Genesis

**V0.17.33 · Zuverlässigeres Laden von Möbeln und Gras**

Second Live ist ein browserbasiertes 3D-Open-World-Spiel für Desktop, Smartphone und perspektivisch VR. Die Spielwelt wird aus gezielt modellierten, fotorealistisch texturierten Gebäuden und Umgebungen aufgebaut. Spieler können die Welt erkunden, verändern, zerstören und wieder aufbauen. Die aktuelle Version ist ein lokaler Entwicklungsprototyp, kein öffentlicher Multiplayer-Dienst.

## Neu in 0.17.33 – Möbel und Gras beim Welteintritt

Nach einem kurzen Serverausfall versucht das Spiel, die Modellverzeichnisse und das Graspaket erneut zu laden. Beim Betreten der Free World kann es fehlende Möbel, Krankenhausmodule und Gras aus der Hotelvorschau nachladen. Bleibt der Abruf gestört, zeigt der Ladebildschirm den Fehler an und bietet „Erneut versuchen“ an. Ein bereits installiertes Graspaket bleibt gültig.

## Neu in 0.17.32 – Durchgehende Seespiegelungen

Auf beiden Seen bleibt die Spiegelung der Umgebung beim Annähern, Fahren und Schwimmen erhalten. Auch beim Wechsel des Grafikprofils behält die Wasserfläche dasselbe Material. Im Performance-Profil aktualisiert das Spiel das Spiegelbild seltener. Wellen, Licht und Regen reagieren weiterhin in jedem Bild.

## Neu in 0.17.31 – Wiesenränder und Reifenspuren

An Straßen, Wegen und Vorplätzen werden die Halme zum Rand hin kürzer, schmaler und dunkler. Die Sichtweite bleibt bei 96 Metern. Auf der Wiese drücken rollende Reifen das Gras entlang ihrer tatsächlichen Fahrlinie nieder. Auch bei langsamer Fahrt und beim Rückwärtsfahren sind beide Spuren sichtbar. Das Gras richtet sich in rund 38 Sekunden wieder auf, bei starkem Schlupf in bis zu 45 Sekunden.

Die Spuren entstehen lokal beim Fahren und bei Fahrzeugen in der Nähe. Der Speicher dafür ist begrenzt. Wer das private Graspaket bereits installiert hat, kann es unverändert weiterverwenden.

## Neu in 0.17.30 – Stadtleben

In der Free World zeigt die Handy-App **Stadtleben** den nächsten Bauabschnitt, den Wohnbedarf, laufende Fahrgemeinschaften und die letzte Familiennachricht. Tippe auf einen Haushalt, um die Mitglieder, das Alter des Nachwuchses und die belegten Plätze zu sehen. Die Liste ist nach Entfernung sortiert.

Die beiden Bauleute nutzen zuerst die vertrauten drei Grundstücke. Danach suchen sie entlang bestehender Straßen nach Lücken und verlängern geeignete Wohnstraßen. Baugrund, Holz, Zufahrten und freie Flächen entscheiden, wie weit die Stadt wachsen kann. Ab fünf Projekten beschleunigt Wohnbedarf die nächste Erschließung. In Baupausen können belegte Häuser einen begehbaren Anbau mit eigenem Außeneingang erhalten. Der Anbau erhöht die Kapazität von drei auf vier Personen.

Die Familienzeit läuft, solange jemand in der Free World spielt. Nach frühestens fünf aktiven Minuten kann der erste neue Haushalt einziehen, nach sechs Minuten das erste Baby zur Welt kommen. Nach 30 Minuten ab Geburt können erwachsene Kinder eine eigene Wohnung beziehen. Bei Platzmangel können später zugezogene Paare nach zwei Stunden das Haus an die nächste Generation übergeben. Familienstand, Bauplätze und Anbauten bleiben über Neustarts hinweg erhalten.

Kinder und erwachsene Wohnungssuchende erscheinen zunächst im Haushaltsregister. Zusätzlich zu den bisherigen Figuren werden bis zu zehn eingezogene Erwachsene in Spielernähe gleichzeitig als Personen simuliert. Die Einwohnerzahl im Handy umfasst die Wohnhaushalte. Gäste, Einsatzkräfte und Spieler werden dort nicht mitgezählt. Die Familien Brandt und Keller können mit ihren beiden vorhandenen Pendlerautos gemeinsam zur Schicht und zurück fahren.

Die zehn Tevy-Modelle lädt der reguläre Asset-Build. Quellen und Versionen stehen in [SITE_MODELS.md](SITE_MODELS.md). Der optionale Grafiktest läuft nach dem Build mit `node scripts/world_visibility_homes.mjs /pfad/zu/polyhaven/world-models` und einem installierten Playwright-Chromium.

## Neu in 0.17.29 – Parks, Buslinien und Kernkraftwerk Küste

Die vier Parks bekommen eigene Bepflanzungen. Im Stadtpark blühen Hortensien, im Sonnenpark Tulpen und im Linden- und Landpark Lavendel. Im Landpark steht eine Picknickgruppe. In beiden großen Parks wachsen Ebereschen. Auf den vier neuen Parkbänken der kleinen Parks bleiben je zwei Sitzplätze nutzbar.

Die fünf Haltestellen beider Linien erhalten gläserne Wartehäuschen mit Bank, Linienplan und Zielanzeige. Am Hotel ersetzt das neue Modell den bisherigen Unterstand. Fahrgäste warten unter dem Dach und passieren den schmalen Einstieg nacheinander.

Am nördlichen Ende der westlichen Hafenallee führt die acht Meter breite Zufahrt zum **Kernkraftwerk Küste**. Das K auf der Minikarte markiert die Einfahrt. Der Vorplatz ist befahrbar. Kühlturm, Kuppelbau, Halle, Empfang und Umspannwerk sind feste Außenkulissen. Steht ein gespeicherter Spielerbau auf dem Grundstück oder der Zufahrt, behält der Bau Vorrang und die Anlage wird dort ausgelassen.

Docker und die native Installation laden die zehn geprüften Originalmodelle automatisch beim Build. In der Free World werden die benötigten Modelle vor Spielbeginn geladen. Beim Annähern wechseln sie ihre Geometrie nicht. Der Test `node scripts/world_visibility_models.mjs /pfad/zu/polyhaven/world-models` prüft die konvertierten GLBs in Chromium mit den Abhängigkeiten des Grafiktests.

Auf der östlichen Hafenpromenade bleiben die Gehwegplatten, Mosaike und Einfassungen über alle drei Häuserblöcke frei von Gras und Wildwuchs. Eine schmale Betonkante schließt die Fuge zur Straße. Die angelegten Beete bleiben erhalten. Die Sichtweite ist unverändert. Das installierte Graspaket kann weiterverwendet werden.

## Neu in 0.17.28 – Einrichtung und Stadtmöbel aus der Nähe

In der Polizeiwache und bei der Feuerwehr stehen jetzt geformte Sitzschalen auf Stahlträgern. An den Arbeitsplätzen sind Tastaturen und Telefone zu sehen, in den offenen Feuerwehrspinden hängen Einsatzjacken. Die Anzeigen und die Sprechanlage am Eingang sind feste Ausstattungsdetails.

In den Wohnhäusern haben Betten und Sofas weichere Konturen. Waschbecken, Spülen und WCs sind innen ausgeformt. Auch die Einrichtung für Markt, Café und taktisches Büro sowie Bänke, Pflanzkübel, Haltestellen und Hafenausstattung sind überarbeitet.

Die Details entstehen beim Aufbau der Objekte. Dafür ist kein zusätzliches Grafikpaket nötig. Die Modelle bleiben beim Annähern dieselben. Die Free World unterstützt weiterhin Desktop und Touch.

## Neu in 0.17.27 – Gewahrsamszellen aus der Nähe

Beide Zellen der Polizeiwache haben jetzt eingelassene Edelstahlbecken, abgerundete Liegen mit gefalteten Decken, eine Sprechanlage und geflieste Wände. Lichtreflexe auf Metall bewegen sich mit dem Blickwinkel. Das Stahlpaneel über dem Waschbecken zeigt eine vereinfachte Spiegelung des Raums. Personen erscheinen darin nicht.

Die Ausstattung entsteht beim Aufbau der Wache und bleibt beim Annähern dieselbe. Ein separates Grafikpaket ist nicht erforderlich. Der Grafiktest prüft die Ansicht aus zwei Augenpositionen. Die Free World bleibt vorerst im Desktop- und Touch-Modus spielbar.

## Neu in 0.17.26 – Weite Wiesen und neue Polizeiwache

Die neue Wache hat eine helle Klinkerfassade, ein Vordach aus Stahl und Glas, einen Empfang mit Holzlamellen und eine neu gestaltete Wartezone. Drei vorhandene Lichtquellen beleuchten die Figuren im Eingangsbereich. Die beiden Schiebetüren, Zellenschlösser, Einsatzwege und Stellplätze bleiben am gewohnten Ort.

Die äußerste Gruppe von Grasbüscheln blendet jetzt über eine Reichweite von 96 Metern aus. Auf einer ebenen Wiese verschwinden die letzten Spitzen nach etwa 88 Metern im Boden. Die Büschel behalten beim Fahren ihre festen Positionen, dasselbe Modell und dieselben Texturen. Der Renderer bereitet die angrenzenden Flächen vor und überspringt beim Zeichnen bereits versunkene Halme. An Bushaltestellen bleiben Bucht, Wartefläche und Einstiegsmarkierung frei.

Wer das private Graspaket aus 0.17.24 installiert hat, braucht nur das Spiel zu aktualisieren und die Seite neu zu laden. Wind, Schnee und Geländeänderungen wirken weiterhin auf den Bewuchs.

### Installation für Betreiber

1. Server auf Version 0.17.24 oder neuer aktualisieren. Das private Installationspaket separat auf dem Docker-Host entpacken.
2. Im Verzeichnis mit der aktiven `compose.yaml` den Befehl `sh /pfad/zum/entpackten/Paket/install-grass.sh` ausführen. Der Installer verwendet den laufenden Dienst `second-live` und sein bestehendes Datenvolume. Bei nativer Installation die Option `--data-dir /pfad/zum/datenordner` verwenden.
3. Spielseite neu laden und die Free World betreten. Die Zeile „Grasflächen“ in F3 zeigt „Realistic Grass aktiv“ und die Anzahl vorbereiteter Büschel.

Der Server erkennt die Datei `world-grass/grass-field.bin` unterhalb von `SECOND_LIVE_DATA_DIR` ohne Neustart. Fehlt sie, bleibt der Standardboden aktiv. Für einen eigenen Build aus dem passenden, lizenzierten Original dient `python3 scripts/bundle_grass.py realistic_grass.glb /privater/pfad/grass-field.bin`. Das Original und das Paket gehören außerhalb des Repositories. Der Browser erhält die aufbereiteten Grafikdaten über die Asset-Route des Spiels.

## Neu in 0.17.23 – Gleichbleibende Modelle in der Free World

- Bäume behalten ihre Äste und vollständigen Kronen beim Annähern, im Flug und beim Zoomen. Außerhalb der Sichtweite blendet das Spiel ganze Baumgruppen aus.
- Die Weltvorbereitung baut auch entfernte Häuser, Läden und die Baustelle vor dem Beitritt auf. Sie berücksichtigt die Einrichtung und bereitet die Grafikdaten vor. Beim Vorbeifahren bleiben die Modelle erhalten.
- Hafenpizzeria, Hafenbäume und Straßenmöbel behalten das geladene Original. Am Strand erscheinen Liegen, Sonnenschirme und Bar direkt mit ihrem Originalmodell. Schäden und Reparaturen bleiben sichtbar.
- Die Vorbereitung kann etwas länger dauern. In dichtem Wald zeichnet die Grafikkarte mehr Dreiecke. Gleichartige Objekte teilen sich weiterhin Geometrie und Texturen.

## Neu in 0.17.22 – Stabile Originalmodelle in der Free World

- Autos und TITAN behalten beim Annähern, Einsteigen und Aussteigen dasselbe Originalmodell. Der Schulbus erscheint mit der geladenen Karosserie. Die Feuerwehr und der Straßenbau behalten ihre Ausstattung auch aus der Ferne.
- Die Weltvorbereitung umfasst auch entfernte Autos, NPCs und Fahrzeuginsassen. Beim Zurückkehren in ein Viertel verwendet das Spiel dieselben geladenen Figuren weiter, solange sie zur Welt gehören. Blaulicht, Taxischilder und Dienstkleidung bleiben erhalten.
- Fehlende Originale werden als Ladefehler gemeldet. Später hinzukommende Personen erscheinen erst, wenn ihr Modell bereit ist. Die Sichtweite und die Häufigkeit der Animationsberechnungen richten sich weiterhin nach der Grafikleistung. Die Vorbereitung kann länger dauern und die Originale können mehr Grafikspeicher beanspruchen.

## Neu in 0.17.21 – Bildaufbau beim Fahren

- Bei identischen Weltständen bleiben bereits vorbereitete Geländedaten beim Beitritt und nach einer Neuverbindung erhalten. Änderungen an Boden und Kratern werden weiterhin übernommen.
- Die Grafikvorbereitung umfasst auch die geladenen Außenmodelle am Flugplatz und bei den Servicegebäuden. Die regulären Wohnhäuser und Geschäfte nutzen beim Annähern den vorhandenen Vorlauf für Texturen, Geometrien und Shader.
- Das Bildlimit berücksichtigt gerundete Browser-Zeitstempel. F3 zeigt in der Zeile „Beim Render-Maximum“ die Werte des langsamsten Bildaufbaus. Die Zahl der vom Bildlimit oder Menü ausgelassenen Takte umfasst auch beabsichtigte Pausen.

## Neu in 0.17.20 – Freie Grundstücke und weniger Arbeit beim Fahren

- Die Villa, das Holzdeckhaus, das Terrassenhaus und der Fußballplatz entfallen. Die vier Grundstücke verwenden wieder das ursprüngliche Gelände. Die W- und F-Markierungen, die Zufahrt, die beiden Garagenplätze und die zugehörigen Kollisionen entfallen ebenfalls.
- Beim Aktualisieren bleiben eigene Bauten und bestehende Spielstände erhalten. Die vier entfernten Modelle gehörten zusammen mit 27,4 MB zum bisherigen Downloadplan.
- Der Renderer überspringt unnötige Berechnungen für ausgeblendete Fahrzeuginsassen und Figuren außerhalb des Kamerabilds. Vor der nächsten sichtbaren Darstellung und bei Bedarf für Schatten aktualisiert er die Positionen wieder.

## Neu in 0.17.19 – Weltvorbereitung bei langsamen Downloads

- Im Hotel und vor dem ersten Download fragt der Client nur die Angaben für die Modellauswahl ab. Nach dem Download übernimmt er den aktuellen Weltzustand und lädt bei Bedarf neu hinzugekommene Modelle.
- Bei der Vorbereitung dürfen die Weltdaten länger als zwei Minuten unterwegs sein. Bleibt die Antwort 45 Sekunden lang aus oder kommen 45 Sekunden lang keine weiteren Daten an, bietet das Spiel einen neuen Versuch an.
- Die Anzeige „Dateidownloads“ zählt separat die Modell- und Texturübertragungen einschließlich Cache. Die Rate umfasst auch lokal gelesene Daten.

## Neu in 0.17.18 – Grafikvorbereitung nach Sichtbereich

- Vollständige öffentliche Originaldateien bleiben Bestandteil des Downloadplans. Gebäudeinstanzen werden im bestehenden Grafik-Sichtbereich mit 35 Metern Vorlauf vorbereitet, statt die gesamte Karte bei Eintritt zu instanziieren.
- Nahe Originalgebäude und ihre Innenräume werden vor Freigabe des Weltwechsels geprüft. Neue Instanzen werden räumlich priorisiert und höchstens einzeln je Scheduler-Durchlauf installiert; vorhandene Instanzen bleiben erhalten.
- Unsichtbare Gebäudefenster benötigen keine laufende Lichtmaterial-Aktualisierung. Sichtweite, native GLB-Geometrie, Kollisionen und NPC-Simulation bleiben unverändert.

## Neu in 0.17.17 – Render- und Transfervorbereitung

- Bereits vollständig vorgeladene, aktuell unsichtbare Gebäudeteilbäume benötigen beim Rendern keine Matrixberechnung. Vollständige Originalmodelle, Licht, Schatten, Physik und Sichtweiten bleiben erhalten.
- Adaptive Downloads reagieren auch auf einen nachträglichen Bandbreiteneinbruch; laufende Originaldownloads werden nicht abgebrochen. Gesunde langsame Transfers werden im Service Worker gemeinsam genutzt.
- F3 zeigt offene Modelltransfers und übersprungene unsichtbare Gebäudeteilbäume.

## Neu in 0.17.16 – Durchgängige Live-Ladediagnose

- Beim Weltwechsel bleiben offene Datei-Anfragen, Dateien mit aktuellem Empfang, empfangene Originalbytes pro Sekunde, Gesamtmenge seit dem Ladeversuch und bestätigte Service-Worker-Cache-Treffer sichtbar. Die Datenrate enthält lokale Cache-Lesevorgänge; sie ist keine Messung der Internetleitung.
- GLB- und NPC-Modellvorbereitung zeigen Dateinamen und Verarbeitungsphasen, getrennt vom Download. Die adaptive Parallelität bleibt unverändert.
- Auch die übrigen öffentlichen Original-GLB-Ladepfade in Hotel und Free World besitzen kein starres Gesamtzeitlimit für fortlaufende Transfers. Dateigrößen-, Inaktivitäts-, Integritäts- und Dekodierprüfungen bleiben wirksam.

## Neu in 0.17.15 – Robuste Originalmodell-Vorbereitung

- GLB-Originale nutzen beim Dekodieren dieselbe versionsgebundene URL wie beim Vorladen; der Service Worker prüft weiterhin gespeicherte Originale. Bei beschädigter oder abgebrochener Übertragung erfolgt ein frischer Wiederholungsversuch.
- Fortlaufende GLB-Downloads werden nicht mehr durch ein festes Gesamtzeitlimit abgebrochen. Dateigrößen-, Inaktivitäts- und Dekodierprüfungen bleiben aktiv. Der erste Weltaufbau berücksichtigt Ladefortschritt; das Zeitlimit nach dem tatsächlichen Beitritt bleibt unverändert.

## Neu in 0.17.14 – Adaptive parallele Downloads

- Die vollständige Weltvorbereitung startet mit zwölf parallelen Anfragen und testet schrittweise bis zu 24, sofern genug Übertragungen aktiv sind und zusätzliche Anfragen den Durchsatz erhöhen. Bei langsameren Verbindungen oder Datensparmodus startet sie mit sechs und testet bis zu zwölf.
- Bei Überlastung, Warteschlangen oder ausbleibendem Geschwindigkeitsgewinn wird die Zahl wieder reduziert; der Browser verwaltet die tatsächlichen HTTP-Verbindungen. Die Anzeige nennt offene Anfragen, nicht TCP-Sockets.
- Originalmodelle, Prüfsummen, Cache-Validierung und vollständiges Vorladen bleiben unverändert.

## Neu in 0.17.13 – Schnellerer Erstdownload

- Docker- und Debian-Builds erzeugen vorab verlustfreie gzip-Übertragungsvarianten großer GLB-Originale, wenn mindestens 5 % eingespart werden. Keine Kompression im Live-Spiel, keine veränderten Modelle, Texturen oder Detailstufen.
- Der Server nutzt die komprimierte Variante nur bei Browser-Unterstützung und passendem Inhalts-Hash. Geprüfte versionsgebundene URLs können langfristig im Browsercache bleiben.
- Ladefortschritt und Integritätsprüfung beziehen sich weiterhin auf die vollständig dekodierten Originaldateien. Unterstützung für unkomprimierte Downloads bleibt erhalten.

## Neu in 0.17.12 – Free-World-Ladehotfix

- Die vollständige Weltvorbereitung fordert das entfernte Fahrzeugmanifest nur dann an, wenn tatsächlich ein älteres Fahrzeug verwendet wird. Aktuelle Pkw und Taxis werden über das Premium-Manifest geladen; Schulbus und TITAN behalten ihre Originaldateien.
- Regressionstests mit fehlendem Altmanifest und aktuellem Fahrzeugkatalog. Fehlende benötigte Originaldateien bleiben echte Ladefehler; keine Abstriche an Originalmodellen oder Vorladeumfang.

## Neu in 0.17.11 – Vollständige Weltvorbereitung

- Laden der öffentlichen Originalmodelle der gesamten Free World noch vor dem Betreten (auch entfernte Wohnhäuser, Fahrzeug-LOD-Dateien, Personen, Fußballplatz, Hafen und Einrichtung).
- Der Ladebildschirm wartet auf Gebäude und sichtbare Original-NPCs statt Platzhalter als fertig zu melden. Aktuelle Weltdaten werden vor und nach dem Beitritt abgeglichen.
- Download-Cache statt globaler GPU-Residenz: unveränderte Sicht-, LOD- und Speicherbudgets; eigene Uploads außerhalb des Startbereichs und später neu auftauchende Objekte werden weiterhin dynamisch verarbeitet.

## Neu in 0.17.10 – Dauerhafte Feuerwache

- Der geprüfte Standort der Feuerwache wird im Spielstand gespeichert und bei Neustarts vor anderen kommunalen Bauplätzen reserviert.
- Sind die bisherigen Plätze belegt, sucht der Server zusätzliche trockene, freie Grundstücke an beiden Seiten der Hotelstraße.
- Unveränderte Originalwache mit zwei Löschfahrzeugen, passenden Kollisionsflächen und Kartenmarkierung. Keine Standortsuche im Spielbetrieb.

## Neu in 0.17.9 – Sichtbare Fahrerübernahme

- Beim Übernehmen eines besetzten Pkw öffnet sich die Fahrertür, der NPC wird herausgezogen und steht anschließend wieder auf.
- Die Übernahme ist für alle Spieler synchron; während der 2,25 Sekunden langen Sequenz bleibt die Fahrzeugsteuerung gesperrt.
- Fahreridentität und Lebenspunkte bleiben erhalten; normale Einstiege und Fahrgastwechsel bleiben unverändert.

## Neu in 0.17.8 – Downloadlimits entfernt

- Vorder- und Hintergrundtransfers ohne spielseitige Bandbreiten- oder Parallelitätsgrenzen, ohne Dateimengenbudget pro Vorbereitung.
- Server liefert Originaldateien per Streaming mit unveränderten Prüfsummen; keine komplette Dateikopie pro HTTP-Request.
- Arbeitsspeicher-, Browsercache-, GPU- und Fehlerwiederherstellungsgrenzen bleiben aktiv.

## Neu in 0.17.7 – Originalmodelle zuverlässig laden

- Abbrechbare Downloads und Modell-Shader; nach Ladefehlern direkte Wiederholung mit unveränderten Originalen.
- Alle Wohnhaus- und Geschäftsvarianten können nach Fehlern erneut geladen werden.
- F3 zeigt Ladeschritte und Übertragungsfortschritt der Personenmodelle.

## Neu in 0.17.6 – Garagentore und Zufahrt der Villa

- Zwei einzeln mit E bedienbare, animierte Original-Garagentore mit synchronisierten Kollisionen und Blockierschutz.
- Maßlich angepasste Garage, durchgängige Zufahrt und zwei nutzbare, vor automatischem Abschleppen geschützte Stellplätze.
- Originaltexturen bleiben erhalten; Gelände und Geometrie werden einmal vorbereitet, nicht pro Frame.

## Neu in 0.17.5 – Vollständige Concept-Villa und Wohnräume

- Vollständige Originalarchitektur mit Hauptdach, Nebengebäude, Hof, Garten und geschwungener Zufahrt. Die äußere Modellstraße wird durch die Free-World-Straßenanbindung ersetzt.
- Eigenes, freies Grundstück mit vorgerechneten Geländehöhen für Geh- und Fahrzeugphysik; bestehende Bauten bleiben erhalten.
- Originalgriff des Terrassenhauses bewegt sich mit der Tür; zusätzliche begehbare Raumverbindungen und animierte Türblätter.

## Neu in 0.17.4 – Wohnhäuser und Auffindbarkeit des Fußballplatzes

- Originalgeometrie der drei Wohnhäuser vermessen und sichtbare Böden, Treppen, Podeste sowie Öffnungen mit dem physischen Profil abgeglichen. Die außen ins Leere führende Treppe des Konzepthauses wird durch eine innere Treppe ersetzt.
- Vorhandene Originalmodelle und Materialien bleiben erhalten; ergänzte Geometrie entsteht einmal beim Laden, nicht pro Frame.
- Fußballplatz: sichtbarer Standort auch vor dem Modell-Download, Wegweiser, wenn möglich Straßenanbindung und priorisierter Marker **F** auf der Minikarte mit Entfernungsangabe.
- Browser-Regressionstests mit echten GLBs überprüfen die sichtbaren Böden, Treppen, Türen und den Fußballplatz.

## Neu in 0.17.3 – Bürokomplex und Wohngebiet

- Eigenständiger, zweigeschossiger Tactical-Ops-Bürokomplex (84 × 64 m), Hof, getrennte Eingänge, reale Glas-/Tür-/Möbelkollisionen und zerstörbare Einbauten; Kontrollzone im Obergeschoss.
- Gemeinsame serverseitige Navigation über Treppen, Stockwerke und Räume; statisch gebündelte Oberflächen und Leuchten, keine zusätzlichen dynamischen Schattenkarten.
- Free World: **W** auf der Minikarte führt zum nächsten neuen Wohnhaus, **F** zum Fußballplatz. Modelle werden bei Bedarf wiederholt geladen; bei belegten Grundstücken wird ein freier Standort gewählt und gespeichert.
- Die neuen Wohnhäuser erhalten zusammenhängende Gehwege, freie Zugänge und Abstände zu den von NPCs bebauten und reservierten Grundstücken.
- Die beiden übrigen Wohnhäuser erhalten begehbare Treppen und nutzbare Bereiche im Obergeschoss mit Möbeln und Lichtschaltern.

## Neu in 0.17.2 – Wohngebiet und Fußballplatz

Drei neue lizenzierte Wohnmodelle an der westlichen Landstraße, ein Fußballplatz
nördlich des Dorfes. Die Modelle werden bei Annäherung geladen. Türen,
Lichtschalter, interaktive Einrichtung, Gebäudezellen, Brände und Wiederaufbau
verwenden dieselben Systeme wie der Bestand. Das Spielfeld hat separate
beschädigbare Einbauten. Das damalige Modellpaket wurde mit Version 0.17.20 entfernt.

## Neu in 0.17.1 – Tactical Ops Multiplayer

Im gemeinsamen Hotelflur befindet sich gegenüber dem Free-World-Ausgang eine neue Tür **TACTICAL OPS**. In Reichweite mit **E** öffnen, Terroristen oder Antiterroreinheit wählen. Der eigenständige Bürokomplex (5.376 m², getrennte Startbereiche, Büros, Empfang und Außenhof) bietet eine gemeinsame 5-gegen-5-Partie pro Spielserver. Bis zu fünf echte Spieler pro Team können teilnehmen; jeder freie Platz wird durch einen NPC besetzt. Ein- und Ausstieg übernehmen den bestehenden Platz, inklusive Leben und Munition, ohne Duplikate oder Neustart. Ein volles Team kann nicht weiter belegt werden. Die neutrale Kontrollzone kann exklusiv 14 Sekunden gehalten werden; alternativ entscheidet das Ausscheiden des gegnerischen Teams. Jede Runde dauert höchstens 150 Sekunden, fünf Rundensiege entscheiden das Match.

- WASD / Touch-Stick bewegen, Maus / Touch umsehen, Shift sprinten, Strg/C ducken, Leertaste springen.
- Linksklick / Feuer schießen, 1 Pistole, 2 Gewehr, R oder T nachladen.
- Nach dem Ausscheiden folgt der Zuschauerblick einem lebenden Teammitglied. Mit **M** oder der Hotelschaltfläche zurück in den Hotelflur.
- Die Partie läuft auf dem Spielserver autoritativ mit 30 Simulationsschritten/s in einem eigenen, bei leerer Arena schlafenden Thread und höchstens sechs Nachholschritten und kompakten Eingaben/Snapshots (~15/s). Die Steuerung wird lokal vorhergesagt, andere Figuren werden interpoliert. Treffer, Munition und Punktestand kommen vom Server. Beim Freigeben des Mauszeigers läuft die Partie weiter; Netzwerkabbrüche geben den Platz nach 12 Sekunden für den NPC frei. Kein globaler Rang und keine Änderungen am Free-World-Spielstand.
- Eigene Arenaarchitektur und Originalfiguren aus dem bestehenden Modellkatalog; keine übernommene Karte aus einem anderen Spiel. Materialbatches, gemeinsame Navigation, begrenzte Effektpools und gemeinsame Avatar-Ressourcen reduzieren die Last. Modelle werden nur beim Betreten vorbereitet.

Mehrspieler- und Lasttests: `PYTHONPATH=tests:. python -m unittest test_tactical_ops -v` und `node scripts/tactical_ops_network_browser.mjs` (drei getrennte Browser-Sitzungen gegen einen temporären echten Python-Spielserver).

Entwicklungstests (mit installierten JS-Abhängigkeiten): `node scripts/tactical_ops_smoke.mjs`, `node scripts/tactical_ops_browser_smoke.mjs` und `node scripts/tactical_ops_browser_smoke.mjs --transition`. Für die Browserproben kann `CHROMIUM_PATH` gesetzt werden. Der Browser-Test verwendet das vorhandene lizenzierte NPC-Modell als Fixture, nicht die ungebündelten Produktions-GLBs.

## Alternative: Native Debian-13-Installation ohne Docker

Neben `./start.sh` (Docker/Compose) gibt es `./debian-start.sh`: Der
native Installer bereitet dieselben Originalmodelle, Renderer-Bundles und
Servermodule vor und startet die Python-Weltsimulation unter systemd.
Standardmäßig bindet die Native-API nur an 127.0.0.1:8765; für eine
öffentliche VPS-Installation ist ein externer HTTPS-Reverse-Proxy notwendig.
Der native Datenbestand liegt getrennt vom Docker-Volume. Details, Befehle
und Einschränkungen: [Debian Native](docs/DEBIAN-NATIVE.md).

## Neu in 0.16.23

- **Runde Objekte** – Der Betonsockel des Militärradars nutzt wie der Aussichtsturm formgerechte Materialausbrüche und verbleibende Kollisionen. Laternen, Hydranten, Mülleimer, Strand-Sonnenschirme und weitere Park-, Hafen- und Baustellenobjekte erhalten lokale, auf die sichtbaren Modellflächen zugeschnittene Trefferstellen (auch auf Originalmodellen und beweglichen Bauteilen). Bei kleinen Objekten bleiben die Lauf- und Fahrzeugkollisionen bewusst vereinfacht; die sichtbaren Treffer sind keine vollständige volumetrische Netzzerlegung. Die letzte Trefferstelle wird gespeichert, beim Wiederaufbau entfernt und die Anzahl gleichzeitiger sichtbarer Oberflächentreffer begrenzt.

- **Runde Bauwerke und Busverkehr** – Der Aussichtsturm hat Bruchflächen und Kollisionsformen entlang seiner verjüngten runden Fassade. Busse halten vor Fußgängern an. NPCs, die die Ein- oder Ausfahrt einer Haltebucht blockieren, gehen zur Seite. Hotelgäste warten am Gehweg, bevor sie zur geöffneten Tür laufen. Der Bus räumt laufenden Ein- und Ausstiegen begrenzt zusätzliche Zeit ein.
- **Durchbrüche in der Spielwelt** – Schwere Treffer reißen Öffnungen in die Fassaden aller 23 Hafengebäude, auch am Aussichtsturm. Das gilt ebenfalls für Gebäude am Flughafen und auf der Militärbasis, für Polizei, Feuerwache, Baustelle und Strandbar. Schüsse und Bewegung berücksichtigen die verbleibenden Wände. Der Server speichert die Öffnungen bis zur Reparatur.
- **Einstürze** – Weitere Treffer können ungestützte Abschnitte abreißen. Wohnhäuser, Krankenhaus, Werkstatt und Tankstelle nutzen ihre bisherige Aufteilung in Bauteile. Beim Einsturz zerfallen die sichtbaren Modelle in größere Stücke.
- **Trümmerkollisionen** – Der Browser berechnet für nahe Bruchstücke vereinfachte Kollisionen mit Boden, Hindernissen, Fahrzeugen und anderen Teilen desselben Effekts. Kleine Splitter verursachen keinen zusätzlichen Schaden. Nach einem vollständigen Einsturz bleiben auf ausreichend großen Grundstücken zwei massive Trümmerhaufen. Sie blockieren Wege, Fahrzeuge und Schüsse für alle Spieler, bis das Gebäude wiederhergestellt ist.

- **TITAN X01** – Auf dem Hof der Militärbasis steht ein fahrbarer Kettenpanzer. An der Seite mit **E** einsteigen. Mit **W/S** fahren, mit **A/D** lenken oder im Stand drehen. **V** wechselt zwischen Außenansicht und Dachluke. Zum Aussteigen anhalten. Die Kanone ist in dieser Version rein optisch.
- **Fahrzeugwechsel** – Im Verkehr fahren zwei Golf GTI, Chevrolet Malibu, Corvette C7 Z06, Silverado und BMW Alpina XB7. Für den [optionalen Rettungswagen und die Trage](optional-vehicles/medical/README.md) die eigenen Originaldateien vor dem lokalen Build hinterlegen. Die [Modelllizenzen](optional-vehicles/fleet/README.md) der beiden Golf setzen eine nichtkommerzielle Verwendung voraus.

- **Linie 2** – Der zweite Bus pendelt zwischen dem südlichen Dorfhalt und dem Hotel Hafenblick. Fahrgäste wechseln an beiden Haltestellen. Am Halt kannst du mit **E** mitfahren oder aussteigen. Die erste Linie fährt ihre bisherige Strecke weiter.
- **Hotelgäste und Pizzeria** – Autofahrer parken vor dem Hotel, gehen zum Eingang und fahren nach ihrem Besuch weiter. Östlich vom Hotel kannst du unter dem PIZZA-Schild bis zur Theke gehen. Hinweise zu den [Hafenmodellen und zur optionalen Straßenausstattung](optional-harbor/README.md).

- **Schäden in der Spielwelt** – Hotel, Pizzeria, Hafengebäude, Flughafen, Militärbasis, Brückengeländer, Park- und Strandausstattung, Baustellen und Einsatzwachen reagieren auf Treffer. Deckung und Entfernung beeinflussen die Explosionswirkung. Ein Wartehäuschen hält weniger aus als ein Hangar. Auch Autos können Gegenstände am Straßenrand umfahren.
- **Räumung und Reparatur** – Das Werkstattteam fährt zu beschädigten Objekten. Nach einem Einsturz wartet es, bis die Fläche frei ist. Solange das Hotel zerstört ist, entfällt dort der Zugang. Schäden bleiben über einen Neustart erhalten. Zusammengehörige Modellteile teilen sich einen Schadenszustand. Die Brückenfahrbahn bleibt Teil des Geländes.

- **Hafenviertel** – Folge dem blauen Schild nach Süden und biege an der ersten Kreuzung links ab. Die freie Welt ist jetzt 420 × 600 m groß. Zehn neue Straßen führen durch neun Häuserblöcke und über den bewaldeten Höhenzug. Am Meer verläuft eine 132 m lange Promenade. Im Zentrum siehst du den 84 m hohen Aussichtsturm. Alle 23 Gebäude haben feste Außenwände.
- **Hotel Hafenblick** – Das goldene Bettsymbol auf der Minikarte führt zum Eingang. Schau unter dem Vordach auf die Glastür und drücke **E** oder tippe auf **Hotel**. Vom Hotelflur kommst du in dein Zimmer und wieder auf den Gehweg vor dem Hotel. Das Zimmerfenster im zweiten Obergeschoss zeigt die Straße und den Platz am Aussichtsturm.
- **Verkehr und Flug** – Zwei bestehende NPC-Fahrer fahren auf der neuen Runde in entgegengesetzte Richtungen. Die maximale Flughöhe steigt auf 120 m. Taxis und das Bauraster bleiben im bisherigen Stadtgebiet. Alte Geländedaten und Spielstände bleiben erhalten.
- **Explosionen** – Bei Raketen- und Fahrzeugexplosionen breitet sich Staub über dem Boden aus. Ein kurzer Lichtblitz, Funken, abprallende Trümmer und aufsteigender Rauch folgen dem Einschlag. Bei Explosionen in der Luft bleibt die Staubwelle aus.

- **Verfolgung zu Fuß** – Fällt ein Streifenwagen bei laufender Fahndung aus, verfolgen dich einsatzfähige Beamte zu Fuß weiter. Verlieren sie dich aus den Augen, suchen sie am letzten bekannten Ort. Wenn sie dich stellen, übernimmt ein fahrbereiter Streifenwagen den Transport zur Wache.
- **Alltag im Wohnviertel** – Die sieben Bewohner gehen längere Wege zwischen den Geschäften und Vorgärten, machen kurze Pausen und wechseln bei blockierten Zielen die Route. Pendler warten vor der Ausfahrt auf Fußgänger. Auch von der anderen Straßenseite aus siehst du die Bewohner weiterlaufen.
- **Verstärkung aus dem Revier** – Neben den beiden regulären Streifen stehen zwei feste Zweierteams bereit. Bei schweren Taten oder längeren Verfolgungen laufen sie zu den Wagen, steigen ein und fahren mit Blaulicht zum Einsatz. Die Fahndungsanzeige meldet anrückende Verstärkung. Der Empfang bleibt besetzt.
- **Flucht vor der Polizei** – Fährst du bei einer Kontrolle trotz Anhaltesignal sechs Sekunden lang weiter über 55 km/h in Sichtweite der Streife, beginnt eine Fahndung mit drei Sternen. Fährst du während einer Festnahme davon, steigen die Beamten wieder ein und setzen die Verfolgung fort. Nach verlorenem Sichtkontakt suchen sie am letzten bekannten Ort.

- **Parken im Wohnviertel** – Vor den vier Wohnhäusern und an den beiden Arbeitsplätzen der Pendler findest du Stellplätze mit weißen Linien und einem P. Auf der Minikarte sind sie blau. Bei Neubauten entsteht der Stellplatz mit dem Vorgarten. Die NPCs nutzen die Markierungen zu Hause und bei der Arbeit.
- **Abschleppdienst** – Beim Aussteigen erfährst du, ob dein Auto richtig steht. Außerhalb eines Stellplatzes bleiben dir 35 Sekunden zum Umparken. Steigst du vor dem Aufladen wieder ein, bricht der Abschleppdienst die Abholung ab. Abgeschleppte Autos findest du auf einem freien Platz an der Werkstatt. Sind alle Plätze belegt, kann ein Ersatzfahrer das Auto zurück in den Verkehr bringen.

- **Gemeinsame Fahndung** – Sieht dich eine freie Streife aus höchstens 65 Metern Entfernung, schließt sie sich der Verfolgung an. Bei hoher Fahndungsstufe kann die Polizei weitere Wagen per Funk hinzuziehen. Bis zu vier Streifen teilen sich die letzte Sichtung. Wer dich zuerst stellt, bringt dich zur Wache. Für eine reine Geschwindigkeitskontrolle bleibt eine Streife zuständig.
- **Mustang Fastback** – Fahrer und Beifahrer stellen ihre Füße im tiefen Sitz jetzt nach vorn in den Fußraum. Die Schuhe bleiben im Wagen.

- **Krankenwagen übernehmen** – Steht der Wagen, kannst du an der Fahrertür mit **E** oder per Touch einsteigen. Eine ausstehende Abholung bleibt vorgemerkt. Ein Patient an Bord fährt mit und der Rettungsdienst setzt den Transport nach deinem Ausstieg oder einem Verbindungsabbruch fort. Während des Einladens und der Übergabe zeigt der Hinweis, warum der Wagen kurz gesperrt ist. Einen beschädigten Wagen reparierst du mit **R**.
- **Klinikübergabe** – Nach acht Sekunden übernimmt die Klinik die Behandlung. Der Krankenwagen ist dann auch bei Gebäudeschäden oder einem versperrten Ausgang wieder frei. Sind Bucht und Ausgang der kleinen Klinik zugeparkt, sucht er nach weiteren Halteplätzen mit freiem Fußweg.

- **Wiederaufbau in der ganzen Stadt** – Das Werkstattteam baut auch Krankenhaus, Polizeistation, Feuerwache, Werkstatt, Tankstelle, Geschäfte, Baustellen und abgebrannte Spielerbauten wieder auf. Ist ein Einsatzort blockiert, kann es andere Ruinen zuerst bearbeiten. Bei Spielerbauten bleiben die ursprünglichen Eigentümer erhalten.
- **Rettungsdienst** – Ist die Klinikzufahrt zugeparkt, sucht der Krankenwagen einen anderen Halteplatz mit freiem Fußweg zum Eingang. Bei der Abholung kann das Team die Trage durch eine Tür und um Hindernisse bewegen.
- **Streifenbesatzungen** – Bei einer Festnahme steigt die Zweierstreife aus. Eine Person geht auf den Verdächtigen zu, die zweite sichert am Wagen. Fällt eine Einsatzkraft aus, kann die andere die Festnahme und die Fahrt zur Wache übernehmen. Für einfache Geschwindigkeitskontrollen bleibt die Besatzung im Auto.

- **Wiederaufbau nach Hausbränden** – Sobald der Brand vorbei und der Bauplatz frei ist, fährt das Werkstattteam mit dem Lkw vor. Es räumt den Schutt weg, legt das Fundament und baut Wände und Dach wieder auf. Die vier Bauphasen dauern zusammen rund 28 Sekunden zuzüglich Anfahrt und Wartezeiten. Die Bewohner können anschließend nach Hause zurückkehren. Das funktioniert auch bei Häusern, die NPCs gerade erst gebaut haben.
- **Unterbrochene Arbeiten** – Solange jemand auf dem Bauplatz steht oder dort ein Fahrzeug parkt, wartet die Crew oder versucht es später erneut. Nach einem Serverneustart bleiben fertige Häuser erhalten. Bei einer unfertigen Ruine beginnt das Team wieder mit dem Aufräumen.

- **Rettungsgasse** – Bei Einsatzfahrten von Rettungsdienst, Feuerwehr und Polizei bremsen NPC-Fahrer, blinken und fahren nach rechts, soweit Platz ist. Querverkehr wartet vor der Kreuzung. Nach der Durchfahrt fädeln sich die Fahrzeuge wieder ein. Wenn du selbst ein Einsatzfahrzeug fährst, genügt Blaulicht oder Sirene. Das orange Warnlicht am Abschleppwagen löst keine Rettungsgasse aus.
- **Krankenwagen** – Auf freier, trockener Strecke fährt der Rettungswagen bis zu 49 km/h. Bei Stau sucht er auf der Hin- und Rückfahrt einen freien Weg. Falls nötig setzt er vorsichtig zurück.
- **Nach einem Zusammenstoß** – Wer noch fahren kann, rangiert zurück auf die eigene Strecke. Beim Ausweichen achten die Fahrer auf Fußgänger, andere Fahrzeuge und Hindernisse.

- **Fahndung** – Die Sterne zeigen deine aktuelle Fahndungsstufe. Eine Geschwindigkeitskontrolle beginnt mit einem Stern, ein gefährlicher Unfall mit zwei, Körperverletzung mit drei und ein Tötungsdelikt mit vier. Wiederholte Taten erhöhen die Stufe auf bis zu fünf Sterne. Jede Streife hat eine feste Besatzung.
- **Sichtkontakt** – Solange „Verfolgung aktiv“ angezeigt wird, verfolgt dich die Streife. Nach zwei Sekunden ohne Sichtkontakt sucht sie am letzten bekannten Ort. Bleib außer Sicht, dann erlischt alle 15 Sekunden ein Stern. Der Countdown zeigt die verbleibende Zeit bis zur Entwarnung. Entdeckt dich die Streife erneut, setzt sie die Verfolgung fort.
- **Schüsse** – Unbeteiligte in der Nähe laufen weg, auch wenn ein Schuss ins Leere geht. Wer am Strand im Wasser ist, kehrt ans Ufer zurück.

- Nach einer Festnahme begleitet dich ein Polizist zum Streifenwagen. Du steigst hinten ein, fährst zur Wache und gehst unter Begleitung in eine freie Zelle. Auch der bewaffnete Angreifer im Dorf kann so zur Wache gebracht werden. Eine normale Geschwindigkeitskontrolle bleibt eine Verwarnung.
- Die Wache hat zwei Zellen mit Pritsche, Waschbecken, Toilette und verschiebbarem Gitter. Sobald die Tür verriegelt ist, beginnt der zwölfsekündige Gewahrsam. Danach öffnet sich die Tür und du kannst selbst hinausgehen. Bei einem zerstörten Streifenwagen, einer brennenden Wache oder dauerhaft versperrtem Weg endet der Einsatz vorzeitig.
- Im Fluss, im Meer und in den beiden Teichen wechselst du mit zunehmender Wassertiefe vom Waten zum Schwimmen. Steuere mit **WASD** oder dem Touch-Stick. Mit **Umschalt** oder Sprint schwimmst du schneller. Ohne Eingabe hältst du dich an der Oberfläche. Die Hände sind beim Schwimmen für die Schwimmzüge frei.
- Beim Ein- und Aussteigen mit **E** oder der Touch-Aktion schwenkt die passende Autotür auf und schließt sich wieder. Andere Spieler sehen den Wechsel ebenfalls, auch bei einer Taxifahrt oder einem Polizeitransport.

## Neu in 0.16.22

- Die Streifen messen auf Asphalt und Dorfstraßen bis zu 65 Meter weit. Als Spielregel gilt Tempo 50 mit 5 km/h Toleranz. Bei mehr als 55 km/h über mindestens 0,6 Sekunden und freier Sicht fordert dich eine verfügbare Streife zum Anhalten auf. Halte an und warte auf die Freigabe. Die Kontrolle dauert vier Sekunden, sobald die Polizei nahe genug ist. Beim Losfahren beginnt die Prüfung erneut. Kontrollierte NPC-Fahrer bremsen selbst.
- Bei bestätigten Gewalttaten und schweren Fahrzeugtreffern verfolgt die Streife den Verursacher. Ein zweiter Polizist steigt aus und nähert sich zu Fuß. Eine Festnahme erfordert Sichtkontakt und Nähe. Halte an und bleib stehen. Auch der bewaffnete Angreifer im Dorf kann festgenommen werden.
- Die Polizei vergibt Verwarnungen ohne Geldabzug. Die Einsatzanzeige erscheint nur bei Betroffenen. Einsatzakten gelten für die laufende Spielfigur und werden nicht dauerhaft gespeichert.
- Auf der großen Baustelle arbeiten Jana und Tom am bestehenden Rohbau. Sie holen Material, mauern und verglasen die Südfassade über fünf Geschosse und ergänzen eine Dachplatte. Der Eingang im Erdgeschoss und das Treppenhaus bleiben offen. Die elf abgeschlossenen Bauabschnitte werden einzeln gespeichert.
- Betonmischer und Mobilkran arbeiten vor dem Gebäude. Die beiden Maschinen gehören zum Baustellenteam. Den Kettenbagger kannst du weiter selbst fahren. Bei Feuer oder einem belegten Montagebereich pausieren die Arbeiten. Die Baustelle benötigt die Originalmodelle aus dem regulären Spielbuild.
- Auf den Bauplätzen, in den Gärten und auf den neuen Dorfstraßen verschwinden Baumstümpfe auch bei älteren Spielständen. Eigene Bauobjekte verdrängen Stümpfe, solange sie die Stelle belegen. Im Wald bleiben die Stümpfe bis zum Nachwachsen sichtbar.
- Die Reparaturkolonne fährt mit einem orangefarbenen Werkstatt-Lkw mit gelben Warnleuchten und einer Ladefläche voller Schotter. Lass nach einem Einschlag mindestens 15 Sekunden Ruhe und halte die Straße sowie den Seitenstreifen frei. Die Anfahrt dauert je nach Strecke und Verkehr länger.
- Bei Asphaltkratern ab 35 cm Tiefe sucht die Crew einen Stellplatz für den hydraulischen Heckbagger. Ist der Rand erreichbar und der Schwenkbereich frei, fährt der Lkw die Stützen aus und füllt Schotter ein. Wer zwischen Lkw und Baugrube tritt, unterbricht die Arbeit. Die Leitkegel bleiben währenddessen stehen.
- Nach dem Einklappen steigen die Mechaniker aus und bearbeiten den Belag mit Schaufel und Handstampfer. Kleine Schäden und enge Einsatzorte erledigen sie von Hand. Der Kettenbagger an der Baustelle bleibt verfügbar.
- Folge an der Hotelstraße dem Wegweiser **Militärbasis** und fahre durch das breite Westtor bis auf den Hof. Werkstatt und Taxistand halten die Zufahrt frei. Blockiert ein älterer Spielerbau den Weg, kann die Zufahrt mit dem Tor nach Süden ausweichen, sofern diese Strecke frei ist.
- Helikopter und Kleinflugzeug haben eigene Fluggeräusche. Beim Starten, Steigen und Vorbeifliegen ändern sich Klang, Lautstärke und Richtung. Im Cockpit klingt der Motor gedämpft.
- Drücke im Flug **E** oder tippe auf **Abspringen**. Der Fallschirm öffnet sich automatisch. Mit **A/D** lenkst du, mit **W/S** gleitest du schneller oder langsamer. Auf dem Touchscreen verwendest du den Stick. Nach dem Aufsetzen kehrst du zur vorherigen Fußkamera zurück. Die verlassene Maschine steht wieder am Flugplatz.

## Neu in 0.16.21

- Folge der Dorfstraße nach Süden bis hinter die letzten Wohnhäuser. Sobald Spieler in der Free World sind, suchen zwei Bauleute nach etwa 15 Sekunden einen freien Bauplatz. Du erkennst sie an den gelben Schutzhelmen. Wenn du in der Nähe bist, siehst du ihre Hinweise als kurze Texteinblendungen.
- Die beiden fällen Bäume und tragen das Holz zum Bauplatz. Sie asphaltieren die Zufahrt abschnittsweise, gießen das Fundament, stellen den Holzrahmen auf und decken das Dach. Danach legen sie einen Garten mit Beeten und einem Weg zur Haustür an. Auf der Karte sind Baustellen orange und fertige Häuser hell markiert.
- Der Ausbau ist auf drei geplante Grundstücke begrenzt. Bestehende Spielerbauten haben Vorrang. Bleibt ein Fahrzeug oder eine Figur auf der Grundfläche stehen, wartet der Bautrupp vor dem nächsten Bauschritt. Krater im Weg muss erst die Werkstatt reparieren.
- Alle Spieler sehen denselben Ausbau. Der Server speichert gefällte Bäume, Holzlieferungen, fertige Straßenabschnitte und Bauphasen. Nach einem Neustart kann der zuletzt angefangene Arbeitsschritt erneut beginnen. Ohne Spieler in der Free World pausiert der Bau.
- Die Häuser verwenden die vorhandenen Türen, Möbel und Schadensregeln. Sind die Arbeiten abgeschlossen, wechseln die Bauleute zur Gartenpflege.

## Neu in 0.16.20

- Folge der Straße über die Flussbrücke nach Norden zum Flugplatz. Dort stehen ein Helikopter auf dem Landeplatz und ein Kleinflugzeug auf der Startbahn bereit. Die Militärbasis liegt südöstlich vom Hotel. Die Zufahrt führt durchs Westtor.
- An der westlichen Eiswand stürzt ein Wasserfall in den Fluss. Folge ihm nach Osten bis zum Sandstrand an der Mündung. Die östliche Eiswand steht 120 Meter weiter draußen im Meer. Der Baubereich bleibt unverändert.
- Geh zur Kabine und drücke **E**. Im Helikopter mit **R** abheben und mit **W** vorwärts fliegen. Im Flugzeug mit **W** beschleunigen und ab etwa **40 km/h** zusätzlich **R** halten. Mit **A/D** lenken, mit **R/F** steigen oder sinken und mit **V** die Kamera wechseln. Auf dem Touchscreen gibt es eigene Tasten für Steigen und Sinken.
- Zum Landen über einer freien Fläche mit **F** sinken. Beim Flugzeug nach dem Aufsetzen mit **S** bremsen. Im Stand mit **E** aussteigen. Bei einem Absturz ins Wasser bringt die Notbergung Pilot und Maschine zum Flugplatz zurück.
- Gespeicherte Bauwerke haben Vorrang. Belegt ein Bauwerk das Gelände des Flugplatzes oder der Basis, lässt das Update den betroffenen Standort in dieser Welt aus.

## Neu in 0.16.18

- Die Fahrzeugphysik verwendet die gemessenen Konturen der Modelle mehrfach. Für die Vorausberechnung von Kollisionen und für ausweichende Fußgänger berechnet der Server die benötigten Grenzen direkt. Alte Fahrzeugpositionen bleiben kürzer im Speicher.
- Bei der Wegsuche lesen NPCs die Raumgeometrie des Krankenhauses in kleinen Gruppen. Abgebrochene Suchaufträge geben die dafür reservierten Daten sofort frei.
- Die Simulation läuft weiterhin mit 20 Schritten pro Sekunde. Der Fahrtest verwendet dieselbe Startvorbereitung wie der Server und zählt die Schritte, die länger als 50 ms dauern.

## Neu in 0.16.17

- Das Werkstattteam übernimmt offene Asphaltkrater bevorzugt, sobald die Stelle frei ist und der letzte Einschlag dort mindestens 15 Sekunden zurückliegt. Anfahrt und Fußweg kommen dazu. In der Nähe der Werkstatt gehen die Mechaniker direkt zu Fuß.
- Leitkegel markieren die Baustelle. Der NPC-Verkehr hält mit Abstand an, Fahrzeuge in der Baustelle können noch herausfahren. Während der Arbeit füllt sich der Krater sichtbar. Sobald das Team fertig ist, ist die Straße wieder eben und befahrbar.
- Halte den Krater frei. Bei einer kurzen Unterbrechung setzen die Mechaniker die Arbeit fort. Ein neuer Einschlag an derselben Stelle bricht die Reparatur ab und startet die Wartezeit von vorn.

## Neu in 0.16.16

- **Gebäudebrände** – In der Free World können jetzt auch Markt, Café, Krankenhaus, Werkstatt, Tankstelle, Polizei- und Feuerwache sowie Rohbau und Baustellencontainer durch direkte Raketentreffer in Brand geraten. Das gilt auch für eigene Bauten aus mindestens zwei flächig verbundenen Blöcken desselben Spielers, die zusammen in jeder Richtung mindestens zwei Meter messen. Einzelne Gegenstände und separat geladene Hotelzimmer sind ausgenommen.
- **Feuerüberschlag** – Der Abstand zwischen den Fassaden entscheidet. Nach 35 Sekunden kann der Brand bis zu 4 Meter übergreifen, nach 60 Sekunden bis zu 7 Meter und nach 85 Sekunden bis zu 10 Meter. Ein Gebäude dazwischen schirmt die dahinterliegende Fassade ab. Jedes neu entzündete Gebäude hat ab diesem Moment seine eigenen 110 Sekunden bis zum Einsturz.
- **Einsatz und Reparatur** – Frühzeitiges Löschen schützt die Nachbarn. Brennen mehrere Gebäude, muss die Feuerwehr jedes einzeln löschen. Du kannst im Löschfahrzeug mit **F** oder **Löschen** helfen. Das Reparaturteam kümmert sich nach dem Brand um öffentliche Gebäude, sobald der Bauplatz frei ist. Eigene Blockbauten stellst du selbst wieder her.

## Neu in 0.16.15

- **Hausbrände** – Ein direkter Raketentreffer setzt eines der vier Wohnhäuser im Dorf in Brand. Das Feuer breitet sich vom Einschlag über die Fassade und das Inventar bis zum Dach aus. Es verletzt Personen in Reichweite. Bewohner unterbrechen ihren Tagesablauf und versuchen, das Haus zu verlassen.
- **Löscheinsatz** – Die Feuerwehr rückt automatisch aus. Du kannst auch das Löschfahrzeug vor Tor 02 nehmen. Richte es aus höchstens 26 Metern Entfernung auf eine freie Hausseite und halte **F** oder die Touch-Taste **Löschen** gedrückt. Der Wasserwerfer braucht je nach Brandstufe 3 bis 7 Sekunden ununterbrochenen Kontakt. Bereits entstandene Schäden bleiben bestehen.
- **Einsturz und Wiederaufbau** – Ohne Löscherfolg stürzt das Haus nach rund 110 Sekunden ein. Die Ruine bleibt bis zum Wiederaufbau gespeichert. Bei einem Neustart läuft ein aktiver Brand ab der zuletzt erreichten Stufe weiter. Erst nach Ende des Brandes darf das Reparaturteam anrücken. Du kannst die Ruine auch selbst mit **R** oder **Aufbauen** wiederherstellen, sobald das Grundstück frei ist.

## Neu in 0.16.14

- **Feuerwache** – Folge dem roten Flammensymbol auf der Minikarte oder wähle im Taxi mit **M** das Ziel **Feuerwache**. Durch die automatische Glastür gelangst du zur Leitstelle und weiter in die Fahrzeughalle. Die beiden Fahrzeuge stehen auf dem Vorplatz.
- **Selbst löschen** – Vor Tor **02** steigst du mit **E** ins Löschfahrzeug. **B** schaltet das Blaulicht, **N** die Sirene und **X** betätigt die Hupe. Orange Punkte auf der Minikarte markieren Brände. Richte das Fahrzeug grob zum Feuer aus und halte **F** oder die Touch-Taste **Löschen** gedrückt. Der Dachwerfer erfasst erreichbare Brände vor dir automatisch bis 26 Meter Entfernung. Ohne Ziel spritzt er geradeaus.
- **Einsätze** – Die zweiköpfige Besatzung vor Tor **01** rückt automatisch zu brennenden Fahrzeugen, Wracks und Brandstellen nach Raketeneinschlägen aus. Am Ziel löscht sie mit dem Dachwerfer und fährt anschließend zur Wache zurück. Bei langen Anfahrten kann ein Feuer vorher ausgehen. Gelöschte Fahrzeuge behalten ihre Schäden.
- **Bestehende Welten** – Die Wache nutzt ein freies Grundstück an der Hotelstraße. Sind alle vorgesehenen Grundstücke belegt, bleiben vorhandene Bauten erhalten und die Wache samt Löschfahrzeugen entfällt in dieser Welt.

## Neu in 0.16.13

- **Abschleppwagen** – Mit **B** schaltest du das orange blinkende Warnlicht ein und aus. Auch der automatische Abschleppdienst blinkt orange. Der Abschleppwagen hat weder Blaulicht noch Sirene.
- **Hupe** – Drücke am Steuer **X** oder tippe im Touch-Modus auf **Hupe**. Halte die Taste für einen längeren Ton gedrückt. Das funktioniert in allen fahrbaren Fahrzeugen, auch im Taxi und im Bagger. Je nach Fahrzeug klingt die Hupe anders. Mitfahrer hören sie im Fahrzeug, andere Spieler aus der Richtung des Fahrzeugs.
- **Polizei und Krankenwagen** – **B** schaltet das Blaulicht, **N** die Sirene. Mit **X** kannst du auch bei laufender Sirene hupen.

## Neu in 0.16.12

- **Polizeiwache** – Folge in der Free World dem blauen Schild mit dem **P**. Die Wache steht normalerweise gegenüber der Werkstatt an der Straße zum Hotel. Der Weg zwischen den Stellplätzen führt durch eine automatische Glastür zum Empfang, zum Wartebereich und zu zwei Büros. Als Taxigast kannst du mit **M → Polizeiwache → Zum Ziel fahren** den nächsten erreichbaren Halt auf der Taxiroute wählen.
- **Streifenfahrten** – Zwei Polizeikräfte fahren auf unterschiedlichen Routen im normalen Straßenverkehr. Sie beachten Ampeln, andere Verkehrsteilnehmer und die Witterung. Fahndung und Verfolgungsfahrten sind in dieser Version nicht enthalten.
- **Selbst fahren** – Vor der Wache stehen zwei zusätzliche Streifenwagen bereit. Mit **E** steigst du ein und aus. Als Fahrer schaltest du mit **B** das Blaulicht und mit **N** die Sirene unabhängig voneinander. **V** wechselt die Ansicht, **H** zeigt die Hilfe. Im Touch-Modus gibt es eigene Tasten für beide Signale. Andere Spieler sehen und hören jeweils den richtigen Wagen.
- Bei bestehenden Spielständen sucht die Wache ein freies Grundstück entlang der Hotelstraße. Sind alle vorgesehenen Flächen belegt, bleiben die Spielerbauten erhalten und die Streifen fahren ohne Wache und Stellplätze.

## Neu in 0.16.11

- **Taxi** – Als Fahrgast wählst du mit **M** das Ziel. Bei freier, trockener Strecke fährt das Taxi mit Fahrgast und Ziel bis zu **45 km/h**. Es fährt durchgehend aus dem Stellplatz, bremst vor Kurven und Ampeln und passt das Tempo an Verkehr, Regen und Schnee an. Die Kamera und die Fahrzeuge in der Nähe folgen demselben Zeitverlauf.
- **Bagger** – Die Kettenglieder und die großen Räder laufen beim Vorwärts- und Rückwärtsfahren mit. Beim Drehen auf der Stelle laufen die beiden Ketten gegeneinander.
- **Krankenwagen und Abschleppwagen** – Die Räder rollen entsprechend ihrem Radius und die Vorderräder lenken mit. Die Signale am Steuer und die Touch-Tasten richten sich seit Version 0.16.13 nach dem Fahrzeugtyp. **H** blendet die Hilfe wieder ein.
- Die Schalter gelten nur für dein Fahrzeug. Andere Spieler sehen das Licht und hören die Sirene aus der Richtung des Fahrzeugs. Beim Aussteigen, bei Verbindungsverlust, Brand oder Zerstörung gehen die Signale aus. Der automatische Abschleppdienst schaltet das Warnlicht selbst ein.
- Die aktualisierte Variante des zweiten Wohnhauses wird beim Installieren wieder erkannt. Eingang, Stockwerke und die 14 Fenster bleiben benutzbar.

## Neu in 0.16.10

- In den vier eingerichteten Wohnhäusern der Free World hat je ein Dorfbewohner seinen eigenen Tagesablauf. Die Bewohner gehen durch die Türen, benutzen das Treppenhaus und suchen sich einen freien Platz. Personal und Einsatzkräfte bleiben bei ihren Aufgaben.
- Die Bewohner kochen morgens, mittags und abends. Sie essen am Tisch oder in der Küche. Bei zwei Portionen bleibt eine für dich übrig. Eine von dir vorbereitete Mahlzeit lassen sie stehen.
- Bei Regen und Schnee gehen sie früher nach Hause. Sie entspannen auf dem Sofa und sehen abends fern. Du kannst dich dazusetzen und den Fernseher mit **F** bedienen. Wenn du sitzen bleibst, lassen sie den Fernseher für dich an.
- Je nach Bewohner beginnt die Nachtruhe zwischen **21:30 und 22:47 Uhr**. Sie stehen zwischen **06:00 und 07:17 Uhr** auf. Das sind Zeiten der gemeinsamen Spieluhr. Der Weg zum Bett kommt hinzu. Ein belegtes Bett führt zur Suche nach einem anderen Platz. Die Bewohner überspringen keine Spielzeit.

## Neu in 0.16.9

- Schau in der Free World auf ein Möbelstück und drücke **E** oder tippe auf die eingeblendete Aktion. Auf Stühlen, Sofas und Toiletten kannst du sitzen, auf Betten liegen. Sofas und Doppelbetten haben je zwei Plätze. Die Weltzeit läuft beim Liegen weiter.
- Mit **E** stehst du auf. **V** wechselt die Ansicht. Zum Bedienen im Sitzen schau zum Fernseher, Computer oder Tisch und drücke **F** oder nutze die zweite Touch-Taste.
- Der Fernseher zeigt eine animierte Landschaft ohne Ton, der Computer einen beleuchteten Desktop. Öffne eine Schublade, lies in der Dorfchronik, gieße eine Pflanze, wasche die Hände oder schenke am Couchtisch Kaffee ein.
- Starte in der Küche eine Mahlzeit. Nach fünf Sekunden stehen zwei Portionen am Esstisch bereit. In Häusern ohne Esstisch gibt es eine Portion direkt in der Küche. Das Essen bleibt 45 Sekunden verfügbar und gibt pro Portion bis zu 10 HP. Pro Person gilt eine Minute Pause zwischen zwei Mahlzeiten.
- Alle Spieler sehen denselben Belegungs- und Gerätezustand. Beim Serverneustart werden die laufenden Möbelaktionen zurückgesetzt.

## Neu in 0.16.8

- Wer in die offenen Flammen eines Raketeneinschlags läuft, verliert sofort 8 HP und danach alle 0,5 Sekunden weitere 8 HP. Das gilt auch für den Schützen. Mehrere Feuer an einer Stelle erhöhen den Schaden nicht. Die Anzeige neben den HP meldet kurz „Feuerschaden“.
- Sobald du die Flammen verlässt, endet der Schaden. Glut und Rauch sind ungefährlich. Der Schutz nach dem Spawnen gilt auch im Feuer. Insassen von Fahrzeugen bleiben vor den Flammen am Boden geschützt.
- NPCs weichen dem Feuer aus. Wer bereits darin steht, versucht einen freien Weg nach draußen zu finden. An engen Durchgängen warten NPCs, bis sie weitergehen können. Anschließend kehren sie zu ihrem Weg oder Arbeitsplatz zurück.
- Ein weiterer Treffer mit der Panzerfaust schleudert auch ein ausgebranntes Auto weiter. Das Wrack bleibt zerstört. Der Tank explodiert dabei kein zweites Mal.

## Neu in 0.16.7

- Wähle die Panzerfaust mit **6** und schieße auf eine freie Stelle der Landstraße. Die Fahrbahn bricht bis zu 60 cm tief auf. Markierungen und Zebrastreifen folgen der Vertiefung. Auf Wiesen sind bis zu 78 cm möglich. Direkt an Gebäuden, festen Vorplätzen und Gehwegen fällt der Krater flacher aus oder bleibt eine Brandspur.
- Beim Durchfahren federt jedes Rad einzeln ein und aus. Die Karosserie neigt sich und das Auto verliert Tempo. Auch aus dem Stand kannst du wieder herausfahren.
- Das Reparaturteam kann Krater am Straßenrand und im Gelände beseitigen. Seit V0.16.17 beträgt die Wartezeit nach dem letzten Einschlag am selben Ort 15 Sekunden. Anfahrt und andere Aufträge kosten zusätzliche Zeit.
- Bis zu 32 Einschläge bleiben über Neustarts erhalten. Am Speicherlimit weicht bevorzugt der älteste freie Einsatzort. Bei einer Reparatur bleiben benachbarte Krater bestehen.
- Ein Raketentreffer schleudert Autos sofort vom Einschlag weg. Gewicht, Fahrtrichtung, Deckung und Entfernung bestimmen die Bewegung. Eine spätere Fahrzeugexplosion bleibt ein eigenes Ereignis.
- Nach dem Feuerball brennt die Einschlagstelle noch etwa neun Sekunden. Die Flammen werden kleiner, dann vergehen Glut und Rauch. Nach zwölf Sekunden ist das Feuer ganz aus. Es breitet sich nicht aus.

## Neu in 0.16.6

- Schüsse versetzen NPCs und Spieler in Trefferrichtung. Je nach Waffe und Trefferzone reagieren Oberkörper, Kopf und Beine unterschiedlich. Der Server prüft den Weg auf Hindernisse und Abgründe. Bei tödlichen Treffern folgt auch die Fallrichtung dem Einschlag.
- Mit der **6** wählst du die Panzerfaust. Beim Schuss siehst du die Rakete, ihren Antrieb und die Rauchspur. Beim Einschlag folgen Lichtblitz, Feuerball, Funken, Staub und Rauch. Die Druckwelle wirkt vom Einschlag nach außen. Deckung und Entfernung bestimmen die Wirkung.
- Auf offener Erde hinterlassen bodennahe Explosionen einen begehbaren Krater von bis zu 78 cm Tiefe. Fahrzeuge und weitere Schüsse berücksichtigen die geänderte Bodenhöhe. Auf festen Fahrbahnen bleiben Brandspuren und Splitter. Straßen und Gebäudefundamente behalten ihre Form.
- Die Welt speichert die letzten 32 Einschläge am Boden. Wenn ein älterer Krater entfällt, bleiben überlappende neuere Krater bestehen. Alle Spieler sehen dieselbe Geländeform. Ein Einschlag kann neben dem direkten Ziel bis zu 24 weitere sichtbare Teile im Umkreis beschädigen.
- Vor der Doppeltür am Krankenhaus lässt sich die Bordsteinkante ohne Sprung überqueren. Entlassene Patienten laufen über den Gehweg zurück nach Hause. Entgegenkommendes Personal nutzt die andere Seite des Eingangs.
- Nach einem tödlichen Schuss oder Raketentreffer breitet sich unter der gefallenen Figur eine Blutspur aus. Sie bleibt auch nach dem Abtransport oder Wiedereinstieg am Boden. Jeder Browser stellt bis zu 24 solcher Spuren dar und blendet sie innerhalb von 55 Sekunden aus.
- Bei aktivierter Systemeinstellung für reduzierte Bewegung und in VR entfällt das kurze Kamerawackeln. Die Zielrichtung bleibt in allen Ansichten unverändert.

## Neu in 0.16.5

| Aktion in der Free World | Steuerung |
| --- | --- |
| Zwischen Fahrersitz und Außenansicht wechseln | **V** |
| Blick im Fahrzeug zentrieren | **C** |
| Waffe weglegen | **0** |
| Boxen, wenn die Hände frei sind | Linksklick oder **J** |
| Treten, wenn die Hände frei sind | Rechtsklick oder **K** |
| Schrotflinte | **5** |
| Panzerfaust | **6** |

Die neuen Waffen sind auch über das Mausrad und das Telefon verfügbar. Im Touch-Modus erscheinen ohne Waffe zwei getrennte Tasten für Schläge und Tritte. **4** bleibt für den Baublock reserviert. Beim Bagger behalten **J** und **K** ihre bisherige Funktion.

- Die Schrotflinte verteilt einen Schuss auf mehrere Trefferbahnen. Die Panzerfaust hat eine sichtbare Flugzeit. Der Server legt den Einschlagpunkt beim Abschuss fest und prüft beim Einschlag die aktuelle Entfernung und Deckung der Figuren.
- NPCs zucken je nach Trefferzone und Richtung zurück. Manche wehren sich im Nahkampf. Druckstellen, Stoffrisse und Verfärbungen folgen bei unterstützten Figuren der Bewegung des Kleidungsstücks.
- Bei ausgelasteter Simulation kann die neueste Lenk- oder Bremseingabe bereits entgegengenommen werden. Der Server bestätigt erst die angewandte Eingabe. Entfernte Türbewegungen lassen die lokalen Fahr- und Dachberechnungen bestehen. Der Reparaturdienst prüft gezielt beschädigte Gebäudeteile.
- Im Cockpit zeigen zwei beleuchtete Rundinstrumente Geschwindigkeit und Drehzahl. In der Mitte stehen Tempo, Gang und Lichtstatus. Die zusätzliche Tempoanzeige verschwindet, sobald die Instrumente bereit sind. Die Scheinwerfer folgen dem Wagen bei Dunkelheit und Niederschlag auch in Kurven und an Steigungen.
- Auf einer Schneedecke hinterlassen die Spielfigur und nahe Fußgänger abwechselnd linke und rechte Schuhabdrücke. Schnee und Regen lassen die Spuren schneller verblassen. Auftreffende Regentropfen erzeugen kurze Spritzer und Ringe. Diese Effekte werden im Browser berechnet und sind lokal sichtbar.
- Die Zufahrt unter dem Krankenhausvordach ist befahrbar. Die Reifen reagieren auf den Übergang von Gras zu Asphalt. Stützen und Poller bleiben Hindernisse.
- Auf freier, weitgehend ebener Fläche können explodierte Autos auf dem Dach liegen bleiben. Die Lage des Wracks zählt bei Kollisionen und wird beim Bergen zurückgesetzt. Kleine Splitter und abgerissene Karosserieteile folgen dem Gelände als lokale Grafikeffekte.

## Neu in 0.16.4

- **Verkehr und Wetter**. Abschleppwagen und Rettungswagen nutzen für ihre Routen das vorhandene Kollisionsraster. Die Wegsuche läuft in kurzen Abschnitten. Regen und Schnee prüfen die Dächer in der Nähe und überspringen Stockwerke unter einem bereits erkannten Dach.
- **Mehrspielerbetrieb**. Der Server überträgt neue Bewegungspunkte der NPCs, sobald der Browser den vorherigen Stand bestätigt hat. Bei einer fehlenden Bestätigung erhält der Browser wieder den vollständigen Verlauf. Für geänderte Türen bleiben die übrigen Kollisionsobjekte im Speicher.
- **Wohnhäuser**. Beide Haustypen haben durchgehende Eingangsflächen und eingerichtete Räume auf beiden Etagen. Zum Öffnen oder Schließen die Zimmertür anvisieren und **E** drücken oder auf dem Touchscreen die angezeigte Aktion wählen. Bei blockierten Türen zuerst den Schwenkbereich freimachen. Spieler und NPCs teilen sich denselben Türzustand bis zum Neustart der Welt.

Der folgende Test fährt mit zwei Spielern durch eine Verkehrsschlange aus drei Fahrzeugen. Er simuliert 20 Schritte und zehn Weltabfragen pro Sekunde. Eine Haustür wechselt jede Sekunde ihren Zustand. Neben den CPU-Zeiten und der komprimierten Nachrichtengröße zeigt `tickWall` die tatsächlich verstrichene Zeit pro Simulationsschritt. `ticksOver50Ms` zählt Überschreitungen des Zeitfensters. Netzwerk und Bildrate sind in dieser Messung nicht enthalten.

```sh
python3 scripts/world_drive_benchmark.py --assets .sl-native/runtime/web/assets/polyhaven --weather rain
python3 scripts/world_drive_benchmark.py --assets .sl-native/runtime/web/assets/polyhaven --weather snow
```

## Neu in 0.16.3

Das Schild am Taxistand der Werkstatt kann wieder vor dem ersten Fahrzeug geladen werden. Damit entfällt der Fehler `taxiLabelMaterial is not defined` beim Öffnen der Free World.

## Neu in 0.16.2

- Beim Fahren mit mehreren NPCs prüft der Server zuerst, welche Fahrzeuge sich tatsächlich berühren können. Für diese Fahrzeuge bleiben die vollständigen Kollisionsformen, alle vier Radkontakte und die wetterabhängige Haftung aktiv.
- Fußgänger prüfen Türen und begehbare Flächen in ihrer Umgebung. Der Server verteilt die Routenplanung für Gebäudebesuche über die Zeit und bereitet die Kollisionsdaten des Krankenhauses schon beim Laden vor. Der Werkstattwagen sucht seinen ersten Stellplatz nur im Umfeld der Werkstatt.
- Zu Fuß erscheint ein nahes, stehendes oder langsam rollendes Auto ab 6,5 Metern mit seinen feinen Details. Die Ansicht bleibt beim Zurücktreten bis 10 Meter erhalten. Beim Fahren hat das eigene Auto Vorrang. Die fünf Pkw-Modelle zeigen überarbeiteten Lack, Glas, Reifen und Metallfelgen.
- Der SUV hat unter anderem einen gerippten Kühlergrill, Scheinwerferlinsen, Scheibenwischer und Kennzeichen. Das Taxi trägt zusätzlich Türbeschriftungen und ein auf dem Dach befestigtes Schild.

Der Server-Benchmark meldet jetzt auch das 99. Perzentil und die Anzahl der Simulationsschritte über 50 ms. Mit `--fresh-solids` wird bei gleichem Fahrverhalten vor jedem Schritt der statische Kollisionsindex verworfen. Für den Vergleich mit Originalmodellen im gebauten nativen Spiel eignen sich diese Aufrufe.

```sh
python3 scripts/world_tick_benchmark.py --assets .sl-native/runtime/web/assets/polyhaven --frames 450 --clustered --weather=rain
python3 scripts/world_tick_benchmark.py --assets .sl-native/runtime/web/assets/polyhaven --frames 450 --clustered --weather=snow
```

## Neu in 0.16.1

Die Free World wechselt innerhalb von **16 echten Minuten** von heiterem Wetter über Regen und Gewitter zu einer Kaltfront mit Schneeregen und Schnee. Danach taut der Schnee und die Fahrbahn trocknet. Die Schneemenge variiert von Durchlauf zu Durchlauf. Die Temperatur steht neben dem Wetter. Alle Spieler erleben dieselbe Wetterlage, auch nach einem späten Beitritt oder einer gemeinsamen Schlafabstimmung.

- Bei Regen werfen die Reifen Wasser auf. Der Sprühnebel nimmt mit Geschwindigkeit und Nässe zu und bleibt nach dem Schauer noch kurz sichtbar. Auf Schnee wirbeln die Räder Pulver auf und hinterlassen verdichtete Spuren.
- Bei Nässe und Schnee verlieren die Reifen Haftung. Plane mehr Bremsweg ein. Der Verkehr fährt langsamer, hält mehr Abstand und achtet früher auf querende Fußgänger.
- Fußgänger suchen früher Schutz, bleiben länger im Gebäude und gehen bei Schnee vorsichtiger. In der Nähe sieht man kurze Blicke, ruhige Atembewegungen und eine andere Haltung bei Kälte und Regen. Die eigene Figur passt Schritttempo und Haltung ebenfalls an.
- Die Schneedecke ist eine optische Schicht auf dem Gelände, auf Straßen, Wegen, Baumkronen und geeigneten Dorfdächern. Die Bodenzustände gelten für die gesamte Welt. Einzelne Verwehungen und lokale Schneehöhen werden nicht simuliert.

Für reproduzierbare Fahrten akzeptieren die vorhandenen Testprogramme die Optionen `--weather=clear`, `--weather=rain` und `--weather=snow`. Beispiel für eine Installation mit gebautem Browserpaket und Originalmodellen

```sh
python3 scripts/world_tick_benchmark.py --frames 300 --clustered --weather=snow
node scripts/world_render_benchmark.mjs --drive --weather=rain
```

## Neu in 0.16.0

- Der perlweiße Mittelmotor-Sportwagen und die übrigen Autos bekommen Dellen dort, wo sie getroffen wurden. Bei schweren Treffern können Scheiben brechen und einzelne Bauteile abreißen, sofern das Modell sie getrennt enthält.
- Schäden an Kühler und Motor beeinträchtigen die Fahrleistung. Bei einem undichten Kühler steigt Dampf auf. Unter Last können sich Motorschäden verschärfen. Die Werkstatt behebt auch Lecks.
- Eine Explosion versetzt Autos in der Nähe einen Stoß. Der Server prüft dabei Kollisionen. Der Browser animiert Trümmer und den Überschlag des Wracks, dessen Kollisionsfläche am Boden bleibt.
- Asphalt zeigt Körnung, Risse, Fahrspuren und bei Regen feuchte Stellen. Neue Übergänge vor Ampeln, Licht auf Lack und Fenstern sowie Kontaktschatten unter Fahrzeugen ergänzen das Straßenbild.
- Die eigene Figur sprintet mit einem eigenen Bewegungsablauf und springt aus dem aktuellen Laufschritt ab. In der Außenansicht gehen Figur und Kamera beim Ein- und Aussteigen gemeinsam in die neue Position über. Bei Sportwagen und Muscle-Coupé bewegen sich auch die Türen, wenn das geladene Modell die Gelenke enthält.
- Der Browser bereitet die Grafikprogramme für den ersten Unfall vor. Die Kamera blendet Geometrie hinter vollständig dichtem Nebel aus. Die Sicht beim Zielen, die Physik und die Reichweite der Simulation bleiben erhalten.

Die beiden reproduzierbaren Grafiktests laufen nach dem nativen Build mit Playwright und Chromium. Der erste vergleicht acht Kamerapositionen. Der zweite spielt eine feste Abfolge mit drei Fahrzeugen, zwei Fußgängern, Aufprall, Feuer und Explosion ab. Die Abfolge ist ein Test der Darstellung. Sie misst keine Bildrate auf dem eigenen Gerät.

```sh
node scripts/world_render_benchmark.mjs
node scripts/world_render_benchmark.mjs --drive
```

## Neu in 0.15.98

- Bei hohem Tempo verteilt die Fahrzeugansicht die letzten Zentimeter bis zum Hindernis auf die verbleibenden Bilder vor der erwarteten Serverantwort. Die Kollisionsgrenze bleibt unverändert.
- Beim Rammen eines Baums behalten die umliegenden Gebäude ihre Plätze im Kollisionsraster. Die Fahrphysik und die Wegplanung berücksichtigen umgefallene und nachgewachsene Bäume sofort.
- Der Browser aktualisiert beim Aufprall nur den betroffenen Waldabschnitt. Die Äste eines fallenden Baums werden in wenigen Gruppen gezeichnet.
- Wenn Spieler oder NPCs eine Tür im Dorf oder Krankenhaus öffnen, aktualisiert der Server die betroffenen Türteile und Rasterzellen. Bei abweichendem Datenstand erhält der Browser die vollständigen Geometriedaten.

## Neu in 0.15.97

- Bei schneller Fahrt puffert der Browser bis zu ein zusätzliches Bild der Fahrzeugphysik. Das gleicht einzelne verspätete Antworten aus. Beim Aufprall bremst die Ansicht bis zur letzten geprüften Position ab.
- Der Browser überträgt der Fahrzeugphysik nur Hindernisse aus der erreichbaren Umgebung. Der Server aktualisiert beim Öffnen einer Krankenhaustür gezielt die betroffenen Türflügel.
- Die Krankenhausfassade zeigt bei einzelnen Treffern Einschusslöcher. Bei einem Durchbruch verwenden Darstellung und Schussprüfung dieselbe Öffnung. Vorhandene Schäden und Reparaturen behalten ihre Kennungen.
- Beim Springen mit der Leertaste zieht die Figur ein Knie an, schwingt die Arme mit und federt die Landung ab. Der Griff an ausgerüsteten Waffen bleibt erhalten.

## Neu in 0.15.96

- Bei gleichmäßiger Fahrt gleicht der Browser Fahrzeugpositionen zum selben Zeitpunkt ab. Beim Wechsel in den nächsten Kartenabschnitt bleibt das letzte geprüfte Bild gültig, solange sich die Hindernisse nicht ändern.
- Bei einer Kollision zeigt das Spiel den letzten sicheren Stand des Autos, bis der Server den Aufprall bestätigt. Schieben sich die Autos weiter, folgt die Anzeige den bestätigten Positionen. Die Außenkamera passt ihren Abstand sanfter an. Bremsen, Schaden und die Kollisionskörper bleiben unverändert.

## Neu in 0.15.95

- Fahrzeuge behalten ihre vermessenen Kollisionskörper. Der Server prüft häufig trennende Achsen zuerst und nutzt identische Ergebnisse erneut. NPCs prüfen bei der Wegsuche weniger Hindernisse.
- Auf dem Desktop bereitet das Spiel beim Eintritt die öffentlichen Gebäude, Fahrzeuge und bis zu 43 Figuren der aktuellen Karte vor. Die Grafikkarte verarbeitet die Szene in sechs Blickrichtungen. Das kann die erste Ladezeit und den Speicherbedarf erhöhen. Später eintreffende Figuren und verdeckte Innenräume lädt das Spiel weiterhin bei Bedarf.
- Meldet der Desktop-Browser höchstens 4 GB Arbeitsspeicher oder steht die GPU-Texturkompression beim Einstieg nicht zur Verfügung, lädt das Spiel öffentliche Modelle im Umkreis von 125 m vor. Für private Modelle, Mobilgeräte, den Datensparmodus und Hintergrunddownloads bleibt der Bereich bei 55 m.
- Die mitgelieferten NPCs der Free World verwenden 1K-Texturen. Spielerfiguren folgen dem gewählten 1K- oder 2K-Profil. Eigene NPC-Modelle behalten ihre Texturauflösung.
- Getöntes Glas, abschnittsweise dargestellte Straßen und eine kleinere Projektionsfläche für Einschusslöcher entlasten WebGL. Der Texturdecoder funktioniert mit der bestehenden Sicherheitsrichtlinie.
- [Messwerte, Testaufbau und Grenzen](docs/PERFORMANCE-01595.md)

## Neu in 0.15.94

- Behebt wiederholte WebSocket-Abbrüche in der vollständigen Originalwelt: Der Krankenhauszustand allein umfasst rund 14 MB JSON und überschritt die bisherige 8-MiB-Grenze bereits vor der Kompression. Komprimierte Übertragung und entpackter Zustand erhalten passende, getrennte Obergrenzen. Gültige vollständige Zustände können dadurch über dieselbe Verbindung in kleine Folgeänderungen übergehen.
- Die Prüfung umfasst große Anfangszustände, exakte Folgeänderungen und Wiederverbindungen im echten Browser-Worker sowie die vollständige Krankenhausprüfung mit Originalmodellen. Details und Messgrenzen stehen in [Weltsynchronisierung](docs/WORLD-SYNC.md).
- Verzögerte Weltantworten lassen gültige Laufbewegung nicht mehr fälschlich als zu schnell erscheinen. Der Server erhält ungenutztes, begrenztes Bewegungsguthaben zwischen geordneten Positionsmeldungen. Ein echter Zwei-Client-Test mit 400 ms verzögerten Weltantworten prüft den vollständigen Wegfortschritt ohne falsche Korrekturen.
- Gültige Laufpfade mit bis zu 64 Punkten passen auch durch den HTTP-Ersatzweg. Hash und exakter Vergleich eingebetteter NPC-Bilder verwenden schnellere Schleifen mit identischem Ergebnis. Befunde, Messwerte und geprüfte Begrenzungen stehen in [Performanceprüfung 0.15.94](docs/PERFORMANCE-01594.md).
- Unveränderte Originalgeometrie wird bei fremden Weltänderungen schneller verglichen. Der begrenzte Vergleichscache hält den Delta-Inhalt exakt gleich und verringert gemessene Wartezeiten anderer Spieler.

## Fahrzeugsteuerung und NPCs seit 0.15.93

- Fahrbefehle werden ausschließlich über den unabhängigen Steuerkanal während der Fahrt übertragen; die periodischen Weltantworten sind dabei lesend. Aktive Steuerimpulse werden alle 200 ms aufgefrischt, Änderungen direkt im vorhandenen Frequenzlimit gesendet. Die Darstellung greift auf bestätigte Fahrzeugpositionen zurück, falls die lokale Vorhersage blockiert oder fehlschlägt.
- Fahrzeugvorhersage nutzt bereits berechnete feste 50-ms-Teilschritte erneut. NPC-Animationsarbeit wird auf Bilder verteilt (weiches 5-ms-Budget, maximal 30 Hz für nahe NPC-Posen); Positionen bleiben pro Bild aktuell. Konservative animierte Sichtfeldgrenzen vermeiden unsichtbare Skinned-Mesh-Renderarbeit. Originalgeometrie und Texturen bleiben unverändert.
- Lenken und Bremsen reagieren lokal bereits während einer ausstehenden Steuerantwort. Neue Eingaben wirken erst ab ihrem tatsächlichen Zeitpunkt; bestätigte oder durch neuere Eingaben ersetzte Steuerzustände kehren beim Abgleich nicht zurück. Gasloslassen beim Lenken und Handbremse beim Ausrollen werden sofort übertragen.
- Kleidungsmeshes eines Original-NPCs teilen sich wieder dasselbe Skelett, wie in der Modelldatei vorgesehen. Unterschiedliche Figuren behalten unabhängige Skelette. Die exakte Modellvermessung gibt den Browser zwischen kurzen Arbeitsschritten frei; auch stürzende und besiegte NPCs beachten das Animationsbudget.
- Unveränderte statische Kollisionsdaten werden über Serverticks und Gehprüfungen hinweg wiederverwendet. Türen, Schäden und Reparaturen erneuern den Index; Fahrzeuge und Rettungsdienste bleiben dynamisch geprüft. Ein reproduzierbarer Vergleich und seine Grenzen stehen in [Performanceprüfung 0.15.93](docs/PERFORMANCE-01593.md).
- F3 zeigt zusätzlich den Fahrdarstellungsmodus, die bestätigte Geschwindigkeit und den NPC-Poseaufwand. Die Verbesserung im vollständigen Spiel muss auf dem Zielgerät gemessen werden.

## Neu in 0.15.92

- Fußbewegung überträgt die tatsächlich lokal geprüften kurzen Wegpunkte statt nur einer Start-/Zielgeraden. Der Server prüft jeden Wegpunkt und behält bei einem Hindernis den zuletzt gültigen Fortschritt. Die räumliche Kollisionsstruktur wird bei unveränderter Geometrie wiederverwendet.
- Auch beim Einzelspieler sind Positionsmeldungen und Weltzustände getrennt. Kompakte Bewegungsmeldungen bleiben auf maximal 20 Hz begrenzt; im Stillstand eines Einzelspielers sinkt die Rate auf 4 Hz. Modelle und Grafikqualität bleiben unverändert.

## Neu in 0.15.91

- Kein fester Wiedergabepuffer für echte Mitspieler: aktuelle bestätigte Position sofort, maximal 75 ms lokale Bewegungsvorhersage, veraltete Antworten werden verworfen. Kompakte Positionsupdates bis 20 Hz im aktiven Multiplayer, getrennt von unveränderten 4-Hz-Weltabfragen zu Fuß. Der Server validiert weiterhin Bewegung, Kollisionen und Spielzustand.
- Minimap unabhängig vom 3D-Rendering aktualisieren (20 Hz in der Free World); Originalgrafik bleibt unverändert.

## Neu in 0.15.90

- Das Taxi am Werkstatt-Stellplatz nimmt Fahrgäste auf, plant die Ausfahrt zur nächsten erreichbaren Fahrspur und übernimmt die Fahrt zum gewählten Haltepunkt. Bewegte Taxis werden gerufen; andere Spieler behalten beim Mitfahren die Kontrolle über ihr Fahrzeug.
- Der Hotel-TV verwendet die eigene Bildfläche des Originalmodells und lädt standardmäßig frei verfügbares NASA-Videomaterial in 240p direkt im Browser. Eigene kompatible HTTPS-Medienquellen bleiben möglich.

## Neu in 0.15.89

- Die Free World verwendet eine dauerhafte WebSocket-Verbindung. Nach einem vollständigen Ausgangszustand werden bestätigte Änderungen einzelner Felder und Akteure übertragen, bei größeren Antworten zusätzlich mit Gzip. Unveränderte Profile, Gebäude und Modellangaben bleiben im Browser.
- Aktives Fahren benötigt höchstens zehn Zustandsabfragen pro Sekunde. Eingaben werden zusammengefasst; Bremsen und Loslassen bleiben unmittelbar übertragbar. Die eigene Fahrzeugdarstellung berechnet Antrieb und Federung lokal voraus und gleicht sie mit dem Server ab. Bei ausbleibenden Antworten endet die Vorhersage nach höchstens 200 ms.
- Kosmetische Bewegungen weit entfernter Figuren und Fahrzeuge werden seltener aktualisiert. Nahbereich, Zielfernrohr, eigenes Fahrzeug und Rettungs-/Reparaturdienste berücksichtigen ihre tatsächliche Sicht- und Interaktionsreichweite. Gesundheit, Schäden, Besitz und gemeinsame Aktionen bleiben serverseitig verbindlich.
- Ein begrenzter, inhaltsgeprüfter Browsercache speichert öffentliche Originalmodelle, Texturen, Avatare und Geräusche über Seitenneuladungen hinweg. Gleichzeitige Abrufe derselben Datei teilen sich den Transfer. Geänderte Dateien werden anhand ihrer Prüfsummen ersetzt; Auflösung und Originalmodelle bleiben erhalten.
- Der dauerhafte Assetcache funktioniert über HTTPS oder localhost. Ohne diese Browserfunktion laufen Spiel und bisheriger HTTPcache weiter. Private Konten- und Welt-APIs werden nicht zwischengespeichert.
- Nach einer unterbrochenen Verbindung wird ein vollständiger neuer Ausgangszustand geladen. Bereits gesendete Spielaktionen werden nicht automatisch wiederholt. Proxys ohne WebSocket-Unterstützung verwenden weiterhin den komprimierten HTTP-Pfad.
- F3 zeigt Verbindungstyp, vollständigen Abgleich beziehungsweise Änderungsnachricht und deren tatsächliche Nutzdatengröße. Details, Grenzen und eine reproduzierbare lokale Messung stehen in [Weltsynchronisierung](docs/WORLD-SYNC.md).

## Neu in 0.15.88

- Eine eigene Reparaturkolonne fährt mit einem gekennzeichneten Fahrzeug zum Schaden. Zwei Handwerker steigen vor Ort aus, erledigen die Reparatur und fahren anschließend zurück. Das Fahrzeug zeigt ein gelbes Warnlicht; laufende Aufgaben und andere NPC-Rollen bleiben getrennt.
- Die Kolonne übernimmt Krankenhaus- und Gebäudeschäden sowie Laternen, Ampeln und Baustellenzäune. Anfahrt, Ausstieg, Fußweg und Wiederaufbau berücksichtigen Hindernisse und belegte Flächen.
- Krankenhauswände, Böden und Fassade reagieren in lokalen Bereichen mit den Schadensstufen des Hotelzimmers. Treffer erzeugen Splitter am getroffenen Punkt; Bruchstücke fallen mit Schwerkraft und kollidieren mit den noch vorhandenen Wänden und Böden.
- Darstellung, Geschossprüfung und Laufkollision verwenden dieselben zerstörten Bereiche. Reparatur stellt die Originaloberflächen samt Texturen wieder her; gespeicherte Schäden werden übernommen.

## Neu in 0.15.87

- Das freigegebene Second-Live-Logo und das SL-Icon erscheinen im Spiel, im Browser-Tab und als App-Symbol. Die Oberfläche verwendet durchgängig Anthrazit, Silber, Rot und warme Akzente; Lebenspunkte und Warnungen behalten unterscheidbare Signalfarben.
- Der Taxi-Stellplatz liegt neben der vermessenen Originalwerkstatt. Markierung, Fahrzeugstart, befahrbare Zufahrt und reservierte Fläche verwenden dieselben Serverdaten. Werkstatt, Abschleppbereich und Krankenhauszufahrt bleiben voneinander getrennt.
- Die Free World lädt ihren Startbereich vor dem eigentlichen Eintritt. Die Anzeige unterscheidet Dateiübertragung, Originalmodell-Vorbereitung und Grafikvorbereitung. Bei einem Fehler kann die Vorbereitung erneut gestartet oder abgebrochen werden.
- Auch der Wechsel in den Hotelflur und die Rückkehr aus der Welt zeigen den aktuellen Ladeschritt. Scheitert der lokale Aufbau nach einem bereits bestätigten Wechsel, bleibt die Steuerung gesperrt und die Sitzung wird neu geladen.
- Während des Aufenthalts im Hotel werden geeignete Originaldateien begrenzt im Browser vorgeladen (höchstens 32 MiB beziehungsweise zwölf Dateien pro Hintergrunddurchlauf). Datensparmodus, sehr langsame Verbindungen und ausgeblendete Tabs pausieren das Hintergrundladen.
- Bereits geladene Dateien werden über den normalen Browsercache wiederverwendet; unveränderte Modelldateien unterstützen ETag/304. Es entsteht keine zweite dauerhaft dekodierte Kopie der Spielwelt. Texturauflösung und Originalmodelle bleiben erhalten.
- Die Vorbereitung stellt noch keinen Weltbeitritt dar. Der tatsächliche Eintritt prüft weiterhin die Flursitzung und die Free-World-Tür; private Modelle und persönliche Spieldaten werden nicht öffentlich zwischengespeichert.
- Originale Krankenhaus-Innenwände, Böden und Treppen erhalten dieselben persistenten Schadens- und Reparaturabläufe wie die übrigen Gebäudeteile. Getroffene Bereiche verschwinden aus Darstellung, Kollision und begehbarer Unterstützung; eine Reparatur stellt die Originalgeometrie mit ihren Texturen wieder her. Möbel und Türen behalten ihren unabhängigen Zustand.
- Die Krankenhausfassade besitzt getrennte Schadensbereiche je Etage. Bestehende gespeicherte Fassadenschäden werden übernommen; die exakten vermessenen Kollisionsflächen und freien Zwischenräume bleiben erhalten. Reparaturkräfte bearbeiten die betroffene Etage. Bei neuer Zerstörung fallen kurzzeitig höchstens 80 sichtbare Trümmer auf verbleibende Bodenflächen; sie verschwinden nach sieben Sekunden oder bei Reparatur.
- Die Darstellung verarbeitet auch mehr als 24 gleichzeitig beschädigte Krankenhausbereiche. Ein räumlicher Suchbaum vermeidet die vollständige Suche durch sämtliche Schadensbereiche für jedes Bildfragment; unveränderte Zustände werden wiederverwendet.
- Die sichtbaren Reparaturkräfte reparieren zusätzlich beschädigte und umgefahrene Baustellenzäune. Sie gehen zum Schaden und arbeiten vor Ort. Wiederaufbau wartet, wenn Spieler, NPCs, Fahrzeuge oder platzierte Objekte im Weg stehen. Zäune lassen sich auch mit **R** reparieren; die ursprüngliche stehende Kollision ersetzt dann die gefallene Fläche.
- Die Krankenwagenbesatzung greift beide Seiten der Trage mit den passenden Händen. Sichtbare Griffstangen, eine passende Tragehöhe und gebeugte Knie mit aufgesetzten Füßen korrigieren das Überkreuzen und Einsinken beim Anheben. Auch die Lenkradgriffe richten sich nach den tatsächlich vermessenen Armseiten der Originalavatare.

## Neu in 0.15.86

- Krankenhausböden schließen ohne gestreckte Rundungen aneinander an. Ergänzte Flächen lassen die Originalböden frei; Etagen und Treppen richten sich nach den vermessenen Modellflächen.
- Bodenränder reichen bis an den vermessenen Fassadensockel. Eingang und Treppenöffnungen bleiben frei.
- Originaltürflügel drehen um ihre Scharniere und bleiben beim Öffnen sichtbar. Serverkollision und sichtbare Tür verwenden dieselbe Pose.
- Einzelne Krankenhausmöbel, Türflügel und ergänzte Bauteile besitzen gemeinsame, persistente Schadens- und Reparaturzustände. Schaden entfernt nur das betroffene Originalobjekt samt seiner Kollision; Reparatur stellt es wieder her.
- Die vorhandene Reparaturtruppe übernimmt auch Krankenhaus, Servicegebäude, Laternen und Ampeln. Handwerker gehen zum Schaden, arbeiten vor Ort und nutzen für höhere Etagen die verbundenen Originaltreppen. Krankenhauspersonal und andere besetzte NPC-Rollen behalten ihre Aufgaben.
- Beschädigte und zerstörte Laternen und Ampeln lassen sich außerdem mit **R** reparieren. Licht, Ampelsteuerung und Kollision kehren zurück. Besetzte Wiederaufbauflächen werden freigehalten und später erneut geprüft.
- Identische NPC-Bilddaten werden gemeinsam geladen. Auflösung, Materialien, Kleidung und Anzahl der Figuren bleiben erhalten.
- Wanderwege werden an den tatsächlichen Straßenrändern, Kreuzungen und Dorfpflasterflächen ausgeschnitten; ihre übrigen Abschnitte und die begehbaren Routen bleiben erhalten.

## Neu in 0.15.85

- Das Originalkrankenhaus enthält sechs begehbare Etagen mit Empfang, zwölf möblierten Stationen und zwölf OP-Räumen. Die verbundenen Originaltreppen führen bis zur obersten Station und zurück.
- Eingang und Stationstüren nutzen gemeinsame, serverseitig geprüfte Türzustände. Die Kollision folgt den vermessenen Originalwänden, Möbeln und Treppen.
- Personal und Patienten befinden sich auf allen Etagen. Verletzte Krankenhaus-NPCs werden auf einer erreichbaren Fläche derselben Höhe behandelt; Personal setzt auch einen unterbrochenen Treppenweg zu seinem Arbeitsplatz fort.
- Der vollständige Integrationstest prüft die Originalmodelle, alle 26 Innenwege in beiden Richtungen und einen angemeldeten Browserdurchlauf mit gerendertem Empfang, Erdgeschoss und oberster Station.

- Vermessene Deckenlichter beleuchten die Originalshops bei Tag und Nacht. Die Lichtstärke ist an den echten Modellen abgestimmt, damit Warenfarben und Oberflächendetails erhalten bleiben.

## Neu in 0.15.81

- Geplatzte Reifen verlieren Gummiteile; die Felgen werden nicht verkleinert. Reparatur stellt die Originalgeometrie wieder her.
- Untere und obere Originaltür des Baustellencontainers getrennt mit E bedienen. Originaltreppe, Podest und Geländer bleiben erhalten.

## Neu in 0.15.80

- Spezial-NPC steigt als Beifahrer aus; der Taxifahrer fährt weiter.
- Burnout: im Stand **W + Leertaste** halten. Anhaltender Radschlupf erhitzt die Reifen abhängig vom Untergrund, bis einzelne Reifen platzen.
- Reifentreffer nutzen vermessene Originalrad-Geometrie. Geplatzte Reifen reduzieren die Haftung und Fahrleistung, erzeugen Funken auf festem Untergrund und werden im HUD angezeigt; mit R am angehaltenen, unbesetzten Fahrzeug reparieren.

## Neu in 0.15.79

- Baustellenzäune durch Fahrzeugkontakt umwerfen; Originalmodelle bleiben liegen.
- Vermessene Original-Containertür mit E bedienen.
- Einzelne Reifenschäden durch Treffer und anhaltende Burnouts, inklusive Reparatur.
- Materialabhängige CC0-Kollisionsaufnahmen.

## Neu in 0.15.78

- GTA-III-inspirierte, unabhängige Reifenphysik: Motorleistung und Reibungsbudget werden getrennt; die vier Räder erhalten individuelle Haftungs-, Schlupf-, Blockier- und Rollgeschwindigkeitszustände. Beim kräftigen Anfahren kann ein angetriebenes Rad bereits bei fast stehendem Fahrzeug durchdrehen; blockierte Räder rollen nicht künstlich weiter. Antriebsart, Bremsbalance und Gewichtsverlagerung bleiben fahrzeugabhängig.
- Der serverseitig einmal aufgebaute räumliche Untergrundindex unterscheidet Asphalt, Pflaster, Schotter, Wege, Gras und Wasser pro Kontaktpunkt. Die Kollision bleibt autoritativ; die Reifenkräfte verwenden den tatsächlichen Untergrund unter den Rädern. Straßenränder und Wanderwege sind aus den vorhandenen Mittellinien und Breiten abgeleitet (keine pixelgenaue Materialabfrage des GLB-Renderers).
- Texturierte, weich auslaufende Gummi-/Erdspuren mit unterschiedlichen Farben, korrigierter Höhe über der sichtbaren Straßenoberfläche, variabler Deckkraft und zeitlichem Ausblenden. Normales Rollen auf Asphalt erzeugt keine schwarzen Streifen; loser Boden erhält dezente Abdrücke, starker Schlupf erzeugt kräftigere Spuren. Ein stehendes, durchdrehendes Rad erzeugt höchstens einen kurzen Abbrandabdruck pro Kontaktphase. Wasser, abgehobene Räder und Kettenfahrzeuge erzeugen keine Reifenabdrücke.
- Je ein gemeinsamer begrenzter GPU-Decal- und Partikelpool für Reifen: grauer Gummirauch auf Hartboden, erdfarbener Staub auf losem Untergrund; kein Objekt pro Partikel, kein Schatten pro Reifenabdruck. Nur veränderte Decal-Pufferbereiche werden übertragen. Die bereits vorhandene Reifenaufnahme wird auf Hartboden-Schlupf begrenzt; loser Boden erzeugt kein Asphaltquietschen. Keine neuen Modell-/Textur- oder Schattenqualitätsreduktionen.
- Die eigenständige 20-Hz-Simulation, Fahrwerks- und Kollisionsschritte bleiben bestehen. Autonome NPC-Fahrzeuge folgen weiterhin ihrer bisherigen Routenlogik, mit Untergrunderkennung für Rollspuren; keine künstlich erzeugten Driftzustände. Das Handling lehnt sich an öffentlich beschriebene Parameter aus GTA III an, nicht an übernommene Engine-Implementierungen oder Original-Assets: https://www.grandtheftwiki.com/Handling.cfg und zeitgenössischer Erfahrungsbericht https://www.gamesfirst.com/articles/2001/grand-theft-auto-3-ps2/. Neue Regressionen für geteilte Bodenhaftung, Startschlupf, Handbremsblockade, Spurenhöhe und Partikelgrenzen sowie einen echten WebGL-Pixeltest für sichtbare und ausgeblendete Bremsspuren. Die endgültige Abstimmung und tatsächliche Darstellung müssen im Spiel geprüft werden.

## Neu in 0.15.77

- Standardmäßig maximal 60 FPS, wahlweise 120 FPS oder Display-Takt ohne zusätzliches Limit. Der neue Regler im Grafikmenü wirkt sofort und wird lokal gespeichert. Die Renderplanung nutzt monotone Frame-Deadlines und verwirft verpasste Frames statt sie nachzuholen; VR behält den nativen Display-/XR-Takt.
- Sichtbare Menüs und inaktive Fenster rendern mit maximal 20 FPS, der sichtbare Charaktereditor mit maximal 60 FPS. Verdeckte Tabs pausieren die 3D-Darstellung, ohne einen großen Simulationsschritt beim Zurückkehren. Free-World- und Flur-Snapshots werden im Leerlauf seltener angefordert; die bestehende Steuersequenz, Bremsung, Leases und der autoritative Server-Spieltakt bleiben unverändert. Unveränderte Brems-/Leerlaufeingaben werden alle 500 statt 150 ms wiederholt; neue Eingaben werden weiterhin sofort auf dem Steuerkanal eingeplant. Browser können Hintergrund-Timer weiterhin drosseln.
- Kontaktschatten verwenden exakt dieselbe Projektion bei unveränderter Fahrzeugpose und unverändertem Gelände; selbst auf bewegten Fahrzeugen werden identische Höhenwerte nicht erneut zur GPU übertragen. Geländebearbeitung invalidiert die Projektion und markiert die Sonnen-Schattenkarte als zu aktualisieren. Beleuchtungsdetails und bestehende Qualitätsprofile bleiben unverändert.
- Importierte Modelle vermeiden redundante explizite rekursive Matrixaktualisierungen bei unveränderten Körpertransformationen. Vektoren, Rad-Quaternionen und Fahrzeug-Ranglisten werden wiederverwendet; Distanzsortierung berechnet jede Distanz nur einmal. NPC-Dialogsuche verwendet einen exakten linearen Minimumscan.
- Die serverseitige Fußgänger-Überlappungskorrektur nutzt für unveränderte Fahrzeugpositionen einen räumlichen Broad-Phase-Index mit exakten Fahrzeug-AABBs. Jede relevante Kollision wird weiterhin mit der vollständigen bisherigen SAT-Geometrie entschieden. Regressionen vergleichen die Ergebnisse mit dem ungefilterten Pfad und zählen die vermiedenen Kollisionsaufrufe.
- F3 zeigt das gewählte Bildlimit sowie gerenderte und übersprungene Display-Takte. Die tatsächliche Temperatur, Leistungsaufnahme und dauerhafte Bildrate müssen auf dem Zielgerät gemessen werden. Das Update reduziert unnötige Arbeit, verspricht aber keine bestimmte Temperatur oder FPS-Steigerung.

## Neu in 0.15.76

- Die laufende Free World hat einen eigenen monotonen 20-Hz-Server-Spieltakt statt einer an HTTP-Abfragen gekoppelten Simulation. Physikschritte und autoritative Kollisionen bleiben unverändert genau; der Scheduler meldet Verspätungen und Überläufe. Bei Leerlauf bleibt die Hotel-Fenstervorschau wie bisher bedarfsgesteuert.
- Ein kleiner, sequenzierter Steuerkanal überträgt neue Lenk-/Gas-/Bremseingaben unabhängig vom laufenden Welt-Snapshot. Die Serverprüfung verwirft veraltete Befehle und fremde Fahrzeug-IDs. Reguläre Fahr-Snapshots werden alle 50 ms angefordert. Keine zusätzlichen Detail-, Schatten- oder Auflösungsreduktionen.
- Bei stabiler Verbindung beginnt der adaptive eigene Fahrzeugpuffer bei 90 statt 145 ms; bei Jitter bleibt der größere Sicherheitspuffer möglich. Während der Fahrt teilen Fahrzeugdarstellung und NPC-Positionsinterpolation denselben bestätigten Serverzeitpunkt, ohne durch Hindernisse zu extrapolieren. Die Minimap verwendet die sichtbaren Fahrzeugpositionen und einen gecachten statischen Kartenhintergrund bei Renderfrequenz.
- Exakte Kollisionsachsen und Kanten werden serverseitig wiederverwendet. Der Browser verwendet für geneigte Karosserien die vollständige dreidimensionale SAT-Hülle, statt nur den flachen Grundriss zu prüfen. Texturlisten werden zwischen Änderungen nicht erneut aus SQLite gelesen. F3 zeigt getrennt Spieltakt, Steuer-Roundtrip, Sequenzbestätigung, Snapshot- und Kartenzeiten.
- Keine garantierte FPS-Zahl: reale Engpässe müssen mit F3 auf dem Zielrechner gemessen werden. Kollisions-/Schadensereignisse, die noch unmittelbar beim Snapshot-Empfang verarbeitet werden, können weiterhin einen zeitlichen Versatz aufweisen.

## Neu in 0.15.75

- Docker hat standardmäßig keine Ein-Kern-Begrenzung. Die autoritative Welt bleibt bewusst geordnet auf einem Spielserver; die unabhängige CPU-intensive NPC-A*-Wegsuche (einschließlich Reparaturpersonal) und native Markt-Wegplanung laufen jetzt in separaten, per Spawn gestarteten Python-Prozessen. Nur kopierte Geometrie und Geländedaten werden übertragen; Live-Kollisions- und Zustandsprüfungen bleiben beim Spielserver. Überlast oder Fehler der Wegsuche haben einen begrenzten lokalen Fallback.
- `SECOND_LIVE_NAV_WORKERS=auto` (Standard) berücksichtigt CPU-Affinität und cgroup-Quota, reserviert mindestens einen logischen CPU-Kern und nutzt bis zu vier Navigationsprozesse. Mit `0` abschaltbar, explizite Werte bis acht werden auf verfügbare CPUs begrenzt. Die Prozesse starten bei Bedarf. Der Hauptsimulationsschritt und Three.js/WebGL-Renderaufrufe selbst bleiben seriell.
- Ein dedizierter Browser-Web-Worker übernimmt Free-World-HTTP-POSTs und JSON-Dekodierung abseits des Renderthreads. Authentifizierung, Reihenfolge und Keepalive beim Verlassen bleiben erhalten. Nicht unterstützte Worker fallen vor dem Senden auf den bisherigen Request-Pfad zurück; bereits abgeschickte Aktionen werden bei einem Worker-Fehler niemals automatisch doppelt gesendet.
- F3 zeigt CPU-Verfügbarkeit im Browser, Netzwerkpfad, JSON-Dekodierzeit und die tatsächlich verwendeten Navigationsprozesse, Warteschlange und abgeschlossene Aufgaben. Neue echte Prozess- und Chromium-Worker-Tests; die konkrete FPS-Verbesserung auf dem Zielrechner muss gemessen werden.

## Neu in 0.15.74

- Importierte Modelle behalten direkt die vom GLTFLoader erzeugten Originalmaterialien mit allen Materialfaktoren, Texturen, Vertexfarben, Transparenzen und PBR-Eigenschaften. Keine künstliche Hautfarbkorrektur, keine Materialersetzung und kein globaler Schadensfarbfaktor. Die bisherigen Farbmodi und ihre Bedienoption entfallen. Unlit-Materialien bleiben unbeleuchtet und umgehen die filmische Tonkurve; PBR-Materialien reagieren weiterhin auf die tatsächliche Weltbeleuchtung.
- Die gespeicherten GLB-Dateien bleiben bytegenau erhalten; kein erneuter Upload nötig. Modelltreffer und Zerstörung bleiben erhalten, ohne Materialtönung.
- Fahrzeugaufprall am Hang: keine Rücksetzung der physischen Nick-/Rollwinkel auf die flache Straßenlage. Der Kollisionsimpuls wirkt auf Winkelgeschwindigkeiten, und der Rückstoß nutzt die Federung mit dem tatsächlichen Gelände. Die projizierten Radaufstandspunkte und der Neigungsbereich berücksichtigen jetzt die zugelassenen steilen Steigungen. Ergänzter Hang-/Baum-Regressionsfall mit SUV, Sportwagen und Krankenwagen; der praktische Test der konkreten Weltposition bleibt erforderlich.
- Ergänzt einen verpflichtenden, kleinen Chromium-WebGL-Farbtest mit echten eingebetteten PNG-Texturen, Materialfaktoren, linearen Vertexfarben und native-PBR-Referenzvergleich. Kein vollständiger Welt- oder Asset-Download erforderlich. Die konkrete betroffene GLB-Datei ist noch nicht verfügbar; ihre Originalfarben und die tatsächliche Darstellung im Spiel müssen separat verglichen werden.

## Neu in 0.15.73

- Importierte GLBs verwenden standardmäßig die Texturfarben ohne zusätzliche Material- und Vertex-RGB-Tönung, sofern eine Farbtextur vorhanden ist. Vertex-Alpha und Transparenz bleiben erhalten. Untexturierte Modelle behalten ihre Vertex- oder Materialfarbe. Im Handy unter Einstellungen → Grafik stehen außerdem neutraler Materialfaktor, unveränderte GLB-Farbkombination und PBR zur Wahl. Die neue lokale Einstellung ersetzt die alte Standardansicht; die gespeicherten GLBs werden nicht geändert. Die konkrete rötliche Problemdatei muss noch visuell geprüft werden.
- Fahrer passen unter die lokal gemessene Kabinendachhöhe statt der globalen Fahrzeughöhe. Die Sitzpose einschließlich sichtbarer Kopf-/Haargeometrie wird bei Modellwechsel bzw. Avatar-Laden eingepasst und zwischengespeichert; Lenkrad-IK und Karosseriebewegung bleiben erhalten. Modelle ohne messbare Kabine nutzen weiter eine gekennzeichnete Näherung.
- GTA-III-inspirierte, eigenständige Reifenberechnung: achsweise Haftungsgrenze für kombinierte Längs-/Querkräfte, fahrzeugspezifische Lenkanschläge, Bremsbalance und Haftungsverlust. Normale Kurvenfahrt und Bremslicht allein erzeugen keine schwarzen Spuren mehr. Spuren benötigen gemeldeten Schlupf am jeweiligen Bodenkontakt, Asphalt und Bewegung; Stärke variiert. Handbremse wirkt primär hinten. Der vorhandene 3D-Federungs- und Kollisionssolver bleibt erhalten. Konzeptreferenz: GTA III handling.cfg (https://www.grandtheftwiki.com/Handling.cfg), keine Übernahme fremden Quellcodes.
- Neue Offline-Regressionen für doppelte Farbtönung, Vertex-Alpha, Materialwiederherstellung, niedrige Fahrerkabine, geneigtes Fahrzeug, kombinierte Reifenhaftung und radbezogene Spuren. Die vollständige Python-Suite enthält jetzt 99 Tests.

## Neu in 0.15.72

- Der Überholmanöver-Regressionstest stellt jetzt wie der Spielserver eine Gelände-Höhenfunktion bereit. Er prüft die tatsächliche 3D-Federung, die Wiederherstellung der Karosserie bei blockiertem Weg und das erfolgreiche Zurücksetzen.
- GitHub prüft bei jedem Pull Request und main-Push die vollständige Python-Spielregressionssuite statt einer ausgewählten Teilmenge. Modell-/Audio-Tests mit heruntergeladenen Assets werden weiterhin im vollständigen Docker-Build ausgeführt; der lokale Build und Rollback bleiben unverändert.
- Keine Änderung am eigentlichen Fahrzeug-Solver, der GLB-Farbkorrektur oder an bestehenden Spielständen.

## Neu in 0.15.71

- Serverbasierte räumliche Fahrzeugbewegung mit vier Radaufstandspunkten, Feder-/Dämpferkräften, vertikalem Impuls, Schwerkraft, Luftphase und Landung. Sieben abstimmbare fiktive Handling-Profile in `vehicle-handling.json`; Radpositionen werden wenn möglich aus den Originalmodellen vermessen. Sechsrad-LKW verwenden vier zusammengefasste Stützgruppen.
- Reifenkräfte hängen vom Bodenkontakt und der Antriebsart ab. Nick-/Rollbewegung, Federweg, Fahrzeughöhe und Innenkamera werden aus bestätigten Serverzuständen dargestellt. Geneigte Karosserien nutzen dreidimensionale konvexe Kollisionskörper. Der bestehende horizontale Kontakt-/Impulslöser bleibt erhalten.
- Fahrersitz und Lenkrad werden aus den Originalmodellen abgeleitet; bei fehlenden Innenraumknoten verbleibt eine gekennzeichnete Kabinennäherung. Realistische Fahrer erhalten eine begrenzte Arm-IK zum Lenkrad.
- Eigene GLB-Dateien verwenden standardmäßig die Ansicht **Originalfarben** (Original-BaseColor, sRGB-Farbtextur und lineare Vertexfarben ohne ACES oder Szenenlicht). Im Handy unter Einstellungen → Grafik kann jederzeit auf **Realistische Szenenbeleuchtung (PBR)** gewechselt werden. Beide Ansichten erhalten Originalmaterialien und neutralen Schadensfaktor. Die Platzierungsvorschau hat bei GLBs nur noch einen Umriss.
- Neue kurze numerische Federungs-, Luftphasen-, Kollisions- und GLB-Materialtests. Das ist ein schlanker Chassis-Solver, kein vollständiger Sechs-Freiheitsgrad-Rigid-Body-Simulator: keine freie Überschlagphysik, keine einzelnen Rad-Rigid-Bodies. Die Fahrabstimmung und individuelle Problem-GLBs müssen im Spiel geprüft werden.

## Neu in 0.15.70

- Serverseitiger räumlicher Kollisionsindex mit sofortiger Aktualisierung bei Geometrie- und Türänderungen; weniger redundante Kollisionstests pro Fahrschritt. Die vermessenen Fahrzeugkonturen bleiben unverändert.
- Adaptiver kontinuierlicher Fahrpuffer, der unregelmäßige Serverpakete und kurze Paketpausen glättet. Keine Vorhersage durch unbestätigte Hindernisse; bei echter Verbindungsunterbrechung bleibt das Auto auf der letzten bestätigten Position.
- Stabiles Darstellungsbudget beim Fahren: weniger entfernte Geländeabfragen, reduzierte Schattenaktualisierung und HUD-Arbeit; Originalmodelle bleiben erhalten.
- NPCs nehmen Fahrzeuge nur bei passender Blickrichtung bzw. nahem Motorgeräusch und freier Sicht wahr. Individuelle Reaktionszeiten und Ablenkung statt sofortigem garantiertem Ausweichen. Die bestehende Kollisions- und Sturzlogik bleibt erhalten.
- F3 zeigt Server-Simulationszeiten, NPC-/Verkehrszeiten sowie Fahrpuffer und Leerläufe zusätzlich an. Gezielt erweiterte schnelle Offline-Regressionen.

## Neu in 0.15.69

- NPCs erkennen herannahende Fahrzeuge anhand der aktuellen Bewegung und suchen einen freien seitlichen Ausweichweg. Kurzer Sprint und sichtbarer Ausweichsprung; keine Bewegung durch Wände oder andere Fahrzeuge.
- Menschen sind keine starren Fahrzeughindernisse mehr. Wenn kein Ausweichweg vorhanden ist, greift beim tatsächlichen Kontakt die vorhandene nichtgrafische Sturz-/Schadenslogik. Langsame Berührungen verschieben den Fußgänger, sofern Platz vorhanden ist. Autos verlieren nur einen kleinen Teil der Geschwindigkeit.
- Normale KI-Fahrzeuge werden vorsichtiger, bleiben aber nicht dauerhaft an Fußgängern hängen. Abschleppwagen, Krankenwagen, Schiebe- und Unfallbewegungen nutzen dieselbe Regel. Park-, Verlade-, Wand- und Fahrzeugkollisionen bleiben aktiv.
- Echte Mitspieler werden bei sicherer Ausweichposition verschoben, ohne neue PvP-Schadensregel. Serverkorrektur verhindert Rücksprünge in den Fahrzeugkörper.
- Neue gezielte Offline-Regressionen in den schnellen GitHub-Pflichtprüfungen.

## GitHub-Prüfungen und automatische Updates

Die Workflows im Repository sind deaktiviert. Der Host-Agent 0.8.1 prüft bei aktivierter Automatik alle fünf Minuten den Stand von `main` und benötigt keine GitHub-Testfreigabe. Ein Merge kann daher einen automatischen Build und bei Erfolg einen kurzen Neustart auslösen. Der Agent prüft die Revision vor dem Build erneut und behält seine lokalen Start- und Rollback-Prüfungen. Ältere Abschnitte beschreiben das damalige Verhalten früherer Agenten.

## Neu in 0.15.68

- Die Original-Innenwände, offenen Türdurchgänge und festen Kühlraum-/Trennwandgeometrien erhalten server- und clientseitig übereinstimmende Kollisionsprofile.
- NPC-Besuchswege verwenden gemessene Hauseingänge und erreichbare Erdgeschossziele. Die lokale Wegsuche berücksichtigt begehbare Höhenwechsel und tatsächliche Türen.
- Feststeckende NPCs aller Rollen werden regelmäßig auf reale Kollisionen geprüft und nur auf einen nahen validierten Standort korrigiert. Unbrauchbare Routen werden neu geplant.
- Individuelle, aus den sieben Original-GLBs vermessene Fahrzeug-Kollisionskonturen (fünf PKW, Krankenwagen und Abschleppwagen). Kein Schieben oder Kollisionsschaden aus dem alten pauschalen 4,80-m-Kasten. Auch freie Einsatzfahrzeuge lassen sich bei echtem Kontakt verschieben; aktive Einsätze bleiben unter der jeweiligen Steuerung.
- Zusätzliche Regressionstests für Originalgebäude, sichere Rückkehr, Stockwerkhöhen und alle 49 Fahrzeugmodell-Paarungen.

## Neu in 0.15.67

- Die separat modellierten Glasscheiben der beiden Wohnhaus-Kits haben eigene dauerhafte Schadens-IDs und Trefferbereiche. Ein Treffer zerbricht die betroffene Scheibe, mit begrenzten Glassplittern; R repariert genau dieses Teil. Rahmen und benachbarte Scheiben bleiben erhalten.
- Aus den Original-Grundrissen abgeleitete Raumleuchten und Wandschalter auf beiden Geschossen. E bzw. Touch-Aktion schaltet den jeweiligen Raum ein/aus. Der Server speichert die Schalterzustände im bestehenden Datenvolume. Anfangs ausgeschaltet; die nahe Raumbeleuchtung nutzt ein festes Lichtbudget ohne aufwendige Echtzeit-Schatten.
- Fahrzeuge lassen sich auch bei langsamer Fahrt mit einem anderen Fahrzeug wegschieben, einschließlich fahruntüchtiger Wracks. Gewicht, freie Bewegungsfläche und Hindernisse werden serverseitig berücksichtigt; harte Unfälle behalten die bisherige Schadensphysik.
- V bzw. Ansicht-Button wechselt zwischen Cockpit und GTA-artiger Außenkamera. Maus/Touch erlaubt freien Rundumblick, C zentriert die Fahrzeugkamera. Die Blickrichtung beeinflusst die Lenkung nicht.

## Neu in 0.15.66

- Feinere, aus dem Original-Rohbau gemessene Treppen- und Geschosskollisionen.
- Bagger: R/F Ausleger, T/G Stiel, Y/H Schaufel; im Stand J Erde aufnehmen, K abladen, L Bauzaun/Baucontainer bearbeiten. Änderungen am lokalen 2-m-Höhenraster bleiben gespeichert; tragende Bauteile werden nicht zerstört. Tastatursteuerung; vereinfachte Gelenkgrenzen, kein Bodensimulationsmodell.
- Bremsspuren aus einem begrenzten Ringpuffer, stärkere lokale Verformung der Originalkarosserien, gerichtete Aufprallimpulse, Tacho links unten.
- NPCs erhalten kurze Textgespräche mit Gesten und Einkaufsrouten mit Regal- und Kassenstopps.
- Freie Einsatzfahrzeuge mit E übernehmen. Laufende automatische Einsätze bleiben reserviert; nach Ausstieg kann der Dienst weiterarbeiten. Keine manuelle Patientenverladung oder Abschleppbedienung.

## Neu in 0.15.65

- Baustelle: Die echten Öffnungen des Rohbaus sind begehbar. Kollisionsdaten stammen aus dem installierten Original-GLB; zwei freie Zufahrten führen auf das Grundstück.
- Bagger: E ein-/aussteigen, W/S vorwärts/rückwärts, A/D Kettenfahrwerk drehen (auch im Stand), Leertaste bremsen, V Kamera wechseln. Das vorhandene Originalmodell ist das einzige Fahrzeugmodell. Langsames Fahrprofil, eigene Kollisionsmaße und Netzwerk-Synchronisierung. Der Ausleger bleibt in seiner Originalpose.

## Neu in 0.15.64 – Zuverlässige Live-Fenster, Fahrzeuge und echter Browser-Test

- Fahrzeugton: Der bisher fehlende HTTP-Pfad für lokale WAV-Dateien und Manifest wird über eine enge Asset-Allowlist ausgeliefert. Der reale HTTP-Test prüft MIME und Hash jeder Datei; Chromium decodiert die Aufnahmen und misst das gerenderte Audiosignal. Aktivierung erfolgt direkt bei einem Benutzerklick. Eine fehlende Reifenspur darf nicht mehr alle Motorspuren stummschalten.
- Bewegte Autos und Servicefahrzeuge werfen keine verzögerten Schatten mehr in die bewusst mit 5–15 Hz aktualisierte statische Sonnen-Shadowmap. Weiche, bodenprojizierte Fahrzeugschatten folgen stattdessen der interpolierten Karosserie in jedem Bild. Gebäude- und Landschaftsschatten bleiben erhalten. Dies ist ein günstiger Kontaktschatten, keine vollständige dynamische Silhouette bei tief stehender Sonne.
- Spielerautos dürfen echte Wasserflächen befahren. Nach Wassereintritt geht der Motor aus; das Fahrzeug driftet innerhalb des Teichs und sinkt bis zum tatsächlichen Boden. Der Fahrer kann aussteigen oder wird automatisch an einem sicheren Punkt abgesetzt. Versunkene Wagen brennen nicht, sind nicht reparierbar/einsteigbar und werden nicht vom gewöhnlichen Abschleppdienst angefahren. Nach mindestens 60 Sekunden außerhalb der Sichtweite kann der Verkehrsslot wiederbesetzt werden.
- Die beiden bestehenden Teiche erhalten einmalig tiefere innere Becken; Ufer und übrige Höhen bleiben erhalten. Bei früheren Bauobjekten am Teich bleibt dessen Gelände unangetastet, dann kann ein Wagen auch teilweise untergetaucht liegen bleiben. Die vorhandene Spielerbewegung hält den Spieler in tiefem Wasser nahe der Oberfläche; keine eigenständige Schwimmanimation.

- Weltzeit und Schlafkonsens werden separat von der umfangreichen Fenstervorschau abgefragt. Der neue authentifizierte, lesende Endpunkt /api/hotel/preview benötigt eine aktive Hotelzimmersitzung und ändert keinen Schlafstatus. Alte kombinierte Abfragen bleiben kompatibel.
- Beide Ansichten verwenden denselben Server-Zeitanker. Veraltete Anfragen beim Raumwechsel werden abgebrochen; Netzwerk- und Renderfehler werden getrennt angezeigt. Die bisherige fest verankerte Fensterfläche und Bewegungsprojektion bleiben bestehen. Kein Foto-Fallback.
- Die Hotelanzeige nennt Weltzeit und Fensterstatus. Lokale Canvas-Diagnostik enthält nur Renderzustand, Anzahl gerenderter Frames, Blickposition, Modellanzahl und einen einmaligen kleinen WebGL-Renderziel-Readback.
- CI startet eine echte isolierte Spielinstanz und Chromium mit WebGL2. Registrierung und Charakterstart laufen über die normale UI. Der Test hält die Fenstervorschau gezielt zurück, prüft weiterlaufende Serverzeit, Live-Geometrie, Bildinhalt, Kamerabewegung, lokale Asset-Anfragen und CSP-/WebGL-Fehler. Diagnose und Screenshot werden als CI-Artefakt gespeichert. Der bestehende Updater verlangt weiterhin erfolgreiche Main-Checks für automatische Freigabe.
- Dieser Stand übernimmt die noch fehlenden Fensteranforderungen aus dem älteren PR #4, nicht dessen veraltete, konfliktbehaftete Renderer- oder Innenraumänderungen.

## Neu in 0.15.63 – Echte Fahrzeugaufnahmen und korrigierte Vegetation

- Die elf bisherigen fehlerhaften Vinish-Pflanzenpfade werden durch feste Tevy-v1-GLBs (LOD1, CC0) ersetzt: Wildgras, Rotes Hafergras, Wiesengras, Schilf, Rohrkolben, Heidelbeerbusch, Wacholder, Hecke, Wildblumen mit Margeriten, Lupinen als Alternative zum bisherigen Mohn-Slot und Seerosen. Quellen und tatsächliche Dateihashes stehen im Vegetationsmanifest. Die kompakte Originalgeometrie wird mit der bestehenden Meshopt-/PNG-Pipeline geladen und an die bisherige Platzierungsgröße angepasst. Alle elf Quellen sind für den Release verpflichtend, einschließlich tatsächlicher Geometrie- und HTTP-Auslieferungstests. Poly-Haven-Ferntexturen bleiben optional; Terrain und Platzierungs-Seed unverändert.
- Der synthetische Oszillatormotor wird nicht mehr abgespielt. Zwei verbindliche CC0-Aufnahmen (Fahrgeräusch und Reifenquietschen) werden aus einem fest gepinnten, dokumentierten Archiv bezogen und vor der Auslieferung decodiert, normalisiert und als mono WAV gespeichert.
- Optional vollständige Innen-/Außen-Drehzahlbänke (vier unabhängige BMW-120d-Aufnahmen je Perspektive, GiocoSound) sowie Muscle-Car- und LKW-Leerlauf (FreeCarSoundsGaming). Nur öffentliche CC0-Vorschauen, keine Logins; unvollständige Bänke werden verworfen. Falls sie nicht erhältlich sind, bleibt die echte Fahr-Aufnahme statt des früheren Synthesizers verfügbar. Die Aufnahmen sind generische Klangvorbilder, keine garantierten Originalmotoren jedes 3D-Fahrzeugs.
- Benachbarte Fahrzeuge einschließlich Servicefahrzeuge erhalten räumlichen Motor-Klang, auf Desktop höchstens vier zusätzliche Motoren und auf Mobilgeräten zwei. Gegenseitige Überblendung der Drehzahlstufen und Last-/Schaltreaktion; aufgenommener Reifenklang bei Schlupf. Gemeinsame decodierte Puffer und vollständiger Abbau bei Weltwechsel, Menü und deaktiviertem Ton.
- F3 zeigt die tatsächlich geladenen Aufnahmen und Bänke. Alle Herkunfts- und Lizenzangaben stehen in /assets/vehicle-audio/manifest.json. Hörprüfung im echten Browser erforderlich.

Quellen: [modman34 – car engine](https://freesound.org/people/modman34/sounds/512558/), [audible-edge – tire squeal](https://freesound.org/people/audible-edge/sounds/71737/), [GiocoSound – Car Sound BMW 120d](https://freesound.org/people/GiocoSound/packs/22622/), [FreeCarSoundsGaming](https://freesound.org/people/FreeCarSoundsGaming/packs/30160/) (CC0 1.0). Das gepinnte GitHub-Archiv ist ein Spiegel der beiden Pflichtaufnahmen. Die Bearbeitung ist im Manifest dokumentiert.

## Neu in 0.15.62 – Begehbare Obergeschosse

- Die beiden modernen Wohnhäuser erhalten aus den Original-GLBs gemessene Treppenstufen und die tatsächliche, triangulierte Zwischendecke mit offenem Treppenloch.
- Spieler steigen automatisch auf die nächste erreichbare Stufe; Server und Browser verwenden dieselben Kollisionsdaten. NPCs berücksichtigen ihre aktuelle Höhenlage und erreichbare Stufen statt immer den Erdgeschossboden zu wählen.
- Die Treppengeometrie selbst bleibt unverändert. Die Tests prüfen Auf- und Abstieg und beide Straßenausrichtungen. Eine vollständige Innenraum-Navigations-KI ist damit noch nicht eingeführt.

## Neu in 0.15.61 – Stabile Fensterperspektive

- Fest montierte Darstellungsfläche hinter dem Fenster und feste, metrische Transformation zwischen Zimmer und Free World. Beim Gehen, Ducken oder Springen wird der Ausblick mit der aktuellen Augenposition im selben Renderframe neu projiziert; kein altes Außenbild wandert über das Fenster.
- Beim reinen Drehen aus derselben Position bleibt das mathematisch passende Bild gültig. Wetter, NPC- und Fahrzeugvorschau behalten die bisherige 5/8-Hz-Aktualisierung, die Bildauflösung bleibt begrenzt. Tag/Nacht und Vorhänge sind unverändert.
- Regressionstests prüfen feste 3D-Landmarken aus mehreren Blickwinkeln und die tatsächliche Render-Aktualisierung bei Bewegung.

## Moderne Dorfgebäude – Build-Kandidaten

- Zwei zeitgemäße Wohnhaustypen mit Außen- und Innenschalen und ein moderner Laden mit automatischer Tür aus Free Game 3D Assets (CC0).
- Download und Hash-Prüfung im Docker-Build; eingebettete Texturen optimieren, Originalgeometrie beibehalten, Tür- und Kollisionstests unverändert. Kein ungeprüfter Rückfall auf alte Gebäude. Café zunächst unverändert.

## Neu in 0.15.60 – Village Encounters & Window Coverage

- Seltener servergesteuerter Sonder-NPC am Dorf: zunächst ein vorhandenes männliches Charaktermodell, Begegnung mit regulären Dorf-NPCs, Fahrzeugübernahme mit sicherem Ausstieg des ursprünglichen Fahrers, Flucht über die bestehende Verkehrs-KI. Ein Ereignis gleichzeitig, erstes Auftreten nach 3–6 Minuten, weitere nach 5–10 Minuten und nur bei Spielern in Dorfnähe. Kein unangekündigter Angriff auf menschliche Spieler.
- Vollständig deckender Live-Ausblick auch schräg am Hotelzimmerfenster. Der alte fotografische Hintergrund wird nicht mehr angezeigt; neutraler Himmel während des Ladens.
- Serverseitige Korrektur von NPC-Fahrzeugüberlappungen und Zurücksetzen veralteter Bewegungsdaten. Fahrer bleiben im Fahrzeug.
- Die vom Betreiber ausgewählten Sketchfab-Modelle sind als Quellen dokumentiert. Originaldateien und Nutzungsrechte sind noch nicht verifiziert; keine unbestätigten Modelle werden ausgeliefert.

## Neu in 0.15.59 – Shared Night & Hotel Window

- Live-Fensterblick auf die öffentliche Free World aus dem Hotel Hafenblick im Hafenviertel. Die vorhandene Szene mit Gelände, Gebäuden, Fahrzeugen und NPCs wird durch das Fenster perspektivisch gerendert, ohne weiteren WebGL-Kontext oder Spieler-Login in der Free World. Begrenzte Auflösung und Aktualisierung (5/8 FPS). VR behält vorläufig den bisherigen Hintergrund.
- Gemeinsame, im Welt-Datenspeicher persistierte Tageszeit. Zimmerbeleuchtung folgt der Free World; Vorhänge und Lampenschalter bleiben wirksam.
- Nachts beginnt beim Hinlegen ins eigene Bett die Schlafabstimmung. Nur wenn alle aktiven Konten (Hotelzimmer, Flur und Free World) schlafen, endet nach kurzer Bestätigung die Nacht um 07:00. Spieler im Flur/Free World gelten als wach. Aufwachen bricht die Abstimmung ab, inaktive Zimmer-Sitzungen verfallen nach 15 Sekunden. Wetterzeit bleibt unverändert.
- Schlafanzeige mit Anzahl schlafender und aktiver Spieler. Der Server prüft das Bett und entscheidet allein über den gemeinsamen Zeitsprung.

## Neu in 0.15.58 – Service Lights & Automatic Updates

- Die alten Ersatz-Blaulichter werden bei geladenen Originalfahrzeugen ausgeblendet. Originale Signalleuchten werden anhand der Mesh-/Materialdaten animiert; nur wenn keine erkennbar sind, wird ein kleiner Lichtbalken auf einer per Raycast vermessenen Fahrerhaus-Dachfläche montiert.
- Der Host-Agent 0.8.0 prüft alle fünf Minuten GitHub main. Automatisch installiert werden ausschließlich exakte main-Push-Revisionen mit erfolgreichem vollständigem Game-integration-Workflow. PR-Tests allein genügen nicht. Netzwerk-/CI-Fehler verhindern die Installation. Fehlgeschlagene Revisionen werden nicht automatisch erneut gebaut.
- Der bisherige isolierte Starttest, die Operationssperre, das Rollback und die lokalen Spieler-Volumes bleiben unverändert. Der Host-Agent bleibt außerhalb des Containers; keine Docker-Socket-Freigabe an das Spiel.
- Smartphone > System: Admin-Schalter für Auto-Updates, Status und dauerhaftes Protokoll der letzten 24 Ereignisse einschließlich Fehler und Rollbacks. Nur fest definierte Diagnosehinweise, keine rohen Docker-/Container-Logs im Browser.

### Einmalige Aktivierung bei bestehenden Installationen

Ein normales Handy-Update ersetzt nur das Spielimage, nicht den laufenden Host-Agenten. Zuerst 0.15.58 regulär über das Handy installieren. Danach im **bisherigen Installationsordner** (nicht im Release-Unterordner) den neuen Host-Agenten aus dem gerade aktivierten, bereits geprüften lokalen Release übernehmen:

```sh
python3 - <<'PY'
import json, pathlib, shutil
root = pathlib.Path.cwd().resolve()
active = json.loads((root / '.sl-update/active.compose.json').read_text())
build = active['services']['second-live']['build']
source = pathlib.Path(build['context']).resolve()
assert source.parent == root / '.sl-update/releases'
assert source.name == build['args']['SECOND_LIVE_REVISION']
agent = source / 'scripts/host_updater.py'
assert "AGENT_VERSION = '0.8.0'" in agent.read_text()
shutil.copy2(agent, root / 'scripts/host_updater.py')
PY
python3 scripts/restart_updater.py
```

Der Neustart betrifft nur den Host-Agenten, nicht das Spiel. Auto-Updates sind danach standardmäßig aktiv und können vom lokalen Admin im Systemmenü deaktiviert werden. Der Agent startet wie bisher über start.sh; nach absichtlichem stop.sh wird das Spiel nicht durch Auto-Updates neu gestartet. Künftige Änderungen am Host-Agenten selbst müssen weiterhin bewusst auf dem Host übernommen werden (keine automatische Ausführung beliebigen neuen Host-Codes).

## Historisch: 0.15.57 – Original Doorway Build Fix

- Die Original-GLBs wurden separat diagnostiziert: Im Fachwerkhaus blockiert das feste Mesh body_dark den Durchgang hinter dem beweglichen Türblatt; im Imbiss ragt die integrierte Front in Kopfhöhe in den Eingang.
- Nur die aus dem Original-Türblatt vermessene Öffnung des betroffenen Meshs wird ausgeschnitten. UVs, Materialien, sämtliche übrige Geometrie und die originalen Türflügel bleiben erhalten. Keine neue Fassade und keine Ersatzwände.
- Der Test bleibt verbindlich: geschlossene Originaltür muss blockieren; geöffnete Tür muss in beiden Welt-Ausrichtungen einen realen Spielerdurchgang freigeben. Server prüft auch den zurückgesetzten Eingang und den Kassenplatz.

## Historisch: 0.15.56 – Native Door Access & Cashier

- Originaltüren anhand ihrer dünnen Achse ausrichten, nicht anhand der Verbindung vom Gebäudezentrum zur außermittigen Tür. Originalscharnier verwenden, beide Öffnungsrichtungen am GLB prüfen und die freie Öffnung im Profil speichern.
- Native Fußböden auf 12 cm, Wand-Kollisionsdicke in Metern statt prozentualer Gebäudebreite. Server und Browser verwenden dieselben Kollisionsflächen. Keine zusätzliche Fassade und keine künstliche Tür.
- Kassiererin unmittelbar neben der tatsächlichen Kasse; bei fehlender freier Station wird kein beliebiger Punkt im Markt gewählt.
- Docker-Test muss einen realen offenen Türdurchgang für alle vier nativen Dorfmodelle, einen blockierenden geschlossenen Durchgang und eine kollisionsfreie Kassenstation nachweisen.

## Historisch: 0.15.55 – Native Interiors & Vehicle Motion

- Originalmöbel aus versionierten CC0-GLBs: Warenregale, Kasse, Kühlregal, Werkbank und Rollstuhl. Der Build vermisst Originaldateien und prüft freie, bodengestützte Stellflächen; ungeeignete Positionen werden ausgelassen. Keine nachgebaute Architektur.
- Beide Wohnhaus-Slots verwenden vorläufig dasselbe eingerichtete Fachwerkhaus; das reine Schaufenstermodell wird durch einen eingerichteten Imbiss ersetzt. Der eigentliche Markt behält seine begehbare Hülle und erhält eigene Originalmöbel.
- Werkstatt: proportional größere Halle, Erkennung separater Rolltorflügel auch bei zurückgesetzter Einfahrt. Einfahrt bleibt geometrieabhängig; Reparatur auf dem Vorplatz, wenn kein freier Fahrweg nachweisbar ist.
- Eigene Fahrzeuge: adaptive Interpolation bestätigter Serverpositionen und weichere Kamera. Kollisionen: Kontaktflächennormale, richtungsabhängige Impulse, Masse, begrenztes Abprallen und seitliches Gleiten. Server bleibt autoritativ; keine vollständige Starrkörper- oder Fahrwerksimulation.
- Originalmöbel werden nur nach geprüftem Hashprofil angezeigt. Kollisionen und Schadens-IDs folgen gemessenen Abmessungen.

## Historisch: 0.15.54 – Original Building Models

- Die nativen GLB-Gebäude werden vollständig verwendet: keine nachgebauten Fassaden, Fenster, zusätzlichen Wände, Fundamente, Schilder oder doppelte Einrichtung. Keine permanenten Freischnittmasken mehr. Nur tatsächlich separate Original-Türflügel dürfen animiert werden.
- Beim Docker-Build entstehen aus den echten geladenen GLBs ein hashgebundener Maßplan und Eingangsprofile. Häuser, Läden und Servicegebäude verwenden einen einzigen Skalierungsfaktor pro Modell; Grundstückstiefe und -breite folgen den gemessenen Proportionen statt einer erzwungenen 10-m-Box.
- Ein Modell ohne erkannten begehbaren Eingang erhält keine künstliche Tür. Bei einer Werkstatt ohne nachweisbare freie Einfahrt bleibt die Fahrzeugreparatur auf der bestehenden Außenfläche. Native Innenräume erhalten keine prozeduralen Möbel; dadurch entfallen auch die bisherigen künstlichen Möbel-Kollisionen und zugehörigen Personalstationen.
- Vorhandene Grundstücks- und Schadens-IDs bleiben bestehen. Spielerbauten haben bei einer Grundstückserweiterung Vorrang. Die serverseitige Gebäude-Kollisionshülle bleibt eine vereinfachte Näherung; eine vollständige Dreiecksmesh-Kollision ist noch nicht enthalten.
- Buildtests vergleichen die tatsächliche Mesh-Geometrie der Originaldateien vor/nach Einbau, sichtbare Mesh-Anzahl, einheitliche Skalierung und fehlende permanente Modellmasken.

## Historisch: 0.15.53 – Workshop Shell Repair (durch 0.15.54 ersetzt)

- Ein erfolgreich geladenes Werkstatt-GLB gilt nicht mehr automatisch als vollständige Halle. Die sichtbaren Seiten- und Rückwände werden nach dem Freischnitt an den tatsächlichen Kollisionsflächen vermessen.
- Originalmodell, Dach, Rahmen und vorhandene Details bleiben erhalten. Nur unvollständig abgedeckte Wandabschnitte behalten ihre physische Wand mit metrisch texturierter Metallverkleidung.
- Werkstattschild sitzt auf der tatsächlich vorhandenen Fassade; Deckenbeleuchtung ohne dynamische Schatten, gekoppelt an den Dachzustand.
- Zusätzliche Regression mit dem echten GLB fordert eine geschlossene Seiten-/Rückwand UND die freie Fahrzeugeinfahrt. Reparaturen dürfen nicht das gesamte Modell ersetzen. Grundriss, Objekt-IDs, Fahrzeuge und Spielstand bleiben unverändert.

## Neu in 0.15.52 – Metric Buildings & Entrances

- Gemeinsamer Gebäude-Maßplan: Wohnhäuser 6,60/6,80 m, Markt 4,65 m, Café 4,30 m; Grundrisse und bestehende Grundstücke bleiben gleich. Die Werkstatt hat jetzt eine 3,70 m hohe freie Einfahrt, durchgehenden Boden und einen 4,54 m hohen Dachabschluss.
- Ein zu großes natives Schaufenster wird nicht mehr als unsichtbare Wand oder frei stehende Tür dargestellt: Nur die unpassende untere Front wird durch metrische Wand-/Fenster-/Türbereiche ergänzt. Das importierte GLB mit seinen restlichen Texturen und Dachdetails bleibt erhalten.
- Native Freischnitte gelten nur für das importierte Modell, nicht für neue Fassadenteile, Fundament oder Schadensschnittflächen. Trefferprojektion nutzt dieselben Grenzen.
- 1,80 m breite zweiflügelige Ladentüren und 1,10 m breite Haustüren, mit derselben Öffnung für Browser, NPCs und Host. Bestehende Schadens- und Möbel-IDs bleiben erhalten.
- Modellmessung verwirft Treffer auf der gegenüberliegenden Innenwand; F3 zeigt Zielmaße und Skalierungsfaktoren. Werkstattschild und Freiraum werden aus den tatsächlichen Bauteilen abgeleitet.
- Der Docker-Build prüft zusätzlich die tatsächlich geladenen Gebäude-GLBs mit Three.js (Geometrie ohne Texturdekodierung): Dach-/Bodenanker, Durchgänge, geschlossene Fassadenflügel und freie Werkstatt-Einfahrt. Diese Prüfung ersetzt keinen WebGL-Sichttest.

## Neu in 0.15.51 – Model Source Integrity

- Ohne lokales Premium-ZIP versucht der Build die fünf exakt gepinnten Realistic Cars Originale vom offiziellen Anbieter zu laden. Ein falscher GLB-Hash wird abgelehnt; das Manifest zeigt fehlende Originale. Das lokale ZIP liefert zusätzlich die optimierten LOD1-Modelle.
- Ein bestimmtes Premium-Auto wird nicht mehr durch einen anderen alten Fahrzeugtyp ersetzt. Entfernte Fahrzeuge dürfen einen einfachen Distanzproxy behalten, falls kein eigener LOD1 vorliegt.
- CI überprüft zusätzlich zur Stadt-/Service-Bank die tatsächlich ausgelieferten Premium-Originale und die Herkunft des bevorzugten Recovery Trucks. Fehlende Originale oder ein Ersatz-Abschlepper führen zu einem roten Modelltest.
- F3 zeigt Fahrzeug-Ladefehler, Distanzproxys, Rocketbox versus lizenzierte NPC-Overrides und die Herkunft eines Ersatz-Abschleppers. Falsche explizit konfigurierte lokale Stadtmodelle brechen den Build mit Diagnose ab.
- Die Originaldateien aus GTA/Rockstar sind nicht Bestandteil des Projekts. Für andere freigegebene Modelle bleiben die festen lokalen Modellslots verfügbar.

## Neu in 0.15.50 – Integration Follow-up

- Gebäudevermessung ignoriert auch versteckte Kind-Meshes; die sichtbare Außenhülle bestimmt die Skalierung der Stadtgebäude.
- Host-Updater-Regressionen verwenden jetzt eine aktivierte lokale Admin-Sitzung und prüfen die Ablehnung alter Schlüssel sowie normaler Spielerkonten.
- Der isolierte Server-Starttest enthält alle aktuellen Python-Module und Layouts. Die Runtime-Berechtigungsprüfung deckt auch die neuen Welt- und Service-Module ab.
- Die CI-Instanz startet mit einem zufällig generierten Server-Token; die Authentifizierung bleibt unverändert aktiv.

## Neu in 0.15.49 – Integration Reliability

- Bodenmessung prüft die niedrigste großflächige tragende Fläche, statt bei mehrstöckigen Modellen das zuerst getroffene Obergeschoss zu wählen. Einzelne Möbel und Stufen bestimmen nicht die Gebäudehöhe.
- Rettungswagen und Abschleppwagen frieren bei einem Ausfall ihre laufende Lade-, Entlade- bzw. Behandlungszeit ein. Auch lange Pausen ohne Browser-Poll überspringen diese Abläufe nach einer Reparatur nicht mehr. Fahrzeugkollisionen melden ihren Schadenszustand korrekt zurück.
- Blockierte Überholmanöver können auch direkt an einem Wegpunkt auf den geprüften bisherigen Weg zurücksetzen.
- Verlorener Kollisionsindex kann bei unveränderter Weltrevision gezielt neu angefordert werden. Alte Clients behalten ihr inkrementelles Protokoll.
- Lokale Premium-Fahrzeuge und NPC-GLBs einschließlich Manifest bleiben beim Host-Update erhalten (Host-Agent 0.7.5). Keine beliebigen Dateien oder Symlinks werden übernommen. Ein bereits laufender älterer Host-Agent muss nach Aktualisierung der Host-Dateien neu gestartet werden.
- Wiederholte GLB-Konvertierungen behalten bereits gültige Modellmanifest-Einträge; defekte normalisierte Dateien werden mit Diagnose verworfen.
- Zusätzliche Regressionen für mehrstöckige Böden, Zeitpausen ohne Polls, Servicekollisionen, Wegpunktblockaden, verlorene Kollisionsindizes und lokale Modellpakete.

- GitHub Actions führt Host-Tests, den vollständigen Docker-Build mit den bestehenden JavaScript-/Python-Regressionen und anschließend eine HTTP-Prüfung aller elf Stadt-/Service-GLBs durch. Der Modellcheck ist auch manuell möglich: `python3 scripts/model_delivery_smoke.py`. Er meldet fehlende Modelle, falsche MIME-Typen und SHA-256-Abweichungen; kein Ersatz für einen visuellen WebGL-Test.

## Neu in 0.15.48 – Fitted Buildings & Recovery Models

- Die Dorfmodelle werden anhand der gemessenen Außenwandflächen und der begehbaren Bodenhöhe statt des gesamten Modell-Bounding-Box einschließlich Vordach und Fundament eingepasst. Eingebaute dekorative Möbel und Innenraumflächen werden im spielbaren Erdgeschoss ausgeblendet. Die serverseitige Einrichtung bleibt interaktiv; auch Details müssen innerhalb der jeweiligen Kollisionsmaße liegen. Die Eingangsbereiche erhalten Glas-Schiebetüren in Geschäften und passende Holzflügel in Häusern. Gespeicherte Schadens-IDs, Sitzplätze und NPC-Wege bleiben erhalten.
- Das Krankenhaus ist ein einziges Modell mit eingepasstem Boden und ebenerdigem Eingang (kein Gebäude mehr auf einem zweiten Altbau). Die alte Fassade wird vollständig ausgeblendet; Lobby, Betten, Parkplatz und getrennte Schadensbereiche bleiben erhalten.
- Werkstattboden wird über mehrere Messpunkte an den Parkplatz angepasst. Der Abschleppdienst bevorzugt einen detaillierten [Recovery Truck von Vinish.dev](https://vinish.dev/free-3d-models/trucks) mit separater Ladefläche (CC BY 4.0, Ausrichtung/Skalierung angepasst). Download ausschließlich über veröffentlichte Kataloglinks, mit Lizenz- und Strukturprüfung. Die bisherige CC0-Quelle bleibt als Alternative. Im Browser werden Fahrerhaus, Pritschenrichtung, freie Ladefläche und Ladehöhe geprüft; ungeeignete Modelle werden nicht geladen.
- Lizenzierte GTA-kompatible Stadt- und Service-GLBs können über [optional-city-models](optional-city-models/README.md) beim regulären Update Vorrang erhalten. Kein Smartphone-Paketimport, keine GTA-Originaldateien im öffentlichen Repository und keine Annahme, dass kostenlose GTA-/FiveM-Downloads eine Weiterverbreitung in einem unabhängigen Spiel erlauben. Die ursprüngliche Lizenz/Quelle bleibt im Manifest.
- Regressionen für Boden, Fassaden, Möbelgrenzen, Glasschiebetüren, Ladeflächen und die lokale Modellliste. Die physische Welt behält ihre festen Abmessungen; neue Fremdmodelle müssen weiterhin visuell geprüft werden.

## Neu in 0.15.47 – Realistic Street Furniture

- Automatischer Docker-Download von [Tevy Traffic Light](https://tevy.dev/models/traffic-light) (LOD0) und [Tevy Street Lamp](https://tevy.dev/models/street-lamp) (LOD1), beide CC0 1.0, fest versioniert. Die beiden GLBs werden über dieselbe lokale Stadtmodell-Pipeline ausgeliefert.
- Ampelmast, Gehäuse und Leuchtflächen bleiben Originalgeometrie. Drei optische Gruppen werden beim Import erkannt und unabhängig mit den bestehenden serverseitigen Rot-/Gelb-/Grünphasen geschaltet. Unklare optische Gruppen führen zu einem sicheren visuellen Fallback, nicht zu falschen Phasen.
- Laternen werden am Mastfuß verankert und mit dem Leuchtkopf zur Straße gedreht. Die Lichtquelle folgt der echten Leuchtfläche; Nacht-/Wettersteuerung und der feste Vier-Lichter-Pool bleiben bestehen. Wiederholte GLB-Meshes werden instanziert. Die bisherigen Standorte werden beibehalten.
- F3 zeigt Ampel-/Laternen-Modellstatus und Ladefehler. Fehlgeschlagene Modellimporte werden erneut versucht; die vorhandene Darstellung bleibt bis zum erfolgreichen Import aktiv.

## Neu in 0.15.46 – Unified City Visuals

- Neue vier CC0-Gebäudevarianten aus derselben Tevy-Modellbibliothek wie die Werkstatt: [Wohnhaus](https://tevy.dev/models/village-house), [Landhaus](https://tevy.dev/models/red-cottage), [Markt](https://tevy.dev/models/supermarket-shell) und [Laden/Café](https://tevy.dev/models/village-shop). Automatischer Docker-Download, lokale Texturkonvertierung, separate Modellliste. Die vorhandenen Weltkoordinaten, serverseitigen Kollisionen, Türen und Möbel bleiben unverändert. Fehlt ein neues GLB, bleiben die bisherigen Dorfmodelle verfügbar.
- Schilder an Tankstelle und Werkstatt werden verkleinert und durch eine Oberflächenmessung an der importierten Fassade montiert. Kein freischwebendes altes Banner auf dem Originalmodell; bei fehlender geeigneter Fläche bleibt ein Schild verborgen. Der begehbare Krankenhaus-Eingang behält seine eigene kleinere Beschriftung.
- Servicegebäude bleiben auch im Schadenszustand als Original-GLB geladen. Lokale Schattierung und ausgesparte zerstörte Kollisionssegmente im Shader, bestehende Trümmer und Reparatur am selben Mesh. Keine Umschaltung auf das komplette Ersatzgebäude. Aussparungen folgen der vereinfachten Spielkollision; die exakte Fraktur jedes Fremdmodell-Dreiecks ist nicht Bestandteil dieses Updates.
- Tevy-Fahrzeuge werden unabhängig vom optionalen Premium-Paket mitgeliefert. Für sichtbare entfernte Fahrzeuge werden leichte LOD2-GLBs geladen. Originale Premium-Fahrzeuge bleiben bevorzugt in der Nähe und werden nicht gegen grobe Modelle getauscht. Ein einzelner Fahrzeug-Loader und bestehende Distanzbudgets bleiben aktiv.
- F3 zeigt die vier Stadtmodelle und eventuelle Download-/Ladeprobleme. Neue Tests für lokale Schadensmaske, Modellidentität, Schilderanker, Türorientierung, Konvertierung und HTTP-Routen.

## Neu in 0.15.45 – Simplified Admin Update

- Der komplette Abschnitt „Dorfmodelle“ einschließlich ZIP-Import, Ladeanzeige und zusätzlicher Neustart-Schaltfläche entfällt im Admin-Smartphone. Dorfmodellpakete werden weiterhin über den normalen GitHub-/Docker-Updateprozess eingebunden.
- Bereits gespeicherte Dorfmodellbanken und die vorhandene serverseitige Import-Schnittstelle bleiben aus Kompatibilitätsgründen unverändert. Der individuelle GLB-Import im Hotelzimmer und in der Free World ist weiterhin verfügbar.
- UI-Regression prüft, dass alle entfernten Bedienelemente und JavaScript-Referenzen fehlen und der normale Updateprozess erhalten bleibt.

## Neu in 0.15.44 – Service Model Delivery Fix

- Die neue Service-Modellliste war versehentlich nicht in der HTTP-Dateifreigabe enthalten (404). Das Manifest und alle fünf GLB-Dateien werden nun über die gleiche lokale Asset-Schnittstelle ausgeliefert.
- Downloadversuche werden wiederholt. Manifest und F3-Diagnose unterscheiden fehlgeschlagene Downloads, Konvertierungsfehler, HTTP-Fehler und ungültige GLBs. Fehlgeschlagene Ladevorgänge werden nach 30 Sekunden erneut versucht; die vorhandenen Ersatzmodelle bleiben nutzbar.
- HTTP-Regression prüft die tatsächliche Dateiauslieferung, MIME-Typ, Cache-Header und Schutz vor Pfadtraversierung. Zusätzlicher Konvertierungstest prüft das Service-Manifest.
- Diagnose nach dem Update: `curl -fsS http://127.0.0.1:8765/assets/polyhaven/service-models/manifest.json` (bei HTTPS entsprechend die eigene Basis-URL verwenden). Erwartet: `format: service-models-v1`, `ready: 5`, leere `errors`-Liste.

## Neu in 0.15.43 – Service Models & Destruction

- Automatischer Docker-Download von fünf CC0-GLBs: Tankstellenüberdachung mit Zapfsäulen, Kfz-Werkstatt, Krankenhausfassade, Krankenwagen und Pritschen-Abschleppwagen. Feste Quellversionen, begrenzte Dateigröße/Dreiecke, lokale Meshopt-/Texturkonvertierung, SHA-256-Manifest. Bei einem fehlgeschlagenen Download bleiben die bisherigen Spielmodelle aktiv.
- Krankenhausfassade oberhalb des begehbaren Eingangs; Werkstatttore werden für die Bergung geöffnet. Die serverseitigen Kollisionsmaße und Funktionsbereiche bleiben erhalten. Bei zerstörten Teilen wird die importierte Fassade durch die passenden beschädigten Spielteile und Trümmer ersetzt. Kein Anspruch auf exakte Mesh-Fraktur des gesamten Fremdmodells.
- Persistente Lebenspunkte für Tankstelle, Werkstatt und Krankenhaus; zerstörte Teile verlieren ihre Kollision, Treffer markieren und verdunkeln Bauteile. Einsatzfahrzeuge erhalten eigene HP, Schadenszonen, Rauch und Wrackdarstellung. Bei Ausfall wird der Dienst pausiert, nicht gelöscht. Reparatur mit R (Gebäude zusätzlich Shift+R), automatische Wiederherstellung nach einer Ruhezeit und Kollisionsprüfung beim Wiederaufbau.
- F3 zeigt die geladenen Service-GLBs an. Neue Modellquellen im Smartphone: GTAX, Meshy und Freecreat. Optionale lizenzierte, animierte Menschenmodelle in `optional-npcs/` können beim Docker-Build die Free-World-NPCs ersetzen; Rocketbox bleibt standardmäßig aktiv. Keine ungeprüften GTA-Originalmodelle oder kontogebundenen Downloads.

Modellquellen (alle fünf automatisch eingebundenen Modelle: CC0 1.0):
- [Tevy Tankstelle](https://tevy.dev/models/fuel-station) · [Werkstatt](https://tevy.dev/models/workshop-building) · [Krankenhaus](https://tevy.dev/models/hospital-building) · [Rettungswagen](https://tevy.dev/models/ambulance)
- [3DAssets.dev Pritschen-Abschleppwagen](https://3dassets.dev/assets/long-haul-trucking-and-truck-stop-flatbed-recovery-69db164c)
- [Anleitung für zusätzliche NPC-Modelle](optional-npcs/README.md)

## Neu in 0.15.42 – Hospital & NPC Recovery

- Das M16 erhält eine größere, rein spielinterne Reichweite in der Free World. Bewegung und Spielschuss verwenden einen gemeinsamen Serverrequest; die Wartezeit läuft bereits während der Anfrage. Der Host prüft weiterhin Treffer, Blickrichtung und Abstände zwischen Aktionen.
- Ein prozedurales Krankenhaus mit begehbarem Eingangsbereich, Betten und Rettungswagen wird auf einem freien Grundstück errichtet. Vorhandene Gebäude und Spielerbauten werden nicht überschrieben; wenn kein Grundstück frei ist, bleibt der Rettungsdienst deaktiviert.
- Besiegte NPCs bleiben bis zur Bergung sichtbar. Der Rettungswagen nutzt eine begrenzte kollisionsgeprüfte Wegsuche, lädt die Spielfigur ein, fährt zurück, wartet die Behandlung ab und lässt dieselbe NPC-Identität am Krankenhaus wieder erscheinen. Entlassene NPCs suchen einen Fußweg zurück; frühere Fahrer kehren in die Stadt zurück. Blockierte Bergungen werden erneut versucht. Mitarbeiter kehren nach dem Fußweg zum Arbeitsplatz zurück.
- Fahrer in Fahrzeugen werden separat registriert, auch wenn der Abschleppdienst oder ein Spieler das Auto zuerst übernimmt. Servicefahrzeuge und Krankenhaus sind zunächst nicht zerstörbar. Mehrphasige, nicht-grafische Treffer- und Fallanimationen mit Knie-, Arm- und Oberkörperbewegung; Minimap und F3-Rettungsdiagnose.

## Neu in 0.15.41 – Smart Traffic & NPC Drivers

- Drei Kreuzungen mit serverseitig synchronisierten, bedarfsgeregelten Rot-/Gelb-/Grünphasen. Zufahrten erhalten getrennte Freigaben; bei blockierter Kreuzung wird die Freigabe nach einer Wartezeit zurückgestellt.
- NPC-Fahrer bremsen anhand der tatsächlichen Fahrspur statt einer pauschalen Spielerentfernung. Stehende Fahrzeuge und Abschleppwagen können mit geprüften Ausweichbahnen umfahren werden, sofern Gegenverkehr, Ampeln, Gelände und Hindernisse dies zulassen. Ein blockierter Überholvorgang versucht die zuvor befahrene Bahn rückwärts zu verlassen.
- Sitzende NPC-Fahrer haben eigene abstrakte Spieltrefferzonen und Lebenspunkte. Verletzte Fahrer bremsen und steigen nach kurzer Zeit aus, wenn ein sicherer Ausstieg möglich ist. Besiegte Fahrer bleiben zunächst im Sitz; das Fahrzeug bleibt intakt, kann übernommen oder vom Abschleppdienst abgeholt werden.
- Sichtbare Ampeln ohne zusätzliche dynamische Lichtquellen; lokale Kollisionscaches, begrenzte Manöverplanung und F3-Diagnose für Kreuzungen, Überholvorgänge und fahrerlose Fahrzeuge.

## Neu in 0.15.40 – Repair & Recovery Reliability

- Dorfbewohner beginnen nach acht ruhigen Sekunden mit Reparaturaufträgen. Feinere, räumlich indizierte Wegsuche, Öffnen intakter Türen, alternative Bewohner bei blockierten Wegen, sichtbare Arbeitsphase und Kollisionsschutz beim Wiederaufbau. Auch ehemalige Fahrer können helfen; private Spielerbauten bleiben unverändert.
- Schuss- und Fahrzeugtreffer verwenden dieselbe serverseitige Baumfallrichtung und Zeit. Später eintretende Clients zeigen noch laufende Baumfälle; ältere Fälle werden nicht erneut abgespielt.
- Abschleppdienst prüft Anfahrt, Ladebereich und Rückweg vor dem Aufladen, berücksichtigt blockierte Werkstattzufahrten und prüft freie Ausfahrten. Eine sichtbare Rampe und eine an den interpolierten LKW gekoppelte Fahrzeugpose stabilisieren den Transport. Reparierte Fahrzeuge fahren über eine kollisionsgeprüfte Route zurück auf die Straße. Bei erschöpftem Fahrerpool bringt ein temporärer Werkstattfahrer das Auto zu einem freien Stellplatz, ohne ehemalige Fahrer zu entfernen.
- F3 zeigt offene Reparaturen, Arbeitsphase, Abschleppphase und Wartungsgrund. Nicht zugängliche Wracks und belegte Reparaturvolumen bleiben weiterhin zurückgestellt.

## Neu in 0.15.39 – Village Animation Test Fix

Der Docker-Grafiktest für die Türanimation verwendete ein vereinfachtes VillageView-Objekt ohne Waldkomponente. Seit der Baumfallanimation in 0.15.38 ruft VillageView.step auch VillageForest.step auf. Der Test besitzt jetzt die notwendige Waldkomponente mit der echten Animationsmethode und überprüft das gleichzeitige Öffnen der Tür, den Fall eines Baums und dessen anschließende Entfernung. Alle Spielmechaniken und Docker-Prüfungen bleiben aktiv. Die Motoraufnahmen, NPC-Reparaturen und Baumzerstörung aus 0.15.38 werden nicht verändert.

## Neu in 0.15.38 – Living Village & Vehicle Audio

Die Free World erhält einen automatischen Reparaturauftrag für vorhandene Dorfbewohner. Nach 20 Sekunden ohne erneute Schäden laufen sie mit begrenzter Wegsuche zu beschädigten Gebäudeteilen, arbeiten sichtbar und reparieren nach je drei Sekunden einzelne Wand- oder Möbelteile. Sie setzen nahe Arbeiten fort und kehren danach zur ursprünglichen Tätigkeit zurück. Besetzte Reparaturvolumen bleiben gesperrt. Private Spielerbauten werden nicht automatisch verändert; nicht erreichbare Stellen werden später erneut versucht. Ein Auftrag gleichzeitig begrenzt die Serverlast.

Fahrzeuge können Bäume beschädigen und fällen. Der Baum kippt sichtbar in Fahrtrichtung, hinterlässt einen Stumpf und wächst weiterhin nach der bisherigen persistenten Wartezeit nach. Die Darstellung aktualisiert nur betroffene Waldkacheln; maximal sechs gleichzeitig dargestellte fallende Bäume. Aufprallereignisse werden serverseitig nummeriert und mit Stärke, Material und Position synchronisiert. Metall-, Stein-, Holz- und Glasvarianten sowie Reparaturgeräusche werden lokal erzeugt. Glasvarianten setzen eine entsprechende Kollisionsklassifikation voraus.

Optionale echte Motoraufnahmen: Beim Docker-Build werden drei CC0-Pitchvarianten des Originalsamples von [domasx2 (OpenGameArt)](https://lpc.opengameart.org/content/racing-car-engine-sound-loops) lokal gespeichert, normalisiert und überblendet. Drehzahl, Last, Fahrzeugprofil und Schaltpause steuern das Klangbild. Die drei Dateien stammen aus derselben Aufnahme und stellen keine drei unabhängig aufgenommenen Motoren dar. Falls der Download oder die Decodierung fehlschlägt, bleibt der synthetische Motor verfügbar. Lizenz und Herkunft stehen im Asset-Manifest. Die F3-Anzeige nennt die Anzahl tatsächlich geladener Aufnahmen und aktiver Reparatur-NPCs.

## Neu in 0.15.37 – Arcade Driving & Recovery Queue

- Abschleppdienst: prüft Anfahrt und Ladebereich, priorisiert erreichbare Wracks, überspringt blockierte Aufträge und versucht diese später erneut. Kein unnötiger Rückweg nach einem fehlgeschlagenen Auftrag.
- Fahrphysik: fünf fahrzeugspezifische Kennlinien, Fünfgang-Automatik mit Drehzahl, Last und Schaltpause, Brems-/Rückwärtslogik, Ausrollen, geschwindigkeitsabhängige Lenkung, seitlicher Schlupf, unterschiedliche Haftung auf Straße und Gelände.
- Darstellung: Karosserie neigt sich beim Lenken und Bremsen, sichtbare Lenkbewegung passt zur Geschwindigkeit, weichere Verfolgerkamera. Steuerungsabfragen beim Fahren alle 100 ms statt 250 ms; bestehende Abfragen werden nicht überlappt.
- Motor- und Fahrgeräusch: lokal erzeugte, fahrzeugspezifische Klangprofile, Drehzahlabfall beim Schalten, Last, Schaltgeräusch, Reifen-/Rollgeräusche. HUD zeigt Gang und Drehzahl.
- Die autoritative Kollision bleibt erhalten. Kürzere Bewegungsschritte verhindern, dass schnelle Fahrzeuge dünne Hindernisse überspringen. Leertaste: Handbremse; S: bremsen, danach rückwärts.

Technische Grundlagen (eigene, vereinfachte Arcade-Implementierung, kein fremder Spielcode): [Car Physics for Games](https://rmgi.blog/marco-monster-car-physics/), [Unity Wheel Collider tutorial](https://docs.unity.com/en-us/engine/6000.0/manual/physics-section/physics-overview/collision-section/collider-shapes/wheel-colliders/wheel-collider-tutorial), [MDN AudioParam.setTargetAtTime](https://developer.mozilla.org/en-US/docs/Web/API/AudioParam/setTargetAtTime).

## Neu in 0.15.36 – Build Regression Fix

Der Docker-Renderer-Build brach in `game_only_smoke.mjs` ab, weil eine Textprüfung noch den alten Vegetationsaufruf ohne Tankstelle erwartete. Der Test führt jetzt den tatsächlichen Aufruf mit Tankstelle, ohne Tankstelle und ohne optionale Szenerie aus. Die Tankstellen-, Abschlepp-, Fahrzeug- und NPC-Funktionen aus 0.15.35 bleiben unverändert.

## Neu in 0.15.35 – Vehicle Impacts, Recovery & Fuel Station

Spielergesteuerte Autos können bei einem Aufprall NPCs zu Boden werfen. Der Server verwaltet Trefferpunkte, kurze Knockdown-Phasen, Aufstehen und das normale NPC-Respawn-System. NPC-Verkehr bremst weiterhin vor Passanten. Die Fahrzeugkollision nutzt die echten Wandprismen: Ab mittlerem Aufprall werden betroffene Gebäudeteile beschädigt, ein kräftiger Aufprall kann sie vollständig zerstören. Das Auto verliert Geschwindigkeit und Zustand; nur wenn die Kollisionsöffnung tatsächlich frei ist, fährt es weiter. Möbel und Türen können ebenfalls beschädigt werden. Wand- und Gebäudeschäden bleiben in SQLite gespeichert; Wiederaufbau und Türschließen sind bei Fahrzeugen im Weg gesperrt.

Ausgestiegene oder geflüchtete Autofahrer werden als reguläre, unbewaffnete Welt-NPCs geführt. Sie wandern mit lokaler Hindernisvermeidung über die Karte, bleiben nach 12 Sekunden erhalten und verwenden beim Wechsel auf die Straße ihr bereits geladenes Charaktermodell. Sie sind über die normalen Treffer- und Verletzungssysteme ansprechbar. NPC-Zustände bleiben für die Serverlaufzeit erhalten; weit entfernte Fußgänger pausieren die Bewegung bis Spieler in der Nähe sind.

Eine Tankstelle mit Zapfsäulen, Vordach, Werkstatt und Abschleppstützpunkt wird auf einem freien ebenen Grundstück an der Hotelzufahrt aufgebaut. Bestehende Spielerbauten werden nicht überschrieben; falls kein freier Standort vorhanden ist, bleibt der Service deaktiviert. Die Minimap markiert die Tankstelle mit T und den Abschleppwagen orange. 22 Sekunden nach einer Explosion kann der Abschleppdienst ein abgekühltes Wrack abholen. Ein einzelner serverseitiger Abschleppwagen mit inkrementeller Wegsuche fährt zum Fahrzeug, lädt es sichtbar auf, transportiert es zur Werkstatt und lädt es dort wieder ab. Nach acht Sekunden Reparatur fährt ein Fahrzeug über die Zufahrt zurück auf den Verkehrsring. Unzugängliche Wracks oder blockierte Zufahrten können den Vorgang verzögern. Manuelle Reparaturen sind außerhalb der laufenden Bergung weiterhin möglich.

Je Fahrzeug gibt es höchstens drei reguläre Fahreridentitäten (Original und zwei Ersatzfahrer); ehemalige Fahrer bleiben erhalten. Bei erschöpftem Fahrerpool kann ein naher ehemaliger Fahrer zurückkehren, andernfalls bleibt das reparierte Auto zum Einsteigen stehen. Der Fahrzeugbestand selbst bleibt unverändert. Station und Abschleppwagen sind prozedural modelliert; interaktives Tanken ist noch nicht enthalten. F3 zeigt ehemalige Fahrer, Abschleppstatus und Werkstattbelegung. Begrenzte Wegsuche, gebündelte Wandtransaktionen, begrenzte Trümmer und die bisherigen Sichtweiten-/Grafikoptimierungen schützen die Darstellung.

## Neu in 0.15.34 – Realistic Drivers & Vehicle Destruction

Fahrer verwenden dieselben realistischen Rocketbox-Charaktermodelle wie die übrigen Dorfbewohner. Das Laden und die Wiederholungsversuche erfolgen gestaffelt; Modellvorlagen werden geteilt. Die Sitzpose wird für das Lenkrad angepasst, beim Aussteigen bleibt das geladene Charaktermodell erhalten. Die Sichtweiten- und Fahrzeugoptimierungen aus 0.15.33 bleiben aktiv.

Das Fahrzeugschadensmodell umfasst stärkere lokale Verformung, Rauch ab 55 % Zustand, dichten Rauch ab 30 % und Feuer ab 15 %. Sechs Sekunden nach Brandbeginn explodiert das Fahrzeug serverseitig. Fahrer versuchen vorher auszusteigen; verbleibende Spieler im Fahrzeug werden neu gespawnt. Explosionen können im Nahbereich andere Fahrzeuge beschädigen, nicht aber Gebäude oder Fußgänger. Danach bleibt ein verkohltes, vorübergehend brennendes Wrack zurück. Eine Reparatur ist erst nach Ende des Brandes möglich. Ein begrenzter Partikelpool, eine gemeinsame Brandlichtquelle, positionsabhängiger Explosionssound und synchronisierte Ereignisnummern halten die Effekte möglichst ressourcenschonend.

## Neu in 0.15.33 – Resident Vehicles & Local View

Die elf serverseitigen Fahrzeuge erhalten unabhängig vom FPS-Profil ihre echten GLB-Modelle: regulär die leichtere Original-LOD1, beim eigenen Fahrzeug bevorzugt LOD0. Der Import wird in der Nähe zeitlich gestaffelt gestartet, bereits geladene Modelle bleiben erhalten und werden außerhalb des Sichtbereichs nicht gezeichnet. Fehlende Originalmodelle nutzen vorübergehend verfügbare Ersatzmodelle und werden nach 30 Sekunden erneut versucht; die Fahrzeugvorlagen bleiben geteilt.

Die normale Free-World-Kamera begrenzt die Fernsicht auf 130 m statt 600 m; je nach Grafikprofil endet der weiche Nebel bei 75–95 m, bei Regen früher. Entfernte Gebäude, Türblätter, Bruchflächen und Baumgruppen werden lokal ausgeblendet. Himmel, Wolken, Sonne und Mond bleiben sichtbar. Im Zielfernrohr steht weiterhin ein größerer Renderbereich bis 330 m zur Verfügung (bei schlechtem Wetter eingeschränkt). Die Weltgröße, Kollisionen, Reichweiten der Waffen und Serversimulation ändern sich nicht. F3 zeigt Sichtweite, Nebel, Originalfahrzeuge und Ladefehler. Mehr dauerhaft geladene Fahrzeuge können zusätzlichen Grafikspeicher benötigen; die kürzere Sichtweite reduziert vor allem Renderarbeit.

## Neu in 0.15.32 – Resident Avatar Recovery

Die acht Dorf-NPCs besitzen ein von der Grafikstufe unabhängiges Echtmodell-Budget. Ab 65 m Nähe werden ihre Rocketbox-Modelle nacheinander geladen; bereits geladene Bewohner behalten ihre Identität auch im Performance-Profil und außerhalb des Sichtbereichs (dort werden sie nicht gerendert). Auflösung, Schatten, Animationsfrequenz und Fahrzeugbudgets bleiben adaptiv. Entfernte andere Spieler können weiterhin vereinfachte Modelle verwenden.

Einmal decodierte Dorf-Avatare werden pro GLB-Datei wiederverwendet: separate Skelette, Materialien und Animationen pro Figur, geteilte unveränderliche Geometrie und Texturen. Höchstens zwei nicht mehr verwendete Vorlagen bleiben im Cache. Modell-Upgrades erfolgen im bestehenden Figuren-Root in mindestens 1,8 s Abstand; fehlgeschlagene Ladevorgänge werden mit 5–60 s Rückoff wiederholt. F3 unterscheidet Echtmodelle, Laden, Distanz/Wartend und echte Ladefehler samt Fehlermeldung. Die tatsächliche Ladegeschwindigkeit hängt weiterhin von Browser, GPU und Modellgröße ab.

## Neu in 0.15.31 – Frame Pacing & Stable Lighting

Ein sichtbarer Frame ab 100 ms aktiviert sofort das Performance-Profil, auch bei mehr als einer Sekunde Stillstand. Das erneute Hochregeln wartet mindestens 20 Sekunden. In der niedrigsten Stufe bleiben fremde Figuren und Fahrzeuge animiert, aber ohne hochauflösende NPC-Rigs und höchste Fahrzeug-LOD; das eigene Fahrzeug bleibt priorisiert. Modellwechsel benötigen stabile Nähe und sind stärker zeitlich getrennt. Exakte NPC-Modellgrenzen werden pro Avatar-Asset wiederverwendet.

Vier feste Straßenlicht-Slots, zwei Innenraumlicht-Slots und zwei feste Fahrzeug-Scheinwerfer wechseln nur Position und Intensität. Das begrenzt nahe Beleuchtung, vermeidet jedoch beim Vorbeilaufen wechselnde Lichtanzahlen und damit einen möglichen Anlass für Shader-Neukompilierung. Der F3-Monitor zeigt maximale Framezeit, Anzahl der Hänger ab 100 ms und Spitzenwerte für Verkehr, NPC/Welt, Wetter/Licht, Render-CPU und Snapshot-Verarbeitung seit Welteintritt. GPU- und asynchrone Modellladezeit sind nicht direkt messbar. Hotel, Spielphysik, Netzwerk und autoritativer Zustand bleiben unverändert.

## Neu in 0.15.30 – Adaptive Free-World-Grafik

Die Free World startet ausgewogen und passt ihre reine Darstellungsqualität an die gemessene Browser-Bildrate an. Zwei langsame Messfenster (unter 36 FPS) reduzieren die Detailstufe; acht schnelle Fenster (ab 53 FPS) erhöhen sie wieder. Das 1K-Profil bleibt auf höchstens der mittleren Stufe. Die interne Auflösung ist zusätzlich begrenzt, auch bei großen Retina-Displays.

Die nächsten 2/4/6 Figuren erhalten hochwertige Rocketbox-Modelle, die übrigen nutzen eine leichte animierbare Distanzdarstellung. Figurenpositionen bleiben interpoliert; entfernte Skelett- und Posenanimationen laufen mit reduzierter Frequenz. Die hochwertigen Fahrzeuge werden nach Nähe priorisiert (1/2/3 höchste und 2/3/4 mittlere Detailmodelle), alle übrigen nutzen eine einfache dritte Detailstufe. NPC-Fahrer nutzen leichte Figuren und ihre Sitzpose wird nur bei Modell- oder Zustandswechseln erneut aufgebaut. Das eigene Fahrzeug bleibt priorisiert. Asset-Wechsel sind gedrosselt, mit Distanzhysterese.

Bäume werden in räumlichen 32-m-Instanzgruppen gezeichnet, Straßenrequisiten zusammengefasst, entfernte Innenräume und Lichtquellen nicht mehr gezeichnet. Sonnen-Schattenkarten werden 5/8/15-mal pro Sekunde aktualisiert. Niedrige Qualität nutzt weniger Regen- und Pflanzeninstanzen sowie Wasser ohne zusätzlichen Szenenspiegelungs-Pass. Wetter, Wellen, Fahrzeugschäden, NPC-Verhalten, Kollisionsprüfung, Spielstände und Hotel bleiben funktional erhalten. Die Darstellung entfernter Figuren/Fahrzeuge ist vereinfacht; dies ist Render-Streaming, noch kein Netzwerk-Streaming der gesamten Welt.

F3 (auf Macs gegebenenfalls Fn+F3) oder Smartphone → Einstellungen → Performance-Anzeige zeigt FPS, Framezeit, interne Auflösung, Renderaufrufe und Dreiecke, sichtbare Figuren/Fahrzeuge, Speicherobjektzahlen sowie Server-Antwortzeit. Renderübergabe misst CPU-Zeit, keine direkte GPU-Zeit.

## Neu in 0.15.29 – Serverseitig vorbereitete Free World

Der Server liefert die bereits vorhandenen Gebäude-Kollisionsprismen und einen konservativen räumlichen 8-m-Index für Blöcke, Bäume und Gebäude. Der Index wird revisionsabhängig zwischengespeichert und bei unveränderter Kollisionsgeometrie nicht erneut übertragen, wenn der Client den Cache bestätigt. Lokale Kollisionen, Bodenabfragen und Strahlen berücksichtigen nur relevante Zellen; die exakte Geometrie, serverseitige Prüfung und direkte Spielersteuerung bleiben unverändert. Ohne gültigen Index wird die bisherige lokale Berechnung verwendet.

Geländefarben und Materialmischung (fünf Kanäle pro Gitterpunkt) werden einmalig serverseitig vorbereitet und kompakt als Base64-kodierte 8-Bit-Werte übertragen. Die gespeicherte Höhenkarte bleibt unverändert. Spielerblöcke werden grafisch nur bei tatsächlichen Blockänderungen neu aufgebaut, Reparaturgeometrie pro Gebäude nur bei Änderungen des betreffenden Gebäudes. Die Vegetation wird beim Betreten mit den Hindernissen in einem Durchgang aufgebaut. Rendering, Texturen, Schatten, Animationen und unmittelbare Steuerung bleiben lokal; keine zusätzliche Netzwerkanfrage pro Frame. Eine einmalig größere Einstiegsantwort und gelegentliche Kollisionsdaten-Updates sind der Preis für die reduzierte Client-CPU-Arbeit.

## Neu in 0.15.28 – Fahrzeugschäden und flüssiger Verkehr

Gemeinsamer Fahrzeugzustand mit 0–100 Prozent, vier Schadenszonen und sichtbarer Verformung geeigneter Karosseriegeometrien. Stärkere Kollisionen und Spieltreffer beschädigen Fahrzeuge; die Höchstgeschwindigkeit sinkt und fahruntüchtige Fahrzeuge bleiben stehen. Mit R neben einem unbesetzten, angehaltenen Fahrzeug reparieren. Wracks werden frühestens nach 45 Sekunden wieder in den Verkehr eingesetzt, wenn kein Spieler im Umkreis von 45 Metern um die alte oder neue Position ist. Fahrzeugzustand gilt für die laufende Welt und wird nicht dauerhaft in SQLite gespeichert.

NPC-Fahrzeuge werden auf einer verzögerten Server-Zeitleiste zwischen Positions- und Lenkungssnapshots interpoliert. Vorausschauendes Bremsen reduziert Stop-and-go. Kein zusätzlicher Grafikpass und keine neue Physikbibliothek; die vereinfachten Kollisionshüllen bleiben erhalten. Die visuelle Verformung hängt von der Geometrie der jeweiligen Modelle ab und ist keine vollständige Starrkörper-/Softbody-Crashsimulation.

## Neu in 0.15.27 – Free-World-Performance

Wiederverwendbare Pflanzen-Instanzpuffer statt laufender Neuallokation, vereinfachte entfernte Vegetation und ein engeres Detailbudget für importierte Pflanzen. Seespiegelungen nutzen eine gemeinsame Bildrate (maximal fünf Zusatzrenderings pro Sekunde, je See höchstens 2,5), 256×256 Pixel und überspringen kleine Bodenpflanzen im Spiegelbild. Wasserwellen, Regenringe und Landschaftsspiegelungen bleiben aktiv. Free World begrenzt die Pixeldichte auf 1,25 (hohe Qualität) bzw. 1 (niedrige Qualität/Mobil); das Hotel bleibt unverändert. Keine Änderungen an Spielphysik oder Spielständen.

## Neu in 0.15.26 – Natürliche Umgebung

Dichte Wiesen mit hohem Gras, Wildblumen, Farnen, Sträuchern und Hecken; Schilf, Rohrkolben, Seerosen und Steine an den Seen. Die Vegetation folgt der gespeicherten Höhenkarte, berücksichtigt Straßen, Wanderwege, Gebäude und Spielerbauten und bewegt sich wetterabhängig im Wind. Detailreiche Pflanzenmodelle in der Nähe, leichte instanzierte Geometrien in größerer Entfernung.

Die Seen nutzen eine kleine, echte planare Szenenspiegelung mit feinen Wasserwellen, Regenringen, tiefenabhängiger Färbung und transparenten Uferbereichen. Höhe, Seegrenzen, Spielphysik und Speicherstände bleiben unverändert. Bei nicht unterstützter Spiegelung bleibt die Wasseroberfläche mit Himmelsreflexionsfarbe sichtbar.

**Automatischer Pflanzenimport:** Docker ermittelt die offiziellen GLB-/ZIP-Links der [Vinish-Gräser](https://vinish.dev/free-3d-models/grass-and-ground-cover), [Sträucher](https://vinish.dev/free-3d-models/bushes-and-hedges) und [Blumen](https://vinish.dev/free-3d-models/flowers) (CC BY 4.0) aus den Katalogseiten und prüft Größe, eingebettete Daten, Urheberangabe und Geometriebudget. Zusätzlich versucht der Build, CC0-Pflanzentexturen von Poly Haven über dessen Asset-API zu beziehen. Alle erfolgreichen Downloads werden lokal im Image gespeichert; keine externen Browser-Anfragen und kein manuelles Pflanzenpaket nötig. Bei fehlenden oder geänderten Downloadlinks bleibt die Free World mit lokalen Pflanzengeometrien vollständig nutzbar. Der Build-Log nennt die tatsächlich verfügbaren Modelle und Texturpaare.

## Neu in 0.15.25 – Premium-Fahrzeuge

Fünf Originalmodelle der [Realistic Cars Collection von Vinish.dev](https://vinish.dev/free-3d-models/realistic-cars) (CC BY 4.0): Muscle Coupe, Boxy Off-Roader, Luxury SUV, Grand Tourer und Mid-Engine Supercar. Alle fünf sind in der Flotte vertreten; die drei Taxis basieren auf dem Luxury SUV mit gelber Lackierung und Taxischild. Nahansicht und eigenes Fahrzeug nutzen die unveränderten Original-GLBs, weiter entfernte Fahrzeuge nutzen eine reduzierte Detailstufe mit denselben Materialien und Rad-Pivots. Die Innenkamera und NPC-Sitzposition folgen dem jeweiligen Modell; Räder und Lenkrad werden animiert. Die bisherigen Fahrfunktionen und Kollisionsregeln bleiben erhalten.

**Einmaliger Asset-Upload:** `Second-Live-Premium-Vehicles.zip` unverändert in `optional-vehicles/` ablegen bzw. auf GitHub hochladen. Der Docker-Build prüft alle zehn GLBs per SHA-256 und installiert sie ohne externe Fahrzeugdownloads. Ohne ZIP bleiben die bisherigen Fahrzeuge aktiv; eine beschädigte ZIP wird abgelehnt. Lizenz und Quellen stehen im Paket sowie im Smartphone unter Einstellungen. Die Fahrzeugmodelle werden für die vorhandene Arcade-Kollision proportional skaliert, nicht als neue Fahrzeugphysik simuliert.

## Neu in 0.15.24 – Realistischere Fahrzeuge

Die Originalfahrzeuge von Tevy nutzen Meshopt-Geometrien und KTX2-Texturen. Der fehlerhafte Ausschluss dieser Formate ist behoben. Beim Docker-Build werden die Texturen mit dem bereits vorhandenen Basis-Konverter in PNG umgewandelt; Three.js lädt die komprimierte Geometrie mit dem eingebauten Meshopt-Decoder. Alle drei Detailstufen sind vorgesehen, mit bevorzugtem LOD0 für das eigene Fahrzeug und in der Nähe. Die Fahrzeug-Manifestdatei führt nur erfolgreich verifizierte, normalisierte Modelle auf. Bei fehlenden Downloads stehen deutlich detailliertere lokale Karosserien mit gebogenen Flächen, Radkästen, Alufelgen, Türfugen, Glas und Lackreflexionen bereit. Die große Fahrsteuerung verschwindet nach vier Sekunden; H blendet sie wieder ein, der kleine Tacho bleibt sichtbar. Keine Änderung an Multiplayer-Fahrphysik oder Spielständen.

## Neu in 0.15.23 – KI-Straßenverkehr-Hotfix

Die isolierten JavaScript-Regressionstests kennen jetzt den neuen Fahrzeugzustand. Veraltete Prüfungen für Fußgänger-Kollision, NPC-Synchronisation, Waffenwahl und Bewegung wurden an die Fahrzeugintegration angepasst. Zusätzliche Tests prüfen die Sperre von Bau- und Waffenaktionen während der Fahrt und ihre Wiederfreigabe nach dem Aussteigen. Fahrzeugfunktionen, Landschaft und Spielstände bleiben unverändert.

## Neu in 0.15.22 – KI-Straßenverkehr

Elf Fahrzeuge (acht Pkw, drei Taxis) mit NPC-Fahrern, Rechtsverkehr, zwei Rundstrecken, einer Taxibucht beim Hotel, animierten Rädern, Bremslichtern, Blinkern und nächtlicher Lichtdarstellung. Fahrzeuge können im Spiel übernommen werden, sobald sie in Reichweite sind und langsam fahren oder stehen. Der NPC steigt aus; E steigt ein bzw. aus, WASD fährt, Leertaste bremst, V wechselt zwischen Innen- und Außenansicht. Touch-Stick und Aktionstaste funktionieren auch mobil. Tempoanzeige und Minimap zeigen die Fahrzeuge. Der Server prüft Belegung, Eingaben, Hindernisse, Steigungen und Wasser; nach Sitzungsende wird das Fahrzeug freigegeben. Vier optionale CC0-GLB-Modelle von Tevy werden versioniert beim Docker-Build geladen und strukturell geprüft (https://tevy.dev/models); lokale Ersatzmodelle bleiben funktionsfähig, falls ein Download fehlt. Fahrphysik ist ein vereinfachtes Arcade-Modell, nicht eine vollständige Fahrzeugdynamiksimulation. Keine Taxifahrten als Fahrgast, Polizei- oder Fahndungsmechanik in dieser Version.

## Neu in 0.15.21 – Landstraßen

Rund 800 Meter neue, zweispurige Landstraßen verbinden den Hotelzugang, das Dorf und die Naturregionen zu einem zusammenhängenden Straßennetz. Sanfte Kurven, körniger Asphalt, Kiesrandstreifen, weiße Randlinien und gestrichelte Mittellinien; an drei Verzweigungen bleiben die Kreuzungsflächen frei von Markierungen. Die Straßen folgen der vorhandenen Höhenkarte und führen zwischen Bergen und Seen hindurch. Bei Regen wird der Asphalt dunkler. Die Minimap zeigt das Straßennetz einschließlich der Dorfstraße. Die Migration ergänzt ausschließlich Straßen-Metadaten und hält Höhenkarte, Seen, Wanderwege sowie Spielerbauten unverändert. Bäume unmittelbar auf der Trasse werden ausgeblendet, ohne ihre gespeicherten Zustände zu löschen. Straßen sind Bodenflächen und keine zusätzlichen Bau- oder Kollisionsobjekte. Keine neuen externen Downloads.

## Neu in 0.15.20 – Gelände-Hotfix

Fehlende, leere oder nicht ganzzahlige Revisionswerte in Free-World-Anfragen werden vor dem Vergleich normalisiert. Alte Clients und Aktionen ohne Revisionswert erhalten einen vollständigen Snapshot inklusive Gelände; bei aktueller Revision bleibt die Übertragung kompakt. Die Landschaft und bestehende Spielstände bleiben unverändert. Ein zusätzlicher Regressionstest prüft den ersten Einstieg, fehlende und ungültige Revisionswerte sowie den normalen Polling-Pfad.

## Neu in 0.15.19 – Natürliche Landschaft

Vier begehbare Bergregionen, verzweigte Wanderwege, zwei flache Seen mit bewegter Wasseroberfläche und zusätzliche Wälder. Server und Browser verwenden dieselbe dauerhaft gespeicherte Höhenkarte. Alte Gebäude und Bauobjekte bleiben unverändert; bei der Migration werden betroffene Geländeabschnitte abgeflacht und überlappende Seen ausgelassen. Verzweigte Bäume mit transparenten Blatt- und Nadelgruppen ersetzen die massiven Kugelkronen. Optionale CC0-Texturen von Poly Haven werden beim Docker-Build geprüft und lokal abgelegt; bei Ausfällen bleiben prozedurale Ersatzmaterialien aktiv. Keine externen Browser-Anfragen.

## Neu in 0.15.18 – Realistischer Hotelflur

Alle 24 Zimmertüren erhalten dunkle Holzfurniere mit vorhandenen Fotomaterialien, profilierte Zargen, schmale Türfugen, elektronische Kartenleser, gebogene Metallgriffe, Türspione und dezente Zimmernummern. Der Free-World-Eingang erhält eine zweiflügelige Tür mit satinierten Glasflächen und Metallgriffen. Dreidimensionale Milchglas-Wandleuchten und versenkte Deckenstrahler ersetzen die bisherigen einfachen Lichtquader. Elf wiederverwendbare lokale Lichtquellen sorgen für warmes, differenziertes Flurlicht. Die Lampengeometrien werden je Material gebündelt und gemeinsam genutzt; keine neuen Downloads oder Schattenkarten. Zimmerzugänge, Raumprojektion, Physik und Free World bleiben unverändert.

## Neu in 0.15.17 – Kassenpersonal

Markt und Café erhalten jeweils einen festen, serverseitig synchronisierten Mitarbeiter hinter der Kasse. Realistische Rocketbox-Figuren mit passendem Hemd, dunkler Hose, eigener Schürze und dezenten Arbeitsbewegungen. Keine Namensschilder, Waffen oder Patrouillen für das Kassenpersonal. Die bisherigen sechs Dorf-NPCs bleiben unverändert; Kassenpositionen folgen der vorhandenen Einrichtung und werden bei blockierten oder zerstörten Arbeitsplätzen nicht besetzt. Noch keine Kauf- oder Dialogfunktion.

## Neu in 0.15.16 – Wetter-Hotfix

Die synthetisierten Soundeffekte beginnen garantiert mit einem positiven Nullsample. Der strikte Audio-Smoke-Test für Regen und Donner bleibt aktiv und prüft zusätzlich alle Soundvarianten bei 16, 44,1 und 48 kHz. Damit ist der Signed-Zero-Fehler im Docker-Build behoben; Wetterzyklus und bestehende Spielfunktionen bleiben unverändert.

## Neu in 0.15.15 – Dynamisches Wetter

Die Free World hat einen gemeinsamen, rund acht Minuten langen Wetterzyklus mit ziehenden Wolken, Regen, Gewittern und anschließender Aufklarung. Sichtweite und Beleuchtung passen sich an; entfernte Blitze und Donner sind rein visuelle beziehungsweise akustische Effekte. Dächer und intakte Baublöcke schützen vor Regen, Regengeräusche sind drinnen gedämpft. Das Wetter steht im HUD. Tag-/Nacht-Zyklus und Hotel bleiben unverändert.

## Neu in 0.15.14 – Sitzplätze in der Free World

Stühle in Wohnhäusern und im Café sind mit E oder der Touch-Interaktion benutzbar. Die vorhandene Hotel-Sitzpose wird auf die Stuhlhöhe und Sitzrichtung übertragen. Der Server verwaltet die Belegung und prüft einen freien Aufstehplatz; andere Spieler sehen die Sitzpose. Beim Zerstören des Stuhls wird der Spieler automatisch aus der Sitzposition gelöst.

## Neu in 0.15.13 – Lebendige Innenräume

Die vier Wohnhäuser, der Markt und das Café erhalten 80 Einrichtungsgegenstände, lokale Innenbeleuchtung und passende NPC-Besuche. Möbel besitzen eigene Kollisionen, gespeicherte Schäden und Reparaturmöglichkeiten. Die originalen Dorfmodelle bleiben unverändert.

## Neu in 0.15.12 – Dorfmodelle im Docker-Build

Das Standardpaket `optional-village/Second-Live-Quaternius-Village-Models.zip` wird automatisch geprüft und beim Docker-Build eingebunden, sobald die Original-ZIP im GitHub-Repository hinterlegt ist. Bereits im Datenvolume gespeicherte Modelle bleiben erhalten und haben Vorrang. Seit 0.15.45 entfällt der manuelle Modellimport im Admin-Smartphone; Modellpakete werden über reguläre Updates eingebunden. Siehe [Modellpaket](optional-village/README.md).

## Neu in 0.15.11 – Begehbares Dorf

Die sechs Dorfgebäude sind durch animierte Türen betretbar. Mit E bzw. der Touch-Interaktion können Spieler Türen öffnen und schließen. Sechs NPCs (vier Männer und zwei Frauen) besuchen die Gebäude und kehren zu ihren Gehweg-Patrouillen zurück. NPC-Namensschilder sind ausgeblendet. Die vorbereiteten Original-GLBs werden weiter verwendet.

## Neu in 0.15.10 – Saubere Einschussmarkierungen

Dorfgebäude behalten bei Treffern ihre Originaltexturen. Nur lokale Einschussmarkierungen und tatsächlich ausgebrochene Bauteile sind sichtbar; das großflächige künstliche Rissmuster entfällt.

## Neu in 0.15.9 – Trefferreaktionen und Einschussmarkierungen

NPCs reagieren auf Treffer mit Taumeln, Humpeln und schnellem Umfallen bei Kopftreffern. Das Scharfschützengewehr erreicht in der Free World bis zu 300 Spielmeter. Einschussmarkierungen nutzen die bereits im Hotel verwendete Decal-Technik und werden gemeinsam gespeichert. Reparaturen und zerstörte Oberflächen entfernen zugehörige Markierungen.

## Neu in 0.15.8 – NPC-Erstinitialisierung

Veraltete Zeitstempel nach Server-Leerlauf können die NPC-Bewegung beim ersten Betreten der Free World stören, obwohl sie nach einem Respawn normal läuft. Der Server aktualisiert nun den Simulationszeitpunkt vor dem Einstieg. Der Client synchronisiert den Bewegungspuffer bei veralteten Zeitbereichen sofort neu. Die Laufanimation bleibt unverändert.

## Neu in 0.15.7 – Gehwege und Dorfbeleuchtung

Die NPCs patrouillieren auf den Gehwegen statt auf der Fahrbahn. Acht Straßenlaternen beleuchten die Umgebung bei Nacht mit echten Lichtquellen und dimmen automatisch bei Sonnenauf- und -untergang. Laufanimationen bleiben unverändert.

## Neu in 0.15.6 – Natürlicherer NPC-Gang

Free-World-NPCs erhalten einen bestätigten Bewegungsverlauf mit 20 Hz und laufen im Hotelservice-Tempo von 1,35 m/s. Stand- und Laufanimation werden kontinuierlich überblendet, ohne den Schrittzyklus immer wieder neu zu beginnen. Die Darstellung bleibt auch bei niedrigen Bildraten zeitlich korrekt.

## Neu in 0.15.5 – NPCs ohne Rückwärtssprünge

Free-World-NPCs verwenden jetzt wie der Hotelservice Laufanimationen ohne eigene horizontale Root-Bewegung. Die Position kommt nur vom Serverpfad. Bestätigte Positionspakete werden monoton interpoliert; bei einem Hindernis wartet der NPC und dreht regulär erst am Patrouillenziel um.

## Neu in 0.15.4 – Kompakter Bauhinweis

Beim Bauen und Platzieren von Modellen sitzt die kompakte Größen- und Bedienanzeige in der Free World mittig am unteren Bildschirmrand. Fadenkreuz und Blockvorschau bleiben frei.

## Neu in 0.15.3 – Realistischere Brüche und NPC-Bewegungen

Die Dorfgebäude verwenden die unregelmäßigen Voronoi-Bruchzellen des Hotels mit Materialtiefe, statt rechteckiger Ausschnitte. Die vorhandenen Texturen und Schadens-IDs bleiben erhalten. NPCs nutzen feste Simulationsschritte und eine gepufferte Darstellung. Besiegte NPCs fallen um und bleiben 10 Sekunden liegen, bevor sie verschwinden; nach 15 Sekunden erfolgt der Respawn.

## Neu in 0.15.2 – Living Village

Flüssigere NPC-Bewegungen, zerstörbare Dorfgebäude mit persistenten Schadensstufen und Wiederaufbau über R bzw. Umschalt+R. Überarbeitete Straßen, detailliertere Bäume und lokale Sonnenschatten. Gefällte Bäume wachsen nach 24 realen Stunden wieder nach, sobald ihr Standort frei ist. Die vorhandenen Quaternius-Originalmodelle bleiben installiert. Details in [Free World](docs/FREE-WORLD.md).

## Neu in 0.15.1 – Quaternius-Gebäude importieren

Über das System-Menü im Smartphone kann der Administrator das vorbereitete Quaternius-Modell-ZIP hochladen. Vier geprüfte, eingebettete GLB-Modelle ersetzen die prozeduralen Dorfgebäude. Die Datenbank im bestehenden Datenvolume erhält die Modelle auch über Container-Updates hinweg. Nach dem Import das Spiel neu laden; Bauwerke und Kollisionen bleiben unverändert. Siehe [Modellimport](optional-village/README.md).

## Neu in 0.15.0 – Hidden Village

Die Free World besitzt ein verstecktes Dorf, Straßen, einen dichten Wald und zerstörbare Bäume mit persistentem Schaden. Vier Trainings-NPCs patrouillieren und reagieren auf Spieltreffer. Das ausgewählte Quaternius Downtown City MegaKit (CC0) kann über die optionale lokale Modellbank ergänzt werden; bis die Originaldateien vorliegen, werden eigene prozedurale Gebäudefassaden dargestellt. Siehe [Free World](docs/FREE-WORLD.md) und [Modellimport](optional-village/README.md).

## Neu in 0.14.7 – Bauen mit der Maus

Baublock auswählen, mit Linksklick setzen und mit Rechtsklick eigene anvisierte Baublöcke entfernen. Die Auswahl bleibt erhalten. Touch-Geräte bekommen entsprechende Setzen-/Entfernen-Schaltflächen.

## Neu in 0.14.6 – Mausrad-Inventar und Taschenlampe

In der [Free World](docs/FREE-WORLD.md) lässt sich der Baublock über das Mausrad auswählen und wieder ablegen. Das virtuelle Smartphone besitzt eine Taschenlampen-App mit lokaler 3D-Beleuchtung im Hotel und in der Free World. Die Lampe folgt der Blickrichtung und bleibt bei geschlossenem Smartphone aktiv. Die vollständige Entwicklungshistorie steht im [Changelog](CHANGELOG.md).

## Neu in 0.11.5 – Build-Fix für Namensschilder

Die sichtbaren Namensschilder des NPC und der Spieler werden bei geometrischen Trefferabfragen ignoriert. Damit benötigen die kamerafreien Flur- und Wandtests keine Sprite-Kamera mehr. Die vollständigen Geometrie- und Physiktests bleiben aktiv. Der Funktionsumfang aus 0.11.4 bleibt erhalten.

## Neu in 0.11.4 – KI-Hotelservice, Sprinten und Ducken

Ein erster NPC im Stil eines digitalen Hotelmitarbeiters läuft in eigener roter Uniform mit goldenen Details und Mütze durch den gemeinsamen Hotelflur. Seine Patrouille wird serverseitig berechnet, alle Gäste sehen denselben NPC. Bei einer Begegnung in etwa 2,4 m Abstand sagt er „Hallo!“ mit einer kurzen animierten Geste. Ein Untertitel erscheint auch bei ausgeschaltetem Ton. Die deutschsprachige Begrüßung wurde offline mit eSpeak erzeugt und lokal als MP3 in die bestehende räumliche Audio-Engine integriert; keine externe KI, keine fremden Serienaufnahmen und keine nachgeahmte Schauspielerstimme. Die Begegnungslogik ist zunächst skriptgesteuert, kein Chatmodell. Nach Trennung und kurzer Abklingzeit ist eine neue Begrüßung möglich. Die Patrouille ist auch durch vorhandene Fluröffnungen sichtbar; begrüßt wird nur im Flur.

Shift halten: Sprinten (5,8 m/s). Strg oder C halten: Ducken (1,65 m/s); normales Gehen 3,4 m/s. Die Kamera senkt sich sanft, die Kollisionshöhe wird reduziert; unter einem Hindernis bleibt der Spieler geduckt. Sprint ist beim Tragen oder im Zoom gesperrt, Ducken hat Vorrang und verhindert Sprünge. Auf Touch-Geräten gibt es Umschalttasten. Die Bewegungsart wird in der Lobby synchronisiert und mit eigenen Lauf- und Duckbewegungen dargestellt. Keine Änderung an Konten, Zimmern, Adminfreigabe oder bestehenden Spielständen. VR behält seine bisherige Bewegungssteuerung.

## Neu in 0.11.3 – Beidseitige Wandöffnungen

Entfernte Wandzellen der Eingangswand sind nun auch von der Flurseite sichtbar. Der Flur verwendet dieselbe gespeicherte Bruchgeometrie und dieselben Raumtransformationen wie die Zimmer. Vorhandene Löcher werden ohne Migration übernommen; bei Reparatur verschwindet die Öffnung auch für andere Flurgäste. Der authentifizierte Flurabgleich enthält lediglich Zimmernummernzuordnungen und vollständig entfernte Eingangswandzellen; die Abfrage wird serverweit eine Sekunde zwischengespeichert. Durch Löcher sieht man das eigene Zimmer mit seiner gespeicherten Einrichtung; fremde Räume werden von dieser Seite mit der Standard-Hoteleinrichtung dargestellt, ohne ihre privaten Möbelzustände oder Spielerpositionen zu übertragen. Der Flur bleibt unbewaffnet und fremde Räume bleiben nicht betretbar. Die bestehende Nachbaransicht an der seitlichen Trennwand und die Update-Administration bleiben unverändert.

## Neu in 0.11.2 – System-Updates über das Admin-Konto

Das System-Update verwendet jetzt die normale Kontoanmeldung. Die Update-App erscheint nur für das serverseitig freigeschaltete Konto; auch Status, Prüfung und Installation sind serverseitig geschützt. Der bisherige separate Update-Schlüssel wird von den HTTP-Endpunkten nicht mehr akzeptiert. Ohne konfigurierte und lokal bestätigte Admin-Identität sind System-Updates im Browser vollständig gesperrt. Private Spielstände, Zimmer und Charaktere bleiben erhalten.

**Einmaliges manuelles Update von 0.11.1 oder früher:** Im ursprünglichen Installationsordner die Host-Dateien von `main` holen (lokale Änderungen nicht verwerfen). Der neue Compose-Parameter wird vom laufenden Host-Agenten erst beim nächsten Containerwechsel übernommen.

```bash
git pull --ff-only origin main
python3 scripts/manual_update.py --admin-email admin@example.invalid
docker compose --env-file .env -f compose.yaml exec second-live python -m game_accounts --activate-update-admin
```

Die Beispieladresse durch die E-Mail des eigenen Kontos ersetzen. Der manuelle Helfer konfiguriert diese ausschließlich in der lokalen `.env`, stellt über die bestehende Host-Brücke einen Check-/Installationsauftrag und wartet auf die bestätigte Revision. Wenn der Host-Agent offline ist, zunächst `./start.sh` im gleichen Projektordner ausführen. Ein direktes `start.sh --build` kann bei einer aktiven Update-Revision weiterhin den alten Build-Kontext verwenden. Deshalb bleibt die vorhandene Revisions-/Rollback-Logik aktiv. Keine Datenvolumes oder `.sl-update` löschen.

Der letzte Befehl fragt das normale Konto-Passwort verdeckt im Terminal ab. Ein bestehendes Konto wird dabei nicht neu erstellt. Ist das Konto noch nicht vorhanden, kann es ausschließlich über diesen lokalen Befehl angelegt werden. Die konfigurierte Adresse ist für die öffentliche Registrierung reserviert. Die einmalige lokale Bestätigung ist notwendig, weil E-Mail-Adressen derzeit nicht per E-Mail verifiziert werden. Danach genügt die normale Spielanmeldung (auch bei bereits gültigen Sitzungen nach Neuladen). Bestehende alte Update-Schlüssel bleiben nur für einen eventuellen Rollback in der lokalen Konfiguration erhalten. Für Administratoren HTTPS verwenden.

## Neu in 0.11.1 – Räumlich verbundenes Hotel

Der Flur ist nicht mehr nur eine getrennte Ansicht: Entfernte Wandzellen an der Eingangswand geben den Blick auf die tatsächliche Flurgeometrie mit Zimmernummern und synchronisierten Gästen frei. Die vorhandenen Schadens-IDs und Spielstände bleiben unverändert. Der Flur ist jetzt 132 m lang, damit die 10 m breiten Hotelzimmer räumlich zu den Türen passen.

Die Zimmer sind spiegelbildlich in Paaren angeordnet (101/102, 103/104 usw.), damit jedes Zimmer sein bestehendes Außenfenster behält. Die bisherige rechte massive Wand (surface_6) ist die gemeinsame Trennwand. Wird eine Zelle vollständig entfernt, erscheint dahinter der Nachbarraum mit dessen gespeicherter Möbelanordnung, sichtbaren Möbel-/Dekorschäden, Licht- und Vorhangzustand. Ist das Nachbarzimmer nicht vergeben, wird ein leerer Raum gezeigt. Die Außenwände behalten den Außenblick. Die Wand selbst begrenzt die Sicht; Reparieren schließt sie wieder.

Die Nachbaransicht ist rein visuell. Die API ermittelt das zugeordnete Zimmer serverseitig und liefert erst nach einer tatsächlichen Öffnung der eigenen Trennwand die begrenzten Einrichtungsdaten. Sie überträgt keine Kontaktdaten, Anmeldedaten, Spielerpositionen im privaten Raum, Fortschritte oder Trefferhistorie. Andere Räume können weder betreten noch verändert werden; die Beschädigung wirkt noch nicht auf die Gegenseite der Trennwand. Beim Flurwechsel bleibt der bestehende Türübergang per E erhalten. Zimmernummern und Konten werden nicht neu vergeben.

## Neu in 0.11.0 – Benutzerkonten und Charakter-Editor

Beim Start registriert man sich mit einem eindeutigen Spitznamen, einer E-Mail-Adresse und einem Passwort (mindestens zehn Zeichen). Danach erfolgt die Anmeldung mit E-Mail und Passwort. Eine gültige alte Gast-Sitzung im selben Browser übernimmt das bisherige persönliche Zimmer bei der ersten Registrierung; nach der Übernahme ist das Zimmer nur über das neue Konto erreichbar. Alte Spielstände und Fotos bleiben gespeichert. Ohne das ursprüngliche Gast-Cookie kann eine frühere Gast-Identität nicht automatisch zugeordnet werden.

Jedes Konto erhält eine feste Zimmernummer zwischen 101 und 124. Die Türschilder zeigen den Spitznamen auch bei abwesenden Gästen. Maximal 24 registrierte Konten pro Hotel in dieser Version; zusätzliche Etagen sind noch nicht implementiert. Andere Spieler erhalten nur Spitznamen, Zimmernummer, Charakterauswahl und Flurpositionen, keine E-Mail-Adressen, Passwortdaten oder privaten Zimmerstände.

Der Character Studio bietet eine drehbare Live-3D-Vorschau mit 14 Auswahlkategorien (Körperform, Größe, Gesicht, Haut, Frisur, Haarfarbe, Augen, Oberteil/Farbe, Hose/Farbe, Schuhe, Bart und Brille). Das lokal erzeugte stilisierte Menschenmodell hat geformte Oberflächen, einzelne Gesichtselemente, Kleidung und bewegliche Gelenke. Der gleiche gespeicherte Charakter erscheint im Flur und in der Third-Person-Ansicht. Änderungen sind im Zimmer über Smartphone → Einstellungen → Charakter gestalten möglich. Es handelt sich um den ersten eigenen modularen Avatar-Satz, nicht um importierte Sims-Modelle oder eine fertige professionelle Skinning-/Animationsbibliothek.

Kontodaten liegen in zusätzlichen SQLite-Tabellen. Passwörter werden mit PBKDF2-HMAC-SHA256, 600.000 Iterationen und individuellem Salt gespeichert; separate HttpOnly/SameSite=Strict-Sitzungscookies laufen nach 30 Tagen ab. Anmeldeversuche sind begrenzt. Für den Betrieb mit echten Zugangsdaten HTTPS über den vertrauenswürdigen Reverse Proxy verwenden (X-Forwarded-Proto: https); unverschlüsseltes HTTP ist nur für lokale Entwicklungs-/Testumgebungen vorgesehen. E-Mail-Bestätigung, Passwort-Zurücksetzen und Kontoverwaltung sind noch nicht implementiert. Kein externer Avatar- oder Login-Dienst erforderlich.

## Historisch: 0.10.0 – Gemeinsamer Hotelflur (Zimmervergabe ab 0.11.0 ersetzt)

Mit E an der Zimmertür (Touch: Aktionstaste) wechselst du in einen 42 m langen, 3,6 m breiten, gemeinsam genutzten Hotelkorridor mit 24 Türen, Teppich, Leuchten und Zimmernummern. Alle Gäste desselben Serverprozesses im Flur sehen einander als bewegte 3D-Avatare. Deine für den aktuellen Flurbesuch zugewiesene Tür ist grün markiert. E an dieser Tür bringt dich zurück in deinen bestehenden privaten Raum. Fremde Türen sind nicht betretbar. Die beiden Bereiche sind getrennte Szenen mit einem Übergang an der Tür, noch keine nahtlos zusammenhängende Hotelarchitektur. Zimmernummern werden für jeden Flurbesuch vergeben, nicht dauerhaft gebunden.

Der Flur ist ein unbewaffneter Begegnungsbereich; Möbel, Schäden und Aktionen aus dem eigenen Zimmer bleiben dort privat. Der erste Mehrspielermodus nutzt authentifizierte bestehende Spielersitzungen und HTTP-Positionsabgleich viermal pro Sekunde; die Avatare werden zwischen Aktualisierungen interpoliert. Maximal 24 gleichzeitige Flurgäste pro Serverprozess, keine Veröffentlichung von Anmeldeinformationen oder privaten Raumdaten. Nach 15 Sekunden ohne gültiges Positionssignal verfällt die Präsenz. Bei Verbindungsabbruch kehrt der Client in sein Zimmer zurück. Dies ist ein lokaler/LAN-Prototyp ohne Chat, echte Avatar-Konten, Kollisionsphysik zwischen Gästen oder vollständigen Cheatschutz. Die bestehenden Cookie-Identitäten und privaten SQLite-Spielstände werden nicht migriert oder gelöscht.

**Test:** Auf zwei verschiedenen Geräten oder Browserprofilen dieselbe Serveradresse öffnen, das Spiel betreten, die Zimmertüren anvisieren und E drücken. Beide Gäste müssen im selben Korridor sichtbar sein. Die eigenen Zimmer bleiben unabhängig. Ohne persönliche Sitzungen ist der gemeinsame Flur nicht verfügbar.

## Neu in 0.9.6 – Zimmerleben und Steuerung

Am Sofa setzt sich der Spieler mit E hin, am Bett legt er sich mit E hin. Die Kamera wird an die tatsächliche Möbelposition und -drehung angepasst; E steht wieder auf, F im Bett schaltet zwischen Ruhen und Schlafen um (E weckt ebenfalls auf). Der Schlafmodus verdunkelt die Ansicht; es gibt noch keinen simulierten Tagesablauf oder Schlafwerte. Sitz- und Liegepositionen sind lokale First-Person-Zustände, keine Avatar-Skelettanimationen. G nimmt Sofa/Bett stattdessen auf. Der separate Teppich ist mit E beweglich, mit Q/F drehbar, bleibt flach und darf unter Möbeln liegen. Platzierung und Drehung werden wie bisher gespeichert.

Mausrad: Unbewaffnet / Pistole / Gewehr / M16 zyklisch auswählen. Rechtsklick beim Gewehr schaltet eine virtuelle Zoomansicht ein/aus; beim Wechsel der Ansicht, Waffe oder bei Öffnen eines Menüs wird sie beendet. Auf Touch-Geräten stehen kontextabhängige Tasten zur Verfügung. Sitz-/Liegeaktionen und die Zoomansicht sind im Desktop-/Touch-Modus verfügbar; VR bleibt separat. Bestehende Spielstände werden nicht gelöscht.

## Neu in 0.9.5 – Vorhänge und Objektaktionen

Die Vorhänge lassen sich mit E (Touch: kontextabhängige Aktionstaste) öffnen und schließen, wenn Vorhang oder Fenster in Reichweite anvisiert werden. Beide Stoffbahnen bewegen sich animiert auf der Schiene; die direkte Fensterausleuchtung passt sich an. Der Zustand wird separat je persönlichem Zimmer gespeichert. Die neue dezente Anzeige unter dem Fadenkreuz zeigt Objektname und tatsächlich verfügbare Aktionen, einschließlich Aufheben, Abstellen, Drehen, Licht und Reparatur bei Schäden. Die Tür bleibt bis zur Welterweiterung geschlossen. Im WebXR-Modus kann der Controller bei abgelegter Testwaffe Vorhang und Lichtschalter bedienen; die neue HUD-Anzeige gilt für Desktop und Touch.

## Neu in 0.9.4 – Wandabschluss an der Tür

Die beiden Wandstücke neben der Tür verwenden jetzt exakt das gleiche glatte Hotelwandmaterial wie der angrenzende Raum. Die Sockelleisten reichen bis zur Türzarge. Türmodell, Öffnungsmechanik, Raumabmessungen und Spielstände bleiben unverändert.

## Neu in 0.9.3 – Realistischere Hotelmaterialien und Möbel

Die Wände und Decke nutzen glatte, matte Hotelanstriche statt ungleichmäßiger Putz-/Betonmaps. Drei kleine Farbtexturen (Tapete, Teppich, goldgelber Stoff) wurden aus der bereitgestellten Fotovorlage ausgeschnitten, farblich korrigiert und gekachelt; die vorhandenen fotografischen Normal-/Rauheitsmaps sorgen für feinere Gewebedetails. Die Möbel besitzen weichere, dichter modellierte Polster, Nähte und eine über die Matratzenkante fallende Bettdecke. Die indirekte Beleuchtung und Fensterschatten sind überarbeitet.

Optionales Stuhlmodell: [SheenChair](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea/Models/SheenChair), © 2020 Wayfair, LLC / Eric Chadwick, CC0 1.0. Das Modell wird nur während des Builds geladen und lokal ausgeliefert, auf Senfgelb abgestimmt und in die vorhandene Kollisionsgröße eingepasst. Bei Fehler bleibt das lokale Polstermodell verfügbar.

Unter Meine Welt → Hotelanordnung wiederherstellen können gespeicherte Möbelpositionen und Drehungen nach Bestätigung zurückgesetzt werden. Andere Spielstände, Schäden und Fortschritt bleiben unverändert. Das bestehende Raumgerüst bleibt erhalten; die Fototexturen sind keine metrisch kalibrierten Materialscans. Eine echte Grafikabnahme ist erforderlich.

## Neu in 0.9.2 – Hotelzimmer

Das Startzimmer ist nach der Hotelzimmer-Bildvorlage neu gestaltet: vertikal strukturierte dunkle Akzentwand, schwarzes gepolstertes Doppelbett, weiße Satinbettwäsche, senfgelber Bettläufer, Kissen und gefaltete Handtücher, offene Garderobe mit Fernseher, Nachttisch mit Telefon, Minibarregal, Schreibtisch und goldgelber Stuhl. Bodenbelag, Vorhänge, reale Beleuchtung und ein modelliertes Fenstergeländer ergänzen die Einrichtung. Die neuen Möbel sind echte lokale 3D-Geometrie; der bisherige fotografische Ausblick bleibt erhalten.

Das vorhandene 10 × 10 m Raumgerüst, die Tür, das Fenster, Objekt- und Schadens-IDs sowie die bisherigen Kollisionsabmessungen bleiben aus Kompatibilitätsgründen erhalten. Neue Standardpositionen liegen in `web/engine/hotel_layout.json`; Server und Client verwenden dieselbe Quelle. Bereits ausdrücklich gespeicherte Möbelpositionen werden nicht überschrieben und können deshalb vom neuen Standardarrangement abweichen. Maße und verdeckte Ansichten sind anhand der Fotovorlage angenähert, keine Vermessung. Die App „Meine Welt“ bleibt erhalten.

## Neu in 0.7.5

- Die KTX2/Basis-Texturen der optionalen Tevy-Tuer werden beim Docker-Build in eingebettete PNG-Texturen konvertiert. Meshopt-Geometrie und Materialzuordnung bleiben erhalten. Die Browser-CSP bleibt unveraendert; kein `unsafe-eval`.
- Die optionale Tuer nutzt einen separaten Lademanager und ein Zeitlimit von acht Sekunden. Bei Download-, Dekodierungs- oder Ladefehlern bleibt die lokale modellierte Tuer aktiv. Neue Asset-Dateinamen verhindern die Wiederverwendung der alten komprimierten GLBs aus dem Browsercache.
- Keine Aenderungen an Host-Updater, SQLite, Scanauftraegen oder HTTPS-Konfiguration erforderlich. Bei blockiertem Spielstart das System-Update im Startmenue verwenden.

## Neu in 0.7.4

- E / Touch-Interaktion: Lichtschalter an der freien Wand rechts neben der Tuer anvisieren. Decken- und Nachttischbeleuchtung schalten gemeinsam; Tageslicht bleibt aktiv. Der Lichtzustand bleibt pro persoenlichem Raum gespeichert.
- Kiste, Tisch, Stuhl, Sofa oder Couchtisch aus kurzer Distanz anvisieren, E zum Aufheben, bewegen, E zum Abstellen auf freier Bodenflaeche. Die Waffe wird abgelegt. Bei blockiertem Stellplatz weiter bewegen. Die Position nach ausdruecklichem Abstellen wird persistent; durch andere Physikinteraktionen verursachte spontane Bewegungen sind weiterhin lokal. Ab v0.7.6 sind auch Bett und Schrank beweglich. Q/F bzw. die beiden Touch-Drehbuttons drehen den gehaltenen Gegenstand in 90°-Schritten. Position und Drehung werden erst beim Abstellen gespeichert; Bett und Schrank stehen danach stabil. Fenster und Nachttisch bleiben statisch.
- Meshopt- und KTX2-Decoder fuer die komprimierte Originaltuer, lokal aus dem gepinnten Three.js-Paket. Schmale Tuerumrandung, buendige seitliche Wandflaechen und versetzter Lichtschalter; modellierter Ersatz bleibt bei nicht ladbaren Originalassets. Scanportal bleibt gesperrt bis zur bisherigen Freigabe.
- stop.sh und Wiederverwendung bestehender Docker-Images; Host-Hotfix siehe unten.

## Neu in 0.7.2

- Docker normalisiert die Rechte der Programmdateien und Grafikassets innerhalb des Images (auch bei `sudo` und `umask 077`). Der Server bleibt `appuser`; Programmdateien sind fuer ihn nicht beschreibbar.
- Ein Build-Test prueft Lesbarkeit, Schreibschutz und Datenverzeichnis mit dem tatsaechlichen Runtime-Benutzer und importiert Server und Worker. Der isolierte Starttest bleibt aktiv.
- Update normal ueber das Smartphone ausloesen. Bestehende Daten-Volumes, lokale Schluessel und Host-Updater bleiben unveraendert. Die komprimierte Originaltuer nutzt weiterhin den lokalen Ersatz.

## Neu in 0.7.1

- Lokal erzeugte Spielgeräusche (Schuss, Nachladen, Treffer, Tür, Smartphone), Web Audio mit Lautstärkeregelung, räumlichen Treffergeräuschen und kurzem Raumhall. Kein Mikrofon und keine externe Audio-API.
- Virtuelles Smartphone mit Glasrahmen, Statusleiste, App-Raster und funktionierenden Welt-, Inventar-, Audio- und System-Menüs. Die Statussymbole sind reine Spielgrafik.
- Optionale CC0-Kassettentür von tevy (GLB v1, LOD0/1) mit lokalem Ersatzmodell. Bestehende Scan-Freigabe und Spielstände bleiben unverändert. Die Originaldatei wird beim Build heruntergeladen, die Eignung zur Darstellung zusätzlich im Client geprüft. Im freigeschalteten Legacy-Testbereich wird die lokale offene Tür verwendet.
- Update via System-App im Smartphone; keine Änderungen am Host-Updater.

## Weltentwicklung ab v0.9.1

Die experimentelle Kamera-, Foto-, GPS- und Panoramaerfassung wurde aus dem normalen Spielbetrieb entfernt. Die bisherigen Quelltexte und Aufnahmen bleiben als Archiv erhalten; die früheren Scanner-Seiten und APIs sind nicht mehr erreichbar. Persönliche Spieleridentitäten, Starträume, Möbelpositionen und Schäden bleiben erhalten. Die weitere Welt wird aus modellierten und texturierten 3D-Objekten aufgebaut. Die Smartphone-App „Meine Welt“ bleibt als Einstieg für die spätere Verwaltung und das Nachladen eigener 3D-Welten erhalten; der Weltimport selbst ist noch nicht implementiert.

## Start, Stopp und Image-Verwaltung (0.7.4)

Die neuen Host-Skripte sind Teil des GitHub-Projekts. Bei einer vorhandenen Installation mit Ingame-Updater muessen `start.sh`, `stop.sh`, `scripts/host_updater.py`, `scripts/host_cleanup.py` und `scripts/stop_host.py` einmalig im **urspruenglichen Installationsordner** aktualisiert werden. Der Ingame-Updater ersetzt die Host-Dateien bewusst nicht. Die vorhandenen `scripts/start_guard.py`, `scripts/restart_updater.py` und `updater_api.py` werden weiterverwendet. Host-Hotfix siehe `docs/HOST-LIFECYCLE.md`.

```sh
./stop.sh                 # kontrolliert beenden und alte Update-Images bereinigen
./start.sh                # vorhandenes Image starten; nur bei fehlendem Image bauen
./start.sh --build        # gewuenschter Neu-Build (z.B. nach manueller Quellcode-Aenderung)
./stop.sh --keep-images   # nur stoppen
```

Bei einer mit sudo gestarteten Linux-Installation dieselben Befehle mit sudo ausfuehren. Der Stopp verwendet Python 3 auf dem Host und dieselben Sperren wie der Updater. Ein aktiver Build, Containerwechsel oder Rollback wird nicht unterbrochen. Der Host-Updater wird beendet, ausstehende Requests werden verworfen, Spiel- und HTTPS-Container werden gestoppt. Keine Volumes oder Spielstaende werden geloescht. Nicht mehr benoetigte Second-Live-Update-Tags werden nach erfolgreichem Update und beim Stopp gezielt ohne force entfernt; laufende und gestoppte Container-Images, aktive Version und letztes Rollback bleiben erhalten. Keine globale Bereinigung von Docker/BuildKit, keine Loeschung der Release-Checkouts. Bei nicht eindeutig zuordenbaren Containern oder offenem Wechsel-Journal bleibt die Bereinigung aus.

## Schnellstart

Voraussetzungen: Docker Engine oder Docker Desktop mit Compose v2 und `up --wait-timeout`, Internet für den Erstbuild, WebGL 2. Für den Auto-Updater zusätzlich Python 3 (mindestens 3.10) und Git **auf dem Docker-Host** (Linux/macOS).

```sh
git clone https://github.com/MTSmash-TMP-Networks/Second-Live-Genesis.git
cd Second-Live-Genesis
chmod +x start.sh
./start.sh
```

Die `.env` und ein zufälliger optionaler Spielschlüssel werden automatisch angelegt. Der Update-Administrator wird lokal als Konto konfiguriert und aktiviert. Vorhandene Schlüssel, Port, HTTPS-Einstellungen und Compose-Projektname bleiben unverändert. Das Spiel ist unter `http://localhost:8765` bzw. `http://SERVER-IP:8765` im WLAN erreichbar. `start.sh --lan` öffnet eine bestehende Loopback-Bindung. Docker und Firewall werden nicht automatisch installiert oder verändert. Bei nicht interaktivem Start stehen die Schlüssel nur in `.env`.

**Update von älteren ZIP-Versionen:** Dateien in den bisherigen Projektordner kopieren, `.env` und Docker-Volume unverändert lassen; `chmod +x start.sh stop.sh && ./start.sh --build` (ohne aktive Ingame-Update-Konfiguration). Ordnername/Compose-Projektname beibehalten, damit das existierende Datenvolume verwendet wird. Nicht `docker compose down -v` ausführen.

## Spielwelt und archivierte Aufnahmeexperimente

Das Spiel lädt weiterhin die persönliche Welt anhand der vorhandenen Spieler-Cookies. Die Tür bleibt bis zur Welterweiterung geschlossen, sofern sie nicht bereits in einem alten Spielstand geöffnet wurde. Keine Kamera- oder GPS-Freigabe ist erforderlich. Der Spielcontainer startet keinen Rekonstruktionsworker mehr und enthält keine COLMAP-, ONNX- oder OpenCV-Abhängigkeiten. Alte Scan-Daten werden weder migriert noch gelöscht.

Die frühere Rekonstruktionsentwicklung ist in [World Capture CPU](docs/WORLD-CAPTURE-CPU.md), [DA3](docs/DA3.md) und [Panorama](docs/PANORAMA.md) historisch dokumentiert. Ein früher manuell gestarteter DA3-Sidecar ist vom Ingame-Updater unabhängig; er kann auf dem Host separat mit `docker stop CONTAINERNAME` gestoppt werden. Modellcache und Fotos bleiben erhalten.

## System-Update direkt im Spiel

Mit dem lokal aktivierten Admin-Konto anmelden und im Startbildschirm oder virtuellen Smartphone (`P` bzw. Handy-Button) **System-Update** öffnen. Der Status wird automatisch angezeigt. „Auf Updates prüfen“, „Update installieren“ und nach Erfolg „Spiel neu laden“ wählen. Andere Konten sehen die App nicht und erhalten serverseitig keinen Zugriff. Die Anzeige vergleicht die installierte Git-Revision mit `main` (nicht nur Versionsnummern oder Releases). Lokale ZIP-Builds werden als `local` erkannt; beim ersten Update wird der identifizierte GitHub-Commit installiert.

- Der separate Host-Prozess wird durch `start.sh` gestartet und bleibt aktiv, auch wenn der Spielcontainer neu startet. Nach einem Host-Neustart `./start.sh` ausführen. Ohne Python/Git kann das Spiel gestartet werden, der Updater bleibt jedoch offline.
- Das Update baut nur den Spielcontainer aus dem geprüften Commit in `.sl-update/releases/`. Erst nach erfolgreichem Build wird der bestehende Dienst ersetzt. Healthcheck und Image-Revision müssen stimmen. Bei Fehlern vor dem Wechsel bleibt das alte Image aktiv; bei fehlgeschlagenem Wechsel versucht der Agent den Rollback zum alten Image. Der nächste Agentstart bzw. `start.sh` kann ein unterbrochenes Wechsel-Journal konservativ zurückrollen.
- `.env`, Compose-Projekt, Port, HTTPS-Proxy und Datenvolume bleiben unverändert. Lokale optionale Waffenfotos werden aus dem Installationsordner übernommen. Der Updater ersetzt die App (Python-Server, Web-Client, Renderer, Assets) und **nicht** die Host-Startskripte, den Updater-Prozess selbst oder die stabile Compose-Infrastruktur. Änderungen an diesen Bestandteilen werden bewusst einmalig manuell eingespielt. `UPDATE_PROTOCOL=1` ist der Kompatibilitätsvertrag; inkompatible Veröffentlichungen werden abgelehnt.
- GitHub `main` ist eine **vertrauenswürdige Softwarequelle**. Nur vertrauenswürdige Maintainer dürfen dort Änderungen zusammenführen. Das ist kein kryptografisch signiertes Release-System. Der Spielcontainer erhält keinen Docker-Socket und keinen Zugriff auf das Host-Dateisystem außerhalb der begrenzten Auftrags-/Statusbrücke. Die Brücke kann nur Check und Install des bestätigten Commits auslösen, keine freien Befehle oder URLs.
- Seit 0.6.5 wird das gebaute Image vor dem Wechsel in einem isolierten Testcontainer (ohne Produktionsdaten, Netzwerk und veröffentlichte Ports) gestartet. Danach werden exakte Image-ID, Revision und Docker-Health separat geprüft. Fehler werden vor dem Rollback gesichert. Für eine bestehende Installation: die Hostdateien `scripts/host_updater.py` und `scripts/restart_updater.py` aktualisieren und `python3 scripts/restart_updater.py` im bisherigen Projektordner ausführen, erst nach Ende des laufenden Updates/Rollbacks. Kein Container-Neubau hierfür erforderlich.
- Logs auf dem Host: `tail -n 120 .sl-update/build.log .sl-update/agent.log`; zusätzlich `.sl-update/diagnostics.log` ab 0.6.5. Die vorigen Build-/Diagnoselogs werden als `*.previous.log` aufbewahrt. Der Logordner enthält keine öffentlichen Download-Links. Wenn die Statusanzeige offline ist, `./start.sh` auf dem Host wiederholen; `start.sh` erkennt parallele Updates und verweigert den konkurrierenden Start. Diagnose: `docker compose ps`.
- Beim Update bleiben gespeicherte Daten unverändert im Volume. Ein Image-Rollback macht keine zukünftigen inkompatiblen DB-Migrationen rückgängig. Vor größeren Updates Daten sichern. Ab Host-Updater 0.7.4 werden alte, eindeutig zugeordnete, nicht mehr benoetigte Update-Image-Tags nach erfolgreichem Wechsel gezielt entfernt. Release-Checkouts und globaler Build-Cache bleiben erhalten; Speicherverbrauch am Host beobachten.

## Desktop / Smartphone / VR

WASD + Maus bewegen/blicken, Leertaste springen, `E` greifen/abstellen bzw. Tür, `Q`/`F` gehaltenes Möbel links/rechts um 90° drehen, `R` reparieren, `V` Ansicht, `P` Smartphone, `I` Inventar, `1`/`2`/`3` Testobjekt auswählen, `0` ablegen, Linksklick virtueller Treffer, `T` Nachladen. Touch hat einen Nachladebutton. Das lokale Spielmagazin ist ein frei gewählter Spielwert; Treffer und HP werden wie zuvor auf dem Server verarbeitet. Am Handy gibt es einen Joystick, Touch-Blicksteuerung und Aktionsbuttons. Automatische Grafikprofile 1K/HD; vor Spielstart wählbar. Der Startraum nutzt modellierte Geometrie und echte PBR-Fotomaterialien; Fenster, zusammenhängende Stoff-Meshes und optional fotografische Außenansicht sind in v0.6.1 implementiert. Ab v0.6.4 ersetzen die optionalen Originalmodelle Vintage Day Bed und Painted Wooden Nightstand die lokale Schlafzonen-Geometrie vollständig, wenn verfügbar. Alternativ: weiche Kissen, gewellte Decke, textilbezogene Polster, Nachttisch und detaillierte Stofflampe. Kollisionsvolumen für Bett und Nachttisch bleiben vereinfachte Quader; der Nachttisch bleibt statisch, das Bett ist ab v0.7.6 beweglich. Die überlappenden alten Raum-Quader und Teppiche wurden entfernt. Die virtuellen Testobjekte laden ab v0.6.6 die fototexturierten Poly-Haven-Spielmodelle, sofern eine einzelne zusammenhängende Darstellungsgruppe isoliert werden kann. Lose oder räumlich getrennte Modellgruppen werden verworfen; bei Lade-/Validierungsfehlern bleiben lokale Ersatzmodelle verfügbar. Die tatsächliche Quelle wird im Inventar angezeigt. Visuelle Lichtimpulse, Leuchtspuren, Trefferpartikel und räumliche Hülsen mit vereinfachtem Bodenkontakt sind rein kosmetische Effekte, keine reale Ballistik. Die Nachladeanimation ist lokal, nicht persistent. Rapier simuliert Starrkörper. HP, Freischaltung und Oberflächentreffer werden serverseitig in SQLite gespeichert; Bewegungen und Trümmer bleiben lokal. Die Treffer werden mittels Three.js-Raycaster auf sichtbare Meshes projiziert (DecalGeometry), relativ zur jeweiligen Objektwurzel gespeichert und bewegen sich beim Verschieben mit. Ab 0.6.8 verwenden die elf Hauptflächen (neun Wandabschnitte, Boden und Decke) eine deterministische, unregelmäßige Voronoi-Zerlegung. Die bisherigen Zell-IDs bleiben erhalten, damit vorhandene Schadensstufen und Öffnungen weiterbestehen; deren Kontur kann sich bei der Migration ändern. Die sichtbaren Bruchflächen und die verschweißten statischen Rapier-Dreiecksnetze entstehen aus derselben Polygongeometrie. Intakte Flächen bleiben einfache Boxen. Bodenöffnungen entfernen die echte Oberfläche und deren Kollisionskörper; die Spielfigur kann in den tieferen, sichtbaren Sicherheitsuntergrund sinken. Die provisorische Fundamentfläche und die Scanner-Tür bleiben als Entwicklungsgrenzen unzerstörbar. Alle sechs bisherigen beweglichen Schadensobjekte bleiben erhalten. Bett, Nachttisch, Lampe, Teppich, Schrank, Fensterrahmen, Vorhänge, Heizkörper, Bild, Leisten, Schalter und andere kleine registrierte Einrichtungen erhalten vier persistente Schadensstufen und werden bei vollständigem Schaden als Objektgruppe entfernt. Gegebenenfalls werden auch ihre statischen Collider deaktiviert. Reparatur stellt sie wieder her. Diese Möbel werden nicht intern in einzelne Bruchzellen zerlegt. Lokale begrenzte Trümmer werden nicht persistent gespeichert. Die Raumgrenze für den Spieler und Scanner-Freischaltung bleiben absichtlich bestehen; kein Durchlaufen ins unerschlossene Nichts. Keine Gebäudestatik oder reale Material-/Waffensimulation. R bzw. der Touch-Reparaturbutton repariert die gewählte Raumfläche einschließlich Wandöffnungen, auch wenn man auf eine Öffnung zielt; normale Reichweiten- und Sichtprüfung bleiben bestehen. Beim zerstörten Objekt bleiben die gespeicherten Markierungen unsichtbar, bis das Objekt repariert und die Markierungen gelöscht werden. Maximal 64 Markierungen pro Ziel und 384 im Raum; vorhandene Markierungen werden nicht automatisch entfernt. Alte Spielstände werden additiv migriert. Trefferdaten werden im Prototyp vom Client gemeldet, nicht durch einen autoritativen Multiplayer-Server validiert.

HTTPS ist für immersive WebXR-Sessions auf LAN-Geräten nötig:

```sh
./start.sh --https --lan-ip 192.168.3.100 # Beispiel durch tatsächliche IP ersetzen
```

`https://SERVER-IP:8443` öffnen. Das exportierte öffentliche `second-live-ca.crt` einmalig auf dem Testgerät installieren und als vertrauenswürdig markieren. Niemals private CA-Schlüssel übertragen. Für öffentliches Hosting reguläre TLS-Zertifikate verwenden. VR-Button erscheint erst bei WebXR-Fähigkeit; nach Login starten. Controller, Kopfbewegung und Snap-Turn sind als Prototyp integriert, **nicht auf realer Quest-Hardware geprüft**. Keine öffentliche Router-Portweiterleitung für diesen Entwicklungsstand; gemeinsame Spiel-/Admin-Schlüssel ersetzen noch keine Nutzerverwaltung.

## Assets

Docker lädt benötigte CC0-Raumassets von Poly Haven und gepinnte npm-Bibliotheken. Die Original-Raumdateien sind nicht im Quellcode enthalten; die beiden MIT-WebXR-Handmodelle sind im GitHub-Repository versioniert. Pflichtdateien werden auf Größe/MD5 geprüft, optionale Bilder und Modelle dürfen ausfallen. Wikimedia-429 wird ohne Wiederholungssturm behandelt. Inventarvorschauen werden aus den geladenen 3D-Modellen im vorhandenen Renderer erzeugt; Fotos sind nur ein optionaler Ersatz. Die bisher prozeduralen Hände wurden durch die beiden Original-GLBs generic-hand aus dem WebXR Input Profiles Assets-Paket (MIT) ersetzt. Sie enthalten jeweils 25 Skelettgelenke, aber keine fotografischen Hauttexturen. Die Posen sind für die visuelle Avatar-Darstellung angepasste Spielposen. Dateien werden aus optional-hands/ übernommen oder aus der gepinnten Upstream-Revision geladen und anhand der Git-Blob-Prüfsummen geprüft. Fehlen oder scheitern die Modelle, werden die betreffenden Hände ausgeblendet, statt die alten fehlerhaften Formen anzuzeigen. Desktop-/Touch-Handansicht und VR-Tracking sind getrennte Funktionen; echtes Handtracking ist noch nicht integriert. Externe Original-Spielmodelle werden auf eine räumlich zusammenhängende Darstellungsgruppe gefiltert; die bisherige lokale Geometrie bleibt als Fallback erhalten. Die tatsächlichen Originaldateien und deren visuelle Isolation müssen im Spiel geprüft werden. Neue optionale Möbel werden in einer separaten Docker-Stufe geladen; ein Ausfall verhindert den Spielstart nicht. Details: [ASSETS.md](ASSETS.md). Der Browser lädt alles lokal vom eigenen Server.

## Daten und Migration

SQLite, Scans und Objektzustände liegen im Compose-Volume `second_live_data` (mit Compose-Projektpräfix). Bei gestopptem Dienst sichern:

```sh
docker compose stop second-live
docker compose run --rm --no-deps -T second-live tar -C /app/data -czf - . > second-live-data.tar.gz
docker compose start second-live
```

Auf Zielserver Projekt und `.env` sicher kopieren, Daten in das richtige Volume zurückspielen und `./start.sh` starten. `.sl-update` ist installationsspezifisch (absolute Pfade), daher beim Serverumzug nicht blind übernehmen; den gewünschten GitHub-Commit als neuen Checkout nutzen. Private Fotos und Zugangsdaten nicht in GitHub hochladen.

## Entwicklung

- [Konzept](docs/CONCEPT.md) · [Architektur](docs/ARCHITECTURE.md) · [Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md)
- `python3 -m unittest discover -s tests -v`
- `node tests/test_client.mjs && node tests/test_optional_renderer.mjs && node tests/test_wall_layout.mjs && node tests/test_hand_mesh.mjs`
- Rapier-WASM-Test, Three.js-Mesh-/VFX-Smoke-Test und Original-GLB-Skeletttest im Docker-Build; echte Browser-/Docker-/VR-Abnahme bleibt separat erforderlich.
- [TESTBERICHT.txt](TESTBERICHT.txt) beschreibt die tatsächlich ausgeführten Tests.

### v0.6.9: Gastspiel, Inventar und Handpose

Beim Spielstart ist standardmäßig kein Spielschlüssel mehr notwendig. Alle Geräte, die den Server erreichen, können die gemeinsame persistente Testwelt verändern. Das ist nur für ein vertrauenswürdiges LAN gedacht. Seit 0.11.2 erfolgt die System-Update-Autorisierung ausschließlich über das lokal aktivierte Admin-Konto; die alte separate Schlüsselabfrage ist entfallen. `SECOND_LIVE_GUEST_GAME=0` **im Container-Environment** stellt die ursprüngliche Spielschlüssel-Abfrage wieder her (für den aktuellen Compose-Stand kann ein Override genutzt werden). Öffentliche Bereitstellung benötigt weiterhin Benutzerkonten und Rechte.

Taste `3` oder die dritte Inventarkarte wählt das M16-Spielmodell. Auf Desktop die linke Maustaste, auf Mobilgeräten die Feuer-Schaltfläche gedrückt halten; Loslassen, Fokusverlust, Menüwechsel, Waffenwechsel oder Pointer-Cancel beenden das Dauerfeuer. Spielwerte und Effekte sind fiktiv; Schäden laufen über die bestehende serverseitige Schadenslogik. Im VR-Modus bleibt die bisherige Einzelaktion erhalten. Der Importer bevorzugt das texturierte CC-BY-Spielmodell von Osmic, mit Namensnennung im Inventar, und versucht bei Fehlern ein CC0-OBJ. Beide Quellen werden geprüft und lokal serviert; bei Ausfall nutzt das Spiel eine stilisierte lokale Darstellung. Die importierten WebXR-Hände werden jetzt an den tatsächlich sichtbaren Mesh-Kontaktpunkten ausgerichtet, mit korrigiertem Finger-/Daumenbogen und daran ausgerichteten Ärmeln. Eine visuelle Abnahme mit den echten Modellen steht noch aus.


### Eigene 3D-Modelle im Hotelzimmer

Im virtuellen Smartphone unter **3D-Modelle** können angemeldete Spieler statische GLB-Gegenstände importieren und dauerhaft im privaten Zimmer platzieren. Geeignete Quellen und Exporthinweise: [Room Model Import](docs/ROOM-MODELS.md). Ein Echtzeitspiegel zeigt den Raum und den eigenen Charakter.

## Hotel-TV (experimentell)

Im Hotelzimmer auf den Fernseher bzw. das TV-Lowboard schauen und E drücken (Touch: Fernseher). G hebt das Möbel weiterhin auf. Der offizielle YouTube-Player öffnet sich erst nach ausdrücklicher Bestätigung. Ausschalten oder Tab-Wechsel entfernt den iframe vollständig; keine externe Anfrage im normalen Spielbetrieb. Ohne eigene Medienquelle spielt der 3D-Fernseher auf seiner UV-gemappten Original-Bildschirmfläche ein frei verfügbares NASA-Video (Aufzeichnung in Dauerschleife, 240p) von Wikimedia Commons ab. Kein Live-Nachrichtensender; der Abruf erfolgt erst nach dem Einschalten direkt durch den Browser. Quelle: https://commons.wikimedia.org/wiki/File:Look_Back_at_Earth_with_NASA_Astronaut_Andrew_Morgan.webm

Betreiber können in der bestehenden `.env` die Variable `SECOND_LIVE_TV_YOUTUBE_ID` auf die elfstellige ID eines aktuell sendenden, für diesen Einsatz zulässigen und einbettbaren Videos setzen und den Container mit `docker compose up -d --force-recreate` neu erstellen (kein Image-Neubau nötig). Es wird keine beliebige URL akzeptiert, keine YouTube-Quelle extrahiert, kein Stream vom Spielserver weiterverteilt und kein fremder Player überdeckt. Der Streamanbieter bestimmt Verfügbarkeit, geografische Einschränkungen, Ton und Werbeeinblendungen. Eine permanente YouTube-Live-ID von ntv ist nicht bestätigt. Offizieller 24h-Stream: https://www.n-tv.de/mediathek/livestream/24-Stunden-ntv-Livestream-article9511936.html .

Der YouTube-Modus ist weiterhin ein separates Ansichtsfenster. Der direkte Videomodus hingegen verwendet die Original-Bildschirmfläche des Fernsehers. Für externe Live-Sender müssen Quelle, CORS und Nutzungsrechte geeignet sein.

### Optionaler 3D-Fernseher (nur freigegebene direkte Medienquelle)

`SECOND_LIVE_TV_MEDIA_URL` bezeichnet eine vom Betreiber freigegebene direkte HTTPS-Videoquelle, die der Browser nativ abspielen kann und die CORS für die Spiel-Origin erlaubt. Kein YouTube-Watch-Link, kein Stream-Extractor und kein serverseitiger Proxy. `SECOND_LIVE_TV_SCREEN` ist ein JSON-Array [x,y,z,breite,höhe,yaw] in Metern und Radiant relativ zum Fußpunkt des gefitteten TV-Modells; die Werte sind optional am Originalmodell zu messen. Ohne Rechteck wird die separate Original-Bildschirmfläche automatisch erkannt. Wenn die Medienquelle gültig ist, kann die 3D-Videoquelle ausdrücklich aktiviert werden. Das Bild folgt dem bewegbaren Modell; der Ton wird abhängig von der Spielerentfernung und der Audio-Einstellung geregelt. Bei Raumwechsel, Beschädigung bis HP 0, Aufheben, Tab-Wechsel oder erneutem E wird der Decoder vollständig beendet. Eine echte ntv-Quelle und deren kommerzielle Nutzungsfreigabe sind nicht Bestandteil dieses Patches. HLS/DASH ohne native Browser-Unterstützung erfordert einen separat geprüften Player.
