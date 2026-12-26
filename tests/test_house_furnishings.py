"""Furniture follows the original house transform and the current storey."""
import json
import tempfile
import unittest
from pathlib import Path

from free_world import FreeWorld, chair_pose
from village_structure import VillageStructure, furniture_parts, prism_overlap


def houses():
    assets = Path(__file__).resolve().parents[1]/'web/assets/polyhaven/native-buildings.json'
    if assets.is_file():
        return {k: v for k, v in json.loads(assets.read_text())['village'].items() if k.startswith('house-')}
    # Keep both orientations and the upper-floor support check in source-only CI.
    result = {}
    for key, width, depth, upper, first_up in (('house-a', 7.2, 8.4, 2.87, 6), ('house-b', 6., 8., 2.865, 5)):
        x, z = width/2, depth/2
        walk = dict(base=.12, upper=upper, bottom=upper-.15, axis=2,
                    steps=[[0., 0., .1, .1, .22]],
                    triangles=[[[-x, -z], [x, -z], [x, z]], [[-x, -z], [x, z], [-x, z]]])
        rooms = [dict(index=i, storey=1+int(i >= first_up), floor=upper if i >= first_up else .12,
                      lamp=[0, 2, 0], switch=[0, 1, 0], radius=3, normal=[1, 0, 0], zones=[])
                 for i in range(10)]
        result[key] = dict(size=[depth, 6.2, width], nativeOnly=True, nativeAccess=True,
                           entrance=dict(usable=True, enabled=True, width=.9, height=2.1, floor=.12),
                           nativeWalk=walk, rooms=rooms)
    return result


class HouseFurnishingTests(unittest.TestCase):
    def test_room_bounds_clearance_and_upstairs_seating(self):
        with tempfile.TemporaryDirectory() as tmp:
            world = FreeWorld(tmp, lambda: 100., wall=lambda: 0., native_buildings={'village': houses()})
            village = world.village
            village.npcs.clear()
            player = world.players['visitor'] = {'yaw': 0.}
            for side in (0, 1):
                row = village.structure.rows[f'building-{side}-0']
                props = list(furniture_parts(row))
                self.assertTrue({'kitchen', 'bed', 'desk', 'sofa', 'chair'} <= {p['type'] for p in props})
                self.assertEqual(len({p['id'] for p in props}), len(props))
                obstacles = village.structure.colliders[row['id']] + [
                    poses[1] for key, poses in village.structure.room_doors.items() if key in row['roomDoors']]
                for p in props:
                    b, s = p['bounds']
                    room = row['rooms'][p['houseRoom']]
                    self.assertAlmostEqual(b[1], room['floor'])
                    if room['zones']:
                        x, z = b[0]+s[0]/2, b[2]+s[2]/2
                        self.assertTrue(any(l <= x <= r and t <= z <= u for l, t, r, u in room['zones']), p)
                    for other in obstacles:
                        if other['id'] != p['id']:
                            self.assertFalse(prism_overlap([a+.001 for a in b], [a-.002 for a in s], other),
                                             (p['id'], other['id']))
                chair = next(p for p in props if p['type'] == 'chair' and p['bounds'][0][1] > 2)
                x, y, z = chair_pose(chair)['position']
                start = [x, y, z+.6*row['door']['side']]
                player['position'] = start[:]
                world.sit(player, {'id': chair['id']}, 101.)
                world.release_invalid_seats(102.)
                self.assertEqual(player['seat']['id'], chair['id'])
                world.stand(player, 103.)
                self.assertEqual(player['position'], start)
                # Previously built blocks win over new default furniture.
                loaded = VillageStructure(Path(tmp)/'migration.db', [row], [chair['bounds']])
                self.assertEqual(loaded.parts[chair['id']]['hp'], 0)
                self.assertNotIn(chair['id'], {p['id'] for p in loaded.solids()})
