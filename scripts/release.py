"""Start a patch release from a tested main checkout. Never publish a release."""
import argparse
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
REPO = "Gorbachevvv/Clefbound"
WEB = f"https://github.com/{REPO}"
FILES = ("package.json", "package-lock.json", "src-tauri/tauri.conf.json",
         "src-tauri/Cargo.toml", "src-tauri/Cargo.lock")


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT, encoding="utf-8").strip()


def clean():
    if git("branch", "--show-current") != "main":
        raise RuntimeError("Переключитесь на ветку main.")
    if git("status", "--porcelain"):
        raise RuntimeError("Есть локальные изменения. Сначала сохраните их и отправьте в main.")
    return git("rev-parse", "HEAD")


def remote_refs():
    valid = {url + suffix for url in (WEB, f"git@github.com:{REPO}", f"ssh://git@github.com/{REPO}")
             for suffix in ("", ".git")}
    for options in ((), ("--push",)):
        if git("remote", "get-url", "--all", *options, "origin") not in valid:
            raise RuntimeError("Проверьте адрес origin. Ожидается " + WEB)
    return {ref: sha for sha, ref in (line.split() for line in
            git("ls-remote", "origin", "refs/heads/main", "refs/tags/v*").splitlines())}


def patch(version):
    major, minor, number = version.split(".")
    return f"{major}.{minor}.{int(number) + 1}"


def version_files(old, new):
    # Keep line endings, formatting, and unrelated dependency versions intact.
    result = {}
    for filename in FILES:
        text = (ROOT / filename).read_bytes().decode("utf-8")
        if filename.endswith(".json"):
            updated = re.sub(r'(?m)^(  "version": ")' + re.escape(old) + r'"',
                             lambda m: m[1] + new + '"', text, count=1)
            if filename == "package-lock.json":
                updated = re.sub(r'("packages":\s*\{\s*"":\s*\{\s*"name": "clefbound",\s*"version": ")'
                                 + re.escape(old) + '"', lambda m: m[1] + new + '"', updated, count=1)
        else:
            updated = re.sub(r'(?m)^(name = "clefbound"\r?\nversion = ")' + re.escape(old) + '"',
                             lambda m: m[1] + new + '"', text, count=1)
        result[filename] = updated.encode("utf-8")
    # Use the very same validation as the release job, in an isolated tree.
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp)
        (base / "src-tauri").mkdir()
        (base / "scripts").mkdir()
        for filename, contents in result.items():
            (base / filename).write_bytes(contents)
        checker = base / "scripts/package.py"
        checker.write_bytes((ROOT / "scripts/package.py").read_bytes())
        subprocess.run([sys.executable, str(checker), "--check-version", "--tag", "v" + new],
                       cwd=base, check=True)
    return result


def read_ci(sha):
    url = (f"https://api.github.com/repos/{REPO}/actions/workflows/ci.yml/runs"
           f"?branch=main&event=push&head_sha={sha}&per_page=5")
    with urlopen(Request(url, headers={"User-Agent": "Clefbound-release"}), timeout=20) as reply:
        runs = json.load(reply)["workflow_runs"]
    matching = [run for run in runs if run["head_sha"] == sha and run["head_branch"] == "main"
                and run["event"] == "push"]
    return max(matching, key=lambda run: run["id"], default=None)


def wait_ci(sha):
    print(f"Проверяю Desktop CI для {sha[:8]}…")
    deadline = time.monotonic() + 1800
    last = None
    while time.monotonic() < deadline:
        run = read_ci(sha)
        if run:
            if run["id"] != last:
                print(run["html_url"])
                last = run["id"]
            if run["status"] == "completed":
                if run["conclusion"] != "success":
                    raise RuntimeError("CI завершился без успеха. Проверьте Actions и повторите запуск.")
                print("CI прошёл.")
                return
        time.sleep(45)
    raise RuntimeError("Проверки ещё не завершились. Позже запустите Release.bat повторно.")


def require_snapshot(sha, tag):
    refs = remote_refs()
    if clean() != sha or refs.get("refs/heads/main") != sha:
        raise RuntimeError("Ветка main изменилась. Синхронизируйте её и повторите запуск.")
    if "refs/tags/" + tag in refs:
        raise RuntimeError(f"Тег {tag} уже отправлен. Проверьте GitHub Actions.")


def release(dry_run):
    sha = clean()
    refs = remote_refs()
    if refs.get("refs/heads/main") != sha:
        raise RuntimeError("Сначала синхронизируйте main с origin в Fork.")
    subprocess.run([sys.executable, "scripts/package.py", "--check-version"], cwd=ROOT, check=True)
    version = json.loads((ROOT / FILES[0]).read_bytes())["version"]
    current = "refs/tags/v" + version
    if refs.get(current + "^{}", refs.get(current)) == sha:
        raise RuntimeError(f"Этот коммит уже отмечен v{version}. Повторный выпуск не нужен.")

    # If the version commit was pushed but CI, the network or this window
    # interrupted the run, finish that version instead of skipping a number.
    resume = current not in refs
    if resume:
        marker = f"Prepare Clefbound v{version}"
        if git("log", "-1", "--fixed-strings", "--grep=" + marker, "--format=%s") != marker:
            raise RuntimeError(f"Не найден исходный тег v{version}. Проверьте версии проекта.")
    new = version if resume else patch(version)
    tag = "v" + new
    target = "refs/tags/" + tag
    versions = [tuple(map(int, ref.removeprefix("refs/tags/v").split("."))) for ref in refs
                if re.fullmatch(r"refs/tags/v\d+\.\d+\.\d+", ref)]
    if versions and max(versions) >= tuple(map(int, new.split("."))):
        raise RuntimeError(f"На GitHub уже есть {tag} или более новая версия.")
    local = bool(git("tag", "--list", tag))
    if local and (not resume or git("rev-parse", tag + "^{commit}") != sha):
        raise RuntimeError(f"Локальный тег {tag} уже существует. Проверьте его в Fork.")

    print(f"Clefbound {version} → {new}" if not resume else "Продолжаю выпуск " + tag)
    updates = {} if resume else version_files(version, new)
    wait_ci(sha)
    require_snapshot(sha, tag)
    if dry_run:
        print("Пробная проверка прошла. Файлы, коммиты и теги не изменены.")
        return
    if not resume:
        print("Через 5 секунд отправлю коммит версии. Ctrl+C для отмены.")
        time.sleep(5)
        require_snapshot(sha, tag)
        original = {name: (ROOT / name).read_bytes() for name in FILES}
        try:
            for filename, contents in updates.items():
                (ROOT / filename).write_bytes(contents)
            git("commit", "--only", "-m", "Prepare Clefbound " + tag, "--", *FILES)
        except (OSError, subprocess.CalledProcessError, KeyboardInterrupt):
            if git("rev-parse", "HEAD") == sha:
                for filename, contents in updates.items():
                    path = ROOT / filename
                    if path.exists() and path.read_bytes() == contents:
                        path.write_bytes(original[filename])
            raise
        sha = clean()
        print("Отправляю версию и жду повторной проверки…")
        git("-c", "push.followTags=false", "push", "origin", sha + ":refs/heads/main")
        wait_ci(sha)
    require_snapshot(sha, tag)
    if not local:
        git("tag", "-a", tag, "-m", "Clefbound " + new, sha)
    git("-c", "push.followTags=false", "push", "origin", target + ":" + target)
    print(f"Тег {tag} отправлен. Сборка для Windows, Linux и macOS")
    print(WEB + "/actions/workflows/release.yml")
    print("После сборки проверьте черновик и нажмите Publish release")
    print(WEB + "/releases")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true", help="Validate without changing Git or files")
    try:
        release(parser.parse_args().dry_run)
    except KeyboardInterrupt:
        sys.exit("Отменено.")
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as error:
        sys.exit(f"Выпуск остановлен. {error}")
