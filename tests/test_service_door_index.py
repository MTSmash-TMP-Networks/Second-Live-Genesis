"""Incremental service collision indexing for native hospital doors."""
import math
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from free_traffic import SolidIndex
from free_world import ray_box
from medical_service import MedicalService
from service_damage import ServiceDamage


def shape(x):
    box=[[x,0.,0.],[.25,2.,1.]]
    return {'bounds':box,'pieces':[{'bounds':box}]}


def leaf(key,x):
    return {'id':key,'solid':True,'hospitalDamage':True,'doorLeaf':True,**shape(x)}


class ServiceDoorIndexTest(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        world=SimpleNamespace(path=Path(tmp.name)/'test.sqlite',clock=lambda:100.,
            players={},village=SimpleNamespace(npcs=[]),revision=0,_simulation_active=True,
            traffic=SimpleNamespace(service=None,build_blocked=lambda b,s:False))
        m=world.medical=self.medical=MedicalService.__new__(MedicalService)
        m.world=world
        m.manualCar=True
        m.station={'parts':[],'origin':[0.,0.,0.]}
        self.a,self.b=leaf('a',1.),leaf('b',2.)
        fixed=dict(leaf('fixed',9.),doorLeaf=False)
        m.interior_parts=[self.a,fixed,self.b]
        # Object iteration order intentionally differs from index order.
        self.item={'id':'ward','door':{'open':False},'parts':[self.b,self.a]}
        self.variants={'a':{'closed':shape(1.),'open':shape(9.)},
                       'b':{'closed':shape(2.),'open':shape(3.)}}
        m.interior_states={'ward':{'objects':self.variants}}
        self.damage=world.service_damage=ServiceDamage(world)

    def test_hot_cells_rays_vehicle_contacts_and_repairs_keep_source_order(self):
        d=self.damage
        idx=d._hit_index
        d.repair_due={'b':100.,'a':100.}
        # Prime both cache spans before a move across cells and one within.
        self.assertEqual(len(idx.nearby(0.,0.,4.,1.)),2)
        self.assertEqual(len(idx.nearby(8.,0.,10.,1.)),1)
        with patch.object(d,'parts',side_effect=AssertionError('unexpected full scene scan')):
            for opened in (True,False,True):
                self.assertTrue(self.medical.set_interior_door(self.item,opened))
                self.assertEqual(d._hit_topology,d._repair_topology)
                self.assertEqual([p['id'] for s,p in d.repair_candidates()],['a','b'])
                fresh=SolidIndex({'bounds':p['bounds'],'part':p,'service':self.medical}
                                 for p in self.medical.interior_parts)
                self.assertEqual(idx.bounds,fresh.bounds)
                self.assertEqual(idx.bins,fresh.bins)
                for x in (1.,2.,3.,9.):
                    self.assertEqual(idx.nearby(x,0.,x+.1,.9),fresh.nearby(x,0.,x+.1,.9))
                hit=d.hit_test([8.,1.,.5],[1.,0.,0.],3.,ray_box)
                self.assertEqual(hit[3]['id'],'a' if opened else 'fixed')
                self.assertEqual(math.isfinite(d.hit_test([0.,1.,.5],[1.,0.,0.],1.5,ray_box)[0]),not opened)
            seen=[]
            def exact(position,yaw,p,vehicle):
                seen.append(p['id'])
                return False
            with patch('free_traffic.vehicle_solid_intersects',side_effect=exact), \
                 patch('free_traffic.service_contact',return_value=False):
                self.assertFalse(d.collision([9.,0.,.5],0.,20,100.))
            self.assertEqual(seen,['a','fixed'])
        self.assertIs(d._hit_index,idx)

    def test_changed_layout_and_unknown_shapes_fall_back_without_partial_updates(self):
        d=self.damage
        old=d._hit_index
        old_bounds=old.bounds[:]
        self.a['doorLeaf']=False
        self.assertTrue(self.medical.set_interior_door(self.item,True))
        self.assertIsNone(d._hit_topology)
        self.assertEqual(old.bounds,old_bounds)
        d.hit_test([8.,1.,.5],[1.,0.,0.],3.,ray_box)
        self.assertIsNot(old,d._hit_index)
        self.a['doorLeaf']=True
        self.medical.interior_parts=list(reversed(self.medical.interior_parts))
        self.assertTrue(self.medical.set_interior_door(self.item,False))
        self.assertIsNone(d._hit_topology)
        self.assertIs(d.hit_test([0.,1.,.5],[1.,0.,0.],1.5,ray_box)[3],self.a)

    def test_destroyed_leaf_keeps_latest_bounds_when_repaired(self):
        self.b['hp']=0
        self.assertTrue(self.medical.set_interior_door(self.item,True))
        self.assertIsNone(self.damage.hit_test([2.5,1.,.5],[1.,0.,0.],1.,ray_box)[3])
        self.b['hp']=100
        self.assertIs(self.damage.hit_test([2.5,1.,.5],[1.,0.,0.],1.,ray_box)[3],self.b)
