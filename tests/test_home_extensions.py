"""Builder work, saved annex phases and the actual player collision path."""
import tempfile
import unittest

from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR
from home_extensions import point, PHASES
from town_growth import LOTS


class HomeExtensionTests(unittest.TestCase):
    def setUp(self):
        self.data = tempfile.TemporaryDirectory()
        self.addCleanup(self.data.cleanup)
        self.now = 100.
        self.load()
        g = self.w.growth
        for key in LOTS:
            p = g.plan(key)
            p.update(phase='done', roadCount=len(p['roads']))
            g.projects[key] = p
            for tree in g.standing(p):
                self.w.village.damage_tree(tree, 100)
            g.install(key)
            g.save(p)
        g.refresh()
        self.w.revision += 1
        self.visit()

    def load(self):
        self.w = FreeWorld(self.data.name, lambda:self.now, wall=lambda:0.)
        self.addCleanup(self.w.stop_simulation)
        self.w._simulation_active = True
        self.r = self.w.renovations

    def visit(self):
        self.w.enter('visitor', dict(slot=1, nickname='Visitor', avatar=DEFAULT_AVATAR),
                     deferred_snapshot=True)

    def advance(self, phase):
        g = self.w.growth
        for _ in range(20*145):
            self.now += .05
            self.w.players['visitor']['seen'] = self.now
            g.tick(self.now,.05)
            for n in g.workers.values():
                g.step(n,self.now,.05)
            if self.r.public and self.r.public[0]['phase']==phase:
                return self.r.public[0]
        self.fail((phase,self.r.public))

    def test_build_enter_and_reload(self):
        row = self.advance('base')
        key = row['home']
        self.assertTrue(self.w.blocked(point(row,1,1)))
        self.assertEqual(self.r.extra_capacity(key),0)
        self.assertIn(row['id']+':work-base',{p['id'] for p in self.w.scene_packet()['buildings']})
        for phase in PHASES[1:]:
            row = self.advance(phase)
        self.assertEqual(self.r.extra_capacity(key),1)
        for v in range(31,0,-1):
            self.assertFalse(self.w.blocked(point(row,1,v/10)),v)
        for u,v in ((-1.24,-.58),(.84,-1.7),(-1,2),(2,1),(.55,1.6)):
            self.assertTrue(self.w.blocked(point(row,u,v)), (u,v))
        solids = {p['id'] for p in self.w.scene_packet()['buildings'] if p.get('hp')}
        self.assertIn(row['id']+':bed',solids)
        self.assertNotIn(row['id']+':work-base',solids)
        self.w.stop_simulation()
        self.load()
        self.assertEqual(self.r.public,[row])
        self.assertIsNone(self.r.active)
        self.assertEqual(self.r.extra_capacity(key),1)

    def test_occupied_site_and_unfinished_work(self):
        row = next(r for r in self.r.options() if self.r.allowed(r))
        player = self.w.players['visitor']
        old = player['position']
        player['position'] = point(row,0,0)
        self.assertFalse(self.r.allowed(row))
        player['position'] = old
        row = self.advance('walls')
        self.r.work = 3.75
        self.w.stop_simulation()
        self.load()
        self.assertEqual(self.r.active,row)
        self.r.tick(self.now+18000,18000)
        self.assertEqual(self.r.active,row)
        self.assertEqual(self.r.work,3.75)
        self.visit()
        self.assertEqual(self.advance('done')['home'],row['home'])
