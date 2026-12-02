"""Windows 電腦版專用：游標軌跡（滑鼠分開錄影）、全域熱鍵（F9～F12）、螢幕清單、WebView2 權限自動允許。

都只用 ctypes（不需要額外套件）。其他系統呼叫時回傳空結果，不會出錯。
"""
import ctypes
import os
import threading
import time

IS_WIN = os.name == "nt"
if IS_WIN:
    from ctypes import wintypes
    user32 = ctypes.windll.user32


# ==================================================================== 螢幕
def monitors():
    """每個螢幕的位置與大小（實體像素）：[{x, y, w, h, primary}]。"""
    if not IS_WIN:
        return []
    out = []

    class MONITORINFO(ctypes.Structure):
        _fields_ = [("cbSize", wintypes.DWORD), ("rcMonitor", wintypes.RECT), ("rcWork", wintypes.RECT), ("dwFlags", wintypes.DWORD)]

    PROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HMONITOR, wintypes.HDC, ctypes.POINTER(wintypes.RECT), wintypes.LPARAM)

    def cb(hmon, hdc, rc, lp):
        mi = MONITORINFO()
        mi.cbSize = ctypes.sizeof(MONITORINFO)
        user32.GetMonitorInfoW(hmon, ctypes.byref(mi))
        r = mi.rcMonitor
        out.append(dict(x=r.left, y=r.top, w=r.right - r.left, h=r.bottom - r.top, primary=bool(mi.dwFlags & 1)))
        return True
    user32.EnumDisplayMonitors(None, None, PROC(cb), 0)
    return out


# ==================================================================== 游標軌跡
class CursorTracker:
    """每秒約 60 次記錄滑鼠位置與左鍵狀態：pts＝[[毫秒, x, y, 按下]]（螢幕實體像素）。"""

    def __init__(self):
        self.pts = []
        self.run = False
        self.t0 = 0.0
        self.paused_at = None
        self.paused_total = 0.0
        self._th = None

    def start(self):
        self.stop()
        self.pts, self.run, self.t0, self.paused_total, self.paused_at = [], True, time.perf_counter(), 0.0, None
        if IS_WIN:
            self._th = threading.Thread(target=self._loop, daemon=True)
            self._th.start()

    def pause(self, on):
        if on and self.paused_at is None:
            self.paused_at = time.perf_counter()
        elif not on and self.paused_at is not None:
            self.paused_total += time.perf_counter() - self.paused_at
            self.paused_at = None

    def _loop(self):
        pt = wintypes.POINT()
        last = None
        get = getattr(user32, "GetPhysicalCursorPos", user32.GetCursorPos)
        while self.run:
            if self.paused_at is None:
                get(ctypes.byref(pt))
                btn = 1 if (user32.GetAsyncKeyState(0x01) & 0x8000) else 0
                cur = (pt.x, pt.y, btn)
                if cur != last:
                    t = (time.perf_counter() - self.t0 - self.paused_total) * 1000
                    self.pts.append([int(t), pt.x, pt.y, btn])
                    last = cur
            time.sleep(1 / 60.0)

    def stop(self):
        self.run = False
        if self._th:
            self._th.join(0.5)
            self._th = None
        return {"pts": self.pts, "monitors": monitors()}


# ==================================================================== 全域熱鍵
class Hotkeys:
    """錄影時的全域熱鍵：F9（分段）、F10（畫筆）、F11（白板）、F12（結束）、Ctrl＋F12（暫停）。按下呼叫 on_key(名稱)。
    F12 不能用 RegisterHotKey（Windows 保留給偵錯器）→ 用低階鍵盤掛鉤（WH_KEYBOARD_LL），按鍵照樣傳給其他程式。"""
    KEYS = {0x78: "segment", 0x79: "pen", 0x7A: "board", 0x7B: "stop"}

    def __init__(self, on_key):
        self.on_key = on_key
        self._tid = None
        self._th = None
        self.ok = []

    def start(self):
        if not IS_WIN or self._th:
            return
        ready = threading.Event()

        class KBD(ctypes.Structure):
            _fields_ = [("vkCode", wintypes.DWORD), ("scanCode", wintypes.DWORD), ("flags", wintypes.DWORD),
                        ("time", wintypes.DWORD), ("dwExtraInfo", ctypes.c_size_t)]
        LRESULT = ctypes.c_ssize_t
        PROC = ctypes.WINFUNCTYPE(LRESULT, ctypes.c_int, wintypes.WPARAM, wintypes.LPARAM)
        user32.CallNextHookEx.argtypes = [wintypes.HHOOK, ctypes.c_int, wintypes.WPARAM, wintypes.LPARAM]
        user32.CallNextHookEx.restype = LRESULT
        user32.SetWindowsHookExW.argtypes = [ctypes.c_int, PROC, wintypes.HINSTANCE, wintypes.DWORD]
        user32.SetWindowsHookExW.restype = wintypes.HHOOK
        last = {}

        def hook(n, wp, lp):
            try:
                if n == 0 and wp in (0x0100, 0x0104):                      # WM_KEYDOWN / WM_SYSKEYDOWN
                    vk = ctypes.cast(lp, ctypes.POINTER(KBD)).contents.vkCode
                    if vk in self.KEYS:
                        now = time.time()
                        if now - last.get(vk, 0) > 0.35:                    # 按住不放只算一次
                            last[vk] = now
                            name = self.KEYS[vk]
                            if vk == 0x7B and (user32.GetAsyncKeyState(0x11) & 0x8000):
                                name = "pause"
                            threading.Thread(target=self.on_key, args=(name,), daemon=True).start()
            except Exception:
                pass
            return user32.CallNextHookEx(None, n, wp, lp)
        self._proc = PROC(hook)

        def loop():
            self._tid = ctypes.windll.kernel32.GetCurrentThreadId()
            hh = user32.SetWindowsHookExW(13, self._proc, None, 0)          # WH_KEYBOARD_LL
            self.ok = list(self.KEYS) if hh else []
            ready.set()
            msg = wintypes.MSG()
            while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
                user32.TranslateMessage(ctypes.byref(msg))
                user32.DispatchMessageW(ctypes.byref(msg))
            if hh:
                user32.UnhookWindowsHookEx(hh)
        self._th = threading.Thread(target=loop, daemon=True)
        self._th.start()
        ready.wait(2)

    def stop(self):
        if self._th and self._tid:
            user32.PostThreadMessageW(self._tid, 0x0012, 0, 0)             # WM_QUIT
            self._th.join(1)
        self._th = self._tid = None


# ==================================================================== WebView2：攝影機、麥克風、螢幕擷取自動允許
def allow_media_permissions(window):
    """pywebview 沒有處理 WebView2 的權限詢問（getUserMedia 會一直等）→ 這個程式自己的畫面一律允許。"""
    if not IS_WIN:
        return
    try:
        import clr
        from webview.util import interop_dll_path
        clr.AddReference(interop_dll_path("Microsoft.Web.WebView2.Core.dll"))
        from System import Action
        from Microsoft.Web.WebView2.Core import CoreWebView2PermissionState
        form = window.native

        def on_perm(sender, args):
            try:
                if str(args.Uri).startswith("http://127.0.0.1:"):
                    args.State = CoreWebView2PermissionState.Allow
            except Exception:
                pass

        def attach():
            if getattr(form, "_zsc_perm", False):
                return
            form.webview.CoreWebView2.PermissionRequested += on_perm
            form._zsc_perm = True
        form.Invoke(Action(attach))
    except Exception as e:
        print("allow_media_permissions:", e)
