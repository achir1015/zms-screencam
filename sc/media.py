"""FFmpeg 相關：找程式、讀長度、轉檔、錄影檔重新封裝、解出語音辨識用的聲音、燒入 ASS 特效字幕、系統字型清單。"""
import math
import os
import re
import shutil
import struct
import subprocess
import sys
import threading
import time
import uuid

from .settings import data_dir, program_dir, resource_dir

NO_WINDOW = 0x08000000 if os.name == "nt" else 0


def ffmpeg_exe(name="ffmpeg"):
    exe = name + (".exe" if os.name == "nt" else "")
    for d in (os.environ.get("SC_FFMPEG_DIR", ""), os.path.join(program_dir(), "ffmpeg"),
              os.path.join(resource_dir(), "ffmpeg"), os.path.join(program_dir(), "packaging", "ffmpeg"),
              os.path.normpath(os.path.join(program_dir(), "..", "Resources", "ffmpeg"))):
        if d and os.path.isfile(os.path.join(d, exe)):
            return os.path.join(d, exe)
    w = shutil.which(name)
    if w:
        return w
    raise RuntimeError("找不到 FFmpeg（影音轉檔程式），請重新安裝本程式")


def _run(args, timeout=None):
    return subprocess.run(args, capture_output=True, creationflags=NO_WINDOW, timeout=timeout)


def probe(path):
    """用 ffmpeg -i 讀長度與畫面大小（不需要 ffprobe）。"""
    r = _run([ffmpeg_exe(), "-hide_banner", "-i", path], timeout=60)
    t = r.stderr.decode("utf-8", "replace")
    out = {"dur": 0.0, "w": 0, "h": 0, "video": False, "audio": False}
    m = re.search(r"Duration: (\d+):(\d+):(\d+(?:\.\d+)?)", t)
    if m:
        out["dur"] = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))
    m = re.search(r"Stream #.*Video:.*?(\d{2,5})x(\d{2,5})", t)
    if m:
        out["w"], out["h"], out["video"] = int(m.group(1)), int(m.group(2)), True
    out["audio"] = bool(re.search(r"Stream #.*Audio:", t))
    return out


def to_m4a(src, dst):
    r = _run([ffmpeg_exe(), "-y", "-hide_banner", "-i", src, "-vn", "-c:a", "aac", "-b:a", "192k", dst])
    if r.returncode or not os.path.isfile(dst):
        raise RuntimeError("聲音轉檔失敗：" + r.stderr.decode("utf-8", "replace")[-300:])


def to_mp4(src, dst):
    r = _run([ffmpeg_exe(), "-y", "-hide_banner", "-i", src, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
              "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", dst])
    if r.returncode or not os.path.isfile(dst):
        raise RuntimeError("影片轉檔失敗：" + r.stderr.decode("utf-8", "replace")[-300:])


def remux(src, dst_base):
    """瀏覽器 MediaRecorder 錄的 webm 沒有長度與跳轉索引 → 不重新壓縮、只重新封裝。
    Chromium 常用 H.264 錄在 webm 裡（FFmpeg 的 webm 不收 H.264）→ 改封裝成 MP4；VP8／VP9／純聲音維持 webm。
    回傳實際檔名（dst_base 加上 .mp4 或 .webm）。"""
    r = _run([ffmpeg_exe(), "-hide_banner", "-i", src], timeout=60)
    info = r.stderr.decode("utf-8", "replace")
    h264 = bool(re.search(r"Video: (h264|hevc)", info))
    dst = dst_base + (".mp4" if h264 else ".webm")
    args = [ffmpeg_exe(), "-y", "-hide_banner", "-fflags", "+genpts", "-i", src, "-c", "copy"]
    if h264:
        args += ["-movflags", "+faststart"]
    r = _run(args + [dst])
    if r.returncode or not os.path.isfile(dst) or os.path.getsize(dst) < 1024:
        # 聲音是 PCM 等 MP4 不收的格式：影像照搬、聲音轉 AAC
        r = _run([ffmpeg_exe(), "-y", "-hide_banner", "-fflags", "+genpts", "-i", src, "-c:v", "copy", "-c:a", "aac", "-b:a", "160k"]
                 + (["-movflags", "+faststart"] if h264 else []) + [dst])
    if r.returncode or not os.path.isfile(dst) or os.path.getsize(dst) < 1024:
        raise RuntimeError("錄影檔封裝失敗：" + r.stderr.decode("utf-8", "replace")[-300:])
    return dst


def mux_audio(video, audio, dst):
    """畫面檔＋另外錄的聲音 → 一個檔（畫面不重新壓縮）。"""
    r = _run([ffmpeg_exe(), "-y", "-hide_banner", "-i", video, "-i", audio, "-map", "0:v:0", "-map", "1:a:0",
              "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", dst])
    if r.returncode or not os.path.isfile(dst):
        raise RuntimeError("合併聲音失敗：" + r.stderr.decode("utf-8", "replace")[-300:])


def decode_pcm(src, rate=16000):
    """解成單聲道 float32（語音辨識用）。回傳 numpy 陣列。"""
    import numpy as np
    r = _run([ffmpeg_exe(), "-hide_banner", "-nostdin", "-i", src, "-vn", "-ac", "1", "-ar", str(rate), "-f", "f32le",
              "-acodec", "pcm_f32le", "-"])
    if r.returncode:
        raise RuntimeError("讀取聲音失敗：" + r.stderr.decode("utf-8", "replace")[-300:])
    return np.frombuffer(r.stdout, dtype=np.float32).copy()


# ==================================================================== 字型
def fonts_dir():
    """內附字型（網頁預覽與 FFmpeg 燒字幕共用）。"""
    for d in (os.path.join(resource_dir(), "web", "assets", "fonts"), os.path.join(program_dir(), "web", "assets", "fonts")):
        if os.path.isdir(d):
            return d
    return ""


def _font_names(path):
    """讀 TTF／OTF／TTC 的字型家族名稱（英文與繁中）。"""
    names = set()
    try:
        with open(path, "rb") as f:
            data = f.read(4 << 20) if os.path.getsize(path) > (4 << 20) else f.read()
    except OSError:
        return names
    offs = [0]
    if data[:4] == b"ttcf":
        n = struct.unpack(">I", data[8:12])[0]
        offs = list(struct.unpack(">%dI" % n, data[12:12 + 4 * n]))
    for off in offs:
        try:
            num = struct.unpack(">H", data[off + 4:off + 6])[0]
            for i in range(num):
                tag, _, toff, tlen = struct.unpack(">4sIII", data[off + 12 + 16 * i: off + 28 + 16 * i])
                if tag != b"name":
                    continue
                _, cnt, soff = struct.unpack(">HHH", data[toff:toff + 6])
                for j in range(cnt):
                    pid, eid, lid, nid, ln, o = struct.unpack(">HHHHHH", data[toff + 6 + 12 * j: toff + 18 + 12 * j])
                    if nid not in (1, 16):
                        continue
                    raw = data[toff + soff + o: toff + soff + o + ln]
                    try:
                        s = raw.decode("utf-16-be") if pid in (0, 3) else raw.decode("latin1")
                    except UnicodeDecodeError:
                        continue
                    if s and (pid == 3 and lid in (0x409, 0x404, 0x804, 0xC04, 0x411) or pid == 1):
                        names.add(s.strip())
        except struct.error:
            continue
    return names


_FONT_CACHE = {}


def system_fonts():
    """[{name, file}]：Windows 字型資料夾（含使用者安裝）＋內附字型。結果快取。"""
    if _FONT_CACHE:
        return _FONT_CACHE["list"]
    dirs = [fonts_dir()]
    if os.name == "nt":
        dirs += [os.path.join(os.environ.get("WINDIR", r"C:\Windows"), "Fonts"),
                 os.path.join(os.environ.get("LOCALAPPDATA", ""), "Microsoft", "Windows", "Fonts")]
    elif sys.platform == "darwin":
        dirs += ["/System/Library/Fonts", "/Library/Fonts", os.path.expanduser("~/Library/Fonts"),
                 "/System/Library/Fonts/Supplemental"]
    out, seen = [], set()
    for d in dirs:
        if not d or not os.path.isdir(d):
            continue
        for n in sorted(os.listdir(d)):
            if os.path.splitext(n)[1].lower() not in (".ttf", ".otf", ".ttc"):
                continue
            p = os.path.join(d, n)
            for nm in _font_names(p):
                k = nm.lower()
                if k not in seen:
                    seen.add(k)
                    out.append({"name": nm, "file": p})
    out.sort(key=lambda x: (not re.search(r"[\u4e00-\u9fff]", x["name"]), x["name"].lower()))
    _FONT_CACHE["list"] = out
    _FONT_CACHE["by"] = {x["name"].lower(): x["file"] for x in out}
    return out


def font_file(name):
    system_fonts()
    return _FONT_CACHE["by"].get((name or "").lower())


def _put_fonts(fdir, fonts):
    """libass 的字型資料夾：內附 Noto Sans TC 五種粗細（一律放，libass 依字重挑；Windows 的 DirectWrite 不會自己找到它們）
    ＋字幕用到的系統字型。能用硬連結就不複製。"""
    files = [os.path.join(fonts_dir(), n) for n in sorted(os.listdir(fonts_dir()))] if os.path.isdir(fonts_dir()) else []
    bundled = {os.path.normcase(os.path.abspath(x)) for x in files}
    files += [fp for fp in fonts if fp and os.path.normcase(os.path.abspath(fp)) not in bundled]
    for fp in files:
        if not fp or not os.path.isfile(fp) or not fp.lower().endswith((".ttf", ".otf", ".ttc")):
            continue
        dst = os.path.join(fdir, os.path.basename(fp))
        if os.path.exists(dst):
            continue
        try:
            os.link(fp, dst)
        except OSError:
            try:
                shutil.copy(fp, dst)
            except OSError:
                pass


# ==================================================================== 合成影片
JOBS = {}


def _fonts_conf(work, font_dirs):
    """FFmpeg 的 libass 靠 fontconfig 找字型：寫一份只含我們字型資料夾的設定檔。"""
    cache = os.path.join(data_dir(), "fontcache")
    os.makedirs(cache, exist_ok=True)
    conf = os.path.join(work, "fonts.conf")
    with open(conf, "w", encoding="utf-8") as f:
        f.write('<?xml version="1.0"?>\n<!DOCTYPE fontconfig SYSTEM "fonts.dtd">\n<fontconfig>\n')
        for d in font_dirs:
            f.write("  <dir>%s</dir>\n" % d.replace("&", "&amp;"))
        f.write("  <cachedir>%s</cachedir>\n</fontconfig>\n" % cache.replace("&", "&amp;"))
    return conf


def _esc_filter_path(p):
    # ass 濾鏡參數裡的路徑：反斜線改斜線，冒號與單引號要跳脫
    return p.replace("\\", "/").replace(":", "\\:").replace("'", "\\'")


def render_start(ass_text, out_path, audio=None, video=None, image=None, color="#101820", size=(1920, 1080),
                 fps=30, duration=0, quality="high", fonts=(), on_done=None, slides=None):
    """開始合成 KTV 影片：背景（原影片／圖片／純色／段落風景照片）＋聲音＋燒入 ASS。回傳工作代號。
    slides＝{slides:[{a, photo(檔案路徑), trans, motion}], td, end}：依時間逐格畫照片（ly/slides.py）從 stdin 送進 FFmpeg。"""
    jid = uuid.uuid4().hex[:12]
    job = JOBS[jid] = {"id": jid, "state": "run", "pct": 0.0, "msg": "準備中…", "out": out_path, "cancel": False,
                       "error": ""}

    def run():
        work = os.path.join(data_dir(), "tmp", "render-" + jid)
        os.makedirs(work, exist_ok=True)
        try:
            sub = os.path.join(work, "sub.ass")
            with open(sub, "w", encoding="utf-8-sig") as f:
                f.write(ass_text)
            fdir = os.path.join(work, "fonts")
            os.makedirs(fdir, exist_ok=True)
            _put_fonts(fdir, fonts)
            dirs = [d for d in (fdir, fonts_dir()) if d]
            env = dict(os.environ, FONTCONFIG_FILE=_fonts_conf(work, dirs))
            w, h = size
            args = [ffmpeg_exe(), "-y", "-hide_banner"]
            show = None
            if slides and slides.get("slides"):
                from .slides import Slideshow
                show = Slideshow(slides["slides"], slides.get("td"), slides.get("end"), (w, h))
                args += ["-f", "rawvideo", "-pix_fmt", "rgb24", "-s", "%dx%d" % (w, h), "-r", str(fps), "-i", "-"]
                vf = "null"
            elif video:
                args += ["-i", video]
                vf = "scale=%d:%d:force_original_aspect_ratio=decrease,pad=%d:%d:(ow-iw)/2:(oh-ih)/2:black,fps=%d" % (w, h, w, h, fps)
            elif image:
                args += ["-loop", "1", "-framerate", str(fps), "-i", image]
                vf = "scale=%d:%d:force_original_aspect_ratio=increase,crop=%d:%d" % (w, h, w, h)
            else:
                args += ["-f", "lavfi", "-i", "color=c=%s:s=%dx%d:r=%d" % (color.replace("#", "0x"), w, h, fps)]
                vf = "null"
            if not show:
                args.insert(3, "-nostdin")
            if audio and audio != video:
                args += ["-i", audio]
            vf += ",ass='%s':fontsdir='%s',format=yuv420p" % (_esc_filter_path(sub), _esc_filter_path(fdir))
            crf = {"high": "18", "mid": "22", "small": "27"}.get(quality, "20")
            if show:                                        # 照片上疊一層暗化遮罩（字幕比較清楚）
                dim_idx = 2 if audio and audio != video else 1
                args += ["-loop", "1", "-i", show.dim_png(os.path.join(work, "dim.png"))]
                args += ["-filter_complex", "[0:v][%d:v]overlay=0:0:shortest=1,%s[v]" % (dim_idx, vf), "-map", "[v]"]
            else:
                args += ["-filter_complex", "[0:v]" + vf + "[v]", "-map", "[v]"]
            if audio:
                args += ["-map", ("0:a?" if audio == video else "1:a?")]
            args += ["-c:v", "libx264", "-preset", "medium", "-crf", crf, "-c:a", "aac", "-b:a", "192k"]
            if duration:
                args += ["-t", "%.3f" % duration]
            args += ["-shortest" if audio else "-y", "-movflags", "+faststart", "-progress", "pipe:1", "-nostats", out_path]
            job["msg"] = "合成影片中…"
            p = subprocess.Popen(args, stdin=subprocess.PIPE if show else None, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                 creationflags=NO_WINDOW, env=env)
            err_tail = []
            if show:
                total_s = duration or show.end / 1000.0

                def feed():
                    # 同時畫 4 格（PIL 縮放時會放開 GIL），依序寫進 FFmpeg
                    from concurrent.futures import ThreadPoolExecutor
                    n = int(math.ceil(total_s * fps))
                    try:
                        with ThreadPoolExecutor(max_workers=max(2, min(6, (os.cpu_count() or 4) - 2))) as ex:
                            for k0 in range(0, n, 12):
                                if job["cancel"]:
                                    break
                                for fr in ex.map(lambda k: show.frame(k * 1000.0 / fps), range(k0, min(n, k0 + 12))):
                                    p.stdin.write(fr)
                    except (BrokenPipeError, OSError, ValueError):
                        pass
                    finally:
                        try:
                            p.stdin.close()
                        except OSError:
                            pass
                threading.Thread(target=feed, daemon=True).start()

            def read_err():
                for line in p.stderr:
                    err_tail.append(line.decode("utf-8", "replace"))
                    del err_tail[:-40]
            threading.Thread(target=read_err, daemon=True).start()
            for line in p.stdout:
                if job["cancel"]:
                    p.kill()
                    break
                s = line.decode("utf-8", "replace").strip()
                if s.startswith("out_time_us=") and duration:
                    try:
                        job["pct"] = min(99.0, int(s.split("=")[1]) / 1e6 / duration * 100)
                        job["msg"] = "合成影片中… %d%%" % job["pct"]
                    except ValueError:
                        pass
            p.wait()
            if job["cancel"]:
                job.update(state="cancel", msg="已取消")
                try:
                    os.remove(out_path)
                except OSError:
                    pass
                return
            if p.returncode or not os.path.isfile(out_path):
                raise RuntimeError("FFmpeg 失敗：" + "".join(err_tail)[-600:])
            job.update(state="done", pct=100.0, msg="完成", size=os.path.getsize(out_path))
            if on_done:
                on_done(out_path)
        except Exception as e:
            job.update(state="error", error=str(e), msg="失敗")
        finally:
            shutil.rmtree(work, ignore_errors=True)
    threading.Thread(target=run, daemon=True).start()
    return jid


def snapshot(ass_text, t, out_png, size=(1280, 720), image=None, video=None, color="#101820", fonts=()):
    """用 FFmpeg＋libass 畫出某一時間點的字幕畫面（MCP 預覽用）。"""
    work = os.path.join(data_dir(), "tmp", "snap-%d" % int(time.time() * 1000))
    os.makedirs(work, exist_ok=True)
    try:
        sub = os.path.join(work, "sub.ass")
        with open(sub, "w", encoding="utf-8-sig") as f:
            f.write(ass_text)
        fdir = os.path.join(work, "fonts")
        os.makedirs(fdir, exist_ok=True)
        _put_fonts(fdir, fonts)
        env = dict(os.environ, FONTCONFIG_FILE=_fonts_conf(work, [d for d in (fdir, fonts_dir()) if d]))
        w, h = size
        args = [ffmpeg_exe(), "-y", "-hide_banner", "-nostdin"]
        if video:
            args += ["-ss", "%.3f" % t, "-i", video]
            vf = "scale=%d:%d:force_original_aspect_ratio=decrease,pad=%d:%d:(ow-iw)/2:(oh-ih)/2:black,setpts=PTS+%.3f/TB" % (w, h, w, h, t)
        elif image:
            args += ["-loop", "1", "-i", image]
            vf = "scale=%d:%d:force_original_aspect_ratio=increase,crop=%d:%d,setpts=PTS+%.3f/TB" % (w, h, w, h, t)
        else:
            args += ["-f", "lavfi", "-i", "color=c=%s:s=%dx%d:r=25:d=1" % (color.replace("#", "0x"), w, h)]
            vf = "setpts=PTS+%.3f/TB" % t
        vf += ",ass='%s':fontsdir='%s'" % (_esc_filter_path(sub), _esc_filter_path(fdir))
        args += ["-vf", vf, "-frames:v", "1", out_png]
        r = subprocess.run(args, capture_output=True, creationflags=NO_WINDOW, env=env, timeout=120)
        if r.returncode or not os.path.isfile(out_png):
            raise RuntimeError("畫面擷取失敗：" + r.stderr.decode("utf-8", "replace")[-400:])
        return out_png
    finally:
        shutil.rmtree(work, ignore_errors=True)
