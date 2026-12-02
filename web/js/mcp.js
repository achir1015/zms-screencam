/* MCP 橋接（畫面端）：AI 助理（Claude 等）透過 MCP 呼叫工具 → 程式核心放進佇列 → 這裡每 0.4 秒取走，
 * 在編輯畫面上執行（字幕與動態特效、索引、註解、放大、測驗、剪接、匯出），並且直接在預覽播放給使用者看，再把結果回傳。 */
(function () {
  const SC = window.SC;
  const { h } = SC;
  const FX = SC.FX, S = SC.S, N = SC.Notes;
  const M = (SC.MCP = {});
  const E = () => SC.Ed;
  let polling = false;

  async function poll() {
    if (polling || SC.LOCAL || !S.user) return;
    polling = true;
    try {
      const items = await SC.get('mcp_poll');
      for (const it of items) {
        let result = null, error = '';
        try { result = await handle(it.tool, it.args || {}); } catch (e) { error = e.message || String(e); }
        await SC.api('mcp_result', { cid: it.cid, result, error }).catch(() => 0);
      }
    } catch (e) { /* 沒登入或程式關閉 */ } finally { polling = false; }
  }
  setInterval(poll, 400);

  const needProj = () => { if (!S.proj || !S.data || SC.curScreen() !== 'editor') throw new Error('目前沒有打開的教材：請先用 list_projects 找到 id，再用 open_project 打開'); };
  const needEdit = () => { needProj(); if (!S.proj.editable) throw new Error('這份教材是唯讀的（別人分享的，或沒有編輯權限）'); };
  const show = (msg) => SC.toast('🤖 AI 助理：' + msg, 'ok');
  const W = () => E().W(), H = () => E().H();
  // 位置可以給 0～1 的比例或像素
  const px = (v, full) => (v === undefined || v === null ? undefined : (Math.abs(+v) <= 1 ? Math.round(+v * full) : Math.round(+v)));
  const t2 = (v) => +(+v).toFixed(2);
  function summary(max) {
    const d = S.data;
    return {
      project: { id: S.proj.id, name: S.proj.name, kind: S.proj.kind, size: W() + 'x' + H(), duration_sec: +SC.totalDur().toFixed(2), clips: d.clips.length },
      index: E().sortedIndex().map((x) => ({ id: x.id, time: x.t, title: x.title, level: x.level || 0 })),
      notes: d.notes.map((n) => ({ id: n.id, type: n.type, text: n.text || '', start: n.t0, end: n.t1, x: n.x, y: n.y, w: n.w, h: n.h, anim: n.anim })),
      zooms: (d.zooms || []).map((z) => ({ id: z.id, start: z.t0, end: z.t1, x: z.x, y: z.y, w: z.w, h: z.h })),
      quizzes: (d.quizzes || []).map((q) => ({ id: q.id, time: q.t, question: q.q, options: q.opts, answer: q.ans })),
      subtitles: { effect: d.subs.effect || '', params: d.subs.params || {}, style: d.subs.style, total: d.subs.lines.length,
        lines: d.subs.lines.slice().sort((a, b) => a.t0 - b.t0).slice(0, max || 300).map((l) => ({ id: l.id, start: l.t0, end: l.t1, text: l.text, word_timing: !!l.syls })) },
      camera: d.camera, cursor: d.cursor, slides: d.slides && d.slides.deck ? d.slides.deck.map((s, i) => ({ n: i + 1, title: s.title, notes: s.notes })) : null,
    };
  }
  function playAround(t0, t1) { E().seek(Math.max(0, t0)); E().play(); if (t1) setTimeout(() => { if (E().T >= t1 - 0.3) E().pause(); }, (t1 - t0 + 0.5) * 1000); }
  async function snapshot(t) {
    if (t !== undefined) { E().seek(+t); await new Promise((r) => setTimeout(r, 700)); }
    const cv = document.getElementById('ed-canvas'), sub = document.getElementById('ed-subs');
    const c = h('canvas', { width: cv.width, height: cv.height });
    const cx = c.getContext('2d');
    cx.drawImage(cv, 0, 0);
    try { cx.drawImage(sub, 0, 0, c.width, c.height); } catch (e) { /* */ }
    const k = Math.min(1, 1280 / c.width);
    const o = h('canvas', { width: Math.round(c.width * k), height: Math.round(c.height * k) });
    o.getContext('2d').drawImage(c, 0, 0, o.width, o.height);
    return o.toDataURL('image/png');
  }

  async function handle(tool, a) {
    switch (tool) {
      case 'list_projects': return (await SC.get('projects')).map((r) => ({ id: r.id, name: r.name, kind: r.kind, duration_sec: r.duration, segments: r.segments, author: r.author, updated: r.updated_at, mine: r.mine }));
      case 'open_project': await SC.openProject(+a.id); if (!S.proj) throw new Error('打不開這份教材'); show('打開「' + S.proj.name + '」'); return summary(80);
      case 'get_project': needProj(); return summary(a.max_lines);
      case 'list_effects': {
        let list = FX.describe();
        if (a.category) list = list.filter((x) => x.分類 === a.category);
        return { note: '字幕動態特效：用名稱呼叫 set_subtitle_effect。推薦給講解字幕：' + SC.Subs.RECOMMENDED.map((id) => (FX.BY[id] || {}).name).filter(Boolean).join('、'), effects: list };
      }
      case 'set_subtitles': {
        needEdit();
        const lines = (a.lines || []).map((l) => ({ id: SC.uid(), t0: t2(l.start), t1: t2(Math.max(+l.start + 0.3, +l.end)), text: String(l.text || '').trim() })).filter((l) => l.text);
        SC.edit(() => { if (a.append) S.data.subs.lines.push(...lines); else S.data.subs.lines = lines; }, 'subs');
        show((a.append ? '加入 ' : '放入 ') + lines.length + ' 句字幕');
        if (lines.length) playAround(lines[0].t0 - 0.3, lines[0].t1 + 0.5);
        return { lines: S.data.subs.lines.length };
      }
      case 'edit_subtitle': {
        needEdit();
        const l = S.data.subs.lines.find((x) => x.id === a.id);
        if (!l) throw new Error('找不到這句字幕（id 從 get_project 取得）');
        SC.edit(() => { if (a.text !== undefined) { l.text = String(a.text); delete l.syls; } if (a.start !== undefined) l.t0 = t2(a.start); if (a.end !== undefined) l.t1 = t2(a.end); if (a.delete) S.data.subs.lines = S.data.subs.lines.filter((x) => x !== l); }, 'subs');
        return { ok: true };
      }
      case 'transcribe': {
        needEdit();
        const r = await SC.api('asr_start', { pid: S.proj.id, model: a.model || 'small', script: a.script || '' });
        const pid = S.proj.id, job = r.job;
        (async () => {
          for (;;) {
            await new Promise((res) => setTimeout(res, 1000));
            const j = await SC.get('asr_job', { id: job }).catch(() => null);
            if (!j || j.state === 'error' || j.state === 'cancel') break;
            if (j.state === 'done') { if (S.proj && S.proj.id === pid) { const lines = SC.Subs.fromAsr(j.lines); SC.edit(() => { S.data.subs.lines = lines; }, 'subs'); show('語音轉字幕完成：' + lines.length + ' 句'); } break; }
          }
        })();
        show('開始語音轉字幕…');
        return { job, note: '背景辨識中，用 transcribe_status 查進度；完成後字幕會自動放進教材' };
      }
      case 'set_subtitle_effect': {
        needEdit();
        const name = String(a.effect || '').trim();
        if (name && !FX.find(name)) throw new Error('沒有這個特效：「' + name + '」。可以用的有：' + FX.LIST.map((x) => x.name).join('、'));
        SC.edit(() => { S.data.subs.effect = name; S.data.subs.params = a.params || {}; }, 'subs');
        await SC.Subs.ass();
        show(name ? '字幕特效改成「' + name + '」' : '取消字幕特效');
        const l = S.data.subs.lines.slice().sort((x, y) => x.t0 - y.t0).find((x) => x.t0 >= E().T - 0.1) || S.data.subs.lines[0];
        if (l) playAround(l.t0 - 0.4, l.t1 + 0.6);
        return { effect: name, params: a.params || {} };
      }
      case 'set_subtitle_style': {
        needEdit();
        const st = S.data.subs.style;
        SC.edit(() => {
          if (a.size) st.size = +a.size;
          if (a.color) st.color = FX.color(a.color, st.color);
          if (a.outline_color) st.outline = FX.color(a.outline_color, st.outline);
          if (a.box !== undefined) st.box = !!a.box;
          if (a.bold !== undefined) st.bold = !!a.bold;
          if (a.position) st.pos = { 下方: 'bottom', 上方: 'top', 中間: 'middle' }[a.position] || a.position;
        }, 'subs');
        show('修改字幕樣式');
        return { style: st };
      }
      case 'add_index': {
        needEdit();
        const x = { id: SC.uid(), t: t2(a.time || 0), title: String(a.title || '新段落'), level: +a.level || 0 };
        SC.edit(() => S.data.index.push(x), 'index');
        show('加入索引「' + x.title + '」');
        return { id: x.id };
      }
      case 'edit_index': {
        needEdit();
        const x = S.data.index.find((y) => y.id === a.id);
        if (!x) throw new Error('找不到這個索引');
        SC.edit(() => { if (a.title !== undefined) x.title = String(a.title); if (a.time !== undefined) x.t = t2(a.time); if (a.level !== undefined) x.level = +a.level; if (a.delete) S.data.index = S.data.index.filter((y) => y !== x); }, 'index');
        return { ok: true };
      }
      case 'add_note': {
        needEdit();
        const type = N.TYPES.some((t) => t.type === a.type) ? a.type : 'text';
        const n = N.create(type, +(a.start || E().T), W(), H());
        if (a.end !== undefined) n.t1 = t2(Math.max(n.t0 + 0.3, +a.end));
        for (const [k, full] of [['x', W()], ['y', H()], ['w', W()], ['h', H()]]) { const v = px(a[k], full); if (v !== undefined) n[k] = v; }
        if (a.text !== undefined) n.text = String(a.text);
        if (a.color) n.color = FX.color(a.color, n.color);
        if (a.fill) { n.fill = FX.color(a.fill, n.fill); if (!n.fillA) n.fillA = 0.9; }
        if (a.stroke) n.stroke = FX.color(a.stroke, n.stroke);
        if (a.size) n.size = +a.size;
        if (a.anim_in !== undefined || a.anim_out !== undefined) n.anim = Object.assign({}, n.anim, a.anim_in !== undefined ? { in: a.anim_in } : {}, a.anim_out !== undefined ? { out: a.anim_out } : {});
        SC.edit(() => S.data.notes.push(n), 'notes');
        S.sel = { type: 'note', id: n.id }; E().refreshSel();
        show('加入註解：' + ((N.TYPES.find((t) => t.type === type) || {}).name || type));
        playAround(n.t0 - 0.3, n.t1 + 0.3);
        return { id: n.id, x: n.x, y: n.y, w: n.w, h: n.h, start: n.t0, end: n.t1 };
      }
      case 'remove_note': { needEdit(); SC.edit(() => { S.data.notes = S.data.notes.filter((n) => n.id !== a.id); }, 'notes'); return { ok: true }; }
      case 'add_zoom': {
        needEdit();
        const z = { id: SC.uid(), t0: t2(a.start || 0), t1: t2(a.end || (+a.start || 0) + 4), x: px(a.x, W()) || 0, y: px(a.y, H()) || 0, w: px(a.w, W()) || Math.round(W() / 2), h: px(a.h, H()) || Math.round(H() / 2), ease: +a.ease || 0.6 };
        SC.edit(() => { S.data.zooms = S.data.zooms || []; S.data.zooms.push(z); }, 'zoom');
        show('加入局部放大');
        playAround(z.t0 - 0.5, z.t1 + 0.5);
        return { id: z.id };
      }
      case 'add_quiz': {
        needEdit();
        const q = { id: SC.uid(), t: t2(a.time || 0), kind: a.multiple ? 'multi' : 'single', q: String(a.question || ''), opts: (a.options || []).map(String).slice(0, 6), ans: (Array.isArray(a.answer) ? a.answer : [a.answer || 0]).map((x) => +x), explain: a.explain || '', skip: a.skippable !== false };
        if (q.opts.length < 2) throw new Error('至少要兩個選項');
        SC.edit(() => { S.data.quizzes = S.data.quizzes || []; S.data.quizzes.push(q); }, 'quiz');
        show('加入測驗題');
        return { id: q.id };
      }
      case 'set_camera': {
        needEdit();
        const c = S.data.camera;
        SC.edit(() => { if (a.show !== undefined) c.show = !!a.show; if (a.position) { c.pos = a.position; c.x = null; c.y = null; } if (a.shape) c.shape = a.shape; if (a.size) c.size = Math.max(0.1, Math.min(0.5, +a.size)); }, 'look');
        return { camera: c };
      }
      case 'set_cursor': { needEdit(); const c = S.data.cursor; SC.edit(() => { for (const k of ['halo', 'click', 'big']) if (a[k] !== undefined) c[k] = !!a[k]; }, 'look'); return { cursor: c }; }
      case 'cut_range': { needEdit(); E().deleteRange(+a.start, +a.end); show('刪除 ' + (+a.end - +a.start).toFixed(1) + ' 秒'); return { duration_sec: SC.totalDur() }; }
      case 'play': needProj(); playAround(+a.start || 0, a.end !== undefined ? +a.end : undefined); return { playing: true };
      case 'preview_frame': needProj(); return { png: await snapshot(a.time), time: E().T };
      case 'export': {
        needProj();
        const fmt = ['mp4', 'html', 'scorm', 'mp3'].includes(a.format) ? a.format : 'mp4';
        const jid = await SC.Export.start({ fmt, size: a.size || (W() + 'x' + H()), quality: a.quality || 'mid', subMode: a.subtitles || (S.data.subs.lines.length ? 'burn' : 'none'), cam: a.camera || '', folder: a.folder || '' });
        show('開始匯出 ' + fmt.toUpperCase() + '…');
        return { job: jid, note: '背景匯出中，用 export_status 查進度' };
      }
      default: throw new Error('畫面不認得這個工具：' + tool);
    }
  }
  M.handle = handle;

  // ------------------------------------------------------------ 設定對話框
  M.configDialog = async function () {
    if (SC.LOCAL) return SC.toast('線上版沒有 MCP，請用電腦版', 'err');
    let c;
    try { c = await SC.api('mcp_config', {}); } catch (e) { return SC.err(e); }
    const body = h('div', {},
      h('p', {}, '讓 Claude 等支援 MCP 的 AI 助理，直接用「函數名稱」幫您做教材：例如跟 Claude 說「幫這份教材做語音字幕，改成依序飛入的動畫，第 30 秒加一個紅框指著按鈕，再匯出 MP4」，它會呼叫本程式的工具，您會在預覽畫面直接看到動畫。'),
      h('div', { class: 'sec-h' }, '① Claude 桌面版'),
      h('p', { class: 'hint', style: { padding: 0 } }, c.claude_desktop_exists ? '偵測到 Claude 桌面版。按下面按鈕會把設定加到：' + c.claude_desktop + '（原本的設定會先備份）。加好後請重新開啟 Claude。' : '沒有偵測到 Claude 桌面版；安裝後再回來按，或把下面的設定手動加進 claude_desktop_config.json。'),
      h('button', { class: 'btn primary', disabled: !SC.can('SYS', 2), onclick: async () => { try { await SC.api('mcp_config', { install: 'claude_desktop' }); SC.toast('已加入 Claude 桌面版設定，請重新開啟 Claude', 'ok'); } catch (e) { SC.err(e); } } }, '🔌 加到 Claude 桌面版'),
      h('div', { class: 'sec-h' }, '② Claude Code（命令列）'), h('div', { class: 'code' }, c.claude_code),
      h('div', { class: 'sec-h' }, '③ 其他 MCP 用戶端（設定片段）'), h('div', { class: 'code' }, c.snippet),
      h('div', { class: 'sec-h' }, '可以用的工具'), h('p', { class: 'hint', style: { padding: 0 } }, 'app_status、list_projects、open_project、get_project、transcribe、set_subtitles、edit_subtitle、list_effects、set_subtitle_effect、set_subtitle_style、add_index、edit_index、add_note、remove_note、add_zoom、add_quiz、set_camera、set_cursor、cut_range、play、preview_frame（回傳畫面截圖）、export、export_status、send_presentation'),
      h('p', { class: 'hint', style: { padding: 0 } }, '安全：MCP 只能連到這台電腦上開著、並且已經登入的本程式，權限和登入的人相同。'));
    SC.dialog({ title: '🤖 AI 助理（MCP）設定', width: '720px', body, buttons: [{ label: '關閉', primary: true, value: true }] });
  };
})();
