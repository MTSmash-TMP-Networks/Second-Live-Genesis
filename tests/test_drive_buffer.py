"""Steering under real lock contention and sparse repair dispatch."""
from concurrent.futures import ThreadPoolExecutor
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from free_world import FreeWorld
from game_accounts import DEFAULT_AVATAR
from service_damage import ServiceDamage


class DriveQueueTests(unittest.TestCase):
    def setUp(self):
        tmp=TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.now=100.
        self.world=w=FreeWorld(tmp.name,lambda:self.now,wall=lambda:200.)
        self.addCleanup(w.stop_simulation)
        w._simulation_active=True
        w.enter('p',dict(slot=0,nickname='P',avatar=DEFAULT_AVATAR))
        self.row=row=w.players['p']
        self.car=car=w.traffic.cars['car-1']
        car.update(owner='p',ownerLife=row['life'],seatSlot=0,npc=False,parked=False,input=[0.,0.],inputAt=100.)
        row.update(vehicle=car['id'],vehicleRole='driver',position=car['position'][:])
        self.packet=dict(action='drive_input',lease=row['lease'],life=row['life'],vehicleId=car['id'],
                         driveSeq=1,drive=[1.,0.],handbrake=False,queueDrive=True)
        self.assertTrue(w.drive_request('p',self.packet)['applied'])

    def test_water_monitor_is_bound_to_the_fire_engine_driver(self):
        w=self.world
        buffer=w.drive_buffer
        # A forged monitor request must not reach tick-time validation.
        self.assertIsNone(buffer.post('p',dict(self.packet,driveSeq=2,water=True),self.now))
        self.assertFalse(buffer.pending)
        truck=w.traffic.cars['fire-engine-2']
        truck.update(owner='p',ownerLife=self.row['life'],seatSlot=0,parked=False)
        self.row.update(vehicle=truck['id'],position=truck['position'][:])
        buffer.bind('p',self.row,truck)
        control=dict(self.packet,driveSeq=2,vehicleId=truck['id'],water=True,horn=True)
        self.assertIsNone(buffer.post('p',dict(control,water=1),self.now))
        self.assertTrue(buffer.post('p',control,self.now)['queued'])
        buffer.consume(w,self.now)
        self.assertTrue(truck['water'])
        self.assertTrue(truck['hornHeld'])
        self.assertTrue(buffer.post('p',dict(control,driveSeq=3,water=False),self.now)['queued'])
        buffer.consume(w,self.now)
        self.assertFalse(truck['water'])
        self.assertTrue(truck['hornHeld'])

    def test_busy_world_ack_after_application_only(self):
        w=self.world
        with ThreadPoolExecutor(1) as pool, w.lock:
            for seq in (2,4,3):
                data=dict(self.packet,driveSeq=seq,drive=[0.,-.5],handbrake=seq==4)
                result=pool.submit(w.drive_request,'p',data).result(timeout=1)
                self.assertEqual(result['queued'],seq!=3)
                self.assertFalse(result['applied'])
                self.assertNotIn('driveAck',result)
                data['drive'][0]=1.
            self.assertEqual(len(w.drive_buffer.pending),1)
            self.assertEqual(self.row['driveSeq'],1)
        self.now+=.05
        state=w.request('p',dict(action='observe',lease=self.row['lease']))
        self.assertEqual(state['driveAck'],4)
        self.assertEqual(self.car['input'],[0.,-.5])
        self.assertEqual(self.car['inputAt'],100.)
        self.assertTrue(self.car['handbrake'])
        self.assertFalse(w.drive_buffer.pending)
        self.assertFalse(w.drive_request('p',self.packet)['applied'])
        self.assertTrue(self.car['handbrake'])

    def test_coalesced_tap_is_a_single_short_pulse_with_freshest_controls(self):
        w=self.world
        def horn():
            snap=w.request('p',dict(action='observe',lease=self.row['lease']))
            return next(c['horn'] for c in snap['vehicles'] if c['id']==self.car['id'])
        with ThreadPoolExecutor(1) as pool, w.lock:
            for seq,sounding in ((2,True),(3,False),(4,False)):
                data=dict(self.packet,driveSeq=seq,horn=sounding,handbrake=seq==4)
                self.assertTrue(pool.submit(w.drive_request,'p',data).result(timeout=1)['queued'])
            self.assertEqual(len(w.drive_buffer.pending),1)
        self.now+=.05
        self.assertTrue(horn())
        self.assertEqual(self.row['driveSeq'],4)
        self.assertTrue(self.car['handbrake'])
        self.now+=.1
        self.assertTrue(horn())
        self.now+=.06
        self.assertFalse(horn())
        # A stale press overtaken before the fast queue may not sound
        # again when coalesced with a newer, unrelated steering update.
        w.drive_buffer.post('p',dict(self.packet,driveSeq=3,horn=True),self.now)
        w.drive_buffer.post('p',dict(self.packet,driveSeq=5,horn=False),self.now)
        self.assertFalse(horn())
        self.assertEqual(self.row['driveSeq'],5)

    def test_reject_stale_seats_old_commands_and_malformed_input(self):
        w=self.world
        buff=w.drive_buffer
        sample=dict(self.packet,driveSeq=2,handbrake=True)
        for override in (dict(lease='invalid'),dict(life=55),dict(vehicleId='another'),
                         dict(drive=[0,float('nan')]),dict(arm=[0,0,0]),dict(driveSeq=True),
                         dict(bucketAction='dig'),dict(handbrake=1),dict(horn=1)):
            self.assertIsNone(buff.post('p',{**sample,**override},self.now))
        for obj,key,value in ((self.car,'owner','other'),(self.row,'life',3),(self.car,'spawnSeq',5),
                              (self.row,'vehicleRole','passenger'),(self.row,'lease','new')):
            old=obj[key]
            self.assertTrue(buff.post('p',sample,self.now)['queued'])
            obj[key]=value
            buff.consume(w,self.now)
            obj[key]=old
            self.assertEqual(self.row['driveSeq'],1)
        self.assertTrue(buff.post('p',sample,self.now)['queued'])
        buff.consume(w,self.now+1)
        self.assertEqual(self.row['driveSeq'],1)
        buff.bind('p',self.row,None)
        self.assertIsNone(buff.post('p',sample,self.now))


class SparseRepairTests(unittest.TestCase):
    def test_dispatch_only_changed_parts_in_stable_order_and_reload(self):
        with TemporaryDirectory() as tmp:
            parts=[dict(id='hospital:'+str(i),bounds=([i,0,0],[1,1,1]),solid=True) for i in range(5)]
            service=SimpleNamespace(station=dict(parts=parts,origin=[0,0,0]))
            world=SimpleNamespace(path=tmp+'/world.db',traffic=SimpleNamespace(service=None),
                                  medical=service,clock=lambda:100.,_simulation_active=True,revision=1,
                                  visual_revision=lambda:None,clear_impacts=lambda ids:None)
            damage=ServiceDamage(world)
            with patch.object(damage,'parts',side_effect=AssertionError('unexpected full scan')):
                self.assertFalse(list(damage.repair_candidates()))
                for i in (4,1):
                    damage.hit_part(service,parts[i],25,100.)
                self.assertEqual([p for _,p in damage.repair_candidates()],[parts[1],parts[4]])
            loaded=ServiceDamage(world)
            self.assertEqual([p for _,p in loaded.repair_candidates()],[parts[1],parts[4]])
            with patch.object(loaded,'clear_for_repair',return_value=True):
                self.assertTrue(loaded.repair_parts(service,[parts[1]]))
            self.assertEqual(list(loaded.repair_candidates()),[(service,parts[4])])
            service.station['parts']=parts[:2]
            self.assertEqual([p for _,p in loaded.repair_candidates()],parts[:2])
