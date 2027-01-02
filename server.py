#!/usr/bin/env python3
"""Second Live game host; historical capture APIs are disabled in production."""
from __future__ import annotations

import base64
import io
import ipaddress
import binascii
import hashlib
import gzip
import gc
import time
from contextlib import closing, contextmanager, ExitStack
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import math
import mimetypes
import os
from pathlib import Path
import re
import secrets
import socket
import stat
import struct
import sys
import sqlite3
import threading
from urllib.parse import unquote, urlsplit, parse_qs
import uuid
from updater_api import UpdateBridge
import wall_damage
from http.cookies import SimpleCookie, CookieError
from world_capture import CaptureStore, CaptureError
from tactical_ops import TacticalOps
from hotel_lobby import HotelLobby, FacadeDirectory, LEASE as LOBBY_LEASE
from game_accounts import AccountStore, SESSION_TTL
from room_models import RoomModelStore, MAX_FILE as MAX_MODEL_FILE
from free_world import FreeWorld, L as FREE_LAYOUT
from village_maintenance import NavigationWorkers, available_cpu_count, configured_navigation_workers
from village_assets import VillageAssetStore, MAX_ZIP as MAX_VILLAGE_ZIP
from village_structure import load_native_buildings
from world_socket import WorldSocket, SocketProtocolError, accept_key, MAX_MESSAGE as MAX_WORLD_MESSAGE
from world_sync import WorldSyncChannel, WorldInterest

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
HOTEL_LAYOUT = json.loads((WEB / 'engine' / 'hotel_layout.json').read_text('utf-8'))
MAX_BODY = 9 * 1024 * 1024
MAX_IMAGE = 6 * 1024 * 1024
ID_RE = re.compile(r"^[0-9a-f]{32}$")
SAFE_FILES = {"/device-access.js":"device-access.js","/audio.js":"audio.js","/capture.js":"capture.js", "/capture-quality.js":"capture-quality.js", "/capture-flow.js":"capture-flow.js", "/capture.css":"capture.css", "/engine/capture-view.bundle.js":"engine/capture-view.bundle.js", "/updater.js": "updater.js", **{f"/assets/{n}.jpg": f"assets/{n}.jpg" for n in ("wood", "wall", "fabric")},"/scanner.html": "scanner.html", "/panorama.html":"panorama.html", "/panorama.js":"panorama.js", "/panorama-flow.js":"panorama-flow.js", "/panorama.css":"panorama.css", "/game.js": "game.js", "/world-preload.js": "world-preload.js", "/favicon.ico": "favicon.ico", "/free-world-transport.js":"free-world-transport.js", "/free-world-worker.js":"free-world-worker.js", "/bootstrap.js": "bootstrap.js", "/engine/renderer.bundle.js": "engine/renderer.bundle.js", "/assets/avatars/LICENSE.txt": "assets/avatars/LICENSE.txt", "/engine/THREE-LICENSE.txt": "engine/THREE-LICENSE.txt", "/engine/RAPIER-LICENSE.txt": "engine/RAPIER-LICENSE.txt", "/game.css": "game.css", "/": "index.html", "/index.html": "index.html", "/app.js": "app.js", "/style.css": "style.css", "/manifest.webmanifest": "manifest.webmanifest", "/icon.svg": "icon.svg"}
SAFE_FILES.update({f'/{name}': name for name in (
    'world-sync.js', 'world-socket.js', 'asset-cache.js', 'asset-cache-worker.js',
    'engine/rocketbox_manifest.json', 'engine/player_avatar_manifest.json', 'engine/vehicle-physics-worker.bundle.js', 'engine/npc-gait-worker.bundle.js',
    'engine/basis/basis_transcoder.js', 'engine/basis/basis_transcoder.wasm',
)})

# Archive-only routes: never serve scanner assets in the normal game.
LEGACY_SCAN_FILES = frozenset((
    '/device-access.js','/capture.js','/capture-quality.js','/capture-flow.js','/capture.css',
    '/engine/capture-view.bundle.js','/scanner.html','/panorama.html','/panorama.js',
    '/panorama-flow.js','/panorama.css','/app.js','/style.css',
))

def hotel_tv_config(video_id,media_url=None,screen=None):
    """Operator-only media configuration; no fetching or proxying on the host."""
    value=video_id.strip() if isinstance(video_id,str) else ''
    result={'youtubeVideoId':value if re.fullmatch(r'[A-Za-z0-9_-]{11}',value) else None,
            'channel':'ntv Nachrichten','directMedia':None,'screen':None,'mediaOrigin':None}
    # A direct video source must be rights-cleared, browser-playable and CORS
    # enabled. Require an explicit measured screen rectangle in model-local m.
    try:
        if not isinstance(media_url,str) or len(media_url)>2048 or any(ord(x)<33 or ord(x)>126 for x in media_url):return result
        u=urlsplit(media_url)
        if u.scheme!='https' or not u.hostname or not re.fullmatch(r'[a-zA-Z0-9.-]+',u.hostname) or u.username or u.password or u.fragment:return result
        port=u.port
        if port is not None and not 1<=port<=65535:return result
        origin='https://'+u.hostname+((':'+str(port)) if port and port!=443 else '')
        if u.netloc.lower() not in (origin.removeprefix('https://'),u.hostname+':443'):return result
        if not screen:
            result.update(directMedia=media_url,mediaOrigin=origin,autoScreen=True)
            return result
        rect=json.loads(screen)
        if not isinstance(rect,list) or len(rect)!=6 or not all(type(v) in (float,int) and math.isfinite(v) for v in rect):return result
        x,y,z,w,h,yaw=rect
        if not (-.85<=x<=.85 and 0<=y<=1.4 and -.3<=z<=.3 and .15<=w<=1.6 and .1<=h<=1.2 and abs(yaw)<=2*math.pi):return result
        result.update(directMedia=media_url,screen=rect,mediaOrigin=origin)
    except (ValueError,TypeError,OverflowError):
        pass
    return result


# Low-bitrate public-domain NASA footage; progressive video, not a live news feed.
DEFAULT_TV_MEDIA='https://upload.wikimedia.org/wikipedia/commons/transcoded/e/e6/Look_Back_at_Earth_with_NASA_Astronaut_Andrew_Morgan.webm/Look_Back_at_Earth_with_NASA_Astronaut_Andrew_Morgan.webm.240p.vp9.webm'

def configured_hotel_tv():
    video_id=os.environ.get('SECOND_LIVE_TV_YOUTUBE_ID')
    media=os.environ.get('SECOND_LIVE_TV_MEDIA_URL')
    screen=os.environ.get('SECOND_LIVE_TV_SCREEN')
    config=hotel_tv_config(video_id,media,screen)
    if not media:
        config.update(directMedia=DEFAULT_TV_MEDIA,mediaOrigin='https://upload.wikimedia.org',
                      autoScreen=True,loop=True,channel='NASA - Erde aus dem All (Aufzeichnung)')
    return config


def clean_location(value):
    if value is None:
        return None
    if not isinstance(value, dict):
        raise ValueError("Standort muss ein Objekt sein")
    try:
        lat, lon = float(value["lat"]), float(value["lon"])
        accuracy = float(value.get("accuracy", 0))
    except (ValueError, TypeError, KeyError) as exc:
        raise ValueError("Standort enthaelt ungueltige Werte") from exc
    if not all(math.isfinite(n) for n in (lat, lon, accuracy)) or not (-90 <= lat <= 90 and -180 <= lon <= 180 and 0 <= accuracy <= 100000):
        raise ValueError("Standort ausserhalb des gueltigen Bereichs")
    return {"lat": round(lat, 8), "lon": round(lon, 8), "accuracy": round(accuracy, 2)}


class ScanStore:
    def __init__(self, path: Path):
        self.path = Path(path)
        self.path.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()

    def list(self):
        with self.lock:
            items = []
            for path in self.path.glob("*.json"):
                if not ID_RE.fullmatch(path.stem):
                    continue
                try:
                    row = json.loads(path.read_text("utf-8"))
                    if row.get("id") == path.stem:
                        items.append(row)
                except (json.JSONDecodeError, OSError):
                    continue
            return sorted(items, key=lambda item: item["created_at"], reverse=True)

    def add(self, data):
        if not isinstance(data, dict):
            raise ValueError("JSON-Objekt erwartet")
        encoded = data.get("photo", "")
        if not isinstance(encoded, str) or not encoded.startswith("data:image/jpeg;base64,"):
            raise ValueError("JPEG Foto als data:image/jpeg;base64,... erwartet")
        try:
            image = base64.b64decode(encoded.partition(",")[2], validate=True)
        except (binascii.Error, ValueError) as exc:
            raise ValueError("Ungueltige Foto-Kodierung") from exc
        if len(image) < 16 or len(image) > MAX_IMAGE or not (image.startswith(b"\xff\xd8\xff") and image.endswith(b"\xff\xd9")):
            raise ValueError("Foto muss ein JPEG mit maximal 6 MB sein")
        label = str(data.get("title") or "Neuer Scan").strip()[:80]
        if not label:
            label = "Neuer Scan"
        location = clean_location(data.get("location"))
        session = str(data.get("session_id") or "")[:64]
        if not re.fullmatch(r"[A-Za-z0-9_-]{0,64}", session):
            raise ValueError("Ungueltige Aufnahmegruppe")
        scan_id = uuid.uuid4().hex
        record = {
            "id": scan_id, "title": label, "session_id": session,
            "created_at": datetime.now(timezone.utc).isoformat(),
            "location": location, "image_url": f"/media/{scan_id}.jpg",
            "bytes": len(image),
        }
        with self.lock:
            image_path = self.path / f"{scan_id}.jpg"
            meta_path = self.path / f"{scan_id}.json"
            image_path.write_bytes(image)
            try:
                meta_path.write_text(json.dumps(record, ensure_ascii=False), "utf-8")
            except Exception:
                image_path.unlink(missing_ok=True)
                raise
        return record

    def remove(self, scan_id):
        if not ID_RE.fullmatch(scan_id):
            return False
        with self.lock:
            meta = self.path / (scan_id + ".json")
            if not meta.exists():
                return False
            meta.unlink()
            (self.path / (scan_id + ".jpg")).unlink(missing_ok=True)
        return True

    def world(self):
        scans = self.list()
        gps = [s for s in scans if s.get("location")]
        # Earliest geotagged photo fixes the current local world origin.
        origin = gps[-1]["location"] if gps else None
        items = []
        for i, scan in enumerate(reversed(scans)):
            location = scan.get("location")
            if location and origin:
                lat0 = math.radians(origin["lat"])
                x = (location["lon"] - origin["lon"]) * 111320 * math.cos(lat0)
                z = -(location["lat"] - origin["lat"]) * 111320
                in_area = abs(x) <= 200 and abs(z) <= 200
            else:
                # Explicit synthetic placement for non-GPS sample photos.
                x, z, in_area = (i % 5 - 2) * 7, -(i // 5) * 7 - 12, True
            if in_area:
                items.append({
                    "id": scan["id"], "title": scan["title"],
                    "image_url": scan["image_url"], "x": round(x, 2),
                    "y": 2.4, "z": round(z, 2), "has_gps": location is not None,
                    "accuracy": location["accuracy"] if location else None,
                })
        return {"version": 1, "origin": origin, "total_scans": len(scans), "loaded_scans": len(items), "radius_m": 200, "items": items}


class GameStore:
    SURFACES = frozenset(f"surface_{i}" for i in range(11)) | {"surface_bed", "surface_nightstand", "surface_lamp", "surface_rug", "surface_wardrobe", "surface_trim_w", "surface_trim_e", "surface_trim_s", "surface_trim_nw", "surface_trim_ne", "surface_crown_w", "surface_crown_e", "surface_crown_n", "surface_crown_s", "surface_outlet", "surface_switch", "surface_doortrim", "surface_radiator", "surface_picture", "surface_windowframe", "surface_curtain_l", "surface_curtain_r", "surface_curtainrod", "surface_ceilinglamp"}
    DECOR = SURFACES - frozenset(wall_damage.WALLS)
    MARK_LIMIT = 64
    TOTAL_MARK_LIMIT = 384
    CLUSTER_DISTANCE = 0.28
    CLUSTER_NORMAL_DOT = 0.82
    MAX_SEVERITY = 6
    # Abstract game balance, not real weapon specifications.
    # Object HP, wall/decor stage, mark severity.
    WEAPON_DAMAGE = {"pistol": (25, 1, 1), "m16": (40, 2, 2), "rifle": (90, 4, 4)}

    @staticmethod
    def clean_mark(value):
        if not isinstance(value, dict) or set(value) != {"point", "normal"}:
            raise ValueError("Ungueltige Treffermarkierung")
        def vector(name):
            v = value[name]
            if not isinstance(v, list) or len(v) != 3 or any(type(x) not in (int,float) or abs(x)>12 or not math.isfinite(x) for x in v):
                raise ValueError("Ungueltige Treffermarkierung")
            return v
        p, n = vector("point"), vector("normal")
        length = math.sqrt(sum(x*x for x in n))
        if not .95 <= length <= 1.05: raise ValueError("Ungueltige Oberflaechennormale")
        return [round(x,5) for x in p], [round(x/length,5) for x in n]

    def add_mark(self, db, target, mark, strength=1):
        p,n = self.clean_mark(mark)
        if target in self.SURFACES:
            best = None
            for mid, point_json, normal_json, severity in db.execute(
                "SELECT id,point,normal,severity FROM impact_marks WHERE target=?", (target,)
            ):
                try:
                    point = json.loads(point_json)
                    normal = json.loads(normal_json)
                    severity = max(1, int(severity or 1))
                except (TypeError, ValueError, json.JSONDecodeError):
                    continue
                if len(point) != 3 or len(normal) != 3:
                    continue
                dot = sum(a*b for a,b in zip(normal,n))
                dist = math.sqrt(sum((a-b)**2 for a,b in zip(point,p)))
                if dot < self.CLUSTER_NORMAL_DOT or dist > self.CLUSTER_DISTANCE:
                    continue
                score = dist - dot * 0.05
                if best is None or score < best[0]:
                    best = (score, mid, point, normal, severity)
            if best is not None:
                _, mid, point, normal, severity = best
                weight = min(4, severity)
                point = [round((point[i]*weight + p[i])/(weight + 1), 5) for i in range(3)]
                blended = [normal[i]*weight + n[i] for i in range(3)]
                length = math.sqrt(sum(x*x for x in blended)) or 1.0
                normal = [round(x/length, 5) for x in blended]
                severity = min(self.MAX_SEVERITY, severity + strength)
                db.execute(
                    "UPDATE impact_marks SET point=?, normal=?, severity=? WHERE id=?",
                    (json.dumps(point), json.dumps(normal), severity, mid),
                )
                return True
        if (db.execute("SELECT count(*) FROM impact_marks WHERE target=?", (target,)).fetchone()[0] >= self.MARK_LIMIT
                or db.execute("SELECT count(*) FROM impact_marks").fetchone()[0] >= self.TOTAL_MARK_LIMIT):
            return False # preserve existing damage instead of evicting old marks
        db.execute("INSERT INTO impact_marks(target,point,normal,severity) VALUES (?,?,?,?)", (target,json.dumps(p),json.dumps(n),min(self.MAX_SEVERITY,strength)))
        return True

    MAX_HP = {k:v['max'] for k,v in HOTEL_LAYOUT.items() if 'max' in v and not v.get('decor')}
    MOVABLE = {k:(tuple(v['p']),tuple(v['s'])) for k,v in HOTEL_LAYOUT.items() if 'max' in v and k!='window' and not v.get('decor')}
    MOVABLE_DECOR = {k:(tuple(v['p']),tuple(v['s'])) for k,v in HOTEL_LAYOUT.items() if v.get('decor')}
    @staticmethod
    def turned_size(size, rotation):
        return (size[2],size[1],size[0]) if rotation in (90,270) else size

    @classmethod
    def placement(cls, db, oid, position, rotation=0):
        movable={**cls.MOVABLE,**cls.MOVABLE_DECOR}
        if not isinstance(oid,str) or oid not in movable:
            raise ValueError("Gegenstand nicht bewegbar")
        hp=dict(db.execute("SELECT id,hp FROM objects"))
        decor=dict(db.execute("SELECT target,stage FROM decor_damage"))
        def alive(k):
            return decor.get(k,0)<wall_damage.REMOVED if k in cls.MOVABLE_DECOR else hp.get(k,0)>0
        if not alive(oid):
            raise ValueError("Gegenstand nicht bewegbar")
        if type(rotation) is not int or rotation not in (0,90,180,270):
            raise ValueError("Ungueltige Drehung")
        if not isinstance(position,list) or len(position)!=3 or any(type(v) not in (int,float) or abs(v)>10 or not math.isfinite(v) for v in position):
            raise ValueError("Ungueltige Position")
        size=cls.turned_size(movable[oid][1],rotation); p=[round(v,4) for v in position]
        # Upright placement; use the rotated footprint for boundaries and floor support.
        if abs(p[0])+size[0]/2>4.84001 or abs(p[2])+size[2]/2>4.84001 or min(abs(p[1]-size[1]/2),abs(p[1]-size[1]/2+1.35))>.015:
            raise ValueError("Position ausserhalb der Raumflaeche")
        floor=wall_damage.WALLS['surface_0']
        removed={(c,r) for c,r in db.execute("SELECT col,row FROM wall_cells WHERE target='surface_0' AND stage>=?",(wall_damage.REMOVED,))}
        lower=p[1]<size[1]/2-.5
        for u,v in ((-1,-1),(-1,1),(1,-1),(1,1),(0,0)):
            x=p[0]+u*size[0]*.45-floor['p'][0];z=p[2]+v*size[2]*.45-floor['p'][2]
            missing=bool(removed) and wall_damage.nearest(floor,x,z) in removed
            if missing!=lower:raise ValueError("Stellplatz nicht durchgehend begehbar")
        saved={k:json.loads(v) for k,v in db.execute("SELECT id,position FROM placements")}
        angles=dict(db.execute("SELECT id,rotation FROM placement_rotations"))
        def overlaps(q,t):return all(abs(p[i]-q[i])<(size[i]+t[i])/2-.015 for i in range(3))
        for k,(q,t) in movable.items():
            # Thin rugs can lie beneath furniture; neither blocks the other's footprint.
            if oid!='surface_rug' and k!='surface_rug' and k!=oid and alive(k) and overlaps(saved.get(k,q),cls.turned_size(t,angles.get(k,0))):
                raise ValueError("Stellplatz belegt")
        if oid!='surface_rug' and decor.get('surface_nightstand',0)<wall_damage.REMOVED and overlaps(HOTEL_LAYOUT['nightstand']['p'],HOTEL_LAYOUT['nightstand']['s']):
            raise ValueError("Stellplatz belegt")
        radiator=HOTEL_LAYOUT['surface_radiator']
        if oid!='surface_rug' and decor.get('surface_radiator',0)<wall_damage.REMOVED and overlaps(radiator['p'],radiator['s']):
            raise ValueError("Stellplatz belegt")
        db.execute("INSERT INTO placements VALUES (?,?) ON CONFLICT(id) DO UPDATE SET position=excluded.position",(oid,json.dumps(p)))
        db.execute("INSERT INTO placement_rotations VALUES (?,?) ON CONFLICT(id) DO UPDATE SET rotation=excluded.rotation",(oid,rotation))
    def __init__(self, path):
        self.path = path / "world.sqlite3"
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute('PRAGMA journal_mode=WAL')
            db.execute("CREATE TABLE IF NOT EXISTS objects (id TEXT PRIMARY KEY, hp INTEGER NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS progress (id INTEGER PRIMARY KEY CHECK(id=1), unlocked INTEGER NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS impact_marks (id INTEGER PRIMARY KEY AUTOINCREMENT, target TEXT NOT NULL, point TEXT NOT NULL, normal TEXT NOT NULL, severity INTEGER NOT NULL DEFAULT 1)")
            if 'severity' not in {row[1] for row in db.execute("PRAGMA table_info(impact_marks)")}:
                db.execute("ALTER TABLE impact_marks ADD COLUMN severity INTEGER NOT NULL DEFAULT 1")
            db.execute("CREATE INDEX IF NOT EXISTS impact_target ON impact_marks(target)")
            wall_damage.create_schema(db)
            db.execute("CREATE TABLE IF NOT EXISTS room_settings (id INTEGER PRIMARY KEY CHECK(id=1), lights_on INTEGER NOT NULL)")
            db.execute("INSERT OR IGNORE INTO room_settings VALUES (1,1)")
            # Separate additive table: older binaries still understand room_settings.
            db.execute("CREATE TABLE IF NOT EXISTS curtain_settings (id INTEGER PRIMARY KEY CHECK(id=1), closed INTEGER NOT NULL DEFAULT 0 CHECK(closed IN (0,1)))")
            db.execute("INSERT OR IGNORE INTO curtain_settings VALUES (1,0)")
            db.execute("CREATE TABLE IF NOT EXISTS window_settings (id INTEGER PRIMARY KEY CHECK(id=1), opened INTEGER NOT NULL DEFAULT 0 CHECK(opened IN (0,1)))")
            db.execute("INSERT OR IGNORE INTO window_settings VALUES (1,0)")
            db.execute("CREATE TABLE IF NOT EXISTS placements (id TEXT PRIMARY KEY, position TEXT NOT NULL)")
            db.execute("CREATE TABLE IF NOT EXISTS placement_rotations (id TEXT PRIMARY KEY, rotation INTEGER NOT NULL DEFAULT 0 CHECK(rotation IN (0,90,180,270)))")
            db.execute("INSERT OR IGNORE INTO progress VALUES (1,0)")
            new_tv=db.execute("SELECT 1 FROM objects WHERE id='tv_stand'").fetchone() is None
            db.executemany("INSERT OR IGNORE INTO objects VALUES (?,?)", self.MAX_HP.items())
            if new_tv:
                slot=HOTEL_LAYOUT['tv_stand'];height=slot['s'][1]/2
                candidates=[(slot['p'],0)]
                candidates.extend(([x,height,z],angle) for x,z,angle in (
                    (1.12,3.8,0),(1.2,2.8,0),(1.8,1.7,0),(4.5,1.6,90),(-4.5,1.4,270)))
                candidates.extend(([x*.5,height,z*.5],angle) for z in range(-8,9) for x in range(-8,9) for angle in (0,90))
                for pos,angle in candidates:
                    try:self.placement(db,'tv_stand',pos,angle)
                    except ValueError:continue
                    if pos==slot['p'] and angle==0:
                        db.execute("DELETE FROM placements WHERE id='tv_stand'")
                        db.execute("DELETE FROM placement_rotations WHERE id='tv_stand'")
                    break
                else:
                    # Preserve existing items when a legacy room has no
                    # valid floor position. Owner can reset layout and repair.
                    db.execute("UPDATE objects SET hp=0 WHERE id='tv_stand'")
    def state(self):
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("BEGIN")
            return {"lights_on": bool(db.execute("SELECT lights_on FROM room_settings WHERE id=1").fetchone()[0]), "curtains_closed": bool(db.execute("SELECT closed FROM curtain_settings WHERE id=1").fetchone()[0]), "window_open": bool(db.execute("SELECT opened FROM window_settings WHERE id=1").fetchone()[0]), "placements": {k:json.loads(v) for k,v in db.execute("SELECT id,position FROM placements")}, "rotations": dict(db.execute("SELECT id,rotation FROM placement_rotations")), "objects": dict(db.execute("SELECT id,hp FROM objects")), "unlocked": bool(db.execute("SELECT unlocked FROM progress WHERE id=1").fetchone()[0]), "walls": wall_damage.state(db), "decor": dict(db.execute("SELECT target,stage FROM decor_damage")), "marks": [{"id":i,"target":t,"point":json.loads(p),"normal":json.loads(n),"severity":max(1,int(s or 1))} for i,t,p,n,s in db.execute("SELECT id,target,point,normal,severity FROM impact_marks ORDER BY id")]}
    def action(self, data, scans):
        if not isinstance(data, dict): raise ValueError("JSON object required")
        op = data.get("action")
        object_damage, stage_damage, mark_strength = self.WEAPON_DAMAGE["pistol"]
        if op in ("hit", "damage_wall", "damage_decor", "mark_surface"):
            weapon = data.get("weapon", "pistol")
            if not isinstance(weapon, str) or weapon not in self.WEAPON_DAMAGE:
                raise ValueError("Unbekannte Spielwaffe")
            # Damage values are defined by the server. Legacy clients retain original behavior.
            object_damage, stage_damage, mark_strength = self.WEAPON_DAMAGE[weapon]
        mark_saved = None
        wall_result = None
        decor_result = None
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            if op == "unlock":
                if len(scans.list()) < 3: raise ValueError("Mindestens drei Fotos erforderlich")
                db.execute("UPDATE progress SET unlocked=1 WHERE id=1")
            elif op == "toggle_light":
                if data.get("id")!="surface_switch":raise ValueError("Unbekannter Lichtschalter")
                row=db.execute("SELECT stage FROM decor_damage WHERE target='surface_switch'").fetchone()
                if row and row[0]>=wall_damage.REMOVED:raise ValueError("Lichtschalter zerstoert; zuerst reparieren")
                db.execute("UPDATE room_settings SET lights_on=1-lights_on WHERE id=1")
            elif op == "toggle_window":
                if data.get("id")!="window":raise ValueError("Unbekanntes Fenster")
                hp=db.execute("SELECT hp FROM objects WHERE id='window'").fetchone()
                if not hp or hp[0]<=0:raise ValueError("Fenster zuerst reparieren")
                db.execute("UPDATE window_settings SET opened=1-opened WHERE id=1")
            elif op == "toggle_curtains":
                if data.get("id") not in ("surface_curtain_l","surface_curtain_r","surface_curtainrod","surface_windowframe","window"):
                    raise ValueError("Unbekannter Vorhang")
                damage=dict(db.execute("SELECT target,stage FROM decor_damage WHERE target IN ('surface_curtain_l','surface_curtain_r','surface_curtainrod')"))
                if damage.get("surface_curtainrod",0)>=wall_damage.REMOVED or all(damage.get(k,0)>=wall_damage.REMOVED for k in ("surface_curtain_l","surface_curtain_r")):
                    raise ValueError("Vorhaenge oder Vorhangstange zuerst reparieren")
                db.execute("UPDATE curtain_settings SET closed=1-closed WHERE id=1")
            elif op == "place_object":
                self.placement(db,data.get("id"),data.get("position"),data.get("rotation",0))
            elif op == "reset_hotel_layout":
                # Explicit opt-in: restore furniture positions only; no damage or progress reset.
                if data.get('confirm') is not True:raise ValueError('Bestaetigung erforderlich')
                ids=tuple({**self.MOVABLE,**self.MOVABLE_DECOR})
                db.executemany('DELETE FROM placements WHERE id=?',[(x,) for x in ids])
                db.executemany('DELETE FROM placement_rotations WHERE id=?',[(x,) for x in ids])
            elif op in ("hit", "repair"):
                oid = data.get("id")
                if not isinstance(oid,str) or oid not in self.MAX_HP: raise ValueError("Unbekanntes Objekt")
                if op == "hit":
                    if "mark" in data:
                        self.clean_mark(data["mark"])
                        if db.execute("SELECT hp FROM objects WHERE id=?", (oid,)).fetchone()[0] > 0:
                            mark_saved = self.add_mark(db,oid,data["mark"],mark_strength)
                    db.execute("UPDATE objects SET hp=max(0,hp-?) WHERE id=?", (object_damage,oid))
                else:
                    db.execute("UPDATE objects SET hp=? WHERE id=?", (self.MAX_HP[oid],oid))
                    db.execute("DELETE FROM impact_marks WHERE target=?", (oid,))
            elif op == "damage_wall":
                oid = data.get("id")
                if not isinstance(oid,str) or oid not in wall_damage.WALLS: raise ValueError("Unbekannte Spielwand")
                point,normal=self.clean_mark(data.get("mark"))
                wall_result=wall_damage.damage(db,oid,point,normal,stage_damage)
                if wall_result["changed"]:
                    mark_saved=self.add_mark(db,oid,data["mark"],mark_strength)
            elif op == "damage_decor":
                oid = data.get("id")
                if not isinstance(oid,str) or oid not in self.DECOR: raise ValueError("Unbekannte Einrichtung")
                self.clean_mark(data.get("mark"))
                row=db.execute("SELECT stage FROM decor_damage WHERE target=?",(oid,)).fetchone()
                old=row[0] if row else 0
                stage=min(wall_damage.REMOVED,old+stage_damage)
                if stage!=old:
                    db.execute("INSERT INTO decor_damage VALUES (?,?) ON CONFLICT(target) DO UPDATE SET stage=excluded.stage",(oid,stage))
                    mark_saved=self.add_mark(db,oid,data["mark"],mark_strength)
                decor_result={"target":oid,"stage":stage,"changed":stage!=old}
            elif op in ("mark_surface", "repair_surface"):
                oid = data.get("id")
                if not isinstance(oid,str) or oid not in self.SURFACES: raise ValueError("Unbekannte Raumoberflaeche")
                if op == "mark_surface": mark_saved = self.add_mark(db,oid,data.get("mark"),mark_strength)
                else:
                    db.execute("DELETE FROM impact_marks WHERE target=?", (oid,))
                    db.execute("DELETE FROM wall_cells WHERE target=?", (oid,))
                    db.execute("DELETE FROM decor_damage WHERE target=?", (oid,))
            else: raise ValueError("Unbekannte Aktion")
        result = self.state()
        if wall_result is not None: result["wall_result"] = wall_result
        if decor_result is not None: result["decor_result"] = decor_result
        if mark_saved is not None: result["mark_saved"] = mark_saved
        return result


class PersonalSessionRequired(CaptureError):
    def __init__(self, message='Persoenliche Sitzung abgelaufen oder fehlt. Bitte erneut anmelden.'):
        super().__init__(message,401)

def capture_error_body(exc):
    result={'error':str(exc)}
    if isinstance(exc,PersonalSessionRequired):result['code']='session_required'
    return result


@contextmanager
def open_grass_field(path):
    """Keep the same validated descriptor through hashing and transmission."""
    with ExitStack() as opened:
        source = None
        try:
            directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            opened.callback(os.close, directory)
            fd = os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
            opened.callback(os.close, fd)
            info = os.fstat(fd)
            limit = 4 * 1024 * 1024
            if stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and 256 < info.st_size <= 256 + 2 * limit:
                # SLGRASS1 contains 240 bytes of geometry after the header.
                magic, jpg, png = struct.unpack('<8sII', os.pread(fd, 16, 0))
                if (magic == b'SLGRASS1' and 3 <= jpg <= limit and 8 <= png <= limit
                        and 256 + jpg + png == info.st_size
                        and os.pread(fd, 3, 256) == b'\xff\xd8\xff'
                        and os.pread(fd, 8, 256 + jpg) == b'\x89PNG\r\n\x1a\n'):
                    source = opened.enter_context(os.fdopen(fd, 'rb', closefd=False))
        except (OSError, struct.error, AttributeError, NotImplementedError):
            # Missing/invalid pack or no safe no-follow support on this host.
            pass
        yield source


def make_handler(store: ScanStore, token: str, updater=None, guest_game=False, world_capture=False, legacy_capture=False, navigation_workers=None):
    updater = updater or UpdateBridge(None, "")
    game = GameStore(store.path) # preserve the original legacy world unchanged in personal mode
    capture = CaptureStore(store.path) if world_capture else None
    accounts = AccountStore(capture,os.getenv('SECOND_LIVE_UPDATE_ADMIN_EMAIL','')) if capture and not legacy_capture else None
    lobby = HotelLobby() if accounts else None
    tactical = TacticalOps() if accounts else None
    facades = FacadeDirectory(accounts) if accounts else None
    room_models = RoomModelStore(store.path) if accounts else None
    native_buildings=load_native_buildings(WEB/'assets'/'polyhaven') if accounts else {}
    free_world = FreeWorld(store.path,damage_profiles=GameStore.WEAPON_DAMAGE,model_library=room_models,native_buildings=native_buildings) if accounts else None
    if free_world is not None:
        free_world.navigation_workers=navigation_workers
        free_world.village.navigation_workers=navigation_workers
    village_assets = VillageAssetStore(store.path, WEB / 'assets' / 'village')
    grass_field = store.path / 'world-grass' / 'grass-field.bin'
    world_transition = threading.RLock()
    asset_etags = {}
    asset_etag_lock = threading.Lock()
    world_sockets = set()
    world_sockets_lock = threading.Lock()
    world_socket_slots = threading.BoundedSemaphore(64)
    # Browser-side driving stalls happen outside the Python simulation. Keep a
    # compact, bounded diagnostic stream in both Docker stdout and the data
    # volume so a real play session can be inspected afterwards.
    client_perf_path = store.path / 'client-performance.log'
    client_perf_lock = threading.Lock()
    client_perf_keys = {
        'session','seq','kind','clientAt','frameMs','rawMs','trafficMs','actorsMs',
        'skyMs','renderMs','mapMs','fps','profile','frameLimit','frameSkipped',
        'frameMode','effectiveRate','focused','playing','hidden','previousFrameMs',
        'previousSubmitMs','shadowPass','previousShadowPass','textureDelta','geometryDelta',
        'drawSources','drawSourcesAgeMs','hospitalBatchedDraws','villageBatchedDraws','offscreenActors',
        'gpuStatus','gpuMs','gpuPeakMs','gpuShadowPeakMs','gpuMainPeakMs','gpuSamples',
        'gpuOver50','gpuDropped','gpuAgeMs','gpuDisjoint','gpuPending',
        'npcPaletteUploads','npcPaletteReuses','npcPaletteBytesAvoided',
        'clientSnapshotApplyMs','clientSnapshotApplyPeakMs','clientSnapshotApplyAgeMs',
        'collisionIndexBuilds','collisionEpoch','vehicleLoads','longTaskSupported',
        'vehicle','speedKph','throttle','steer','handbrake','hp','condition',
        'impactSeq','blocked','nearCars','nearNpcs','activeCars','activeNpcs',
        'drawCalls','triangles','textures','geometries','submitMs','physicsWorkerMs',
        'physicsSweeps','physicsExact','predictionMs','predictionPeakMs',
        'collisionLeaves','npcWorkerMs','npcWorkerPoses','npcPoseApplyMs',
        'npcPoseBudget','visualApplied','visualSkipped','serverSimMs','serverNpcMs',
        'serverTrafficMs','serverMedicalMs','serverSeparationMs','snapshotMs','controlRtt',
        'worldRequestMs','decodeMs','snapshotKiB','mainStalls','mainPeakMs',
        'mainLastMs','heapUsedMiB','heapTotalMiB','browser','networkMode',
        'socketTimeouts','socketFailures','fastSocketTimeouts','fastSocketFailures',
        'pendingWorld','queuedSnapshots','transportErrors','transportTimeouts','transportError','worldAction',
        'worldError','worldStatus'
    }

    def record_client_performance(data):
        clean={}
        for key in client_perf_keys:
            value=data.get(key)
            if isinstance(value,bool) or isinstance(value,(int,float)) and not isinstance(value,bool):
                if isinstance(value,float) and not math.isfinite(value):continue
                clean[key]=value
            elif isinstance(value,str):
                clean[key]=value[:200]
        clean['serverAt']=datetime.now(timezone.utc).isoformat(timespec='milliseconds')
        clean['revision']=os.getenv('SECOND_LIVE_REVISION','local')[:64]
        line='SL-PERF '+json.dumps(clean,ensure_ascii=True,separators=(',',':'))
        print(line,flush=True)
        try:
            with client_perf_lock:
                if client_perf_path.exists() and client_perf_path.stat().st_size>4*1024*1024:
                    previous=client_perf_path.with_suffix('.log.1')
                    previous.unlink(missing_ok=True)
                    client_perf_path.replace(previous)
                with client_perf_path.open('a',encoding='utf-8') as out:
                    out.write(line+'\n')
        except OSError:
            # Docker stdout remains the primary diagnostic path.
            pass
        return {'ok':True}

    # Always leave one marker in Docker stdout and the persistent file. If this
    # line is visible, the diagnostic path itself is active before a browser joins.
    record_client_performance({'kind':'logger-ready'})

    @contextmanager
    def world_preparation(player, lease=None):
        """Authorize a read-only preview without joining or renewing presence."""
        with world_transition:
            with lobby.lock:
                row = lobby.players.get(player)
                if row is not None and lobby.clock() - row['seen'] >= LOBBY_LEASE:
                    row = None
                if row is not None:
                    if not isinstance(lease, str) or len(lease) > 64 or not lease.isascii() or not secrets.compare_digest(row['lease'], lease):
                        raise CaptureError('Flursitzung abgelaufen; bitte erneut betreten', 409)
                elif lease is not None:
                    raise CaptureError('Flursitzung abgelaufen; bitte erneut betreten', 409)
            with free_world.lock:
                now = free_world.clock()
                active = free_world.players.get(player)
                if active is not None and free_world.presence_active(active, now):
                    raise CaptureError('Die Free World ist bereits betreten', 409)
                room = free_world.day.rooms.get(player)
                if row is None and (room is None or now - room['seen'] >= FREE_LAYOUT['leaseSeconds']):
                    raise CaptureError('Hotelzimmer-Sitzung fehlt', 409)
                yield
    # Keep the original player/cookie/home database, independent of image capture.
    panorama = None
    if legacy_capture and capture:
        from panorama_capture import PanoramaStore
        panorama = PanoramaStore(capture)
    class Handler(BaseHTTPRequestHandler):
        server_version = "SecondLive/0.17.32"

        def log_message(self, fmt, *args):
            if urlsplit(self.path).path in ('/api/client-performance','/api/tactical-ops'):
                return
            print("%s - %s" % (self.address_string(), fmt % args), flush=True)

        def headers_common(self, cache_control="no-store"):
            self.send_header("Cache-Control", cache_control)
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("X-Frame-Options", "DENY")
            self.send_header("Permissions-Policy", ("camera=(self), geolocation=(self), " if legacy_capture else "camera=(), geolocation=(), ") + "xr-spatial-tracking=(self)")
            tv=configured_hotel_tv()
            media=" 'self' blob:"+(' '+tv['mediaOrigin'] if tv['mediaOrigin'] else '')
            frames="https://www.youtube-nocookie.com" if tv['youtubeVideoId'] else "'none'"
            self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' blob: data:; media-src"+media+"; style-src 'self'; worker-src 'self' blob:; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' blob: data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; frame-src "+frames)

        def send_data(self, status, body: bytes, content_type="application/json; charset=utf-8", cache_control="no-store", content_encoding=None, vary_encoding=False):
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            if content_encoding: self.send_header("Content-Encoding", content_encoding)
            if vary_encoding: self.send_header("Vary", "Accept-Encoding")
            self.send_header("Content-Length", str(len(body)))
            self.headers_common(cache_control)
            if getattr(self,"session_cookie",None): self.send_header("Set-Cookie",self.session_cookie)
            path = urlsplit(self.path).path
            preparation = path in ("/api/free-world/prepare", "/api/hotel/preview")
            result = "failed"
            try:
                self.end_headers()
                if getattr(self, "command", None) != "HEAD":
                    self.wfile.write(body)
                result = "sent"
            except (ConnectionError, TimeoutError):
                # The response has already started. Do not send a second
                # status (503) or treat a cancelled browser as a disk error.
                self.close_connection = True
                result = "disconnected"
            finally:
                if preparation:
                    started = getattr(self, "_prepare_started", None)
                    elapsed = round((time.monotonic() - started) * 1000, 1) if started is not None else None
                    # Repeated successful incremental previews need no extra log.
                    if path == "/api/free-world/prepare" or result != "sent" or status != 200 or getattr(self, "_initial_preview", False) or (elapsed or 0) >= 1000:
                        print("SL-PREPARE " + json.dumps({"route": path, "status": status, "result": result,
                            "wire_bytes": len(body), "encoding": content_encoding or "identity",
                            "elapsed_ms": elapsed}, separators=(",", ":")), flush=True)
                if getattr(self, "_join_action", None):
                    print("SL-JOIN " + json.dumps({"phase": self._join_action, "status": status, "result": result,
                        "wire_bytes": len(body), "encoding": content_encoding or "identity",
                        "elapsed_ms": round((time.perf_counter()-self._join_started)*1000,1)},
                        separators=(",", ":")), flush=True)

        def send_json(self, status, value):
            body = json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode("utf-8")
            # Compress the large, frequent world snapshots, not account/session
            # responses or initial lease-bearing entries. Never change JSON fields.
            eligible = (status == 200 and urlsplit(self.path).path in ("/api/free-world", "/api/hotel/preview", "/api/free-world/prepare")
                        and isinstance(value, dict) and "lease" not in value and "revision" in value and len(body) >= 2048)
            if eligible:
                encodings = {}
                for entry in self.headers.get("Accept-Encoding", "").lower().split(","):
                    name, *params = entry.strip().split(";")
                    q = 1.0
                    for param in params:
                        if param.strip().startswith("q="):
                            try: q = float(param.strip()[2:])
                            except ValueError: q = 0.0
                    encodings[name.strip()] = q
                if encodings.get("gzip", encodings.get("*", 0.0)) > 0:
                    packed = gzip.compress(body, compresslevel=1, mtime=0)
                    if len(packed) < len(body):
                        self.send_data(status, packed, content_encoding="gzip", vary_encoding=True)
                        return
            self.send_data(status, body, vary_encoding=eligible)

        def asset_file_etag(self, filepath, source, stat):
            key = (stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns)
            with asset_etag_lock:
                cached = asset_etags.get(str(filepath))
            if cached is not None and cached[0] == key:
                return cached[1]
            etag = '"' + hashlib.file_digest(source, 'sha256').hexdigest() + '"'
            with asset_etag_lock:
                if len(asset_etags) >= 1024:
                    asset_etags.pop(next(iter(asset_etags)))
                asset_etags[str(filepath)] = (key, etag)
            return etag

        def send_file(self, filepath, content_type, cache_control="no-store", *, source=None):
            # Stream originals or their precompressed, byte-exact HTTP
            # representation. No live compression, buffers or pacing sleeps.
            with ExitStack() as opened:
                if source is None:
                    source = opened.enter_context(filepath.open('rb'))
                stat = os.fstat(source.fileno())
                original_size = stat.st_size
                original_etag = self.asset_file_etag(filepath, source, stat)
                etag, encoding = original_etag, None
                public = cache_control.startswith('public')
                version = parse_qs(urlsplit(self.path).query).get('v', [''])[0]
                # Only a verified digest URL may be cached across deployments.
                # Mutable names and weak version labels keep their old TTL.
                if public and re.fullmatch(r'[a-f0-9]{12,64}', version) and original_etag[1:-1].startswith(version):
                    cache_control = 'public, max-age=31536000, immutable'
                vary = public and filepath.suffix.lower() == '.glb'
                if vary and not self.headers.get('Range'):
                    encodings = {}
                    for entry in self.headers.get('Accept-Encoding', '').lower().split(','):
                        name, *params = entry.strip().split(';')
                        q = 1.0
                        for param in params:
                            if param.strip().startswith('q='):
                                try: q = float(param.strip()[2:])
                                except ValueError: q = 0.0
                        encodings[name.strip()] = q
                    if encodings.get('gzip', encodings.get('*', 0.0)) > 0:
                        # The sidecar lives outside all public asset routes and
                        # its filename binds it to the actual original bytes.
                        path = WEB / '.asset-wire' / (original_etag[1:-1] + '.gz')
                        try:
                            packed = opened.enter_context(path.open('rb'))
                            packed_stat = os.fstat(packed.fileno())
                            if 0 < packed_stat.st_size < original_size:
                                source, stat = packed, packed_stat
                                etag = self.asset_file_etag(path, source, stat)
                                encoding = 'gzip'
                        except OSError:
                            pass
                validators = {value.strip().removeprefix('W/') for value in self.headers.get('If-None-Match', '').split(',')}
                if etag in validators or '*' in validators:
                    self.send_response(304)
                    self.send_header('ETag', etag)
                    if vary: self.send_header('Vary', 'Accept-Encoding')
                    self.headers_common(cache_control)
                    self.end_headers()
                    return
                self.send_response(200)
                self.send_header('Content-Type', content_type)
                self.send_header('Content-Length', str(stat.st_size))
                self.send_header('ETag', etag)
                if vary: self.send_header('Vary', 'Accept-Encoding')
                if encoding:
                    self.send_header('Content-Encoding', encoding)
                    self.send_header('X-SecondLive-Decoded-Length', str(original_size))
                self.headers_common(cache_control)
                try:
                    self.end_headers()
                    self.wfile.flush()
                    if stat.st_size and getattr(self, "command", None) != "HEAD":
                        source.seek(0)
                        self.connection.sendfile(source, offset=0, count=stat.st_size)
                except (ConnectionError, TimeoutError):
                    self.close_connection = True

        def auth_ok(self):
            if not token:
                return True
            supplied = self.headers.get("X-SecondLive-Token", "")
            return secrets.compare_digest(token, supplied)

        def require_auth(self):
            if not self.auth_ok():
                self.send_json(401, {"error": "Zugriffsschluessel fehlt oder ist falsch"})
                return False
            return True

        def require_game(self):
            if not guest_game and not self.require_auth():
                return False
            # The LAN prototype deliberately shares the game world with guests,
            # but rejects cross-site browser mutations and keeps scans/admin private.
            if self.command == "POST":
                origin = self.headers.get("Origin")
                if self.headers.get("Sec-Fetch-Site") == "cross-site" or (origin and (urlsplit(origin).scheme not in ("http", "https") or urlsplit(origin).netloc.lower() != self.headers.get("Host", "").lower())):
                    self.send_json(403, {"error": "Fremde Browser-Origin nicht erlaubt"})
                    return False
            return True

        def world_socket(self):
            """One authenticated ordered connection; HTTP remains a fallback."""
            if free_world is None:
                self.send_json(404, {'error': 'Free World nicht verfuegbar'});return
            origin = urlsplit(self.headers.get('Origin', ''))
            if (self.headers.get('Sec-Fetch-Site') == 'cross-site' or origin.scheme not in ('http', 'https')
                    or origin.netloc.lower() != self.headers.get('Host', '').lower()):
                self.send_json(403, {'error': 'Fremde Browser-Origin nicht erlaubt'});return
            try:
                key = accept_key(self.headers)
                player = self.player()
            except CaptureError as exc:
                self.send_json(exc.status, capture_error_body(exc));return
            except ValueError as exc:
                self.send_json(400, {'error': str(exc)});return
            if not world_socket_slots.acquire(blocking=False):
                self.send_json(503, {'error': 'Weltverbindungen ausgelastet'});return
            wire = None
            try:
                self.protocol_version = 'HTTP/1.1'
                self.close_connection = True
                self.send_response(101)
                self.send_header('Upgrade', 'websocket')
                self.send_header('Connection', 'Upgrade')
                self.send_header('Sec-WebSocket-Accept', key)
                self.end_headers();self.wfile.flush()
                self.connection.settimeout(4)
                self.connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
                wire = WorldSocket(self.rfile, self.connection)
                with world_sockets_lock:world_sockets.add(self.connection)
                # Browser WebSocket cannot set a custom HTTP header. Send the
                # host token in the first private frame, never in the URL/logs.
                hello = wire.receive()
                supplied = hello.get('token', '')
                if (hello.get('protocol') != 1 or not isinstance(supplied, str) or not supplied.isascii()
                        or not guest_game and token and not secrets.compare_digest(token, supplied)):
                    wire.send_json({'ready': False, 'status': 401, 'error': 'Zugriffsschluessel fehlt oder ist falsch'})
                    wire.close(1008);return
                wire.gzip = hello.get('gzip') is True
                wire.send_json({'ready': True, 'protocol': 1})
                channel = WorldSyncChannel(trail_deltas=hello.get('trailDeltas') is True)
                interest, lease = WorldInterest(), None
                authenticated_at = rate_at = time.monotonic()
                budget = 60.
                last_slow_log = 0.
                while True:
                    self.connection.settimeout(15)
                    message = wire.receive()
                    now = time.monotonic()
                    budget = min(60., budget + (now - rate_at) * 40.) - 1
                    rate_at = now
                    if budget < 0:raise SocketProtocolError('Zu viele Weltauftraege', 1008)
                    ident, data = message.get('id'), message.get('data')
                    if type(ident) is not int or not 1 <= ident <= 9007199254740991 or not isinstance(data, dict):
                        raise SocketProtocolError('Ungueltiger Weltauftrag', 1008)
                    self.connection.settimeout(4)
                    try:
                        # Recheck revocation during a long-lived session.
                        if now - authenticated_at >= 2:
                            if self.player() != player:raise PersonalSessionRequired()
                            authenticated_at = now
                        if data.get('action') in ('enter', 'leave', 'abandon'):
                            raise CaptureError('Weltenwechsel benoetigt eine HTTP-Anfrage', 400)
                        requested_lease = data.get('lease')
                        if (not isinstance(requested_lease, str) or not requested_lease.isascii()
                                or not 1 <= len(requested_lease) <= 64
                                or lease is not None and not secrets.compare_digest(lease, requested_lease)):
                            raise CaptureError('Weltsitzung abgelaufen; bitte erneut betreten', 409)
                        if data.get('action')=='drive_input' and data.get('queueDrive') is True:
                            result = free_world.drive_request(player, data)
                            lease = requested_lease
                            wire.send_json({'id': ident, 'ok': True, 'result': result})
                            continue
                        # Keep authoritative world changes under the simulation
                        # lock, but NEVER marshal/diff a six-floor hospital while
                        # holding it. Freeze the response first: the live source
                        # dictionaries may change during the next 20Hz tick.
                        # Each connection owns its own interest and delta state.
                        started = time.perf_counter()
                        with free_world.lock:
                            lock_wait_ms=(time.perf_counter()-started)*1000.
                            result = free_world.request(player, {**data, **channel.hints})
                            lease = requested_lease
                            request_phases=dict(free_world._last_request_breakdown)
                            scheduler_active=bool(free_world._simulation_active)
                            snapshot = 'revision' in result and 'position' in result
                            world_ms=(time.perf_counter()-started)*1000.
                            snapshot_cpu_start=time.thread_time()
                            if snapshot:
                                # Capture one consistent immutable baseline.
                                # Large unchanged station/collision data are
                                # already frozen in the shared world cache;
                                # only changed rows and compact live state
                                # are detached here. No recursive full-world
                                # deepcopy, race/retry or per-client clone.
                                result=free_world.freeze_transport_snapshot(result)
                                snapshot_parts_ms=dict(free_world._transport_snapshots.capture_ms)
                            else:
                                snapshot_parts_ms={}
                            snapshot_cpu_ms=(time.thread_time()-snapshot_cpu_start)*1000.
                        frozen_ms=(time.perf_counter()-started)*1000.
                        if snapshot:
                            result=interest.filter(result,now,scoped=data.get('view')=='scope')
                            value=channel.encode(result,message.get('ack'),detached=True)
                        else:
                            value=result
                        compute_ms=(time.perf_counter()-started)*1000.
                        wire_bytes=wire.send_json({'id': ident, 'ok': True, 'result': value}, compress=snapshot)
                        total_ms=(time.perf_counter()-started)*1000.
                        # Diagnose hit stalls before they become half-second
                        # freezes; cap log frequency on each connection.
                        threshold_ms = 80. if data.get('action') == 'pulse' else 200.
                        if total_ms >= threshold_ms and now - last_slow_log >= 2.:
                            last_slow_log = now
                            # No user IDs, tokens, world coordinates, or
                            # message content in performance diagnostics.
                            print('SL-WORLD '+json.dumps({
                                'transport':'websocket','event':'slow-response',
                                'action':str(data.get('action',''))[:24],
                                'snapshot':bool(snapshot),'bytes':wire_bytes,
                                'totalMs':round(total_ms,1),'lockWaitMs':round(lock_wait_ms,1),
                                'worldMs':round(world_ms-lock_wait_ms,1),
                                'snapshotCopyMs':round(frozen_ms-world_ms,1),
                                'snapshotCopyCpuMs':round(snapshot_cpu_ms,1),
                                'snapshotPartsMs':snapshot_parts_ms,
                                'requestPhasesMs':request_phases,'simulationActive':scheduler_active,
                                'encodeMs':round(compute_ms-frozen_ms,1),
                                'wireMs':round(total_ms-compute_ms,1)
                            },separators=(',',':')),flush=True)
                    except CaptureError as exc:
                        wire.send_json({'id': ident, 'ok': False, 'status': exc.status, **capture_error_body(exc)})
                        if exc.status == 401:wire.close(1008);return
                    except (ValueError, TypeError, KeyError) as exc:
                        wire.send_json({'id': ident, 'ok': False, 'status': 400, 'error': 'Ungueltiger Auftrag: ' + str(exc)[:200]})
                    except (OSError, sqlite3.Error):
                        wire.send_json({'id': ident, 'ok': False, 'status': 503, 'error': 'Lokaler Datenspeicher nicht verfuegbar'})
            except SocketProtocolError as exc:
                print('SL-WORLD '+json.dumps({'transport':'websocket','event':'protocol-close','code':exc.code,'error':str(exc)[:160]},separators=(',',':')),flush=True)
                if wire:wire.close(exc.code)
            except (OSError, EOFError) as exc:
                print('SL-WORLD '+json.dumps({'transport':'websocket','event':'disconnect','error':type(exc).__name__},separators=(',',':')),flush=True)
            finally:
                with world_sockets_lock:world_sockets.discard(self.connection)
                world_socket_slots.release()

        def player_cookie(self):
            try:
                jar=SimpleCookie();jar.load(self.headers.get('Cookie',''));return jar['sl_player'].value if 'sl_player' in jar else None
            except CookieError: return None

        def account_cookie(self):
            try:
                jar=SimpleCookie();jar.load(self.headers.get('Cookie',''));return jar['sl_account'].value if 'sl_account' in jar else None
            except CookieError:return None

        def account_session_cookie(self,key):
            secure='; Secure' if self.headers.get('X-Forwarded-Proto','').lower()=='https' else ''
            self.session_cookie='sl_account='+(key or '')+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+str(SESSION_TTL if key else 0)+secure

        def player(self):
            player=accounts.identify(self.account_cookie()) if accounts else capture.identify(self.player_cookie()) if capture else None
            if not player: raise PersonalSessionRequired()
            return player

        def new_session(self):
            player,key=capture.session(self.player_cookie())
            if key:self.set_player_cookie(key)
            return player

        def set_player_cookie(self,key):
            # LAN HTTP is explicitly a development mode; HTTPS via Caddy gets Secure.
            secure='; Secure' if self.headers.get('X-Forwarded-Proto','').lower()=='https' else ''
            self.session_cookie='sl_player='+key+'; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000'+secure

        def capture_reply(self,fn):
            try:self.send_json(200,fn())
            except CaptureError as e:self.send_json(e.status,capture_error_body(e))
            except (ValueError,TypeError,KeyError) as e:self.send_json(400,{'error':'Ungueltiger Auftrag: '+str(e)[:200]})
            except OSError:self.send_json(503,{'error':'Lokaler Datenspeicher nicht verfuegbar'})

        def read_capture_body(self,max_bytes=None):
            try: n=int(self.headers.get('Content-Length','0'))
            except ValueError: n=0
            limit=max_bytes if max_bytes is not None else (3_100_000 if legacy_capture else 4096)
            if not 0<n<=limit:raise CaptureError('Ungueltige Anfragegroesse',413)
            if self.headers.get('Content-Type','').split(';')[0].strip()!='application/json':raise CaptureError('JSON erwartet',415)
            data=json.loads(self.rfile.read(n))
            if not isinstance(data,dict):raise CaptureError('JSON-Objekt erwartet',400)
            return data

        def capture_post(self,path):
            if not self.require_game():return
            def handle():
                data=self.read_capture_body()
                if path=='/api/session':return accounts.profile(self.player()) if accounts else capture.profile(self.new_session())
                if not legacy_capture:raise CaptureError('Aufnahmefunktion eingestellt',404)
                if path=='/api/session/pair':
                    player,key=capture.redeem(data.get('code'));self.set_player_cookie(key);return capture.profile(player)
                player=self.player()
                if path=='/api/capture/locate':return capture.locate(player,data.get('location'))
                op=data.get('action');scope=data.get('scope','private');sid=data.get('id')
                if op=='status':return capture.status(player,scope)
                if op=='panorama_status':return panorama.status(player)
                if op=='panorama_create':return panorama.create(player,data.get('distance',1),data.get('bearing',0),data.get('consent'))
                if op=='panorama_frame':return panorama.frame(player,sid,data.get('slot'),data.get('photo'),data.get('yaw'),data.get('pitch'),data.get('roll',0),data.get('source','manual'))
                if op=='panorama_remove':return panorama.remove(player,sid,data.get('slot'))
                if op=='panorama_build':return panorama.build(player,sid,data.get('fov',75))
                if op=='panorama_image':return panorama.image(player,sid,data.get('slot'))
                if op=='panorama_delete':return panorama.delete(player,sid)
                if op=='pair':
                    from urllib.parse import urlencode
                    import qrcode
                    address=data.get('address','')
                    if not isinstance(address,str) or len(address)>200:raise CaptureError('Ungueltige Server-Adresse',400)
                    parsed=urlsplit(address)
                    if parsed.scheme!='https' or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path not in ('','/','/scanner.html','/panorama.html'):raise CaptureError('Handy-Kopplung benoetigt HTTPS ohne Zugangsdaten',400)
                    host=parsed.hostname.lower().rstrip('.')
                    if host=='localhost' or host.endswith('.localhost'):raise CaptureError('LAN-Adresse statt localhost verwenden',400)
                    try: addr=ipaddress.ip_address(host)
                    except ValueError: addr=None
                    if addr and (addr.is_loopback or addr.is_unspecified or getattr(addr,'ipv4_mapped',None) and (addr.ipv4_mapped.is_loopback or addr.ipv4_mapped.is_unspecified)):raise CaptureError('Vom Handy erreichbare Server-Adresse verwenden',400)
                    try: port=parsed.port
                    except ValueError:raise CaptureError('Ungueltiger HTTPS-Port',400)
                    if port==0:raise CaptureError('Ungueltiger HTTPS-Port',400)
                    code=capture.pair_code(player);route='/panorama.html' if data.get('mode')=='panorama' else '/scanner.html';link=f'{parsed.scheme}://{parsed.netloc}{route}#'+urlencode({'pair':code,'scope':scope if scope in ('private','shared') else 'private'})
                    buf=io.BytesIO();qrcode.make(link).save(buf,format='PNG')
                    return {'url':link,'qr':'data:image/png;base64,'+base64.b64encode(buf.getvalue()).decode(),'expires_in':300}
                if op=='reserve':
                    if data.get('consent') is not True:raise CaptureError('Einwilligung zum Scan erforderlich',400)
                    return capture.reserve(player,scope,data.get('location'),data.get('evaluation') is True)
                if op=='frame':return capture.frame(player,sid,data.get('photo'))
                if op=='remove_frame':return capture.remove_frame(player,sid,data.get('frame'))
                if op in ('submit','retry','publish','cancel'):return capture.transition(player,sid,op)
                if op=='preview':return capture.preview(player,sid)
                if op=='live_preview':return capture.live_preview(player,sid)
                raise CaptureError('Unbekannte Scan-Aktion',400)
            self.capture_reply(handle)

        def personal_game(self):
            return GameStore(capture.home_path(self.player())) if capture else game

        def require_admin(self):
            # All host-update routes require a current account session and the
            # locally activated, configured admin identity. No legacy key bypass.
            if not self.require_game():return False
            player=accounts.identify(self.account_cookie()) if accounts else None
            if not player:
                self.send_json(401,{"error":"Bitte mit dem Admin-Konto anmelden"})
                return False
            if not accounts.is_update_admin(player):
                self.send_json(403,{"error":"System-Updates sind nur fuer den Administrator freigegeben"})
                return False
            return True

        def do_HEAD(self):
            if unquote(urlsplit(self.path).path) == "/assets/polyhaven/nature/grass-field.bin":
                return self.do_GET()
            self.send_error(501, "Unsupported method ('HEAD')")

        def do_GET(self):
            path = unquote(urlsplit(self.path).path)
            if path == '/api/free-world/socket':
                self.world_socket();return
            if not legacy_capture and (path in LEGACY_SCAN_FILES or path in ('/api/scans','/api/world','/api/capture','/api/capture/locate','/api/session/pair') or path.startswith(('/api/capture/','/api/scans/','/media/'))):
                self.send_json(404,{'error':'Aufnahmefunktion eingestellt'});return
            if capture and path.startswith('/api/capture/photo/'):
                try:
                    parts=path.split('/')
                    if len(parts)!=6:raise CaptureError('Foto nicht gefunden',404)
                    self.send_data(200,capture.frame_image(self.player(),parts[4],parts[5]),'image/jpeg')
                except CaptureError as e:self.send_json(e.status,capture_error_body(e))
                except OSError:self.send_json(404,{'error':'Foto nicht gefunden'})
                return
            if path in SAFE_FILES:
                filepath = WEB / SAFE_FILES[path]
                if not filepath.is_file():
                    self.send_json(404, {"error": "Datei fehlt. Docker-Image bauen."})
                    return
                typ, _ = mimetypes.guess_type(filepath.name)
                if filepath.suffix == ".wasm": typ = "application/wasm"
                self.send_file(filepath, (typ or "application/octet-stream") + ("; charset=utf-8" if typ and (typ.startswith("text/") or typ.endswith("javascript")) else ""))
            elif path.startswith('/assets/brand/'):
                name = path.removeprefix('/assets/brand/')
                if not re.fullmatch(r'[a-z0-9-]+-[a-f0-9]{12}\.(?:png|webp)', name):
                    self.send_json(404, {'error': 'Markengrafik nicht gefunden'});return
                root = (WEB / 'assets' / 'brand').resolve()
                filepath = (root / name).resolve()
                if not filepath.is_relative_to(root) or not filepath.is_file():
                    self.send_json(404, {'error': 'Markengrafik nicht gefunden'});return
                self.send_file(filepath, 'image/png' if filepath.suffix == '.png' else 'image/webp', 'public, max-age=31536000, immutable')
            elif path.startswith("/assets/avatars/data/"):
                root = (WEB / "assets" / "avatars" / "data").resolve()
                # do_GET already URL-decodes the path exactly once.
                rel = path.removeprefix("/assets/avatars/data/")
                if "\x00" in rel or "\\" in rel or any(not x or x.startswith(".") for x in rel.split("/")):
                    self.send_json(404, {"error": "Nicht gefunden"})
                    return
                filepath = (root / rel).resolve()
                if not filepath.is_relative_to(root) or not filepath.is_file():
                    self.send_json(404, {"error": "Avatar-Asset nicht gefunden"})
                    return
                # Only inert data or images, never executable or HTML content.
                types = {".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".glb": "model/gltf-binary", ".gltf": "model/gltf+json", ".txt": "text/plain; charset=utf-8"}
                typ = types.get(filepath.suffix.lower(), "application/octet-stream")
                self.send_file(filepath, typ, "no-store" if filepath.suffix == '.json' else "public, max-age=3600")
            elif path.startswith("/assets/village/"):
                name=path.removeprefix("/assets/village/")
                try:
                    if name=='manifest.json':self.send_json(200,village_assets.manifest())
                    elif name in ('house-a.glb','house-b.glb','shop-a.glb','shop-b.glb'):
                        self.send_data(200,village_assets.get(name[:-4]),'model/gltf-binary')
                    else:self.send_json(404,{'error':'Dorfmodell nicht gefunden'})
                except CaptureError as e:self.send_json(e.status,capture_error_body(e))
                except (OSError,sqlite3.Error):self.send_json(503,{'error':'Modellspeicher nicht verfuegbar'})
            elif path.startswith("/assets/vehicle-audio/"):
                root=(WEB/"assets"/"vehicle-audio").resolve()
                rel=path.removeprefix("/assets/vehicle-audio/")
                # Exact public sound bank allowlist. No directory listing, arbitrary
                # file types, traversal or access to the private game data volume.
                if rel=='manifest.json':typ='application/json'
                elif re.fullmatch(r'(?:driving|tyre|muscle|truck|(?:inside|outside)-(?:idle|low|mid|high)|crash-(?:metal(?:-heavy)?|stone|wood|glass|fence|tire|air))\.wav',rel):typ='audio/wav'
                else:self.send_json(404,{'error':'Audio-Asset nicht gefunden'});return
                filepath=(root/rel).resolve()
                if not filepath.is_relative_to(root) or not filepath.is_file():
                    self.send_json(404,{'error':'Audio-Asset nicht gefunden'});return
                self.send_file(filepath,typ,'no-store' if rel=='manifest.json' else 'public, max-age=3600')
            elif path.startswith("/assets/polyhaven/"):
                root = (WEB / "assets" / "polyhaven").resolve()
                rel = path.removeprefix("/assets/polyhaven/")
                if rel == "nature/grass-field.bin":
                    with open_grass_field(grass_field) as source:
                        if source is None:
                            self.send_json(404, {"error": "Asset nicht gefunden"})
                        else:
                            self.send_file(grass_field, "application/octet-stream", "public, max-age=3600", source=source)
                    return
                # A native upgrade can retain the retired bundle on disk.
                if rel.startswith("residential/"):
                    self.send_json(404, {"error": "Nicht gefunden"})
                    return
                # Never expose the data volume, dotfiles or arbitrary file types.
                if not re.fullmatch(r"[A-Za-z0-9_./-]+", rel) or any(x in ("", ".", "..") for x in rel.split("/")):
                    self.send_json(404, {"error": "Nicht gefunden"})
                    return
                filepath = (root / rel).resolve()
                types = {".obj": "text/plain; charset=utf-8", ".glb": "model/gltf-binary", ".gltf": "model/gltf+json", ".bin": "application/octet-stream", ".hdr": "application/octet-stream", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp"}
                typ = "application/json" if rel in ("manifest.json","vehicles/manifest.json","nature/manifest.json","premium-vehicles/manifest.json","weapon-pack/manifest.json","vegetation/manifest.json","service-models/manifest.json","world-models/manifest.json","hospital-interior-profile.json") else "text/plain; charset=utf-8" if rel in ("hands/LICENSE.txt","premium-vehicles/LICENSE.txt","weapon-pack/LICENSE.txt","vegetation/LICENSE.txt") else types.get(filepath.suffix.lower())
                if not typ or not filepath.is_relative_to(root) or not filepath.is_file():
                    self.send_json(404, {"error": "Asset nicht gefunden"})
                    return
                if rel == "nature/manifest.json":
                    with open_grass_field(grass_field) as source:
                        if source is not None:
                            info = os.fstat(source.fileno())
                            digest = self.asset_file_etag(grass_field, source, info).strip('"')
                            record = {"file": grass_field.name, "bytes": info.st_size, "sha256": digest}
                            manifest = json.loads(filepath.read_bytes())
                            manifest["grassField"] = record
                            manifest.setdefault("files", []).append({**record, "file": "nature/" + grass_field.name})
                            self.send_json(200, manifest)
                            return
                self.send_file(filepath, typ, "no-store" if rel.endswith("manifest.json") or rel=="hospital-interior-profile.json" else "public, max-age=3600")
            elif path == "/api/health":
                self.send_json(200, {"ok": True, "name": "Second Live", "version": "0.17.32", "accounts": bool(accounts), "hotel_lobby": bool(lobby), "free_world": bool(free_world), "revision": os.getenv("SECOND_LIVE_REVISION", "local"), "personal_world": bool(capture), "world_capture": bool(capture and legacy_capture), "requires_token": bool(token), "requires_game_token": bool(token) and not guest_game, "graphics_assets": (WEB / "assets/polyhaven/manifest.json").is_file() and (WEB / "engine/renderer.bundle.js").is_file() and (WEB / "engine/vehicle-physics-worker.bundle.js").is_file() and (WEB / "engine/npc-gait-worker.bundle.js").is_file()})
            elif path == "/api/update/status":
                if self.require_admin(): self.send_json(200, updater.status())
            elif path.startswith("/api/free-world/texture/") or path.startswith("/api/free-world/model/"):
                if not free_world:
                    self.send_json(404,{'error':'Free World nicht verfuegbar'});return
                if not self.require_game():return
                try:
                    kind='model' if path.startswith('/api/free-world/model/') else 'texture'
                    identifier=path.removeprefix('/api/free-world/'+kind+'/')
                    if not ID_RE.fullmatch(identifier):raise CaptureError('Textur nicht gefunden',404)
                    player = self.player()
                    lease = self.headers.get('X-SecondLive-World-Prepare-Lease')
                    if lease is not None:
                        with world_preparation(player, lease):
                            blob = free_world.model(player, identifier, preparing=True) if kind == 'model' else free_world.texture(player, identifier, preparing=True)
                    else:
                        blob = free_world.model(player, identifier) if kind == 'model' else free_world.texture(player, identifier)
                    self.send_data(200, blob, 'model/gltf-binary' if kind == 'model' else 'image/jpeg')
                except CaptureError as e:self.send_json(e.status,capture_error_body(e))
                except (OSError,sqlite3.Error):self.send_json(503,{'error':'Texturspeicher nicht verfuegbar'})
            elif path == "/api/room-models" or path.startswith("/api/room-models/"):
                if not room_models:
                    self.send_json(404,{"error":"Modellimport nur mit Benutzerkonto"});return
                if not self.require_game():return
                if path == "/api/room-models":
                    self.capture_reply(lambda:room_models.list(self.player()));return
                identifier=path.removeprefix("/api/room-models/")
                try:
                    owner=self.player()
                    if not ID_RE.fullmatch(identifier):raise CaptureError('Modell nicht gefunden',404)
                    self.send_data(200,room_models.get(owner,identifier),'model/gltf-binary')
                except CaptureError as e:self.send_json(e.status,capture_error_body(e))
                except (OSError,sqlite3.Error):self.send_json(503,{'error':'Modellspeicher nicht verfuegbar'})
            elif path == "/api/hotel/tv":
                if self.require_game():
                    self.send_json(200,configured_hotel_tv())
            elif path == "/api/game":
                if self.require_game():
                    def room_state():
                        result=self.personal_game().state()
                        if accounts and free_world and lobby:
                            player=self.player()
                            with world_transition:
                                with lobby.lock:
                                    lobby.prune(lobby.clock());hall=set(lobby.players)
                                with free_world.lock:
                                    free_world.prune(free_world.clock())
                                    free_world.day.observe_room(player,hall|set(free_world.players))
                        return result
                    self.capture_reply(room_state)
            elif path == "/api/scans":
                if self.require_auth():
                    self.send_json(200, {"scans": store.list()})
            elif path == "/api/world":
                if self.require_auth():
                    self.send_json(200, store.world())
            elif path.startswith("/media/") and path.endswith(".jpg"):
                if not self.require_auth():
                    return
                scan_id = path[7:-4]
                if not ID_RE.fullmatch(scan_id):
                    self.send_json(404, {"error": "Nicht gefunden"})
                    return
                filepath = store.path / f"{scan_id}.jpg"
                if not filepath.is_file():
                    self.send_json(404, {"error": "Nicht gefunden"})
                    return
                self.send_data(200, filepath.read_bytes(), "image/jpeg")
            else:
                self.send_json(404, {"error": "Nicht gefunden"})

        def do_POST(self):
            path=urlsplit(self.path).path
            if not legacy_capture and (path in ('/api/scans','/api/world','/api/session/pair','/api/capture') or path.startswith(('/api/capture/','/api/scans/','/media/'))):
                self.send_json(404,{'error':'Aufnahmefunktion eingestellt'});return
            if path=="/api/client-performance":
                self.close_connection=True
                if not self.require_game():return
                self.capture_reply(lambda:record_client_performance(self.read_capture_body(12_288)));return
            if path=="/api/admin/village-assets":
                self.close_connection=True
                if not self.require_admin():return
                def village_action():
                    if self.headers.get('Transfer-Encoding') or self.headers.get('Content-Type','').split(';')[0].strip()!='application/zip':
                        raise CaptureError('ZIP-Datei erwartet',415)
                    try:n=int(self.headers.get('Content-Length','0'))
                    except ValueError:n=0
                    if not 0<n<=MAX_VILLAGE_ZIP:raise CaptureError('Modellpaket maximal 24 MiB',413)
                    if not village_assets.upload_slots.acquire(blocking=False):raise CaptureError('Modellimport laeuft bereits',409)
                    try:
                        self.connection.settimeout(60)
                        blob=self.rfile.read(n)
                        if len(blob)!=n:raise CaptureError('Unvollstaendiger ZIP-Upload',400)
                        return village_assets.install(blob)
                    except sqlite3.Error:raise CaptureError('Modellspeicher nicht verfuegbar',503) from None
                    finally:village_assets.upload_slots.release()
                self.capture_reply(village_action);return
            if path in ("/api/free-world","/api/free-world/texture"):
                self.close_connection=True
                if not free_world:
                    self.send_json(404,{'error':'Free World nicht verfuegbar'});return
                if not self.require_game():return
                def free_action():
                    player=self.player()
                    if path=='/api/free-world/texture':
                        if self.headers.get('Transfer-Encoding') or self.headers.get('Content-Type','').split(';')[0].strip()!='image/jpeg':
                            raise CaptureError('JPEG erwartet',415)
                        try:n=int(self.headers.get('Content-Length','0'))
                        except ValueError:n=0
                        if not 0<n<=FREE_LAYOUT['textureBytes']:raise CaptureError('Textur maximal 256 KiB',413)
                        if not free_world.upload_slots.acquire(blocking=False):raise CaptureError('Texturimport ausgelastet',503)
                        try:
                            self.connection.settimeout(15)
                            blob=self.rfile.read(n)
                            if len(blob)!=n:raise CaptureError('Unvollstaendiges Bild',400)
                            name=parse_qs(urlsplit(self.path).query).get('name',['Bild'])[0]
                            return free_world.add_texture(player,self.headers.get('X-SecondLive-World-Lease'),name,blob)
                        finally:free_world.upload_slots.release()
                    # The HTTP fallback carries the same bounded movement
                    # commands as WebSocket, including a 64-point walk trail.
                    data=self.read_capture_body(MAX_WORLD_MESSAGE)
                    op=data.get('action')
                    if op=='enter' or (op=='observe' and data.get('initialEntry') is True):
                        self._join_action='ack' if op=='enter' else 'snapshot'
                        self._join_started=http_started
                    if op=='drive_input' and data.get('queueDrive') is True:
                        return free_world.drive_request(player,data)
                    if op in ('enter','leave'):
                        with world_transition:
                            profile=accounts.profile(player)
                            if op=='enter':
                                with free_world.lock:
                                    # A preview never reserves space. Recheck under the world
                                    # lock before consuming the corridor lease.
                                    arrival=free_world.hotel_arrival()
                                    lobby.take_free(player,data.get('lease'))
                                    tactical.disconnect(player)
                                    deferred=data.get('entryProtocol')=='deferred-v1'
                                    entry=free_world.enter(player,profile,deferred_snapshot=deferred,arrival=arrival)
                                    return entry if deferred else free_world.freeze_transport_snapshot(entry)
                            free_world.request(player,data)
                            result=lobby.return_free(player,profile,accounts.directory())
                            result['facades']=facades.snapshot()
                            return result
                    with free_world.lock:
                        result=free_world.request(player,data)
                        return free_world.freeze_transport_snapshot(result) if 'revision' in result and 'position' in result else result
                http_started=time.perf_counter()
                self.capture_reply(free_action)
                http_ms=(time.perf_counter()-http_started)*1000.
                if http_ms>=150.:
                    print('SL-WORLD '+json.dumps({'transport':'http','ms':round(http_ms,1)},separators=(',',':')),flush=True)
                return
            if path in ("/api/room-models","/api/room-models/upload"):
                # Uploads and model mutations are authenticated, same-origin and private.
                self.close_connection=True
                if not room_models:
                    self.send_json(404,{"error":"Modellimport nur mit Benutzerkonto"});return
                if not self.require_game():return
                def model_action():
                    owner=self.player()
                    if path=="/api/room-models":
                        data=self.read_capture_body()
                        walls=self.personal_game().state()['walls'] if data.get('action')=='mount' else None
                        return room_models.action(owner,data,GameStore.WEAPON_DAMAGE,walls)
                    if self.headers.get('Transfer-Encoding') or self.headers.get('Content-Type','').split(';')[0].strip()!='model/gltf-binary':
                        raise CaptureError('GLB-Datei erwartet',415)
                    try:n=int(self.headers.get('Content-Length','0'))
                    except ValueError:n=0
                    if not 0<n<=MAX_MODEL_FILE:raise CaptureError('GLB-Datei maximal 16 MiB',413)
                    if not room_models.upload_slots.acquire(blocking=False):raise CaptureError('Modellimport ausgelastet',503)
                    try:
                        self.connection.settimeout(25)
                        name=parse_qs(urlsplit(self.path).query).get('name',['model.glb'])[0]
                        blob=self.rfile.read(n)
                        if len(blob)!=n:raise CaptureError('Unvollstaendiger Modellupload',400)
                        return room_models.add(owner,name,blob)
                    finally:room_models.upload_slots.release()
                self.capture_reply(model_action);return
            if path=="/api/sms":
                if not accounts:
                    self.send_json(404,{"error":"SMS nur mit Spielerkonto verfuegbar"});return
                if not self.require_game():return
                self.capture_reply(lambda:accounts.sms(self.player(),self.read_capture_body()));return
            if path=="/api/account":
                if not accounts:
                    self.send_json(404,{"error":"Benutzerkonten nicht verfuegbar"});return
                if not self.require_game():return
                def account_action():
                    data=self.read_capture_body();op=data.get('action')
                    if op in ('register','login'):
                        if op=='register':profile,key=accounts.register(data,self.player_cookie(),self.client_address[0])
                        else:profile,key=accounts.login(data,self.client_address[0])
                        self.account_session_cookie(key);return profile
                    if op=='logout':
                        player=accounts.identify(self.account_cookie())
                        if player:
                            with world_transition:
                                lobby.disconnect(player);free_world.disconnect(player);tactical.disconnect(player)
                        accounts.logout(self.account_cookie());self.account_session_cookie(None);return {'ok':True}
                    player=self.player()
                    if op=='profile':return accounts.profile(player)
                    if op=='avatar':
                        # Old clients omit this field; new clients protect against a
                        # different account cookie after another tab changes login.
                        if 'expected_slot' in data:
                            slot=data['expected_slot']
                            if type(slot) is not int:raise CaptureError('Ungueltiges Zimmer',400)
                            if accounts.profile(player)['slot']!=slot:
                                raise PersonalSessionRequired('Aktives Konto wurde gewechselt. Bitte erneut anmelden.')
                        return accounts.save_avatar(player,data.get('avatar'))
                    raise CaptureError('Unbekannte Kontoaktion',400)
                self.capture_reply(account_action);return
            if path == '/api/free-world/prepare':
                self._prepare_started = time.monotonic()
                if not accounts or not lobby or not free_world:
                    self.send_json(404, {'error': 'Gemeinsame Welt nicht verfuegbar'});return
                if not self.require_game():return
                def prepare_world():
                    player = self.player()
                    data = self.read_capture_body()
                    with world_preparation(player, data.get('lease')):
                        snapshot = free_world.asset_plan_snapshot() if data.get('assetPlan') is True else free_world.window_snapshot(-1)
                        return {**snapshot, 'spawn': free_world.hotel_arrival(), 'yaw': 0.}
                self.capture_reply(prepare_world);return
            if path=="/api/hotel/preview":
                self._prepare_started = time.monotonic()
                if not accounts or not lobby or not free_world:
                    self.send_json(404,{'error':'Gemeinsame Welt nicht verfuegbar'});return
                if not self.require_game():return
                def hotel_preview():
                    player=self.player();data=self.read_capture_body()
                    revision=data.get('revision',-1)
                    if type(revision) is not int or revision < -1:raise CaptureError('Ungueltige Weltrevision',400)
                    self._initial_preview = revision == -1
                    with world_transition:
                        with lobby.lock:
                            lobby.prune(lobby.clock());hall=set(lobby.players)
                        return free_world.hotel_preview(player,hall,revision)
                self.capture_reply(hotel_preview);return
            if path=="/api/hotel/world":
                if not accounts or not lobby or not free_world:
                    self.send_json(404,{'error':'Gemeinsame Welt nicht verfuegbar'});return
                if not self.require_game():return
                def hotel_world():
                    player=self.player();data=self.read_capture_body()
                    if type(data.get('sleeping')) is not bool or type(data.get('preview',False)) is not bool:
                        raise CaptureError('Ungueltiger Hotelstatus',400)
                    sleeping=data['sleeping']
                    if sleeping:
                        own=self.personal_game().state()
                        bed=own.get('placements',{}).get('surface_bed',HOTEL_LAYOUT['surface_bed']['p'])
                        pos=data.get('position')
                        sleeping=(own.get('decor',{}).get('surface_bed',0)<4
                                  and isinstance(bed,(list,tuple)) and len(bed)==3
                                  and isinstance(pos,list) and len(pos)==3
                                  and all(type(v) in (int,float) and math.isfinite(v) for v in pos)
                                  and -.05<=pos[1]<=.30 and math.hypot(pos[0]-bed[0],pos[2]-bed[2])<=1.55)
                    with world_transition:
                        with lobby.lock:
                            lobby.prune(lobby.clock());hall=set(lobby.players)
                        return free_world.hotel_poll(player,sleeping,hall,data.get('preview',False),data.get('revision',-1))
                self.capture_reply(hotel_world);return
            if path=="/api/hotel/view":
                if not accounts or not lobby:
                    self.send_json(404,{"error":"Hotel nicht verfuegbar"});return
                if not self.require_game():return
                def hotel_view():
                    player=self.player()
                    data=self.read_capture_body()
                    op=data.get('action')
                    if op=='hall':
                        # The public corridor contains only existing lobby presence.
                        return {**lobby.observe(player,accounts.profile(player),accounts.directory()),'facades':facades.snapshot()}
                    if op!='neighbor':raise CaptureError('Unbekannte Hotelansicht',400)
                    # The only readable room is the fixed, directly adjacent one.
                    # A client-supplied slot, account or path is never accepted.
                    own=self.personal_game().state()
                    if not any(c[2]>=wall_damage.REMOVED for c in own['walls'].get('surface_6',[])):
                        return {'room':None}
                    neighbor=accounts.paired_neighbor(player)
                    if not neighbor:return {'room':None}
                    other=GameStore(capture.home_path(neighbor[0])).state()
                    # Only visible furnishing geometry; no credentials, identity,
                    # marks, wall history, progress or player position in private rooms.
                    return {'room':{key:other[key] for key in ('placements','rotations','objects','decor','lights_on','curtains_closed','window_open')}}
                self.capture_reply(hotel_view);return
            if path=="/api/tactical-ops":
                if not tactical:
                    self.send_json(404,{'error':'Tactical Ops nicht verfuegbar'});return
                if not self.require_game():return
                def tactical_action():
                    player=self.player();data=self.read_capture_body(4096)
                    if data.get('action')=='join':
                        with world_transition:
                            return tactical.join(player,data.get('team'),lambda:lobby.take_tactical(player,data.get('lease')))
                    return tactical.request(player,data)
                self.capture_reply(tactical_action);return
            if path=="/api/lobby":
                if not lobby:
                    self.send_json(404,{"error":"Hotelflur nicht verfuegbar"});return
                if self.require_game():
                    def lobby_action():
                        player=self.player();data=self.read_capture_body()
                        with world_transition:
                            if data.get('action')=='enter':
                                free_world.disconnect(player);tactical.disconnect(player)
                            result=lobby.request(player,data,accounts.profile(player),accounts.directory())
                        if data.get('action') in ('enter','update'):result['facades']=facades.snapshot()
                        return result
                    self.capture_reply(lobby_action)
                return
            if capture and path in ("/api/session","/api/session/pair","/api/capture/locate","/api/capture"):
                self.capture_post(path);return
            if urlsplit(self.path).path == "/api/update":
                if not self.require_admin(): return
                try:
                    size = int(self.headers.get("Content-Length", "0"))
                    if not 0 < size <= 4096: raise ValueError("Ungueltige Anfragegroesse")
                    if self.headers.get("Content-Type", "").split(";")[0].strip() != "application/json": raise ValueError("JSON erwartet")
                    data = json.loads(self.rfile.read(size))
                    self.send_json(202, updater.submit(data))
                except (ValueError, UnicodeError):
                    self.send_json(400, {"error": "Ungueltiger Update-Auftrag"})
                except (RuntimeError, OSError) as exc:
                    self.send_json(409, {"error": str(exc) if isinstance(exc, RuntimeError) else "Host-Bruecke nicht beschreibbar"})
                return
            if urlsplit(self.path).path not in ("/api/scans", "/api/game"):
                self.send_json(404, {"error": "Nicht gefunden"})
                return
            if not (self.require_game() if urlsplit(self.path).path == "/api/game" else self.require_auth()):
                return
            try:
                content_length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                content_length = 0
            if content_length <= 0 or content_length > MAX_BODY:
                self.send_json(413, {"error": "Maximal 9 MB Anfragedaten"})
                return
            if self.headers.get("Content-Type", "").split(";")[0].strip() != "application/json":
                self.send_json(415, {"error": "Content-Type application/json erwartet"})
                return
            try:
                data = json.loads(self.rfile.read(content_length).decode("utf-8"))
                if path=="/api/game":
                    if isinstance(data,dict) and data.get('action')=='unlock':
                        if not legacy_capture:raise CaptureError('Weitere Weltbereiche folgen mit der Welterweiterung',409)
                        if capture:raise CaptureError('Alte Testfreigabe deaktiviert',409)
                    row=self.personal_game().action(data,store)
                    if room_models and data.get('action')=='damage_wall':
                        room_models.release_unsupported(self.player(),row['walls'])
                else: row=store.add(data)
            except CaptureError as exc:
                self.send_json(exc.status, capture_error_body(exc))
                return
            except (ValueError, UnicodeError, json.JSONDecodeError) as exc:
                self.send_json(400, {"error": str(exc)})
                return
            self.send_json(201, row)

        def do_DELETE(self):
            if not legacy_capture:
                self.send_json(404,{"error":"Nicht gefunden"});return
            if not self.require_auth():
                return
            path = urlsplit(self.path).path
            if not path.startswith("/api/scans/"):
                self.send_json(404, {"error": "Nicht gefunden"})
                return
            scan_id = path[len("/api/scans/"):]
            was_removed = store.remove(scan_id)
            self.send_json(200 if was_removed else 404, {"deleted": was_removed})
    Handler.tactical_simulation=tactical
    Handler.free_world_simulation=free_world
    Handler.world_sockets=world_sockets
    Handler.world_sockets_lock=world_sockets_lock
    return Handler


def realtime_rss_bytes():
    """Current resident memory, not ru_maxrss (the lifetime high-water mark)."""
    try:
        return int(Path('/proc/self/statm').read_text().split()[1])*os.sysconf('SC_PAGE_SIZE')
    except (OSError,ValueError,IndexError,AttributeError):
        return None


def realtime_memory_limit_pressure():
    try:
        limit=Path('/sys/fs/cgroup/memory.max').read_text().strip()
        if limit=='max':return False
        return int(Path('/sys/fs/cgroup/memory.current').read_text())>=int(limit)*.85
    except (OSError,ValueError):
        return False


class RealtimeGC:
    """Keep automatic young-generation GC, defer expensive old-heap scans.

    CPython 3.13's generation-2 collector holds the GIL for the full scan,
    even when called from a background thread. Run it at idle boundaries,
    with an allocation-pressure escape hatch for continuously busy servers.
    Never disable reference counting or permanently freeze mutable world state.
    """
    @classmethod
    def for_world(cls,world):
        """Use the same warmed heap for real sessions and driving benchmarks."""
        if world is not None:
            with world.lock:
                world.collision_solids()
                world.freeze_transport_snapshot({
                    'sceneCollision':world.scene_packet(),
                    'hospital':world.medical.station,
                    'serviceStation':world.traffic.service.station if world.traffic.service else None,
                })
        gc.collect(2)
        return cls()

    def __init__(self, clock=time.monotonic, blocks=sys.getallocatedblocks, collector=gc,
                 rss=realtime_rss_bytes, limit_pressure=realtime_memory_limit_pressure):
        self.clock=clock;self.blocks=blocks;self.gc=collector
        self.rss=rss;self.limit_pressure=limit_pressure;self.pressure_samples=0
        self.last_collected=None
        self.original=collector.get_threshold()
        self.last_full=self.last_check=clock()
        self.baseline=blocks();self.rss_baseline=rss()
        collector.set_threshold(max(1,self.original[0]),max(1,self.original[1]),1_000_000_000)

    def maybe_collect(self,idle):
        now=self.clock()
        if now-self.last_check<5:return None
        self.last_check=now
        if now-self.last_full<60:return None
        # Cached collision packets and model metadata are live objects:
        # allocating them is not evidence that cyclic garbage exists.
        # Require sustained RSS and allocation growth, or actual cgroup
        # pressure. A failed full collection backs off until more growth.
        block_growth=self.blocks()-self.baseline
        current_rss=self.rss()
        rss_growth=(current_rss-self.rss_baseline
                    if current_rss is not None and self.rss_baseline is not None else None)
        threshold=384*1024*1024 if self.last_collected==0 else 256*1024*1024
        growth=(block_growth>=1_000_000 and rss_growth>=threshold
                if rss_growth is not None else block_growth>=3_000_000)
        self.pressure_samples=self.pressure_samples+1 if growth else 0
        emergency=self.limit_pressure()
        pressure=emergency or (self.pressure_samples>=3 and now-self.last_full>=120)
        if not idle and not pressure:return None
        reason='idle' if idle else 'allocation-pressure'
        started=time.perf_counter()
        collected=self.gc.collect(2)
        self.last_full=self.clock();self.baseline=self.blocks();self.rss_baseline=self.rss()
        self.last_collected=collected;self.pressure_samples=0
        print('SL-WORLD '+json.dumps({'event':'scheduled-gc','reason':reason,
            'ms':round((time.perf_counter()-started)*1000,1),'collected':collected,
            'allocatedBlocks':self.baseline},separators=(',',':')),flush=True)
        return reason

    def close(self):
        self.gc.set_threshold(*self.original)


class GameHTTPServer(ThreadingHTTPServer):
    # Ten arena clients can poll simultaneously. The stdlib backlog of five
    # can cause retransmit-sized latency spikes even on loopback.
    request_queue_size=64
    def __init__(self,*args,**kwargs):
        self.realtime_gc=None
        self._request_activity_lock=threading.Lock()
        self._active_requests=0
        self._last_request=time.monotonic()
        super().__init__(*args,**kwargs)

    def process_request(self,request,client_address):
        with self._request_activity_lock:
            self._active_requests+=1;self._last_request=time.monotonic()
        try:super().process_request(request,client_address)
        except BaseException:
            with self._request_activity_lock:self._active_requests-=1
            raise

    def process_request_thread(self,request,client_address):
        try:super().process_request_thread(request,client_address)
        finally:
            with self._request_activity_lock:
                self._active_requests-=1;self._last_request=time.monotonic()

    def service_actions(self):
        policy=self.realtime_gc
        if policy is None:return
        with self._request_activity_lock:
            idle=self._active_requests==0 and time.monotonic()-self._last_request>=30
        world=getattr(self.RequestHandlerClass,'free_world_simulation',None)
        if idle and world is not None:
            with world.lock:idle=not world.players
        tactical=getattr(self.RequestHandlerClass,'tactical_simulation',None)
        if idle and tactical is not None:
            with tactical.lock:idle=tactical.match is None
        # Do not hold the world lock during a collection. The GIL still
        # prevents simultaneous execution, hence the idle gate above.
        policy.maybe_collect(idle)

    def server_close(self):
        with self.RequestHandlerClass.world_sockets_lock:
            for connection in tuple(self.RequestHandlerClass.world_sockets):
                try:connection.shutdown(socket.SHUT_RDWR)
                except OSError:pass
        world=getattr(self.RequestHandlerClass,'free_world_simulation',None)
        if world is not None:world.stop_simulation()
        tactical=getattr(self.RequestHandlerClass,'tactical_simulation',None)
        if tactical is not None:tactical.stop()
        super().server_close()


def create_server(bind="127.0.0.1", port=8765, data_dir=None, token="", updater=None, guest_game=False, world_capture=False, legacy_capture=False, navigation_workers=None, scheduled_simulation=False):
    if bind not in ("localhost", "127.0.0.1", "::1") and not token:
        raise ValueError("SECOND_LIVE_TOKEN muss fuer Netzwerkfreigabe gesetzt sein")
    store = ScanStore(Path(data_dir) if data_dir else ROOT / "data")
    handler=make_handler(store, token, updater, guest_game, world_capture, legacy_capture, navigation_workers)
    server=GameHTTPServer((bind, int(port)),handler)
    world=handler.free_world_simulation
    if world is not None:
        try:
            if scheduled_simulation:world.start_simulation()
            if handler.tactical_simulation is not None:handler.tactical_simulation.start()
            # Prepare the shared map once, in the selected simulation mode,
            # before the first player enters. Never create a player or lease.
            if world.native_buildings:
                with world.lock:
                    world.terrain.visual_packet()
                    world.freeze_transport_snapshot({
                        'sceneCollision':world.scene_packet(),
                        'hospital':world.medical.station,
                        'serviceStation':world.traffic.service.station if world.traffic.service else None,
                    })
        except BaseException:
            server.server_close();raise
    return server


def report_slow_gc():
    """Observe cyclic GC in the production process, without disabling it."""
    started = {}
    def callback(phase, info):
        generation = info.get('generation', -1)
        if phase == 'start':
            started[generation] = time.perf_counter()
        elif phase == 'stop':
            begin = started.pop(generation, None)
            if begin is None:
                return
            elapsed = (time.perf_counter() - begin) * 1000
            if elapsed >= 20:
                print('SL-WORLD ' + json.dumps({
                    'event': 'slow-gc', 'generation': generation,
                    'ms': round(elapsed, 1),
                    'collected': info.get('collected', 0),
                    'uncollectable': info.get('uncollectable', 0),
                    'thread': threading.current_thread().name,
                }, separators=(',', ':')), flush=True)
    return callback


def main():
    gc_callback = report_slow_gc()
    gc.callbacks.append(gc_callback)
    bind = os.getenv("SECOND_LIVE_BIND", "127.0.0.1")
    port = int(os.getenv("SECOND_LIVE_PORT", "8765"))
    token = os.getenv("SECOND_LIVE_TOKEN", "")
    data_dir=Path(os.getenv("SECOND_LIVE_DATA_DIR",str(ROOT/"data")))
    personal=os.getenv("SECOND_LIVE_PERSONAL_WORLD",os.getenv("SECOND_LIVE_WORLD_CAPTURE","1"))=="1"
    cpus=available_cpu_count()
    pool=NavigationWorkers(configured_navigation_workers(os.getenv('SECOND_LIVE_NAV_WORKERS','auto'),cpus) if personal else 0)
    try:
        srv = create_server(bind, port, data_dir, token, UpdateBridge(os.getenv("SECOND_LIVE_UPDATE_BRIDGE"), os.getenv("SECOND_LIVE_UPDATE_ADMIN_TOKEN")), guest_game=os.getenv("SECOND_LIVE_GUEST_GAME", "1") == "1",world_capture=personal,navigation_workers=pool,scheduled_simulation=True)
    except BaseException:
        pool.close();raise
    if personal and os.getenv('SECOND_LIVE_REALTIME_GC','1')=='1':
        # The full map is immutable until a player joins. Build shared
        # collision and transport caches before the HTTP loop accepts play,
        # collect once, then establish the actual resident-memory baseline.
        srv.realtime_gc=RealtimeGC.for_world(srv.RequestHandlerClass.free_world_simulation)
    print(f"CPU availability: {cpus}; navigation process workers: {pool.count} (world state stays authoritative)",flush=True)
    import signal
    def terminate(_sig,_frame):raise KeyboardInterrupt
    signal.signal(signal.SIGTERM,terminate)
    print(f"Second Live Game: http://{bind}:{srv.server_port} (secure token: {'yes' if token else 'no, localhost only'})", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
        pool.close()
        if srv.realtime_gc is not None:srv.realtime_gc.close()
        gc.callbacks.remove(gc_callback)


if __name__ == "__main__":
    main()
