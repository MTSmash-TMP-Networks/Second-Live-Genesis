"""Public and private structures go through real dispatch, building and handover."""
import math
import tempfile
import unittest

import fire_sites
import house_fire
from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR

PHASES = ['clear', 'foundation', 'frame', 'roof']


class CityRebuildTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = directory.name
        self.now = 100.

    def load(self, profiles=None):
        if hasattr(self, 'world'):
            self.world.stop_simulation()
        self.world = w = FreeWorld(self.directory, lambda: self.now, wall=lambda: 0.,
                                   native_buildings=profiles)
        self.addCleanup(w.stop_simulation)
        w._simulation_active = True
        w.enter('w', dict(slot=0, nickname='Witness', avatar=DEFAULT_AVATAR))
        self.witness = w.players['w']
        self.witness['position'] = [90., 0., 90.]
        w.maintenance.tick(self.now)
        return w

    def burn(self, keys):
        w = self.world
        for key in keys:
            b, s = w.fire_sites[key]['bounds']
            self.assertTrue(house_fire.ignite(w, key, [b[0]+s[0]/2, b[1]+1, b[2]], self.now))
        self.assertFalse(any(t['building'] in keys for t in w.maintenance.targets()))
        self.now += house_fire.COLLAPSE
        house_fire.tick(w, self.now)
        for key in list(w.house_fires):
            house_fire.extinguish(w, key, self.now)

    def simulate(self, seconds):
        w = self.world
        crew = w.maintenance
        for _ in range(20*seconds):
            self.now += .05
            self.witness['seen'] = self.now
            crew.tick(self.now)
            for n in crew.transport.members:
                if n in w.village.npcs:
                    crew.step(n, self.now, .05)
            yield crew.snapshot()

    def rebuild(self, keys, seconds):
        w = self.world
        phases = {k: [] for k in keys}
        for status in self.simulate(seconds):
            site = status.get('rebuild')
            if site:
                key, phase = site['id'], site['phase']
                row = w.fire_sites[key]
                if not phases[key] or phase != phases[key][-1]:
                    self.assertEqual(site['kind'], row['kind'])
                    self.assertEqual(site['bounds'], row['bounds'])
                    self.assertTrue(key in w.building_ruins or not row.get('hp', 100))
                    self.assertEqual(bool(w.maintenance.rebuild_solid), phase != 'clear')
                    self.assertEqual(w.window_snapshot()['maintenance']['rebuild'], site)
                    phases[key].append(phase)
            if (not w.building_ruins and all(w.fire_sites[k].get('hp', 100) for k in keys)
                    and w.maintenance.transport.phase == 'idle'):
                break
        self.assertEqual(phases, {k: PHASES for k in keys})
        self.assertFalse(w.building_ruins)
        self.assertFalse(w.maintenance.rebuild_solid)
        self.assertFalse(w.maintenance.rebuild_site)
        self.assertTrue(w.maintenance.transport.aboard())
        self.assertEqual(w.maintenance.transport.phase, 'idle')

    def test_service_buildings_and_stations_reopen_and_survive_restart(self):
        w = self.load()
        keys = ['hospital', 'police', 'firehouse', 'workshop', 'fuel']
        walls = {p['id'] for p in w.fire_parts + w.police_parts}
        self.burn(keys)
        self.assertEqual(set(w.building_ruins), set(keys))
        self.assertTrue(all(p.get('vehicleSurface') for p in w.fire_parts + w.police_parts))
        self.rebuild(keys, 600)
        for world in (w, self.load()):
            self.assertFalse(world.building_ruins)
            self.assertEqual({p['id'] for p in world.fire_parts + world.police_parts}, walls)
            self.assertFalse(world.cell_locks)
            for key in ('hospital', 'workshop', 'fuel'):
                self.assertTrue(all(p['hp'] == 100 and not world.service_damage.closed(p)
                                    for p in world.fire_sites[key]['parts']))

    def test_occupied_police_station_does_not_hold_firehouse_hostage(self):
        w = self.load()
        self.burn(['police', 'firehouse'])
        self.witness['position'] = list(w.police_station['origin'])
        for status in self.simulate(160):
            self.assertNotEqual(status['building'], 'police')
            if 'firehouse' not in w.building_ruins:
                break
        self.assertEqual(set(w.building_ruins), {'police'})
        self.witness['position'] = [90., 0., 90.]
        self.rebuild(['police'], 200)

    def test_lift_exemption_does_not_allow_building_over_people_or_other_cars(self):
        w = self.load()
        self.burn(['workshop'])
        bay = w.traffic.service.station['bay']
        car = w.traffic.cars['car-1']
        car.update(position=bay[:], yaw=math.pi/2, serviceState='repairing')
        self.assertTrue(w.maintenance.site_clear('workshop'))
        self.witness['position'] = [bay[0], bay[1], bay[2]+2]
        self.assertFalse(w.maintenance.site_clear('workshop'))
        self.witness['position'] = [90., 0., 90.]
        w.traffic.cars['car-2'].update(position=[bay[0], bay[1], bay[2]+2.5], yaw=math.pi/2)
        self.assertFalse(w.maintenance.site_clear('workshop'))

    def test_both_shops_recover_after_staff_evacuate(self):
        w = self.load()
        keys = [k for k, r in w.village.structure.rows.items() if r['kind'] == 'shop']
        self.assertEqual(len(keys), 2)
        staff = [n for n in w.village.npcs if n.get('staffRole') and n['visit_building'] in keys]
        self.assertEqual(len(staff), 2)
        for n in staff:
            n['shopExit'] = n['visit_building']
        self.burn(keys)
        for _ in range(240):
            self.now += .05
            for n in staff:
                w.village.leave_shop(w, n, self.now, .05)
        self.rebuild(keys, 470)
        for n in staff:
            self.assertTrue(w.village.staff_station_open(n))
            self.assertFalse(w.village.leave_shop(w, n, self.now, .05))

    def test_original_player_group_only_and_no_transfer_of_ownership(self):
        w = self.load()
        self.witness['position'] = [0., 0., 0.]
        for i, cell in enumerate(([6,0,-2], [6,0,2], [6,0,6], [-5,0,0])):
            w.build('w', self.witness, dict(cell=cell, dims=[4,4,4] if i<3 else [1,1,1]), self.now+i)
        self.now += 4.
        self.witness['position'] = [90., 0., 90.]
        fire_sites.refresh_blocks(w)
        unrelated = dict(w.blocks[4])
        self.burn(['block-1'])
        self.assertFalse(fire_sites.rebuild(w, 'block-1', self.now, player='other'))
        self.rebuild(['block-1'], 200)
        for world in (w, self.load()):
            self.assertEqual([(world.blocks[k]['owner'], world.blocks[k]['hp']) for k in (1,2,3)],
                             [('w', 100)]*3)
            self.assertEqual(world.blocks[4], unrelated)

    def test_frame_and_cabin_use_separate_gates(self):
        # Exercise the optional measured parcel without loading GLBs in CI.
        sizes = {'construction-frame': [29.,21.,20.], 'construction-cabin': [10.,5.,4.],
                 'construction-fence': [3.45,2.,.15], 'construction-excavator': [3.,3.,5.]}
        models = {k: dict(size=v, scale=1., nativeHash=k) for k,v in sizes.items()}
        models['construction-excavator']['operatorEye'] = [0.,2.,0.]
        slab = [[-14.5,0.,-10.], [29.,.015,20.]]
        models['construction-frame']['collisionGroups'] = [dict(bounds=slab, pieces=[dict(bounds=slab)])]
        profiles = {'construction': models}
        w = self.load(profiles)
        keys = ['construction', 'cabin']
        self.burn(keys)
        self.rebuild(keys, 520)
        for world in (w, self.load(profiles)):
            self.assertTrue(world.site_work.safe())
            self.assertTrue(all(p['hp'] == 100 for p in world.village.construction['colliders']))
