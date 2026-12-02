"""本機網頁伺服器：程式畫面（web/）、JSON API、素材（支援 Range）、錄影分段上傳、匯出、字型、MCP 橋接、收件匣。

只聽 127.0.0.1；每次開程式產生一組金鑰（KEY），API 與素材都要帶（網址 ?k= 或標頭 X-Key），
避免電腦上其他網頁偷連。登入後另有工作階段代號（X-Session／?s=）。
MCP（給 Claude 等 AI 助理用）另有一組 MCP 權杖，寫在資料夾的 mcp.json，只有本機使用者讀得到。
"""
import json
import mimetypes
import os
import queue
import re
import secrets
import subprocess
import sys
import threading
import time
import traceback
import urllib.parse
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from . import APP_NAME, APP_VERSION, CREDIT, asr, compose, maintenance, media
from .library import BizError, Library
from .seed import FUNCS, ROLES
from .settings import data_dir, resource_dir

KEY = os.environ.get("SC_KEY") or secrets.token_urlsafe(18)
MCP_TOKEN = secrets.token_urlsafe(24)
WEB = os.path.join(resource_dir(), "web")
STATE = {"db": None, "st": None, "ready": False, "error": "", "native": None, "port": 0}
SESSIONS = {}
REC = {"sid": "", "uid": "", "status": {}, "status_at": 0, "frame": ""}
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("audio/mp4", ".m4a")
mimetypes.add_type("video/mp4", ".m4v")
mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("font/ttf", ".ttf")
mimetypes.add_type("font/otf", ".otf")
mimetypes.add_type("font/collection", ".ttc")
mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("text/plain", ".ass")
mimetypes.add_type("application/manifest+json", ".webmanifest")


class ApiError(Exception):
    def __init__(self, msg, code=400):
        super().__init__(msg)
        self.code = code


def _sess(h, q):
    sid = h.headers.get("X-Session") or q.get("s", "")
    a = SESSIONS.get(sid)
    if not a or not a.user:
        raise ApiError("請先登入", 401)
    MCP["last_sid"] = sid
    return a


# ==================================================================== API：系統、登入
def api_state(h, q, body):
    a = SESSIONS.get(h.headers.get("X-Session") or "")
    out = dict(ready=STATE["ready"], error=STATE["error"], app=APP_NAME, version=APP_VERSION, credit=CREDIT,
               native=bool(STATE["native"]), funcs=[dict(id=f[0], name=f[1], desc=f[2]) for f in FUNCS],
               roles=ROLES, desktop=True, jassub_js=_intel_mac())
    if STATE["ready"]:
        b = Library(STATE["db"])
        out["has_users"] = b.has_users()
        out["company"] = b.company().get("name", "")
    if a and a.user:
        out["user"] = dict(uid=a.uid, name=a.user["name"], is_admin=bool(a.user["is_admin"]),
                           perms={f[0]: a.level(f[0]) for f in FUNCS})
    return out


_INTEL_MAC = []


def _intel_mac():
    """Intel 晶片的 Mac：macOS 的 WebKit 跑 libass 的 WebAssembly 會讓網頁程序當掉（打開歌曲一秒後畫面變白），
    預覽字幕改用 JASSUB 的純 JavaScript 版（web/lib/jassub/jassub-worker-js.js）。
    Apple 晶片（含用 Rosetta 執行這個 Intel 版程式）hw.optional.arm64＝1，照常用 WebAssembly。"""
    if not _INTEL_MAC:
        ok = False
        if sys.platform == "darwin":
            try:
                ok = subprocess.run(["/usr/sbin/sysctl", "-n", "hw.optional.arm64"], capture_output=True, text=True,
                                    timeout=5).stdout.strip() != "1"
            except Exception:
                ok = True
        _INTEL_MAC.append(ok)
    return _INTEL_MAC[0]


def _need_ready():
    if not STATE["ready"]:
        raise ApiError(STATE["error"] or "資料庫啟動中，請稍候…", 503)


def api_setup(h, q, body):
    _need_ready()
    Library(STATE["db"]).create_first_admin(body.get("uid"), body.get("name"), body.get("pw"))
    return api_login(h, q, body)


def api_login(h, q, body):
    _need_ready()
    a = Library(STATE["db"])
    a.login(body.get("uid"), body.get("pw"))
    sid = secrets.token_urlsafe(18)
    SESSIONS[sid] = a
    MCP["last_sid"] = sid
    st = STATE["st"]
    if st:
        st.last_user = a.uid
        st.save()
    return dict(session=sid, uid=a.uid, name=a.user["name"])


def api_logout(h, q, body):
    a = SESSIONS.pop(h.headers.get("X-Session") or "", None)
    if a:
        a.logout()
    return {}


def api_last_user(h, q, body):
    return dict(uid=(STATE["st"].last_user if STATE["st"] else ""))


def api_password(h, q, body):
    _sess(h, q).change_password(body.get("old"), body.get("new"))
    return {}


def api_users(h, q, body):
    a = _sess(h, q)
    a.need("SYS", 1)
    rows = a.users()
    for r in rows:
        r["last_login"] = r["last_login"].strftime("%Y-%m-%d %H:%M") if r["last_login"] else ""
    return rows


def api_user_save(h, q, body):
    _sess(h, q).save_user(body.get("uid"), body.get("name"), body.get("role", ""), body.get("is_admin"),
                          body.get("active", 1), body.get("perms") or {}, pw=body.get("pw") or None,
                          is_new=body.get("is_new"), dept=body.get("dept", ""))
    return {}


def api_user_delete(h, q, body):
    _sess(h, q).delete_user(body.get("uid"))
    return {}


def api_audit(h, q, body):
    a = _sess(h, q)
    a.need("SYS", 1)
    rows = a.audit(300)
    for r in rows:
        r["at"] = r["at"].strftime("%Y-%m-%d %H:%M:%S")
    return rows


def api_company(h, q, body):
    a = _sess(h, q)
    if body:
        a.save_company(body.get("name"), body.get("out_dir"))
    c = a.company()
    return dict(name=c.get("name", ""), out_dir=c.get("out_dir", ""), default_out=a.default_out_dir())


def api_pref(h, q, body):
    a = _sess(h, q)
    return a.save_pref(body) if body else a.pref()


# ==================================================================== 素材
def api_assets(h, q, body):
    kinds = tuple(k for k in (q.get("kinds") or "audio,video,image").split(",") if k)
    return _sess(h, q).assets(kinds)


def api_import_paths(h, q, body):
    """電腦版：從選檔視窗選到的檔案路徑匯入素材庫。"""
    a = _sess(h, q)
    out, errors = [], []
    for p in body.get("paths") or []:
        try:
            if not os.path.isfile(p):
                raise BizError("找不到檔案：" + p)
            out.append(a.import_file(p, kind=body.get("kind") or None))
        except (BizError, RuntimeError) as e:
            errors.append(str(e))
    return dict(items=out, errors=errors)


def api_upload(h, q, body_bytes):
    a = _sess(h, q)
    return a.import_bytes(body_bytes, q.get("name") or "file.bin", q.get("kind") or None)


def api_read_text(h, q, body):
    """讀電腦上的字幕／歌詞文字檔（自動判斷 UTF-8／Big5／UTF-16）。"""
    _sess(h, q)
    p = body.get("path") or ""
    if not os.path.isfile(p) or os.path.getsize(p) > 20 << 20:
        raise BizError("找不到檔案或檔案太大")
    raw = open(p, "rb").read()
    for enc in ("utf-8-sig", "utf-16", "cp950", "gb18030", "latin1"):
        try:
            if enc == "utf-16" and not raw[:2] in (b"\xff\xfe", b"\xfe\xff"):
                continue
            return dict(name=os.path.basename(p), text=raw.decode(enc))
        except UnicodeDecodeError:
            continue
    return dict(name=os.path.basename(p), text=raw.decode("utf-8", "replace"))


# ==================================================================== 錄影專案
def api_projects(h, q, body):
    return _sess(h, q).projects()


def api_project(h, q, body):
    return _sess(h, q).project_get(int(q.get("id") or body.get("id")))


def api_project_save(h, q, body):
    a = _sess(h, q)
    pid = a.project_save(body.get("id"), body.get("name"), body.get("data"), author=body.get("author"),
                         kind=body.get("kind"), thumb=body.get("thumb"), width=body.get("width"),
                         height=body.get("height"), duration=body.get("duration"))
    return dict(id=pid)


def api_project_meta(h, q, body):
    _sess(h, q).project_meta(int(body["id"]), body.get("name"), body.get("shared"), body.get("author"))
    return {}


def api_project_copy(h, q, body):
    return dict(id=_sess(h, q).project_copy(int(body["id"])))


def api_project_delete(h, q, body):
    _sess(h, q).project_delete(int(body["id"]))
    return {}


# ==================================================================== 錄影（分段上傳）
def api_rec_begin(h, q, body):
    a = _sess(h, q)
    sid = a.rec_begin()
    REC["sid"], REC["uid"] = sid, a.uid
    return dict(sid=sid)


def api_rec_chunk(h, q, body_bytes):
    return dict(size=_sess(h, q).rec_chunk(q.get("sid") or "", q.get("track") or "", body_bytes))


def api_rec_end(h, q, body):
    a = _sess(h, q)
    REC["sid"] = ""
    return a.rec_end(body.get("sid") or "", cursor=body.get("cursor"), marks=body.get("marks"), dur=body.get("dur"))


def api_rec_abort(h, q, body):
    REC["sid"] = ""
    _sess(h, q).rec_abort(body.get("sid") or "")
    return {}


def api_rec_state(h, q, body):
    """錄影中的狀態（給浮動工具列視窗）：錄了多久、是否暫停。主畫面每秒回報一次。"""
    _sess(h, q)
    if body:
        REC["status"] = body
        REC["status_at"] = time.time()
    return dict(status=REC.get("status") or {}, fresh=time.time() - REC.get("status_at", 0) < 3)


# ==================================================================== 電腦版視窗（浮動工具列、畫筆／白板層）與熱鍵事件
NATIVE_EVENTS = []


def push_native_event(ev):
    NATIVE_EVENTS.append(dict(ev, at=time.time()))
    del NATIVE_EVENTS[:-50]


def api_native_events(h, q, body):
    """主畫面每 0.3 秒來拿：熱鍵（F9～F12）、浮動工具列按鈕、畫筆層關閉…"""
    _sess(h, q)
    since = float(q.get("since") or 0)
    return [e for e in NATIVE_EVENTS if e["at"] > since]


def api_native_event(h, q, body):
    """浮動工具列／畫筆層視窗送事件給主畫面。"""
    _sess(h, q)
    push_native_event({"type": str(body.get("type") or "")[:20], "data": body.get("data")})
    return {}


def api_frame_put(h, q, body):
    """錄影中的目前畫面（JPEG data URL），給畫筆層當底圖。"""
    _sess(h, q)
    REC["frame"] = body.get("img") or ""
    return {}


def api_frame_get(h, q, body):
    _sess(h, q)
    return dict(img=REC.get("frame") or "")


# ==================================================================== 示範教材（語音教學用）：幾張投影片圖片 → 有聲音的 MP4
def api_make_sample(h, q, body):
    a = _sess(h, q)
    a.need("REC")
    import subprocess
    import tempfile
    work = tempfile.mkdtemp(prefix="zmsscreencam-sample-")
    try:
        dur = float(body.get("dur") or 5)
        lst = os.path.join(work, "list.txt")
        imgs = [a.asset_file(int(i)) for i in body.get("images") or []]
        if not imgs:
            raise BizError("沒有投影片圖片")
        with open(lst, "w", encoding="utf-8") as f:
            esc = lambda x: x.replace("\\", "/").replace("'", "'\\''")
            for p in imgs:
                f.write("file '%s'\nduration %.2f\n" % (esc(p), dur))
            f.write("file '%s'\n" % esc(imgs[-1]))
        out = os.path.join(work, "示範教材.mp4")
        total = dur * len(imgs)
        r = subprocess.run([media.ffmpeg_exe(), "-y", "-hide_banner", "-f", "concat", "-safe", "0", "-i", lst,
                            "-f", "lavfi", "-i", "sine=frequency=330:sample_rate=48000:duration=%.2f" % total,
                            "-vf", "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,fps=15,format=yuv420p",
                            "-af", "volume=0.04", "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-c:a", "aac", "-t", "%.2f" % total,
                            "-movflags", "+faststart", out], capture_output=True, creationflags=media.NO_WINDOW)
        if r.returncode:
            raise BizError("示範影片產生失敗：" + r.stderr.decode("utf-8", "replace")[-300:])
        return a.import_file(out, kind="video")
    finally:
        import shutil
        shutil.rmtree(work, ignore_errors=True)


# ==================================================================== 投影片
def api_slides_import(h, q, body):
    a = _sess(h, q)
    return a.slides_import(body.get("path") or "")


def api_slides_upload(h, q, body_bytes):
    """網頁拖進來的簡報檔（位元組）：先存到暫存再轉。"""
    a = _sess(h, q)
    import tempfile
    d = tempfile.mkdtemp(prefix="zmsscreencam-up-")
    try:
        fp = os.path.join(d, os.path.basename(q.get("name") or "slides.pptx"))
        with open(fp, "wb") as f:
            f.write(body_bytes)
        return a.slides_import(fp)
    finally:
        import shutil
        shutil.rmtree(d, ignore_errors=True)


# ==================================================================== 收件匣（「文件office彙整」等程式送簡報過來）
def inbox_dir():
    d = os.path.join(data_dir(), "inbox")
    os.makedirs(d, exist_ok=True)
    return d


def api_inbox(h, q, body):
    """收件匣裡的檔案：<名稱>.pptx／.pdf 加同名 .json（{title, from, record:true}）。"""
    _sess(h, q)
    out = []
    d = inbox_dir()
    for n in sorted(os.listdir(d)):
        fp = os.path.join(d, n)
        if not os.path.isfile(fp) or n.endswith(".json") or n.startswith("."):
            continue
        meta = {}
        try:
            with open(os.path.splitext(fp)[0] + ".json", encoding="utf-8") as f:
                meta = json.load(f)
        except (OSError, ValueError):
            pass
        out.append(dict(name=n, path=fp, mtime=int(os.path.getmtime(fp)), size=os.path.getsize(fp),
                        title=meta.get("title") or os.path.splitext(n)[0], source=meta.get("from") or "",
                        record=bool(meta.get("record", True))))
    return out


def api_inbox_done(h, q, body):
    _sess(h, q)
    d = inbox_dir()
    n = os.path.basename(body.get("name") or "")
    done = os.path.join(d, "done")
    os.makedirs(done, exist_ok=True)
    moved = ""
    for fp in (os.path.join(d, n), os.path.splitext(os.path.join(d, n))[0] + ".json"):
        if os.path.isfile(fp):
            try:
                os.replace(fp, os.path.join(done, os.path.basename(fp)))
                if not moved:
                    moved = os.path.join(done, os.path.basename(fp))
            except OSError:
                pass
    old = sorted((os.path.join(done, x) for x in os.listdir(done)), key=os.path.getmtime)
    for fp in old[:-60]:
        try:
            os.remove(fp)
        except OSError:
            pass
    return dict(path=moved)


# ==================================================================== 字幕特效
def api_effects(h, q, body):
    return _sess(h, q).effects()


def api_effect_save(h, q, body):
    a = _sess(h, q)
    return dict(id=a.effect_save(body.get("id"), body.get("name"), body.get("base"), body.get("params"),
                                 body.get("template", ""), body.get("shared", 1)))


def api_effect_delete(h, q, body):
    _sess(h, q).effect_delete(int(body["id"]))
    return {}


def api_fonts(h, q, body):
    return [dict(name=f["name"]) for f in media.system_fonts()]


# ==================================================================== 語音轉字幕（整條時間軸的聲音）
def api_asr_models(h, q, body):
    return asr.models_public()


def _project_spec(a, pid, body=None):
    """把專案（時間軸）換成匯出引擎要的格式：素材代號 → 檔案路徑。"""
    body = body or {}
    p = a.project_get(pid)
    d = p["data"]
    clips = []
    cursors = {}
    for c in d.get("clips") or []:
        main = c.get("canvas") or c.get("screen") or c.get("cam")
        if not main:
            continue
        cam = c.get("cam") if (c.get("screen") or c.get("canvas")) else None
        item = dict(id=c.get("id"), main=a.asset_file(int(main)), cam=a.asset_file(int(cam)) if cam else None,
                    srcW=int(c.get("srcW") or 0), srcH=int(c.get("srcH") or 0), crop=c.get("crop"),
                    vol=float(c.get("vol", 1.0)), hasAudio=bool(c.get("hasAudio", True)), camOffset=float(c.get("camOffset") or 0))
        item["in"], item["out"] = float(c.get("in") or 0), float(c.get("out") or 0)
        clips.append(item)
        if c.get("cursor"):
            try:
                with open(a.asset_file(int(c["cursor"])), encoding="utf-8") as f:
                    cursors[c.get("id")] = json.load(f)
            except (OSError, ValueError, TypeError):
                pass
    W, H = [int(x) for x in str(body.get("size") or "%dx%d" % (p["width"] or 1920, p["height"] or 1080)).split("x")]
    bgm = d.get("bgm") or {}
    spec = dict(w=W, h=H, fps=int(body.get("fps") or 30), quality=body.get("quality") or "mid", clips=clips,
                cursors=cursors, cursor=d.get("cursor") or {}, camera=dict(d.get("camera") or {}, **(body.get("camera") or {})),
                ass=body.get("ass") or "", fonts=[f for f in (media.font_file(n) for n in body.get("fonts") or []) if f],
                notes=body.get("notes") or [], mosaics=body.get("mosaics") or [], zooms=body.get("zooms") or [],
                index=d.get("index") or [])
    if bgm.get("asset"):
        spec["bgm"] = dict(path=a.asset_file(int(bgm["asset"])), vol=float(bgm.get("vol") or 0.2), loop=bgm.get("loop", True))
    return p, spec


def api_asr_start(h, q, body):
    a = _sess(h, q)
    a.need("EDIT")
    p, spec = _project_spec(a, int(body["pid"]))
    if not spec["clips"]:
        raise BizError("這份教材還沒有錄影")
    out = os.path.join(data_dir(), "tmp", "asr-%d-%d.m4a" % (p["id"], int(time.time())))
    os.makedirs(os.path.dirname(out), exist_ok=True)
    compose.timeline_audio(spec["clips"], out)
    _, total = compose.clip_starts(spec["clips"])
    return dict(job=asr.start(out, body.get("model") or "small", body.get("lang") or "zh", body.get("script") or "",
                              bool(body.get("vad", True)), total))


def api_asr_job(h, q, body):
    _sess(h, q)
    j = asr.JOBS.get(q.get("id") or body.get("id") or "")
    if not j:
        raise ApiError("找不到辨識工作")
    return {k: v for k, v in j.items() if k != "cancel"}


def api_asr_cancel(h, q, body):
    _sess(h, q)
    j = asr.JOBS.get(body.get("id") or "")
    if j:
        j["cancel"] = True
    return {}


# ==================================================================== 匯出
def api_export_start(h, q, body):
    a = _sess(h, q)
    a.need("OUT")
    pid = int(body["pid"])
    p, spec = _project_spec(a, pid, body)
    if not spec["clips"]:
        raise BizError("這份教材還沒有錄影，無法匯出")
    fmt = body.get("fmt") if body.get("fmt") in ("mp4", "html", "scorm", "mp3") else "mp4"
    folder = body.get("folder") or a.default_out_dir()
    os.makedirs(folder, exist_ok=True)
    pl = body.get("player") or {}
    atts = []
    for x in (p["data"].get("attachments") or []):
        try:
            atts.append(dict(name=x.get("name") or "附件", desc=x.get("desc") or "", path=a.asset_file(int(x["asset"]))))
        except (KeyError, TypeError, ValueError):
            pass
    spec["player"] = dict(title=p["name"], author=p["author"], abstract=p["data"].get("abstract") or {},
                          index=p["data"].get("index") or [], quizzes=pl.get("quizzes") or p["data"].get("quizzes") or [],
                          subs=pl.get("subs") or [], attachments=atts, theme=pl.get("theme") or "")
    jid = compose.start(spec, fmt, folder, body.get("name") or p["name"], on_done=lambda path: _log_export(pid, fmt, path))
    MCP["render_owner"][jid] = a.uid
    return dict(job=jid)


def _log_export(pid, fmt, path):
    try:
        a = SESSIONS.get(MCP.get("last_sid"))
        if a:
            a.export_log(pid, fmt, path)
            STATE["db"].close()
    except Exception:
        traceback.print_exc()


def api_export_job(h, q, body):
    _sess(h, q)
    j = compose.JOBS.get(q.get("id") or body.get("id") or "")
    if not j:
        raise ApiError("找不到匯出工作")
    return compose.public(j)


def api_export_cancel(h, q, body):
    _sess(h, q)
    j = compose.JOBS.get(body.get("id") or "")
    if j:
        j["cancel"] = True
        pr = j.get("_proc")
        if pr:
            try:
                pr.kill()
            except Exception:
                pass
    return {}


def api_export_file(h, q, body):
    """字幕檔（SRT／VTT／ASS）等文字檔存到輸出資料夾。"""
    a = _sess(h, q)
    a.need("OUT", 1)
    fmt = body.get("fmt") if body.get("fmt") in ("ass", "srt", "vtt", "txt", "json") else "txt"
    folder = body.get("folder") or a.default_out_dir()
    os.makedirs(folder, exist_ok=True)
    path = compose.media_unique(os.path.join(folder, compose.safe_name(body.get("name")) + "." + fmt))
    with open(path, "w", encoding="utf-8-sig" if fmt in ("ass", "srt") else "utf-8",
              newline="\r\n" if fmt in ("ass", "srt") else "\n") as f:
        f.write(body.get("content") or "")
    if body.get("pid"):
        a.export_log(int(body["pid"]), fmt, path)
    return dict(path=path, size=os.path.getsize(path))


def api_exports(h, q, body):
    return _sess(h, q).exports(int(q["pid"]) if q.get("pid") else None)


def _check_export_path(a, p):
    if not STATE["db"].value("SELECT 1 FROM sc_export WHERE uid=%s AND path=%s LIMIT 1", (a.uid, p)):
        raise BizError("找不到這筆輸出紀錄")


def api_reveal(h, q, body):
    a = _sess(h, q)
    p = body.get("path") or ""
    _check_export_path(a, p)
    n = STATE.get("native")
    if n and os.path.exists(p):
        n.reveal(p)
    return {}


def api_open_path(h, q, body):
    a = _sess(h, q)
    p = body.get("path") or ""
    _check_export_path(a, p)
    n = STATE.get("native")
    if n and os.path.exists(p):
        if os.path.isdir(p) and os.path.isfile(os.path.join(p, "index.html")):
            p = os.path.join(p, "index.html")
        n.open_file(p)
    return {}


# ==================================================================== 系統
def api_update_check(h, q, body):
    import urllib.error
    try:
        info = maintenance.check_update()
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return dict(latest=True, info=None, current=APP_VERSION,
                        note="目前還沒有發佈到網路上的新版本，您使用的就是最新版。")
        raise ApiError("無法連到更新伺服器：%s" % e)
    except Exception as e:
        raise ApiError("無法連到更新伺服器：%s" % e)
    return dict(latest=info is None, info=info, current=APP_VERSION)


def api_update_install(h, q, body):
    a = _sess(h, q)
    a.need("SYS")
    info = maintenance.check_update()
    if not info or not info.get("name"):
        raise ApiError("找不到可以自動安裝的新版本，請到發佈頁下載")
    path = maintenance.download(info["url"])
    maintenance.launch_installer(path)
    threading.Timer(1.5, lambda: STATE.get("quit") and STATE["quit"]()).start()
    return dict(ok=True)


def api_backup(h, q, body):
    a = _sess(h, q)
    a.need("SYS")
    folder = body.get("folder") or a.default_out_dir()
    import datetime
    path = os.path.join(folder, "簡報與螢幕錄影資料庫備份-%s.sql.gz" % datetime.datetime.now().strftime("%Y%m%d-%H%M"))
    size = maintenance.backup(STATE["st"], path)
    a.log("backup", "", path)
    return dict(path=path, size=size)


def api_restore(h, q, body):
    a = _sess(h, q)
    a.need("SYS")
    p = body.get("path") or ""
    if not os.path.isfile(p):
        raise BizError("找不到備份檔")
    maintenance.restore(STATE["st"], p)
    a.log("restore", "", p)
    return {}


def api_shortcut(h, q, body):
    maintenance.create_desktop_shortcut()
    return {}


# ==================================================================== MCP 橋接
# 工具呼叫流程：MCP 程式 → /api/mcp_call（MCP 權杖）→ 放進佇列 → 畫面每 0.4 秒 /api/mcp_poll 取走、
# 用畫面上的特效引擎執行、即時顯示動畫 → /api/mcp_result 回傳 → MCP 程式拿到結果。
MCP = {"q": queue.Queue(), "wait": {}, "last_sid": "", "render_owner": {}, "polled": 0.0}


def mcp_info_path():
    return os.path.join(data_dir(), "mcp.json")


def write_mcp_info(port):
    try:
        with open(mcp_info_path(), "w", encoding="utf-8") as f:
            json.dump({"port": port, "key": KEY, "token": MCP_TOKEN, "pid": os.getpid(), "version": APP_VERSION,
                       "at": time.time()}, f)
    except OSError:
        traceback.print_exc()


def clear_mcp_info():
    try:
        with open(mcp_info_path(), encoding="utf-8") as f:
            if json.load(f).get("pid") == os.getpid():
                os.remove(mcp_info_path())
    except (OSError, ValueError):
        pass


def api_mcp_poll(h, q, body):
    _sess(h, q)
    MCP["polled"] = time.time()
    out = []
    try:
        while len(out) < 4:
            out.append(MCP["q"].get_nowait())
    except queue.Empty:
        pass
    return out


def api_mcp_result(h, q, body):
    _sess(h, q)
    w = MCP["wait"].get(body.get("cid") or "")
    if w:
        w["res"] = body.get("result")
        w["err"] = body.get("error") or ""
        w["ev"].set()
    return {}


def mcp_call(tool, args):
    """給 MCP 程式呼叫：伺服器自己能處理的直接處理，其餘交給畫面執行。"""
    if tool == "app_status":
        a = SESSIONS.get(MCP.get("last_sid") or "")
        ui = time.time() - MCP["polled"] < 3
        return dict(app=APP_NAME, version=APP_VERSION, database_ready=STATE["ready"],
                    logged_in_user=(a.user["name"] if a and a.user else None), screen_connected=ui,
                    note=None if (a and a.user and ui) else "請先在「簡報與螢幕錄影」視窗登入，畫面開著時 AI 助理才能操作")
    if tool == "preview_frame":
        res = _mcp_ui("preview_frame", args)
        out = os.path.join(data_dir(), "tmp", "mcp-preview-%d.png" % int(time.time() * 1000))
        os.makedirs(os.path.dirname(out), exist_ok=True)
        import base64
        with open(out, "wb") as f:
            f.write(base64.b64decode((res.get("png") or "").split(",", 1)[-1]))
        return {"__image__": out, "time": res.get("time")}
    if tool == "export_status":
        j = compose.JOBS.get(args.get("job") or "")
        return compose.public(j) if j else {"state": "none"}
    if tool == "send_presentation":
        p = args.get("path") or ""
        if not os.path.isfile(p):
            raise BizError("找不到檔案：%s" % p)
        import shutil
        d = inbox_dir()
        dst = os.path.join(d, os.path.basename(p))
        if os.path.exists(dst):
            b, e = os.path.splitext(dst)
            dst = "%s-%d%s" % (b, int(time.time()), e)
        shutil.copyfile(p, dst)
        with open(os.path.splitext(dst)[0] + ".json", "w", encoding="utf-8") as f:
            json.dump({"title": args.get("title") or os.path.splitext(os.path.basename(p))[0], "from": "AI 助理", "record": True}, f, ensure_ascii=False)
        return {"queued": dst, "note": "程式開著並登入時，會跳出視窗問使用者要不要開始簡報錄影"}
    if tool == "transcribe_status":
        j = asr.JOBS.get(args.get("job") or "")
        return {k: v for k, v in (j or {"state": "none"}).items() if k not in ("cancel", "lines")}
    return _mcp_ui(tool, args)


def _mcp_ui(tool, args, timeout=180):
    a = SESSIONS.get(MCP.get("last_sid") or "")
    if not a or not a.user:
        raise BizError("「簡報與螢幕錄影」還沒有人登入：請先打開程式並登入，AI 助理才能操作。")
    if time.time() - MCP["polled"] > 5:
        raise BizError("找不到程式畫面：請把「簡報與螢幕錄影」視窗打開（登入後停在任何畫面都可以）。")
    cid = uuid.uuid4().hex[:10]
    w = MCP["wait"][cid] = {"ev": threading.Event(), "res": None, "err": ""}
    MCP["q"].put({"cid": cid, "tool": tool, "args": args or {}})
    try:
        if not w["ev"].wait(timeout):
            raise BizError("畫面沒有回應（逾時）")
        if w["err"]:
            raise BizError(w["err"])
        res = w["res"]
        # 畫面回傳素材代號 → 換成檔案路徑（給 FFmpeg 擷取畫面用）
        if isinstance(res, dict):
            for k in ("video", "image"):
                if res.get(k):
                    try:
                        res[k + "_path"] = a.asset_file(int(res[k]))
                    except Exception:
                        pass
        return res
    finally:
        MCP["wait"].pop(cid, None)


def api_mcp_config(h, q, body):
    """給「設定 AI 助理（MCP）」對話框：MCP 程式位置與設定片段；body.install=claude_desktop 則寫入 Claude 桌面版設定。"""
    a = _sess(h, q)
    a.need("SYS", 1)
    import sys
    from .settings import program_dir
    if getattr(sys, "frozen", False):
        exe = os.path.join(program_dir(), "ZMSScreenCamMCP.exe" if os.name == "nt" else "ZMSScreenCamMCP")
        cmd, args = exe, []
    else:
        cmd = sys.executable
        args = [os.path.join(program_dir(), "mcp_main.py")]
    entry = {"command": cmd, "args": args}
    snippet = {"mcpServers": {"zms-screencam": entry}}
    cfg = ""
    if os.name == "nt":
        cfg = os.path.join(os.environ.get("APPDATA", ""), "Claude", "claude_desktop_config.json")
    else:
        cfg = os.path.expanduser("~/Library/Application Support/Claude/claude_desktop_config.json")
    res = dict(snippet=json.dumps(snippet, ensure_ascii=False, indent=2), command=cmd, args=args,
               claude_desktop=cfg, claude_desktop_exists=os.path.isdir(os.path.dirname(cfg)),
               claude_code="claude mcp add zms-screencam -- \"%s\"%s" % (cmd, "".join(' "%s"' % x for x in args)))
    if body.get("install") == "claude_desktop":
        a.need("SYS")
        data = {}
        if os.path.isfile(cfg):
            import shutil
            shutil.copy(cfg, cfg + ".zms-screencam.bak")
            with open(cfg, encoding="utf-8") as f:
                data = json.load(f)
        else:
            os.makedirs(os.path.dirname(cfg), exist_ok=True)
        data.setdefault("mcpServers", {})["zms-screencam"] = entry
        with open(cfg, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        a.log("mcp_install", "claude_desktop", cfg)
        res["installed"] = True
    return res


ROUTES = {n[4:]: f for n, f in globals().items() if n.startswith("api_") and callable(f)}
RAW = {"upload", "rec_chunk", "slides_upload"}
GET_OK = {"state", "assets", "projects", "project", "effects", "users", "audit", "last_user", "pref", "company",
          "update_check", "asr_models", "asr_job", "export_job", "exports", "fonts", "mcp_poll", "inbox", "native_events",
          "rec_state", "frame_get"}


# ==================================================================== HTTP
class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "ZMSScreenCam"

    def log_message(self, *a):
        pass

    def _q(self):
        u = urllib.parse.urlsplit(self.path)
        return u.path, {k: v[-1] for k, v in urllib.parse.parse_qs(u.query).items()}

    def end_headers(self):
        # 跨來源隔離：讓網頁可以用多執行緒（SharedArrayBuffer），AI 分離人聲快約 4 倍
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        super().end_headers()

    def _send(self, code, data, ctype="application/json; charset=utf-8", extra=None):
        if not isinstance(data, (bytes, bytearray)):
            data = json.dumps(data, ensure_ascii=False, default=str).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def _key_ok(self, q):
        return (self.headers.get("X-Key") or q.get("k")) == KEY

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        path, q = self._q()
        if path.startswith("/api/"):
            return self._api(path[5:], q, None)
        if path.startswith("/media/"):
            return self._media(path, q)
        if path == "/font":
            return self._font(q)
        return self._static(path)

    def do_POST(self):
        path, q = self._q()
        n = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(n) if n else b""
        if path == "/mcp/call":
            return self._mcp(raw)
        if not path.startswith("/api/"):
            return self._send(404, {"error": "not found"})
        return self._api(path[5:], q, raw, post=True)

    def _mcp(self, raw):
        if self.headers.get("X-MCP-Token") != MCP_TOKEN:
            return self._send(403, {"ok": False, "error": "MCP 權杖不正確"})
        try:
            body = json.loads(raw.decode("utf-8") or "{}")
            res = mcp_call(body.get("tool") or "", body.get("args") or {})
            if STATE["db"]:
                STATE["db"].close()
            return self._send(200, {"ok": True, "data": res})
        except (ApiError, BizError, RuntimeError) as e:
            return self._send(200, {"ok": False, "error": str(e)})
        except Exception as e:
            traceback.print_exc()
            return self._send(200, {"ok": False, "error": "程式錯誤：%s" % e})

    def _api(self, name, q, raw, post=False):
        if not self._key_ok(q):
            return self._send(403, {"error": "金鑰不正確"})
        f = ROUTES.get(name)
        if not f or (not post and name not in GET_OK):
            return self._send(404, {"error": "沒有這個功能：" + name})
        try:
            body = (raw or b"") if name in RAW else (json.loads(raw.decode("utf-8")) if raw else {})
            res = f(self, q, body)
            if STATE["db"]:
                STATE["db"].close()                # 每個請求結束就歸還連線（執行緒會被重複使用）
            return self._send(200, {"ok": True, "data": res})
        except ApiError as e:
            return self._send(e.code, {"ok": False, "error": str(e)})
        except BizError as e:
            return self._send(400, {"ok": False, "error": str(e)})
        except Exception as e:
            traceback.print_exc()
            return self._send(500, {"ok": False, "error": "程式錯誤：%s" % e})

    def _media(self, path, q):
        if not self._key_ok(q):
            return self._send(403, {"error": "金鑰不正確"})
        try:
            a = _sess(self, q)
            fp = a.asset_file(int(path.rsplit("/", 1)[-1].split(".")[0]))
        except Exception:
            fp = None
        if not fp or not os.path.isfile(fp):
            return self._send(404, {"error": "找不到素材"})
        self._file(fp, cache=True)

    def _font(self, q):
        """字型檔（給畫面上的 libass 預覽）：/font?k=&n=字型名稱"""
        if not self._key_ok(q):
            return self._send(403, {"error": "金鑰不正確"})
        fp = media.font_file(q.get("n", ""))
        if not fp or not os.path.isfile(fp):
            return self._send(404, {"error": "找不到字型"})
        self._file(fp, cache=True)

    def _static(self, path):
        if path in ("", "/"):
            path = "/index.html"
        fp = os.path.normpath(os.path.join(WEB, urllib.parse.unquote(path).lstrip("/")))
        if not fp.startswith(os.path.normpath(WEB)) or not os.path.isfile(fp):
            return self._send(404, b"not found", "text/plain")
        self._file(fp, cache=fp.endswith((".wasm", ".ttf", ".woff2", ".mp3")))

    def _file(self, fp, cache):
        size = os.path.getsize(fp)
        ctype = mimetypes.guess_type(fp)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype == "application/javascript":
            ctype += "; charset=utf-8"
        rng = self.headers.get("Range")
        start, end = 0, size - 1
        code = 200
        if rng and rng.startswith("bytes="):
            a, _, b = rng[6:].split(",")[0].partition("-")
            try:
                if a:
                    start = int(a)
                    end = int(b) if b else size - 1
                else:
                    start = max(0, size - int(b))
                end = min(end, size - 1)
                code = 206
            except ValueError:
                pass
            if start > end:
                self.send_response(416)
                self.send_header("Content-Range", "bytes */%d" % size)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
        length = end - start + 1
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(length))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "private, max-age=86400" if cache else "no-cache")
        if code == 206:
            self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, size))
        self.end_headers()
        if self.command == "HEAD":
            return
        try:
            with open(fp, "rb") as f:
                f.seek(start)
                left = length
                while left > 0:
                    chunk = f.read(min(256 * 1024, left))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    left -= len(chunk)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False


def serve(port=0):
    srv = Server(("127.0.0.1", port), Handler)
    STATE["port"] = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    threading.Thread(target=media.system_fonts, daemon=True).start()     # 先在背景讀好字型清單
    return srv


def start_database(st=None):
    """啟動內建資料庫並建表（在背景執行緒呼叫）。"""
    from .database import DB
    from .dbserver import LocalDatabaseServer
    from .settings import Settings
    try:
        st = st or Settings.load()
        STATE["st"] = st
        srv = None
        if st.mode == "embedded":
            srv = LocalDatabaseServer(st)
            srv.start()
            st.save()
        db = DB(st)
        db.prepare()
        db.close()
        STATE["db"], STATE["dbserver"], STATE["ready"] = db, srv, True
    except Exception as e:
        traceback.print_exc()
        STATE["error"] = "資料庫啟動失敗：%s" % e


def stop_database():
    srv = STATE.get("dbserver")
    if srv:
        srv.stop()
