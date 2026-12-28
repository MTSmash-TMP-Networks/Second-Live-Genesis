"""Use the player action path from the door, including mid-dispatch handover."""
import math
import tempfile
import unittest

from free_traffic import local_point
from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR
from world_capture import CaptureError


class AmbulanceAccessTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now = 100.
        self.w = w = FreeWorld(tmp.name, lambda: self.now, wall=lambda: 1800.)
        self.addCleanup(w.stop_simulation)
        w._simulation_active = True
        for i, key in enumerate(('driver', 'other')):
            w.enter(key, dict(slot=i, nickname=key, avatar=DEFAULT_AVATAR))
            w.players[key]['position'] = [85.+i*2, 0., 80.]
        w.village.event.next_at = math.inf
        self.med = w.medical
        self.patient = w.village.npcs[0]

    def request(self, action, who='driver', **kw):
        row = self.w.players[who]
        return self.w.request(who, dict(lease=row['lease'], life=row['life'],
                                       revision=self.w.revision, action=action, **kw))

    def door(self, who='driver', side=-1):
        m = self.med
        p = local_point(m.position, m.yaw, side*(m.collision_shape['width']/2+.72), -.85)
        p[1] = self.w.village.walk_height(p[0], p[2])
        self.assertFalse(self.w.blocked(p) or self.w.traffic.walk_blocked(p))
        self.w.players[who]['position'] = p

    def tick(self):
        self.now += .05
        self.w._tick_count += 1
        for row in self.w.players.values():
            row['seen'] = self.now
        self.w.tick_village(self.now)

    def until(self, phase, limit=70):
        for _ in range(20*limit):
            self.tick()
            if self.med.phase == phase:
                return
        self.fail((phase, self.med.phase, self.med.reason))

    def call(self):
        self.patient['position'] = [25., 0., 43.]
        self.w.village.damage_npc(self.patient, None, 100, self.now)
        self.until('pickup')

    def test_driver_can_take_stopped_pickup_then_crew_resumes(self):
        self.call()
        m = self.med
        search = m.search
        self.assertIsNotNone(search)
        self.assertTrue(m.snapshot()['canEnter'])
        with self.assertRaisesRegex(CaptureError, 'Reichweite'):
            self.request('vehicle_enter', id='ambulance')
        self.assertIs(m.search, search)
        self.assertIs(m.patient, self.patient)
        self.door()
        self.door('other', 1)
        snap = self.request('vehicle_enter', id='ambulance')
        self.assertEqual((snap['vehicle'], snap['vehicleRole']), ('ambulance', 'driver'))
        self.assertIsNone(snap['ambulance']['target'])
        self.assertFalse(snap['ambulance']['canEnter'])
        self.assertIsNone(m.search)
        with self.assertRaisesRegex(CaptureError, 'besetzt'):
            self.request('vehicle_enter', 'other', id='ambulance')
        start = m.position[:]
        for seq in range(1, 21):
            self.request('drive_input', vehicleId='ambulance', driveSeq=seq, drive=[-1., 0.])
            self.tick()
        self.assertGreater(math.dist(start, m.position), .4)
        self.assertEqual(self.patient['medicalState'], 'waiting')
        for seq in range(21, 61):
            self.request('drive_input', vehicleId='ambulance', driveSeq=seq, drive=[0., 0.], handbrake=True)
            self.tick()
            if abs(m.speed)<.2:
                break
        self.request('vehicle_exit')
        self.until('pickup')
        self.assertIs(m.patient, self.patient)
        self.assertNotIn('ambulance', self.w.traffic.cars)
        self.assertIsNone(m.manualCar)

    def test_onboard_patient_survives_driver_disconnect(self):
        self.call()
        self.until('loading')
        self.assertFalse(self.med.snapshot()['canEnter'])
        with self.assertRaisesRegex(CaptureError, 'eingeladen'):
            self.request('vehicle_enter', id='ambulance')
        self.until('transport')
        self.door()
        result = self.request('vehicle_enter', id='ambulance')
        self.assertEqual(result['ambulance']['target'], self.patient['slot'])
        self.assertEqual(result['ambulance']['phase'], 'manual')
        self.assertIsNone(self.med.search)
        self.assertFalse(self.med.path)
        self.w.disconnect('driver')
        self.tick()
        self.assertEqual(self.med.phase, 'transport')
        self.assertIs(self.med.patient, self.patient)
        self.assertIsNone(self.med.manualCar)
        self.until('treating')
        self.assertFalse(self.med.snapshot()['canEnter'])
        self.until('idle')
        self.assertEqual(self.patient['hp'], 100)
        self.assertTrue(self.med.snapshot()['canEnter'])

    def test_disconnect_over_a_bump_does_not_freeze_the_empty_cab_in_midair(self):
        self.door()
        self.request('vehicle_enter', id='ambulance')
        car = self.w.traffic.cars['ambulance']
        car['position'][1] += .55
        car.update(airborne=True, bodyPhysics=True, verticalSpeed=0.)
        self.w.disconnect('driver')
        self.tick()
        self.assertFalse(self.med.snapshot()['canEnter'])
        for _ in range(40):
            self.tick()
        self.assertTrue(self.med.snapshot()['canEnter'])
        self.assertLess(self.med.position[1], .2)
        self.door('other')
        result = self.request('vehicle_enter', 'other', id='ambulance')
        self.assertEqual(result['vehicle'], 'ambulance')

    def test_unavailable_reason_matches_server_and_repair_reopens_cab(self):
        self.door()
        for speed, hp in ((2., 100), (0., 0)):
            self.med.speed, self.med.hp = speed, hp
            snap = self.med.snapshot()
            self.assertFalse(snap['canEnter'])
            self.assertTrue(snap['entryReason'])
            with self.assertRaises(CaptureError) as err:
                self.request('vehicle_enter', id='ambulance')
            self.assertEqual(str(err.exception), snap['entryReason'])
        repaired = self.request('repair', id='ambulance')
        self.assertTrue(repaired['ambulance']['canEnter'])
        self.assertEqual(self.request('vehicle_enter', id='ambulance')['vehicle'], 'ambulance')
