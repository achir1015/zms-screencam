/* 匯出：MP4、網頁播放器（含索引、測驗、可開關字幕）、SCORM 1.2（學習平台）、每段一個 MP3、字幕檔。
 * 註解在畫面上畫成透明 PNG、字幕特效產生 ASS，交給電腦端 FFmpeg 一次合成（網頁版由 local.js 在瀏覽器合成）。 */
(function () {
  const SC = window.SC;
  const { $, h } = SC;
  const S = SC.S;
  const X = (SC.Export = {});
  const E = () => SC.Ed;
  const FMT = [
    ['mp4', '🎬 MP4 影片', '最通用：上傳 YouTube、LINE、雲端硬碟、任何播放器'],
    ['html', '🌐 網頁播放器', '資料夾＋ZIP：左邊索引、測驗互動、附件下載，雙擊 index.html 就能看'],
    ['scorm', '🎓 SCORM 1.2', '上傳到 Moodle 等學習平台，記錄完成與測驗分數'],
    ['mp3', '🎧 MP3（每段一個）', '只要聲音：依第一層索引分段，檔名＝段落標題'],
  ];

  X.open = async function () {
    if (!S.proj) return;
    if (!SC.totalDur()) return SC.toast('這份教材還沒有錄影', 'err');
    await SC.saveNow();
    E().pause();
    const pref = S.pref.export || {};
    let fmt = pref.fmt || 'mp4';
    const W = E().W(), H = E().H();
    const sizes = [[W + 'x' + H, '原始大小（' + W + '×' + H + '）']];
    if (H !== 1080) sizes.push([Math.round(1080 * W / H / 2) * 2 + 'x1080', '1080p']);
    if (H > 720) sizes.push([Math.round(720 * W / H / 2) * 2 + 'x720', '720p（檔案較小）']);
    const size = SC.selectEl(...sizes, pref.size && sizes.some((s) => s[0] === pref.size) ? pref.size : sizes[0][0], () => 0);
    const quality = SC.selectEl(['high', '高畫質'], ['mid', '標準'], ['small', '省空間'], pref.quality || 'mid', () => 0);
    const hasSubs = (S.data.subs.lines || []).length > 0;
    const subMode = SC.selectEl(['burn', '燒進影片（含動態特效）'], ['toggle', '網頁播放器可開關（不燒進影片）'], ['none', '不要字幕'], hasSubs ? (pref.subMode || 'burn') : 'none', () => 0);
    const camSel = SC.selectEl(['', '照教材設定'], ['hide', '不要講師影像'], ['br', '右下角'], ['bl', '左下角'], ['tr', '右上角'], ['tl', '左上角'], '', () => 0);
    let folder = pref.folder || '';
    const fLabel = h('span', { class: 'hint' }, folder || '（預設：文件\\簡報與螢幕錄影）');
    const cards = h('div', { class: 'fmt-cards' });
    const drawCards = () => { cards.innerHTML = ''; for (const [k, t, d] of FMT) cards.append(h('button', { class: 'fmt' + (fmt === k ? ' on' : ''), onclick: () => { fmt = k; drawCards(); } }, h('b', {}, t), h('small', {}, d))); };
    drawCards();
    const ok = await SC.dialog({ title: '⬆ 匯出教材：' + S.proj.name, width: '640px',
      body: h('div', {}, cards,
        h('div', { class: 'row' }, h('label', { class: 'fld' }, '畫面大小', size), h('label', { class: 'fld' }, '畫質', quality)),
        h('div', { class: 'row' }, h('label', { class: 'fld' }, '字幕', subMode), h('label', { class: 'fld' }, '講師影像', camSel)),
        SC.LOCAL ? null : h('div', { class: 'fld' }, '儲存位置　', fLabel, ' ', h('button', { class: 'mini', onclick: async () => { const f = await SC.native?.pick_folder(folder); if (f) { folder = f; fLabel.textContent = f; } } }, '變更…'))),
      buttons: [{ label: '取消', value: false }, { label: '開始匯出', primary: true, value: true }] });
    if (!ok) return;
    SC.savePref({ export: { fmt, size: size.value, quality: quality.value, subMode: subMode.value, folder } });
    return X.run({ fmt, size: size.value, quality: quality.value, subMode: subMode.value, cam: camSel.value, folder });
  };
  $('#ed-export').addEventListener('click', () => X.open().catch(SC.err));

  // 組出匯出資料（註解 PNG、馬賽克、放大、字幕 ASS）
  X.spec = async function (o) {
    const W = E().W(), H = E().H();
    const [ow, oh] = (o.size || W + 'x' + H).split('x').map(Number);
    const k = ow / W;
    const imgs = {};
    for (const n of S.data.notes) if (n.img && !imgs[n.img]) { const im = new Image(); im.src = SC.mediaURL(n.img); await im.decode().catch(() => 0); imgs[n.img] = im; }
    const scaleN = (n) => k === 1 ? n : Object.assign({}, n, { x: n.x * k, y: n.y * k, w: n.w * k, h: n.h * k, size: (n.size || 40) * k, strokeW: (n.strokeW || 0) * k, radius: (n.radius || 14) * k });
    const notes = [], mosaics = [];
    for (const n0 of S.data.notes) {
      const n = scaleN(n0);
      if (n.type === 'mosaic') { mosaics.push({ x: Math.round(n.x), y: Math.round(n.y), w: Math.round(n.w), h: Math.round(n.h), t0: n.t0, t1: n.t1, block: Math.round((n.block || 18) * k) }); continue; }
      const p = SC.Notes.toPng(n, ow, oh, imgs);
      notes.push(Object.assign(p, { t0: n.t0, t1: n.t1, anim: n.anim || {} }));
    }
    const zooms = (S.data.zooms || []).map((z) => ({ t0: z.t0, t1: z.t1, x: z.x * k, y: z.y * k, w: z.w * k, h: z.h * k, ease: z.ease }));
    let ass = '';
    if (o.subMode === 'burn' && (S.data.subs.lines || []).length) {
      ass = await SC.Subs.ass();
      if (k !== 1) ass = ass.replace(/^PlayResX:.*$/m, 'PlayResX: ' + W).replace(/^PlayResY:.*$/m, 'PlayResY: ' + H);   // libass 依 PlayRes 自動縮放
    }
    const camera = o.cam === 'hide' ? { show: false } : o.cam ? { pos: o.cam, x: null, y: null } : {};
    if (!o.cam && S.data.camera.x !== null && S.data.camera.x !== undefined) Object.assign(camera, { x: Math.round(S.data.camera.x * k), y: Math.round(S.data.camera.y * k) });
    if (S.data.camera.margin !== undefined) camera.margin = Math.round((S.data.camera.margin) * k);
    const player = { quizzes: S.data.quizzes || [], subs: o.subMode === 'toggle' ? S.data.subs.lines.map((l) => ({ t0: l.t0, t1: l.t1, text: l.text })) : [] };
    return { pid: S.proj.id, fmt: o.fmt, size: ow + 'x' + oh, quality: o.quality, folder: o.folder || '', notes, mosaics, zooms, ass, fonts: SC.Subs.fonts(), camera, player, name: S.proj.name };
  };

  X.start = async function (o) {
    const spec = await X.spec(o);
    return (await SC.api('export_start', spec)).job;
  };
  X.run = async function (o) {
    const b = SC.busy('準備匯出…');
    let jid = null;
    try {
      jid = await X.start(o);
      b.close();
      return await progress(jid, o.fmt);
    } catch (e) { b.close(); SC.err(e); }
  };
  async function progress(jid, fmt) {
    const bar = h('div', { class: 'progress' }, h('div', {}));
    const msg = h('div', { class: 'hint' }, '準備中…');
    let close;
    let cancelled = false;
    SC.dialog({ title: '⬆ 匯出中', body: h('div', {}, msg, bar), esc: false, buttons: [{ label: '取消匯出', onClick: async () => { cancelled = true; await SC.api('export_cancel', { id: jid }).catch(() => 0); } }], onOpen: (bx, c) => (close = c) });
    for (;;) {
      await new Promise((r) => setTimeout(r, 700));
      let j;
      try { j = await SC.get('export_job', { id: jid }); } catch (e) { close && close(); return SC.err(e); }
      msg.textContent = j.msg;
      bar.firstChild.style.width = (j.pct || 0) + '%';
      if (j.state === 'done') { close && close(); return done(j, fmt); }
      if (j.state === 'error') { close && close(); return SC.err(new Error(j.error)); }
      if (j.state === 'cancel' || cancelled) { close && close(); return SC.toast('已取消匯出', 'ok'); }
    }
  }
  async function done(j, fmt) {
    if (SC.LOCAL) return;
    const p = j.out;
    const btns = [{ label: '關閉', value: null }, { label: '📂 打開資料夾', value: 'reveal' }];
    if (fmt === 'mp4' || fmt === 'html') btns.push({ label: fmt === 'mp4' ? '▶ 播放' : '🌐 打開網頁播放器', primary: true, value: 'open' });
    const v = await SC.dialog({ title: '✅ 匯出完成', body: h('div', {}, h('p', {}, '已存到：'), h('p', { class: 'mono' }, p)), buttons: btns });
    if (v === 'reveal') SC.api('reveal', { path: p }).catch(SC.err);
    if (v === 'open') SC.api('open_path', { path: p }).catch(SC.err);
  }

  // 字幕檔（SRT／VTT）
  X.subtitleFile = async function (fmt) {
    const lines = (S.data.subs.lines || []).slice().sort((a, b) => a.t0 - b.t0);
    const ts = (t, sep) => { t = Math.max(0, t); const ms = Math.round(t * 1000); return String(Math.floor(ms / 3600000)).padStart(2, '0') + ':' + String(Math.floor(ms / 60000) % 60).padStart(2, '0') + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0') + sep + String(ms % 1000).padStart(3, '0'); };
    let out = fmt === 'vtt' ? 'WEBVTT\n\n' : '';
    lines.forEach((l, i) => { out += (i + 1) + '\n' + ts(l.t0, fmt === 'vtt' ? '.' : ',') + ' --> ' + ts(l.t1, fmt === 'vtt' ? '.' : ',') + '\n' + l.text + '\n\n'; });
    if (SC.LOCAL) return SC.LOCAL.download(S.proj.name + '.' + fmt, out);
    try {
      const r = await SC.api('export_file', { fmt, name: S.proj.name, content: out, pid: S.proj.id, folder: (S.pref.export || {}).folder || '' });
      SC.toast('已存成 ' + r.path, 'ok');
      SC.api('reveal', { path: r.path }).catch(() => 0);
    } catch (e) { SC.err(e); }
  };
})();
