# Changelog

## 0.17.33

- Die Weltvorbereitung wiederholt Abrufe der Verzeichnisse und des Graspakets bei HTTP 502, 503 und 504 bis zu zweimal. Der Abbruch funktioniert auch während der Wartezeit.
- Möbel und Krankenhausmodule verwenden passende Einträge aus dem Hotelstart oder der Weltvorbereitung. Dateiname und Prüfsumme müssen zum Original passen. Fehlgeschlagene Ladevorgänge lassen sich beim nächsten Versuch in derselben Szene wiederholen.
- Hat die Hotelvorschau das installierte Gras verpasst, lädt der Welteintritt es nach. Bei einer fehlerhaften Paketlänge oder Prüfsumme fordert das Spiel frische Daten an. Eine Installation ohne privates Paket verwendet weiterhin den Standardboden.

## 0.17.32

- Die Seen spiegeln das Ufer auch jenseits der bisherigen Umschaltgrenze von 40 bzw. 42 Metern und im Performance-Profil. Beide Seen behalten ihre eigene Ufergeometrie und teilen sich bei gleichem Wasserspiegel eine Spiegelung mit 256 × 256 Pixeln.
- Die Spiegelkamera erfasst den sichtbaren Wasserbereich mit etwas Platz für Bewegung. Die Aufnahme wird frühestens nach 400 ms erneuert, im Performance-Profil nach 800 ms. Bei einer unterbrochenen Aufnahme versucht das Spiel es später erneut.
- WebGL-Tests prüfen die gespiegelten Ufer, Profilwechsel, Schwimmen, das Ausblenden eines Sees, die Wiederherstellung nach einer Störung und die Freigabe des gemeinsamen Speichers.

## 0.17.31

- Die Wiese läuft an Straßen, Wegen und befestigten Plätzen weich aus. Die Halme folgen der Fahrbahnschulter und den gerundeten Straßenverläufen. Haltestellen und Hafenpromenade bleiben ausgespart.
- Rollende Reifen drücken die Halme auch ohne Bremsen nieder. Der Radkontakt bestimmt den Verlauf der Spuren. Sprünge, Abschleppen und Positionssprünge unterbrechen die Spur.
- Die Halme erholen sich im Shader. Nur berührte Bereiche brauchen neue Spurdaten. Das vorhandene Graspaket, die Sichtweite und die Fahrzeugmodelle bleiben unverändert.

## 0.17.30

- Das Bauteam erschließt auch nach den ersten drei Projekten neue Grundstücke, nutzt Baulücken und legt Wohnstraßen sowie Stellplätze an. Bestehende Spielstände behalten ihre Grundstücke und Baufortschritte.
- Wohnhäuser können ein zusätzliches Zimmer mit Außeneingang, Bett und Regal erhalten. Zehn geprüfte Tevy-Originale bilden die Bauphasen vom Gerüst bis zum fertigen Anbau ab.
- Die Free World speichert Haushalte, Eltern, Nachwuchs, Auszüge und die Weitergabe von Wohnraum. Erwachsene Nachbarn führen Gespräche über aktuelle Familienereignisse. Zwei Pendlerpaare können gemeinsam zur Arbeit und wieder heimfahren.
- Die Handy-App Stadtleben zeigt Wohnbedarf, Bauphase, aktive Fahrgemeinschaften und Haushalte in der Nähe. Die Minikarte berücksichtigt die Anbauten.
- Die Grundstückssuche verteilt sich auf mehrere Simulationsschritte. Wohnstraßen werden abschnittsweise aktualisiert. Gleichzeitig sind bis zu zehn zusätzliche erwachsene Nachbarn aktiv.

## 0.17.29

- Sechs Tevy-Modelle ergänzen die vier Parks. Die vier neuen Bänke haben je zwei Sitzplätze. Pflanzgruppen, Bäume und Picknicktisch teilen sich Geometrien und reagieren auf Schäden und Reparaturen.
- Alle fünf Bushaltestellen erhalten ein gläsernes Wartehäuschen. Die Anzeigetafeln zeigen die tatsächlichen Halte und das nächste Ziel. Die Warteflächen bleiben frei von Gras. Die Hotelgäste steigen nacheinander ein.
- Das Kernkraftwerk Küste bekommt eine eigene Hafenzufahrt, einen befahrbaren Vorplatz und ein K auf der Minikarte. Gespeicherte Spielerbauten haben Vorrang. Die Anlage ist eine feste Außenkulisse mit einem auf rund 90 Meter skalierten Kühlturm.
- Der Build prüft Version, Länge, Dreieckszahl und SHA-256 der zehn neuen Originale. Der Client verwendet dieselben Modellgeometrien über die gesamte Sichtweite.
- Die Vegetationsmaske erfasst jetzt die gesamte östliche Hafenpromenade einschließlich der Randplatten und des Platzes für bewegte Halmspitzen. Die Betonkante zwischen Straße und Pflaster verdeckt den offenen Höhenversatz.
- Der Grafiktest prüft alle vier Grasreichweiten, Wildpflanzen, die gerenderte Pflastergeometrie, die Fuge zur Straße und die Grasdichte neben dem Gehweg.

## 0.17.28

- Polizei und Feuerwehr erhalten neue Wartebänke, Schreibtische, Empfangs- und Schrankmöbel. Die Feuerwehr zeigt zusätzlich Helme, Schutzkleidung, Stiefel und Schlauchrollen. Die feste Einrichtung nutzt pro Wache eine gebündelte Geometrie mit gemeinsam genutzten Oberflächen.
- Wohnmöbel, Sanitärkeramik, Küchen, Verkaufs- und Caféausstattung sowie das taktische Büro bekommen räumlich ausgearbeitete Details. Die bisherigen Interaktionspunkte und Kollisionsflächen bleiben erhalten.
- Parkbänke, Blumen, Haltestellen, Volleyballnetze und die vor Ort erzeugte Hafenausstattung erhalten feinere Formen und Materialien. Vorhandene importierte Modelle bleiben erhalten.
- Die Grafiktests prüfen zusätzlich die Abmessungen der Wohnmöbel, die Tiefe der Becken, die Ausstattung der Wachen, deren Grafikbudget und die Wiederherstellung nach Schäden.

## 0.17.27

- Beide Gewahrsamszellen erhalten geformte Edelstahlbecken mit Armaturen, neue Liegen mit textiler Bettwäsche, Fliesen, Bodenabläufe und detaillierte Sprechanlagen. Die Maße der Kollisionskörper und die Wege durch die Wache bleiben gleich.
- Die Zellen teilen sich ein Material und eine lokal erzeugte Textur. Die Grafikvorbereitung berücksichtigt beide Räume vor der ersten Fahrt. Pro sichtbarer Zelle und Ansicht kommt ein Zeichenaufruf hinzu.
- Der WebGL-Test prüft die Beckentiefe, zwei Augenpositionen mit 64 mm Abstand, das Grafikbudget sowie Beschädigung, Wiederaufbau und Speicherfreigabe.

## 0.17.26

- Die Wiese reicht mit unveränderter Nahdichte weiter in die Ferne. Die äußere Ausblendung reicht rechnerisch bis 96 Meter. Auf ebenem Boden sind Halme bis rund 88 Meter sichtbar. Die Grafikpuffer werden während der Fahrt wiederverwendet.
- Die Polizeiwache erhält eine eigene Klinkerfassade, einen überdachten Eingang mit Sichtschutz, einen neuen Empfang, eine Wartezone und beleuchtete Schilder. Das Gebäude entsteht lokal aus dem vorhandenen Grundriss und benötigt keinen zusätzlichen Download.
- Am Empfang und in den Seitengängen beleuchten drei der vorhandenen sechs Innenleuchten die Einsatzkräfte. Die Wache gibt die Leuchten bei Zerstörung und mit zunehmender Entfernung wieder frei.

## 0.17.25

- Die drei Flächen eines Grasbüschels stehen aufgefächert im Boden. Die Büschel bedecken die Wiese gleichmäßig und lassen die geraden Unterkanten im Boden verschwinden.
- Die Sichtweite steigt von 15 auf bis zu 48 Meter. Die drei überlappenden Bereiche nutzen dieselbe Geometrie und Textur sowie wiederverwendbare Grafikpuffer. Das private Graspaket aus 0.17.24 bleibt gültig.
- Wildpflanzen und Gras halten Abstand zu Busbuchten, Warteflächen und Einstiegsmarkierungen, auch an schrägen Haltestellen.

## 0.17.24

- Optionales Realistic-Grass-Paket für Grünflächen und Parkrasen. Eine gemeinsam genutzte Büschelgeometrie folgt dem Gelände, Wind und Schnee. Wege, Gebäude, Wasser und Strand bleiben frei.
- Die Weltvorbereitung lädt das Paket mit der Bodentextur vor dem Spielbeitritt. Beim Bewegen werden nur neu erreichte Flächen vorbereitet. F3 zeigt die aktive Variante an.
- Server erkennen das separat installierte Paket im persistenten Datenverzeichnis. Die Quelldatei bleibt beim Betreiber.

## 0.17.23

- Die Free World zeigt durchgehend vollständige Bäume. Die Umschaltung auf vereinfachte Kronen und flache Baumbilder entfällt in allen Grafikprofilen.
- Auch entfernte Häuser, Läden, Einrichtung, Baustelle und Ampeln werden beim Weltbeitritt vorbereitet. Die Ausstattung der Feuerwache bleibt bei sichtbarem Gebäude erhalten.
- Im Hafen entfallen die Distanzkopien der Pizzeria, der detaillierten Bäume und der Straßenmöbel. Die Strandausstattung erscheint ohne provisorische Geometrie. Gemeinsame Geometrien werden beim Laden für die Grafikkarte vorbereitet.
- Tests prüfen wiederholte Annäherung, Sichtweite, Zerstörung, Reparatur und den Abschluss der Grafikvorbereitung vor dem Beitritt.

## 0.17.22

- Die Free World lädt bei Pkw und TITAN nur das jeweilige Original in LOD0. Der Schulbus zeigt keine vorläufige Karosserie. Feuerwehr- und Straßenbaufahrzeuge behalten ihre Details.
- NPCs, Mitspieler und Fahrzeuginsassen behalten ihre Originalmodelle unabhängig von Entfernung und Grafikprofil. Der Wechsel zu einer Ersatzfigur entfällt auch bei einem Ladefehler.
- Die Weltvorbereitung lädt vorhandene Fahrzeuge und Figuren vor dem Beitritt in die Szene. F3 zeigt die Anzahl der vorbereiteten Fahrzeugoriginale und Ladefehler.

## 0.17.21

- Free World verwendet das bereits vorbereitete Gelände beim Eintritt und bei einer Neuverbindung weiter, sofern Gelände, Oberflächen, Grabungen und Krater unverändert sind. Physik und Darstellung verwenden dieselben Höhen.
- Die Grafikvorbereitung erfasst auch bereits geladene Außenmodelle von Krankenhaus, Werkstatt und Flugplatz. Bei der Anfahrt werden die Grafikdaten regulärer Häuser im vorhandenen 35-Meter-Vorlauf schrittweise vorbereitet. Statische Fassadenteile werden vor der Registrierung der Flugzeugschatten gebündelt.
- Gleichmäßigere Bildabstände bei gerundeten Browser-Zeitstempeln und ausgelassenen Bildschirmaktualisierungen. Ein Wechsel der Renderauflösung setzt den Zeichenpuffer nur einmal neu.
- F3 zeigt die Renderdaten des langsamsten Bildaufbaus seit Eintritt, einschließlich Schattenpass und Zuwachs an Shaderprogrammen, Texturen und Geometrien.

## 0.17.20

- Die drei nachträglich installierten Wohnhäuser und der Fußballplatz wurden aus dem Server, dem Renderer, der Karte, dem Downloadplan und den Docker- und Debian-Paketen entfernt. Auch Altinstallationen mit vorhandenem Modellordner laden diese Erweiterung nicht mehr.
- Auf den bisherigen Grundstücken gilt wieder das gespeicherte Grundgelände. Alte Standortdaten bleiben in SQLite erhalten. Schussspuren an entfernten Objekten werden ausgeblendet.
- Beim Fahren entfallen wiederholte Skelettberechnungen für unsichtbare Insassen und bereits ausgeblendete NPCs. Der Schattenpass aktualisiert benötigte Posen auch bei kurzfristigen Lichtänderungen.

## 0.17.19

- Der Server hält das SQLite-Schreibprotokoll der Welt zwischen den Speicherungen offen. Dadurch muss SQLite bei Baumkollisionen, Schäden an Straßenobjekten und Stadtentwicklung seltener das Protokoll zurückschreiben und neu anlegen. Transaktionen und Synchronisierung bleiben unverändert.
- Die erste Abfrage von `/api/free-world/prepare` unterstützt einen kompakten Ladeplan. Der vollständige Abgleich bleibt vor dem Beitritt erhalten. Ältere Clients erhalten weiterhin den vollständigen Weltzustand.
- Bei der Weltvorbereitung ersetzen 45 Sekunden ohne Fortschritt und eine Größenprüfung von 32 MiB nach dem Entpacken das feste Gesamtzeitlimit. Die Fristen für Fenstervorschau und Beitritt bleiben unverändert.
- Wartende Modellanfragen berücksichtigen laufende Übertragungen im selben Downloadvorgang oder derselben Modellversion. Bereits gestartete Antworten haben weiterhin eine eigene Prüfung auf Stillstand.

## 0.17.18

- Vollständiger Dateidownload bleibt vom räumlich begrenzten Grafikaufbau getrennt. Originalgebäude werden mit unverändertem Sichtbereich und 35 Metern Vorlauf vorbereitet; entfernte Gebäudeinstanzen werden nicht am Start in den Rendergraphen geklont.
- Vor der Freigabe werden nahe Gebäudeinstanzen und ihre Innenräume geprüft, nicht nur Modellvorlagen. Installation weiterer Gebäude erfolgt einzeln und nach Entfernung priorisiert; bereits vorhandene Gebäude bleiben erhalten.
- Unsichtbare Fenster ohne unnötige Materialaktualisierungen. Keine Änderung der Originalgeometrie, Sichtweite oder serverseitigen Simulation.

## 0.17.17

- Unsichtbare, vollständig vorgeladene Gebäude und Innenräume überspringen beim Rendern rekursive Matrixberechnungen. Beim Sichtbarwerden werden sie exakt aktualisiert; Schatten und Kollisionsregeln bleiben unverändert.
- Anhaltend langsame Downloads verkleinern die adaptive Parallelität bis auf zwei Anfragen, ohne laufende Transfers abzubrechen. Hotel-Hintergrundvorladen und späte Avatar-Downloads bleiben begrenzt.
- Gesunde langsame Originaltransfers werden im Service Worker zusammengeführt; Rocketbox verwendet in beiden Ladepfaden die gleiche Hash-URL. F3 zeigt offene Asset-Transfers und übersprungene Matrix-Teilbäume.

## 0.17.16

- Gemeinsame, während der gesamten Free-World-Vorbereitung sichtbare Transferdiagnose (offene Anfragen, aktueller Empfang, Originalbytes einschließlich Cache, bestätigte Cache-Treffer und Modellverarbeitung).
- Fortschreitende öffentliche GLB- und Personenmodell-Downloads werden auch außerhalb des verifizierten Standard-Modellladers nicht durch ein festes Gesamtzeitlimit unterbrochen. Fortschritt aller beobachteten Transfers hält die vorbereitende Weltprüfung aktiv.

## 0.17.15

- Verhindert erneute GLB-Downloads durch unterschiedliche Vorlade- und Modell-URLs; Integritätsprüfung des lokalen Caches bleibt erhalten.
- Fortschreitende GLB-Übertragungen laufen ohne starres Gesamtzeitlimit. Inaktivität, falsche Dateigröße und Dekodierfehler bleiben begrenzt; Fortschritt verlängert nur die erste Weltvorbereitung, nicht den Beitritts-Timeout.

## 0.17.14

- Adaptive parallele Free-World-Downloads (12–24 regulär, 6–12 bei langsamer Verbindung/Datensparmodus), mit Rücknahme erfolgloser Steigerungen und sichtbarer Anzahl offener Anfragen.
- Keine Änderung am Modellumfang, an der Grafikqualität oder an Serverlimits.

## 0.17.13

- Lossless, prebuilt gzip transport for public GLB assets on Docker and Debian. Serve only sidecars matched to original content; distinct representation ETags and Accept-Encoding negotiation; no live compression CPU cost.
- Long-lived native HTTP caching for verified content-versioned URLs, correct decompressed byte progress and persistent cache validation.

## 0.17.12

- Behebt HTTP 404 für das nicht mehr ausgelieferte Alt-Fahrzeugmanifest beim vollständigen Free-World-Vorladen. Premium-Flotte sowie separat bereitgestellte Bus- und TITAN-Originale bleiben Bestandteil der Vorbereitung.
- Testet die aktuelle Installationsstruktur einschließlich fehlender Altdatei und weiterhin strikter Prüfung tatsächlich benötigter Manifeste.

## 0.17.11

- Vollständige öffentliche Free-World-Dateivorbereitung vor dem Beitritt: entfernte Originalgebäude, LODs, Personen, Sportplatz, Hafen, Baustelle und Möbel.
- Strikter Bereitschaftstest für Originale im sichtbaren Startbereich inklusive Fahrzeuginsassen; erneuter Abgleich der laufenden Welt vor und nach dem Beitritt.
- Keine globale GPU-Residenz; begrenzte parallele aktive Transfers ohne Bandbreitenlimit und vorhandene Cache-/Renderingbudgets bleiben erhalten.

## 0.17.10

- Persistenter Feuerwachen-Standort; erweiterte, kollisionsgeprüfte Standortwahl auf beiden Straßenseiten.
- Server und Browser nutzen dieselben gedrehten Gebäude-, Zufahrts- und Stellplatzkoordinaten, ohne zusätzliche Arbeit pro Simulationstick.

## 0.17.9

- Sichtbare, serverautorisierte Fahrzeugübernahme mit animierter Fahrertür, Herausziehen und Aufstehen des bisherigen NPC-Fahrers.
- Synchronisierte Zeitgeber und geprüfter Ausstiegsbereich, ohne Änderung an den Originalmodellen oder am allgemeinen Renderbudget.
- Übernimmt #136 auf aktueller Basis; veralteter Performance-Entwurf #124 bleibt ungemergt.

## 0.17.8

- Remove the background model transfer rate cap (2 MiB/s), fixed parallel download caps, and per-pass file/byte limits. Start all selected unique downloads through the browser's connection scheduler.
- Stream public asset files via socket sendfile, preserving full bytes, SHA-256 ETags and HTTP cache validation without an entire file allocation per request.
- NPC original model transfers are no longer limited to three; keep serial rig/GLB preparation, GPU residency budgets, cache quota and stalled-transfer recovery intact.

## 0.17.7

- Originalmodelle: Fortschritts- und Zeitlimits für GLB-Transfers und Dekodierung; direkte Wiederholung nach blockiertem Browsercache.
- Auch normale Wohnhäuser und Geschäfte werden nach Ladefehlern erneut angefordert; keine neuen Ersatzmodelle.
- Abbrechbare Shader-Warteschlange für nachgeladene Personen und Fahrzeuge; F3 zeigt Ladeschritt und empfangene Bytes.
- Verifizierter Browsercache auch für die Wohnanlagen.

## 0.17.6

- Villa: beide Original-Garagentore unabhängig beweglich; serverautorisierte Öffnungszustände, Kollisionsschutz und Bedienung von beiden Seiten.
- Garagenhöhe und -tiefe für normale Pkw angepasst; Originalzufahrt und Anschlussrampe mit gemeinsamem Höhenprofil für Client und Server.
- Zwei echte Garagenstellplätze; dort korrekt geparkte Fahrzeuge werden nicht automatisch abgeschleppt.
- Rein statische Modellvorbereitung und Animation nur bei Zustandswechsel; keine zusätzlichen NPCs oder dauerhaften Physikabfragen.

## 0.17.5

- Concept-Villa: vollständiges Originaldach, Nebengebäude, Innenhof, Garten und Zufahrt aus dem lizenzierten Quellmodell; Standortmigration und statisches, gemeinsam genutztes Höhenprofil.
- Terrassenhaus: Originaltürgriff an der Türangel, vermessene Innenraumöffnungen, benutzbare Türen und überprüfte Raumwege.
- Fußballplatz: persistenter F-Kartenpunkt aus den tatsächlichen Serverkoordinaten, auch ohne geladenes Modell; Taxi-Karte und weitere freie Alternativgrundstücke.
- Keine zusätzlichen NPCs oder dynamischen Geometrieberechnungen; Originaltexturen bleiben erhalten.

## 0.17.4

- Originalmodell-spezifische Wohnhauskorrekturen: sichtbare und physische Böden, Durchgänge, Treppen und Obergeschosse; abgestimmte Möblierung.
- Fußballplatz: unabhängige sichtbare Grundfläche, Wegweiser und klar sichtbarer F-Marker mit Entfernungsanzeige; Straßenverbindung auf geeigneten Grundstücken.
- Reale GLB-WebGL-Regressionstests für die Obergeschosse und den Fußballplatz.

## 0.17.3

- Tactical Ops: eigener 84 × 64 m großer Bürokomplex mit zwei Etagen, Außenhof, Fenstern, Inneneinrichtung, gemeinsamem Kollisions- und Navigationsprofil sowie zerstörbaren Einbauten.
- Free World: Standortmigration, Minikartenmarker und automatische Wiederholungen beim Laden des Wohngebiets und Fußballplatzes. Begehbare Treppen mit Originalmodell-Aussparungen, Möbeln und Licht im Obergeschoss der beiden übrigen Häuser.
- Free World: Originalmodell-Grundrisse einschließlich Balkonen, Baum- und Vegetationsfreihaltung, durchgängige gepflasterte Gehwege, Hauseingänge und dezente Oberflächenmaterialien. Bereits gebaute und geplante NPC-Grundstücke werden beim Standortwechsel geschützt.
- Exakte Sichtlinien werden bei unveränderten NPC-Positionen wiederverwendet; statische Architektur wird räumlich nach Material gebündelt.

## 0.17.2

- Drei zusätzliche, lizenzierte Häuser mit eigener Einrichtung, Lichtkreisen,
  animierten Eingängen und bestehendem persistentem Villageschadenssystem.
- Fußballplatz mit einzeln reparierbaren Segmenten, ohne duplizierte Straßen.
- Originaltexturen, vorbereitete Geometriebatches und bedarfsgesteuertes Laden.
- Überprüfte Modellidentitäten sowie neue Server- und WebGL-Regressionstests.

## 0.17.1

- Tactical Ops: shared server-authoritative 5v5 match with human slots, NPC replacement on entry/exit, authenticated portal lease, round synchronization, validated input sequences, shot events, local movement prediction and remote interpolation. No persistent arena state or extra Free World actors.
- Original 72 × 48 m campus with screened spawn areas, multiple routes and distinct office/reception/loading zones; shared collision blueprint for server and renderer, indexed spatial tests and cached navigation fields, instanced materials and reused original character rigs.
- Add actual authenticated HTTP ten-client stress test, three Chromium sessions with live synchronization, ray parity and lifecycle tests.

## 0.17.0

- Tactical Ops: independent original office arena accessible from the opposite hotel corridor door; red/blue team selection, local 5v5 NPC matches, cover and navigation, capture-zone or elimination victory, round score, reloadable weapons, spectator mode and return to the hotel.
- Allocate arena geometry and actors only for a match, reuse original avatar and weapon assets, batch static materials, pool shot traces and release the arena on exit. Keep hotel and Free World state independent; pause local matches outside active play.
- Include renderer dependencies explicitly in Docker builds and add focused tactical simulation and browser smoke tests.

## 0.16.23

- Add device-local 1/2/4 GiB verified disk-cache profiles, quota headroom, optional browser persistence and a storage settings panel with safe asset-only clearing. Preserve existing cache entries, reuse a reconciled LRU index, cache the five newer original player GLBs and verify cached boot assets before using them (direct network retry remains available). Free promoted placeholder meshes and unused materials without removing pose joints, cap raw avatar bytes at 32 MiB, and expire idle resident templates after 30 seconds; retain shared textures and existing near-model/detail budgets.

- Size-aware transfer deadlines for large original Rocketbox avatars, retaining the 30-second inactivity cutoff and hard upper limit; show actual received MiB and percent in the character editor. Prevent healthy but slower original-model streams from being discarded after 120 seconds, and pause speculative world downloads during character editing.

- Keep the Free World status, clock, weather and bus destination inside the HUD across viewport sizes and cockpit mode. Stream up to three nearby NPC original models concurrently, serialize their rig and GPU work, prioritize nearby pedestrians and retry interrupted model downloads without blocking other residents.

- Use spawn-local preparation on all devices for hotel-to-Free-World transitions instead of waiting for every distant car and NPC; report the pending component and stream distant originals without reducing gameplay detail settings. Decouple standalone TITAN X01 downloads from Free World entry. Stream the original tank on approach, retry incomplete or invalid downloads directly with integrity checks, retain its other original LOD if available, and recover the requested detail without replacing a working model unnecessarily.

- Decouple login and existing-account resume from hotel graphics, WebGL and physics. Show the real startup stage on the handset, bound optional model and physics waits, and fall back to a timer when browser animation frames are suspended.

- Stream startup materials and original hotel assets with byte progress, inactivity and overall deadlines; bypass the optional service worker for mandatory start downloads, avoid parallel texture requests, and retry only incomplete/failed downloads. If a 2K map repeatedly fails, try its matching original 1K map and display that temporary fallback.

- Recover cold-start server and essential graphics downloads with bounded retries, bypass the optional asset cache on a failed texture/HDR download, bound disk-cache waits, and report the actual startup phase and failed asset instead of a generic WebGL / browser Event error.

- Add a third forest LOD with an offline-baked two-view atlas for all three tree variants, one instanced draw per distant tile, quantized static foliage buffers, hysteresis, and prewarming. Keep full spatial tree geometry at close range and during flight/scope views, and preserve tree falls, stumps and repairs.
- Conservatively cull fully hidden static batches behind intact opaque harbor walls only for the main camera, with bounded CPU work, immediate invalidation on damage, and restoration before other scene operations. Show the culled count in F3.
- Reuse a baked architectural trim sheet in the harbor and bake subtle self-occlusion into cached home-furniture vertices; weather, dynamic lights, destruction and collisions remain independent.

- Extend clear-weather visibility with less oppressive fog, keep stronger atmospheric haze for precipitation and storms, and batch distant forest crowns with half as many leaf cards and no tiny branches. Keep traffic, NPCs, shadows, vegetation and fire effect budgets separate from the extended landscape range. Report the actual camera clip distance in F3.

- Extend the two original police patrol routes through the entire regional road network and ridge, start one patrol in town and one in the harbor, and keep station reserves available across districts. Allow bounded additional time for genuinely distant dispatches and custody transport; keep station staff clear of the booking aisle.

- Give regional drivers errands at the hotel, bookshop, pizzeria and market. Add six shared shop bays beside the two hotel spaces, walkable retail interiors and opening hours. Wait for pedestrian/traffic clearance before leaving a bay, reuse driver identities and limit simultaneous visits without enlarging the fleet.

- Redistribute the existing civilian fleet over three regional circuits used in both directions connecting village, country roads, the southern service corridor, every harbor avenue and cross street, and the ridge. Keep mission-specific routes, road clearance and the original vehicle budget; use bounded local right-of-way reservations at previously uncontrolled harbor intersections.

- Give Hotel Hafenblick a signed entrance on the first harbor cross street. Connect the lobby to the pavement in front, mark the door on the minimap and render the live view from a south-facing upper floor window.

- Extend Free World south to 450 m with a signed through road at the hotel, ten new roads, a ridge circuit, nine coastal blocks, a promenade and an 84 m observation tower. Append terrain rows without renumbering saved vertices. Keep the existing construction grid and taxi destinations. New buildings are solid exteriors.
- Route two existing civilian drivers around the waterfront, raise the flight ceiling to 120 m and steer parachutes clear of tall roofs. Align map bounds, collisions, weather, craters, repairs and terrain prediction.
- Render rocket, vehicle and aircraft explosions with pooled smoke, flash, ground-aware dust and debris. Batch the new street facades by block and keep the original actor budgets.

- Keep surviving officers in pursuit on foot when a patrol car burns, breaks down or loses its driver. Wait for a safe exit, share sightings and hand detainees to a working patrol. Reuse the same crew across fire evacuation, medical care, towing and return to the station.
- Give residents distinct work rounds, short stops and alternative destinations when blocked. Stagger distant updates up to 120 m and check for pedestrians before pulling out of a commuter bay.
- Staff reception and dispatch two additional two-person teams from the police station using the existing SUVs. Animate both doors, announce pending backup and return crews to their posts after a call.
- Escalate sustained speeding after an order to stop, keep crews assigned when a suspect drives away, and improve pursuit, obstacle recovery and parking without bypassing collision checks.

- Mark residential and commuter parking on the ground and minimap. Add a bay at each new home during landscaping and share the same parking geometry with traffic, driving prediction and weather effects.
- Give drivers 35 seconds to move an unattended car outside a marked space. Recheck seats and vehicle alignment before loading, prioritise wrecks and tow abandoned cars to the workshop. Keep the loading lane clear and use a replacement driver when all customer spaces are occupied.

- Allow idle patrols with a clear view of a wanted player within 65 m to join a pursuit or resume a search. Share sightings and wanted stars, show multiple crews on the HUD and give custody to the first crew to complete the arrest. Keep ordinary speed checks with a single unit.
- Let a newly dispatched patrol merge back from the shoulder without yielding to its own emergency signal.
- Fit driver and passenger legs to the Mustang Fastback footwell during entry, driving and exit, including the lightweight NPC model.

- Allow keyboard and touch entry into a stopped ambulance on pickup and return trips. Preserve queued calls and onboard patients across manual driving and disconnects. Show the reason when entry is unavailable and route repairs to the service vehicle.
- Release the ambulance after handover even if the clinic has to delay discharge. Check additional safe drop-off points when both the small clinic bay and its exit are blocked. Allow the crew to repair the upper ward and projecting entrance canopy from accessible positions.

- Extend the four-stage NPC rebuild to all fire-damaged ruins, including hospitals, police and fire stations, shops, construction sites and player structures. Crews retry blocked approaches and preserve ownership.
- Let ambulances use alternate drop-off bays with a clear path to the clinic. Stretcher pickups can go through doors and around obstacles.
- Deploy both patrol officers for arrests. The remaining officer can take over pursuit, arrest and transport if a partner goes down. Keep the two original crew identities through treatment and return.

- Workshop crews rebuild burnt-out homes in four visible stages, keep occupied plots clear and retry interrupted jobs. Completed homes retain their rooms and doors across restarts. New homes enter the fire registry as soon as construction finishes.
- Workers walk the final step to the measured work position. Evacuated housemates can pass each other on the way home.

- Traffic pulls over for ambulances, police and fire engines, waits at crossings and merges back after the response. A player driving an emergency vehicle can request priority with either the blue lights or the siren.
- Ambulances accelerate on clear roads and reroute around blocked or slow queues on pickup and transport. Drivable NPC cars recover from contact and return to their own routes without respawning.

- Patrol cars retain their own officers across stops, injuries and hospital treatment. A private five-star indicator distinguishes pursuit, search and release. A patrol that loses sight of the player searches the last known location.

- Nearby bystanders flee gunfire and interrupt conversations, beach activities and rest. They resume their routines once the danger passes.

- On cool, dry days two beach guests take a break from their loungers to play volleyball on the sand. The court has a net, marked boundaries and a shared ball. The pair leave when the weather changes.

- Beachgoers take turns ordering coconut water, accept it from the bartender, walk back with it and take sips on a free lounger. Interruptions clear the counter and leave players free to use the beach furniture.

- Beachgoers wear swim shirts and shorts, wade out for a swim in warm, calm daytime weather and return to available loungers. The new beach bar serves coconut water and uses a locally bundled, simplified Tiki Bar model by vinish.dev.

- Beach guests use free loungers with three reclining poses, walk between breaks and seek shelter in rain. Park visitors, neighbours and counter staff react to their surroundings and take turns greeting each other. Residents share household furniture and continue their day after errands.

- Limit hospital rendering during drive-bys. The entrance and facade participate in full-world warm-up, passing vehicles no longer activate six storeys or the indoor light pool, and nearby rooms follow the player's floor on foot.

- Line 1 now runs a short yellow school bus with moving wheels, a folding entrance and a window seat. Sonnenstrand uses cushioned wooden loungers and striped parasols. All three models ship with the game and can load after world entry.

- World Life Phase 4: a drivable public shuttle loop with collision-validated stop bays, passenger boarding and next-stop notices; two 24×18 m parks and a dry shoreline leisure site with usable loungers, umbrellas and six bounded, weather-aware local visitors. Fixed shared mesh batches, existing NPC poses and traffic simulation; reserve new public areas without changing the saved terrain.

- World Life Phase 3: collision-checked public parks with walkable paths, flower beds, signs and shared seats; existing residents make staggered leisure visits, meet familiar neighbours and visit the café during selected leisure periods. Park batches reuse the daylight, shadow and snow systems; no extra NPCs or traffic lanes. Protect player buildings, commuter bays and future town plots.

- World Life Phase 2: shared weekday/weekend calendar, market and café opening hours, shorter weekend shifts, two collision-validated private commuter cars with the existing residents and traffic AI, and mostly friendly taxi visitor encounters. Show the calendar and nearby shop opening status in the HUD. Preserve the regular traffic fleet and existing world clock.

- Add five selectable Low Poly player identities from the supplied model pack, with fitted 52-joint skinning and original in-place idle, walk, run, crouch and crouch-walk clips. Use the existing pose/vehicle/prop system, lazy-loaded local meshopt GLBs and verified native/Docker staging. Keep the original 20 Rocketbox indices and NPC roster unchanged.

- Route the west-country curve around the third completed town house; migrate saved road layouts to version 4 without moving buildings or player objects. Verify both traffic directions, full-route vehicle clearance, terrain support and rain driving with all town houses built.

- Add four separately staged original low-poly Free World weapon props (Desert Eagle, Mini Uzi, AK-47 and G36), with separate inventory entries, shared fictional game tuning and authoritative magazine/cooldown checks. Reuse existing avatar hand poses, spatial sound and impact effects; preserve the supplied CC BY 4.0 source metadata and previous equipment.

- Add the supplied Mustang Fastback as a separate traffic vehicle with original wheel and steering pivots, a fitted driver seat and animated doors. Bundle two checksum-pinned, decimated, meshopt-compressed LODs in Docker and native Debian installations, with the original model attribution and existing cars retained.

- Repair the original noodle-shop exterior without altering its source GLB: remove the two unsupported cable components and add a single static, detailed dining/kitchen batch. Generate collision profiles for the real rear partition, counter, kitchen, vending machine and six stools, shift the existing stools to leave a clear entrance aisle, label the storefront and menu, and align two pooled interior lights with the ceiling fixtures.

- Keep abandoned aircraft in the world: lose lift, continue their motion, explode on impact, retain a charred wreck and respawn on a clear home pad. Share car fire/smoke effects and spatial explosion audio; show an occupied crash before recovering the pilot. Synchronize crash and spawn sequences without adding per-aircraft particle pools.

- Acknowledge the Free World session separately from its full compressed initial snapshot, with bounded startup lease grace and progress-aware transfer. Preserve real-time gameplay deadlines and never retry an uncertain world transition.

- Compress the read-only Free World preparation response when negotiated. Track live transfer progress instead of aborting world preparation and hotel-window preview after fixed short deadlines, keep the hotel lease, and report cancelled transfers without a second HTTP status.

- Escort arrested players and the village attacker to a patrol vehicle, reserve its rear seat and drive them to the police station. Walk through reception to a free cell and start the custody timer when the gate locks. Release reservations on interruption or disconnect.
- Add two furnished cells with sliding gates. Synchronize their collision volumes, occupancy checks and visible locks for all clients.
- Support wading, surface swimming, treading water and shore transitions in the sea, river and ponds. Add synchronized swimming strokes, wakes and splash sounds while preserving bridges and parachute landings.
- Animate hinged car doors and entry and exit for drivers and passengers, including the rear of the police car. Prepare doors for single-piece vehicle bodies in a worker.
- Exercise transport and swimming in a two-client browser session and test door motion against the native vehicle models.

## 0.16.22

- Dispatch the existing patrols for measured speeding and confirmed violent incidents. Add NPC traffic stops, an officer on foot, temporary custody at the station and an individual status display with touch support.
- Continue construction at the original multi-storey site. Two NPCs supply the south facade and roof in eleven saved stages, supported by an animated concrete mixer and mobile crane. Keep the entrance, stair tower and player excavator accessible.
- Clear tree stumps from town plots, access roads and player foundations, including existing saves. Preserve tree slots, falling animations and normal woodland regrowth.
- Replace the maintenance SUV with a two-axle orange road truck. Add suspension, rotating wheels, cab seats, amber beacons, a gravel bed and a folding hydraulic backhoe. Keep the existing crew, cones, traffic stops and recovery lifecycle.
- Stage deep asphalt repairs from a reachable verge. Check stabilizers, the arm sweep and the occupied crater, then stow the boom before the mechanics leave the cab. Show shovel and tamper work, including at sites that only allow manual repairs.
- Connect the military gate and yard to Hotel Road with a wider, signed approach. Reserve the driving lanes against workshop, taxi and new player placement and provide an alternate southern alignment for older saves.
- Add spatial rotor, turbine and propeller audio. Support an automatic, steerable parachute when a pilot exits in flight, with shared motion, inflated canopy, harness, landing checks and camera restoration.
- Exercise service routing, equipment clearance, saved roads, both aircraft, multi-client descent, Web Audio and WebGL rendering in regression tests.

## 0.16.21

- Two autonomous villagers expand the southern edge of the village. They fell trees, carry timber, pave connected streets, build homes and tend vegetable and flower beds. Work requires a builder on site.
- Check three planned plots against existing structures, reserve the chosen garden and access road, and wait for parked vehicles, people and crater repairs. Keep tree regrowth away from new streets and homes.
- Persist harvests and construction milestones in SQLite. Synchronize growth through the existing world snapshots, hotel view, minimap and vehicle prediction. Finished houses use the existing village models, interiors, doors, fire and repair systems.
- Add tests for a complete expansion, restart during hauling, missing timber, blocked plots, crew injuries, crater repairs, matching tire surfaces, animated tools, weather and browser rendering.

## 0.16.20

- Add a northern airfield with a runway, helipad, tower and hangar, and a separate military base with a west gate and rotating radar.
- Let two pilots fly the helicopter and light aircraft simultaneously with server-side takeoff, flight, landing and recovery. Add keyboard and touch controls, instruments and two camera views.
- Connect the western ice wall waterfall to the eastern sea through a river, a road bridge and a sandy estuary. Extend the playable eastern boundary by 120 metres while preserving the original building grid and occupied plots.
- Cover saved worlds, bridge and gate access, the new coast, aircraft ownership and controls, and agreement between the rendered terrain and server physics.

## 0.16.18

- Reuse validated vehicle outlines, compute upright bounds and pedestrian warning corridors without allocating temporary polygons, and retain fewer historical poses. Keep exact hull and suspension checks.
- Stream hospital collision rows into pathfinding snapshots in source order without sorting the entire region first. Reuse matching exterior indices and release cancelled route data and completed worker geometry promptly.
- Warm the driving benchmark using the server startup path and report wall-clock percentiles and steps over 50 ms alongside CPU times.
- Test mutable hulls, sliding vehicles, room order, door revisions, navigation memory lifetime and warmup ordering.

## 0.16.17

- Dispatch the workshop team to open asphalt craters first after 15 seconds without another impact. Let mechanics walk directly to nearby jobs and route the van around obstacles on its return.
- Include raised station aprons in worker navigation. Resume road repairs after a brief obstruction or evasive step and cancel stale work on a fresh impact.
- Stop approaching NPC traffic short of the work site while allowing vehicles already inside to leave. Show shared cones and progressive fill until the server restores the road.
- Cover dispatch, detours, traffic, interrupted repairs, terrain restoration and the work-site visuals in server and renderer tests.

## 0.16.16

- Extend persistent fires to shops, hospital, workshop, fuel station, police and fire stations, both construction buildings and connected player builds. Recheck direct hits when rockets arrive.
- Spread fire between facing building bounds across clear gaps up to 4, 7 and 10 metres at 35, 60 and 85 seconds. Give neighbours independent clocks, damage, suppression and collapse. Preserve incident ancestry across restarts.
- Route crews to each fire, evacuate staff and restore cleared plots. Synchronize burn marks, embers, ruins and collision changes for active and reconnecting players. Keep private builds under owner control.
- Cover native meshes, multiple fires, obstructed paths, controlled repairs, old saves, joins and rebuilds with server and renderer tests.

## 0.16.15

- Ignite one persistent fire per village home on a server-confirmed rocket impact. Spread heat and damage through five stages, interrupt resident routines and synchronize flames, smoke and minimap markers.
- Route the NPC crew to the village road, keep it assigned after minor bumps and allow either engine to put out a house fire with 3–7 seconds of sustained water. Suppression preserves impact and fire damage.
- Collapse an unsaved house into a persistent burned plot after 110 seconds. Remove physical and visual floors, fittings, doors and switches. Block repairs during fires and validate the full restored footprint for both the crew and manual rebuilds.
- Exercise rocket validation, simultaneous fires, restart, evacuation, routes, nozzle occlusion, late joins, rendering and safe repair on both house models.

## 0.16.14

- Add a walk-in fire station with a furnished dispatch room, automatic entrance, equipment bays, a minimap flame and a taxi destination. Select a free roadside plot without overwriting existing builds.
- Dispatch a two-person NPC crew to burning vehicles, wrecks and ground fires. Check traffic, route obstructions and line of sight. Return the appliance to its bay once the incident ends.
- Provide a second, player-drivable fire engine with a working cockpit, lights, horn and a separate siren. Hold F or the touch control to use the roof monitor. Replicate the water target, spray and pump sound for nearby players.
- Validate driver permissions, input expiry, fire suppression, independent switches, routes, collision geometry, uniforms, mobile controls and asset loading.

## 0.16.13

- Give the tow truck flashing amber lights in both manual and automatic service. Reject blue lights and sirens on that vehicle, including stale controls from older clients.
- Add a hold-to-sound horn to every drivable vehicle on X and touch. Use nine sound profiles, immediate driver feedback and spatial playback for nearby players. Keep ambulance and police sirens independent.
- Carry the horn with steering input, preserve short taps across buffered updates and stop playback on release, exit, damage or lost input. Cover driver permissions, multiplayer snapshots, lighting, touch and Web Audio in regression tests.

## 0.16.12

- Add a walk-in police station with automatic sliding doors, a furnished reception, a waiting area and two offices. Preserve existing player builds by checking the plot and alternatives during world setup.
- Show a blue police shield on both maps. Add a taxi shortcut that selects the entrance and keeps the existing route and safe-stop checks.
- Put two uniformed NPC patrols on separate traffic loops. Park two additional drivable police SUVs by the entrance. Keep patrol and station assignments through handover, damage and recovery.
- Add marked paint, a roof light bar and grille flashers at both levels of detail. Replicate independent driver-only blue lights and spatial two-tone sirens per car with keyboard and touch control.
- Use the actual walking surface for vehicle access checks on raised forecourts. Match tyre grip between prediction and the server. Cover walkability, both patrol routes, vehicle recovery, multiplayer switch isolation, audio and mobile controls in regression tests.

## 0.16.11

- Follow the taxi stand exit by continuous distance, including the signal on the southern approach and adjacent junction. Allow occupied taxis with a destination to cruise at up to 45 km/h on a dry, clear straight. Synchronize passenger cameras and nearby traffic with the buffered server timeline.
- Animate both original 52-link excavator tracks and their drive and idler wheels. Use measured wheel radii, signed rolling speeds and steering pivots on the ambulance and recovery truck.
- Let the driver of each service vehicle independently switch blue lights (B) and a two-tone siren (N) via keyboard or touch. Replicate each state, render the original lights and spatialize nearby sirens independently of the engine audio budget. Reset both switches on release or disablement.
- Support the updated Box B source model in native builds, including its changed door, finished floor and packed glazing. Preserve the existing window identifiers and the previous asset layout.
- Cover workshop departures, passenger interpolation, weather, native wheel and track movement, service permissions, multiplayer deltas, touch controls and Web Audio playback.

## 0.16.10

- Give the four village residents staggered meals, sofa breaks, television time and overnight sleep based on the shared game clock. Reuse the existing actors, physical furniture and multiplayer reservations. Respect meals and appliances operated by players.
- Follow measured corridors through doors and up real stairs. Support the narrow seam at the top tread on both client and server. Keep seated residents out of pedestrian recovery and release them on damage.
- Animate cooking, eating, resting, watching television, sleeping and getting up. Keep poses consistent across main thread and worker. Show shared seat occupancy and clear old walking samples on departure.
- Cover complete routines, blocked paths, shared furniture, interrupted sleep, stair landings and two-client socket updates.

## 0.16.9

- Add shared sofa and bed slots, seated and reclining avatar poses, posture-aware game hit volumes and safe exits on both floors of the village houses.
- Let players use furniture with E or touch and operate nearby devices and tables with F while seated. Synchronize switches, running water, books, coffee, plants, shared meals and the animated displays through the existing world snapshots.
- Check use distance, visibility, storey and occupancy on the server. Cover real house layouts, simultaneous seats, shared screens and timed actions in regression tests.

## 0.16.8

- Apply 8 HP of server-side damage on contact with a rocket fire and every half second while exposed. Check accepted walking paths, walls, height, spawn protection and vehicle occupants. Only open flames cause damage.
- Let pedestrians steer around fires, leave burning ground and resume their routines. Hold at unsafe waypoints on narrow routes.
- Show a brief heat reaction and a warning beside the health bar. Burns use the existing defeat and medical flows without adding bullet wounds.
- Let new rocket impacts move destroyed cars, including overturned wrecks, without replaying the fuel explosion.

## 0.16.7

- Cut vehicle and pedestrian collision terrain on asphalt and soil. Reshape road markings, junctions and shoulders, update local normals and distinguish broken pavement from loose earth. Keep sidewalks, service aprons, foundations and water protected.
- Sample the crater at each tire in the host and browser. Apply rolling losses and damp the exit lip. Replicate terrain changes and repairs over the existing world channel.
- Dispatch the two mechanics after a 45-second quiet period. Recheck occupancy before restoring the ground. Preserve overlapping cuts, migrate old saves and retain pending jobs across restarts.
- Apply an immediate, mass-dependent impulse on rocket impact using the pre-hit velocity. Sweep the airborne chassis, transfer momentum to other cars, keep occupants on board through landing and synchronize the flight independently of subsequent fuel fires.
- Synchronize up to six short-lived fires at supported rocket impacts. Flames shrink into glowing embers and drifting smoke, fading completely after twelve seconds. Render all sites in one batch without extra damage or persistent writes.
- Cover native vehicle motion, two-client updates, repair trips, collisions, saved worlds, road geometry and restoration in the regression suite.

## 0.16.6

- Sweep weapon impulses over supported ground on the host. Scale shotgun hits by damage and launcher knockback by distance, respecting cover and obstacles. Reject old movement samples until the affected player acknowledges the displacement.
- Propagate direction, strength, displacement and fatal hit state to nearby clients. Animate a stagger or directional fall once per hit and preserve player bodies through respawn. Keep camera jolts separate from aim and skip them in VR and reduced-motion mode.
- Render a finned rocket, exhaust and smoke trail on the server flight timeline. Synchronize the impact flash, fireball, sparks, dust, smoke and local sound. Reuse up to six effect groups.
- Project temporary blood pools onto supported surfaces under fallen NPCs and players. Bound projection work per frame and fade the marks independently of body removal.
- Persist the last 32 near-ground blast sites. Deform exposed soil on the shared heightfield, resample vehicle contacts, project scorch marks and scatter debris. Protect pavement, foundations, water and the spawn area. Keep negative dry heights distinct from water.
- Apply bounded area damage to nearby exposed destructible parts, batch saves and reuse the hospital collision index after confirmed removals. Check coverage against an independent rebuild.
- Correct the hospital curb to match the measured model. Extend pedestrian paths to level ground, separate incoming and outgoing traffic at the entrance and test simultaneous arrivals and departures through a reclosed door.
- Test collision clearance, damage falloff, movement acknowledgements, shot replication, fall direction, respawn, effect timing and surface projection.

## 0.16.5

- Accept the latest ordinary steering and braking input during world lock contention. Revalidate the driver, seat, vehicle generation, sequence and input age before applying and acknowledging a command.
- Look up damaged service parts directly, update individual hospital door entries and narrow shot queries by height and distance. Retain the local physics worker state and rain or snow shelter samples when an edit leaves their cells unchanged.
- Mount two illuminated gauges below the windshield, clear the duplicate cockpit HUD and keep the two existing headlights aligned with the occupied vehicle on wet roads and at night. Test the five original car interiors with steering at different angles.
- Render alternating boot treads in snow and brief rain splashes on exposed surfaces. Reuse bounded buffers and a shared surface index for the terrain, rural roads, streets and sidewalks.
- Separate ground-level hospital paving from columns and bollards in mixed collision cells. Match tire surfaces and spring contact heights on the server and in prediction.
- Add unarmed punches and kicks, NPC responses, a shotgun and a launcher to Free World. Resolve spread, cover, cooldowns and delayed area damage on the host. Include first- and third-person poses, touch controls and remote effects.
- Attach localized fabric marks to skinned clothing and distinguish blunt impacts, projectiles and blast reactions. Keep wound history and particle pools bounded.
- Simulate eligible wreck rolls on the server with a clearance check, ground contact and an upright recovery path. Let visual debris settle on the local slope.
- Test busy input delivery, sparse repair, moving door indexes, the native hospital parking entrance, combat, vehicle recovery, browser prediction and animated effects.

## 0.16.4

- Reuse the world collision index for ambulance and tow planning, time-slice live path searches, and recheck blocked reversing paths against current traffic. Cache exact projected vehicle contacts.
- Send acknowledged NPC trail increments to compatible browsers and keep a full recovery path. Patch moving collision slots and house doors without rebuilding every building. Query local roof columns for rain and snow.
- Fit the existing entrance slabs and sills to the terrain in both house kits. Animate 32 interior doors with synchronized collisions and NPC passage. Furnish both storeys, share furniture geometry and preserve the floor when getting up from chairs.
- Exercise real weather obstacles in the rendering benchmark and measure server work for a congested drive, including snapshots, door updates and compression.

## 0.16.3

- Fix the `taxiLabelMaterial is not defined` error when the workshop taxi stand loads before the first vehicle. The roof and parking signs share one lazily initialized label material.
- Exercise the parking sign during world loading and verify both sign faces survive parking removal and recreation.

## 0.16.2

- Filter traffic and pedestrian contacts by current position, reuse exact chassis projections, and avoid repeated obstacle tests. Reuse suspension coefficients and wheel rotation terms while retaining the existing substeps, road grip and collision response.
- Preload hospital collision data and prepare the initial scene before live play. Reuse the exterior index when hospital doors move. Keep scheduled ticks independent of additional player joins and limit the initial maintenance parking search to its actual footprint.
- Index local walking surfaces and door triggers. Schedule interior route searches shortly before visits and share repeated visibility checks within each search.
- Prioritize one nearby vehicle for inspection on foot and the occupied car while driving. Separate paint, glass, wheel finishes and lamp materials on all five passenger models. Fit the SUV with grille blades, headlamp optics, intakes, wipers, rear trim and number plates. Seat the taxi sign on the roof and add side markings.
- Add regression coverage for contact filtering, navigation, scene startup, streamed vehicle detail, damage and repair. Report p99 tick time and 50 ms overruns, and keep the live simulation mode enabled for uncached benchmark replays.

## 0.16.1

- Synchronize rain, thunder, sleet, snowfall, thaw and drying through the shared world clock. Show temperature, light snow-covered surfaces, vary wind and visibility, and reuse the ambient audio loop for winter wind.
- Render speed-dependent mist, droplets, powder and compressed tracks for occupied cars and nearby traffic. Reuse the bounded vehicle particle batch and cache roof heights on a rolling grid.
- Adjust tire grip, braking and acceleration in the authoritative simulation and driver prediction. Slow down service vehicles and increase traffic headway and crossing anticipation in poor conditions.
- Vary glances, breathing, posture, greetings, turns and indoor visits. Match player strides to the reduced speed on wet and snowy ground.
- Add deterministic weather options to both driving benchmarks and regressions for shared weather, braking, shelter, tire effects and avatar poses.

## 0.16.0

- Report local collision points, coolant and oil damage to all clients. Share the reduced engine response with driver prediction, apply wear under load and reset leaks during repair.
- Animate localized body damage, detached original parts, radiator steam, fire and a rolling wreck. Nearby vehicles receive a server-side impulse. Fragments and the roll animation remain visual effects.
- Give the mid-engine car a pearl-white finish. Update the speedometer, tyre contact shadows, reflections, road markings, wet pavement, glazing, sky and cloud lighting.
- Add a stride-aware sprint and jump, a local third-person seat transition with camera collision checks and articulated doors on compatible cars.
- Prepare collision effects during loading, reuse bounded particle buffers and clip geometry beyond fully opaque fog in normal view.
- Add a reproducible WebGL driving replay and regression checks for impact damage, repair, movement and native asset batching.

## 0.15.98

- Ease the last checked approach to contact over the expected time to the next snapshot, bounded to 90 ms. Keep simulation and input timing unchanged.
- Keep fixed trunk slots in the browser collision grid. Reuse nearby vehicle candidates and invalidate walking routes on felling and regrowth.
- Send only changed trees to an aligned renderer, refresh affected forest tiles and instance the moving branches. Keep rain cover and driver prediction in sync.
- Patch moving village and hospital doors in their existing slots, preserving previous snapshots. Restore compact geometry updates only against matching revisions and fall back to complete data on resync.
- Exercise tree life cycles, door grid parity, stale snapshots and duplicate fall acknowledgements in regression tests.

## 0.15.97

- Interpolate checked high-speed worker poses, ease the last segment before contact and reuse local collision candidates. Keep the final obstacle tests authoritative.
- Transfer nearby boxes and prisms to the worker in a single double-precision buffer. Guard the full three-dimensional coverage and update hospital door bins without rebuilding the other storeys.
- Test the nearest clear exit from a vehicle hull first when a pedestrian overlaps it. Bound impact work to one short swept route for a surviving NPC at speed.
- Reuse the collision index for local pedestrian routes during scheduled simulation. Visit each required cell once per route and keep parked vehicles in the detour checks.
- Match hospital shell openings to the same polygons used by shot and walk tests. Preserve measured gaps, original materials on partial hits and saved damage IDs.
- Blend the player's takeoff, knee lift and planted landing with the equipped weapon pose and send the cosmetic jump phase to other Free World players.

## 0.15.96

- Align the driver's visual correction to packet receipt time. Retain the checked worker pose when its local window moves within the same collision scene.
- Display the last safe sweep on contact and resume from the current host sample when local prediction stops. Ease only the chase camera's speed-dependent distance.
- Exercise the final vehicle and camera positions at 60 and 120 Hz, including reverse travel, uneven packet arrival, grid changes, wall impacts and both stopped and moving vehicle contact.

## 0.15.95

- Reuse exact vehicle poses, check contacts on inclines with a conservative interior test, and restrict NPC obstacle queries to nearby fixtures.
- Prepare public buildings, traffic and resident characters across the desktop map in six directions. Keep a smaller entry area for constrained devices, private uploads and background downloads.
- Decode built-in resident NPC maps at 1K. Keep the selected texture profile for players and native dimensions for custom NPCs. Handle delayed decoder replies during shader compilation.
- Stabilize display pacing under callback jitter and enable the local Basis worker with the existing CSP.
- Render tinted street glass in one pass, cull offscreen road sections and clip impact decals from local triangles.
- Fix the native layout path and the measured suburban door check. Retry temporary recording download failures.
- Align the update notice and tests with host agent 0.8.1. The installer and the GitHub workflows are unchanged.

## 0.15.94

- Preserve bounded server-clock movement allowance across delayed ordered walking samples, avoiding false speed corrections when observations stall. Keep collision, lease, respawn, maximum burst and existing fall checks; verify actual two-client walking under a 400-ms observation delay.
- Align the HTTP world-command bound with the existing 16-KiB socket limit so valid full-precision 64-point walking trails survive fallback.
- Replace per-byte iterator/callback overhead in avatar image hashing and exact equality with indexed loops. Preserve FNV values, collision handling, shared image ownership and original image quality.
- Avoid repeated Python traversal of unchanged native scene geometry after unrelated world revisions. Use bounded exact typed comparison bytes and retain the existing lossless delta path for changes, including boolean/number distinctions and mutable source data.
- Fix repeated world-socket disconnects with the original hospital: its real state alone is 13,971,890 bytes before compression, exceeding the former 8-MiB response limit. Bound decoded JSON separately from compressed wire payloads, retaining finite limits and plain-text compatibility.
- Verify large baselines, exact small deltas, reconnects and response limits through the actual Python host and browser worker. Preserve lost-response mutation handling and existing control/snapshot cadences. Include transport changes in the full original-asset integration gate.

## 0.15.93

- Refresh driver controls independently of read-only world observations; send keyboard edges through the existing sequenced control lane. Fall back to the latest authoritative vehicle pose when local prediction is blocked or fails. Cache completed 50-ms prediction steps without extending the 200-ms outage bound.
- Distribute NPC pose updates within a soft 5-ms frame budget, cap near NPC skeleton updates at 30 Hz, preserve real player animation, and skip contact checks for actors beyond the existing visibility range. Enable conservative animated frustum bounds for world NPC skinned meshes without reducing asset quality. Add F3 driving and NPC pose diagnostics.
- Preserve each original avatar's shared skeleton across clothing meshes when cloning; keep actors independent. Measure exact animated model bounds in cooperative slices, and include falling/defeated NPC poses in the frame budget.
- Apply local steering immediately while an earlier input is pending. Send throttle release while steering and handbrake activation as immediate edges. Replay inputs from their actual timestamps, retire acknowledged/coalesced previews, and clear controls on vehicle respawn.
- Reuse the revision-bound static collision index across scheduled ticks and walking validation, retaining live vehicle/service checks. Reject distant vehicle pairs before detailed chassis tests without changing collision geometry.
- Repair the outdated driving scheduler regression and check actual scheduled-host driving/braking through the browser worker. Add collision-cache equivalence, original-skeleton sharing, exact cooperative bounds and fair NPC-budget regressions.

## 0.15.92

- Validate bounded client walking substeps against authoritative colliders; retain the valid prefix when contact rejects a later point. Reuse the static spatial collision index by scene revision, align browser collider overlap semantics, and separate walking updates from world snapshots even in single-player mode.

## 0.15.91

- Replace the fixed 160 ms peer playback delay with newest confirmed poses and bounded, collision-checked horizontal prediction. Keep real players current at all distances. Separate 20 Hz compact walking updates from read-only 4 Hz world snapshots, retain one in-flight request per lane and drain before actions. Reject stale position corrections and disable TCP Nagle on the world socket.
- Bound minimap redraw to 20 Hz in Free World without changing scene quality. Add regression checks for immediate peer poses, stale packets, collision guards and read-only world observation.

## 0.15.90

- Enable passenger boarding at the workshop taxi stand and plan collision-checked road departure; retain driver ownership, explicit destination selection and reach validation.
- Play a low-bitrate public-domain NASA recording on the original TV picture mesh, with distance-dependent audio and explicit activation. Keep operator-configured direct media and YouTube options. Add real-asset screen identification and taxi boarding/departure regression checks.

## 0.15.89

- Keep one authenticated same-origin WebSocket for world updates and controls; reconstruct acknowledged field/entity deltas in the network worker, gzip large payloads, and keep bounded sequence baselines. Preserve HTTP fallback and never replay an already dispatched mutation after a lost response.
- Reduce active vehicle snapshot cadence from 20 to at most 10 Hz. Coalesce analog controls and duplicate heartbeats while prioritizing brake/release edges. Predict the driver's original drivetrain and suspension locally for at most 200 ms, reconcile acknowledged inputs, and retain authoritative collision/damage/ownership checks.
- Coalesce distant cosmetic poses to 1 Hz with normal/scope visibility hysteresis; retain all entity IDs, immediately deliver important state changes, and keep owned vehicles and medical/repair services current.
- Cache hash-verified public original models, textures, avatars and audio in bounded persistent browser storage. Share concurrent asset misses, preserve background pacing, refresh changed hashes, and fall back transparently when secure-context/storage support is absent. Publish SHA-256 for existing core and nature manifests as well.
- Preserve sparse scene dependencies and mutable terrain isolation across decoder/renderer boundaries. Restore a complete baseline after reconnect, including damage, repairs, collision indices and building changes.
- Add actual Python-host/browser-worker fault-injection checks, persistent cache reload/version checks, Python/JavaScript vehicle solver parity, control-cadence checks and a small optional bandwidth benchmark. Expose wire payload and synchronization mode in F3 without mixing asset transfers into the estimate.

## 0.15.88

- Dispatch a dedicated two-person repair crew by an original vehicle, with visible travel, safe disembarkation, local repair work, boarding and return. Mark the vehicle as a repair service and animate an amber warning beacon.
- Keep construction fences, street fixtures and public buildings on their existing authoritative repair and occupied-area checks. Avoid borrowing unrelated villagers for production maintenance dispatch.
- Apply hotel-room structural damage classes to localized measured hospital cells. Preserve the exact collision union, existing gaps, original furniture ownership and saved parent damage during migration.
- Emit short-lived server-confirmed hospital impact metadata, including partial hits, and simulate bounded fragments with the room's existing Rapier engine against surviving measured structure.
- Fix the existing hospital browser harness to pause only the game render loop while leaving real browser paint callbacks available to loading transitions.

## 0.15.87

- Integrate the approved Second Live wordmark and SL favicon/app artwork, with content-addressed local assets and a graphite, silver, crimson and amber interface palette across login, HUD, phone, menus, dialogs and loading states.
- Move the initial player-drivable taxi to a measured apron beside the workshop. Share its placement, orientation, full road connector and reserved footprint between authoritative traffic, tire surfaces and rendering; preserve tow and ambulance access.
- Prepare the immediate Free World spawn area before authoritative entry. Reuse normal HTTP cache and existing renderer model owners, report real file/byte and model preparation progress, and provide cancel/retry states without artificial progress delays.
- Show the same branded transition for entering the corridor and returning from the world. Keep controls and rendering locked and recover the authoritative session if local scene setup fails after an accepted transition, without repeating the mutation.
- Bound background warming to 32 MiB/twelve files per pass with idle scheduling, connection and visibility checks. Keep original model and texture quality and continue ordinary distance streaming after entry.
- Add content-hash ETags and body-free 304 responses for public static assets. Keep authenticated geometry previews and imported personal/shared asset responses out of public caches.
- Authorize preparation from the active hotel room or a valid corridor lease without joining, renewing the lease or changing sleep votes. Permit corridor preparation to read only live, publicly placed model/texture references; retain normal world-entry authority checks.
- Filter already warmed files before applying background budgets and allow the requested original vehicle LOD to recover from an earlier failed preview LOD.
- Give original hospital module walls, floors and stairs independent persistent damage, authoritative hit/collision/support removal, safe restoration and visible worker repair. Preserve independent furniture and articulated-door ownership.
- Split measured exterior hospital columns into independent storeys at runtime, preserving their exact collision union and migrating old column HP into each local cell. Match exterior masks to measured pieces and keep workers on the affected floor. Bound transient falling debris to 80 instanced fragments, surviving support surfaces and a seven-second lifetime; clear repaired fragments immediately.
- Replace the 24-zone service damage cutoff with an exact spatial texture tree. Retain every damaged area, use measured structural pieces, isolate module materials and release private masks on world exit, including late loads.
- Add occupied-area-safe repair of standing and fallen construction fences, both through visible workers and manual R targeting. Clear persisted fall state and restore the original upright collision.
- Match ambulance crew palms to the actual stretcher handle sides, keep the stretcher above ground, and solve bounded knee bends with planted feet. Measure steering hand sides from original shoulders, retaining skeleton proportions and animation reset.
- Cover original-avatar grip contact, independent module resources, more than 24 simultaneous holes, exact textured restoration, real WebGL shaders and worker/fence lifecycle in mandatory regression gates.

## 0.15.86

- Clip hiking-trail triangles against the real country-road shoulders, junctions and village paving. Keep off-road portions, UVs and existing walking/navigation data intact; prevent visible strips across wet asphalt.

- Align hospital support and floor fills to measured original floor planes and stair rise. Replace stretched rounded slabs with flush, disjoint square-edged cells while preserving original room materials.
- Extend floor edges to the measured original facade base without filling the entry or stair openings.
- Articulate original hospital doors around authored hinges, keeping open leaves visible beside the passage and sharing the exact pose with collision generation.
- Give original hospital furnishing assemblies, door leaves and added architecture independent persistent damage, collision removal and safe original restoration; replicate the same object state to every client.
- Extend the existing visible maintenance crew to hospital and service parts, street lamps and traffic signals. Follow collision-checked routes and measured hospital stairs, exclude occupied NPC roles, defer obstructed repairs per target and remove invisible timed building restoration.
- Add player repair targeting for destroyed hospital and street objects. Restore original lamp lighting, signal control and upright collision with persisted HP and cleared impact marks.
- Keep all intact scenery in the repair sight check and resolve visible open hospital leaves to their shared door action.
- Share byte-identical embedded avatar image sources across loaded originals. Preserve texture resolution, materials, UVs and independent sampler settings; release shared pixels only after their final owner leaves.
- Exercise authoritative damage and snapshots, real worker walking and work time, occupied restoration and retries; inspect floor joins and visible original entrance leaves in the authenticated browser gate.

## 0.15.85

- Fit the original hospital uniformly to its measured facade pitch and install all six playable storeys inside its enclosed walls. Remove the detached treatment wing and legacy solid upper-ward collision box.
- Keep the original facade, canopy, helipad, furnishings and textures; open only the original public entrance panes and the measured stair obstructions needed to connect successive floors.
- Connect reception, furnished wards and operating rooms with authoritative shared doors and original stairs. Generate and verify the full walking routes in both directions against actual shell and module geometry.
- Place hospital staff and patients on every floor; recover onsite casualties at a supported point of the same height, including staff interrupted halfway up the original stairs, and include hospital rooms and precise shell pieces in weapon occlusion.
- Add authenticated Chromium hospital navigation, shared-door animation and real rendered screenshots to the complete Docker integration gate.

- Restore measured ceiling lighting for both original shops within the existing six-light pool; calibrate occupied and outside strengths against actual day/night renders to preserve material detail.

## 0.15.84

- Consolidate player SMS, camera smoothing, measured weapon grips, handbrake oversteer and positional multiplayer audio from the 0.15.83 candidate.
- Synchronize destructible street lamps and signals, keep village lighting active at longer distances, and stage ambulance rescues with two paramedic avatars.
- Add passenger seats and NPC taxi destination selection along existing traffic routes.
- Add optional hotel TV with an official YouTube player or an operator-authorized direct video source. No permanent ntv live source is configured by default.
- Preserve the isolated distributed-world and community builder foundations. The hospital interior, production mesh, rear seats and general taxi routing are not part of this release.

## 0.15.83

- Fit remote/local avatar palms and two-bone arms to the actual visual prop mesh. Single-hand pistol and two-handed rifle/M16; articulate available original finger joints; cache the grip fit.
- Synchronize bounded non-graphic skin/clothing impact stains at avatar-local hit positions and preserve them until respawn or medical recovery.
- Cycle first-person, near shoulder and farther third-person cameras with V; use collision-aware inward snap and smooth outward recovery. Retain the existing independent vehicle cockpit/chase camera.
- Add server-local virtual SMS app, private account-scoped SQLite inbox, contact selector, unread count, notification banner and original two-tone sound. No external SMS delivery.
- Add offline and authenticated Chromium tests for original avatar/prop contact, private SMS persistence and isolation, camera switching and impact cleanup.


## 0.15.82

- Keep remote human players visible even before their original avatar loads. Extend real-avatar eligibility to 65 m while retaining detail budgets, and maintain inexpensive visible distance avatars to the camera range.
- Replicate authoritative PvP hit sequences and short skeletal flinch/collapse overlays without changing scoring, damage or immediate respawn.
- Add persistent independent hotel window and curtain actions. Open both hotel sashes with E; native individually destructible house panes in the Free World have independently persistent hinge and collision states.
- Test real original glazing in both plot orientations, two-player damage events and browser distance-avatar visibility.

## 0.15.81

- Replace uniform wheel scaling with torn original tire topology, preserving authored rim/hub dimensions, restoring the original mesh on repair and emitting bounded rubber fragments on burst.
- Independently operate the lower and upper construction cabin doors with E. Measure both actual openings, preserve the original stair, landing and railing geometry, and activate one of four precomputed collision states.
- Validate a continuous standing-height path on the real original staircase and upper entrance, replayed by the server solver, and verify tire damage and restoration on every original car LOD.

## 0.15.80

- Special visitor arrives as a taxi passenger with a separate NPC driver, exits at a clear curb and releases the taxi to its usual route.
- Bound blocked dropoff dwell to three seconds; exclude taxis from later scripted vehicle takeover.
- Reuse existing traffic and cached passenger seating; add arrival and departure regression coverage.
- Fix browser input suppressing throttle while Space was pressed; W + Space now reaches the stationary burnout solver. Preserve focus-loss braking and ordinary handbrake.
- Measure actual fitted GLB wheel volumes, including suspension travel, for independent game tire damage. Add burst event, drive-axle heat and repair integration tests.
- Apply burst-related speed limitation to wheeled cars, add damage indications and repair prompts even with full body HP, and render bounded rim sparks without fresh rubber tracks.

## 0.15.79

- Connect vehicle impacts to individually persistent, directionally toppled construction fences. Settled panels remain visible and traversable; they are not simulated as freely sliding rigid bodies.
- Measure the original lower site-cabin door and open/closed collision tiles during the full model build; synchronize E interaction and reject blocked door motion.
- Add four independent burst flags and thermal wear, low-speed burnout input, wheel hit zones, grip/speed degradation, visible wheel scaling and repair reset.
- Replace crash audio with license-checked CC0 material recordings, with separate heavy metal, fence, glass, timber, concrete and layered puncture effects. The burst uses recorded balloon Foley plus recorded bicycle puncture air escape.
- Keep the 20 Hz simulation, spatial collision indices, existing rendering quality and bounded audio/geometry budgets. Candidate must pass offline and full Docker checks before merge.

## 0.15.78

- Evaluate the four tire contacts independently against a spatially indexed road/loose-surface map; separate engine torque, adhesion, longitudinal wheelspin, wheel lock, rolling speed and lateral skid. Preserve authoritative swept chassis collisions and sprung suspension.
- Render distinct rubber and soil tread decals above the appropriate surface, feather their edges, fade them with simulation presentation time, and avoid repeated stationary burnout stamps. Use a fixed pooled tire smoke/dust batch and partial decal-buffer uploads.
- Rotate individual visible wheels from confirmed tire roll speed, including manual service vehicles with a valid wheel rig. Play the existing rubber recording only for hard-surface slip when material information is available.
- Add mixed-material, launch/lock, contact masking, track material/height and bounded particle regressions, plus a real WebGL pixel check for road lift, soil tint and decal expiration. Independent GTA III-inspired tuning, not a port of proprietary physics. Real vehicle tuning, appearance and device performance remain subject to play testing.

## 0.15.77

- Add persistent 60/120/display-rate presentation limits, deadline-based pacing without catch-up bursts, 20 FPS visible-menu cadence and hidden-tab render suspension. Keep native XR timing, authoritative physics and control sequencing.
- Reduce inactive snapshot and hidden hotel-preview work without abandoning leases or changing active-driving input cadence. Repeat unchanged idle controls at 500 ms (below the existing 800 ms stale guard); prevent local movement in an unfocused menu loop.
- Reuse exact stationary contact-shadow projections and suppress identical GPU buffer uploads; invalidate on pose and terrain changes. Reuse unchanged imported-model transforms, traffic ranking data and vector/quaternion scratch objects.
- Index exact vehicle bounds once for post-traffic pedestrian recovery; retain the complete original narrow-phase SAT checks. Add indexed/full-scan parity and operation-count regression, 21 display/cap combinations and geometry cache regressions.
- Preserve existing model, texture, lighting and visibility quality choices. Actual device temperature, sustained FPS and power consumption remain to be measured.

## 0.15.76

- Schedule the authoritative Free World independently of request cadence; maintain existing fixed integration steps, bounded catch-up and one authoritative state.
- Prioritize sequenced driving input over pending snapshots, with validation and stale command rejection. Cache private texture listings between actual mutations.
- Reuse exact chassis rotation and edge calculations; remove unnecessary planar SAT projection arrays and use the real 3D hull for tilted browser collisions.
- Lower the adaptive local vehicle buffer for stable networks, synchronize confirmed road-user presentation time, and render the minimap from cached static geometry and live visible poses each frame.
- Preserve existing quality choices; add regression coverage and timing diagnostics. Target-machine latency/FPS and remaining event timing require measurement.

## 0.15.75

- Offload independent NPC foot-route and native market path searches into bounded spawn-based Python processes using isolated geometry snapshots; keep all authoritative collision checks and mutations ordered in the host.
- Respect CPU affinity and Docker cgroup quota when selecting navigation workers; reserve a core, allow configurable fallback, and expose worker diagnostics in F3.
- Move Free World request encoding, HTTP and JSON decoding to a dedicated browser worker with same-origin authentication and no automatic replay of sent actions. Preserve direct unload keepalive and unsupported-browser fallback.
- Test process solver parity and the real Chromium worker. Update the existing collision-cache request regression to exercise the actual transport fallback and preserve token, session and scene-epoch assertions. No claim of full parallel physics or measured target FPS improvement.

## 0.15.74

- Remove corrective import color modes, synthetic materials and damage color multiplication. Retain the native glTF materials and color-space assignments; preserve unlit colors without the room's filmic tone curve.
- Validate embedded PNG decoding, linear material/vertex factors and native PBR reference pixels using a small mandatory real-browser WebGL test. Keep uploaded GLB bytes and hit/destruction behavior unchanged.
- Preserve the sprung chassis attitude through hillside impacts; use the rejected pose's actual contact manifold, angular impulses and terrain-integrated rebound. Sample projected tilted wheel positions, permit the supported uphill grade, and add hillside/tree contact regressions.

## 0.15.73

- Add reversible texture-priority and neutral-factor GLB color views alongside authored GLB and PBR modes. Avoid multiplying already-colored albedo by duplicate RGB tints; retain vertex alpha and untextured colors.
- Measure local cabin roof clearance and fit actual seated driver geometry once per avatar/seat; preserve steering pose and tilted chassis transforms.
- Add original GTA-III-inspired axle grip budgets, traction loss, steering lock and brake bias; derive individual grounded wheel skid state rather than drawing stripes from brake lights or steering input. Interpolate wheel state on the confirmed vehicle timeline; use bounded per-wheel road marks with intensity-dependent opacity and no marks in midair or on loose ground.
- Extend offline server and renderer regressions. Actual affected GLB, original vehicle appearance and real-time handling feel require in-game verification.

## 0.15.72

- Fix the overtaking regression fixture to supply terrain and exercise the real sprung chassis, collision rollback and completed retreat.
- Run the complete offline Python game regression suite in the mandatory GitHub workflow instead of a selected subset; retain asset-dependent tests in the full Docker build.
- Preserve the vehicle physics, GLB color fidelity and updater rollback behavior.

## 0.15.71

- Server-owned sprung 3D chassis, individual game handling profiles, wheel contact and driven-axle traction, gravity, airborne motion, landing, pitch/roll inertia and measured wheel anchors.
- Interpolate the actual body and wheel state; use three-axis convex vehicle volumes and fitted cabin driver/steering-wheel targets; maintain emergency-service ownership and recovery integration.
- Preserve user GLB base color, texture color space and vertex colors; default reversible original-color view, optional authored PBR scene lighting, no solid placement overlay.
- Targeted offline regressions for all seven vehicle profiles, spatial chassis collision and actual GLTFLoader color decoding. No full rigid-body rollover simulation.

## 0.15.70

- Revision- and door-aware spatial broad phase for simulation collisions; keep exact measured vehicle geometry and collision ordering.
- Adaptive confirmed-position playback with bounded jitter buffer, no repeated target clamping, and buffer-starvation diagnostics.
- Stable driving render budget and reduced repeated visual/UI work; preserve resident original models.
- NPC visual/audio perception, occlusion and individual reaction delays before evasive movement, instead of unconditional automatic evasion.
- Targeted offline regressions for awareness, occlusion, indexed collision parity and bursty vehicle snapshots.

## 0.15.69

- Predict nearby moving vehicle corridors and perform continuous collision-safe pedestrian evasions, with short visual hop and sprint, across ordinary, staff, returning and encounter NPCs.
- Resolve real pedestrian contacts as soft game-actor interactions rather than hard traffic stops for manual, AI, passive and emergency vehicle movement. Preserve actual building/car obstacles and safe loading/parking checks.
- Keep existing non-graphic NPC fall/damage cooldown and prevent invisible downed actors or repeat per-tick damage. Displace real player avatars when safe without adding a PvP damage rule.
- Fast offline regressions for clear/blocked evasion, slow moving vehicle contact, protected player displacement, tow truck, ambulance and normal AI traffic.

## 0.15.68

- CI: keep fast updater, offline game and renderer checks automatic; move complete Docker/GLB/HTTP/Chromium integration to a separate manual workflow. Local build validation, exact main-SHA update gate and rollback remain intact.

- Build-measured original interior partition walls, door apertures and open leaves, plus market backroom obstacles with matching server/client collision volumes.
- Measured accessible native house visit routes, height-aware local A* and door-aware walking; reject unreachable destinations instead of repeatedly walking into walls.
- Bounded overlap recovery across pedestrian roles and reset client interpolation after correction.
- Fix legacy collider rows without native door metadata.
- Asset-bound convex outlines from the five original passenger car GLBs and both service vehicles; use matching contact normals, footprint tests and safe pushing for all manual and idle vehicles. Verify both LODs and all 49 model pairings.
- Regression tests for original house access, overlapping NPCs without safe history and multi-level path nodes.

## 0.15.67

- Independent original house glazing, shared and persisted pane damage, bounded glass shards, exact pane repair and matching shell openings.
- Room switches and separate ceiling lights derived from the two original house floor/partition layouts; server-side persistent room state and reach validation, bounded local light budget.
- Continuous low-speed vehicle pushing, including parked and disabled cars, with swept collision-safe movement, weight resistance and unchanged hard-crash damage.
- Independent cockpit look and GTA-style orbit camera with obstacle pull-in, desktop and touch controls, and V/C view/reset keys.
- Required regression coverage for original window mesh identity, independent pane repair and persistence, room switch state, floor-aware lighting and vehicle camera transforms.

## 0.15.66

- Construction stair support, original excavator joint controls and persistent bounded earth edits; destructible non-structural construction fixtures.
- Vehicle crash momentum, original GLB deformation, bounded brake marks and speedometer.
- NPC paired text conversations and shopping paths; exclusive manual driving of idle ambulance and recovery truck, automatic service resumes afterward.
- Excavation is a coarse heightfield simulation; native hydraulic linkage, audio conversations and manual recovery/patient handling are not included.


## 0.15.65 – Accessible construction site and drivable excavator

- Replace the concrete-frame solid AABB with compact collision tiles generated from original GLB triangles; keep openings, shallow floor steps and real structural surfaces.
- Align the north gate with the clear machine lane and provide a second opening on the east side.
- Move the one existing excavator model into authoritative traffic, with measured dimensions, slow forward/reverse crawler travel, standstill pivot steering, brakes, entry/exit, shared ownership and a machine-sized camera/shadow. Never spawn a second static model, use a passenger-car substitute, or rejoin NPC traffic.
- Use the existing recorded truck-engine bank. The excavator keeps its authored arm pose; digging/boom controls and a dedicated track animation are not part of this patch.
- Require real-model walkable-entry and multiplayer excavator movement tests before merging.
- Replace the convenience store's simple built-in open case and gondolas with the already bundled, stocked original Tevy dairy chiller and four grocery shelf units (LOD1). Measure actual floor placement, retain the native checkout, and require unobstructed aisles and matching server collision records.
- Replace the old embedded refrigerator door assembly with a stocked original Tevy Glass Door Fridge Row, pinned v1 LOD1. Keep the walk-in cooler behind it. The five doors remain in the authored closed pose; no duplicate proxy or individual product meshes are generated.

## 0.15.64 – Live Window, Recorded Audio, Vehicle Shadows & Water

- Serve actual recorded WAV assets through the previously missing public HTTP route; require HTTP hashes, real Chromium decode and non-silent WebAudio output. Keep working engine banks even if the tyre sample cannot be decoded.
- Remove moving vehicles from the throttled static sun shadow map. Attach terrain-conforming contact shadows to each interpolated pose, including service vehicles.
- Allow player vehicles into genuine lakes, stall the engine, drift and sink onto the actual deeper bed, safely release the driver, prevent dry-land repair/towing and recycle out-of-sight wrecks. Preserve existing structures during the one-time lake depth migration.

- Separate authenticated public-window snapshots from shared clock/sleep consensus. Preserve the legacy combined API, room membership and fixed-coordinate perspective.
- Use one authoritative clock anchor, cancel stale requests on room changes, expose independent clock/preview/render diagnostics and verify actual render-target colour once per attached world.
- Require the real Chromium WebGL2 regression in the existing game-checks workflow, including account UI, delayed-preview isolation, live frames, player translation and CSP/local-asset checks. Upload diagnostics and screenshots.

## 0.15.63 – Recorded Vehicle Audio & Vegetation

- Replace broken vegetation catalogue URL discovery with eleven documented, version-pinned CC0 Tevy plant LOD1 sources. Use the existing build-time texture converter, meshopt decoding, safe quantized vertex transforms and existing near-field budgets. The historical poppy slot uses lupine as a documented visual substitution. Require actual downloaded/decoded plants and HTTP hash checks before release.

- Replace synthetic motor playback with actual local recorded engine loops; always require a pinned CC0 driving sample and tire squeal, optionally load complete four-band interior/exterior recordings and distinct recorded idle timbres.
- Bounded positional vehicle audio, RPM/load crossfade, gear-change dip, slip-driven recorded tire sound, shared decoded buffers and deterministic voice cleanup.
- Build-time media decoding and provenance, playback graph tests and delivered WAV integrity checks; no player-side third-party audio requests.


## 0.15.62 – Native House Stairs & Upper Floors

- Generate staircase treads and the real upper-floor slab footprint from the fitted original house meshes, preserving the stairwell opening.
- Share the physical profile between the server spatial index and browser fallback; support bounded steps and consistent NPC ground height at multiple elevations.
- Test ascending and descending stairways, both house orientations, and the separation between ground and upper-floor support.


## 0.15.61 – Stable Hotel Window Perspective

- Keep the hotel window display fixed in room coordinates and use the exact current off-axis texture crop with a rigid room-to-world transform.
- Refresh the image in every translated-eye frame, retaining the bounded idle world simulation cadence and render target resolution; pure look rotation does not invalidate the projection.
- Verify exact landmark rays, stationary display geometry and movement-frame render scheduling in the renderer regression suite.

## Modern village model candidates

- Download two modern CC0 house kits and a convenience store via the publisher detail API, verify source SHA-256, resize embedded textures while preserving geometry and scene hierarchy, and retain strict native geometry and delivery checks.
- Keep the existing café until a playable interior replacement is verified.

## 0.15.60 – Village Encounters & Window Coverage

- Add a bounded shared-world visitor event: approach a pedestrian, use existing game combat, take over a suitable traffic vehicle and leave via existing traffic AI; cooldown and finite driver roster.
- Keep the selected Sketchfab character separate from the event behavior. Use an existing licensed avatar until the requested GLB and rights are verified.
- Remove the old outdoor photograph and cover the entire projected window aperture.
- Recover overlapping pedestrians after vehicle movement, keep living pedestrians in collision checks, and reset stale render interpolation after a correction.
- Document selected village building sources without redistributing unverified files.

## 0.15.59 – Shared Night & Hotel Window

- Perspective live Free World window with throttled offscreen rendering and synchronized room daylight.
- Persistent shared day clock, unanimous active-player sleep vote, morning at 07:00, awake public-area members and expired room presence handled by the server.

## 0.15.58 – Service Lights & Automatic Updates

- Hide stale fallback beacons on imported service vehicles; animate native emergency-light materials or fit a verified cab-roof fixture.
- Host-only automatic update scheduler with exact successful main-push CI gate, persistent failed-revision quarantine, safe journal and admin controls.
- Phone System displays automatic update state and last 24 sanitized events; manual update and existing preflight/rollback safeguards retained.

## 0.15.57 – Original Doorway Build Fix

- Bounded mesh aperture correction for verified source obstructions in the timber house and noodle shop. Original materials, surrounding geometry and door leaves preserved.
- Validate actual installed open/closed door geometry in both street orientations; align recessed door collider and interaction with the original leaf.
- Keep strict real-GLB and server passage/cashier regressions.

## 0.15.56 – Native Door Access & Cashier

- Korrekte Ausrichtung außermittiger Originaltüren, geprüfter Türdurchgang und native metrische Kollisionswände.
- Kassiererin am Original-Kassenplatz statt alter Raumkoordinaten.
- Docker-Regression für tatsächliche native Gebäudezugänge und Kassenstation.

## 0.15.55 – Native Interiors & Vehicle Motion

- Versionierte Originalmöbel mit geometrisch geprüften Stellflächen und serverseitigen Kollisionsprofilen.
- Eingerichtete Haus-/Imbissmodelle statt unzugänglicher Fassaden, Markt mit separaten Originalregalen, Kasse und Kühlung.
- Proportionale Werkstattmaße und erweiterte Rolltorerkennung.
- Adaptive Fahrzeuginterpolation, weichere Kameraführung und richtungs-/massenabhängige Kollisionsimpulse.

## 0.15.54 – Original Building Models

- Originale GLBs ohne prozedurale Fassaden, Werkstattverkleidungen, zusätzliche Gebäude-Schilder oder doppelte Möbel.
- Build-generierte, hashgebundene native Maß-/Eingangsprofile und proportionale Skalierung; Originaltüren statt künstlicher Blätter.
- Serverplatzierung nutzt native Gebäudeabmessungen, sperrt nicht nachgewiesene Türaktionen und schützt vorhandene Spielerbauten.
- Werkstattfahrweg anhand echter Geometrie geprüft; bei ungeeigneter Einfahrt bleibt die Reparatur auf der Außenfläche. Kollisionshülle weiterhin vereinfacht.

## 0.15.53 – Workshop Shell Repair

- Native Werkstatt-Wandabdeckung nach permanentem Freischnitt prüfen; fehlende Wände auf vorhandenen Kollisionsflächen schließen statt gesamte Halle ersetzen.
- Physisch montiertes Schild, texturierte Metallverkleidung und begrenzte Innenbeleuchtung.
- Positive Regressionen für Rückwand/Seitenwände des tatsächlich heruntergeladenen GLB plus freien Fahrweg, Schaden und Wiederaufbau.

## 0.15.52 – Metric Buildings & Entrances

- Gemeinsame metrische Haus-, Laden- und Werkstattprofile mit unveränderten Grundstücken und persistenten Objekt-IDs.
- Korrekte Fenster-/Türfassade über der echten Bodenhöhe; getrennte GLB-Freischnitte und Schadensdarstellung.
- Werkstatthalle mit passierbarer 3,70-m-Einfahrt, Fundament und an der Fassade ausgerichtetem Schild.
- Regressionen für Maße, Fensterfüllungen, Türpassage und native Geometrie in beiden Ausrichtungen; zusätzlich reale heruntergeladene GLBs in Three.js mit Raycasts auf Eingänge und Fassaden.

## 0.15.51 – Model Source Integrity

- Automatischer Versuch für die fünf exakt gepinnten Premium-Fahrzeuge und aktualisierte offizielle Downloadhost-Kandidaten.
- Keine Verwechslung eines gewählten Premium-Autos mit einem alten GLB; Distanzproxy und Original-Fehler getrennt.
- Strenge CI-Prüfung der tatsächlich ausgelieferten Fahrzeugdateien und des bevorzugten Recovery Trucks; transparente NPC-Quellen.
- Fehlerhafte explizite lokale Stadtmodelle werden nicht mehr still ersetzt.

## 0.15.50 – Integration Follow-up

- Sichtbare Gebäudehülle statt rekursiver Bounds inklusive versteckter Kind-Meshes.
- Konsistente Höhe für vermessene Stadtgebäude; Regression für ausgeblendete GLB-Geometrie.
- Aktualisierte Admin-Sitzungs- und Starttest-Fixtures; vollständige Runtime-Modulliste und UID-Test.
- CI-Testserver mit zufälligem Zugriffstoken statt fehlschlagendem ungeschütztem Netzwerkstart.

## 0.15.49 – Integration Reliability
- Mehrstöckige Bodenmessung, korrekte Servicepausen und Kollisionsrückmeldungen.
- Rückzug bei blockierten Überholwegpunkten und Kollisionsindex-Resynchronisierung.
- Host-Update übernimmt lokale Fahrzeug- und NPC-Modellpakete.
- Wiederholte Asset-Konvertierung bleibt verlustfrei; beschädigte Ausgaben werden erkannt.
- Zusätzliche Integrationsregressionen.

- Automatisierte Host-/Docker-Integrationstests und HTTP-Prüfung der elf realen GLB-Assets.

## 0.15.48 – Fitted Buildings & Recovery Models
- Gemessene Gebäudehülle und Bodenhöhe, bereinigte Innenräume, passende Eingangstüren und Möbelgrenzen.
- Ein zusammenhängendes, bodengebundenes Krankenhausmodell mit freiem Eingang statt gestapelter Gebäude; separate Schadensbereiche und Lobby erhalten.
- Werkstattfundament, detaillierter lizenzierter Recovery Truck und Prüfung der nutzbaren Ladefläche.
- Lokale freigegebene GTA-kompatible GLBs beim regulären Update mit Vorrang und Herkunftsnachweis.

## 0.15.47 – Realistic Street Furniture
- Automatische CC0-GLB-Downloads für Ampeln und Laternen, lokale Texturkonvertierung.
- Servergesteuerte Original-Ampellinsen und instanzierte, zur Fahrbahn ausgerichtete Laternen mit Tag-/Nachtbeleuchtung.
- F3-Modellstatus, Ladefallback und Regressionen.

## 0.15.46 – Unified City Visuals
- Vier neue CC0-Stadtmodelle, gemeinsame automatische GLB-Konvertierung und lokale Asset-Auslieferung.
- Oberflächengebundene Beschriftung und lokale Schäden direkt an den Service-Originalmodellen.
- Echte niedrig aufgelöste Fahrzeug-GLBs auch in der Entfernung, unabhängiger Tevy-Download neben Premium-Fahrzeugen.
- F3-Modellstatus und Regressionen.

## 0.15.45 – Simplified Admin Update
- Dorfmodellpaket-Import aus dem Admin-Smartphone und zugehörige Clientlogik entfernt.
- Normaler Docker-Modellbuild, vorhandene Modellbanken und individueller GLB-Import bleiben erhalten.
- Angepasste UI-Regression.

## 0.15.44 – Service Model Delivery Fix
- HTTP-Freigabe des Service-Modellmanifests korrigiert.
- Download- und Konvertierungsdiagnose, GLB-Prüfung, Wiederholungsversuche und F3-Fehleranzeige.
- HTTP- und Manifest-Regressionstests.

## 0.15.43 – Service Models & Destruction
- Fünf lizenzierte Service-GLBs mit automatischen lokalen Downloads, Texturkonvertierung und sicherem Fallback.
- Persistente Gebäudeschäden, kollisionsfreier Schutt, Einsatzfahrzeug-Schäden und Wiederaufnahme von Bergungsaufträgen nach Reparatur.
- Optionale animierte NPC-GLBs, zusätzliche Modellquellen und F3-Modellstatus.
- Regressionen für Service-Schaden, Kollision, Reparatur und Importdarstellung.

## 0.15.42 – Hospital & NPC Recovery
- Gemeinsamer Bewegungs-/Schussrequest, verbesserte Free-World-Spielreichweite des M16.
- Krankenhaus, Rettungswagen, NPC-Bergungswarteschlange, Behandlung und Rückkehr derselben NPC-Identität.
- Krankenhaus- und Fahrzeugkollisionen, überarbeitete mehrphasige Fallpose, Minimap/F3 und Regressionstests.

## 0.15.41 – Smart Traffic & NPC Drivers
- Bedarfsgeregelte Ampeln an drei Kreuzungen, exklusive Freigaben, begrenzte Blockierungszeit.
- Kollisionsgeprüftes Überholen/Umfahren stehender Fahrzeuge, Rückzug bei blockierten Manövern, vorausschauende Bremsung.
- Unabhängige Spieltreffer und Ausstieg/Defeat-Zustand der NPC-Fahrer, Abschleppaufträge für fahrerlose Fahrzeuge.
- Sichtbare Ampeln, F3-Verkehrsdiagnose und Regressionen.

## 0.15.40 – Repair & Recovery Reliability
- Feinere NPC-Wegsuche, Türöffnung, alternative Reparaturarbeiter und kürzere Wartezeit.
- Einheitliche Fallereignisse bei Schuss- und Fahrzeugtreffern; zeitbasierte Baumdarstellung für später eintretende Clients.
- Kollisionsgeprüfter Hin- und Rückweg beim Abschleppen, Ladefläche/Rampe, gekoppelte Wrackpose und flexible Werkstattausfahrt.
- Diagnose für Reparatur- und Abschleppaufträge sowie zusätzliche Regressionen.

## 0.15.39 – Village Animation Test Fix
- Türanimations-Testfixture um die neue Waldkomponente ergänzt; echte Baumfall-Animation und deren Cleanup gemeinsam mit der Türanimation geprüft.
- Keine Laufzeitfunktionen oder Build-Prüfungen deaktiviert.

## 0.15.38 – Living Village & Vehicle Audio
- Automatische, sichtbare Reparaturaufträge für Dorfbewohner, begrenzte Wegsuche, Kollisionsschutz und Wiederaufnahme der ursprünglichen Tätigkeit.
- Fahrzeugkontakt kann Bäume fällen; animierte Fallrichtung, persistenter Stumpf und Nachwachsen, inkrementelle Waldkacheln.
- Synchronisierte Aufprallereignisse mit materialabhängigen, positionsbezogenen Geräuschen und Reparatur-Audio.
- Optionale CC0-Motoraufnahme mit Drehzahl-/Lastüberblendung, lokaler Speicherung, Herkunftsmanifest und synthetischem Fallback.
- F3-Diagnose und zusätzliche Regressionstests.

## 0.15.37 – Arcade Driving & Recovery Queue
- Erreichbare Wracks zuerst: Anfahrts-/Ladebereichsprüfung, Rückstellung blockierter Aufträge, direkte Umplanung, Wiederholungsversuche.
- Serverbasierte Arcade-Fahrphysik mit fünf Fahrzeugprofilen, automatischem Getriebe, Drehzahl/Last, Lenkungs- und Haftungsmodell, Handbremse, Ausrollen und Kollisions-Substeps.
- Variabler Motorsound, Schaltgeräusche, Reifen- und Rollgeräusche, Gang-/Drehzahlanzeige, schnellere Steuerungsabfragen und Verfolgerkamera.
- Regressionstests für Antriebsprofile, Mehrfach-Wrack-Auswahl, Steuerung und Soundparameter.

## 0.15.36 – Build Regression Fix
- Veraltete Vegetations-Textprüfung durch Funktionsprüfung mit und ohne Tankstelle sowie fehlender optionaler Szenerie ersetzt. Keine Spielmechanik oder Docker-Prüfung entfernt.

## 0.15.35 – Vehicle Impacts, Recovery & Fuel Station
- Spielerfahrzeuge können NPCs umfahren; serverseitiger Knockdown, Trefferpunkte, Aufstehen und Respawn.
- Kontaktbasierte Beschädigung und Zerstörung von Voronoi-Wandteilen, Türen und Möbeln mit aktualisierten Kollisionsflächen, persistentem Gebäudeschaden und Fahrzeugzustandsverlust. Fahrzeuge können durch freie Öffnungen weiterfahren.
- Ausgestiegene Fahrer bleiben reguläre Welt-NPCs mit stabiler Identität, Spaziergängen, Treffer-/Verletzungssystem und wiederverwendetem Charaktermodell; begrenzter Fahrerpool.
- Tankstelle und offene Werkstatt an der Hotelzufahrt, Minimap-Marker, ein Abschleppwagen mit begrenzter Wegsuche und sichtbarem Transport zur Werkstatt. Reparierte Fahrzeuge fahren wieder auf den Verkehrsring, sofern ein Fahrer verfügbar ist.
- Schutz vor Wiederaufbau und Türschließen in Fahrzeuge; gebündelte Wandtransaktionen, begrenzte Trümmer, erweiterte F3-Anzeige und Regressionstests für Bergung, Fahrerwechsel, Fahrzeugtreffer und befahrbare Wandöffnungen.

## 0.15.34 – Realistic Drivers & Vehicle Destruction
- Realistische Rocketbox-Fahrer mit gemeinsamem Avatar-Cache, gestaffeltem Laden, angepasster Lenkradpose und Wiederverwendung beim Aussteigen.
- Serverseitige Schadensstufen mit Rauch, Brand, zeitgesteuerter Explosion, Fahrerflucht, verkohltem Wrack und anschließender Reparatur; Explosionsschäden an nahen Fahrzeugen.
- Stärkere Karosserieverformung, Fensterverlust am Wrack, begrenzte Rauch-/Feuerpartikel, gemeinsame Lichtquelle und synchronisierter Explosionssound.
- F3 zeigt Fahrer-Echtmodelle, Brände und Wracks. Sichtweite und Renderoptimierungen aus 0.15.33 bleiben erhalten.
- Regressionstests für Schadenszustände, Ereignisnummern, Reparatur, Partikelbudget und Audio.

## 0.15.33 – Resident Vehicles & Local View
- Stabile Original-Fahrzeugmodelle unabhängig von FPS-Profilen, normale LOD1 und eigene LOD0 bevorzugt, gestaffelte Importe und erneute Versuche nach Ladefehlern. Bereits geladene Fahrzeuge bleiben beim Ausblenden im Speicher.
- Free World: normale Kamerareichweite 130 m statt 600 m, weicher Nebel bei 75–95 m, bei Regen näher. Fernsicht im Zielfernrohr bis 330 m; Himmel und Wetter bleiben erhalten.
- Distanz-Culling für Gebäude einschließlich Türen und Bruchflächen sowie Baumgruppen; F3 zeigt Sichtweite, Originalfahrzeuge und Ladevorgänge. Spielphysik und Weltgröße bleiben unverändert.
- Regressionen für Fahrzeugidentität, Sichtweite, Zoom und Entfernungsprüfung.

## 0.15.32 – Resident Avatar Recovery
- Acht Dorf-NPCs erhalten ein eigenes stabiles Rocketbox-Budget; keine Rückstufung bereits geladener Bewohner bei einem Frame-Stall.
- GLB-Vorlagen pro Identität wiederverwenden, getrennte Skelette und Materialien, gemeinsame unveränderliche Geometrie und Texturen, begrenzter ungenutzter Cache und sichere Ressourcenfreigabe.
- In-place-Upgrades, gestaffelte Modell-Ladevorgänge, erneute Versuche bei echten Ladefehlern und erweiterte F3-Statusanzeige.
- Regressionen für Bewohnerbudgets, Beibehaltung der Modelle, getrennte Skelette, UUID-Animationen und Ressourcenbesitz. Autoritative Welt und NPC-Simulation unverändert.

## 0.15.31 – Frame Pacing & Stable Lighting
- Sofortiger Stutter-Schutz ab 100 ms Framezeit, 20 s Erholungspause, Spitzenwerte im F3-Monitor.
- Stabilere NPC-Detailauswahl mit maximal einem Rig-Wechsel je Sekunde, wiederverwendete exakte Modellgrenzen und leichtere Verkehrsdarstellung im niedrigsten Profil. Eigenes Fahrzeug bleibt priorisiert.
- Feste Licht-Slots für Straßenlampen, Innenräume und Verkehr statt wechselnder Shader-Lichtanzahlen. Inaktive Slots haben Intensität null; die Zahl gleichzeitig lokal beleuchteter Lampen ist begrenzt.
- Diagnose pro Frameabschnitt und Regressionstests für lange Frames, Detailbudgets und konstante Lichtanzahlen. Keine Änderung der Spielphysik oder Server-Simulation.

## 0.15.30 – Adaptive Free World Rendering
- Adaptive, hysteretische FPS-basierte Qualitätsstufen für interne Pixelzahl, Sicht-/Detailbudgets, Regen, Vegetation und Reflexionspasses. Hotel und autoritative Server-Simulation unverändert.
- Leichte animierbare Distanzfiguren, begrenzte hochauflösende NPC-Modelle, serielle Avatar-Upgrades, reduzierte Posenfrequenz in der Ferne. Sitzpose von Fahrern nur bei Modell-/Zustandswechsel.
- Dritte leichte Fahrzeug-LOD, priorisiertes eigenes Fahrzeug, begrenzte Anzahl hoher/mittlerer Fahrzeugdetails, Distanzhysterese und gedrosselte Modellimporte.
- Räumliche Baumgruppen, gebatchte Straßenrequisiten, entfernte Innenraumdetails/Lichtquellen ausgeblendet und Sonnen-Schattenkarten mit begrenzter Aktualisierung.
- F3-Diagnose und Schalter im Smartphone. Regressionen für Qualitätsregelung, Figuren-/Fahrzeugbudgets, Animation, räumliche Baumgruppen, Straßen-Instanzen und UI.

## 0.15.29 – Server-prepared Free World
- Serverseitig vorbereitete, geteilte Gebäude-Kollisionsgeometrie und räumlicher 8-m-Index für lokale Bewegung, Boden, Strahlen und Bauvorschau. Cache-Epoch vermeidet erneute Übertragung unveränderter Kollisionsdaten. Exakte Tests und lokale Eingabereaktion unverändert; kompatibler Fallback.
- Einmalig vorberechnete Geländefarbe und Materialmischung als kompakte fünf 8-Bit-Kanäle pro Gitterpunkt; keine Änderung an Höhe, Geländephysik oder Spielstand.
- Block-Meshes bleiben bei fremden Weltrevisionen erhalten; Reparaturgeometrie pro Gebäude wiederverwendet; Regendach-Cache bei kosmetischen Treffern erhalten; Vegetation beim Eintritt nur einmal mit Hindernissen erzeugt.
- Regressionstests für räumliche Indexabfragen, Cache-Aktualisierung, Geländedaten und Fallback. 3D-Rendering bleibt im Browser.

## 0.15.28 – Vehicle Damage & Smooth Traffic
- Serverseitiger Fahrzeugzustand mit vier Schadenszonen, Kollisions- und Spieltrefferschäden, eingeschränkter Motorleistung und fahruntüchtigen Wracks. R repariert ein unbesetztes, angehaltenes Fahrzeug in Reichweite. Wiederaufbereitung entfernter Wracks und Schaden innerhalb der laufenden Welt, keine SQLite-Migration.
- Lokale, ereignisgesteuerte Karosserieverformung, mattere Lackierung, ausgeschaltete Lichter bei Totalschaden. Gemeinsame GLB-Vorlagen bleiben unverändert; keine Verformung pro Frame.
- Zeitgestempelte NPC-Fahrzeuginterpolation mit 360-ms-Puffer, Drehung über den kurzen Winkelweg, stetiger Rad-/Lenkbewegung und vorausschauendem Bremsen. Lokale Steuerung und bestehende Kollisionshülle bleiben serverautoritativ.
- Neue Regressionstests für Interpolation, Kollisionsschäden, Wracks und Wiederherstellung. Keine neue Rendering-Stufe.

## 0.15.27 – Free World Performance
- Pflanzen-Instanzpuffer mit geometrischem Kapazitätswachstum werden bei Bewegung wiederverwendet; weniger Rebuilds, reduzierte entfernte Geometrie und Lambert-Materialien, begrenztes Nahdetailbudget und keine Fernpflanzen-Schattenabfrage. Pflanzensites und Kollisionslogik unverändert.
- Seespiegelungen teilen ein globales Budget von fünf Renderings/Sekunde und je See 2,5/Sekunde, mit 256×256 statt 512×512 Pixeln. Bodenvegetation wird nur aus der Spiegelung ausgeblendet; Wasserwellen, Regenringe und Gelände bleiben sichtbar.
- Free-World-Pixeldichte maximal 1,25 (2k) bzw. 1 (1k/Mobil); Hotel/Studio unverändert. Regressionstests für Puffernutzung, Geometrie- und Reflexionsbudgets.

## 0.15.26 – Natural Environment
- Deterministische, instanzierte Wiesenvegetation mit Gräsern, Wildblumen, Farnen, Sträuchern und Hecken; Schilf, Rohrkolben, Seerosen und Ufersteine. Wetterabhängiger Wind, Höhenkartenanpassung, freie Straßen/Wanderwege und Bauflächen. Begrenztes Nahbereichs-Dreiecksbudget.
- Automatische optionale Pflanzen-Downloads im Docker-Build: offizielle Vinish-Kataloglinks, strukturgeprüfte GLB-Dateien und CC0-Pflanzentexturen von Poly Haven; lokale Bereitstellung, Lizenznachweise, SHA-256 bzw. Anbieterprüfsummen, lokale Ersatzgeometrien bei Netz-/Formatfehlern.
- Seeoberflächen mit 512x512-Szenenspiegelungen, feinen Wellen, Regenringen, Tiefenfärbung und transparenten Ufern. Begrenzte Reflexionsupdates, keine rekursiven Seespiegelungen. Unveränderte Geländephysik und Spielstände.
- Neue Offline-Tests für Downloadvalidierung, Pflanzenplatzierung, Geometriedaten und Wasseroberfläche.

## 0.15.25 – Premium Vehicles
- Fünf bereitgestellte Vinish.dev-Originalmodelle mit eingebetteten Texturen, vier separaten Rädern, Lenkrad und Innenraum; ergänzend fünf lokal vorbereitete, reduzierte Detailstufen. Einmaliges ZIP-Paket unter `optional-vehicles/Second-Live-Premium-Vehicles.zip`; SHA-256, Format, Szenen-Pivots und Dreiecksbudget werden beim Build geprüft.
- Alle fünf Modelle in der NPC-Flotte; drei gelbe Luxury-SUV-Taxis mit Taxischild. Modellbezogene Fahrerpositionen und Innenkamera, animierte Lenkräder und Radrotation, passende native Lichtmaterialien. Proportionale Skalierung in die bisherige Kollisionshülle; unveränderte Fahrphysik.
- Originalpaket hat Vorrang vor früheren Fahrzeugdownloads. Bei vorhandenem Paket keine externen Fahrzeugdownloads. Modell- und Lizenznachweis in den Einstellungen und im Repository.
- Neue Smoke-Checks für Modellverteilung, Ausrichtung, Maßstab, Lackierung und Kamera. Bestehende Fahrzeugübernahme und Steuerung bleiben unverändert.

## 0.15.24 – Realistic Vehicles
- Erlaubt Meshopt/Basis-GLBs von Tevy; Offline-Konvertierung eingebetteter KTX2-Texturen nach PNG mit Integritätsprüfung, ohne Browser-Worker oder Änderung der CSP. LOD0/1/2, alternative verfügbare Detailstufe, Diagnose bei Importfehlern.
- Neue geschwungene lokale Karosserien mit Radöffnungen, Alufelgen, Glas, Lackreflexionen und Details; importierte Modelle verdecken die bisherigen Ersatz-Lichtquader. Benannte Lichtmaterialien werden animiert.
- Die Fahrsteuerung wird nach vier Sekunden ausgeblendet und per H wieder angezeigt. Tacho und Ein-/Ausstieg bleiben aktiv; Fadenkreuz während der Fahrt verborgen. Kurze Statusmeldungen laufen auch beim Sitzen/Fahren ab.
- Regressionstests für Konvertierung und Fahrzeug-Hinweise; unveränderte Server-Fahrphysik.

## 0.15.23 – AI Traffic Hotfix
- Isolierte UI-Testumgebungen für `freeKey`, `freePrimary` und `freeSecondary` initialisieren `freeState`. Behebt den Docker-Fehler `ReferenceError: freeState is not defined` aus 0.15.22.
- Veraltete Quelltextprüfungen an Fahrzeugzustand, Kollisionsabfrage, NPC- und Peer-Synchronisation angepasst; Tests für gesperrte und wieder freigegebene Tastatur- und Mausaktionen ergänzt. Keine Tests entfernt und keine Fahrzeugfunktionen deaktiviert.

## 0.15.22 – AI Traffic
- Elf serverseitig synchronisierte Fahrzeuge: acht Pkw und drei Taxis, davon ein wartendes Taxi beim Hotel. NPC-Verkehr mit Rechtsverkehr, Kurven, Bremsen vor Hindernissen und Fußgängern.
- Fahrzeuge in Reichweite übernehmen, NPC aussteigen lassen, selbst fahren und wieder aussteigen. Exklusive Belegung, serverseitige Geschwindigkeits- und Kollisionsprüfung, Freigabe bei Sitzungsende. Vereinfachte Arcade-Fahrphysik.
- Animierte Räder, Lenkung, Blinker, Bremslichter und Nachtlichtdarstellung; Fahrer, Geschwindigkeitsanzeige, Motorgeräusch, Innen-/Außenkamera, Touch-Steuerung und Minimap.
- Optionale versionierte Tevy-GLBs (CC0, LOD1/LOD2), geprüfte Dateistruktur und lokale Ersatzkarosserien ohne externe Browser-Anfragen. Neue Tests für Übernahme, Steuerung, Belegung und Darstellung.

## 0.15.21 – Country Roads
- Rund 800 Meter neue Landstraßen, Hotelzufahrt und verbundene Rundstrecke mit beiden Dorfanschlüssen. Drei Verzweigungen, Kiesrandstreifen, weiße Randlinien und gestrichelte Mittellinien. Drei gebündelte, geländefolgende Meshes mit wetterabhängiger Asphaltoberfläche; Minimap zeigt die tatsächlichen Trassen.
- Straßen-Metadaten werden einmalig in bestehende Gelände-Datensätze migriert, ohne Höhenwerte, Seen, Wege oder Spielerbauten zu ändern. Deterministische Freihaltung der Trassen von Baumstämmen; gespeicherte Baumzustände bleiben erhalten.
- Regressionstests für Migration, zusammenhängende Trassen, Abstand zu Seen und Gebäuden, Baumzustand, Geometrie, Markierungen und Wetterdarstellung. Keine neuen Downloads oder Änderungen am Hotel.

## 0.15.20 – Natural Landscape Hotfix
- Free-World-Snapshot normalisiert fehlende, null- und nicht-ganzzahlige Revisionen auf den vollständigen Snapshot; verhindert den Python-TypeError aus 0.15.19. Gültige Revisionen behalten die bisherige inkrementelle Synchronisation.
- Regressionstest für fehlende und fehlerhafte Revisionen, Erstbeitritt und unveränderte Revision. Temporäre SQLite-Verbindung im Gelände-Migrationstest wird explizit geschlossen.
- Keine Änderung an Gelände, Bäumen, Seen, gespeicherten Bauwerken oder Datenbankstruktur.

## 0.15.19 – Natural Landscape
- Persistente, gemeinsam genutzte Höhenkarte für Berge, Geländephysik, Baumstandorte und Bauobjekte; Migrationsschutz für vorhandene Bebauung.
- Drei kurvige Wanderwege, zwei flache Seen mit animierter, wetterabhängiger Wasseroberfläche und Minimap-Darstellung; langsameres Waten.
- Zusätzliche Wälder und feinere, instanzierte Blatt- und Nadelgruppen; optionale CC0-Fototexturen von Poly Haven mit Prüfsummen und lokalem Fallback, ohne schwere Originalbaum-Geometrien.
- Neue Gelände- und Geometrie-Regressionstests; Wetter und Dorfbestand bleiben erhalten.

## 0.15.18 – Hotel Corridor
- Alle 24 Flurtüren mit vorhandenen Eichen-Fototexturen, separaten gefasten Türblättern und Zargen, Schattenfugen, Kartenlesern, Metallhebeln, Türspionen und kleineren Zimmer- und Namensschildern. Free-World-Eingang als zweiflügelige Metalltür mit satinierten Glasflächen und Griffen.
- Dreidimensionale Milchglas-Wandleuchten mit Metallfassung und runde versenkte Deckenstrahler. Warmes lokales Licht an echten Lampenpositionen mit einem festen Pool aus sieben Decken- und vier Wandlichtquellen; keine zusätzlichen Schattenkarten. Geometrie je Material zusammengefasst und zwischen Wiederholungen geteilt, vorhandene Fototexturen unverändert.
- Neue Renderer-Smoke-Checks für alle Türpositionen, freigegebene Geometrie, Beschläge, Lampen, Lichtbudget und unveränderte Textur-Repeats. Bestehende Flur-, Zimmer- und Free-World-Interaktionen und Raumprojektionen bleiben erhalten. Keine zusätzlichen externen Assets.

## 0.15.17 – Shop Staff
- Zwei zusätzliche, gemeinsam synchronisierte Mitarbeiter im Markt und Café. Eigene Hemden, dunkle Hosen und prozedurale Schürzen, dezente Arbeitsgesten, feste Kassenposition und Blick zur Kundenseite. Bestehende Rocketbox-Modelle; keine zusätzlichen Downloads oder Namensschilder.
- Kassenterminals zur Mitarbeiterseite gedreht, ohne Möbelpositionen, Kollisionsvolumen oder IDs zu ändern. Arbeitsplatz wird nur bei intakter Kasse, Boden und freiem Standplatz besetzt. Personal bleibt unbewaffnet und erhält keine Patrouillen oder Vergeltungsangriffe; bestehende NPC-Schadens-/Respawn-Mechanik bleibt erhalten, keine Punkte für Personal.
- Neue Server- und Renderer-Smoke-Tests für Arbeitsplätze, Kleidung, Animation, Wiederbesetzung und Kollision. Keine Änderung am Hotel oder Wetter.

## 0.15.16 – Dynamic Weather Hotfix
- Audio-Hüllkurve erzeugt an stillen Grenzen kanonisches `0` statt `-0`. Behebt den strikten Donner-Smoke-Test im Docker-Build, ohne die Testprüfung abzuschwächen oder den Klang zu ändern.
- Regressionstest für alle sieben synthetisierten Soundeffekte, vier Varianten und drei Abtastraten (16, 44,1 und 48 kHz). Wetter und übrige Spielfunktionen bleiben unverändert.

## 0.15.15 – Dynamic Weather
- Gemeinsamer dynamischer Wetterzyklus in der Free World: heiter, bewölkt, Regen, Gewitter und Aufklarung. Weiche Übergänge, animierte prozedurale Wolken, lokale windbewegte Regenstreifen, entfernte Blitze, angepasste Sichtweite und Beleuchtung. Der vorhandene Tag-/Nacht-Zyklus bleibt unabhängig erhalten.
- Dächer und selbst gebaute Unterstände schützen vor Regen anhand der vorhandenen Kollisionsgeometrie. Zerstörte Dächer lassen Regen wieder durch. Regengeräusch und verzögerter Donner werden lokal synthetisiert; drinnen gedämpft und über die vorhandene Lautstärke steuerbar. Wetteranzeige im HUD. Keine zusätzlichen Schattenkarten oder externen Assets, kein Gewitterschaden.

## 0.15.14 – Shared Seating
- Stühle in den Dorfhäusern und im Café mit E bzw. Touch benutzbar. Gemeinsame Sitzplatzbelegung, serverseitig geprüfte Sitzposition und freier Aufstehplatz. Sitzpose aus dem Hotel auf die vorhandene Stuhlhöhe und Ausrichtung angepasst, inklusive abgesenkter Kamera und Darstellung für Mitspieler. Aufstehen bei zerstörtem Sitz oder Boden; Freigabe bei Respawn und Verbindungsende. Keine Änderungen am Hotel, NPC-Routen oder den Gebäudemodellen.

## 0.15.13 – Living Interiors
- Alle sechs vorhandenen Erdgeschosse erhalten 80 detaillierte Einrichtungsgegenstände: Wohn-, Schlaf- und Essbereich, Küche, Marktregale mit Waren und Kasse sowie Café-Tische, Stühle und Kaffee-Theke. Prozedurale Modelle mit Holz- und Stofftexturen, ohne neue externe Downloads. Bestehende Gebäudemodelle bleiben erhalten.
- Einrichtung besitzt gemeinsame Kollisionsvolumen, persistente Schadenszustände, lokale Einschussmarkierungen und Wiederaufbau über R bzw. Umschalt+R. Die alten Wand- und Tür-IDs bleiben unverändert; bei bestehenden Spielerbauten wird kollidierende Standard-Einrichtung ausgelassen.
- Warme Innenbeleuchtung, nachts heller. Maximal vier nahe Innenraum-Punktlichter ohne zusätzliche Schattenkarten. NPCs bleiben bei ihren bisherigen Besuchen länger im Gebäude, wenden sich zu passenden Möbeln und erhalten dezente Blick-/Gestenanimationen. Keine neuen NPCs oder vollständige Sitz-/Handlungsanimationen.

## 0.15.12 – Bundled Village Assets
- Docker-Build unterstützt das vorbereitete Quaternius-Modell-ZIP direkt im Git-Checkout. Sobald das Archiv in `optional-village/Second-Live-Quaternius-Village-Models.zip` liegt, wird es anhand der fest hinterlegten SHA256-Prüfsumme geprüft, entpackt und mit den bestehenden GLB-Sicherheitsprüfungen validiert. Kein separater Admin-Import für das Standardpaket nötig. Bereits installierte Modelle im Datenvolume bleiben vorrangig; bei fehlendem ZIP bleiben die bisherigen Fallbacks verfügbar.
- Admin-Modellimport in einen optionalen aufklappbaren Bereich verschoben; vorhandene Modellanzahl und Status werden weiterhin angezeigt.

## 0.15.11 – Open Village
- Alle sechs Dorfgebäude besitzen begehbare, straßenseitige Eingänge. Die Türen schwenken nach innen und können mit E oder der Touch-Interaktion geöffnet und geschlossen werden. Die Original-Türgeometrie wird aus den vorbereiteten Quaternius-Modellen getrennt; andere Modelle verwenden eine passende Ersatztür. Client und Server nutzen dieselbe Öffnung im Voronoi-Kollisionsraster. Türen bleiben zerstör- und reparierbar; beschädigte Teile und Texturen bleiben erhalten. Schließen ist bei belegtem Durchgang gesperrt, Türen schließen nach etwa sieben Sekunden automatisch. Offene Türblätter haben vereinfachte Kollision.
- Vier bestehende männliche NPCs plus zwei weibliche Rocketbox-NPCs (Emma und Olivia). Alle sechs folgen Gehweg-Patrouillen mit zeitversetzten Besuchen in ihren zugeordneten Gebäuden, öffnen Türen und verlassen sie wieder. Die bisherige Bewegungsinterpolation und Trefferreaktionen bleiben erhalten. Namensschilder über NPCs entfernt; Spielernamen unverändert.
- Begehbare Erdgeschossflächen, noch keine Einrichtung, Obergeschoss-Treppen oder vollständige Innenraum-Navigation. Keine neuen externen Modelle oder Modellimporte erforderlich.

## 0.15.10 – Clean Impact Surfaces
- Großflächige prozedurale Rissmuster und Abdunklung bei Treffern an Dorfgebäuden entfernt. Originaltexturen bleiben unverändert; nur lokale Einschussmarkierungen und tatsächlich ausgebrochene Bauteile sind sichtbar. Schadensstufen, Bruchphysik, Schatten und Reparatur bleiben erhalten. Hotelzimmer unverändert.

## 0.15.9 – NPC Hit Reactions & World Impact Marks
- NPCs erhalten serverseitige, vereinfachte Trefferzonen und sichtbare, reversible Körperreaktionen. Ein Kopftreffer beendet den NPC-Spielzustand sofort und löst die schnelle Fallanimation aus. Beinverletzungen verändern Schritthaltung und Bewegungstempo bis zum Respawn; Körpertreffer lösen kurzes Taumeln aus. Gesunde Laufanimation und bisherige Respawn-Zeiten bleiben unverändert. Keine neuen MoCap-Clips oder Ragdoll-Simulation.
- Das Scharfschützengewehr nutzt in der Free World bis zu 300 Spielmeter statt der bisherigen 8-m-Baureichweite. Server-Ray und sichtbare Schussspur verwenden dieselbe Reichweite. Gelände, Eisgrenze und intakte Kollisionen begrenzen die Spieltreffer. Hotelzimmer und Baureichweite bleiben unverändert.
- Einschussmarkierungen auf Gebäuden, Blöcken, Baumstämmen, Gelände und passenden Modelloberflächen verwenden das Decal-System und die Schadentexturen des Hotels. Serverbestätigte Markierungen werden gemeinsam in SQLite gespeichert (384 insgesamt, maximal 12 pro Ziel); Reparatur, Zerstörung und Verschieben entfernen zugehörige Markierungen. Projektion auf die tatsächliche Modelloberfläche, Bruchmasken schneiden Markierungen an beschädigten Gebäuden ab. Fehlende passende sichtbare Oberflächen werden übersprungen.

## 0.15.8 – NPC Cold Start Fix
- Beim Betreten der Free World wird die NPC-Simulation vor dem ersten Snapshot auf den aktuellen Serverzeitpunkt gebracht. Zusätzlich enthält jeder NPC-Snapshot einen aktuellen Serverzeitstempel, unabhängig vom letzten Bewegungsschritt.
- Der Client erkennt veraltete oder unterbrochene Bewegungshistorien, richtet den Puffer sofort auf die aktuelle Zeitleiste aus und überspringt nicht mehr minutenlang alte Zeitbereiche. Erstinitialisierung und Respawn beginnen beide an der tatsächlich dargestellten Position im Bewegungspuffer statt an der neuesten Paketposition. Laufanimation, Geschwindigkeit, Patrouillen und Laternen bleiben unverändert.

## 0.15.7 – Sidewalk Patrols & Streetlights
- Die vier Trainings-NPCs patrouillieren jetzt auf den beiden durchgehenden Gehwegen, jeweils zwei pro Straßenseite. Startpunkte, Ausweichpositionen bei der Initialisierung und normale Patrouillenziele liegen auf der Pflasteroberfläche (7,5 cm über dem Gelände). Verfolgung bei einem Angriff bleibt möglich, danach kehrt der NPC zum Gehweg zurück. Schrittanimation, Bewegungspuffer, Todesanimation und Respawn-Verhalten bleiben unverändert.
- Acht versetzt angeordnete Straßenlaternen mit echten warmweißen 3D-Punktlichtern, jeweils 17 m Reichweite. Leuchten blenden bei Dämmerung sanft ein und morgens aus; Straße, Gehwege, Fassaden und nahe Vegetation erhalten lokales Licht. Keine zusätzlichen Schattenkarten und keine globale Aufhellung der Free World.

## 0.15.6 – Natural NPC Gait
- Free-World-NPCs laufen mit 1,35 m/s wie der Hotelservice. Der Server überträgt zusätzlich einen kurzen Bewegungsverlauf mit 20 Hz, sodass der Client gleichmäßige Bewegungsabschnitte statt einzelner Paketpositionen interpoliert.
- Die Darstellung nutzt einen ruhigen Zeitpuffer von 500 ms und eine begrenzte Taktkorrektur. Die Schrittgeschwindigkeit stammt aus dem Bewegungsabschnitt, nicht aus winzigen Positionsdifferenzen einzelner Bilder. Niedrige Bildraten verlangsamen den Schrittzyklus nicht künstlich.
- Stand- und Laufanimation bleiben aktiv und werden stufenlos gewichtet. Keine wiederholten Neustarts oder übereinanderliegenden Überblendungen. Bei einer längeren Paketunterbrechung wartet die Figur ohne Rückwärtssprung; die letzte bestätigte Position wird nicht überschritten.
- Drehpause am Patrouillenende auf 650 ms verlängert. Todesanimation, Liegezeit, Respawn und Hotel-NPCs bleiben unverändert.

## 0.15.5 – Continuous NPC Locomotion
- Free-World-NPCs werden vor dem Laden der Rocketbox-Animationen als NPC markiert. Wie beim Hotelservice entfernt der Loader horizontale Root-/Hips-Bewegung aus den Animationsclips. Die Weltposition wird ausschließlich durch den servergesteuerten Bewegungspfad bestimmt; Schritt- und Hüftanimation bleiben erhalten.
- Der Darstellungszeitpunkt läuft monoton und interpoliert ausschließlich zwischen bestätigten Positionspaketen (420 ms Puffer). Keine Vorhersage über die letzte bekannte Position hinaus; verspätete und doppelte Pakete werden ignoriert. Bei einer längeren Unterbrechung bleibt der NPC stehen, statt vor- und zurückzuspringen.
- Blockierte Patrouillen warten auf einen freien Weg, ohne ständig die Richtung zu wechseln. Erst am Ziel folgt eine 450-ms-Drehpause und der reguläre Rückweg. Laufgeschwindigkeit wird an der tatsächlich dargestellten Bewegung ausgerichtet. Todesanimation, Liegezeit und Respawn bleiben unverändert.

## 0.15.4 – Compact Building HUD
- Bau- und Modellplatzierungshinweis in der Free World erscheint kompakt mittig am unteren Bildschirmrand, statt das Fadenkreuz und die Vorschau zu verdecken. Größensteuerung bleibt erreichbar. Kurzmeldungen, Minimap und Touch-Steuerung erhalten bei Bedarf Platz; im Touch-Modus entfallen redundante Tastaturhinweise. Interaktionen ohne gehaltenes Objekt und Hotel-Hinweise bleiben unverändert.

## 0.15.3 – Fracture & NPC Motion
- Dorfwände, Dach und Boden verwenden die jittered Voronoi-Zellen aus der Hotel-Physik anstelle rechteckiger Brüche. Original-GLB-Texturen bleiben erhalten; Bruchflächen zeigen die Materialtiefe. Strahlen, Kollisions- und Wiederaufbauprüfungen verwenden die zugehörigen Polygonprismen. Die bisherigen Zell-IDs und gespeicherten Schadensstufen bleiben erhalten (die Form bereits beschädigter Bereiche kann sich ändern).
- Feste 20-Hz-NPC-Simulationsschritte, zeitgestempelte Positionspakete und verzögerte Client-Interpolation mit etwa 340 ms Puffer. Laufanimation und Blickrichtung werden geglättet, auch bei unregelmäßigen Serverpaketen.
- Besiegte NPCs fallen animiert um und bleiben 10 Sekunden liegen. Sie sind nicht mehr angreifbar und blockieren die Welt nicht. Der bisherige Respawn nach 15 Sekunden bleibt unverändert. Keine Blut- oder Gore-Effekte; keine vollständige Ragdoll-Simulation.

## 0.15.2 – Living Village
- Trainings-NPCs melden Bewegungszustand und Geschwindigkeit. Geglättete Positionen und Blickrichtungen, laufgeschwindigkeitsabhängige Animation und kurze Bewegungsfortsetzung zwischen Serverpaketen verhindern das bisherige ständige Umschalten zwischen Idle und Walk.
- Sechs Dorfgebäude erhalten jeweils 268 einzeln zerstörbare Außenhüllenzellen. Die vier Hotel-Schadensstufen werden auch auf die Original-GLBs angewendet. R repariert anvisierte Teile, Umschalt+R baut ein beschädigtes Gebäude wieder auf, sofern keine Spieler oder Bauobjekte im wiederherzustellenden Teil stehen. Schadenszustände werden serverseitig gespeichert; zerstörte Zellen verlieren ihre Kollision. Das Raster ist eine vereinfachte Spielphysik, kein vollständiger Statik-/Rapier-Gebäudeabriss.
- Asphalt, Pflaster, Bordsteine, Übergänge, Zebrastreifen, Markierungen und Straßenlaternen; höher aufgelöste, unregelmäßige Baumkronen, verzweigte Stämme und lokale Sonnenschatten. Prozedurale Landschaftsmodelle, keine neuen Downloads. Bestehende Baum-IDs und installierte Quaternius-GLBs bleiben erhalten.
- Gefällte Bäume wachsen nach 24 realen Stunden an derselben Stelle wieder nach. Der Zeitstempel wird in der bestehenden Datenbank gespeichert; bei belegten Standorten wird gewartet. Bereits vor diesem Update gefällte Bäume starten ihre Frist bei der Migration.

## 0.15.1 – Quaternius Village Model Import
- Administratoren können über System ein vorbereitetes ZIP mit vier eingebetteten GLB-Gebäudemodellen hochladen. Alle vier Dateien werden vor dem atomaren Austausch geprüft und dauerhaft in der Datenbank im bestehenden Datenvolume gespeichert. Kein neuer Docker-Build für den Modellwechsel erforderlich.
- Explizite Asset-Routen für Dorfmodelle, lokale Modellbank mit Fallback auf gebündelte GLBs bzw. prozedurale Gebäude. Türen und Schaufenster werden zur Dorfstraße ausgerichtet; Markt- und Café-Schilder bleiben sichtbar. Die gemeinsamen Kollisionen und der Spielstand bleiben unverändert.
- Das separat bereitgestellte, aus dem Quaternius Downtown City MegaKit Standard (CC0) zusammengesetzte Modellpaket ist nicht als Binärdatei im Git-Repository enthalten. Nach dem ersten Update kann es einmalig im Smartphone importiert werden.

## 0.15.0 – Hidden Village
- Verstecktes Dorf links der Weltmitte: sechs Gebäude (vier Wohnhäuser, Markt und Café), asphaltierte Dorfstraße, Gehwege und dichtes Waldgebiet mit weiteren Bäumen in der Free World. Prozedurale, instanzierte Baumdarstellung und lokale, modular inspirierte Gebäudefassaden.
- Bäume besitzen einen serverseitigen, persistenten Schadenszustand; nach Zerstörung bleibt ein nicht kollidierender Baumstumpf. Gebäude und lebende Baumstämme blockieren Bewegung und Treffer. Bestehende Spielerbauten haben bei der Einrichtung Vorrang.
- Vier servergesteuerte Trainings-NPCs patrouillieren, reagieren auf Spieltreffer, verfolgen ihr Spielziel begrenzt, verteidigen sich bei freier Sicht und respawnen nach 15 Sekunden. Kein Angriff auf unbeteiligte Spieler. Einfache Hindernisprüfung statt vollständiger Navigation.
- Optionaler lokaler GLB-Modellbank-Import für Gebäude. Quaternius Downtown City MegaKit (CC0) ist als gewünschter Stil und Quelle dokumentiert; Originaldateien sind noch nicht enthalten. Die integrierten Platzhalter erlauben den Betrieb ohne zusätzliche Downloads.

## 0.14.7 – Mouse Block Building
- Baublock auswählen (4 oder Mausrad), Linksklick setzt neue Blöcke, Rechtsklick entfernt anvisierte eigene Baublöcke. Die Auswahl bleibt bei beiden Aktionen erhalten. Fremde Blöcke und GLB-Modelle sind vor dem versehentlichen Entfernen mit dem Baublock geschützt. Server prüft Besitz, Reichweite und Revision weiterhin.
- Touch-Steuerung mit Setzen/Entfernen, aktualisierte Hinweise. Waffen, Zoom, aufgenommene Objekte und Modellplatzierung behalten die bisherige Bedienung.

## 0.14.6 – Inventory Wheel & Phone Flashlight
- Free World: Mausrad wechselt in beide Richtungen zwischen leerer Hand, Pistole, Scharfschützengewehr, M16 und Baublock. Größe und gedrehte Form des Baublocks bleiben beim Wechsel erhalten; aufgenommene vorhandene Objekte und GLB-Modelle werden nicht versehentlich durch Scrollen abgewählt.
- Taschenlampen-App im virtuellen Smartphone. Ein richtungsabhängiges, lokales Spotlicht mit 28 m Reichweite und Schatten leuchtet im Hotelzimmer, Hotelflur und in der Free World. Die Lampe bleibt beim Schließen des Smartphones und beim Weltwechsel an, bis sie ausgeschaltet wird. Keine Synchronisation mit anderen Spielern, kein VR-Modus. Keine neuen Asset-Downloads.

## 0.14.5 – Beyond the Ice
- Inventarplatz 4 bleibt nach neuem Blockbau aktiv; Größe, Form und Bild bleiben erhalten. Verschobene Objekte und GLB-Modelle bleiben einmalig platzierbar.
- Graslandschaft, prozedurale Gletschergrenze, versteckte verschlossene Tür. Keine zusätzlichen Downloads; Weltgrenzen, Bauhöhe und bestehende Spielstände unverändert.

## 0.14.4 – Unified Free World Inventory
- Kein Bau-/PvP-Modus mehr: Spielwaffen, Baublock und eigene GLB-Modelle im gemeinsamen Inventar. 1–3 wie im Hotel, 4 Baublock, E aufnehmen/abstellen, Q/F drehen, B Wand, R reparieren, Entf entfernen.
- GLB-Modelle unabhängig vom Bauraster in 10-cm-Schritten von 0,10 bis 4 m skalieren. Baublöcke in 50-cm-Schritten von 0,50 bis 4 m; Form und eigene Bildtextur bleiben wählbar.
- Bereits gesetzte eigene Objekte werden mit stabiler ID und Revisionsprüfung neu platziert statt dupliziert. Modellpose und Drehung werden gespeichert; bestehende Rasterobjekte bleiben kompatibel.
- Lokale Modellvorschau und Größenbedienung wie im Hotel. Gemeinsame Welt behält serverseitige Boxkollisionen und Treffer-Verschiebung.

## 0.14.3 – Free World Models, Sky & Damage
- Eigene GLB-Modelle aus der privaten Bibliothek können als öffentliche Kopie im Baumodus platziert werden, inklusive Neuimport im Smartphone. Begrenzter gemeinsamer Speicher und persistente Modellreferenzen; private Originale bleiben getrennt.
- Offener Himmel mit sichtbarer Sonne und Mond, 20-Minuten-Tag-Nacht-Zyklus nach Serverzeit, fließender Dämmerung und wechselnder Beleuchtung. Steingrauer Boden und weiße Seitenwände bleiben; Bauhöhe bleibt 24 m.
- Hotel-Spielschadensklassen, Nachladen, Trefferfeedback und vorhandene grafische Spieleffekte auch in der Free World. Blöcke und Modelle besitzen persistenten Schaden, können zerstört und vom Besitzer repariert werden; gemeinsame Modelle werden bei passenden Treffern auf dem Raster versetzt. Die Rasterkollision ersetzt hier die unabhängige Rapier-Zimmerphysik.
- Steuerungsbanner nur kurz bei Moduswechsel oder kontextbezogen am Ausgang; Statusmeldungen verschwinden automatisch, Minimap und HP bleiben sichtbar.

## 0.14.2 – Free World Expansion & PvP Inventory
- Free World auf 300 × 300 × 24 m vergrößert, matt steingrauer Boden mit dezentem Raster, weiße Wände und Decke. Eingang, Spawn, Kollisionsgrenzen und Karte angepasst; vorhandene Bauwerke und Texturen bleiben gespeichert.
- Vorhandenes Waffeninventar, Auswahl mit 1–3, Ablegen mit 0, Nachladen mit T und Spielmodelle im PvP-Modus aktiviert. Baumodus behält die Größenwahl. Gemeinsame serverseitige PvP-Spielbalance, Prüfung der gewählten Spielklasse und automatische Entwaffnung bei der Rückkehr zum Hotel.
- Tests für neue Raumgrenzen, alten Baubereich, Inventar und PvP-Auswahl angepasst.

## 0.14.1 – Free World Runtime Permissions
- `free_world.py` und der neue Free-World-Grundriss werden in die obligatorische Runtime-Prüfung aufgenommen. Auch künftig neu hinzukommende Python-Dateien direkt unter `/app` werden normalisiert und als unprivilegierter Benutzer überprüft.
- Programmdateien bleiben für `appuser` schreibgeschützt (0644, Verzeichnisse 0755); Datenbank und Datenverzeichnis werden nicht verändert. Regressionstest für restriktive Checkout-Modi und bislang nicht registrierte Module.

## 0.14.0 – Free World Creative & PvP
- Zusätzliche Tür FREE WORLD am nördlichen Ende des Hotelflurs. Separater, weißer Gemeinschaftsraum (80 × 80 × 24 m) mit freier Eingangszone und Rückkehr zum Hotel.
- Persistenter Blockbau auf einem 0,5-m-Raster, Würfel von 0,5–4 m, Wand-/Bodenplatten, Vorschau, Stapeln, Kollision und Sprung auf Blöcke. Eigene Blöcke lassen sich wieder entfernen; andere Bauwerke sind gegen fremdes Löschen geschützt.
- Smartphone-App mit eigenen JPEG/PNG/WebP-Bildern als Blocktexturen. Lokale Umwandlung zu JPEG bis 512 px; gemeinsame, authentifizierte und begrenzte Speicherung.
- Separater virtueller PvP-Impuls, serverseitiger Lebenszustand, Punktezähler, Respawn und Spawn-Schutz. Hotelzimmer und Hotelflur bleiben unverändert; PvP gilt auch beim Bauen.
- Lokale Minimap und Desktop-/Touch-Bausteuerung. Erste Version mit festen Bau- und Texturgrenzen; kein immersives VR in der Free World.

## 0.13.0 – Genesis Phone & Live Minimap
- Ein durchgängiges virtuelles Smartphone für Anmeldung, Registrierung, Kontowiederaufnahme, Charakterstudio mit gerenderter Live-Vorschau, Inventar, Einstellungen und administrativen System-Updater. Spielmenüs werden nicht mehr als separate Vollbilddialoge dargestellt.
- Lokale, mit der Blickrichtung rotierende Minimap unten rechts: aktueller Grundriss, Möbelpositionen, Tür und Fenster; im öffentlichen Flur eigene Zimmertür, anwesende Gäste und KI-Hotelservice. Keine fremden privaten Zimmereinrichtungen oder externen Kartenanfragen.
- Karten-HUD wird bei Menüs, Schlaf, Zoom und WebXR ausgeblendet. Responsive Anordnung der Touch-Steuerung. Bestehende Konto- und Update-Berechtigungen bleiben unverändert.

## 0.12.10 – Low Light Visibility
- Geschlossene intakte Vorhaenge blockieren weiterhin direkte Sonne und Fensterlicht. Eine schwache diffuse Restbeleuchtung (Hemisphaere 0,055, HDR-Umgebung 0,035) simuliert Dunkeladaptation und laesst Umrisse im unbeleuchteten Zimmer erkennen.
- Offene Vorhaenge, Innenlampen und die globale Belichtung bleiben unveraendert. Der Vorhang dimmt stufenlos bis zur neuen Mindesthelligkeit; Beleuchtungstests entsprechend aktualisiert.

## 0.12.9 – Wall Attachment Physics Regression Fix
- Der Rapier-Test fuer abgeloeste Wandobjekte prueft Schwerkraft, dynamischen Starrkoerper und echten Bodenkontakt anhand der rotierten Kollisionsbox, statt eine feste aufrechte Endlage vorauszusetzen. Separate Tests fuer zerstoerte Befestigung und Aufheben/Loslassen; keine deaktivierten Build-Pruefungen.
- Physikpositionen duennen Modelle koennen nach dem Herunterfallen auch unmittelbar an der inneren Wandflaeche gespeichert werden (bis 4,90 m vom Raumzentrum). Bestehende Begrenzung normaler Platzierung bleibt unveraendert.

## 0.12.8 – Wall Mounting & Blackout Curtains
- Importierte GLB-Objekte können mit B oder „An Wand befestigen“ auf einer freien senkrechten Zimmerwand angebracht werden. Gespeicherte Befestigung hält den Starrkörper fest; Aufheben, Abstellen, Fallenlassen und Entfernen der tragenden Wandzelle lösen die Befestigung. Größenwahl und Schadenszustand bleiben erhalten.
- Intakte geschlossene Vorhänge dimmen alle Tageslichtquellen einschließlich Sonne, Fensterlicht, Hemisphärenlicht und HDR-Umgebung auf null. Innenlampen bleiben separat schaltbar; zerstörte Vorhänge lassen Tageslicht wieder herein.
- Neue Tests für Wandpassform, Befestigung, Speicherung, Freigabe und Lichtzustände. Bestehende Daten werden ohne Neuimport erweitert.

## 0.12.7 – Live Model Scaling
- Plus-/Minus-Buttons mit aktueller Größenanzeige beim Tragen importierter GLB-Modelle; zusätzlich Plus/Minus-Tasten (auch Ziffernblock). Gleichmäßige Skalierung in 10-cm-Schritten zwischen 0,1 und 2,4 m.
- Darstellung, Kollisionskörper und Stellplatzprüfung folgen der lokalen Vorschau. Abstellen bzw. Fallenlassen speichert die neue Größe mit der Position; externe Modelländerungen beenden eine veraltete Vorschau. Keine Änderung an bestehenden Größen- oder Speichergrenzen.
- Regressionstests für Vorschau, Größenlimits, Stellplatz, Kollisionskörper und Rückkehr zur gespeicherten Größe.

## 0.12.6 – Dynamic Imported Room Objects
- Eigene GLB-Modelle werden als dynamische Rapier-Starrkörper mit Schwerkraft und vereinfachter Objektkollision eingebunden. E: Aufheben/Abstellen, Q/F: Drehen, G: Fallenlassen.
- Persistenter Schadenszustand, sichtbare Beschädigung, Bruchstückeffekte und Reparatur per R oder Smartphone. Originaldateien bleiben bei Zerstörung erhalten. Bestehende fiktive Spielschadensprofile werden wiederverwendet.
- Automatisches Speichern ruhender Physikpositionen und Rotation, begrenzte Speicherfrequenz und Revisionsprüfung. Verlorene Gegenstände kehren ins Inventar zurück. Vorhandene Modelle werden ohne Neuimport migriert.
- Bestehende Größen-/Dateigrenzen und kontogetrennte Speicherung bleiben erhalten. Kollision und Bruchstücke sind vereinfacht, keine exakte Mesh-Fraktur.

## 0.12.5 – TRELLIS GLB / WebP Import
- Eingebettete statische WebP-Texturen mit EXT_texture_webp werden unterstützt, einschließlich der von TRELLIS 2 verwendeten eigenen Texturquellen und GLB-Nullbyte-Ausrichtung. Three.js 0.170.0 lädt WebP bereits nativ.
- Geprüfte RIFF-/VP8-/VP8L-/VP8X-Abmessungen, keine animierten WebP-Texturen, keine externen Ressourcen. Dateigröße, Geometriegrenzen, Texturgrenzen und kontogetrennte Speicherung bleiben unverändert.
- Nicht unterstützte Erweiterungen werden namentlich in der Fehlermeldung genannt. Hilfe im Smartphone und Dokumentation aktualisiert; neue Regressionstests für WebP, ungültige Texturquellen und Speicherisolation.

## 0.12.4 – Personal Session Recovery
- Charakterstudio und Spieleinstieg prüfen die aktuelle Konto-Sitzung ohne Cache. Nach der Anmeldung wird geprüft, ob der Browser das neue HttpOnly-Cookie tatsächlich zurücksendet.
- Fehlende, abgelaufene oder gewechselte Kontositzungen führen zurück zur Anmeldung statt zu einer blockierenden Studio-Fehlermeldung. Der ungespeicherte Charakterentwurf bleibt bis zur erneuten Anmeldung im gleichen Browserdokument für dasselbe Konto erhalten.
- Charakteränderungen können mit der erwarteten Zimmernummer gegen einen Kontowechsel in einem anderen Tab abgesichert werden. Keine Umgehung der Anmeldung, keine Änderung der Cookie-Laufzeit oder Konto-/Spielstandsdaten.
- Neue HTTP-Regressionstests für Serverneustart mit demselben Datenvolume, abgelaufene Sitzung, erneute Anmeldung und unveränderten Spielstand; Frontend-Tests für die Wiederanmeldung und den Entwurf.

## 0.12.3 – Complete Avatar Mirror Poses
- Lokaler Rocketbox-Charakter mit Sitzhaltung auf dem Sofa und Liegehaltung im Bett, einschließlich Schlafzustand. Körperrichtung folgt dem Möbel statt der frei drehbaren Ego-Kamera.
- Ausgerüstete Spielrequisiten werden als separate, an der Avatarhand positionierte Darstellung im Spiegel und in der Third-Person-Ansicht angezeigt. Kamerahände und Ego-Viewmodel bleiben vom Spiegelpass ausgeschlossen; beim Ablegen und Aufstehen wird die normale Darstellung wiederhergestellt.
- Neue Regressionstests für Sitz-/Liegehaltung, Rückkehr zur Standanimation, sichtbare Requisiten und Wiederherstellung der Render-Sichtbarkeit. Spielphysik und gespeicherte Daten bleiben unverändert.

## 0.12.2 – Personal Room Builder & Smooth Hotel Patrol
- Gerahmter Echtzeitspiegel mit planarer Raumreflexion und sichtbarem eigenem Charakter auch in der Ego-Perspektive; kein Spiegel-Renderpass in WebXR.
- Neue Smartphone-App „3D-Modelle“ mit Poly Haven/Sketchfab, Anleitung, lokalem GLB-Upload, privatem Inventar und gespeicherter Platzierung (Position, Höhe, Größe, Drehung, optionale feste Kollision).
- Authentifizierter, kontogetrennter Modellspeicher im bestehenden Datenvolume; eingebettete statische GLB-Dateien werden serverseitig auf Format, Ressourcen und Umfang geprüft. Keine externen Modellressourcen oder URL-Importe. Anfangslimits: 8 Modelle pro Konto, 16 MiB je Datei.
- Gleichmäßige KI-Patrouille über gemeinsamen Zeitparameter, sanfte Netzkorrekturen, ruhiger Richtungswechsel an den Flurenden und Stabilisierung der horizontalen Skelettbewegung. Keine Rückschritte an der Gehschleife.
- Neue HTTP-, Speicher-, UI-, Modell-, Spiegel- und Patrouillen-Regressionstests. Vorhandene Konten, Spielstände und Sicherheitsregeln bleiben erhalten.

## 0.12.1 – Rocketbox Hotel Staff
- KI-Hotelservice verwendet das festgelegte, texturierte Rocketbox-Grundmodell Daniel im Business-Anzug statt der bisherigen künstlichen Figur.
- Native Stand- und Gehbewegung sowie überblendete Wave-Begrüßung nur für den Oberkörper; Laufroute, Begrüßungston und gemeinsamer Hotelflur bleiben unverändert.
- Bestehende Modelldaten werden wiederverwendet, keine neuen externen Downloads. Neue Profil-, Animationsmasken- und Browser-Regressionstests für den Hotelmitarbeiter.

## 0.12.0 – Rocketbox Characters & Automatic Reload
- 20 fertige Microsoft-Rocketbox-GLB-Menschenmodelle aus Avatar Studio ersetzen die bisherige Ara/MakeHuman-Erzeugung. Lokale Originaltexturen, Skelett und native Bewegungsclips; Build prüft jede fest gepinnte Datei.
- Charakterstudio: echte Grundmodelle, austauschbare Original-/Business-/Hemd-/T-Shirt-Outfits, realistische Größenanpassung und getrennte Stofffarben bei Hemd/T-Shirt. Lokales HDR-Studiolicht und weichere Schatten. Keine irreführenden Regler für fest modellierte Gesichter oder Haare; alte Werte bleiben gespeichert.
- Automatisches Nachladen bei leerem Spielmagazin, beim Scharfschützengewehr nach jedem Einzelschuss. M16 setzt gehaltenes Dauerfeuer nach dem Nachladen fort; Loslassen oder Menü unterbricht es.
- Erhöhte fiktive Trefferwirkung des Scharfschützengewehrs: eine virtuelle Wandzelle kann bereits beim ersten Treffer entfernt werden. Unveränderte Kollisions-, Reparatur- und Sicherheitsgrenzen.
- Alte Konten und Profilwerte werden weiter gelesen; neuer optionaler Grundmodellindex. Native Lauf-/Duck-Clips sind noch nicht Bestandteil des Rocketbox-Pakets.

## 0.11.9 – Differentiated Game Physics
- Pistole, M16 und Scharfschützengewehr besitzen getrennte, fiktive Spielschadensprofile für Objekte, Wandzellen, Einrichtung und Treffermarkierungen; Server entscheidet die Werte anhand der Waffen-ID.
- Scharfschützengewehr: ein Schuss pro Ladezyklus, manuelles Nachladen. M16: höheres Spielmagazin und schnelleres Dauerfeuer beim Halten; Pistole: Einzelfeuer. Individuelle Ladezeiten und visuelle Rückmeldung.
- Abgestufte virtuelle Objektimpulse und aktualisierte Inventarbeschreibung. Bestehende Spielstände, Reparaturen, Wandkollisionen und alte Clients bleiben kompatibel.
- Neue Client- und Server-Regressionstests für Schadensreihenfolge, Nachladen, Dauerfeuer, Schadensgrenzen und ungültige Waffen-IDs. Keine realen ballistischen Kennwerte.

## 0.11.8 – Realistic Character Studio
- Behebt ungültige Ara-Katalogparameter (unter anderem erzwungenes Solid-Muster bei T-Shirts). Profilvarianten werden gegen das Schema der installierten Bibliothek geprüft.
- Docker erzeugt und validiert zwei echte texturierte GLB-Startermodelle mit Skelett und vier Animationen. Das neue Standardprofil und das frühere Standardprofil werden lokal vorgeladen.
- Charakterstudio zeigt keine alte Ersatzfigur mehr; bei Anpassungen bleibt nur die letzte fertige realistische Vorschau sichtbar. Ladefehler werden mit Ursache und Wiederholungsmöglichkeit angezeigt.
- Keine Änderung an Konten, gespeicherten Profilen, CSP oder bisherigen HTTP- und Physiktests.

## 0.11.7 – Avatar HTTP Build Fix
- Behebt UnboundLocalError im GET-Handler durch Entfernen des lokalen unquote-Imports; Healthcheck und alle GET-Routen funktionieren wieder.
- Avatar-Asset-Pfade werden nur einmal URL-dekodiert. Neuer HTTP-Regressionstest für Healthcheck, Modelldaten, kodierte Dateinamen und blockierte Pfadumgehungen; bisherige Build-Tests und CSP bleiben unverändert.

## 0.11.6 – Realistic Player Avatars
- Realistische, texturierte MakeHuman-basierte Spielerfiguren mit Skelett und Animationen für Stehen, Gehen, Laufen und Ducken; lokale Erzeugung über Ara 3D Gen.
- Neuer Standardlook: dunkle Jacke, graues Shirt, dunkle Jeans, helle Sneaker, kurze Haare und Bartstoppeln. Bestehende Charakterprofile bleiben erhalten.
- Lokale Modelldaten, asynchroner Loader, begrenzter Cache und sichere Ersatzdarstellung bei Ladefehlern; unveränderte CSP und Datenbank.
- Charakterstudio zeigt Modellstatus. Neue Prüfungen der Profilzuordnung und der Animationsbibliothek; separater Browser-Smoke-Test. Der Hotelmitarbeiter behält vorerst sein bisheriges Modell.

## 0.11.5 – Hotel Service Build Fix
- Korrigiert Docker-Build-Abbruch durch Sprite.raycast ohne Kamera: Namensschilder von NPC und Gästen sind rein visuell und nicht raycastbar.
- Regressionstest für sichtbare und unsichtbare Sprites bei kamerafreien rekursiven Strahltests; alle bisherigen Flur-, Wand- und Physiktests bleiben aktiv.

## 0.11.4 – Hotel Service & Movement
- Erster gemeinsamer NPC: eigener stilisierter KI-Hotelmitarbeiter mit roter Uniform, goldenen Details, Mütze und serverseitiger Flurpatrouille.
- „Hallo!“ bei Annäherung mit kurzer Geste, lokaler räumlicher Sprachausgabe und Untertitel; erneute Begrüßung erst nach Trennung und Abklingzeit.
- Shift zum Sprinten, Strg/C zum Ducken, Touch-Umschalttasten, sanfter Kamerawechsel, variable Kollisionshöhe und sichere Aufstehprüfung.
- Synchronisierte Sprint- und Duckbewegungen im Flur, unveränderte private Räume und Admin-Update-Funktion.

## 0.11.3 – Shared Wall Openings
- Eingangswandöffnungen werden anhand der vorhandenen gespeicherten Wandzellen auf beiden Seiten mit identischer Bruchgeometrie dargestellt.
- Flurgäste erhalten dieselben Öffnungen und Reparaturen über den authentifizierten Präsenzabgleich; ein Sekunden-Cache begrenzt die Datenbanklast.
- Eigene Einrichtung durch die Öffnung sichtbar, fremde Räume mit Standardansicht; keine Übertragung fremder privater Einrichtung, Spielerpositionen oder zusätzlicher Kontodaten. Bestehende Konten, Adminfreigabe und Spielstände bleiben erhalten.

## 0.11.2 – Account Admin Update
- Update-Status und Check-/Installations-API ausschließlich für das lokal bestätigte Admin-Konto; keine Berechtigung durch alten Schlüssel, Spitznamen oder vom Client behauptete Rollen.
- System-App nur für Administratoren sichtbar, normale Spielersitzung statt separatem Update-Login.
- Host-Konfiguration über SECOND_LIVE_UPDATE_ADMIN_EMAIL in der lokalen .env; einmalige Passwortbestätigung direkt am Docker-Host. Öffentliche Registrierung der reservierten Admin-Adresse gesperrt.
- Manueller Host-Helfer verwendet die vorhandene revisionsgeprüfte Update-Brücke und Rollback-Logik. Kein Verlust von Spielständen oder Konten; additive SQLite-Tabelle.

## 0.11.1 – Connected Hotel
- Tatsächliche Flurgeometrie samt animierten Gästen durch Öffnungen in der Eingangswand sichtbar; gleiche Geometrie in beiden Szenen.
- Flurlänge 132 m, maßstäbliche Türpositionen für 10 m breite Zimmer. Spiegelbildlich gepaarte Zimmer mit Lichtzwischenräumen für Außenfenster.
- Durch die gemeinsame massive Trennwand erscheint das zugeordnete Nachbarzimmer mit gespeicherten Möbelpositionen, Dekorzuständen, Licht und Vorhängen; ohne Bewohner leerer Raum.
- Servervalidierte, ausschließlich lesende Nachbaransicht nur bei entfernter Wandzelle; kein Zugriff auf fremde Spielstände, Spielerpositionen oder Konten. Konten, Zimmernummern und Wandreparaturen bleiben erhalten.

## 0.11.0 – Accounts & Character Studio
- Registrierung mit Spitzname, E-Mail und Passwort; Login, Logout und separate Konto-Sitzung. Passwörter gesalzen und mit PBKDF2 gehasht, begrenzte Anmeldeversuche.
- Additive Migration: gültige bisherige Gast-Sitzung kann einmalig das persönliche Zimmer übernehmen. Konten erhalten feste Zimmernummern 101–124; maximal 24 Konten im aktuellen Hotel.
- Türschilder zeigen dauerhaft die Spitznamen der registrierten Bewohner, auch offline. Flur-API liefert keine privaten Kontaktdaten oder Zimmerinhalte.
- Eigene stilisierte 3D-Charaktermodelle mit Gesichtsdetails, modularer Kleidung, Frisuren und beweglichen Gelenken. Drehbare Vorschau, 14 Auswahlkategorien, persistenter Charakter im Flur und der Third-Person-Ansicht. Editor auch über Smartphone-Einstellungen.
- E-Mail-Verifizierung, Passwortwiederherstellung, weitere Etagen und professionelle Skinning-/Animationsassets folgen separat; HTTPS für echten Kontobetrieb erforderlich.

## 0.10.0 – Shared Hotel Lobby
- Gemeinsamer 42 m langer Hotelflur mit 24 nummerierten Türen, modellierter Hotelgestaltung, Teppich und Beleuchtung.
- E an der Zimmertür wechselt in den Flur; E an der eigenen grün markierten Tür kehrt ins private Zimmer zurück. Getrennte Szenen, Türnummern für die Dauer eines Besuchs zugewiesen.
- Authentifizierte Mehrspieler-Präsenz, interpolierte 3D-Gästeavatare und Gehbewegungen; Anzeige der Gästezahl und eigenen Zimmernummer.
- Unbewaffneter Begegnungsbereich, getrennt von privaten Möbeln und Schäden. Keine Fremdzimmer, private Daten bleiben isoliert.
- Bis zu 24 gleichzeitige Flurgäste je Serverprozess; automatische Präsenzbereinigung und Rückkehr bei Verbindungsverlust. Vorhandene Spielstände bleiben unverändert.

## 0.9.6 – Room Life
- E am Sofa: Hinsetzen; E am Bett: Hinlegen; F: Schlafen/Wachwerden; E: Aufstehen bzw. Aufwachen. G nimmt Sitz-/Liegemöbel weiterhin auf. Möbelrelative Kameraposition und sichere Aufstehposition.
- Separater Teppich mit E bewegbar und Q/F drehbar, persistent gespeichert; flache Platzierung unter Möbeln ohne blockierenden Kollisionskörper.
- Mausrad wechselt zyklisch das Spielinventar; Rechtsklick schaltet beim Gewehr den virtuellen Zielfernrohrzoom um. Rückkehr zur normalen Ansicht bei Inventar-/Ansichtwechsel.
- Kontextanzeige und Touch-Aktionen erweitert; keine neue AR-/Scan-Funktion, keine Änderung am Weltimport-Konzept.

## 0.9.5 – Hotel Interactions
- Vorhänge animiert per E oder Touch-Aktion öffnen/schließen, vom Fenster und beiden Stoffbahnen aus bedienbar. Gespeicherter Zustand pro Zimmer, angepasste Fensterausleuchtung und Berücksichtigung zerstörter Vorhänge/Stange.
- Kontextanzeige unter dem Fadenkreuz mit Objektname und tatsächlich verfügbaren Aktionen; Touch-Aktionstaste passt sich an. Reparaturhinweise nur bei Schäden, keine falsche Türfreigabe.
- Vorhandene Platzierungen, Schäden, Raumabmessungen und Spieleridentität unverändert; additive SQLite-Tabelle und Tests für Persistenz, Geometrie und Zielerkennung.

## 0.9.4 – Door Wall Fix
- Wandfüllstücke links und rechts der Tür nutzen identisches glattes Hotelwandmaterial und bündige planare Geometrie statt alter Putztextur.
- Sockelleisten bis zur Türzarge verlängert. Türmodell, Öffnung, Kollisionen und persistente Spielstände unverändert.
- Geometrie-/Material-Regressionsprüfung ergänzt.

## 0.9.3 – Hotel Realism
- Saubere warme, matte Wände/Decke statt Beton- und Putzflecken; fotoabgeleitete Farbtexturen für Tapete, Teppich und gelben Stoff.
- Überarbeitete Polster, Stoffnähte, Bettwäsche mit durchgehender Drapierung, feinere Vorhangfalten und natürlichere Materialien.
- Wärmere indirekte Beleuchtung und zusätzliche schattenwerfende Fensterausleuchtung.
- Optionales texturiertes Samtstuhl-GLB (CC0; eigener Build-Schritt, Zeitlimit und lokales Ersatzmodell).
- Hotelanordnung explizit über Meine Welt wiederherstellbar, ohne Schäden, Spielfortschritt oder Spieleridentität zu löschen.
- Unverändertes Raumgerüst und Objekt-IDs; statische und Docker-Build-Prüfungen ergänzt.

## 0.9.2 – Hotel Room
- Neues Hotelzimmer-Design nach der freigegebenen Fotovorlage: dunkle strukturierte Akzentwand, weißes Doppelbett mit modellierten Stofflagen und goldgelbem Läufer, Handtücher, Kissen, Garderobe mit Fernseher, Minibar, schwarzer Nachttisch und Schreibtisch, senfgelber Stuhl.
- Blau-grauer Teppich, deckenhohe Stoffvorhänge, modelliertes Fenstergeländer und warmes indirektes Licht; Lichtschalter und bestehende Schadensmechanik bleiben aktiv.
- Eigenständige lokale Möbelmeshes und Materialtexturen; gemeinsames metrisches Layout für Client und Server, unveränderte Kollisionsabmessungen und persistente Objekt-IDs. Gespeicherte Benutzerplatzierungen bleiben erhalten.
- Neue Standardpositionen und Spawnrichtung; bisheriges Raumgerüst und Fotofensterausblick bleiben unverändert. Keine Änderung am Host-Updater oder an der App Meine Welt.
- Geometrie- und Layoutprüfungen im Docker-Build; praktische Grafikabnahme erforderlich.

## 0.9.1 – World Foundation
- Kamera-, Foto-, GPS- und Scanoberflächen aus Spiel und virtuellem Smartphone entfernt; alte Scanner-, Panorama- und Foto-API-Routen im Spielbetrieb deaktiviert.
- Persönliche Spielidentität und gespeicherte Räume vom Aufnahmefeature entkoppelt. Bestehende Möbel-, Schadens- und Fortschrittsdaten sowie archivierte Aufnahmen bleiben erhalten.
- Rekonstruktionsworker, COLMAP, ONNX und OpenCV aus dem Spielimage entfernt. Spielgrafik, Physik, VR, Fototexturen und System-Updates bleiben erhalten.
- Tür zeigt Hinweis auf die kommende Welterweiterung statt Scanauftrag; bereits freigeschaltete Bereiche bleiben bestehen. Historische Aufnahmecodes im Repository erhalten, nicht im normalen Laufzeitimage.
- Die App „Meine Welt“ bleibt erhalten und zeigt einen eigenen Bereich für den späteren Weltimport. Import und Laden zusätzlicher Weltpakete sind noch nicht freigeschaltet.
- Neuer Entwicklungsfokus: echte modellierte und texturierte Spielwelten.

## 0.9.0 – Guided 360° Panorama Capture
- Separate private Aufnahmepunkte mit zwölf horizontalen Blickrichtungen, optionalen Boden-/Deckenansichten und Sensorhilfe oder manuellem Modus.
- Equirektanguläre Projektion echter Kamerabilder, Anzeige der Bildabdeckung ohne künstliche Füllung, interaktiver 360°-Viewer und Wechsel zwischen Standpunkten.
- Originalbilder und geschätzte relative Positionen bleiben gespeichert; keine automatische 3D-Fusion oder freien Laufwege in dieser Version.
- Bestehender Foto-/DA3-Scanner, Spielstände, CSP und Update-Protokoll bleiben erhalten. Getrennte Speichergrenzen und private Zugriffsprüfung.

## 0.8.0 – DA3 Multi-view Capture (experimental)
- Optionaler lokaler Depth-Anything-3-Small-Dienst, getrennt vom Spiel-Docker-Build, mit CPU- und optionaler CUDA-Konfiguration.
- DA3 als bevorzugte Engine bei aktivem Dienst; COLMAP-Fallback bei Ausfall. Farbige KI-Punktwolke und geschätzte Flächen mit Konfidenz-/Tiefenkonsistenzprüfung.
- Erste Vorschau ab vier Fotos, früher Abschluss nach brauchbarer DA3-Vorschau, tatsächliche Engine und Qualitätshinweise sichtbar. 60 Fotos sind kein Ziel.
- Live maximal acht, final maximal 16 ausgewählte Schlüsselbilder; noch kein kontinuierliches SLAM oder globale Streaming-Fusion. Keine Veröffentlichung privater Kameraposen oder Bild-IDs.

## 0.7.9 – Docker Build Hotfix
- Allow the live capture smoke test in the Docker build context without including the other development tests.
- Copy the test with explicit read-only permissions and execute it directly from /app as the unprivileged runtime user, including checkouts created with umask 077.
- Keep the live 3D functionality, existing tests, persisted game data and updater unchanged.

## 0.7.8 – Live 3D World Capture
- Automatische räumliche SfM-Vorschau ab vier Fotos, gebündelte Updates während laufender Kameraaufnahme.
- Vergrößerbare echte 3D-Punktwolke, Kamerapositionen und Anzahl räumlich verbundener Fotos; keine simulierte Geometrie oder Abdeckungsprozentwerte.
- Begrenzter CPU-Live-Worker, Finalaufträge mit Vorrang, private Snapshot-Daten und Invalidierung bei Löschung.
- Korrektur der statischen Route für capture-flow.js; CSP, Host-Updater und bestehende Spielstände unverändert.
- Tests für Status, Berechtigungen, Datenlöschung und Punktwolkenformat im Docker-Build.

## 0.7.7 – Guided Mobile World Capture
- Smartphone-orientierter Ablauf mit vier Schritten, grossen Bedienelementen, konkreten Aufnahmehinweisen und sichtbarer Fotozahl.
- Aufnahme pausieren, Fotos pruefen und entfernen; Galerie-/native Kamera-Alternativen und technische Optionen getrennt.
- Echte Statusanzeige der Bildvorbereitung und Rekonstruktion ohne erfundene Prozentwerte; nach erneutem Oeffnen Status wiederherstellen.
- 3D-Vorschau automatisch an Bildschirmformat angepasst, Touch-Rotation/Zoom/Verschieben und Ansicht zuruecksetzen.
- Unveraenderte Scan-Rechte, HTTPS, CPU-Rekonstruktion und Spielstaende; keine metrische AR-Abdeckung oder begehbare Welt.

## 0.7.6 – Furniture Placement & Rotation
- Bett und Schrank lassen sich wie die bisherigen fünf Gegenstände aufnehmen, verschieben und abstellen.
- Q/F und kontextabhängige Touch-Buttons drehen gehaltene Möbel um jeweils 90 Grad.
- Drehung und Position werden pro Spielwelt gespeichert; additive SQLite-Tabelle, alte Positionen ohne Winkel bleiben gültig.
- Gedrehte Kollisionsabmessungen und Stellplatzprüfung, bestehende Einrichtungs-Schadensstufen und lokale Treffermarkierungen bleiben erhalten.
- Keine Änderungen am Host-Updater oder der CSP.

## 0.7.5 – CSP & Door Loading Hotfix
- KTX2/Basis-Dekodierung ausschliesslich beim Docker-Build; eingebettete PNG-Texturen und unveraenderte Meshopt-Geometrie in neuen lokalen GLBs.
- Separater Lademanager und Deadline fuer optionale Originaltuer; lokales Ersatzmodell bei Fehler oder Timeout.
- Keine Lockerung der Content-Security-Policy, keine Host-Aktualisierung oder Datenmigration erforderlich.

## 0.7.4 – Room Interaction & Host Lifecycle
- E / Touch schaltet die Raumbeleuchtung persistent; Tageslicht bleibt erhalten. Lichtschalter ausserhalb der Tuerzarge.
- Fuenf bewegliche Spielobjekte aufheben und auf freiem Boden abstellen; validierte Position in der persoenlichen Welt gespeichert.
- Originaltuer: lokale Meshopt-/KTX2-Decoder, korrigierte Zarge und Seitenflaechen, texturierter Fallback.
- stop.sh beendet den zugeordneten Host-Updater sowie Spiel-/HTTPS-Container unter gemeinsamer Operationssperre; ein aktiver Build wird nicht abgebrochen.
- start.sh startet vorhandene Images ohne erneuten Build; --build bleibt explizit verfuegbar.
- Projektbezogene Bereinigung alter Update-Image-Tags nach erfolgreichem Update bzw. Stopp; aktuelles Image, Rollback, Containerreferenzen, Volumes und fremde Projekte bleiben erhalten.
- Host-Dateien bei vorhandener Installation einmalig manuell aktualisieren.

## 0.7.3 – Mobile Capture / iOS HTTPS
- QR-Kopplung erfordert eine erreichbare HTTPS-Adresse; HTTP, Loopback und ungueltige Ports werden abgewiesen.
- Sichtbarer sicherer Browserkontext, dauerhaft sichtbare Geraetefehler, GPS-Wiederholungsversuch mit Genauigkeitspruefung.
- Flexible Kamera-Anforderungen und native Fotoaufnahme als Alternative zum Live-Stream, Bilddecoder-Fallback.
- Keine Aenderungen an Spielstaenden, Scan-Gates oder Host-Updater; bestehende HTTPS-Konfiguration manuell aktivieren.

## 0.7.2 – Linux Permission Hotfix
- Root-eigene Programmdateien und Web-Assets im Image erhalten definierte Leserechte, unabhaengig von sudo und umask 077. Laufzeitbenutzer bleibt nicht privilegiert.
- Build prueft Berechtigungen und Python-Imports als appuser; isolierter Starttest und Rollback bleiben aktiv. Keine Migration von Spielerdaten.

## 0.7.1 – Immersive Phone & Audio
- Web Audio mit lokal erzeugten Spieleffekten, Hall, räumlichen Treffern, Lautstärke und Stummschaltung.
- Interaktiver iPhone-inspirierter Smartphone-Startbildschirm, Einstellungen und bestehende Scan-/Update-Apps.
- Optionaler CC0-GLB-Türimport mit geprüfter Dateistruktur, detailliertem Ersatzmodell und passender Portalgeometrie.
- World Capture CPU und bisherige Spielstände unverändert.

## 0.7.0 – World Capture Engine (CPU-Prototyp)
- Individuelle persistente Gastidentität, private Starträume, freiwilliger geografischer Anker, exklusive Scanaufträge und QR-Kopplung.
- Automatische qualitätsgeführte Kameraaufnahme, Fotoauswahl, Aufnahme-/Verarbeitungsstatus, lokale Bildanalyse.
- CPU-Worker mit COLMAP-SfM, optionaler ONNX-Tiefe und ausdrücklich optionaler nichtkommerzieller Semantik-Evaluation. Experimentelle 3D-Vorschau, keine begehbare Rekonstruktion.
- Alte globale Spielwelt bleibt erhalten; Host-Updater und Update-Protokoll unverändert.

## 0.6.9 – Avatar Grip und LAN-Gastmodus
- Geometriebezogene Handanker, stabiler Fingerbogen und Ärmel am berechneten Handgelenk.
- Drittes virtuelles Spielobjekt M16, optionaler texturierter CC-BY-Import mit CC0-Ersatzquelle, Inventarvorschau, fiktiver Dauerfeuermodus auf Desktop und Touch.
- Gastspiel ohne wiederholte Spielschlüsselabfrage; Scanner und Admin-Updates bleiben geschützt. Bestehende Schadensdaten unverändert.

## 0.6.8 – Advanced Destruction
- Deterministische unregelmäßige Voronoi-Bruchzellen für alle elf Hauptflächen, gemeinsam genutzte Mesh-/Collider-Geometrie und sichtbarer Materialkern.
- Boden und Decke zerstörbar, tiefer sichtbarer Sicherheitsuntergrund, erhaltene Zell-IDs und additive SQLite-Migration.
- Persistente Schadensstufen, Entfernung und Reparatur zusätzlicher Einrichtung, Vorhänge, Fensterrahmen, Leisten und kleiner Details.
- Zwei originale MIT-WebXR-GLBs mit Skelett, adaptierter Avatar-Pose und Textilärmeln; keine fehlerhaften prozeduralen Hände bei Ladefehlern.
- Zusätzliche Cross-Language-, Persistenz-, Asset- und Docker-Smoke-Tests. Host-Updater und Update-Protokoll bleiben unverändert.

## 0.6.7 – Destruction Pass
- Fortschreitende lokale Spielwand-Zellen, echte Öffnungen mit sichtbaren Kanten und synchronen Rapier-Collidern, additive SQLite-Migration und gezielte Reparatur. Scanner-Grenze bleibt bestehen.
- Schadensmarkierungen wachsen auch bei gleicher ID; lokale, begrenzte Rapier-Trümmer.
- Inventarvorschauen direkt aus dem vorhandenen Renderer; zusammenhängende prozedurale Hände statt einzelner Platzhalterformen.
- Erweiterte Backend-, Client- und verpflichtende Docker-Smoke-Tests; Host-Updater unverändert.

## 0.6.6 – Persistent Surface Damage
- Fototexturierte optionale Original-Spielmodelle, Isolierung einer zusammenhängenden Mesh-Gruppe statt Anzeige aller Zubehör-/Variantenobjekte. Inventar zeigt Original- oder Ersatzmodell.
- Treffer auf sichtbaren Mesh-Oberflächen statt nur groben Collider-Boxen; Three.js-Decals, materialabhängige kosmetische Spuren.
- SQLite-Migration für Objekt- und Raumflächenmarkierungen, lokale Objektkoordinaten, Erhalt beim Neustart, gezielte Reparatur mit R/Touch.
- Begrenzung auf 64 Markierungen pro Ziel und 384 insgesamt, ohne alte Spuren zu verdrängen; unveränderte HP- und Rapier-Logik.
- Fünf neue Backendtests und erweiterter verpflichtender Three.js-Test im Docker-Build; Update-Protokoll 1 unverändert.

## 0.6.5 – Updater Reliability Hotfix
- Exakte Image-ID und Image-Revision vor Containerwechsel prüfen.
- Isolierter HTTP-Starttest mit leerem Datenverzeichnis; kein Zugriff auf Produktionsvolume oder Host-Netz.
- Containerstatus, Healthcheck und Revision explizit verifizieren statt nur Compose-Wait.
- Fehlerursache und Docker-Logs vor Rollback sichern; vorherige Logs erhalten.
- Gesundes vorheriges Image bei Wiederherstellung nicht erneut starten.
- Sicherer einmaliger Neustart des Host-Updaters mittels `python3 scripts/restart_updater.py`; unverändertes Update-Protokoll 1.

## 0.6.4 – Immersion Pass
- Entfernt doppelte alte Bett-, Lampen- und Teppichgeometrie. Gemeinsames visuelles und Kollisionslayout der neuen Schlafzone.
- Optionale CC0-Originalmodelle für Bett und Nachttisch mit unabhängigem Download, Größenanpassung und lokalem Ersatz.
- Gebogene Stoffflächen, weiche Kissen, keramische Lampe mit Textilschirm, wärmeres Lampenlicht, matte helle Wände und natürlichere Raumbeleuchtung.
- Zusammenhängende lokale Spielrequisiten mit Hand-/Ärmelsilhouetten; keine importierten Mehrfach-Modelle in der Hand.
- Sichtbare, zeitbegrenzte Spiel-Leuchtspur, kurzer Lichtimpuls, Trefferpartikel und weltverankerte Hülsen; fiktive Spielmunition und Nachladen mit T/Touch. Bestehende serverseitige Schadenslogik unverändert.
- Neue Regressionstests; verpflichtender Three.js-Mesh-/VFX-Test im Docker-Build. Keine Änderung am Host-Updateprotokoll.

## 0.6.3 (lokaler Entwicklungsstand)
- Überarbeitete First-Person-Viewmodels, erste visuelle Hülsen und Raumgeometrie (in 0.6.4 überarbeitet).

## 0.6.2
- System-Update im Startbildschirm und Smartphone, getrennt vom Renderer.
- Separater Admin-Schlüssel, Host-Agent ohne Docker-Socket im Spielcontainer, fester GitHub-main-Kanal, exakte Commit-Identität.
- Build vor Austausch, Healthcheck und Image-Rollback, Wechsel-Journal, Schutz gegen parallelen Start/Update.
- Erhalt der bestehenden `.env`, Daten, HTTPS und LAN-Einstellungen.
- Konzept und Architektur als dauerhafte Projektdokumentation.

## 0.6.1
- Zusammenhängende Vorhang-Geometrie, Fensterrahmen und zerstörbare Scheiben, optional fotografischer Außenblick und texturierte 3D-Spielobjekte.
- WebXR-Prototyp mit Controller-Erkennung, Bewegung und Snap-Turn; echte Hardware-Abnahme offen.

## 0.6
- Verbesserte Raumgeometrie, Materialien, Licht und 3D-Ersatzmodelle.

## 0.5.2 / 0.5.1
- Wikimedia-Fotos optional, HTTP 429 stoppt weitere Anfragen; Raumassets unabhängig.
- Rapier-ESM-Modul im Docker-Build explizit aufgelöst, WASM-Smoke-Test bleibt verpflichtend.

## 0.5 / 0.4
- Fotografische PBR-Materialien, Möbel, HDRI, Rapier und virtuelle Testobjekte; automatischer Asset-Importer und Startskript.

## 0.3 / 0.2 / 0.1
- Erste Scanner-/Spielwelt-Prototypen; HTML5-Startraum, persistente Schäden, mobile Steuerung, LAN-/HTTPS-Installation.
