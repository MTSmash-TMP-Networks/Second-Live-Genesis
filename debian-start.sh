#!/usr/bin/env bash
# Native Debian 13 launcher for Second Live; never invokes Docker.
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")"
ROOT="$PWD"
NATIVE="$ROOT/.sl-native"
SERVICE="second-live-native.service"
PYTHON="/usr/bin/python3"
ACTION="start"
REBUILD=0
BIND=""
PORT=""

help() {
  cat <<'HELP'
Second Live - native Debian 13 (ohne Docker)
  ./debian-start.sh                       Native Version bauen (falls noetig), systemd starten
  ./debian-start.sh --build               Native Runtime/Originalassets neu bauen und starten
  ./debian-start.sh --no-build            Nur bereits erstellte Runtime starten
  ./debian-start.sh --install-deps        Debian-Pakete installieren, kein Spiel starten
  ./debian-start.sh --foreground          Direkt im Terminal starten (Ctrl+C beendet)
  ./debian-start.sh --check               Abhaengigkeiten und Runtime anzeigen
  ./debian-start.sh --status              systemd-Dienststatus
  ./debian-start.sh --stop                Native Instanz stoppen (Spieldaten bleiben)
  ./debian-start.sh --logs                Letzte native Dienstlogs
  ./debian-start.sh --port 8766           Abweichenden Port dauerhaft setzen
  ./debian-start.sh --unsafe-public-http  Direkt an 0.0.0.0 binden (NICHT empfohlen)
Standard: HTTP nur auf 127.0.0.1:8765; fuer einen oeffentlichen VPS HTTPS
mit Caddy/nginx auf Port 443 und reverse_proxy nach 127.0.0.1:8765.
Docker start.sh, compose.yaml und Docker-Datenvolumen bleiben unveraendert.
HELP
}
fail() { printf 'FEHLER: %s\n' "$*" >&2; exit 1; }
as_root() {
  if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo "$@"; fi
}
debian_check() {
  [ -r /etc/os-release ] || fail 'Debian 13 erforderlich.'
  . /etc/os-release
  major="$(printf '%s' "$VERSION_ID" | cut -d. -f1)"
  [ "$ID" = debian ] && [ "$major" -ge 13 ] ||
    fail 'Native Installation nur fuer Debian 13 oder neuer vorgesehen.'
  [ "$(id -u)" -ne 0 ] || fail 'Bitte als normaler Benutzer ausfuehren, nicht sudo ./debian-start.sh.'
}
install_deps() {
  printf 'Installiere ausschliesslich Debian-Buildpakete (kein Docker).\n'
  as_root apt-get update
  as_root env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    ca-certificates python3 python3-venv python3-dev gcc nodejs npm ffmpeg git rsync
}
need_deps() {
  [ -x "$PYTHON" ] || fail '/usr/bin/python3 fehlt.'
  if ! "$PYTHON" -m ensurepip --version >/dev/null 2>&1 ||
      ! command -v node >/dev/null 2>&1 ||
      ! command -v npm >/dev/null 2>&1 ||
      ! command -v ffmpeg >/dev/null 2>&1; then
    install_deps
  fi
  "$PYTHON" -c 'import sys; assert sys.version_info >= (3, 13), "Python >=3.13 erforderlich"'
}
while [ "$#" -gt 0 ]; do
  case "$1" in
    --help|-h) help; exit 0 ;;
    --build) REBUILD=1 ;;
    --no-build) REBUILD=2 ;;
    --install-deps|--foreground|--check|--status|--stop|--logs)
      [ "$ACTION" = start ] || fail 'Nur eine Aktion pro Aufruf.'
      ACTION="$(printf '%s' "$1" | cut -c3-)" ;;
    --port)
      [ "$#" -ge 2 ] || fail '--port benoetigt eine Zahl.'
      [[ "$2" =~ ^[0-9]{1,5}$ ]] || fail 'Port muss numerisch sein.'
      PORT="$2"; shift ;;
    --unsafe-public-http) BIND="0.0.0.0" ;;
    *) fail "Unbekannte Option: $1 (siehe --help)" ;;
  esac
  shift
done
case "$ACTION" in
  status)
    exec systemctl status "$SERVICE" --no-pager -l ;;
  stop)
    as_root systemctl stop "$SERVICE"
    echo 'Native Second Live Instanz beendet; Spieldaten unveraendert.'
    exit 0 ;;
  logs)
    exec sudo journalctl -u "$SERVICE" -n 100 --no-pager ;;
esac
debian_check
case "$ACTION" in
  install-deps) install_deps; exit 0 ;;
  check)
    "$PYTHON" scripts/debian_native_build.py check
    exit 0 ;;
esac
need_deps
[ -f Dockerfile ] && [ -f server.py ] && [ -d web/engine ] ||
  fail 'Kein vollstaendiges Second-Live-Projektverzeichnis.'
mkdir -p "$NATIVE/data"
chmod 700 "$NATIVE" "$NATIVE/data"
# Native Ingame-Updater shares this lock. Do not publish competing runtimes.
exec 9>"$NATIVE/update.lock"
flock -n 9 || fail 'Ein nativer Build oder Update laeuft bereits.'
if [ "$REBUILD" -eq 1 ] || [ ! -s "$NATIVE/runtime/web/engine/renderer.bundle.js" ] ||
   [ ! -s "$NATIVE/runtime/web/assets/polyhaven/manifest.json" ]; then
  [ "$REBUILD" -ne 2 ] || fail 'Keine vorbereitete native Runtime; ohne --no-build erneut starten.'
  echo 'Baue und pruefe native Second-Live-Originalassets (kann Downloads benoetigen).'
  "$PYTHON" scripts/debian_native_build.py build
fi
if [ -n "$BIND" ] && [ -n "$PORT" ]; then
  "$PYTHON" scripts/debian_native_build.py config --bind "$BIND" --port "$PORT"
elif [ -n "$BIND" ]; then
  "$PYTHON" scripts/debian_native_build.py config --bind "$BIND"
elif [ -n "$PORT" ]; then
  "$PYTHON" scripts/debian_native_build.py config --port "$PORT"
else
  "$PYTHON" scripts/debian_native_build.py config
fi
if [ "$ACTION" = foreground ]; then
  flock -u 9
  exec 9>&-
  exec "$PYTHON" scripts/debian_native_build.py foreground
fi
[ "$ACTION" = start ] || fail 'Unbekannte Aktion'
command -v systemctl >/dev/null 2>&1 || fail 'systemd wird benoetigt.'
# Avoid mistaking a still-running Docker game on the same port for a
# successful native health check. An already active native unit may restart.
if ! systemctl is-active --quiet "$SERVICE" 2>/dev/null; then
  "$PYTHON" scripts/debian_native_build.py bind-check
fi
"$PYTHON" scripts/debian_native_build.py unit
as_root install -m 0644 "$NATIVE/$SERVICE" "/etc/systemd/system/$SERVICE"
as_root systemctl daemon-reload
as_root systemctl enable "$SERVICE" >/dev/null
as_root systemctl restart "$SERVICE"
ready=0
for attempt in 1 2 3 4 5 6 7 8 9 10; do
  if systemctl is-active --quiet "$SERVICE" && "$PYTHON" scripts/debian_native_build.py health >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 1
done
if [ "$ready" -eq 0 ]; then
  as_root journalctl -u "$SERVICE" -n 50 --no-pager >&2 || true
  fail 'Native Server-Healthcheck fehlgeschlagen.'
fi
"$PYTHON" scripts/debian_native_build.py health
echo 'Native Second Live Instanz laeuft ueber systemd.'
echo 'Daten: .sl-native/data (separat vom Docker-Volume).'
echo 'Admin-Updates: optionaler Host-Agent (siehe docs/DEBIAN-NATIVE.md). Ohne Agent ./debian-start.sh --build verwenden.'
echo 'Oeffentliche Zugriffe ausschliesslich ueber konfiguriertes HTTPS-Reverse-Proxy freigeben.'

