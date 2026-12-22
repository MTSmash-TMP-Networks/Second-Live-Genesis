"""Focused realtime shot checks; no full synthetic game/renderer run."""
import json
import sqlite3
import tempfile
import threading
from types import SimpleNamespace
import unittest
from pathlib import Path
from unittest.mock import patch

from free_world import FreeWorld, spend_fire_credit
from world_capture import CaptureError
from world_impact_store import ImpactPersistence


class FastShotHotPathTests(unittest.TestCase):
    def test_jittered_m16_packets_keep_authoritative_average_rate(self):
        row={'pulse_at':-100.}
        # Two coalesced packets after idle are tolerated (network jitter).
        spend_fire_credit(row,'m16',10.)
        spend_fire_credit(row,'m16',10.001)
        with self.assertRaises(CaptureError) as err:
            spend_fire_credit(row,'m16',10.002)
        self.assertEqual(err.exception.status,429)
        self.assertNotIn('laedt',str(err.exception))
        # Credits refill according to time, not the arrival packet count.
        spend_fire_credit(row,'m16',10.081)
        with self.assertRaises(CaptureError):
            spend_fire_credit(row,'m16',10.082)
        spend_fire_credit(row,'m16',10.161)

    def test_world_impact_mark_is_rammed_without_sql_in_hit_thread(self):
        world=FreeWorld.__new__(FreeWorld)
        world.lock=threading.RLock()
        world._impact_marks=[]
        world._impact_next_id=500
        world.revision=1
        world.village=SimpleNamespace(door_revision=0)
        world._scene_packet=None
        world._scene_revision=-1
        class MemoryWriter:
            updates=[]
            def update(self,marks):self.updates.append(tuple(marks))
        writer=MemoryWriter()
        world._impact_writer=writer
        shot={'origin':[0,1.58,0],'direction':[1,0,0],'distance':2}
        with patch('free_world.sqlite3.connect',side_effect=AssertionError('No SQL in shot handler')):
            mark=world.record_impact('wall:1','building','wall',shot,2)
            self.assertEqual(mark['id'],501)
            self.assertEqual(len(world.impact_snapshot()),1)
            world.clear_impacts(['wall:1'])
            self.assertEqual(world.impact_snapshot(),[])
        self.assertEqual(len(writer.updates),2)

    def test_cosmetic_writer_coalesces_and_restores_latest_snapshot(self):
        with tempfile.TemporaryDirectory() as root:
            db=Path(root)/'world.sqlite3'
            with sqlite3.connect(db) as con:
                con.execute('CREATE TABLE free_impacts(id INTEGER PRIMARY KEY AUTOINCREMENT, target TEXT NOT NULL, mark TEXT NOT NULL)')
            writer=ImpactPersistence(db,[])
            try:
                for i in range(40):
                    writer.update([{'id':i+1,'target':'wall',
                                    'kind':'building','object':'wall','severity':1}])
                self.assertTrue(writer.flush(timeout=5.))
                with sqlite3.connect(db) as con:
                    rows=con.execute('SELECT id,mark FROM free_impacts ORDER BY id').fetchall()
                self.assertEqual(len(rows),1)
                self.assertEqual(rows[0][0],40)
                self.assertEqual(json.loads(rows[0][1])['severity'],1)
                writer.update([])
                self.assertTrue(writer.flush(timeout=5.))
                with sqlite3.connect(db) as con:
                    self.assertEqual(con.execute('SELECT COUNT(*) FROM free_impacts').fetchone()[0],0)
            finally:writer.close()


if __name__ == '__main__':
    unittest.main()
