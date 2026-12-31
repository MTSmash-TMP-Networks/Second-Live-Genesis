"""Build the optional exact server kernels with the interpreter's own ABI."""
import argparse
import os
import shutil
from pathlib import Path
import shlex
import subprocess
import sys
import sysconfig

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument('--output', type=Path, default=root)
args = parser.parse_args()
args.output.mkdir(parents=True, exist_ok=True)
target = args.output / ('_server_geometry' + sysconfig.get_config_var('EXT_SUFFIX'))
compiler = shlex.split(os.environ.get('CC') or sysconfig.get_config_var('CC') or 'cc')
if not shutil.which(compiler[0]) and not os.environ.get('CC'):
    compiler = ['cc']
# Never contract intermediates to FMA or use approximate/fast floating point.
flags = ['-O3', '-fPIC', '-ffp-contract=off', '-fno-fast-math',
         '-I'+sysconfig.get_paths()['include']]
link = ['-shared'] if sys.platform != 'darwin' else ['-bundle', '-undefined', 'dynamic_lookup']
subprocess.run(compiler + flags + link + [str(root/'server_geometry.c'), '-o', str(target), '-lm'], check=True)
print(target)
