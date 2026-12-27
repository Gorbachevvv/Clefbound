"""Retrieve missing license texts from the commit recorded in a published crate.
Only needed on a dependency update. No executable code is downloaded or run.
"""
import json,subprocess
from pathlib import Path
import re
root=Path(__file__).resolve().parents[1]
folder=root/"licenses"
folder.mkdir(exist_ok=True)
m=json.loads((root/".local/crates.json").read_text(encoding="utf-8-sig"))
sources={}
names={"tauri-plugin":["LICENSE-MIT"],"alloc-stdlib":["LICENSE","LICENSE.txt","LICENSE.md","LICENSE-BSD"],
"com-scrape-types":["LICENSE-MIT","LICENSE-APACHE"],
"dasp_sample":["LICENSE-MIT","LICENSE-MIT.md","LICENSE_MIT","LICENSE","LICENSE-APACHE"],
"midly":["UNLICENSE","LICENSE","UNLICENSE.txt","LICENSE.txt"],
"rustysynth":["LICENSE.txt","LICENSE"],"selectors":["LICENSE","LICENSE-MPL-2.0","LICENSE-MPL","LICENSE.txt"],
"webview2-com":["LICENSE","LICENSE-MIT","LICENSE.md"]}
for p in m["packages"]:
    name=p["name"]
    if name not in names:continue
    cargo=Path(p["manifest_path"]).parent
    sha=json.loads((cargo/".cargo_vcs_info.json").read_text())["git"]["sha1"]
    repo=p["repository"].removesuffix(".git").replace("https://github.com/","")
    for filename in names[name]:
        url=f"https://raw.githubusercontent.com/{repo}/{sha}/{filename}"
        r=subprocess.run(["curl.exe","--silent","-L","--fail","--connect-timeout","7","--max-time","18",url],capture_output=True)
        if r.returncode==0 and len(r.stdout)>180 and b"<html" not in r.stdout[:200].lower():
            (folder/(name+".txt")).write_bytes(r.stdout)
            sources[name]=url
            print(name,len(r.stdout),url,flush=True)
            break
    if name not in sources:print("Missing",name,flush=True)
(folder/"sources.json").write_text(json.dumps(sources,indent=2),encoding="utf8")
