"""資料助秘簡報與螢幕錄影 — 程式進入點。

桌面版：python main.py（開一個視窗；關閉視窗時資料庫、錄影與所有工作一起停止）
網頁測試：python main.py --web 8760（只開本機伺服器，用瀏覽器開 http://127.0.0.1:8760/?k=dev）
收簡報：python main.py --import 簡報.pptx（「文件office彙整」等程式送簡報過來直接錄影；程式已開著就交給它）
"""
import json
import os
import shutil
import sys
import threading
import time

# 螢幕錄影時主視窗會縮小：不讓 WebView2 把背景網頁的計時器／畫面放慢（虛擬背景要每秒 30 張持續處理）
if os.name == "nt":
    _wv = "--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows"
    _old = os.environ.get("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", "")
    if "disable-renderer-backgrounding" not in _old:
        os.environ["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = (_old + " " + _wv).strip()

if not os.environ.get("SSL_CERT_FILE"):
    try:
        import certifi
        os.environ["SSL_CERT_FILE"] = certifi.where()
    except Exception:
        pass


def _log_to_file():
    """打包版沒有主控台：錯誤寫到資料夾裡的 app.log。"""
    if getattr(sys, "frozen", False):
        from sc.settings import data_dir
        f = open(os.path.join(data_dir(), "app.log"), "a", encoding="utf-8", buffering=1)
        sys.stdout = sys.stderr = f


FILE_TYPES = {
    "slides": ("簡報或 PDF (*.pptx;*.ppt;*.ppsx;*.pps;*.odp;*.pdf)", "圖片 (*.png;*.jpg;*.jpeg;*.bmp;*.webp)", "所有檔案 (*.*)"),
    "media": ("影片或聲音 (*.mp4;*.webm;*.mov;*.mkv;*.avi;*.wmv;*.m4v;*.mp3;*.wav;*.m4a;*.aac;*.ogg;*.flac)", "所有檔案 (*.*)"),
    "video": ("影片 (*.mp4;*.webm;*.mov;*.mkv;*.avi;*.wmv;*.m4v)", "所有檔案 (*.*)"),
    "audio": ("聲音 (*.mp3;*.wav;*.m4a;*.aac;*.ogg;*.flac;*.opus;*.wma)", "所有檔案 (*.*)"),
    "image": ("圖片 (*.jpg;*.jpeg;*.png;*.bmp;*.gif;*.webp)", "所有檔案 (*.*)"),
    "bg": ("圖片或影片 (*.jpg;*.jpeg;*.png;*.bmp;*.gif;*.webp;*.mp4;*.webm;*.mov;*.m4v)", "所有檔案 (*.*)"),
    "sub": ("字幕 (*.srt;*.vtt;*.ass;*.ssa;*.txt)", "所有檔案 (*.*)"),
    "backup": ("資料庫備份 (*.sql.gz;*.sql)", "所有檔案 (*.*)"),
    "any": ("所有檔案 (*.*)",),
}


def mac_allow_media():
    """macOS：網頁（WKWebView）要用攝影機／麥克風時直接允許（App 本身的相機權限仍由系統詢問）。
    pywebview 沒有實作這個 WKUIDelegate 方法，不加的話 WebKit 會每次跳出詢問或拒絕。"""
    try:
        import objc
        from webview.platforms import cocoa

        def grant(self, webview_, origin, frame, media_type, decision):
            decision(1)                                 # WKPermissionDecisionGrant
        objc.classAddMethods(cocoa.BrowserView.BrowserDelegate, [objc.selector(
            grant, selector=b"webView:requestMediaCapturePermissionForOrigin:initiatedByFrame:type:decisionHandler:",
            signature=b"v@:@@@q@?")])
    except Exception as e:                              # 舊版 macOS／pyobjc：退回 FFmpeg 錄攝影機
        print("mac_allow_media:", e)


class NativeApi:
    """給畫面呼叫的電腦功能：選檔、檔案總管、全螢幕、游標軌跡、熱鍵、浮動工具列、畫筆／白板層。"""

    def __init__(self):
        self._window = None
        self._bar = None
        self._overlay = None
        self._cursor = None
        self._hotkeys = None

    # ------------------------------------------------------------ 檔案
    def pick_files(self, kind="any", multiple=False):
        import webview
        r = self._window.create_file_dialog(webview.FileDialog.OPEN, allow_multiple=bool(multiple),
                                            file_types=FILE_TYPES.get(kind, FILE_TYPES["any"]))
        return list(r or [])

    def pick_folder(self, start=""):
        import webview
        r = self._window.create_file_dialog(webview.FileDialog.FOLDER, directory=start or "")
        return r[0] if r else ""

    def reveal(self, path):
        import subprocess
        if os.name == "nt":
            if os.path.isfile(path):
                subprocess.Popen(["explorer", "/select,", os.path.normpath(path)])
            else:
                os.startfile(path)
        elif os.path.isfile(path):
            subprocess.Popen(["open", "-R", path])
        else:
            subprocess.Popen(["open", path])
        return True

    def open_file(self, path):
        if os.name == "nt":
            os.startfile(path)
        else:
            import subprocess
            subprocess.Popen(["open", path])
        return True

    def open_url(self, url):
        import webbrowser
        if url.startswith(("https://", "http://")):
            webbrowser.open(url)
        return True

    def toggle_fullscreen(self):
        self._window.toggle_fullscreen()
        return True

    # ------------------------------------------------------------ 主視窗
    def minimize(self):
        self._window.minimize()
        return True

    def restore(self):
        try:
            self._window.restore()
            self._window.show()
            self._window.maximize()
        except Exception:
            pass
        return True

    def focus(self):
        """把主視窗叫到最前面（例如「文件office彙整」送簡報過來時）。Windows 不允許背景程式直接搶前景 → 先設成最上層再取消。"""
        self.restore()
        if os.name == "nt":
            try:
                from System import Action
                form = self._window.native

                def bring():
                    form.TopMost = True
                    form.Activate()
                    form.TopMost = False
                form.Invoke(Action(bring))
            except Exception as e:
                print("focus:", e)
        return True

    def monitors(self):
        from sc import native_win
        return native_win.monitors()

    # ------------------------------------------------------------ 游標軌跡（滑鼠分開錄影）
    def cursor_start(self):
        from sc import native_win
        self._cursor = native_win.CursorTracker()
        self._cursor.start()
        return True

    def cursor_pause(self, on=True):
        if self._cursor:
            self._cursor.pause(bool(on))
        return True

    def cursor_stop(self):
        if not self._cursor:
            return {"pts": [], "monitors": []}
        r = self._cursor.stop()
        self._cursor = None
        return r

    # ------------------------------------------------------------ macOS：用 FFmpeg（AVFoundation）錄影
    def native_recorder(self):
        return sys.platform == "darwin"

    def nrec_devices(self):
        from sc import native_rec
        return native_rec.devices()

    def nrec_start(self, sid, opt):
        from sc import native_rec
        from sc.library import Library
        o = opt or {}
        return native_rec.start(Library.rec_dir(sid), mode=o.get("mode") or "screen", screen=o.get("screen"),
                                cam=o.get("cam"), mic=o.get("mic"), fps=int(o.get("fps") or 15))

    def nrec_pause(self, on=True):
        from sc import native_rec
        native_rec.pause(bool(on))
        return True

    def nrec_stop(self):
        from sc import native_rec
        return native_rec.stop_all()

    # ------------------------------------------------------------ 熱鍵 F9～F12
    def hotkeys_start(self):
        from sc import native_win, server
        if not self._hotkeys:
            self._hotkeys = native_win.Hotkeys(lambda k: server.push_native_event({"type": "hotkey", "data": k}))
            self._hotkeys.start()
        return len(self._hotkeys.ok)

    def hotkeys_stop(self):
        if self._hotkeys:
            self._hotkeys.stop()
            self._hotkeys = None
        return True

    # ------------------------------------------------------------ 浮動工具列、畫筆／白板層
    def _url(self, page, extra=""):
        from sc import server
        return "http://127.0.0.1:%d/%s?k=%s%s" % (server.STATE["port"], page, server.KEY, extra)

    def bar_open(self, session, width=600, height=60):
        import webview
        from sc import native_win
        self.bar_close()
        mons = native_win.monitors() or [dict(x=0, y=0, w=1280, h=800, primary=True)]
        m = next((x for x in mons if x.get("primary")), mons[0])
        scale = self._scale()
        x = int((m["x"] + m["w"] / 2) / scale - width / 2)
        self._bar = webview.create_window("錄影中", self._url("bar.html", "&s=" + session), width=width, height=height,
                                          x=x, y=int(m["y"] / scale) + 6, frameless=True, on_top=True, resizable=False,
                                          easy_drag=True, background_color="#1b2230", focus=False)
        self._bar.events.loaded += lambda: native_win.allow_media_permissions(self._bar)
        return True

    def bar_close(self):
        if self._bar:
            try:
                self._bar.destroy()
            except Exception:
                pass
            self._bar = None
        return True

    def overlay_open(self, session, mode="pen", monitor=None):
        """全螢幕畫筆層（底圖＝目前畫面）或白板，蓋在錄影的螢幕上，會一起被錄進去。"""
        import webview
        from sc import native_win
        self.overlay_close()
        mons = native_win.monitors() or [dict(x=0, y=0, w=1280, h=800, primary=True)]
        m = mons[monitor] if isinstance(monitor, int) and 0 <= monitor < len(mons) else next((x for x in mons if x.get("primary")), mons[0])
        scale = self._scale()
        self._overlay = webview.create_window("畫筆", self._url("overlay.html", "&s=%s&mode=%s" % (session, mode)),
                                              x=int(m["x"] / scale), y=int(m["y"] / scale), width=int(m["w"] / scale),
                                              height=int(m["h"] / scale), frameless=True, on_top=True, resizable=False,
                                              background_color="#ffffff" if mode == "board" else "#000000")
        return True

    def overlay_close(self):
        if self._overlay:
            try:
                self._overlay.destroy()
            except Exception:
                pass
            self._overlay = None
        return True

    @staticmethod
    def _scale():
        if os.name != "nt":
            return 1.0
        try:
            import ctypes
            return ctypes.windll.user32.GetDpiForSystem() / 96.0
        except Exception:
            return 1.0

    def stop_all(self):
        if sys.platform == "darwin":
            try:
                from sc import native_rec
                native_rec.stop_all()
            except Exception:
                pass
        self.hotkeys_stop()
        if self._cursor:
            self._cursor.stop()
        self.bar_close()
        self.overlay_close()


def queue_import(path):
    """把要錄影的簡報放進收件匣（主程式每 3 秒檢查一次）。"""
    from sc.settings import data_dir
    d = os.path.join(data_dir(), "inbox")
    os.makedirs(d, exist_ok=True)
    if os.path.dirname(os.path.abspath(path)) != os.path.abspath(d):
        dst = os.path.join(d, os.path.basename(path))
        if os.path.exists(dst):
            b, e = os.path.splitext(dst)
            dst = "%s-%d%s" % (b, int(time.time()), e)
        shutil.copyfile(path, dst)
        path = dst
    meta = os.path.splitext(path)[0] + ".json"
    if not os.path.isfile(meta):
        with open(meta, "w", encoding="utf-8") as f:
            json.dump({"title": os.path.splitext(os.path.basename(path))[0], "from": "命令列", "record": True}, f, ensure_ascii=False)


def run_web(port):
    os.environ.setdefault("SC_KEY", "dev")
    from sc import server
    server.KEY = os.environ["SC_KEY"]
    threading.Thread(target=server.start_database, daemon=True).start()
    srv = server.serve(port)
    server.write_mcp_info(srv.server_address[1])
    print("http://127.0.0.1:%d/?k=%s" % (srv.server_address[1], server.KEY), flush=True)
    try:
        threading.Event().wait()
    except KeyboardInterrupt:
        pass
    finally:
        server.clear_mcp_info()
        server.stop_database()


def run_desktop():
    from sc import APP_NAME, single
    if "--import" in sys.argv:
        i = sys.argv.index("--import")
        if len(sys.argv) > i + 1 and os.path.isfile(sys.argv[i + 1]):
            queue_import(sys.argv[i + 1])
    if not single.acquire():
        single.activate_existing()
        sys.exit(0)
    _log_to_file()
    if getattr(sys, "frozen", False) and os.name == "nt":
        try:
            import ctypes
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("ZMS.ScreenCam")
        except Exception:
            pass
    import webview
    from sc import native_win, server
    threading.Thread(target=server.start_database, daemon=True).start()
    srv = server.serve(0)
    server.write_mcp_info(srv.server_address[1])
    url = "http://127.0.0.1:%d/?k=%s" % (srv.server_address[1], server.KEY)
    api = NativeApi()
    win = webview.create_window(APP_NAME, url, js_api=api, width=1400, height=880, min_size=(1100, 680),
                                background_color="#141a24", text_select=False, maximized=True)
    api._window = win
    server.STATE["native"] = api
    server.STATE["quit"] = lambda: win.destroy()
    win.events.loaded += lambda: native_win.allow_media_permissions(win)
    if sys.platform == "darwin":
        mac_allow_media()

    def on_closed():
        # 關閉視窗＝停止所有工作（錄影、語音辨識、匯出）與資料庫
        from sc import asr, compose
        api.stop_all()
        for j in list(asr.JOBS.values()) + list(compose.JOBS.values()):
            j["cancel"] = True
            p = j.get("_proc")
            if p:
                try:
                    p.kill()
                except Exception:
                    pass
        server.clear_mcp_info()
        srv.shutdown()
        server.stop_database()

    win.events.closed += on_closed
    from sc.settings import data_dir
    webview.start(gui="edgechromium" if os.name == "nt" else None, private_mode=False,
                  storage_path=os.path.join(data_dir(), "webview"), debug=bool(os.environ.get("SC_DEBUG")))
    server.clear_mcp_info()
    server.stop_database()
    os._exit(0)


if __name__ == "__main__":
    if "--mcp" in sys.argv:
        from sc.mcp_server import main as mcp_main
        mcp_main()
    elif "--web" in sys.argv:
        i = sys.argv.index("--web")
        run_web(int(sys.argv[i + 1]) if len(sys.argv) > i + 1 else 8760)
    else:
        run_desktop()
