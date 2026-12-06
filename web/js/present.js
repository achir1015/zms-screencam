/* 簡報錄影：PowerPoint／PDF／圖片 → 一張張投影片 → 全螢幕放映，邊講邊錄。
 * 放映畫面是一張畫布（投影片＋筆跡＋雷射筆＋白板），錄的就是這張畫布；講師影像另外錄一軌。
 * 每換一張投影片自動建立一個索引（標題＝投影片標題），備忘稿顯示在下方只有自己看得到。 */
(function () {
  const SC = window.SC;
  const { $, $$, h } = SC;
  const S = SC.S;
  const P = (SC.Present = {});
  const cv = $('#pr-canvas'), ctx = cv.getContext('2d');
  let deck = null, idx = 0, imgs = [], ink = {}, tool = 'none', color = '#ff2d2d', board = false, boardInk = [];
  let eng = null, vb = null, camOut = null, cam = null, mic = null, laser = null, drawT = null, info = null, escAt = 0, pid = null;

  // ================================================================ 選簡報 → 轉成投影片
  P.chooseDeck = async function (forPid) {
    const fs = await SC.pickFiles('slides', false);
    if (!fs.length) return;
    return P.load(fs[0], null, forPid);
  };
  P.fromPath = (path, title) => P.load(path, title, null);
  P.load = async function (f, title, forPid) {
    const b = SC.busy('轉換投影片中…（PowerPoint 檔第一次可能要 10～30 秒）');
    try {
      let r;
      if (typeof f === 'string') r = await SC.api('slides_import', { path: f });
      else r = await SC.slidesUpload(f);
      if (r.pdf) {
        b.set('把 PDF 轉成投影片圖片…');
        r.slides = await pdfToSlides(r.pdf, r.slides || [], (i, n) => b.set('把 PDF 轉成投影片圖片… ' + i + '／' + n));
      }
      if (!r.slides.length) throw new Error('沒有任何投影片');
      b.close();
      deck = { name: title || r.name, slides: r.slides };
      return P.setup(forPid);
    } catch (e) {
      b.close(); console.error(e);
      await SC.dialog({ title: '簡報轉換失敗', body: h('p', {}, e.message || String(e)), buttons: [{ label: '確定', primary: true, value: true }] });
    }
  };
  SC.slidesUpload = SC.slidesUpload || (async (file) => SC.raw('slides_upload', file, { name: file.name }));
  async function pdfToSlides(pdfAsset, texts, onp) {
    const pdfjs = await import(new URL('lib/pdfjs/pdf.min.mjs', location.href).href);
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('lib/pdfjs/pdf.worker.min.mjs', location.href).href;
    const url = SC.mediaURL(pdfAsset.id || pdfAsset);
    const doc = await pdfjs.getDocument({ url, cMapUrl: new URL('lib/pdfjs/cmaps/', location.href).href, cMapPacked: true,
      standardFontDataUrl: new URL('lib/pdfjs/standard_fonts/', location.href).href }).promise;
    const out = [];
    for (let i = 1; i <= doc.numPages; i++) {
      onp && onp(i, doc.numPages);
      const page = await doc.getPage(i);
      const vp0 = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: 1920 / vp0.width });
      const c = document.createElement('canvas');
      c.width = Math.round(vp.width); c.height = Math.round(vp.height / 2) * 2;
      const cx = c.getContext('2d');
      cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: cx, viewport: vp }).promise;
      let title = (texts[i - 1] || {}).title || '';
      if (!title) {
        try { const tc = await page.getTextContent(); title = tc.items.map((x) => x.str).join(' ').trim().split(/\s{2,}|\n/)[0].slice(0, 60); } catch (e) { /* */ }
      }
      const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
      const a = await SC.upload(new File([blob], 'slide-' + String(i).padStart(3, '0') + '.png', { type: 'image/png' }), 'image');
      out.push({ img: a.id, title, notes: (texts[i - 1] || {}).notes || '' });
    }
    return out;
  }

  // ================================================================ 放映前設定
  P.setup = async function (forPid) {
    pid = forPid || null;
    const p = S.pref.rec || {};
    let devs = [];
    const nat = SC.Rec.isNative ? await SC.Rec.isNative() : false;
    if (nat) devs = (SC.Rec.nativeDevices || []).filter((d) => !d.screen && !(SC.webCam && d.type === 'video')).map((d) => ({ kind: d.type === 'video' ? 'videoinput' : 'audioinput', deviceId: String(d.index), label: d.name }))
      .concat(SC.webCam ? SC.Rec.webDevices.map((d) => ({ kind: 'videoinput', deviceId: d.deviceId, label: d.label })) : []);
    else try { const t = await navigator.mediaDevices.getUserMedia({ audio: true, video: true }).catch(() => navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null)); if (t) t.getTracks().forEach((x) => x.stop()); devs = await navigator.mediaDevices.enumerateDevices(); } catch (e) { /* */ }
    const camSel = h('select', { class: 'inp' }, h('option', { value: '' }, '（不錄講師影像）'), devs.filter((d) => d.kind === 'videoinput').map((d, i) => h('option', { value: d.deviceId }, d.label || '攝影機 ' + (i + 1))));
    const micSel = h('select', { class: 'inp' }, h('option', { value: '' }, '（不錄聲音）'), devs.filter((d) => d.kind === 'audioinput').map((d, i) => h('option', { value: d.deviceId }, d.label || '麥克風 ' + (i + 1))));
    const pick = (sel, v) => { sel.value = [...sel.options].some((o) => o.value === v) ? v : (sel.options[1] ? sel.options[1].value : ''); };
    pick(camSel, p.cam); pick(micSel, p.mic);
    const startSel = h('select', { class: 'inp' }, deck.slides.map((s, i) => h('option', { value: i }, (i + 1) + '. ' + (s.title || '（沒有標題）'))));
    const thumbs = h('div', { class: 'deck-thumbs' }, deck.slides.slice(0, 40).map((s, i) => h('img', { src: SC.mediaURL(s.img), title: (i + 1) + '. ' + s.title, onclick: () => { startSel.value = i; } })));
    const cd = h('input', { type: 'checkbox', checked: true });
    const penOn = h('input', { type: 'checkbox', checked: !!p.penOnStart });
    const ok = await SC.dialog({ title: '📊 簡報錄影：' + deck.name + '（' + deck.slides.length + ' 張）', width: '720px',
      body: h('div', {}, thumbs, h('label', { class: 'fld' }, '從第幾張開始', startSel), h('div', { class: 'row' }, h('label', { class: 'fld' }, '攝影機（講師影像）', camSel), h('label', { class: 'fld' }, '麥克風', micSel)),
        SC.VBG.field(), h('label', { class: 'inline' }, cd, '開始前倒數 3 秒'), h('label', { class: 'inline', style: { marginLeft: '16px' } }, penOn, '一開始就用畫筆'),
        h('p', { class: 'hint' }, '放映中：→／空白鍵 下一張、← 上一張、P 畫筆、H 螢光筆、L 雷射筆、E 橡皮擦、C 清除、W 白板、Esc 按兩次結束。換投影片會自動建立索引。')),
      buttons: [{ label: '取消', value: false }, { label: '● 開始放映並錄影', primary: true, value: true }] });
    if (!ok) { deck = null; return; }
    SC.savePref({ rec: Object.assign({}, S.pref.rec || {}, { cam: camSel.value, mic: micSel.value, penOnStart: penOn.checked }) });
    idx = +startSel.value;
    tool = penOn.checked ? 'pen' : 'none';
    return start(camSel.value, micSel.value, cd.checked);
  };

  // ================================================================ 放映與錄影
  P.active = () => !!eng;
  async function start(camId, micId, countdown) {
    const b = SC.busy('準備投影片…');
    try {
      imgs = await Promise.all(deck.slides.map((s) => new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = SC.mediaURL(s.img); })));
      const first = imgs.find(Boolean);
      const W = 1920, H = first ? Math.round(1920 * first.naturalHeight / first.naturalWidth / 2) * 2 : 1080;
      cv.width = W; cv.height = H;
      ink = {}; boardInk = []; board = false;
      if (camId && (!SC.nativeRecorder || SC.webCam)) cam = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: camId }, width: { ideal: 1280 }, height: { ideal: 720 } } }).catch(() => null);
      if (cam) { const r = await SC.VBG.wrap(cam, true); vb = r.ctl; camOut = r.stream; } else camOut = null;
      if (micId && !SC.nativeRecorder) mic = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: micId }, noiseSuppression: true, echoCancellation: true, autoGainControl: true } }).catch(() => null);
      b.close();
    } catch (e) { b.close(); throw e; }
    SC.screen('present');
    $('#pr-cam').srcObject = camOut; $('#pr-cam').classList.toggle('hidden', !camOut); if (camOut) $('#pr-cam').play().catch(() => 0);
    $('#pr-vbg').classList.toggle('hidden', !vb);
    try { await document.documentElement.requestFullscreen(); } catch (e) { SC.native && SC.native.toggle_fullscreen(); }
    setTool(tool);
    draw();
    if (countdown) await SC.Rec.countdown(3);
    const stream = cv.captureStream(30);
    const main = new MediaStream([...stream.getVideoTracks(), ...SC.Rec.mixAudio([mic])]);
    eng = SC.Rec.Engine({ main, cam: camOut ? new MediaStream(camOut.getVideoTracks()) : null, mainTrack: 'canvas', quality: (S.pref.rec || {}).q || 'mid' });
    info = { srcW: cv.width, srcH: cv.height, hasAudio: !!mic || (SC.nativeRecorder && !!micId), firstTitle: title(idx), firstSlide: idx };
    await eng.start();
    const natCam = SC.nativeRecorder && !SC.webCam && camId;   // Mac：網頁開不了攝影機時才由電腦端錄
    if (SC.nativeRecorder && (natCam || micId)) {          // Mac：麥克風（與攝影機）由電腦端錄，結束時合併
      try { await SC.native.nrec_start(eng.sid, { mode: 'slides', cam: natCam ? +camId : null, mic: micId === '' ? null : +micId }); } catch (e) { SC.err(e); }
      const p0 = eng.pause.bind(eng);
      eng.pause = (on) => { p0(on); SC.native.nrec_pause(on); };
    }
    if (SC.native && !SC.LOCAL) SC.native.hotkeys_start();
    clearInterval(drawT);
    drawT = setInterval(() => { draw(); $('#pr-rec').textContent = (eng.paused ? '⏸ ' : '● ') + SC.fmtTime(eng.elapsed()); }, 1000 / 15);
    showPage();
  }
  const title = (i) => (deck.slides[i] && deck.slides[i].title) || ('投影片 ' + (i + 1));
  function showPage() {
    $('#pr-page').textContent = (board ? '白板・' : '') + (idx + 1) + ' / ' + deck.slides.length;
    $('#pr-notes').textContent = (deck.slides[idx] && deck.slides[idx].notes) || '';
    $('#pr-notes').style.display = $('#pr-notes').textContent ? '' : 'none';
  }
  function go(n) {
    if (!deck) return;
    n = Math.max(0, Math.min(deck.slides.length - 1, n));
    if (n === idx && !board) return;
    board = false;
    idx = n;
    if (eng) { const m = eng.mark(title(idx)); if (m) m.slide = idx; }
    draw(); showPage();
  }
  function draw() {
    if (!deck) return;
    const W = cv.width, H = cv.height;
    ctx.fillStyle = board ? '#ffffff' : '#000';
    ctx.fillRect(0, 0, W, H);
    const im = imgs[idx];
    if (!board && im) {
      const k = Math.min(W / im.naturalWidth, H / im.naturalHeight);
      const w = im.naturalWidth * k, hh = im.naturalHeight * k;
      ctx.drawImage(im, (W - w) / 2, (H - hh) / 2, w, hh);
    }
    for (const st of (board ? boardInk : (ink[idx] || []))) stroke(st);
    if (laser && performance.now() - laser.at < 1500) {
      const g = ctx.createRadialGradient(laser.x, laser.y, 0, laser.x, laser.y, 22);
      g.addColorStop(0, 'rgba(255,40,40,1)'); g.addColorStop(0.35, 'rgba(255,40,40,.9)'); g.addColorStop(1, 'rgba(255,40,40,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(laser.x, laser.y, 22, 0, Math.PI * 2); ctx.fill();
    }
  }
  function stroke(st) {
    if (st.pts.length < 1) return;
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = st.color; ctx.lineWidth = st.w;
    ctx.globalAlpha = st.hl ? 0.38 : 1;
    if (st.hl) ctx.globalCompositeOperation = 'multiply';
    ctx.beginPath();
    ctx.moveTo(st.pts[0][0], st.pts[0][1]);
    for (let i = 1; i < st.pts.length - 1; i++) {
      const [x0, y0] = st.pts[i], [x1, y1] = st.pts[i + 1];
      ctx.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
    }
    const last = st.pts[st.pts.length - 1];
    ctx.lineTo(last[0], last[1]);
    if (st.pts.length === 1) { ctx.lineTo(last[0] + 0.1, last[1]); }
    ctx.stroke();
    ctx.restore();
  }
  // 滑鼠／觸控畫筆（座標換算成畫布像素）
  function pos(e) {
    const r = cv.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width * cv.width, (e.clientY - r.top) / r.height * cv.height];
  }
  let cur = null;
  cv.addEventListener('pointerdown', (e) => {
    if (tool === 'none') { if (e.button === 0) go(idx + 1); return; }
    cv.setPointerCapture(e.pointerId);
    const p = pos(e);
    if (tool === 'laser') { laser = { x: p[0], y: p[1], at: performance.now() }; draw(); return; }
    const list = board ? boardInk : (ink[idx] = ink[idx] || []);
    if (tool === 'eraser') { erase(list, p); cur = { erase: true, list }; return; }
    cur = { pts: [p], color: tool === 'hl' ? '#ffe600' : color, w: tool === 'hl' ? 28 : 5, hl: tool === 'hl' };
    list.push(cur);
    draw();
  });
  cv.addEventListener('pointermove', (e) => {
    const p = pos(e);
    if (tool === 'laser') { laser = { x: p[0], y: p[1], at: performance.now() }; return; }
    if (!cur) return;
    if (cur.erase) return erase(cur.list, p);
    cur.pts.push(p);
    draw();
  });
  cv.addEventListener('pointerup', () => { cur = null; });
  cv.addEventListener('contextmenu', (e) => { e.preventDefault(); go(idx - 1); });
  function erase(list, p) {
    for (let i = list.length - 1; i >= 0; i--) if (list[i].pts.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 24)) list.splice(i, 1);
    draw();
  }
  function setTool(t) {
    tool = t;
    $$('#pr-bar [data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
    cv.style.cursor = t === 'none' ? 'default' : t === 'laser' ? 'none' : 'crosshair';
  }
  $$('#pr-bar [data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
  $('#pr-color').addEventListener('input', (e) => { color = e.target.value; if (tool !== 'pen') setTool('pen'); });
  $('#pr-prev').addEventListener('click', () => go(idx - 1));
  $('#pr-next').addEventListener('click', () => go(idx + 1));
  $('#pr-clear').addEventListener('click', clearInk);
  $('#pr-board').addEventListener('click', toggleBoard);
  $('#pr-pause').addEventListener('click', () => { if (eng) { eng.pause(!eng.paused); $('#pr-pause').textContent = eng.paused ? '▶' : '⏸'; } });
  $('#pr-stop').addEventListener('click', () => stop());
  // 放映中換虛擬背景（錄影不中斷）
  async function vbgMenu() { if (vb && eng) await SC.VBG.menu(vb); }
  $('#pr-vbg').addEventListener('click', vbgMenu);
  function clearInk() { if (board) boardInk = []; else ink[idx] = []; draw(); }
  function toggleBoard() {
    board = !board;
    if (board) { boardInk = []; if (eng) eng.mark('白板'); if (tool === 'none') setTool('pen'); }
    else if (eng) { const m = eng.mark(title(idx)); if (m) m.slide = idx; }
    draw(); showPage();
  }
  document.addEventListener('keydown', (e) => {
    if (SC.curScreen() !== 'present' || !eng) return;
    const k = e.key;
    if (['ArrowRight', 'PageDown', ' ', 'Enter', 'ArrowDown'].includes(k)) { e.preventDefault(); go(idx + 1); }
    else if (['ArrowLeft', 'PageUp', 'Backspace', 'ArrowUp'].includes(k)) { e.preventDefault(); go(idx - 1); }
    else if (k === 'Home') go(0);
    else if (k === 'End') go(deck.slides.length - 1);
    else if (/^[pP]$/.test(k)) setTool('pen');
    else if (/^[hH]$/.test(k)) setTool('hl');
    else if (/^[lL]$/.test(k)) setTool('laser');
    else if (/^[eE]$/.test(k)) setTool('eraser');
    else if (/^[cC]$/.test(k)) clearInk();
    else if (/^[wW]$/.test(k)) toggleBoard();
    else if (/^[bB]$/.test(k)) vbgMenu();
    else if (k === 'F12' && e.ctrlKey) { e.preventDefault(); $('#pr-pause').click(); }
    else if (k === 'F12') { e.preventDefault(); stop(); }
    else if (k === 'Escape') {
      e.preventDefault();
      if (tool !== 'none') { setTool('none'); return; }
      if (performance.now() - escAt < 1500) stop(); else { escAt = performance.now(); SC.toast('再按一次 Esc 結束錄影', 'ok'); }
    }
  });
  // 電腦版全域熱鍵（PowerPoint 那種放映時也能用）
  P.onNative = function (e) {
    const k = e.type === 'hotkey' ? e.data : '';
    if (k === 'stop') stop();
    else if (k === 'pause') $('#pr-pause').click();
    else if (k === 'segment') { if (eng) eng.mark(); }
    else if (k === 'pen') setTool(tool === 'pen' ? 'none' : 'pen');
    else if (k === 'board') toggleBoard();
  };

  async function stop() {
    if (!eng || eng.stopping) return;
    eng.stopping = true;
    clearInterval(drawT);
    const b = SC.busy('結束錄影，正在儲存…');
    try {
      if (SC.native && !SC.LOCAL) SC.native.hotkeys_stop();
      if (document.fullscreenElement) document.exitFullscreen().catch(() => 0);
      const dur = eng.elapsed();
      await eng.stop();
      if (SC.nativeRecorder) await SC.native.nrec_stop();
      const res = await SC.recEnd(eng.sid, null, eng.marks, dur);
      const marks = eng.marks;
      eng = null;
      if (vb) vb.stop();
      for (const s of [cam, mic]) if (s) s.getTracks().forEach((t) => t.stop());
      cam = mic = vb = camOut = null;
      const slides = { deck: deck.slides };
      await SC.Rec.addToProject(res, marks, Object.assign({}, info, { kind: 'slides', name: deck.name, slides, pid }));
      deck = null;
    } catch (e) { eng = null; if (vb) vb.stop(); vb = camOut = null; SC.err(e); SC.gotoHome(); } finally { b.close(); }
  }

  // 續錄（簡報教材）：用同一份投影片接著講
  P.resume = async function (projPid, data) {
    if (!data.slides || !data.slides.deck) return P.chooseDeck(projPid);
    deck = { name: S.proj.name, slides: data.slides.deck };
    return P.setup(projPid);
  };
})();
