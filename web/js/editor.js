/* 編輯器：時間軸（錄影片段依序接起來）、即時合成預覽（畫面＋游標效果＋局部放大＋註解＋講師影像＋字幕）、
 * 索引（段落）、切開／刪除區間／移動段落、註解與測驗、講師影像與游標設定、屬性面板。 */
(function () {
  const SC = window.SC;
  const { $, $$, h } = SC;
  const S = SC.S;
  const N = SC.Notes;
  const E = (SC.Ed = { T: 0, playing: false, mk: { a: null, b: null }, pps: 40, scroll: 0 });
  const cv = $('#ed-canvas'), ctx = cv.getContext('2d');
  const stage = $('#ed-stage');
  let W = 1920, H = 1080, dirty = true, imgs = {}, curs = {}, vids = {}, active = null, camV = null, bgmA = null, lastQuiz = -1;

  // ================================================================ 時間軸換算
  E.W = () => W; E.H = () => H;
  E.clips = () => (S.data ? S.data.clips : []);
  E.starts = () => { let t = 0; return E.clips().map((c) => { const s = t; t += Math.max(0, c.out - c.in); return s; }); };
  E.total = () => SC.totalDur();
  E.clipAt = function (T) {
    const cs = E.clips(), st = E.starts();
    for (let k = 0; k < cs.length; k++) { const d = cs[k].out - cs[k].in; if (T < st[k] + d - 1e-6 || k === cs.length - 1) return { k, c: cs[k], start: st[k], local: cs[k].in + Math.max(0, Math.min(d, T - st[k])) }; }
    return null;
  };
  const mainOf = (c) => c.canvas || c.screen || c.cam;
  const camOf = (c) => (c.canvas || c.screen) ? c.cam : null;
  function vid(id) {
    if (!id) return null;
    if (vids[id]) return vids[id];
    const v = h('video', { preload: 'auto', playsinline: true, class: 'pool' });
    v.src = SC.mediaURL(id);
    v.addEventListener('seeked', () => { dirty = true; });
    v.addEventListener('loadeddata', () => { dirty = true; });
    // iPhone／iPad（WebKit）：沒有播放過的影片不會解出畫面 → 靜音播一下再停，預覽才看得到
    const prime = () => {
      if (v.readyState >= 2 || E.playing || v._priming) return;
      v._priming = true;
      const m = v.muted; v.muted = true;
      v.play().then(() => { if (!E.playing || (active && active.v !== v)) v.pause(); v.muted = m; v._priming = false; dirty = true; }).catch(() => { v.muted = m; v._priming = false; });
    };
    v.addEventListener('loadedmetadata', prime);
    v.addEventListener('seeked', () => setTimeout(prime, 150));
    document.body.append(v);
    return (vids[id] = v);
  }
  // 線上版匯出要接聲音：時間軸用到的所有影音元素（主畫面、講師、背景音樂）
  E.mediaElements = function () {
    const out = [];
    for (const c of E.clips()) { const m = vid(mainOf(c)); if (m && !out.includes(m)) out.push(m); }
    if (bgmA) out.push(bgmA);
    return out;
  };
  function clearPool() { for (const v of Object.values(vids)) { v.pause(); v.removeAttribute('src'); v.load(); v.remove(); } vids = {}; active = null; camV = null; }

  // ================================================================ 開啟／關閉
  SC.on('open', async (p) => {
    clearPool(); curs = {}; imgs = {};
    W = p.width || 1920; H = p.height || 1080;
    cv.width = W; cv.height = H;
    E.T = 0; E.playing = false; E.mk = { a: null, b: null }; S.sel = null;
    E.pps = Math.max(2, Math.min(80, 900 / Math.max(10, E.total())));
    E.scroll = 0;
    $('#ed-empty').style.display = E.clips().length ? 'none' : '';
    $('#ed-export').disabled = !SC.can('OUT', 1);
    loadAux();
    layout();
    E.seek(0);
    SC.Side.tab('insert');
    refreshAll();
    if (!S.data.thumb && E.clips().length) setTimeout(() => E.makeThumb(true), 1500);
  });
  SC.on('close', () => { E.pause(); clearPool(); if (bgmA) { bgmA.pause(); bgmA = null; } });
  SC.on('data', (what) => {
    $('#ed-empty').style.display = E.clips().length ? 'none' : '';
    if (what === 'undo' || what === 'record' || what === 'clips') { loadAux(); E.seek(Math.min(E.T, E.total())); }
    if (what === 'bgm') loadBgm();
    refreshAll();
  });
  function loadAux() {
    for (const c of E.clips()) {
      if (c.cursor && !curs[c.cursor]) {
        curs[c.cursor] = { pts: [] };
        fetch(SC.mediaURL(c.cursor)).then((r) => r.json()).then((j) => { curs[c.cursor] = j; dirty = true; }).catch(() => 0);
      }
    }
    for (const n of S.data.notes) if (n.img && !imgs[n.img]) { const im = new Image(); im.onload = () => (dirty = true); im.src = SC.mediaURL(n.img); imgs[n.img] = im; }
    loadBgm();
  }
  function loadBgm() {
    const b = S.data.bgm;
    if (bgmA && (!b || bgmA.dataset.id !== String(b.asset))) { bgmA.pause(); bgmA = null; }
    if (b && b.asset && !bgmA) { bgmA = new Audio(SC.mediaURL(b.asset)); bgmA.dataset.id = String(b.asset); bgmA.loop = b.loop !== false; }
    if (bgmA) bgmA.volume = Math.min(1, +b.vol || 0.2);
  }
  function refreshAll() { dirty = true; E.renderIndex(); E.drawTimeline(); SC.Props.render(); SC.emit('edrefresh'); }
  E.refresh = refreshAll;

  // ================================================================ 版面
  let view = { x: 0, y: 0, w: 1, h: 1, k: 1 };
  function layout() {
    const r = SC.rect(stage);
    const k = Math.min(r.width / W, r.height / H);
    view = { w: Math.floor(W * k), h: Math.floor(H * k), k };
    view.x = Math.floor((r.width - view.w) / 2); view.y = Math.floor((r.height - view.h) / 2);
    for (const el of [cv, $('#ed-subs'), $('#ed-handles')]) Object.assign(el.style, { left: view.x + 'px', top: view.y + 'px', width: view.w + 'px', height: view.h + 'px' });
    SC.emit('stagelayout', view);
    dirty = true; E.drawTimeline(); drawHandles();
  }
  new ResizeObserver(layout).observe(stage);
  new ResizeObserver(() => E.drawTimeline()).observe($('#timeline'));
  E.view = () => view;
  E.toProj = (e) => { const r = SC.rect(cv); return [(SC.cx(e) - r.left) / r.width * W, (SC.cy(e) - r.top) / r.height * H]; };

  // ================================================================ 播放
  function activate(T, play) {
    const a = E.clipAt(T);
    if (!a) return null;
    const mv = vid(mainOf(a.c)), cvid = vid(camOf(a.c));
    if (active && active.v !== mv) active.v.pause();
    if (camV && camV !== cvid) camV.pause();
    active = { v: mv, k: a.k, c: a.c, start: a.start };
    camV = cvid;
    mv.muted = false;
    mv.volume = Math.min(1, (a.c.vol === undefined ? 1 : a.c.vol) * +$('#tp-vol').value);
    if (Math.abs(mv.currentTime - a.local) > 0.05) mv.currentTime = a.local;
    if (cvid) { cvid.muted = true; const ct = a.local + (a.c.camOffset || 0); if (Math.abs(cvid.currentTime - ct) > 0.08) cvid.currentTime = ct; }
    if (play) { mv.play().catch(() => 0); if (cvid) cvid.play().catch(() => 0); }
    return a;
  }
  E.seek = function (T) {
    T = Math.max(0, Math.min(E.total(), T));
    E.T = T;
    lastQuiz = -1;
    activate(T, E.playing);
    if (bgmA && bgmA.duration) bgmA.currentTime = T % bgmA.duration;
    dirty = true;
    SC.emit('time', T);
    E.drawTimeline();
    E.highlightIndex();
  };
  E.play = function () {
    if (!E.clips().length) return;
    if (E.T >= E.total() - 0.05) E.T = 0;
    E.playing = true;
    activate(E.T, true);
    if (bgmA) { if (bgmA.duration) bgmA.currentTime = E.T % bgmA.duration; bgmA.play().catch(() => 0); }
    $('#tp-play').textContent = '⏸';
    SC.emit('play', true);
  };
  E.pause = function () {
    E.playing = false;
    if (active) active.v.pause();
    if (camV) camV.pause();
    if (bgmA) bgmA.pause();
    $('#tp-play').textContent = '▶';
    SC.emit('play', false);
  };
  E.toggle = () => (E.playing ? E.pause() : E.play());
  (function loop() {
    if (E.playing && active) {
      const v = active.v, c = active.c;
      let T = active.start + (v.currentTime - c.in);
      if (v.currentTime >= c.out - 0.02 || (v.ended && !v.seeking && v.currentTime >= c.out - 0.5)) {
        const next = E.clips()[active.k + 1];
        if (next) { T = active.start + (c.out - c.in); E.T = T + 0.001; activate(E.T, true); }
        else { E.T = E.total(); E.pause(); }
      } else E.T = Math.max(0, T);
      if (camV && Math.abs(camV.currentTime - (v.currentTime + (c.camOffset || 0))) > 0.25) camV.currentTime = v.currentTime + (c.camOffset || 0);
      // 測驗：播放到題目的時間就暫停
      const qz = E.exporting ? null : (S.data.quizzes || []).find((q) => q.t <= E.T && q.t > E.T - 0.3 && q.id !== lastQuiz);
      if (qz) { lastQuiz = qz.id; E.pause(); SC.Props.showQuiz(qz); }
      dirty = true;
      SC.emit('time', E.T);
      E.drawTimeline();
      E.highlightIndex();
    }
    if (dirty) { dirty = false; render(); }
    requestAnimationFrame(loop);
  })();
  E.invalidate = () => { dirty = true; };

  // ================================================================ 合成預覽
  function zoomAt(T) {
    for (const z of S.data.zooms || []) {
      if (T < z.t0 || T > z.t1) continue;
      const e = Math.min(+z.ease || 0.5, (z.t1 - z.t0) / 2);
      const p = Math.max(0, Math.min(1, Math.min((T - z.t0) / e, (z.t1 - T) / e)));
      const zz = Math.max(1, Math.min(W / Math.max(16, z.w), H / Math.max(16, z.h)));
      const k = 1 + (zz - 1) * p;
      const cx = z.x + z.w / 2, cy = z.y + z.h / 2;
      const vw = W / k, vh = H / k;
      return { k, x: Math.max(0, Math.min(W - vw, cx - vw / 2)), y: Math.max(0, Math.min(H - vh, cy - vh / 2)) };
    }
    return null;
  }
  function fit(sw, sh) { const k = Math.min(W / sw, H / sh); const w = sw * k, hh = sh * k; return { w, h: hh, x: (W - w) / 2, y: (H - hh) / 2, k }; }
  function render() {
    const T = E.T;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
    const a = E.clipAt(T);
    if (!a) return;
    const c = a.c, v = vid(mainOf(c));
    const z = zoomAt(T);
    if (z) ctx.setTransform(z.k, 0, 0, z.k, -z.x * z.k, -z.y * z.k);
    const cr = c.crop || { x: 0, y: 0, w: c.srcW || v.videoWidth || W, h: c.srcH || v.videoHeight || H };
    const f = fit(cr.w, cr.h);
    if (v.readyState >= 2) {
      const sx = (v.videoWidth || cr.w) / (c.srcW || v.videoWidth || cr.w);
      ctx.drawImage(v, cr.x * sx, cr.y * sx, cr.w * sx, cr.h * sx, f.x, f.y, f.w, f.h);
    }
    drawCursor(c, a.local, cr, f);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // 註解（馬賽克、聚光燈以目前畫面為底）
    for (const n of S.data.notes) {
      if (T < n.t0 || T > n.t1) continue;
      const st = N.animState(n, T, W, H);
      ctx.save();
      ctx.globalAlpha = st.a;
      if (st.s !== 1) { const bb = N.bbox(n); const cx = bb.x + bb.w / 2, cy = bb.y + bb.h / 2; ctx.translate(cx, cy); ctx.scale(st.s, st.s); ctx.translate(-cx, -cy); }
      ctx.translate(st.dx, st.dy);
      N.draw(ctx, n, { src: n.type === 'mosaic' ? cv : null, imgs, W, H, editing: true });
      ctx.restore();
    }
    // 講師影像
    const cam = S.data.camera || {};
    const cvv = vid(camOf(c));
    if (cvv && cam.show !== false && cvv.readyState >= 2) {
      const cw = Math.round(W * (cam.size || 0.24) / 2) * 2, ch = cam.shape === 'circle' ? cw : Math.round(cw * 3 / 4 / 2) * 2;
      const m = cam.margin === undefined ? 24 : cam.margin;
      const p = E.camPos(cw, ch, m);
      ctx.save();
      ctx.beginPath();
      if (cam.shape === 'circle') ctx.arc(p.x + cw / 2, p.y + ch / 2, cw / 2, 0, Math.PI * 2);
      else { const r = 14; ctx.moveTo(p.x + r, p.y); ctx.arcTo(p.x + cw, p.y, p.x + cw, p.y + ch, r); ctx.arcTo(p.x + cw, p.y + ch, p.x, p.y + ch, r); ctx.arcTo(p.x, p.y + ch, p.x, p.y, r); ctx.arcTo(p.x, p.y, p.x + cw, p.y, r); }
      ctx.clip();
      const vw = cvv.videoWidth, vh = cvv.videoHeight;
      const k = Math.max(cw / vw, ch / vh);
      const sw = cw / k, sh = ch / k;
      ctx.drawImage(cvv, (vw - sw) / 2, (vh - sh) / 2, sw, sh, p.x, p.y, cw, ch);
      ctx.restore();
    }
    SC.emit('rendered', T);
  }
  E.camPos = function (cw, ch, m) {
    const cam = S.data.camera || {};
    if (cam.x !== undefined && cam.x !== null && cam.y !== undefined && cam.y !== null) return { x: cam.x, y: cam.y };
    const pos = cam.pos || 'br';
    return { x: pos.includes('l') ? m : W - cw - m, y: pos.includes('t') ? m : H - ch - m };
  };
  // 游標效果（和匯出的 ASS 畫法相同）
  function drawCursor(c, local, cr, f) {
    const opt = S.data.cursor || {};
    if (!c.cursor || !(opt.halo || opt.click || opt.big)) return;
    const tr = curs[c.cursor];
    if (!tr || !tr.pts || !tr.pts.length) return;
    const ms = local * 1000, pts = tr.pts;
    let lo = 0, hi = pts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (pts[mid][0] <= ms) lo = mid; else hi = mid - 1; }
    const p = pts[lo];
    if (!p || p[0] > ms + 200) return;
    const kx = (c.srcW || tr.w) / (tr.w || c.srcW), sc = f.w / cr.w;
    const X = (x) => (x * kx - cr.x) * sc + f.x, Y = (y) => (y * kx - cr.y) * sc + f.y;
    const x = X(p[1]), y = Y(p[2]);
    if (opt.halo) { ctx.fillStyle = 'rgba(255,240,64,.47)'; ctx.beginPath(); ctx.arc(x, y, opt.haloSize || 34, 0, Math.PI * 2); ctx.fill(); }
    if (opt.click) {
      for (let i = lo; i >= 0 && pts[i][0] > ms - 450; i--) {
        if (pts[i][3] && !(i > 0 && pts[i - 1][3])) {
          const q = (ms - pts[i][0]) / 450, r = 12 + 52 * q;
          ctx.strokeStyle = 'rgba(240,48,48,' + (1 - q) + ')'; ctx.lineWidth = 6;
          ctx.beginPath(); ctx.arc(X(pts[i][1]), Y(pts[i][2]), r, 0, Math.PI * 2); ctx.stroke();
          break;
        }
      }
    }
    if (opt.big) {
      ctx.save(); ctx.translate(x, y);
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, 46); ctx.lineTo(11, 35); ctx.lineTo(20, 56); ctx.lineTo(28, 52); ctx.lineTo(19, 32); ctx.lineTo(34, 32); ctx.closePath();
      ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = '#000'; ctx.stroke(); ctx.restore();
    }
  }
  // 目前畫面存成縮圖
  E.makeThumb = async function (silent) {
    if (!S.proj || !S.proj.editable) return;
    await new Promise((r) => setTimeout(r, 300));
    const c = h('canvas', { width: 480, height: Math.round(480 * H / W) });
    c.getContext('2d').drawImage(cv, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
    if (!blob || blob.size < 2000) return;
    try {
      const a = await SC.upload(new File([blob], 'thumb.jpg', { type: 'image/jpeg' }), 'image');
      SC.edit(() => { S.data.thumb = a.id; }, 'thumb');
      if (!silent) SC.toast('已設定縮圖', 'ok');
    } catch (e) { if (!silent) SC.err(e); }
  };

  // ================================================================ 剪接
  function shiftItems(fn, rangeA, rangeB) {
    // fn(t) → 新時間或 null（刪除）
    const d = S.data;
    d.index = d.index.map((x) => { const t = fn(x.t); return t === null ? null : Object.assign(x, { t }); }).filter(Boolean);
    for (const key of ['notes', 'zooms']) d[key] = (d[key] || []).map((x) => { const a = fn(x.t0), b = fn(x.t1); if (a === null && b === null) return null; const t0 = a === null ? rangeA : a, t1 = b === null ? rangeA : b; if (t1 - t0 < 0.1) return null; return Object.assign(x, { t0, t1 }); }).filter(Boolean);
    d.quizzes = (d.quizzes || []).map((x) => { const t = fn(x.t); return t === null ? null : Object.assign(x, { t }); }).filter(Boolean);
    d.subs.lines = (d.subs.lines || []).map((x) => {
      const a = fn(x.t0), b = fn(x.t1);
      if (a === null && b === null) return null;
      const t0 = a === null ? rangeA : a, t1 = b === null ? rangeA : b;
      if (t1 - t0 < 0.2) return null;
      if (x.syls) { const off = t0 - x.t0; if (a !== null && b !== null && Math.abs((t1 - t0) - (x.t1 - x.t0)) < 0.01) x.syls = x.syls.map((s) => ({ t0: s.t0 + off, t1: s.t1 + off, text: s.text })); else delete x.syls; }
      return Object.assign(x, { t0, t1 });
    }).filter(Boolean);
    void rangeB;
  }
  // 確保 t 是片段分界，回傳分界的片段序號
  function splitAt(t) {
    const cs = S.data.clips, st = E.starts();
    for (let k = 0; k < cs.length; k++) {
      const d = cs[k].out - cs[k].in;
      if (Math.abs(t - st[k]) < 0.02) return k;
      if (t > st[k] && t < st[k] + d - 0.02) {
        const c = cs[k], at = c.in + (t - st[k]);
        const c2 = Object.assign({}, c, { id: SC.uid(), in: at });
        c.out = at;
        cs.splice(k + 1, 0, c2);
        return k + 1;
      }
    }
    return cs.length;
  }
  E.split = function () {
    if (!E.clips().length) return;
    SC.edit(() => { splitAt(E.T); }, 'clips');
    SC.toast('已在 ' + SC.fmtTime(E.T, true) + ' 切開', 'ok');
  };
  E.deleteRange = function (a, b) {
    if (b - a < 0.05) return SC.toast('請先用 ⟦ ⟧ 設定要刪除的起點和終點', 'err');
    if (a <= 0.01 && b >= E.total() - 0.01) return SC.toast('不能把整份教材都刪掉', 'err');
    SC.edit(() => {
      const ka = splitAt(a), kb = splitAt(b);
      S.data.clips.splice(ka, kb - ka);
      const dt = b - a;
      shiftItems((t) => (t < a ? t : t >= b ? t - dt : null), a, b);
      if (!S.data.index.length || S.data.index[0].t > 0.01) S.data.index.unshift({ id: SC.uid(), t: 0, title: S.proj.name, level: 0 });
    }, 'clips');
    E.mk = { a: null, b: null };
    E.seek(a);
    SC.toast('已刪除 ' + (b - a).toFixed(1) + ' 秒', 'ok');
  };
  // 段落 i 和下一段（dir=1）或上一段（dir=-1）互換位置（影片、註解、字幕一起搬）
  E.moveSegment = function (i, dir) {
    const ix = sortedIndex();
    const j = i + dir;
    if (j < 0 || j >= ix.length) return;
    const A = Math.min(i, j), B = Math.max(i, j);
    const a0 = ix[A].t, a1 = ix[B].t, b1 = B + 1 < ix.length ? ix[B + 1].t : E.total();
    if (a1 - a0 < 0.05 || b1 - a1 < 0.05) return;
    SC.edit(() => {
      const k0 = splitAt(a0), k1 = splitAt(a1), k2 = splitAt(b1);
      const cs = S.data.clips;
      const pa = cs.slice(k0, k1), pb = cs.slice(k1, k2);
      cs.splice(k0, k2 - k0, ...pb, ...pa);
      const la = a1 - a0, lb = b1 - a1;
      const ida = ix[A].id, idb = ix[B].id;
      shiftItems((t) => (t >= a0 && t < a1 ? t + lb : t >= a1 && t < b1 ? t - la : t), a0, b1);
      // 段落起點：B 段現在從 a0 開始、A 段從 a0+lb 開始
      for (const x of S.data.index) { if (x.id === idb) x.t = a0; if (x.id === ida) x.t = a0 + lb; }
    }, 'clips');
    S.sel = { type: 'index', id: sortedIndex()[j].id };
    refreshAll();
  };
  const sortedIndex = () => S.data.index.slice().sort((a, b) => a.t - b.t);
  E.sortedIndex = sortedIndex;

  // ================================================================ 索引（左邊）
  E.renderIndex = function () {
    const box = $('#ix-list');
    box.innerHTML = '';
    if (!S.data) return;
    const ix = sortedIndex(), tot = E.total();
    ix.forEach((x, i) => {
      const len = (i + 1 < ix.length ? ix[i + 1].t : tot) - x.t;
      const sel = S.sel && S.sel.type === 'index' && S.sel.id === x.id;
      const inp = h('input', { class: 'ix-title', value: x.title, readonly: true, title: '連點兩下改標題',
        ondblclick: (e) => { e.target.readOnly = false; e.target.select(); },
        onblur: (e) => { e.target.readOnly = true; if (e.target.value !== x.title) SC.edit(() => { x.title = e.target.value.trim() || x.title; }, 'index'); },
        onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { e.target.value = x.title; e.target.blur(); } } });
      box.append(h('div', { class: 'ix-it' + (sel ? ' sel' : ''), 'data-id': x.id, style: { paddingLeft: (6 + (x.level || 0) * 16) + 'px' },
        onclick: () => { S.sel = { type: 'index', id: x.id }; E.seek(x.t + 0.001); refreshSel(); } },
        h('span', { class: 'ix-n' }, (x.level ? '・' : (ix.filter((y, k) => k <= i && !y.level).length + '.'))), inp,
        h('span', { class: 'ix-t' }, SC.fmtTime(x.t) + '　' + SC.fmtTime(len))));
    });
    E.highlightIndex();
  };
  E.highlightIndex = function () {
    if (!S.data) return;
    const ix = sortedIndex();
    let cur = null;
    for (const x of ix) if (x.t <= E.T + 0.01) cur = x;
    $$('#ix-list .ix-it').forEach((el) => el.classList.toggle('cur', !!cur && el.dataset.id === cur.id));
  };
  function refreshSel() { E.renderIndex(); E.drawTimeline(); SC.Props.render(); drawHandles(); }
  E.refreshSel = refreshSel;
  E.addIndex = function (title) {
    const t = +E.T.toFixed(2);
    if (S.data.index.some((x) => Math.abs(x.t - t) < 0.3)) return SC.toast('這個時間已經有索引了', 'err');
    const x = { id: SC.uid(), t, title: title || ('第 ' + (S.data.index.length + 1) + ' 段'), level: 0 };
    SC.edit(() => S.data.index.push(x), 'index');
    S.sel = { type: 'index', id: x.id };
    refreshSel();
    setTimeout(() => { const el = $('#ix-list [data-id="' + x.id + '"] .ix-title'); if (el) { el.readOnly = false; el.select(); } }, 50);
  };
  const selIndex = () => (S.sel && S.sel.type === 'index') ? S.data.index.find((x) => x.id === S.sel.id) : null;
  $('#ix-add').addEventListener('click', () => E.addIndex());
  $('#ix-del').addEventListener('click', () => { const x = selIndex(); if (!x) return SC.toast('先在左邊點一個索引', 'err'); SC.edit(() => { S.data.index = S.data.index.filter((y) => y !== x); }, 'index'); S.sel = null; refreshSel(); });
  $('#ix-in').addEventListener('click', () => { const x = selIndex(); if (x) SC.edit(() => { x.level = Math.min(3, (x.level || 0) + 1); }, 'index'); });
  $('#ix-out').addEventListener('click', () => { const x = selIndex(); if (x) SC.edit(() => { x.level = Math.max(0, (x.level || 0) - 1); }, 'index'); });
  $('#ix-up').addEventListener('click', () => { const x = selIndex(); if (x) E.moveSegment(sortedIndex().indexOf(x), -1); });
  $('#ix-down').addEventListener('click', () => { const x = selIndex(); if (x) E.moveSegment(sortedIndex().indexOf(x), 1); });

  // ================================================================ 時間軸（下方）
  const tl = $('#tl-canvas'), tctx = tl.getContext('2d');
  const ROWS = [{ k: 'ruler', h: 20 }, { k: 'clips', h: 34, label: '影片' }, { k: 'index', h: 20, label: '索引' }, { k: 'notes', h: 26, label: '註解' }, { k: 'zooms', h: 16, label: '放大' }, { k: 'subs', h: 18, label: '字幕' }];
  const LBL = 44;
  const rowY = (k) => { let y = 0; for (const r of ROWS) { if (r.k === k) return y; y += r.h; } return y; };
  const tx = (t) => LBL + (t - E.scroll) * E.pps;
  const xt = (x) => (x - LBL) / E.pps + E.scroll;
  E.drawTimeline = function () {
    const box = $('#timeline');
    const z = SC.Z(), dpr = window.devicePixelRatio || 1;
    const r = SC.rect(box);
    const w = Math.max(100, r.width), hh = ROWS.reduce((s, x) => s + x.h, 0) + 4;
    if (tl.width !== Math.round(w * z * dpr) || tl.height !== Math.round(hh * z * dpr)) { tl.width = Math.round(w * z * dpr); tl.height = Math.round(hh * z * dpr); tl.style.width = w + 'px'; tl.style.height = hh + 'px'; }
    tctx.setTransform(z * dpr, 0, 0, z * dpr, 0, 0);
    tctx.fillStyle = '#151b23'; tctx.fillRect(0, 0, w, hh);
    if (!S.data) return;
    const tot = E.total();
    const vis = (w - LBL) / E.pps;
    E.scroll = Math.max(0, Math.min(E.scroll, Math.max(0, tot - vis * 0.9)));
    // 自動捲動跟著播放
    if (E.playing && (E.T > E.scroll + vis * 0.92 || E.T < E.scroll)) E.scroll = Math.max(0, E.T - vis * 0.1);
    tctx.font = '11px "Microsoft JhengHei", sans-serif';
    // 刻度
    const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
    const st = steps.find((s) => s * E.pps >= 60) || 600;
    tctx.fillStyle = '#7f8ea3'; tctx.strokeStyle = '#2b3442';
    for (let t = Math.floor(E.scroll / st) * st; t < E.scroll + vis; t += st) {
      const x = tx(t); if (x < LBL) continue;
      tctx.fillRect(x, 12, 1, 8); tctx.fillText(SC.fmtTime(t), x + 3, 11);
      tctx.beginPath(); tctx.moveTo(x + 0.5, 20); tctx.lineTo(x + 0.5, hh); tctx.stroke();
    }
    // 刪除區間
    if (E.mk.a !== null) {
      const a = E.mk.a, b = E.mk.b !== null ? E.mk.b : E.T;
      tctx.fillStyle = 'rgba(229,83,75,.22)'; tctx.fillRect(tx(Math.min(a, b)), 20, Math.abs(b - a) * E.pps, hh - 20);
    }
    // 影片片段
    let y = rowY('clips');
    E.clips().forEach((c, k) => {
      const s = E.starts()[k], d = c.out - c.in, x = tx(s), ww = d * E.pps;
      const sel = S.sel && S.sel.type === 'clip' && S.sel.id === c.id;
      tctx.fillStyle = c.canvas ? '#2f6f4f' : c.cam && !c.screen ? '#6a4b8c' : '#2c5f8a';
      tctx.fillRect(x + 1, y + 3, Math.max(1, ww - 2), 28);
      if (sel) { tctx.strokeStyle = '#f7b733'; tctx.lineWidth = 2; tctx.strokeRect(x + 1, y + 3, ww - 2, 28); tctx.lineWidth = 1; }
      tctx.fillStyle = '#e8eef5';
      if (ww > 40) tctx.fillText((c.canvas ? '📊 ' : c.screen ? '🖥 ' : '🎥 ') + (c.name || SC.fmtTime(d)) + (c.cam && (c.screen || c.canvas) ? ' ＋講師' : ''), x + 5, y + 20, ww - 8);
    });
    // 索引
    y = rowY('index');
    for (const x of S.data.index) {
      const X = tx(x.t); if (X < LBL - 2) continue;
      const sel = S.sel && S.sel.type === 'index' && S.sel.id === x.id;
      tctx.fillStyle = sel ? '#f7b733' : '#19a7c9';
      tctx.beginPath(); tctx.moveTo(X, y + 2); tctx.lineTo(X + 9, y + 7); tctx.lineTo(X, y + 12); tctx.fill(); tctx.fillRect(X, y + 2, 1.5, 16);
      tctx.fillStyle = '#cfd8e3'; tctx.fillText(x.title, X + 11, y + 13, 140);
    }
    // 註解、放大、字幕、測驗
    const bars = (rk, list, color, label) => {
      const yy = rowY(rk), rh = ROWS.find((r) => r.k === rk).h;
      // 時間重疊的放在不同的「車道」（最多 3 條），才不會互相蓋住
      const ends = [], lane = new Map();
      for (const n of list.slice().sort((a, b) => a.t0 - b.t0)) {
        let k = ends.findIndex((e) => e <= n.t0 + 0.01);
        if (k < 0) { k = ends.length < 3 ? ends.length : ends.indexOf(Math.min(...ends)); }
        ends[k] = n.t1; lane.set(n, k);
      }
      const nl = Math.max(1, ends.length), lh = (rh - 4) / nl;
      for (const n of list) {
        const x0 = tx(n.t0), x1 = tx(n.t1); if (x1 < LBL) continue;
        const sel = S.sel && S.sel.id === n.id;
        const y0 = yy + 2 + lane.get(n) * lh;
        tctx.fillStyle = sel ? '#f7b733' : color;
        tctx.fillRect(Math.max(LBL, x0), y0 + 0.5, Math.max(2, x1 - Math.max(LBL, x0)), lh - 1);
        tctx.fillStyle = sel ? '#000' : '#fff';
        if (x1 - x0 > 30 && lh >= 10) tctx.fillText(label(n), Math.max(LBL, x0) + 4, y0 + lh / 2 + 4, x1 - x0 - 6);
      }
    };
    const TN = Object.fromEntries(N.TYPES.map((t) => [t.type, t]));
    bars('notes', S.data.notes, '#8a5a2c', (n) => (TN[n.type] || {}).icon + ' ' + (n.text || (TN[n.type] || {}).name || ''));
    bars('zooms', S.data.zooms || [], '#2c7a6e', () => '🔍 放大');
    bars('subs', S.data.subs.lines || [], '#4b4f8c', (n) => n.text);
    const qy = rowY('subs');
    for (const q of S.data.quizzes || []) { const X = tx(q.t); tctx.fillStyle = S.sel && S.sel.id === q.id ? '#f7b733' : '#e5534b'; tctx.fillText('❓', X - 6, qy + 14); }
    // 標籤欄
    tctx.fillStyle = '#1b222c'; tctx.fillRect(0, 0, LBL, hh);
    tctx.fillStyle = '#8b98aa';
    for (const r of ROWS) if (r.label) tctx.fillText(r.label, 6, rowY(r.k) + r.h / 2 + 4);
    // 播放頭
    const px = tx(E.T);
    if (px >= LBL) { tctx.fillStyle = '#ff4d4d'; tctx.fillRect(px - 1, 0, 2, hh); tctx.beginPath(); tctx.moveTo(px - 6, 0); tctx.lineTo(px + 6, 0); tctx.lineTo(px, 8); tctx.fill(); }
    $('#tp-time').textContent = SC.fmtTime(E.T, true) + ' / ' + SC.fmtTime(tot, true);
  };
  // 時間軸操作
  function tlHit(e) {
    const r = SC.rect(tl), x = SC.cx(e) - r.left, y = SC.cy(e) - r.top, t = xt(x);
    let row = null, yy = 0;
    for (const rr of ROWS) { if (y >= yy && y < yy + rr.h) row = rr.k; yy += rr.h; }
    return { x, y, t, row };
  }
  tl.addEventListener('mousedown', (e) => {
    if (!S.data) return;
    const p = tlHit(e);
    if (p.x < LBL) return;
    const tol = 6 / E.pps;
    const pick = (list) => list.find((n) => p.t >= n.t0 - tol && p.t <= n.t1 + tol);
    let item = null, kind = null;
    if (p.row === 'notes') { item = pick(S.data.notes); kind = 'note'; }
    else if (p.row === 'zooms') { item = pick(S.data.zooms || []); kind = 'zoom'; }
    else if (p.row === 'subs') {
      const q = (S.data.quizzes || []).find((x) => Math.abs(x.t - p.t) < 8 / E.pps);
      if (q) { item = q; kind = 'quiz'; } else { item = pick(S.data.subs.lines || []); kind = 'sub'; }
    } else if (p.row === 'index') { item = S.data.index.find((x) => Math.abs(x.t - p.t) < 8 / E.pps); kind = 'index'; }
    else if (p.row === 'clips') { const a = E.clipAt(p.t); if (a) { S.sel = { type: 'clip', id: a.c.id }; refreshSel(); } }
    if (item) {
      S.sel = { type: kind, id: item.id };
      refreshSel();
      if (kind === 'sub') { SC.Side.tab('subs'); SC.Subs && SC.Subs.focusLine(item.id); }
      // 拖曳：移動或拉長縮短
      const edge = item.t0 !== undefined ? (Math.abs(p.t - item.t0) < tol ? 't0' : Math.abs(p.t - item.t1) < tol ? 't1' : 'move') : 'pt';
      const t00 = item.t0, t10 = item.t1, tq = item.t;
      let moved = false, before = JSON.stringify(S.data);
      const mv = (ev) => {
        const dt = xt(tlHit(ev).x) - p.t;
        if (Math.abs(dt) * E.pps < 3 && !moved) return;
        moved = true;
        if (edge === 'pt') item.t = Math.max(0, +(tq + dt).toFixed(2));
        else if (edge === 't0') item.t0 = Math.max(0, Math.min(item.t1 - 0.2, +(t00 + dt).toFixed(2)));
        else if (edge === 't1') item.t1 = Math.max(item.t0 + 0.2, +(t10 + dt).toFixed(2));
        else { const d2 = Math.max(-t00, dt); item.t0 = +(t00 + d2).toFixed(2); item.t1 = +(t10 + d2).toFixed(2); }
        if (kind === 'sub' && item.syls) delete item.syls;
        dirty = true; E.drawTimeline();
      };
      const up = () => {
        document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up);
        if (moved) { const after = JSON.stringify(S.data); S.data = JSON.parse(before); SC.edit(() => { Object.assign(S.data, JSON.parse(after)); }, kind === 'sub' ? 'subs' : 'time'); }
        else E.seek(item.t0 !== undefined ? Math.max(item.t0, Math.min(item.t1, p.t)) : item.t);
      };
      document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
      return;
    }
    // 拖曳播放頭
    const go = (ev) => E.seek(xt(tlHit(ev).x));
    go(e);
    const up = () => { document.removeEventListener('mousemove', go); document.removeEventListener('mouseup', up); };
    document.addEventListener('mousemove', go); document.addEventListener('mouseup', up);
  });
  tl.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (e.ctrlKey) {
      const p = tlHit(e), t = p.t;
      E.pps = Math.max(0.5, Math.min(400, E.pps * (e.deltaY < 0 ? 1.25 : 0.8)));
      E.scroll = Math.max(0, t - (p.x - LBL) / E.pps);
    } else E.scroll = Math.max(0, E.scroll + (e.deltaY + e.deltaX) / E.pps * 0.6);
    E.drawTimeline();
  }, { passive: false });

  // ================================================================ 預覽畫面上選取、拖曳註解與放大框
  const hbox = $('#ed-handles');
  function selObj() {
    if (!S.sel || !S.data) return null;
    if (S.sel.type === 'note') return S.data.notes.find((n) => n.id === S.sel.id) || null;
    if (S.sel.type === 'zoom') return (S.data.zooms || []).find((n) => n.id === S.sel.id) || null;
    if (S.sel.type === 'camera') return 'camera';
    return null;
  }
  function drawHandles() {
    hbox.innerHTML = '';
    const o = selObj();
    if (!o) return;
    const k = view.w / W;
    let r;
    if (o === 'camera') {
      const cam = S.data.camera, cw = Math.round(W * (cam.size || 0.24) / 2) * 2, ch = cam.shape === 'circle' ? cw : Math.round(cw * 3 / 4 / 2) * 2;
      const p = E.camPos(cw, ch, cam.margin === undefined ? 24 : cam.margin);
      r = { x: p.x, y: p.y, w: cw, h: ch };
    } else if (o.type === 'arrow' || o.type === 'line') {
      for (const [hx, hy, which] of [[o.x, o.y, 'p1'], [o.x + o.w, o.y + o.h, 'p2']]) hbox.append(h('i', { class: 'hd pt', 'data-h': which, style: { left: hx * k - 7 + 'px', top: hy * k - 7 + 'px' } }));
      return;
    } else r = o;
    const box = h('div', { class: 'selbox' + (S.sel.type === 'zoom' ? ' zoom' : ''), style: { left: r.x * k + 'px', top: r.y * k + 'px', width: r.w * k + 'px', height: r.h * k + 'px' } });
    for (const c of ['tl', 'tr', 'bl', 'br', 't', 'b', 'l', 'r']) box.append(h('i', { class: 'hd ' + c, 'data-h': c }));
    if (S.sel.type === 'zoom') box.append(h('span', { class: 'lbl' }, '🔍 放大這個範圍'));
    hbox.append(box);
  }
  E.drawHandles = drawHandles;
  SC.on('time', () => { const o = selObj(); if (o && o !== 'camera' && (E.T < o.t0 - 0.05 || E.T > o.t1 + 0.05)) hbox.innerHTML = ''; else if (o && !hbox.firstChild) drawHandles(); });
  stage.addEventListener('mousedown', (e) => {
    if (!S.data || !E.clips().length) return;
    const [px, py] = E.toProj(e);
    const hd = e.target.dataset && e.target.dataset.h;
    let o = selObj();
    if (!hd) {
      // 點選：註解（上層優先）→ 講師影像 → 取消選取
      const vis = S.data.notes.filter((n) => E.T >= n.t0 && E.T <= n.t1);
      const hit = vis.slice().reverse().find((n) => N.hit(n, px, py));
      const z = (S.data.zooms || []).find((n) => E.T >= n.t0 && E.T <= n.t1 && S.sel && S.sel.id === n.id && px >= n.x && px <= n.x + n.w && py >= n.y && py <= n.y + n.h);
      if (z) o = z;
      else if (hit) { S.sel = { type: 'note', id: hit.id }; o = hit; refreshSel(); }
      else {
        const cam = S.data.camera, a = E.clipAt(E.T);
        const cw = Math.round(W * (cam.size || 0.24) / 2) * 2, ch = cam.shape === 'circle' ? cw : Math.round(cw * 3 / 4 / 2) * 2;
        const p = E.camPos(cw, ch, cam.margin === undefined ? 24 : cam.margin);
        if (a && camOf(a.c) && cam.show !== false && px >= p.x && px <= p.x + cw && py >= p.y && py <= p.y + ch) { S.sel = { type: 'camera', id: 'camera' }; o = 'camera'; refreshSel(); SC.Side.tab('look'); }
        else { if (S.sel && ['note', 'zoom', 'camera'].includes(S.sel.type)) { S.sel = null; refreshSel(); } return; }
      }
    }
    e.preventDefault();
    const before = JSON.stringify(S.data);
    const isCam = o === 'camera';
    const cam = S.data.camera;
    const cw = Math.round(W * (cam.size || 0.24) / 2) * 2, ch = cam.shape === 'circle' ? cw : Math.round(cw * 3 / 4 / 2) * 2;
    const start = isCam ? Object.assign({ w: cw, h: ch }, E.camPos(cw, ch, cam.margin === undefined ? 24 : cam.margin)) : { x: o.x, y: o.y, w: o.w, h: o.h };
    let moved = false;
    const mv = (ev) => {
      const [qx, qy] = E.toProj(ev);
      const dx = qx - px, dy = qy - py;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      moved = true;
      if (isCam) {
        if (hd && hd !== 'move') { const nw = Math.max(80, start.w + (hd.includes('l') ? -dx : dx)); cam.size = +(nw / W).toFixed(3); }
        else { cam.x = Math.round(Math.max(0, Math.min(W - start.w, start.x + dx))); cam.y = Math.round(Math.max(0, Math.min(H - start.h, start.y + dy))); }
      } else if (hd === 'p1') { o.x = Math.round(start.x + dx); o.y = Math.round(start.y + dy); o.w = Math.round(start.w - dx); o.h = Math.round(start.h - dy); }
      else if (hd === 'p2') { o.w = Math.round(start.w + dx); o.h = Math.round(start.h + dy); }
      else if (!hd) { o.x = Math.round(start.x + dx); o.y = Math.round(start.y + dy); }
      else {
        let { x, y, w, h: hh } = start;
        if (hd.includes('l')) { x += dx; w -= dx; } if (hd.includes('r')) w += dx;
        if (hd.includes('t')) { y += dy; hh -= dy; } if (hd.includes('b')) hh += dy;
        if (w < 12) { w = 12; } if (hh < 12) { hh = 12; }
        if (S.sel.type === 'zoom') { const ar = W / H; if (hd.length === 2) hh = w / ar; }
        Object.assign(o, { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(hh) });
      }
      dirty = true; drawHandles();
    };
    const up = () => {
      document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up);
      if (moved) { const after = JSON.stringify(S.data); S.data = JSON.parse(before); SC.edit(() => Object.assign(S.data, JSON.parse(after)), 'notes'); drawHandles(); }
    };
    document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
  });
  stage.addEventListener('dblclick', () => { if (S.sel && S.sel.type === 'note') { SC.Side.tab('props'); const t = $('#pane-props textarea'); if (t) { t.focus(); t.select(); } } });

  // ================================================================ 工具列與快捷鍵
  $('#tp-play').addEventListener('click', E.toggle);
  $('#tp-prevseg').addEventListener('click', () => { const ix = sortedIndex(); const p = ix.filter((x) => x.t < E.T - 0.5).pop(); E.seek(p ? p.t : 0); });
  $('#tp-nextseg').addEventListener('click', () => { const n = sortedIndex().find((x) => x.t > E.T + 0.05); if (n) E.seek(n.t); });
  $('#tp-rate').addEventListener('change', (e) => { for (const v of Object.values(vids)) v.playbackRate = +e.target.value; });
  $('#tp-vol').addEventListener('input', () => { if (active) active.v.volume = Math.min(1, (active.c.vol === undefined ? 1 : active.c.vol) * +$('#tp-vol').value); });
  $('#tp-split').addEventListener('click', E.split);
  $('#tp-markin').addEventListener('click', () => { E.mk = { a: E.T, b: null }; SC.toast('刪除起點：' + SC.fmtTime(E.T, true) + '（移到終點再按 ⟧）', 'ok'); E.drawTimeline(); });
  $('#tp-markout').addEventListener('click', () => { if (E.mk.a === null) E.mk.a = 0; E.mk.b = E.T; E.drawTimeline(); SC.toast('刪除區間：' + SC.fmtTime(Math.min(E.mk.a, E.mk.b), true) + '～' + SC.fmtTime(Math.max(E.mk.a, E.mk.b), true) + '，按「🗑 刪除區間」', 'ok'); });
  $('#tp-cut').addEventListener('click', () => { if (E.mk.a === null || E.mk.b === null) return SC.toast('請先用 ⟦ ⟧ 設定要刪除的起點和終點', 'err'); E.deleteRange(Math.min(E.mk.a, E.mk.b), Math.max(E.mk.a, E.mk.b)); });
  $('#tp-fs').addEventListener('click', () => { (stage.requestFullscreen ? stage.requestFullscreen() : Promise.reject()).catch(() => SC.native && SC.native.toggle_fullscreen()); });
  document.addEventListener('fullscreenchange', () => setTimeout(layout, 150));
  $('#ed-rec').addEventListener('click', async () => {
    if (!S.proj || !S.proj.editable) return;
    await SC.saveNow();
    E.pause();
    const kind = S.proj.kind;
    if (kind === 'slides') return SC.Present.resume(S.proj.id, S.data);
    const v = await SC.dialog({ title: '續錄：新的錄影會接在最後面', body: h('p', {}, '要錄哪一種？'),
      buttons: [{ label: '取消', value: null }, { label: '📊 簡報錄影', value: 'slides' }, { label: '🎥 講師錄影', value: 'camera' }, { label: '🖥 螢幕錄影', primary: true, value: 'screen' }] });
    if (v === 'slides') SC.Present.resume(S.proj.id, S.data);
    else if (v) SC.Rec.setup({ mode: v, pid: S.proj.id });
  });
  SC.on('key', (e) => {
    const k = e.key;
    if (k === ' ') { e.preventDefault(); E.toggle(); }
    else if (k === 'ArrowLeft') E.seek(E.T - (e.shiftKey ? 5 : 1));
    else if (k === 'ArrowRight') E.seek(E.T + (e.shiftKey ? 5 : 1));
    else if (k === 'Home') E.seek(0);
    else if (k === 'End') E.seek(E.total());
    else if (k === 's' || k === 'S') E.split();
    else if (k === '[') $('#tp-markin').click();
    else if (k === ']') $('#tp-markout').click();
    else if (k === 'F9') { e.preventDefault(); E.addIndex(); }
    else if (k === 'Delete') {
      if (S.sel && ['note', 'zoom', 'quiz'].includes(S.sel.type)) SC.Props.deleteSel();
      else if (E.mk.a !== null && E.mk.b !== null) $('#tp-cut').click();
      else if (S.sel && S.sel.type === 'clip') SC.Props.deleteSel();
    } else if (k === 'Escape') { E.mk = { a: null, b: null }; S.sel = null; refreshSel(); }
  });
  SC.on('resize', layout);
})();
