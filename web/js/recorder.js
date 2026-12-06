/* 錄影：螢幕（getDisplayMedia）／攝影機／麥克風／電腦聲音 → MediaRecorder，邊錄邊分段上傳。
 * 螢幕與講師影像「分開錄」（之後可以改位置、形狀、隱藏）；麥克風＋電腦聲音混在主畫面那一軌。
 * 電腦版另外：記錄游標軌跡（之後加光圈、點擊效果）、F9～F12 熱鍵、浮動工具列、全螢幕畫筆／白板層。 */
(function () {
  const SC = window.SC;
  const { $, $$, h } = SC;
  const S = SC.S;
  const R = (SC.Rec = {});
  let cfg = { mode: 'screen', pid: null };
  let display = null, cam = null, mic = null, actx = null, meterT = null, crop = null, eng = null;
  let vb = null, camOut = null, weng = null;   // 虛擬背景（去背後的講師影像）；weng＝Mac 版另外用網頁錄講師影像

  // ================================================================ 錄影引擎（螢幕錄影與簡報錄影共用）
  function pickMime(video) {
    const list = video ? ['video/webm;codecs=h264,opus', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
      : ['audio/webm;codecs=opus', 'audio/webm'];
    return list.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
  }
  const BITRATE = { high: 8e6, mid: 4e6, low: 1.6e6 };
  // SC.Rec.Engine({main: MediaStream（影像＋聲音）, cam: MediaStream（只有影像，可省略）, mainTrack: 'screen'|'canvas'|'cam', quality})
  R.Engine = function (o) {
    const self = { sid: '', marks: [], paused: false, t0: 0, pausedMs: 0, pausedAt: 0, queue: Promise.resolve(), bytes: 0, failed: '', recs: [] };
    self.elapsed = () => ((self.paused ? self.pausedAt : performance.now()) - self.t0 - self.pausedMs) / 1000;
    function upload(track, blob) {
      if (!blob || !blob.size) return;
      self.queue = self.queue.then(async () => {
        for (let k = 0; k < 4; k++) {
          try { await SC.recChunk(self.sid, track, blob); self.bytes += blob.size; return; } catch (e) { self.failed = e.message; await new Promise((r) => setTimeout(r, 800)); }
        }
        SC.toast('錄影資料上傳失敗：' + self.failed, 'err');
      });
    }
    function rec(stream, track, video) {
      const mime = pickMime(video);
      const mr = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: video ? (BITRATE[o.quality] || BITRATE.mid) * (track === 'cam' ? 0.35 : 1) : undefined, audioBitsPerSecond: 128000 });
      mr.ondataavailable = (e) => upload(track, e.data);
      self.recs.push(mr);
      return mr;
    }
    self.start = async function (sid) {
      self.sid = sid || await SC.recBegin();
      rec(o.main, o.mainTrack || 'screen', true);
      if (o.cam) rec(o.cam, 'cam', true);
      self.t0 = performance.now();
      for (const mr of self.recs) mr.start(2000);
    };
    self.pause = function (on) {
      if (on === self.paused) return;
      self.paused = on;
      if (on) { self.pausedAt = performance.now(); self.recs.forEach((m) => m.state === 'recording' && m.pause()); }
      else { self.pausedMs += performance.now() - self.pausedAt; self.recs.forEach((m) => m.state === 'paused' && m.resume()); }
    };
    self.mark = function (title) { const t = self.elapsed(); if (self.marks.length && t - self.marks[self.marks.length - 1].t < 0.8) return null; const m = { t, title: title || '' }; self.marks.push(m); return m; };
    self.stop = async function () {
      await Promise.all(self.recs.map((mr) => new Promise((res) => { if (mr.state === 'inactive') return res(); mr.addEventListener('stop', () => setTimeout(res, 50), { once: true }); try { mr.requestData(); } catch (e) { /* */ } mr.stop(); })));
      await self.queue;
      return self;
    };
    self.abort = async function () { try { await self.stop(); } catch (e) { /* */ } if (self.sid) await SC.api('rec_abort', { sid: self.sid }).catch(() => 0); };
    return self;
  };
  // 網頁版（SC.LOCAL）覆寫這三個
  SC.recBegin = SC.recBegin || (async () => (await SC.api('rec_begin')).sid);
  SC.recChunk = SC.recChunk || ((sid, track, blob) => SC.raw('rec_chunk', blob, { sid, track }));
  SC.recEnd = SC.recEnd || ((sid, cursor, marks, dur) => SC.api('rec_end', { sid, cursor, marks, dur }));

  // ================================================================ macOS 電腦版：FFmpeg（AVFoundation）錄影
  R.nativeDevices = null;
  R.isNative = async function () {
    await SC.nativeReady;
    if (SC.nativeRecorder === undefined) {
      try { SC.nativeRecorder = !!(SC.native && !SC.LOCAL && SC.native.native_recorder && await SC.native.native_recorder()); } catch (e) { SC.nativeRecorder = false; }
    }
    if (SC.nativeRecorder && !R.nativeDevices) { try { R.nativeDevices = await SC.native.nrec_devices(); } catch (e) { R.nativeDevices = []; } }
    if (SC.nativeRecorder && SC.webCam === undefined) await R.probeWebCam();
    return SC.nativeRecorder;
  };
  // Mac 電腦版：網頁（WKWebView）能不能直接開攝影機？能的話講師影像改由網頁錄（才能換虛擬背景、即時預覽）
  R.webDevices = [];
  R.probeWebCam = async function () {
    SC.webCam = false;
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) return false;
      const s = await Promise.race([navigator.mediaDevices.getUserMedia({ video: true }), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 8000))]);
      s.getTracks().forEach((t) => t.stop());
      R.webDevices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
      SC.webCam = R.webDevices.length > 0;
    } catch (e) { console.warn('網頁攝影機不能用，改用 FFmpeg 錄', e); }
    return SC.webCam;
  };
  // 和 R.Engine 一樣的介面，但錄影由電腦端的 FFmpeg 做
  R.NativeEngine = function (opt) {
    const self = { sid: '', marks: [], paused: false, t0: 0, pausedMs: 0, pausedAt: 0, bytes: 0, native: true };
    self.elapsed = () => ((self.paused ? self.pausedAt : performance.now()) - self.t0 - self.pausedMs) / 1000;
    self.start = async function (sid) {
      self.sid = sid || await SC.recBegin();
      const r = await SC.native.nrec_start(self.sid, opt);
      if (r && r.failed && r.failed.length) SC.toast('有些裝置沒有錄到：' + r.failed.join('、') + '（請在系統設定允許權限）', 'err');
      self.t0 = performance.now();
    };
    self.pause = function (on) {
      if (on === self.paused) return;
      self.paused = on;
      if (on) self.pausedAt = performance.now(); else self.pausedMs += performance.now() - self.pausedAt;
      SC.native.nrec_pause(on);
    };
    self.mark = function (title) { const t = self.elapsed(); if (self.marks.length && t - self.marks[self.marks.length - 1].t < 0.8) return null; const m = { t, title: title || '' }; self.marks.push(m); return m; };
    self.stop = async function () { await SC.native.nrec_stop(); return self; };
    self.abort = async function () { await self.stop(); if (self.sid) await SC.api('rec_abort', { sid: self.sid }).catch(() => 0); };
    return self;
  };

  // ================================================================ 錄影設定畫面
  R.active = () => !!eng;
  R.setup = async function (o) {
    cfg = Object.assign({ mode: 'screen', pid: null }, o || {});
    SC.screen('recsetup');
    $('#rs-title').textContent = cfg.pid ? '續錄（接在教材最後面）' : cfg.mode === 'camera' ? '講師錄影' : '螢幕錄影';
    $('#rs-src').style.display = cfg.mode === 'camera' ? 'none' : '';
    $('#rs-cur-track').closest('.row').style.display = cfg.mode === 'camera' || !SC.native ? 'none' : '';
    $('#rs-keys').style.display = SC.native ? '' : 'none';
    const p = S.pref.rec || {};
    $('#rs-fps').value = String(p.fps || 15);
    $('#rs-q').value = p.q || 'mid';
    $('#rs-sys').checked = p.sys !== false;
    $('#rs-ns').checked = p.ns !== false;
    $('#rs-cam-circle').checked = p.camShape === 'circle';
    $('#rs-cam-pos').value = p.camPos || 'br';
    crop = null; $('#rs-crop').classList.add('hidden');
    $('#rs-vbg').innerHTML = '';
    if (await R.isNative()) return setupNative(p);
    $('#rs-vbg').append(SC.VBG.field((v) => { if (vb) SC.VBG.apply(vb, v); }));
    await listDevices(p);
    updatePreview();
  };
  function setupNative(p) {
    const devs = R.nativeDevices || [];
    const scr = devs.filter((d) => d.type === 'video' && d.screen), cams = devs.filter((d) => d.type === 'video' && !d.screen), mics = devs.filter((d) => d.type === 'audio');
    let ss = $('#rs-screen');
    if (!ss) { ss = h('select', { class: 'inp', id: 'rs-screen' }); $('#rs-pick').after(h('label', { class: 'fld' }, '螢幕', ss)); }
    ss.innerHTML = '';
    scr.forEach((d, i) => ss.append(h('option', { value: d.index }, '螢幕 ' + (i + 1) + '（' + d.name + '）')));
    $('#rs-pick').style.display = 'none'; $('#rs-mode').style.display = 'none';
    const camSel = $('#rs-cam'), micSel = $('#rs-mic');
    camSel.innerHTML = ''; micSel.innerHTML = '';
    camSel.append(h('option', { value: '' }, '（不錄講師影像）'));
    micSel.append(h('option', { value: '' }, '（不錄麥克風）'));
    if (SC.webCam) R.webDevices.forEach((d, i) => camSel.append(h('option', { value: d.deviceId }, d.label || '攝影機 ' + (i + 1))));
    else cams.forEach((d) => camSel.append(h('option', { value: d.index }, d.name)));
    mics.forEach((d) => micSel.append(h('option', { value: d.index }, d.name)));
    const has = (sel, v) => [...sel.options].some((x) => x.value === String(v));
    const pc = SC.webCam ? p.cam : p.ncam;
    camSel.value = pc !== undefined && has(camSel, pc) ? String(pc) : (camSel.options[1] ? camSel.options[1].value : '');
    micSel.value = p.nmic !== undefined && has(micSel, p.nmic) ? String(p.nmic) : (micSel.options[1] ? micSel.options[1].value : '');
    $('#rs-sys').closest('label').style.display = 'none';
    $('#rs-cur-track').closest('.row').style.display = 'none';
    $('#rs-keys').textContent = '錄影時程式會縮小，上方的小工具列可以分段、暫停、結束。第一次錄影時 macOS 會詢問螢幕錄影、相機、麥克風權限。';
    $('#rs-keys').style.display = '';
    $('#rs-empty').style.display = '';
    $('#rs-empty').textContent = nativeMsg();
    $('#rs-vu').style.width = '0'; $('#rs-vu-txt').textContent = '';
    if (SC.webCam) { $('#rs-vbg').append(SC.VBG.field((v) => { if (vb) SC.VBG.apply(vb, v); })); return openCam(); }
  }
  const nativeMsg = () => cfg.mode === 'camera' ? 'Mac 版直接用攝影機錄影：選好攝影機與麥克風後按「開始錄影」' : 'Mac 版直接錄整個螢幕：選好螢幕、攝影機、麥克風後按「開始錄影」';
  async function listDevices(p) {
    let devs = [];
    try {
      // 先要一次權限，裝置名稱才會出來
      const tmp = await navigator.mediaDevices.getUserMedia({ audio: true, video: true }).catch(() => navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null));
      if (tmp) tmp.getTracks().forEach((t) => t.stop());
      devs = await navigator.mediaDevices.enumerateDevices();
    } catch (e) { SC.err(e); }
    const camSel = $('#rs-cam'), micSel = $('#rs-mic');
    camSel.innerHTML = ''; micSel.innerHTML = '';
    camSel.append(h('option', { value: '' }, '（不錄講師影像）'));
    micSel.append(h('option', { value: '' }, '（不錄麥克風）'));
    devs.filter((d) => d.kind === 'videoinput').forEach((d, i) => camSel.append(h('option', { value: d.deviceId }, d.label || '攝影機 ' + (i + 1))));
    devs.filter((d) => d.kind === 'audioinput').forEach((d, i) => micSel.append(h('option', { value: d.deviceId }, d.label || '麥克風 ' + (i + 1))));
    const has = (sel, v) => [...sel.options].some((x) => x.value === v);
    camSel.value = p.cam !== undefined && has(camSel, p.cam) ? p.cam : (camSel.options[1] ? camSel.options[1].value : '');
    micSel.value = p.mic !== undefined && has(micSel, p.mic) ? p.mic : (micSel.options[1] ? micSel.options[1].value : '');
    await openCam(); await openMic();
  }
  async function openCam() {
    if (SC.nativeRecorder && !SC.webCam) return;
    if (vb) { vb.stop(); vb = null; }
    camOut = null;
    if (cam) { cam.getTracks().forEach((t) => t.stop()); cam = null; }
    const id = $('#rs-cam').value;
    if (id) {
      try { cam = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: id }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } }); } catch (e) { SC.toast('攝影機無法開啟：' + e.message, 'err'); }
    }
    if (cam) { const r = await SC.VBG.wrap(cam, true); vb = r.ctl; camOut = r.stream; }
    $('#rs-cam-pv').srcObject = camOut;
    if (camOut) $('#rs-cam-pv').play().catch(() => 0);
    updatePreview();
  }
  async function openMic() {
    if (mic) { mic.getTracks().forEach((t) => t.stop()); mic = null; }
    clearInterval(meterT);
    const id = $('#rs-mic').value;
    if (!id) { $('#rs-vu').style.width = '0'; $('#rs-vu-txt').textContent = '不錄麥克風'; return; }
    try {
      const ns = $('#rs-ns').checked;
      mic = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: id }, noiseSuppression: ns, echoCancellation: ns, autoGainControl: true } });
      actx = actx || new AudioContext();
      const an = actx.createAnalyser(); an.fftSize = 512;
      actx.createMediaStreamSource(mic).connect(an);
      const buf = new Float32Array(an.fftSize);
      let low = 0;
      meterT = setInterval(() => {
        an.getFloatTimeDomainData(buf);
        let m = 0; for (const v of buf) m = Math.max(m, Math.abs(v));
        $('#rs-vu').style.width = Math.min(100, m * 140) + '%';
        low = m < 0.02 ? low + 1 : 0;
        $('#rs-vu-txt').textContent = low > 30 ? '聲音很小：請靠近麥克風或調高音量' : '說說話，看綠色條有沒有動';
      }, 80);
    } catch (e) { SC.toast('麥克風無法開啟：' + e.message, 'err'); }
  }
  $('#rs-cam').addEventListener('change', openCam);
  $('#rs-mic').addEventListener('change', openMic);
  $('#rs-ns').addEventListener('change', openMic);
  $('#rs-cam-circle').addEventListener('change', updatePreview);
  $('#rs-cam-pos').addEventListener('change', updatePreview);
  $$('#rs-mode button').forEach((b) => b.addEventListener('click', () => {
    $$('#rs-mode button').forEach((x) => x.classList.toggle('on', x === b));
    if (b.dataset.v === 'area' && display) startCropEdit(); else { crop = null; $('#rs-crop').classList.add('hidden'); }
  }));
  $('#rs-pick').addEventListener('click', pickDisplay);
  async function pickDisplay() {
    stopDisplay();
    const fps = +$('#rs-fps').value;
    try {
      display = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: fps, max: 30 }, cursor: 'always' },
        audio: $('#rs-sys').checked ? { suppressLocalAudioPlayback: false } : false, selfBrowserSurface: 'exclude', systemAudio: 'include', surfaceSwitching: 'include' });
    } catch (e) { if (e.name !== 'NotAllowedError') SC.err(e); return false; }
    const v = $('#rs-screen-pv');
    v.srcObject = display; v.play().catch(() => 0);
    display.getVideoTracks()[0].addEventListener('ended', () => { if (eng) R.stop(); else { stopDisplay(); updatePreview(); } });
    updatePreview();
    if ($('#rs-mode .on').dataset.v === 'area') setTimeout(startCropEdit, 400);
    return true;
  }
  function stopDisplay() { if (display) display.getTracks().forEach((t) => t.stop()); display = null; $('#rs-screen-pv').srcObject = null; }
  function updatePreview() {
    const camMode = cfg.mode === 'camera';
    $('#rs-empty').style.display = (camMode ? cam : display) ? 'none' : '';
    $('#rs-empty').textContent = SC.nativeRecorder ? nativeMsg() : camMode ? '請選擇攝影機' : '按「選擇錄影畫面」挑整個螢幕或某個視窗';
    const cv = $('#rs-cam-pv');
    cv.className = camMode ? 'full' : ('pip ' + $('#rs-cam-pos').value + ($('#rs-cam-circle').checked ? ' circle' : ''));
    cv.style.display = cam ? '' : 'none';
    $('#rs-screen-pv').style.display = camMode ? 'none' : '';
  }
  // 框選範圍：在預覽上拖一個框（換算成擷取畫面的實際像素）
  function startCropEdit() {
    const box = $('#rs-crop'), pv = $('#rs-preview'), v = $('#rs-screen-pv');
    const st = display.getVideoTracks()[0].getSettings();
    const vw = st.width || v.videoWidth, vh = st.height || v.videoHeight;
    if (!vw) return;
    const r = SC.rect(pv), k = Math.min(r.width / vw, r.height / vh);
    const ox = (r.width - vw * k) / 2, oy = (r.height - vh * k) / 2;
    crop = crop || { x: Math.round(vw * 0.1), y: Math.round(vh * 0.1), w: Math.round(vw * 0.8 / 4) * 4, h: Math.round(vh * 0.8 / 4) * 4 };
    const draw = () => Object.assign(box.style, { left: ox + crop.x * k + 'px', top: oy + crop.y * k + 'px', width: crop.w * k + 'px', height: crop.h * k + 'px' });
    box.classList.remove('hidden'); draw();
    box.onmousedown = (e) => {
      e.preventDefault();
      const hd = e.target.classList.contains('h') ? e.target.classList[1] : 'move';
      const sx = SC.cx(e), sy = SC.cy(e), c0 = Object.assign({}, crop);
      const mv = (ev) => {
        const dx = (SC.cx(ev) - sx) / k, dy = (SC.cy(ev) - sy) / k;
        let { x, y, w, h: hh } = c0;
        if (hd === 'move') { x += dx; y += dy; }
        if (hd.includes('l')) { x += dx; w -= dx; } if (hd.includes('r')) w += dx;
        if (hd.includes('t')) { y += dy; hh -= dy; } if (hd.includes('b')) hh += dy;
        w = Math.max(256, Math.min(vw, w)); hh = Math.max(144, Math.min(vh, hh));
        x = Math.max(0, Math.min(vw - w, x)); y = Math.max(0, Math.min(vh - hh, y));
        crop = { x: Math.round(x), y: Math.round(y), w: Math.round(w / 4) * 4, h: Math.round(hh / 4) * 4 };
        draw();
      };
      const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); };
      document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
    };
  }
  function savePrefs() {
    SC.savePref({ rec: { vbg: (S.pref.rec || {}).vbg, fps: +$('#rs-fps').value, q: $('#rs-q').value, sys: $('#rs-sys').checked, ns: $('#rs-ns').checked, cam: $('#rs-cam').value, mic: $('#rs-mic').value,
      camShape: $('#rs-cam-circle').checked ? 'circle' : 'rect', camPos: $('#rs-cam-pos').value } });
  }
  function cleanupSetup() {
    clearInterval(meterT);
    if (vb) vb.stop();
    for (const s of [display, cam, mic]) if (s) s.getTracks().forEach((t) => t.stop());
    display = cam = mic = vb = camOut = null;
    $('#rs-screen-pv').srcObject = null; $('#rs-cam-pv').srcObject = null;
  }
  R.cleanup = cleanupSetup;
  $('#rs-back').addEventListener('click', () => { cleanupSetup(); if (cfg.pid) SC.openProject(cfg.pid); else SC.gotoHome(); });

  // 混音：麥克風＋電腦聲音 → 一個音軌
  R.mixAudio = function (streams) {
    const tracks = streams.filter(Boolean).flatMap((s) => s.getAudioTracks());
    if (!tracks.length) return [];
    if (tracks.length === 1) return tracks;
    actx = actx || new AudioContext();
    const dst = actx.createMediaStreamDestination();
    for (const t of tracks) actx.createMediaStreamSource(new MediaStream([t])).connect(dst);
    return dst.stream.getAudioTracks();
  };
  R.countdown = async function (n) {
    const el = h('div', { class: 'countdown' }, String(n));
    document.body.append(el);
    for (let i = n; i > 0; i--) { el.textContent = String(i); await new Promise((r) => setTimeout(r, 900)); }
    el.remove();
  };

  // ================================================================ 開始／結束（螢幕錄影、講師錄影）
  let ctl = null;
  $('#rs-start').addEventListener('click', () => R.start().catch(SC.err));
  R.start = async function () {
    if (SC.nativeRecorder) return startNative();
    const camMode = cfg.mode === 'camera';
    if (!camMode && !display && !(await pickDisplay())) return;
    if (camMode && !cam) return SC.toast('請先選擇攝影機', 'err');
    savePrefs();
    const audio = R.mixAudio([mic, camMode ? null : display]);
    let main, camS = null, track;
    const cv = camOut || cam;
    if (camMode) { main = new MediaStream([...cv.getVideoTracks(), ...audio]); track = 'cam'; }
    else { main = new MediaStream([...display.getVideoTracks(), ...audio]); camS = cv ? new MediaStream(cv.getVideoTracks()) : null; track = 'screen'; }
    const st = (camMode ? cam : display).getVideoTracks()[0].getSettings();
    ctl = { camMode, track, srcW: st.width || 1920, srcH: st.height || 1080, surface: st.displaySurface || '', crop: !camMode && $('#rs-mode .on').dataset.v === 'area' ? crop : null, hasAudio: audio.length > 0, camShape: $('#rs-cam-circle').checked ? 'circle' : 'rect', camPos: $('#rs-cam-pos').value };
    if ($('#rs-countdown').checked) await R.countdown(3);
    eng = R.Engine({ main, cam: camS, mainTrack: track, quality: $('#rs-q').value });
    await eng.start();
    await SC.nativeReady;
    if (SC.native && !SC.LOCAL) {
      if (!camMode && $('#rs-cur-track').checked) SC.native.cursor_start();
      SC.native.hotkeys_start();
      if (!camMode) { SC.native.bar_open(SC.sid); SC.native.minimize(); }
    }
    SC.screen('recording');
    $('#rc-vbg').classList.toggle('hidden', !vb);
    $('#rc-msg').textContent = camMode ? '講師錄影中…' : '錄影中…切換到要示範的畫面；錄好再按結束（F12）。';
    tick();
  };
  async function startNative() {
    const camMode = cfg.mode === 'camera';
    const v = (id) => ($(id).value === '' ? null : +$(id).value);
    const web = !!(SC.webCam && camOut);          // 講師影像由網頁錄（含虛擬背景）
    const o = { mode: camMode ? 'camera' : 'screen', screen: camMode ? null : v('#rs-screen'), cam: web ? null : v('#rs-cam'), mic: v('#rs-mic'), fps: +$('#rs-fps').value };
    if (web && camMode) o.mode = 'slides';         // 只用 FFmpeg 錄麥克風（audio.m4a），結束時合併進講師影像
    if (camMode && o.cam === null && !web) return SC.toast('請先選擇攝影機', 'err');
    if (!camMode && o.screen === null) return SC.toast('找不到可以錄的螢幕', 'err');
    SC.savePref({ rec: Object.assign({}, S.pref.rec || {}, web ? { cam: $('#rs-cam').value } : { ncam: o.cam }, { fps: o.fps, q: $('#rs-q').value, nmic: o.mic, camShape: $('#rs-cam-circle').checked ? 'circle' : 'rect', camPos: $('#rs-cam-pos').value }) });
    ctl = { camMode, track: camMode ? 'cam' : 'screen', srcW: 0, srcH: 0, surface: 'monitor', crop: null, hasAudio: o.mic !== null, camShape: $('#rs-cam-circle').checked ? 'circle' : 'rect', camPos: $('#rs-cam-pos').value };
    if ($('#rs-countdown').checked) await R.countdown(3);
    eng = R.NativeEngine(o);
    weng = null;
    try {
      const sid = await SC.recBegin();
      if (web) { weng = R.Engine({ main: new MediaStream(camOut.getVideoTracks()), mainTrack: 'cam', quality: $('#rs-q').value }); await weng.start(sid); }
      if (!(web && camMode && o.mic === null)) await eng.start(sid); else { eng.sid = sid; eng.t0 = performance.now(); }
      if (weng) {
        const p0 = eng.pause.bind(eng), s0 = eng.stop.bind(eng), we = weng;
        eng.pause = (on) => { p0(on); we.pause(on); };
        eng.stop = async () => { await s0(); await we.stop(); return eng; };
      }
    } catch (e) { if (weng) weng.abort(); weng = null; eng = null; return SC.err(e); }
    $('#rc-vbg').classList.toggle('hidden', !vb);
    if (!camMode) { SC.native.bar_open(SC.sid); SC.native.minimize(); }
    SC.screen('recording');
    $('#rc-msg').textContent = camMode ? '講師錄影中…' : '錄影中…切換到要示範的畫面；錄好再按結束。';
    tick();
  }
  let tickT = null;
  function tick() {
    clearInterval(tickT);
    tickT = setInterval(() => {
      if (!eng) return clearInterval(tickT);
      const t = SC.fmtTime(eng.elapsed());
      $('#rc-time').textContent = t;
      $('#rc-pause').textContent = eng.paused ? '▶ 繼續' : '⏸ 暫停';
      SC.api('rec_state', { t: eng.elapsed(), paused: eng.paused, marks: eng.marks.length, mb: Math.round(eng.bytes / 1e6) }).catch(() => 0);
    }, 500);
  }
  R.pause = (on) => { if (!eng) return; eng.pause(on === undefined ? !eng.paused : on); if (SC.native && !eng.native) SC.native.cursor_pause?.(eng.paused); SC.toast(eng.paused ? '已暫停錄影' : '繼續錄影', 'ok'); };
  R.segment = () => { if (!eng) return; const m = eng.mark(); if (m) SC.toast('已分段（第 ' + (eng.marks.length + 1) + ' 段）', 'ok'); };
  $('#rc-seg').addEventListener('click', R.segment);
  $('#rc-pause').addEventListener('click', () => R.pause());
  $('#rc-stop').addEventListener('click', () => R.stop());
  $('#rc-vbg').addEventListener('click', () => { if (vb) SC.VBG.menu(vb); });
  R.stop = async function () {
    if (!eng || eng.stopping) return;
    eng.stopping = true;
    clearInterval(tickT);
    const b = SC.busy('結束錄影，正在儲存…');
    try {
      let cursor = null;
      if (SC.native && !SC.LOCAL) {
        SC.native.hotkeys_stop(); SC.native.bar_close(); SC.native.overlay_close();
        if (!eng.native) { const cr = await SC.native.cursor_stop(); cursor = mapCursor(cr); }
        SC.native.restore();
      }
      const dur = eng.elapsed();
      await eng.stop();
      b.set('整理錄影檔…');
      const res = await SC.recEnd(eng.sid, cursor, eng.marks, dur);
      const e2 = eng; eng = null;
      cleanupSetup();
      await R.addToProject(res, e2.marks, Object.assign({}, ctl, { kind: ctl.camMode ? 'camera' : 'screen' }));
    } catch (e) { SC.err(e); eng = null; SC.gotoHome(); } finally { b.close(); }
  };
  // 游標座標（整個桌面）→ 錄到的那個螢幕的座標
  function mapCursor(cr) {
    if (!cr || !cr.pts || !cr.pts.length || ctl.surface === 'window' || ctl.surface === 'browser') return null;
    const mons = cr.monitors || [];
    const m = mons.find((x) => x.w === ctl.srcW && x.h === ctl.srcH) || mons.find((x) => Math.abs(x.w / x.h - ctl.srcW / ctl.srcH) < 0.01 && x.primary) || null;
    if (!m) return null;
    const k = ctl.srcW / m.w;
    return { w: ctl.srcW, h: ctl.srcH, pts: cr.pts.map((p) => [p[0], Math.round((p[1] - m.x) * k), Math.round((p[2] - m.y) * k), p[3]]) };
  }
  // 錄好的片段放進教材（新教材或續錄）
  R.addToProject = async function (res, marks, info) {
    const tr = res.tracks || {};
    const main = tr.canvas || tr.screen || tr.cam;
    if (!main) throw new Error('沒有錄到任何畫面（可能錄影時間太短）');
    const clip = { id: SC.uid(), in: 0, out: main.dur || 0, dur: main.dur || 0, srcW: main.w || info.srcW, srcH: main.h || info.srcH, hasAudio: info.hasAudio !== false, vol: 1,
      crop: info.crop || null, cursor: res.cursor ? res.cursor.id : null, recordedAt: new Date().toISOString() };
    if (tr.canvas) clip.canvas = tr.canvas.id; else if (tr.screen) clip.screen = tr.screen.id;
    if (tr.cam) clip.cam = tr.cam.id;
    const addIndex = (data, t0) => {
      const ms = [{ t: 0, title: info.firstTitle || '' }].concat(marks || []);
      ms.forEach((m, i) => { if (m.t <= clip.out + 0.01) data.index.push({ id: SC.uid(), t: t0 + m.t, title: m.title || ('第 ' + (data.index.length + 1) + ' 段'), level: 0, slide: m.slide }); });
    };
    if (cfg.pid || info.pid) {
      const pid = info.pid || cfg.pid;
      cfg.pid = null;
      await SC.openProject(pid);
      const t0 = SC.totalDur();
      SC.edit(() => { S.data.clips.push(clip); addIndex(S.data, t0); if (info.slides && !S.data.slides) S.data.slides = info.slides; }, 'record');
      await SC.saveNow();
      SC.toast('新的錄影已接在最後面（' + SC.fmtTime(clip.out) + '）', 'ok');
      return pid;
    }
    const data = SC.newData({ slides: info.slides || null });
    if (info.camShape) data.camera.shape = info.camShape;
    if (info.camPos) data.camera.pos = info.camPos;
    data.clips.push(clip);
    addIndex(data, 0);
    const now = new Date();
    const name = info.name || ((info.kind === 'camera' ? '講師錄影 ' : info.kind === 'slides' ? '簡報錄影 ' : '螢幕錄影 ') + now.toLocaleDateString('zh-TW') + ' ' + now.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' }));
    const W = clip.crop ? clip.crop.w : clip.srcW, H = clip.crop ? clip.crop.h : clip.srcH;
    const pid = await SC.createProject(name, info.kind, data, Math.min(1920, W) || 1920, Math.round((Math.min(1920, W) || 1920) * (H / W) / 2) * 2 || 1080);
    await SC.openProject(pid);
    SC.toast('錄影完成！可以開始剪接、加索引、字幕與註解', 'ok');
    return pid;
  };

  // ================================================================ 電腦版：熱鍵與浮動工具列
  SC.on('native', (e) => {
    if (SC.Present && SC.Present.active()) return SC.Present.onNative(e);
    if (!eng) return;
    const k = e.type === 'hotkey' || e.type === 'bar' ? e.data : e.type;
    if (k === 'stop') R.stop();
    else if (k === 'pause') R.pause();
    else if (k === 'segment') R.segment();
    else if (k === 'pen' || k === 'board') { if (overlayOn) closeOverlay(); else openOverlay(k); }
    else if (k === 'overlay_close') closeOverlay();
  });
  let overlayOn = false;
  function closeOverlay() { overlayOn = false; if (SC.native) SC.native.overlay_close(); }
  async function openOverlay(mode) {
    if (!SC.native) return;
    overlayOn = true;
    if (mode === 'pen' && display) {
      // 目前畫面當底圖
      try {
        const v = $('#rs-screen-pv');
        const c = h('canvas', { width: v.videoWidth, height: v.videoHeight });
        c.getContext('2d').drawImage(v, 0, 0);
        await SC.api('frame_put', { img: c.toDataURL('image/jpeg', 0.85) });
      } catch (e) { /* 沒有底圖就用透明感的深色 */ }
    }
    if (eng && mode === 'board') eng.mark('白板');
    SC.native.overlay_open(SC.sid, mode, null);
  }
})();
