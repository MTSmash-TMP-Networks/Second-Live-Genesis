"""A burned plot keeps repair targets, never invisible rooms or floor support."""
import copy
from pathlib import Path
import tempfile
import unittest

from test_house_furnishings import houses
from village import make_scenery
from village_structure import VillageStructure


class BurnedPlot(unittest.TestCase):
    def test_reload_and_rebuild(self):
        profiles=houses()
        for profile in profiles.values():
            if not profile.get('nativeObstacles'):
                profile['nativeObstacles']=[dict(node='Door_Leaf',hinge=[-.4,0.],
                                                 bounds=[[-.4,.12,0.],[.8,2.,.06]])]
            if not profile.get('windows'):
                profile['windows']=[dict(node='Glass',index=480,face=2,
                                          bounds=[[-1.,1.,3.],[.8,.7,.04]])]
        for native in (None,profiles):
            with self.subTest(native=bool(native)),tempfile.TemporaryDirectory() as tmp:
                key='building-0-0'
                def load():
                    row=next(r for r in make_scenery(native_profiles=native) if r['id']==key)
                    return VillageStructure(Path(tmp)/'village.db',[row])
                s=load()
                row=s.rows[key]
                before=list(s.solids())
                keys=set(s.room_doors)
                if native:
                    self.assertTrue(keys)
                    self.assertTrue(any(p.get('nativeFloor') for p in before))
                    s.toggle_light(row,row['rooms'][0])
                    s.toggle_window(row,row['windows'][0])
                    s.pose_room_door(next(iter(keys)),True)
                snapshot=dict(row)
                original=copy.deepcopy(snapshot)
                changed=s.burn_down(key)
                self.assertEqual(len(changed),len(s.by_building[key]))
                self.assertEqual(snapshot,original)
                self.assertFalse(s.burn_down(key))
                for plot in (s,load()):
                    self.assertFalse(list(plot.solids()))
                    self.assertFalse(list(plot.targets([-80,1,-49],10)))
                    self.assertFalse(plot.room_doors)
                    for field in ('roomDoors','rooms','roomLights','openWindows'):
                        self.assertFalse(plot.rows[key][field])
                    self.assertTrue(all(not p['hp'] for p in plot.by_building[key]))
                    self.assertEqual(plot.rebuild_colliders(key),before)
                saved=load()
                saved.repair(saved.by_building[key][0],True)
                for plot in (saved,load()):
                    self.assertEqual(list(plot.solids()),before)
                    self.assertEqual(set(plot.room_doors),keys)
                    self.assertFalse(plot.rows[key]['damage'])
                    self.assertFalse(plot.rows[key]['roomLights'])
                    self.assertFalse(plot.rows[key]['openWindows'])
                    self.assertEqual(plot.rows[key]['rooms'],original['rooms'])
