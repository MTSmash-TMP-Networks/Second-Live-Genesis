"""Restoring an existing Free World after the optional lots were retired."""
from contextlib import closing
import json
import math
from pathlib import Path
import sqlite3
import tempfile
import threading
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import urlopen

from free_terrain import build_terrain
from free_traffic import ground_profile, vehicle_ground
from free_world import FreeWorld
from village_structure import load_native_buildings

MODELS = ('residence-deck', 'residence-terrace', 'residence-concept', 'football-field')
SITES = ('building-extension-0', 'building-extension-1', 'building-extension-2', 'football-field')


class RetiredSitesTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def test_old_native_install_cannot_reactivate_or_serve_retired_models(self):
        import server
        web = self.root / 'web'
        assets = web / 'assets' / 'polyhaven'
        old = assets / 'residential'
        old.mkdir(parents=True)
        (old / 'manifest.json').write_text('legacy-unreadable')
        for key in MODELS:
            (old / (key+'-png.glb')).write_bytes(b'old')
        self.assertEqual(load_native_buildings(assets), {})
        with patch.object(server, 'WEB', web):
            srv = server.create_server(port=0, data_dir=self.root, guest_game=True, world_capture=True)
            self.addCleanup(srv.server_close)
            thread = threading.Thread(target=srv.serve_forever, daemon=True)
            thread.start()
            self.addCleanup(thread.join, 5)
            self.addCleanup(srv.shutdown)
            for path in old.iterdir():
                url = f'http://127.0.0.1:{srv.server_port}/assets/polyhaven/residential/{path.name}'
                with self.assertRaises(HTTPError) as response:
                    with urlopen(url, timeout=5):
                        self.fail('Retired asset is still public')
                self.assertEqual(response.exception.code, 404)
                response.exception.close()

    def test_saved_world_and_native_ground_survive_two_restarts(self):
        path = self.root / 'free_world.sqlite3'
        doc = build_terrain([])
        doc['estateGrade'] = {'origin': [-25., -30.], 'size': [149, 201], 'center': [9.5, 14.],
                              'step': .25, 'heights': [624]*(149*201)}
        doc['footballField'] = {'position': [0, 0, 0]}
        with closing(sqlite3.connect(path)) as db, db:
            db.execute('CREATE TABLE free_terrain(id INTEGER PRIMARY KEY, data TEXT NOT NULL)')
            db.execute('INSERT INTO free_terrain VALUES(1,?)', (json.dumps(doc),))
            db.execute('CREATE TABLE residential_sites(id TEXT PRIMARY KEY,x REAL NOT NULL,z REAL NOT NULL)')
            db.executemany('INSERT INTO residential_sites VALUES(?,1,2)', [(key,) for key in SITES])
            db.execute('CREATE TABLE village_state(id TEXT PRIMARY KEY,hp INTEGER NOT NULL)')
            db.executemany('INSERT INTO village_state VALUES(?,54)', [(key,) for key in SITES[:3]])
            db.execute('CREATE TABLE free_impacts(id INTEGER PRIMARY KEY AUTOINCREMENT,target TEXT NOT NULL,mark TEXT NOT NULL)')
            targets = ['building-0-0:123', 'building-extension-1:123', 'football:fixture_4_2']
            db.executemany('INSERT INTO free_impacts(target,mark) VALUES(?,?)',
                           [(key, json.dumps({'target': key})) for key in targets])
            db.execute('CREATE TABLE blocks(id INTEGER PRIMARY KEY AUTOINCREMENT,owner TEXT NOT NULL,'
                       'slot INTEGER NOT NULL,cell TEXT NOT NULL,dims TEXT NOT NULL,texture TEXT)')
            db.execute("INSERT INTO blocks(owner,slot,cell,dims) VALUES('test',1,'[7,0,10]','[1,1,1]')")

        for _ in range(2):
            profiles = {key: {'size': [8., 6., 8.], 'expansion': True} for key in MODELS}
            w = FreeWorld(self.root, native_buildings={'village': profiles})
            try:
                self.assertFalse(set(SITES).intersection(w.village.rows))
                self.assertIn('building-0-0', w.village.rows)
                self.assertTrue(w.park_life.parks)
                self.assertTrue(w.residential_parking)
                self.assertFalse(any(row.get('kind') == 'garage' for row in w.residential_parking))
                self.assertFalse(any(k.startswith('football:') for k in w.world_damage.groups))
                self.assertEqual([m['target'] for m in w._impact_marks], targets[:1])
                self.assertEqual(w._impact_next_id, 3)
                for snap in (w.window_snapshot(-1), w.asset_plan_snapshot()):
                    self.assertNotIn('estateGrade', snap['terrain'])
                    self.assertNotIn('footballField', snap['terrain'])
                    self.assertFalse(any(r.get('modelKey') in MODELS or 'estatePaths' in r
                                         for r in snap['scenery']))
                self.assertEqual(len(w.blocks), 1)
                self.assertEqual(w.terrain.height(9.5, 14.), 0.)
                for x, z in [(9.5, 14.), (25., 15.), (-11., 3.)]:
                    for yaw in (.1, .9, 1.3, 3.8):
                        pos = [x, w.terrain.height(x,z)+.085, z]
                        self.assertLess(math.dist(ground_profile(w.terrain, pos, yaw),
                                                  vehicle_ground(w.terrain, pos, yaw)[:3]), 1e-8)
            finally:
                w.stop_simulation()
        with closing(sqlite3.connect(path)) as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM residential_sites').fetchone()[0], 4)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM village_state WHERE id LIKE 'building-extension-%' AND hp=54").fetchone()[0], 3)
            self.assertEqual(db.execute('SELECT owner,cell FROM blocks').fetchall(), [('test', '[7,0,10]')])
