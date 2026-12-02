# -*- mode: python ; coding: utf-8 -*-
# 資料助秘簡報與螢幕錄影：兩個執行檔共用一個資料夾
#   ZMSScreenCam.exe     — 視窗程式
#   ZMSScreenCamMCP.exe  — MCP 伺服器（主控台程式，給 Claude 等 AI 助理用 stdio 連線）
# 建置：python tools\build_windows.py
import importlib.util
import sys
from PyInstaller.utils.hooks import collect_all, collect_data_files

MAC = sys.platform == 'darwin'

datas = [('web', 'web')]
binaries = []
hiddenimports = ['pymysql', 'certifi', 'opencc', 'faster_whisper', 'ctranslate2', 'tokenizers', 'huggingface_hub', 'numpy', 'PIL', 'sc.slideconv', 'sc.compose', 'sc.native_win', 'pptx', 'lxml', 'win32com', 'win32com.client', 'pythoncom', 'pywintypes']
for pkg in ('webview', 'clr_loader', 'pythonnet', 'faster_whisper', 'ctranslate2', 'onnxruntime', 'av', 'tokenizers', 'opencc', 'pptx'):
    if importlib.util.find_spec(pkg) is None:          # Intel Mac 沒有 onnxruntime、av；Mac 不需要 pythonnet
        continue
    d, b, h = collect_all(pkg)
    datas += d; binaries += b; hiddenimports += h
datas += collect_data_files('certifi')
EXCL = ['tkinter', 'test', 'qrcode', 'torch', 'matplotlib', 'IPython', 'jupyter', 'edge_tts']

a = Analysis(['main.py'], pathex=[], binaries=binaries, datas=datas, hiddenimports=hiddenimports,
             hookspath=[], hooksconfig={}, runtime_hooks=[], excludes=EXCL, noarchive=False, optimize=0)
WINOPT = {} if MAC else dict(version='build/version.txt', icon=['packaging/icon.ico'])
pyz = PYZ(a.pure)
exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name='ZMSScreenCam', debug=False, bootloader_ignore_signals=False,
          strip=False, upx=False, console=False, disable_windowed_traceback=False, argv_emulation=False, target_arch=None,
          codesign_identity=None, entitlements_file=None, **WINOPT)

m = Analysis(['mcp_main.py'], pathex=[], binaries=[], datas=[], hiddenimports=[], hookspath=[], hooksconfig={},
             runtime_hooks=[], excludes=EXCL + ['webview', 'numpy', 'faster_whisper', 'pymysql', 'PIL', 'pptx', 'win32com'], noarchive=False, optimize=0)
mpyz = PYZ(m.pure)
mexe = EXE(mpyz, m.scripts, [], exclude_binaries=True, name='ZMSScreenCamMCP', debug=False, bootloader_ignore_signals=False,
           strip=False, upx=False, console=True, disable_windowed_traceback=False, argv_emulation=False, target_arch=None,
           codesign_identity=None, entitlements_file=None, **WINOPT)

coll = COLLECT(exe, a.binaries, a.datas, mexe, m.binaries, m.datas, strip=False, upx=False, upx_exclude=[], name='ZMSScreenCam')

if MAC:
    app = BUNDLE(coll, name='ZMSScreenCam.app', icon='build-mac/icon.icns', bundle_identifier='com.achir.zmsscreencam')
