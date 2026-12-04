# Weltsynchronisierung und Browsercache · 0.15.94

Der Browser hält Grafikdateien, dekodierte Szenen und den letzten bestätigten Weltzustand vor. Der Server verwaltet die verbindlichen Spielregeln und sendet Änderungen. Modelle oder komplette Gebäude werden nicht mit jedem Positionsupdate neu übertragen.

## Zuständigkeiten

| Browser | Server |
| --- | --- |
| Grafik, Kamera, Audio, Wetterdarstellung und Animationen | Konten, Sitzungen, Besitz und persistente Weltzustände |
| Eigene Laufbewegung und lokale Kollisionsprüfung | Prüfung zulässiger Laufbewegung und gemeinsamer Kollisionen |
| Begrenzte Vorhersage des selbst gefahrenen Fahrzeugs | Verbindliche Fahrzeugbewegung, Schäden, Treffer und Belegung |
| Kosmetische Trümmer und andere lokale Effekte | Krankenhauszustände, Reparaturaufträge, NPCs und Verkehr |
| Öffentliche Originaldateien im begrenzten Browsercache | Statische Dateien und deren Versions-/Prüfsummenangaben |

Die vorhandene Serversimulation bleibt bei 20 Hz. Ihre Schrittzahl hängt nicht von der Zahl empfangener Browserabfragen ab.

## Eine Verbindung, kleine Änderungen

`/api/free-world/socket` verwendet denselben Port und dieselbe HTTPS-Verbindung wie das Spiel. Der Browser öffnet eine WebSocket-Verbindung; der Server prüft Origin, Accountcookie und Hostschlüssel. Der Schlüssel steht im ersten privaten Frame, nicht in der URL. Jede Spielaktion benötigt weiterhin die gültige Weltlease. Ein längeres Gespräch prüft die Accountgültigkeit regelmäßig erneut.

Der erste Zustand ist vollständig. Folgende Pakete beschreiben geänderte Felder, hinzugekommene und entfernte Akteure sowie geänderte Listenreihenfolgen. NPCs und Fahrzeuge haben stabile IDs. Jede Nachricht benennt ihre Sequenz und den bestätigten Ausgangszustand. Pro Verbindung existiert nur eine Baseline; Snapshot-Anfragen werden nacheinander abgearbeitet. Kleine Steuerbefehle können unabhängig davon eintreffen. Der Server validiert ihre monotonen `driveSeq`-Nummern.

Große Zustandsantworten können als Gzip-Binärpayload übertragen werden, wenn der Browser Dekompression unterstützt. Der Netzwerk-Worker übernimmt Empfang, Dekompression, JSON und Delta-Rekonstruktion. Das ist ein ausdrücklich ausgehandeltes Anwendungsformat; es benötigt keine WebSocket-Kompressionserweiterung im Proxy. Der Renderer bekommt das vertraute Zustandsformat. Unveränderte statische Komponenten werden nicht erneut zur Szeneninitialisierung eingereicht.

### Vollständige Originalwelt und Antwortgrenzen

Die Nachprüfung von PR #55 mit allen Originaldateien fand einen zusätzlichen
Transportfehler: Im [vollständigen CI-Lauf](https://github.com/MTSmash-TMP-Networks/Second-Live-Genesis/actions/runs/47327248147)
enthielt allein das reale Feld `hospital` **13.971.890 Bytes** kompaktes UTF-8-JSON.
Eine minimale Antwort mit diesem Feld benötigte komprimiert etwa 801 KB.
Die bisherige 8-MiB-Prüfung galt jedoch bereits für das unkomprimierte JSON.
Der Server schloss deshalb jede neue vollständige WebSocket-Synchronisierung
mit Code 1009, obwohl die komprimierte Übertragung klein genug gewesen wäre.
HTTP-Fallback und erneuter Verbindungsaufbau führten zu wiederholten Abbrüchen.

Eine lokale Rekonstruktion mit diesem Originalkrankenhaus und den produktiven
Kollisions-/Snapshot-Funktionen ergab **28.230.352 Bytes** für die vollständige
Antwort und **1.751.548 Bytes** nach Gzip. Darin entfielen weitere 13.946.843 Bytes
auf das gemeinsame Kollisionspaket. Der übrige Weltinhalt stammte bei dieser
Messung aus der Quellenfixture; sie ist deshalb keine Größenmessung der
gesamten ausgelieferten Originalwelt.

Ab 0.15.94 gelten getrennte, endliche Grenzen: **64 MiB für entpacktes JSON
beziehungsweise unkomprimierten Text** und **8 MiB für komprimierte Binärframes**.
Der Browser prüft die entpackte Größe während des Lesens. Ohne
`DecompressionStream` bleibt der Textpfad mit derselben JSON-Grenze verfügbar.
Clientbefehle bleiben auf 16 KiB begrenzt. Die größere Anfangsantwort ändert
weder Pollraten noch Deltaformat; nach dem ersten Abgleich folgen weiterhin
kleine Änderungen. Verlorene Antworten auf bereits gesendete Aktionen werden
weiterhin nicht automatisch wiederholt.

| Situation | Weltzustände | Separate Bewegung/Steuerung |
| --- | ---: | --- |
| Aktives Fahren | 10/s, lesend | Geänderte analoge Eingaben bis 20/s; gehaltene Eingaben 5/s |
| Aktives Laufen | 4/s, lesend | Kompakte Positionen bis 20/s |
| Einzelspieler steht still | 4/s, lesend | Kompakte Positionen 4/s |
| Menü, Fokusverlust oder Editor | 2/s | Neutralstellung/Bremse; Steuerauffrischung höchstens 2/s |
| Verdeckter Tab | 1/s | Neutralstellung/Bremse, soweit der Browser Hintergrundtimer ausführt |

Während der Fahrt tragen die periodischen Weltabfragen keine Fahrbefehle. Der separate Steuerkanal frischt gehaltene Eingaben alle 200 ms auf; analoge Änderungen werden auf 50-ms-Abstand zusammengefasst. Bremse und Gasloslassen umgehen dieses Zeitfenster, auch wenn weiterhin gelenkt wird. Pro Kanal bleibt höchstens eine Anfrage offen. Wartet eine Steueranfrage noch auf ihre Antwort, reagiert die lokale Darstellung bereits auf die neue Eingabe; anschließend wird nur der neueste Zustand gesendet. Der vorhandene serverseitige Stopp bei veralteter Steuerung bleibt aktiv. Tatsächliche Raten können durch Laufzeit, Netzwerklatenz und Browserpausen geringer sein.

Zu Fuß sind kurze Positionsmeldungen und die größere Weltabfrage ebenfalls getrennt. Der Server prüft die tatsächlich gelaufenen kleinen Wegstücke gegen die gemeinsamen Hindernisse. Eine gewöhnliche Bestätigung setzt die bereits weitergelaufene lokale Figur nicht zurück. Veraltete Korrekturen und ältere Posen anderer Spieler werden verworfen. Echte Mitspieler verwenden die neueste bestätigte Pose mit höchstens 75 ms begrenzter Bewegungsvorhersage, ohne zusätzlichen festen Wiedergabepuffer.

## Wiederverbindung und Fehler

Eine unterbrochene Verbindung verwirft ihre Baseline. Nach einer kurzen, begrenzten Wiederholpause entsteht eine neue Verbindung mit vollständigem Zustand. Fehlende beziehungsweise ungültige Bestätigungen führen ebenfalls zu einem vollständigen Abgleich. Damit kommen auch während der Unterbrechung veränderte Krankenhausbereiche, Laternen, Zäune, Bauten und Kollisionsindizes korrekt an.

Ein gesendeter Schuss, Bau- oder Reparaturauftrag wird bei verlorener Antwort **nicht automatisch erneut ausgeführt**. Der nächste reguläre Zustand gleicht das Ergebnis ab. Verbindungsaufbaufehler vor dem Absenden einer Aktion dürfen den bisherigen HTTP-Pfad verwenden; ein Fehler nach dem Absenden ist eine unbekannte Antwort und wird an die Oberfläche zurückgegeben. Join/Leave und Seiten-Unload behalten ihren bisherigen HTTP- und Keepalive-Vertrag. Proxys ohne Upgrade-Unterstützung bleiben kompatibel.

Ein langsamer Empfänger erhält keine unbeschränkte Sendewarteschlange. Frames, Antworten, ausstehende Requests und Verbindungsanzahl sind begrenzt. Der Server schreibt außerhalb der Welt-Sperre auf den Socket. Native Binärformate oder eine andere Serverplattform sind für dieses Format nicht erforderlich.

## Eigene Fahrzeugdarstellung

Der eigene Fahrer erhält zusätzlich einen kleinen Zustand des vorhandenen Antriebs- und Federungsmodells. Ein numerisch geprüfter JavaScript-Port berechnet die Darstellung zwischen zwei Antworten voraus. Neuere lokale Eingaben bleiben erhalten, wenn eine ältere Bestätigung eintrifft; kleine Abweichungen werden ausgeglichen. Der Browser prüft die Bewegung entlang des Weges gegen bekannte Geometrie und Fahrzeuge. Bestätigte Unfälle, Fahrzeugwechsel und Respawns ersetzen den alten Zustand.

Die Vorhersage speichert abgeschlossene 50-ms-Schritte. Neue Eingaben werden erst ab ihrem tatsächlichen Zeitpunkt angewendet; ein Lenken oder Bremsen darf die bereits dargestellte Bewegung vor der Eingabe nicht nachträglich ändern. Bestätigte Eingaben überschreiben keine neueren serverseitigen Steuerzustände. Die gleiche Abfolge von Eingaben führt unabhängig von zusätzlichen Renderbildern zum gleichen berechneten Zustand. Wenn eine lokale Kollisionsprobe die Vorhersage beendet, bleibt die bestätigte Fahrzeugdarstellung verfügbar.

Die Vorhersage endet spätestens 200 ms nach dem letzten neuen Simulationszustand. Ein gleicher Zeitstempel verlängert sie nicht. Nach einem längeren Ausfall fährt das Auto deshalb nicht unbegrenzt lokal weiter. Die übertragenen Fahrdaten bleiben Steuerbefehle; eine vorhergesagte Position kann weder Schäden noch Besitz oder Treffer auf dem Server festlegen. Bagger und laufende serverseitige Kollisionsimpulse verwenden die bisherige bestätigte Interpolation.

## Entfernte Akteure

Nahe NPCs und Fahrzeuge bleiben aktuell: Eintritt in den Nahbereich bei 180 m, Austritt erst bei 220 m. Beim Zielfernrohr wachsen die Grenzen auf 350/390 m. Diese Hysterese verhindert ständiges Umschalten am Rand. Weiter entfernte kosmetische Posen werden höchstens einmal pro Sekunde erneuert. Ihre IDs bleiben für den Stadtplan vorhanden. Echte Spielerpositionen sind von dieser Entfernungsfilterung ausgenommen.

Gesundheit, Schaden, Besitz, Aktivitäten und andere Spielzustände werden weiterhin sofort mit dem nächsten Paket übermittelt. Treffer, Respawn und wichtige Zustandswechsel erneuern auch die Pose unmittelbar. Eigenes Fahrzeug, Mitfahrzeug, Servicefahrzeuge, Krankenhaus- und Reparaturpersonal sowie aktive Reparaturarbeiten bleiben unabhängig von der Entfernung aktuell.

## Öffentliche Dateien im Browser

Ein klassischer Service Worker speichert nur bekannte öffentliche Dateien mit geprüfter Inhaltskennung: Originalmodelle, Texturen, Avatare und Fahrzeuggeräusche. Core- und Natur-Manifeste veröffentlichen zusätzlich zu ihrer bisherigen Downloadprüfung SHA-256. Originale Rocketbox-Dateien verwenden ihre vorhandenen Git-Blob-Prüfsummen. Gleichzeitig angeforderte identische Dateien teilen sich den Transfer. Geänderte Hashes wählen neue Cacheeinträge; ungeänderte Dateien können über einen Releasewechsel hinweg erhalten bleiben.

Der Cache umfasst höchstens 384 MiB und 192 Dateien, einzelne Dateien höchstens 64 MiB. Zusätzlich gilt höchstens 15 % der gemeldeten Browserquote. Zwei Prüf-/Schreibvorgänge können gleichzeitig laufen. Der Browser kann gespeicherte Daten entfernen; der Cache ist daher kein garantierter Offline-Spielstand. Persönliche APIs, Zugangsdaten, HTML und ausführbare Spielskripte werden nicht darin gespeichert.

HTTPS beziehungsweise localhost sind nötig. Auf gewöhnlichem LAN-HTTP oder bei fehlenden Speicherrechten bleibt der normale HTTPcache aktiv. Registrierung und optionale Manifestanfragen sind zeitlich begrenzt; ein Cachefehler darf den Spielstart nicht festhalten. Hintergrunddownloads behalten ihre bisherige Begrenzung. Dekodierte Modelle und GPU-Ressourcen bleiben beim Renderer; die ganze Welt wird nicht zusätzlich als zweite Grafikszene in den Arbeitsspeicher geladen.

## Prüfung und Größenvergleich

Die kleine optionale Messung läuft ohne Assetdownloads:

```bash
python scripts/world_sync_benchmark.py
```

Sie verwendet kontrollierte Uhren und eine temporäre Standardwelt mit acht NPCs und zwölf Fahrzeugen. Die erste vollständige Synchronisierung wird getrennt ausgewiesen. Ein lokaler Lauf über 25 Schritte ergab im Mittel etwa **5,6 KB** je bisherigem komprimiertem Folgepaket, **2,7 KB** als komprimiertes Delta und **1,9 KB** mit zusätzlicher Entfernungsfilterung. Diese Zahlen sind Fixture-Ergebnisse. Eine Hochrechnung mit 20 beziehungsweise 10 Paketen/s berücksichtigt weder Assets, Steuerbefehle noch Transportheader und ist keine Messung der Netzwerkkarte oder des Nutzerrechners.

Gezielte Prüfungen decken Python/JavaScript-Rekonstruktion, Löschungen, verlorene Bestätigungen, reale Browserverbindungen, einmalige Mutation trotz verlorener Antwort, HTTP-Fallback, Wiederverbindung mit geänderten Gebäuden, Cache-Neuladung/Versionswechsel und die Übereinstimmung der Fahrzeugmodelle ab. F3 zeigt den aktiven Transport, Abgleich/Delta, die tatsächlich empfangenen Nutzdatenbytes und eine geglättete Schätzung; Assetverkehr wird separat behandelt.

Der Browsertest `scripts/world_socket_browser_smoke.mjs` prüft zusätzlich echte Fahrbewegung mit dem zeitgesteuerten Python-Server: 200-ms-Steuerbefehle, 100-ms-Weltabfragen, fortlaufende Bewegung und Bremsen bis zum Stillstand. Er verwendet den produktiven Netzwerk-Worker, lädt aber keine vollständige Grafikszene. Er ist deshalb kein FPS-Nachweis für die installierte Spielwelt.

## Technische Grundlagen

- [Gabriel Gambetta: Client-Side Prediction and Server Reconciliation](https://www.gabrielgambetta.com/client-side-prediction-server-reconciliation.html): unmittelbare lokale Reaktion und Abgleich anhand bestätigter Eingaben.
- [Glenn Fiedler: Fix Your Timestep!](https://gafferongames.com/post/fix_your_timestep/): feste Simulationsschritte, getrennte Darstellung und begrenzte Nachholarbeit.
- [MDN: WebSocket](https://developer.mozilla.org/en-US/docs/Web/API/WebSocket): fehlende automatische Empfangs-Backpressure als Grund für explizit begrenzte Anfragen und Warteschlangen.
- [RFC 6455, Abschnitt 10.4](https://datatracker.ietf.org/doc/html/rfc6455#section-10.4) und [MDN: CloseEvent.code](https://developer.mozilla.org/en-US/docs/Web/API/CloseEvent/code): begrenzte Nachrichtenverarbeitung und die Bedeutung des Abschlusscodes 1009. Die konkrete 8-MiB-Grenze war eine Festlegung dieses Spiels, keine allgemeine WebSocket-Vorgabe.
- [Three.js: SkinnedMesh](https://threejs.org/docs/pages/SkinnedMesh.html): animierte Geometrie und die Kosten beziehungsweise Aktualisierung ihrer räumlichen Grenzen.
