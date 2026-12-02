"""匯出引擎測試：用 FFmpeg 產生假的螢幕錄影（含聲音）與講師影像，跑完整的合成（兩段、剪接、裁切、游標、放大、
註解、馬賽克、圓形講師影像、去背、字幕、背景音樂），再輸出網頁播放器、SCORM、MP3。
用法：.venv\\Scripts\\python tests\\compose_test.py"""
import base64
import io
import json
import os
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)
os.environ.setdefault("SC_DATA_DIR", os.path.join(tempfile.gettempdir(), "zsc-compose-test"))
from sc import compose, media  # noqa: E402

T = os.path.join(tempfile.gettempdir(), "zsc-compose-in")
os.makedirs(T, exist_ok=True)
FF = media.ffmpeg_exe()


def gen(path, args):
    if not os.path.isfile(path):
        subprocess.run([FF, "-y", "-hide_banner", "-loglevel", "error"] + args + [path], check=True)
    return path


screen = gen(os.path.join(T, "screen.webm"), ["-f", "lavfi", "-i", "testsrc2=s=1600x900:r=30:d=12", "-f", "lavfi", "-i",
                                               "sine=f=440:d=12", "-c:v", "libvpx", "-b:v", "1M", "-c:a", "libopus"])
cam = gen(os.path.join(T, "cam.webm"), ["-f", "lavfi", "-i", "color=c=green:s=640x480:r=30:d=12,drawtext=text='CAM':fontsize=120:x=200:y=180:fontcolor=white",
                                         "-c:v", "libvpx", "-b:v", "500k"])
bgm = gen(os.path.join(T, "bgm.m4a"), ["-f", "lavfi", "-i", "sine=f=220:d=3", "-c:a", "aac"])

from PIL import Image, ImageDraw  # noqa: E402
im = Image.new("RGBA", (300, 120), (0, 0, 0, 0))
ImageDraw.Draw(im).rounded_rectangle((0, 0, 299, 119), 20, fill=(255, 220, 0, 230))
buf = io.BytesIO()
im.save(buf, "PNG")
png = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()

cursor = {"w": 1600, "h": 900, "pts": [[i * 33, 200 + i * 3, 300 + (i % 50) * 4, 1 if i % 40 == 0 else 0] for i in range(360)]}
spec = {
    "w": 1280, "h": 720, "fps": 30, "quality": "small",
    "clips": [
        {"id": "a", "main": screen, "cam": cam, "in": 1.0, "out": 5.0, "srcW": 1600, "srcH": 900, "hasAudio": True},
        {"id": "b", "main": screen, "cam": None, "in": 6.0, "out": 9.0, "srcW": 1600, "srcH": 900, "hasAudio": True,
         "crop": {"x": 200, "y": 100, "w": 800, "h": 450}},
    ],
    "cursors": {"a": cursor},
    "cursor": {"halo": True, "click": True, "big": True},
    "zooms": [{"t0": 1.0, "t1": 3.0, "x": 300, "y": 200, "w": 400, "h": 225}],
    "notes": [{"png": png, "x": 100, "y": 80, "w": 300, "h": 120, "t0": 0.5, "t1": 4.0, "anim": {"in": "fly-left", "out": "fade", "dur": 0.5}}],
    "mosaics": [{"x": 900, "y": 400, "w": 200, "h": 120, "t0": 4.5, "t1": 6.5, "block": 16}],
    "camera": {"show": True, "pos": "br", "shape": "circle", "size": 0.22, "chroma": {"color": "#0000FF", "sim": 0.1}},
    "ass": "", "bgm": {"path": bgm, "vol": 0.3, "loop": True},
    "index": [{"t": 0, "title": "第一段", "level": 0}, {"t": 4.0, "title": "第二段", "level": 0}],
    "player": {"title": "測試教材", "index": [{"t": 0, "title": "第一段", "level": 0}, {"t": 4.0, "title": "第二段", "level": 0}],
               "quizzes": [{"t": 3, "kind": "single", "q": "1+1=?", "opts": ["1", "2"], "ans": [1]}],
               "subs": [{"t0": 0.5, "t1": 2, "text": "哈囉"}]},
}
out = os.path.join(T, "out")
os.makedirs(out, exist_ok=True)
for fmt in (sys.argv[1:] or ["mp4", "html", "scorm", "mp3"]):
    jid = compose.start(json.loads(json.dumps(spec)), fmt, out, "測試教材")
    while compose.JOBS[jid]["state"] == "run":
        time.sleep(0.3)
    j = compose.JOBS[jid]
    print(fmt, j["state"], j.get("error", "")[-1500:], j.get("out"))
    if j["state"] != "done":
        sys.exit(1)
    if fmt == "mp4":
        info = media.probe(j["out"])
        print("  ", info)
        assert abs(info["dur"] - 7.0) < 0.3, info
print("全部通過")
