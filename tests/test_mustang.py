"""Regression for the additional licensed vehicle and isolated asset staging."""
import hashlib
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest

from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR
from vehicle_dynamics import enabled, handling
from vehicle_service import driver_index

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT/'scripts'))
from bundle_premium_vehicles import local_mustang, MUSTANG_PINS


class MustangTests(unittest.TestCase):
    def test_pinned_local_assets(self):
        source=ROOT/'optional-vehicles'/'mustang'
        with tempfile.TemporaryDirectory() as target:
            records=local_mustang(Path(target),source)
            self.assertEqual(len(records),2)
            for record in records:
                raw=(Path(target)/record['file']).read_bytes()
                self.assertEqual(hashlib.sha256(raw).hexdigest(),MUSTANG_PINS[record['lod']][2])
                self.assertEqual(record['license'],'CC-BY-NC-SA-4.0')
            self.assertLess(records[1]['triangles'],records[0]['triangles'])

    @unittest.skipUnless(os.environ.get('MUSTANG_SHAPE'), 'Run actual GLB smoke first')
    def test_separate_car_with_measured_physics(self):
        shape=json.loads(Path(os.environ['MUSTANG_SHAPE']).read_text())
        with tempfile.TemporaryDirectory() as directory:
            world=FreeWorld(directory,lambda:100.,native_buildings={'vehicles':{'mustang-fastback':shape}},wall=lambda:0.)
            try:
                cars=world.traffic.cars
                self.assertTrue(all('car-'+str(i) in cars for i in range(1,12)))
                c=cars['car-13']
                self.assertEqual(c['assetModel'],'mustang-fastback')
                self.assertTrue(c['npc'] and enabled(c))
                self.assertIsNone(c['owner'])
                self.assertEqual(c['collisionShape'],shape)
                self.assertEqual(handling(c)['drive'],'rear')
                slots={200+driver_index(c)+gen*11 for gen in range(3)}
                for other in cars.values():
                    if other is c or not other.get('npc') or not other['id'].rsplit('-',1)[-1].isdigit():continue
                    self.assertTrue(slots.isdisjoint(200+driver_index(other)+gen*11 for gen in range(3)))
                world.enter('driver',dict(slot=1,nickname='driver',avatar=DEFAULT_AVATAR))
                p=world.players['driver']
                pos=world.traffic.safe_exit(world,c,'driver')
                self.assertIsNotNone(pos)
                p['position']=pos
                result=world.request('driver',dict(lease=p['lease'],life=p['life'],revision=world.revision,
                                                    action='vehicle_enter',id=c['id']))
                self.assertEqual(result['vehicle'],c['id'])
                self.assertEqual(result['vehicleRole'],'driver')
            finally:
                world.stop_simulation()


if __name__=='__main__':
    unittest.main()
