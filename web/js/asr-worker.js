/* 線上版／手機版的語音轉字幕（在背景執行緒跑 Whisper，畫面不會卡住）。
 * transformers.js（Apache 2.0）＋OpenCC（Apache 2.0，簡轉台灣正體），第一次使用時從 CDN 下載，瀏覽器會快取。 */
import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.6';
import * as OpenCC from 'https://cdn.jsdelivr.net/npm/opencc-js@1.0.5/+esm';

env.allowLocalModels = false;
env.useBrowserCache = true;
let pipe = null, pipeRepo = '';
const cc = (() => { try { return OpenCC.Converter({ from: 'cn', to: 'tw' }); } catch (e) { return (s) => s; } })();
const trad = (s) => { const t = cc(s || ''); return t.length === (s || '').length ? t : s; };
const LANG = { zh: 'chinese', yue: 'cantonese', en: 'english', ja: 'japanese', ko: 'korean' };

self.onmessage = async (e) => {
  const d = e.data;
  if (d.type !== 'run') return;
  try {
    if (!pipe || pipeRepo !== d.repo) {
      const files = {};
      pipe = await pipeline('automatic-speech-recognition', d.repo, {
        dtype: { encoder_model: 'fp32', decoder_model_merged: 'q8' }, device: 'wasm',
        progress_callback: (p) => {
          if (p.status === 'progress' && p.file) {
            files[p.file] = [p.loaded || 0, p.total || 0];
            const v = Object.values(files);
            self.postMessage({ type: 'download', loaded: v.reduce((t, x) => t + x[0], 0), total: v.reduce((t, x) => t + x[1], 0) });
          }
        },
      });
      pipeRepo = d.repo;
    }
    self.postMessage({ type: 'ready' });
    const opt = { return_timestamps: 'word', chunk_length_s: 30, stride_length_s: 5, task: 'transcribe' };
    if (d.lang && d.lang !== 'auto') opt.language = LANG[d.lang] || d.lang;
    const r = await pipe(d.audio, opt);
    const chunks = (r.chunks || []).map((c) => ({ text: trad(c.text), timestamp: c.timestamp }));
    self.postMessage({ type: 'done', text: trad(r.text || ''), chunks });
  } catch (err) {
    self.postMessage({ type: 'error', error: (err && err.message) || String(err) });
  }
};
