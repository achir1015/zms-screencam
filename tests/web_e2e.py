"""線上版端對端測試（無頭 Edge）：示範教材（瀏覽器錄影）→ 編輯 → 匯出 MP4 與網頁播放器 ZIP（即時錄製）。
需要先：python tools/make_pages.py，並用 python -m http.server 8775 --directory site 提供網頁。
用法：<有 playwright 的 python> tests/web_e2e.py [網址] [--phone]"""
import os
import sys
import tempfile

from playwright.sync_api import sync_playwright

URL = next((a for a in sys.argv[1:] if a.startswith("http")), "http://127.0.0.1:8775/")
PHONE = "--phone" in sys.argv
OUT = os.path.join(tempfile.gettempdir(), "zsc-web-e2e")
os.makedirs(OUT, exist_ok=True)

with sync_playwright() as p:
    b = p.chromium.launch(channel="msedge", headless=True, args=["--autoplay-policy=no-user-gesture-required"])
    ctx = b.new_context(viewport={"width": 390, "height": 844} if PHONE else {"width": 1400, "height": 860},
                        accept_downloads=True, is_mobile=PHONE, has_touch=PHONE)
    pg = ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(URL)
    pg.wait_for_timeout(4000)                     # 線上版第一次開會由 service worker 重新整理一次
    pg.wait_for_load_state("load")
    pg.wait_for_function("window.SC && SC.curScreen && SC.curScreen()==='home'", timeout=30000)
    pg.evaluate("SC.savePref({guideSeen:true}); document.querySelectorAll('.dlg-wrap').forEach(d=>d.remove())")
    pg.evaluate("SC.makeSample()")
    pg.wait_for_function("SC.curScreen()==='editor' && SC.totalDur()>5", timeout=60000)
    print("示範教材", pg.evaluate("SC.totalDur()"))
    pg.evaluate("SC.Ed.seek(4.2)")
    pg.wait_for_timeout(1500)
    pg.screenshot(path=os.path.join(OUT, "editor%s.png" % ("-phone" if PHONE else "")))
    for fmt, sub in (("mp4", "burn"), ("html", "toggle")):
        with pg.expect_download(timeout=120000) as dl:
            pg.evaluate("SC.Export.start({fmt:'%s', size:'1280x720', quality:'small', subMode:'%s', cam:'', folder:''})" % (fmt, sub))
        d = dl.value
        path = os.path.join(OUT, d.suggested_filename)
        d.save_as(path)
        print(fmt, d.suggested_filename, os.path.getsize(path))
    print("頁面錯誤：", errs or "無")
    b.close()
