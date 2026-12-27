"""Regression tests for the eight staged fictional game props."""
import json
import math
from pathlib import Path
import tempfile
import unittest

import free_combat as combat
from free_world import GAME_PROPS, L, CaptureError
from scripts.bundle_weapon_pack import bundle, verify, PINS
import test_free_combat

ROOT=Path(__file__).resolve().parents[1]
CATALOG=ROOT/'web/engine/weapon_pack.json'
SOURCE=ROOT/'optional-weapons'

class WeaponPackTests(unittest.TestCase):
    def test_pinned_local_assets_and_matches_shared_rules(self):
        catalog=json.loads(CATALOG.read_text())
        index=json.loads(CATALOG.with_name('weapon_pack_assets.json').read_text())
        self.assertEqual(index,{i:{'bytes':size,'sha256':digest} for i,(size,_,digest) in PINS.items()})
        self.assertEqual(set(catalog),{'deagle','mini-uzi','ak47','g36'})
        self.assertTrue({'pistol','rifle','m16','shotgun','launcher'} <= GAME_PROPS)
        with tempfile.TemporaryDirectory() as out:
            manifest=bundle(SOURCE,out,CATALOG)
            self.assertEqual(manifest['ready'],8)
            self.assertEqual({r['id'] for r in manifest['files']},set(catalog)|{'pistol','rifle','m16','shotgun'})
            self.assertLess(sum(r['bytes'] for r in manifest['files']),3*1024*1024)
            self.assertLess(sum(r['triangles'] for r in manifest['files']),20000)
            self.assertTrue((Path(out)/'LICENSE.txt').is_file())
            for ident,spec in catalog.items():
                with self.subTest(ident=ident):
                    self.assertIn(ident,GAME_PROPS)
                    self.assertEqual(L['weaponReach'][ident],spec['reach'])
                    self.assertEqual(combat.DAMAGE[ident],tuple(spec['damage']))
                    self.assertEqual(combat.MAGAZINES[ident],(spec['clip'],spec['interval'],spec['reload']))
                    raw=(SOURCE/(ident+'.glb')).read_bytes()
                    self.assertEqual((Path(out)/(ident+'.glb')).read_bytes(),raw)
                    with self.assertRaises(ValueError):
                        verify(raw[:-1]+bytes([raw[-1]^1]),ident,spec['node'])

    def test_standard_visual_models_keep_server_slots(self):
        standards=json.loads(CATALOG.with_name('weapon_pack_standard.json').read_text())
        self.assertEqual({id:spec['node'] for id,spec in standards.items()},
                         {'pistol':'ThirdPersonM9','rifle':'ThirdPersonAWP','m16':'ThirdPersonM4A1','shotgun':'ThirdPersonM1014'})
        self.assertTrue(set(standards)<=GAME_PROPS)
        self.assertTrue(set(standards)<=set(combat.IMPULSES))
        self.assertTrue(set(standards).isdisjoint(combat.EXTRA_WEAPONS))
        with tempfile.TemporaryDirectory() as out:
            bundle(SOURCE,out,CATALOG)
            for ident,spec in standards.items():
                with self.subTest(ident=ident):
                    data=(SOURCE/(ident+'.glb')).read_bytes()
                    self.assertEqual((Path(out)/(ident+'.glb')).read_bytes(),data)
                    self.assertEqual(verify(data,ident,spec['node'])['id'],ident)
                    with self.assertRaises(ValueError):
                        verify(data,ident,'WrongOriginal')
    def test_authoritative_cooldown_magazine_and_switch(self):
        for ident,spec in combat.EXTRA_WEAPONS.items():
            with self.subTest(ident=ident):
                row={}; now=100.
                for _ in range(spec['clip']):
                    combat.accept_attack(row,ident,now)
                    with self.assertRaises(CaptureError):
                        combat.accept_attack(row,'punch',now)
                    now+=spec['interval']
                with self.assertRaises(CaptureError):
                    combat.accept_attack(row,ident,now)
                combat.accept_attack(row,ident,now+spec['reload'])
                self.assertEqual(row['magazines'][ident][1],1)

    def test_authoritative_api_and_peer_event(self):
        for ident,spec in combat.EXTRA_WEAPONS.items():
            with self.subTest(ident=ident):
                fixture=test_free_combat.FreeCombatTests('test_punch_kick_relay_cooldown_and_counterattack')
                try:
                    fixture.setUp()
                    dy=-.38; norm=math.hypot(1.,dy)
                    shot=fixture.fire(ident,direction=(1./norm,dy/norm,0.),damage=100000)
                    self.assertEqual(fixture.actor['weapon'],ident)
                    self.assertEqual(fixture.world.shot_events[-1]['weapon'],ident)
                    self.assertEqual(fixture.world.shot_sequence,1)
                    self.assertIn('npcHit',shot)
                    self.assertEqual(shot["npcHit"]["hp"],100-spec["damage"][0])
                    self.assertLess(shot['npcHit']['hp'],100)
                    self.assertEqual(fixture.world.peer_snapshot('b')[0]['weapon'],ident)
                    with self.assertRaises(CaptureError):
                        fixture.fire(ident)
                    with self.assertRaises(CaptureError):
                        fixture.fire('invalid-prop')
                    self.assertEqual(fixture.world.shot_sequence,1)
                finally:
                    fixture.doCleanups()

if __name__=='__main__':
    unittest.main()
