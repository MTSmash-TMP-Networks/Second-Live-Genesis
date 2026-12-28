#!/usr/bin/env python3
"""Native Debian update controller. Runs as the non-root game OS account.

Only the two fixed systemctl operations are delegated via sudo. Git, builds,
health checks, runtime publication and SQLite backups never run as root.
"""
from __future__ import annotations

import argparse
import contextlib
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
from urllib.error import HTTPError
from urllib.request import build_opener, HTTPCookieProcessor, ProxyHandler, Request

# Installed beside the root-owned controller; no imports from a writable checkout.
sys.path.insert(0, str(Path(__file__).resolve().parent))
try:
    from updater_api import SHA, atomic_json
except ModuleNotFoundError:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from updater_api import SHA, atomic_json

REPO = "https://github.com/MTSmash-TMP-Networks/Second-Live-Genesis.git"
REF = "refs/heads/main"
SERVICE = "second-live-native.service"
BUSY = {"checking", "downloading", "building", "switching", "rollback"}
HISTORY_LIMIT = 24


class UpdateError(RuntimeError):
    pass


def sync_dir(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def atomic_text(path, value):
    fd, tmp = tempfile.mkstemp(prefix=".native-", dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as out:
            out.write(value)
            out.flush()
            os.fsync(out.fileno())
        os.replace(tmp, path)
        sync_dir(path.parent)
    finally:
        Path(tmp).unlink(missing_ok=True)


def config_value(path, key, default=""):
    pattern = re.compile(r'^\s*' + re.escape(key) + r'\s*=\s*(.*?)\s*$')
    found = default
    for line in path.read_text("utf-8").splitlines():
        m = pattern.fullmatch(line)
        if m:
            found = m.group(1).strip('"\'')
    return found


def set_revision(path, revision):
    if not SHA.fullmatch(revision):
        raise UpdateError("Ungueltige Revision")
    old = path.read_text("utf-8")
    lines = [line for line in old.splitlines()
             if not re.match(r'^\s*SECOND_LIVE_REVISION\s*=', line)]
    atomic_text(path, "\n".join(lines + ['SECOND_LIVE_REVISION="' + revision + '"']) + "\n")


def remove_dir(path):
    if path.is_symlink():
        raise UpdateError("Unerwarteter symbolischer Link: " + path.name)
    if path.exists():
        shutil.rmtree(path)


class NativeUpdater:
    def __init__(self, project):
        self.root = Path(project).resolve()
        self.native = self.root / ".sl-native"
        self.runtime = self.native / "runtime"
        self.data = self.native / "data"
        self.env = self.native / "runtime.env"
        self.work = self.native / "update"
        self.requests = self.work / "requests"
        self.status_file = self.work / "status" / "status.json"
        self.transaction = self.work / "transaction"
        self.last_good = self.work / "last-good"
        for path in (self.native, self.runtime, self.data, self.work, self.requests,
                     self.status_file.parent):
            if path.is_symlink():
                raise UpdateError("Unerwarteter symbolischer Link: " + str(path))
        if ((not self.runtime.is_dir() or not self.data.is_dir()) and not self.transaction.is_dir()) or not self.env.is_file() or self.env.is_symlink():
            raise UpdateError("Native Installation fehlt")
        for path in (self.work, self.requests, self.status_file.parent):
            path.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.mutex = threading.RLock()
        self.history = []
        try:
            old = json.loads(self.status_file.read_text("utf-8"))
            self.history = [e for e in old.get("history", [])[-HISTORY_LIMIT:]
                            if isinstance(e, dict) and isinstance(e.get("message"), str)]
        except (OSError, ValueError, TypeError):
            pass
        self.state = {"mode": "native", "agent_version": "1.0.0", "state": "idle",
                      "message": "Nativer Debian-Updater bereit. Auf Updates pruefen.",
                      "current": self.config_revision(), "latest": None}
        # Legacy runtimes predate the marker; keep their actual configured
        # revision even when the operator pulls newer installer source.
        if not self.transaction.exists() and self.runtime.is_dir() and SHA.fullmatch(self.config_revision()):
            marker = self.runtime / ".revision"
            if not marker.exists():
                atomic_text(marker, self.config_revision() + "\n")
        self.done = threading.Event()

    def config_revision(self):
        value = config_value(self.env, "SECOND_LIVE_REVISION", "local")
        return value if SHA.fullmatch(value) else "local"

    @contextlib.contextmanager
    def lock(self):
        # Shared with debian-start.sh; both operations can never publish at once.
        with (self.native / "update.lock").open("a") as f:
            try:
                fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as exc:
                raise UpdateError("Ein nativer Build oder Update laeuft bereits") from exc
            yield

    def publish(self, **updates):
        with self.mutex:
            self.state.update(updates)
            if "state" in updates:
                self.history.append({"at": time.time(), "phase": self.state["state"],
                                     "source": "manual", "revision": self.state.get("latest"),
                                     "message": self.state["message"]})
                del self.history[:-HISTORY_LIMIT]
            self.state["history"] = self.history
            self.state["heartbeat"] = time.time()
            atomic_json(self.status_file, self.state, 0o600)

    def heartbeat(self):
        while not self.done.wait(3):
            try:
                self.publish()
            except OSError as exc:
                print("Statusdatei:", exc, flush=True)

    def run(self, args, *, cwd=None, timeout=90, capture=False, env=None):
        proc_env = {k: v for k, v in os.environ.items()
                    if not k.startswith(("SECOND_LIVE_", "GIT_CONFIG_"))}
        proc_env.update(GIT_TERMINAL_PROMPT="0", GIT_CONFIG_NOSYSTEM="1",
                        GIT_CONFIG_GLOBAL="/dev/null", PYTHONDONTWRITEBYTECODE="1")
        if env:
            proc_env.update(env)
        child = subprocess.Popen([str(x) for x in args], cwd=cwd or self.root,
                                 env=proc_env, stdout=subprocess.PIPE if capture else None,
                                 stderr=subprocess.PIPE if capture else None,
                                 text=True, start_new_session=True)
        try:
            stdout, stderr = child.communicate(timeout=timeout)
        except subprocess.TimeoutExpired as exc:
            with contextlib.suppress(ProcessLookupError):
                os.killpg(child.pid, signal.SIGKILL)
            child.communicate()
            raise UpdateError("Zeitlimit bei " + str(args[0])) from exc
        if child.returncode:
            if capture:
                print((stderr or "")[-4000:], file=sys.stderr, flush=True)
            raise UpdateError(str(args[0]) + " Exit " + str(child.returncode))
        return (stdout or "").strip()

    def systemctl(self, action):
        if action not in ("stop", "start"):
            raise UpdateError("Ungueltige Dienstaktion")
        self.run(["/usr/bin/sudo", "-n", "/usr/bin/systemctl", action, SERVICE], timeout=120)

    def remote_head(self):
        answer = self.run(["/usr/bin/git", "ls-remote", "--exit-code", REPO, REF], capture=True)
        fields = answer.split()
        if len(fields) != 2 or fields[1] != REF or not SHA.fullmatch(fields[0]):
            raise UpdateError("Ungueltige GitHub-main-Revision")
        return fields[0]

    def api(self, port, path, *, opener=None, body=None):
        client = opener or build_opener(ProxyHandler({}))
        data = json.dumps(body).encode() if body is not None else None
        req = Request(f"http://127.0.0.1:{port}{path}", data=data,
                      headers={"Content-Type": "application/json"})
        with client.open(req, timeout=6) as response:
            return json.load(response)

    def port(self):
        port = int(config_value(self.env, "SECOND_LIVE_PORT", "8765"))
        if not 1 <= port <= 65535:
            raise UpdateError("Ungueltiger nativer Port")
        return port

    def wait_health(self, port, revision, *, timeout=180, process=None):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if process is not None and process.poll() is not None:
                raise UpdateError("Isolierter Kandidat beendet")
            try:
                info = self.api(port, "/api/health")
                if (info.get("ok") is True and info.get("accounts") is True
                        and info.get("personal_world") is True and info.get("graphics_assets") is True
                        and info.get("revision") == revision):
                    return info
            except (OSError, ValueError):
                pass
            time.sleep(2)
        raise UpdateError("Healthcheck oder Revision fehlgeschlagen")

    def current_health(self):
        info = self.api(self.port(), "/api/health")
        revision = info.get("revision")
        if not info.get("ok") or not isinstance(revision, str) or not SHA.fullmatch(revision):
            raise UpdateError("Aktive Version ist keine eindeutige GitHub-Revision")
        return revision

    def check(self):
        self.publish(state="checking", message="Pruefe GitHub main.")
        current = self.current_health()
        latest = self.remote_head()
        self.publish(state="idle" if latest == current else "available",
                     current=current, latest=latest,
                     message="Bereits aktuell." if latest == current else "Neue GitHub-Revision verfuegbar.")

    def checkout(self, folder, revision):
        self.run(["/usr/bin/git", "init", "--quiet", str(folder)])
        self.run(["/usr/bin/git", "-C", str(folder), "fetch", "--depth=1", "--no-tags", REPO, REF], timeout=600)
        fetched = self.run(["/usr/bin/git", "-C", str(folder), "rev-parse", "FETCH_HEAD"], capture=True)
        if fetched != revision:
            raise UpdateError("GitHub main hat sich geaendert. Erneut pruefen.")
        self.run(["/usr/bin/git", "-C", str(folder), "checkout", "--detach", fetched])
        for name in ("server.py", "scripts/debian_native_build.py", "updater_api.py", "web/index.html"):
            if not (folder / name).is_file():
                raise UpdateError("Unvollstaendige native Revision")

    def build(self, folder):
        candidate_native = folder / ".sl-native"
        candidate_native.mkdir(mode=0o700)
        # Only the operator's fixed local export. The packer verifies the
        # source digest before parsing it in the candidate asset build.
        for name,limit in (("optional-harbor/city_props_collection_volume_1.glb",60),
                           ("optional-vehicles/medical/chevrolet_silverado_2500_ambulance.glb",4),
                           ("optional-vehicles/medical/ambulance_stretcher_-_free_3d_model.glb",6),
                           ("optional-vehicles/medical/stretcher.glb",1)):
            art, dest = self.root / name, folder / name
            if (not art.is_symlink() and art.is_file() and art.resolve()==art
                    and 0 < art.stat().st_size <= limit*1024*1024
                    and dest.parent.is_dir() and dest.parent.resolve()==dest.parent):
                with art.open("rb") as source, dest.open("xb") as target:
                    shutil.copyfileobj(source, target)
        # Reuse only the build caches, never live player data or live runtime.
        for name in ("build", "asset-venv"):
            real = self.native / name
            if real.is_symlink():
                raise UpdateError("Unerwarteter Cache-Link")
            if real.is_dir():
                (candidate_native / name).symlink_to(real, target_is_directory=True)
        self.run(["/usr/bin/python3", str(folder / "scripts/debian_native_build.py"), "build"],
                 cwd=folder, timeout=7200)
        candidate = candidate_native / "runtime"
        if not candidate.is_dir() or candidate.is_symlink():
            raise UpdateError("Kandidaten-Runtime fehlt")
        return candidate

    def preflight(self, folder, candidate, revision):
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        data = folder / "preflight-data"
        data.mkdir(mode=0o700)
        env = {k: v for k, v in os.environ.items() if not k.startswith("SECOND_LIVE_")}
        env.update(SECOND_LIVE_BIND="127.0.0.1", SECOND_LIVE_PORT=str(port),
                   SECOND_LIVE_DATA_DIR=str(data), SECOND_LIVE_REVISION=revision,
                   SECOND_LIVE_GUEST_GAME="1", SECOND_LIVE_PERSONAL_WORLD="1",
                   SECOND_LIVE_NAV_WORKERS="1", PYTHONDONTWRITEBYTECODE="1")
        proc = subprocess.Popen(["/usr/bin/python3", "-B", "-u", str(candidate / "server.py")],
                                cwd=candidate, env=env, start_new_session=True)
        try:
            self.wait_health(port, revision, process=proc)
            for path in ("/api/game", "/api/update/status"):
                try:
                    self.api(port, path)
                except HTTPError as exc:
                    if exc.code != 401:
                        raise UpdateError("Isolierter Auth-Test fehlgeschlagen") from exc
                else:
                    raise UpdateError("Isolierter Auth-Test fehlgeschlagen")
            client = build_opener(ProxyHandler({}), HTTPCookieProcessor())
            profile = self.api(port, "/api/account", opener=client, body={
                "action": "register", "email": "native-preflight@example.invalid",
                "password": "Native-preflight-test-12345", "nickname": "NativePreflight"})
            if profile.get("nickname") != "NativePreflight" or not isinstance(self.api(port, "/api/game", opener=client), dict):
                raise UpdateError("Isolierter Spielkonto-Test fehlgeschlagen")
        finally:
            # Even a failed candidate may have spawned navigation workers.
            with contextlib.suppress(ProcessLookupError):
                os.killpg(proc.pid, signal.SIGTERM)
            try:
                proc.wait(timeout=15)
            except subprocess.TimeoutExpired:
                with contextlib.suppress(ProcessLookupError):
                    os.killpg(proc.pid, signal.SIGKILL)
                proc.wait()

    def journal(self, phase, current, target):
        atomic_json(self.transaction / "journal.json", {"phase": phase, "current": current, "target": target})
        sync_dir(self.transaction)

    def finalize(self):
        remove_dir(self.last_good)
        self.transaction.rename(self.last_good)
        sync_dir(self.work)

    def recover(self):
        if not self.transaction.exists():
            return False
        txn = self.transaction
        if txn.is_symlink():
            raise UpdateError("Ungueltiges Transaktionsverzeichnis")
        marker = txn / "journal.json"
        if not marker.exists():
            # No stop/switch is ever attempted before this marker exists.
            remove_dir(txn)
            return False
        record = json.loads(marker.read_text("utf-8"))
        phase, current, target = record["phase"], record["current"], record["target"]
        if not all(isinstance(s, str) and SHA.fullmatch(s) for s in (current, target)):
            raise UpdateError("Ungueltige Rollback-Revision")
        if phase == "committed":
            self.finalize()
            self.publish(state="success", current=target, latest=target, message="Update installiert.")
            return True
        if phase not in ("prepared", "backed_up", "restored"):
            raise UpdateError("Unbekannte Transaktionsphase")
        self.publish(state="rollback", latest=target, message="Stelle vorherige Runtime und Daten wieder her.")
        self.systemctl("stop")
        if phase == "backed_up":
            if (txn / "runtime").exists():
                if self.runtime.exists():
                    remove_dir(self.runtime)
                (txn / "runtime").rename(self.runtime)
            if (txn / "data").exists():
                if self.data.exists():
                    if not (txn / "data.failed").exists():
                        self.data.rename(txn / "data.failed")
                    else:
                        remove_dir(self.data)
                (txn / "data").rename(self.data)
            if not self.runtime.is_dir() or not self.data.is_dir() or not (txn / "runtime.env").is_file():
                raise UpdateError("Rollback-Dateien fehlen")
            atomic_text(self.env, (txn / "runtime.env").read_text("utf-8"))
        self.journal("restored", current, target)
        self.systemctl("start")
        self.wait_health(self.port(), current)
        remove_dir(txn)
        self.publish(state="rolled_back", current=current, latest=target,
                     message="Vorherige Runtime und Spielerdaten wiederhergestellt.")
        return True

    def switch(self, candidate, current, target):
        # Keep the prior successful snapshot until the candidate passed preflight.
        remove_dir(self.last_good)
        entries = list(self.data.rglob("*"))
        if any(p.is_symlink() or not (p.is_file() or p.is_dir()) for p in entries):
            raise UpdateError("Spielerdaten enthalten nicht gesicherte Sonderdateien")
        data_bytes = sum(p.stat().st_size for p in entries if p.is_file())
        if shutil.disk_usage(self.native).free < data_bytes + 512 * 1024**2:
            raise UpdateError("Zu wenig Speicher fuer das Datenbackup")
        self.transaction.mkdir(mode=0o700)
        sync_dir(self.work)
        self.journal("prepared", current, target)
        self.publish(state="switching", message="Stoppe kurz den Spielserver, sichere Daten und wechsle Runtime.")
        self.systemctl("stop")
        if any(p.is_symlink() or not (p.is_file() or p.is_dir()) for p in self.data.rglob("*")):
            raise UpdateError("Spielerdaten enthalten nicht gesicherte Sonderdateien")
        # No SQLite writer is running. Copy the full directory, including WAL files.
        shutil.copytree(self.data, self.transaction / "data", symlinks=True)
        atomic_text(self.transaction / "runtime.env", self.env.read_text("utf-8"))
        # Flush data files before publishing the durable backup marker.
        for p in (self.transaction / "data").rglob("*"):
            if p.is_file() and not p.is_symlink():
                with p.open("rb") as f:
                    os.fsync(f.fileno())
        for base, dirs, files in os.walk(self.transaction / "data", topdown=False):
            sync_dir(Path(base))
        self.journal("backed_up", current, target)
        self.runtime.rename(self.transaction / "runtime")
        candidate.rename(self.runtime)
        sync_dir(self.native)
        sync_dir(self.transaction)
        set_revision(self.env, target)
        self.systemctl("start")
        self.wait_health(self.port(), target)
        self.journal("committed", current, target)
        self.finalize()
        self.publish(state="success", current=target, latest=target,
                     message="Native Version installiert und geprueft. Spiel neu laden.")

    def install(self, target):
        if not isinstance(target, str) or not SHA.fullmatch(target):
            raise UpdateError("Ungueltige Revision")
        if self.state["state"] != "available" or self.state["latest"] != target:
            raise UpdateError("Zuerst auf Updates pruefen")
        current = self.current_health()
        if self.remote_head() != target or current == target:
            raise UpdateError("GitHub oder aktive Revision hat sich geaendert. Erneut pruefen.")
        if shutil.disk_usage(self.native).free < 2 * 1024**3:
            raise UpdateError("Zu wenig freier Speicher fuer einen Build")
        with tempfile.TemporaryDirectory(prefix="candidate-", dir=self.work) as name:
            folder = Path(name)
            self.publish(state="downloading", message="Lade die gepruefte GitHub-main-Revision.")
            self.checkout(folder, target)
            self.publish(state="building", message="Baue und teste native Runtime. Das Spiel bleibt online.")
            candidate = self.build(folder)
            self.preflight(folder, candidate, target)
            if self.current_health() != current:
                raise UpdateError("Aktive Revision waehrend Build geaendert. Bitte erneut pruefen.")
            self.switch(candidate, current, target)

    def process(self):
        path = self.requests / "request.json"
        if not path.exists():
            return
        with self.lock():
            try:
                with self.mutex:
                    # No queue gap: publish the busy state before unlinking the request.
                    if path.is_symlink() or not path.is_file() or path.stat().st_size > 4096:
                        raise UpdateError("Ungueltiger Auftrag")
                    with path.open("rb") as f:
                        data = json.loads(f.read(4097))
                    if not isinstance(data, dict) or set(data) != {"action", "revision"}:
                        raise UpdateError("Ungueltiger Auftrag")
                    action, target = data["action"], data["revision"]
                    if action == "check" and target is None:
                        self.publish(state="checking", message="Pruefe GitHub main.")
                    elif (action == "install" and self.state["state"] == "available"
                          and isinstance(target, str) and SHA.fullmatch(target)
                          and target == self.state["latest"]):
                        # Keep available until install validates the selected revision.
                        pass
                    else:
                        raise UpdateError("Nur gepruefte manuelle Update-Auftraege erlaubt")
                    # Keep the no-overwrite queue file until completion. This
                    # closes the race between publishing available and unlink.
                if action == "check":
                    self.check()
                else:
                    self.install(target)
            except Exception as exc:
                print("Native Update:", repr(exc), file=sys.stderr, flush=True)
                if self.transaction.exists():
                    try:
                        self.recover()
                    except Exception as rollback_exc:
                        print("Rollback:", repr(rollback_exc), file=sys.stderr, flush=True)
                        self.publish(state="error", message="Rollback fehlgeschlagen. Host-Journal pruefen.")
                else:
                    self.publish(state="error", message="Update fehlgeschlagen. Aktive Runtime unveraendert; Host-Journal pruefen.")
            finally:
                path.unlink(missing_ok=True)

    def serve(self):
        self.publish()
        thread = threading.Thread(target=self.heartbeat, daemon=True)
        thread.start()
        try:
            while True:
                try:
                    with self.lock():
                        if self.recover():
                            (self.requests / "request.json").unlink(missing_ok=True)
                        # Remove interrupted staging builds; never touch active runtime.
                        for p in self.work.glob("candidate-*"):
                            remove_dir(p)
                    break
                except UpdateError:
                    if self.transaction.exists():
                        raise
                    time.sleep(3)
            while True:
                try:
                    # Failed rollback blocks subsequent jobs.
                    if self.transaction.exists():
                        with self.lock():
                            self.recover()
                    self.process()
                except Exception as exc:
                    print("Native Agent:", repr(exc), file=sys.stderr, flush=True)
                    self.publish(state="error", message="Host-Auftrag blockiert; Journal pruefen.")
                self.done.wait(2)
        finally:
            self.done.set()
            thread.join(timeout=5)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True, type=Path)
    args = parser.parse_args()
    if os.geteuid() == 0:
        parser.error("Native Agent darf nicht als root laufen")
    NativeUpdater(args.project).serve()


if __name__ == "__main__":
    main()
