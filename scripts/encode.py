"""Encode only frames supplied by our test WebView2 instance (no system audio)."""
import sys
import json
from pathlib import Path
import subprocess
import shutil
import math
ff=shutil.which("ffmpeg")
if ff is None:
    import imageio_ffmpeg
    ff=imageio_ffmpeg.get_ffmpeg_exe()
root=Path(__file__).resolve().parents[1]
src=root/".local"/"films"/sys.argv[1]
out=Path(sys.argv[2]).resolve()
out.parent.mkdir(exist_ok=True,parents=True)
speed=float(sys.argv[3]) if len(sys.argv)>3 else 1
rows=json.loads((src/"frames.json").read_text())
fps=60
n=0
t=0.
process=subprocess.Popen([ff,"-loglevel","error","-y","-f","image2pipe","-framerate",str(fps),"-c:v","mjpeg","-i","pipe:0","-vf","scale=trunc(iw/2)*2:trunc(ih/2)*2:in_range=pc:out_range=tv,format=yuv420p","-map_metadata","-1","-c:v","libx264","-preset","fast","-crf","16","-an","-movflags","+faststart",str(out)],stdin=subprocess.PIPE)
for frame in rows:
    data=(src/frame['file']).read_bytes()
    t+=frame['duration']/speed
    end=max(round(t*fps),1)
    while n<end:
        process.stdin.write(data)
        n+=1
process.stdin.close()
if process.wait()!=0:
    sys.exit(1)
print(out.name,n,"кадров",round(t,3),"с",out.stat().st_size,"байт")
subprocess.run([ff,"-v","error","-xerror","-i",str(out),"-f","null","-"],check=True)
