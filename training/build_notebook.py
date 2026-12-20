"""Builds notebooks/SafetyNet_Train_PPE_Model.ipynb from this folder's scripts (run after editing them)."""
import json
from pathlib import Path

HERE = Path(__file__).parent
OUT = HERE.parent / "notebooks" / "SafetyNet_Train_PPE_Model.ipynb"


def md(text):
    return {"cell_type": "markdown", "metadata": {}, "source": text.strip("\n").splitlines(keepends=True)}


def code(text):
    return {"cell_type": "code", "metadata": {}, "execution_count": None, "outputs": [], "source": text.strip("\n").splitlines(keepends=True)}


prep = (HERE / "prepare_dataset.py").read_text()
evalsrc = (HERE / "evaluate_onnx.py").read_text()
trainsrc = (HERE / "train_model.py").read_text()
cocosrc = (HERE / "fetch_coco_phones.py").read_text()

cells = [
    md("""
# SafetyNet: train the PPE detection model

This notebook trains **RF-DETR** for the six SafetyNet checks, then packs the model for the website.

The model detects: **person**, **helmet / no helmet**, **high-visibility vest / no vest**, **safety footwear / no footwear** and **mobile phone**. Helmet colour is read by the website from the helmet's pixels, so it needs no training.

**Before you start:** Runtime → Change runtime type → pick a GPU → Save. Then Runtime → **Run all**.

With Colab Pro pick **A100** (fastest) or **L4**. **T4** also works but is about 4 times slower.

| Step | What happens | Time |
|---|---|---|
| 1 | Check the GPU and install RF-DETR | 3 min |
| 2 | Download public datasets (about 14,000 images) | 15 to 25 min |
| 3 | (Optional) add your Training Lab export | 1 min |
| 4 | Merge everything into one dataset | 10 min |
| 5 | Train with augmentation (flip, brightness, blur, rotation) | A100: 5 to 7 h · L4: 10 to 14 h · T4: not recommended |
| 6 | Score the new model and the current website model on the same test images | 3 min |
| 7 | Download `safetynet-model.zip` and upload it in **Training Lab → Models** | 1 min |

Free Colab can disconnect after a few hours. Set `SAVE_TO_DRIVE = True` in Settings to keep checkpoints in Google Drive, so a restart resumes instead of starting again.

If a cell shows an error, the cells after it stop with a short message that points back to it. Fix the first red cell, then **Run all** again.
"""),
    md("## 1. Settings"),
    code("""
# Model size: "nano" (fastest in the browser), "small" (balanced, recommended), "medium" (most accurate, slower)
MODEL_SIZE = "small"
EPOCHS = 50               # more passes help small objects (phones, footwear); early stopping ends sooner if it stops improving
BATCH_SIZE = "auto"       # auto = 16 on A100, 8 on L4, 4 on T4; type a number to override (lower it on "CUDA out of memory")
MODEL_NAME = "RF-DETR PPE"  # shown on the website

# Public datasets. True = download and use it.
USE_SH17 = True           # SH17: 8,099 factory photos (person, helmet, vest, shoes). Authors allow research and education use.
USE_HARDHAT = False       # Hard Hat Workers: 5,000 photos (helmet / bare head). Off: most people in it are not boxed,
                          # which teaches the model to ignore people (lowered person accuracy in the first run).
USE_COCO_PHONES = True    # COCO 2017: photos of people holding a mobile phone. Licence CC BY 4.0.
COCO_PHONE_IMAGES = 0     # how many COCO phone photos to add (0 = all, about 4,800; more phone examples = better phone detection)

# Optional extra public datasets from Roboflow Universe (needs a free Roboflow API key).
# Check each dataset's licence on its Roboflow page before using it commercially.
USE_ROBOFLOW = False
ROBOFLOW_API_KEY = ""     # paste here only in your own copy of the notebook
ROBOFLOW_DATASETS = [
    # (workspace, project) — the latest version is downloaded in COCO format
    ("roboflow-universe-projects", "construction-site-safety"),
]

# True = keep checkpoints in Google Drive so a disconnect does not lose the work.
# If Drive asks for permission, pick the same Google account you are signed in to Colab with.
# If Drive cannot connect, the notebook carries on and saves checkpoints in this session only.
SAVE_TO_DRIVE = False
"""),
    md("## 2. GPU check and install"),
    code("""
import shutil, subprocess
if shutil.which("nvidia-smi") is None:
    raise SystemExit("❌ No GPU. Click Runtime → Change runtime type → choose T4 GPU → Save. "
                     "Then click Runtime → Run all again. (The bottom bar must say T4, not only 'High RAM'.)")
gpu = subprocess.run(["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"], capture_output=True, text=True).stdout.strip().splitlines()[0]
gpu_name, gpu_mb = [x.strip() for x in gpu.split(",")]
if BATCH_SIZE == "auto":
    BATCH_SIZE = 16 if int(gpu_mb) >= 40000 else 8 if int(gpu_mb) >= 20000 else 4
print(f"GPU: {gpu_name} ({int(gpu_mb) // 1024} GB) → batch size {BATCH_SIZE}")
if "T4" in gpu_name:
    print("ℹ️ T4 is the slowest choice. With Colab Pro, A100 or L4 finishes several times sooner.")
!pip -q install "rfdetr[train,augment,onnx]==1.13.2" kagglehub
!python -c "from importlib.metadata import version as v; import torch; print('RF-DETR', v('rfdetr'), '| torch', torch.__version__, '| GPU', torch.cuda.is_available())"
"""),
    code("%%writefile prepare_dataset.py\n" + prep),
    code("%%writefile evaluate_onnx.py\n" + evalsrc),
    code("%%writefile train_model.py\n" + trainsrc),
    code("%%writefile fetch_coco_phones.py\n" + cocosrc),
    code("""
import os, json, zipfile, shutil, datetime, pathlib
WORK = pathlib.Path("/content/work"); WORK.mkdir(exist_ok=True)
CKPT = WORK / "checkpoints"
if SAVE_TO_DRIVE:
    try:
        from google.colab import drive
        drive.mount("/content/drive")
        CKPT = pathlib.Path("/content/drive/MyDrive/SafetyNet/checkpoints")
    except Exception as e:
        print("⚠️ Google Drive did not connect (", e, ").")
        print("   Carrying on: checkpoints are kept in this session only. If Colab disconnects, training starts again.")
        print("   Tip: open Colab in a browser window signed in to one Google account only.")
CKPT.mkdir(parents=True, exist_ok=True)
print("Checkpoints go to", CKPT)
"""),
    md("""## 3. Public datasets

| Dataset | Images | Gives the model | Licence |
|---|---|---|---|
| Ultralytics Construction-PPE | 1,000 | person, helmet, vest, footwear and their "missing" versions | CC BY 4.0 |
| SH17 (Kaggle) | 8,099 | person, helmet, vest, shoes in real factories | research and education |
| Hard Hat Workers (Kaggle, off by default) | 5,000 | helmet and bare head | CC0 |
| COCO 2017 | up to 4,800 | person and mobile phone | CC BY 4.0 |

Gloves, goggles and masks in these datasets are left out on purpose."""),
    code("""
import subprocess, sys
!wget -q -O /content/cppe.zip https://github.com/ultralytics/assets/releases/download/v0.0.0/construction-ppe.zip
!unzip -q -o /content/cppe.zip -d /content/sources/
SOURCES = ["--construction-ppe", "/content/sources/construction-ppe"]

def run(cmd):
    # Run a helper script and show its output live in this cell (plain subprocess output stays hidden in Colab).
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)
    for line in p.stdout:
        print(line, end="", flush=True)
    return p.wait()

def kaggle(slug):
    import kagglehub
    try:
        return kagglehub.dataset_download(slug)
    except Exception as e:
        print(f"⚠️ Could not download {slug} from Kaggle ({e}).")
        print("   Fix: sign in at kaggle.com → Settings → API → Create New Token. In Colab open the key icon (Secrets),")
        print("   add KAGGLE_USERNAME and KAGGLE_KEY from that file, switch on notebook access, then run this cell again.")
        return None

if USE_SH17 and (p := kaggle("mugheesahmad/sh17-dataset-for-ppe-detection")):
    SOURCES += ["--sh17", p]; print("Added SH17 from", p)
if USE_HARDHAT and (p := kaggle("andrewmvd/hard-hat-detection")):
    SOURCES += ["--voc", p]; print("Added Hard Hat Workers from", p)
if USE_COCO_PHONES:
    r = run([sys.executable, "-u", "fetch_coco_phones.py", "--out", "/content/sources/coco/phones",
                        "--max-images", str(COCO_PHONE_IMAGES)])
    if r == 0:
        SOURCES += ["--coco", "/content/sources/coco/phones"]
    else:
        print("⚠️ COCO phone photos could not be downloaded. Training goes on without them; the model will not learn mobile phones.")

if USE_ROBOFLOW:
    from roboflow import Roboflow
    rf = Roboflow(api_key=ROBOFLOW_API_KEY)
    for ws, proj in ROBOFLOW_DATASETS:
        try:
            project = rf.workspace(ws).project(proj)
            latest = max(int(str(v.version).split("/")[-1]) for v in project.versions())
            ds = project.version(latest).download("coco", location=f"/content/sources/{proj}")
            SOURCES += ["--coco-split-root", ds.location]
            print("Added", proj, "version", latest)
        except Exception as e:
            print("Skipped", proj, "->", e)
"""),
    md("## 4. (Optional) your own corrected images\n\nIn the website go to **Training Lab → Export dataset**. Run the cell below and choose that zip. Skip it if you have none."),
    code("""
ADD_LAB_EXPORT = False   # set True, then run this cell and pick the zip
if ADD_LAB_EXPORT:
    from google.colab import files
    up = files.upload()
    for name in up:
        dest = pathlib.Path("/content/sources/lab") / pathlib.Path(name).stem
        with zipfile.ZipFile(name) as z: z.extractall(dest)
        SOURCES += ["--coco", str(dest)]
        print("Added", dest)
"""),
    md("## 5. Merge into one dataset\n\nLarge photos are shrunk to 1,280 px on every CPU core. With about 14,000 photos this takes 5 to 15 minutes; progress prints every 500 photos. The GPU is idle until step 6, so a Colab warning about an unused GPU here is normal."),
    code("""
import subprocess, sys
if run([sys.executable, "-u", "prepare_dataset.py", "--out", "/content/dataset", *SOURCES]) != 0:
    raise SystemExit("❌ The merge stopped with an error. Read the last lines above.")
"""),
    md("## 6. Train\n\nAugmentation makes extra versions of each photo during training: mirrored, darker or brighter, slightly blurred, slightly rotated. This helps the model handle night shifts, shaky cameras and odd angles."),
    code("""
settings = {"model_size": MODEL_SIZE, "epochs": EPOCHS, "batch_size": BATCH_SIZE, "dataset_dir": "/content/dataset",
            "checkpoint_dir": str(CKPT), "export_dir": "/content/export"}
pathlib.Path("settings.json").write_text(json.dumps(settings))
shutil.rmtree("/content/export", ignore_errors=True)
# Runs in its own process so the freshly installed packages load cleanly. Progress prints below.
!python train_model.py settings.json
RESULT = pathlib.Path("/content/export/result.json")
if not RESULT.exists():
    raise SystemExit("❌ Training stopped with an error. Scroll up in this cell to the first red message.")
result = json.loads(RESULT.read_text())
new = result["metrics"]
"""),
    md("## 7. Compare with the current website model\n\nThe new model was exported and scored at the end of training. Both models are scored on the **same test images** with the same code. The website only lets you switch on the new model if its mAP is at least as high."),
    code("""
# Optional: score the model that is active on the website now.
# Website: Training Lab -> Models -> "Download" next to the active model, then set True and run.
COMPARE_WITH_CURRENT = False
if "new" not in globals():
    raise SystemExit("❌ No trained model yet. Fix the first cell with a red error above, then Run all again.")
old = None
if COMPARE_WITH_CURRENT:
    from google.colab import files
    up = files.upload()
    z = next(iter(up))
    with zipfile.ZipFile(z) as f: f.extractall("/content/current")
    !python evaluate_onnx.py /content/current/model.onnx /content/dataset/test --config /content/current/config.json --out /content/current/metrics.json
    old = json.loads(pathlib.Path("/content/current/metrics.json").read_text())

import pandas as pd
rows = {"New model": new}
if old: rows["Current model"] = old
table = pd.DataFrame({k: {"mAP50-95": v["map50_95"], "mAP50": v["map50"], **v["per_class"]} for k, v in rows.items()})
display((table * 100).round(1))
if old:
    print("RESULT:", "New model is better ✅" if new["map50_95"] >= old["map50_95"] else "Current model is better ❌ keep it")
"""),
    md("## 8. Download the model package"),
    code("""
if "result" not in globals():
    raise SystemExit("❌ No trained model yet. Fix the first cell with a red error above, then Run all again.")
stamp = datetime.datetime.now().strftime("%Y-%m-%d %H:%M")
config = {
    "name": f"{MODEL_NAME} ({MODEL_SIZE}, {stamp})",
    "model": "model.onnx",
    "classes": result["classes"],
    "inputSize": result["input_size"],
    "scoreThreshold": 0.4,
    "metrics": {"map50_95": new["map50_95"], "map50": new["map50"], "per_class": new["per_class"],
                "test_images": len(list(pathlib.Path("/content/dataset/test").glob("*.jpg")))},
    "previous": ({"map50_95": old["map50_95"], "map50": old["map50"]} if old else None),
    "training": {"size": MODEL_SIZE, "epochs": EPOCHS, "augmentation": result["augmentation"], "sources": SOURCES},
}
pkg = pathlib.Path("/content/package"); shutil.rmtree(pkg, ignore_errors=True); pkg.mkdir()
shutil.copy(result["onnx"], pkg / "model.onnx")
(pkg / "config.json").write_text(json.dumps(config, indent=2))
with zipfile.ZipFile("/content/safetynet-model.zip", "w", zipfile.ZIP_STORED) as z:
    for f in pkg.iterdir(): z.write(f, f.name)
print(json.dumps({k: config[k] for k in ("name", "inputSize", "metrics")}, indent=2))
from google.colab import files
# Keep a second copy next to the checkpoints (Google Drive when SAVE_TO_DRIVE works), in case the browser download fails.
backup = CKPT.parent / f"safetynet-model-{stamp.replace(':', '').replace(' ', '_')}.zip"
shutil.copy2("/content/safetynet-model.zip", backup)
print("Backup copy:", backup)
files.download("/content/safetynet-model.zip")
"""),
    md("Next: open the website → **Training Lab → Models → Upload model** and choose `safetynet-model.zip`."),
]

nb = {"cells": cells, "metadata": {"accelerator": "GPU", "colab": {"provenance": [], "gpuType": "T4"},
      "kernelspec": {"name": "python3", "display_name": "Python 3"}, "language_info": {"name": "python"}},
      "nbformat": 4, "nbformat_minor": 0}
OUT.parent.mkdir(exist_ok=True)
OUT.write_text(json.dumps(nb, indent=1, ensure_ascii=False))
print("Wrote", OUT)
