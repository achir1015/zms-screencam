"""MCP 端到端測試：啟動 mcp_main.py（stdio），呼叫工具。需要程式開著並且畫面已登入、打開一首歌。
用法：python tests/mcp_test.py [輸出圖檔.png]
"""
import base64
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
p = subprocess.Popen([sys.executable, os.path.join(HERE, "mcp_main.py")], cwd=HERE, stdin=subprocess.PIPE, stdout=subprocess.PIPE)
n = 0


def call(method, params=None, notify=False):
    global n
    msg = {"jsonrpc": "2.0", "method": method, "params": params or {}}
    if not notify:
        n += 1
        msg["id"] = n
    p.stdin.write((json.dumps(msg, ensure_ascii=False) + "\n").encode("utf-8"))
    p.stdin.flush()
    if notify:
        return None
    return json.loads(p.stdout.readline().decode("utf-8"))


def tool(name, args=None):
    r = call("tools/call", {"name": name, "arguments": args or {}})["result"]
    return r


r = call("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "test", "version": "1"}})
print("initialize:", r["result"]["serverInfo"])
call("notifications/initialized", notify=True)
tools = call("tools/list")["result"]["tools"]
print("工具數:", len(tools))
st = tool("app_status")
print("app_status:", st["content"][0]["text"][:300])
songs = json.loads(tool("list_songs")["content"][0]["text"])
print("歌曲:", [s["name"] for s in songs])
print("open_song:", tool("open_song", {"id": songs[0]["id"]})["content"][0]["text"][:120].replace("\n", " "))
eff = json.loads(tool("list_effects")["content"][0]["text"])
print("特效數:", len(eff["effects"]), "工具數:", len(eff["tools"]))
r = tool("apply_effect", {"effect": "彈跳", "params": {"高度": 30, "唱過顏色": "粉紅"}})
print("apply_effect:", r.get("isError"), r["content"][0]["text"][:200].replace("\n", " "))
r = tool("run_function", {"command": "霓虹燈(燈管顏色=金)"})
print("run_function:", r.get("isError"), r["content"][0]["text"][:200].replace("\n", " "))
r = tool("preview_frame", {"time": 3.6, "size": "960x540"})
img = [c for c in r["content"] if c["type"] == "image"]
print("preview_frame:", r.get("isError"), "圖片" if img else r["content"][0]["text"][:300])
if img and len(sys.argv) > 1:
    open(sys.argv[1], "wb").write(base64.b64decode(img[0]["data"]))
    print("存到", sys.argv[1])
r = tool("export_subtitle", {"format": "lrc"})
print("export_subtitle:", r.get("isError"), r["content"][0]["text"][:200])
bad = tool("apply_effect", {"effect": "不存在的特效"})
print("錯誤處理:", bad.get("isError"), bad["content"][0]["text"][:80])
p.stdin.close()
p.wait(timeout=10)
