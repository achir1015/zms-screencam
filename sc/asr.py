"""語音轉字幕：本機 faster-whisper（免費、離線、只用 CPU，不會讓筆電顯示卡當機）。

* 每個字都有時間（word_timestamps）→ 中文再拆成一個字一個音節，直接變成卡拉OK的 \\k 時間。
* 有貼歌詞時：用辨識到的字和時間，對齊到正確的歌詞（辨識錯字也沒關係，對不上的字用前後插補）。
* 簡體結果自動轉繁體（OpenCC s2tw）。
"""
import difflib
import os
import re
import sys
import threading
import types
import time
import traceback
import uuid

from .settings import data_dir

# 模型下載：不用 hf_xet（在部分電腦會「存取被拒」），快取放在程式自己的資料夾，不動使用者家目錄
os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
os.environ.setdefault("HF_HOME", os.path.join(data_dir(), "models", ".hf"))

MODELS = [
    # (代號, 名稱, 說明, 約略大小 MB)
    ("base", "快速", "最快，適合先產生草稿（約 150 MB）", 145),
    ("small", "標準（建議）", "速度與準確度平衡（約 480 MB）", 484),
    ("medium", "精準", "比較準但比較慢（約 1.5 GB）", 1530),
    ("large-v3-turbo", "最精準", "最準，需要較多時間與記憶體（約 1.6 GB）", 1620),
]
REPO = {"base": "Systran/faster-whisper-base", "small": "Systran/faster-whisper-small",
        "medium": "Systran/faster-whisper-medium", "large-v3-turbo": "mobiuslabsgmbh/faster-whisper-large-v3-turbo"}
JOBS = {}
_LOCK = threading.Lock()
_MODEL = {}
CJK = re.compile(r"[぀-ヿ㐀-鿿豈-﫿가-힯]")
PUNCT = re.compile(r"[\s　-〿＀-／：-＠［-｀｛-･!-/:-@\[-`{-~…—·．・]+")


def models_dir():
    d = os.path.join(data_dir(), "models")
    os.makedirs(d, exist_ok=True)
    return d


def model_path(mid):
    return os.path.join(models_dir(), "whisper-" + mid)


def model_ready(mid):
    p = model_path(mid)
    return os.path.isfile(os.path.join(p, "model.bin")) and os.path.isfile(os.path.join(p, "config.json"))


def models_public():
    return [dict(id=m[0], name=m[1], desc=m[2], mb=m[3], ready=model_ready(m[0])) for m in MODELS]


def _dir_size(p):
    t = 0
    for root, _, files in os.walk(p):
        for f in files:
            try:
                t += os.path.getsize(os.path.join(root, f))
            except OSError:
                pass
    return t


def _download(mid, job):
    """從 Hugging Face 下載模型（只下載一次，存在資料夾 models/）。"""
    from huggingface_hub import snapshot_download
    target = model_path(mid)
    mb = dict((m[0], m[3]) for m in MODELS).get(mid, 500)
    done = threading.Event()

    def watch():
        while not done.wait(0.7):
            got = _dir_size(target) + _dir_size(os.path.join(models_dir(), ".cache"))
            job["msg"] = "第一次使用：下載辨識模型 %d／%d MB（只需要下載一次）" % (got / 1e6, mb)
            job["pct"] = min(30.0, got / 1e6 / mb * 30)
    threading.Thread(target=watch, daemon=True).start()
    try:
        snapshot_download(REPO[mid], local_dir=target, cache_dir=os.path.join(models_dir(), ".cache"),
                          allow_patterns=["config.json", "preprocessor_config.json", "model.bin", "tokenizer.json",
                                          "vocabulary.*"])
    finally:
        done.set()
    if not model_ready(mid):
        raise RuntimeError("模型下載不完整，請檢查網路後再試一次")


def _has_vad():
    """略過間奏要 onnxruntime（Intel Mac 沒有，就整首辨識）。"""
    try:
        import onnxruntime  # noqa: F401
        return True
    except ImportError:
        return False


def _get_model(mid):
    with _LOCK:
        if _MODEL.get("id") == mid:
            return _MODEL["m"]
        try:
            import av  # noqa: F401
        except ImportError:                       # Intel Mac 沒有 PyAV：聲音我們自己用 FFmpeg 解碼，faster-whisper 用不到它
            sys.modules["av"] = types.ModuleType("av")
        from faster_whisper import WhisperModel
        threads = max(2, (os.cpu_count() or 4) - 2)          # 留兩個核心給畫面，電腦不會卡住
        m = WhisperModel(model_path(mid), device="cpu", compute_type="int8", cpu_threads=threads)
        _MODEL.clear()
        _MODEL.update(id=mid, m=m)
        return m


_CC = {}


def to_trad(s):
    if "cc" not in _CC:
        try:
            import opencc
            _CC["cc"] = opencc.OpenCC("s2tw")
        except Exception:
            _CC["cc"] = None
    cc = _CC["cc"]
    if not cc or not s:
        return s
    t = cc.convert(s)
    return t if len(t) == len(s) else s


def _split_word(w, t0, t1):
    """一個辨識到的詞 → 音節：中日韓文字一字一音節；英文單字整個一個音節。"""
    w = w.replace("　", " ")
    toks = re.findall(r"[぀-ヿ㐀-鿿豈-﫿가-힯]|[^\s぀-ヿ㐀-鿿豈-﫿가-힯]+|\s+", w)
    toks = [x for x in toks if x]
    lead = ""
    if toks and toks[0].isspace():
        lead = " "
        toks = toks[1:]
    vis = [x for x in toks if not x.isspace() and not PUNCT.fullmatch(x)]
    n = max(1, len(vis))
    out, i = [], 0
    for x in toks:
        if x.isspace():
            if out:
                out[-1]["text"] += " "
            continue
        if PUNCT.fullmatch(x):
            if out:
                out[-1]["text"] += x
            continue
        a = t0 + (t1 - t0) * i / n
        b = t0 + (t1 - t0) * (i + 1) / n
        out.append({"t0": a, "t1": b, "text": (lead if i == 0 else "") + x})
        i += 1
    return out


def _norm(c):
    return to_trad(c).lower()


def align_lyrics(lines_text, syls):
    """把辨識到的音節時間對齊到使用者貼上的正確歌詞。
    lines_text：歌詞（每行一句）；syls：辨識音節 [{t0,t1,text}]
    回傳行 [{start,end,syls:[{t0,t1,text}]}]"""
    rec = []
    for s in syls:
        for ch in s["text"].strip():
            if not PUNCT.fullmatch(ch):
                rec.append((_norm(ch), s["t0"], s["t1"]))
    lyr = []                                   # (行號, 音節文字, 比對字)
    out_lines = []
    for li, ln in enumerate(lines_text):
        units = _split_word(ln, 0, 1)
        out_lines.append({"syls": [{"text": u["text"], "t0": None, "t1": None} for u in units]})
        for ui, u in enumerate(units):
            key = "".join(_norm(c) for c in u["text"] if not PUNCT.fullmatch(c) and not c.isspace())
            lyr.append((li, ui, key))
    a = [x[0] for x in rec]
    b = [x[2] for x in lyr]
    # 英文單字當成一個音節：比對時用單字的第一個字母
    b_cmp = [k[:1] if k and not CJK.match(k) else k for k in b]
    a_cmp = a
    sm = difflib.SequenceMatcher(None, a_cmp, b_cmp, autojunk=False)
    times = [None] * len(lyr)
    for blk in sm.get_matching_blocks():
        for k in range(blk.size):
            r = rec[blk.a + k]
            times[blk.b + k] = [r[1], r[2]]
    # 對不上的音節：在前後已知時間之間平均插補
    n = len(times)
    i = 0
    total_end = rec[-1][2] if rec else 0
    while i < n:
        if times[i] is not None:
            i += 1
            continue
        j = i
        while j < n and times[j] is None:
            j += 1
        left = times[i - 1][1] if i > 0 else (times[j][0] - 0.3 * (j - i) if j < n else 0)
        right = times[j][0] if j < n else max(left + 0.3 * (j - i), total_end)
        left = max(0.0, left)
        step = max(0.05, (right - left) / (j - i))
        for k in range(i, j):
            times[k] = [left + step * (k - i), left + step * (k - i + 1)]
        i = j
    for k, (li, ui, _) in enumerate(lyr):
        out_lines[li]["syls"][ui]["t0"], out_lines[li]["syls"][ui]["t1"] = times[k]
    res = []
    for ln in out_lines:
        ss = ln["syls"]
        if not ss:
            continue
        # 音節之間不留洞（下一個音節開始＝這個音節結束），但兩句之間的空白保留
        for x, y in zip(ss, ss[1:]):
            if y["t0"] - x["t1"] < 0.6:
                x["t1"] = y["t0"]
        res.append({"start": ss[0]["t0"], "end": ss[-1]["t1"], "syls": ss})
    return res


def _lines_from_segments(segs):
    out = []
    for sg in segs:
        ss = []
        for w in sg["words"]:
            ss += _split_word(w["word"], w["start"], w["end"])
        if not ss:
            continue
        for x, y in zip(ss, ss[1:]):
            if y["t0"] - x["t1"] < 0.6:
                x["t1"] = y["t0"]
        out.append({"start": ss[0]["t0"], "end": ss[-1]["t1"], "syls": ss})
    return out


def start(audio_path, model="small", lang="zh", lyrics="", vad=True, duration=0.0):
    jid = uuid.uuid4().hex[:12]
    job = JOBS[jid] = {"id": jid, "state": "run", "pct": 0.0, "msg": "準備中…", "cancel": False, "error": "",
                       "lines": None, "text": ""}

    def run():
        try:
            if model not in REPO:
                raise RuntimeError("沒有這個辨識模型：%s" % model)
            if not model_ready(model):
                _download(model, job)
            job["msg"] = "載入辨識模型…"
            m = _get_model(model)
            from . import media
            job["msg"] = "讀取聲音…"
            pcm = media.decode_pcm(audio_path, 16000)
            dur = duration or len(pcm) / 16000.0
            prompt = "以下是繁體中文的課程講解，請使用台灣正體字。" if lang in ("zh", "auto") else None
            segs_it, info = m.transcribe(pcm, language=None if lang == "auto" else lang, word_timestamps=True,
                                         vad_filter=vad and _has_vad(), vad_parameters=dict(min_silence_duration_ms=700, speech_pad_ms=300),
                                         condition_on_previous_text=False, initial_prompt=prompt, beam_size=5,
                                         no_speech_threshold=0.5)
            segs = []
            t_start = time.time()
            for sg in segs_it:
                if job["cancel"]:
                    job.update(state="cancel", msg="已取消")
                    return
                words = [{"word": to_trad(w.word), "start": w.start, "end": w.end} for w in (sg.words or [])]
                segs.append({"start": sg.start, "end": sg.end, "text": to_trad(sg.text.strip()), "words": words})
                p = min(99.0, 30 + sg.end / max(1.0, dur) * 69)
                el = time.time() - t_start
                left = el / max(0.01, sg.end / dur) - el if sg.end > 0 else 0
                job.update(pct=p, msg="辨識中… %s（約再 %d 秒）" % (segs[-1]["text"][:20], max(0, left)))
            job["text"] = "\n".join(s["text"] for s in segs)
            lyr = [x.strip() for x in (lyrics or "").splitlines() if x.strip()]
            if lyr:
                syls = []
                for sg in segs:
                    for w in sg["words"]:
                        syls += _split_word(w["word"], w["start"], w["end"])
                job["lines"] = align_lyrics(lyr, syls)
            else:
                job["lines"] = _lines_from_segments(segs)
            job["language"] = getattr(info, "language", lang)
            job.update(state="done", pct=100.0, msg="完成，共 %d 句" % len(job["lines"]))
        except Exception as e:
            traceback.print_exc()
            job.update(state="error", error=str(e), msg="失敗")
    threading.Thread(target=run, daemon=True).start()
    return jid
