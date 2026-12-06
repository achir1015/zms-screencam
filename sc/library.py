"""服務層：素材庫、錄影工作（分段上傳）、錄影專案、投影片匯入、自訂字幕特效、輸出紀錄、個人偏好。

規則都在這裡檢查（畫面只負責顯示），日後手機版透過 API 也共用同一套。
"""
import hashlib
import json
import os
import shutil
import struct
import tempfile
import uuid

from . import media
from .core import Base, BizError
from .settings import data_dir

IMAGE_EXT = {".jpg", ".jpeg", ".png", ".bmp", ".gif", ".webp", ".jfif"}
VIDEO_EXT = {".mp4", ".m4v", ".webm", ".mov", ".mkv", ".avi", ".wmv", ".flv", ".ts", ".mpg", ".mpeg"}
AUDIO_EXT = {".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac", ".opus", ".wma"}
SUB_EXT = {".ass", ".ssa", ".srt", ".lrc", ".txt", ".vtt"}
FONT_EXT = {".ttf", ".otf", ".ttc", ".woff", ".woff2"}
KINDS = {"audio", "video", "image", "sub", "font", "data", "file"}
WEB_AUDIO = {".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac", ".opus"}
WEB_VIDEO = {".mp4", ".m4v", ".webm"}
TRACKS = ("screen", "canvas", "cam", "audio")     # 螢幕、簡報畫布、講師影像、旁白（各自一個 webm）


def kind_of(name):
    ext = os.path.splitext(name)[1].lower()
    for k, s in (("image", IMAGE_EXT), ("data", {".json"}), ("video", VIDEO_EXT), ("audio", AUDIO_EXT), ("sub", SUB_EXT), ("font", FONT_EXT)):
        if ext in s:
            return k
    return "file"


def lib_root():
    d = os.path.join(data_dir(), "library")
    os.makedirs(d, exist_ok=True)
    return d


def _sha1_file(path):
    h = hashlib.sha1()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def image_size(path):
    """不靠外部套件讀 JPEG／PNG／GIF／WebP／BMP 的寬高。"""
    try:
        with open(path, "rb") as f:
            head = f.read(32)
            if head[:8] == b"\x89PNG\r\n\x1a\n":
                return struct.unpack(">II", head[16:24])
            if head[:6] in (b"GIF87a", b"GIF89a"):
                return struct.unpack("<HH", head[6:10])
            if head[:2] == b"BM":
                w, h = struct.unpack("<ii", head[18:26])
                return w, abs(h)
            if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
                f.seek(12)
                chunk = f.read(30)
                if chunk[:4] == b"VP8X":
                    return 1 + int.from_bytes(chunk[12:15], "little"), 1 + int.from_bytes(chunk[15:18], "little")
                if chunk[:4] == b"VP8 ":
                    w, h = struct.unpack("<HH", chunk[14:18])
                    return w & 0x3FFF, h & 0x3FFF
            if head[:2] == b"\xff\xd8":
                f.seek(2)
                while True:
                    m = f.read(2)
                    if len(m) < 2 or m[0] != 0xFF:
                        break
                    if m[1] in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                        f.read(3)
                        h, w = struct.unpack(">HH", f.read(4))
                        return w, h
                    ln = struct.unpack(">H", f.read(2))[0]
                    f.seek(ln - 2, 1)
    except Exception:
        pass
    return 0, 0


def _fmt_dt(r, *keys):
    for k in keys:
        if r.get(k) and hasattr(r[k], "strftime"):
            r[k] = r[k].strftime("%Y-%m-%d %H:%M")
    return r


class Library(Base):
    # ================================================================ 素材庫
    def import_file(self, src_path, name=None, kind=None):
        """把檔案放進素材庫（同一個檔案只存一份）。網頁播不了的格式自動轉成 MP4／M4A。回傳素材資料。"""
        self.need_any(("REC", "EDIT"))
        name = (name or os.path.basename(src_path))[:200]
        kind = kind if kind in KINDS else kind_of(name)
        sha = _sha1_file(src_path)
        old = self.db.row("SELECT * FROM sc_asset WHERE sha1=%s AND kind=%s ORDER BY id LIMIT 1", (sha, kind))
        if old and os.path.isfile(self.asset_path(old)):
            mine = self.db.row("SELECT * FROM sc_asset WHERE sha1=%s AND kind=%s AND owner=%s LIMIT 1", (sha, kind, self.uid))
            if mine:
                return self._row(mine)
            aid = self.db.exec("INSERT INTO sc_asset (owner, kind, name, path, sha1, size, width, height, duration) "
                               "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                               (self.uid, kind, name, old["path"], sha, old["size"], old["width"], old["height"],
                                old["duration"]))
            return self.asset_get(aid)
        ext = os.path.splitext(name)[1].lower() or ".bin"
        work = tempfile.mkdtemp(prefix="zmsscreencam-in-")
        try:
            src = src_path
            # 網頁（WebView2／Safari）播不了的影音：先轉檔
            if kind == "audio" and ext not in WEB_AUDIO:
                src = os.path.join(work, "a.m4a")
                media.to_m4a(src_path, src)
                ext = ".m4a"
            elif kind == "video" and ext not in WEB_VIDEO:
                src = os.path.join(work, "v.mp4")
                media.to_mp4(src_path, src)
                ext = ".mp4"
            rel = sha[:2] + "/" + sha + ext
            os.makedirs(os.path.join(lib_root(), sha[:2]), exist_ok=True)
            shutil.copyfile(src, os.path.join(lib_root(), rel))
            w = h = 0
            dur = 0.0
            if kind == "image":
                w, h = image_size(src)
            elif kind in ("audio", "video"):
                info = media.probe(src)
                w, h, dur = info.get("w", 0), info.get("h", 0), info.get("dur", 0.0)
            aid = self.db.exec("INSERT INTO sc_asset (owner, kind, name, path, sha1, size, width, height, duration) "
                               "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                               (self.uid, kind, name, rel, sha, os.path.getsize(src), w, h, dur))
        finally:
            shutil.rmtree(work, ignore_errors=True)
        return self.asset_get(aid)

    def import_bytes(self, data, name, kind=None):
        d = tempfile.mkdtemp(prefix="zmsscreencam-up-")
        try:
            p = os.path.join(d, os.path.basename(name) or "file.bin")
            with open(p, "wb") as f:
                f.write(data)
            return self.import_file(p, name=name, kind=kind)
        finally:
            shutil.rmtree(d, ignore_errors=True)

    @staticmethod
    def _row(r):
        return dict(id=r["id"], kind=r["kind"], name=r["name"], size=r["size"], w=r["width"], h=r["height"],
                    dur=r["duration"], ext=os.path.splitext(r["path"])[1].lower())

    def asset_get(self, aid):
        r = self.db.row("SELECT * FROM sc_asset WHERE id=%s", (aid,))
        if not r:
            raise BizError("找不到素材")
        return self._row(r)

    @staticmethod
    def asset_path(r):
        return os.path.join(lib_root(), r["path"])

    def asset_file(self, aid):
        r = self.db.row("SELECT path FROM sc_asset WHERE id=%s", (aid,))
        return self.asset_path(r) if r else None

    def need_any(self, funcs, lvl=2):
        if not any(self.can(f, lvl) for f in funcs):
            self.need(funcs[0], lvl)

    def assets(self, kinds=("audio", "video", "image")):
        rows = self.db.rows("SELECT * FROM sc_asset WHERE owner=%s AND kind IN (%s) ORDER BY id DESC LIMIT 500"
                            % ("%s", ",".join("%s" for _ in kinds)), (self.uid,) + tuple(kinds))
        return [self._row(r) for r in rows]

    def audio_of(self, aid):
        """影片素材 → 取出聲音成 M4A 素材（波形與語音辨識用）；本來就是聲音就直接回傳。"""
        a = self.asset_get(aid)
        if a["kind"] == "audio":
            return a
        src = self.asset_file(aid)
        d = tempfile.mkdtemp(prefix="zmsscreencam-a-")
        try:
            out = os.path.join(d, os.path.splitext(a["name"])[0] + "（聲音）.m4a")
            media.to_m4a(src, out)
            return self.import_file(out, kind="audio")
        finally:
            shutil.rmtree(d, ignore_errors=True)


    # ================================================================ 免登入（給本機 MCP 與「文件office彙整」送簡報過來用）
    def act_as(self, uid=""):
        """不輸入密碼、以某個帳號的身分執行（只給本機 MCP 權杖或收件匣呼叫）：
        預設＝這台電腦最近登入的帳號；找不到就用最近登入過的系統管理員。"""
        u = None
        if uid:
            u = self.db.row("SELECT * FROM sys_user WHERE uid=%s AND active=1", (uid,))
        if not u:
            u = self.db.row("SELECT * FROM sys_user WHERE active=1 AND is_admin=1 ORDER BY last_login IS NULL, last_login DESC LIMIT 1")
        if not u:
            raise BizError("簡報與螢幕錄影還沒有建立帳號：請先打開程式，建立系統管理員")
        self.user = u
        self.perms = {r["func"]: r["lvl"] for r in self.db.rows("SELECT func, lvl FROM sys_user_perm WHERE uid=%s", (u["uid"],))}
        return u

    # ================================================================ 錄影工作（錄影時一邊錄一邊分段上傳，當機也不會全部不見）
    @staticmethod
    def rec_dir(sid):
        if not sid or len(sid) != 32 or not all(c in "0123456789abcdef" for c in sid):
            raise BizError("錄影工作代號不正確")
        return os.path.join(data_dir(), "recording", sid)

    def rec_begin(self):
        self.need("REC")
        sid = uuid.uuid4().hex
        os.makedirs(self.rec_dir(sid), exist_ok=True)
        with open(os.path.join(self.rec_dir(sid), "owner.txt"), "w", encoding="utf-8") as f:
            f.write(self.uid)
        return sid

    def _rec_owned(self, sid):
        d = self.rec_dir(sid)
        try:
            owner = open(os.path.join(d, "owner.txt"), encoding="utf-8").read().strip()
        except OSError:
            raise BizError("找不到這次錄影（可能已經結束）")
        if owner != self.uid:
            raise BizError("這不是您的錄影")
        return d

    def rec_chunk(self, sid, track, data):
        if track not in TRACKS:
            raise BizError("錄影軌道不正確")
        d = self._rec_owned(sid)
        fp = os.path.join(d, track + ".webm")
        with open(fp, "ab") as f:
            f.write(data)
        return os.path.getsize(fp)

    def rec_end(self, sid, cursor=None, marks=None, dur=None):
        """結束錄影：每一軌重新封裝（補上長度與跳轉索引）→ 放進素材庫。游標軌跡另存成 JSON 素材。"""
        d = self._rec_owned(sid)
        out = {"tracks": {}, "cursor": None, "marks": marks or []}
        # macOS 電腦版：麥克風另外錄成 audio.m4a（畫面由網頁畫布錄）→ 合併進主畫面
        aud = os.path.join(d, "audio.m4a")
        # （講師錄影時主畫面就是 cam：Mac 版講師影像由網頁錄、麥克風由 FFmpeg 錄）
        main_src = next((os.path.join(d, t + e) for t in ("canvas", "screen", "cam") for e in (".webm", ".mkv", ".mp4")
                         if os.path.isfile(os.path.join(d, t + e))), None)
        if os.path.isfile(aud) and os.path.getsize(aud) > 1024 and main_src:
            merged = os.path.join(d, "merged.mkv")
            try:
                media.mux_audio(main_src, aud, merged)
                os.replace(merged, os.path.splitext(main_src)[0] + ".mkv")
                if not main_src.endswith(".mkv"):
                    os.remove(main_src)
                os.remove(aud)
            except (RuntimeError, OSError):
                pass
        for track in TRACKS:
            src = next((os.path.join(d, track + e) for e in (".webm", ".mkv", ".mp4", ".m4a")
                        if os.path.isfile(os.path.join(d, track + e))), "")
            if not src or os.path.getsize(src) < 1024:
                continue
            try:
                fixed = media.remux(src, os.path.join(d, track + "-fixed"))
            except RuntimeError:
                fixed = src                             # 封裝失敗：照原檔放進去（仍可播放，只是不能精準跳轉）
            out["tracks"][track] = self.import_file(fixed, name="%s-%s%s" % (track, sid[:8], os.path.splitext(fixed)[1]),
                                                    kind="audio" if track == "audio" else "video")
        for t in out["tracks"].values():               # 檔案讀不到長度：用錄影時量到的時間
            if not t.get("dur") and dur:
                t["dur"] = float(dur)
                self.db.exec("UPDATE sc_asset SET duration=%s WHERE id=%s", (float(dur), t["id"]))
        if cursor and cursor.get("pts"):
            p = os.path.join(d, "cursor.json")
            with open(p, "w", encoding="utf-8") as f:
                json.dump(cursor, f, separators=(",", ":"))
            out["cursor"] = self.import_file(p, name="cursor-%s.json" % sid[:8], kind="data")
        shutil.rmtree(d, ignore_errors=True)
        self.log("record", "", ", ".join("%s %.0f 秒" % (k, v.get("dur") or 0) for k, v in out["tracks"].items()))
        return out

    def rec_abort(self, sid):
        shutil.rmtree(self._rec_owned(sid), ignore_errors=True)

    # ================================================================ 投影片匯入（PowerPoint／PDF／圖片 → 一張張投影片圖片）
    def slides_import(self, path):
        """回傳 {slides:[{img 素材, title, notes}], pdf: 素材（要在畫面用 pdf.js 轉圖時）}。"""
        from . import slideconv
        self.need("REC")
        if not os.path.isfile(path):
            raise BizError("找不到檔案：%s" % path)
        work = tempfile.mkdtemp(prefix="zmsscreencam-sl-")
        try:
            res = slideconv.convert(path, work)
            out = {"name": os.path.splitext(os.path.basename(path))[0], "slides": [], "pdf": None,
                   "method": res.get("method", "")}
            if res.get("pdf"):
                out["pdf"] = self.import_file(res["pdf"], kind="file")
            for i, s in enumerate(res.get("slides") or []):
                item = {"title": s.get("title") or "", "notes": s.get("notes") or ""}
                if s.get("img"):
                    item["img"] = self.import_file(s["img"], name="slide-%03d.png" % (i + 1), kind="image")["id"]
                out["slides"].append(item)
            return out
        finally:
            shutil.rmtree(work, ignore_errors=True)

    # ================================================================ 錄影專案
    def _visible(self, alias=""):
        p = alias + "." if alias else ""
        if self.can("SHARE", 1):
            return "(%sowner=%%s OR %sshared=1)" % (p, p), (self.uid,)
        return "%sowner=%%s" % p, (self.uid,)

    def projects(self):
        self.need("REC", 1)
        w, a = self._visible("p")
        rows = self.db.rows("SELECT p.id, p.name, p.author, p.kind, p.owner, u.name AS owner_name, p.shared, p.thumb, "
                            "p.width, p.height, p.duration, p.segments, p.updated_at FROM sc_project p "
                            "LEFT JOIN sys_user u ON u.uid=p.owner WHERE " + w + " ORDER BY p.updated_at DESC", a)
        for r in rows:
            r["mine"] = r["owner"] == self.uid
            _fmt_dt(r, "updated_at")
        return rows

    def _proj_row(self, pid):
        r = self.db.row("SELECT * FROM sc_project WHERE id=%s", (pid,))
        if not r:
            raise BizError("找不到這份教材")
        if r["owner"] != self.uid and not (r["shared"] and self.can("SHARE", 1)):
            raise BizError("這份教材沒有分享給您")
        return r

    def _editable(self, r):
        own = r["owner"] == self.uid and (self.can("REC", 2) or self.can("EDIT", 2))
        return own or (r["owner"] != self.uid and self.can("SHARE", 2))

    def project_get(self, pid):
        r = self._proj_row(pid)
        return dict(id=r["id"], name=r["name"], author=r["author"], kind=r["kind"], owner=r["owner"], shared=r["shared"],
                    thumb=r["thumb"], width=r["width"], height=r["height"], duration=r["duration"],
                    data=json.loads(r["data"] or "{}"), editable=self._editable(r), mine=r["owner"] == self.uid)

    def project_save(self, pid, name=None, data=None, author=None, kind=None, thumb=None, width=None, height=None,
                     duration=None):
        self.need_any(("REC", "EDIT"))
        if pid:
            r = self._proj_row(int(pid))
            if not self._editable(r):
                raise BizError("您不能修改這份教材")
        vals = {}
        if name is not None:
            vals["name"] = (name or "").strip()[:120] or "未命名教材"
        if author is not None:
            vals["author"] = (author or "").strip()[:120]
        if kind is not None:
            vals["kind"] = kind if kind in ("screen", "slides", "camera", "mixed") else "mixed"
        if data is not None:
            vals["data"] = json.dumps(data, ensure_ascii=False)
            vals["segments"] = len(data.get("index") or [])
        for k, v in (("thumb", thumb), ("width", width), ("height", height)):
            if v is not None:
                vals[k] = int(v) if v else (None if k == "thumb" else 0)
        if duration is not None:
            vals["duration"] = float(duration or 0)
        if pid:
            if vals:
                self.db.exec("UPDATE sc_project SET %s WHERE id=%%s" % ", ".join("`%s`=%%s" % k for k in vals),
                             tuple(vals.values()) + (int(pid),))
            return int(pid)
        vals.setdefault("name", "未命名教材")
        vals.setdefault("author", self.user["name"])
        vals["owner"] = self.uid
        pid = self.db.exec("INSERT INTO sc_project (%s) VALUES (%s)" % (", ".join("`%s`" % k for k in vals),
                                                                        ", ".join("%s" for _ in vals)), tuple(vals.values()))
        self.log("project_new", pid, vals["name"])
        return pid

    def project_meta(self, pid, name=None, shared=None, author=None):
        r = self._proj_row(pid)
        if r["owner"] != self.uid:
            raise BizError("只有建立人可以改名或分享")
        if name is not None:
            self.db.exec("UPDATE sc_project SET name=%s WHERE id=%s", ((name or "").strip()[:120] or r["name"], pid))
        if author is not None:
            self.db.exec("UPDATE sc_project SET author=%s WHERE id=%s", ((author or "").strip()[:120], pid))
        if shared is not None:
            self.db.exec("UPDATE sc_project SET shared=%s WHERE id=%s", (int(bool(shared)), pid))

    def project_copy(self, pid):
        r = self._proj_row(pid)
        self.need_any(("REC", "EDIT"))
        return self.db.exec("INSERT INTO sc_project (name, author, kind, owner, thumb, width, height, duration, segments, data) "
                            "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                            (r["name"] + "（複製）", r["author"], r["kind"], self.uid, r["thumb"], r["width"], r["height"],
                             r["duration"], r["segments"], r["data"]))

    def project_delete(self, pid):
        r = self._proj_row(pid)
        if not ((r["owner"] == self.uid and self.can("REC", 2)) or self.can("SHARE", 2)):
            raise BizError("您不能刪除這份教材")
        self.db.exec("DELETE FROM sc_project WHERE id=%s", (pid,))
        self.log("project_delete", pid, r["name"])

    # ================================================================ 自訂字幕特效
    def effects(self):
        self.need("EDIT", 1)
        rows = self.db.rows("SELECT e.*, u.name AS owner_name FROM sc_effect e LEFT JOIN sys_user u ON u.uid=e.owner "
                            "WHERE e.owner=%s OR e.shared=1 ORDER BY e.name", (self.uid,))
        for r in rows:
            r["params"] = json.loads(r["params"] or "{}")
            r["mine"] = r["owner"] == self.uid
            _fmt_dt(r, "created_at")
        return rows

    def effect_save(self, eid, name, base, params, template="", shared=1):
        self.need("EDIT")
        name = (name or "").strip()[:60]
        if not name:
            raise BizError("請輸入特效名稱")
        if eid:
            r = self.db.row("SELECT owner FROM sc_effect WHERE id=%s", (eid,))
            if not r or r["owner"] != self.uid:
                raise BizError("只能修改自己建立的特效")
            self.db.exec("UPDATE sc_effect SET name=%s, base=%s, params=%s, template=%s, shared=%s WHERE id=%s",
                         (name, base or "", json.dumps(params or {}, ensure_ascii=False), template or "",
                          int(bool(shared)), eid))
            return int(eid)
        return self.db.exec("INSERT INTO sc_effect (name, base, params, template, owner, shared) VALUES (%s,%s,%s,%s,%s,%s)",
                            (name, base or "", json.dumps(params or {}, ensure_ascii=False), template or "",
                             self.uid, int(bool(shared))))

    def effect_delete(self, eid):
        self.need("EDIT")
        r = self.db.row("SELECT owner FROM sc_effect WHERE id=%s", (eid,))
        if not r or (r["owner"] != self.uid and not self.user["is_admin"]):
            raise BizError("只能刪除自己建立的特效")
        self.db.exec("DELETE FROM sc_effect WHERE id=%s", (eid,))

    # ================================================================ 偏好、輸出
    def pref(self):
        v = self.db.value("SELECT data FROM sc_pref WHERE uid=%s", (self.uid,))
        return json.loads(v) if v else {}

    def save_pref(self, data):
        p = self.pref()
        p.update(data or {})
        self.db.exec("REPLACE INTO sc_pref (uid, data) VALUES (%s, %s)", (self.uid, json.dumps(p, ensure_ascii=False)))
        return p

    def export_log(self, pid, fmt, path):
        size = 0
        try:
            if os.path.isfile(path):
                size = os.path.getsize(path)
            else:
                size = sum(os.path.getsize(os.path.join(r, f)) for r, _, fs in os.walk(path) for f in fs)
        except OSError:
            pass
        self.db.exec("INSERT INTO sc_export (project_id, uid, fmt, path, size) VALUES (%s,%s,%s,%s,%s)",
                     (pid, self.uid, fmt, path, size))
        self.log("export", pid, fmt + " " + path)

    def exports(self, pid=None):
        w, a = "uid=%s", (self.uid,)
        if pid:
            w += " AND project_id=%s"
            a += (pid,)
        rows = self.db.rows("SELECT * FROM sc_export WHERE " + w + " ORDER BY id DESC LIMIT 100", a)
        for r in rows:
            _fmt_dt(r, "created_at")
            r["exists"] = os.path.exists(r["path"])
        return rows

    def default_out_dir(self):
        c = self.company().get("out_dir") or ""
        if c and os.path.isdir(c):
            return c
        base = os.path.expanduser("~")
        for cand in (os.path.join(base, "OneDrive", "Documents"), os.path.join(base, "OneDrive", "文件"),
                     os.path.join(base, "Documents")):
            if os.path.isdir(cand):
                base = cand
                break
        d = os.path.join(base, "簡報與螢幕錄影")
        os.makedirs(d, exist_ok=True)
        return d
