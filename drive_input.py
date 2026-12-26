"""One pending continuous drive input per authenticated driver, never a replay queue."""
import math
import secrets
import threading


class DriveBuffer:
    """The socket may post a key change while simulation owns the world lock.

    Only bind/take/forget run under the world lock. The network side sees a
    short immutable description of the seat, never mutable simulation objects.
    Acceptance into the buffer is distinct from an authoritative driveAck.
    """
    def __init__(self):
        self.guard = threading.Lock()
        self.seats = {}
        self.pending = {}

    def forget(self, player):
        with self.guard:
            self.pending.pop(player, None)
            self.seats.pop(player, None)

    def bind(self, player, row, car):
        if (not car or car.get('owner') != player or row.get('vehicleRole') == 'passenger'
                or car.get('constructionMachine') or car.get('serviceMachine')):
            self.forget(player)
            return
        seat = (row['lease'], row['life'], car['id'], car.get('spawnSeq', 0), bool(car.get('fireEngine')))
        with self.guard:
            if self.seats.get(player) != seat:
                self.pending.pop(player, None)
                self.seats[player] = seat

    def post(self, player, data, now):
        seq, move = data.get('driveSeq'), data.get('drive')
        lease, life, vehicle = data.get('lease'), data.get('life'), data.get('vehicleId')
        brake = data.get('handbrake', False)
        horn = data.get('horn', False)
        water = data.get('water', False)
        # Anything except valid continuous steering goes through the normal
        # handler, including all dig/dump commands, errors and old clients.
        if (type(seq) is not int or not 0 <= seq <= 9007199254740991 or
                not isinstance(move, list) or len(move) != 2 or
                not all(type(v) in (float, int) and abs(v) <= 1.001 and math.isfinite(v) for v in move)
                or type(brake) is not bool or type(horn) is not bool or type(water) is not bool
                or type(life) is not int or
                not isinstance(lease, str) or not lease.isascii() or not isinstance(vehicle, str)
                or 'arm' in data or 'bucketAction' in data):
            return None
        with self.guard:
            seat = self.seats.get(player)
            if (not seat or not secrets.compare_digest(seat[0], lease)
                    or life != seat[1] or vehicle != seat[2] or (water and not seat[4])):
                return None
            previous = self.pending.get(player)
            if previous and seq <= previous[2]['driveSeq']:
                return {'applied': False, 'queued': False}
            # Keep one press when an entire tap lands between ticks. A
            # later release must still replace steering and the held state.
            press = (seq, now) if horn else (previous[3] if previous else None)
            self.pending[player] = (seat, now, dict(driveSeq=seq, drive=move[:], handbrake=brake,
                                                     vehicleId=vehicle, horn=horn, water=water), press)
        return {'applied': False, 'queued': True, 'queuedSeq': seq}

    def consume(self, world, now):
        with self.guard:
            if not self.pending:
                return
            batch, self.pending = self.pending, {}
        for player, (seat, arrived, data, press) in batch.items():
            row = world.players.get(player)
            if not row or row.get('vehicleRole') == 'passenger':
                continue
            car = world.traffic.get(row)
            if (not car or car.get('owner') != player or car.get('ownerLife') != row['life']
                    or (row['lease'], row['life'], car['id'], car.get('spawnSeq', 0), bool(car.get('fireEngine'))) != seat
                    or data['driveSeq'] <= row.get('driveSeq', -1) or now-arrived >= .8):
                continue
            # Preserve the original input expiry even across a delayed tick.
            fresh_press = press and press[0] > row.get('driveSeq', -1) and now - press[1] < .8
            if world.traffic.control(player, row, data, arrived, horn_edge=now if fresh_press else None):
                row['seen'] = max(row['seen'], arrived)
