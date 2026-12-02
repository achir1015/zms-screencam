/* 右側面板：✨特效（點一下就套用、調參數、另存成我的特效、匯入網路特效範本）、🅰樣式、🛠工具；以及函數一覽、模板說明、Aegisub 功能對照。 */
(function () {
  const SC = window.SC;
  const { $, $$, h } = SC;
  const A = SC.ASS, FX = SC.FX, S = SC.S;
  const SD = (SC.Side = {});
  let cat = '全部', curFx = '經典填色', params = {}, targetStyle = '', styleSel = null;

  SD.tab = function (name, sub) {
    $$('#side-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
    $$('.side-pane').forEach((p) => p.classList.toggle('on', p.id === 'pane-' + name));
    if (name === 'fx' && sub) { cat = sub; renderFx(); }
    if (name === 'style') renderStyles();
    if (name === 'tools') renderTools();
    if (name === 'lyrics' && SC.Lyrics) SC.Lyrics.renderPane();
  };
  $$('#side-tabs button').forEach((b) => b.addEventListener('click', () => SD.tab(b.dataset.tab)));

  // ================================================================ 特效
  const CATS = ['全部', '卡拉OK填色', '字的動作', '光影', '進場', '退場', '裝飾', '我的特效'];
  function fxList() {
    const all = FX.LIST.map((d) => ({ name: d.name, def: d, cat: d.cat }));
    const mine = FX.custom.map((c) => ({ name: c.name, custom: c, def: FX.BY[c.base], cat: '我的特效' }));
    if (cat === '全部') return all;
    if (cat === '我的特效') return mine;
    return all.filter((x) => x.cat === cat);
  }
  function renderFx() {
    const pane = $('#pane-fx');
    pane.innerHTML = '';
    if (!S.doc) return;
    const applied = (S.doc.fx && S.doc.fx.applied) || [];
    pane.append(h('div', { class: 'fx-cats' }, CATS.map((c) => h('button', { class: c === cat ? 'on' : '', onclick: () => { cat = c; renderFx(); } }, c))));
    if (applied.length || S.doc.events.some(SC.isTpl)) {
      pane.append(h('div', { class: 'applied-list' }, '目前套用：', applied.length ? applied.flatMap((a, i) => [i ? '、' : '', h('b', {}, a.effect), '（' + a.style + '）']) : h('b', {}, '字幕裡的模板行'),
        ' ', h('button', { class: 'mini', onclick: () => SC.runCommand('套用卡拉OK模板()').catch(SC.err), title: '字幕或時間改過以後，重新產生特效' }, '↻ 重新套用'),
        ' ', h('button', { class: 'mini', onclick: () => SC.runCommand('清除特效()').catch(SC.err) }, '🧹 清除')));
    }
    const grid = h('div', { class: 'fx-grid' });
    const list = fxList();
    if (cat === '我的特效') {
      pane.append(h('div', { class: 'fx-acts', style: { marginBottom: '8px' } },
        h('button', { class: 'btn sm primary', onclick: () => SD.importTemplate(), disabled: !SC.can('FX', 2) }, '📥 匯入特效範本檔（.ass）'),
        h('span', { class: 'hint', style: { padding: 0 } }, '網路上分享的 Aegisub 特效（雪花、下雨、荷花…）匯入後就變成一個函數，點一下套用。')));
      if (!list.length) pane.append(h('p', { class: 'hint' }, '還沒有自訂特效。可以在內建特效調好參數後按「⭐ 另存成我的特效」，或匯入網路下載的 .ass 特效範本。'));
    }
    for (const it of list) {
      const c = h('canvas', { width: 120, height: 46 });
      const on = it.name === curFx;
      const isApplied = applied.some((a) => a.effect === it.name);
      grid.append(h('div', { class: 'fx-card' + (on ? ' on' : ''), title: (it.def ? it.def.desc : '') + '\n（點一下套用，下面可以調參數）', onclick: () => pick(it) },
        c, h('div', { class: 'n' }, it.name), isApplied ? h('span', { class: 'applied' }, '使用中') : null));
      thumbs.push({ c, id: it.custom ? (it.custom.lines ? 'tpl' : (it.def || {}).id) : it.def.id, name: it.name });
    }
    pane.append(grid);
    const sel = list.find((x) => x.name === curFx) || null;
    if (sel) pane.append(detail(sel));
  }
  async function pick(it) {
    const same = curFx === it.name;
    curFx = it.name;
    if (!same) params = it.custom ? Object.assign({}, it.custom.params || {}) : {};
    renderFx();
    if (!SC.can('FX', 1)) return SC.toast('您沒有套用特效的權限', 'err');
    await applyCurrent(true);
  }
  async function applyCurrent(play) {
    if (!S.doc) return;
    const b = SC.busy('套用「' + curFx + '」…');
    try {
      const r = await FX.apply(S.doc, curFx, params, { style: targetStyle || undefined });
      SC.setDoc(r.doc, 'fx');
      SC.toast('已套用「' + r.effect + '」：' + r.lines + ' 句' + (r.split ? '（自動拆字 ' + r.split + ' 句）' : '') + (r.log && r.log.length ? '\n' + r.log.join('\n').slice(0, 300) : ''), 'ok');
      if (play) { const e = SC.curEv(); if (e && SC.isLyric(e)) SC.Preview.play(Math.max(0, e.start - 700), e.end + 400); }
    } catch (e) { SC.err(e); } finally { b.close(); }
  }
  function fnText(name, def, p) {
    if (!def) return name + '()';
    const diff = def.params.filter((x) => p[x.k] !== undefined && String(p[x.k]) !== String(x.def)).map((x) => x.k + '=' + p[x.k]);
    return name + '(' + diff.join(', ') + ')';
  }
  function detail(it) {
    const def = it.def;
    const box = h('div', { class: 'fx-detail' });
    box.append(h('h4', {}, it.name, it.custom ? h('span', { class: 'badge', style: { marginLeft: '6px' } }, it.custom.lines ? 'Aegisub 範本' : '我的特效') : null),
      h('div', { class: 'desc' }, it.custom && it.custom.lines ? '匯入的 Aegisub 特效範本（' + it.custom.lines.length + ' 行模板' + (it.custom.lua ? '，用 Lua 引擎執行' : '') + '）。' : def ? def.desc : ''));
    // 套用到哪個樣式
    const styles = S.doc.styles.map((s) => s.Name);
    styleSel = SC.selectEl(['', '自動（主要歌詞樣式：' + FX.mainStyle(S.doc) + '）'], ...styles.map((n) => [n, n]), targetStyle, (v) => { targetStyle = v; });
    box.append(h('div', { class: 'prm' }, h('label', {}, '套用到樣式'), styleSel, h('span')));
    if (def && !(it.custom && (it.custom.lines || it.custom.template))) {
      const p = FX.params(def, params);
      for (const x of def.params) {
        let inp, val = h('span', { class: 'v' });
        if (x.type === 'color') { inp = h('input', { type: 'color', value: p[x.k] }); inp.addEventListener('input', () => { params[x.k] = inp.value; fnBox.textContent = fnText(it.name, def, FX.params(def, params)); }); }
        else if (x.type === 'num') {
          inp = h('input', { type: 'range', min: x.min, max: x.max, step: x.step, value: p[x.k] });
          val.textContent = p[x.k] + (x.unit ? '' : '');
          inp.addEventListener('input', () => { params[x.k] = +inp.value; val.textContent = inp.value; fnBox.textContent = fnText(it.name, def, FX.params(def, params)); });
        } else if (x.type === 'select') inp = SC.selectEl(...x.options.map((o) => [o, o]), p[x.k], (v) => { params[x.k] = v; fnBox.textContent = fnText(it.name, def, FX.params(def, params)); });
        else { inp = h('input', { type: 'checkbox', checked: !!p[x.k] }); inp.addEventListener('change', () => { params[x.k] = inp.checked; }); }
        inp.addEventListener('change', () => applyCurrent(true));
        box.append(h('div', { class: 'prm', title: x.desc || '' }, h('label', {}, x.k + (x.unit ? '（' + x.unit + '）' : '')), inp, val));
      }
    }
    const fnBox = h('div', { class: 'fx-fn', title: '這就是這個特效的「函數名稱」：可以打在下方「函數指令」框，或讓 AI 助理（MCP）呼叫。點一下放進指令框。', onclick: () => { $('#cmd-input').value = fnBox.textContent; $('#cmd-input').focus(); } },
      def ? fnText(it.name, def, FX.params(def, params)) : it.name + '()');
    box.append(fnBox);
    box.append(h('div', { class: 'fx-acts' },
      h('button', { class: 'btn sm primary', onclick: () => applyCurrent(true), disabled: !SC.can('FX', 1) }, '✨ 套用並播放本句'),
      h('button', { class: 'btn sm', onclick: () => SC.Preview.playLine() }, '▶ 播放本句'),
      def && !it.custom ? h('button', { class: 'btn sm', disabled: !SC.can('FX', 2), onclick: () => saveMine(it, def) }, '⭐ 另存成我的特效') : null,
      def && !(it.custom && it.custom.lines) ? h('button', { class: 'btn sm', onclick: () => showTemplate(it, def) }, '📜 看模板（進階）') : null,
      it.custom && it.custom.mine ? h('button', { class: 'btn sm danger', onclick: () => delMine(it.custom) }, '🗑 刪除') : null));
    return box;
  }
  async function saveMine(it, def) {
    const n = await SC.prompt('另存成我的特效', it.name + '（我的）', '特效名稱（也是函數名稱，例如「粉紅彈跳」）');
    if (!n) return;
    try {
      await SC.api('effect_save', { name: n, base: def.id, params: FX.params(def, params), shared: 1 });
      await SC.loadCustomFx();
      curFx = n; cat = '我的特效'; renderFx();
      SC.toast('已另存「' + n + '」，以後打「' + n + '()」就能套用', 'ok');
    } catch (e) { SC.err(e); }
  }
  async function delMine(c) {
    if (!(await SC.confirm('刪除自訂特效「' + c.name + '」？（已經套用在歌曲裡的效果不會消失）', '刪除', true))) return;
    try { await SC.api('effect_delete', { id: c.id }); await SC.loadCustomFx(); curFx = '經典填色'; renderFx(); } catch (e) { SC.err(e); }
  }
  function showTemplate(it, def) {
    const txt = FX.toTemplateText(def, Object.assign({}, it.custom ? it.custom.params : {}, params));
    SC.dialog({ title: '「' + it.name + '」的卡拉OK模板（進階）', width: '760px', body: h('div', {},
      h('p', { class: 'hint', style: { padding: 0 } }, '套用特效時，程式會把這些模板行放進字幕（註解行，演員欄寫「特效:' + it.name + '」），再由卡拉OK模板執行器產生 fx 行。每行格式：修飾語｜模板內容。想自己改，可以在字幕格直接編輯那些模板行，再按「自動化 → 套用卡拉OK模板」。'),
      h('div', { class: 'code' }, txt)), buttons: [{ label: '複製', onClick: async () => { await navigator.clipboard.writeText(txt).catch(() => 0); SC.toast('已複製', 'ok'); return false; } }, { label: '關閉', primary: true, value: true }] });
  }
  // 匯入 Aegisub 特效範本 .ass
  SD.importTemplate = async function () {
    if (!SC.can('FX', 2)) return SC.toast('您沒有匯入特效的權限', 'err');
    const fs = await SC.pickFiles('sub');
    if (!fs.length) return;
    try {
      const text = await SC.readTextFile(fs[0]);
      const t = FX.importTemplate(text, fs[0].name.replace(/\.[^.]+$/, '').replace(/[-_ ]?(卡拉OK|karaoke|template)/ig, ''));
      const nameInp = h('input', { class: 'inp', value: t.name });
      const applyNow = h('input', { type: 'checkbox', checked: !!S.doc });
      const ok = await SC.dialog({ title: '匯入特效範本', body: h('div', {},
        h('p', {}, '「' + fs[0].name + '」裡有 ' + t.count + ' 行卡拉OK模板' + (t.lua ? '（Lua 寫法，用 Aegisub 原版模板執行器跑）' : '') + '，主要樣式「' + t.mainStyle + '」。'),
        h('label', { class: 'fld' }, '取個名字（之後打「名字()」就能套用）', nameInp),
        S.doc ? h('label', { class: 'inline' }, applyNow, '馬上套用到目前這首歌') : null,
        h('p', { class: 'hint', style: { padding: 0 } }, '套用時，範本裡主要樣式的模板會自動改成您的歌詞樣式，不用自己複製貼上模板行。')),
      buttons: [{ label: '取消', value: false }, { label: '匯入', primary: true, value: true }] });
      if (!ok) return;
      const name = nameInp.value.trim() || t.name;
      await SC.api('effect_save', { name, base: 'lua', params: {}, template: JSON.stringify({ lines: t.lines, mainStyle: t.mainStyle, styles: t.styles, lua: t.lua }), shared: 1 });
      await SC.loadCustomFx();
      curFx = name; cat = '我的特效';
      SD.tab('fx');
      renderFx();
      if (applyNow.checked && S.doc) await applyCurrent(true);
    } catch (e) { SC.err(e); }
  };

  // 縮圖動畫（示意）
  const thumbs = [];
  function anim(ts) {
    for (const t of thumbs.splice(0, thumbs.length)) live.push(t);
    for (let i = live.length - 1; i >= 0; i--) {
      const { c, id } = live[i];
      if (!c.isConnected) { live.splice(i, 1); continue; }
      drawThumb(c, id, ts);
    }
    requestAnimationFrame(anim);
  }
  const live = [];
  requestAnimationFrame(anim);
  function drawThumb(c, id, ts) {
    const g = c.getContext('2d'), W = c.width, H = c.height;
    g.clearRect(0, 0, W, H);
    if (id === 'rain' || id === 'snow') { g.fillStyle = '#9cc8ff'; for (let k = 0; k < 7; k++) { const y = ((ts / (id === 'rain' ? 6 : 18) + k * 23) % (H + 10)) - 8, x = (k * 19 + (id === 'rain' ? -y * 0.3 : Math.sin(ts / 400 + k) * 4)) % W; if (id === 'rain') g.fillRect(x, y, 1, 8); else { g.fillStyle = '#fff'; g.fillText('❄', x, y); } } }
    const txt = '月亮代表', n = txt.length, cyc = 2400, t = (ts % cyc) / cyc * (n + 1.5);
    g.font = 'bold 19px "Microsoft JhengHei"'; g.textBaseline = 'middle';
    const cw = 23, x0 = (W - cw * n) / 2;
    for (let i = 0; i < n; i++) {
      const p = Math.max(0, Math.min(1, t - i));             // 0 還沒唱、0～1 唱到、1 唱過
      const on = p > 0 && p < 1, sung = p >= 1 || on;
      let x = x0 + i * cw, y = H / 2 + 2, s = 1, rot = 0, a = 1;
      const pk = Math.sin(Math.PI * p);
      if (id === 'bounce' && on) y -= 9 * pk;
      if ((id === 'pop' || id === 'heartbeat' || id === 'zoomin') && on) s = 1 + 0.4 * pk;
      if (id === 'stretch' && on) s = 1 + 0.3 * pk;
      if (id === 'spin' && on) rot = p * Math.PI * 2;
      if (id === 'wave') y += Math.sin(ts / 200 + i) * 3;
      if (id === 'shake' && on) { x += (Math.random() - 0.5) * 4; y += (Math.random() - 0.5) * 4; }
      if (id === 'typewriter' && p <= 0) a = 0;
      if ((id === 'rise' || id === 'drop') && p <= 0) { a = Math.max(0, 1 + (t - i) * 3); y += (id === 'rise' ? 8 : -8) * (1 - a); }
      if (id === 'flyin') { const q = Math.min(1, (ts % cyc) / 600 - i * 0.12); a = Math.max(0, q); y += 14 * (1 - Math.max(0, q)); }
      if ((id === 'scatter' || id === 'flyup') && p >= 1) { a = Math.max(0, 1 - (t - i - 1) * 1.5); if (id === 'flyup') y -= 12 * (1 - a); }
      if (id === 'focus' && p <= 0) g.filter = 'blur(2px)'; else g.filter = 'none';
      g.save(); g.globalAlpha = a; g.translate(x + cw / 2, y); g.rotate(rot); g.scale(s, s);
      let col = sung ? '#3cc8ff' : '#fff';
      if (id === 'rainbow' && sung) col = A.hsv(i * 50, 0.85, 1);
      if (id === 'neon') { g.shadowColor = '#ff3db8'; g.shadowBlur = on ? 10 : 4; }
      if (id === 'glow' && on) { g.shadowColor = '#7fe3ff'; g.shadowBlur = 14 * pk; }
      if (id === 'gradient' && on) col = 'rgb(' + Math.round(255 - 195 * p) + ',' + Math.round(255 - 55 * p) + ',255)';
      g.lineWidth = id === 'outline' && on ? 5 : 3; g.strokeStyle = id === 'outline' && on ? '#fff' : '#10204a';
      if (id === 'kf' || id === 'wipe') {
        g.strokeText(txt[i], -cw / 2 + 1, 0); g.fillStyle = '#fff'; g.fillText(txt[i], -cw / 2 + 1, 0);
        if (p > 0) { g.save(); g.beginPath(); g.rect(-cw / 2, -15, cw * Math.min(1, p), 30); g.clip(); g.fillStyle = '#3cc8ff'; if (id === 'wipe') { g.strokeStyle = '#fff'; g.strokeText(txt[i], -cw / 2 + 1, 0); } g.fillText(txt[i], -cw / 2 + 1, 0); g.restore(); }
      } else { g.strokeText(txt[i], -cw / 2 + 1, 0); g.fillStyle = col; g.fillText(txt[i], -cw / 2 + 1, 0); }
      g.restore();
      if (on && (id === 'hearts' || id === 'stars' || id === 'notes')) { g.fillStyle = id === 'hearts' ? '#ff5fa8' : '#ffe36e'; g.font = '12px sans-serif'; g.fillText(id === 'hearts' ? '♥' : id === 'stars' ? '✦' : '♪', x + cw / 2, id === 'notes' ? 4 + 12 * p : 12 - 10 * p); g.font = 'bold 19px "Microsoft JhengHei"'; }
      if (id === 'scatter' && p >= 1 && a > 0) { g.fillStyle = 'rgba(60,200,255,' + a + ')'; for (let k = 0; k < 4; k++) g.fillRect(x + cw / 2 + Math.cos(k * 1.7) * (1 - a) * 16, y + Math.sin(k * 1.7) * (1 - a) * 16, 2, 2); }
    }
    g.filter = 'none';
    if (id === 'tpl') { g.fillStyle = '#c9a8ff'; g.font = '10px sans-serif'; g.fillText('Aegisub 範本', 4, 9); }
  }

  // ================================================================ 樣式
  let curStyle = null;
  function renderStyles() {
    const pane = $('#pane-style');
    pane.innerHTML = '';
    if (!S.doc) return;
    const ro = !S.proj.editable;
    if (!curStyle || !S.doc.styles.find((s) => s.Name === curStyle)) curStyle = FX.mainStyle(S.doc);
    const list = h('div', { class: 'st-list' });
    for (const s of S.doc.styles) {
      const n = S.doc.events.filter((e) => e.style === s.Name && SC.isLyric(e)).length;
      list.append(h('div', { class: 'st-item' + (s.Name === curStyle ? ' on' : ''), onclick: () => { curStyle = s.Name; renderStyles(); } },
        h('span', { class: 'sw', style: { background: A.toHex(s.PrimaryColour) } }), h('span', { class: 'sw', style: { background: A.toHex(s.SecondaryColour) } }),
        h('b', {}, s.Name), h('span', { class: 'hint', style: { padding: 0 } }, s.Fontname + ' ' + s.Fontsize + '｜' + n + ' 句')));
    }
    pane.append(h('div', { class: 'fx-acts', style: { marginTop: 0, marginBottom: '6px' } },
      h('button', { class: 'btn sm', disabled: ro, onclick: () => newStyle(false) }, '＋ 新樣式'), h('button', { class: 'btn sm', disabled: ro, onclick: () => newStyle(true) }, '⧉ 複製'),
      h('button', { class: 'btn sm', disabled: ro, onclick: renameStyle }, '✏ 改名'), h('button', { class: 'btn sm', disabled: ro || S.doc.styles.length < 2, onclick: delStyle }, '🗑 刪除'),
      h('button', { class: 'btn sm', disabled: ro, onclick: () => SD.toolDialog('雙語字幕'), title: '建立第二語言樣式並複製時間軸' }, '🌐 雙語')), list);
    const s = A.style(S.doc, curStyle);
    const f = h('div', { class: 'st-form', style: { marginTop: '8px' } });
    const upd = (k, v) => SC.edit(() => { s[k] = v; }, 'style');
    const row = (label, el, title) => h('div', { class: 'prm', title: title || '' }, h('label', {}, label), el);
    const fontSel = h('input', { class: 'inp', value: s.Fontname, list: 'font-list', disabled: ro });
    const dl = h('datalist', { id: 'font-list' });
    SC.fontNames().then((ns) => { for (const n of ns) dl.append(h('option', { value: n })); }).catch(() => 0);
    fontSel.addEventListener('change', () => upd('Fontname', fontSel.value.trim() || 'Noto Sans TC'));
    const numIn = (k, min, max, step) => { const i = h('input', { class: 'num', type: 'number', min, max, step: step || 1, value: s[k], disabled: ro }); i.addEventListener('change', () => upd(k, +i.value)); return i; };
    const colIn = (k) => {
      const c = h('input', { type: 'color', value: A.toHex(s[k]), disabled: ro });
      const al = h('input', { type: 'range', min: 0, max: 255, value: 255 - A.alphaOf(s[k]), title: '不透明度', style: { width: '70px' }, disabled: ro });
      const go = () => upd(k, A.fromHex(c.value, 255 - +al.value));
      c.addEventListener('change', go); al.addEventListener('change', go);
      return h('span', { class: 'inline' }, c, al);
    };
    const chk = (k, label) => { const i = h('input', { type: 'checkbox', checked: !!+s[k], disabled: ro }); i.addEventListener('change', () => upd(k, i.checked ? -1 : 0)); return h('label', { class: 'inline' }, i, label); };
    const AN = { 7: ['↖', '左上'], 8: ['↑', '上方置中'], 9: ['↗', '右上'], 4: ['←', '左邊中間'], 5: ['●', '正中間'], 6: ['→', '右邊中間'], 1: ['↙', '左下'], 2: ['↓', '下方置中'], 3: ['↘', '右下'] };
    const an = h('span', { class: 'inline', style: { alignItems: 'center', gap: '8px' } },
      h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3,30px)', gap: '2px' } }, [7, 8, 9, 4, 5, 6, 1, 2, 3].map((n) => h('button', { class: 'mini', disabled: ro, style: { background: +s.Alignment === n ? 'var(--kara)' : '', color: +s.Alignment === n ? '#fff' : '' }, onclick: () => upd('Alignment', n), title: AN[n][1] }, AN[n][0]))),
      h('span', { class: 'hint', style: { padding: 0 } }, '目前：' + ((AN[+s.Alignment] || AN[2])[1])));
    // 字的粗細：ASS 的 Bold 欄位可以放字重（0＝一般、-1＝粗、其他數字＝100～900 的字重）
    const W = [['300', '細'], ['0', '一般'], ['500', '中等'], ['600', '中粗'], ['-1', '粗'], ['900', '特粗']];
    const wv = String(+s.Bold === 1 ? -1 : +s.Bold === 700 ? -1 : +s.Bold === 400 ? 0 : +s.Bold || 0);
    const wsel = SC.selectEl(...(W.some((x) => x[0] === wv) ? W : W.concat([[wv, '字重 ' + wv]])), wv, (v) => upd('Bold', +v));
    wsel.disabled = ro; wsel.style.width = '84px';
    f.append(h('div', { class: 'sec-h' }, '「' + s.Name + '」樣式'), row('字型', h('div', {}, fontSel, dl, SC.LOCAL ? h('button', { class: 'btn sm', disabled: ro, style: { marginTop: '4px' }, title: '線上版只內建 Noto Sans TC；可以匯入自己的 TTF／OTF 字型檔', onclick: importFont }, '＋ 匯入字型檔') : null)), row('大小', numIn('Fontsize', 4, 400)),
      row('唱過／主要色', colIn('PrimaryColour'), '主要顏色；卡拉OK唱過後的顏色'), row('未唱色', colIn('SecondaryColour'), '卡拉OK還沒唱到的顏色'),
      row('外框色', colIn('OutlineColour')), row('陰影色', colIn('BackColour')),
      row('粗細', wsel, '字的粗細（內建的 Noto Sans TC 有細到特粗；其他字型沒有的粗細會用最接近的）'), row('字體', h('span', { class: 'inline' }, chk('Italic', '斜'), chk('Underline', '底線'), chk('StrikeOut', '刪除線'))),
      row('外框粗細', numIn('Outline', 0, 50, 0.5)), row('陰影距離', numIn('Shadow', 0, 50, 0.5)),
      row('外框樣式', (() => { const sel = SC.selectEl(['1', '外框＋陰影'], ['3', '不透明底框'], String(s.BorderStyle || 1), (v) => upd('BorderStyle', +v)); sel.disabled = ro; return sel; })()),
      row('擺放位置', an, '字幕在畫面上的位置：上／中／下 × 左／中／右'),
      row('離邊緣 左／右／上下', h('span', { class: 'inline' }, numIn('MarginL', 0, 4000), numIn('MarginR', 0, 4000), numIn('MarginV', 0, 4000))),
      row('縮放 寬／高 %', h('span', { class: 'inline' }, numIn('ScaleX', 1, 1000), numIn('ScaleY', 1, 1000))), row('字距', numIn('Spacing', -50, 200, 0.5)), row('旋轉角度', numIn('Angle', -360, 360)));
    pane.append(f);
  }
  async function importFont() {
    const inp = SC.h('input', { type: 'file', accept: '.ttf,.otf,.ttc,.woff,.woff2' });
    inp.onchange = async () => {
      const f = inp.files[0];
      if (!f) return;
      try {
        const a = await SC.LOCAL.addFont(f);
        SC.Preview.resetFonts();
        SC.edit(() => { A.style(S.doc, curStyle).Fontname = a.family || f.name.replace(/\.[^.]+$/, ''); }, 'style');
        SC.toast('已匯入字型「' + (a.family || f.name) + '」', 'ok');
        renderStyles();
      } catch (e) { SC.err(e); }
    };
    inp.click();
  }
  async function newStyle(copy) {
    const n = await SC.prompt(copy ? '複製樣式' : '新樣式', copy ? curStyle + '-複製' : '新樣式', '樣式名稱');
    if (!n) return;
    if (S.doc.styles.find((s) => s.Name === n)) return SC.toast('已經有這個樣式了', 'err');
    SC.edit(() => { S.doc.styles.push(copy ? Object.assign(A.clone(A.style(S.doc, curStyle)), { Name: n }) : A.defaultStyle(n)); }, 'style');
    curStyle = n; renderStyles();
  }
  async function renameStyle() {
    const n = await SC.prompt('樣式改名', curStyle, '新名稱');
    if (!n || n === curStyle) return;
    if (S.doc.styles.find((s) => s.Name === n)) return SC.toast('已經有這個樣式了', 'err');
    const old = curStyle;
    SC.edit(() => { A.style(S.doc, old).Name = n; for (const e of S.doc.events) if (e.style === old) e.style = n; }, 'style');
    curStyle = n; renderStyles();
  }
  async function delStyle() {
    const used = S.doc.events.filter((e) => e.style === curStyle).length;
    if (!(await SC.confirm('刪除樣式「' + curStyle + '」？' + (used ? '有 ' + used + ' 行用到它，會改成第一個樣式。' : ''), '刪除', true))) return;
    SC.edit(() => { S.doc.styles = S.doc.styles.filter((s) => s.Name !== curStyle); const f = S.doc.styles[0].Name; for (const e of S.doc.events) if (e.style === curStyle) e.style = f; }, 'style');
    curStyle = null; renderStyles();
  }

  // ================================================================ 工具
  function renderTools() {
    const pane = $('#pane-tools');
    pane.innerHTML = '';
    if (!S.doc) return;
    const list = h('div', { class: 'tool-list' });
    list.append(h('div', { class: 'sec-h', style: { marginTop: 0 } }, '套用與清除'));
    for (const n of ['套用卡拉OK模板', '清除特效']) list.append(toolBtn(n));
    list.append(h('div', { class: 'sec-h' }, '時間'));
    for (const n of ['時間平移', '自動前導', '連接相鄰', '延長顯示', '拆字', '重新拆字']) list.append(toolBtn(n));
    list.append(h('button', { class: 'btn sm', onclick: () => SC.Wave.tuneDialog() }, h('b', {}, '🎯 依波形細調時間（AI）'), h('small', {}, '依歌聲的起音點，把每個字自動對準')));
    list.append(h('div', { class: 'sec-h' }, '排版'));
    for (const n of ['雙語字幕', 'KTV雙行', '清理換行']) list.append(toolBtn(n));
    list.append(h('div', { class: 'sec-h' }, '標籤（Aegisub 內建巨集）'));
    for (const n of ['清除標籤', '清理標籤']) list.append(toolBtn(n));
    list.append(h('button', { class: 'btn sm', onclick: () => SC.Grid.selectOverlaps() }, h('b', {}, '選取重疊的行'), h('small', {}, '（對應 Aegisub「Select overlaps」）找出同樣式時間重疊的字幕')));
    list.append(h('div', { class: 'sec-h' }, '說明'));
    list.append(h('button', { class: 'btn sm', onclick: SD.functionHelp }, h('b', {}, 'ƒ 函數一覽'), h('small', {}, '所有特效與工具的函數名稱與參數')));
    list.append(h('button', { class: 'btn sm', onclick: SD.aegisubMap }, h('b', {}, '📗 Aegisub 功能對照'), h('small', {}, 'Aegisub 3.5.1 的功能在這裡的哪裡')));
    pane.append(list);
  }
  function toolBtn(name) {
    const t = FX.TOOLS[name];
    return h('button', { class: 'btn sm', disabled: !S.proj.editable, onclick: () => (t.params.length ? SD.toolDialog(name) : SC.runCommand(name + '()', { selectedOnly: S.sel.size > 1 }).catch(SC.err)) }, h('b', {}, name), h('small', {}, t.desc));
  }
  SD.toolDialog = async function (name) {
    const t = FX.TOOLS[name];
    if (!t || !S.doc) return;
    const vals = {};
    const body = h('div', {}, h('p', { class: 'hint', style: { padding: 0 } }, t.desc));
    for (const x of t.params) {
      let inp;
      if (x.type === 'select') inp = SC.selectEl(...x.options.map((o) => [o, o]), x.def, (v) => (vals[x.k] = v));
      else if (x.type === 'bool') { inp = h('input', { type: 'checkbox', checked: x.def }); inp.addEventListener('change', () => (vals[x.k] = inp.checked)); }
      else if (x.k === '翻譯') { inp = h('textarea', { class: 'lyr-box', placeholder: '第二語言（每行一句，對應原本的每一句；可以留空，之後再一句一句輸入）' }); inp.addEventListener('input', () => (vals[x.k] = inp.value)); }
      else { inp = h('input', { class: 'inp', value: x.def, type: x.type === 'num' ? 'number' : 'text', step: x.step || 'any' }); inp.addEventListener('input', () => (vals[x.k] = x.type === 'num' ? +inp.value : inp.value)); }
      vals[x.k] = x.def;
      body.append(h('label', { class: 'fld' }, x.k + (x.unit ? '（' + x.unit + '）' : ''), inp));
    }
    const onlySel = h('input', { type: 'checkbox', checked: S.sel.size > 1 });
    body.append(h('label', { class: 'inline' }, onlySel, '只處理選取的行（' + S.sel.size + ' 行）'));
    const ok = await SC.dialog({ title: name, width: '480px', body, buttons: [{ label: '取消', value: false }, { label: '執行', primary: true, value: true }] });
    if (!ok) return;
    const args = Object.entries(vals).map(([k, v]) => k + '=' + (typeof v === 'string' && /[,()\n=]/.test(v) ? '「' + v + '」' : v)).join(', ');
    try {
      const ctx = { selected: onlySel.checked ? new Set(S.sel) : null };
      const r = await FX.run(S.doc, name + '(' + args + ')', ctx);
      SC.setDoc(r.doc, 'tool');
      SC.toast(r.msg, 'ok');
    } catch (e) { SC.err(e); }
  };

  // ================================================================ 說明
  SD.functionHelp = function () {
    const body = h('div', {}, h('p', { class: 'hint', style: { padding: 0 } }, '在下方「ƒ 函數指令」框打函數名稱就會執行，參數用「名稱=值」，中間用逗號。顏色可以寫 #FF3366 或「紅、粉紅、金、天藍…」。AI 助理（MCP）也是呼叫同樣的函數。'));
    const tb = h('table', { class: 'grid' }, h('thead', {}, h('tr', {}, h('th', {}, '函數'), h('th', {}, '分類'), h('th', {}, '說明'), h('th', {}, '參數（預設）'))));
    const tbd = h('tbody');
    for (const d of FX.LIST) tbd.append(h('tr', {}, h('td', {}, h('code', {}, d.name + '()')), h('td', {}, d.cat), h('td', {}, d.desc), h('td', {}, d.params.map((x) => x.k + '=' + x.def).join('、'))));
    for (const c of FX.custom) tbd.append(h('tr', {}, h('td', {}, h('code', {}, c.name + '()')), h('td', {}, '我的特效'), h('td', {}, c.lines ? 'Aegisub 範本' : '根據「' + ((FX.BY[c.base] || {}).name || c.base) + '」'), h('td', {}, '')));
    for (const t of FX.toolList()) tbd.append(h('tr', {}, h('td', {}, h('code', {}, t.名稱 + '()')), h('td', {}, '工具'), h('td', {}, t.說明), h('td', {}, t.參數.map((x) => x.名稱 + '=' + x.預設).join('、'))));
    tb.append(tbd);
    body.append(tb, h('p', { class: 'hint' }, '範例：「彈跳(高度=30, 唱過顏色=粉紅)」「經典填色(填色方式=瞬間)」「雙語字幕(位置=上方)」「時間平移(秒=-0.25)」'));
    SC.dialog({ title: 'ƒ 函數一覽', width: '900px', body, buttons: [{ label: '關閉', primary: true, value: true }] });
  };
  SD.templateHelp = function () {
    const vars = [['$start／$end／$dur／$mid', '這個音節開始、結束、長度、中間（毫秒，相對於這一句開始）'], ['$kdur', '音節長度（百分之一秒，\\k 的單位）'], ['$si／$syln', '第幾個音節／這句共有幾個音節'], ['$x／$y', '音節在畫面上的位置（依樣式對齊）'],
      ['$left／$center／$right', '音節左邊、中間、右邊'], ['$top／$middle／$bottom', '音節上緣、中間、下緣'], ['$lstart／$lend／$ldur', '整句的開始、結束、長度'], ['$lleft…$lbottom', '整句的位置'], ['$layer／$style／$actor', '圖層、樣式、說話人']];
    const fns = [['retime("line",-300,200)', '輸出行時間：整句提早 0.3 秒、延後 0.2 秒（還有 syl、presyl、postsyl、preline、postline、start2syl、syl2end、sylpct、set）'],
      ['relayer(2)／restyle("名稱")', '改輸出行的圖層／樣式'], ['maxloop(n)／loopctl(j,n)', '控制 loop 次數'], ['remember("名",值)／recall.名', '記住一個值給後面用'],
      ['math.random(a,b)', '亂數（Lua 寫法也可以）'], ['col("#FF3366")／hsv(色相,飽和,亮度)', '產生 ASS 顏色 &HBBGGRR&（本程式加的）'], ['rand(a,b)／lerp(a,b,t)', '小數亂數／內插（本程式加的）']];
    const mods = [['once', '只執行一次（code 行）'], ['line [名稱]', '整句一行；同名合併'], ['pre-line', '整句前面加上文字'], ['syl', '每個音節一行（預設）'], ['char', '每個字一行'], ['multi', '每次高亮一行（#）'],
      ['all', '套用到所有樣式'], ['noblank', '跳過空白音節'], ['notext', '不輸出原文字（畫圖形用）'], ['keeptags', '保留原本的標籤'], ['fx 名稱', '只套用到有 \\-名稱 的音節'], ['loop n', '重複 n 次']];
    const tbl = (rows, a, b) => h('table', { class: 'grid' }, h('thead', {}, h('tr', {}, h('th', {}, a), h('th', {}, b))), h('tbody', {}, rows.map(([x, y]) => h('tr', {}, h('td', {}, h('code', {}, x)), h('td', {}, y)))));
    SC.dialog({ title: '📘 卡拉OK模板說明（進階）', width: '860px', body: h('div', {},
      h('p', {}, '一般使用不需要看這裡：點特效就會自動產生模板。想自己寫的話：在字幕格新增一行，勾「註解」，特效欄寫 ', h('code', {}, 'template syl'), '（或 code once…），文字寫模板內容，然後按「自動化 → 套用卡拉OK模板」。這和 Aegisub 的卡拉OK模板執行器（kara-templater）相同；網路下載的 Lua 範本會用 Aegisub 原版執行器跑，程式碼完全相容。'),
      h('div', { class: 'sec-h' }, '修飾語'), tbl(mods, '修飾語', '作用'), h('div', { class: 'sec-h' }, '變數'), tbl(vars, '變數', '意思'), h('div', { class: 'sec-h' }, '函數'), tbl(fns, '寫法', '作用'),
      h('div', { class: 'sec-h' }, '範例'), h('div', { class: 'code' }, 'Comment: template syl noblank\n!retime("line",-500,300)!{\\an5\\pos($center,$middle)\\fad(200,200)\\t(!$start+500!,!$mid+500!,\\fscx140\\fscy140)\\t(!$mid+500!,!$end+500!,\\fscx100\\fscy100)}')),
    buttons: [{ label: '關閉', primary: true, value: true }] });
  };
  // Aegisub 3.5.1 功能對照（依逆向擷取的內建選單與命令整理）
  SD.aegisubMap = function () {
    const rows = [
      ['檔案 → 開啟字幕／新字幕／儲存', '檔案 → 開啟字幕檔、自動儲存、輸出字幕檔', 'subtitle/open、subtitle/new、subtitle/save'],
      ['檔案 → 匯出字幕（SRT 等）', '檔案 → 輸出字幕檔（ASS／SRT／LRC／VTT／TXT）', 'subtitle/export'],
      ['影片 → 開啟影片／音訊 → 開啟音訊', '檔案 → 新增歌曲／替換音樂（MP3、MP4 都可以；影片自動取出聲音）', 'video/open、audio/open'],
      ['音訊 → 波形／頻譜', '波形區「頻譜」按鈕', 'audio/opt/spectrum'],
      ['卡拉OK模式（音節切割、拖曳）', '波形下方音節列：拖曳分隔線、右鍵合併／拆開', 'audio/karaoke'],
      ['時間 → 平移時間', '時間 → 時間平移…（函數：時間平移）', 'time/shift'],
      ['時間 → 時間後處理（前導、連接相鄰）', '時間 → 自動前導、連接相鄰、延長顯示', 'time/tap、tool/time/postprocess'],
      ['時間 → 對齊到影片', '時間 → 開始／結束＝播放位置（[ ]）', 'time/snap/start_video、end_video'],
      ['字幕 → 插入、複製、合併、拆開、交換', '字幕選單＋字幕格右鍵', 'subtitle/insert/*、edit/line/*'],
      ['字幕 → 樣式管理員', '右側「🅰 樣式」', 'tool/style/manager'],
      ['字幕 → 屬性（解析度）', '字幕 → 字幕屬性', 'subtitle/properties'],
      ['編輯 → 尋找／取代', '編輯 → 尋找與取代（Ctrl+H）', 'subtitle/find、edit/find_replace'],
      ['自動化 → 套用卡拉OK模板', '自動化 → 套用卡拉OK模板（函數：套用卡拉OK模板）', 'kara-templater.lua'],
      ['自動化 → 自動卡拉OK前導', '函數：自動前導()', 'karaoke-auto-leadin.lua'],
      ['自動化 → 清除標籤', '函數：清除標籤()', 'strip-tags.lua'],
      ['自動化 → 清理標籤', '函數：清理標籤()', 'cleantags-autoload.lua'],
      ['自動化 → 選取重疊', '自動化 → 選取重疊的行', 'select-overlaps.moon'],
      ['卡拉OK模板（自己寫 template 行）', '照樣支援；內建 30 種特效函數不用寫語法；網路範本可「匯入特效範本檔」', 'template／code 修飾語'],
      ['影片 → 視覺化排版工具', '用樣式的位置與邊距、雙語字幕、KTV 雙行函數', 'visual/*'],
      ['小丸工具箱等合成影片', '檔案 → 輸出 KTV 影片（內建 FFmpeg＋libass，特效直接燒進影片）', '—'],
      ['（Aegisub 沒有）語音轉字幕', '音訊 → 語音轉字幕（本機免費 AI，可貼正確歌詞自動對時）', '—'],
      ['（Aegisub 沒有）依波形自動細調', '時間 → 依波形細調時間（AI）', '—'],
    ];
    SC.dialog({ title: '📗 Aegisub 3.5.1 功能對照', width: '900px', body: h('div', {}, h('p', { class: 'hint', style: { padding: 0 } }, '依 Aegisub 3.5.1 安裝檔內建的選單、快捷鍵與自動化腳本（逆向擷取，共 247 個命令）整理，常用的都有對應。'),
      h('table', { class: 'grid' }, h('thead', {}, h('tr', {}, h('th', {}, 'Aegisub'), h('th', {}, '本程式'), h('th', {}, '原始命令／腳本'))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c) => h('td', {}, c))))))),
    buttons: [{ label: '關閉', primary: true, value: true }] });
  };

  // ================================================================ 事件
  let styT = null;
  SC.on('open', () => { targetStyle = ''; curStyle = null; SD.tab('fx'); SC.fillCmdList(); });
  SC.on('doc', (what) => {
    if (what === 'text' || what === 'drag') return;
    clearTimeout(styT);
    styT = setTimeout(() => {
      if ($('#pane-fx').classList.contains('on')) renderFx();
      if ($('#pane-style').classList.contains('on') && !(document.activeElement && document.activeElement.closest && document.activeElement.closest('#pane-style') && what === 'style')) renderStyles();
    }, 60);
    // 樣式或時間改了：有模板就自動重新套用（避免特效和字幕對不上）
    if ((what === 'style' || what === 'timing' || what === 'text-commit' || what === 'kara') && S.doc.events.some(SC.isTpl)) {
      clearTimeout(SD._reT);
      SD._reT = setTimeout(async () => { try { const r = await FX.render(S.doc); S.doc = r.doc; SC.changed('fx-auto'); } catch (e) { console.warn(e); } }, 700);
    }
  });
  SC.on('customfx', () => { if (S.doc) renderFx(); });
})();
