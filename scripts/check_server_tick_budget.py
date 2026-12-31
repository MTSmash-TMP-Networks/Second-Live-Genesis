"""Release gate: repeated dense traffic/round damage in rain and snow.

Run with the deployed container's Python/geometry ABI and CPU resources.
Provide --assets to include real native collision profiles; the synthetic
24-point hull case always runs to stress the full geometry too.
"""
import argparse
import json
from pathlib import Path
import sys

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from scripts.world_tick_benchmark import run


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repeat',type=int,default=3)
    parser.add_argument('--assets',type=Path)
    parser.add_argument('--nearby-npcs',action='store_true',
                        help='Exercise seven real residents next to the driver in each replay')
    args=parser.parse_args()
    if args.repeat<3:parser.error('At least three repetitions are required')
    passed=True
    for trial in range(1,args.repeat+1):
        for weather in ('rain','snow'):
            for complex_hulls in ((True,False) if args.assets else (True,)):
                result=run(600,clustered=True,weather=weather,assets=args.assets,
                           damaged_round=True,late_every=20,complex_hulls=complex_hulls,runtime_gc=True,
                           nearby_npcs=args.nearby_npcs)
                result['trial']=trial
                # At least two full seconds with four or more NPCs inside 10 m.
                success=(result['tick']['maxMs']<50 and result['cpuTick']['maxMs']<50
                         and result['ticksOver50Ms']==0 and result['cpuTicksOver50Ms']==0
                         and (not args.nearby_npcs or result['fixture']['ticksWithFourNearby']>=40))
                result['budgetPassed']=success
                print(f"Trial {trial} {weather} | frames {result['fixture']['frames']} | "
                      f"p99 {result['tick']['p99Ms']} ms | max {result['tick']['maxMs']} ms | "
                      f"misses {len(result['budgetMisses'])}",file=sys.stderr,flush=True)
                print(json.dumps(result),flush=True)
                passed=passed and success
    return 0 if passed else 1


if __name__=='__main__':raise SystemExit(main())
