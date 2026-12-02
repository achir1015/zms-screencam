# EverCam 10（evercam-setup-v10.0.260923.exe）內定功能清單

> 用途：只做「功能盤點」，作為資料助秘簡報與螢幕錄影的設計參考。**不複製** EverCam 的程式碼、圖片、版型或文字；所有功能用自己的程式重新實作。

## 拆解方法

| 項目 | 結果 |
|---|---|
| 安裝檔 | 30.6 MB，sha256 `37a360c5…f00c00`，REA `inspect_pe_resources`：32 位元 PE，8 個圖示＋對話框資源 |
| 打包格式 | NSIS（`Nullsoft.NSIS.exehead`），solid LZMA（dict 8MB），REA 不支援解 NSIS → 自寫唯讀腳本解壓，**未執行安裝檔** |
| 內容 | 757 個檔案、解壓後 95.6 MB |
| 主程式 | `EverCam_10.exe`（主工具列）、`fseditor.exe`（編輯器）、`fsAdvEditor.exe`（音軌編輯）、`fsPreviewer.exe`、`fsThemeEditor.exe`（布景主題）、`fsTool.exe`、`fsECT.exe`（專案加密 fsLock）、`fsFmtCvt.exe`（專案升級） |
| PowerPoint 增益集 | `EverCam_v10_x86/x64.dll`（COM `PowerCamPPT_v10.Connect`），功能區 customUI：錄影、編輯、上傳、壓縮、預覽 |
| 註解引擎 | `NoteEditEngine.dll`（.NET＋Newtonsoft.Json） |
| 影音 | FFmpeg 4.2（avcodec-58 等）、LAME mp3、ImageMagick 6.4、FreeImage |
| 網頁播放器 | 內建 HTML5 播放器（索引、測驗 quiz、字幕、SyntaxHighlighter），bootstrap 3 |
| 介面文字 | `cht/chs/en` 三套 XML，48 個視窗，原始資料在 `raw/evercam-ui-zhTW.xml`、整理在 `raw/ui-frames.txt` |
| 專案格式 | `.ecm`（內含 project.fsp、media.fs），範本見 `raw/project-template.xml`：摘要、錄影參數（Opus 64k 48kHz、畫面 xvid）、版型、講師照片、背景音樂、游標設定（顯示游標／真實游標／黃色背景／點擊紅框）、上傳伺服器、索引（OL 大綱） |

## 功能地圖（依視窗）

### 1. 主工具列（frmMainBar）
- 專案：新增／開啟／另存／設定存檔路徑／儲存／摘要資訊（標題、作者、主管、公司、關鍵字、類別、註解）／開啟專案資料夾
- 編輯講解、音軌編輯、上傳、進階壓縮、預覽
- 設定：錄影範圍、錄影游標、影音裝置、同步上傳、網頁版面、背景音樂
- 匯出：MP4、WMV、Flash、EverCam7/9、MP3（每段一檔）、SCORM 1.2、ZIP、移除講師影像的專案、變更解析度、YouTube 上傳、設計布景主題
- 錄影中：開始／停止錄影、錄音設定、Webcam 設定、錄影範圍、**白板**、**畫筆**、**分段落**
- 熱鍵：F9 切段、F10 繪圖、F11 白板、F12 開始／結束錄影；錄影時工具列自動隱藏（滑鼠移到上方再出現）
- 檔案大小上限警告、慢速磁碟（隨身碟／網路磁碟）警告

### 2. PowerPoint 簡報錄影（frmPPT＋增益集）
- PowerPoint 功能區按「錄影」→ 播放投影片並同步錄影；每張投影片自動建立索引（標題＝投影片標題）
- 選擇要錄影的投影片、長寬比與螢幕不符時「只錄投影片範圍」
- 按 Esc 結束簡報＝結束錄影；再按錄影會**接在後面續錄**
- 設定：錄影時啟動畫筆模式、顯示錄影時間、快速換頁不記標題、簡報開始時自動錄影

### 3. 錄影範圍與螢幕（frmAreaSetting／frmSelectMonitor／frmChangeRes）
- 全螢幕／區域（X、Y、寬、高，4 的倍數）／視窗錄影；多螢幕選擇（最多 6 個）
- 解析度過高提醒、與上次解析度不同提醒

### 4. 影音裝置與錄影品質（frmDevice／frmConfig）
- 錄影裝置（Webcam）、錄音裝置、**錄系統聲音**、音量、靜音模式、低音量偵測、降噪（無／低／中／高／強）
- 講師影像：分開錄影或錄進畫面、矩形／圓形、四個角落位置、縮小、講師照片（無攝影機時）
- 影格速率 30/20/10/4/1 fps、聲音品質三級、關鍵影格、頻寬預設（數位教材／視訊會議／會議記錄／自訂）

### 5. 游標（frmCursorConfig／frmCursorSetting）
- 大游標、半透明光源（黃色背景）、點擊效果（紅框）、更換游標圖示；**滑鼠分開錄影**（播放／匯出時才畫上去）

### 6. 編輯器（frmEditor＋NoteEditor）
- 段落（索引）：刪除、分割、向上合併、編輯標題、上移／下移、縮排（大綱層級）、設定縮圖、設定音量、連續播放、跳到下一個「有變動的畫面」
- 剪裁影片：設定刪除起點／終點、刪除區間
- 插入：**註解**（文字方塊、直線、箭頭、矩形、圓角矩形、橢圓、三角形、菱形、五邊形、六邊形、平行四邊形、梯形、曲線、對話框、**馬賽克**、圖片、局部放大）、**測驗**（單選／多選、解說、可略過、出現時間與位置）、**字幕**（大／中／小、黑底／加框、白／黃／黑）、影片、網頁、檔案附件
- 註解格式：填滿（實心／漸層）、線條（虛線、箭頭樣式）、陰影、文字外框、透明度、群組、圖層順序
- 動畫：出現、消失、淡入、淡出、飛入／飛出（四方向）、放大、縮小；速度 0.5～5 秒；出現期間暫停播放
- 講師影像物件化、影片**去背（色鍵）**
- 匯入／匯出講解（專案之間搬段落）、匯入輔助索引（依關鍵字過濾）
- 布景主題（frmThemeEditor）：可存成主題重複套用

### 7. 音軌編輯器（frmAdvEditor／frmRecAudio）
- 重新錄音（旁白）、匯入聲音、聲音放大／減小、切割、移除、波形縮放

### 8. 其他工具
- fsMaker（frmPowerCamMaker／frmWizard）：投影片＋影音檔 → 建立教材（沒有錄影也能做）
- fsPacker（frmPacker）：多份教材打包成課程（目錄、縮排、排序）
- fsLock（frmECT）：專案加密／解密
- 進階壓縮、專案升級、背景音樂（mid/mp3/wma、音量、重複）、網頁版型（logo、播放游標）
- 上傳：SCIP2 協定網站、YouTube（標題、關鍵字、說明、公開／私人）、錄影時同步上傳
- 新版本通知、試用／註冊（本專案不需要）

## 資料助秘版的對應做法

| EverCam | 資料助秘簡報與螢幕錄影 |
|---|---|
| PowerPoint 增益集＋COM 錄影 | 內建「簡報錄影」：PPTX／PDF 轉投影片圖片（PowerPoint COM／LibreOffice／pdf.js），自己的放映畫面錄影；每張投影片自動建索引；**手機、線上版也能用** |
| fsd.exe 螢幕錄影 | WebView2／瀏覽器 getDisplayMedia＋攝影機＋麥克風 合成；電腦版另記錄游標軌跡與點擊（滑鼠分開錄影） |
| 畫筆、白板（F10／F11） | 錄影中按 F10／F11 開全螢幕畫筆／白板層（被一起錄進去） |
| NoteEditor 註解 | 自寫註解編輯（canvas），動畫同 EverCam 的 9 種＋更多 |
| 字幕 | 重用「歌詞字幕編輯」的 ASS 字幕＋30 種動態特效引擎，**可用 MCP 由 Claude 下指令加字幕與動畫**；語音轉字幕（faster-whisper） |
| .ecm 專案 | MariaDB 專案＋素材資料夾（同其他資料助秘），可匯出／匯入 `.zsc` 專案包 |
| 匯出 MP4／MP3／SCORM／ZIP 網頁 | FFmpeg 合成 MP4（講師影像位置、解析度、品質）、每段 MP3、SCORM 1.2、HTML5 網頁播放器（索引、測驗、字幕） |
| fsPacker | 課程打包（多專案＋目錄） |
| 加入文件office彙整 | DataPowerPoint 按「錄製簡報」→ 送到本程式收件匣直接開始簡報錄影 |
