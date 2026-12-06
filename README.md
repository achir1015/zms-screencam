# 資料助秘簡報與螢幕錄影 https://achir1015.github.io/zms-screencam/

<img width="800" height="491" alt="image" src="https://github.com/user-attachments/assets/78fc14d7-8211-4d00-b3a3-22867ecb2ac1" />
<img width="1919" height="1079" alt="image" src="https://github.com/user-attachments/assets/76eac518-8d45-4b26-b681-eaac78ef01bc" />

說明

https://github.com/user-attachments/assets/c1961618-6564-4bb7-9b72-e8fe81aa6b51


簡報錄影、螢幕錄影、剪接、索引、註解、測驗、字幕動態特效，一次做好數位教材；匯出 MP4、網頁播放器、SCORM 1.2、MP3。
功能參考台灣數位學習科技的 EverCam（PowerCam）教材錄影軟體重新設計（功能盤點見 [docs/reverse/EverCam內定功能清單.md](docs/reverse/EverCam內定功能清單.md)），程式全部自行撰寫。

開發：吳玉柱 先生 與 Claude AI Opus 5.5

## 主要功能

| 類別 | 功能 |
|---|---|
| 錄影 | 螢幕錄影（整個螢幕／視窗／框選範圍）、講師影像分開錄、麥克風＋電腦聲音、游標軌跡；熱鍵 F9 分段、F10 畫筆、F11 白板、F12 結束、Ctrl＋F12 暫停；浮動工具列 |
| 簡報錄影 | PowerPoint／PDF／圖片轉投影片，全螢幕放映邊講邊錄；畫筆、螢光筆、雷射筆、橡皮擦、白板；備忘稿只有自己看得到；每換一張自動建立索引；續錄接在後面 |
| 編輯 | 多段時間軸、切開、刪除區間、索引（段落）縮排與整段搬移、14 種註解（文字、對話框、框線、箭頭、螢光、聚光燈、馬賽克、圖片、步驟編號…）與出現／消失動畫、局部放大、測驗題、背景音樂、附件、講師影像位置／圓形／綠幕去背、游標光圈／點擊波紋／大游標 |
| 字幕 | 本機免費語音轉字幕（faster-whisper，逐字時間，可貼講稿或用投影片備忘稿對齊）、30 多種字幕動態特效（打字機、淡入浮現、依序飛入、KTV 掃光…，與「資料助秘歌詞字幕編輯」同一套特效函數） |
| 匯出 | MP4、網頁播放器（目錄、測驗、可開關字幕、附件）、SCORM 1.2（完成狀態與分數）、每段一個 MP3、SRT／VTT |
| AI 助理（MCP） | Claude 等 AI 助理用函數名稱操作：語音轉字幕、套用字幕特效、加索引、註解、放大、測驗、剪接、截圖預覽、匯出（25 個工具） |
| 整合 | 「資料助秘文件office彙整」的簡報可直接「錄製簡報」送過來 |
| 系統 | MariaDB、使用者與權限（錄影／編輯／匯出／共用／系統管理）、操作紀錄、備份還原、程式內更新、真人語音動態教學 |

## 開發

```
py -3.12 -m venv .venv
.venv\Scripts\python -m pip install pywebview==6.2.1 pymysql certifi faster-whisper opencc-python-reimplemented pillow numpy pywin32 python-pptx pyinstaller
.venv\Scripts\python main.py            # 桌面版
.venv\Scripts\python main.py --web 8760 # 只開伺服器，瀏覽器開 http://127.0.0.1:8760/?k=dev
.venv\Scripts\python tests\compose_test.py
.venv\Scripts\python tools\build_windows.py   # 安裝檔 dist-installer\ZMSScreenCam-Setup-<版本>.exe
```

`packaging/mariadb`、`packaging/ffmpeg` 不進 git（從其他資料助秘專案複製）。

## 授權

程式碼 MIT。內附 JASSUB（libass，MIT／ISC）、pdf.js（Apache-2.0）、Noto Sans TC（OFL）。虛擬背景用 MediaPipe Tasks Vision 與 selfie_segmenter 模型；Mac 電腦改用 TensorFlow.js（WebGL）跑 MediaPipe 人像去背 TF.js 模型（皆 Apache-2.0，在本機執行、不上傳）；背景照片取自 Wikimedia Commons（CC0／公共領域，見 web/assets/vbg/credits.json）。
