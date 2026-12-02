"""macOS 電腦版的錄影：WKWebView 不能可靠地抓螢幕／攝影機／麥克風 → 改用 FFmpeg 的 AVFoundation 輸入。

* 螢幕＋麥克風（＋系統可用的聲音裝置）→ screen.mp4（H.264＋AAC）
* 攝影機 → cam.mp4（只有影像）
* 簡報錄影時畫面由網頁畫布錄（MediaRecorder），麥克風另外錄成 audio.m4a，結束時合併
檔案直接寫進錄影工作資料夾（data/recording/<sid>/），結束時由 library.rec_end 放進素材庫。
第一次使用時 macOS 會詢問「螢幕錄影」「相機」「麥克風」權限。
"""
import os
import re
import signal
import subprocess
import threading
import time

from . import media

_PROCS = {}
_LOCK = threading.Lock()


def devices():
    """[{'type':'video'|'audio', 'index':0, 'name':'FaceTime HD Camera', 'screen':False}]"""
    try:
        r = subprocess.run([media.ffmpeg_exe(), "-hide_banner", "-f", "avfoundation", "-list_devices", "true", "-i", ""],
                           capture_output=True, timeout=20)
    except Exception:
        return []
    out, kind = [], None
    for line in r.stderr.decode("utf-8", "replace").splitlines():
        if "AVFoundation video devices" in line:
            kind = "video"
            continue
        if "AVFoundation audio devices" in line:
            kind = "audio"
            continue
        m = re.search(r"\[(\d+)\] (.+)$", line)
        if kind and m and "AVFoundation" in line:
            name = m.group(2).strip()
            out.append(dict(type=kind, index=int(m.group(1)), name=name, screen=name.lower().startswith("capture screen")))
    return out


def start(folder, mode="screen", screen=None, cam=None, mic=None, fps=15):
    """開始錄。mode：screen＝螢幕（含麥克風）＋攝影機；camera＝攝影機（含麥克風）；slides＝只錄麥克風（audio.m4a）＋攝影機。
    screen／cam／mic 是 AVFoundation 裝置編號（None＝不錄）。"""
    stop_all()
    os.makedirs(folder, exist_ok=True)
    ff = media.ffmpeg_exe()
    procs = []
    base = [ff, "-y", "-hide_banner", "-loglevel", "error", "-thread_queue_size", "1024", "-f", "avfoundation"]
    aac = ["-c:a", "aac", "-b:a", "160k"]
    mic_s = "none" if mic is None else str(int(mic))

    def run(name, args):
        procs.append((name, subprocess.Popen(args, stdin=subprocess.PIPE, stderr=open(os.path.join(folder, name + ".log"), "wb"))))

    if mode == "screen" and screen is not None:
        run("screen", base + ["-capture_cursor", "1", "-framerate", str(int(fps)), "-pixel_format", "uyvy422",
                              "-i", "%d:%s" % (int(screen), mic_s), "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p",
                              "-c:v", "libx264", "-preset", "ultrafast", "-crf", "23", "-g", str(int(fps) * 2)]
            + (aac if mic is not None else []) + [os.path.join(folder, "screen.mkv")])
    if mode == "slides" and mic is not None:
        run("audio", base + ["-i", ":" + mic_s] + aac + [os.path.join(folder, "audio.m4a")])
    if cam is not None:
        with_mic = mode == "camera" and mic is not None
        run("cam", base + ["-framerate", "30", "-video_size", "1280x720", "-pixel_format", "uyvy422",
                           "-i", "%d:%s" % (int(cam), mic_s if with_mic else "none"), "-vf", "format=yuv420p",
                           "-c:v", "libx264", "-preset", "ultrafast", "-crf", "26"] + (aac if with_mic else [])
            + [os.path.join(folder, "cam.mkv")])
    time.sleep(1.2)
    dead = [k for k, p in procs if p.poll() is not None]
    with _LOCK:
        _PROCS.update({k: p for k, p in procs if p.poll() is None})
    if procs and len(dead) == len(procs):
        raise RuntimeError("錄影沒有開始：請到「系統設定 → 隱私權與安全性」允許「螢幕錄影」「相機」「麥克風」給資料助秘簡報與螢幕錄影，再試一次")
    return {"tracks": list(_PROCS), "failed": dead}


def pause(on):
    sig = signal.SIGSTOP if on else signal.SIGCONT
    with _LOCK:
        for p in _PROCS.values():
            try:
                os.kill(p.pid, sig)
            except Exception:
                pass


def stop_all():
    with _LOCK:
        procs = dict(_PROCS)
        _PROCS.clear()
    for p in procs.values():
        try:
            os.kill(p.pid, signal.SIGCONT)
        except Exception:
            pass
        try:
            p.stdin.write(b"q")             # FFmpeg 收到 q 會正常結束、寫好檔尾
            p.stdin.flush()
        except Exception:
            pass
    for p in procs.values():
        try:
            p.wait(15)
        except Exception:
            p.kill()
    return list(procs)
