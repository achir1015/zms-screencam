/* 字幕：語音轉字幕（本機免費辨識，每個字都有時間）→ 逐行修改 → 樣式 → 動態特效（和「歌詞字幕編輯」同一套 30 種特效函數，
 * 例如 打字機、淡入浮現、依序飛入、KTV掃光、彈跳…）→ 用 libass（JASSUB）即時畫在預覽上，匯出時 FFmpeg 用同一份 ASS 燒進影片。 */
(function () {
  const SC = window.SC;
  const { $, h } = SC;
  const S = SC.S;
  const A = SC.ASS, FX = SC.FX;
  const U = (SC.Subs = {});
  const subCv = $('#ed-subs');
  let js = null, assText = '', assKey = '', building = null, asrJob = null;
  const E = () => SC.Ed;
  const FONT = { 400: 'assets/fonts/NotoSansTC-Regular.ttf', 700: 'assets/fonts/NotoSansTC-Bold.ttf', 900: 'assets/fonts/NotoSansTC-Black.ttf', 500: 'assets/fonts/NotoSansTC-Medium.ttf' };
  const abs = (u) => new URL(u, location.href).href;
  // 給字幕特效用的「說話」預設：句子出現前不用等太久
  const SPEECH_DEFAULT = { 提前顯示: 150, 延後消失: 250 };
  U.RECOMMENDED = ['typewriter', 'rise', 'flyin', 'zoomin', 'wipe', 'kf', 'focus', 'glow', 'bounce', 'pop', 'gradient', 'shadow'];

  // ================================================================ ASS 產生
  const hex = (c) => String(c || '#FFFFFF').replace('#', '').padStart(6, '0').toUpperCase();
  const assColor = (c, alpha) => '&H' + (alpha || '00') + hex(c).slice(4, 6) + hex(c).slice(2, 4) + hex(c).slice(0, 2);
  U.doc = function () {
    const sub = S.data.subs, st = sub.style || {};
    const W = E().W(), H = E().H();
    const size = Math.round((st.size || 56) * H / 1080);
    const doc = A.newDoc({ w: W, h: H, title: S.proj ? S.proj.name : '字幕' });
    doc.styles = [A.defaultStyle('Default', {
      Fontname: 'Noto Sans TC', Fontsize: size, Bold: st.bold === false ? 0 : -1,
      PrimaryColour: assColor(st.color || '#FFFFFF'), SecondaryColour: assColor(st.color2 || '#FFE14D'),
      OutlineColour: assColor(st.outline || '#101820'), BackColour: st.box ? '&H60000000' : '&H80000000',
      BorderStyle: st.box ? 3 : 1, Outline: st.box ? Math.round(size * 0.18) : Math.max(2, Math.round(size * 0.07)), Shadow: st.box ? 0 : 2,
      Alignment: { top: 8, middle: 5, bottom: 2 }[st.pos || 'bottom'], MarginV: Math.round(H * 0.06), MarginL: Math.round(W * 0.05), MarginR: Math.round(W * 0.05), Spacing: 1,
    })];
    const karaoke = !!sub.effect;
    doc.events = (sub.lines || []).filter((l) => (l.text || '').trim()).map((l) => {
      let text = String(l.text).replace(/\r?\n/g, '\\N');
      if (karaoke && l.syls && l.syls.length && l.syls.map((s) => s.text).join('') === l.text.replace(/\n/g, '')) {
        text = A.buildKaraoke(l.syls.map((s) => ({ dur: Math.max(10, (s.t1 - s.t0) * 1000), text: s.text })), 'k');
      }
      return A.newEvent({ start: Math.round(l.t0 * 1000), end: Math.round(l.t1 * 1000), style: 'Default', text, effect: karaoke ? 'karaoke' : '', comment: false });
    });
    return doc;
  };
  // 目前字幕的 ASS（套用特效後；同樣內容只算一次）
  U.ass = async function () {
    if (!S.data) return '';
    const sub = S.data.subs;
    const key = JSON.stringify([sub, E().W(), E().H(), (SC.FX.custom || []).length]);
    if (key === assKey) return assText;
    if (building && building.key === key) return building.p;
    const p = (async () => {
      const doc = U.doc();
      if (!doc.events.length) return A.serialize(doc);
      if (!sub.effect) return A.serialize(doc);
      const st = sub.style || {};
      const colors = { 未唱顏色: st.color || '#FFFFFF', 唱過顏色: st.color2 || '#FFE14D', 外框顏色: st.outline || '#101820' };
      const r = await FX.apply(doc, sub.effect, Object.assign({}, SPEECH_DEFAULT, colors, sub.params || {}), { style: 'Default' });
      return A.serialize(r.doc, { noTemplates: true });
    })();
    building = { key, p };
    try { assText = await p; assKey = key; } catch (e) { SC.err(e); assText = A.serialize(U.doc()); assKey = key; } finally { building = null; }
    return assText;
  };
  U.fonts = () => ['Noto Sans TC'];

  // ================================================================ 預覽（JASSUB）
  async function ensureJs() {
    if (js) return js;
    if (!window.JASSUB) return null;
    js = new window.JASSUB(Object.assign({ canvas: subCv, subContent: await U.ass() }, {
      // Intel Mac 電腦版（伺服器回報 jassub_js）：macOS WebKit 跑 libass 的 WebAssembly 會讓網頁程序當掉、畫面變白
      // → 用 JASSUB 官方純 JavaScript 版（jassub-worker-js.js 先藏起 WebAssembly，自動改用 jassub-worker.wasm.js）
      ...((SC.S.state && SC.S.state.jassub_js) || (SC.LOCAL && SC.VBG && SC.VBG.macSafari())   // 線上版在 Mac 的 Safari：分不出 Intel 晶片，一律用純 JS 版
        ? { workerUrl: abs('lib/jassub/jassub-worker-js.js'), wasmUrl: abs('lib/jassub/LICENSE'), modernWasmUrl: abs('lib/jassub/LICENSE'), legacyWasmUrl: abs('lib/jassub/jassub-worker.wasm.js') }
        : { workerUrl: abs('lib/jassub/jassub-worker.js'), wasmUrl: abs('lib/jassub/jassub-worker.wasm'), modernWasmUrl: abs('lib/jassub/jassub-worker-modern.wasm'), legacyWasmUrl: abs('lib/jassub/jassub-worker.wasm.js') }),
      availableFonts: { 'noto sans tc': abs(FONT[400]) }, fonts: [400, 700].map((w) => abs(FONT[w])), fallbackFont: 'noto sans tc', onDemandRender: false, targetFps: 30, useLocalFonts: false, prescaleHeightLimit: 1440,
    }));
    layout();
    sync();
    return js;
  }
  function destroy() { if (js) { try { js.destroy(); } catch (e) { /* */ } js = null; } }
  function layout() {
    if (!js) return;
    const v = E().view(), z = SC.Z(), dpr = window.devicePixelRatio || 1;
    js._videoWidth = E().W(); js._videoHeight = E().H();
    try { js.resize(Math.round(v.w * z * dpr), Math.round(v.h * z * dpr), v.y, v.x, true); } catch (e) { /* */ }
    Object.assign(subCv.style, { left: v.x + 'px', top: v.y + 'px', width: v.w + 'px', height: v.h + 'px' });
  }
  function sync() { if (js) js.setCurrentTime(!E().playing, E().T, 1); }
  let lastSync = 0;
  SC.on('time', () => { const n = performance.now(); if (!E().playing || n - lastSync > 900) { lastSync = n; sync(); } });
  SC.on('play', sync);
  SC.on('stagelayout', layout);
  SC.on('open', () => { destroy(); assKey = ''; setTimeout(() => ensureJs().catch(SC.err), 200); });
  SC.on('close', destroy);
  let trackT = null;
  SC.on('data', () => {
    clearTimeout(trackT);
    trackT = setTimeout(async () => { const t = await U.ass(); if (js) { js.setTrack(t); sync(); } else ensureJs().catch(SC.err); }, 200);
    if (SC.Side.cur() === 'subs' && !$('#pane-subs').contains(document.activeElement)) U.render();
  });

  // ================================================================ 面板
  U.render = function () {
    const p = $('#pane-subs');
    p.innerHTML = '';
    if (!S.data) return;
    const sub = S.data.subs, st = sub.style;
    const ed = (fn) => SC.edit(fn, 'subs');
    // 語音轉字幕
    const model = h('select', {}, h('option', { value: 'base' }, '快速（base）'), h('option', { value: 'small', selected: true }, '標準（small，建議）'), h('option', { value: 'medium' }, '精準（medium，較慢）'), h('option', { value: 'large-v3-turbo' }, '最精準（large-v3-turbo）'));
    const script = h('textarea', { class: 'inp', rows: 2, placeholder: '有講稿的話貼在這裡（每行一句），辨識出來的時間會對到正確的字。可省略。' });
    const deck = S.data.slides && S.data.slides.deck;
    const prog = h('div', { class: 'hint' });
    p.append(h('div', { class: 'psec' }, h('h4', {}, '🎙 語音轉字幕（本機免費辨識，不上傳）'),
      h('div', { class: 'prow' }, h('label', { class: 'plbl' }, h('span', {}, '辨識模型'), model)),
      script,
      deck && deck.some((s) => s.notes) ? h('button', { class: 'mini', onclick: () => { script.value = deck.map((s) => s.notes || '').join('\n').split(/[\n。！？]/).map((x) => x.trim()).filter(Boolean).join('\n'); } }, '📝 用投影片備忘稿當講稿') : null,
      h('div', { class: 'prow' }, h('button', { class: 'btn sm primary', disabled: !S.proj.editable || SC.LOCAL_NO_ASR, onclick: () => runAsr(model.value, script.value, prog) }, asrJob ? '辨識中…' : '開始辨識'),
        h('button', { class: 'btn sm', onclick: addLine, disabled: !S.proj.editable }, '＋ 在目前時間加一句')), prog));
    // 樣式
    p.append(h('div', { class: 'psec' }, h('h4', {}, '🅰 字幕樣式'),
      h('div', { class: 'prow' },
        h('label', { class: 'plbl' }, h('span', {}, '大小'), SC.selectEl(['40', '小'], ['56', '中'], ['72', '大'], ['90', '特大'], String(st.size || 56), (v) => ed(() => { st.size = +v; }))),
        h('label', { class: 'plbl' }, h('span', {}, '位置'), SC.selectEl(['bottom', '下方'], ['top', '上方'], ['middle', '中間'], st.pos || 'bottom', (v) => ed(() => { st.pos = v; })))),
      h('div', { class: 'prow' },
        h('label', { class: 'plbl' }, h('span', {}, '文字'), colorIn(st.color || '#FFFFFF', (v) => ed(() => { st.color = v; }))),
        h('label', { class: 'plbl' }, h('span', {}, '外框'), colorIn(st.outline || '#101820', (v) => ed(() => { st.outline = v; }))),
        h('label', { class: 'inline' }, chk(st.box, (v) => ed(() => { st.box = v; })), '黑底'),
        h('label', { class: 'inline' }, chk(st.bold !== false, (v) => ed(() => { st.bold = v; })), '粗體'))));
    // 動態特效
    const list = FX.LIST.slice().sort((a, b) => (U.RECOMMENDED.indexOf(a.id) + 1 || 99) - (U.RECOMMENDED.indexOf(b.id) + 1 || 99));
    const fxSel = h('select', { class: 'inp' }, h('option', { value: '' }, '（無：一般字幕）'),
      h('optgroup', { label: '推薦給講解字幕' }, list.filter((f) => U.RECOMMENDED.includes(f.id)).map((f) => h('option', { value: f.name }, f.name + '（' + f.cat + '）'))),
      h('optgroup', { label: '其他特效' }, list.filter((f) => !U.RECOMMENDED.includes(f.id)).map((f) => h('option', { value: f.name }, f.name + '（' + f.cat + '）'))),
      (FX.custom || []).length ? h('optgroup', { label: '我的特效' }, FX.custom.map((c) => h('option', { value: c.name }, c.name))) : null);
    fxSel.value = sub.effect || '';
    fxSel.addEventListener('change', () => ed(() => { sub.effect = fxSel.value; sub.params = {}; }));
    const def = sub.effect ? FX.find(sub.effect) : null;
    const pbox = h('div', {});
    if (def && def.def) {
      const prm = FX.params(def.def, Object.assign({}, SPEECH_DEFAULT, { 未唱顏色: st.color || '#FFFFFF', 唱過顏色: st.color2 || '#FFE14D', 外框顏色: st.outline || '#101820' }, sub.params || {}));
      for (const x of def.def.params) {
        let inp;
        const set = (v) => ed(() => { sub.params = Object.assign({}, sub.params, { [x.k]: v }); });
        if (x.type === 'color') inp = colorIn(prm[x.k], set);
        else if (x.type === 'select') inp = SC.selectEl(...x.options.map((o) => [o, o]), prm[x.k], set);
        else if (x.type === 'bool') inp = chk(prm[x.k], set);
        else { inp = h('input', { type: 'number', class: 'num', value: prm[x.k], min: x.min, max: x.max, step: x.step || 1 }); inp.addEventListener('change', () => set(+inp.value)); }
        pbox.append(h('label', { class: 'plbl', title: x.desc || '' }, h('span', {}, x.k + (x.unit ? '（' + x.unit + '）' : '')), inp));
      }
    }
    p.append(h('div', { class: 'psec' }, h('h4', {}, '✨ 字幕動態特效'),
      fxSel, def && def.def ? h('p', { class: 'hint' }, def.def.desc + (sub.lines.some((l) => l.syls) ? '　每個字照講話的時間出現。' : '　（沒有逐字時間的句子會平均分配）')) : null, pbox,
      h('p', { class: 'hint' }, '也可以請 AI 助理（MCP）用函數名稱套用，例如「把字幕改成 依序飛入(間隔=60)」。')));
    // 字幕清單
    const box = h('div', { class: 'sublist' });
    (sub.lines || []).slice().sort((a, b) => a.t0 - b.t0).forEach((l) => {
      const ta = h('input', { class: 'inp', value: l.text, onchange: (e) => ed(() => { l.text = e.target.value; if (l.syls && l.syls.map((s) => s.text).join('') !== l.text) delete l.syls; }) });
      box.append(h('div', { class: 'subrow' + (S.sel && S.sel.id === l.id ? ' sel' : ''), 'data-id': l.id },
        h('button', { class: 'mini t', title: '跳到這一句', onclick: () => { S.sel = { type: 'sub', id: l.id }; E().seek(l.t0); E().refreshSel(); } }, SC.fmtTime(l.t0, true)),
        ta, h('button', { class: 'mini', title: '刪除這一句', onclick: () => ed(() => { sub.lines = sub.lines.filter((x) => x !== l); }) }, '✕')));
    });
    p.append(h('div', { class: 'psec' }, h('h4', {}, '💬 字幕（' + (sub.lines || []).length + ' 句）'),
      (sub.lines || []).length ? h('div', { class: 'prow' }, h('button', { class: 'mini', onclick: () => SC.Export.subtitleFile('srt') }, '存成 SRT'), h('button', { class: 'mini', onclick: () => SC.Export.subtitleFile('vtt') }, '存成 VTT'),
        h('button', { class: 'mini', onclick: importSubs }, '匯入字幕檔'), h('button', { class: 'mini', onclick: async () => { if (await SC.confirm('清除全部字幕？', '清除', true)) ed(() => { sub.lines = []; }); } }, '全部清除'))
        : h('div', { class: 'prow' }, h('button', { class: 'mini', onclick: importSubs }, '匯入字幕檔（SRT／VTT／ASS）')),
      box));
  };
  U.focusLine = (id) => { U.render(); const el = $('#pane-subs [data-id="' + id + '"] input'); if (el) { el.scrollIntoView({ block: 'center' }); el.focus(); } };
  function colorIn(v, on) { const i = h('input', { type: 'color', value: v }); i.addEventListener('change', () => on(i.value.toUpperCase())); return i; }
  function chk(v, on) { const i = h('input', { type: 'checkbox', checked: !!v }); i.addEventListener('change', () => on(i.checked)); return i; }
  function addLine() {
    const t = +E().T.toFixed(2);
    const l = { id: SC.uid(), t0: t, t1: +(t + 3).toFixed(2), text: '新的字幕' };
    SC.edit(() => S.data.subs.lines.push(l), 'subs');
    U.focusLine(l.id);
  }
  async function importSubs() {
    const fs = await SC.pickFiles('sub');
    if (!fs.length) return;
    try {
      const text = await SC.readTextFile(fs[0]);
      const doc = A.load(text, typeof fs[0] === 'string' ? fs[0] : fs[0].name);
      const lines = doc.events.filter((e) => !e.comment && A.plain(e.text).trim()).map((e) => ({ id: SC.uid(), t0: e.start / 1000, t1: e.end / 1000, text: A.plain(e.text).trim() }));
      SC.edit(() => { S.data.subs.lines = lines; }, 'subs');
      SC.toast('已匯入 ' + lines.length + ' 句字幕', 'ok');
    } catch (e) { SC.err(e); }
  }

  // 辨識結果（每個字都有時間）→ 一句一句（太長的切開，最多約 18 個字）
  U.fromAsr = function (rows) {
    const out = [];
    const MAX = 18, PUNC = /[，。！？、；：,.!?;:]/;
    for (const r of rows || []) {
      const syls = (r.syls || []).filter((s) => s.text && s.text.trim());
      if (!syls.length) { if (r.text) out.push({ id: SC.uid(), t0: r.start, t1: r.end, text: r.text }); continue; }
      let cur = [];
      const flush = () => {
        const clean = cur.filter((s) => !PUNC.test(s.text) || cur.length === 1);
        if (clean.length) out.push({ id: SC.uid(), t0: +clean[0].t0.toFixed(2), t1: +clean[clean.length - 1].t1.toFixed(2), text: clean.map((s) => s.text).join(''), syls: clean.map((s) => ({ t0: +s.t0.toFixed(3), t1: +s.t1.toFixed(3), text: s.text })) });
        cur = [];
      };
      syls.forEach((s, i) => {
        const gap = i ? s.t0 - syls[i - 1].t1 : 0;
        if (cur.length && (gap > 0.6 || cur.length >= MAX)) flush();
        cur.push(s);
        if (PUNC.test(s.text) && cur.length >= 6) flush();
      });
      flush();
    }
    for (let i = 0; i + 1 < out.length; i++) if (out[i + 1].t0 - out[i].t1 < 0.25 && out[i + 1].t0 > out[i].t1) out[i].t1 = out[i + 1].t0;
    return out;
  };
  async function runAsr(model, script, prog) {
    if (asrJob) return;
    if (!SC.totalDur()) return SC.toast('先錄一段有聲音的影片', 'err');
    if ((S.data.subs.lines || []).length && !(await SC.confirm('辨識結果會取代目前的 ' + S.data.subs.lines.length + ' 句字幕，要繼續嗎？', '繼續'))) return;
    try {
      const r = await SC.api('asr_start', { pid: S.proj.id, model, script });
      asrJob = r.job;
      const pid = S.proj.id;
      for (;;) {
        await new Promise((res) => setTimeout(res, 800));
        const j = await SC.get('asr_job', { id: asrJob });
        prog.textContent = j.msg + (j.pct ? '（' + Math.round(j.pct) + '%）' : '');
        if (j.state === 'done') {
          if (!S.proj || S.proj.id !== pid) break;
          const lines = U.fromAsr(j.lines);
          SC.edit(() => { S.data.subs.lines = lines; }, 'subs');
          SC.toast('語音轉字幕完成：' + lines.length + ' 句', 'ok');
          break;
        }
        if (j.state === 'error') throw new Error(j.error);
        if (j.state === 'cancel') break;
      }
    } catch (e) { SC.err(e); } finally { asrJob = null; if (SC.Side.cur() === 'subs') U.render(); }
  }
})();
