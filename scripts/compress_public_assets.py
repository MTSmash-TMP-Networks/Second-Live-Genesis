"""Generate lossless, content-addressed HTTP gzip representations at build time.

Original GLBs, manifests, and their hashes remain unchanged. The server serves
these private sidecars only for the matching original and negotiated encoding.
No live compression or quality changes.
"""
from concurrent.futures import ThreadPoolExecutor
import gzip
import hashlib
import os
from pathlib import Path
import shutil
import sys
import tempfile
import zlib

MIN_BYTES = 128 * 1024
MIN_SAVING = 0.05


def prepare(web):
    web = Path(web)
    output = web / '.asset-wire'
    output.mkdir(parents=True, exist_ok=True)
    # Serialize each individual file in bounded chunks; only a few compressors
    # run concurrently on the build host, never in the game runtime.
    sources = sorted({p for folder in ('polyhaven', 'avatars/data')
                      for p in (web / 'assets' / folder).rglob('*.glb')
                      if p.is_file() and not p.is_symlink() and p.stat().st_size >= MIN_BYTES})

    def compress(source):
        with source.open('rb') as raw:
            size = os.fstat(raw.fileno()).st_size
            digest = hashlib.file_digest(raw, 'sha256').hexdigest()
            target = output / (digest + '.gz')
            if target.is_file() and target.stat().st_size <= size * (1 - MIN_SAVING):
                # Native builds can reuse verified sidecars from an earlier build.
                try:
                    with gzip.open(target, 'rb') as cached:
                        if hashlib.file_digest(cached, 'sha256').hexdigest() == digest:
                            return size, target.stat().st_size, target
                except (OSError, EOFError, zlib.error):
                    pass
            fd, temp = tempfile.mkstemp(dir=output, suffix='.tmp')
            try:
                raw.seek(0)
                with os.fdopen(fd, 'wb') as out:
                    with gzip.GzipFile(filename='', mode='wb', fileobj=out,
                                       compresslevel=5, mtime=0) as encoded:
                        shutil.copyfileobj(raw, encoded, 256 * 1024)
                wire_size = os.stat(temp).st_size
                if wire_size <= size * (1 - MIN_SAVING):
                    os.replace(temp, target)
                    return size, wire_size, target
                return size, size, None
            finally:
                Path(temp).unlink(missing_ok=True)

    with ThreadPoolExecutor(max_workers=min(4, os.cpu_count() or 1)) as workers:
        results = list(workers.map(compress, sources))
    keep = {r[2] for r in results if r[2]}
    for path in output.glob('*.gz'):
        if path not in keep:
            path.unlink()
    original, wire = sum(r[0] for r in results), sum(r[1] for r in results)
    print(f'Lossless HTTP assets: {len(keep)}/{len(sources)} GLBs; '
          f'{original:,} -> {wire:,} bytes ({100 * (1-wire/original) if original else 0:.1f}% saved)', flush=True)
    return original, wire


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit('Usage: compress_public_assets.py WEB_ROOT')
    prepare(sys.argv[1])
