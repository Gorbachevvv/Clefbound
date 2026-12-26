"""Fetch the official Windows Rust components into .tools without changing PATH or the registry."""
import hashlib
from pathlib import Path
import subprocess
import tomllib

root = Path(__file__).resolve().parents[1] / '.tools'
root.mkdir(exist_ok=True)
target = 'x86_64-pc-windows-msvc'
def fetch(url, path):
    subprocess.run(['curl.exe', '-fsSL', '--retry', '3', '--connect-timeout', '30', url, '-o', str(path)], check=True)
manifest = root / 'channel-rust.toml'
fetch('https://static.rust-lang.org/dist/channel-rust-1.101.0.toml', manifest)
pkgs = tomllib.loads(manifest.read_text(encoding='utf-8'))['pkg']
dest = root / 'rust'
dest.mkdir(exist_ok=True)
for component in ('rustc', 'rust-std', 'cargo', 'clippy-preview', 'rustfmt-preview'):
    rec = pkgs[component]['target'][target]
    url = rec['xz_url']
    path = root / url.split('/')[-1]
    print('Rust:', path.name, flush=True)
    if not path.exists() or hashlib.sha256(path.read_bytes()).hexdigest() != rec['xz_hash']:
        fetch(url, path)
    if hashlib.sha256(path.read_bytes()).hexdigest() != rec['xz_hash']:
        raise RuntimeError(f'Checksum failed: {path.name}')
    folder = path.name[:-7]
    sub = ('rust-std-' + target) if component == 'rust-std' else component
    subprocess.run(['tar.exe', '-xJf', str(path), '-C', str(dest), '--strip-components', '2', folder + '/' + sub], check=True)
subprocess.run([str(dest / 'bin/rustc.exe'), '-Vv'], check=True)
