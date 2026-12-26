"""Simulate the public crew at the village's real 20 Hz cadence."""
import tempfile
import unittest

from free_world import FreeWorld, SPAWN, ray_box
from game_accounts import DEFAULT_AVATAR
from town_growth import LOTS, MIN_TIMBER, footprints
from village import TREE_REGROW_SECONDS
from world_capture import CaptureError

FIRST = next(iter(LOTS))


class TownGrowthTests(unittest.TestCase):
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
        self.g = w.growth
        w.enter('visitor', dict(slot=1, nickname='Visitor', avatar=DEFAULT_AVATAR))
        self.actor = w.players['visitor']

    def step(self, full=False):
        self.now += .05
        self.actor['seen'] = self.now
        w = self.w
        if full:
            w.village._step(self.now, .05, w.players, w.blocked, ray_box,
                            w.solid_rows, w.body_box, SPAWN)
        else:
            self.g.tick(self.now,.05)
            for n in self.g.workers.values():
                if n['hp']>0:
                    self.g.step(n,self.now,.05)

    def until(self, condition, seconds=200):
        for _ in range(int(seconds*20)):
            if condition():
                return
            self.step()
        self.fail((self.g.public, [w['position'] for w in self.g.workers.values()]))

    def test_complete_neighbourhood_and_restart(self):
        w = self.w
        clearance = {t['id'] for key in LOTS for t in self.g.standing(self.g.plan(key))}
        phases, actions = set(), set()
        seen, remarks = set(), set()
        epoch = w.scene_packet()['epoch']
        for _ in range(20*750):
            self.step(full=True)
            p = self.g.active
            if p is None:
                if len(self.g.projects)==3:
                    break
                continue
            phases.add(p['phase'])
            actions.update(n['activity'] for n in self.g.workers.values())
            remarks.update(n['dialogue'] for n in self.g.workers.values() if n.get('dialogue'))
            key = p['id']
            if p['phase']=='foundation' and key not in seen:
                seen.add(key)
                b,s = p['bounds']
                self.assertTrue(w.blocked([b[0]+s[0]/2,0.,b[2]+s[2]/2]))
                scene = w.scene_packet()
                self.assertGreater(scene['epoch'],epoch)
                self.assertIn('worksite:'+key,{r['id'] for r in scene['buildings']})
                epoch=scene['epoch']
        self.assertEqual(seen,set(LOTS))
        self.assertGreaterEqual(len(remarks),3)
        self.assertEqual(phases,{'clear','road','foundation','frame','roof','garden'})
        self.assertTrue({'chop','haul','pave','hammer','plant'}<=actions)
        self.assertFalse(self.g.colliders)
        self.assertTrue(all(p['phase']=='done' for p in self.g.public))
        saved = self.g.public
        snap = w.freeze_transport_snapshot(w.snapshot('visitor',self.actor))
        self.assertEqual(snap['townGrowth'], saved)
        self.assertNotIn('townGrowth', w.snapshot('visitor',self.actor,w.revision))
        self.assertEqual(w.window_snapshot()['townGrowth'], saved)
        self.assertEqual(len([n for n in snap['npcs'] if n.get('builderRole')]),2)
        # Stable scene slots are retained as disabled tombstones for delta clients.
        for c in snap['sceneCollision']['buildings']:
            if c['id'].startswith('worksite:'):
                self.assertTrue(c['collisionInactive'])
                self.assertEqual(c['hp'],0)
        self.assertGreater(len(w.village.regrow_at),5)
        self.assertEqual({t['id'] for t in snap['scenery'] if t.get('clearStump') and t['hp']==0},clearance)
        self.load()
        w=self.w
        self.assertEqual(saved, self.g.public)
        w.village.wall_clock=lambda:10**11+TREE_REGROW_SECONDS
        w.regrow_village()
        for key in clearance:
            self.assertTrue(w.village.rows[key]['clearStump'])
            self.assertEqual(w.village.rows[key]['hp'],0)
        for p in self.g.public:
            row=w.village.structure.rows[p['id']]
            self.assertTrue(row['interior'])
            self.assertTrue(w.village.set_door(row,True,self.now,w.players,w.solid_rows,w.body_box))
            self.assertTrue(row['door']['open'])
            self.assertFalse(self.g.standing(p))
            self.assertEqual(p['roadCount'],len(p['roads']))
            for r in p['roads']:
                self.assertIn(w.traffic.tire_surfaces.at(r['x'],r['z']), ('asphalt','street'))
        self.assertEqual(len(w.village.structure.rows),9)

    def test_existing_stumps_cleared_on_reservation_but_forest_regrows(self):
        on_plot = self.g.standing(self.g.plan(FIRST))[0]
        forest = self.w.village.rows['tree-008']
        for tree in (on_plot,forest):
            self.w.village.damage_tree(tree,100)
            self.assertFalse(tree.get('clearStump'))
        self.g.choose()
        self.assertTrue(on_plot['clearStump'])
        self.assertFalse(forest.get('clearStump'))
        self.load()
        self.w.village.wall_clock=lambda:10**11
        self.w.regrow_village()
        self.assertEqual(self.w.village.rows[forest['id']]['hp'],100)
        self.assertEqual(self.w.village.rows[on_plot['id']]['hp'],0)

    def test_player_foundation_hides_stump_only_while_occupied(self):
        tree=self.w.village.rows['tree-008']
        self.w.village.damage_tree(tree,100)
        self.actor['position']=[-111.5,0.,-64.3]
        self.w.build('visitor',self.actor,dict(cell=[-223,0,-133],dims=[2,1,2]),self.now)
        self.assertTrue(tree['clearStump'])
        self.load()
        self.actor['position']=[-111.5,0.,-64.3]
        tree=self.w.village.rows['tree-008']
        self.assertTrue(tree['clearStump'])
        self.w.remove('visitor',self.actor,dict(id=next(iter(self.w.blocks))),self.now+1)
        self.assertFalse(tree.get('clearStump'))

    def test_existing_build_overrides_site_or_access_and_new_build_cannot_block_it(self):
        self.w.blocks['shed']={'id':'shed','cell':[-168,0,36],'dims':[2,2,2],'hp':100}
        self.g.choose()
        self.assertNotIn(FIRST,self.g.projects)
        p=self.g.active
        self.assertEqual(p['id'],'building-1-3')
        self.assertIn('shed',self.w.blocks)
        for b,s in footprints(p):
            x,z=b[0]+s[0]/2,b[2]+s[2]/2
            self.actor['position']=[x,0.,z+2]
            # Trees have their own placement rule. Use a vacant part of the plot.
            if any(r['kind']=='tree' and abs(r['bounds'][0][0]-x)<1.6 and abs(r['bounds'][0][2]-z)<1.6
                   for r in self.w.village.rows.values()):continue
            with self.assertRaisesRegex(CaptureError,'reserviert'):
                self.w.validate_placement(self.actor,[round(2*x),0,round(2*z)],[1,1,1],None)
            return
        self.fail('No vacant road sample')

    def test_no_players_or_builders_no_progress_and_safe_construction(self):
        self.w.players.clear()
        for _ in range(400):
            self.g.tick(self.now,.05)
        self.assertFalse(self.g.projects)
        self.w.players['visitor']=self.actor
        self.g.choose()
        p=self.g.active
        for _ in range(120):
            self.g.tick(self.now,.05)
        self.assertEqual(p['wood'],0)
        self.assertFalse(p['cargo'])
        self.actor['position']=[-84.,0.,18.]
        self.until(lambda:p['phase']=='road')
        self.assertGreaterEqual(p['wood'],MIN_TIMBER)
        self.until(lambda:p['work']>=9 and p['roadCount']==len(p['roads'])-1)
        self.assertEqual(p['phase'],'road')
        self.assertFalse(self.g.colliders)
        self.actor['position']=list(SPAWN)
        self.until(lambda:p['phase']=='foundation',5)
        self.assertTrue(self.g.colliders)

    def test_resume_haul_no_duplicated_log_and_missing_wood(self):
        self.until(lambda:self.g.active and self.g.active['cargo'])
        previous = self.g.active
        cargo = dict(previous['cargo'])
        self.load()
        p = self.g.active
        self.assertEqual(p['cargo'],cargo)
        for tree in cargo.values():
            self.assertEqual(self.w.village.rows[tree]['hp'],0)
        for r in self.g.standing(p):
            self.w.village.damage_tree(r,100)
        self.w.revision+=1
        self.until(lambda:p['phase']=='road')
        self.assertEqual(p['wood'],MIN_TIMBER)
        self.assertFalse(p['cargo'])
        self.assertTrue(all(t['hp']==0 for t in (self.w.village.rows[i] for i in cargo.values())))

    def test_crater_on_road_must_be_repaired_first(self):
        self.until(lambda:self.g.active and self.g.active['phase']=='road')
        p=self.g.active
        r=p['roads'][0]
        self.w.ground_blasts['marks']=[[r['x'],r['z'],2.4,32,'grass']]
        for _ in range(500):
            self.step()
        self.assertGreaterEqual(p['work'],9.)
        self.assertEqual(p['roadCount'],0)
        self.w.ground_blasts['marks']=[]
        self.until(lambda:p['roadCount']==1,3)

    def test_incapacitated_workers_stop(self):
        self.until(lambda:bool(self.g.workers))
        for n in self.g.workers.values():
            n.update(hp=0,respawn=self.now+100.,dead_at=self.now)
        for _ in range(100):
            self.step(full=True)
        self.assertFalse(self.g.active['cargo'])
        self.assertFalse(self.g.tasks)
        self.assertEqual(self.g.active['wood'],0)
