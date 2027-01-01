#!/usr/bin/env python3
"""Build and run Second Live natively on Debian 13 without Docker.

The native build follows the pinned Dockerfile asset/renderer pipeline. Code
and prepared assets live under .sl-native/runtime; mutable player data lives
under .sl-native/data. No Docker CLI/socket is used by this module.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import os
from pathlib import Path
import pwd
import re
import secrets
import socket
import shutil
import subprocess
import sys
import sysconfig
import tempfile
import urllib.request

ROOT = Path(__file__).resolve().parent.parent
NATIVE = ROOT / ".sl-native"
BUILD = NATIVE / "build"
RUNTIME = NATIVE / "runtime"
DATA = NATIVE / "data"
SERVICE = "second-live-native.service"
PYTHON = sys.executable
ASSET_PYTHON = NATIVE / "asset-venv" / "bin" / "python"
NODE_PACKAGES = ("three@0.170.0", "esbuild@0.25.10", "@dimforge/rapier3d-compat@0.17.3")
WEB_FILES = (
    "game.js", "index.html", "updater.js", "audio.js",
    "free-world-transport.js", "free-world-worker.js", "world-preload.js",
    "world-sync.js", "world-socket.js", "asset-cache.js", "asset-cache-worker.js",
)
REMOVED_WEB = (
    "scanner.html", "panorama.html", "capture.js", "capture-flow.js",
    "capture-quality.js", "capture.css", "panorama.js", "panorama-flow.js",
    "panorama.css", "device-access.js", "app.js", "style.css",
    "engine/capture-view.js",
)


def run(*args: object, cwd: Path | None = None, extra_env: dict | None = None) -> None:
    command = [str(x) for x in args]
    print("+", " ".join(command), flush=True)
    env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1")
    if extra_env:
        env.update({str(k): str(v) for k, v in extra_env.items()})
    subprocess.run(command, cwd=cwd or ROOT, env=env, check=True)


def prerequisites() -> None:
    missing = [name for name in ("node", "npm", "ffmpeg", "python3")
               if not shutil.which(name)]
    if missing:
        raise RuntimeError("Fehlende native Build-Pakete: " + ", ".join(missing)
                           + " (./debian-start.sh --install-deps)")
    version = subprocess.check_output(["node", "--version"], text=True).strip()
    if int(version.lstrip("v").split(".", 1)[0]) < 20:
        raise RuntimeError("Node.js >= 20 erforderlich; vorhanden: " + version)


def prepare_python() -> None:
    # Docker uses precisely Pillow 12.2.0 for normalized original GLBs.
    # A private venv reproduces that image-building dependency without
    # altering Debian's externally managed system Python installation.
    if not ASSET_PYTHON.is_file():
        run(PYTHON, "-m", "venv", NATIVE / "asset-venv")
    run(ASSET_PYTHON, "-m", "pip", "install", "--no-cache-dir",
        "--only-binary=:all:", "--disable-pip-version-check", "Pillow==12.2.0")


def step(script: str, *args: object) -> None:
    run(ASSET_PYTHON if ASSET_PYTHON.is_file() else PYTHON,
        ROOT / "scripts" / script, *args)


def prepare_js() -> Path:
    BUILD.mkdir(parents=True, exist_ok=True)
    for source in (ROOT / "web" / "engine").iterdir():
        if source.is_file() and source.suffix in (".js", ".json"):
            shutil.copy2(source, BUILD / source.name)
    for source in (ROOT / "scripts").glob("*.mjs"):
        shutil.copy2(source, BUILD / source.name)
    for name in WEB_FILES:
        shutil.copy2(ROOT / "web" / name, BUILD / name)
    run("npm", "install", "--no-audit", "--no-fund", "--save-exact", *NODE_PACKAGES,
        cwd=BUILD)
    run("node", "build_browser_basis.mjs", cwd=BUILD)
    esbuild = BUILD / "node_modules" / ".bin" / "esbuild"
    alias = "--alias:@dimforge/rapier3d-compat=./node_modules/@dimforge/rapier3d-compat/rapier.es.js"
    run(esbuild, "renderer.js", "--bundle", "--platform=browser", "--format=esm",
        alias, "--target=es2020", "--minify",
        "--outfile=" + str(BUILD / "renderer.bundle.js"), cwd=BUILD)
    run(esbuild, "vehicle_physics_worker.js", "--bundle", "--platform=browser", "--format=esm",
        "--target=es2020", "--minify", "--outfile=" + str(BUILD / "vehicle-physics-worker.bundle.js"), cwd=BUILD)
    run(esbuild, "npc_gait_worker.js", "--bundle", "--platform=browser", "--format=esm",
        "--target=es2020", "--minify", "--outfile=" + str(BUILD / "npc-gait-worker.bundle.js"), cwd=BUILD)
    return esbuild


def prepare_assets() -> None:
    assets = BUILD / "polyhaven"
    step("download_rocketbox.py", "--manifest",
         ROOT / "web" / "engine" / "rocketbox_manifest.json",
         "--output", BUILD / "rocketbox")
    step("download_assets.py", "--output", assets, "--core-only")
    for name in ("download_realism.py", "download_decor.py"):
        step(name, "--output", assets)
    step("download_hotel_assets.py", assets)
    step("download_assets.py", "--output", assets, "--photos-only",
         "--local-photos", ROOT / "optional-photos")
    step("download_hands.py", "--output", assets, "--local",
         ROOT / "optional-hands")
    step("download_m16.py", "--output", assets)
    step("bundle_weapon_pack.py", ROOT / "optional-weapons", assets / "weapon-pack", ROOT / "web" / "engine" / "weapon_pack.json")
    step("download_door.py", "--output", assets)
    step("download_nature.py", assets)
    step("download_vegetation.py", assets)
    step("bundle_premium_vehicles.py", assets / "premium-vehicles", ROOT / "optional-vehicles" / "fleet")
    # Match Dockerfile's COPY optional-city-models/ into the licensed model
    # bank before any native city-building download/verification takes place.
    optional_cities = ROOT / "optional-city-models"
    if optional_cities.is_dir():
        shutil.copytree(optional_cities, BUILD / "optional-city-models",
                        dirs_exist_ok=True)
    step("download_modern_buildings.py", BUILD / "optional-city-models")
    step("download_service_assets.py", assets / "service-models",
         assets / "world-models", BUILD / "optional-city-models")
    hands = BUILD / "hands"
    if hands.exists():
        shutil.rmtree(hands)
    shutil.copytree(assets / "hands", hands)
    run("node", "convert_door.mjs", assets,
        BUILD / "node_modules" / "three" / "examples" / "jsm" / "libs" / "basis",
        cwd=BUILD)
    # Required runtime metadata. Assertions are disabled in PROFILE_ONLY mode;
    # this generates native building/hospital/vehicle profiles without a test gate.
    esbuild = BUILD / "node_modules" / ".bin" / "esbuild"
    run(esbuild, "building_model_smoke.mjs", "--bundle", "--platform=node",
        "--format=esm",
        "--alias:@dimforge/rapier3d-compat=./node_modules/@dimforge/rapier3d-compat/rapier.es.js",
        "--external:./convert_door.mjs",
        "--outfile=" + str(BUILD / "native_profiles.bundle.mjs"), cwd=BUILD)
    run("node", BUILD / "native_profiles.bundle.mjs", assets, cwd=BUILD,
        extra_env={"SECOND_LIVE_PROFILE_ONLY": "1"})
    step("download_vehicle_audio.py", BUILD / "vehicle-audio")


def stage_runtime() -> Path:
    target = NATIVE / "runtime.next"
    if target.exists():
        shutil.rmtree(target)
    target.mkdir(parents=True)
    for source in ROOT.glob("*.py"):
        shutil.copy2(source, target / source.name)
    for source in ROOT.glob("*.json"):
        shutil.copy2(source, target / source.name)
    # Existing native-updater installs may not have a compiler/headers and
    # cannot install packages as the unprivileged update user. Keep the
    # exact Python implementation in that case, never fail an update just
    # because the acceleration is unavailable.
    if shutil.which("cc") and (Path(sysconfig.get_paths()["include"]) / "Python.h").is_file():
        run(PYTHON, ROOT / "scripts" / "build_server_geometry.py", "--output", target)
        run(PYTHON, "-c", "import _server_geometry", cwd=target)
    else:
        print("Native Geometrie nicht kompiliert: gcc/python3-dev fehlen; exakte Python-Berechnung aktiv.", flush=True)
    shutil.copytree(ROOT / "web", target / "web",
                    ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
    for name in REMOVED_WEB:
        (target / "web" / name).unlink(missing_ok=True)
    engine = target / "web" / "engine"
    shutil.copy2(BUILD / "renderer.bundle.js", engine / "renderer.bundle.js")
    shutil.copy2(BUILD / "vehicle-physics-worker.bundle.js", engine / "vehicle-physics-worker.bundle.js")
    shutil.copy2(BUILD / "npc-gait-worker.bundle.js", engine / "npc-gait-worker.bundle.js")
    basis = engine / "basis"
    basis.mkdir(exist_ok=True)
    for name in ("basis_transcoder.js", "basis_transcoder.wasm"):
        shutil.copy2(BUILD / "browser-basis" / name, basis / name)
    shutil.copy2(BUILD / "node_modules" / "three" / "LICENSE",
                 engine / "THREE-LICENSE.txt")
    assets = target / "web" / "assets"
    assets.mkdir(exist_ok=True)
    for name, source in (
        ("polyhaven", BUILD / "polyhaven"),
        ("vehicle-audio", BUILD / "vehicle-audio"),
        ("avatars/data", BUILD / "rocketbox"),
    ):
        dest = assets / name
        if dest.exists():
            shutil.rmtree(dest)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(source, dest)
    # Mirror the final Docker COPY layers. Always use the current checkout,
    # even when the prepared Poly Haven directory came from an older build.
    for source, folder in (
        ("optional-vehicles/school-bus/school-bus.glb", "vehicles"),
        ("optional-beach/lounger.glb", "beach"),
        ("optional-beach/umbrella.glb", "beach"),
        ("optional-beach/tiki-bar.glb", "beach"),
        ("optional-vehicles/titan/titan-lod0.glb", "vehicles"),
        ("optional-vehicles/titan/titan-lod1.glb", "vehicles"),
        ("optional-harbor/pizzeria.glb", "harbor"),
        ("optional-harbor/tree.glb", "harbor"),
    ):
        dest = assets / "polyhaven" / folder / Path(source).name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.unlink(missing_ok=True)
        shutil.copy2(ROOT / source, dest)
    step("bundle_medical.py", ROOT / "optional-vehicles" / "medical", assets / "polyhaven" / "service-models")
    step("bundle_harbor_props.py", ROOT / "optional-harbor", assets / "polyhaven" / "harbor")
    shutil.copytree(ROOT / "optional-residential", assets / "polyhaven" / "residential", dirs_exist_ok=True)
    shutil.copy2(ROOT / "docs" / "AVATAR-LICENSE.txt",
                 assets / "avatars" / "LICENSE.txt")
    step("bundle_npc_assets.py", ROOT / "optional-npcs",
         assets / "avatars" / "data", ROOT / "bundled-npcs")
    step("bundle_player_avatars.py", ROOT / "optional-player-avatars",
         assets / "avatars" / "data", ROOT / "web" / "engine" / "player_avatar_manifest.json")
    # Reuse only content-verified sidecars from the active runtime. Hardlinks
    # are read-only here: the compressor publishes replacements atomically.
    old_wire = RUNTIME / "web" / ".asset-wire"
    new_wire = target / "web" / ".asset-wire"
    if old_wire.is_dir() and not new_wire.exists():
        def link_or_copy(src, dst):
            try:
                os.link(src, dst)
            except OSError:
                shutil.copy2(src, dst)
        shutil.copytree(old_wire, new_wire, copy_function=link_or_copy)
    step("compress_public_assets.py", target / "web")
    # The revision belongs to the prepared runtime, not a later checkout.
    if (ROOT / ".git").exists():
        revision = subprocess.check_output(
            ["git", "-C", str(ROOT), "rev-parse", "HEAD"], text=True).strip()
        if re.fullmatch(r"[0-9a-f]{40}", revision):
            (target / ".revision").write_text(revision + "\n", "utf-8")
    return target


def publish(runtime: Path) -> None:
    previous = NATIVE / "runtime.previous"
    if previous.exists():
        shutil.rmtree(previous)
    if RUNTIME.exists():
        RUNTIME.rename(previous)
    try:
        runtime.rename(RUNTIME)
    except OSError:
        if previous.exists() and not RUNTIME.exists():
            previous.rename(RUNTIME)
        raise
    print("Native Runtime bereit:", RUNTIME, flush=True)


def build() -> None:
    if os.geteuid() == 0:
        raise RuntimeError("Bitte als normaler Benutzer bauen, nicht mit sudo.")
    prerequisites()
    DATA.mkdir(parents=True, exist_ok=True)
    prepare_python()
    prepare_js()
    prepare_assets()
    runtime = stage_runtime()
    publish(runtime)


def parse_env(path: Path) -> dict[str, str]:
    if not path.exists():
        return {}
    if path.is_symlink() or not path.is_file():
        raise ValueError("Keine regulaere .env-Datei")
    result: dict[str, str] = {}
    for original in path.read_text("utf-8").splitlines():
        line = original.strip()
        if line.startswith("export "):
            line = line[7:].lstrip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if not re.fullmatch(r"[A-Z][A-Z0-9_]*", key):
            continue
        value = value.strip()
        if value[:1] in ("'", '"'):
            quote = value[0]
            end = value.find(quote, 1)
            if end < 0 or value[end + 1:].strip() and not value[end + 1:].lstrip().startswith("#"):
                raise ValueError("Ungueltige .env-Zeile: " + key)
            value = value[1:end]
        else:
            value = re.split(r"\s+#", value, 1)[0].rstrip()
        result[key] = value
    return result


def config(bind: str | None = None, port: int | None = None) -> None:
    if os.geteuid() == 0:
        raise RuntimeError("Native Laufzeit als normaler Benutzer konfigurieren.")
    NATIVE.mkdir(mode=0o700, parents=True, exist_ok=True)
    DATA.mkdir(mode=0o700, exist_ok=True)
    os.chmod(NATIVE, 0o700)
    original = ROOT / ".env"
    options = parse_env(original)
    token = options.get("SECOND_LIVE_TOKEN")
    if not token:
        token = secrets.token_hex(32)
        old = original.read_text("utf-8") if original.exists() else ""
        with original.open("a", encoding="utf-8") as file:
            if old and not old.endswith("\n"):
                file.write("\n")
            file.write("SECOND_LIVE_TOKEN=" + token + "\n")
        os.chmod(original, 0o600)
    if not re.fullmatch(r"[A-Za-z0-9._~+/@=%:-]{32,}", token):
        raise ValueError("Bestehendes SECOND_LIVE_TOKEN ungueltig oder zu kurz")
    os.chmod(original, 0o600)
    native_path = NATIVE / "runtime.env"
    previous = parse_env(native_path)
    host = bind or previous.get("SECOND_LIVE_BIND", "127.0.0.1")
    if host not in ("127.0.0.1", "0.0.0.0"):
        raise ValueError("Native Bind-Adresse muss 127.0.0.1 oder 0.0.0.0 sein")
    listening = port if port is not None else int(previous.get("SECOND_LIVE_PORT") or options.get("SECOND_LIVE_PORT", 8765))
    if not 1 <= int(listening) <= 65535:
        raise ValueError("Port ausserhalb 1..65535")
    if host == "0.0.0.0":
        print("WARNUNG: Oeffentlicher HTTP-Port ohne TLS! Reverse-Proxy bevorzugen.",
              file=sys.stderr)
    revision = "local"
    marker = RUNTIME / ".revision"
    if marker.is_file() and re.fullmatch(r"[0-9a-f]{40}", marker.read_text("utf-8").strip()):
        revision = marker.read_text("utf-8").strip()
    elif (ROOT / ".git").exists():
        try:
            revision = subprocess.check_output(
                ["git", "-C", str(ROOT), "rev-parse", "HEAD"],
                text=True, stderr=subprocess.DEVNULL).strip()
        except (OSError, subprocess.CalledProcessError):
            pass
    values = {
        "SECOND_LIVE_BIND": host, "SECOND_LIVE_PORT": str(listening),
        "SECOND_LIVE_TOKEN": token,
        "SECOND_LIVE_PERSONAL_WORLD": "1",
        "SECOND_LIVE_GUEST_GAME": "0",
        "SECOND_LIVE_NAV_WORKERS": options.get("SECOND_LIVE_NAV_WORKERS", "auto"),
        "SECOND_LIVE_REVISION": revision,
        "SECOND_LIVE_UPDATE_BRIDGE": "",
    }
    # This file is generated, never sourced as shell code.
    fd, filename = tempfile.mkstemp(prefix=".native-env-", dir=NATIVE)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as out:
            for key, value in values.items():
                if any(c in value for c in "\r\n\"\\"):
                    raise ValueError("Ungueltige Konfiguration fuer " + key)
                out.write(key + '="' + value + '"\n')
        os.chmod(filename, 0o600)
        os.replace(filename, native_path)
    finally:
        if os.path.exists(filename):
            os.unlink(filename)
    print("Native Konfiguration:", native_path)
    print("Bind:", host, "Port:", listening,
          "(Token wird nicht ausgegeben)")


def unit() -> Path:
    if not RUNTIME.is_dir() or not (NATIVE / "runtime.env").is_file():
        raise RuntimeError("Native Runtime/Konfiguration fehlt: zuerst build und config")
    if any(c.isspace() for c in str(ROOT)) or any(c in str(ROOT) for c in "%\\"):
        raise ValueError("Installationspfad darf keine Leerzeichen/Prozent/Backslashes enthalten")
    if os.geteuid() == 0:
        raise RuntimeError("Das Startskript als normaler Benutzer aufrufen")
    account = pwd.getpwuid(os.getuid())
    unit_text = (
        "[Unit]\nDescription=Second Live native Debian game server\n"
        "After=network-online.target\nWants=network-online.target\n\n"
        "[Service]\nType=simple\n"
        "User=" + account.pw_name + "\n"
        "Group=" + __import__("grp").getgrgid(os.getgid()).gr_name + "\n"
        "WorkingDirectory=" + str(RUNTIME) + "\n"
        "EnvironmentFile=" + str(NATIVE / "runtime.env") + "\n"
        "Environment=PYTHONUNBUFFERED=1\n"
        "Environment=SECOND_LIVE_DATA_DIR=" + str(DATA) + "\n"
        "ExecStart=" + str(Path(PYTHON).resolve()) + " -B -u " +
        str(RUNTIME / "server.py") + "\n"
        "Restart=on-failure\nRestartSec=3\nTimeoutStopSec=30\n"
        "UMask=0077\nLimitNOFILE=8192\nTasksMax=512\n"
        "NoNewPrivileges=true\nPrivateTmp=true\nProtectSystem=strict\n"
        "ReadWritePaths=" + str(DATA) + "\n"
        "ProtectKernelModules=true\nProtectKernelTunables=true\n"
        "ProtectControlGroups=true\nProtectKernelLogs=true\n"
        "RestrictSUIDSGID=true\nLockPersonality=true\n"
        "SystemCallArchitectures=native\n\n"
        "[Install]\nWantedBy=multi-user.target\n"
    )
    target = NATIVE / SERVICE
    target.write_text(unit_text, "utf-8")
    return target


def check() -> None:
    prerequisites()
    print("Runtime:", RUNTIME, "bereit:", (RUNTIME / "server.py").is_file())
    print("Originalmodelle:",
          (RUNTIME / "web" / "assets" / "polyhaven" / "manifest.json").is_file())
    print("Welt-Daten:", DATA)
    print("Docker wird nicht benoetigt.")


def health() -> None:
    env = parse_env(NATIVE / "runtime.env")
    host = env.get("SECOND_LIVE_BIND", "127.0.0.1")
    if host == "0.0.0.0":
        host = "127.0.0.1"
    url = "http://" + host + ":" + env.get("SECOND_LIVE_PORT", "8765") + "/api/health"
    with urllib.request.urlopen(url, timeout=5) as response:
        payload = json.load(response)
    if not payload.get("ok") or not payload.get("graphics_assets"):
        raise RuntimeError("Server antwortet, aber Grafikassets fehlen: " + repr(payload))
    print("Native Health OK:", url, "Version:", payload.get("version"))


def bind_check() -> None:
    options = parse_env(NATIVE / "runtime.env")
    host = options.get("SECOND_LIVE_BIND", "127.0.0.1")
    port = int(options.get("SECOND_LIVE_PORT", "8765"))
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        try:
            listener.bind((host, port))
        except OSError as exc:
            raise RuntimeError("Nativer Spielport " + str(port) +
                               " bereits belegt. Docker ggf. bewusst stoppen "
                               "oder --port 8766 verwenden.") from exc
    print("Port frei:", host, port)


def foreground() -> None:
    if not (RUNTIME / "server.py").is_file():
        raise RuntimeError("Runtime fehlt: ./debian-start.sh --build")
    options = parse_env(NATIVE / "runtime.env")
    env = dict(os.environ, **options, SECOND_LIVE_DATA_DIR=str(DATA),
               PYTHONUNBUFFERED="1")
    os.chdir(RUNTIME)
    os.execvpe(PYTHON, [PYTHON, "-B", "-u", str(RUNTIME / "server.py")], env)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("build", "config", "unit", "check",
                                            "health", "bind-check", "foreground"))
    parser.add_argument("--bind", choices=("127.0.0.1", "0.0.0.0"))
    parser.add_argument("--port", type=int)
    args = parser.parse_args()
    action = {
        "build": build, "config": lambda: config(args.bind, args.port),
        "unit": unit, "check": check, "health": health, "bind-check": bind_check,
        "foreground": foreground,
    }[args.command]
    action()


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, ValueError, OSError, subprocess.CalledProcessError) as exc:
        print("FEHLER (Debian native):", exc, file=sys.stderr)
        sys.exit(1)

