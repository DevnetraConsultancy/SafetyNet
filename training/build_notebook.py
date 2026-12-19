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

cells = [
    md("""
# SafetyNet: train the PPE detection model

This notebook trains **RF-DETR** to detect people and their PPE, then packs the model for the SafetyNet website.

**Before you start:** Runtime → Change runtime type → **T4 GPU** → Save. Then Runtime → **Run all**.

| Step | What happens | Time on a free T4 |
|---|---|---|
| 1 | Check the GPU and install RF-DETR | 3 min |
| 2 | Download public PPE datasets | 2 min |
| 3 | (Optional) add your Training Lab export | 1 min |
| 4 | Merge everything into one dataset | 1 min |
| 5 | Train with augmentation (flip, brightness, blur, rotation) | 1 to 2 hours |
| 6 | Score the new model and the current website model on the same test images | 3 min |
| 7 | Download `safetynet-model.zip` and upload it in **Training Lab → Models** | 1 min |

Free Colab can disconnect after a few hours. Training saves checkpoints to Google Drive so a restart can resume.
"""),
    md("## 1. Settings"),
    code("""
# Model size: "nano" (fastest in the browser), "small" (balanced, recommended), "medium" (most accurate, slower)
MODEL_SIZE = "small"
EPOCHS = 60
BATCH_SIZE = 8            # lower to 4 if you see "CUDA out of memory"
MODEL_NAME = "RF-DETR PPE"  # shown on the website

# Optional extra public datasets from Roboflow Universe (needs a free Roboflow API key).
# Check each dataset's licence on its Roboflow page before using it commercially.
USE_ROBOFLOW = False
ROBOFLOW_API_KEY = ""     # paste here only in your own copy of the notebook
ROBOFLOW_DATASETS = [
    # (workspace, project) — the latest version is downloaded in COCO format
    ("roboflow-universe-projects", "construction-site-safety"),
]

# Save checkpoints to Google Drive so a disconnect does not lose the work
SAVE_TO_DRIVE = True
"""),
    md("## 2. GPU check and install"),
    code("""
!nvidia-smi --query-gpu=name,memory.total --format=csv || echo "No GPU: Runtime > Change runtime type > T4 GPU"
!pip -q install "rfdetr[train,loggers,augment]==1.13.2" onnx onnxruntime-gpu pycocotools roboflow
"""),
    code("%%writefile prepare_dataset.py\n" + prep),
    code("%%writefile evaluate_onnx.py\n" + evalsrc),
    code("""
import os, json, zipfile, shutil, datetime, pathlib
WORK = pathlib.Path("/content/work"); WORK.mkdir(exist_ok=True)
CKPT = WORK / "checkpoints"
if SAVE_TO_DRIVE:
    from google.colab import drive
    drive.mount("/content/drive")
    CKPT = pathlib.Path("/content/drive/MyDrive/SafetyNet/checkpoints")
CKPT.mkdir(parents=True, exist_ok=True)
print("Checkpoints go to", CKPT)
"""),
    md("## 3. Public datasets\n\n**Ultralytics Construction-PPE** (CC BY 4.0): 1,000 images with helmet, vest, boots, gloves, goggles and their \"missing\" versions."),
    code("""
!wget -q -O /content/cppe.zip https://github.com/ultralytics/assets/releases/download/v0.0.0/construction-ppe.zip
!unzip -q -o /content/cppe.zip -d /content/sources/
SOURCES = ["--construction-ppe", "/content/sources/construction-ppe"]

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
    md("## 5. Merge into one dataset"),
    code("""
import subprocess, sys
subprocess.run([sys.executable, "prepare_dataset.py", "--out", "/content/dataset", *SOURCES], check=True)
"""),
    md("## 6. Train\n\nAugmentation makes extra versions of each photo during training: mirrored, darker or brighter, slightly blurred, slightly rotated. This helps the model handle night shifts, shaky cameras and odd angles."),
    code("""
from rfdetr import RFDETRNano, RFDETRSmall, RFDETRMedium
Model = {"nano": RFDETRNano, "small": RFDETRSmall, "medium": RFDETRMedium}[MODEL_SIZE]
model = Model()

AUGMENT = {
    "HorizontalFlip": {"p": 0.5},
    "RandomBrightnessContrast": {"brightness_limit": [-0.4, 0.2], "contrast_limit": 0.2, "p": 0.5},  # dark sites
    "GaussianBlur": {"blur_limit": [3, 7], "p": 0.2},                                               # blur / motion
    "Rotate": {"limit": 10, "p": 0.3},                                                              # tilted cameras
    "GaussNoise": {"p": 0.15},                                                                      # noisy CCTV
}
resume = CKPT / "last.ckpt"   # written after every epoch
model.train(
    dataset_dir="/content/dataset", epochs=EPOCHS, batch_size=BATCH_SIZE, grad_accum_steps=max(1, 16 // BATCH_SIZE),
    output_dir=str(CKPT), aug_config=AUGMENT, early_stopping=True, early_stopping_patience=12,
    resume=str(resume) if resume.exists() else None,
)
"""),
    md("## 7. Export and compare with the current website model\n\nBoth models are scored on the **same test images** with the same code. The website only lets you switch on the new model if its mAP is at least as high."),
    code("""
from prepare_dataset import CLASSES
from evaluate_onnx import evaluate
best = Model(pretrain_weights=str(CKPT / "checkpoint_best_total.pth"))
assert best.class_names == CLASSES, best.class_names
onnx_path = best.export(output_dir="/content/export")
new = evaluate(onnx_path, "/content/dataset/test", CLASSES)
print("New model  mAP50-95 = %.1f%%   mAP50 = %.1f%%" % (new["map50_95"] * 100, new["map50"] * 100))
"""),
    code("""
# Optional: score the model that is active on the website now.
# Website: Training Lab -> Models -> "Download" next to the active model, then set True and run.
COMPARE_WITH_CURRENT = False
old = None
if COMPARE_WITH_CURRENT:
    from google.colab import files
    up = files.upload()
    z = next(iter(up))
    with zipfile.ZipFile(z) as f: f.extractall("/content/current")
    old_cfg = json.loads(pathlib.Path("/content/current/config.json").read_text())
    old = evaluate("/content/current/model.onnx", "/content/dataset/test", old_cfg["classes"])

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
stamp = datetime.datetime.now().strftime("%Y-%m-%d %H:%M")
config = {
    "name": f"{MODEL_NAME} ({MODEL_SIZE}, {stamp})",
    "model": "model.onnx",
    "classes": CLASSES,
    "inputSize": best.model_config.resolution,
    "scoreThreshold": 0.4,
    "metrics": {"map50_95": new["map50_95"], "map50": new["map50"], "per_class": new["per_class"],
                "test_images": len(list(pathlib.Path("/content/dataset/test").glob("*.jpg")))},
    "previous": ({"map50_95": old["map50_95"], "map50": old["map50"]} if old else None),
    "training": {"size": MODEL_SIZE, "epochs": EPOCHS, "augmentation": list(AUGMENT), "sources": SOURCES},
}
pkg = pathlib.Path("/content/package"); shutil.rmtree(pkg, ignore_errors=True); pkg.mkdir()
shutil.copy(onnx_path, pkg / "model.onnx")
(pkg / "config.json").write_text(json.dumps(config, indent=2))
with zipfile.ZipFile("/content/safetynet-model.zip", "w", zipfile.ZIP_STORED) as z:
    for f in pkg.iterdir(): z.write(f, f.name)
print(json.dumps({k: config[k] for k in ("name", "inputSize", "metrics")}, indent=2))
from google.colab import files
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
