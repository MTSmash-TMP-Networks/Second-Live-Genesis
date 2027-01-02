"""Later neighbourhoods use the same physical workers, doors and roads."""
import tempfile
import unittest

from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR
from residential_parking import growth_bay
from town_growth import LOTS, dry_plot, footprints, intersects_area
from village_structure import face_pattern, faces_for


class TownExpansionTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = tmp.name
        self.now = 100.
        self.load()

    def load(self):
        self.w = w = FreeWorld(self.path, lambda: self.now, wall=lambda: 0.)
        self.addCleanup(w.stop_simulation)
        w._simulation_active = True
        w.enter('visitor', dict(slot=1, nickname='Visitor', avatar=DEFAULT_AVATAR))
        self.g = w.growth
        w.households.demand = 1

    def until(self, condition, seconds):
        for _ in range(20*seconds):
            if condition():
                return
            self.now += .05
            self.w.players['visitor']['seen'] = self.now
            self.g.tick(self.now, .05)
            for worker in self.g.workers.values():
                self.g.step(worker, self.now, .05)
        self.fail((self.g.active, len(self.g.projects)))

    def test_build_beyond_old_limit_resume_and_share_access(self):
        self.until(lambda: self.g.active and 'plot' in self.g.active and
                   self.g.active['phase']=='foundation' and self.g.active['work']>3., 1450)
        before = self.g.active
        self.w.stop_simulation()
        self.load()
        self.assertEqual(self.g.active, before)
        self.until(lambda: len(self.g.projects)>=8 and not self.g.active, 2400)
        public = self.g.public
        self.assertTrue(any('joinZ' in r for p in public for r in p['roads']))
        self.assertTrue(any(p.get('driveway') and not p['roads'] for p in public))
        self.w.stop_simulation()
        self.load()
        self.assertEqual(self.g.public, public)
        occupied = []
        for p in public:
            areas = list(footprints(p))
            if p.get('plot'):
                self.assertTrue(dry_plot(self.w.terrain, areas))
                self.assertFalse(any(intersects_area(a,b,-.00001) for a in areas for b in occupied))
            occupied.extend(areas)
            self.assertFalse(self.g.standing(p))
            self.assertEqual(p['phase'], 'done')
            self.assertEqual(p['roadCount'], len(p['roads']))
            row = self.w.village.structure.rows[p['id']]
            self.assertIs(self.w.fire_sites[p['id']], row)
            self.assertTrue(row['interior'])
            self.assertEqual(row['door']['side'], p['side'])
            bay = growth_bay(p['id'], p.get('plot'))
            self.assertIn(bay, self.w.residential_parking)
            x, _, z = bay['position']
            self.assertEqual(self.w.traffic.tire_surfaces.at(x,z), 'parking')
        # Empty homes slow subsequent surveying. A waiting family wakes it.
        self.g.idle_tick = self.g.idle_step = None
        self.w.households.demand = 0
        self.g.tick(self.now, 16.)
        self.assertIsNone(self.g.survey)
        self.assertIsNone(self.g.active)
        self.w.households.demand = 1
        self.until(lambda: self.g.active, 60)

    def test_player_build_and_reserved_extension_redirect_survey(self):
        for key in LOTS:
            p = self.g.plan(key)
            p.update(phase='done', roadCount=len(p['roads']))
            self.g.projects[key] = p
        self.g.refresh()
        first = next(p for p in self.g.survey_sites() if p)
        x,z,*_ = first['plot']
        self.w.blocks['shed'] = dict(id='shed', cell=[round(2*x),0,round(2*z)], dims=[2,2,2], hp=100)
        second = next(p for p in self.g.survey_sites() if p)
        self.assertNotEqual(first['id'], second['id'])
        self.w.renovations.reserved.append(second['bounds'])
        self.g.choose()
        while self.g.survey is not None:
            self.g.continue_survey()
        self.assertIsNotNone(self.g.active)
        self.assertNotIn(self.g.active['id'], (first['id'], second['id']))
        self.assertIn('shed', self.w.blocks)

    def test_cached_wall_patterns_keep_separate_damage_cells(self):
        for floor in (None, .12):
            size = (8.4,7.2,7.2)
            a = faces_for((2.,0.,6.), size, floor)
            misses = face_pattern.cache_info().misses
            b = faces_for((32.,0.,6.), size, floor)
            self.assertEqual(face_pattern.cache_info().misses, misses)
            for (_,left), (_,right) in zip(a,b):
                for pa,pb in zip(left,right):
                    self.assertIsNot(pa['poly'], pb['poly'])
                    self.assertEqual(pa['index'], pb['index'])
                    self.assertAlmostEqual(pb['bounds'][0][0]-pa['bounds'][0][0], 30.)
