/* 資料助秘歌詞字幕編輯：Intel Mac 的 WebKit 跑 libass 的 WebAssembly 會讓整個網頁程序當掉（畫面變白）。
 * 這個 worker 先把 WebAssembly 藏起來 → JASSUB 改用官方的純 JavaScript 版（jassub-worker.wasm.js，同一版 1.8.8）。
 * 純 JS 版裝上的替身沒有 instantiateStreaming，這裡補上（JASSUB 的載入程式一定會呼叫它）。 */
(function () {
  var shim;
  Object.defineProperty(self, 'WebAssembly', {
    configurable: true,
    get: function () { return shim; },
    set: function (v) {
      shim = v;
      if (v && !v.instantiateStreaming) {
        v.instantiateStreaming = function (source, info) {
          return Promise.resolve(source).catch(function () { return null; }).then(function () {
            return new Promise(function (ok) { v.instantiate(null, info).then(function (r) { ok({ instance: r.instance, module: null }); }); });
          });
        };
      }
    },
  });
})();
importScripts('jassub-worker.js');
