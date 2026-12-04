"""Lossless, acknowledged world deltas over an authenticated connection.

This module transports state, not authority. The caller must bind a channel to
one authenticated player and the exact world lease, and discard it on leave.
Only one baseline is retained; a missing/stale acknowledgement requests a full
replacement instead of growing a resend queue. Use ``channel.hints`` when
building the next world snapshot, never the client's independent HTTP hints.
"""
import math
import marshal
import threading


VERSION = 1
# FreeWorld.snapshot deliberately omits these unchanged revision-cached fields.
# Every other field is ordinary snapshot state: omission deletes it, so events
# and one-shot correction flags cannot accidentally survive a partial update.
SPARSE_FIELDS = frozenset((
    'terrain', 'terrainVisual', 'sceneCollision', 'streetObjects',
    'serviceStation', 'hospital', 'impacts', 'scenery', 'villageRoads', 'blocks',
))
# Only signatures of the current sparse baseline are retained. The bound is
# independent of the wire format; a component which does not fit still diffs.
MAX_SPARSE_CACHE_BYTES = 64 * 1024 * 1024

# Only presentation samples are coalesced. Health, ownership, interaction state,
# object identity and every other field retain the current authoritative value.
ACTOR_POSE_FIELDS = frozenset((
    'position', 'yaw', 'velocity', 'moving', 'motionTime', 'serverTime', 'motionTrail',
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
    'seat', 'stance', 'weapon', 'activity', 'medicalState', 'maintenanceRole',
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


def _list_delta(before, after):
    if not before or not after:
        return None
    for key in ('id', 'slot'):
        old, new = _identity(before, key), _identity(after, key)
        if old is None or new is None:
            continue
        patch = {'key': key}
        removed = [ident for ident in old if ident not in new]
        added = [_clone(row) for ident, row in new.items() if ident not in old]
        updates = []
        for ident, row in new.items():
            if ident in old:
                diff = _object_delta(old[ident], row)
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


def _object_delta(before, after):
    if before is after:
        return {}
    # A changed door/cell must not recursively compare all the unchanged
    # bounds, pieces and repair metadata of tens of thousands of other cells.
    # Whole buildings have bounds too; limit this check to health-bearing rows.
    if 'bounds' in before and 'hp' in before and 'bounds' in after and 'hp' in after:
        encoded = _typed_bytes(after)
        if encoded is not None and encoded == _typed_bytes(before):
            return {}
    after = _mapping(after)
    sets, objects, lists = {}, {}, {}
    removed = [key for key in before if key not in after]
    for key, value in after.items():
        if key not in before:
            sets[key] = _clone(value)
            continue
        previous = before[key]
        # Cached sparse components are our own detached baseline references,
        # not live simulation objects. Do not traverse terrain/collision trees
        # again for each moving vehicle frame.
        if previous is value:
            continue
        if isinstance(previous, dict) and isinstance(value, dict):
            patch = _object_delta(previous, value)
            if patch:
                if not previous or not value:
                    sets[key] = _clone(value)
                else:
                    objects[key] = patch
        elif isinstance(previous, (list, tuple)) and isinstance(value, (list, tuple)):
            patch = _list_delta(previous, value)
            if patch is not None:
                if patch:
                    lists[key] = patch
            elif not _equal(previous, value):
                sets[key] = _clone(value)
        elif not _equal(previous, value):
            sets[key] = _clone(value)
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


def _apply(before, patch):
    """Copy-on-write internal application; patch values are already detached."""
    result = before.copy()
    for key in patch.get('remove', ()):
        result.pop(key, None)
    result.update(patch.get('set', {}))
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
                              or row[key] in ('tow-service', 'ambulance', 'car-12'))
                    service = service or group in ('npcs', 'peers') and (
                        row.get('maintenanceRole') or row.get('hospitalRole') or row.get('medicalState')
                        or row.get('staffRole') or row.get('activity') == 'repair')
                    distance = math.hypot(position[0] - origin[0], position[2] - origin[2])
                    nearby = group == 'peers' or own or service or distance <= (exit_radius if previous and previous['near'] else enter_radius)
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

    def __init__(self):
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

    def encode(self, snapshot, ack=None, force_full=False):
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
                envelope['delta'] = delta
            return envelope
