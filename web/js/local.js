/* 線上版／手機版的「本機核心」：取代電腦版的 Python 伺服器（site/ 與手機 App 的 index.html 才會載入，放在 api.js 後面）。
 * - 教材、錄影檔、投影片、字幕都存在瀏覽器的 IndexedDB（不會上傳到任何伺服器）
 * - 沒有資料庫與帳號：一個本機使用者，擁有全部權限
 * - 錄影：瀏覽器 MediaRecorder；簡報：PDF／圖片（pdf.js 轉圖）；PowerPoint 請先另存 PDF
 * - 語音轉字幕：瀏覽器裡的 Whisper（transformers.js，第一次會下載模型）
 * - 匯出：照時間軸即時播放一次、邊播邊錄（MP4／WebM），網頁播放器打包成 ZIP
 */
(function () {
  const SC = window.SC;
  SC.WEB = true;
  SC.key = 'web';
  SC.sid = 'web';
  const VERSION = window.SC_WEB_VERSION || '1.0.0';
  const REPO = 'achir1015/zms-screencam';
  const APP = window.ZMSIOS ? 'ios' : window.ZMSAndroid ? 'android' : 'web';
  const USER = { uid: 'local', name: '我', is_admin: true, perms: { REC: 2, EDIT: 2, OUT: 2, SHARE: 2, SYS: 2 } };
  const URLS = new Map();

  // ------------------------------------------------------------ IndexedDB
  let dbp = null;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open('zms-screencam', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        for (const s of ['assets', 'projects', 'effects', 'exports']) d.createObjectStore(s, { keyPath: 'id', autoIncrement: true });
        d.createObjectStore('blobs');
        d.createObjectStore('kv');
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  async function tx(store, mode, fn) {
    const d = await db();
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode);
      let out;
      Promise.resolve(fn(t.objectStore(store))).then((v) => (out = v));
      t.oncomplete = () => res(out);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error || new Error('儲存失敗（瀏覽器空間可能不足）'));
    });
  }
  const P = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
  const all = (s) => tx(s, 'readonly', (o) => P(o.getAll()));
  const getOne = (s, k) => tx(s, 'readonly', (o) => P(o.get(k)));
  const put = (s, v, k) => tx(s, 'readwrite', (o) => P(k === undefined ? o.put(v) : o.put(v, k)));
  const del = (s, k) => tx(s, 'readwrite', (o) => P(o.delete(k)));
  const now = () => { const d = new Date(), z = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) + ' ' + z(d.getHours()) + ':' + z(d.getMinutes()); };
  const bizErr = (m) => new Error(m);
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => 0);

  // ------------------------------------------------------------ 素材
  function kindOf(name, type) {
    if (/\.(jpe?g|png|gif|bmp|webp|avif)$/i.test(name) || /^image\//.test(type || '')) return 'image';
    if (/\.(mp4|m4v|mov|webm|mkv)$/i.test(name) || /^video\//.test(type || '')) return 'video';
    if (/\.(mp3|wav|ogg|m4a|aac|flac|opus|weba)$/i.test(name) || /^audio\//.test(type || '')) return 'audio';
    if (/\.json$/i.test(name)) return 'data';
    return 'file';
  }
  const ext = (n) => ((n || '').match(/\.[^.]+$/) || [''])[0].toLowerCase();
  const pub = (r) => ({ id: r.id, kind: r.kind, name: r.name, size: r.size, w: r.w || 0, h: r.h || 0, dur: r.dur || 0, ext: ext(r.name) });
  function probe(blob, kind) {
    return new Promise((res) => {
      const el = document.createElement(kind === 'video' ? 'video' : 'audio');
      const u = URL.createObjectURL(blob);
      let doneF = false;
      const done = (v) => { if (doneF) return; doneF = true; URL.revokeObjectURL(u); res(v); };
      el.preload = 'metadata'; el.muted = true;
      el.onloadedmetadata = () => {
        if (isFinite(el.duration)) return done({ dur: el.duration, w: el.videoWidth || 0, h: el.videoHeight || 0 });
        // MediaRecorder 錄的 webm 沒有長度：跳到很後面讓瀏覽器算出來
        el.ondurationchange = () => { if (isFinite(el.duration)) done({ dur: el.duration, w: el.videoWidth || 0, h: el.videoHeight || 0 }); };
        try { el.currentTime = 1e9; } catch (e) { /* */ }
        setTimeout(() => done({ dur: 0, w: el.videoWidth || 0, h: el.videoHeight || 0 }), 6000);
      };
      el.onerror = () => done(null);
      setTimeout(() => done({ dur: 0, w: 0, h: 0 }), 15000);
      el.src = u;
    });
  }
  async function addAsset(blob, name, kind, extra) {
    kind = kind && kind !== 'undefined' ? kind : kindOf(name, blob.type);
    let w = 0, hh = 0, dur = 0;
    if (kind === 'image' && window.createImageBitmap) {
      try { const b = await createImageBitmap(blob); w = b.width; hh = b.height; b.close && b.close(); } catch (e) { /* */ }
    } else if (kind === 'audio' || kind === 'video') {
      const m = await probe(blob, kind);
      if (!m) throw bizErr('這個瀏覽器播放不了「' + name + '」，請換成 MP4（H.264）、WebM 或 MP3，或使用電腦版（會自動轉檔）。');
      ({ dur, w } = m); hh = m.h;
    }
    if (extra && extra.dur && !dur) dur = extra.dur;
    const rec = { kind, name: name || 'file', size: blob.size, w, h: hh, dur, type: blob.type || '', created: now() };
    const id = await put('assets', rec);
    await put('blobs', blob, id);
    rec.id = id;
    URLS.set(id, URL.createObjectURL(blob));
    return pub(rec);
  }
  async function ensureUrls(ids) {
    const miss = [...ids].filter((id) => id && !URLS.has(+id));
    if (!miss.length) return;
    await tx('blobs', 'readonly', (s) => Promise.all(miss.map(async (id) => { const b = await P(s.get(+id)); if (b) URLS.set(+id, URL.createObjectURL(b)); })));
  }
  const blobOf = (id) => getOne('blobs', +id);
  function walk(o, ids) {
    if (Array.isArray(o)) o.forEach((v) => walk(v, ids));
    else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) {
      if (['asset', 'img', 'cam', 'screen', 'canvas', 'audio', 'cursor', 'thumb', 'pdf'].includes(k) && typeof v === 'number') ids.add(v);
      else if (typeof v === 'object') walk(v, ids);
    }
    return ids;
  }

  // ------------------------------------------------------------ Safari／iPhone 錄的 MP4（分段式）沒有寫長度 → 不能跳轉
  // 補上 mvhd／tkhd／mdhd／mehd 裡的長度；只改既有欄位的數字，檔案結構與影音資料不動
  async function fixMp4Duration(blob, dur) {
    if (!dur || !/mp4/.test(blob.type || '')) return blob;
    try {
      const headLen = Math.min(blob.size, 4 << 20);
      const u8 = new Uint8Array(await blob.slice(0, headLen).arrayBuffer());
      const dv = new DataView(u8.buffer);
      const type = (o) => String.fromCharCode(u8[o + 4], u8[o + 5], u8[o + 6], u8[o + 7]);
      const kids = (start, end) => { const out = []; for (let o = start; o + 8 <= end;) { const sz = dv.getUint32(o); if (sz < 8 || o + sz > end) break; out.push({ o, sz, t: type(o) }); o += sz; } return out; };
      const top = kids(0, u8.length);
      const moov = top.find((b) => b.t === 'moov');
      if (!moov) return blob;
      const mk = kids(moov.o + 8, moov.o + moov.sz);
      const mvhd = mk.find((b) => b.t === 'mvhd');
      if (!mvhd) return blob;
      const v1 = u8[mvhd.o + 8] === 1;
      const ts = dv.getUint32(mvhd.o + (v1 ? 28 : 20));
      const units = Math.round(dur * ts);
      const setDur = (off, big) => { if (big) { dv.setUint32(off, Math.floor(units / 4294967296)); dv.setUint32(off + 4, units >>> 0); } else dv.setUint32(off, Math.min(units, 0xFFFFFFFF)); };
      setDur(mvhd.o + (v1 ? 32 : 24), v1);
      for (const tr of mk.filter((b) => b.t === 'trak')) {
        const tk = kids(tr.o + 8, tr.o + tr.sz);
        const tkhd = tk.find((b) => b.t === 'tkhd');
        if (tkhd) { const tv1 = u8[tkhd.o + 8] === 1; setDur(tkhd.o + (tv1 ? 36 : 28), tv1); }
        const mdia = tk.find((b) => b.t === 'mdia');
        if (mdia) {
          const mdhd = kids(mdia.o + 8, mdia.o + mdia.sz).find((b) => b.t === 'mdhd');
          if (mdhd) {
            const mv1 = u8[mdhd.o + 8] === 1, mts = dv.getUint32(mdhd.o + (mv1 ? 28 : 20)), mu = Math.round(dur * mts);
            if (mv1) { dv.setUint32(mdhd.o + 32, Math.floor(mu / 4294967296)); dv.setUint32(mdhd.o + 36, mu >>> 0); } else dv.setUint32(mdhd.o + 24, Math.min(mu, 0xFFFFFFFF));
          }
        }
      }
      const mvex = mk.find((b) => b.t === 'mvex');
      if (mvex) { const mehd = kids(mvex.o + 8, mvex.o + mvex.sz).find((b) => b.t === 'mehd'); if (mehd) setDur(mehd.o + 12, u8[mehd.o + 8] === 1); }
      const head = u8;
      return new Blob([head, blob.slice(headLen)], { type: blob.type });
    } catch (e) { console.warn('fixMp4Duration', e); return blob; }
  }

  // ------------------------------------------------------------ 錄影（分段放在記憶體，結束時組成一個檔）
  const REC = {};
  SC.recBegin = async () => { const sid = 'r' + Date.now(); REC[sid] = {}; return sid; };
  SC.recChunk = async (sid, track, blob) => { (REC[sid][track] = REC[sid][track] || []).push(blob); };
  SC.recEnd = async (sid, cursor, marks, dur) => {
    const r = REC[sid] || {};
    const out = { tracks: {}, cursor: null, marks: marks || [] };
    for (const [track, parts] of Object.entries(r)) {
      if (!parts.length) continue;
      const type = parts[0].type || 'video/webm';
      const blob = await fixMp4Duration(new Blob(parts, { type }), dur);
      if (blob.size < 1024) continue;
      const e = /mp4/.test(type) ? '.mp4' : '.webm';
      out.tracks[track] = await addAsset(blob, track + '-' + sid + e, 'video', { dur });
      if (!out.tracks[track].dur && dur) out.tracks[track].dur = dur;
    }
    delete REC[sid];
    return out;
  };
  SC.slidesUpload = async (file) => {
    const n = file.name || '';
    if (/\.(pptx?|ppsx?|odp)$/i.test(n)) throw bizErr('線上版不能直接轉 PowerPoint：請在 PowerPoint 按「檔案 → 另存新檔 → PDF」，再選 PDF；或使用電腦版（會自動轉換並讀出備忘稿）。');
    if (/\.pdf$/i.test(n) || file.type === 'application/pdf') { const a = await addAsset(file, n, 'file'); return { name: n.replace(/\.[^.]+$/, ''), pdf: a, slides: [] }; }
    if (/^image\//.test(file.type) || /\.(png|jpe?g|webp|bmp|gif)$/i.test(n)) { const a = await addAsset(file, n, 'image'); return { name: n.replace(/\.[^.]+$/, ''), slides: [{ img: a.id, title: n.replace(/\.[^.]+$/, ''), notes: '' }] }; }
    throw bizErr('請選 PDF 或圖片');
  };

  // ------------------------------------------------------------ API
  const pref = async () => (await getOne('kv', 'pref')) || {};
  const projOut = async (r) => {
    const ids = walk(r.data || {}, new Set());
    if (r.thumb) ids.add(r.thumb);
    await ensureUrls(ids);
    return { id: r.id, name: r.name, author: r.author || '', kind: r.kind || 'mixed', owner: 'local', shared: 0, thumb: r.thumb || null, width: r.width || 1920, height: r.height || 1080,
      duration: r.duration || 0, data: r.data || {}, editable: true, mine: true };
  };
  const JOBS = {};
  function appVersion() {
    if (window.ZMSIOS && window.ZMSIOS.version) return window.ZMSIOS.version;
    if (window.ZMSAndroid && window.ZMSAndroid.getVersion) try { return window.ZMSAndroid.getVersion(); } catch (e) { /* */ }
    return VERSION;
  }
  const R = {
    state: async () => ({ ready: true, error: '', app: APP === 'web' ? '資料助秘簡報與螢幕錄影（線上版）' : '資料助秘簡報與螢幕錄影', version: appVersion(),
      credit: '開發：吳玉柱 先生 與 Claude AI Opus 5.5', native: false, funcs: [], roles: {}, desktop: false, has_users: true, company: '', user: USER }),
    last_user: async () => ({ uid: 'local' }),
    logout: async () => ({}),
    pref: async (b) => { if (b && Object.keys(b).length) { const p = Object.assign(await pref(), b); await put('kv', p, 'pref'); return p; } return pref(); },
    company: async () => ({ name: '', out_dir: '', default_out: '（瀏覽器的下載資料夾）' }),
    assets: async (b, q) => { const ks = (q.kinds || 'audio,video,image').split(','); return (await all('assets')).filter((a) => ks.includes(a.kind)).reverse().map(pub); },
    import_paths: async () => { throw bizErr('線上版請直接選擇檔案'); },
    read_text: async () => { throw bizErr('線上版請直接選擇檔案'); },
    projects: async () => {
      const rows = (await all('projects')).sort((a, b) => (a.updated < b.updated ? 1 : -1));
      await ensureUrls(rows.map((r) => r.thumb).filter(Boolean));
      return rows.map((r) => ({ id: r.id, name: r.name, author: r.author || '', kind: r.kind || 'mixed', owner: 'local', owner_name: '我', shared: 0, thumb: r.thumb || null,
        width: r.width, height: r.height, duration: r.duration || 0, segments: ((r.data || {}).index || []).length, updated_at: r.updated, mine: true }));
    },
    project: async (b, q) => { const r = await getOne('projects', +(q.id || b.id)); if (!r) throw bizErr('找不到這份教材'); return projOut(r); },
    project_save: async (b) => {
      let r = b.id ? await getOne('projects', +b.id) : null;
      if (b.id && !r) throw bizErr('找不到這份教材');
      r = r || { name: '未命名教材', author: '我', kind: 'mixed', width: 1920, height: 1080, duration: 0, data: {}, created: now() };
      for (const k of ['name', 'author', 'kind', 'width', 'height', 'duration', 'thumb', 'data']) if (b[k] !== undefined && b[k] !== null) r[k] = b[k];
      r.updated = now();
      return { id: await put('projects', r) };
    },
    project_meta: async (b) => { const r = await getOne('projects', +b.id); if (!r) return {}; if (b.name) r.name = String(b.name).trim() || r.name; if (b.author !== undefined && b.author !== null) r.author = b.author; r.updated = now(); await put('projects', r); return {}; },
    project_copy: async (b) => { const r = await getOne('projects', +b.id); delete r.id; r.name += '（複製）'; r.updated = now(); return { id: await put('projects', r) }; },
    project_delete: async (b) => {
      const r = await getOne('projects', +b.id);
      if (!r) return {};
      await del('projects', +b.id);
      // 沒有其他教材用到的素材一起刪掉（瀏覽器空間有限）
      const used = new Set();
      for (const p of await all('projects')) { walk(p.data || {}, used); if (p.thumb) used.add(p.thumb); }
      for (const id of walk(r.data || {}, new Set([r.thumb].filter(Boolean)))) if (!used.has(id)) { await del('assets', id); await del('blobs', id); }
      return {};
    },
    effects: async () => (await all('effects')).map((r) => Object.assign({}, r, { owner: 'local', owner_name: '我', mine: true })),
    effect_save: async (b) => { const r = { name: b.name, base: b.base, params: b.params || {}, template: b.template || '', shared: 1 }; if (b.id) r.id = +b.id; return { id: await put('effects', r) }; },
    effect_delete: async (b) => { await del('effects', +b.id); return {}; },
    fonts: async () => [],
    inbox: async () => [],
    native_events: async () => [],
    rec_state: async () => ({}),
    exports: async () => (await all('exports')).reverse(),
    reveal: async () => ({}),
    open_path: async () => ({}),
    shortcut: async () => ({}),
    mcp_poll: async () => [],
    update_check: async () => {
      if (APP === 'web') return { latest: true, info: null, current: VERSION, note: '線上版每次開啟都是最新版。' };
      const r = await fetch('https://api.github.com/repos/' + REPO + '/releases/latest', { headers: { Accept: 'application/vnd.github+json' } });
      if (!r.ok) throw bizErr('無法連到更新伺服器（' + r.status + '）');
      const rel = await r.json();
      const want = APP === 'ios' ? /-ios\.ipa$/ : /-android\.apk$/;
      const asset = (rel.assets || []).find((a) => want.test(a.name));
      const ver = (rel.tag_name || '').replace(/^v/i, ''), cur = appVersion();
      const num = (v) => v.split('.').map((x) => +x || 0).reduce((t, x) => t * 1000 + x, 0);
      if (!asset || num(ver) <= num(cur)) return { latest: true, info: null, current: cur };
      const page = APP === 'ios' ? 'https://achir1015.github.io/zms-screencam/ios/' : asset.browser_download_url;
      return { latest: false, current: cur, info: { version: ver, notes: rel.body || '', page, url: page, size: asset.size, name: '' } };
    },
    update_install: async () => { throw bizErr('請按「前往下載」安裝新版'); },
    make_sample: async () => { throw bizErr('make_sample 在線上版由畫面直接產生'); },
    asr_models: async () => MODELS.map((m) => ({ id: m.id, name: m.name, desc: m.desc, mb: m.mb, ready: false })),
    asr_start: async (b) => ({ job: asrStart(b) }),
    asr_job: async (b, q) => { const j = JOBS[q.id || b.id]; if (!j) throw bizErr('找不到辨識工作'); return j; },
    asr_cancel: async (b) => { const j = JOBS[b.id]; if (j) { j.state = 'cancel'; if (worker) { worker.terminate(); worker = null; } } return {}; },
    export_start: async (b) => ({ job: exportStart(b) }),
    export_job: async (b, q) => { const j = JOBS[q.id || b.id]; if (!j) throw bizErr('找不到匯出工作'); return j; },
    export_cancel: async (b) => { const j = JOBS[b.id]; if (j) j.cancel = true; return {}; },
  };
  async function call(name, body, q) {
    const f = R[name];
    if (!f) throw new Error('線上版沒有這個功能：' + name);
    return f(body || {}, q || {});
  }
  SC.api = (name, body) => call(name, body);
  SC.get = (name, params) => call(name, {}, params || {});
  SC.raw = async (name, bytes, params) => {
    if (name === 'slides_upload') return SC.slidesUpload(bytes);
    if (name !== 'upload') throw new Error('線上版沒有這個功能：' + name);
    const blob = bytes instanceof Blob ? bytes : new Blob([bytes]);
    return addAsset(blob, (params && params.name) || blob.name || 'file', params && params.kind);
  };
  SC.upload = (file, kind) => SC.raw('upload', file, { name: file.name || 'file', kind: kind || '' });
  SC.mediaURL = (id) => URLS.get(+id) || '';
  SC.nativeReady = Promise.resolve(null);
  SC.native = null;

  // 示範教材：四張投影片錄成一段影片（瀏覽器即時錄，約 12 秒）
  async function makeSampleLocal() {
      const b = SC.busy('產生示範影片（約 12 秒）…');
      try {
        const slides = [['資料助秘簡報與螢幕錄影', '示範教材', '#12355e'], ['第一步：錄影', '螢幕、簡報、講師影像一起錄', '#7a3b12'], ['第二步：編輯', '剪接・索引・註解・字幕動畫', '#145c3a'], ['第三步：匯出', 'MP4・網頁播放器・SCORM', '#4b2a7a']];
        const c = document.createElement('canvas'); c.width = 1280; c.height = 720;
        const x = c.getContext('2d');
        const draw = (i) => { const [t, s, col] = slides[i]; const g = x.createLinearGradient(0, 0, 1280, 720); g.addColorStop(0, col); g.addColorStop(1, '#0b1118'); x.fillStyle = g; x.fillRect(0, 0, 1280, 720); x.fillStyle = '#fff'; x.textAlign = 'center'; x.font = '700 72px "Noto Sans TC",sans-serif'; x.fillText(t, 640, 330); x.font = '400 40px "Noto Sans TC",sans-serif'; x.fillStyle = '#cfe3f5'; x.fillText(s, 640, 420); x.fillStyle = 'rgba(255,255,255,.08)'; x.fillRect(0, 700, 1280 * Math.random(), 2); };
        draw(0);
        const eng = SC.Rec.Engine({ main: c.captureStream(15), mainTrack: 'screen', quality: 'low' });
        await eng.start();
        const t0 = performance.now();
        await new Promise((res) => { const iv = setInterval(() => { const k = Math.min(3, Math.floor((performance.now() - t0) / 3000)); draw(k); if (performance.now() - t0 > 12000) { clearInterval(iv); res(); } }, 66); });
        const dur = eng.elapsed();
        await eng.stop();
        const res = await SC.recEnd(eng.sid, null, [], dur);
        const v = res.tracks.screen;
        const data = SC.newData();
        data.clips.push({ id: SC.uid(), screen: v.id, in: 0, out: v.dur || 12, dur: v.dur || 12, srcW: 1280, srcH: 720, hasAudio: false, vol: 1, name: '示範影片' });
        slides.forEach((s, i) => data.index.push({ id: SC.uid(), t: i * 3, title: s[0], level: 0 }));
        data.notes.push(Object.assign(SC.Notes.create('callout', 3.5, 1280, 720), { text: '這是對話框註解', x: 760, y: 120, w: 380, h: 110, size: 34, t1: 6 }));
        data.subs.lines = slides.map((s, i) => ({ id: SC.uid(), t0: i * 3 + 0.3, t1: i * 3 + 2.8, text: s[1] }));
        data.subs.effect = '淡入浮現';
        data.quizzes.push({ id: SC.uid(), t: 11, kind: 'single', q: '匯出成哪一種格式可以上傳到學習平台並記錄分數？', opts: ['MP3', 'SCORM', 'SRT'], ans: [1], explain: 'SCORM 1.2 可以上傳到 Moodle 等學習平台。', skip: true });
        const pid = await SC.createProject('示範教材', 'mixed', data, 1280, 720);
        b.close();
        await SC.openProject(pid);
      } catch (e) { b.close(); SC.err(e); }
  }

  // Android 返回鍵
  window.__zmsBack = function () {
    const dlg = document.querySelector('.dlg-wrap');
    if (dlg) { const x = dlg.querySelector('.dlg .x'); if (x) x.click(); else dlg.remove(); return true; }
    const menu = document.querySelector('.menu');
    if (menu) { menu.remove(); return true; }
    const home = document.getElementById('home');
    if (home && !home.classList.contains('show') && SC.gotoHome && !(SC.Rec && SC.Rec.active()) && !(SC.Present && SC.Present.active())) { if (SC.Guide && SC.Guide.stop) SC.Guide.stop(); SC.gotoHome(); return true; }
    return false;
  };
  if (window.ZMSAndroid && window.ZMSAndroid.openUrl) window.open = (u) => { if (u) window.ZMSAndroid.openUrl(String(u)); return null; };

  // ------------------------------------------------------------ 下載檔案（瀏覽器／iPhone App／Android App）
  function download(blob, name) {
    if (window.ZMSAndroid && window.ZMSAndroid.saveBegin) {
      return (async () => {
        const b = JSON.parse(window.ZMSAndroid.saveBegin(name, blob.type || 'application/octet-stream'));
        if (b.status !== 'ok') throw new Error(b.message);
        const CH = 3 * 256 * 1024;
        for (let off = 0; off < blob.size; off += CH) {
          const u8 = new Uint8Array(await blob.slice(off, off + CH).arrayBuffer());
          let bin = '';
          for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
          const r = JSON.parse(window.ZMSAndroid.saveChunk(b.id, btoa(bin)));
          if (r.status !== 'ok') throw new Error(r.message);
        }
        const e = JSON.parse(window.ZMSAndroid.saveEnd(b.id));
        if (e.status !== 'ok') throw new Error(e.message);
        SC.toast('已存到手機的「' + e.path + '」', 'ok');
      })().catch((e) => SC.toast('存檔失敗：' + e.message, 'err'));
    }
    if (window.ZMSIOS) return fetch('/__save?name=' + encodeURIComponent(name), { method: 'POST', body: blob }).catch((e) => SC.toast('存檔失敗：' + e.message, 'err'));
    const u = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = u; a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 120000);
  }

  // ------------------------------------------------------------ 語音轉字幕（瀏覽器內 Whisper）
  const MODELS = [
    { id: 'base', repo: 'Xenova/whisper-base', name: '快速', desc: '約 80 MB', mb: 80 },
    { id: 'small', repo: 'Xenova/whisper-small', name: '標準（建議）', desc: '約 250 MB', mb: 250 },
  ];
  let worker = null;
  // 整條時間軸的聲音 → 16kHz 單聲道
  async function timelineAudio(pid) {
    const p = await getOne('projects', +pid);
    const clips = ((p && p.data) || {}).clips || [];
    const total = clips.reduce((s, c) => s + Math.max(0, c.out - c.in), 0);
    const out = new Float32Array(Math.ceil(total * 16000) + 1);
    const AC = window.AudioContext || window.webkitAudioContext;
    const ac = new AC();
    let pos = 0;
    try {
      for (const c of clips) {
        const id = c.canvas || c.screen || c.cam;
        const d = Math.max(0, c.out - c.in);
        if (c.hasAudio !== false && id) {
          try {
            const ab = await ac.decodeAudioData(await (await blobOf(id)).arrayBuffer());
            const n = Math.ceil(ab.duration * 16000);
            const oc = new OfflineAudioContext(1, Math.max(1, n), 16000);
            const src = oc.createBufferSource(); src.buffer = ab; src.connect(oc.destination); src.start();
            const mono = (await oc.startRendering()).getChannelData(0);
            out.set(mono.subarray(Math.floor(c.in * 16000), Math.floor(c.out * 16000)).subarray(0, out.length - Math.floor(pos * 16000)), Math.floor(pos * 16000));
          } catch (e) { /* 這段沒有聲音 */ }
        }
        pos += d;
      }
    } finally { ac.close && ac.close(); }
    return out;
  }
  function asrStart(b) {
    const id = 'asr' + Date.now();
    const job = JOBS[id] = { id, state: 'run', pct: 0, msg: '準備中…', error: '', lines: null, text: '' };
    const m = MODELS.find((x) => x.id === b.model) || MODELS[1];
    (async () => {
      try {
        job.msg = '讀取聲音…';
        const audio = await timelineAudio(b.pid);
        if (!worker) worker = new Worker('js/asr-worker.js', { type: 'module' });
        const res = await new Promise((resolve, reject) => {
          worker.onmessage = (e) => {
            const d = e.data;
            if (d.type === 'download') { job.msg = '第一次使用：下載辨識模型 ' + Math.round(d.loaded / 1e6) + '／' + Math.round((d.total || m.mb * 1e6) / 1e6) + ' MB'; job.pct = Math.min(30, d.loaded / (d.total || m.mb * 1e6) * 30); }
            else if (d.type === 'ready') { job.msg = '辨識中…（' + Math.round(audio.length / 16000) + ' 秒的聲音，請稍候）'; job.pct = 35; }
            else if (d.type === 'done') resolve(d);
            else if (d.type === 'error') reject(new Error(d.error));
          };
          worker.onerror = (e) => reject(new Error(e.message || '辨識程式錯誤'));
          worker.postMessage({ type: 'run', repo: m.repo, audio, lang: 'zh' }, [audio.buffer]);
        });
        if (job.state === 'cancel') return;
        // 詞 → 字（平均分配時間）→ 依停頓分句
        const syls = [];
        for (const c of res.chunks || []) {
          const [t0, t1] = c.timestamp || [];
          if (t0 === null || t0 === undefined) continue;
          const chars = [...String(c.text || '').trim()];
          const e = t1 === null || t1 === undefined ? t0 + 0.3 * chars.length : t1;
          chars.forEach((ch, i) => syls.push({ t0: t0 + (e - t0) * i / chars.length, t1: t0 + (e - t0) * (i + 1) / chars.length, text: ch }));
        }
        const rows = [];
        let cur = [];
        for (const s of syls) { if (cur.length && s.t0 - cur[cur.length - 1].t1 > 0.6) { rows.push(cur); cur = []; } cur.push(s); }
        if (cur.length) rows.push(cur);
        job.lines = rows.map((r) => ({ start: r[0].t0, end: r[r.length - 1].t1, syls: r }));
        job.text = res.text;
        job.state = 'done'; job.pct = 100; job.msg = '完成，共 ' + job.lines.length + ' 段';
      } catch (e) { job.state = 'error'; job.error = e.message || String(e); job.msg = '失敗'; }
    })();
    return id;
  }

  // ------------------------------------------------------------ 匯出：照時間軸即時播放一次、邊播邊錄
  let AC = null;
  function audioTap(ac, dest) {
    for (const el of SC.Ed.mediaElements()) {
      if (!el._zsrc) { el._zsrc = ac.createMediaElementSource(el); el._zsrc.connect(ac.destination); }
      if (el._ztap !== dest) { if (el._ztap) try { el._zsrc.disconnect(el._ztap); } catch (e) { /* */ } el._zsrc.connect(dest); el._ztap = dest; }
    }
  }
  function exportStart(spec) {
    const id = 'exp' + Date.now();
    const job = JOBS[id] = { id, state: 'run', pct: 0, msg: '準備中…', error: '', out: '', cancel: false };
    (async () => {
      const E = SC.Ed, S = SC.S;
      const camBak = JSON.stringify(S.data.camera);
      try {
        if (spec.fmt === 'mp3') throw bizErr('線上版不能輸出 MP3，請選 MP4 或網頁播放器，或使用電腦版');
        const total = SC.totalDur();
        const [ow, oh] = String(spec.size || E.W() + 'x' + E.H()).split('x').map(Number);
        const out = document.createElement('canvas'); out.width = ow; out.height = oh;
        const cx = out.getContext('2d');
        const ed = document.getElementById('ed-canvas'), sub = document.getElementById('ed-subs');
        const burn = !!spec.ass;
        if (spec.camera && spec.camera.show === false) S.data.camera.show = false;
        else if (spec.camera && spec.camera.pos) Object.assign(S.data.camera, { pos: spec.camera.pos, x: null, y: null });
        AC = AC || new (window.AudioContext || window.webkitAudioContext)();
        await AC.resume().catch(() => 0);
        const dest = AC.createMediaStreamDestination();
        E.pause(); E.seek(0);
        await new Promise((r) => setTimeout(r, 800));
        audioTap(AC, dest);
        const stream = new MediaStream([...out.captureStream(30).getVideoTracks(), ...dest.stream.getAudioTracks()]);
        const mime = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m)) || '';
        const parts = [];
        const mr = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: { high: 8e6, mid: 4e6, small: 1.8e6 }[spec.quality] || 4e6 });
        mr.ondataavailable = (e) => e.data.size && parts.push(e.data);
        const stopped = new Promise((r) => (mr.onstop = r));
        E.exporting = true;
        mr.start(1000);
        E.play();
        job.msg = '錄製中（請不要切換到別的分頁或視窗）…';
        await new Promise((res) => {
          (function frame() {
            cx.drawImage(ed, 0, 0, ow, oh);
            if (burn && sub.width) try { cx.drawImage(sub, 0, 0, ow, oh); } catch (e) { /* */ }
            job.pct = Math.min(99, E.T / total * 100);
            job.msg = '錄製中 ' + Math.round(job.pct) + '%（請不要切換到別的分頁或視窗）';
            if (job.cancel || (!E.playing && E.T >= total - 0.15)) return res();
            if (!E.playing) E.play();
            requestAnimationFrame(frame);
          })();
        });
        E.pause(); E.exporting = false;
        mr.stop(); await stopped;
        if (job.cancel) { job.state = 'cancel'; job.msg = '已取消'; return; }
        const type = (parts[0] && parts[0].type) || mime || 'video/webm';
        const video = new Blob(parts, { type });
        const vext = /mp4/.test(type) ? '.mp4' : '.webm';
        const base = (spec.name || '教材').replace(/[\\/:*?"<>|]/g, '');
        if (spec.fmt === 'mp4') { await download(video, base + vext); job.out = base + vext; }
        else {
          job.msg = '打包網頁播放器…';
          const files = [];
          for (const n of ['index.html', 'player.css', 'player.js']) files.push([n, new Uint8Array(await (await fetch('player/' + n)).arrayBuffer())]);
          const p = await getOne('projects', S.proj.id);
          const info = { title: p.name, author: p.author, abstract: (p.data || {}).abstract || {}, index: (p.data || {}).index || [], quizzes: (spec.player || {}).quizzes || [], subs: [],
            attachments: [], video: 'video' + vext, duration: total, scorm: spec.fmt === 'scorm', app: '資料助秘簡報與螢幕錄影', credit: '開發：吳玉柱 先生 與 Claude AI Opus 5.5' };
          const subs = (spec.player || {}).subs || [];
          if (subs.length) {
            const ts = (t) => { const ms = Math.round(Math.max(0, t) * 1000); return String(Math.floor(ms / 3600000)).padStart(2, '0') + ':' + String(Math.floor(ms / 60000) % 60).padStart(2, '0') + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0') + '.' + String(ms % 1000).padStart(3, '0'); };
            files.push(['subtitles.vtt', new TextEncoder().encode('WEBVTT\n\n' + subs.map((l, i) => (i + 1) + '\n' + ts(l.t0) + ' --> ' + ts(l.t1) + '\n' + l.text + '\n').join('\n'))]);
            info.vtt = 'subtitles.vtt';
          }
          for (const a of (p.data || {}).attachments || []) {
            const bl = await blobOf(a.asset);
            if (bl) { const fn = 'files/' + (a.name || 'file'); files.push([fn, new Uint8Array(await bl.arrayBuffer())]); info.attachments.push({ name: a.name, desc: a.desc || '', href: fn }); }
          }
          files.push(['data.js', new TextEncoder().encode('window.ZSC_DATA = ' + JSON.stringify(info) + ';\n')]);
          files.push(['video' + vext, new Uint8Array(await video.arrayBuffer())]);
          if (spec.fmt === 'scorm') {
            const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
            const man = '<?xml version="1.0" encoding="UTF-8"?>\n<manifest identifier="ZSC-' + Date.now() + '" version="1.0" xmlns="http://www.imsproject.org/xsd/imscp_rootv1p1p2" xmlns:adlcp="http://www.adlnet.org/xsd/adlcp_rootv1p2">\n'
              + ' <metadata><schema>ADL SCORM</schema><schemaversion>1.2</schemaversion></metadata>\n <organizations default="ORG1"><organization identifier="ORG1"><title>' + esc(p.name) + '</title>\n'
              + '  <item identifier="ITEM1" identifierref="RES1"><title>' + esc(p.name) + '</title><adlcp:masteryscore>60</adlcp:masteryscore></item>\n </organization></organizations>\n'
              + ' <resources><resource identifier="RES1" type="webcontent" adlcp:scormtype="sco" href="index.html">\n' + files.map((f) => '  <file href="' + esc(f[0]) + '"/>').join('\n') + '\n </resource></resources>\n</manifest>\n';
            files.push(['imsmanifest.xml', new TextEncoder().encode(man)]);
          }
          const zip = makeZip(files);
          const zn = base + (spec.fmt === 'scorm' ? '（SCORM）' : '（網頁）') + '.zip';
          await download(zip, zn);
          job.out = zn;
        }
        await put('exports', { project_id: S.proj.id, uid: 'local', fmt: spec.fmt, path: job.out, size: video.size, created_at: now() });
        job.state = 'done'; job.pct = 100; job.msg = '完成，已下載「' + job.out + '」';
        SC.toast('匯出完成：' + job.out + '（在瀏覽器的下載資料夾）', 'ok');
      } catch (e) { job.state = 'error'; job.error = e.message || String(e); job.msg = '失敗'; } finally {
        SC.Ed.exporting = false;
        S.data.camera = JSON.parse(camBak);
      }
    })();
    return id;
  }
  // 不壓縮的 ZIP（影片本來就壓縮過）
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = (u8) => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  function makeZip(files) {
    const enc = new TextEncoder(), parts = [], cen = [];
    let off = 0;
    for (const [name, data] of files) {
      const nb = enc.encode(name), crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint32(14, crc, true);
      lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, nb.length, true);
      parts.push(new Uint8Array(lh.buffer), nb, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint32(16, crc, true);
      ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, nb.length, true); ch.setUint32(42, off, true);
      cen.push(new Uint8Array(ch.buffer), nb);
      off += 30 + nb.length + data.length;
    }
    const csize = cen.reduce((s, x) => s + x.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, csize, true); end.setUint32(16, off, true);
    return new Blob([...parts, ...cen, new Uint8Array(end.buffer)], { type: 'application/zip' });
  }

  SC.LOCAL = {
    app: APP,
    download: (name, content) => download(content instanceof Blob ? content : new Blob([/\.srt$/i.test(name) ? '﻿' + content : content], { type: 'text/plain;charset=utf-8' }), name),
    saveBlob: download,
    makeSample: makeSampleLocal,
  };
})();
