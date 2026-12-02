/* 卡拉OK骨架（對應 Aegisub karaskel.lua）：把字幕行拆成音節，算出每個音節的時間與在畫面上的位置。
 * 量字寬用 Canvas（和 libass 一樣：字型大小＝字的上緣到下緣總高度）。 */
(function (SC) {
  const K = (SC.Kara = {});
  // ASS 的 Bold：0＝一般(400)、1／-1＝粗(700)、其他數字＝字重
  K.weight = (b) => { b = +b || 0; return b === 0 ? 400 : (b === 1 || b === -1) ? 700 : Math.max(100, Math.min(900, b)); };
  const A = SC.ASS;
  let ctx = null;
  const hcache = {};

  function canvas() {
    if (ctx !== null) return ctx;
    try {
      const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(8, 8) : document.createElement('canvas');
      ctx = c.getContext('2d');
    } catch (e) { ctx = false; }
    return ctx;
  }
  function fontCss(st, px) {
    return (st.Italic ? 'italic ' : '') + (SC.Kara.weight(st.Bold) + ' ') + px.toFixed(2) + 'px "' + st.Fontname + '", "Noto Sans TC", "Microsoft JhengHei", sans-serif';
  }
  // 字型「上緣＋下緣」相對於 em 的比例（libass 用這個高度當字型大小）
  function heightRatio(st) {
    const key = st.Fontname + '|' + st.Bold + '|' + st.Italic;
    if (hcache[key]) return hcache[key];
    const c = canvas();
    let r = 1.2;
    if (c) {
      c.font = fontCss(st, 100);
      const m = c.measureText('國Ag');
      if (m.fontBoundingBoxAscent) r = (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent) / 100;
    }
    hcache[key] = r;
    return r;
  }
  K.resetCache = () => { for (const k in hcache) delete hcache[k]; };
  // 文字範圍（對應 aegisub.text_extents）：回傳 寬、高、下緣、行距
  K.extents = function (st, text) {
    text = String(text || '');
    const size = +st.Fontsize || 20, sx = (+st.ScaleX || 100) / 100, sy = (+st.ScaleY || 100) / 100;
    const n = [...text].length;
    const c = canvas();
    let w;
    if (c) {
      const r = heightRatio(st);
      c.font = fontCss(st, size / r);
      w = c.measureText(text).width;
    } else {                                 // 沒有畫布（Node 測試）：估算
      w = [...text].reduce((a, ch) => a + (/[⺀-鿿豈-﫿가-힯぀-ヿ＀-￯]/.test(ch) ? size * 0.69 : /\s/.test(ch) ? size * 0.2 : size * 0.36), 0);
    }
    w = (w + (+st.Spacing || 0) * n) * sx;
    return { width: w, height: size * sy, descent: size * sy * 0.2, extlead: 0 };
  };

  // 音節前後空白（karaskel 的 prespace／postspace）
  function spaces(s) {
    const m = s.match(/^([\s　]*)(.*?)([\s　]*)$/s);
    return { pre: m[1], core: m[2], post: m[3] };
  }

  // 對應 karaskel.preproc_line：回傳模板引擎要的 line 物件
  K.preproc = function (doc, ev, idx) {
    const st = A.style(doc, ev.style);
    const resx = +doc.info.PlayResX || 1920, resy = +doc.info.PlayResY || 1080;
    const line = {
      i: idx || 0, start_time: ev.start, end_time: ev.end, duration: ev.end - ev.start, layer: ev.layer || 0, style: ev.style, styleref: st,
      actor: ev.actor || '', margin_l: ev.ml || 0, margin_r: ev.mr || 0, margin_t: ev.mv || 0, margin_b: ev.mv || 0, effect: ev.effect || '',
      text: ev.text, comment: ev.comment, src: ev,
    };
    line.text_stripped = A.strip(ev.text);
    // 音節
    const raw = A.syllables(ev.text);
    const kara = [];
    for (const s of raw) {
      const strip = s.stripped;
      if ((strip === '#' || strip === '＃') && kara.length) {      // 多次高亮：接在前一個音節後面
        const p = kara[kara.length - 1];
        p.highlights.push({ start_time: s.start, end_time: s.end, duration: s.dur });
        p.end_time = s.end; p.duration = p.end_time - p.start_time; p.kdur = p.duration / 10;
        continue;
      }
      const sp = spaces(strip);
      kara.push({
        i: kara.length + 1, start_time: s.start, end_time: s.end, duration: s.dur, kdur: s.dur / 10, tag: s.tag, inline_fx: s.fx || '',
        text: s.text, text_stripped: sp.core, prespace: sp.pre, postspace: sp.post, pre: s.pre,
        highlights: [{ start_time: s.start, end_time: s.end, duration: s.dur }], style: ev.style,
      });
    }
    line.kara = kara;
    line.kara.n = kara.length;
    // 量寬度與位置
    const ex = K.extents(st, line.text_stripped);
    line.width = ex.width; line.height = ex.height; line.descent = ex.descent; line.extlead = ex.extlead;
    const ml = line.margin_l || st.MarginL, mr = line.margin_r || st.MarginR, mv = line.margin_t || st.MarginV;
    line.eff_margin_l = ml; line.eff_margin_r = mr; line.eff_margin_t = mv; line.eff_margin_b = mv; line.eff_margin_v = mv;
    const an = +st.Alignment || 2;
    const ov = String(ev.text).match(/\\an([1-9])/);
    const align = ov ? +ov[1] : an;
    line.halign = align % 3 === 1 ? 'left' : align % 3 === 2 ? 'center' : 'right';
    line.valign = align >= 7 ? 'top' : align >= 4 ? 'middle' : 'bottom';
    if (line.halign === 'left') line.left = ml;
    else if (line.halign === 'center') line.left = (resx - ml - mr - line.width) / 2 + ml;
    else line.left = resx - mr - line.width;
    line.center = line.left + line.width / 2; line.right = line.left + line.width;
    line.x = line.halign === 'left' ? line.left : line.halign === 'center' ? line.center : line.right;
    if (line.valign === 'top') line.top = mv;
    else if (line.valign === 'middle') line.top = resy / 2 - line.height / 2;
    else line.top = resy - mv - line.height;
    line.middle = line.top + line.height / 2; line.bottom = line.top + line.height;
    line.y = line.valign === 'top' ? line.top : line.valign === 'middle' ? line.middle : line.bottom;
    // 每個音節的位置（相對於 line.left）
    let cur = 0;
    for (const s of kara) {
      const pre = K.extents(st, s.prespace).width, w = K.extents(st, s.text_stripped).width, post = K.extents(st, s.postspace).width;
      s.prespacewidth = pre; s.postspacewidth = post;
      s.left = cur + pre; s.center = s.left + w / 2; s.right = s.left + w; s.width = w; s.height = ex.height;
      cur += pre + w + post;
    }
    // 量出來的總寬和整行寬可能有些微差（字距），以音節總和為準重新置中
    if (kara.length && Math.abs(cur - line.width) > 0.5) {
      line.width = cur;
      if (line.halign === 'center') line.left = (resx - ml - mr - line.width) / 2 + ml;
      else if (line.halign === 'right') line.left = resx - mr - line.width;
      line.center = line.left + line.width / 2; line.right = line.left + line.width;
      line.x = line.halign === 'left' ? line.left : line.halign === 'center' ? line.center : line.right;
    }
    return line;
  };

  // 把一行文字平均拆成音節（沒有 \k 的行 → 一字一個 \k）
  K.autoSplit = function (ev, mode) {
    if (A.hasKaraoke(ev.text)) return false;
    const lead = (String(ev.text).match(/^(\{[^}]*\})+/) || [''])[0];
    const units = A.splitUnits(ev.text.slice(lead.length), mode || 'char');
    if (!units.length) return false;
    const dur = Math.max(0, ev.end - ev.start);
    // 依字數比例分配（英文單字算比較長）
    const weight = units.map((u) => Math.max(1, A.strip(u).replace(/[\s　，。！？、,.!?]/g, '').length * (/[A-Za-z]/.test(u) ? 0.45 : 1)));
    const tot = weight.reduce((a, b) => a + b, 0);
    let acc = 0, prev = 0;
    const parts = units.map((u, i) => {
      acc += weight[i];
      const end = i === units.length - 1 ? Math.round(dur / 10) : Math.round(dur * acc / tot / 10);
      const k = end - prev; prev = end;
      return '{\\k' + k + '}' + u;
    });
    ev.text = lead + parts.join('');
    return true;
  };
  // 音節時間改了以後重建文字
  K.setSyllables = function (ev, syls) {
    const lead = (String(ev.text).match(/^(\{(?![^}]*\\k)[^}]*\})+/) || [''])[0];
    ev.text = lead + syls.map((s) => '{\\' + (s.tag || 'k') + Math.max(0, Math.round(s.dur / 10)) + (s.fx ? '\\-' + s.fx : '') + '}' + s.text).join('');
  };
  K.parseSyls = (ev) => A.syllables(ev.text).filter((s) => !(s.pre && !s.stripped));
})(typeof window !== 'undefined' ? window.SC : globalThis.SC);
