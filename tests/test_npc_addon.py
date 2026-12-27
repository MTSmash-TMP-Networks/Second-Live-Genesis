import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from scripts.bundle_npc_assets import main, validate
from village import Village
from game_accounts import DEFAULT_AVATAR, clean_avatar

ROOT=Path(__file__).resolve().parents[1]
BUNDLE=ROOT/'bundled-npcs'

class NpcAddonTests(unittest.TestCase):
    def test_existing_actor_slots_and_additional_spawn(self):
        with tempfile.TemporaryDirectory() as tmp:
            world=Village(str(Path(tmp)/'world.db'),[],lambda:0)
            actors={n['slot']:n for n in world.npcs}
            self.assertEqual(len(actors),len(world.npcs))
            self.assertEqual([actors[i]['avatar']['model'] for i in range(-100,-106,-1)],[1,2,3,4,13,18])
            self.assertEqual(actors[-106]['staffRole'],'market')
            self.assertEqual(actors[-107]['staffRole'],'cafe')
            addon=actors[-108]
            self.assertEqual(addon['avatar']['npcAddon'],26)
            self.assertEqual(addon['avatar']['model'],18)
            self.assertEqual(addon['hp'],100)
            self.assertEqual(addon['position'],[-69.57,.075,-39.])
            self.assertEqual(next(n for n in world.snapshot() if n['slot']==-108)['avatar'],addon['avatar'])
            # Player catalog and saved profiles do not gain a new ID.
            self.assertNotIn('npcAddon',clean_avatar(DEFAULT_AVATAR))
    def test_builtin_and_operator_local_are_both_preserved(self):
        data=(BUNDLE/'npc-26.glb').read_bytes()
        manifest=json.loads((BUNDLE/'manifest.json').read_text())
        record=manifest['models'][0]
        self.assertEqual(hashlib.sha256(data).hexdigest(),record['sha256'])
        self.assertEqual(validate(data),23999)
        self.assertLess(len(data),4*1024*1024)
        with tempfile.TemporaryDirectory() as tmp:
            local=Path(tmp)/'local';local.mkdir()
            out=Path(tmp)/'out'
            # Use the same binary as a fixture for an unrelated locally
            # installed, licensed event NPC, never publish this fixture.
            (local/'npc-09.glb').write_bytes(data)
            (local/'manifest.json').write_text(json.dumps({'models':[
                {**record,'model':9,'scope':'village-event','file':'npc-09.glb'}]}))
            main(local,out,BUNDLE)
            entries=json.loads((out/'npc-overrides.json').read_text())['models']
            self.assertEqual([(r['model'],r['scope']) for r in entries],[(9,'village-event'),(26,'village-addon')])
            for row in entries:self.assertEqual((out/row['file']).read_bytes(),data)
            # Fail closed for a corrupt tracked addon, unlike optional locals.
            corrupt=Path(tmp)/'corrupt';corrupt.mkdir()
            (corrupt/'manifest.json').write_text(json.dumps(manifest))
            (corrupt/'npc-26.glb').write_bytes(data[:-4])
            with self.assertRaises(ValueError):main(local,out,corrupt)
if __name__=='__main__':unittest.main()
