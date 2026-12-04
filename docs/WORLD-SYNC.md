# Weltsynchronisierung und Browsercache · 0.15.89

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

| Situation | Höchste reguläre Zustandsrate |
| --- | ---: |
| Aktives Fahren | 10/s |
| Aktives Laufen | 4/s |
| Menü, Fokusverlust oder Editor | 2/s |
| Verdeckter Tab | 1/s, soweit der Browser Hintergrundtimer ausführt |

Ein ohnehin fälliges Update trägt die neuesten Fahrzeuginputs. Zusätzliche analoge Änderungen werden auf 50-ms-Abstand zusammengefasst; Brems- und Loslasskanten bleiben unmittelbar sendbar. Unveränderte Inputs benötigen höchstens eine zusätzliche Auffrischung nach 500 ms, falls die reguläre Antwort noch aussteht. Der vorhandene serverseitige Stopp bei veralteter Steuerung bleibt aktiv. Tatsächliche Raten können durch Laufzeit, Netzwerklatenz und Browserpausen geringer sein.

## Wiederverbindung und Fehler

Eine unterbrochene Verbindung verwirft ihre Baseline. Nach einer kurzen, begrenzten Wiederholpause entsteht eine neue Verbindung mit vollständigem Zustand. Fehlende beziehungsweise ungültige Bestätigungen führen ebenfalls zu einem vollständigen Abgleich. Damit kommen auch während der Unterbrechung veränderte Krankenhausbereiche, Laternen, Zäune, Bauten und Kollisionsindizes korrekt an.

Ein gesendeter Schuss, Bau- oder Reparaturauftrag wird bei verlorener Antwort **nicht automatisch erneut ausgeführt**. Der nächste reguläre Zustand gleicht das Ergebnis ab. Verbindungsaufbaufehler vor dem Absenden einer Aktion dürfen den bisherigen HTTP-Pfad verwenden; ein Fehler nach dem Absenden ist eine unbekannte Antwort und wird an die Oberfläche zurückgegeben. Join/Leave und Seiten-Unload behalten ihren bisherigen HTTP- und Keepalive-Vertrag. Proxys ohne Upgrade-Unterstützung bleiben kompatibel.

Ein langsamer Empfänger erhält keine unbeschränkte Sendewarteschlange. Frames, Antworten, ausstehende Requests und Verbindungsanzahl sind begrenzt. Der Server schreibt außerhalb der Welt-Sperre auf den Socket. Native Binärformate oder eine andere Serverplattform sind für dieses Format nicht erforderlich.

## Eigene Fahrzeugdarstellung

Der eigene Fahrer erhält zusätzlich einen kleinen Zustand des vorhandenen Antriebs- und Federungsmodells. Ein numerisch geprüfter JavaScript-Port berechnet die Darstellung zwischen zwei Antworten voraus. Neuere lokale Eingaben bleiben erhalten, wenn eine ältere Bestätigung eintrifft; kleine Abweichungen werden ausgeglichen. Der Browser prüft die Bewegung entlang des Weges gegen bekannte Geometrie und Fahrzeuge. Bestätigte Unfälle, Fahrzeugwechsel und Respawns ersetzen den alten Zustand.

Die Vorhersage endet spätestens 200 ms nach dem letzten neuen Simulationszustand. Ein gleicher Zeitstempel verlängert sie nicht. Nach einem längeren Ausfall fährt das Auto deshalb nicht unbegrenzt lokal weiter. Die übertragenen Fahrdaten bleiben Steuerbefehle; eine vorhergesagte Position kann weder Schäden noch Besitz oder Treffer auf dem Server festlegen. Bagger und laufende serverseitige Kollisionsimpulse verwenden die bisherige bestätigte Interpolation.

## Entfernte Akteure

Nahe Akteure bleiben aktuell: Eintritt in den Nahbereich bei 180 m, Austritt erst bei 220 m. Beim Zielfernrohr wachsen die Grenzen auf 350/390 m. Diese Hysterese verhindert ständiges Umschalten am Rand. Weiter entfernte kosmetische Posen werden höchstens einmal pro Sekunde erneuert. Ihre IDs bleiben für den Stadtplan vorhanden.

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
