"""投影片轉圖片：PowerPoint（.pptx/.ppt/.pps/.odp）、PDF、圖片 → 一張張 PNG＋標題＋備忘稿。

* Windows 有 Microsoft PowerPoint：用 COM 直接匯出每張投影片 PNG（最準，動畫外的版面完全一樣）
* 沒有 PowerPoint：LibreOffice 轉 PDF，再交給畫面用 pdf.js 轉圖
* PDF：交給畫面用 pdf.js 轉圖
* 標題與備忘稿：.pptx 用 python-pptx 讀（不需要 Office），備忘稿可以拿來當講稿字幕
"""
import os
import shutil
import subprocess
import sys

from .core import BizError

PPT_EXT = {".pptx", ".ppt", ".pps", ".ppsx", ".pptm", ".odp"}
IMG_EXT = {".png", ".jpg", ".jpeg", ".bmp", ".gif", ".webp"}
NO_WINDOW = 0x08000000 if os.name == "nt" else 0
EXPORT_W = 1920


def convert(path, work):
    ext = os.path.splitext(path)[1].lower()
    if ext in IMG_EXT:
        return {"slides": [{"img": path, "title": os.path.splitext(os.path.basename(path))[0]}], "method": "image"}
    if ext == ".pdf":
        return {"pdf": path, "slides": [], "method": "pdf"}
    if ext not in PPT_EXT:
        raise BizError("不支援的檔案格式：%s（可以用 PowerPoint、PDF 或圖片）" % ext)
    texts = read_texts(path) if ext in (".pptx", ".ppsx", ".pptm") else []
    if os.name == "nt":
        try:
            imgs, com_texts = _powerpoint_com(path, work)
            texts = texts or com_texts
            return {"slides": [dict(img=p, **(texts[i] if i < len(texts) else {})) for i, p in enumerate(imgs)],
                    "method": "powerpoint"}
        except Exception as e:                      # 沒有 PowerPoint 或開檔失敗 → LibreOffice
            print("PowerPoint COM 失敗：", e, file=sys.stderr)
    lo = find_soffice()
    if lo:
        pdf = _soffice_pdf(lo, path, work)
        return {"pdf": pdf, "slides": [dict(t) for t in texts], "method": "libreoffice"}
    raise BizError("這台電腦沒有可以使用的 Microsoft PowerPoint，也沒有安裝免費的 LibreOffice，無法轉換「%s」。"
                   "也可以先在 PowerPoint 裡「另存成 PDF」再匯入 PDF。" % os.path.basename(path))


def read_texts(path):
    """每張投影片的標題與備忘稿（python-pptx，不需要 Office）。"""
    try:
        from pptx import Presentation
    except ImportError:
        return []
    out = []
    try:
        prs = Presentation(path)
    except Exception:
        return []
    for sl in prs.slides:
        title = ""
        try:
            if sl.shapes.title is not None and sl.shapes.title.has_text_frame:
                title = sl.shapes.title.text_frame.text
        except Exception:
            pass
        if not title:
            for sh in sl.shapes:
                if getattr(sh, "has_text_frame", False) and sh.text_frame.text.strip():
                    title = sh.text_frame.text.strip().splitlines()[0]
                    break
        notes = ""
        try:
            if sl.has_notes_slide:
                notes = sl.notes_slide.notes_text_frame.text
        except Exception:
            pass
        out.append({"title": " ".join(title.split())[:120], "notes": notes.strip()})
    return out


def _powerpoint_com(path, work):
    import pythoncom
    import win32com.client
    pythoncom.CoInitialize()
    app = pres = None
    try:
        app = win32com.client.DispatchEx("PowerPoint.Application")
        # ReadOnly=1, Untitled=0, WithWindow=0（不跳出 PowerPoint 視窗）
        pres = app.Presentations.Open(os.path.abspath(path), 1, 0, 0)
        sw, sh = float(pres.PageSetup.SlideWidth), float(pres.PageSetup.SlideHeight)
        w = EXPORT_W
        h = int(round(w * sh / sw / 2)) * 2
        imgs, texts = [], []
        for i in range(1, pres.Slides.Count + 1):
            sl = pres.Slides(i)
            out = os.path.join(work, "slide-%03d.png" % i)
            sl.Export(out, "PNG", w, h)
            imgs.append(out)
            title = notes = ""
            try:
                if sl.Shapes.HasTitle:
                    title = sl.Shapes.Title.TextFrame.TextRange.Text
            except Exception:
                pass
            try:
                for k in range(1, sl.NotesPage.Shapes.Count + 1):
                    shp = sl.NotesPage.Shapes(k)
                    if shp.PlaceholderFormat.Type == 2 and shp.HasTextFrame:     # ppPlaceholderBody＝備忘稿
                        notes = shp.TextFrame.TextRange.Text
            except Exception:
                pass
            texts.append({"title": " ".join((title or "").split())[:120], "notes": (notes or "").replace("\r", "\n").strip()})
        return imgs, texts
    finally:
        try:
            if pres:
                pres.Close()
        except Exception:
            pass
        try:
            if app and app.Presentations.Count == 0:
                app.Quit()
        except Exception:
            pass
        pythoncom.CoUninitialize()


def find_soffice():
    for c in (r"C:\Program Files\LibreOffice\program\soffice.exe", r"C:\Program Files (x86)\LibreOffice\program\soffice.exe",
              "/Applications/LibreOffice.app/Contents/MacOS/soffice"):
        if os.path.isfile(c):
            return c
    return shutil.which("soffice") or shutil.which("libreoffice")


def _soffice_pdf(lo, path, work):
    r = subprocess.run([lo, "--headless", "--convert-to", "pdf", "--outdir", work, path], capture_output=True,
                       creationflags=NO_WINDOW, timeout=300)
    pdf = os.path.join(work, os.path.splitext(os.path.basename(path))[0] + ".pdf")
    if r.returncode or not os.path.isfile(pdf):
        raise BizError("LibreOffice 轉檔失敗：" + r.stderr.decode("utf-8", "replace")[-300:])
    return pdf
