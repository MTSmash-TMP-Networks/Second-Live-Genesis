"""Verify short NPC probes share geometry without caching clearance decisions."""
from types import SimpleNamespace
import unittest
from unittest.mock import Mock

from free_traffic import HospitalSolidIndex, SolidIndex, Traffic, ZonedSolidIndex
from free_world import FreeWorld
from village import Village
from village_event import VillageEvent
from village_maintenance import pedestrian_blocked, pedestrian_step, recover_pedestrian


def wall(x):
    return {'id':'wall','bounds':[[x,0.,-.5],[.02,2.,1.]]}


def scene(*parts):
    return ZonedSolidIndex(SolidIndex(()),HospitalSolidIndex(parts))


class VillageTickBudgetTests(unittest.TestCase):
    def setUp(self):
        w=self.world=FreeWorld.__new__(FreeWorld)
        w._simulation_active=True
        w.players={}
        w.terrain=SimpleNamespace(height=lambda x,z:0.,water=lambda x,z:0.,
                                  ray=lambda *_:float('inf'))
        w.traffic=SimpleNamespace(walk_blocked=Mock(return_value=False),cars={})
        self.npc={'slot':-1,'hp':100,'position':[0.,0.,0.]}
        w.village=SimpleNamespace(npcs=[self.npc],walk_height=lambda *_:0.)
        self.rows=scene()
        self.rows.nearby_volume=Mock(wraps=self.rows.nearby_volume)
        w.collision_solids=lambda:self.rows

    def walk(self,avoid=True):
        return pedestrian_step(self.world,self.npc,[1.,0.,0.],.05,10.,2.,avoid_npcs=avoid)

    def village_tick(self,now,corridors):
        w=self.world
        village=w.village=Village.__new__(Village)
        village.npcs=[self.npc]
        village.weather={'snow':1.}
        village.residents={}
        village.structure=SimpleNamespace(rows={})
        village.event=SimpleNamespace(world=w,step=lambda *_:None)
        village.staff_station_open=lambda _:True
        w.traffic.moving_vehicle_corridors=lambda:corridors
        village._step(now,.05,w.players,w.blocked,None,w.solid_rows,w.body_box,None)

    def test_idle_traffic_skip_preserves_state_and_checks_inclusive_boundary(self):
        w=self.world
        w.traffic=Traffic.__new__(Traffic)
        evade=w.traffic.pedestrian_evade=Mock(wraps=w.traffic.pedestrian_evade)
        n=self.npc
        n.update(position=[90.,0.,0.],eventRole='visitor',navAuditAt=100.,
                 trafficNotice={'id':'old'},_evadeRetry=10.,vehicleEvadeAt=1.)
        corridors=[([0.,0.,0.],0.,{},(1.,0.),(0.,1.),10.,-2.,2.,-1.,1.)]
        self.village_tick(1.,corridors)
        self.assertEqual(evade.call_count,1)
        for key in ('trafficNotice','_evadeRetry','vehicleEvadeAt'):
            self.assertNotIn(key,n)
        self.assertEqual(n['vehicleEvadeUntil'],0.)
        self.village_tick(1.05,corridors)
        self.assertEqual(evade.call_count,1)
        n['position']=[19.5,0.,0.]
        self.village_tick(1.10,corridors)
        self.assertEqual(evade.call_count,2)
        # An existing escape still completes even if all cars stopped.
        n.update(vehicleEvadeGoal=n['position'][:],vehicleEvadeUntil=2.)
        self.village_tick(1.15,[])
        self.assertEqual(n['activity'],'watch-traffic')
        self.village_tick(2.,[])
        self.assertNotIn('vehicleEvadeGoal',n)
        self.assertEqual(evade.call_count,4)

    def test_staff_home_probe_keeps_dynamic_vehicle_clearance(self):
        w=self.world
        self.npc.update(staffRole='market',staffActivity='checkout',home=[0.,0.,0.],
                        navAuditAt=100.,stagger_until=0.)
        self.village_tick(1.,[])
        self.assertEqual(self.npc['activity'],'checkout')
        w.traffic.walk_blocked.return_value=True
        self.village_tick(1.05,[])
        self.assertIsNone(self.npc['activity'])
        self.assertEqual(self.rows.nearby_volume.call_count,1)
        self.assertEqual(w.traffic.walk_blocked.call_count,2)

    def test_idle_audits_and_step_share_one_query_but_keep_moving_cars_live(self):
        w=self.world
        for i in range(10):
            self.assertFalse(recover_pedestrian(w,self.npc,i))
        w.traffic.walk_blocked.reset_mock()
        self.assertTrue(self.walk())
        self.assertEqual(self.rows.nearby_volume.call_count,1)
        self.assertEqual(w.traffic.walk_blocked.call_count,3)
        w.traffic.walk_blocked.return_value=True
        self.assertFalse(self.walk())
        self.assertEqual(self.npc['position'],[.1,0.,0.])
        self.assertEqual(self.rows.nearby_volume.call_count,1)
        w.terrain.height=lambda *_:.1
        w.traffic.walk_blocked.return_value=False
        self.assertTrue(pedestrian_blocked(w,self.npc,self.npc['position']))

    def test_door_change_and_crossing_the_cached_region_requery_geometry(self):
        w=self.world
        self.assertFalse(pedestrian_blocked(w,self.npc,[0.,0.,0.]))
        # A door moves without changing the enclosing index object. Only
        # the endpoint touches the new wall, not the midpoint or start.
        self.rows.replace_from(scene(wall(.33)))
        self.assertFalse(self.walk())
        self.assertEqual(self.npc['position'],[0.,0.,0.])
        self.assertEqual(self.rows.nearby_volume.call_count,2)
        self.rows.replace_from(scene(wall(.43)))
        self.assertTrue(self.walk())
        self.assertFalse(self.walk())
        self.assertEqual(self.npc['position'],[.1,0.,0.])
        self.assertEqual(self.rows.nearby_volume.call_count,4)

    def test_bystanders_block_both_samples_and_keep_player_rules(self):
        other={'slot':-2,'hp':100,'position':[-.55,0.,0.]}
        self.world.village.npcs.append(other)
        self.assertFalse(self.walk())  # midpoint only
        other['position']=[.7,0.,0.]
        self.assertFalse(self.walk())  # endpoint only
        other['hp']=0
        self.world.players['p']=other
        self.assertFalse(self.walk(False))
        self.world.players.clear()
        self.assertTrue(self.walk())
        other['hp']=100
        self.assertTrue(self.walk(False))

    def test_visitor_sight_ray_never_walks_all_world_rows(self):
        w=self.world
        visitor=VillageEvent.__new__(VillageEvent)
        visitor.actor=self.npc
        visitor.world=w
        target={'position':[2.,0.,0.],'hp':100}
        w.village.npcs.append(target)
        with unittest.mock.patch.object(FreeWorld,'solid_rows',autospec=True,
                                         side_effect=AssertionError('full-world scan')):
            self.assertIsNotNone(visitor.line_of_sight(target))
            self.rows.replace_from(scene(wall(.9)))
            self.assertIsNone(visitor.line_of_sight(target))
