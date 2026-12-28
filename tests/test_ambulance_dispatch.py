"""Run the actual dispatcher with the village, moving traffic and measured doors."""
import math
import tempfile
import unittest

from free_traffic import car_intersects
from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR
from test_house_routes import route_houses


class AmbulanceDispatchTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now = 100.
        self.w = w = FreeWorld(tmp.name, lambda: self.now, wall=lambda: 1800.,
                               native_buildings={'village': route_houses()})
        self.addCleanup(w.stop_simulation)
        w._simulation_active = True
        w.enter('w', dict(slot=0, nickname='Witness', avatar=DEFAULT_AVATAR))
        w.players['w']['position'] = [50., 0., 60.]
        w.village.event.next_at = math.inf

    def tick(self):
        self.now += .05
        self.w._tick_count += 1
        self.w.players['w']['seen'] = self.now
        self.w.tick_village(self.now)

    def test_occupied_bay_does_not_trap_patient_or_stop_followup_call(self):
        w = self.w
        medic = w.medical
        first, second = w.village.npcs[:2]
        first['position'] = [25., 0., 43.]
        w.village.damage_npc(first, None, 100, self.now)
        car = None
        trips = []
        for _ in range(90*20):
            self.tick()
            if car is None and medic.phase == 'loading':
                # While the van is away one car blocks all five normal nodes.
                car = w.traffic.cars['car-1']
                car.update(npc=False, parked=True, speed=0., position=medic.station['home'][:], yaw=math.pi/4)
                second['position'] = [32., 0., 46.]
                w.village.damage_npc(second, None, 100, self.now)
            if car is not None:
                self.assertFalse(car_intersects(medic.position, medic.yaw, car['position'], car['yaw'],
                                                medic.collision_shape, car))
            if medic.phase == 'treating' and medic.patient not in trips:
                trips.append(medic.patient)
                distance = math.dist(medic.position, medic.station['home'])
                self.assertGreater(distance, 3.1)
                self.assertLessEqual(distance, 8.5)
            if first['hp'] > 0 and second['hp'] > 0:
                break
        self.assertEqual([n['slot'] for n in trips], [first['slot'], second['slot']], medic.reason)
        self.assertEqual((first['hp'], second['hp'], medic.phase), (100, 100, 'idle'))

    def test_pickup_behind_shop_counter_uses_door_in_both_directions(self):
        w = self.w
        medic = w.medical
        patient = next(n for n in w.village.npcs if n.get('staffRole') == 'market')
        w.village.damage_npc(patient, None, 100, self.now)
        crossings = set()
        for _ in range(115*20):
            self.tick()
            if medic.phase == 'loading':
                rescue = medic.snapshot()['rescue']
                x, _, z = rescue['stretcher']
                door = w.village.structure.rows['building-0-1']['door']
                if abs(x - door['front']) < .08:
                    self.assertTrue(door['open'])
                    self.assertLess(abs(z - door['z']), door['width']/2)
                    crossings.add(rescue['stage'])
            if patient['hp'] > 0:
                break
        self.assertEqual(crossings, {'approach', 'carry'}, medic.reason)
        self.assertEqual(patient['hp'], 100)
