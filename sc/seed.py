"""第一次使用的預設資料：權限功能與角色。"""

# 權限功能：(代號, 名稱, 說明)；等級 0 無、1 查詢、2 維護
FUNCS = [
    ("REC", "錄影", "等級 1 可開啟、播放自己的教材；等級 2 可新增專案、螢幕錄影、簡報錄影、續錄、刪除"),
    ("EDIT", "編輯教材", "等級 1 可預覽；等級 2 可剪接、分段、索引、註解、測驗、字幕與特效、音軌、背景音樂"),
    ("OUT", "匯出", "匯出 MP4、網頁播放器、SCORM、MP3、專案包、字幕檔"),
    ("SHARE", "共用教材", "等級 1 可開啟別人分享的教材；等級 2 可修改、刪除別人分享的教材"),
    ("SYS", "系統管理", "使用者與權限、公司設定、備份還原、版本更新、操作紀錄、MCP 連線設定"),
]
FUNC_NAMES = {f[0]: f[1] for f in FUNCS}
LEVEL_NAMES = {0: "無", 1: "查詢", 2: "維護"}


def _r(**kw):
    return {f[0]: kw.get(f[0], 0) for f in FUNCS}


ROLES = {
    "系統管理員": {f[0]: 2 for f in FUNCS},
    "講師": _r(REC=2, EDIT=2, OUT=2, SHARE=1),
    "助教／剪輯": _r(REC=1, EDIT=2, OUT=2, SHARE=2),
    "學員／觀看者": _r(REC=1, SHARE=1),
}


def seed_all(db, first=False):
    """每次開啟都會補上缺的參考資料（INSERT IGNORE，不覆蓋使用者修改過的內容）。"""
    db.exec("INSERT IGNORE INTO sys_company (id, name) VALUES (1, '')")
