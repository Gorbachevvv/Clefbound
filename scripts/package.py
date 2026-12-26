"""Package Windows binaries and a clean, self-contained source tree.

No dependency on a git checkout. Non-distributable plugin/driver binaries,
user data, toolchains and test profiles are explicitly outside this allowlist.
"""
import argparse
import hashlib
import json
import re
import shutil
import struct
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "out"
NATIVE = ROOT / "src-tauri"
RES = NATIVE / "resources"
BIN = NATIVE / "target/release/clefbound.exe"
VERSION = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
SETUP = f"Clefbound_{VERSION}_x64-setup.exe"
PORTABLE = f"Clefbound_{VERSION}_x64-portable.zip"
SOURCE = f"Clefbound_{VERSION}_source.zip"
ASSETS = ("cc0.txt", "coordination.mid", "FreePats.txt", "Inter-OFL.txt",
          "piano.sf2", "ThirdParty.txt", "Guide-RU.txt")


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def write_guide():
    raw = (ROOT / "docs/РУКОВОДСТВО.md").read_text(encoding="utf-8")
    raw = re.sub(r"^#+ ", "", raw.replace("**", ""), flags=re.M)
    raw = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r"\1 (\2)", raw)
    (RES / "Guide-RU.txt").write_text(raw, encoding="utf-8-sig", newline="\r\n")


def check_zip(path):
    with zipfile.ZipFile(path) as archive:
        bad = archive.testzip()
        if bad:
            raise RuntimeError(f"Corrupt entry in {path.name}: {bad}")
        if len(set(archive.namelist())) != len(archive.namelist()):
            raise RuntimeError(f"Duplicate entries in {path.name}")
        print(f"{path.name}  {len(archive.namelist())} files  {path.stat().st_size} bytes  CRC OK")


def binaries():
    data = BIN.read_bytes()
    pe = struct.unpack_from("<I", data, 60)[0]
    if data[pe:pe+6] != b"PE\x00\x00\x64\x86":
        raise RuntimeError("The target is not a PE x64 executable")
    for marker in (b"CLEFBOUND_SIMULATED_ONLY", b"test_snapshot", b"test_event"):
        if marker in data:
            raise RuntimeError("Refusing to package a test build. Run scripts/build.ps1.")
    installer = BIN.parent / "bundle/nsis" / SETUP
    if installer.stat().st_size < 10_000_000 or installer.stat().st_mtime < BIN.stat().st_mtime - 1:
        raise RuntimeError("Missing or stale NSIS installer")
    if set(x.name for x in RES.iterdir()) != set(ASSETS):
        raise RuntimeError("Review resource files before distribution")
    if (RES / "piano.sf2").stat().st_size != 57_377_848:
        raise RuntimeError("Missing Upright Piano KW sound bank")
    print("Release x64", digest(BIN))
    shutil.copyfile(installer, OUT / SETUP)
    with zipfile.ZipFile(OUT / PORTABLE, "w", zipfile.ZIP_DEFLATED, compresslevel=8) as archive:
        archive.write(BIN, "Clefbound/Clefbound.exe")
        archive.writestr("Clefbound/Clefbound.portable", "Clefbound portable 1\r\n")
        for name in ASSETS:
            archive.write(RES / name, "Clefbound/resources/" + name)
        archive.write(RES / "Guide-RU.txt", "Clefbound/Прочитайте меня.txt")
    check_zip(OUT / PORTABLE)


def sources():
    base = ["PRODUCT.md", "DESIGN.md", "README.md", ".gitignore", ".prettierrc.json",
            "index.html", "package.json", "package-lock.json", "svelte.config.js",
            "tsconfig.json", "vite.config.ts", "src-tauri/Cargo.toml",
            "src-tauri/Cargo.lock", "src-tauri/build.rs", "src-tauri/tauri.conf.json",
            ".impeccable/design.json"]
    folders = ["src", "lab", "licenses", "assets", "tests", "docs", "scripts",
               "src-tauri/src", "src-tauri/examples", "src-tauri/icons",
               "src-tauri/resources", "src-tauri/tests",
               ".impeccable/critique", ".impeccable/surfaces"]
    files = [ROOT / f for f in base if (ROOT / f).is_file()]
    for folder in folders:
        for f in (ROOT / folder).rglob("*"):
            if not f.is_file() or "__pycache__" in f.parts or f.name in ("Thumbs.db", ".DS_Store"):
                continue
            if (not f.resolve().is_relative_to(ROOT) or f.is_symlink() or
                    f.suffix.lower() in {".exe", ".dll", ".vst3", ".state", ".bin", ".log", ".tmp", ".pdb", ".pyc"}):
                raise RuntimeError(f"Unexpected source entry {f}")
            files.append(f)
    with zipfile.ZipFile(OUT / SOURCE, "w", zipfile.ZIP_DEFLATED, compresslevel=8) as archive:
        for f in sorted(files):
            relative = f.relative_to(ROOT).as_posix()
            name = "Clefbound/" + relative
            if relative.startswith(".impeccable/critique/") and f.suffix == ".md":
                report = f.read_text(encoding="utf-8")
                report = re.sub(r'(?m)^target_identity: .*$', 'target_identity: "file:src/App.svelte"', report)
                report = re.sub(r'(?m)^target_path: .*$', 'target_path: "src/App.svelte"', report)
                archive.writestr(name, report)
            else:
                archive.write(f, name)
    check_zip(OUT / SOURCE)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--guide", action="store_true", help="Render the plain-text guide before NSIS")
    parser.add_argument("--source-only", action="store_true", help="Refresh documentation and evidence")
    args = parser.parse_args()
    if args.guide:
        write_guide()
        return
    OUT.mkdir(exist_ok=True)
    if not args.source_only:
        binaries()
    sources()
    sums = "".join(f"{digest(OUT / name)}  {name}\n" for name in (SETUP, PORTABLE, SOURCE))
    (OUT / "SHA256SUMS.txt").write_text(sums, encoding="ascii", newline="\n")
    print(sums)


if __name__ == "__main__":
    main()
