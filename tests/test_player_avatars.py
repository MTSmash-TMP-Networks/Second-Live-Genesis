import json
import shutil
import tempfile
import unittest
from pathlib import Path

from game_accounts import AccountStore, DEFAULT_AVATAR, OPTIONS, clean_avatar
from world_capture import CaptureStore, CaptureError
from scripts.bundle_player_avatars import bundle, verify

ROOT=Path(__file__).resolve().parents[1]
ASSETS=ROOT/'optional-player-avatars'
CATALOG=ROOT/'web/engine/player_avatar_manifest.json'

class PlayerAvatarTests(unittest.TestCase):
    def test_existing_indices_and_new_choices(self):
        manifest=json.loads(CATALOG.read_text())
        old=json.loads((ROOT/'web/engine/rocketbox_manifest.json').read_text())
        self.assertEqual(len(old['models']),20)
        self.assertEqual(OPTIONS['model']['playerOnlyFrom'],21)
        self.assertEqual(len(OPTIONS['model']['values']),26)
        for index,entry in enumerate(old['models'],1):
            self.assertTrue(OPTIONS['model']['values'][index].startswith(entry['label']))
        for entry in manifest['models']:
            self.assertEqual(entry['label'],entry['id'].capitalize())
            meta=verify((ASSETS/entry['file']).read_bytes(),entry)['asset']['extras']
            self.assertEqual(entry['label'],meta['source_mesh'].split('_')[0].capitalize())
            profile=clean_avatar({**DEFAULT_AVATAR,'model':entry['index']})
            self.assertEqual(profile['model'],entry['index'])
            self.assertEqual(OPTIONS['model']['values'][entry['index']],entry['label']+' · Low Poly')
        for bad in (-1,26,True,'21'):
            with self.assertRaises(CaptureError):clean_avatar({**DEFAULT_AVATAR,'model':bad})
        legacy={k:v for k,v in DEFAULT_AVATAR.items() if k!='model'}
        self.assertEqual(clean_avatar(legacy),DEFAULT_AVATAR)

    def test_profile_save_login_and_reload(self):
        with tempfile.TemporaryDirectory() as tmp:
            capture=CaptureStore(Path(tmp))
            store=AccountStore(capture)
            profile,key=store.register({'email':'fixture@example.test','password':'TestOnly123!!','nickname':'Fixture Player'},None,'test')
            player=store.identify(key)
            self.assertTrue(player)
            for i in range(21,26):
                avatar={**DEFAULT_AVATAR,'model':i,'height':i%3}
                self.assertEqual(store.save_avatar(player,avatar)['avatar'],avatar)
                self.assertEqual(AccountStore(CaptureStore(Path(tmp))).profile(player)['avatar'],avatar)
            self.assertEqual(store.login({'email':'fixture@example.test','password':'TestOnly123!!'},'test2')[0]['avatar']['model'],25)
            self.assertEqual(store.save_avatar(player,{**DEFAULT_AVATAR,'model':4})['avatar']['model'],4)

    def test_native_stage_and_corruption(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);src=root/'source';dest=root/'assets'
            shutil.copytree(ASSETS,src);dest.mkdir()
            (dest/'ryan_smart.glb').write_bytes(b'old avatar')
            records=bundle(src,dest,CATALOG)
            self.assertEqual(len(records),5)
            self.assertLess(sum(m['size'] for m in records),4*1024*1024)
            self.assertEqual((dest/'ryan_smart.glb').read_bytes(),b'old avatar')
            for entry in records:
                self.assertEqual((dest/entry['file']).read_bytes(),(src/entry['file']).read_bytes())
            self.assertTrue((dest/'player-avatars-LICENSE.txt').is_file())
            bad=src/records[-1]['file'];bad.write_bytes(b'bad')
            (dest/records[0]['file']).write_bytes(b'untouched')
            with self.assertRaises(ValueError):bundle(src,dest,CATALOG)
            self.assertEqual((dest/records[0]['file']).read_bytes(),b'untouched')

if __name__=='__main__':unittest.main()
