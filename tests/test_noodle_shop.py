"""Exercise the generated, asset-bound noodle shop profile on the server."""
import copy
import json
import os
from pathlib import Path
import tempfile
import unittest

from village_structure import VillageStructure, load_native_buildings, prism_overlap


@unittest.skipUnless(os.environ.get("NOODLE_SHOP_PROFILE"), "Run scripts/noodle_shop_smoke.mjs first")
class NoodleShopTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        data = json.loads(Path(os.environ["NOODLE_SHOP_PROFILE"]).read_text())
        self.fit = data["fit"]
        self.record = data["record"]
        for folder, records in (("world-models", [self.record]), ("service-models", [])):
            (self.root / folder).mkdir()
            (self.root / folder / "manifest.json").write_text(json.dumps({"files": records}))
        self.save(self.fit)

    def save(self, fit):
        (self.root / "native-buildings.json").write_text(json.dumps({
            "format": "second-live-native-buildings-v1",
            "village": {"shop-b": fit}, "service": {}
        }))

    def test_exact_native_obstacles_and_path_in_both_street_orientations(self):
        fit = load_native_buildings(self.root)["village"]["shop-b"]
        size = fit["size"]
        for side, cx in ((1, -80.), (-1, -50.)):
            with self.subTest(side=side):
                cz = -30.
                row = dict(id="shop-"+str(side), kind="shop", label="CAFE",
                           modelKey="shop-b", fit=fit, hp=100,
                           bounds=[[cx-size[0]/2,0.,cz-size[2]/2],size])
                village = VillageStructure(str(self.root / ("store-"+str(side)+".db")), [row])
                self.assertEqual(row["door"]["side"], side)
                solids = list(village.solids())
                self.assertEqual(len([p for p in solids if p.get("nativeInterior")]), 10)
                def blocked(x, z):
                    return any(prism_overlap([cx+side*z-.29,.135,cz-side*x-.29],
                                             [.58,1.66,.58], p) for p in solids)
                self.assertTrue(blocked(fit["entrance"]["x"],fit["entrance"]["z"]))
                row["door"]["open"] = True
                solids = list(village.solids())
                for i in range(33):
                    self.assertFalse(blocked(fit["entrance"]["x"],5.5-i*.05))
                for i in range(16):
                    self.assertFalse(blocked(fit["entrance"]["x"]+i*.05,3.84))
                for i in range(97):
                    self.assertFalse(blocked(1.35,3.84-i*.05))
                for x in (-1.6,-.8,0.,.8,1.6):
                    self.assertTrue(blocked(x,-1.54),"Original visible rear wall is solid")
                for x,z in ((0.,2.),(-1.7,2.),(.55,2.58),(1.6,4.45)):
                    self.assertTrue(blocked(x,z))
                # Destroyed plots must not retain invisible solid fixtures.
                village.burn_down(row["id"])
                self.assertFalse(list(village.solids()))

    def test_rejects_missing_or_misplaced_collision_geometry(self):
        for mutation in ("missing","duplicate","outside","name"):
            with self.subTest(mutation=mutation):
                fit = copy.deepcopy(self.fit)
                obstacles = fit["nativeObstacles"]
                if mutation == "missing": obstacles.pop()
                if mutation == "duplicate": obstacles[-1]["node"] = obstacles[0]["node"]
                if mutation == "outside": obstacles[0]["bounds"][0][2] = 45.
                if mutation == "name": obstacles[0]["node"] = "UnrelatedWall"
                self.save(fit)
                with self.assertRaises(ValueError):
                    load_native_buildings(self.root)
