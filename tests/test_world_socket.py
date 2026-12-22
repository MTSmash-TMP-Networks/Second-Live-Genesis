"""Bounded frame parsing and authenticated real HTTP->WebSocket upgrade."""
import base64
import gzip
import io
import json
import socket
import struct
import tempfile
import threading
import unittest
import urllib.request
from unittest.mock import patch

import server
from world_socket import (WorldSocket, SocketProtocolError, accept_key, MAX_MESSAGE,
                          MAX_RESPONSE, MAX_COMPRESSED_RESPONSE)


def frame(payload, opcode=1, final=True, masked=True):
    if isinstance(payload, dict):payload=json.dumps(payload).encode()
    flag=0x80 if masked else 0
    n=len(payload)
    prefix=bytes(((0x80 if final else 0)|opcode,flag|n)) if n<126 else (
        bytes(((0x80 if final else 0)|opcode,flag|126))+struct.pack('!H',n) if n<65536 else
        bytes(((0x80 if final else 0)|opcode,flag|127))+struct.pack('!Q',n))
    mask=b'\x11\x22\x33\x44'
    return prefix+(mask+bytes(v^mask[i%4] for i,v in enumerate(payload)) if masked else payload)


def read_frame(source):
    first,second=source.read(2)
    n=second&127
    if n==126:n=struct.unpack('!H',source.read(2))[0]
    if n==127:n=struct.unpack('!Q',source.read(8))[0]
    payload=source.read(n)
    return first&15,payload


class Sink:
    def __init__(self):self.body=b''
    def sendall(self,value):self.body+=value


class SocketFramesTest(unittest.TestCase):
    def test_fragmented_utf8_and_interleaved_ping(self):
        raw=json.dumps({'text':'Grüße'},ensure_ascii=False).encode()
        sink=Sink()
        wire=WorldSocket(io.BytesIO(frame(raw[:11],final=False)+frame(b'check',9)+frame(raw[11:],0)),sink)
        self.assertEqual(wire.receive(),{'text':'Grüße'})
        self.assertEqual(read_frame(io.BytesIO(sink.body)),(10,b'check'))

    def test_invalid_mask_order_size_and_utf8_are_rejected(self):
        for raw,code in [(frame(b'{}',masked=False),1002),(frame(b'{}',opcode=0),1002),
                         (frame(b'x'*(MAX_MESSAGE+1)),1009),(frame(b'\xff'),1007),
                         (frame(b'{"yaw":NaN}'),1007),
                         (frame(b'bad',9,final=False),1002)]:
            with self.subTest(code=code):
                with self.assertRaises(SocketProtocolError) as caught:WorldSocket(io.BytesIO(raw),Sink()).receive()
                self.assertEqual(caught.exception.code,code)

    def test_gzip_is_exact_and_only_used_when_negotiated(self):
        value={'id':1,'ok':True,'result':{'revision':1,'npcs':[{'slot':i,'position':[0,0,0]} for i in range(120)]}}
        sink=Sink();wire=WorldSocket(io.BytesIO(),sink)
        wire.send_json(value,compress=True)
        opcode,plain=read_frame(io.BytesIO(sink.body));self.assertEqual(opcode,1)
        sink.body=b'';wire.gzip=True;wire.send_json(value,compress=True)
        opcode,packed=read_frame(io.BytesIO(sink.body));self.assertEqual(opcode,2)
        self.assertEqual(gzip.decompress(packed),plain)
        self.assertLess(len(packed),len(plain))

    def test_large_native_geometry_keeps_separate_wire_and_decoded_limits(self):
        # A real hospital contains many original collision pieces in both
        # its building state and scene index. Exercise that JSON shape, not
        # a small compressed-only fixture that misses the old 8 MiB gate.
        part={'kind':'hospital-part','hp':100,'solid':True,
              'bounds':[[.125,.25,-.375],[.4,2.4,.15]],
              'pieces':[{'bounds':[[.125,.25,-.375],[.4,.6,.15]]} for _ in range(8)]}
        parts=[{**part,'id':f'hospital-native-{i}'} for i in range(12000)]
        value={'id':1,'ok':True,'result':{'hospital':{'parts':parts},
                                       'sceneCollision':{'buildings':parts}}}
        raw=json.dumps(value,separators=(',',':'),ensure_ascii=False).encode()
        self.assertGreater(len(raw),8*1024*1024)
        self.assertLess(len(raw),MAX_RESPONSE)
        sink=Sink();wire=WorldSocket(io.BytesIO(),sink);wire.gzip=True
        wire.send_json(value,compress=True)
        opcode,packed=read_frame(io.BytesIO(sink.body))
        self.assertEqual(opcode,2)
        self.assertLessEqual(len(packed),MAX_COMPRESSED_RESPONSE)
        self.assertEqual(gzip.decompress(packed),raw)
        # Browsers without gzip support retain the same logical capacity.
        sink.body=b'';wire.gzip=False;wire.send_json(value,compress=True)
        self.assertEqual(read_frame(io.BytesIO(sink.body)),(1,raw))
        # Neither an oversized binary frame nor an oversized logical state
        # may be written, even when the latter would compress to very little.
        sink.body=b''
        with self.assertRaises(SocketProtocolError) as caught:
            wire.send(b'x'*(MAX_COMPRESSED_RESPONSE+1),2)
        self.assertEqual(caught.exception.code,1009);self.assertEqual(sink.body,b'')
        wire.gzip=True
        with self.assertRaises(SocketProtocolError) as caught:
            wire.send_json({'geometry':'x'*MAX_RESPONSE},compress=True)
        self.assertEqual(caught.exception.code,1009);self.assertEqual(sink.body,b'')

    def test_rfc_handshake(self):
        self.assertEqual(accept_key({'Upgrade':'websocket','Connection':'keep-alive, Upgrade',
            'Sec-WebSocket-Version':'13','Sec-WebSocket-Key':'dGhlIHNhbXBsZSBub25jZQ=='}),'s3pPLMBiTxaQ9kYGzzhZRbK+xOo=')


class SocketHostTest(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.srv=server.create_server(port=0,data_dir=self.tmp.name,token='private-host-key',world_capture=True)
        self.thread=threading.Thread(target=self.srv.serve_forever,daemon=True);self.thread.start()
        self.host=f'127.0.0.1:{self.srv.server_port}';self.cookie='';self.connections=[]
        self.profile=self.http('/api/account',{'action':'register','nickname':'Wire Test',
            'email':'wire@example.invalid','password':'Strong-wire-password-123'})
        self.http('/api/game')
        self.world=self.srv.RequestHandlerClass.free_world_simulation
        self.player=next(iter(self.world.day.rooms))
        self.initial=self.world.enter(self.player,self.profile)

    def tearDown(self):
        for connection,source in self.connections:
            source.close();connection.close()
        self.srv.shutdown();self.srv.server_close();self.thread.join();self.tmp.cleanup()

    def http(self,path,data=None):
        req=urllib.request.Request('http://'+self.host+path,data=None if data is None else json.dumps(data).encode(),
            headers={'Cookie':self.cookie,'Content-Type':'application/json','X-SecondLive-Token':'private-host-key'})
        with urllib.request.urlopen(req,timeout=5) as response:
            if response.headers.get('Set-Cookie'):self.cookie=response.headers['Set-Cookie'].split(';')[0]
            return json.loads(response.read())

    def connect(self,origin=None,cookie=None):
        connection=socket.create_connection(('127.0.0.1',self.srv.server_port),timeout=3)
        source=connection.makefile('rb');self.connections.append((connection,source))
        key=base64.b64encode(b'world-connection').decode()
        request=(f'GET /api/free-world/socket HTTP/1.1\r\nHost: {self.host}\r\n'
                 f'Origin: {origin or "http://"+self.host}\r\nCookie: {self.cookie if cookie is None else cookie}\r\n'
                 'Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\n'
                 f'Sec-WebSocket-Key: {key}\r\n\r\n')
        connection.sendall(request.encode());status=int(source.readline().split()[1])
        while source.readline()!=b'\r\n':pass
        return connection,source,status

    def send(self,connection,source,data):
        connection.sendall(frame(data));opcode,raw=read_frame(source)
        self.assertIn(opcode,(1,2))
        return json.loads(gzip.decompress(raw) if opcode==2 else raw),len(raw)

    def move(self):
        return {'action':'update','lease':self.initial['lease'],'life':self.initial['life'],
                'position':self.initial['position'],'yaw':0,'weapon':None,'stance':'walk','revision':999999,'sceneEpoch':999999}

    def test_origin_account_token_and_world_lease_are_required(self):
        self.assertEqual(self.connect(origin='https://other.invalid')[2],403)
        self.assertEqual(self.connect(cookie='')[2],401)
        connection,source,status=self.connect();self.assertEqual(status,101)
        value,_=self.send(connection,source,{'protocol':1,'token':'wrong'})
        self.assertEqual(value['status'],401)
        connection,source,status=self.connect()
        ready,_=self.send(connection,source,{'protocol':1,'token':'private-host-key'})
        self.assertTrue(ready['ready'])
        result,_=self.send(connection,source,{'id':1,'data':{**self.move(),'lease':'wrong'}})
        self.assertEqual(result['status'],409)
        self.assertEqual(self.world.players[self.player]['lease'],self.initial['lease'])

    def test_full_delta_resync_and_conflict_do_not_repeat_state_or_close_socket(self):
        connection,source,status=self.connect();self.assertEqual(status,101)
        ready,_=self.send(connection,source,{'protocol':1,'token':'private-host-key','gzip':True})
        self.assertTrue(ready['ready'])
        first,full_bytes=self.send(connection,source,{'id':1,'ack':0,'data':self.move()})
        packet=first['result'];self.assertIn('full',packet)
        self.assertIn('sceneCollision',packet['full'],'client hints cannot suppress connection baseline')
        second,delta_bytes=self.send(connection,source,{'id':2,'ack':packet['seq'],'data':self.move()})
        delta=second['result'];self.assertIn('delta',delta)
        self.assertLess(delta_bytes,full_bytes)
        # A normal gameplay conflict must not require a new socket or repeat
        # the previous action. The next update continues the same baseline.
        conflict,_=self.send(connection,source,{'id':3,'ack':delta['seq'],'data':{**self.move(),'action':'sit','id':'missing'}})
        self.assertEqual(conflict['status'],409)
        synced,_=self.send(connection,source,{'id':4,'ack':-1,'data':self.move()})
        self.assertIn('full',synced['result'])
        self.assertEqual(synced['result']['full']['hp'],self.world.players[self.player]['hp'])

    def test_large_world_delta_encoding_does_not_hold_simulation_lock(self):
        # Original multi-floor snapshots can require large marshal/diff/JSON
        # operations. A different simulation tick must remain free to acquire
        # its authoritative lock while this client's delta is encoded.
        connection, source, status = self.connect()
        self.assertEqual(status, 101)
        ready, _ = self.send(connection, source, {'protocol': 1, 'token': 'private-host-key', 'gzip': True})
        self.assertTrue(ready['ready'])
        original = server.WorldSyncChannel.encode
        observed = []
        lamp = next(iter(self.world.street_furniture.values()))

        def observe(channel, snapshot, ack=None, force_full=False, *, detached=False):
            self.assertTrue(detached, 'Only detached snapshots can be encoded outside the lock')
            acquired = threading.Event()
            def probe():
                if self.world.lock.acquire(timeout=.25):
                    try:
                        acquired.set()
                        # A concurrent authoritative mutation while the first
                        # baseline is being encoded must not corrupt that
                        # historical snapshot or its subsequent delta.
                        if not observed:self.world.damage_street_furniture(lamp['id'], 100)
                    finally:self.world.lock.release()
            thread = threading.Thread(target=probe)
            thread.start();thread.join(timeout=1.)
            observed.append(acquired.is_set())
            return original(channel, snapshot, ack, force_full, detached=detached)

        with patch.object(server.WorldSyncChannel, 'encode', observe):
            first, _ = self.send(connection, source, {'id': 1, 'ack': 0, 'data': self.move()})
            second, _ = self.send(connection, source, {'id': 2, 'ack': first['result']['seq'], 'data': self.move()})
        self.assertTrue(first['ok'] and second['ok'])
        self.assertEqual(observed, [True, True], 'World snapshot encoding blocked the shared simulation tick')
        before = next(item for item in first['result']['full']['streetObjects'] if item['id'] == lamp['id'])
        self.assertEqual(before['hp'], 100, 'Snapshot must be frozen before another tick mutates live furniture')
        delta = second['result']['delta']
        street = delta.get('set', {}).get('streetFurniture') or delta.get('objects', {}).get('streetFurniture', {}).get('set', {})
        self.assertEqual(street.get(lamp['id']), 0,
                         'The next delta must carry the new damage without corrupting the previous snapshot')

    def test_http_fallback_accepts_the_same_bounded_walk_trail_as_socket(self):
        # A normal maximum-length browser trail can exceed the old HTTP-only
        # 4096-byte cap with full-precision floats, despite tiny valid steps.
        trail=[[-.12345678901234567-i*.000123456789012345,
                 .12345678901234567+i*.000123456789012345,
                 133.12345678901234-i*.000123456789012345] for i in range(64)]
        row=self.world.players[self.player]
        with self.world.lock:
            row.update(position=trail[0][:],move_at=self.world.clock()-.1)
        data={**self.move(),'action':'walk_sync','position':trail[-1],
              'yaw':.4487989505128276,'walkTrail':trail,'view':'normal'}
        compact=json.dumps(data,separators=(',',':')).encode()
        self.assertGreater(len(compact),4096)
        self.assertLessEqual(len(json.dumps(data).encode()),MAX_MESSAGE)
        accepted=self.http('/api/free-world',data)
        self.assertFalse(accepted['corrected'])
        self.assertEqual(accepted['position'],[round(v,4) for v in trail[-1]])
        with self.assertRaises(urllib.error.HTTPError) as caught:
            self.http('/api/free-world',{**data,'padding':'x'*MAX_MESSAGE})
        self.assertEqual(caught.exception.code,413)


if __name__=='__main__':unittest.main()
