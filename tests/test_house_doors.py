"""Original house doors share a stable, moving collider with every client."""
import tempfile
import unittest

from free_world import FreeWorld, CaptureError
from village_maintenance import open_navigation_doors


class RoomDoorTests(unittest.TestCase):
    def test_room_interaction_and_navigation(self):
        with tempfile.TemporaryDirectory() as tmp:
            fit = dict(size=[8., 7., 6.], nativeOnly=True, nativeAccess=True,
                       entrance=dict(usable=True, enabled=True, width=.9, height=2.1, floor=.12),
                       nativeObstacles=[
                           dict(node='P1_W0_D0_Leaf', bounds=[[-.4, .13, -.075], [.8, 1.98, .15]],
                                hinge=[-.4035, .018]),
                           dict(node='P1_W0_D0_Lever', bounds=[[.2, .95, -.075], [.2, .1, .15]])])
            # The previous generation of profiles described the lever but
            # didn't store the pivot. Both kits should behave identically.
            legacy = {**fit, 'nativeObstacles': [{k: v for k, v in p.items() if k != 'hinge'}
                                                 for p in fit['nativeObstacles']]}
            world = FreeWorld(tmp, lambda: 100., wall=lambda: 0.,
                              native_buildings={'village': {'house-a': fit, 'house-b': legacy}})
            world._simulation_active = True
            village = world.village
            village.npcs.clear()
            player = world.players['visitor'] = {'position': [0., 0., 0.], 'edit_at': 0.}
            observer = world._transport_snapshots
            for side, sign in enumerate((1, -1)):
                row = village.structure.rows[f'building-{side}-0']
                key, = row['roomDoors']
                b, s = row['bounds']
                center = [b[0]+s[0]/2, .12, b[2]+s[2]/2]
                outside = [center[0]-sign*.6, .12, center[2]]
                self.assertTrue(world.blocked(center))
                packet = observer.capture_scene(world.scene_packet())
                original = observer.capture_rows('scenery', [row])[0]
                index = world._scene_slots[key]
                self.assertFalse(any(p.get('node', '').endswith('_Lever') for p in packet['buildings']))
                with self.assertRaisesRegex(CaptureError, 'Reichweite'):
                    world.toggle_village_door(player, {'id': key}, 100.)
                player['position'] = [center[0], 2.85, center[2]]
                with self.assertRaisesRegex(CaptureError, 'Etage'):
                    world.toggle_village_door(player, {'id': key}, 100.)
                player['position'] = outside
                world.toggle_village_door(player, {'id': key}, 100.)
                moved = observer.capture_scene(world.scene_packet())
                updated = observer.capture_rows('scenery', [row])[0]
                self.assertEqual(moved['epoch'], packet['epoch']+1)
                self.assertEqual(moved['buildings'][index], updated['roomDoors'][key])
                self.assertEqual(packet['buildings'][index], original['roomDoors'][key])
                self.assertFalse(original['roomDoors'][key]['open'])
                self.assertTrue(updated['roomDoors'][key]['open'])
                self.assertFalse(world.blocked(center))
                self.assertTrue(world.blocked([center[0]+sign*.45, .12, center[2]+sign*.4]))
                self.assertNotIn(key, village.door_hold)
                player['position'] = center
                with self.assertRaisesRegex(CaptureError, 'blockiert'):
                    world.toggle_village_door(player, {'id': key}, 101.)
                player['position'] = outside
                world.toggle_village_door(player, {'id': key}, 102.)
                self.assertTrue(world.blocked(center))
                self.assertEqual(observer.capture_scene(world.scene_packet())['buildings'][index],
                                 packet['buildings'][index])

                # The NPC route opens the door, waits for a player in the
                # aperture, and closes it only after the doorway is clear.
                open_navigation_doors(world, outside, center, 103.)
                self.assertFalse(world.blocked(center))
                player['position'] = center
                village.close_doors(111., world.players, world.solid_rows, world.body_box)
                self.assertFalse(world.blocked(center))
                player.update(position=[0., 0., 0.], edit_at=0.)
                village.close_doors(113., world.players, world.solid_rows, world.body_box)
                world.revision += 1
                self.assertTrue(world.blocked(center))
                self.assertNotIn(key, village.door_hold)
