/* 註解（畫在教材上的文字方塊、箭頭、框線、對話框、馬賽克、圖片…）：
 * 編輯畫面預覽和匯出用同一套畫法——匯出時每個註解畫成一張透明 PNG 交給 FFmpeg 疊上去（看到什麼就輸出什麼）。
 * 註解座標＝教材像素（例如 1920×1080）；箭頭與直線的 x,y 是起點，w,h 是到終點的位移（可以是負的）。 */
(function () {
  const SC = window.SC;
  const N = (SC.Notes = {});

  N.TYPES = [
    { type: 'text', icon: '🅃', name: '文字方塊' },
    { type: 'callout', icon: '💬', name: '對話框' },
    { type: 'rect', icon: '▭', name: '框線' },
    { type: 'round', icon: '▢', name: '圓角框' },
    { type: 'ellipse', icon: '◯', name: '圓圈' },
    { type: 'arrow', icon: '➜', name: '箭頭' },
    { type: 'line', icon: '╱', name: '直線' },
    { type: 'highlight', icon: '🖍', name: '螢光標示' },
    { type: 'spot', icon: '🔦', name: '聚光燈' },
    { type: 'mosaic', icon: '▦', name: '馬賽克' },
    { type: 'image', icon: '🖼', name: '圖片' },
    { type: 'triangle', icon: '△', name: '三角形' },
    { type: 'diamond', icon: '◇', name: '菱形' },
    { type: 'step', icon: '①', name: '步驟編號' },
  ];
  N.ANIMS_IN = [['', '無效果（直接出現）'], ['fade', '淡入'], ['zoom', '放大出現'], ['fly-left', '從左邊飛來'], ['fly-right', '從右邊飛來'], ['fly-top', '從上面飛來'], ['fly-bottom', '從下面飛來']];
  N.ANIMS_OUT = [['', '無效果（直接消失）'], ['fade', '淡出'], ['zoom', '縮小消失'], ['fly-left', '飛去左邊'], ['fly-right', '飛去右邊'], ['fly-top', '飛去上面'], ['fly-bottom', '飛去下面']];

  // 新註解的預設值（W×H＝教材大小）
  N.create = function (type, t, W, H, o) {
    const base = { id: SC.uid(), type, t0: +t.toFixed(2), t1: +(t + 4).toFixed(2), x: Math.round(W * 0.3), y: Math.round(H * 0.3), w: Math.round(W * 0.3), h: Math.round(H * 0.16),
      text: '', color: '#FFFFFF', size: Math.round(H / 22), bold: true, fill: '#1E78D2', fillA: 0.9, stroke: '#FFFFFF', strokeW: 0, radius: 18, shadow: true,
      anim: { in: 'fade', out: 'fade', dur: 0.4 }, pause: false };
    const by = {
      text: { text: '在這裡輸入文字', fill: '#1E78D2' },
      callout: { text: '重點說明', fill: '#FFF4B8', color: '#202020', stroke: '#C89B00', strokeW: 3 },
      rect: { fill: '#000000', fillA: 0, stroke: '#FF2D2D', strokeW: 6, shadow: false },
      round: { fill: '#000000', fillA: 0, stroke: '#FF2D2D', strokeW: 6, shadow: false },
      ellipse: { fill: '#000000', fillA: 0, stroke: '#FF2D2D', strokeW: 6, shadow: false },
      arrow: { w: Math.round(W * 0.12), h: Math.round(H * 0.1), stroke: '#FF2D2D', strokeW: 10, fillA: 0, shadow: true, anim: { in: 'fade', out: 'fade', dur: 0.3 } },
      line: { w: Math.round(W * 0.15), h: 0, stroke: '#FF2D2D', strokeW: 6, fillA: 0, shadow: false },
      highlight: { fill: '#FFE600', fillA: 0.35, strokeW: 0, shadow: false, h: Math.round(H * 0.06) },
      spot: { fill: '#000000', fillA: 0.6, strokeW: 0, shadow: false },
      mosaic: { fillA: 0, strokeW: 0, shadow: false, block: 18, anim: { in: '', out: '', dur: 0.3 } },
      image: { fillA: 0, strokeW: 0, shadow: false },
      triangle: { fill: '#FF8A00', fillA: 0.9 },
      diamond: { fill: '#2EB872', fillA: 0.9 },
      step: { text: '1', w: Math.round(H * 0.09), h: Math.round(H * 0.09), fill: '#E5534B', color: '#FFFFFF', size: Math.round(H / 18) },
    };
    return Object.assign(base, by[type] || {}, o || {});
  };

  // 外框（給選取框與匯出 PNG 用）
  N.bbox = function (n) {
    if (n.type === 'arrow' || n.type === 'line') {
      const pad = (n.strokeW || 6) * 2.5 + 8;
      const x0 = Math.min(n.x, n.x + n.w), y0 = Math.min(n.y, n.y + n.h), x1 = Math.max(n.x, n.x + n.w), y1 = Math.max(n.y, n.y + n.h);
      return { x: x0 - pad, y: y0 - pad, w: x1 - x0 + pad * 2, h: y1 - y0 + pad * 2 };
    }
    const pad = (n.strokeW || 0) / 2 + (n.shadow ? 14 : 2) + (n.type === 'callout' ? n.h * 0.35 : 0);
    return { x: n.x - pad, y: n.y - pad, w: n.w + pad * 2, h: n.h + pad * 2 };
  };
  const rgba = (hex, a) => { const c = String(hex || '#000000').replace('#', ''); const v = parseInt(c.length === 3 ? c.split('').map((x) => x + x).join('') : c, 16) || 0; return 'rgba(' + (v >> 16 & 255) + ',' + (v >> 8 & 255) + ',' + (v & 255) + ',' + (a === undefined ? 1 : a) + ')'; };
  N.rgba = rgba;

  // 動畫：回傳 {a 透明度, dx, dy, s 縮放}（W、H＝教材大小，用來算飛入距離）
  N.animState = function (n, t, W, H) {
    const an = n.anim || {};
    const d = Math.max(0.05, +an.dur || 0.4);
    const st = { a: 1, dx: 0, dy: 0, s: 1 };
    const bb = N.bbox(n);
    const fly = (dir, p) => {               // p：0＝在畫面外、1＝在原位
      const q = 1 - p;
      if (dir === 'left') st.dx = -(bb.x + bb.w) * q;
      if (dir === 'right') st.dx = (W - bb.x) * q;
      if (dir === 'top') st.dy = -(bb.y + bb.h) * q;
      if (dir === 'bottom') st.dy = (H - bb.y) * q;
    };
    const ease = (p) => 1 - Math.pow(1 - Math.max(0, Math.min(1, p)), 3);
    if (an.in && t < n.t0 + d) {
      const p = ease((t - n.t0) / d);
      if (an.in === 'fade') st.a = p; else if (an.in === 'zoom') { st.s = 0.3 + 0.7 * p; st.a = p; } else if (an.in.startsWith('fly-')) fly(an.in.slice(4), p);
    }
    if (an.out && t > n.t1 - d) {
      const p = ease((n.t1 - t) / d);
      if (an.out === 'fade') st.a = Math.min(st.a, p); else if (an.out === 'zoom') { st.s = 0.3 + 0.7 * p; st.a = Math.min(st.a, p); } else if (an.out.startsWith('fly-')) fly(an.out.slice(4), p);
    }
    return st;
  };

  // 畫一個註解（ctx 已經是教材座標）；src＝底下的畫面（馬賽克、聚光燈要用）；imgs＝{素材代號: Image}
  N.draw = function (ctx, n, o) {
    o = o || {};
    ctx.save();
    if (n.shadow && !['mosaic', 'spot', 'highlight'].includes(n.type)) { ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 12; ctx.shadowOffsetX = 3; ctx.shadowOffsetY = 4; }
    const fillOn = (n.fillA || 0) > 0, strokeOn = (n.strokeW || 0) > 0;
    const paint = () => {
      if (fillOn) { ctx.fillStyle = rgba(n.fill, n.fillA); ctx.fill(); }
      if (strokeOn) { if (fillOn) ctx.shadowColor = 'transparent'; ctx.lineWidth = n.strokeW; ctx.strokeStyle = n.stroke; ctx.stroke(); }
    };
    const { x, y, w, h } = n;
    switch (n.type) {
      case 'rect': case 'highlight': ctx.beginPath(); ctx.rect(x, y, w, h); paint(); break;
      case 'round': case 'text': ctx.beginPath(); roundRect(ctx, x, y, w, h, Math.min(n.radius || 14, w / 2, h / 2)); paint(); break;
      case 'ellipse': ctx.beginPath(); ctx.ellipse(x + w / 2, y + h / 2, Math.abs(w / 2), Math.abs(h / 2), 0, 0, Math.PI * 2); paint(); break;
      case 'step': ctx.beginPath(); ctx.arc(x + w / 2, y + h / 2, Math.min(w, h) / 2, 0, Math.PI * 2); paint(); break;
      case 'triangle': ctx.beginPath(); ctx.moveTo(x + w / 2, y); ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h); ctx.closePath(); paint(); break;
      case 'diamond': ctx.beginPath(); ctx.moveTo(x + w / 2, y); ctx.lineTo(x + w, y + h / 2); ctx.lineTo(x + w / 2, y + h); ctx.lineTo(x, y + h / 2); ctx.closePath(); paint(); break;
      case 'callout': {
        const r = Math.min(n.radius || 16, w / 2, h / 2), tx = x + w * 0.22, ty = y + h + h * 0.32;
        ctx.beginPath();
        ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
        ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
        ctx.lineTo(x + w * 0.34, y + h); ctx.lineTo(tx, ty); ctx.lineTo(x + w * 0.18, y + h);
        ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
        ctx.closePath(); paint(); break;
      }
      case 'line': case 'arrow': {
        const x2 = x + w, y2 = y + h, lw = n.strokeW || 6;
        ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = n.stroke; ctx.fillStyle = n.stroke; ctx.lineWidth = lw;
        const ang = Math.atan2(h, w), hl = n.type === 'arrow' ? Math.max(18, lw * 3.2) : 0;
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x2 - Math.cos(ang) * hl * 0.8, y2 - Math.sin(ang) * hl * 0.8); ctx.stroke();
        if (n.type === 'arrow') {
          ctx.beginPath(); ctx.moveTo(x2, y2);
          ctx.lineTo(x2 - hl * Math.cos(ang - 0.45), y2 - hl * Math.sin(ang - 0.45));
          ctx.lineTo(x2 - hl * Math.cos(ang + 0.45), y2 - hl * Math.sin(ang + 0.45));
          ctx.closePath(); ctx.fill();
        }
        break;
      }
      case 'mosaic': {
        if (o.src) {
          const b = Math.max(4, n.block || 16);
          const tw = Math.max(1, Math.round(w / b)), th = Math.max(1, Math.round(h / b));
          const tmp = N._tmp || (N._tmp = document.createElement('canvas'));
          tmp.width = tw; tmp.height = th;
          tmp.getContext('2d').drawImage(o.src, x, y, w, h, 0, 0, tw, th);
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(tmp, 0, 0, tw, th, x, y, w, h);
        } else if (o.editing) { ctx.setLineDash([8, 6]); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.strokeRect(x, y, w, h); }
        break;
      }
      case 'spot': {
        // 聚光燈：框外變暗（圓角洞）
        const W = o.W || 1920, H = o.H || 1080;
        ctx.beginPath(); ctx.rect(0, 0, W, H); roundRect(ctx, x, y, w, h, Math.min(24, w / 2, h / 2));
        ctx.fillStyle = rgba(n.fill || '#000', n.fillA === undefined ? 0.6 : n.fillA); ctx.fill('evenodd');
        break;
      }
      case 'image': {
        const im = o.imgs && n.img ? o.imgs[n.img] : null;
        if (im && im.complete && im.naturalWidth) ctx.drawImage(im, x, y, w, h);
        else if (o.editing) { ctx.strokeStyle = '#fff'; ctx.setLineDash([6, 6]); ctx.strokeRect(x, y, w, h); }
        break;
      }
    }
    ctx.restore();
    if (n.text && ['text', 'callout', 'rect', 'round', 'ellipse', 'step', 'triangle', 'diamond', 'highlight'].includes(n.type)) drawText(ctx, n);
  };
  function roundRect(ctx, x, y, w, h, r) {
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function drawText(ctx, n) {
    ctx.save();
    const size = n.size || 40;
    ctx.font = (n.bold ? '700 ' : '400 ') + size + 'px "Noto Sans TC", "Microsoft JhengHei", sans-serif';
    ctx.fillStyle = n.color || '#fff';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (n.textShadow !== false && (n.fillA || 0) < 0.4) { ctx.shadowColor = 'rgba(0,0,0,.7)'; ctx.shadowBlur = 6; }
    const pad = size * 0.4, maxW = Math.max(10, n.w - pad * 2);
    const lines = [];
    for (const para of String(n.text).split('\n')) {
      let cur = '';
      for (const ch of para) { if (ctx.measureText(cur + ch).width > maxW && cur) { lines.push(cur); cur = ch; } else cur += ch; }
      lines.push(cur);
    }
    const lh = size * 1.3, y0 = n.y + n.h / 2 - (lines.length - 1) * lh / 2;
    lines.forEach((ln, i) => ctx.fillText(ln, n.x + n.w / 2, y0 + i * lh));
    ctx.restore();
  }

  // 匯出：一個註解畫成透明 PNG（data URL）＋放的位置
  N.toPng = function (n, W, H, imgs) {
    const bb = N.bbox(n);
    const x0 = Math.floor(bb.x), y0 = Math.floor(bb.y);
    const c = document.createElement('canvas');
    c.width = Math.max(2, Math.ceil(bb.w) + 2); c.height = Math.max(2, Math.ceil(bb.h) + 2);
    const cx = c.getContext('2d');
    if (n.type === 'spot') { c.width = W; c.height = H; N.draw(cx, n, { W, H, imgs }); return { png: c.toDataURL('image/png'), x: 0, y: 0, w: W, h: H }; }
    cx.translate(-x0, -y0);
    N.draw(cx, n, { W, H, imgs });
    return { png: c.toDataURL('image/png'), x: x0, y: y0, w: c.width, h: c.height };
  };

  // 點到哪個註解（給編輯畫面選取）
  N.hit = function (n, px, py) {
    if (n.type === 'arrow' || n.type === 'line') {
      const x2 = n.x + n.w, y2 = n.y + n.h, L2 = n.w * n.w + n.h * n.h || 1;
      const t = Math.max(0, Math.min(1, ((px - n.x) * n.w + (py - n.y) * n.h) / L2));
      return Math.hypot(px - (n.x + t * n.w), py - (n.y + t * n.h)) < Math.max(14, n.strokeW * 1.5) || Math.hypot(px - x2, py - y2) < 20;
    }
    return px >= n.x - 6 && px <= n.x + n.w + 6 && py >= n.y - 6 && py <= n.y + n.h + 6;
  };
})();
