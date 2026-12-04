"""Optional, bounded payload comparison; no browser/NIC performance claim.

Run: python scripts/world_sync_benchmark.py
Optional: --frames 40 --scoped --assets-dir web/assets/polyhaven
Uses a temporary world and controlled simulation/day clocks. The default source
world has eight NPCs and twelve vehicles; original native profiles are optional.
First synchronization is reported separately. Rate figures multiply measured
steady payload sizes by 20/10 Hz and exclude HTTP/WebSocket/TLS framing, assets,
inputs and retransmissions. They are modeled payload rates, not measured NIC IO.
"""
import argparse
import gzip
import json
from pathlib import Path
import sys
import tempfile
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from free_world import FreeWorld, L
from game_accounts import DEFAULT_AVATAR
from village_structure import load_native_buildings
from world_sync import WorldInterest, WorldSyncChannel


def sizes(value):
    raw = json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode('utf-8')
    return len(raw), len(gzip.compress(raw, compresslevel=1, mtime=0))


def run(frames=25, scoped=False, assets_dir=None):
    if not 2 <= frames <= 50:
        raise ValueError('frames must be between 2 and 50')
    profiles = load_native_buildings(assets_dir) if assets_dir else {}
    with tempfile.TemporaryDirectory(prefix='second-live-sync-') as tmp:
        now = [100.]
        world = FreeWorld(tmp, lambda: now[0], native_buildings=profiles)
        world.day.wall = lambda: L['daySeconds'] * .5 + now[0] - 100.
        world.enter('benchmark', {'slot': 0, 'nickname': 'Sync benchmark', 'avatar': DEFAULT_AVATAR})
        raw_channel, filtered_channel, interest = WorldSyncChannel(), WorldSyncChannel(), WorldInterest()
        observations = []
        for index in range(frames):
            now[0] = 100. + (index + 1) * .1
            world.tick_village(now[0])
            hints = raw_channel.hints
            snapshot = world.snapshot('benchmark', world.players['benchmark'],
                                      revision=hints['revision'], scene_epoch=hints['sceneEpoch'])
            # Timing is measured below, not encoded into the deterministic
            # byte-size fixture as machine-dependent snapshot diagnostics.
            snapshot['snapshotMs'] = 0.
            started = time.perf_counter()
            delta = raw_channel.encode(snapshot, ack=raw_channel.sequence)
            encode_ms = (time.perf_counter() - started) * 1000
            started = time.perf_counter()
            filtered = interest.filter(snapshot, now[0], scoped=scoped)
            filter_ms = (time.perf_counter() - started) * 1000
            started = time.perf_counter()
            combined = filtered_channel.encode(filtered, ack=filtered_channel.sequence)
            filtered_encode_ms = (time.perf_counter() - started) * 1000
            full_size, delta_size, combined_size = sizes(snapshot), sizes(delta), sizes(combined)
            observations.append({
                'snapshotJsonBytes': full_size[0], 'snapshotGzipBytes': full_size[1],
                'deltaJsonBytes': delta_size[0], 'deltaGzipBytes': delta_size[1],
                'interestDeltaJsonBytes': combined_size[0], 'interestDeltaGzipBytes': combined_size[1],
                'deltaEncodeMs': encode_ms, 'interestFilterMs': filter_ms,
                'interestDeltaEncodeMs': filtered_encode_ms, 'heldActors': interest.stats['held'],
            })
        steady = {key: sum(row[key] for row in observations[1:]) / (frames - 1) for key in observations[0]}
        return {
            'fixture': {'frames': frames, 'stepSeconds': .1, 'scoped': scoped,
                        'nativeAssetProfiles': bool(profiles), 'npcs': len(snapshot['npcs']),
                        'vehicles': len(snapshot['vehicles']), 'trackedActors': interest.tracked,
                        'finalInterest': interest.stats},
            'initialFull': {key: round(value, 3) for key, value in observations[0].items()},
            'steadyMean': {key: round(value, 3) for key, value in steady.items()},
            'modeledPayloadRates': {
                'note': 'Arithmetic comparison only; no measured NIC rate or framing/assets/inputs included',
                'legacy20HzKiBps': round(steady['snapshotGzipBytes'] * 20 / 1024, 3),
                'delta10HzKiBps': round(steady['deltaGzipBytes'] * 10 / 1024, 3),
                'interestDelta10HzKiBps': round(steady['interestDeltaGzipBytes'] * 10 / 1024, 3),
            },
        }


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--frames', type=int, default=25)
    parser.add_argument('--scoped', action='store_true')
    parser.add_argument('--assets-dir', type=Path)
    args = parser.parse_args()
    if not 2 <= args.frames <= 50:
        parser.error('--frames must be between 2 and 50')
    if args.assets_dir and not (args.assets_dir / 'native-buildings.json').is_file():
        parser.error('--assets-dir must contain the original native-buildings.json profile bank')
    print(json.dumps(run(args.frames, args.scoped, args.assets_dir), indent=2))
