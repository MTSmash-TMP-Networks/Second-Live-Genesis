"""Offline control-plane and world-draft primitives; no network or game integration.

All methods are for a trusted local authority process only, not public RPC.
A remote adapter must authenticate a node and bind its ID to its certificate.
"""
import json
import re
import sqlite3
import time
from contextlib import contextmanager, closing

ID = re.compile(r"[a-z0-9][a-z0-9-]{0,62}")
MODES = frozenset(("solo", "private", "mesh"))
TILE_KINDS = frozenset(("road", "path", "residential", "commercial", "park", "water", "service"))
ASSETS = {"residential": ("house-a", "house-b"), "commercial": ("shop-a", "shop-b")}
MAX_CHECKPOINT = 1024 * 1024


def identifier(value):
    if not isinstance(value, str) or not ID.fullmatch(value):
        raise ValueError("Invalid identifier")
    return value


def instance_mode(value="solo"):
    if not isinstance(value, str) or value not in MODES:
        raise ValueError("Invalid instance mode")
    return value


def validate_world(draft):
    """Strict v1 city-builder draft, data only; never installs or executes assets."""
    if not isinstance(draft, dict) or set(draft) != {"schema", "world", "name", "spawn", "tiles"}:
        raise ValueError("Invalid world fields")
    if type(draft["schema"]) is not int or draft["schema"] != 1:
        raise ValueError("Unsupported world schema")
    identifier(draft["world"])
    name = draft["name"]
    if not isinstance(name, str) or not name.strip() or len(name) > 80 or any(ord(c) < 32 for c in name):
        raise ValueError("Invalid world name")
    def cell(x, z):
        if any(type(n) is not int or not 0 <= n < 30 for n in (x, z)):
            raise ValueError("Cell outside 300 m world")
        return (x, z)
    spawn = draft["spawn"]
    if not isinstance(spawn, list) or len(spawn) != 2:
        raise ValueError("Invalid spawn")
    spawn = cell(*spawn)
    tiles = draft["tiles"]
    if not isinstance(tiles, list) or len(tiles) > 900:
        raise ValueError("Invalid tile budget")
    occupied = {}
    for tile in tiles:
        if not isinstance(tile, dict) or not {"x", "z", "kind"} <= set(tile) or set(tile) - {"x", "z", "kind", "asset", "rotation"}:
            raise ValueError("Invalid tile fields")
        key = cell(tile["x"], tile["z"])
        kind = tile["kind"]
        if not isinstance(kind, str) or kind not in TILE_KINDS or key in occupied:
            raise ValueError("Invalid or duplicate tile")
        if "asset" in tile and tile["asset"] not in ASSETS.get(kind, ()):
            raise ValueError("Unknown asset")
        rotation = tile.get("rotation", 0)
        if type(rotation) is not int or rotation not in (0, 90, 180, 270):
            raise ValueError("Invalid rotation")
        occupied[key] = kind
    if occupied.get(spawn) not in (None, "road", "path", "park"):
        raise ValueError("Spawn blocked")
    # Canonical ordering for hashing and reproducible previews.
    return {"schema": 1, "world": draft["world"], "name": name.strip(),
            "spawn": list(spawn), "tiles": [dict(t) for t in sorted(tiles, key=lambda t: (t["z"], t["x"]))]}


class Authority:
    """Single-writer SQLite prototype. Never share this DB across machines.

    A monotonically increasing region epoch fences stale writers after takeover.
    Checkpoints are opaque bytes, not yet actual simulation state.
    """
    def __init__(self, path, clock=time.time):
        self.path = str(path)
        self.clock = clock
        with closing(sqlite3.connect(self.path)) as db, db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS nodes(
                    id TEXT PRIMARY KEY, approved INTEGER NOT NULL CHECK(approved IN (0,1)));
                CREATE TABLE IF NOT EXISTS regions(
                    world TEXT NOT NULL, region TEXT NOT NULL, holder TEXT NOT NULL,
                    epoch INTEGER NOT NULL, expires REAL NOT NULL, checkpoint BLOB,
                    PRIMARY KEY(world,region));
            """)

    @contextmanager
    def transaction(self):
        with closing(sqlite3.connect(self.path, timeout=5)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            yield db

    def approve(self, node):
        identifier(node)
        with self.transaction() as db:
            db.execute("INSERT INTO nodes VALUES(?,1) ON CONFLICT(id) DO UPDATE SET approved=1", (node,))

    def revoke(self, node):
        identifier(node)
        with self.transaction() as db:
            db.execute("INSERT INTO nodes VALUES(?,0) ON CONFLICT(id) DO UPDATE SET approved=0", (node,))
            db.execute("UPDATE regions SET expires=0 WHERE holder=?", (node,))

    @staticmethod
    def _approved(db, node):
        row = db.execute("SELECT approved FROM nodes WHERE id=?", (node,)).fetchone()
        return row == (1,)

    def acquire(self, world, region, node, ttl=10):
        for value in (world, region, node):
            identifier(value)
        if type(ttl) is not int or not 1 <= ttl <= 30:
            raise ValueError("Invalid lease TTL")
        with self.transaction() as db:
            now = self.clock()
            if not self._approved(db, node):
                raise PermissionError("Node not approved")
            row = db.execute("SELECT holder,epoch,expires FROM regions WHERE world=? AND region=?", (world,region)).fetchone()
            if row and row[2] > now:
                raise RuntimeError("Region already leased")
            epoch = row[1]+1 if row else 1
            db.execute("""INSERT INTO regions(world,region,holder,epoch,expires) VALUES(?,?,?,?,?)
                ON CONFLICT(world,region) DO UPDATE SET holder=excluded.holder,
                epoch=excluded.epoch,expires=excluded.expires""", (world,region,node,epoch,now+ttl))
            return epoch

    def _live(self, db, world, region, node, epoch, now):
        for value in (world, region, node):
            identifier(value)
        if type(epoch) is not int or epoch < 1:
            return False
        return self._approved(db, node) and db.execute(
            "SELECT 1 FROM regions WHERE world=? AND region=? AND holder=? AND epoch=? AND expires>?",
            (world,region,node,epoch,now)).fetchone() == (1,)

    def renew(self, world, region, node, epoch, ttl=10):
        if type(ttl) is not int or not 1 <= ttl <= 30:
            raise ValueError("Invalid lease TTL")
        with self.transaction() as db:
            now = self.clock()
            if not self._live(db,world,region,node,epoch,now):
                raise PermissionError("Stale lease")
            db.execute("UPDATE regions SET expires=? WHERE world=? AND region=?", (now+ttl,world,region))

    def checkpoint(self, world, region, node, epoch, payload):
        if not isinstance(payload, bytes) or len(payload) > MAX_CHECKPOINT:
            raise ValueError("Invalid checkpoint")
        with self.transaction() as db:
            if not self._live(db,world,region,node,epoch,self.clock()):
                raise PermissionError("Stale lease")
            db.execute("UPDATE regions SET checkpoint=? WHERE world=? AND region=?", (payload,world,region))

    def restore(self, world, region, node, epoch):
        with self.transaction() as db:
            if not self._live(db,world,region,node,epoch,self.clock()):
                raise PermissionError("Stale lease")
            return db.execute("SELECT checkpoint FROM regions WHERE world=? AND region=?", (world,region)).fetchone()[0]
