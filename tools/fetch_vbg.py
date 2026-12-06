"""虛擬背景要用的檔案：
- MediaPipe Tasks Vision（Apache-2.0）的程式與 WebAssembly → web/lib/mediapipe/
- 人像去背模型 selfie_segmenter（Apache-2.0）→ web/lib/mediapipe/selfie_segmenter.tflite
- Mac 電腦用（Mac 的 WebKit 執行 MediaPipe 的 WebAssembly 會當機）：TensorFlow.js（Apache-2.0）＋MediaPipe 人像去背 TF.js 模型（Apache-2.0）→ web/lib/tfjs/
- 背景照片：從「資料助秘歌詞字幕編輯」的台灣圖庫挑 CC0／公共領域的 4 張 → web/assets/vbg/
已存在的檔案略過。用法：python tools/fetch_vbg.py（需要網路）
"""
import json
import os
import shutil
import urllib.request

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LIB = os.path.join(HERE, "web", "lib", "mediapipe")
VBG = os.path.join(HERE, "web", "assets", "vbg")
VER = "1.3.0"
CDN = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@%s/" % VER
FILES = ["vision_bundle.mjs", "wasm/vision_wasm_internal.js", "wasm/vision_wasm_internal.wasm",
         "LICENSE"]
MODEL = "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite"
TFJS = os.path.join(HERE, "web", "lib", "tfjs")
TFJS_LIB = "https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js"
TFJS_MODEL = "https://www.kaggle.com/models/mediapipe/selfie-segmentation/TfJs/general/1/%s?tfjs-format=file"
GALLERY = r"E:\歌詞字幕編輯工具\zms-lyrics\web\assets\gallery\taiwan"
PHOTOS = ["tw11", "tw12", "tw22", "tw33"]          # 龜山島、太平山、路思義教堂、故宮南院（CC0／公共領域）
UA = {"User-Agent": "zms-screencam-build/1.0"}


def get(url, dst):
    if os.path.isfile(dst) and os.path.getsize(dst) > 0:
        return
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
        data = r.read()
    with open(dst, "wb") as f:
        f.write(data)
    print("ok", os.path.relpath(dst, HERE), len(data))


def main():
    for f in FILES:
        get(CDN + f, os.path.join(LIB, f))
    get(MODEL, os.path.join(LIB, "selfie_segmenter.tflite"))
    get(TFJS_LIB, os.path.join(TFJS, "tf.min.js"))
    get(TFJS_MODEL % "model.json", os.path.join(TFJS, "model", "model.json"))
    m = json.load(open(os.path.join(TFJS, "model", "model.json"), encoding="utf-8"))
    for g in m["weightsManifest"]:
        for pth in g["paths"]:
            get(TFJS_MODEL % pth, os.path.join(TFJS, "model", pth))
    os.makedirs(VBG, exist_ok=True)
    meta = json.load(open(os.path.join(GALLERY, "gallery.json"), encoding="utf-8"))
    items = {x["id"]: x for x in meta.get("photos") or meta.get("items") or next(v for v in meta.values() if isinstance(v, list))}
    credits = []
    from PIL import Image
    for pid in PHOTOS:
        dst = os.path.join(VBG, pid + ".jpg")
        if not os.path.isfile(dst):
            im = Image.open(os.path.join(GALLERY, pid + ".jpg")).convert("RGB")
            im.thumbnail((1280, 1280))
            im.save(dst, quality=85)
            print("ok", os.path.relpath(dst, HERE))
        x = items[pid]
        credits.append({k: x.get(k) for k in ("id", "name", "title", "artist", "license", "license_url", "source")})
    with open(os.path.join(VBG, "credits.json"), "w", encoding="utf-8") as f:
        json.dump(credits, f, ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main()
