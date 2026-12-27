"""Package Windows binaries and a clean, self-contained source tree.

No dependency on a git checkout. Non-distributable plugin/driver binaries,
user data, toolchains and test profiles are explicitly outside this allowlist.
"""
import argparse
import tomllib
import hashlib
import json
import re
import shutil
import struct
import subprocess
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
    base = ["LICENSE", "Release.bat", "README.md", ".gitignore", ".prettierrc.json",
            "index.html", "package.json", "package-lock.json", "svelte.config.js",
            "tsconfig.json", "vite.config.ts", "src-tauri/Cargo.toml",
            "src-tauri/Cargo.lock", "src-tauri/build.rs", "src-tauri/tauri.conf.json",
            "src-tauri/tauri.linux.conf.json", "src-tauri/tauri.macos.conf.json"]
    folders = [".github/workflows", "src", "lab", "licenses", "assets", "tests", "docs/screenshots", "scripts",
               "src-tauri/src", "src-tauri/examples", "src-tauri/icons",
               "src-tauri/resources", "src-tauri/tests"]
    # Exclude ignored files (diagnostics, local MIDI files, etc.) even in source folders.
    # A standalone source ZIP can still be rebuilt without a Git checkout.
    tracked = None
    if (ROOT / ".git").exists():
        paths = subprocess.check_output(["git", "ls-files", "-z"], cwd=ROOT)
        tracked = set(paths.decode("utf-8").split("\0"))
    files = [ROOT / f for f in base if (ROOT / f).is_file() and (tracked is None or f in tracked)]
    for folder in folders:
        for f in (ROOT / folder).rglob("*"):
            if not f.is_file() or "__pycache__" in f.parts or f.name in ("Thumbs.db", ".DS_Store"):
                continue
            if tracked is not None and f.relative_to(ROOT).as_posix() not in tracked:
                continue
            if (not f.resolve().is_relative_to(ROOT) or f.is_symlink() or
                    f.suffix.lower() in {".exe", ".dll", ".vst3", ".state", ".bin", ".log", ".key", ".pfx", ".p12", ".xml", ".tmp", ".pdb", ".pyc"}):
                raise RuntimeError(f"Unexpected source entry {f}")
            files.append(f)
    with zipfile.ZipFile(OUT / SOURCE, "w", zipfile.ZIP_DEFLATED, compresslevel=8) as archive:
        for f in sorted(files):
            relative = f.relative_to(ROOT).as_posix()
            archive.write(f, "Clefbound/" + relative)
    check_zip(OUT / SOURCE)


def validate_version(tag=None):
    config = json.loads((NATIVE / "tauri.conf.json").read_text(encoding="utf8"))
    cargo = tomllib.loads((NATIVE / "Cargo.toml").read_text(encoding="utf8"))
    native_lock = tomllib.loads((NATIVE / "Cargo.lock").read_text(encoding="utf8"))
    locked = [p["version"] for p in native_lock["package"] if p["name"] == cargo["package"]["name"]]
    lock = json.loads((ROOT / "package-lock.json").read_text(encoding="utf8"))
    if not re.fullmatch(r"[0-9]+[.][0-9]+[.][0-9]+", VERSION) or locked != [VERSION] or not (
            VERSION == config["version"] == cargo["package"]["version"]
            == lock["version"] == lock["packages"][""]["version"]):
        raise ValueError("Inconsistent project versions")
    if tag and tag != "v" + VERSION:
        raise ValueError(f"Expected tag v{VERSION}")


DEB = f"Clefbound_{VERSION}_amd64.deb"
DMG = f"Clefbound_{VERSION}_universal.dmg"
APP = f"Clefbound_{VERSION}_universal.app.tar.gz"


def manifest(desktop):
    packages = {"windows-x86_64": SETUP}
    if desktop:
        packages.update({"linux-x86_64": DEB, "darwin-x86_64": APP, "darwin-aarch64": APP})
    release = "https://github.com/Gorbachevvv/Clefbound/releases/download"
    data = {"version": VERSION, "platforms": {}}
    for target, filename in packages.items():
        signature = (OUT / (filename + ".sig")).read_text(encoding="ascii").strip()
        if not signature:
            raise ValueError(f"Empty signature for {target}")
        data["platforms"][target] = {
            "url": f"{release}/v{VERSION}/{filename}", "signature": signature}
    (OUT / "latest.json").write_text(json.dumps(data, indent=2) + "\n", encoding="ascii", newline="\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--desktop", action="store_true", help="Include macOS and Linux packages")
    parser.add_argument("--source-only", action="store_true", help="Refresh the source archive")
    parser.add_argument("--manifest", action="store_true", help="Finalize a verified signed release")
    parser.add_argument("--check-version", action="store_true")
    parser.add_argument("--tag")
    args = parser.parse_args()
    validate_version(args.tag)
    if args.check_version:
        return
    OUT.mkdir(exist_ok=True)
    names = [SETUP, PORTABLE, SOURCE]
    if args.manifest:
        manifest(args.desktop)
        if args.desktop:
            names.extend([DEB, DMG, APP, DEB + ".sig", APP + ".sig"])
        names.extend([SETUP + ".sig", "latest.json"])
    else:
        if not args.source_only:
            binaries()
            # A rebuild replaces the EXE, invalidating the previous signature.
            (OUT / (SETUP + ".sig")).unlink(missing_ok=True)
            (OUT / "latest.json").unlink(missing_ok=True)
        sources()
        if args.source_only and (OUT / "latest.json").exists() and (OUT / (SETUP+".sig")).exists():
            names.extend([SETUP+".sig", "latest.json"])
            if "linux-x86_64" in json.loads((OUT / "latest.json").read_text())["platforms"]:
                names.extend([DEB, DMG, APP, DEB + ".sig", APP + ".sig"])
    sums = "".join(f"{digest(OUT / name)}  {name}\n" for name in names)
    (OUT / "SHA256SUMS.txt").write_text(sums, encoding="ascii", newline="\n")
    print(sums)


if __name__ == "__main__":
    main()
