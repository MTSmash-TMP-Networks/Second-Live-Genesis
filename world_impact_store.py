"""Best-effort asynchronous persistence of *cosmetic* world impact marks.

All gameplay damage/HP remains authoritative and durably committed by the
existing game logic. Only visual decals are coalesced here: losing the last
few cosmetic marks on a hard crash is acceptable; gameplay state is not lost.
"""
import json
import logging
import sqlite3
import threading
import time
from contextlib import closing


class ImpactPersistence:
    """Single writer, latest snapshot wins, only changed rows are written."""

    def __init__(self, path, persisted_marks):
        self.path = path
        self._persisted = {row['id'] for row in persisted_marks}
        self._pending = None
        self._generation = 0
        self._committed = 0
        self._closing = False
        self._gate = threading.Lock()
        self._event = threading.Event()
        self._thread = threading.Thread(target=self._run, name='second-live-impact-saver', daemon=True)
        self._thread.start()

    def update(self, marks):
        # Caller holds world lock; copy only references to stable mark objects.
        # Never connect to SQLite or serialize JSON in the gameplay thread.
        with self._gate:
            if self._closing:
                raise RuntimeError('Impact saver already stopped')
            self._pending = tuple(marks)
            self._generation += 1
            self._event.set()

    def _run(self):
        warned_at = 0.
        while True:
            self._event.wait()
            with self._gate:
                closing = self._closing
            if not closing:
                # Coalesce rapid M16 impacts before a single SQLite commit.
                time.sleep(.075)
            with self._gate:
                snapshot = self._pending
                generation = self._generation
                closing = self._closing
            if snapshot is None:
                if closing:
                    return
                with self._gate:
                    if self._pending is None:
                        self._event.clear()
                continue
            current = {row['id'] for row in snapshot}
            added = [row for row in snapshot if row['id'] not in self._persisted]
            deleted = self._persisted - current
            try:
                if added or deleted:
                    with closing_db(sqlite3.connect(self.path, timeout=15.)) as db, db:
                        if deleted:
                            db.executemany('DELETE FROM free_impacts WHERE id=?', ((i,) for i in deleted))
                        if added:
                            db.executemany(
                                'INSERT INTO free_impacts(id,target,mark) VALUES(?,?,?)',
                                ((row['id'], row['target'],
                                  json.dumps({k:v for k,v in row.items() if k != 'id'},
                                             separators=(',',':'))) for row in added))
                self._persisted = current
                with self._gate:
                    self._committed = generation
                    if generation == self._generation:
                        self._pending = None
                        self._event.clear()
                        if self._closing:
                            return
            except (OSError, sqlite3.Error):
                now = time.monotonic()
                if now - warned_at > 10:
                    warned_at = now
                    logging.exception('Deferred cosmetic impact persistence failed; retrying')
                time.sleep(.2)

    def flush(self, timeout=5.):
        """Wait for most recent cosmetic marks; used for tests and shutdown."""
        self._event.set()
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            with self._gate:
                if self._pending is None:
                    return True
            time.sleep(.01)
        return False

    def close(self):
        with self._gate:
            self._closing = True
            self._event.set()
        self._thread.join(timeout=5.)
        if self._thread.is_alive():
            logging.warning('Cosmetic impact writer did not finish during shutdown')


# Python sqlite Connection's context manager commits but does NOT close.
closing_db = closing
