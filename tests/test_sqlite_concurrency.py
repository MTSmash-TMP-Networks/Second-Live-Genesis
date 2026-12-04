"""Regression: ordinary game readers must not stall behind a pending writer."""
import sqlite3
import tempfile
import unittest
from pathlib import Path

from server import GameStore
from world_capture import CaptureStore


class SQLiteConcurrencyTest(unittest.TestCase):
    def test_persistent_store_uses_wal_and_readers_survive_writer(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            capture = CaptureStore(root)
            game = GameStore(root)
            for path in (capture.db, game.path):
                with sqlite3.connect(path) as db:
                    self.assertEqual(db.execute("PRAGMA journal_mode").fetchone()[0], "wal")
            # Leave an uncommitted write in flight, then read on a separate
            # connection. This would block with rollback journaling.
            with sqlite3.connect(game.path, timeout=0.1) as writer:
                writer.execute("BEGIN IMMEDIATE")
                writer.execute("UPDATE progress SET unlocked=unlocked WHERE id=1")
                self.assertIn("objects", game.state())
                writer.rollback()
            with sqlite3.connect(capture.db, timeout=0.1) as writer:
                writer.execute("BEGIN IMMEDIATE")
                writer.execute("UPDATE players SET region=region")
                with capture.tx(False) as reader:
                    self.assertEqual(reader.execute("SELECT COUNT(*) FROM players").fetchone()[0], 0)
                writer.rollback()


if __name__ == "__main__":
    unittest.main()
