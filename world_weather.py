"""Deterministic outdoor fronts shared with the renderer, independent of sleep."""
import json
import math
from functools import lru_cache
from pathlib import Path

_CYCLE = json.loads((Path(__file__).resolve().parent / 'web/engine/weather_cycle.json').read_text('utf8'))
_FIELDS = _CYCLE['fields']
_ANCHOR = _CYCLE['anchor']
_WIND = 1 + _FIELDS.index('wind')
WEATHER_SECONDS = _CYCLE['blockSeconds']
_MASK = 0xffffffff


def _random(block, salt):
    """Portable unsigned 32-bit hash; identical to Math.imul in the renderer."""
    x = (block ^ _CYCLE['seed'] ^ (salt * 0x9e3779b9)) & _MASK
    x = ((x ^ (x >> 16)) * 0x7feb352d) & _MASK
    x = ((x ^ (x >> 15)) * 0x846ca68b) & _MASK
    return (x ^ (x >> 16)) / 4294967296


def _front_types(block):
    # Choose one winter front in each group, away from the endpoints so
    # consecutive blocks cannot both snow and no winter is skipped forever.
    count = _CYCLE['snowEveryBlocks']
    group, offset = divmod(block, count)
    if offset == 1 + int(_random(group, 1) * (count-2)):
        return ['snow']
    roll = _random(block, 2) * sum(p['weight'] for p in _CYCLE['patterns'])
    for p in _CYCLE['patterns']:
        roll -= p['weight']
        if roll < 0:
            types = p['fronts'][:]
            if _random(block, 3) < .5:
                types.reverse()
            return types
    raise AssertionError('Invalid weather pattern weights')


@lru_cache(maxsize=32)
def weather_schedule(block):
    """Generate bounded real-time fronts only on a block change, not per tick."""
    types = _front_types(block)
    frames = [[0, *_ANCHOR]]
    strikes = []
    events = []
    cursor = 0.

    def dry_gap(start, end, gap):
        # Background cloudiness and temperature also vary on entirely dry blocks.
        count = max(1, int((end-start)/900))
        for j in range(count):
            key = 100+gap*32+j*3
            f = _random(block, key)
            frames.append([start+(end-start)*(j+1)/(count+1),
                           .08+.30*f, 0, 0, 0, 0, 0,
                           .14+.10*_random(block, key+1), 13+9*_random(block, key+2)])
        frames.append([end, *_ANCHOR])

    for i, kind in enumerate(types):
        spec = _CYCLE['fronts'][kind]
        low, high = i*WEATHER_SECONDS/len(types), (i+1)*WEATHER_SECONDS/len(types)
        key = 20+i*8
        lo, hi = spec['duration']
        duration = lo+(hi-lo)*_random(block, key)
        start = low+240+(high-low-480-duration)*_random(block, key+1)
        end = start+duration
        dry_gap(cursor, start, i)
        strength = .70+.30*_random(block, key+2)
        for f, *values in spec['frames']:
            values[0] = _ANCHOR[0]+(values[0]-_ANCHOR[0])*strength
            for k in range(1, 6):
                values[k] *= strength
            frames.append([start+f*duration, *values])
        frames.append([end, *_ANCHOR])
        for f in spec.get('lightning', ()):
            strikes.append(start+f*duration)
        events.append((kind, start, duration))
        cursor = end
    dry_gap(cursor, WEATHER_SECONDS, len(types))

    # Smoothstep integrates to the trapezoid area. All blocks have exactly
    # the same wind integral and matching endpoints, so visual particle
    # positions can be reconstructed at any epoch without summing old blocks.
    area = sum((b[0]-a[0])*(a[_WIND]+b[_WIND])*.5 for a,b in zip(frames, frames[1:]))
    edge = _ANCHOR[_WIND-1]*(frames[1][0]+WEATHER_SECONDS-frames[-2][0])*.5
    scale = (_CYCLE['meanWind']*WEATHER_SECONDS-edge)/(area-edge)
    for row in frames[1:-1]:
        row[_WIND] *= scale
    return tuple(map(tuple, frames)), tuple(strikes), tuple(events)


def weather_conditions(seconds):
    """Sample smooth physical conditions from the shared wall-clock schedule."""
    block, phase = divmod(seconds if math.isfinite(seconds) else 0., WEATHER_SECONDS)
    frames, _, _ = weather_schedule(int(block))
    for i in range(1, len(frames)):
        b = frames[i]
        if phase <= b[0]:
            a = frames[i-1]
            break
    t = (phase-a[0]) / (b[0]-a[0])
    t = t*t*(3-2*t)
    return {field: a[k]+(b[k]-a[k])*t for k, field in enumerate(_FIELDS, 1)}
