/* 資料助秘簡報與螢幕錄影：網頁播放器（匯出的教材用）。目錄（索引）跳段、測驗作答與計分、可開關字幕、附件下載、SCORM 1.2 回報。 */
(function () {
  const D = window.ZSC_DATA || {};
  const $ = (s) => document.querySelector(s);
  const v = $('#v');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = (t) => { t = Math.max(0, t || 0); const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = Math.floor(t % 60); return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0'); };
  document.title = D.title || '教材';
  $('#title').textContent = D.title || '教材';
  $('#author').textContent = D.author ? '講師：' + D.author : '';
  $('#foot').textContent = (D.app || '資料助秘簡報與螢幕錄影') + '　' + (D.credit || '');
  const ab = D.abstract || {};
  $('#about').textContent = [ab.company, ab.category, ab.keywords, ab.comments].filter(Boolean).join('\n');
  v.src = D.video || 'video.mp4';
  if (D.vtt) { const tr = document.createElement('track'); tr.kind = 'subtitles'; tr.label = '中文字幕'; tr.srclang = 'zh-TW'; tr.src = D.vtt; tr.default = true; v.append(tr); }

  // ---------------------------------------------------------------- 目錄
  const idx = (D.index || []).slice().sort((a, b) => a.t - b.t);
  const list = $('#toc-list');
  let n0 = 0;
  idx.forEach((x, i) => {
    const li = document.createElement('li');
    const lv = Math.min(2, x.level || 0);
    if (!lv) n0++;
    li.className = 'l' + lv;
    li.innerHTML = '<span class="n">' + (lv ? '・' : n0 + '.') + '</span><span class="tt">' + esc(x.title) + '</span><span class="tm">' + fmt(x.t) + '</span>';
    li.onclick = () => { v.currentTime = x.t + 0.01; v.play(); document.body.classList.remove('toc-open'); };
    li.dataset.i = i;
    list.append(li);
  });
  const curSeg = () => { let k = -1; idx.forEach((x, i) => { if (x.t <= v.currentTime + 0.05) k = i; }); return k; };
  v.addEventListener('timeupdate', () => {
    const k = curSeg();
    document.querySelectorAll('#toc-list li').forEach((li) => li.classList.toggle('cur', +li.dataset.i === k));
    $('#seg').textContent = k >= 0 ? idx[k].title : '';
    checkQuiz();
    report();
  });
  $('#prev').onclick = () => { const k = curSeg(); const t = idx[k] && v.currentTime - idx[k].t > 2 ? idx[k].t : (idx[k - 1] || { t: 0 }).t; v.currentTime = t + 0.01; };
  $('#next').onclick = () => { const k = curSeg(); if (idx[k + 1]) v.currentTime = idx[k + 1].t + 0.01; };
  $('#rate').onchange = (e) => { v.playbackRate = +e.target.value; };
  $('#toc-btn').onclick = () => document.body.classList.toggle('toc-open');

  // ---------------------------------------------------------------- 附件
  if ((D.attachments || []).length) {
    $('#files').classList.remove('hidden');
    for (const a of D.attachments) { const li = document.createElement('li'); li.innerHTML = '📎 <a href="' + esc(a.href) + '" download>' + esc(a.name) + '</a>' + (a.desc ? '<br><small>' + esc(a.desc) + '</small>' : ''); $('#file-list').append(li); }
  }

  // ---------------------------------------------------------------- 測驗
  const quizzes = (D.quizzes || []).slice().sort((a, b) => a.t - b.t);
  const done = {};
  let curQ = null, lastT = 0;
  function checkQuiz() {
    const t = v.currentTime;
    if (!v.paused && !curQ) for (const q of quizzes) if (!done[q.id] && q.t <= t && q.t > lastT - 0.05) { showQuiz(q); break; }
    lastT = t;
  }
  v.addEventListener('seeked', () => { lastT = v.currentTime; });
  function showQuiz(q) {
    curQ = q; v.pause();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => 0);
    $('#quiz').classList.remove('hidden');
    $('#qq').textContent = q.q;
    $('#qres').innerHTML = '';
    $('#qgo').classList.add('hidden'); $('#qsubmit').classList.remove('hidden');
    $('#qskip').classList.toggle('hidden', q.skip === false);
    const box = $('#qopts'); box.innerHTML = '';
    q.opts.forEach((o, i) => { const l = document.createElement('label'); l.innerHTML = '<input type="' + (q.kind === 'multi' ? 'checkbox' : 'radio') + '" name="qa" value="' + i + '"> ' + 'ABCDEF'[i] + '. ' + esc(o); box.append(l); });
  }
  $('#qsubmit').onclick = () => {
    const q = curQ; if (!q) return;
    const picked = [...document.querySelectorAll('#qopts input:checked')].map((x) => +x.value);
    if (!picked.length) { $('#qres').innerHTML = '<span class="bad">請先選擇答案</span>'; return; }
    const ok = picked.length === q.ans.length && q.ans.every((i) => picked.includes(i));
    done[q.id] = ok ? 'right' : 'wrong';
    document.querySelectorAll('#qopts label').forEach((l, i) => { if (q.ans.includes(i)) l.classList.add('right'); else if (picked.includes(i)) l.classList.add('wrong'); });
    $('#qres').innerHTML = (ok ? '<span class="ok">⭕ 答對了！</span>' : '<span class="bad">❌ 答錯囉！正確答案：' + q.ans.map((i) => 'ABCDEF'[i]).join('、') + '</span>') + (q.explain ? '<p>' + esc(q.explain) + '</p>' : '');
    $('#qsubmit').classList.add('hidden'); $('#qskip').classList.add('hidden'); $('#qgo').classList.remove('hidden');
    updateScore();
  };
  $('#qskip').onclick = () => { if (curQ) done[curQ.id] = 'skip'; closeQuiz(); };
  $('#qgo').onclick = closeQuiz;
  function closeQuiz() { curQ = null; $('#quiz').classList.add('hidden'); v.play(); }
  function score() { const n = quizzes.length; const r = quizzes.filter((q) => done[q.id] === 'right').length; return n ? Math.round(r / n * 100) : 100; }
  function updateScore() {
    if (!quizzes.length) return;
    $('#score').classList.remove('hidden');
    $('#score').textContent = '得分 ' + score() + '（' + quizzes.filter((q) => done[q.id] === 'right').length + '／' + quizzes.length + '）';
    report(true);
  }

  // ---------------------------------------------------------------- SCORM 1.2
  let API = null, scormOn = false, lastReport = 0, maxT = 0;
  if (D.scorm) {
    let w = window;
    for (let i = 0; i < 10 && w; i++) { if (w.API) { API = w.API; break; } if (w.parent === w) break; w = w.parent; }
    if (!API && window.opener) { try { API = window.opener.API || null; } catch (e) { /* */ } }
    if (API) { try { scormOn = API.LMSInitialize('') === 'true' || API.LMSInitialize('') === true; } catch (e) { /* */ } }
    if (scormOn) {
      try {
        const loc = +API.LMSGetValue('cmi.core.lesson_location');
        if (loc > 5) v.addEventListener('loadedmetadata', () => { v.currentTime = loc; }, { once: true });
        if (API.LMSGetValue('cmi.core.lesson_status') === 'not attempted') API.LMSSetValue('cmi.core.lesson_status', 'incomplete');
        API.LMSCommit('');
      } catch (e) { /* */ }
      window.addEventListener('beforeunload', () => { report(true); try { API.LMSFinish(''); } catch (e) { /* */ } });
    }
  }
  function report(force) {
    maxT = Math.max(maxT, v.currentTime);
    if (!scormOn) return;
    const now = Date.now();
    if (!force && now - lastReport < 10000) return;
    lastReport = now;
    try {
      API.LMSSetValue('cmi.core.lesson_location', String(Math.floor(v.currentTime)));
      const dur = v.duration || D.duration || 1;
      const allQ = quizzes.every((q) => done[q.id]);
      if (maxT >= dur * 0.95 && allQ) API.LMSSetValue('cmi.core.lesson_status', quizzes.length && score() < 60 ? 'failed' : (quizzes.length ? 'passed' : 'completed'));
      if (quizzes.length) { API.LMSSetValue('cmi.core.score.raw', String(score())); API.LMSSetValue('cmi.core.score.min', '0'); API.LMSSetValue('cmi.core.score.max', '100'); }
      API.LMSCommit('');
    } catch (e) { /* */ }
  }
  v.addEventListener('ended', () => report(true));
})();
