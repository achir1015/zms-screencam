/* 卡拉OK模板執行器（對應 Aegisub kara-templater.lua，依官方文件與原始腳本的流程重寫成 JavaScript）。
 *
 * 字幕檔裡「註解＋特效欄寫 template／code」的行就是模板行；套用後：
 *   * 舊的 fx 行先清掉 → 每一句卡拉OK行依 line／syl 類模板產生新的 fx 行 → 原句變成註解、特效欄寫 karaoke。
 *   * 模板文字裡 $變數 會換成數值；!運算式! 會執行後換成結果。
 *   * 運算式與 code 行用 JavaScript；常見的 Lua 寫法（..、~=、and／or／not、nil、math.random、if…then…end）會自動轉換。
 * 支援的修飾語：once、line [名稱]、pre-line [名稱]、syl、furi（略過）、all、char、fx 名稱、fxgroup 名稱、keeptags、multi、noblank、notext、repeat／loop n
 */
(function (SC) {
  const T = (SC.Templater = {});
  const A = SC.ASS, K = SC.Kara;
  const MODS = new Set(['once', 'line', 'pre-line', 'syl', 'furi', 'all', 'char', 'fx', 'fxgroup', 'keeptags', 'multi', 'noblank', 'notext', 'repeat', 'loop']);

  // ------------------------------------------------------------ Lua 風格的數學與字串函式（給模板用）
  const luamath = Object.assign(Object.create(null), {
    random(m, n) {
      if (m === undefined) return Math.random();
      if (n === undefined) { n = m; m = 1; }
      return Math.floor(Math.random() * (Math.floor(n) - Math.ceil(m) + 1)) + Math.ceil(m);
    },
    randomseed() {}, floor: Math.floor, ceil: Math.ceil, abs: Math.abs, sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos,
    atan: (y, x) => (x === undefined ? Math.atan(y) : Math.atan2(y, x)), atan2: Math.atan2, sqrt: Math.sqrt, exp: Math.exp, log: Math.log, pow: Math.pow,
    max: Math.max, min: Math.min, pi: Math.PI, huge: Infinity, rad: (d) => d * Math.PI / 180, deg: (r) => r * 180 / Math.PI, fmod: (a, b) => a % b,
    modf: (x) => [Math.trunc(x), x - Math.trunc(x)], round: Math.round,
  });
  const luastring = {
    format(f, ...args) {
      let i = 0;
      return String(f).replace(/%([-+ 0#]*)(\d*)(?:\.(\d+))?([dioxXfFeEgGsqc%])/g, (m, fl, w, p, t) => {
        if (t === '%') return '%';
        let v = args[i++], s;
        if ('dio'.includes(t)) s = String(Math.trunc(+v || 0));
        else if (t === 'x' || t === 'X') { s = (Math.trunc(+v || 0) >>> 0).toString(16); if (t === 'X') s = s.toUpperCase(); }
        else if ('fF'.includes(t)) s = (+v || 0).toFixed(p === undefined ? 6 : +p);
        else if ('eE'.includes(t)) s = (+v || 0).toExponential(p === undefined ? 6 : +p);
        else if ('gG'.includes(t)) s = String(+(+v || 0).toPrecision(p === undefined ? 6 : Math.max(1, +p)));
        else if (t === 'c') s = String.fromCharCode(v);
        else s = String(v);
        if (w && s.length < +w) s = fl.includes('-') ? s.padEnd(+w) : s.padStart(+w, fl.includes('0') && 'dioxXfF'.includes(t) ? '0' : ' ');
        return s;
      });
    },
    rep: (s, n) => String(s).repeat(Math.max(0, n | 0)), len: (s) => String(s).length, upper: (s) => String(s).toUpperCase(), lower: (s) => String(s).toLowerCase(),
    sub: (s, i, j) => { s = [...String(s)]; const n = s.length; i = i < 0 ? n + i + 1 : i || 1; j = j === undefined ? n : j < 0 ? n + j + 1 : j; return s.slice(i - 1, j).join(''); },
    reverse: (s) => [...String(s)].reverse().join(''),
  };

  // ------------------------------------------------------------ Lua → JavaScript（盡量相容）
  const LUAISH = /\.\.|~=|\b(then|elseif|end|local|nil|and|or|not|do)\b/;
  T.luaToJs = function (src) {
    if (!LUAISH.test(src)) return src;
    // 先把字串拿出來，避免改到字串內容
    const strs = [];
    let s = String(src).replace(/--\[\[[\s\S]*?\]\]|--[^\n]*/g, '').replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\[\[[\s\S]*?\]\]/g, (m) => {
      strs.push(m.startsWith('[[') ? JSON.stringify(m.slice(2, -2)) : m);
      return '\u0001' + (strs.length - 1) + '\u0002';
    });
    s = s.replace(/\.\.\./g, '\u0003')
      .replace(/\.\./g, '+').replace(/~=/g, '!=').replace(/\bnil\b/g, 'null').replace(/\band\b/g, '&&').replace(/\bor\b/g, '||').replace(/\bnot\b/g, '!')
      .replace(/\blocal\s+function\s+([\w.]+)\s*\(([^)]*)\)/g, 'var $1 = function($2){')
      .replace(/\bfunction\s+([\w.:]+)\s*\(([^)]*)\)/g, (m, n, a) => n.replace(':', '.') + ' = function(' + a + '){')
      .replace(/\bfunction\s*\(([^)]*)\)/g, 'function($1){')
      .replace(/\blocal\b/g, 'var')
      .replace(/\bfor\s+(\w+)\s*=\s*([^,]+),\s*([^,]+?)(?:,\s*([^,]+?))?\s+do\b/g, (m, v, a, b, c) => 'for (var ' + v + ' = ' + a + '; ' + (c && /^\s*-/.test(c) ? v + ' >= ' + b : v + ' <= ' + b) + '; ' + v + ' += ' + (c || 1) + ') {')
      .replace(/\bfor\s+(\w+)\s*,\s*(\w+)\s+in\s+ipairs\s*\(([^)]*)\)\s*do\b/g, 'for (var $1 = 1, $2; ($2 = ($3)[$1 - 1]) !== undefined; $1++) {')
      .replace(/\bfor\s+(\w+)\s*,\s*(\w+)\s+in\s+pairs\s*\(([^)]*)\)\s*do\b/g, 'for (var $1 in ($3)) { var $2 = ($3)[$1];')
      .replace(/\bwhile\b([\s\S]*?)\bdo\b/g, 'while ($1) {')
      .replace(/\belseif\b([\s\S]*?)\bthen\b/g, '} else if ($1) {')
      .replace(/\bif\b([\s\S]*?)\bthen\b/g, 'if ($1) {')
      .replace(/\belse\b(?!\s*if)/g, '} else {')
      .replace(/\brepeat\b/g, 'do {').replace(/\buntil\b([^\n;]*)/g, '} while (!($1));')
      .replace(/\bend\b/g, '}')
      .replace(/\^/g, '**').replace(/#(\w+(?:\.\w+)*)/g, '($1).length')
      .replace(/\u0003/g, '...');
    return s.replace(/\u0001(\d+)\u0002/g, (m, i) => strs[+i]);
  };

  // ------------------------------------------------------------ 執行環境（tenv）
  const fnCache = new Map();
  function compile(code, isExpr) {
    const key = (isExpr ? 'e:' : 'c:') + code;
    let f = fnCache.get(key);
    if (!f) {
      const js = T.luaToJs(code);
      try {
        // eslint-disable-next-line no-new-func
        f = new Function('scope', isExpr ? 'with (scope) { return (' + js + '\n); }' : 'with (scope) {\n' + js + '\n}');
      } catch (e) {
        throw new Error((isExpr ? '運算式' : '程式碼') + '寫法有誤：' + code + '（' + e.message + '）');
      }
      fnCache.set(key, f);
    }
    return f;
  }
  function makeScope(tenv) {
    return new Proxy(tenv, {
      has: (t, k) => k !== Symbol.unscopables,
      get: (t, k) => (k in t ? t[k] : globalThis[k]),
      set: (t, k, v) => { t[k] = v; return true; },
    });
  }
  T.makeEnv = function (doc) {
    const tenv = {
      math: luamath, string: luastring, table: { insert: (t, a, b) => (b === undefined ? t.push(a) : t.splice(a - 1, 0, b)), concat: (t, s) => t.join(s || ''), remove: (t, i) => t.splice(i === undefined ? t.length - 1 : i - 1, 1)[0] },
      unicode: { len: (s) => [...String(s)].length, chars: (s) => [...String(s)] }, tostring: String, tonumber: Number, ipairs: (t) => t, pairs: (t) => t, type: (v) => (v === null || v === undefined ? 'nil' : typeof v === 'object' ? 'table' : typeof v),
      print: () => '', meta: Object.assign({ res_x: +doc.info.PlayResX, res_y: +doc.info.PlayResY }, doc.info), _G: null,
      j: 0, maxj: 1, fxgroup: {}, recall: {}, line: null, orgline: null, syl: null, basesyl: null,
      // 自己加的小幫手（中文說明見「特效說明」）
      col: (hex) => A.tagColor(hex), hsv: (h, s, v) => A.tagColor(A.hsv(h, s, v)), rand: (a, b) => a + Math.random() * (b - a), lerp: (a, b, t) => a + (b - a) * t,
      pick: (...xs) => (Array.isArray(xs[0]) ? xs[0] : xs)[Math.floor(Math.random() * (Array.isArray(xs[0]) ? xs[0] : xs).length)],
      alpha: (a) => '&H' + Math.max(0, Math.min(255, Math.round(a))).toString(16).padStart(2, '0').toUpperCase() + '&',
      // 在 [t0,t1] 之間來回變化：oscillate("\\frz", -5, 5, 600, 0, 4000) → 一串 \t
      oscillate(tag, a, b, period, t0, t1, accel) {
        let out = '', k = 0;
        for (let t = t0; t < t1; t += period / 2, k++) out += '\\t(' + Math.round(t) + ',' + Math.round(Math.min(t1, t + period / 2)) + (accel ? ',' + accel : '') + ',' + tag + (k % 2 ? a : b) + ')';
        return out;
      },
    };
    tenv._G = tenv;
    tenv.tenv = tenv;
    tenv.retime = function (mode, addstart, addend) {
      const line = tenv.line, syl = tenv.syl;
      let ns = line.start_time, ne = line.end_time;
      addstart = addstart || 0; addend = addend || 0;
      const ls = line.start_time, le = line.end_time;
      switch (mode) {
        case 'syl': ns = ls + syl.start_time + addstart; ne = ls + syl.end_time + addend; break;
        case 'presyl': ns = ls + syl.start_time + addstart; ne = ls + syl.start_time + addend; break;
        case 'postsyl': ns = ls + syl.end_time + addstart; ne = ls + syl.end_time + addend; break;
        case 'line': ns = ls + addstart; ne = le + addend; break;
        case 'preline': ns = ls + addstart; ne = ls + addend; break;
        case 'postline': ns = le + addstart; ne = le + addend; break;
        case 'start2syl': ns = ls + addstart; ne = ls + syl.start_time + addend; break;
        case 'syl2end': ns = ls + syl.end_time + addstart; ne = le + addend; break;
        case 'set': case 'abs': ns = addstart; ne = addend; break;
        case 'sylpct': ns = ls + syl.start_time + addstart * syl.duration / 100; ne = ls + syl.start_time + addend * syl.duration / 100; break;
        default: break;
      }
      line.start_time = ns; line.end_time = ne; line.duration = ne - ns;
      return '';
    };
    tenv.relayer = (layer) => { tenv.line.layer = layer; return ''; };
    tenv.restyle = (name) => { tenv.line.style = name; tenv.line.styleref = A.style(doc, name); return ''; };
    tenv.maxloop = tenv.maxloops = (n) => { tenv.maxj = n; return ''; };
    tenv.loopctl = (j, n) => { tenv.j = j; tenv.maxj = n; return ''; };
    tenv.remember = (name, value, deco) => { tenv.recall[name] = value; return deco === undefined ? value : deco; };
    tenv.remember_line = (n, v) => tenv.remember(n, v);
    tenv.remember_syl = (n, v) => tenv.remember(n, v);
    tenv.remember_basesyl = (n, v) => tenv.remember(n, v);
    tenv.remember_if = (n, v, cond, deco) => (cond ? tenv.remember(n, v, deco) : (deco === undefined ? v : deco));
    tenv.scope = makeScope(tenv);
    return tenv;
  };

  // ------------------------------------------------------------ 解析模板行
  T.parse = function (doc, filter) {
    const tpl = { once: [], line: [], syl: [], furi: [] }, named = {};
    for (const ev of doc.events) {
      if (!ev.comment) continue;
      if (filter && !filter(ev)) continue;
      const tk = String(ev.effect || '').trim().split(/\s+/);
      const kind = (tk[0] || '').toLowerCase();
      if (kind !== 'template' && kind !== 'code') continue;
      const t = { code: kind === 'code', cls: null, name: null, all: false, perchar: false, fx: null, fxgroup: null, keeptags: false, multi: false, noblank: false, addtext: true, loops: 1, layer: ev.layer || 0, style: ev.style, t: '', pre: '', src: ev };
      for (let i = 1; i < tk.length; i++) {
        const m = tk[i].toLowerCase();
        if (m === 'once' || m === 'syl' || m === 'furi') t.cls = m;
        else if (m === 'line' || m === 'pre-line') {
          t.cls = m;
          if (tk[i + 1] && !MODS.has(tk[i + 1].toLowerCase())) t.name = tk[++i];
        } else if (m === 'all') t.all = true;
        else if (m === 'char') t.perchar = true;
        else if (m === 'multi') t.multi = true;
        else if (m === 'keeptags') t.keeptags = true;
        else if (m === 'noblank') t.noblank = true;
        else if (m === 'notext') t.addtext = false;
        else if (m === 'fx') t.fx = tk[++i] || '';
        else if (m === 'fxgroup') t.fxgroup = tk[++i] || '';
        else if (m === 'repeat' || m === 'loop') t.loops = Math.max(1, parseInt(tk[++i], 10) || 1);
      }
      if (!t.cls) t.cls = t.code ? 'once' : 'syl';
      if (t.cls === 'once' && !t.code) t.cls = 'syl';
      if (t.cls === 'line' || t.cls === 'pre-line') {
        const isPre = t.cls === 'pre-line';
        if (t.name) {
          const key = (t.code ? 'c:' : 't:') + t.name;
          let base = named[key];
          if (!base) { base = named[key] = Object.assign({}, t, { cls: 'line', t: '', pre: '', haspre: false, hastext: false }); tpl.line.push(base); }
          if (isPre) { base.pre += ev.text; base.haspre = true; } else { base.t += ev.text; base.hastext = true; }
          for (const k of ['all', 'perchar', 'fx', 'fxgroup', 'keeptags', 'multi', 'noblank', 'addtext', 'loops', 'layer', 'style']) base[k] = t[k];   // 以最後一行的修飾語為準
        } else {
          const x = Object.assign({}, t, { cls: 'line' });
          if (isPre) { x.pre = ev.text; x.haspre = true; x.hastext = false; } else { x.t = ev.text; x.hastext = true; x.haspre = false; }
          tpl.line.push(x);
        }
      } else {
        t.t = ev.text;
        tpl[t.cls === 'once' ? 'once' : t.cls === 'furi' ? 'furi' : 'syl'].push(t);
      }
    }
    return tpl;
  };

  // ------------------------------------------------------------ 執行
  function runCode(t, tenv) {
    const f = compile(t.t, false);
    for (tenv.j = 1, tenv.maxj = t.loops; tenv.j <= tenv.maxj; tenv.j++) {
      try { f(tenv.scope); } catch (e) { throw new Error('code 行執行錯誤：' + e.message + '\n' + t.t); }
    }
  }
  function runText(text, tenv, varctx) {
    let r = String(text).replace(/\$([a-zA-Z_]+)/g, (m, n) => { const v = varctx[n.toLowerCase()]; return v === undefined ? m : String(v); });
    r = r.replace(/!(.+?)!/g, (m, code) => {
      let v;
      try { v = compile(code, true)(tenv.scope); } catch (e) { throw new Error('運算式錯誤：' + code + '（' + e.message + '）'); }
      return v === undefined || v === null || v === false ? '' : typeof v === 'number' ? String(Math.round(v * 1000) / 1000) : String(v);
    });
    return r;
  }
  function lineCtx(line) {
    const st = line.styleref;
    const r = (x) => Math.floor(x + 0.5);
    return {
      layer: line.layer, lstart: line.start_time, lend: line.end_time, ldur: line.duration, lmid: line.start_time + line.duration / 2, style: line.style, actor: line.actor,
      margin_l: line.margin_l || st.MarginL, margin_r: line.margin_r || st.MarginR, margin_t: line.margin_t || st.MarginV, margin_b: line.margin_b || st.MarginV, margin_v: line.margin_t || st.MarginV,
      syln: line.kara.n, li: line.i, lleft: r(line.left), lcenter: r(line.left + line.width / 2), lright: r(line.left + line.width), lwidth: r(line.width),
      ltop: r(line.top), lmiddle: r(line.middle), lbottom: r(line.bottom), lheight: r(line.height), lx: r(line.x), ly: r(line.y),
    };
  }
  function setLineVars(v) {
    Object.assign(v, { start: v.lstart, end: v.lend, dur: v.ldur, kdur: Math.floor(v.ldur / 10), mid: v.lmid, i: v.li, left: v.lleft, center: v.lcenter, right: v.lright, width: v.lwidth, top: v.ltop, middle: v.lmiddle, bottom: v.lbottom, height: v.lheight, x: v.lx, y: v.ly });
  }
  function setSylVars(v, line, syl) {
    const r = (x) => Math.floor(x + 0.5);
    v.sstart = syl.start_time; v.send = syl.end_time; v.sdur = syl.duration; v.skdur = syl.duration / 10; v.smid = syl.start_time + syl.duration / 2;
    v.start = v.sstart; v.end = v.send; v.dur = v.sdur; v.kdur = v.skdur; v.mid = v.smid; v.si = syl.i; v.i = v.si;
    v.sleft = r(line.left + syl.left); v.scenter = r(line.left + syl.center); v.sright = r(line.left + syl.right); v.swidth = r(syl.width);
    if (syl.isfuri) { v.sbottom = v.ltop; v.stop = r(v.ltop - syl.height); v.smiddle = r(v.ltop - syl.height / 2); }
    else { v.stop = v.ltop; v.smiddle = v.lmiddle; v.sbottom = v.lbottom; }
    v.sheight = syl.height;
    v.sx = line.halign === 'left' ? v.sleft : line.halign === 'right' ? v.sright : v.scenter;
    v.sy = line.valign === 'top' ? v.stop : line.valign === 'middle' ? v.smiddle : v.sbottom;
    Object.assign(v, { left: v.sleft, center: v.scenter, right: v.sright, width: v.swidth, top: v.stop, middle: v.smiddle, bottom: v.sbottom, height: v.sheight, x: v.sx, y: v.sy });
  }
  function copyLine(line) { const o = Object.assign({}, line); o.kara = line.kara; return o; }
  function matching(list, line, tenv) {
    return list.filter((t) => (t.all || t.style === line.style) && !(t.fxgroup && tenv.fxgroup[t.fxgroup] === false));
  }
  function isBlank(syl) {
    if (syl.duration <= 0) return true;
    return !String(syl.text_stripped).replace(/[\s\u3000\u00a0]|\\h|\\N/g, '');
  }
  function toEvent(nl) {
    return A.newEvent({ comment: false, layer: nl.layer || 0, start: Math.round(nl.start_time), end: Math.round(nl.end_time), style: nl.style, actor: nl.actor || '', ml: nl.margin_l || 0, mr: nl.margin_r || 0, mv: nl.margin_t || 0, effect: 'fx', text: nl.text });
  }

  function applySyl(syl, line, t, tenv, varctx, out, skipChar, skipMulti) {
    if (t.fx !== null && t.fx !== (syl.inline_fx || '')) return 0;
    if (t.noblank && isBlank(syl)) return 0;
    let n = 0;
    if (!skipChar && t.perchar) {
      const cs = Object.assign({}, syl);
      tenv.syl = cs;
      let left = syl.left;
      for (const c of [...syl.text_stripped]) {
        const w = K.extents(line.styleref, c).width;
        Object.assign(cs, { text: c, text_stripped: c, text_spacestripped: c, prespace: '', postspace: '', left, center: left + w / 2, right: left + w, width: w, prespacewidth: 0, postspacewidth: 0 });
        left += w;
        setSylVars(varctx, line, cs);
        n += applySyl(cs, line, t, tenv, varctx, out, true, false);
      }
      return n;
    }
    if (!skipMulti && t.multi) {
      const hs = Object.assign({}, syl);
      tenv.syl = hs;
      for (const hl of syl.highlights) {
        Object.assign(hs, { start_time: hl.start_time, end_time: hl.end_time, duration: hl.duration });
        setSylVars(varctx, line, hs);
        n += applySyl(hs, line, t, tenv, varctx, out, true, true);
      }
      return n;
    }
    if (t.code) { tenv.line = line; runCode(t, tenv); return 0; }
    for (tenv.j = 1, tenv.maxj = t.loops; tenv.j <= tenv.maxj; tenv.j++) {
      const nl = copyLine(line);
      nl.layer = t.layer;
      tenv.line = nl;
      nl.text = runText(t.t, tenv, varctx);
      if (t.keeptags) nl.text += syl.text; else if (t.addtext) nl.text += syl.prespace + syl.text_stripped + syl.postspace;
      out.push(toEvent(nl));
      n++;
    }
    return n;
  }

  // 套用：回傳 { doc（新的）, generated（產生的 fx 行數）, lines（處理的卡拉OK行數）}
  T.apply = function (doc0, opt) {
    opt = opt || {};
    const doc = A.clone(doc0);
    const tpl = T.parse(doc, opt.filter);
    // 清掉上次產生的 fx 行（兩套引擎接力時，第二套保留第一套的結果）
    if (!opt.keepFx) doc.events = doc.events.filter((e) => !(e.effect === 'fx' && !e.comment));
    const tenv = T.makeEnv(doc);
    for (const t of tpl.once) runCode(t, tenv);
    const out = [];
    let nlines = 0, idx = 0;
    for (const ev of doc.events) {
      const eff = String(ev.effect || '');
      if (/^(code|template)\b/i.test(eff)) continue;
      if (eff && eff !== 'karaoke') continue;
      if (!eff && ev.comment) continue;
      if (opt.only && !opt.only.has(ev.id)) continue;
      const line = K.preproc(doc, ev, ++idx);
      const varctx = lineCtx(line);
      tenv.orgline = line; tenv.line = null; tenv.syl = null; tenv.basesyl = null;
      let applied = 0;
      // line 類
      for (const t of matching(tpl.line, line, tenv)) {
        setLineVars(varctx);
        for (tenv.j = 1, tenv.maxj = t.loops; tenv.j <= tenv.maxj; tenv.j++) {
          if (t.code) { tenv.line = line; const f = compile(t.t, false); f(tenv.scope); continue; }
          const nl = copyLine(line);
          nl.layer = t.layer; nl.text = '';
          tenv.line = nl;
          if (t.haspre) nl.text += runText(t.pre, tenv, varctx);
          if (t.hastext) {
            for (const syl of line.kara) {
              if (syl.pre && !syl.text_stripped) continue;
              tenv.syl = syl;
              setSylVars(varctx, line, syl);
              nl.text += runText(t.t, tenv, varctx);
              if (t.addtext) nl.text += t.keeptags ? syl.text : syl.prespace + syl.text_stripped + syl.postspace;
            }
            if (!line.kara.length && t.addtext) nl.text += t.keeptags ? line.text : line.text_stripped;
          } else nl.text += t.keeptags ? line.text : line.text_stripped;
          out.push(toEvent(nl));
          applied++;
        }
      }
      // syl 類
      for (const syl of line.kara) {
        if (syl.pre && !syl.text_stripped) continue;
        for (const t of matching(tpl.syl, line, tenv)) {
          tenv.syl = syl; tenv.basesyl = syl;
          setSylVars(varctx, line, syl);
          applied += applySyl(syl, line, t, tenv, varctx, out, false, false);
        }
      }
      if (applied > 0) { ev.comment = true; ev.effect = 'karaoke'; nlines++; }
    }
    out.sort((a, b) => a.start - b.start || a.layer - b.layer);
    doc.events = doc.events.concat(out);
    return { doc, generated: out.length, lines: nlines };
  };

  // 清除特效：刪 fx 行，karaoke 註解行恢復成一般字幕
  T.clear = function (doc0, keepTemplates) {
    const doc = A.clone(doc0);
    doc.events = doc.events.filter((e) => !(e.effect === 'fx' && !e.comment) && (keepTemplates !== false || !(e.comment && /^(template|code)\b/.test(e.effect))));
    for (const e of doc.events) if (e.comment && e.effect === 'karaoke') { e.comment = false; e.effect = ''; }
    return doc;
  };
})(typeof window !== 'undefined' ? window.SC : globalThis.SC);
