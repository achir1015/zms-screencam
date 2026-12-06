/* 虛擬背景：講師影像用 AI 去背（MediaPipe 人像分割，在這台電腦上跑、不上傳），換成選好的背景，
 * 處理後的畫面當成新的攝影機串流 → 預覽、錄影都用它。
 * 預設 10 種背景（4 張台灣風景照、模糊、黑板，另外 4 種是動畫），也可以自選圖片或影片。 */
(function () {
  const SC = window.SC;
  const { h } = SC;
  const V = (SC.VBG = {});
  const abs = (u) => new URL(u, location.href).href;

  // ------------------------------------------------------------ 背景清單
  const photo = (id, name) => ({ id, name, kind: 'photo', src: 'assets/vbg/' + id + '.jpg' });
  V.LIST = [
    { id: 'none', name: '不換背景', kind: 'none' },
    { id: 'blur', name: '模糊背景', kind: 'blur' },
    photo('tw11', '龜山島'), photo('tw12', '太平山'), photo('tw22', '路思義教堂'), photo('tw33', '故宮南院'),
    { id: 'board', name: '黑板教室', kind: 'static' },
    { id: 'stars', name: '星空（動畫）', kind: 'anim' },
    { id: 'bokeh', name: '光斑（動畫）', kind: 'anim' },
    { id: 'flow', name: '流動彩光（動畫）', kind: 'anim' },
    { id: 'snow', name: '飄雪（動畫）', kind: 'anim' },
    { id: 'custom', name: '自選圖片／影片', kind: 'custom' },
  ];
  V.available = () => !SC.nativeRecorder || SC.webCam === true;   // Mac 電腦版：網頁能開攝影機才行（不行時退回 FFmpeg 錄）

  // ------------------------------------------------------------ 背景畫法（同一套畫在縮圖與真正的背景上）
  const rand = (s) => () => ((s = (s * 16807) % 2147483647) / 2147483647);
  function cover(ctx, src, W, H) {
    const sw = src.videoWidth || src.naturalWidth || src.width, sh = src.videoHeight || src.naturalHeight || src.height;
    if (!sw || !sh) return;
    const k = Math.max(W / sw, H / sh), w = sw * k, hh = sh * k;
    ctx.drawImage(src, (W - w) / 2, (H - hh) / 2, w, hh);
  }
  const imgs = {};
  function img(src) {
    if (!imgs[src]) { const im = new Image(); im.src = src; imgs[src] = im; }
    return imgs[src];
  }
  let tiny = null;
  function drawBg(ctx, id, W, H, t, cam, custom) {
    const b = V.LIST.find((x) => x.id === id) || V.LIST[0];
    if (b.kind === 'photo') { const im = img(b.src); if (im.complete && im.naturalWidth) cover(ctx, im, W, H); else { ctx.fillStyle = '#334'; ctx.fillRect(0, 0, W, H); } return; }
    if (b.kind === 'custom') { if (custom && (custom.naturalWidth || custom.videoWidth)) cover(ctx, custom, W, H); else { ctx.fillStyle = '#223'; ctx.fillRect(0, 0, W, H); } return; }
    if (id === 'blur') {
      // 縮很小再放大＝柔和的模糊（Safari 的畫布沒有 filter，也能用）
      if (!cam || !cam.videoWidth) { ctx.fillStyle = '#556'; ctx.fillRect(0, 0, W, H); return; }
      tiny = tiny || document.createElement('canvas');
      tiny.width = 48; tiny.height = Math.max(2, Math.round(48 * H / W));
      tiny.getContext('2d').drawImage(cam, 0, 0, tiny.width, tiny.height);
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(tiny, 0, 0, W, H);
      return;
    }
    if (id === 'board') {
      const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#2c4a36'); g.addColorStop(1, '#1f3527');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#7a5230'; ctx.fillRect(0, H * 0.9, W, H * 0.1);
      ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = Math.max(2, W / 400); ctx.lineCap = 'round';
      ctx.font = '700 ' + Math.round(H / 9) + 'px "Noto Sans TC", sans-serif'; ctx.fillStyle = 'rgba(255,255,255,.75)';
      ctx.fillText('a² + b² = c²', W * 0.06, H * 0.24);
      ctx.beginPath(); ctx.moveTo(W * 0.08, H * 0.7); ctx.lineTo(W * 0.3, H * 0.4); ctx.lineTo(W * 0.3, H * 0.7); ctx.closePath(); ctx.stroke();
      ctx.font = Math.round(H / 14) + 'px "Noto Sans TC", sans-serif'; ctx.fillText('y = 2x + 1', W * 0.06, H * 0.83);
      return;
    }
    if (id === 'stars') {
      const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#050a1e'); g.addColorStop(1, '#1c1440');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      const r = rand(7);
      for (let i = 0; i < 160; i++) {
        const x = r() * W, y = r() * H, s = 0.6 + r() * 1.8, ph = r() * 6.28, sp = 0.6 + r() * 2;
        ctx.globalAlpha = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * sp + ph));
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, s * W / 1280, 0, 6.29); ctx.fill();
      }
      ctx.globalAlpha = 1;
      return;
    }
    if (id === 'bokeh') {
      const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#20304f'); g.addColorStop(1, '#4a2a52');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      const r = rand(11), cols = ['255,210,120', '140,200,255', '255,150,200', '180,255,200'];
      for (let i = 0; i < 26; i++) {
        const R = (30 + r() * 90) * W / 1280, sp = 8 + r() * 25, x0 = r() * W, y0 = r() * H;
        const x = (x0 + t * sp) % (W + 2 * R) - R, y = y0 + Math.sin(t * 0.4 + i) * 20;
        const gr = ctx.createRadialGradient(x, y, 0, x, y, R);
        const c = cols[i % cols.length];
        gr.addColorStop(0, 'rgba(' + c + ',.35)'); gr.addColorStop(0.7, 'rgba(' + c + ',.18)'); gr.addColorStop(1, 'rgba(' + c + ',0)');
        ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(x, y, R, 0, 6.29); ctx.fill();
      }
      return;
    }
    if (id === 'flow') {
      const a = t * 0.25, hue = (t * 12) % 360;
      const g = ctx.createLinearGradient(W / 2 - Math.cos(a) * W, H / 2 - Math.sin(a) * H, W / 2 + Math.cos(a) * W, H / 2 + Math.sin(a) * H);
      g.addColorStop(0, 'hsl(' + hue + ',70%,45%)'); g.addColorStop(0.5, 'hsl(' + ((hue + 60) % 360) + ',70%,40%)'); g.addColorStop(1, 'hsl(' + ((hue + 140) % 360) + ',70%,35%)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      return;
    }
    if (id === 'snow') {
      const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#5b7fa8'); g.addColorStop(1, '#c9d9ea');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#eef4fb'; ctx.beginPath(); ctx.ellipse(W * 0.3, H * 1.05, W * 0.6, H * 0.22, 0, 0, 6.29); ctx.fill();
      const r = rand(23);
      ctx.fillStyle = 'rgba(255,255,255,.9)';
      for (let i = 0; i < 120; i++) {
        const sp = 20 + r() * 50, s = Math.max(1.5, (2.5 + r() * 4) * W / 1280), x0 = r() * W, y0 = r() * H;
        const y = (y0 + t * sp) % H, x = x0 + Math.sin(t * 0.8 + i) * 15;
        ctx.beginPath(); ctx.arc(x, y, s, 0, 6.29); ctx.fill();
      }
      return;
    }
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  }
  V.drawBg = drawBg;

  // ------------------------------------------------------------ AI 去背模型（第一次用時載入）
  let segP = null;
  V.load = function () {
    if (segP) return segP;
    segP = (V.useTF() ? loadTF() : loadMP());
    segP.catch(() => { segP = null; });
    return segP;
  };
  // Mac 電腦（WKWebView／Safari，非 iPad）：WebKit 執行 MediaPipe 的 WebAssembly 會整個網頁當掉（Intel Mac 實測）
  // → 改用 TensorFlow.js（WebGL，不用 WebAssembly）跑同一款 MediaPipe 人像去背模型
  V.macSafari = () => /Macintosh/.test(navigator.userAgent) && !(navigator.maxTouchPoints > 1) && /Safari/.test(navigator.userAgent) && !/Chrome|Chromium|Edg|Firefox/.test(navigator.userAgent);
  V.useTF = () => /[?&]vbg=tf/.test(location.search) || SC.nativeRecorder === true || V.macSafari();
  // 兩種引擎都包成 run(畫面, 時間) → { data: 人像機率 Float32Array, w, h, ch（每像素幾個數）, k（人像在第幾個） }
  function loadScript(src) {
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('載入失敗：' + src)); document.head.append(s); });
  }
  async function loadTF() {
    if (!window.tf) await loadScript(abs('lib/tfjs/tf.min.js'));
    const tf = window.tf;
    try { await tf.setBackend('webgl'); } catch (e) { /* 用預設 */ }
    await tf.ready();
    const model = await tf.loadGraphModel(abs('lib/tfjs/model/model.json'));
    tf.tidy(() => model.predict(tf.zeros([1, 256, 256, 3])));         // 先暖機（編譯顯示卡程式）
    return {
      kind: 'tfjs', size: [256, 256],
      async run(src) {
        const out = tf.tidy(() => model.predict(tf.image.resizeBilinear(tf.browser.fromPixels(src), [256, 256]).toFloat().div(255).expandDims(0)));
        const data = await out.data(); out.dispose();
        return { data, w: 256, h: 256, ch: 2, k: 1 };
      },
    };
  }
  async function loadMP() {
    {
      const vision = await import(abs('lib/mediapipe/vision_bundle.mjs'));
      const files = await vision.FilesetResolver.forVisionTasks(abs('lib/mediapipe/wasm'));
      const make = (delegate) => vision.ImageSegmenter.createFromOptions(files, {
        baseOptions: { modelAssetPath: abs('lib/mediapipe/selfie_segmenter.tflite'), delegate },
        runningMode: 'VIDEO', outputCategoryMask: false, outputConfidenceMasks: true });
      let seg;
      try { seg = await make('GPU'); } catch (e) { console.warn('VBG GPU 失敗，改用 CPU', e); seg = await make('CPU'); }
      return {
        kind: 'mediapipe',
        async run(src, now) {
          const res = seg.segmentForVideo(src, now);
          const m = res.confidenceMasks && res.confidenceMasks[0];
          const data = m ? m.getAsFloat32Array().slice() : null;
          res.close && res.close();
          return data && { data, w: src.width, h: src.height, ch: 1, k: 0 };
        },
      };
    }
  }

  // ------------------------------------------------------------ 處理攝影機串流
  // V.start(攝影機串流, 背景代號, {custom: 圖片或影片網址}) → { stream, setBg(id, customUrl), stop() }
  V.start = async function (camStream, bgId, o) {
    o = o || {};
    const seg = await V.load();
    const video = document.createElement('video');
    video.muted = true; video.playsInline = true; video.srcObject = camStream;
    await video.play().catch(() => 0);
    for (let i = 0; i < 50 && !video.videoWidth; i++) await new Promise((r) => setTimeout(r, 100));
    const W = video.videoWidth || 1280, H = video.videoHeight || 720;
    const out = document.createElement('canvas'); out.width = W; out.height = H;
    const ctx = out.getContext('2d');
    const person = document.createElement('canvas'); person.width = W; person.height = H;
    const pctx = person.getContext('2d');
    // 送進模型的畫面縮小（快很多），遮罩放大回來時自然有柔和的邊
    const SW = 320, SH = Math.round(320 * H / W / 2) * 2;
    const small = document.createElement('canvas'); small.width = SW; small.height = SH;
    const sctx = small.getContext('2d', { willReadFrequently: true });
    const maskCv = document.createElement('canvas'); maskCv.width = SW; maskCv.height = SH;
    const mctx = maskCv.getContext('2d');
    let maskImg = mctx.createImageData(SW, SH), busy = false;
    // 算遮罩（不卡畫面：上一張還沒算完就先用舊遮罩合成）
    async function updateMask(now) {
      if (busy) return;
      busy = true;
      try {
        sctx.drawImage(video, 0, 0, SW, SH);
        const r = await seg.run(small, now);
        if (r) {
          if (maskCv.width !== r.w || maskCv.height !== r.h) { maskCv.width = r.w; maskCv.height = r.h; maskImg = mctx.createImageData(r.w, r.h); }
          const f = r.data, d = maskImg.data, n = r.w * r.h;
          for (let i = 0, j = 3, q = r.k; i < n; i++, j += 4, q += r.ch) { const v = (f[q] - 0.35) * 3.3; d[j] = v <= 0 ? 0 : v >= 1 ? 255 : v * 255; }
          mctx.putImageData(maskImg, 0, 0);
        }
      } catch (e) { console.warn('VBG', e); }
      busy = false;
    }
    let id = bgId || 'blur', custom = null, running = true, last = -1, t0 = performance.now();
    function setCustom(url) {
      custom = null;
      if (!url) return;
      if (/video|\.(mp4|webm|mov|m4v)/i.test(o.customType || url)) {
        const v = document.createElement('video'); v.muted = true; v.loop = true; v.playsInline = true; v.src = url; v.play().catch(() => 0); custom = v;
      } else { const im = new Image(); im.src = url; custom = im; }
    }
    setCustom(o.custom);
    function frame() {
      if (!running) return;
      const now = performance.now();
      if (video.readyState >= 2 && video.currentTime !== last) {
        last = video.currentTime;
        const t = (now - t0) / 1000;
        if (id === 'none') { ctx.drawImage(video, 0, 0, W, H); }
        else {
          updateMask(now);
          drawBg(ctx, id, W, H, t, video, custom);
          pctx.globalCompositeOperation = 'copy';
          pctx.drawImage(video, 0, 0, W, H);
          pctx.globalCompositeOperation = 'destination-in';
          pctx.imageSmoothingEnabled = true; pctx.imageSmoothingQuality = 'high';
          pctx.drawImage(maskCv, 0, 0, W, H);
          pctx.globalCompositeOperation = 'source-over';
          ctx.drawImage(person, 0, 0);
        }
      }
    }
    // 用 Worker 計時（不用 requestAnimationFrame／setTimeout）：主視窗縮小或在背景時瀏覽器不會把它放慢
    let tick = null;
    try {
      tick = new Worker(URL.createObjectURL(new Blob(['setInterval(function(){postMessage(0)},33)'], { type: 'text/javascript' })));
      tick.onmessage = frame;
    } catch (e) { tick = { terminate() {}, t: setInterval(frame, 33) }; }
    for (let i = 0; i < 10 && !(id === 'none'); i++) { if (imgs[(V.LIST.find((x) => x.id === id) || {}).src]?.complete) break; await new Promise((r) => setTimeout(r, 50)); }
    frame();
    const stream = out.captureStream(30);
    return {
      stream, canvas: out, width: W, height: H,
      get bg() { return id; },
      setBg(nid, url, type) { id = nid; if (nid === 'custom') { o.customType = type || ''; setCustom(url); } },
      stop() { running = false; tick.terminate(); clearInterval(tick.t); stream.getTracks().forEach((tr) => tr.stop()); video.srcObject = null; if (custom && custom.pause) custom.pause(); },
    };
  };

  // ------------------------------------------------------------ 背景選擇（縮圖格子）
  // V.picker(目前代號, (代號, 自選網址, 類型) => {}) → 元素
  V.picker = function (cur, onPick, init) {
    const box = h('div', { class: 'vbg-grid' });
    const t0 = performance.now();
    const cards = V.LIST.map((b) => {
      const c = h('canvas', { width: 160, height: 90 });
      const card = h('button', { class: 'vbg-card' + (b.id === cur ? ' on' : ''), title: b.name, type: 'button' }, c, h('span', {}, b.name));
      if (b.id === 'custom' && init && init.asset) { card.dataset.asset = init.asset; card.dataset.type = init.type || ''; card.dataset.url = SC.mediaURL(init.asset); }
      card.addEventListener('click', async () => {
        if (b.id === 'custom') {
          const fs = await SC.pickFiles('bg');
          if (!fs.length) return;
          try {
            const a = await SC.importMedia(fs[0], '');
            card.dataset.url = SC.mediaURL(a.id); card.dataset.type = a.kind; card.dataset.asset = a.id;
          } catch (e) { return SC.err(e); }
        }
        box.querySelectorAll('.vbg-card').forEach((x) => x.classList.toggle('on', x === card));
        onPick(b.id, card.dataset.url || '', card.dataset.type || '', card.dataset.asset ? +card.dataset.asset : null);
      });
      return { b, c };
    });
    let alive = true;
    (function anim() {
      if (!alive || !box.isConnected && performance.now() - t0 > 2000) return;
      const t = (performance.now() - t0) / 1000;
      for (const { b, c } of cards) {
        const x = c.getContext('2d');
        if (b.kind === 'none') { x.fillStyle = '#2c3746'; x.fillRect(0, 0, 160, 90); x.fillStyle = '#9fb0c4'; x.font = '28px sans-serif'; x.textAlign = 'center'; x.fillText('🚫', 80, 56); continue; }
        if (b.kind === 'blur') { const g = x.createLinearGradient(0, 0, 160, 90); g.addColorStop(0, '#8a96a8'); g.addColorStop(1, '#4b5566'); x.fillStyle = g; x.fillRect(0, 0, 160, 90); x.fillStyle = 'rgba(255,255,255,.25)'; for (let i = 0; i < 5; i++) { x.beginPath(); x.arc(20 + i * 30, 45 + (i % 2) * 15, 18, 0, 6.29); x.fill(); } continue; }
        if (b.kind === 'custom') { x.fillStyle = '#223'; x.fillRect(0, 0, 160, 90); x.fillStyle = '#cfe'; x.font = '30px sans-serif'; x.textAlign = 'center'; x.fillText('📁', 80, 58); continue; }
        drawBg(x, b.id, 160, 90, t, null, null);
      }
      setTimeout(anim, 80);
    })();
    box._stop = () => { alive = false; };
    box.append(...cards.map((x) => x.c.parentNode));
    return box;
  };

  // ------------------------------------------------------------ 共用：記住的選擇、套到攝影機、放映中換背景
  V.pref = () => Object.assign({ id: 'none', asset: null, type: '' }, (SC.S.pref.rec || {}).vbg || {});
  V.save = (v) => SC.savePref({ rec: Object.assign({}, SC.S.pref.rec || {}, { vbg: v }) });
  // 設定畫面裡的「虛擬背景」區塊（onChange 讓預覽立刻換）
  V.field = function (onChange) {
    const v = V.pref();
    const wrap = h('div', { class: 'fld vbg-fld' }, h('div', { class: 'vbg-title' }, '🖼 虛擬背景（AI 去背，講師影像換背景）'));
    if (!V.available()) { wrap.append(h('p', { class: 'hint' }, '這台 Mac 的程式畫面沒辦法直接開攝影機（改由系統錄），所以不能換背景；請到「系統設定 → 隱私權與安全性 → 相機」允許本程式後重新開啟。')); return wrap; }
    wrap.append(V.picker(v.id, (id, url, type, asset) => {
      const nv = { id, asset: id === 'custom' ? asset : v.asset, type: id === 'custom' ? type : v.type };
      Object.assign(v, nv); V.save(v); onChange && onChange(v);
    }, v));
    return wrap;
  };
  // 攝影機串流 → 換好背景的串流（不換背景就原樣回傳）；失敗時退回原本畫面
  // always：就算選「不換背景」也經過處理（錄影中才能隨時換背景）
  V.wrap = async function (camStream, always) {
    const v = V.pref();
    if (!camStream || !V.available() || (v.id === 'none' && !always)) return { stream: camStream, ctl: null };
    try {
      const ctl = await V.start(camStream, v.id, { custom: v.asset ? SC.mediaURL(v.asset) : '', customType: v.type });
      return { stream: ctl.stream, ctl };
    } catch (e) {
      console.warn(e); SC.toast('虛擬背景無法啟動，改用原本畫面：' + (e.message || e), 'err');
      return { stream: camStream, ctl: null };
    }
  };
  V.apply = function (ctl, v) { if (ctl) ctl.setBg(v.id, v.asset ? SC.mediaURL(v.asset) : '', v.type); };
  // 放映／錄影中換背景（不中斷錄影）
  V.menu = async function (ctl, camStream, onNewCtl) {
    let picker = null;
    const body = h('div', {}, picker = V.picker(V.pref().id, async (id, url, type, asset) => {
      const v = V.pref(); v.id = id; if (id === 'custom') { v.asset = asset; v.type = type; }
      V.save(v);
      if (ctl) V.apply(ctl, v);
      else if (id !== 'none' && camStream && onNewCtl) { const r = await V.wrap(camStream); ctl = r.ctl; if (ctl) onNewCtl(ctl); }
    }, V.pref()), h('p', { class: 'hint' }, '換背景會馬上套用在講師影像上，錄影不會中斷。'));
    await SC.dialog({ title: '🖼 虛擬背景', width: '640px', body, buttons: [{ label: '完成', primary: true, value: true }] });
    picker._stop();
  };
})();
