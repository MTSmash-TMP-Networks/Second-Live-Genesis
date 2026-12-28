"""Deterministic outdoor fronts shared with the renderer, independent of sleep."""
import json
import math
from functools import lru_cache
from pathlib import Path

_ENGINE = Path(__file__).resolve().parent / 'web/engine'
_CYCLE = json.loads((_ENGINE / 'weather_cycle.json').read_text('utf8'))
_CLIMATE = _CYCLE['climate']
_DAY_SECONDS = json.loads((_ENGINE / 'free_world_layout.json').read_text('utf8'))['daySeconds']
SEASON_SECONDS = _CLIMATE['daysPerSeason'] * _DAY_SECONDS
YEAR_SECONDS = SEASON_SECONDS * len(_CLIMATE['seasons'])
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


def season_info(seconds):
    """Continuous climate on the same UTC clock as weather, independent of sleep."""
    time = seconds if math.isfinite(seconds) else 0.
    year_phase = ((time-_CLIMATE['epochSeconds']) % YEAR_SECONDS) / YEAR_SECONDS
    position = year_phase*len(_CLIMATE['seasons'])
    index = min(int(position), len(_CLIMATE['seasons'])-1)
    season = _CLIMATE['seasons'][index]
    return {
        'id': season['id'], 'label': season['label'], 'progress': position-index,
        'offset': -_CLIMATE['temperatureAmplitude']*math.cos(2*math.pi*(year_phase-.125)),
    }


def _front_types(block):
    # The same rare winter candidate is allowed only in winter, or sometimes
    # at the cold end of autumn and the beginning of spring.
    season = season_info((block+.5)*WEATHER_SECONDS)
    name, progress = season['id'], season['progress']
    count = _CYCLE['snowEveryBlocks']
    group, offset = divmod(block, count)
    if offset == 1 + int(_random(group, 1) * (count-2)):
        shoulder = _CLIMATE['shoulderSnowFraction']
        cold_shoulder = ((name=='spring' and progress<shoulder) or
                         (name=='autumn' and progress>1-shoulder))
        if name=='winter' or (cold_shoulder and _random(block, 4)<_CLIMATE['shoulderSnowChance']):
            return ['snow']
    weights = next(s['weights'] for s in _CLIMATE['seasons'] if s['id']==name)
    roll = _random(block, 2) * sum(weights)
    for types, weight in zip(_CYCLE['patterns'], weights):
        roll -= weight
        if roll < 0:
            types = types[:]
            if _random(block, 3) < .5:
                types.reverse()
            return types
    raise AssertionError('Invalid seasonal weather pattern weights')


@lru_cache(maxsize=32)
def weather_schedule(block):
    """Generate bounded real-time fronts only on a block change, not per tick."""
    types = _front_types(block)
    absolute = block*WEATHER_SECONDS

    def climate_offset(at):
        return season_info(absolute+at)['offset']

    def anchor_at(at):
        return [at, *_ANCHOR[:-1], _ANCHOR[-1]+climate_offset(at)]

    frames = [anchor_at(0)]
    strikes = []
    events = []
    cursor = 0.

    def dry_gap(start, end, gap):
        # Background cloudiness and temperature also vary on entirely dry blocks.
        count = max(1, int((end-start)/900))
        for j in range(count):
            key = 100+gap*32+j*3
            f = _random(block, key)
            at = start+(end-start)*(j+1)/(count+1)
            frames.append([at, .08+.30*f, 0, 0, 0, 0, 0,
                           .14+.10*_random(block, key+1), 13+9*_random(block, key+2)+climate_offset(at)])
        frames.append(anchor_at(end))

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
            at = start+f*duration
            shift = climate_offset(at)
            if kind=='snow':
                # Cold fronts reach freezing temperatures even in a mild
                # shoulder season, with above-zero thaw after snowfall.
                ambient = _ANCHOR[-1]+shift
                values[-1] = (min(values[-1], ambient+1) if f<.65 else
                              max(0, min(values[-1], ambient+4)))
            else:
                values[-1] += shift
                if kind in ('rain', 'storm'):
                    values[-1] = max(1, values[-1])
            frames.append([at, *values])
        frames.append(anchor_at(end))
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
