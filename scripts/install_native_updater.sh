#!/usr/bin/env bash
# One-time root bootstrap. The installed controller runs as the game user.
set -Eeuo pipefail
umask 077
cd -- "$(dirname -- "$0")/.."
ROOT="$(pwd -P)"
SERVICE=second-live-native.service
AGENT=second-live-native-updater.service
DIR=/usr/local/lib/second-live-native-updater
DROP=/etc/systemd/system/$SERVICE.d
SUDOERS=/etc/sudoers.d/second-live-native-updater
fail() { printf 'FEHLER: %s\n' "$*" >&2; exit 1; }
[[ "$(id -u)" == 0 ]] || fail 'Einmalig als root ausfuehren.'
[[ "$ROOT" =~ ^/[a-zA-Z0-9_./-]+$ ]] || fail 'Installationspfad ungueltig.'
for cmd in /usr/bin/sudo /usr/sbin/visudo /usr/bin/systemctl /usr/sbin/runuser /usr/bin/python3 /usr/bin/git /usr/bin/flock; do
    [[ -x "$cmd" ]] || fail "$cmd fehlt (sudo, util-linux und git installieren)."
done
USER="$(systemctl show "$SERVICE" -p User --value)"
[[ "$USER" =~ ^[a-z_][a-z0-9_-]*$ && "$(id -u "$USER")" != 0 ]] || fail 'Kein unprivilegierter Spiel-Dienstbenutzer.'
[[ "$(systemctl show "$SERVICE" -p WorkingDirectory --value)" == "$ROOT/.sl-native/runtime" ]] || fail 'Falsches Projektverzeichnis.'
systemctl is-active --quiet "$SERVICE" || fail 'Spielserver muss vor Installation laufen.'
# Initial bootstrap only; do not interrupt a running updater or overwrite local policy.
[[ ! -e "/etc/systemd/system/$AGENT" && ! -e "$SUDOERS" && ! -e "$DROP/98-native-updater.conf" && ! -e "$DROP/native-updater.env" ]] || fail 'Updater bereits eingerichtet. Kein automatisches Ueberschreiben.'
NATIVE="$ROOT/.sl-native"
for p in "$NATIVE" "$NATIVE/runtime" "$NATIVE/data" "$NATIVE/update"; do
    [[ ! -L "$p" ]] || fail "Symbolischer Link unerwartet: $p"
done
runuser -u "$USER" -- mkdir -p -- "$NATIVE/update/requests" "$NATIVE/update/status"
runuser -u "$USER" -- test -w "$NATIVE/update/requests"
runuser -u "$USER" -- test -r "$NATIVE/runtime.env"

install -d -m 0755 "$DIR" "$DROP"
install -o root -g root -m 0644 scripts/native_updater.py "$DIR/native_updater.py"
install -o root -g root -m 0644 updater_api.py "$DIR/updater_api.py"
tmp="$(mktemp)"
trap 'rm -f -- "$tmp"' EXIT
printf '%s ALL=(root) NOPASSWD: /usr/bin/systemctl stop %s, /usr/bin/systemctl start %s\n' "$USER" "$SERVICE" "$SERVICE" > "$tmp"
/usr/sbin/visudo -cf "$tmp"
install -o root -g root -m 0440 "$tmp" "$SUDOERS"
if ! /usr/sbin/visudo -c; then
    rm -f -- "$SUDOERS"
    fail 'Sudo-Konfiguration nicht gueltig.'
fi
# Explicitly later than the generated runtime.env. Keep the existing admin and public-game drop-ins.
printf 'SECOND_LIVE_UPDATE_BRIDGE="%s/update"\n' "$NATIVE" > "$DROP/native-updater.env"
chmod 0644 "$DROP/native-updater.env"
cat > "$DROP/98-native-updater.conf" <<EOF
[Service]
EnvironmentFile=$DROP/native-updater.env
ReadWritePaths=$NATIVE/update/requests
EOF
chmod 0644 "$DROP/98-native-updater.conf"
cat > "/etc/systemd/system/$AGENT" <<EOF
[Unit]
Description=Second Live native Debian update controller
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$USER
WorkingDirectory=$ROOT
ExecStart=/usr/bin/python3 -I -B -u $DIR/native_updater.py --project $ROOT
Restart=on-failure
RestartSec=5
UMask=0077
Nice=10
CPUWeight=25
IOWeight=25
KillMode=control-group
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
EOF
chmod 0644 "/etc/systemd/system/$AGENT"
systemctl daemon-reload
systemctl enable --now "$AGENT"
systemctl restart "$SERVICE"
systemctl is-active --quiet "$AGENT"
printf 'Native Update-Bruecke installiert. Jetzt als Administrator im Spiel auf Updates pruefen.\n'
printf 'Host-Log: journalctl -u %s -f\n' "$AGENT"
