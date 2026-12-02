"""MCP 伺服器（stdio，JSON-RPC 2.0）：讓 Claude 等 AI 助理用「函數名稱」操作簡報與螢幕錄影。

AI 助理呼叫工具 → 這支程式讀資料夾的 mcp.json（程式開著時寫入：連接埠＋MCP 權杖）→ 轉給程式 →
程式畫面執行（字幕動態特效、註解動畫、索引、測驗、匯出），並且「即時在畫面上播放」給使用者看。
程式沒開會自動打開（使用者要登入一次）。只用 Python 標準函式庫。
"""
import base64
import json
import os
import subprocess
import sys
import time
import urllib.request

from . import APP_NAME, APP_VERSION
from .settings import data_dir, program_dir

PROTOCOL = "2025-06-18"


def _p(desc, **props):
    return {"type": "object", "properties": props, "additionalProperties": False, "description": desc}


S = lambda d, **k: dict(type="string", description=d, **k)
N = lambda d, **k: dict(type="number", description=d, **k)
B = lambda d: dict(type="boolean", description=d)
O = lambda d: dict(type="object", description=d)
A = lambda d, it: dict(type="array", description=d, items=it)

TOOLS = [
    ("app_status", "查看簡報與螢幕錄影是否開著、誰登入、畫面是否連線。其他工具不能用時先呼叫這個。", _p("")),
    ("list_projects", "列出教材（id、名稱、種類、長度、段落數）。", _p("")),
    ("open_project", "在程式畫面打開一份教材（之後的工具都作用在這份教材），回傳摘要。", dict(_p("", id=N("教材 id")), required=["id"])),
    ("get_project", "取得目前教材的內容：索引（段落）、註解、局部放大、測驗、字幕（每一句的時間與文字）、講師影像與游標設定、投影片標題與備忘稿。",
     _p("", max_lines=N("字幕最多回傳幾句，預設 300"))),
    ("transcribe", "語音轉字幕：用本機免費模型辨識講解的聲音，產生每個字都有時間的字幕（之後套動態特效時字會照講話速度出現）。可給正確講稿對齊。背景執行，用 transcribe_status 查進度，完成後自動放進教材。",
     _p("", model=S("base 快速／small 標準／medium 精準／large-v3-turbo 最精準", enum=["base", "small", "medium", "large-v3-turbo"]),
        script=S("正確講稿（每行一句，可省略）"))),
    ("transcribe_status", "查語音轉字幕的進度。", dict(_p("", job=S("transcribe 回傳的工作代號")), required=["job"])),
    ("set_subtitles", "放入字幕（取代或加在後面）：[{start, end, text}]，時間單位秒（教材時間軸）。",
     dict(_p("", lines=A("字幕", {"type": "object", "properties": {"start": N("開始秒"), "end": N("結束秒"), "text": S("文字")}, "required": ["start", "end", "text"]}),
             append=B("加在原本的字幕後面（預設 false＝取代）")), required=["lines"])),
    ("edit_subtitle", "修改或刪除一句字幕（id 從 get_project 取得）。", dict(_p("", id=S("字幕 id"), text=S("新文字"), start=N("開始秒"), end=N("結束秒"), delete=B("刪除這句")), required=["id"])),
    ("list_effects", "列出所有字幕動態特效函數（中文名稱、分類、說明、參數與預設值），也包含使用者自訂特效。", _p("", category=S("分類（可省略）"))),
    ("set_subtitle_effect", "用函數名稱套用字幕動態特效（例如「打字機」「淡入浮現」「依序飛入」「KTV掃光」「彈跳」），畫面會立刻播放給使用者看。effect 給空字串＝一般字幕。",
     dict(_p("", effect=S("特效函數名稱，見 list_effects"), params=O("參數，例如 {\"間隔\": 60, \"唱過顏色\": \"#ffcc00\"}")), required=["effect"])),
    ("set_subtitle_style", "修改字幕樣式。", _p("", size=N("大小：40 小、56 中、72 大、90 特大"), color=S("文字顏色 #RRGGBB 或中文顏色"), outline_color=S("外框顏色"),
                                                box=B("黑底"), bold=B("粗體"), position=S("bottom 下方／top 上方／middle 中間"))),
    ("add_index", "在某個時間加一個索引（段落），標題會出現在網頁播放器的目錄。", dict(_p("", time=N("秒"), title=S("標題"), level=N("層級 0～2")), required=["time", "title"])),
    ("edit_index", "修改或刪除索引（id 從 get_project 取得）。", dict(_p("", id=S("索引 id"), title=S("標題"), time=N("秒"), level=N("層級"), delete=B("刪除")), required=["id"])),
    ("add_note", "在畫面上加註解（含出現／消失動畫），畫面會播放給使用者看。位置與大小可以給 0～1 的比例或像素。",
     dict(_p("", type=S("text 文字方塊、callout 對話框、rect 框線、round 圓角框、ellipse 圓圈、arrow 箭頭、line 直線、highlight 螢光標示、spot 聚光燈、mosaic 馬賽克、triangle、diamond、step 步驟編號",
                     enum=["text", "callout", "rect", "round", "ellipse", "arrow", "line", "highlight", "spot", "mosaic", "triangle", "diamond", "step"]),
             start=N("出現秒"), end=N("消失秒"), x=N("左（箭頭＝起點）"), y=N("上"), w=N("寬（箭頭＝到終點的位移）"), h=N("高"), text=S("文字"), color=S("文字顏色"), fill=S("填滿顏色"),
             stroke=S("線條顏色"), size=N("字級（像素）"), anim_in=S("出現動畫：fade、zoom、fly-left、fly-right、fly-top、fly-bottom 或空字串"),
             anim_out=S("消失動畫：fade、zoom、fly-left…或空字串")), required=["type", "start"])),
    ("remove_note", "刪除註解。", dict(_p("", id=S("註解 id")), required=["id"])),
    ("add_zoom", "局部放大：把畫面某個範圍平滑拉近（start～end 秒），位置大小可給比例或像素。", dict(_p("", start=N("開始秒"), end=N("結束秒"), x=N("左"), y=N("上"), w=N("寬"), h=N("高"), ease=N("拉近花幾秒")), required=["start", "end", "x", "y", "w", "h"])),
    ("add_quiz", "加測驗題：播放到這個時間會暫停作答（網頁播放器與 SCORM 會記分）。", dict(_p("", time=N("秒"), question=S("題目"), options=A("選項（2～6 個）", {"type": "string"}),
                                                                                            answer=A("正確答案的序號（從 0 開始）", {"type": "number"}), multiple=B("多選題"), explain=S("解說"), skippable=B("可以略過")),
                                                                     required=["time", "question", "options", "answer"])),
    ("set_camera", "講師影像（子母畫面）設定。", _p("", show=B("顯示"), position=S("br 右下／bl 左下／tr 右上／tl 左上"), shape=S("rect 或 circle"), size=N("寬度佔畫面比例 0.1～0.5"))),
    ("set_cursor", "游標效果。", _p("", halo=B("黃色光圈"), click=B("點擊波紋"), big=B("大游標"))),
    ("cut_range", "刪除時間軸上的一段（start～end 秒），影片、註解、字幕、索引一起調整。", dict(_p("", start=N("開始秒"), end=N("結束秒")), required=["start", "end"])),
    ("play", "在程式畫面播放教材（從某秒開始），讓使用者直接看到效果。", _p("", start=N("開始秒數"), end=N("結束秒數（可省略）"))),
    ("preview_frame", "擷取某一秒的教材畫面（PNG，含註解、講師影像與字幕特效）。", _p("", time=N("秒數"))),
    ("export", "匯出教材：mp4、html（網頁播放器）、scorm（學習平台）、mp3（每段一個）。背景執行，用 export_status 查進度。",
     _p("", format=S("mp4／html／scorm／mp3", enum=["mp4", "html", "scorm", "mp3"]), size=S("例如 1920x1080、1280x720"), quality=S("high／mid／small"),
        subtitles=S("burn 燒進影片／toggle 網頁可開關／none", enum=["burn", "toggle", "none"]), camera=S("hide 不要講師影像，或 br／bl／tr／tl"), folder=S("資料夾（可省略）"))),
    ("export_status", "查匯出進度。", dict(_p("", job=S("export 回傳的工作代號")), required=["job"])),
    ("send_presentation", "（不需要畫面）把電腦上的 PowerPoint／PDF 送到程式的收件匣，程式會問使用者要不要開始簡報錄影。", dict(_p("", path=S("檔案完整路徑"), title=S("標題（可省略）")), required=["path"])),
]


def _info():
    try:
        with open(os.path.join(data_dir(), "mcp.json"), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def _alive(info):
    try:
        r = urllib.request.urlopen("http://127.0.0.1:%d/api/state?k=%s" % (info["port"], info["key"]), timeout=3)
        return r.status == 200
    except Exception:
        return False


def _launch():
    """程式沒開：打開它（安裝版是旁邊的 ZMSScreenCam.exe；開發時用 python main.py）。"""
    if getattr(sys, "frozen", False):
        exe = os.path.join(program_dir(), "ZMSScreenCam.exe" if os.name == "nt" else "ZMSScreenCam")
        if sys.platform == "darwin" and not os.path.isfile(exe):
            subprocess.Popen(["open", "-a", "ZMSScreenCam"])
            return
        cmd = [exe]
    else:
        cmd = [sys.executable, os.path.join(program_dir(), "main.py")]
    flags = 0x00000008 | 0x00000200 if os.name == "nt" else 0      # DETACHED_PROCESS | NEW_PROCESS_GROUP
    subprocess.Popen(cmd, cwd=program_dir(), creationflags=flags, stdin=subprocess.DEVNULL,
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, close_fds=True)


def _connect(wait=60):
    info = _info()
    if info and _alive(info):
        return info
    _launch()
    t = time.time()
    while time.time() - t < wait:
        time.sleep(1)
        info = _info()
        if info and _alive(info):
            return info
    raise RuntimeError("無法打開「%s」，請手動打開程式後再試一次" % APP_NAME)


def call_app(tool, args):
    info = _connect()
    req = urllib.request.Request("http://127.0.0.1:%d/mcp/call" % info["port"],
                                 data=json.dumps({"tool": tool, "args": args}).encode("utf-8"),
                                 headers={"Content-Type": "application/json", "X-MCP-Token": info["token"]})
    with urllib.request.urlopen(req, timeout=240) as r:
        j = json.loads(r.read().decode("utf-8"))
    if not j.get("ok"):
        raise RuntimeError(j.get("error") or "失敗")
    return j.get("data")


def _result(data):
    if isinstance(data, dict) and data.get("__image__"):
        p = data.pop("__image__")
        with open(p, "rb") as f:
            b64 = base64.b64encode(f.read()).decode()
        try:
            os.remove(p)
        except OSError:
            pass
        return {"content": [{"type": "image", "data": b64, "mimeType": "image/png"},
                            {"type": "text", "text": json.dumps(data, ensure_ascii=False)}]}
    return {"content": [{"type": "text", "text": json.dumps(data, ensure_ascii=False, indent=1)}]}


def handle(msg):
    m, mid, params = msg.get("method"), msg.get("id"), msg.get("params") or {}
    if m == "initialize":
        return {"protocolVersion": params.get("protocolVersion") or PROTOCOL,
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": "zms-screencam", "title": APP_NAME, "version": APP_VERSION},
                "instructions": "資料助秘簡報與螢幕錄影（類似 EverCam／PowerCam 的教材錄影軟體）：教材＝錄影片段接成的時間軸＋索引＋註解＋測驗＋字幕。"
                                "流程：app_status → list_projects → open_project → get_project → transcribe（語音轉字幕）→ list_effects → set_subtitle_effect"
                                "（字幕動畫，畫面會即時播放）→ add_index／add_note／add_zoom／add_quiz → preview_frame 看效果 → export。時間單位都是秒。所有文字請用繁體中文。"}
    if m == "tools/list":
        return {"tools": [{"name": n, "description": d, "inputSchema": {k: v for k, v in s.items() if k != "description"}}
                          for n, d, s in TOOLS]}
    if m == "tools/call":
        name = params.get("name")
        if name not in {t[0] for t in TOOLS}:
            return {"content": [{"type": "text", "text": "沒有這個工具：%s" % name}], "isError": True}
        try:
            return _result(call_app(name, params.get("arguments") or {}))
        except Exception as e:
            return {"content": [{"type": "text", "text": str(e)}], "isError": True}
    if m == "ping":
        return {}
    if mid is not None:
        raise KeyError(m)
    return None


def main():
    stdin = sys.stdin.buffer
    out = sys.stdout.buffer
    for line in stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line.decode("utf-8"))
        except ValueError:
            continue
        mid = msg.get("id")
        try:
            res = handle(msg)
            if mid is None:
                continue
            resp = {"jsonrpc": "2.0", "id": mid, "result": res}
        except KeyError as e:
            resp = {"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": "Method not found: %s" % e}}
        except Exception as e:
            resp = {"jsonrpc": "2.0", "id": mid, "error": {"code": -32603, "message": str(e)}}
        out.write((json.dumps(resp, ensure_ascii=False) + "\n").encode("utf-8"))
        out.flush()


if __name__ == "__main__":
    main()
