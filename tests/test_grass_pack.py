"""Only the optional, packaged grass field is a public nature asset."""
import hashlib
import http.client
import json
import os
from pathlib import Path
import struct
import tempfile
import threading
import unittest
from unittest.mock import patch

import server


NATURE = '/assets/polyhaven/nature/'
FIELD = NATURE + 'grass-field.bin'
MANIFEST = NATURE + 'manifest.json'


def fixture(value):
    jpg = b'\xff\xd8\xff' + value * 300255
    png = b'\x89PNG\r\n\x1a\n' + bytes(214740)
    return struct.pack('<8sII', b'SLGRASS1', len(jpg), len(png)) + bytes(240) + jpg + png


class GrassPackTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        data = Path(tmp.name) / 'data'
        self.pack = data / 'world-grass' / 'grass-field.bin'
        web = Path(tmp.name) / 'web'
        nature = web / 'assets' / 'polyhaven' / 'nature'
        nature.mkdir(parents=True)
        self.original = b'{"files":[{"file":"nature/grass.jpg"}],"textures":{}}\n'
        (nature / 'manifest.json').write_bytes(self.original)
        self.enterContext(patch.object(server, 'WEB', web))
        self.srv = server.create_server(port=0, data_dir=data)
        thread = threading.Thread(target=self.srv.serve_forever, args=(.01,), daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(self.srv.server_close)
        self.addCleanup(self.srv.shutdown)

    def request(self, path, status=200, method='GET', **headers):
        conn = http.client.HTTPConnection('127.0.0.1', self.srv.server_port, timeout=3)
        try:
            conn.request(method, path, headers=headers)
            response = conn.getresponse()
            self.assertEqual(response.status, status)
            return response.headers, response.read()
        finally:
            conn.close()

    def assert_absent(self):
        self.assertEqual(self.request(MANIFEST)[1], self.original)
        self.request(FIELD, 404)

    def test_hot_install_replacement_and_removal(self):
        self.assert_absent()
        self.pack.parent.mkdir()
        first = fixture(b'A')
        self.pack.write_bytes(first)
        digest = hashlib.sha256(first).hexdigest()
        headers, body = self.request(MANIFEST)
        self.assertEqual(headers['Cache-Control'], 'no-store')
        manifest = json.loads(body)
        record = dict(file='grass-field.bin', bytes=len(first), sha256=digest)
        self.assertEqual(manifest['grassField'], record)
        self.assertEqual(manifest['files'], [{'file': 'nature/grass.jpg'}, dict(record, file='nature/grass-field.bin')])
        headers, body = self.request(FIELD)
        self.assertEqual(body, first)
        self.assertEqual(headers['Content-Type'], 'application/octet-stream')
        self.assertEqual(headers['ETag'], '"' + digest + '"')
        self.assertEqual(headers['Cache-Control'], 'public, max-age=3600')
        versioned = FIELD + '?v=' + digest[:16]
        head, body = self.request(versioned, method='HEAD')
        self.assertEqual(body, b'')
        self.assertEqual(int(head['Content-Length']), len(first))
        self.assertEqual(head['ETag'], headers['ETag'])
        self.assertIn('immutable', head['Cache-Control'])
        conditional = {'If-None-Match': headers['ETag']}
        self.request(versioned, 304, **conditional)

        # An installer can swap equal-length packs while the server is live.
        second = fixture(b'B')
        replacement = self.pack.with_suffix('.tmp')
        replacement.write_bytes(second)
        replacement.replace(self.pack)
        fresh, body = self.request(versioned, **conditional)
        self.assertEqual(body, second)
        self.assertNotIn('immutable', fresh['Cache-Control'])
        digest = hashlib.sha256(second).hexdigest()
        self.assertEqual(fresh['ETag'], '"' + digest + '"')
        self.assertEqual(json.loads(self.request(MANIFEST)[1])['grassField']['sha256'], digest)
        self.pack.unlink()
        self.assert_absent()

    def test_invalid_or_unrelated_content_is_never_served(self):
        self.pack.parent.mkdir()
        good = fixture(b'A')
        for invalid in [b'glTF' + good[4:], good[:-1], good + b'x',
                        good[:8] + struct.pack('<II', 0xffffffff, 0) + good[16:],
                        good[:256] + b'x' + good[257:], good[:-214748] + b'x' + good[-214747:]]:
            self.pack.write_bytes(invalid)
            self.assert_absent()
        self.pack.unlink()
        source = self.pack.with_name('source.glb')
        source.write_bytes(good)
        self.request(NATURE + 'source.glb', 404)
        self.request(NATURE + '..%2fworld-grass%2fsource.glb', 404)
        self.pack.symlink_to(source)
        self.assert_absent()
        self.pack.unlink()
        source.rename(self.pack)
        moved = self.pack.parent.rename(self.pack.parent.with_name('private'))
        self.pack.parent.symlink_to(moved, target_is_directory=True)
        self.assert_absent()


if __name__ == '__main__':
    unittest.main()
