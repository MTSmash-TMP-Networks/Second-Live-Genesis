"""Outdoor conditions shared with the renderer, independent of sleep votes."""
import json
import math
from pathlib import Path

_CYCLE = json.loads((Path(__file__).resolve().parent / 'web/engine/weather_cycle.json').read_text('utf8'))
_FRAMES = _CYCLE['frames']
WEATHER_SECONDS = _FRAMES[-1][0]


def weather_conditions(seconds):
    """Sample once per world tick. The surface retains water and snow between showers."""
    cycle, phase = divmod(seconds if math.isfinite(seconds) else 0., WEATHER_SECONDS)
    for i in range(1, len(_FRAMES)):
        b = _FRAMES[i]
        if phase <= b[0]:
            a = _FRAMES[i-1]
            break
    t = (phase-a[0]) / (b[0]-a[0])
    t = t*t*(3-2*t)
    weather = {field: a[k]+(b[k]-a[k])*t for k, field in enumerate(_CYCLE['fields'], 1)}
    # Snowfall varies between fronts. Both channels vanish at the seam.
    strength = .91 + .09 * math.cos(cycle*2.4)
    weather['snow'] *= strength
    weather['cover'] *= strength
    return weather
