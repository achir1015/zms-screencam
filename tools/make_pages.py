"""產生線上版（GitHub Pages）與手機 App 用的網頁：web/ → site/

- 加入 js/local.js（瀏覽器內的核心：IndexedDB 存歌曲與字幕、瀏覽器內語音辨識、錄製 KTV 影片）
- PWA：manifest.webmanifest、sw.js（離線可用；改版時快取名稱跟著版本與內容雜湊改變）
- 不放測試頁（test-*.html、_pubtest）

用法：python tools/make_pages.py
"""
import hashlib
import json
import os
import shutil
import sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)
from sc import APP_NAME, APP_VERSION  # noqa: E402

WEB = os.path.join(HERE, "web")
OUT = os.path.join(HERE, "site")            # docs/ 放開發文件，線上版另外放 site/
SKIP = shutil.ignore_patterns("manifest.json", "__pycache__", "test-*.html", "_pubtest", "default.woff2", "jassub.es.js", "jassub-worker.wasm.js", "jassub-worker-js.js")  # 後兩個只給 Intel Mac 電腦版


def main():
    keep = {"ios"}                                   # site/ios 安裝頁另外維護，不要刪
    if os.path.isdir(OUT):
        for n in os.listdir(OUT):
            if n in keep:
                continue
            p = os.path.join(OUT, n)
            shutil.rmtree(p) if os.path.isdir(p) else os.remove(p)
    os.makedirs(OUT, exist_ok=True)
    for n in os.listdir(WEB):
        if n.startswith("test-") or n == "_pubtest":
            continue
        s, d = os.path.join(WEB, n), os.path.join(OUT, n)
        if os.path.isdir(s):
            shutil.copytree(s, d, ignore=SKIP)
        else:
            shutil.copy2(s, d)

    p = os.path.join(OUT, "index.html")
    html = open(p, encoding="utf-8").read()
    html = html.replace('<script src="js/api.js"></script>',
                        '<script>window.SC_WEB_VERSION = %s;</script>\n<script src="js/api.js"></script>\n'
                        '<script src="js/local.js"></script>' % json.dumps(APP_VERSION), 1)
    head = ('<link rel="manifest" href="manifest.webmanifest">\n'
            '<link rel="apple-touch-icon" href="assets/icon-180.png">\n'
            '<meta name="theme-color" content="#1b222c">\n'
            '<meta name="apple-mobile-web-app-capable" content="yes">\n'
            '<meta name="description" content="卡拉OK簡報與螢幕錄影：語音轉字幕、依波形細調、一鍵套用卡拉OK特效、輸出 ASS／SRT／LRC 與 KTV 影片。">\n')
    html = html.replace("<title>資料助秘簡報與螢幕錄影</title>", "<title>資料助秘簡報與螢幕錄影（線上版）</title>", 1)
    html = html.replace("</head>", head + "</head>", 1)
    html = html.replace("<script>LY.boot();</script>",
                        "<script>LY.boot();\nif ('serviceWorker' in navigator && location.protocol === 'https:' && !window.ZMSIOS && !window.ZMSAndroid)"
                        " navigator.serviceWorker.register('sw.js').then(() => {\n"
                        "  // 第一次載入時還沒有 service worker 補上的跨來源隔離標頭 → 重新整理一次，AI 分離人聲才能用多執行緒\n"
                        "  const again = () => { if (!self.crossOriginIsolated && !sessionStorage.zmsCoi) { sessionStorage.zmsCoi = 1; location.reload(); } };\n"
                        "  if (navigator.serviceWorker.controller) again(); else navigator.serviceWorker.addEventListener('controllerchange', again);\n"
                        "}).catch(() => 0);</script>", 1)
    open(p, "w", encoding="utf-8").write(html)

    json.dump({"name": APP_NAME, "short_name": "歌詞字幕", "start_url": "./", "display": "standalone",
               "background_color": "#1b222c", "theme_color": "#1b222c", "lang": "zh-TW",
               "icons": [{"src": "assets/icon-256.png", "sizes": "256x256", "type": "image/png"},
                         {"src": "assets/icon.png", "sizes": "1024x1024", "type": "image/png", "purpose": "any"}]},
              open(os.path.join(OUT, "manifest.webmanifest"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)

    # Service worker：程式檔 network-first（有網路就拿最新）、其他 cache-first
    h = hashlib.sha1()
    for root, _, files in os.walk(OUT):
        if os.sep + "ios" in root:
            continue
        for f in sorted(files):
            if f.endswith((".js", ".mjs", ".css", ".html")):
                h.update(open(os.path.join(root, f), "rb").read())
    cache = "zms-screencam-%s-%s" % (APP_VERSION, h.hexdigest()[:8])
    sw = """const CACHE = %s;
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./', 'index.html']))); });
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
// 跨來源隔離（GitHub Pages 不能自己設標頭，由這裡補上）：網頁可以用多執行緒，AI 分離人聲快約 4 倍
const coi = (r) => {
  if (!r || !r.status || r.type === 'opaque') return r;
  const h = new Headers(r.headers);
  h.set('Cross-Origin-Opener-Policy', 'same-origin'); h.set('Cross-Origin-Embedder-Policy', 'require-corp'); h.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
};
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.includes('/ios/')) return;
  const code = /\\.(html|js|mjs|css|webmanifest)$|\\/$/.test(u.pathname);
  e.respondWith(code
    ? fetch(e.request).then((r) => { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); return coi(r); }).catch(() => caches.match(e.request).then(coi))
    : caches.match(e.request).then((m) => m || fetch(e.request).then((r) => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); } return r; })));
});
""" % json.dumps(cache)
    open(os.path.join(OUT, "sw.js"), "w", encoding="utf-8").write(sw)
    open(os.path.join(OUT, ".nojekyll"), "w").close()
    print("site/ 完成", cache)


if __name__ == "__main__":
    main()
