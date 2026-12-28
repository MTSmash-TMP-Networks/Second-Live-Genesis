"""Make image code readable but not writable by the unprivileged runtime user."""
import os
import sys
import tempfile
from pathlib import Path

MODULES = ('server.py', 'updater_api.py', 'wall_damage.py', 'world_capture.py', 'hotel_lobby.py', 'game_accounts.py',
           'room_models.py', 'free_world.py', 'world_damage.py', 'round_hit.py', 'harbor_fracture.py', 'world_rubble.py', 'police_duty.py', 'police_reserve.py', 'police_transport.py', 'construction_work.py', 'town_growth.py', 'residential_parking.py', 'public_parking.py', 'flight.py', 'frontier.py', 'police_station.py', 'fire_station.py', 'fire_service.py', 'house_fire.py', 'fire_sites.py', 'service_fire.py', 'world_weather.py', 'world_impact_store.py', 'free_terrain.py', 'free_traffic.py', 'world_socket.py', 'world_sync.py', 'drive_input.py', 'free_combat.py', 'vehicle_prediction.py',
           'traffic_flow.py', 'vehicle_handling.py', 'vehicle_dynamics.py', 'vehicle-handling.json', 'vehicle_service.py', 'medical_service.py',
           'hospital_damage.py', 'service_damage.py', 'village_maintenance.py', 'village.py', 'village_event.py', 'village_structure.py', 'house_furnishings.py', 'house_routes.py', 'house_routines.py',
           'gunfire_evasion.py', 'city_life.py', 'park_life.py', 'public_life.py', 'beach_bar.py', 'beach_volley.py', 'beach_match.py', 'public_transit.py',
           'village_assets.py', 'runtime_permissions.py')
REQUIRED_WEB = ('index.html', 'game.js', 'audio.js', 'updater.js', 'free-world-transport.js', 'free-world-worker.js',
                'world-sync.js', 'world-socket.js', 'asset-cache.js', 'asset-cache-worker.js',
                'engine/vehicle-physics-worker.bundle.js', 'engine/npc-gait-worker.bundle.js', 'engine/basis/basis_transcoder.js', 'engine/basis/basis_transcoder.wasm',
                'engine/renderer.bundle.js', 'engine/wall_layout.json', 'engine/hotel_layout.json', 'engine/lobby_layout.json', 'engine/character_options.json', 'engine/free_world_layout.json', 'engine/weather_cycle.json', 'engine/free_terrain_layout.json', 'engine/frontier_layout.json', 'engine/harbor_layout.json', 'engine/frontier_sites.json', 'engine/round_objects.json', 'engine/building_layout.json',
                'assets/polyhaven/manifest.json')


def app_paths(root):
    yield root
    for name in MODULES:
        p = root / name
        if p.is_symlink() or not p.is_file():
            raise RuntimeError(f'Missing or invalid module: {p}')
        yield p
    # Cover newly copied top-level Python modules and build-time smoke tests.
    # Keep the explicit required modules above, but never silently skip a new
    # module whose checkout mode is 0600. Never recurse into the data volume.
    for p in sorted(root.glob('*.py')):
        if p.name in MODULES:
            continue
        if p.is_symlink() or not p.is_file():
            raise RuntimeError(f'Missing or invalid module: {p}')
        yield p
    web = root / 'web'
    if web.is_symlink() or not web.is_dir():
        raise RuntimeError(f'Missing or invalid web directory: {web}')
    yield web
    # Explicit directory traversal: permission errors must never be hidden.
    pending = [web]
    while pending:
        for p in pending.pop().iterdir():
            if p.is_symlink() or not (p.is_file() or p.is_dir()):
                raise RuntimeError(f'Unexpected runtime asset: {p}')
            yield p
            if p.is_dir():
                pending.append(p)


def normalize(root):
    for p in app_paths(root):
        p.chmod(0o755 if p.is_dir() else 0o644)


def check(root):
    if os.geteuid() == 0:
        raise RuntimeError('Runtime check must run as non-root')
    for p in app_paths(root):
        if os.access(p, os.W_OK):
            raise PermissionError(f'Runtime code must not be writable: {p}')
        if p.is_dir():
            if not os.access(p, os.R_OK | os.X_OK):
                raise PermissionError(f'Runtime directory inaccessible: {p}')
        else:
            with p.open('rb') as f:
                f.read(1)
    for name in REQUIRED_WEB:
        if not (root / 'web' / name).is_file():
            raise RuntimeError(f'Missing runtime asset: {name}')
    with tempfile.TemporaryFile(dir=root / 'data') as f:
        f.write(b'permissions-ok')
    print('Runtime permissions OK (non-root; code read-only; data writable)', flush=True)


if __name__ == '__main__':
    if len(sys.argv) != 3 or sys.argv[1] not in ('--normalize', '--check'):
        raise SystemExit('Usage: runtime_permissions.py --normalize|--check APP_ROOT')
    (normalize if sys.argv[1] == '--normalize' else check)(Path(sys.argv[2]))
