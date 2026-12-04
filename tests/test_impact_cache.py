"""Persistent impact hot path: snapshot reads RAM, writes remain durable."""
import json
import sqlite3
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

from free_world import FreeWorld


class ImpactCacheTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        path=Path(self.temp.name)/'impact.sqlite3'
        self.world=FreeWorld.__new__(FreeWorld)
        self.world.path=path
        self.world.lock=threading.RLock()
        self.world._impact_marks=[]
        self.world.visual_revision=lambda:None
        with sqlite3.connect(path) as db:
            db.execute('CREATE TABLE free_impacts(id INTEGER PRIMARY KEY AUTOINCREMENT, target TEXT NOT NULL, mark TEXT NOT NULL)')

    def tearDown(self):
        self.temp.cleanup()

    @staticmethod
    def shot():
        return {'origin':[0,1,0],'direction':[0,0,-1],'distance':2}

    def test_reads_have_no_sql_queries_and_survive_restart(self):
        for i in range(20):
            self.world.record_impact('wall','building','wall',self.shot(),i%6+1)
        with patch('free_world.sqlite3.connect',side_effect=AssertionError('Snapshot must not access SQLite')):
            marks=self.world.impact_snapshot()
        self.assertEqual(len(marks),12)
        marks[0]['severity']=999
        self.assertNotEqual(self.world.impact_snapshot()[0]['severity'],999)
        with sqlite3.connect(self.world.path) as db:
            restored=[{'id':i,**json.loads(raw)} for i,raw in db.execute('SELECT id,mark FROM free_impacts ORDER BY id')]
        self.assertEqual(restored,self.world.impact_snapshot())
        self.world.clear_impacts(iter(['wall']))
        self.assertEqual(self.world.impact_snapshot(),[])
        with sqlite3.connect(self.world.path) as db:
            self.assertEqual(db.execute('SELECT count(*) FROM free_impacts').fetchone()[0],0)

    def test_global_retention_and_durable_rows_match(self):
        for i in range(410):
            self.world.record_impact('wall-'+str(i),'building',i,self.shot(),1)
        marks=self.world.impact_snapshot()
        self.assertEqual(len(marks),384)
        self.assertEqual(marks[0]['object'],26)
        with sqlite3.connect(self.world.path) as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM free_impacts').fetchone()[0],384)
            self.assertEqual([x[0] for x in db.execute('SELECT id FROM free_impacts ORDER BY id')],[m['id'] for m in marks])


if __name__ == '__main__':
    unittest.main()
