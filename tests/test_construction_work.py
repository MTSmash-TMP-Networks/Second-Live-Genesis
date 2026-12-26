"""Exercise the native parcel footprint even on CI without the optional GLB."""
import tempfile
import unittest

from construction_work import ConstructionWork, SLOTS
from free_world import FreeWorld, SPAWN, ray_box
from game_accounts import DEFAULT_AVATAR
from village import overlap


class ConstructionWorkTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now=100.
        self.world=w=FreeWorld(tmp.name,lambda:self.now)
        self.addCleanup(w.stop_simulation)
        self.assertIsNone(w.site_work.public)
        w._simulation_active=True
        w.enter('player',dict(slot=1,nickname='Player',avatar=DEFAULT_AVATAR))
        self.actor=w.players['player']
        self.v=w.village
        self.v.construction=self.site=dict(id='village-construction',kind='construction-site',hp=100,
            bounds=[[-30.,0.,-66.],[46.,24.,36.]],colliders=[],parts=[
                dict(id='construction:0',asset='construction-frame',hash='native-frame',hp=100,
                     position=[-13.7,.015,-51.])])
        # Suppress the trees on the parcel just like install_construction.
        for key,row in list(self.v.rows.items()):
            if row['kind']=='tree' and overlap(*row['bounds'],*self.site['bounds']):
                self.v.rows.pop(key)
        self.v.rows[self.site['id']]=self.site
        w.construction_key='test-construction'
        w.site_work=self.v.site_work=self.job=ConstructionWork(w)
        w.revision+=1

    def advance(self,seconds):
        for _ in range(round(20*seconds)):
            self.now+=.05
            self.actor['seen']=self.now
            self.job.tick(self.now,.05)
            for n in self.job.workers.values():
                self.job.step(n,self.now,.05)

    def test_build_and_reload(self):
        w=self.world
        initial=w.scene_packet()['epoch']
        self.assertTrue(all(w.blocked(p['position']) for p in self.site['equipment']))
        self.v._step(self.now,.05,w.players,w.blocked,ray_box,w.solid_rows,w.body_box,SPAWN)
        self.assertEqual(set(self.job.workers),set(SLOTS))
        self.assertTrue(all(n['siteWorker'] and n['builderRole'] for n in self.job.workers.values()))
        first=w.snapshot('player',self.actor)['constructionWork']
        old=self.site['workParts']
        activities=set()
        for _ in range(420):
            self.advance(1.)
            activities.update(n['activity'] for n in self.job.workers.values())
            if self.job.stage==self.job.public['total']:
                break
        self.assertTrue({'haul','pave','hammer'}<=activities)
        self.assertEqual(first['stage'],0)
        self.assertEqual(old,[])
        self.assertEqual(self.job.stage,11)
        self.assertGreater(w.scene_packet()['epoch'],initial)
        parts=self.site['workParts']
        self.assertEqual({p['kind'] for p in parts},{'wall','window','roof'})
        self.assertFalse(w.blocked([-16.,0.,-42.55]),'ground floor entrance')
        self.assertTrue(w.blocked([-21.,0.,-42.55]),'new cladding')
        self.assertFalse(any(p['bounds'][0][0]<-25 for p in parts),'western stair tower remains accessible')
        self.site['colliders']=[]
        restored=ConstructionWork(w)
        self.assertEqual(restored.public,self.job.public)
        self.assertEqual(parts,self.site['workParts'])
        self.assertEqual(len(self.site['colliders']),len(parts)+7)

    def test_occupied_wall_idle_and_fire(self):
        w=self.world
        self.actor['position']=[-21.,0.,-42.55]
        self.advance(50.)
        self.assertEqual(self.job.stage,0)
        self.assertEqual(self.job.public['progress'],1.)
        self.assertFalse(w.blocked(self.actor['position']))
        self.actor['position']=list(SPAWN)
        w.house_fires['construction']={}
        self.advance(3.)
        self.assertFalse(self.job.public['active'])
        w.house_fires.clear()
        w.players.clear()
        self.advance(3.)
        self.assertFalse(self.site['workParts'])
        w.players['player']=self.actor
        self.advance(3.)
        self.assertEqual(self.job.stage,1)
        self.assertTrue(w.blocked([-21.,0.,-42.55]))
