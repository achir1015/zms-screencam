/* 主程式：啟動、登入、教材清單、開啟／儲存教材（自動儲存、復原）、使用者選單、收件匣、電腦版事件。 */
(function () {
  const SC = window.SC;
  const { $, $$, h } = SC;
  const S = (SC.S = { state: null, user: null, pref: {}, proj: null, data: null, undo: [], redo: [], dirty: false, sel: null });

  // ================================================================ 啟動
  SC.boot = async function () {
    if (!SC.key && !SC.LOCAL) { $('#splash-msg').textContent = '請從程式開啟（缺少連線金鑰）'; return; }
    for (let i = 0; i < 240; i++) {
      try {
        const st = await SC.get('state');
        S.state = st;
        $('#credit').textContent = st.credit + '　版本 ' + st.version;
        if (st.error) { $('#splash-msg').textContent = st.error; return; }
        if (st.ready) break;
      } catch (e) { $('#splash-msg').textContent = e.message; }
      await new Promise((r) => setTimeout(r, 500));
    }
    if (S.state.user) { S.user = S.state.user; await afterLogin(); return SC.gotoHome(); }
    SC.showLogin();
  };
  async function afterLogin() {
    try { S.pref = await SC.get('pref'); } catch (e) { S.pref = {}; }
    await SC.loadCustomFx();
    SC.emit('login');
    startPolling();
  }
  SC.loadCustomFx = async function () {
    try {
      const rows = SC.can('EDIT', 1) ? await SC.get('effects') : [];
      SC.FX.custom = rows.map((r) => ({ id: r.id, name: r.name, base: r.base, params: r.params || {}, mine: r.mine, owner_name: r.owner_name, template: r.template || '' }));
    } catch (e) { SC.FX.custom = []; }
  };
  SC.savePref = (p) => { Object.assign(S.pref, p); SC.api('pref', p).catch(() => 0); };
  function fitZoom() {
    const narrow = window.innerWidth < 820;
    document.documentElement.classList.toggle('narrow', narrow);
    const z = narrow ? 1 : Math.min(1, window.innerWidth / 1360, window.innerHeight / 800);
    document.documentElement.style.zoom = z < 0.98 ? Math.max(0.62, z).toFixed(3) : '';
    SC.emit('resize');
  }
  window.addEventListener('resize', fitZoom);
  fitZoom();
  SC.screen = (id) => { $$('.screen').forEach((s) => s.classList.toggle('show', s.id === id)); SC.emit('screen', id); };
  SC.curScreen = () => ($('.screen.show') || {}).id;
  SC.onLoggedOut = () => { SC.setSession(''); S.user = null; SC.showLogin(); };
  SC.can = (f, lvl) => !!S.user && (S.user.is_admin || (S.user.perms[f] || 0) >= (lvl || 1));

  // ================================================================ 登入
  SC.showLogin = async function () {
    SC.screen('login');
    const f = $('#login-form');
    f.innerHTML = '';
    const first = !S.state.has_users;
    $('#login-sub').textContent = first ? '第一次使用：請建立系統管理員帳號' : '請登入';
    const uid = h('input', { class: 'inp', id: 'lg-uid', autocomplete: 'username' });
    const name = h('input', { class: 'inp', id: 'lg-name' });
    const pw = h('input', { class: 'inp', type: 'password', id: 'lg-pw', autocomplete: first ? 'new-password' : 'current-password' });
    const pw2 = h('input', { class: 'inp', type: 'password', id: 'lg-pw2' });
    const go = async () => {
      try {
        let r;
        if (first) {
          if (pw.value !== pw2.value) throw new Error('兩次輸入的密碼不一樣');
          r = await SC.api('setup', { uid: uid.value.trim(), name: name.value.trim() || uid.value.trim(), pw: pw.value });
        } else r = await SC.api('login', { uid: uid.value.trim(), pw: pw.value });
        SC.setSession(r.session);
        S.state = await SC.get('state');
        S.user = S.state.user;
        await afterLogin();
        SC.gotoHome(true);
      } catch (e) { SC.err(e); }
    };
    [uid, name, pw, pw2].forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); }));
    f.append(h('label', { class: 'fld' }, '帳號', uid));
    if (first) f.append(h('label', { class: 'fld' }, '姓名', name));
    f.append(h('label', { class: 'fld' }, '密碼' + (first ? '（至少 6 個字）' : ''), pw));
    if (first) f.append(h('label', { class: 'fld' }, '再輸入一次密碼', pw2));
    f.append(h('button', { class: 'btn primary', id: 'lg-go', onclick: go }, first ? '建立並開始使用' : '登入'));
    try { const lu = await SC.get('last_user'); if (lu.uid && !first) { uid.value = lu.uid; pw.focus(); } else uid.focus(); } catch (e) { uid.focus(); }
  };

  // ================================================================ 選單
  function userMenu(btn) {
    const items = [['🔊 語音動態教學', () => SC.Guide.menu()]];
    if (!SC.LOCAL) items.push(['🔑 變更密碼', changePw]);
    if (SC.can('SYS', 1) && !SC.LOCAL) items.push(null, ['👥 使用者與權限', () => SC.Admin.users()], ['🏢 公司設定', () => SC.Admin.company()], ['📜 操作紀錄', () => SC.Admin.audit()], ['🤖 AI 助理（MCP）設定', () => SC.MCP.configDialog()]);
    if (SC.can('SYS', 2) && !SC.LOCAL) items.push(['💾 備份與還原', () => SC.Admin.backup()]);
    items.push(null, ['⬆ 檢查更新', () => SC.Admin.update()]);
    if (!SC.LOCAL) items.push(['🖥 建立桌面捷徑', () => SC.Admin.shortcut()]);
    items.push(['ℹ 關於', () => SC.Admin.about()]);
    if (!SC.LOCAL) items.push(null, ['🚪 登出', logout]);
    SC.menu(btn, items);
  }
  // SC.menu(錨點, [[文字, 動作, 快捷鍵?, 停用?] | null | '標題']) → 下拉選單
  SC.menu = function (anchor, items) {
    $$('.menu').forEach((m) => m.remove());
    const m = h('div', { class: 'menu' }, items.map((it) => !it ? h('hr') : typeof it === 'string' ? h('div', { class: 'sub-h' }, it)
      : h('button', { disabled: !!it[3], onclick: () => { m.remove(); anchor.classList && anchor.classList.remove('open'); it[1](); } }, h('span', {}, it[0]), it[2] ? h('span', { class: 'k' }, it[2]) : null)));
    document.body.append(m);
    const r = anchor.getBoundingClientRect ? SC.rect(anchor) : anchor;
    m.style.top = Math.min(r.bottom + 2, window.innerHeight / SC.Z() - m.offsetHeight - 6) + 'px';
    m.style.left = Math.max(4, Math.min(window.innerWidth / SC.Z() - m.offsetWidth - 8, r.left)) + 'px';
    setTimeout(() => document.addEventListener('mousedown', function off(e) { if (!m.contains(e.target)) { m.remove(); anchor.classList && anchor.classList.remove('open'); document.removeEventListener('mousedown', off); } }), 0);
    return m;
  };
  async function changePw() {
    const o = h('input', { class: 'inp', type: 'password' }), n = h('input', { class: 'inp', type: 'password' }), n2 = h('input', { class: 'inp', type: 'password' });
    await SC.dialog({ title: '變更密碼', body: h('div', {}, h('label', { class: 'fld' }, '舊密碼', o), h('label', { class: 'fld' }, '新密碼（至少 6 個字）', n), h('label', { class: 'fld' }, '再輸入一次', n2)),
      buttons: [{ label: '取消', value: null }, { label: '變更', primary: true, onClick: async () => { if (n.value !== n2.value) throw new Error('兩次新密碼不一樣'); await SC.api('password', { old: o.value, new: n.value }); SC.toast('密碼已變更', 'ok'); } }] });
  }
  async function logout() {
    if (S.proj) await SC.saveNow();
    await SC.api('logout').catch(() => 0);
    SC.setSession(''); S.user = null; S.proj = null; S.data = null;
    S.state = await SC.get('state');
    SC.showLogin();
  }
  $('#home-user').addEventListener('click', (e) => userMenu(e.currentTarget));
  $('#ed-user').addEventListener('click', (e) => userMenu(e.currentTarget));
  $('#home-guide').addEventListener('click', () => SC.Guide.menu());
  $('#ed-guide').addEventListener('click', () => SC.Guide.menu());
  $('#rs-guide').addEventListener('click', () => SC.Guide.menu());
  $('#home-mcp').addEventListener('click', () => SC.MCP.configDialog());

  // ================================================================ 教材清單
  const KIND = { screen: ['🖥', '螢幕錄影'], slides: ['📊', '簡報錄影'], camera: ['🎥', '講師錄影'], mixed: ['🎬', '教材'] };
  SC.gotoHome = async function () {
    if (S.proj) { await SC.saveNow(); SC.emit('close'); S.proj = null; S.data = null; }
    SC.screen('home');
    $$('.uname').forEach((e) => (e.textContent = S.user.name));
    const canRec = SC.can('REC', 2);
    ['#q-screen', '#q-slides', '#q-camera', '#q-import'].forEach((s) => ($(s).disabled = !canRec));
    // 手機、平板的瀏覽器不能錄整個螢幕（只有電腦可以）
    if (!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) && !(await SC.Rec.isNative())) {
      $('#q-screen').disabled = true;
      $('#q-screen small').textContent = '這台裝置不支援錄螢幕（請用電腦版）；可以用簡報錄影或講師錄影';
    }
    $('#home-mcp').style.display = SC.LOCAL ? 'none' : '';
    await SC.refreshHome();
    if (!S.pref.guideSeen) setTimeout(() => SC.Guide.autoStart(), 600);
  };
  SC.refreshHome = async function () {
    const grid = $('#proj-grid');
    let rows = [];
    try { rows = await SC.get('projects'); } catch (e) { SC.err(e); }
    const q = ($('#home-search').value || '').trim();
    if (q) rows = rows.filter((r) => r.name.includes(q) || (r.author || '').includes(q));
    grid.innerHTML = '';
    if (!rows.length) grid.append(h('div', { class: 'empty' }, q ? '找不到符合的教材' : '還沒有教材。按上面的「螢幕錄影」或「簡報錄影」開始第一份！'));
    for (const r of rows) {
      const k = KIND[r.kind] || KIND.mixed;
      const card = h('div', { class: 'pcard', onclick: () => SC.openProject(r.id) },
        h('div', { class: 'thumb' }, r.thumb ? h('img', { src: SC.mediaURL(r.thumb), loading: 'lazy' }) : h('span', { class: 'big' }, k[0]),
          h('span', { class: 'dur' }, SC.fmtTime(r.duration))),
        h('div', { class: 'info' }, h('div', { class: 'name' }, r.name),
          h('div', { class: 'meta' }, k[1] + '・' + r.segments + ' 段・' + (r.author || r.owner_name) + (r.mine ? '' : '（' + r.owner_name + ' 分享）') + '・' + r.updated_at)),
        h('div', { class: 'acts' },
          h('button', { class: 'mini', title: '更多', onclick: (e) => { e.stopPropagation(); cardMenu(e.currentTarget, r); } }, '⋯')));
      grid.append(card);
    }
  };
  $('#home-search').addEventListener('input', () => { clearTimeout(SC._st); SC._st = setTimeout(SC.refreshHome, 250); });
  function cardMenu(btn, r) {
    SC.menu(btn, [
      ['▶ 開啟編輯', () => SC.openProject(r.id)],
      ['✏ 改名', async () => { const n = await SC.prompt('教材名稱', r.name); if (n) { await SC.api('project_meta', { id: r.id, name: n }).catch(SC.err); SC.refreshHome(); } }, null, !r.mine],
      [r.shared ? '🔒 取消分享' : '👥 分享給其他使用者', async () => { await SC.api('project_meta', { id: r.id, shared: !r.shared }).catch(SC.err); SC.refreshHome(); }, null, !r.mine],
      ['📄 複製一份', async () => { await SC.api('project_copy', { id: r.id }).catch(SC.err); SC.refreshHome(); }],
      null,
      ['🗑 刪除', async () => { if (await SC.confirm('確定刪除「' + r.name + '」？（錄影檔仍保留在素材庫，但教材會從清單移除）', '刪除', true)) { await SC.api('project_delete', { id: r.id }).catch(SC.err); SC.refreshHome(); } }],
    ]);
  }

  // 首頁快速按鈕
  $('#q-screen').addEventListener('click', () => SC.Rec.setup({ mode: 'screen' }));
  $('#q-camera').addEventListener('click', () => SC.Rec.setup({ mode: 'camera' }));
  $('#q-slides').addEventListener('click', () => SC.Present.chooseDeck());
  $('#q-import').addEventListener('click', () => SC.importVideoProject());

  // ================================================================ 新教材的資料結構
  SC.newData = (o) => Object.assign({
    v: 1, abstract: { title: '', author: '', manager: '', company: '', category: '', keywords: '', comments: '' },
    clips: [], index: [], notes: [], zooms: [], quizzes: [], attachments: [],
    subs: { lines: [], style: { size: 56, color: '#FFFFFF', outline: '#101820', box: false, pos: 'bottom', font: 'Noto Sans TC', bold: true }, effect: '', params: {} },
    camera: { show: true, pos: 'br', shape: 'rect', size: 0.24, margin: 24, chroma: null },
    cursor: { halo: false, click: true, big: false },
    bgm: null, slides: null,
  }, o || {});
  SC.createProject = async function (name, kind, data, w, hh) {
    const r = await SC.api('project_save', { name: name || '未命名教材', kind: kind || 'mixed', data: data || SC.newData(), width: w || 1920, height: hh || 1080, author: S.user.name });
    return r.id;
  };
  SC.importVideoProject = async function () {
    const files = await SC.pickFiles('video', true);
    if (!files.length) return;
    const b = SC.busy('匯入影片…');
    try {
      const data = SC.newData();
      let w = 1920, hh = 1080;
      for (const f of files) {
        const a = await SC.importMedia(f, 'video');
        if (data.clips.length === 0 && a.w) { w = a.w; hh = a.h; }
        const t = data.clips.reduce((s, c) => s + (c.out - c.in), 0);
        data.clips.push({ id: SC.uid(), screen: a.id, in: 0, out: a.dur, dur: a.dur, srcW: a.w, srcH: a.h, hasAudio: true, vol: 1, name: a.name });
        data.index.push({ id: SC.uid(), t, title: (a.name || '影片').replace(/\.[^.]+$/, ''), level: 0 });
      }
      const pid = await SC.createProject((files[0].name || files[0].split(/[\\/]/).pop() || '影片').replace(/\.[^.]+$/, ''), 'mixed', data, w, hh);
      b.close();
      SC.openProject(pid);
    } catch (e) { b.close(); SC.err(e); }
  };

  // ================================================================ 示範教材（不用錄影就能試編輯：4 張投影片做成 20 秒影片）
  SC.makeSample = async function () {
    if (SC.LOCAL && SC.LOCAL.makeSample) return SC.LOCAL.makeSample();
    const b = SC.busy('建立示範教材…');
    try {
      const slides = [
        ['資料助秘簡報與螢幕錄影', '示範教材', '#12355e'],
        ['第一步：錄影', '螢幕、簡報、講師影像一起錄', '#7a3b12'],
        ['第二步：編輯', '剪接・索引・註解・字幕動畫', '#145c3a'],
        ['第三步：匯出', 'MP4・網頁播放器・SCORM・MP3', '#4b2a7a'],
      ];
      const ids = [];
      for (const [t, s, c] of slides) {
        const cv = h('canvas', { width: 1280, height: 720 });
        const x = cv.getContext('2d');
        const g = x.createLinearGradient(0, 0, 1280, 720); g.addColorStop(0, c); g.addColorStop(1, '#0b1118');
        x.fillStyle = g; x.fillRect(0, 0, 1280, 720);
        x.fillStyle = '#fff'; x.textAlign = 'center';
        x.font = '700 72px "Noto Sans TC","Microsoft JhengHei",sans-serif'; x.fillText(t, 640, 330);
        x.font = '400 40px "Noto Sans TC","Microsoft JhengHei",sans-serif'; x.fillStyle = '#cfe3f5'; x.fillText(s, 640, 420);
        const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
        ids.push((await SC.upload(new File([blob], 'sample.png', { type: 'image/png' }), 'image')).id);
      }
      const v = await SC.api('make_sample', { images: ids, dur: 5 });
      const data = SC.newData();
      data.clips.push({ id: SC.uid(), screen: v.id, in: 0, out: v.dur, dur: v.dur, srcW: v.w || 1280, srcH: v.h || 720, hasAudio: true, vol: 1, name: '示範影片' });
      slides.forEach((s, i) => data.index.push({ id: SC.uid(), t: i * 5, title: s[0], level: 0 }));
      data.notes.push(Object.assign(SC.Notes.create('callout', 6, 1280, 720), { text: '這是對話框註解', x: 760, y: 120, w: 380, h: 110, size: 34 }));
      data.notes.push(Object.assign(SC.Notes.create('arrow', 11, 1280, 720), { x: 300, y: 560, w: 180, h: -120 }));
      data.subs.lines = slides.map((s, i) => ({ id: SC.uid(), t0: i * 5 + 0.5, t1: i * 5 + 4.5, text: s[1] }));
      data.subs.effect = '淡入浮現';
      data.quizzes.push({ id: SC.uid(), t: 19, kind: 'single', q: '匯出成哪一種格式可以上傳到學習平台並記錄分數？', opts: ['MP3', 'SCORM', 'SRT'], ans: [1], explain: 'SCORM 1.2 可以上傳到 Moodle 等學習平台，記錄完成狀態與測驗分數。', skip: true });
      const pid = await SC.createProject('示範教材', 'mixed', data, 1280, 720);
      b.close();
      await SC.openProject(pid);
    } catch (e) { b.close(); SC.err(e); }
  };

  // ================================================================ 開啟、儲存、復原
  SC.uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  SC.openProject = async function (id) {
    if (S.proj) await SC.saveNow();
    const b = SC.busy('開啟教材…');
    try {
      const p = await SC.get('project', { id });
      S.proj = p;
      S.data = Object.assign(SC.newData(), p.data || {});
      S.undo = []; S.redo = []; S.dirty = false; S.sel = null;
      $('#ed-name').value = p.name;
      $('#ed-name').disabled = !p.mine;
      $$('.uname').forEach((e) => (e.textContent = S.user.name));
      SC.screen('editor');
      b.close();
      SC.emit('open', p);
      setSave('');
    } catch (e) { b.close(); SC.err(e); }
  };
  // 修改資料：SC.edit(() => { …改 S.data… }, '說明') → 可以復原、自動儲存
  SC.edit = function (fn, what) {
    if (!S.proj || !S.proj.editable) { SC.toast('這份教材是唯讀的（別人分享的，或您沒有編輯權限）', 'err'); return false; }
    const before = JSON.stringify(S.data);
    fn();
    if (JSON.stringify(S.data) === before) return true;
    S.undo.push(before);
    if (S.undo.length > 80) S.undo.shift();
    S.redo = [];
    markDirty();
    SC.emit('data', what || '');
    return true;
  };
  SC.undo = () => { if (!S.undo.length) return; S.redo.push(JSON.stringify(S.data)); S.data = JSON.parse(S.undo.pop()); markDirty(); SC.emit('data', 'undo'); };
  SC.redo = () => { if (!S.redo.length) return; S.undo.push(JSON.stringify(S.data)); S.data = JSON.parse(S.redo.pop()); markDirty(); SC.emit('data', 'undo'); };
  $('#ed-undo').addEventListener('click', SC.undo);
  $('#ed-redo').addEventListener('click', SC.redo);
  let saveT = null;
  function markDirty() { S.dirty = true; setSave('未儲存'); clearTimeout(saveT); saveT = setTimeout(SC.saveNow, 1500); }
  function setSave(t) { $('#save-state').textContent = t; }
  SC.totalDur = () => (S.data ? S.data.clips.reduce((s, c) => s + Math.max(0, c.out - c.in), 0) : 0);
  SC.saveNow = async function () {
    clearTimeout(saveT);
    if (!S.proj || !S.dirty || !S.proj.editable) return;
    S.dirty = false;
    try {
      const c0 = S.data.clips[0];
      await SC.api('project_save', { id: S.proj.id, data: S.data, duration: SC.totalDur(), thumb: S.data.thumb || null,
        kind: S.proj.kind });
      setSave('已自動儲存 ' + new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' }));
      void c0;
    } catch (e) { S.dirty = true; setSave('儲存失敗'); SC.err(e); }
  };
  $('#ed-name').addEventListener('change', async (e) => {
    if (!S.proj) return;
    try { await SC.api('project_meta', { id: S.proj.id, name: e.target.value }); S.proj.name = e.target.value; } catch (err) { SC.err(err); }
  });
  $('#ed-back').addEventListener('click', () => SC.gotoHome());
  window.addEventListener('beforeunload', () => { if (S.dirty) SC.saveNow(); });

  // ================================================================ 選檔（電腦版用原生視窗；網頁版用 <input type=file>）
  SC.pickFiles = async function (kind, multiple) {
    await SC.nativeReady;
    if (SC.native && !SC.LOCAL) return await SC.native.pick_files(kind || 'any', !!multiple);
    return new Promise((res) => {
      const inp = $('#file-input');
      inp.value = '';
      inp.multiple = !!multiple;
      inp.accept = { slides: '.pptx,.ppt,.ppsx,.pps,.odp,.pdf,image/*', video: 'video/*', audio: 'audio/*', media: 'video/*,audio/*', image: 'image/*', bg: 'image/*,video/*', sub: '.srt,.vtt,.ass,.ssa,.txt' }[kind] || '';
      inp.onchange = () => res([...inp.files]);
      inp.click();
    });
  };
  // 檔案（電腦版是路徑字串、網頁版是 File）→ 放進素材庫
  SC.importMedia = async function (f, kind) {
    if (typeof f === 'string') {
      const r = await SC.api('import_paths', { paths: [f], kind: kind || '' });
      if (r.errors.length) throw new Error(r.errors[0]);
      return r.items[0];
    }
    return await SC.upload(f, kind);
  };
  SC.readTextFile = async function (f) {
    if (typeof f === 'string') return (await SC.api('read_text', { path: f })).text;
    return await f.text();
  };

  // ================================================================ 背景輪詢：收件匣（文件office彙整送來的簡報）、電腦版熱鍵與浮動工具列事件
  let pollT = null, evSince = Date.now() / 1000, inboxBusy = false, inboxAsked = new Set();
  function startPolling() {
    if (pollT || SC.LOCAL) return;
    pollT = setInterval(async () => {
      if (!S.user) return;
      try {
        const evs = await SC.get('native_events', { since: evSince });
        for (const e of evs) { evSince = Math.max(evSince, e.at); SC.emit('native', e); }
      } catch (e) { /* */ }
    }, 300);
    setInterval(checkInbox, 3000);
  }
  async function checkInbox() {
    if (!S.user || inboxBusy || SC.Rec.active() || SC.curScreen() === 'present') return;
    let rows = [];
    try { rows = await SC.get('inbox'); } catch (e) { return; }
    // 同一個檔名可能再送一次（例如又按了一次錄製簡報）→ 用檔名＋時間＋大小分辨
    const keyOf = (r) => r.name + '|' + (r.mtime || '') + '|' + (r.size || '');
    const it = rows.find((r) => !inboxAsked.has(keyOf(r)));
    if (!it) return;
    const key = keyOf(it);
    inboxBusy = true; inboxAsked.add(key);
    try {
      try { await (SC.native && SC.native.focus ? SC.native.focus() : SC.native?.restore?.()); } catch (e) { /* */ }
      const v = await SC.dialog({ title: '收到簡報', body: h('div', {}, h('p', {}, '「' + it.title + '」' + (it.source ? '（來自 ' + it.source + '）' : '') + '要做成教材嗎？'),
        h('p', { class: 'hint' }, '按「開始簡報錄影」會把每張投影片轉成圖片，放映時邊講邊錄，每張投影片自動建立索引。')),
        buttons: [{ label: '不要', value: 'no' }, { label: '稍後', value: 'later' }, { label: '📊 開始簡報錄影', primary: true, value: 'rec' }] });
      if (v === 'later' || v === null) { setTimeout(() => inboxAsked.delete(key), 60000); return; }
      const dn = await SC.api('inbox_done', { name: it.name });
      inboxAsked.delete(key);
      if (v === 'rec') await SC.Present.fromPath(dn.path || it.path, it.title);
    } catch (e) { SC.err(e); } finally { inboxBusy = false; }
  }

  // ================================================================ 快捷鍵（編輯畫面）
  document.addEventListener('keydown', (e) => {
    if (SC.curScreen() !== 'editor') return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) return;
    if (e.ctrlKey && e.key.toLowerCase() === 'z') { e.preventDefault(); SC.undo(); }
    else if (e.ctrlKey && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) { e.preventDefault(); SC.redo(); }
    else if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); SC.saveNow(); }
    else SC.emit('key', e);
  });
})();
