"""匯出教材（電腦版）：用 FFmpeg 一次合成，幾小時的錄影也很快。

時間軸＝依序接起來的錄影片段（clips），每段可以剪頭剪尾、裁切範圍。合成順序：
  每段主畫面（螢幕／簡報畫布／講師）裁切→縮放→接起來
  → 游標效果（ASS 畫圈、點擊波紋、大游標）→ 局部放大（zoompan）
  → 註解（畫面上產生的 PNG，淡入淡出／飛入）＋馬賽克 → 講師影像子母畫面（矩形／圓形、去背）
  → 字幕與動態特效（ASS，libass）→ MP4
另外：網頁播放器（HTML5＋索引＋測驗＋字幕）、SCORM 1.2、每段一個 MP3。
"""
import base64
import html
import json
import math
import os
import shutil
import subprocess
import threading
import time
import uuid
import zipfile

from . import APP_NAME, APP_VERSION, CREDIT, media
from .settings import data_dir, resource_dir

JOBS = {}
NO_WINDOW = media.NO_WINDOW


# ==================================================================== 時間換算
def clip_starts(clips):
    """每段在時間軸上的開始時間。"""
    t, out = 0.0, []
    for c in clips:
        out.append(t)
        t += max(0.0, float(c["out"]) - float(c["in"]))
    return out, t


def _fit(sw, sh, w, h):
    """把 sw×sh 等比例放進 w×h：回傳 (縮放後寬, 高, 左, 上)。"""
    k = min(w / sw, h / sh)
    nw, nh = int(round(sw * k / 2)) * 2, int(round(sh * k / 2)) * 2
    return nw, nh, (w - nw) // 2, (h - nh) // 2


def _ts(t):
    t = max(0.0, t)
    return "%d:%02d:%02d.%02d" % (int(t // 3600), int(t % 3600 // 60), int(t % 60), int(round((t - int(t)) * 100)) % 100)


# ==================================================================== 游標效果（ASS）
def _circle_path(r):
    """ASS 向量圖：以 (r, r) 為中心、半徑 r 的圓（四段貝茲曲線）。"""
    k = 0.5523 * r
    c = r
    return ("m %d %d b %d %d %d %d %d %d b %d %d %d %d %d %d b %d %d %d %d %d %d b %d %d %d %d %d %d"
            % (c - r, c, c - r, c - k, c - k, c - r, c, c - r, c + k, c - r, c + r, c - k, c + r, c,
               c + r, c + k, c + k, c + r, c, c + r, c - k, c + r, c - r, c + k, c - r, c))


def cursor_ass(clips, cursors, starts, w, h, opt):
    """回傳 ASS 的 Dialogue 行（游標光圈、點擊波紋、大游標）。cursors：{clip id: 軌跡 JSON}。"""
    if not opt or not (opt.get("halo") or opt.get("click") or opt.get("big")):
        return []
    lines = []
    halo_r = int(opt.get("haloSize") or 34)
    for c, st in zip(clips, starts):
        tr = cursors.get(c.get("id"))
        if not tr or not tr.get("pts"):
            continue
        sw, sh = float(tr.get("w") or c.get("srcW") or w), float(tr.get("h") or c.get("srcH") or h)
        crop = c.get("crop") or {"x": 0, "y": 0, "w": c.get("srcW") or sw, "h": c.get("srcH") or sh}
        # 軌跡座標（擷取畫面像素）→ 來源影片像素 → 裁切 → 輸出
        kx, ky = (c.get("srcW") or sw) / sw, (c.get("srcH") or sh) / sh
        nw, nh, ox, oy = _fit(crop["w"], crop["h"], w, h)
        sc = nw / float(crop["w"])
        cin, cout = float(c["in"]), float(c["out"])
        pts = [p for p in tr["pts"] if cin - 0.2 <= p[0] / 1000.0 <= cout + 0.2]
        step = 1 / 15.0
        last_t = -1
        prev = None
        for p in pts:
            ts = p[0] / 1000.0
            x = (p[1] * kx - crop["x"]) * sc + ox
            y = (p[2] * ky - crop["y"]) * sc + oy
            T = st + ts - cin
            if p[3] if len(p) > 3 else 0:
                if opt.get("click") and (not prev or not prev[3]):
                    lines.append("Dialogue: 1,%s,%s,Cur,,0,0,0,,{\\an5\\pos(%d,%d)\\bord6\\3c&H3030F0&\\1a&HFF&\\fscx30\\fscy30"
                                 "\\t(0,450,\\fscx160\\fscy160\\3a&HFF&)\\p1}m -40 0 b -40 -55 40 -55 40 0 b 40 55 -40 55 -40 0{\\p0}"
                                 % (_ts(T), _ts(T + 0.45), x, y))
            prev = p
            if T - last_t < step:
                continue
            last_t = T
            if opt.get("halo"):
                lines.append("Dialogue: 0,%s,%s,Cur,,0,0,0,,{\\an7\\pos(%d,%d)\\bord0\\shad0\\1c&H40F0FF&\\1a&H88&\\p1}%s{\\p0}"
                             % (_ts(T), _ts(T + step * 1.6), x - halo_r, y - halo_r, _circle_path(halo_r)))
            if opt.get("big"):
                lines.append("Dialogue: 2,%s,%s,Cur,,0,0,0,,{\\an7\\pos(%d,%d)\\bord3\\3c&H000000&\\1c&HFFFFFF&\\p1}"
                             "m 0 0 l 0 46 l 11 35 l 20 56 l 28 52 l 19 32 l 34 32 l 0 0{\\p0}"
                             % (_ts(T), _ts(T + step * 1.6), x, y))
    return lines


def merge_ass(sub_ass, extra_lines, w, h):
    """把游標效果的 ASS 行加進字幕 ASS（沒有字幕就自己做一份）。"""
    cur_style = ("Style: Cur,Arial,20,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1")
    if not sub_ass or "[Events]" not in sub_ass:
        sub_ass = ("[Script Info]\nScriptType: v4.00+\nPlayResX: %d\nPlayResY: %d\nWrapStyle: 0\nScaledBorderAndShadow: yes\n\n"
                   "[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, "
                   "Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, "
                   "MarginL, MarginR, MarginV, Encoding\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, "
                   "MarginV, Effect, Text\n" % (w, h))
    if not extra_lines:
        return sub_ass
    i = sub_ass.find("[Events]")
    head, ev = sub_ass[:i], sub_ass[i:]
    # 樣式插到樣式區最後
    j = head.rfind("Style:")
    if j >= 0:
        k = head.find("\n", j)
        head = head[:k + 1] + cur_style + "\n" + head[k + 1:]
    else:
        head = head.rstrip() + "\n" + cur_style + "\n\n"
    return head + ev.rstrip("\n") + "\n" + "\n".join(extra_lines) + "\n"


# ==================================================================== 合成 MP4
def _circle_mask(path, size):
    from PIL import Image, ImageDraw
    im = Image.new("L", (size * 4, size * 4), 0)
    ImageDraw.Draw(im).ellipse((0, 0, size * 4 - 1, size * 4 - 1), fill=255)
    im.resize((size, size), Image.LANCZOS).save(path)


def _round_mask(path, w, h, r):
    from PIL import Image, ImageDraw
    im = Image.new("L", (w * 2, h * 2), 0)
    ImageDraw.Draw(im).rounded_rectangle((0, 0, w * 2 - 1, h * 2 - 1), radius=r * 2, fill=255)
    im.resize((w, h), Image.LANCZOS).save(path)


def _hex_ff(c, default="0x00FF00"):
    c = (c or "").strip().lstrip("#")
    return "0x" + c if len(c) == 6 else default


def build_mp4(job, spec, out_path, work):
    """spec：{w,h,fps,quality, clips:[{id,main,cam,in,out,srcW,srcH,crop,vol,hasAudio,camW,camH,camOffset}],
    cursors:{id:軌跡}, cursor:{...}, zooms:[...], notes:[{png,x,y,w,h,t0,t1,anim}], mosaics:[...],
    camera:{show,pos,shape,size,margin,chroma}, ass, fonts, bgm:{path,vol,loop}, audio_only:false}"""
    W, H, fps = int(spec["w"]) // 2 * 2, int(spec["h"]) // 2 * 2, int(spec.get("fps") or 30)
    clips = spec["clips"]
    starts, total = clip_starts(clips)
    if total <= 0:
        raise RuntimeError("時間軸上沒有任何錄影片段")
    job["total"] = total
    args = [media.ffmpeg_exe(), "-y", "-hide_banner", "-nostdin"]
    fc = []
    n_in = 0

    def add_input(*a):
        nonlocal n_in
        args.extend(a)
        n_in += 1
        return n_in - 1

    cam = spec.get("camera") or {}
    use_cam = bool(cam.get("show", True)) and any(c.get("cam") for c in clips)
    cam_w = int(W * float(cam.get("size") or 0.24)) // 2 * 2
    v_labels, a_labels, c_labels = [], [], []
    for k, c in enumerate(clips):
        d = float(c["out"]) - float(c["in"])
        if d <= 0.01:
            continue
        i_main = add_input("-ss", "%.3f" % float(c["in"]), "-t", "%.3f" % d, "-i", c["main"])
        crop = c.get("crop")
        sw, sh = (crop["w"], crop["h"]) if crop else (c.get("srcW") or W, c.get("srcH") or H)
        nw, nh, ox, oy = _fit(sw, sh, W, H)
        chain = []
        if crop:
            chain.append("crop=%d:%d:%d:%d" % (int(crop["w"]) // 2 * 2, int(crop["h"]) // 2 * 2, int(crop["x"]), int(crop["y"])))
        chain.append("scale=%d:%d:flags=lanczos,pad=%d:%d:%d:%d:color=black,setsar=1,fps=%d,format=yuv420p,trim=duration=%.3f,setpts=PTS-STARTPTS"
                     % (nw, nh, W, H, ox, oy, fps, d))
        fc.append("[%d:v]%s[v%d]" % (i_main, ",".join(chain), k))
        v_labels.append("[v%d]" % k)
        vol = float(c.get("vol", 1.0))
        if c.get("hasAudio", True):
            fc.append("[%d:a]aresample=48000,aformat=channel_layouts=stereo,volume=%.3f,atrim=duration=%.3f,apad=whole_dur=%.3f,asetpts=PTS-STARTPTS[a%d]"
                      % (i_main, vol, d, d, k))
        else:
            fc.append("anullsrc=r=48000:cl=stereo,atrim=duration=%.3f[a%d]" % (d, k))
        a_labels.append("[a%d]" % k)
        if use_cam:
            ch = cam_w * 3 // 4 // 2 * 2 if cam.get("shape") not in ("circle",) else cam_w
            if c.get("cam"):
                off = float(c.get("camOffset") or 0)
                i_cam = add_input("-ss", "%.3f" % max(0.0, float(c["in"]) + off), "-t", "%.3f" % d, "-i", c["cam"])
                cf = []
                if cam.get("chroma"):
                    cf.append("chromakey=%s:%.2f:0.08" % (_hex_ff(cam["chroma"].get("color")), float(cam["chroma"].get("sim") or 0.15)))
                if cam.get("shape") == "circle":
                    cf.append("crop='min(iw,ih)':'min(iw,ih)',scale=%d:%d" % (cam_w, cam_w))
                else:
                    cf.append("scale=%d:%d:force_original_aspect_ratio=increase,crop=%d:%d" % (cam_w, ch, cam_w, ch))
                cf.append("fps=%d,format=yuva420p,trim=duration=%.3f,tpad=stop_mode=clone:stop_duration=%.3f,trim=duration=%.3f,setpts=PTS-STARTPTS"
                          % (fps, d, d, d))
                fc.append("[%d:v]%s[c%d]" % (i_cam, ",".join(cf), k))
            else:
                fc.append("color=c=black@0.0:s=%dx%d:r=%d:d=%.3f,format=yuva420p[c%d]" % (cam_w, ch, fps, d, k))
            c_labels.append("[c%d]" % k)
    n = len(v_labels)
    fc.append("%sconcat=n=%d:v=1:a=1[base][aud]" % ("".join(v + a for v, a in zip(v_labels, a_labels)), n))
    cur = "[base]"

    # 游標效果＋局部放大（游標在放大之前畫，跟著一起放大）
    cur_lines = cursor_ass(clips, spec.get("cursors") or {}, starts, W, H, spec.get("cursor"))
    if cur_lines:
        ca = os.path.join(work, "cursor.ass")
        with open(ca, "w", encoding="utf-8-sig") as f:
            f.write(merge_ass("", cur_lines, W, H))
        fc.append("%sass='%s'[cu]" % (cur, media._esc_filter_path(ca)))
        cur = "[cu]"
    zooms = [z for z in spec.get("zooms") or [] if float(z.get("t1", 0)) > float(z.get("t0", 0))]
    if zooms:
        ze, xe, ye = "1", "0", "0"
        for z in zooms:
            t0, t1 = float(z["t0"]), float(z["t1"])
            e = min(float(z.get("ease") or 0.5), (t1 - t0) / 2)
            zz = max(1.0, min(W / max(16.0, float(z["w"])), H / max(16.0, float(z["h"]))))
            cx, cy = float(z["x"]) + float(z["w"]) / 2, float(z["y"]) + float(z["h"]) / 2
            # 進入與離開各用 e 秒平滑放大／縮回
            k_ = "clip(min((it-%.3f)/%.3f,(%.3f-it)/%.3f),0,1)" % (t0, e, t1, e)
            zexpr = "(1+(%.4f-1)*%s)" % (zz, k_)
            ze = "if(between(it,%.3f,%.3f),%s,%s)" % (t0, t1, zexpr, ze)
            xe = "if(between(it,%.3f,%.3f),clip(%.1f-iw/zoom/2,0,iw-iw/zoom),%s)" % (t0, t1, cx, xe)
            ye = "if(between(it,%.3f,%.3f),clip(%.1f-ih/zoom/2,0,ih-ih/zoom),%s)" % (t0, t1, cy, ye)
        fc.append("%szoompan=z='%s':x='%s':y='%s':d=1:s=%dx%d:fps=%d[zm]" % (cur, ze, xe, ye, W, H, fps))
        cur = "[zm]"

    # 馬賽克：該區域縮小再放大（最近點）蓋回去
    for k, m in enumerate(spec.get("mosaics") or []):
        x, y, mw, mh = int(m["x"]), int(m["y"]), max(8, int(m["w"])) // 2 * 2, max(8, int(m["h"])) // 2 * 2
        b = max(4, int(m.get("block") or 16))
        fc.append("%ssplit[ms%d][mb%d]" % (cur, k, k))
        fc.append("[mb%d]crop=%d:%d:%d:%d,scale=%d:%d,scale=%d:%d:flags=neighbor[mp%d]"
                  % (k, mw, mh, x, y, max(1, mw // b), max(1, mh // b), mw, mh, k))
        fc.append("[ms%d][mp%d]overlay=%d:%d:enable='between(t,%.3f,%.3f)'[mo%d]" % (k, k, x, y, float(m["t0"]), float(m["t1"]), k))
        cur = "[mo%d]" % k

    # 註解（畫面產生的透明 PNG）
    for k, nt in enumerate(spec.get("notes") or []):
        t0, t1 = float(nt["t0"]), float(nt["t1"])
        if t1 <= t0:
            continue
        i_png = add_input("-loop", "1", "-framerate", str(fps), "-t", "%.3f" % (t1 + 0.1), "-i", nt["png"])
        an = nt.get("anim") or {}
        dur = float(an.get("dur") or 0.5)
        x, y = int(nt["x"]), int(nt["y"])
        f = ["format=rgba"]
        if an.get("in") in ("fade", "zoom") :
            f.append("fade=t=in:st=%.3f:d=%.3f:alpha=1" % (t0, dur))
        if an.get("out") in ("fade", "zoom"):
            f.append("fade=t=out:st=%.3f:d=%.3f:alpha=1" % (max(t0, t1 - dur), dur))
        fc.append("[%d:v]%s[np%d]" % (i_png, ",".join(f), k))
        xe, ye = str(x), str(y)
        fin, fout = an.get("in") or "", an.get("out") or ""
        dirs = {"left": ("-w", None), "right": ("W", None), "top": (None, "-h"), "bottom": (None, "H")}
        if fin.startswith("fly-"):
            dx, dy = dirs.get(fin[4:], ("-w", None))
            if dx:
                xe = "if(lt(t,%.3f),%s+(%d-(%s))*(t-%.3f)/%.3f,%s)" % (t0 + dur, dx, x, dx, t0, dur, xe)
            if dy:
                ye = "if(lt(t,%.3f),%s+(%d-(%s))*(t-%.3f)/%.3f,%s)" % (t0 + dur, dy, y, dy, t0, dur, ye)
        if fout.startswith("fly-"):
            dx, dy = dirs.get(fout[4:], ("W", None))
            if dx:
                xe = "if(gt(t,%.3f),%d+((%s)-%d)*(t-%.3f)/%.3f,%s)" % (t1 - dur, x, dx, x, t1 - dur, dur, xe)
            if dy:
                ye = "if(gt(t,%.3f),%d+((%s)-%d)*(t-%.3f)/%.3f,%s)" % (t1 - dur, y, dy, y, t1 - dur, dur, ye)
        fc.append("%s[np%d]overlay=x='%s':y='%s':enable='between(t,%.3f,%.3f)':eof_action=pass[no%d]" % (cur, k, xe, ye, t0, t1, k))
        cur = "[no%d]" % k

    # 講師影像子母畫面
    if use_cam:
        fc.append("%sconcat=n=%d:v=1:a=0[camc]" % ("".join(c_labels), len(c_labels)))
        ch = cam_w * 3 // 4 // 2 * 2 if cam.get("shape") != "circle" else cam_w
        mask = os.path.join(work, "cam-mask.png")
        if cam.get("shape") == "circle":
            _circle_mask(mask, cam_w)
        else:
            _round_mask(mask, cam_w, ch, int(cam.get("radius") or 14))
        i_mask = add_input("-loop", "1", "-framerate", str(fps), "-t", "%.3f" % (total + 0.2), "-i", mask)
        fc.append("[%d:v]format=gray,scale=%d:%d[cmk]" % (i_mask, cam_w, ch))
        fc.append("[camc]format=yuva420p,split[cma][cmb];[cmb]alphaextract[cma0];[cma0][cmk]blend=all_mode=multiply[cmk2];[cma][cmk2]alphamerge[camm]")
        m = int(cam.get("margin") or 24)
        pos = cam.get("pos") or "br"
        px = {"tl": m, "bl": m, "tr": W - cam_w - m, "br": W - cam_w - m}.get(pos, W - cam_w - m)
        py = {"tl": m, "tr": m, "bl": H - ch - m, "br": H - ch - m}.get(pos, H - ch - m)
        if cam.get("x") is not None and cam.get("y") is not None:
            px, py = int(cam["x"]), int(cam["y"])
        fc.append("%s[camm]overlay=%d:%d:eof_action=pass[ov]" % (cur, px, py))
        cur = "[ov]"

    # 字幕（含動態特效）
    ass = spec.get("ass") or ""
    if ass.strip() and "Dialogue:" in ass:
        sub = os.path.join(work, "sub.ass")
        with open(sub, "w", encoding="utf-8-sig") as f:
            f.write(ass)
        fdir = os.path.join(work, "fonts")
        os.makedirs(fdir, exist_ok=True)
        media._put_fonts(fdir, spec.get("fonts") or [])
        fc.append("%sass='%s':fontsdir='%s'[sb]" % (cur, media._esc_filter_path(sub), media._esc_filter_path(fdir)))
        cur = "[sb]"
    fc.append("%sformat=yuv420p[vout]" % cur)

    # 聲音：錄影聲音＋背景音樂
    aout = "[aud]"
    bgm = spec.get("bgm") or {}
    if bgm.get("path") and os.path.isfile(bgm["path"]):
        i_bgm = add_input(*(["-stream_loop", "-1"] if bgm.get("loop", True) else []), "-i", bgm["path"])
        fc.append("[%d:a]aresample=48000,aformat=channel_layouts=stereo,volume=%.3f,atrim=duration=%.3f[bg]"
                  % (i_bgm, float(bgm.get("vol") or 0.2), total))
        fc.append("[aud][bg]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[amx]")
        aout = "[amx]"

    script = os.path.join(work, "graph.txt")
    with open(script, "w", encoding="utf-8") as f:
        f.write(";\n".join(fc))
    crf = {"high": "19", "mid": "23", "small": "28"}.get(spec.get("quality") or "mid", "23")
    args += ["-filter_complex_script", script, "-map", "[vout]", "-map", aout,
             "-c:v", "libx264", "-preset", "veryfast" if total > 1200 else "medium", "-crf", crf, "-pix_fmt", "yuv420p",
             "-c:a", "aac", "-b:a", "160k", "-t", "%.3f" % total, "-movflags", "+faststart",
             "-progress", "pipe:1", "-nostats", out_path]
    fdir = os.path.join(work, "fonts")
    os.makedirs(fdir, exist_ok=True)
    env = dict(os.environ, FONTCONFIG_FILE=media._fonts_conf(work, [d for d in (fdir, media.fonts_dir()) if d]))
    _run_ffmpeg(job, args, total, "合成影片中", env=env)
    return total


def _run_ffmpeg(job, args, total, label, env=None):
    job["msg"] = label + "…"
    p = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=NO_WINDOW, env=env)
    job["_proc"] = p
    tail = []

    def read_err():
        for line in p.stderr:
            tail.append(line.decode("utf-8", "replace"))
            del tail[:-60]
    th = threading.Thread(target=read_err, daemon=True)
    th.start()
    base = job.get("pct0", 0.0)
    span = job.get("pspan", 100.0)
    for line in p.stdout:
        if job["cancel"]:
            p.kill()
            break
        s = line.decode("utf-8", "replace").strip()
        if s.startswith("out_time_us=") and total:
            try:
                v = int(s.split("=")[1]) / 1e6 / total
                job["pct"] = min(99.0, base + span * v)
                job["msg"] = "%s… %d%%" % (label, job["pct"])
            except ValueError:
                pass
    p.wait()
    th.join(2)
    if job["cancel"]:
        raise InterruptedError()
    if p.returncode:
        raise RuntimeError("FFmpeg 失敗：" + "".join(tail)[-900:])


def timeline_audio(clips, out):
    """整條時間軸的聲音（語音轉字幕用）：每段剪好接起來，單聲道 16kHz。"""
    args = [media.ffmpeg_exe(), "-y", "-hide_banner", "-nostdin"]
    fc, labels = [], []
    for k, c in enumerate(clips):
        d = float(c["out"]) - float(c["in"])
        if d <= 0.01:
            continue
        args += ["-ss", "%.3f" % float(c["in"]), "-t", "%.3f" % d, "-i", c["main"]]
        i = len(labels)
        if c.get("hasAudio", True):
            fc.append("[%d:a]aresample=16000,aformat=channel_layouts=mono,atrim=duration=%.3f,apad=whole_dur=%.3f[a%d]" % (i, d, d, i))
        else:
            fc.append("anullsrc=r=16000:cl=mono,atrim=duration=%.3f[a%d]" % (d, i))
        labels.append("[a%d]" % i)
    if not labels:
        raise RuntimeError("時間軸上沒有聲音")
    fc.append("%sconcat=n=%d:v=0:a=1[out]" % ("".join(labels), len(labels)))
    r = subprocess.run(args + ["-filter_complex", ";".join(fc), "-map", "[out]", "-c:a", "aac", "-b:a", "96k", out],
                       capture_output=True, creationflags=NO_WINDOW)
    if r.returncode or not os.path.isfile(out):
        raise RuntimeError("讀取聲音失敗：" + r.stderr.decode("utf-8", "replace")[-400:])
    return out


# ==================================================================== 網頁播放器／SCORM／MP3
def write_player(folder, mp4_name, info):
    """把網頁播放器（web/player/）複製出去，附上教材資料 data.js（索引、測驗、字幕、摘要、附件）。"""
    src = os.path.join(resource_dir(), "web", "player")
    for n in os.listdir(src):
        sp = os.path.join(src, n)
        if os.path.isfile(sp):
            shutil.copyfile(sp, os.path.join(folder, n))
    info = dict(info, video=mp4_name, app=APP_NAME, version=APP_VERSION, credit=CREDIT)
    with open(os.path.join(folder, "data.js"), "w", encoding="utf-8") as f:
        f.write("window.ZSC_DATA = " + json.dumps(info, ensure_ascii=False) + ";\n")


def write_scorm(folder, title):
    files = []
    for r, _, fs in os.walk(folder):
        for n in fs:
            files.append(os.path.relpath(os.path.join(r, n), folder).replace("\\", "/"))
    t = html.escape(title or "教材")
    manifest = """<?xml version="1.0" encoding="UTF-8"?>
<manifest identifier="ZSC-%s" version="1.0" xmlns="http://www.imsproject.org/xsd/imscp_rootv1p1p2"
 xmlns:adlcp="http://www.adlnet.org/xsd/adlcp_rootv1p2" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
 xsi:schemaLocation="http://www.imsproject.org/xsd/imscp_rootv1p1p2 imscp_rootv1p1p2.xsd http://www.imsglobal.org/xsd/imsmd_rootv1p2p1 imsmd_rootv1p2p1.xsd http://www.adlnet.org/xsd/adlcp_rootv1p2 adlcp_rootv1p2.xsd">
 <metadata><schema>ADL SCORM</schema><schemaversion>1.2</schemaversion></metadata>
 <organizations default="ORG1"><organization identifier="ORG1"><title>%s</title>
  <item identifier="ITEM1" identifierref="RES1"><title>%s</title><adlcp:masteryscore>60</adlcp:masteryscore></item>
 </organization></organizations>
 <resources><resource identifier="RES1" type="webcontent" adlcp:scormtype="sco" href="index.html">
%s
 </resource></resources>
</manifest>
""" % (uuid.uuid4().hex[:12], t, t, "\n".join('  <file href="%s"/>' % html.escape(x) for x in sorted(files)))
    with open(os.path.join(folder, "imsmanifest.xml"), "w", encoding="utf-8") as f:
        f.write(manifest)


def zip_folder(folder, zpath):
    with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as z:
        for r, _, fs in os.walk(folder):
            for n in fs:
                fp = os.path.join(r, n)
                z.write(fp, os.path.relpath(fp, folder),
                        compress_type=zipfile.ZIP_STORED if n.endswith((".mp4", ".mp3", ".png", ".jpg")) else zipfile.ZIP_DEFLATED)


def safe_name(n, default="教材"):
    n = "".join(c for c in (n or default) if c not in '\\/:*?"<>|\r\n\t').strip().rstrip(".") or default
    return n[:80]


def mp3_segments(job, mp4, folder, index, total):
    """每個段落（第一層索引）輸出一個 MP3：檔名＝序號＋標題。"""
    top = [x for x in index if int(x.get("level") or 0) == 0] or [{"t": 0, "title": "全部"}]
    top = sorted(top, key=lambda x: float(x["t"]))
    out = []
    for i, it in enumerate(top):
        t0 = float(it["t"])
        t1 = float(top[i + 1]["t"]) if i + 1 < len(top) else total
        if t1 - t0 < 0.3:
            continue
        name = "%02d %s.mp3" % (i + 1, safe_name(it.get("title"), "段落"))
        fp = os.path.join(folder, name)
        job["msg"] = "輸出 MP3：%s" % name
        r = subprocess.run([media.ffmpeg_exe(), "-y", "-hide_banner", "-ss", "%.3f" % t0, "-t", "%.3f" % (t1 - t0), "-i", mp4,
                            "-vn", "-c:a", "libmp3lame", "-b:a", "128k", "-metadata", "title=%s" % (it.get("title") or ""), fp],
                           capture_output=True, creationflags=NO_WINDOW)
        if r.returncode:
            raise RuntimeError("MP3 輸出失敗：" + r.stderr.decode("utf-8", "replace")[-300:])
        out.append(fp)
    return out


def vtt_from_lines(lines):
    def ts(t):
        t = max(0.0, float(t))
        return "%02d:%02d:%02d.%03d" % (int(t // 3600), int(t % 3600 // 60), int(t % 60), int(round((t - int(t)) * 1000)) % 1000)
    out = ["WEBVTT", ""]
    for i, l in enumerate(lines or []):
        txt = (l.get("text") or "").strip()
        if txt:
            out += [str(i + 1), "%s --> %s" % (ts(l["t0"]), ts(l["t1"])), txt, ""]
    return "\n".join(out)


# ==================================================================== 工作
def start(spec, fmt, out_dir, title, on_done=None):
    """fmt：mp4、html（網頁播放器資料夾＋ZIP）、scorm（SCORM 1.2 ZIP）、mp3（每段一個 MP3 的資料夾）。"""
    jid = uuid.uuid4().hex[:12]
    job = JOBS[jid] = {"id": jid, "state": "run", "pct": 0.0, "msg": "準備中…", "out": "", "cancel": False, "error": "",
                       "fmt": fmt}

    def run():
        work = os.path.join(data_dir(), "tmp", "export-" + jid)
        os.makedirs(work, exist_ok=True)
        try:
            # 註解 PNG（畫面送來的 data URL）先存成檔案
            for k, nt in enumerate(spec.get("notes") or []):
                if str(nt.get("png", "")).startswith("data:image/png;base64,"):
                    p = os.path.join(work, "note-%03d.png" % k)
                    with open(p, "wb") as f:
                        f.write(base64.b64decode(nt["png"].split(",", 1)[1]))
                    nt["png"] = p
            name = safe_name(title)
            if fmt == "mp4":
                out = media_unique(os.path.join(out_dir, name + ".mp4"))
                build_mp4(job, spec, out, work)
            else:
                folder = media_unique(os.path.join(out_dir, name + {"html": "（網頁）", "scorm": "（SCORM）", "mp3": "（MP3）"}.get(fmt, "")))
                os.makedirs(folder)
                mp4 = os.path.join(folder if fmt != "mp3" else work, "video.mp4")
                job["pspan"] = 92.0
                total = build_mp4(job, spec, mp4, work)
                if fmt == "mp3":
                    job["pct0"], job["pspan"] = 92.0, 8.0
                    mp3_segments(job, mp4, folder, spec.get("index") or [], total)
                    out = folder
                else:
                    job["msg"] = "建立網頁播放器…"
                    info = spec.get("player") or {}
                    info["duration"] = total
                    if info.get("subs"):
                        with open(os.path.join(folder, "subtitles.vtt"), "w", encoding="utf-8") as f:
                            f.write(vtt_from_lines(info["subs"]))
                        info["vtt"] = "subtitles.vtt"
                    for a in info.get("attachments") or []:
                        if a.get("path") and os.path.isfile(a["path"]):
                            os.makedirs(os.path.join(folder, "files"), exist_ok=True)
                            dst = media_unique(os.path.join(folder, "files", safe_name(a.get("name"), "附件")))
                            shutil.copyfile(a["path"], dst)
                            a["href"] = "files/" + os.path.basename(dst)
                        a.pop("path", None)
                    info["scorm"] = fmt == "scorm"
                    write_player(folder, "video.mp4", info)
                    if fmt == "scorm":
                        write_scorm(folder, title)
                        out = folder + ".zip"
                        zip_folder(folder, out)
                        shutil.rmtree(folder, ignore_errors=True)
                    else:
                        zip_folder(folder, folder + ".zip")
                        out = folder
            job.update(state="done", pct=100.0, msg="完成", out=out)
            if on_done:
                on_done(out)
        except InterruptedError:
            job.update(state="cancel", msg="已取消")
        except Exception as e:
            import traceback
            traceback.print_exc()
            job.update(state="error", error=str(e), msg="失敗")
        finally:
            job.pop("_proc", None)
            shutil.rmtree(work, ignore_errors=True)
    threading.Thread(target=run, daemon=True).start()
    return jid


def media_unique(path):
    if not os.path.exists(path):
        return path
    b, e = os.path.splitext(path) if os.path.splitext(path)[1] in (".mp4", ".zip", ".mp3", ".png", ".pdf") else (path, "")
    i = 2
    while os.path.exists("%s (%d)%s" % (b, i, e)):
        i += 1
    return "%s (%d)%s" % (b, i, e)


def public(job):
    return {k: v for k, v in job.items() if k not in ("cancel", "_proc")}
