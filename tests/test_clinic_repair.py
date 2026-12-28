"""Clinic repairs use accessible work positions without changing the damaged geometry."""
import math
import tempfile
import unittest

from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR
from hospital_damage import measured_repair_route, repair_metadata
from test_house_routes import route_houses


class ClinicRepairTests(unittest.TestCase):
    def test_upper_ward_repair_and_patient_discharge(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        now = 100.
        w = FreeWorld(tmp.name, lambda: now, wall=lambda: 0.,
                      native_buildings={'village': route_houses()})
        self.addCleanup(w.stop_simulation)
        w._simulation_active = True
        w.enter('w', dict(slot=0, nickname='Witness', avatar=DEFAULT_AVATAR))
        w.players['w']['position'] = [90., 0., 90.]
        w.village.event.next_at = math.inf
        medic = w.medical
        layout = w._hospital_layout = w.hospital_collision_index()
        part = next(p for p in medic.station['parts'] if p['id'] == 'hospital:upper-ward')
        self.assertTrue(w.service_damage.hit_part(medic, part, 100, now))
        self.assertNotIn(part, w.hospital_collision_index())
        patient = w.village.npcs[0]
        patient['position'] = [25., 0., 43.]
        w.village.damage_npc(patient, None, 100, now)
        worked = treated = False
        for _ in range(120*20):
            now += .05
            w.players['w']['seen'] = now
            w._tick_count += 1
            w.tick_village(now)
            job = w.maintenance.job
            if job and job['part'] == part['id'] and job['work'] > 0:
                worked = True
            treated |= patient.get('medicalState') == 'treating'
            if part['hp'] == 100 and patient['hp'] == 100:
                break
        self.assertTrue(worked)
        self.assertTrue(treated)
        self.assertEqual((part['hp'], patient['hp'], medic.phase), (100, 100, 'idle'))
        self.assertIs(w.hospital_collision_index(), layout)

    def test_only_projecting_native_entrance_canopy_uses_forecourt(self):
        station = {'origin': [27., 0., 15.]}
        levels = [.12, 3.72, 7.32]
        profile = {'layout': {
            'bounds': [[-17.7, .02, -21.9], [44.25, 21.7, 22.12]],
            'levels': levels,
            'routes': {str(i): [[0., .12, 2.], [1., y, -2.]] for i, y in enumerate(levels)},
        }}
        for native, floor, z, expected in ((True, 1, 23.12, 0), (True, 1, 15.72, 1),
                                           (True, 2, 23.12, 2), (False, 1, 23.12, 1)):
            part = {'nativeShell': native, 'repairStorey': floor,
                    'bounds': [[40.13, levels[floor], z], [1., .88, .2]]}
            repair_metadata(part, station, profile)
            self.assertEqual(part['repairStorey'], floor)
            self.assertEqual(part['repairFloor'], expected)
            self.assertEqual(part['floorHeight'], levels[expected])
            self.assertEqual(bool(measured_repair_route(part, station, profile)), expected != 0)
