"""Drive the installed tank through the actual base gate, then dismount."""
import math
import tempfile
import unittest

from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR

class TitanTests(unittest.TestCase):
    def test_driver_controls_gate_pivot_and_exit(self):
        with tempfile.TemporaryDirectory() as tmp:
            now = 100.
            w = FreeWorld(tmp,lambda:now,wall=lambda:0.)
            self.addCleanup(w.stop_simulation)
            w._simulation_active = True
            t = w.traffic
            car = t.cars.get('titan-1') or t.install_titan(w)
            self.assertIsNotNone(car)
            w.enter('tankdriver',dict(slot=1,nickname='Pilot',avatar=DEFAULT_AVATAR))
            row = w.players['tankdriver']
            row['position'] = t.safe_exit(w,car,'tankdriver')
            self.assertIsNotNone(row['position'])
            t.enter(w,'tankdriver',row,dict(id=car['id']),now)
            self.assertEqual(row['vehicle'],car['id'])
            def drive(count,gas,turn,stop=False):
                nonlocal now
                for _ in range(count):
                    now += .05
                    t.control('tankdriver',row,dict(drive=[gas,turn],handbrake=stop),now)
                    t.tick(w,now)
            drive(80,1.,0.)
            self.assertLess(car['position'][0],30.,car['position'])
            self.assertEqual(car['hp'],100)
            drive(40,0.,0.,True)
            start,heading = car['position'][:],car['yaw']
            drive(22,0.,1.)
            self.assertGreater(abs(car['yaw']-heading),.35)
            self.assertLess(math.dist(car['position'],start),.05)
            drive(4,0.,0.,True)
            snap = next(r for r in t.snapshot(w.players) if r['id']==car['id'])
            self.assertEqual(snap['kind'],'tank')
            self.assertEqual(snap['collisionShape']['size'],[4.,2.65,7.68])
            t.exit(w,'tankdriver',row,now)
            self.assertIsNone(row['vehicle'])
            self.assertFalse(t.walk_blocked(row['position']))

if __name__ == '__main__':
    unittest.main()
