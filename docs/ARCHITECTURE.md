# Architektur und Betriebsvertrag

## Aktueller Prototyp

Der Browser übernimmt HTML/JS, Three.js, Rapier WASM, Darstellung, Animationen, eigene Laufbewegung und begrenzte Fahrzeugvorhersage. Öffentliche Originaldateien werden beim Build importiert und im Browser wiederverwendet; während des Spiels sind keine externen Asset-Requests nötig. Der Pythonserver verwaltet persönliche Konten, gemeinsame Weltzustände, Kollisions-/Schadensentscheidungen, NPC-Dienste und SQLite im Docker-Volume. Caddy stellt optional HTTPS bereit.

Die gemeinsame Free World verwendet eine bestätigte WebSocket-Synchronisierung mit komprimierten Änderungen; der vorhandene HTTP-Pfad bleibt als Fallback erhalten. Die Serversimulation läuft unabhängig von der Übertragungsrate. Eine reine Weiterleitung beliebiger Clientpositionen würde gemeinsame Schäden, Besitz und Reparaturen nicht zuverlässig abbilden. Protokoll, Browsercache, Reichweiten und Grenzen sind in [WORLD-SYNC.md](WORLD-SYNC.md) beschrieben.

## Updater v0.6.2
Admin-Browser -> /api/update -> begrenzte Request-Datei -> Host-Updater -> GitHub main -> unveränderlicher Commit-Checkout -> Docker Compose Build -> Healthcheck/Revision -> Commit-Wechsel. Status wird in separater schreibgeschützter Mount bereitgestellt. Keine Docker-Socket-Mounts, keine beliebigen Befehle aus der UI. Host-Updater hat bewusst die Docker-Berechtigungen des lokalen Betreibers; GitHub main ist die Vertrauensgrenze. Private Logs, `.env`, Volumes und Checkout-Cache gehören nicht nach GitHub. Protokoll 1 setzt kompatible Daten und Basis-Compose-Konfiguration voraus. Host-Infrastruktur wird nicht automatisch ersetzt.

## Zielarchitektur
- Game-Client Desktop/Mobil/VR mit Chunks und Detailstufen, optimierte GLB-Assets, grafikspezifische Profile.
- Ausbau des vorhandenen autoritativen Servers mit Konten, WebSocket-Synchronisation, persistenten Objektzuständen und begrenzten Anfragen für größere gemeinsame Welten; Skalierungsentscheidungen anhand gemessener Last.
- Geodatenbank PostgreSQL/PostGIS; Objektspeicher für Versionen der rekonstruierten Welt; Queue und GPU-Worker für Photogrammetrie (z.B. COLMAP/OpenMVS), Qualitäts-/Datenschutzprüfung vor Veröffentlichung.
- Getrennte Betriebsdienste, Backups, Monitoring, TLS, signierte Releases/CI, sichere Migrationen; horizontale Skalierung erst nach realen Tests.
