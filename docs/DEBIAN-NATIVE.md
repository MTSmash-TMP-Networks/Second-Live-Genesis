# Second Live – nativer Debian-13-Server ohne Docker

Second Live hat zwei getrennte Startwege: ./start.sh (Docker/Compose) und
./debian-start.sh (Python + systemd auf Debian). Das ist dieselbe Engine mit
denselben Original-Assets, keine zweite Spielversion.

**Wichtig:** Native Linux-Container haben üblicherweise kaum reine CPU-Mehrkosten.
Der native Modus ist ein direkter, kontrollierter A/B-Vergleich und keine
garantierte FPS-Steigerung.

## Voraussetzungen

Debian 13 mit systemd, ein normaler Benutzer mit sudo-Rechten, Python 3.13,
Node.js >=20 + npm, python3-venv, FFmpeg, Git und Netzwerkzugriff für den ersten
Build mit Originalmodellen. Pillow 12.2.0 wird ausschließlich in einer
isolierten Build-venv wie im Docker-Image verwendet, nicht im System-Python.
Die Debian-Pakete werden bei Bedarf per apt installiert – **Docker wird nie
installiert oder ausgeführt**.

Für den initialen vollständigen Download und Build sind 8–16 GB RAM und
80–120 GB freier Speicher empfehlenswert. Die Runtime selbst benötigt keinen
Node-Prozess: Python führt die Weltberechnung durch, der Browser rendert 3D.

## Native Installation

Im Git-Checkout von Second Live:

    chmod +x debian-start.sh
    ./debian-start.sh

Der Erststart lädt dieselben Original-Assets wie die Dockerfile, baut und testet
den identischen Renderer, testet Python- und Fahrzeugfunktionen und installiert
einen systemd-Dienst mit Autostart und Restart-on-failure.

Weitere Bedienung:

    ./debian-start.sh --no-build     # bereits gebaute Runtime starten
    ./debian-start.sh --build        # Originalassets neu bauen und starten
    ./debian-start.sh --status       # systemd-Status
    ./debian-start.sh --logs         # Journal des nativen Dienstes
    ./debian-start.sh --stop         # nur native Instanz anhalten
    ./debian-start.sh --foreground   # ohne systemd im Terminal starten
    ./debian-start.sh --check        # Abhaengigkeiten und Stand

Wenn Docker noch auf Port 8765 läuft, Docker bewusst stoppen ODER für Native
einen anderen Port setzen:

    ./debian-start.sh --port 8766

Die native Installation stoppt Docker nie ungefragt und verändert keine
bestehenden Compose- oder Docker-Volumes.

## Öffentlicher VPS und TLS

Die native Spiel-API bindet standardmäßig ausschließlich an 127.0.0.1:8765.
Für öffentliche Server muss ein separater HTTPS-Reverse-Proxy (z. B. Caddy)
auf 443 vorgeschaltet sein. Beispiel einer Host-Caddyfile:

    game.example.org {
        reverse_proxy 127.0.0.1:8765
    }

DNS, Firewall und gültige TLS-Zertifikate müssen eingerichtet sein. Port 8765
sollte **nicht öffentlich** freigegeben werden. Für geschützte Testnetze kann
explizit --unsafe-public-http genutzt werden; die direkte HTTP-Freigabe
ist für einen öffentlichen Beta-Server nicht geeignet.

Der native Modus deaktiviert standardmäßig anonyme Gastzugänge, nutzt einen
starken Spieltoken (vorhandenen Docker-Token aus .env oder neu erzeugt) und
einen systemd-Dienst ohne Root-Rechte, mit strikten Dateisystemschreibrechten,
PrivateTmp und NoNewPrivileges. Er ersetzt keine zusätzliche Absicherung
eines öffentlichen Betasystems (Authentifizierung, Rate-Limits, Monitoring).

## Verzeichnisse und Updates

- Native Runtime: .sl-native/runtime/
- Letzte funktionierende Runtime: .sl-native/runtime.previous/
- Native Builddaten: .sl-native/build/
- Konten/Spielstände: **.sl-native/data/**
- Native sichere Konfiguration: .sl-native/runtime.env (0600)
- systemd: /etc/systemd/system/second-live-native.service
- Docker-Volume second_live_data: unverändert

Spielcode und Asset-Quellen sind gleich, aber SQLite-Spielstände werden
**nicht gleichzeitig von Docker und Native geöffnet**. Die Native-Datenbank
ist deshalb zunächst separat. Für einen späteren Import beide Server
anhalten, Backup erstellen und die Daten einmalig offline kopieren.

Der bisherige Host-Updater ist Docker-Compose-spezifisch; Native verwendet
vorerst den expliziten Git-Update- und Rebuild-Weg:

    git pull --ff-only
    ./debian-start.sh --build

Es findet kein heimlicher Docker-Start und kein automatisches
Live-Update des nativen Dienstes statt.

## Build- und Testgleichheit

scripts/debian_native_build.py übernimmt die Dockerfile-Schritte mit
gepinten Node-Paketen (three 0.170.0, esbuild 0.25.10,
rapier3d-compat 0.17.3), identischen Renderer-Smoke-Tests, Rocketbox,
Poly Haven, Fahrzeug-/Gebäude-/Vegetationsmodellen, KTX2-Konvertierung,
lizenzierter NPC-Bank und Fahrzeug-Audio. Python- und Taxi-Smoketests
prüfen die wirklich vorbereitete Laufzeit **vor dem Austausch**.

Die alten Browser-Capture-Dateien werden wie im offiziellen Image
nicht ausgeliefert. Fehler beim Build zerstören keine funktionierende
Native-Runtime. Die vollständige Installation mit externen Downloads
muss auf dem Ziel-VPS getestet werden; der Repository-CI-Check prüft
zunächst nur Syntax und native Offline-Logik.

## Performance-A/B-Messung

Bei identischem VPS, identischer Welt und gleichem Client CPU-Last,
P95/P99-Simulationstick, HTTP-/WebSocket-Latenz, Positionskorrekturen,
Speicher und I/O messen. Die Client-FPS hängen hauptsächlich auch von
GPU und Browser ab. Ein Native-Wechsel alleine beweist keine
Leistungsverbesserung.
