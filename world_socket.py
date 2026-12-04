"""Bounded RFC 6455 transport for the existing authenticated game host.

No new listening port or dependency: the normal HTTP server upgrades this one
route. World permissions and simulation remain in server.py / FreeWorld.
Only masked browser text messages are accepted; compression is an explicitly
negotiated gzip *application payload*, not a WebSocket extension.
"""
import base64
import binascii
import gzip
import hashlib
import json
import struct


MAX_MESSAGE = 16 * 1024
# Native hospital geometry and its collision index exceed the old 8 MiB
# logical limit even though their gzip payload is small. Bound logical JSON
# separately from compressed frames; both limits stay finite on the client.
MAX_RESPONSE = 64 * 1024 * 1024
MAX_COMPRESSED_RESPONSE = 8 * 1024 * 1024


def _invalid_constant(_value):
    raise ValueError('JSON-Zahlen muessen endlich sein')


class SocketProtocolError(Exception):
    def __init__(self, message, code=1002):
        super().__init__(message)
        self.code = code


def accept_key(headers):
    if (headers.get('Upgrade', '').lower() != 'websocket'
            or 'upgrade' not in {v.strip().lower() for v in headers.get('Connection', '').split(',')}
            or headers.get('Sec-WebSocket-Version') != '13'):
        raise ValueError('WebSocket Version 13 erwartet')
    key = headers.get('Sec-WebSocket-Key', '')
    try:
        if len(base64.b64decode(key, validate=True)) != 16:
            raise ValueError('Ungueltiger WebSocket-Schluessel')
    except (binascii.Error, ValueError):
        raise ValueError('Ungueltiger WebSocket-Schluessel') from None
    return base64.b64encode(hashlib.sha1((key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').encode('ascii')).digest()).decode('ascii')


class WorldSocket:
    def __init__(self, source, connection):
        self.source = source
        self.connection = connection
        self.gzip = False
        self.closed = False

    def _read(self, size):
        data = self.source.read(size)
        if len(data) != size:
            raise EOFError('WebSocket getrennt')
        return data

    def send(self, payload, opcode=1):
        if len(payload) > (MAX_COMPRESSED_RESPONSE if opcode == 2 else MAX_RESPONSE):
            raise SocketProtocolError('Weltantwort zu gross', 1009)
        size = len(payload)
        header = bytes((0x80 | opcode, size)) if size < 126 else (
            bytes((0x80 | opcode, 126)) + struct.pack('!H', size) if size < 65536 else
            bytes((0x80 | opcode, 127)) + struct.pack('!Q', size))
        # A slow receiver cannot accumulate an application-side send queue or
        # retain a game lock. The caller creates snapshots before this write.
        self.connection.sendall(header + payload)

    def send_json(self, value, compress=False):
        payload = json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode('utf-8')
        if len(payload) > MAX_RESPONSE:
            raise SocketProtocolError('Weltantwort zu gross', 1009)
        if self.gzip and compress and len(payload) >= 2048:
            packed = gzip.compress(payload, compresslevel=1, mtime=0)
            if len(packed) < len(payload) and len(packed) <= MAX_COMPRESSED_RESPONSE:
                self.send(packed, 2)
                return len(packed)
        self.send(payload)
        return len(payload)

    def receive(self):
        chunks, total, fragmented = [], 0, False
        # Bound fragmented/control-frame work as well as payload bytes.
        for _ in range(128):
            first, second = self._read(2)
            final, opcode, length = bool(first & 0x80), first & 15, second & 127
            if first & 0x70 or not second & 0x80:
                raise SocketProtocolError('Maskierte WebSocket-Daten erwartet')
            if length == 126:
                length = struct.unpack('!H', self._read(2))[0]
                if length < 126:
                    raise SocketProtocolError('Ungueltige Frame-Laenge')
            elif length == 127:
                length = struct.unpack('!Q', self._read(8))[0]
                if length < 65536 or length >= 2 ** 63:
                    raise SocketProtocolError('Ungueltige Frame-Laenge')
            control = opcode >= 8
            if control and (not final or length > 125):
                raise SocketProtocolError('Ungueltiger Steuerframe')
            if length > MAX_MESSAGE or not control and total + length > MAX_MESSAGE:
                raise SocketProtocolError('Weltauftrag zu gross', 1009)
            mask = self._read(4)
            payload = bytes(byte ^ mask[i % 4] for i, byte in enumerate(self._read(length)))
            if opcode == 8:
                if len(payload) == 1:
                    raise SocketProtocolError('Ungueltiger Abschluss')
                if payload:
                    code = struct.unpack('!H', payload[:2])[0]
                    if not (code in (1000, 1001, 1002, 1003, 1007, 1008, 1009, 1010, 1011, 1012, 1013, 1014) or 3000 <= code <= 4999):
                        raise SocketProtocolError('Ungueltiger Abschlusscode')
                    try:
                        payload[2:].decode('utf-8')
                    except UnicodeDecodeError:
                        raise SocketProtocolError('Ungueltiger UTF-8-Abschluss', 1007) from None
                self.send(payload, 8)
                self.closed = True
                raise EOFError('WebSocket beendet')
            if opcode == 9:
                self.send(payload, 10)
                continue
            if opcode == 10:
                continue
            if opcode == 2:
                raise SocketProtocolError('JSON-Text erwartet', 1003)
            if opcode not in (0, 1) or opcode == 0 and not fragmented or opcode == 1 and fragmented:
                raise SocketProtocolError('Ungueltige Fragmentfolge')
            fragmented = not final
            total += length
            chunks.append(payload)
            if final:
                try:
                    text = b''.join(chunks).decode('utf-8')
                except UnicodeDecodeError:
                    raise SocketProtocolError('Ungueltiger UTF-8-Text', 1007) from None
                try:
                    value = json.loads(text, parse_constant=_invalid_constant)
                except (ValueError, RecursionError):
                    raise SocketProtocolError('Ungueltiger JSON-Auftrag', 1007) from None
                if not isinstance(value, dict):
                    raise SocketProtocolError('JSON-Objekt erwartet', 1007)
                return value
        raise SocketProtocolError('Zu viele WebSocket-Fragmente', 1008)

    def close(self, code=1000):
        if not self.closed:
            self.closed = True
            try:
                self.send(struct.pack('!H', code), 8)
            except OSError:
                pass
