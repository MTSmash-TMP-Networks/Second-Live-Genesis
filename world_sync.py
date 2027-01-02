"""Lossless, acknowledged world deltas over an authenticated connection.

This module transports state, not authority. The caller must bind a channel to
one authenticated player and the exact world lease, and discard it on leave.
Only one baseline is retained; a missing/stale acknowledgement requests a full
replacement instead of growing a resend queue. Use ``channel.hints`` when
building the next world snapshot, never the client's independent HTTP hints.
"""
import json
import math
import marshal
import threading


VERSION = 1
# FreeWorld.snapshot deliberately omits these unchanged revision-cached fields.
# Every other field is ordinary snapshot state: omission deletes it, so events
# and one-shot correction flags cannot accidentally survive a partial update.
SPARSE_FIELDS = frozenset((
    'terrain', 'terrainVisual', 'groundBlasts', 'sceneCollision', 'streetObjects',
    'serviceStation', 'hospital', 'impacts', 'scenery', 'villageRoads','townGrowth', 'annexes', 'residentialParking', 'blocks',
))
# Only signatures of the current sparse baseline are retained. The bound is
# independent of the wire format; a component which does not fit still diffs.
MAX_SPARSE_CACHE_BYTES = 64 * 1024 * 1024

# Only presentation samples are coalesced. Health, ownership, interaction state,
# object identity and every other field retain the current authoritative value.
ACTOR_POSE_FIELDS = frozenset((
    'position', 'yaw', 'velocity', 'moving', 'motionTime', 'serverTime', 'motionTrail', 'jumpTime',
))
VEHICLE_POSE_FIELDS = frozenset((
    'position', 'yaw', 'speed', 'steer', 'steerAngle', 'pitch', 'roll', 'verticalSpeed',
    'wheelTravel', 'wheelContact', 'wheelSkid', 'wheelSpin', 'wheelLock', 'wheelRoll',
    'wheelSurface', 'skidRoad', 'slip', 'rpm', 'engineLoad', 'shiftLeft',
))
# A gameplay transition also refreshes its associated pose immediately. Age
# counters intentionally do not trigger this; their current values still pass
# through on every snapshot, without repeatedly sending distant motion trails.
POSE_RESET_FIELDS = frozenset((
    'hp', 'life', 'dead', 'hitSeq', 'hitZone', 'wounds', 'shot_seq', 'shot',
    'motionReset', 'spawnSeq', 'driverSlot', 'passengerSlot', 'vehicle', 'vehicleRole',
    'seat', 'stance', 'weapon', 'activity', 'swimming', 'medicalState', 'maintenanceRole',
    'eventRole', 'staffRole', 'hospitalRole', 'driverCar', 'npc', 'owner', 'ownership',
    'impactSeq', 'tireBurstSeq', 'explosionSeq', 'driverHitSeq', 'driverHp',
    'driverDefeated', 'damage', 'wheelBurst', 'disabled', 'condition', 'towed',
    'serviceState', 'phase', 'target', 'job', 'taxiWaiting', 'taxiDestination',
    'eventPassenger', 'maintenancePhase', 'airborne',
))


def _key(value):
    """Use the same object-key spelling as JSON, including integer damage IDs."""
    if isinstance(value, str):
        return value
    if value is None:
        return 'null'
    if type(value) is bool:
        return 'true' if value else 'false'
    if type(value) in (int, float):
        if isinstance(value, float) and not math.isfinite(value):
            raise ValueError('Non-finite world object key')
        return str(value)
    raise TypeError('World object keys must be JSON values')


def _mapping(value):
    return value if all(isinstance(k, str) for k in value) else {_key(k): v for k, v in value.items()}


def _clone(value):
    """Detach changed values from mutable simulation rows without JSON encoding."""
    if isinstance(value, dict):
        return {_key(k): _clone(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_clone(v) for v in value]
    if value is None or type(value) in (str, bool, int):
        return value
    if type(value) is float and math.isfinite(value):
        return value
    raise ValueError('World synchronization requires finite JSON values')


def _equal(left, right):
    if left is right:
        return True
    # Python considers True == 1, but a JSON boolean must not become a number.
    if isinstance(left, dict) and isinstance(right, dict):
        right = _mapping(right)
        return left.keys() == right.keys() and all(_equal(v, right[k]) for k, v in left.items())
    if isinstance(left, (list, tuple)) and isinstance(right, (list, tuple)):
        return len(left) == len(right) and all(_equal(a, b) for a, b in zip(left, right))
    if type(left) is bool or type(right) is bool:
        return type(left) is type(right) and left == right
    return left == right


def _typed_bytes(value):
    """Private comparison bytes, never loaded, persisted or sent to a client.

    The C serializer preserves booleans versus numbers. Format 2 has no object
    references, so sharing/aliasing does not change an otherwise equal value.
    Different order/key spellings or tuple/list types can only miss this fast
    path: the existing JSON normalization and exact delta remain authoritative.
    """
    try:
        return marshal.dumps(value, 2)
    except (ValueError, TypeError, OverflowError):
        return None


def _json_detach(value):
    """C-backed JSON normalization; no Python recursive deepcopy."""
    return json.loads(json.dumps(value, ensure_ascii=False, allow_nan=False,
                                 separators=(',', ':')))


class _MotionTrail(list):
    """Finite detached six-component samples, validated once for all sockets."""
    __slots__ = ()


def _motion_samples(trail):
    if isinstance(trail, _MotionTrail):
        return True
    return (isinstance(trail, list) and len(trail) <= 32 and
            all(isinstance(row, list) and len(row) == 6 and
                all(type(n) is int or (type(n) is float and math.isfinite(n)) for n in row)
                for row in trail))


def _motion_overlap(old, current):
    """Reuse only an exact, type-preserving match of a previous suffix."""
    if not old or not current or not isinstance(current[0], list) or not current[0]:
        return 0
    drop = next((i for i, row in enumerate(old) if row[0] == current[0][0]), len(old))
    keep = len(old) - drop
    if keep < 2 or keep > len(current):
        return 0
    if all(old[drop+i] is current[i] for i in range(keep)):
        return keep
    encoded = _typed_bytes(old[drop:])
    return keep if encoded is not None and encoded == _typed_bytes(current[:keep]) else 0


def _detach_trail(value, cached):
    if isinstance(value, list) and len(value) <= 32:
        old = cached[1] if cached and isinstance(cached[1], _MotionTrail) else ()
        keep = _motion_overlap(old, value)
        if _motion_samples(value[keep:]):
            # At 10 Hz only two of 32 points are typically new. Share the
            # immutable prefix rather than allocating every point per poll.
            result = _MotionTrail(old[len(old)-keep:])
            result.extend(sample[:] for sample in value[keep:])
            return result
    return _clone(value)


class _StationSnapshot:
    """Immutable copy-on-write view of a station's static geometry.

    Station topology is installed once. Runtime building damage, repair and
    door transitions explicitly mark the affected parts/modules. All untouched
    floors, furnishings and their nested geometry keep their frozen identity.
    """
    def __init__(self):
        self.source = None
        self.value = None
        self.topology = None
        self.dirty_parts = set()
        self.dirty_modules = set()

    def invalidate(self, parts=(), module=None):
        self.dirty_parts.update(parts)
        if module is not None:
            self.dirty_modules.add(module)

    def capture(self, source):
        topology = tuple((key, id(source.get(key)), len(source.get(key) or ()))
                         for key in ('parts', 'interiorArchitecture', 'interior')) if source else ()
        if self.source is not source or self.topology != topology or (source is not None and self.value is None):
            self.source, self.topology = source, topology
            self.value = _json_detach(source)
            self.dirty_parts.clear()
            self.dirty_modules.clear()
            return self.value
        if source is None or not (self.dirty_parts or self.dirty_modules):
            return self.value
        found_parts, found_modules = set(), set()

        def patch_parts(live, previous):
            if len(live) != len(previous):
                raise LookupError('station layout changed')
            rows = previous
            for index, (part, old) in enumerate(zip(live, previous)):
                ident = part.get('id')
                if ident != old.get('id'):
                    raise LookupError('station part identity changed')
                if ident in self.dirty_parts:
                    found_parts.add(ident)
                    if rows is previous:
                        rows = previous[:]
                    rows[index] = _json_detach(part)
            return rows

        try:
            updated = self.value.copy()
            for key in ('parts', 'interiorArchitecture'):
                if key in source:
                    updated[key] = patch_parts(source[key], self.value[key])
            if 'interior' in source:
                old_modules = self.value['interior']
                modules = old_modules
                if len(source['interior']) != len(old_modules):
                    raise LookupError('station module count changed')
                for index, (module, old) in enumerate(zip(source['interior'], old_modules)):
                    ident = module.get('id')
                    if ident != old.get('id'):
                        raise LookupError('station module identity changed')
                    # A door transition changes module metadata and the
                    # actual moving leaves, not its complete measured floor
                    # and wall geometry. Keep both immutable part arrays and
                    # patch just the explicitly invalidated rows.
                    value = old
                    if ident in self.dirty_modules:
                        found_modules.add(ident)
                        value = _json_detach({k: v for k, v in module.items()
                                              if k not in ('parts', 'structureParts')})
                        for key in ('parts', 'structureParts'):
                            if key in old and key in module:
                                value[key] = old[key]
                    for key in ('parts', 'structureParts'):
                        if key in module:
                            rows = patch_parts(module[key], old[key])
                            if rows is not old[key]:
                                if value is old:
                                    value = old.copy()
                                value[key] = rows
                    if value is not old:
                        if modules is old_modules:
                            modules = old_modules[:]
                        modules[index] = value
                updated['interior'] = modules
            if self.dirty_parts - found_parts or self.dirty_modules - found_modules:
                raise LookupError('unmapped station change')
            self.value = updated
        except (KeyError, LookupError):
            # A replaced layout or previously unknown ID must never hide an
            # authoritative change. Full capture is the conservative fallback.
            self.value = _json_detach(source)
        self.dirty_parts.clear()
        self.dirty_modules.clear()
        return self.value


class _SceneRows(list):
    """Detached stable-ID list. Tokens identify exactly one transition.

    A quiet socket may skip epochs. It must compare with its own baseline
    in that case. No reference back to an old packet is retained here.
    """
    __slots__ = ('token', 'parent_token', 'changed')

    def __init__(self, rows, parent_token=None, changed=()):
        super().__init__(rows)
        self.token, self.parent_token, self.changed = object(), parent_token, changed


class WorldSnapshotCache:
    """One detached sparse baseline per world, shared by every connection.

    Capture is called under the authoritative world lock. No mutable game
    dictionaries escape it. Large unchanged geometry is never copied again;
    changed station rows and collision cells are copied on write. Consumers
    must treat the returned JSON trees as read-only.
    """
    def __init__(self):
        self.stations = {'hospital': _StationSnapshot(), 'serviceStation': _StationSnapshot()}
        self.ordinary = {}
        self.scene_epoch = None
        self.scene_source = None
        self.scene = None
        self.scene_rows = {}
        self.scene_dirty_parts = set()
        self.sparse_rows = {}
        self.sparse_lists = {}
        self.live_rows = {}
        self.capture_ms = {}

    def invalidate_station(self, field, parts=(), module=None):
        parts = tuple(parts)
        self.stations[field].invalidate(parts, module)
        self.scene_dirty_parts.update(parts)

    def patch_scene(self, previous, source, slots, changes):
        # A client may still hold the previous detached packet. Copy its
        # reference list once, preserving immutable, unchanged rows and bins.
        if previous is not self.scene_source or self.scene is None:
            return
        if source['buildings'] is previous['buildings'] and self.scene_dirty_parts:
            # A service mask may follow several cosmetic hits, which do
            # not invalidate the collision grid. Freeze those rows too.
            if not self.scene_dirty_parts.issubset(slots):return
            changes={ident:source['buildings'][slots[ident]] for ident in self.scene_dirty_parts}
        if not self.scene_dirty_parts.issubset(changes):return
        old = self.scene['buildings']
        if not changes:
            rows = old
        elif isinstance(old, _SceneRows) and all(
                type(ident) is type(part.get('id')) is type(old[slots[ident]]['id'])
                and part['id'] == ident == old[slots[ident]]['id'] for ident, part in changes.items()):
            rows = _SceneRows(old, old.token, tuple(slots[key] for key in changes))
        else:
            rows = old[:]
        for ident, part in changes.items():
            rows[slots[ident]] = _json_detach(part)
            self.scene_rows.pop(('id', ident), None)
        cells = self.scene['cells']
        if source['cells'] is not previous['cells']:
            cells = {key: cells[key] if previous['cells'].get(key) is indices else list(indices)
                     for key, indices in source['cells'].items()}
        self.scene = {**self.scene, 'epoch': source['epoch'], 'buildings': rows, 'cells': cells}
        if 'inactiveServices' in source:
            self.scene['inactiveServices']=list(source['inactiveServices'])
        else:
            self.scene.pop('inactiveServices',None)
        self.scene_epoch, self.scene_source = source['epoch'], source
        self.scene_dirty_parts.clear()

    def capture_scene(self, source):
        epoch = source.get('epoch')
        if self.scene is not None and self.scene_source is source and self.scene_epoch == epoch:
            return self.scene
        rows, remembered = [], {}
        for index, row in enumerate(source.get('buildings', ())):
            ident = row.get('id')
            key = ('id', ident) if isinstance(ident, (str, int)) else ('index', index)
            old = self.scene_rows.get(key)
            # Measured collision pieces are published as fixed shape arrays.
            # Door/structure changes replace those arrays; health and
            # metadata remain mutable. Avoid marshalling thousands of static
            # vertices again on each street-furniture impact. Keep a strong
            # reference (not a recyclable id) and compare all remaining
            # fields by value. For a replacement shape, compare its exact
            # bytes before reusing the detached geometry.
            pieces = row.get('pieces')
            measured = (row.get('nativeShell') or row.get('hospitalModule') is not None
                        or row.get('hospitalDamage'))
            # VillageStructure.refresh replaces the affected building's
            # collision rows, never edits them in place. Measured hospital
            # parts publish explicit invalidations for HP and door shapes.
            # Reuse the complete frozen row, not just its vertex arrays.
            # Keep source references to prevent recyclable-id aliasing.
            stable = measured or (row.get('building') is not None and
                                  row.get('kind') == 'building-solid')
            if (stable and old is not None and len(old) == 5 and row is old[4]
                    and ident not in self.scene_dirty_parts):
                rows.append(old[1])
                remembered[key] = old
                continue
            fields = _typed_bytes({k: v for k, v in row.items() if k != 'pieces'})
            same_shape = (measured and old is not None and pieces is old[2]
                          and ident not in self.scene_dirty_parts)
            if same_shape and fields is not None and fields == old[0]:
                encoded_pieces, frozen = old[3], old[1]
            else:
                encoded_pieces = old[3] if same_shape else _typed_bytes(pieces)
                if (old is not None and fields is not None and fields == old[0]
                        and encoded_pieces is not None and encoded_pieces == old[3]):
                    frozen = old[1]
                else:
                    frozen = _json_detach({k: v for k, v in row.items() if k != 'pieces'})
                    if 'pieces' in row:
                        if old is not None and encoded_pieces is not None and encoded_pieces == old[3] and 'pieces' in old[1]:
                            frozen['pieces'] = old[1]['pieces']
                        else:
                            frozen['pieces'] = _json_detach(pieces)
            rows.append(frozen)
            remembered[key] = (fields, frozen, pieces, encoded_pieces, row)
        previous_cells = (self.scene or {}).get('cells', {})
        cells = {}
        for key, indices in source.get('cells', {}).items():
            old = previous_cells.get(key)
            # Spatial bins contain integers only; list equality is exact.
            cells[key] = old if old is not None and old == indices else list(indices)
        result = _json_detach({k: v for k, v in source.items() if k not in ('buildings', 'cells')})
        if len(rows) >= 128 and _identity(rows, 'id') is not None:
            rows = _SceneRows(rows)
        result['buildings'], result['cells'] = rows, cells
        self.scene_epoch, self.scene_source, self.scene, self.scene_rows = epoch, source, result, remembered
        self.scene_dirty_parts.clear()
        return result

    def capture_rows(self, key, source):
        # Sparse scenery contains large construction collision arrays. A tree
        # falling or a lamp breaking must not cause every unrelated row to be
        # normalized again. Use exact typed comparisons, including mutable
        # nested fields. No in-place changes can be hidden by this cache.
        previous = self.sparse_rows.get(key, {})
        remembered, rows = {}, []
        for row in source:
            ident = row['id']
            old_fields, old_row = previous.get(ident, ({}, None))
            # Hundreds of small tree rows are re-emitted on a single hit.
            # Compare each complete row once, including nested bounds and
            # regrowth. Larger construction rows still reuse individual fields.
            if key == 'scenery' and row.get('kind') == 'tree':
                signature = _typed_bytes(row)
                if signature is not None and signature == old_fields.get(None):
                    rows.append(old_row)
                    remembered[ident] = previous[ident]
                    continue
                frozen = _json_detach(row)
                rows.append(frozen)
                remembered[ident] = ({None: signature}, frozen)
                continue
            fields, frozen = {}, {}
            for name, value in row.items():
                encoded = _typed_bytes(value)
                if old_row is not None and name in old_row and encoded is not None and encoded == old_fields.get(name):
                    frozen[name] = old_row[name]
                else:
                    frozen[name] = _json_detach(value)
                fields[name] = encoded
            if old_row is not None and frozen.keys() == old_row.keys() and all(v is old_row[k] for k, v in frozen.items()):
                frozen = old_row
            rows.append(frozen)
            remembered[ident] = (fields, frozen)
        self.sparse_rows[key] = remembered
        previous_rows = self.sparse_lists.get(key)
        if previous_rows is not None and len(previous_rows) == len(rows) and all(a is b for a,b in zip(previous_rows, rows)):
            return previous_rows
        self.sparse_lists[key] = rows
        return rows

    def capture_live_rows(self, field, source, identity):
        # The authoritative snapshot contains every actor, even if only
        # a few fields survive the wire delta. Share unchanged detached
        # arrays/dictionaries (avatar, wheels, trails, damage, etc.).
        # Compare exact typed contents, never live mutable object identity.
        previous = self.live_rows.get(field, {})
        remembered, rows = {}, []
        for row in source:
            ident = row[identity]
            old = previous.get(ident, {})
            frozen, fields = {}, {}
            for raw_name, value in row.items():
                name = _key(raw_name)
                if value is None or type(value) in (str, bool, int) or (type(value) is float and math.isfinite(value)):
                    frozen[name] = value
                    fields.pop(name, None)
                    continue
                signature = _typed_bytes(value)
                cached = old.get(name)
                if signature is not None and cached is not None and signature == cached[0]:
                    detached = cached[1]
                else:
                    # Most live fields are short vectors or motion samples.
                    # Encoding all their floats as decimal JSON and parsing
                    # them again here blocks every queued driving input.
                    if name == 'motionTrail':
                        detached = _detach_trail(value, cached)
                    else:
                        detached = _clone(value)
                frozen[name] = detached
                if signature is not None:
                    fields[name] = (signature, detached)
                else:
                    fields.pop(name, None)
            remembered[ident] = fields
            rows.append(frozen)
        self.live_rows[field] = remembered
        return rows

    def capture(self, snapshot):
        from time import perf_counter
        started = perf_counter()
        actor_fields = {'vehicles': 'id', 'npcs': 'slot', 'peers': 'slot'}
        result = _json_detach({key: value for key, value in snapshot.items()
                               if key not in SPARSE_FIELDS and key not in actor_fields})
        for field, identity in actor_fields.items():
            source = snapshot.get(field)
            if field not in snapshot:
                self.live_rows.pop(field, None)
                continue
            if (isinstance(source, list) and all(isinstance(row, dict) and
                    type(row.get(identity)) in (str, int) for row in source)
                    and len({row[identity] for row in source}) == len(source)):
                result[field] = self.capture_live_rows(field, source, identity)
            else:
                self.live_rows.pop(field, None)
                result[field] = _json_detach(source)
        costs = {'live': round((perf_counter()-started)*1000, 1)}
        for key in SPARSE_FIELDS:
            if key not in snapshot:
                continue
            started = perf_counter()
            value = snapshot[key]
            if key in self.stations:
                result[key] = self.stations[key].capture(value)
            elif key == 'sceneCollision' and isinstance(value, dict):
                result[key] = self.capture_scene(value)
            elif key in ('scenery', 'blocks', 'streetObjects') and isinstance(value, list) and all(isinstance(row, dict) and isinstance(row.get('id'), (str, int)) for row in value) and len({row['id'] for row in value}) == len(value):
                result[key] = self.capture_rows(key, value)
            else:
                encoded = _typed_bytes(value)
                old = self.ordinary.get(key)
                if old is not None and encoded is not None and encoded == old[0]:
                    result[key] = old[1]
                else:
                    frozen = _json_detach(value)
                    result[key] = frozen
                    if encoded is not None and len(encoded) <= MAX_SPARSE_CACHE_BYTES:
                        self.ordinary[key] = (encoded, frozen)
                    else:
                        self.ordinary.pop(key, None)
            costs[key] = round((perf_counter()-started)*1000, 1)
        self.capture_ms = costs
        return result


def _identity(rows, key):
    result = {}
    for row in rows:
        if not isinstance(row, dict):
            return None
        ident = row.get(key)
        if type(ident) not in (str, int) or isinstance(ident, int) and abs(ident) > 9007199254740991:
            return None
        if ident in result:
            return None
        result[ident] = row
    return result


def _list_delta(before, after, detached=False):
    if not before or not after:
        return None
    if (detached and isinstance(before, _SceneRows) and isinstance(after, _SceneRows)
            and after.parent_token is before.token):
        patches = [[before[i]['id'], change] for i in after.changed
                   if (change := _object_delta(before[i], after[i], True))]
        return {'key': 'id', 'patch': patches} if patches else {}
    # Most large detached lists keep their order and change a handful of
    # objects. Check stable IDs before skipping the general reorder logic.
    if (detached and len(before) == len(after) and len(before) >= 128 and
            isinstance(before[0], dict) and 'id' in before[0]):
        pairs = [(a, b) for a, b in zip(before, after) if a is not b]
        if not pairs:
            return {}
        if (len(pairs) <= 64 and _identity(before, 'id') is not None and
                all(isinstance(b, dict) and type(a['id']) is type(b.get('id')) and
                    a['id'] == b.get('id') for a, b in pairs)):
            patches = [[a['id'], change] for a, b in pairs if (change := _object_delta(a, b, True))]
            return {'key': 'id', 'patch': patches} if patches else {}
    for key in ('id', 'slot'):
        old, new = _identity(before, key), _identity(after, key)
        if old is None or new is None:
            continue
        patch = {'key': key}
        removed = [ident for ident in old if ident not in new]
        added = [row if detached else _clone(row) for ident, row in new.items() if ident not in old]
        updates = []
        for ident, row in new.items():
            if ident in old:
                diff = _object_delta(old[ident], row, detached)
                if diff:
                    updates.append([ident, diff])
        if removed:
            patch['remove'] = removed
        if added:
            patch['set'] = added
        if updates:
            patch['patch'] = updates
        implied_order = [ident for ident in old if ident in new] + [ident for ident in new if ident not in old]
        if implied_order != list(new):
            patch['order'] = list(new)
        return patch if len(patch) > 1 else {}
    return None


def _object_delta(before, after, detached=False):
    if before is after:
        return {}
    # A changed door/cell must not recursively compare all the unchanged
    # bounds, pieces and repair metadata of tens of thousands of other cells.
    # Whole buildings have bounds too; limit this check to health-bearing rows.
    if not detached and 'bounds' in before and 'hp' in before and 'bounds' in after and 'hp' in after:
        encoded = _typed_bytes(after)
        if encoded is not None and encoded == _typed_bytes(before):
            return {}
    after = _mapping(after)
    sets, objects, lists = {}, {}, {}
    removed = [key for key in before if key not in after]
    for key, value in after.items():
        if key not in before:
            sets[key] = value if detached else _clone(value)
            continue
        previous = before[key]
        # Cached sparse components are our own detached baseline references,
        # not live simulation objects. Do not traverse terrain/collision trees
        # again for each moving vehicle frame.
        if previous is value:
            continue
        if isinstance(previous, dict) and isinstance(value, dict):
            patch = _object_delta(previous, value, detached)
            if patch:
                if not previous or not value:
                    sets[key] = value if detached else _clone(value)
                else:
                    objects[key] = patch
        elif isinstance(previous, (list, tuple)) and isinstance(value, (list, tuple)):
            patch = _list_delta(previous, value, detached)
            if patch is not None:
                if patch:
                    lists[key] = patch
            elif not _equal(previous, value):
                sets[key] = value if detached else _clone(value)
        elif not _equal(previous, value):
            sets[key] = value if detached else _clone(value)
    patch = {}
    if sets:
        patch['set'] = sets
    if removed:
        patch['remove'] = removed
    if objects:
        patch['objects'] = objects
    if lists:
        patch['lists'] = lists
    return patch


def _compact_trails(before, delta):
    """Keep the exact common suffix of an acknowledged NPC trajectory."""
    updates = delta.get('lists', {}).get('npcs', {})
    if updates.get('key') != 'slot' or 'patch' not in updates:
        return
    previous = {row['slot']: row for row in before['npcs']}
    for slot, change in updates['patch']:
        fields = change.get('set', {})
        current = fields.get('motionTrail')
        old = previous[slot].get('motionTrail')
        if (not current or not old or 'motionReset' in fields or 'motionReset' in change.get('remove', ())
                or not _motion_samples(old) or not _motion_samples(current)):
            continue
        # A long pause or teleport may leave no shared samples. The original
        # replacement stays in the packet unless every retained value matches.
        keep = _motion_overlap(old, current)
        if not keep:
            continue
        change['trail'] = [len(old)-keep, current[keep:]]
        del fields['motionTrail']
        if not fields:
            del change['set']


def _apply(before, patch):
    """Copy-on-write internal application; patch values are already detached."""
    result = before.copy()
    for key in patch.get('remove', ()):
        result.pop(key, None)
    result.update(patch.get('set', {}))
    if 'trail' in patch:
        drop, appended = patch['trail']
        result['motionTrail'] = before['motionTrail'][drop:] + appended
    for key, delta in patch.get('objects', {}).items():
        result[key] = _apply(result[key], delta)
    for key, delta in patch.get('lists', {}).items():
        identity = delta['key']
        rows = {row[identity]: row for row in result[key]}
        for ident in delta.get('remove', ()):
            rows.pop(ident, None)
        for ident, change in delta.get('patch', ()):
            rows[ident] = _apply(rows[ident], change)
        for row in delta.get('set', ()):
            rows[row[identity]] = row
        result[key] = [rows[ident] for ident in delta['order']] if 'order' in delta else list(rows.values())
    return result


class WorldInterest:
    """Coalesce distant cosmetic poses without dropping a single actor.

    Ordinary actors are fresh within 180 m, and remain fresh until beyond
    220 m. Scoped rendering has a 330 m far plane, so it uses 350/390 m instead.
    Outside that interest area, only pose fields may be up to one second old.
    Real player poses are never coalesced, regardless of distance.
    All identities, removals and non-pose fields remain current, including the
    global minimap roster. Gameplay transitions and entry into range refresh
    poses immediately. The player's own vehicle, service vehicles and active
    hospital/repair staff are never coalesced. Use one instance per connection/
    lease and reset on replacement.

    This is snapshot presentation only: no simulation, collision, hit detection,
    ownership, repair operation or stored world state is changed.
    """

    def __init__(self):
        self._lock = threading.RLock()
        self._entries = {}
        self._last_now = None
        self.stats = {'near': 0, 'far': 0, 'held': 0}

    @property
    def tracked(self):
        with self._lock:
            return len(self._entries)

    def reset(self):
        with self._lock:
            self._entries.clear()
            self._last_now = None
            self.stats = {'near': 0, 'far': 0, 'held': 0}

    @staticmethod
    def _position(value):
        return (isinstance(value, (list, tuple)) and len(value) == 3
                and all(type(v) in (int, float) and math.isfinite(v) for v in value))

    def filter(self, snapshot, now, scoped=False):
        if not isinstance(snapshot, dict):
            raise TypeError('A world snapshot must be an object')
        with self._lock:
            origin = snapshot.get('position')
            if not self._position(origin) or type(now) not in (int, float) or not math.isfinite(now):
                self.reset()
                return snapshot
            if self._last_now is not None and now < self._last_now:
                self._entries.clear()
            self._last_now = now
            enter_radius, exit_radius = (350., 390.) if scoped is True else (180., 220.)
            viewer, own_vehicle = snapshot.get('slot'), snapshot.get('vehicle')
            alive, result, stats = set(), snapshot, {'near': 0, 'far': 0, 'held': 0}
            for group, key, pose_fields in (
                    ('npcs', 'slot', ACTOR_POSE_FIELDS),
                    ('peers', 'slot', ACTOR_POSE_FIELDS),
                    ('vehicles', 'id', VEHICLE_POSE_FIELDS)):
                rows = snapshot.get(group)
                if not isinstance(rows, list) or _identity(rows, key) is None:
                    continue
                filtered, changed = [], False
                for row in rows:
                    ident = (group, row[key])
                    position = row.get('position')
                    if not self._position(position):
                        filtered.append(row)
                        continue
                    alive.add(ident)
                    previous = self._entries.get(ident)
                    own = (group == 'vehicles' and (row[key] == own_vehicle
                           or type(viewer) is int and viewer in (row.get('driverSlot'), row.get('passengerSlot'))))
                    service = group == 'vehicles' and (row.get('serviceMachine') or row.get('maintenanceService')
                              or (row.get('fireEngine') and (row.get('waterTarget') or row.get('siren')))
                              or row[key] in ('tow-service', 'ambulance', 'car-12'))
                    service = service or group in ('npcs', 'peers') and (
                        row.get('maintenanceRole') or row.get('hospitalRole') or row.get('medicalState')
                        or row.get('staffRole') or row.get('activity') == 'repair')
                    distance = math.hypot(position[0] - origin[0], position[2] - origin[2])
                    # A distant vehicle can complete most of a rocket-induced
                    # arc in a single far update interval. Keep the apex and
                    # landing visible, then resume normal distance filtering.
                    airborne = group == 'vehicles' and row.get('airborne')
                    nearby = group == 'peers' or own or service or airborne or distance <= (exit_radius if previous and previous['near'] else enter_radius)
                    if nearby:
                        # No need to retain near actor profiles/poses. A move
                        # outside the range captures a fresh sample that frame.
                        self._entries[ident] = {'near': True}
                        stats['near'] += 1
                        filtered.append(row)
                        continue
                    stats['far'] += 1
                    important = {field: row[field] for field in POSE_RESET_FIELDS if field in row}
                    refresh = (not previous or previous['near'] or now - previous['at'] >= 1.
                               or not _equal(previous['important'], important))
                    if refresh:
                        self._entries[ident] = {'near': False, 'at': now,
                            'pose': {field: _clone(row[field]) for field in pose_fields if field in row},
                            'important': _clone(important)}
                        filtered.append(row)
                    else:
                        held = {field: value for field, value in row.items() if field not in pose_fields}
                        held.update(previous['pose'])
                        filtered.append(held)
                        changed = True
                        stats['held'] += 1
                if changed:
                    if result is snapshot:
                        result = snapshot.copy()
                    result[group] = filtered
            # Bound memory by the current actor roster, including disappearing
            # groups. A respawn/rejoin cannot inherit an old absent entity's pose.
            self._entries = {key: value for key, value in self._entries.items() if key in alive}
            self.stats = stats
            return result


class WorldSyncChannel:
    """One connection's bounded state baseline. Public methods are serialized."""

    def __init__(self, *, trail_deltas=False):
        self.trail_deltas = trail_deltas
        self._lock = threading.RLock()
        self._state = None
        self._sequence = 0
        self._sparse_bytes = {}

    @property
    def sequence(self):
        with self._lock:
            return self._sequence

    @property
    def hints(self):
        with self._lock:
            state = self._state or {}
            return {'revision': state.get('revision', -1), 'sceneEpoch': state.get('sceneEpoch', -1)}

    def reset(self):
        """Drop the baseline. Use a fresh channel for a new connection/lease."""
        with self._lock:
            self._state = None
            self._sparse_bytes.clear()
            # Keep sequence monotonic on the same connection so late messages
            # cannot be mistaken for a newly initialized state.

    def encode(self, snapshot, ack=None, force_full=False, *, detached=False):
        if not isinstance(snapshot, dict):
            raise TypeError('A world snapshot must be an object')
        with self._lock:
            if self._sequence >= 9007199254740990:
                raise OverflowError('World synchronization sequence exhausted')
            before = self._state
            incoming = {key: value for key, value in (before or {}).items() if key in SPARSE_FIELDS}
            incoming.update(snapshot)
            # A global revision may re-emit unchanged native hospital geometry.
            # Compare exact typed bytes instead of traversing that tree in
            # Python under the simulation lock. Re-encode the input every time:
            # a reused source object may have been mutated in place.
            if detached:
                # The shared cache has already normalized and detached every
                # field. Preserve its copy-on-write references: do not marshal
                # the same geometry per socket, clone it again, or apply a
                # second reconstructed baseline.
                sparse_bytes = {}
                delta = None if before is None else _object_delta(before, incoming, True)
                after = incoming
            else:
                sparse_bytes = self._sparse_bytes.copy()
                cached_size = sum(map(len, sparse_bytes.values()))
                for key, value in snapshot.items():
                    if key not in SPARSE_FIELDS:
                        continue
                    encoded = _typed_bytes(value)
                    previous = sparse_bytes.pop(key, None)
                    cached_size -= len(previous) if previous is not None else 0
                    if encoded is None:
                        continue
                    if before is not None and key in before and encoded == previous:
                        incoming[key] = before[key]
                        encoded = previous
                    if cached_size + len(encoded) <= MAX_SPARSE_CACHE_BYTES:
                        sparse_bytes[key] = encoded
                        cached_size += len(encoded)
                if before is None:
                    after = _clone(incoming)
                    delta = None
                else:
                    delta = _object_delta(before, incoming)
                    after = _apply(before, delta)
            previous_sequence = self._sequence
            self._sequence += 1
            self._state = after
            self._sparse_bytes = sparse_bytes
            envelope = {'worldSync': VERSION, 'seq': self._sequence, 'base': 0}
            if before is None or force_full or type(ack) is not int or ack != previous_sequence:
                envelope['full'] = after
            else:
                envelope['base'] = previous_sequence
                if self.trail_deltas:
                    _compact_trails(before, delta)
                envelope['delta'] = delta
            return envelope
