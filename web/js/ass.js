/* ASS 字幕格式：解析、輸出、時間與顏色換算、SRT／LRC／VTT／純文字匯入匯出、標籤工具。
 * 內部資料：時間一律用毫秒；顏色用 ASS 原文（&HAABBGGRR）。瀏覽器與 Node（測試、MCP）都能用。 */
(function (SC) {
  const A = (SC.ASS = {});

  // ------------------------------------------------------------ 時間
  A.parseTime = function (s) {
    const m = String(s).trim().match(/^(\d+):(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/);
    if (!m) return 0;
    const frac = m[4] ? Number((m[4] + '00').slice(0, 3)) : 0;
    return ((+m[1] * 60 + +m[2]) * 60 + +m[3]) * 1000 + frac;
  };
  A.fmtTime = function (ms) {                 // 0:00:00.00（百分之一秒）
    ms = Math.max(0, Math.round((ms || 0) / 10)) * 10;
    const cs = Math.floor(ms / 10) % 100, s = Math.floor(ms / 1000) % 60, m = Math.floor(ms / 60000) % 60, h = Math.floor(ms / 3600000);
    return h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') + '.' + String(cs).padStart(2, '0');
  };
  A.fmtSrt = function (ms) {
    ms = Math.max(0, Math.round(ms || 0));
    const f = ms % 1000, s = Math.floor(ms / 1000) % 60, m = Math.floor(ms / 60000) % 60, h = Math.floor(ms / 3600000);
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') + ',' + String(f).padStart(3, '0');
  };
  A.fmtShort = function (ms) {               // 01:23.45（畫面顯示用）
    ms = Math.max(0, ms || 0);
    const cs = Math.floor(ms / 10) % 100, s = Math.floor(ms / 1000) % 60, m = Math.floor(ms / 60000);
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') + '.' + String(cs).padStart(2, '0');
  };

  // ------------------------------------------------------------ 顏色
  // ASS 顏色 &HAABBGGRR（alpha 00＝不透明）←→ #RRGGBB＋alpha
  A.toHex = function (ass) {
    const m = String(ass || '').replace(/[&H]/gi, '').padStart(8, '0').slice(-8);
    return '#' + m.slice(6, 8) + m.slice(4, 6) + m.slice(2, 4);
  };
  A.alphaOf = (ass) => parseInt(String(ass || '').replace(/[&H]/gi, '').padStart(8, '0').slice(-8, -6), 16) || 0;
  A.fromHex = function (hex, alpha) {
    const h = String(hex || '#ffffff').replace('#', '');
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0');
    const a = Math.max(0, Math.min(255, alpha || 0)).toString(16).padStart(2, '0');
    return ('&H' + a + full.slice(4, 6) + full.slice(2, 4) + full.slice(0, 2)).toUpperCase();
  };
  A.tagColor = (hex) => A.fromHex(hex).replace(/^&H00/, '&H') + '&';   // 給 \1c 用：&HBBGGRR&
  A.hsv = function (h, s, v) {                // → #RRGGBB
    h = ((h % 360) + 360) % 360; s = s == null ? 1 : s; v = v == null ? 1 : v;
    const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
    const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return '#' + [r, g, b].map((n) => Math.round((n + m) * 255).toString(16).padStart(2, '0')).join('');
  };

  // ------------------------------------------------------------ 樣式
  A.STYLE_FIELDS = ['Name', 'Fontname', 'Fontsize', 'PrimaryColour', 'SecondaryColour', 'OutlineColour', 'BackColour', 'Bold', 'Italic',
    'Underline', 'StrikeOut', 'ScaleX', 'ScaleY', 'Spacing', 'Angle', 'BorderStyle', 'Outline', 'Shadow', 'Alignment', 'MarginL', 'MarginR', 'MarginV', 'Encoding'];
  A.NUM_STYLE = new Set(['Fontsize', 'Bold', 'Italic', 'Underline', 'StrikeOut', 'ScaleX', 'ScaleY', 'Spacing', 'Angle', 'BorderStyle', 'Outline', 'Shadow', 'Alignment', 'MarginL', 'MarginR', 'MarginV', 'Encoding']);
  A.defaultStyle = (name, o) => Object.assign({
    Name: name || 'Default', Fontname: 'Noto Sans TC', Fontsize: 84, PrimaryColour: '&H00FFFFFF', SecondaryColour: '&H00FF8800',
    OutlineColour: '&H00000000', BackColour: '&H80000000', Bold: -1, Italic: 0, Underline: 0, StrikeOut: 0, ScaleX: 100, ScaleY: 100,
    Spacing: 2, Angle: 0, BorderStyle: 1, Outline: 4, Shadow: 2, Alignment: 2, MarginL: 60, MarginR: 60, MarginV: 70, Encoding: 1,
  }, o || {});
  A.newDoc = function (o) {
    o = o || {};
    return {
      v: 1,
      info: Object.assign({ Title: o.title || '歌詞字幕', ScriptType: 'v4.00+', WrapStyle: 2, ScaledBorderAndShadow: 'yes', PlayResX: o.w || 1920, PlayResY: o.h || 1080, 'YCbCr Matrix': 'None' }, o.info || {}),
      styles: o.styles || [A.defaultStyle('Default')],
      events: o.events || [],
      fx: { applied: [] },
    };
  };
  A.style = (doc, name) => doc.styles.find((s) => s.Name === name) || doc.styles.find((s) => s.Name === 'Default') || doc.styles[0] || A.defaultStyle();

  // ------------------------------------------------------------ 字幕行
  let seq = 1;
  A.newId = () => 'e' + Date.now().toString(36) + (seq++).toString(36);
  A.newEvent = (o) => Object.assign({ id: A.newId(), comment: false, layer: 0, start: 0, end: 2000, style: 'Default', actor: '', ml: 0, mr: 0, mv: 0, effect: '', text: '' }, o || {});

  // ------------------------------------------------------------ 解析
  A.parse = function (text) {
    text = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    const doc = A.newDoc();
    doc.info = {}; doc.styles = []; doc.events = [];
    let sec = '', sfmt = null, efmt = null;
    const extra = [];
    for (const raw of text.split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      const sm = line.match(/^\[(.+)\]$/);
      if (sm) { sec = sm[1].toLowerCase(); continue; }
      if (line.startsWith(';') && sec !== 'events') continue;
      const ci = line.indexOf(':');
      if (ci < 0) continue;
      const key = line.slice(0, ci).trim(), val = line.slice(ci + 1).replace(/^ /, '');
      if (sec === 'script info') doc.info[key] = /^\d+$/.test(val.trim()) ? +val.trim() : val.trim();
      else if (sec === 'v4+ styles' || sec === 'v4 styles') {
        if (key === 'Format') sfmt = val.split(',').map((x) => x.trim());
        else if (key === 'Style') {
          const parts = splitN(val, (sfmt || A.STYLE_FIELDS).length);
          const st = A.defaultStyle();
          (sfmt || A.STYLE_FIELDS).forEach((f, i) => {
            let k = f === 'TertiaryColour' ? 'OutlineColour' : f;
            if (k === 'Alignment' && sec === 'v4 styles') { st[k] = legacyAlign(+parts[i]); return; }
            if (parts[i] !== undefined) st[k] = A.NUM_STYLE.has(k) ? Number(parts[i]) : parts[i].trim();
          });
          doc.styles.push(st);
        }
      } else if (sec === 'events') {
        if (key === 'Format') { efmt = val.split(',').map((x) => x.trim()); continue; }
        if (key !== 'Dialogue' && key !== 'Comment') continue;
        const f = efmt || ['Layer', 'Start', 'End', 'Style', 'Name', 'MarginL', 'MarginR', 'MarginV', 'Effect', 'Text'];
        const parts = splitN(val, f.length);
        const ev = A.newEvent({ comment: key === 'Comment' });
        f.forEach((n, i) => {
          const v = parts[i] === undefined ? '' : parts[i];
          if (n === 'Layer' || n === 'Marked') ev.layer = n === 'Layer' ? +v || 0 : ev.layer;
          else if (n === 'Start') ev.start = A.parseTime(v);
          else if (n === 'End') ev.end = A.parseTime(v);
          else if (n === 'Style') ev.style = v.trim().replace(/^\*/, '');
          else if (n === 'Name' || n === 'Actor') ev.actor = v.trim();
          else if (n === 'MarginL') ev.ml = +v || 0;
          else if (n === 'MarginR') ev.mr = +v || 0;
          else if (n === 'MarginV') ev.mv = +v || 0;
          else if (n === 'Effect') ev.effect = v.trim();
          else if (n === 'Text') ev.text = v;
        });
        doc.events.push(ev);
      } else if (sec) extra.push([sec, raw]);
    }
    if (!doc.styles.length) doc.styles.push(A.defaultStyle());
    doc.info.PlayResX = +doc.info.PlayResX || (+doc.info.PlayResY ? Math.round(+doc.info.PlayResY * 4 / 3) : 384);
    doc.info.PlayResY = +doc.info.PlayResY || Math.round(doc.info.PlayResX * 3 / 4);
    if (extra.length) doc.extraSections = extra;
    return doc;
  };
  function splitN(s, n) {               // 前 n-1 個逗號切開，最後一欄（Text）保留逗號
    const out = [];
    let rest = s;
    for (let i = 0; i < n - 1; i++) {
      const k = rest.indexOf(',');
      if (k < 0) { out.push(rest); rest = ''; break; }
      out.push(rest.slice(0, k)); rest = rest.slice(k + 1);
    }
    out.push(rest);
    return out;
  }
  function legacyAlign(a) {             // SSA 對齊 → ASS 數字鍵盤
    const h = a & 3, v = a & 12;
    return (v === 4 ? 6 : v === 8 ? 3 : 0) + (h || 2);
  }

  // ------------------------------------------------------------ 輸出
  A.serialize = function (doc, opt) {
    opt = opt || {};
    const L = ['[Script Info]', '; 資料助秘歌詞字幕編輯 產生', '; 開發：吳玉柱 先生 與 Claude AI Opus 5.5'];
    const info = Object.assign({}, doc.info);
    info.ScriptType = 'v4.00+';
    for (const [k, v] of Object.entries(info)) L.push(k + ': ' + v);
    L.push('', '[V4+ Styles]', 'Format: ' + A.STYLE_FIELDS.join(', '));
    for (const st of doc.styles) L.push('Style: ' + A.STYLE_FIELDS.map((f) => (st[f] === undefined ? A.defaultStyle()[f] : st[f])).join(','));
    L.push('', '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text');
    for (const e of doc.events) {
      if (opt.noComments && e.comment) continue;
      if (opt.noTemplates && e.comment && /^(template|code)\b/i.test(e.effect)) continue;
      L.push((e.comment ? 'Comment: ' : 'Dialogue: ') + [e.layer || 0, A.fmtTime(e.start), A.fmtTime(e.end), e.style, e.actor || '', pad4(e.ml), pad4(e.mr), pad4(e.mv), e.effect || '', String(e.text || '').replace(/\n/g, '\\N')].join(','));
    }
    return L.join('\n') + '\n';
  };
  const pad4 = (n) => String(Math.max(0, n | 0)).padStart(4, '0');

  // ------------------------------------------------------------ 標籤
  A.strip = (t) => String(t || '').replace(/\{[^}]*\}/g, '');
  A.plain = (t) => A.strip(t).replace(/\\N/g, '\n').replace(/\\n/g, ' ').replace(/\\h/g, '\u00a0');
  // 解析卡拉OK音節：{\k20}風{\kf36}の → [{dur(ms), tag, text(含其他標籤), stripped, fx}]
  A.syllables = function (text) {
    const out = [];
    let cur = { dur: 0, tag: 'k', text: '', stripped: '', fx: '', pre: true };
    const re = /\{([^}]*)\}|([^{]+)/g;
    let m;
    while ((m = re.exec(text))) {
      if (m[1] !== undefined) {
        const block = m[1];
        const km = [...block.matchAll(/\\(kf|ko|k|K)(\d+(?:\.\d+)?)/g)];
        if (km.length) {
          // 一個區塊可能有多個 \k（少見）：每一個都開新音節
          let rest = block;
          for (const k of km) {
            if (cur.text || cur.dur || !cur.pre) out.push(cur);
            cur = { dur: Number(k[2]) * 10, tag: k[1] === 'K' ? 'kf' : k[1], text: '', stripped: '', fx: '' };
          }
          rest = block.replace(/\\(kf|ko|k|K)\d+(?:\.\d+)?/g, '');
          const fx = rest.match(/\\-([^\\}]+)/);
          if (fx) { cur.fx = fx[1].trim(); rest = rest.replace(/\\-[^\\}]+/, ''); }
          if (rest.replace(/\s/g, '')) cur.text += '{' + rest + '}';
        } else cur.text += '{' + block + '}';
      } else { cur.text += m[2]; cur.stripped += m[2]; }
    }
    if (cur.text || cur.dur || !cur.pre) out.push(cur);
    let t = 0;
    const res = out.filter((s, i) => !(i === 0 && s.pre && !s.stripped && !s.dur)).map((s) => { const r = { start: t, end: t + s.dur, dur: s.dur, tag: s.tag, text: s.text, stripped: s.stripped, fx: s.fx, pre: !!s.pre }; t += s.dur; return r; });
    return res;
  };
  A.hasKaraoke = (text) => /\\(k|kf|ko|K)\d/.test(text || '');
  A.buildKaraoke = (syls, tag) => syls.map((s) => '{\\' + (tag || s.tag || 'k') + Math.max(0, Math.round(s.dur / 10)) + (s.fx ? '\\-' + s.fx : '') + '}' + (s.text != null ? s.text : s.stripped)).join('');

  // 一行文字拆成音節單位：中日韓文字一字一個、英文一個單字一個、空白與標點黏在前一個
  A.splitUnits = function (s, mode) {
    s = String(s || '');
    const parts = [];
    const re = mode === 'char' ? /\{[^}]*\}|\\N|[\s\u3000]+|[\u2e80-\u9fff\uf900-\ufaff\uac00-\ud7af\u3040-\u30ff]|[^\s\u3000\u2e80-\u9fff\uf900-\ufaff\uac00-\ud7af\u3040-\u30ff{\\]+|./g
      : /\{[^}]*\}|\\N|[\s\u3000]+|[\u2e80-\u9fff\uf900-\ufaff\uac00-\ud7af\u3040-\u30ff]|[A-Za-z0-9'’\-]+|./g;
    let m;
    const punct = /^[，。！？、；：,.!?;:…—~～「」『』（）()"“”'‘’\s\u3000]+$/;
    while ((m = re.exec(s))) {
      const tok = m[0];
      if (/^\{/.test(tok) || tok === '\\N' || punct.test(tok)) {
        if (parts.length) parts[parts.length - 1] += tok; else parts.push(tok);
      } else parts.push(tok);
    }
    return parts.filter((p) => p !== '');
  };

  // ------------------------------------------------------------ 其他格式
  A.fromSRT = function (text, doc) {
    doc = doc || A.newDoc();
    const blocks = String(text).replace(/^\uFEFF/, '').replace(/\r/g, '').split(/\n\s*\n/);
    for (const b of blocks) {
      const lines = b.split('\n').filter((x) => x.trim() !== '');
      const ti = lines.findIndex((x) => /-->/.test(x));
      if (ti < 0) continue;
      const [a, c] = lines[ti].split('-->').map((x) => x.trim().replace(',', '.').split(' ')[0]);
      const txt = lines.slice(ti + 1).join('\\N').replace(/<\/?i>/g, (t) => (t[1] === '/' ? '{\\i0}' : '{\\i1}')).replace(/<\/?b>/g, (t) => (t[1] === '/' ? '{\\b0}' : '{\\b1}')).replace(/<[^>]+>/g, '');
      doc.events.push(A.newEvent({ start: A.parseTime(a.length < 9 ? '0:' + a : a), end: A.parseTime(c.length < 9 ? '0:' + c : c), text: txt }));
    }
    return doc;
  };
  A.fromVTT = (text, doc) => A.fromSRT(String(text).replace(/^WEBVTT.*\n/, ''), doc);
  A.toSRT = function (doc) {
    let i = 0;
    return doc.events.filter((e) => !e.comment && e.effect !== 'fx').sort((a, b) => a.start - b.start)
      .map((e) => (++i) + '\n' + A.fmtSrt(e.start) + ' --> ' + A.fmtSrt(e.end) + '\n' + A.strip(e.text).replace(/\\N/g, '\n').replace(/\\h/g, ' ')).join('\n\n') + '\n';
  };
  A.toVTT = (doc) => 'WEBVTT\n\n' + A.toSRT(doc).replace(/(\d\d:\d\d:\d\d),(\d\d\d)/g, '$1.$2');
  // LRC：[mm:ss.xx]整句；有卡拉OK音節時輸出加強版 <mm:ss.xx>逐字時間
  A.fromLRC = function (text, doc) {
    doc = doc || A.newDoc();
    const rows = [];
    let offset = 0;
    for (const raw of String(text).replace(/^\uFEFF/, '').split(/\r?\n/)) {
      const off = raw.match(/^\[offset:\s*([+-]?\d+)\]/i);
      if (off) { offset = +off[1]; continue; }
      const tags = [...raw.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
      if (!tags.length) continue;
      const body = raw.replace(/\[\d+:\d+(?:\.\d+)?\]/g, '');
      for (const t of tags) rows.push({ t: (+t[1] * 60 + +t[2]) * 1000 - offset, body });
    }
    rows.sort((a, b) => a.t - b.t);
    rows.forEach((r, i) => {
      const next = rows[i + 1] ? rows[i + 1].t : r.t + 5000;
      const words = [...r.body.matchAll(/<(\d+):(\d+(?:\.\d+)?)>([^<]*)/g)];
      let text;
      if (words.length) {
        const pts = words.map((w) => ({ t: (+w[1] * 60 + +w[2]) * 1000 - offset, s: w[3] }));
        text = pts.map((p, k) => '{\\k' + Math.round(((pts[k + 1] ? pts[k + 1].t : next) - p.t) / 10) + '}' + p.s).join('');
      } else text = r.body.trim();
      if (A.strip(text).trim()) doc.events.push(A.newEvent({ start: r.t, end: Math.min(next, r.t + 15000), text }));
    });
    return doc;
  };
  A.toLRC = function (doc, enhanced, meta) {
    const lt = (ms) => { ms = Math.max(0, ms); return String(Math.floor(ms / 60000)).padStart(2, '0') + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0') + '.' + String(Math.floor(ms / 10) % 100).padStart(2, '0'); };
    const out = [];
    if (meta && meta.title) out.push('[ti:' + meta.title + ']');
    if (meta && meta.artist) out.push('[ar:' + meta.artist + ']');
    out.push('[re:資料助秘歌詞字幕編輯]');
    for (const e of doc.events.filter((x) => (!x.comment || x.effect === 'karaoke') && x.effect !== 'fx' && !/^(template|code)/.test(x.effect)).sort((a, b) => a.start - b.start)) {
      if (enhanced && A.hasKaraoke(e.text)) {
        out.push('[' + lt(e.start) + ']' + A.syllables(e.text).map((s) => '<' + lt(e.start + s.start) + '>' + s.stripped).join('') + '<' + lt(e.end) + '>');
      } else out.push('[' + lt(e.start) + ']' + A.strip(e.text).replace(/\\N/g, ' '));
    }
    return out.join('\n') + '\n';
  };
  A.fromText = function (text, doc, opt) {
    doc = doc || A.newDoc();
    opt = opt || {};
    let t = opt.start || 0;
    const per = opt.per || 3000;
    for (const raw of String(text).replace(/^\uFEFF/, '').split(/\r?\n/)) {
      const s = raw.trim();
      if (!s) { if (opt.keepBlank) t += 1000; continue; }
      doc.events.push(A.newEvent({ start: t, end: t + per, text: s, style: opt.style || 'Default' }));
      t += per;
    }
    return doc;
  };
  A.toText = (doc) => doc.events.filter((e) => (!e.comment || e.effect === 'karaoke') && e.effect !== 'fx' && !/^(template|code)/.test(e.effect)).sort((a, b) => a.start - b.start).map((e) => A.strip(e.text).replace(/\\N/g, ' ')).join('\n') + '\n';
  // 依副檔名或內容猜格式
  A.load = function (text, name) {
    const ext = String(name || '').toLowerCase().split('.').pop();
    if (ext === 'ass' || ext === 'ssa' || /^\s*\[Script Info\]/i.test(text)) return A.parse(text);
    if (ext === 'srt' || /^\s*\d+\s*\n\d\d:\d\d:\d\d[,.]\d+\s*-->/.test(text)) return A.fromSRT(text);
    if (ext === 'vtt' || /^WEBVTT/.test(text)) return A.fromVTT(text);
    if (ext === 'lrc' || /^\s*\[\d+:\d+(\.\d+)?\]/m.test(text)) return A.fromLRC(text);
    return A.fromText(text);
  };
  A.clone = (o) => JSON.parse(JSON.stringify(o));
})(typeof window !== 'undefined' ? (window.SC = window.SC || {}) : (globalThis.SC = globalThis.SC || {}));
