/* 右側面板：插入（註解、局部放大、測驗、附件、背景音樂、匯入）、講師影像與游標、屬性（選到的東西／教材摘要）。 */
(function () {
  const SC = window.SC;
  const { $, $$, h } = SC;
  const S = SC.S;
  const N = SC.Notes;
  const E = () => SC.Ed;

  // ================================================================ 分頁
  SC.Side = {
    tab(name) {
      $$('#side-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
      $$('#ed-side .side-pane').forEach((p) => p.classList.toggle('on', p.id === 'pane-' + name));
      if (name === 'insert') renderInsert();
      if (name === 'look') renderLook();
      if (name === 'props') SC.Props.render();
      if (name === 'subs' && SC.Subs) SC.Subs.render();
    },
    cur: () => (($('#side-tabs .on') || {}).dataset || {}).tab,
  };
  $$('#side-tabs button').forEach((b) => b.addEventListener('click', () => SC.Side.tab(b.dataset.tab)));

  const num = (v, on, o) => { const i = h('input', Object.assign({ type: 'number', class: 'num', value: v }, o || {})); i.addEventListener('change', () => on(+i.value)); return i; };
  const color = (v, on) => { const i = h('input', { type: 'color', value: v || '#ffffff' }); i.addEventListener('change', () => on(i.value)); return i; };
  const check = (v, on, label) => { const i = h('input', { type: 'checkbox', checked: !!v }); i.addEventListener('change', () => on(i.checked)); return h('label', { class: 'inline' }, i, label); };
  const sel = (opts, v, on) => SC.selectEl(...opts, v, on);
  const sec = (title, ...kids) => h('div', { class: 'psec' }, h('h4', {}, title), ...kids);
  const row = (...kids) => h('div', { class: 'prow' }, ...kids);
  const lbl = (t, el) => h('label', { class: 'plbl' }, h('span', {}, t), el);
  const tsec = (v) => +(+v).toFixed(2);

  // ================================================================ 插入
  function renderInsert() {
    const p = $('#pane-insert');
    p.innerHTML = '';
    if (!S.data) return;
    const ed = S.proj && S.proj.editable;
    p.append(sec('註解（在目前時間加入，預設顯示 4 秒）',
      h('div', { class: 'tool-grid' }, N.TYPES.map((t) => h('button', { class: 'tool', disabled: !ed, title: t.name, onclick: () => addNote(t.type) }, h('span', {}, t.icon), t.name)))));
    p.append(sec('動態效果',
      h('div', { class: 'tool-grid' },
        h('button', { class: 'tool', disabled: !ed, onclick: addZoom, title: '把畫面的某個範圍放大，平滑拉近再拉遠' }, h('span', {}, '🔍'), '局部放大'),
        h('button', { class: 'tool', disabled: !ed, onclick: addQuiz, title: '播放到這裡會暫停，出一題選擇題' }, h('span', {}, '❓'), '測驗題'),
        h('button', { class: 'tool', disabled: !ed, onclick: () => E().addIndex(), title: '在目前時間加一個段落（F9）' }, h('span', {}, '🔖'), '索引段落'),
        h('button', { class: 'tool', disabled: !ed, onclick: () => E().split(), title: '在目前時間切開（S）' }, h('span', {}, '✂'), '切開'))));
    p.append(sec('加入影音與檔案',
      h('div', { class: 'tool-grid' },
        h('button', { class: 'tool', disabled: !ed, onclick: importVideo, title: '把影片接在最後面' }, h('span', {}, '🎞'), '匯入影片'),
        h('button', { class: 'tool', disabled: !ed, onclick: importProject, title: '把另一份教材的全部段落接在最後面' }, h('span', {}, '📚'), '匯入其他教材'),
        h('button', { class: 'tool', disabled: !ed, onclick: setBgm, title: '整份教材的背景音樂' }, h('span', {}, '🎵'), '背景音樂'),
        h('button', { class: 'tool', disabled: !ed, onclick: addAttachment, title: '附件（講義、範例檔），網頁播放器可以下載' }, h('span', {}, '📎'), '附件'),
        h('button', { class: 'tool', disabled: !ed, onclick: () => E().makeThumb(), title: '用目前畫面當教材縮圖' }, h('span', {}, '🖼'), '設為縮圖'))));
    if (S.data.bgm) p.append(sec('背景音樂', row(h('span', { class: 'hint' }, '🎵 ' + (S.data.bgm.name || '背景音樂')),
      lbl('音量', h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: S.data.bgm.vol || 0.2, onchange: (e) => SC.edit(() => { S.data.bgm.vol = +e.target.value; }, 'bgm') })),
      h('button', { class: 'mini', onclick: () => SC.edit(() => { S.data.bgm = null; }, 'bgm') }, '移除'))));
    if ((S.data.attachments || []).length) p.append(sec('附件', ...S.data.attachments.map((a, i) => row(h('span', {}, '📎 ' + a.name), h('button', { class: 'mini', onclick: () => SC.edit(() => S.data.attachments.splice(i, 1), 'att') }, '移除')))));
  }
  function addNote(type) {
    const ed = E();
    if (!SC.totalDur()) return SC.toast('先錄一段影片', 'err');
    const n = N.create(type, Math.min(ed.T, Math.max(0, SC.totalDur() - 1)), ed.W(), ed.H());
    const go = () => { SC.edit(() => S.data.notes.push(n), 'notes'); S.sel = { type: 'note', id: n.id }; ed.refreshSel(); SC.Side.tab('props'); };
    if (type === 'image') {
      SC.pickFiles('image').then(async (fs) => { if (!fs.length) return; const a = await SC.importMedia(fs[0], 'image'); n.img = a.id; const k = Math.min(1, ed.W() * 0.4 / (a.w || 400)); n.w = Math.round((a.w || 400) * k); n.h = Math.round((a.h || 300) * k); go(); }).catch(SC.err);
      return;
    }
    if (type === 'step') n.text = String(S.data.notes.filter((x) => x.type === 'step').length + 1);
    go();
  }
  function addZoom() {
    const ed = E();
    if (!SC.totalDur()) return;
    const W = ed.W(), H = ed.H();
    const z = { id: SC.uid(), t0: tsec(ed.T), t1: tsec(Math.min(SC.totalDur(), ed.T + 4)), x: Math.round(W * 0.25), y: Math.round(H * 0.25), w: Math.round(W * 0.5), h: Math.round(H * 0.5), ease: 0.6 };
    SC.edit(() => { S.data.zooms = S.data.zooms || []; S.data.zooms.push(z); }, 'zoom');
    S.sel = { type: 'zoom', id: z.id }; ed.refreshSel();
    SC.toast('拖曳畫面上的虛線框，選要放大的範圍', 'ok');
  }
  function addQuiz() {
    const ed = E();
    const q = { id: SC.uid(), t: tsec(ed.T), kind: 'single', q: '請問…？', opts: ['選項一', '選項二', '選項三'], ans: [0], explain: '', skip: true };
    SC.edit(() => { S.data.quizzes = S.data.quizzes || []; S.data.quizzes.push(q); }, 'quiz');
    S.sel = { type: 'quiz', id: q.id }; ed.refreshSel(); SC.Side.tab('props');
  }
  async function importVideo() {
    const fs = await SC.pickFiles('video', true);
    if (!fs.length) return;
    const b = SC.busy('匯入影片…');
    try {
      for (const f of fs) {
        const a = await SC.importMedia(f, 'video');
        const t = SC.totalDur();
        SC.edit(() => { S.data.clips.push({ id: SC.uid(), screen: a.id, in: 0, out: a.dur, dur: a.dur, srcW: a.w, srcH: a.h, hasAudio: true, vol: 1, name: a.name }); S.data.index.push({ id: SC.uid(), t, title: a.name.replace(/\.[^.]+$/, ''), level: 0 }); }, 'clips');
      }
    } catch (e) { SC.err(e); } finally { b.close(); }
  }
  async function importProject() {
    let rows = [];
    try { rows = (await SC.get('projects')).filter((r) => r.id !== S.proj.id); } catch (e) { return SC.err(e); }
    if (!rows.length) return SC.toast('沒有其他教材', 'err');
    const s = h('select', { class: 'inp' }, rows.map((r) => h('option', { value: r.id }, r.name + '（' + SC.fmtTime(r.duration) + '）')));
    const ok = await SC.dialog({ title: '匯入其他教材（接在最後面）', body: h('div', {}, h('label', { class: 'fld' }, '教材', s), h('p', { class: 'hint' }, '影片、索引、註解、字幕、測驗都會一起搬過來。')), buttons: [{ label: '取消', value: false }, { label: '匯入', primary: true, value: true }] });
    if (!ok) return;
    try {
      const p = await SC.get('project', { id: +s.value });
      const d = p.data, t0 = SC.totalDur();
      const sh = (x, keys) => { const y = Object.assign({}, x, { id: SC.uid() }); for (const k of keys) if (y[k] !== undefined) y[k] = +(y[k] + t0).toFixed(3); return y; };
      SC.edit(() => {
        S.data.clips.push(...(d.clips || []).map((c) => Object.assign({}, c, { id: SC.uid() })));
        S.data.index.push(...(d.index || []).map((x) => sh(x, ['t'])));
        S.data.notes.push(...(d.notes || []).map((x) => sh(x, ['t0', 't1'])));
        S.data.zooms = (S.data.zooms || []).concat((d.zooms || []).map((x) => sh(x, ['t0', 't1'])));
        S.data.quizzes = (S.data.quizzes || []).concat((d.quizzes || []).map((x) => sh(x, ['t'])));
        S.data.subs.lines.push(...((d.subs || {}).lines || []).map((x) => { const y = sh(x, ['t0', 't1']); if (y.syls) y.syls = y.syls.map((s) => ({ t0: s.t0 + t0, t1: s.t1 + t0, text: s.text })); return y; }));
      }, 'clips');
      SC.toast('已匯入「' + p.name + '」', 'ok');
    } catch (e) { SC.err(e); }
  }
  async function setBgm() {
    const fs = await SC.pickFiles('audio');
    if (!fs.length) return;
    try { const a = await SC.importMedia(fs[0], 'audio'); SC.edit(() => { S.data.bgm = { asset: a.id, name: a.name, vol: 0.2, loop: true }; }, 'bgm'); renderInsert(); } catch (e) { SC.err(e); }
  }
  async function addAttachment() {
    const fs = await SC.pickFiles('any', true);
    for (const f of fs) {
      try { const a = await SC.importMedia(f, 'file'); SC.edit(() => { S.data.attachments = S.data.attachments || []; S.data.attachments.push({ asset: a.id, name: a.name, desc: '' }); }, 'att'); } catch (e) { SC.err(e); }
    }
    renderInsert();
  }

  // ================================================================ 講師影像與游標
  function renderLook() {
    const p = $('#pane-look');
    p.innerHTML = '';
    if (!S.data) return;
    const cam = S.data.camera, cur = S.data.cursor;
    const hasCam = S.data.clips.some((c) => c.cam && (c.screen || c.canvas));
    const hasCur = S.data.clips.some((c) => c.cursor);
    const ed = (fn) => SC.edit(fn, 'look');
    p.append(sec('🎥 講師影像（子母畫面）',
      hasCam ? null : h('p', { class: 'hint' }, '這份教材的錄影沒有分開錄講師影像。'),
      check(cam.show !== false, (v) => ed(() => { cam.show = v; }), '顯示講師影像'),
      row(lbl('形狀', sel([['rect', '圓角矩形'], ['circle', '圓形']], cam.shape || 'rect', (v) => ed(() => { cam.shape = v; })))),
      row(lbl('位置', sel([['br', '右下角'], ['bl', '左下角'], ['tr', '右上角'], ['tl', '左上角']], cam.pos || 'br', (v) => ed(() => { cam.pos = v; cam.x = null; cam.y = null; })))),
      row(lbl('大小', h('input', { type: 'range', min: 0.1, max: 0.5, step: 0.01, value: cam.size || 0.24, oninput: (e) => { cam.size = +e.target.value; E().invalidate(); E().drawHandles(); }, onchange: (e) => ed(() => { cam.size = +e.target.value; }) }))),
      row(lbl('離邊緣', num(cam.margin === undefined ? 24 : cam.margin, (v) => ed(() => { cam.margin = v; })))),
      h('p', { class: 'hint' }, '也可以直接在預覽畫面拖曳講師影像改位置、拖角落改大小。'),
      check(!!cam.chroma, (v) => ed(() => { cam.chroma = v ? { color: '#00B140', sim: 0.18 } : null; }), '去背（綠幕／藍幕）'),
      cam.chroma ? row(lbl('背景顏色', color(cam.chroma.color, (v) => ed(() => { cam.chroma.color = v; }))), lbl('程度', h('input', { type: 'range', min: 0.05, max: 0.5, step: 0.01, value: cam.chroma.sim, onchange: (e) => ed(() => { cam.chroma.sim = +e.target.value; }) }))) : null,
      cam.chroma ? h('p', { class: 'hint' }, '去背效果在匯出的影片裡呈現。') : null));
    p.append(sec('🖱 游標效果',
      hasCur ? null : h('p', { class: 'hint' }, '這份教材沒有記錄游標軌跡（電腦版螢幕錄影時勾選「記錄游標」才會有）。'),
      check(cur.halo, (v) => ed(() => { cur.halo = v; }), '黃色光圈（提醒看哪裡）'),
      check(cur.click, (v) => ed(() => { cur.click = v; }), '點擊效果（紅色波紋）'),
      check(cur.big, (v) => ed(() => { cur.big = v; }), '大游標（更清楚）'),
      cur.halo ? row(lbl('光圈大小', num(cur.haloSize || 34, (v) => ed(() => { cur.haloSize = v; }), { min: 10, max: 120 }))) : null));
  }
  SC.on('data', (w) => { if (SC.Side.cur() === 'look' && w !== 'look') renderLook(); if (SC.Side.cur() === 'insert') renderInsert(); });

  // ================================================================ 屬性
  const P = (SC.Props = {});
  P.render = function () {
    const p = $('#pane-props');
    if (!p || !S.data) return;
    if (p.contains(document.activeElement) && document.activeElement.tagName === 'TEXTAREA') return;     // 打字中不要重畫
    p.innerHTML = '';
    const s = S.sel;
    const ed = (fn, w) => SC.edit(fn, w || 'props');
    if (s && s.type === 'note') {
      const n = S.data.notes.find((x) => x.id === s.id);
      if (!n) return projectInfo(p);
      const T = N.TYPES.find((x) => x.type === n.type) || {};
      const hasText = ['text', 'callout', 'rect', 'round', 'ellipse', 'step', 'triangle', 'diamond', 'highlight'].includes(n.type);
      const ta = h('textarea', { class: 'inp', rows: 3, value: n.text || '' });
      let orig = n.text;
      ta.addEventListener('focus', () => { orig = n.text; });
      ta.addEventListener('input', () => { n.text = ta.value; E().invalidate(); });
      ta.addEventListener('change', () => { const v = ta.value; n.text = orig; ed(() => { n.text = v; }); orig = v; });
      p.append(sec(T.icon + ' ' + T.name,
        hasText ? ta : null,
        hasText ? row(lbl('字級', num(n.size, (v) => ed(() => { n.size = v; }))), lbl('文字色', color(n.color, (v) => ed(() => { n.color = v; }))), check(n.bold, (v) => ed(() => { n.bold = v; }), '粗體')) : null,
        !['mosaic', 'image', 'arrow', 'line'].includes(n.type) ? row(lbl('填滿', color(n.fill, (v) => ed(() => { n.fill = v; }))), lbl('不透明', h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: n.fillA, onchange: (e) => ed(() => { n.fillA = +e.target.value; }) }))) : null,
        !['mosaic', 'image', 'spot', 'highlight'].includes(n.type) ? row(lbl('線條', color(n.stroke, (v) => ed(() => { n.stroke = v; }))), lbl('粗細', num(n.strokeW, (v) => ed(() => { n.strokeW = v; }), { min: 0, max: 40 }))) : null,
        n.type === 'mosaic' ? row(lbl('格子大小', num(n.block || 18, (v) => ed(() => { n.block = v; }), { min: 4, max: 80 }))) : null,
        n.type === 'image' ? h('button', { class: 'btn sm', onclick: async () => { const fs = await SC.pickFiles('image'); if (!fs.length) return; const a = await SC.importMedia(fs[0], 'image'); ed(() => { n.img = a.id; }); } }, '更換圖片') : null,
        check(n.shadow, (v) => ed(() => { n.shadow = v; }), '陰影')));
      p.append(timeSec(n, ed));
      p.append(sec('動畫',
        row(lbl('出現', sel(N.ANIMS_IN, (n.anim || {}).in || '', (v) => ed(() => { n.anim = Object.assign({}, n.anim, { in: v }); })))),
        row(lbl('消失', sel(N.ANIMS_OUT, (n.anim || {}).out || '', (v) => ed(() => { n.anim = Object.assign({}, n.anim, { out: v }); })))),
        row(lbl('速度', sel([['0.3', '很快'], ['0.5', '快'], ['0.8', '中等'], ['1.2', '慢'], ['2', '很慢']], String((n.anim || {}).dur || 0.5), (v) => ed(() => { n.anim = Object.assign({}, n.anim, { dur: +v }); })))),
        h('button', { class: 'btn sm', onclick: () => { E().seek(n.t0); E().play(); setTimeout(() => E().pause(), (n.t1 - n.t0 + 0.3) * 1000); } }, '▶ 播放看看')));
      p.append(row(h('button', { class: 'btn sm', onclick: () => { const c = Object.assign(JSON.parse(JSON.stringify(n)), { id: SC.uid(), x: n.x + 30, y: n.y + 30 }); ed(() => S.data.notes.push(c), 'notes'); S.sel = { type: 'note', id: c.id }; E().refreshSel(); } }, '📄 複製'),
        h('button', { class: 'btn sm', onclick: () => ed(() => { const i = S.data.notes.indexOf(n); S.data.notes.splice(i, 1); S.data.notes.push(n); }) }, '⬆ 移到最上層'),
        h('button', { class: 'btn sm danger', onclick: P.deleteSel }, '🗑 刪除')));
      return;
    }
    if (s && s.type === 'zoom') {
      const z = (S.data.zooms || []).find((x) => x.id === s.id);
      if (!z) return projectInfo(p);
      p.append(sec('🔍 局部放大', h('p', { class: 'hint' }, '在預覽畫面拖曳虛線框選擇要放大的範圍。放大的倍數＝畫面大小÷框的大小。'),
        row(lbl('拉近時間（秒）', num(z.ease || 0.6, (v) => ed(() => { z.ease = Math.max(0.1, v); }), { step: 0.1, min: 0.1, max: 3 })))));
      p.append(timeSec(z, ed));
      p.append(row(h('button', { class: 'btn sm', onclick: () => { E().seek(Math.max(0, z.t0 - 0.5)); E().play(); } }, '▶ 播放看看'), h('button', { class: 'btn sm danger', onclick: P.deleteSel }, '🗑 刪除')));
      return;
    }
    if (s && s.type === 'quiz') {
      const q = (S.data.quizzes || []).find((x) => x.id === s.id);
      if (!q) return projectInfo(p);
      return quizEditor(p, q, ed);
    }
    if (s && s.type === 'clip') {
      const c = S.data.clips.find((x) => x.id === s.id);
      if (!c) return projectInfo(p);
      p.append(sec('🎞 錄影片段',
        h('p', { class: 'hint' }, (c.canvas ? '簡報畫面' : c.screen ? '螢幕／影片' : '講師影像') + '・' + (c.srcW || '?') + '×' + (c.srcH || '?') + '・長度 ' + SC.fmtTime(c.out - c.in, true) + (c.cam && (c.screen || c.canvas) ? '・含講師影像' : '') + (c.cursor ? '・含游標軌跡' : '')),
        lbl('名稱', h('input', { class: 'inp', value: c.name || '', onchange: (e) => ed(() => { c.name = e.target.value; }) })),
        row(lbl('音量', h('input', { type: 'range', min: 0, max: 2, step: 0.05, value: c.vol === undefined ? 1 : c.vol, onchange: (e) => ed(() => { c.vol = +e.target.value; }) }))),
        c.cam && (c.screen || c.canvas) ? check(false, (v) => { if (v) ed(() => { delete c.cam; }); }, '移除這段的講師影像') : null,
        row(h('button', { class: 'btn sm danger', onclick: P.deleteSel }, '🗑 刪除這個片段'))));
      return;
    }
    if (s && s.type === 'index') {
      const x = S.data.index.find((y) => y.id === s.id);
      if (!x) return projectInfo(p);
      p.append(sec('🔖 索引（段落）',
        lbl('標題', h('input', { class: 'inp', value: x.title, onchange: (e) => ed(() => { x.title = e.target.value; }, 'index') })),
        row(lbl('時間（秒）', num(x.t, (v) => ed(() => { x.t = Math.max(0, v); }, 'index'), { step: 0.1 })), lbl('層級', sel([['0', '第一層'], ['1', '第二層'], ['2', '第三層']], String(x.level || 0), (v) => ed(() => { x.level = +v; }, 'index')))),
        h('p', { class: 'hint' }, '在左邊索引清單按 ↑↓ 可以把整段（影片、註解、字幕）搬到前面或後面。')));
      return;
    }
    projectInfo(p);
  };
  function timeSec(o, ed) {
    return sec('時間', row(lbl('開始（秒）', num(o.t0, (v) => ed(() => { o.t0 = Math.max(0, Math.min(o.t1 - 0.1, v)); }), { step: 0.1 })), lbl('結束（秒）', num(o.t1, (v) => ed(() => { o.t1 = Math.max(o.t0 + 0.1, v); }), { step: 0.1 }))),
      row(h('button', { class: 'mini', onclick: () => ed(() => { const d = o.t1 - o.t0; o.t0 = tsec(E().T); o.t1 = tsec(E().T + d); }) }, '從目前時間開始'), h('button', { class: 'mini', onclick: () => ed(() => { o.t1 = Math.max(o.t0 + 0.2, tsec(E().T)); }) }, '到目前時間結束')));
  }
  P.deleteSel = function () {
    const s = S.sel;
    if (!s) return;
    if (s.type === 'note') SC.edit(() => { S.data.notes = S.data.notes.filter((x) => x.id !== s.id); }, 'notes');
    else if (s.type === 'zoom') SC.edit(() => { S.data.zooms = S.data.zooms.filter((x) => x.id !== s.id); }, 'zoom');
    else if (s.type === 'quiz') SC.edit(() => { S.data.quizzes = S.data.quizzes.filter((x) => x.id !== s.id); }, 'quiz');
    else if (s.type === 'clip') {
      const st = E().starts(), k = S.data.clips.findIndex((c) => c.id === s.id);
      if (k < 0) return;
      if (S.data.clips.length === 1) return SC.toast('這是唯一的片段，不能刪除', 'err');
      E().deleteRange(st[k], st[k] + S.data.clips[k].out - S.data.clips[k].in);
    }
    S.sel = null;
    E().refreshSel();
  };
  function quizEditor(p, q, ed) {
    const opts = h('div', {});
    const draw = () => {
      opts.innerHTML = '';
      q.opts.forEach((o, i) => {
        const ck = h('input', { type: q.kind === 'multi' ? 'checkbox' : 'radio', name: 'qa', checked: q.ans.includes(i), title: '正確答案' });
        ck.addEventListener('change', () => ed(() => { q.ans = q.kind === 'multi' ? q.opts.map((_, j) => j).filter((j) => (j === i ? ck.checked : q.ans.includes(j))) : [i]; }));
        opts.append(h('div', { class: 'qopt' }, ck, h('span', { class: 'ql' }, 'ABCDEF'[i]),
          h('input', { class: 'inp', value: o, onchange: (e) => ed(() => { q.opts[i] = e.target.value; }) }),
          h('button', { class: 'mini', title: '刪除選項', disabled: q.opts.length <= 2, onclick: () => ed(() => { q.opts.splice(i, 1); q.ans = q.ans.filter((j) => j !== i).map((j) => (j > i ? j - 1 : j)); if (!q.ans.length) q.ans = [0]; }) }, '✕')));
      });
    };
    draw();
    p.append(sec('❓ 測驗題（播放到這裡會暫停作答）',
      row(lbl('題型', sel([['single', '單選題'], ['multi', '多選題']], q.kind, (v) => ed(() => { q.kind = v; if (v === 'single') q.ans = q.ans.slice(0, 1); })))),
      lbl('題目', h('textarea', { class: 'inp', rows: 2, value: q.q, onchange: (e) => ed(() => { q.q = e.target.value; }) })),
      h('div', { class: 'hint' }, '選項（勾選正確答案）'), opts,
      h('button', { class: 'mini', disabled: q.opts.length >= 6, onclick: () => ed(() => q.opts.push('新選項')) }, '＋ 加選項'),
      lbl('解說（答完顯示）', h('textarea', { class: 'inp', rows: 2, value: q.explain || '', onchange: (e) => ed(() => { q.explain = e.target.value; }) })),
      check(q.skip !== false, (v) => ed(() => { q.skip = v; }), '可以略過這題'),
      row(lbl('出現時間（秒）', num(q.t, (v) => ed(() => { q.t = Math.max(0, v); }), { step: 0.1 })), h('button', { class: 'mini', onclick: () => ed(() => { q.t = tsec(E().T); }) }, '設為目前時間')),
      row(h('button', { class: 'btn sm', onclick: () => P.showQuiz(q) }, '👀 預覽題目'), h('button', { class: 'btn sm danger', onclick: P.deleteSel }, '🗑 刪除'))));
  }
  // 播放時的測驗（編輯畫面試作答；網頁播放器另有一份）
  P.showQuiz = function (q) {
    const picked = new Set();
    const body = h('div', { class: 'quizbox' }, h('p', { class: 'qq' }, q.q),
      q.opts.map((o, i) => h('label', { class: 'qpick' }, h('input', { type: q.kind === 'multi' ? 'checkbox' : 'radio', name: 'qp', onchange: (e) => { if (q.kind !== 'multi') picked.clear(); if (e.target.checked) picked.add(i); else picked.delete(i); } }), 'ABCDEF'[i] + '. ' + o)));
    const res = h('div', { class: 'qres' });
    body.append(res);
    SC.dialog({ title: '❓ 測驗', body, width: '520px', buttons: [
      q.skip !== false ? { label: '略過', value: 'skip' } : null,
      { label: '送出答案', primary: true, onClick: () => {
        const ok = picked.size === q.ans.length && q.ans.every((i) => picked.has(i));
        res.innerHTML = '';
        res.append(h('b', { class: ok ? 'ok' : 'bad' }, ok ? '⭕ 答對了！' : '❌ 答錯囉！正確答案：' + q.ans.map((i) => 'ABCDEF'[i]).join('、')), q.explain ? h('p', {}, q.explain) : null);
        return false;
      } },
      { label: '繼續播放 ▶', value: 'go' }].filter(Boolean) }).then((v) => { if (v === 'go' || v === 'skip') E().play(); });
  };
  function projectInfo(p) {
    const ab = S.data.abstract;
    const ed = (fn) => SC.edit(fn, 'abstract');
    const f = (k, label, ta) => lbl(label, h(ta ? 'textarea' : 'input', { class: 'inp', rows: ta ? 3 : undefined, value: ab[k] || '', onchange: (e) => ed(() => { ab[k] = e.target.value; }) }));
    p.append(h('p', { class: 'hint' }, '在預覽畫面或時間軸點選註解、放大框、測驗、片段，這裡會顯示它的設定。'));
    p.append(sec('📋 教材摘要', f('author', '作者／講師'), f('manager', '主管'), f('company', '公司'), f('category', '類別'), f('keywords', '關鍵字'), f('comments', '說明', true)));
    p.append(sec('📐 教材資訊', h('p', { class: 'hint' }, '畫面大小 ' + E().W() + '×' + E().H() + '・總長 ' + SC.fmtTime(SC.totalDur(), true) + '・' + S.data.clips.length + ' 個片段・' + S.data.index.length + ' 個索引・' + S.data.notes.length + ' 個註解・' + (S.data.quizzes || []).length + ' 題測驗')));
  }
})();
