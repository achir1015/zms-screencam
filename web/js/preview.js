/* 預覽：播放歌曲（MP3／MP4）＋用 libass（JASSUB）即時畫出 ASS 卡拉OK特效，和輸出影片一模一樣。 */
(function () {
  const SC = window.SC;
  const { $, h } = SC;
  const A = SC.ASS, S = SC.S;
  const P = (SC.Preview = {});
  const video = $('#pv-video'), canvas = $('#pv-canvas'), bg = $('#pv-bg'), stage = $('#pv-stage');
  let js = null, fontsMap = null, rect = { left: 0, top: 0, width: 0, height: 0 }, endAt = null, trackT = null;

  // ------------------------------------------------------------ 字型（libass 要字型檔）
  // 內建 Noto Sans TC：五種固定粗細（同一個字族名稱，libass 依 Bold 字重自動挑最接近的）
  const WEIGHT_FILE = { 300: 'Light', 400: 'Regular', 500: 'Medium', 700: 'Bold', 900: 'Black' };
  const fontUrl = (w) => 'assets/fonts/NotoSansTC-' + WEIGHT_FILE[w] + '.ttf';
  SC.FONT_BUNDLED = { 'noto sans tc': fontUrl(400), 'noto sans cjk tc': fontUrl(400) };
  const nearest = (w) => [300, 400, 500, 700, 900].reduce((a, b) => (Math.abs(b - w) < Math.abs(a - w) ? b : a));
  // 字幕裡用到哪些粗細（樣式的 Bold、文字裡的  標籤）→ libass 預先載入那幾個字型檔
  function weightsUsed() {
    const ws = new Set([400]);
    if (!S.doc) return ws;
    for (const st of S.doc.styles) ws.add(nearest(SC.Kara.weight(st.Bold)));
    for (const e of S.doc.events) for (const m of String(e.text).matchAll(/\\b(\d+)/g)) ws.add(nearest(SC.Kara.weight(+m[1])));
    return ws;
  }
  let loadedW = '';
  async function fontMap() {
    if (fontsMap) return fontsMap;
    const abs = (u) => new URL(u, location.href).href;
    fontsMap = {};
    for (const [k, v] of Object.entries(SC.FONT_BUNDLED)) fontsMap[k] = abs(v);
    if (SC.LOCAL) {
      try { for (const f of await SC.LOCAL.fonts()) fontsMap[f.name.toLowerCase()] = f.url; } catch (e) { /* */ }
      SC.systemFonts = Object.keys(fontsMap);
    } else {
      try {
        for (const f of await SC.get('fonts')) { const k = f.name.toLowerCase(); if (!fontsMap[k]) fontsMap[k] = abs('/font?k=' + encodeURIComponent(SC.key) + '&n=' + encodeURIComponent(f.name)); }
        SC.systemFonts = Object.keys(fontsMap);
      } catch (e) { /* 沒有也沒關係 */ }
    }
    return fontsMap;
  }
  // 讓畫面上的量字（Canvas）也用同一個字型
  (function loadBundled() {
    try {
      for (const w of Object.keys(WEIGHT_FILE)) {
        const ff = new FontFace('Noto Sans TC', 'url(' + fontUrl(w) + ')', { weight: String(w) });
        document.fonts.add(ff);
        if (w === '400' || w === '700') ff.load().catch(() => 0);
      }
      document.fonts.addEventListener && document.fonts.addEventListener('loadingdone', () => { SC.Kara.resetCache(); SC.emit('fontsready'); });
    } catch (e) { /* 舊瀏覽器 */ }
  })();
  SC.fontNames = async () => Object.keys(await fontMap());
  P.fontMap = fontMap;
  P.fontFiles = () => [...weightsUsed()].sort().map((w) => new URL(fontUrl(w), location.href).href);
  P.resetFonts = () => { fontsMap = null; destroyRenderer(); ensureRenderer().catch(SC.err); };

  const abs = (u) => new URL(u, location.href).href;           // worker 裡的相對網址會以 worker 位置為準，一律用絕對網址
  // JASSUB（libass）的檔案。Intel Mac 電腦版（伺服器回報 jassub_js）：macOS WebKit 跑這個 WebAssembly 會讓網頁程序當掉、畫面變白，
  // 改用官方純 JavaScript 版：jassub-worker-js.js 先藏起 WebAssembly 再載入 jassub-worker.js，自動改用 jassub-worker.wasm.js。
  SC.jassubFiles = function () {
    if (S.state && S.state.jassub_js) {
      return { workerUrl: abs('lib/jassub/jassub-worker-js.js'), wasmUrl: abs('lib/jassub/LICENSE'), modernWasmUrl: abs('lib/jassub/LICENSE'), legacyWasmUrl: abs('lib/jassub/jassub-worker.wasm.js') };
    }
    return { workerUrl: abs('lib/jassub/jassub-worker.js'), wasmUrl: abs('lib/jassub/jassub-worker.wasm'), modernWasmUrl: abs('lib/jassub/jassub-worker-modern.wasm'), legacyWasmUrl: abs('lib/jassub/jassub-worker.wasm.js') };
  };

  async function ensureRenderer() {
    if (js) return js;
    if (!window.JASSUB) throw new Error('缺少字幕繪圖元件');
    const fm = await fontMap();
    const ws = [...weightsUsed()].sort();
    loadedW = ws.join(',');
    js = new window.JASSUB(Object.assign({
      canvas, subContent: A.serialize(S.doc),
    }, SC.jassubFiles(), {
      availableFonts: fm, fonts: ws.map((w) => abs(fontUrl(w))), fallbackFont: 'noto sans tc', onDemandRender: false, targetFps: 30, useLocalFonts: false, prescaleHeightLimit: 1440,
    }));
    js.addEventListener && js.addEventListener('error', (e) => console.warn('JASSUB', e));
    layout();
    syncTime(true);
    return js;
  }
  function destroyRenderer() { if (js) { try { js.destroy(); } catch (e) { /* */ } js = null; } }

  // ------------------------------------------------------------ 版面：依字幕解析度等比例放進預覽區
  function layout() {
    if (!S.doc) return;
    const z = SC.Z();
    const sr = stage.getBoundingClientRect();
    const sw = sr.width / z, sh = sr.height / z;
    const rx = +S.doc.info.PlayResX || 1920, ry = +S.doc.info.PlayResY || 1080;
    const k = Math.min(sw / rx, sh / ry);
    rect = { width: Math.floor(rx * k), height: Math.floor(ry * k) };
    rect.left = Math.floor((sw - rect.width) / 2); rect.top = Math.floor((sh - rect.height) / 2);
    for (const el of [bg, video, canvas]) Object.assign(el.style, { left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px' });
    if (js) {
      const dpr = (window.devicePixelRatio || 1);
      const w = Math.round(rect.width * z * dpr), hh = Math.round(rect.height * z * dpr);
      js._videoWidth = rx; js._videoHeight = ry;
      try { js.resize(w, hh, rect.top, rect.left, true); } catch (e) { console.warn(e); }
      Object.assign(canvas.style, { left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px' });
    }
  }
  new ResizeObserver(() => layout()).observe(stage);
  SC.on('resize', layout);

  // ------------------------------------------------------------ 背景
  function applyBg() {
    const pv = (S.doc && S.doc.preview) || {};
    const isVideo = S.proj && S.proj.media_info && S.proj.media_info.kind === 'video';
    const useVideo = isVideo && pv.bg !== 'color' && pv.bg !== 'image' && pv.bg !== 'slides';
    video.style.visibility = useVideo ? 'visible' : 'hidden';
    bg.style.backgroundColor = pv.color || '#101820';
    bg.style.backgroundImage = pv.bg === 'image' && pv.image ? 'url("' + SC.mediaURL(pv.image) + '")' : (useVideo ? 'none' : 'linear-gradient(160deg, ' + (pv.color || '#101820') + ', #000)');
  }
  P.bgDialog = async function () {
    if (!S.doc) return;
    const pv = Object.assign({ bg: 'auto', color: '#101820' }, S.doc.preview || {});
    const col = h('input', { type: 'color', value: pv.color });
    const sel = SC.selectEl(['auto', '有影片就用影片'], ['color', '純色'], ['image', '圖片'], ['slides', '🏞 台灣風景照片（依段落自動換）'], pv.bg, (v) => (pv.bg = v));
    let img = pv.image;
    const imgBtn = h('button', { class: 'btn sm', onclick: async () => { const fs = await SC.pickFiles('image'); if (!fs.length) return; try { const a = await SC.importMedia(fs[0], 'image'); img = a.id; pv.bg = 'image'; sel.value = 'image'; imgBtn.textContent = '✓ ' + fs[0].name; } catch (e) { SC.err(e); } } }, img ? '✓ 已選圖片（換一張）' : '選擇圖片…');
    const ok = await SC.dialog({ title: '預覽與輸出影片的背景', body: h('div', {}, h('p', { class: 'hint' }, '這個設定也會用在「輸出 KTV 影片」。'), h('label', { class: 'fld' }, '背景', sel), h('label', { class: 'fld' }, '純色顏色　', col), h('div', { class: 'fld' }, '背景圖片　', imgBtn)),
      buttons: [{ label: '取消', value: false }, { label: '確定', primary: true, value: true }] });
    if (!ok) return;
    if (pv.bg === 'slides') return SC.Slides.enable(true).then(() => SC.Slides.dialog());       // 照片細節（轉場、換照片）在段落照片視窗設定
    SC.edit(() => { S.doc.preview = { bg: pv.bg, color: col.value, image: img || null }; }, 'preview');
  };

  // ------------------------------------------------------------ 播放
  P.time = () => Math.round((video.currentTime || 0) * 1000);
  P.duration = () => (isFinite(video.duration) ? video.duration * 1000 : (S.proj ? S.proj.duration * 1000 : 0));
  P.playing = () => !video.paused;
  P.seek = (ms) => { video.currentTime = Math.max(0, ms / 1000); syncTime(true); SC.emit('time', P.time()); };
  P.seekBy = (s) => P.seek(P.time() + s * 1000);
  P.play = (from, to) => {
    if (!video.src) return SC.toast('這首歌還沒有音樂，請用「檔案 → 替換這首歌的音樂」載入', 'err');
    if (from !== undefined && from !== null) video.currentTime = Math.max(0, from / 1000);
    endAt = to || null;
    video.play().catch(() => 0);
  };
  P.pause = () => { video.pause(); endAt = null; };
  P.toggle = () => (video.paused ? P.play() : P.pause());
  P.playLine = () => { const e = SC.curEv(); if (e) P.play(Math.max(0, e.start - 300), e.end + 200); };
  P.fullscreen = () => { (stage.requestFullscreen ? stage.requestFullscreen() : Promise.reject()).catch(() => SC.native && SC.native.toggle_fullscreen()); };
  document.addEventListener('fullscreenchange', () => setTimeout(layout, 120));
  function syncTime(force) { if (js) js.setCurrentTime(video.paused, video.currentTime, video.playbackRate); if (force) drawTime(); }
  for (const ev of ['play', 'pause', 'seeked', 'ratechange', 'seeking']) video.addEventListener(ev, () => { syncTime(true); $('#tp-play').textContent = video.paused ? '▶' : '⏸'; });
  video.addEventListener('loadedmetadata', () => { drawTime(); SC.emit('media'); });
  let lastSync = 0;
  (function loop() {
    if (!video.paused) {
      if (endAt && video.currentTime * 1000 >= endAt) { video.pause(); endAt = null; }
      drawTime();
      SC.emit('time', P.time());
      const now = performance.now();
      if (now - lastSync > 1000) { lastSync = now; syncTime(); }
    }
    requestAnimationFrame(loop);
  })();
  function drawTime() {
    const t = P.time(), d = P.duration();
    $('#tp-time').textContent = A.fmtShort(t) + ' / ' + A.fmtShort(d);
    if (!seeking) $('#tp-seek').value = d ? Math.round(t / d * 1000) : 0;
  }
  let seeking = false;
  $('#tp-seek').addEventListener('input', (e) => { seeking = true; P.seek(+e.target.value / 1000 * P.duration()); });
  $('#tp-seek').addEventListener('change', () => { seeking = false; });
  $('#tp-play').addEventListener('click', () => P.toggle());
  $('#tp-line').addEventListener('click', () => P.playLine());
  $('#tp-prev').addEventListener('click', () => { const e = SC.step(-1); if (e) P.seek(e.start); });
  $('#tp-next').addEventListener('click', () => { const e = SC.step(1); if (e) P.seek(e.start); });
  $('#tp-rate').addEventListener('change', (e) => { video.playbackRate = +e.target.value; });
  $('#tp-vol').addEventListener('input', (e) => { video.volume = +e.target.value; SC.savePref({ volume: video.volume }); });
  $('#tp-fs').addEventListener('click', () => P.fullscreen());

  // 拖檔案進預覽區＝載入歌曲／字幕
  stage.addEventListener('dragover', (e) => { e.preventDefault(); stage.classList.add('drag'); });
  stage.addEventListener('dragleave', () => stage.classList.remove('drag'));
  stage.addEventListener('drop', async (e) => {
    e.preventDefault(); stage.classList.remove('drag');
    const f = e.dataTransfer.files[0];
    if (!f || !S.proj) return;
    if (/\.(ass|ssa|srt|lrc|txt|vtt)$/i.test(f.name)) {
      const text = await SC.readTextFile({ file: f });
      const doc = A.load(text, f.name);
      if (SC.edit(() => { S.doc.events = doc.events; S.doc.styles = doc.styles; }, 'import')) SC.toast('已載入字幕 ' + doc.events.length + ' 行', 'ok');
      return;
    }
    const b = SC.busy('匯入歌曲…');
    try {
      const m = await SC.upload(f);
      let audio = m;
      if (m.kind === 'video') audio = await SC.api('audio_of', { id: m.id });
      await SC.api('project_save', { id: S.proj.id, media: m.id, audio: audio.id, duration: m.dur || audio.dur });
      b.close();
      SC.openSong(S.proj.id);
    } catch (err) { b.close(); SC.err(err); }
  });

  // ------------------------------------------------------------ 開啟、更新
  SC.on('open', async (p) => {
    destroyRenderer();
    video.pause();
    video.removeAttribute('src');
    $('#pv-empty').style.display = p.media ? 'none' : '';
    if (p.media) { video.src = SC.mediaURL(p.media); video.load(); }
    video.volume = S.pref.volume !== undefined ? S.pref.volume : 0.9;
    applyBg();
    setTimeout(() => { layout(); ensureRenderer().catch(SC.err); }, 50);
  });
  SC.on('close', () => { video.pause(); destroyRenderer(); });
  SC.on('doc', (what) => {
    applyBg();
    if (what === 'open') return;
    clearTimeout(trackT);
    trackT = setTimeout(() => {
      if (js && [...weightsUsed()].sort().join(',') !== loadedW) { destroyRenderer(); ensureRenderer().catch(SC.err); return; }   // 用到新的粗細：重新載入字型
      if (js) { js.setTrack(A.serialize(S.doc)); syncTime(); }
      layout();
    }, what === 'text' ? 350 : 120);
  });
  SC.on('fontsready', () => { if (js) js.setTrack(A.serialize(S.doc)); });

  // 給輸出影片與 MCP 用：目前畫面的所有輸入
  P.renderInput = function () {
    const pv = (S.doc && S.doc.preview) || {};
    const isVideo = S.proj && S.proj.media_info && S.proj.media_info.kind === 'video';
    const fonts = [...new Set(S.doc.styles.map((s) => s.Fontname).concat([...A.serialize(S.doc).matchAll(/\\fn([^\\}]+)/g)].map((m) => m[1])))];
    return { ass: A.serialize(S.doc, { noTemplates: true }), video: isVideo && (pv.bg || 'auto') === 'auto' ? S.proj.media : null, image: pv.bg === 'image' ? pv.image : null, color: pv.color || '#101820', fonts, time: P.time() / 1000, bg: pv.bg || (isVideo ? 'video' : 'color'),
      slides: pv.bg === 'slides' && SC.Slides && SC.Slides.enabled() ? SC.Slides.exportInput() : null };
  };
})();
