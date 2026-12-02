/* 線上版／手機版的「本機核心」：取代電腦版的 Python 伺服器（docs/ 與手機 App 的 index.html 才會載入，放在 api.js 後面）。
 * - 歌曲、字幕、素材、自訂特效、偏好設定都存在瀏覽器的 IndexedDB（不會上傳到任何伺服器）
 * - 沒有資料庫與帳號：一個本機使用者，擁有全部權限
 * - 語音轉字幕：瀏覽器裡的 Whisper（transformers.js，第一次會下載模型，之後離線可用）
 * - 字幕檔直接下載；KTV 影片用 libass 即時繪製＋瀏覽器錄影（MediaRecorder）
 */
(function () {
  const SC = window.SC;
  const { h } = SC;
  SC.WEB = true;
  SC.key = 'web';
  SC.sid = 'web';
  const VERSION = window.SC_WEB_VERSION || '1.0.0';
  const REPO = 'achir1015/zms-screencam';
  const USER = { uid: 'local', name: '我', is_admin: true, perms: { SONG: 2, FX: 2, OUT: 2, SHARE: 2, SYS: 2 } };
  const URLS = new Map();          // 素材 id → blob: 網址
  const APP = window.ZMSIOS ? 'ios' : window.ZMSAndroid ? 'android' : 'web';

  // ------------------------------------------------------------ IndexedDB
  let dbp = null;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open('zms-screencam', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore('assets', { keyPath: 'id', autoIncrement: true });
        d.createObjectStore('blobs');
        d.createObjectStore('projects', { keyPath: 'id', autoIncrement: true });
        d.createObjectStore('effects', { keyPath: 'id', autoIncrement: true });
        d.createObjectStore('kv');
        d.createObjectStore('exports', { keyPath: 'id', autoIncrement: true });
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
      const s = t.objectStore(store);
      let out;
      Promise.resolve(fn(s)).then((v) => (out = v));
      t.oncomplete = () => res(out);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error || new Error('儲存失敗（瀏覽器空間可能不足）'));
    });
  }
  const P = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
  const all = (store) => tx(store, 'readonly', (s) => P(s.getAll()));
  const getOne = (store, k) => tx(store, 'readonly', (s) => P(s.get(k)));
  const put = (store, v, k) => tx(store, 'readwrite', (s) => P(k === undefined ? s.put(v) : s.put(v, k)));
  const del = (store, k) => tx(store, 'readwrite', (s) => P(s.delete(k)));
  const now = () => { const d = new Date(), z = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) + ' ' + z(d.getHours()) + ':' + z(d.getMinutes()); };
  const bizErr = (m) => new Error(m);
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => 0);   // 請瀏覽器不要自動清掉資料

  // ------------------------------------------------------------ 素材
  function kindOf(name) {
    if (/\.(jpe?g|png|gif|bmp|webp|jfif|avif)$/i.test(name)) return 'image';
    if (/\.(mp4|m4v|mov|webm|ogv|mkv)$/i.test(name)) return 'video';
    if (/\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|weba)$/i.test(name)) return 'audio';
    if (/\.(ass|ssa|srt|lrc|vtt|txt)$/i.test(name)) return 'sub';
    if (/\.(ttf|otf|ttc|woff2?)$/i.test(name)) return 'font';
    return 'file';
  }
  const ext = (n) => ((n || '').match(/\.[^.]+$/) || [''])[0].toLowerCase();
  const pub = (r) => ({ id: r.id, kind: r.kind, name: r.name, size: r.size, w: r.w || 0, h: r.h || 0, dur: r.dur || 0, ext: ext(r.name), family: r.family || '' });
  function probe(blob, kind) {          // 影音長度與寬高：交給瀏覽器的播放元件
    return new Promise((res) => {
      const el = document.createElement(kind === 'video' ? 'video' : 'audio');
      const u = URL.createObjectURL(blob);
      const done = (v) => { URL.revokeObjectURL(u); res(v); };
      el.preload = 'metadata';
      el.onloadedmetadata = () => done({ dur: isFinite(el.duration) ? el.duration : 0, w: el.videoWidth || 0, h: el.videoHeight || 0 });
      el.onerror = () => done(null);
      setTimeout(() => done({ dur: 0, w: 0, h: 0 }), 15000);
      el.src = u;
    });
  }
  async function addAsset(blob, name, kind) {
    kind = kind && kind !== 'undefined' && kind !== 'song' ? kind : kindOf(name);
    let w = 0, hh = 0, dur = 0, family = '';
    if (kind === 'image' && window.createImageBitmap) {
      try { const b = await createImageBitmap(blob); w = b.width; hh = b.height; b.close && b.close(); } catch (e) { /* */ }
    } else if (kind === 'audio' || kind === 'video') {
      const m = await probe(blob, kind);
      if (!m) throw bizErr('這個瀏覽器播放不了「' + name + '」，請換成 MP3、M4A、WAV 或 MP4（H.264）格式，或使用電腦版（會自動轉檔）。');
      ({ dur, w } = m); hh = m.h;
    } else if (kind === 'font') {
      family = fontFamily(new Uint8Array(await blob.arrayBuffer())) || name.replace(/\.[^.]+$/, '');
    }
    const rec = { kind, name: name || 'file', size: blob.size, w, h: hh, dur, family, type: blob.type || '', created: now() };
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
  function walk(o, ids) {              // 字幕資料裡用到的素材（背景圖片、純人聲音軌）
    if (Array.isArray(o)) o.forEach((v) => walk(v, ids));
    else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) {
      if (k === 'image' && typeof v === 'number') ids.add(v);
      else if (k === 'vocal' && v && v.id) ids.add(+v.id);           // AI 分離的純人聲音軌
      else if (typeof v === 'object') walk(v, ids);
    }
    return ids;
  }

  // 字型檔的字族名稱（name 表：1＝字族、4＝全名；優先中文）
  function fontFamily(u8) {
    try {
      const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
      let base = 0;
      if (dv.getUint32(0) === 0x74746366) base = dv.getUint32(12);            // ttcf：取第一個字型
      const n = dv.getUint16(base + 4);
      let nameOff = -1;
      for (let i = 0; i < n; i++) { const r = base + 12 + i * 16; if (dv.getUint32(r) === 0x6e616d65) nameOff = dv.getUint32(r + 8); }
      if (nameOff < 0) return '';
      const count = dv.getUint16(nameOff + 2), strOff = nameOff + dv.getUint16(nameOff + 4);
      let best = '', score = -1;
      for (let i = 0; i < count; i++) {
        const r = nameOff + 6 + i * 12;
        const plat = dv.getUint16(r), lang = dv.getUint16(r + 4), nid = dv.getUint16(r + 6), len = dv.getUint16(r + 8), off = dv.getUint16(r + 10);
        if (nid !== 1) continue;
        let s = '';
        if (plat === 3 || plat === 0) { for (let k = 0; k < len; k += 2) s += String.fromCharCode(dv.getUint16(strOff + off + k)); }
        else if (plat === 1) { for (let k = 0; k < len; k++) s += String.fromCharCode(u8[strOff + off + k]); }
        const sc = (plat === 3 ? 2 : 1) + (lang === 0x409 ? 4 : 0);        // libass 用英文名稱比對最穩
        if (s && sc > score) { best = s; score = sc; }
      }
      return best.trim();
    } catch (e) { return ''; }
  }

  // ------------------------------------------------------------ 「API」
  const pref = async () => (await getOne('kv', 'pref')) || {};
  const projOut = async (r) => {
    const out = { id: r.id, name: r.name, artist: r.artist || '', owner: 'local', shared: 0, media: r.media || null, audio: r.audio || null, bg: r.bg || null, duration: r.duration || 0, data: r.data || {}, editable: true, mine: true };
    const ids = walk(r.data, new Set([r.media, r.audio, r.bg].filter(Boolean)));
    await ensureUrls(ids);
    for (const k of ['media', 'audio', 'bg']) if (r[k]) { const a = await getOne('assets', +r[k]); if (a) out[k + '_info'] = pub(a); else out[k] = null; }
    return out;
  };
  const R = {
    state: async () => ({ ready: true, error: '', app: APP === 'web' ? '資料助秘歌詞字幕編輯（線上版）' : '資料助秘歌詞字幕編輯', version: appVersion(), credit: '開發：吳玉柱 先生 與 Claude AI Opus 5.5', native: false,
      has_users: true, user: USER, funcs: [], roles: {}, company: '' }),
    last_user: async () => ({ uid: 'local' }),
    logout: async () => ({}),
    pref: async (b) => { if (b && Object.keys(b).length) { const p = Object.assign(await pref(), b); await put('kv', p, 'pref'); return p; } return pref(); },
    company: async () => ({ name: '', out_dir: '', default_out: '（瀏覽器的下載資料夾）' }),
    assets: async (b, q) => { const ks = (q.kinds || 'audio,video,image').split(','); return (await all('assets')).filter((a) => ks.includes(a.kind)).reverse().map(pub); },
    audio_of: async (b) => { const a = await getOne('assets', +b.id); if (!a) throw bizErr('找不到素材'); return pub(a); },   // 瀏覽器可以直接從影片解出聲音
    import_paths: async () => { throw bizErr('線上版請直接選擇檔案'); },
    read_text: async () => { throw bizErr('線上版請直接選擇檔案'); },
    projects: async () => {
      const rows = (await all('projects')).sort((a, b) => (a.updated < b.updated ? 1 : -1));
      const out = [];
      for (const r of rows) {
        const m = r.media ? await getOne('assets', +r.media) : null;
        out.push({ id: r.id, name: r.name, artist: r.artist || '', owner: 'local', owner_name: '我', shared: 0, media: r.media || null, duration: r.duration || 0, lines: r.lines || 0, updated_at: r.updated, mine: true, media_kind: m ? m.kind : null, media_name: m ? m.name : null });
      }
      return out;
    },
    project: async (b, q) => { const r = await getOne('projects', +(q.id || b.id)); if (!r) throw bizErr('找不到這首歌'); return projOut(r); },
    project_save: async (b) => {
      const rec = b.id ? (await getOne('projects', +b.id)) : { created: now(), name: '未命名歌曲' };
      if (!rec) throw bizErr('找不到這首歌');
      if (b.name !== undefined && b.name !== null) rec.name = String(b.name || '').trim().slice(0, 120) || '未命名歌曲';
      if (b.artist !== undefined && b.artist !== null) rec.artist = String(b.artist || '').trim().slice(0, 120);
      if (b.data !== undefined && b.data !== null) { rec.data = b.data; rec.lines = (b.data.events || []).filter((e) => (!e.comment || e.effect === 'karaoke') && (!e.effect || e.effect === 'karaoke')).length; }   // 只算歌詞行（同 SC.isLyric），不算特效產生的 fx 行
      for (const k of ['media', 'audio', 'bg']) if (b[k] !== undefined && b[k] !== null) rec[k] = b[k] ? +b[k] : null;
      if (b.duration !== undefined && b.duration !== null) rec.duration = +b.duration || 0;
      rec.updated = now();
      return { id: await put('projects', rec) };
    },
    project_meta: async (b) => { const r = await getOne('projects', +b.id); if (!r) return {}; if (b.name !== undefined && b.name !== null) r.name = String(b.name).trim() || r.name; if (b.artist !== undefined && b.artist !== null) r.artist = String(b.artist).trim(); r.updated = now(); await put('projects', r); return {}; },
    project_copy: async (b) => { const r = await getOne('projects', +b.id); delete r.id; r.name += '（複製）'; r.updated = now(); return { id: await put('projects', r) }; },
    project_delete: async (b) => {
      await del('projects', +b.id);
      // 沒有其他歌曲用到的影音素材一起刪掉，釋放瀏覽器空間
      const used = new Set();
      for (const p of await all('projects')) { [p.media, p.audio, p.bg].forEach((x) => x && used.add(+x)); walk(p.data, used); }
      for (const a of (await all('assets')).filter((a) => ['audio', 'video', 'image'].includes(a.kind) && !used.has(a.id))) {
        await del('assets', a.id); await del('blobs', a.id);
        const u = URLS.get(a.id); if (u) { URL.revokeObjectURL(u); URLS.delete(a.id); }
      }
      return {};
    },
    effects: async () => (await all('effects')).sort((a, b) => (a.name < b.name ? -1 : 1)).map((r) => Object.assign({}, r, { owner: 'local', owner_name: '我', mine: true })),
    effect_save: async (b) => {
      const name = String(b.name || '').trim().slice(0, 60);
      if (!name) throw bizErr('請輸入特效名稱');
      const rec = { name, base: b.base || '', params: b.params || {}, template: b.template || '', shared: 1, created_at: now() };
      if (b.id) rec.id = +b.id;
      return { id: await put('effects', rec) };
    },
    effect_delete: async (b) => { await del('effects', +b.id); return {}; },
    fonts: async () => (await all('assets')).filter((a) => a.kind === 'font').map((a) => ({ name: a.family || a.name, id: a.id })),
    exports: async (b, q) => (await all('exports')).filter((r) => !q.pid || r.project_id === +q.pid).reverse(),
    reveal: async () => ({}),
    open_path: async () => ({}),
    shortcut: async () => ({}),
    update_check: async () => {
      if (APP === 'web') return { latest: true, info: null, current: VERSION, note: '線上版每次打開都是最新版。' };
      const cur = appVersion();
      const r = await fetch('https://api.github.com/repos/' + REPO + '/releases/latest', { headers: { Accept: 'application/vnd.github+json' } });
      if (r.status === 404) return { latest: true, info: null, current: cur, note: '目前還沒有發佈到網路上的新版本。' };
      if (!r.ok) throw bizErr('無法連到更新伺服器（' + r.status + '）');
      const rel = await r.json();
      const want = APP === 'ios' ? /-ios\.ipa$/ : /-android\.apk$/;
      const asset = (rel.assets || []).find((x) => want.test(x.name));
      const ver = (rel.tag_name || '').replace(/^v/i, '');
      const num = (v) => v.split('.').map((x) => +x || 0).reduce((t, x) => t * 1000 + x, 0);
      if (!asset || num(ver) <= num(cur)) return { latest: true, info: null, current: cur };
      const page = APP === 'ios' ? 'https://achir1015.github.io/zms-screencam/ios/' : asset.browser_download_url;
      return { latest: false, current: cur, info: { version: ver, notes: rel.body || '', page, url: page, size: asset.size, name: '' } };
    },
    update_install: async () => { throw bizErr('請按「前往下載」安裝新版'); },
    asr_models: async () => ASR.models(),
    asr_start: async (b) => ({ job: ASR.start(b) }),
    asr_job: async (b, q) => { const j = JOBS[q.id || b.id]; if (!j) throw bizErr('找不到辨識工作'); return j; },
    asr_cancel: async (b) => { ASR.cancel(b.id); return {}; },
  };
  const JOBS = {};
  function appVersion() {
    if (window.ZMSIOS && window.ZMSIOS.version) return window.ZMSIOS.version;
    if (window.ZMSAndroid && window.ZMSAndroid.getVersion) try { return window.ZMSAndroid.getVersion(); } catch (e) { /* */ }
    return VERSION;
  }

  async function call(name, body, q) {
    const f = R[name];
    if (!f) throw new Error('線上版沒有這個功能：' + name);
    return f(body || {}, q || {});
  }
  SC.api = (name, body) => call(name, body);
  SC.get = (name, params) => call(name, {}, params || {});
  SC.raw = async (name, bytes, params) => {
    if (name !== 'upload') throw new Error('線上版沒有這個功能：' + name);
    const blob = bytes instanceof Blob ? bytes : new Blob([bytes]);
    return addAsset(blob, (params && params.name) || blob.name || 'file', params && params.kind);
  };
  SC.upload = (file, kind) => SC.raw('upload', file, { name: file.name || 'file', kind: kind || '' });
  SC.mediaURL = (id) => URLS.get(+id) || '';
  SC.nativeReady = Promise.resolve(null);
  SC.native = null;

  // Android 返回鍵：先關對話框，再從編輯畫面回首頁（回傳 true＝已處理）
  window.__zmsBack = function () {
    const dlg = document.querySelector('.dlg-wrap');
    if (dlg) { const x = dlg.querySelector('.dlg .x'); if (x) x.click(); else dlg.remove(); return true; }
    const menu = document.querySelector('.menu-pop, .ctx-menu');
    if (menu) { menu.remove(); return true; }
    const home = document.getElementById('home');
    if (home && !home.classList.contains('show') && SC.gotoHome) { if (SC.Guide && SC.Guide.stop) SC.Guide.stop(); SC.gotoHome(); return true; }
    return false;
  };
  if (window.ZMSAndroid && window.ZMSAndroid.openUrl) window.open = (u) => { if (u) window.ZMSAndroid.openUrl(String(u)); return null; };

  // ------------------------------------------------------------ 下載檔案（瀏覽器／iPhone App／Android App）
  function download(blob, name) {
    if (window.ZMSAndroid && window.ZMSAndroid.saveBegin) {     // Android App：分段傳給 App 存到「下載/歌詞字幕」，再開分享選單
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
    if (window.ZMSIOS) {         // iPhone／iPad App：傳給 App 內的伺服器 → 分享選單（存到檔案、LINE、Email…）
      return fetch('/__save?name=' + encodeURIComponent(name), { method: 'POST', body: blob }).catch((e) => SC.toast('存檔失敗：' + e.message, 'err'));
    }
    const u = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = u; a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 60000);
  }

  // ------------------------------------------------------------ 語音轉字幕（瀏覽器內 Whisper）
  const ASR = {};
  const MODELS = [
    { id: 'base', repo: 'Xenova/whisper-base', name: '快速', desc: '最快，適合先產生草稿，約 80 MB', mb: 80 },
    { id: 'small', repo: 'Xenova/whisper-small', name: '標準（建議）', desc: '比較準，但比較慢，約 250 MB', mb: 250 },
  ];
  ASR.models = async () => {
    let ready = {};
    try { ready = (await getOne('kv', 'asr_ready')) || {}; } catch (e) { /* */ }
    return MODELS.map((m) => ({ id: m.id, name: m.name, desc: m.desc, mb: m.mb, ready: !!ready[m.id] }));
  };
  let worker = null;
  ASR.cancel = (id) => {
    const j = JOBS[id];
    if (j && j.state === 'run') { j.state = 'cancel'; j.msg = '已取消'; if (worker) { worker.terminate(); worker = null; } }
  };
  async function pcm16k(id) {
    const blob = await blobOf(id);
    if (!blob) throw bizErr('找不到歌曲檔');
    const AC = window.AudioContext || window.webkitAudioContext;
    const ac = new AC();
    let ab;
    try { ab = await ac.decodeAudioData(await blob.arrayBuffer()); } finally { ac.close && ac.close(); }
    const n = Math.ceil(ab.duration * 16000);
    const oc = new OfflineAudioContext(1, n, 16000);
    const src = oc.createBufferSource();
    src.buffer = ab; src.connect(oc.destination); src.start();
    const out = await oc.startRendering();
    return out.getChannelData(0);
  }
  ASR.start = function (b) {
    const id = 'asr' + Date.now();
    const job = JOBS[id] = { id, state: 'run', pct: 0, msg: '準備中…', error: '', lines: null, text: '' };
    const m = MODELS.find((x) => x.id === b.model) || MODELS[0];
    (async () => {
      job.msg = '讀取聲音…';
      const pcm = await pcm16k(b.audio);
      const dur = pcm.length / 16000;
      if (job.state !== 'run') return;
      if (worker) worker.terminate();
      worker = new Worker(new URL('js/asr-worker.js', location.href), { type: 'module' });
      let loaded = false, tr = Date.now();
      const result = await new Promise((res, rej) => {
        worker.onmessage = (e) => {
          const d = e.data;
          if (d.type === 'download') { job.msg = '第一次使用：下載辨識模型 ' + Math.round(d.loaded / 1e6) + '／' + Math.round((d.total || m.mb * 1e6) / 1e6) + ' MB（只需要下載一次）'; job.pct = Math.min(30, d.loaded / (d.total || m.mb * 1e6) * 30); }
          else if (d.type === 'ready') { loaded = true; tr = Date.now(); job.msg = '辨識中…'; job.pct = 30; }
          else if (d.type === 'done') res(d);
          else if (d.type === 'error') rej(new Error(d.error));
        };
        worker.onerror = (e) => rej(new Error(e.message || '辨識元件載入失敗（請確認網路連線）'));
        worker.postMessage({ type: 'run', repo: m.repo, lang: b.lang || 'zh', audio: pcm }, [pcm.buffer]);
        const tick = setInterval(() => {
          if (job.state !== 'run') { clearInterval(tick); rej(new Error('cancel')); return; }
          if (loaded) { const el = (Date.now() - tr) / 1000, est = dur * (m.id === 'small' ? 1.6 : 0.7) + 5; job.pct = Math.min(97, 30 + el / est * 67); job.msg = '辨識中…已用 ' + Math.round(el) + ' 秒（這首 ' + Math.round(dur) + ' 秒的歌大約需要 ' + Math.max(1, Math.round(est / 60)) + ' 分鐘）'; }
        }, 1000);
      });
      worker.terminate(); worker = null;
      const ready = (await getOne('kv', 'asr_ready')) || {}; ready[m.id] = true; await put('kv', ready, 'asr_ready');
      const words = result.chunks.filter((c) => c.text && c.timestamp && c.timestamp[0] !== null);
      const syls = [];
      for (const w of words) syls.push(...splitWord(w.text, w.timestamp[0], w.timestamp[1] !== null && w.timestamp[1] !== undefined ? w.timestamp[1] : w.timestamp[0] + 0.3));
      job.text = result.text || '';
      const lyr = String(b.lyrics || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
      job.lines = lyr.length ? alignLyrics(lyr, syls) : linesFromSyls(syls);
      Object.assign(job, { state: 'done', pct: 100, msg: '完成，共 ' + job.lines.length + ' 句' });
    })().catch((e) => {
      if (worker) { worker.terminate(); worker = null; }
      if (job.state === 'cancel' || e.message === 'cancel') return Object.assign(job, { state: 'cancel', msg: '已取消' });
      console.error(e);
      Object.assign(job, { state: 'error', error: e.message || String(e), msg: '失敗' });
    });
    return id;
  };
  const CJK = /[぀-ヿ㐀-鿿豈-﫿가-힯]/;
  const PUNCT = /^[\s　-〿＀-／：-＠［-｀｛-･!-\/:-@\[-`{-~…—·．・]+$/;
  function splitWord(w, t0, t1) {
    w = String(w).replace(/　/g, ' ');
    let toks = w.match(/[぀-ヿ㐀-鿿豈-﫿가-힯]|[^\s぀-ヿ㐀-鿿豈-﫿가-힯]+|\s+/g) || [];
    let lead = '';
    if (toks.length && /^\s+$/.test(toks[0])) { lead = ' '; toks = toks.slice(1); }
    const vis = toks.filter((x) => !/^\s+$/.test(x) && !PUNCT.test(x));
    const n = Math.max(1, vis.length);
    const out = [];
    let i = 0;
    for (const x of toks) {
      if (/^\s+$/.test(x)) { if (out.length) out[out.length - 1].text += ' '; continue; }
      if (PUNCT.test(x)) { if (out.length) out[out.length - 1].text += x; continue; }
      out.push({ t0: t0 + (t1 - t0) * i / n, t1: t0 + (t1 - t0) * (i + 1) / n, text: (i === 0 ? lead : '') + x });
      i++;
    }
    return out;
  }
  const closeGaps = (ss) => { for (let i = 0; i + 1 < ss.length; i++) if (ss[i + 1].t0 - ss[i].t1 < 0.6) ss[i].t1 = ss[i + 1].t0; return ss; };
  // 沒有貼歌詞：依停頓與句長分句（停頓 0.6 秒以上、標點、或超過 16 個字）
  function linesFromSyls(syls) {
    const lines = [];
    let cur = [];
    const flush = () => { if (cur.length) { closeGaps(cur); lines.push({ start: cur[0].t0, end: cur[cur.length - 1].t1, syls: cur.map((s) => Object.assign({}, s, { text: s.text.replace(/[，。！？、,.!?]+$/, '') })) }); } cur = []; };
    for (const s of syls) {
      const prev = cur[cur.length - 1];
      if (prev && (s.t0 - prev.t1 > 0.6 || cur.length >= 16 || /[，。！？、,.!?]\s*$/.test(prev.text))) flush();
      cur.push(Object.assign({}, s));
    }
    flush();
    return lines.filter((l) => l.syls.some((s) => s.text.trim()));
  }
  // 有貼歌詞：最長共同子序列把辨識到的字和正確歌詞對起來，對不上的字前後插補
  function alignLyrics(linesText, syls) {
    const norm = (c) => (SC.LOCAL.trad ? SC.LOCAL.trad(c) : c).toLowerCase();
    const rec = [];
    for (const s of syls) for (const ch of s.text.trim()) if (!PUNCT.test(ch)) rec.push([norm(ch), s.t0, s.t1]);
    const lyr = [], outLines = [];
    linesText.forEach((ln, li) => {
      const units = splitWord(ln, 0, 1);
      outLines.push({ syls: units.map((u) => ({ text: u.text, t0: null, t1: null })) });
      units.forEach((u, ui) => {
        const key = [...u.text].filter((c) => !PUNCT.test(c) && !/\s/.test(c)).map(norm).join('');
        lyr.push([li, ui, key && !CJK.test(key) ? key[0] : key]);
      });
    });
    const a = rec.map((x) => x[0]), b = lyr.map((x) => x[2]);
    const n = a.length, m = b.length;
    const times = new Array(m).fill(null);
    if (n && m) {
      const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
      for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
      let i = 0, j = 0;
      while (i < n && j < m) {
        if (a[i] === b[j]) { times[j] = [rec[i][1], rec[i][2]]; i++; j++; }
        else if (L[i + 1][j] >= L[i][j + 1]) i++;
        else j++;
      }
    }
    const totalEnd = rec.length ? rec[rec.length - 1][2] : 0;
    for (let i = 0; i < m;) {
      if (times[i]) { i++; continue; }
      let j = i;
      while (j < m && !times[j]) j++;
      let left = i > 0 ? times[i - 1][1] : (j < m ? times[j][0] - 0.3 * (j - i) : 0);
      const right = j < m ? times[j][0] : Math.max(left + 0.3 * (j - i), totalEnd);
      left = Math.max(0, left);
      const step = Math.max(0.05, (right - left) / (j - i));
      for (let k = i; k < j; k++) times[k] = [left + step * (k - i), left + step * (k - i + 1)];
      i = j;
    }
    lyr.forEach(([li, ui], k) => { outLines[li].syls[ui].t0 = times[k][0]; outLines[li].syls[ui].t1 = times[k][1]; });
    return outLines.filter((l) => l.syls.length).map((l) => { closeGaps(l.syls); return { start: l.syls[0].t0, end: l.syls[l.syls.length - 1].t1, syls: l.syls }; });
  }

  // ------------------------------------------------------------ KTV 影片（libass 繪製＋即時錄影）
  async function videoDialog() {
    const S = SC.S;
    if (!S.proj.media) return SC.toast('請先載入歌曲', 'err');
    if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) return SC.toast('這個瀏覽器不能錄製影片，請改用 Chrome／Edge／Safari，或使用電腦版', 'err');
    const isVideo = S.proj.media_info && S.proj.media_info.kind === 'video';
    const pv = S.doc.preview || {};
    let bgMode = pv.bg === 'slides' ? 'slides' : pv.bg === 'image' && pv.image ? 'image' : pv.bg === 'color' || !isVideo ? 'color' : 'video';
    const rx = +S.doc.info.PlayResX, ry = +S.doc.info.PlayResY;
    const size = SC.selectEl(['1280x720', '1280×720 HD（建議）'], ['1920x1080', '1920×1080 Full HD'], ['720x1280', '720×1280（直式短影音）'], ['1080x1920', '1080×1920（直式，較吃效能）'], S.pref.vsizeWeb || (rx < ry ? '720x1280' : '1280x720'), () => 0);
    const bgSel = SC.selectEl(...(isVideo ? [['video', '原本的影片']] : []), ['color', '純色'], ['image', '圖片（預覽背景設定的圖）'], ['slides', '🏞 台灣風景照片（依段落自動換）'], bgMode, (v) => (bgMode = v));
    const col = h('input', { type: 'color', value: pv.color || '#101820' });
    const name = h('input', { class: 'inp', value: S.proj.name + '（KTV）' });
    const fmt = recMime();
    const ok = await SC.dialog({ title: '🎬 輸出 KTV 影片', width: '560px', body: h('div', {},
      h('p', { class: 'hint', style: { padding: 0 } }, '線上版用和預覽相同的 libass 畫出卡拉OK特效，一邊播放一邊錄成影片（' + (/mp4/.test(fmt) ? 'MP4' : 'WebM') + '）。錄製時間＝歌曲長度，請保持這個畫面開著、不要切到別的分頁。要更快、更高畫質，請用電腦版。'),
      h('label', { class: 'fld' }, '背景　', bgSel), h('div', { class: 'fld' }, '純色　', col), h('label', { class: 'fld' }, '影片大小　', size), h('label', { class: 'fld' }, '檔名', name)),
    buttons: [{ label: '取消', value: false }, { label: '開始錄製', primary: true, value: true }] });
    if (!ok) return;
    SC.savePref({ vsizeWeb: size.value });
    const [W, H] = size.value.split('x').map(Number);
    return record({ W, H, bg: bgMode, color: col.value, image: pv.image, name: name.value.trim() || S.proj.name, mime: fmt });
  }
  function recMime() {
    for (const t of ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'])
      if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) return t;
    return '';
  }
  async function record(o) {
    const S = SC.S;
    await SC.saveNow();
    SC.Preview.pause();
    const inp = SC.Preview.renderInput();
    const isVideo = S.proj.media_info && S.proj.media_info.kind === 'video';
    // 背景
    const media = document.createElement(isVideo ? 'video' : 'audio');
    media.src = SC.mediaURL(S.proj.media); media.playsInline = true; media.muted = false; media.preload = 'auto';
    await new Promise((res, rej) => { media.onloadeddata = res; media.onerror = () => rej(new Error('讀不到歌曲檔')); media.load(); });
    let img = null;
    if (o.bg === 'image' && o.image) { img = new Image(); img.src = SC.mediaURL(o.image); await img.decode().catch(() => 0); }
    // 段落風景照片：先把全部照片載好，錄影時才不會出現黑畫面
    let slideTl = null;
    if (o.bg === 'slides') {
      if (!SC.Slides.enabled()) await SC.Slides.enable(true);
      slideTl = SC.Slides.timeline(S.doc, S.proj.duration * 1000);
      await SC.Slides.preload(slideTl.map((x) => x.photo));
    }
    // 字幕：另外開一個輸出大小的 libass 畫布
    const sub = document.createElement('canvas');
    sub.width = o.W; sub.height = o.H;
    const fm = await SC.Preview.fontMap();
    const abs = (u) => new URL(u, location.href).href;
    const js = new window.JASSUB({ canvas: sub, subContent: inp.ass, workerUrl: abs('lib/jassub/jassub-worker.js'), wasmUrl: abs('lib/jassub/jassub-worker.wasm'), modernWasmUrl: abs('lib/jassub/jassub-worker-modern.wasm'), legacyWasmUrl: abs('lib/jassub/jassub-worker.wasm.js'),
      availableFonts: fm, fonts: SC.Preview.fontFiles(), fallbackFont: 'noto sans tc', onDemandRender: false, targetFps: 30, useLocalFonts: false, prescaleFactor: 1, prescaleHeightLimit: 4320, maxRenderHeight: 0 });
    js._videoWidth = +S.doc.info.PlayResX; js._videoHeight = +S.doc.info.PlayResY;
    try { js.resize(o.W, o.H, 0, 0, true); } catch (e) { /* */ }
    // 合成畫布 → 錄影
    const out = document.createElement('canvas');
    out.width = o.W; out.height = o.H;
    const ctx = out.getContext('2d');
    const stream = out.captureStream(30);
    const AC = window.AudioContext || window.webkitAudioContext;
    const ac = new AC();
    const src = ac.createMediaElementSource(media);
    const dest = ac.createMediaStreamDestination();
    src.connect(dest); src.connect(ac.destination);
    for (const t of dest.stream.getAudioTracks()) stream.addTrack(t);
    const rec = new MediaRecorder(stream, Object.assign({ videoBitsPerSecond: o.H >= 1080 ? 8e6 : 5e6, audioBitsPerSecond: 192000 }, o.mime ? { mimeType: o.mime } : {}));
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    const dur = (isFinite(media.duration) && media.duration) || S.proj.duration || 0;
    const bar = h('div', { class: 'progress' }, h('div')), msg = h('p', {}, '準備中…');
    let close = null, cancelled = false, finished = false;
    SC.dialog({ title: '🎬 錄製 KTV 影片中…', body: h('div', {}, msg, bar, h('p', { class: 'hint', style: { padding: '6px 0 0' } }, '請保持這個畫面開著（切到別的分頁會讓錄影變慢或中斷）。')), buttons: [{ label: '取消', value: 'cancel' }], esc: false, onOpen: (b, c) => (close = c) })
      .then((v) => { if (v === 'cancel' && !finished) { cancelled = true; media.pause(); try { rec.stop(); } catch (e) { /* */ } } });
    const draw = () => {
      ctx.fillStyle = o.color || '#101820';
      ctx.fillRect(0, 0, o.W, o.H);
      if (slideTl && slideTl.length) SC.Slides.draw(ctx, media.currentTime * 1000, o.W, o.H, slideTl);
      else if (o.bg === 'video' && isVideo) drawCover(ctx, media, media.videoWidth, media.videoHeight, o.W, o.H);
      else if (img) drawCover(ctx, img, img.naturalWidth, img.naturalHeight, o.W, o.H);
      else { const g = ctx.createLinearGradient(0, 0, o.W * 0.6, o.H); g.addColorStop(0, o.color || '#101820'); g.addColorStop(1, '#000'); ctx.fillStyle = g; ctx.fillRect(0, 0, o.W, o.H); }
      ctx.drawImage(sub, 0, 0, o.W, o.H);
    };
    let last = 0;
    await new Promise((res) => setTimeout(res, 400));     // 等 libass 載入字型
    js.setCurrentTime(false, 0, 1);
    media.currentTime = 0;
    rec.start(1000);
    await ac.resume();
    await media.play();
    await new Promise((resolve) => {
      const loop = () => {
        if (cancelled) return resolve();
        js.setCurrentTime(media.paused, media.currentTime, 1);
        draw();
        const now = performance.now();
        if (now - last > 400) { last = now; msg.textContent = '錄製中… ' + SC.fmtTime(media.currentTime) + ' / ' + SC.fmtTime(dur); bar.firstChild.style.width = (dur ? media.currentTime / dur * 100 : 0) + '%'; }
        if (media.ended || (dur && media.currentTime >= dur - 0.02)) return resolve();
        requestAnimationFrame(loop);
      };
      media.onended = () => 0;
      requestAnimationFrame(loop);
    });
    draw();
    const blob = await new Promise((res) => { rec.onstop = () => res(new Blob(chunks, { type: (o.mime || 'video/webm').split(';')[0] })); try { rec.stop(); } catch (e) { res(new Blob(chunks)); } });
    finished = true;
    media.pause();
    try { js.destroy(); } catch (e) { /* */ }
    ac.close && ac.close();
    stream.getTracks().forEach((t) => t.stop());
    close && close(null);
    if (cancelled) return SC.toast('已取消');
    const fname = o.name.replace(/[\\/:*?"<>|\r\n\t]+/g, ' ').trim() + (/mp4/.test(blob.type) ? '.mp4' : '.webm');
    download(blob, fname);
    await put('exports', { project_id: S.proj.id, fmt: /mp4/.test(blob.type) ? 'mp4' : 'webm', path: fname, size: blob.size, created_at: now(), exists: false });
    SC.toast('影片完成：' + fname + '（' + SC.fmtSize(blob.size) + '）', 'ok');
  }
  function drawCover(ctx, el, w, hh, W, H) {
    if (!w || !hh) return;
    const k = Math.max(W / w, H / hh);
    ctx.drawImage(el, (W - w * k) / 2, (H - hh * k) / 2, w * k, hh * k);
  }

  // ------------------------------------------------------------ 其他 App 送來的歌（iPhone／iPad、Android）
  // Suno歌詞產生器按「送到歌詞字幕編輯」→ iPhone／iPad：zmsscreencam://import（Inbox.swift）；Android：IMPORT_SONG Intent（Inbox.java）
  // → App 原生程式把歌曲與卡拉OK字幕收進 inbox，網頁用 /__inbox 讀取
  // → 這裡匯入成新歌曲（字幕先存成 pendingAss，打開時由 openSong 讀進來，和電腦版 MCP import_song 相同）
  let inboxBusy = false;
  async function importInbox() {
    if (APP === 'web' || inboxBusy) return;
    inboxBusy = true;
    let last = null, n = 0;
    try {
      const list = await (await fetch('/__inbox', { cache: 'no-store' })).json();
      for (const it of list) {
        const m = it.meta || {};
        const name = String(m.name || '送來的歌曲').trim().slice(0, 120);
        try {
          if (!m.audio) throw bizErr('沒有歌曲檔');
          const f = (x) => '/__inbox/' + encodeURIComponent(it.id) + '/' + encodeURIComponent(x);
          const r = await fetch(f(m.audio));
          if (!r.ok) throw bizErr('讀不到歌曲檔');
          const a = await addAsset(await r.blob(), name + ext(m.audio), 'audio');
          let ass = '';
          if (m.ass) { const t = await fetch(f(m.ass)); if (t.ok) ass = (await t.text()).replace(/^﻿/, ''); }
          const data = ass ? { pendingAss: ass } : (m.lyrics ? { pendingLyrics: String(m.lyrics) } : {});
          last = (await R.project_save({ name, artist: m.artist || '', media: a.id, audio: a.id, duration: a.dur || 0, data })).id;
          n++;
        } catch (e) {
          SC.toast('「' + name + '」匯入失敗：' + e.message, 'err');
        } finally {
          await fetch('/__inbox_done?id=' + encodeURIComponent(it.id), { method: 'POST' }).catch(() => 0);
        }
      }
    } catch (e) {
      SC.toast('讀取送來的歌曲失敗：' + e.message, 'err');
    } finally { inboxBusy = false; }
    if (!last) return;
    if (SC.saveNow && SC.S && SC.S.proj) await SC.saveNow().catch(() => 0);
    await SC.openSong(last);
    if (n > 1) SC.toast('已收到 ' + n + ' 首送來的歌曲（在首頁的歌曲清單）', 'ok');
  }
  window.__zmsInbox = importInbox;
  if (APP !== 'web') SC.on('login', () => setTimeout(importInbox, 600));      // App 被「送歌」叫起來時，網頁開好後自己檢查一次

  // ------------------------------------------------------------ 給其他程式用
  SC.LOCAL = {
    app: APP,
    download: (name, content) => download(content instanceof Blob ? content : new Blob([/\.(ass|srt)$/i.test(name) ? '﻿' + content : content], { type: 'text/plain;charset=utf-8' }), name),
    saveBlob: download,
    videoDialog,
    fonts: async () => { const rows = (await all('assets')).filter((a) => a.kind === 'font'); await ensureUrls(rows.map((a) => a.id)); return rows.map((a) => ({ name: a.family || a.name, url: URLS.get(a.id) })); },
    addFont: async (file) => addAsset(file, file.name, 'font'),
    alignLyrics, splitWord, linesFromSyls,
  };
})();
