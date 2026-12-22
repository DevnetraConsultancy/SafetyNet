"""Builds notebooks/SafetyNet_Train_PPE_Model.ipynb from this folder's scripts (run after editing them)."""
import json
from pathlib import Path

HERE = Path(__file__).parent
OUT = HERE.parent / "notebooks" / "SafetyNet_Train_PPE_Model.ipynb"


def md(text):
    return {"cell_type": "markdown", "metadata": {}, "source": text.strip("\n").splitlines(keepends=True)}


def code(text):
    return {"cell_type": "code", "metadata": {}, "execution_count": None, "outputs": [], "source": text.strip("\n").splitlines(keepends=True)}


SCRIPTS = ["prepare_dataset.py", "evaluate_onnx.py", "train_model.py", "fetch_coco_phones.py", "fetch_open_images.py",
           "fetch_safetynet.py", "autolabel_people.py"]

cells = [
    md("""
# SafetyNet: train the PPE detection model

1. On the website: **Training Lab → Export and Train → Create Access Code**.
2. Here: **Runtime → Run all**. Allow Google Drive if asked, then paste the code when the box appears.
3. After some hours `safetynet-model.zip` downloads. Upload it in **Training Lab → Models**, look at the comparison, then deploy.

Use an **A100** or **G4** GPU (Runtime → Change runtime type). If Colab disconnects, create a new code and choose Run all again: training goes on from the last finished pass. Never use "Save a copy in GitHub".

The notebook uses your checked Training Lab photos plus public datasets whose licences allow commercial use (list in step 3). It never changes the website by itself.
"""),
    md("## 1. Settings (nothing to change)"),
    code("""
SITE = "https://safetynet.devnetraconsultancy.workers.dev"
MODEL_SIZE = "small"      # "nano" (fastest in the browser), "small" (recommended), "medium" (most accurate, slower)
EPOCHS = 40               # upper limit; training stops earlier once the model stops improving for PATIENCE passes
PATIENCE = 10
BATCH_SIZE = "auto"       # auto = 16 on G4 / A100, 8 on L4, 4 on T4
MODEL_NAME = "RF-DETR PPE"
START_FRESH = False       # True = forget an unfinished run instead of going on with it

import datetime, getpass, json, os, pathlib, shutil, subprocess, sys, zipfile

def run(cmd, env=None):
    # Run a helper script and show its output live in this cell.
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1, env=env)
    for line in p.stdout:
        print(line, end="", flush=True)
    return p.wait()

if shutil.which("nvidia-smi") is None:
    raise RuntimeError("❌ No GPU. Runtime → Change runtime type → A100 or G4 → Save, then Run all again.")
gpu = subprocess.run(["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"], capture_output=True, text=True).stdout.strip().splitlines()[0]
gpu_name, gpu_mb = [x.strip() for x in gpu.split(",")]
if BATCH_SIZE == "auto":
    BATCH_SIZE = 16 if int(gpu_mb) >= 40000 else 8 if int(gpu_mb) >= 20000 else 4
print(f"GPU: {gpu_name} ({int(gpu_mb) // 1024} GB) → batch size {BATCH_SIZE}")
if "T4" in gpu_name:
    print("⚠️ T4 is very slow for this many photos. Better: stop, pick A100 or G4, then Run all again.")

# Checkpoints and weights only. Photos of workers are never written to Google Drive.
# The folder name separates these weights from the older ones, which were trained with a research-only dataset.
STORE = pathlib.Path("/content/work/commercial")
DRIVE = False
try:
    from google.colab import drive
    drive.mount("/content/drive")
    STORE = pathlib.Path("/content/drive/MyDrive/SafetyNet/commercial")
    DRIVE = True
except Exception as e:
    print("⚠️ Google Drive did not connect:", e)
    print("   Carrying on. If Colab disconnects, training starts again from the beginning.")
CKPT = STORE / "checkpoints"
if START_FRESH and CKPT.exists():
    shutil.rmtree(CKPT)
CKPT.mkdir(parents=True, exist_ok=True)
RESUMING = (CKPT / "last.ckpt").exists() and not (CKPT / "finished.txt").exists()
print("Going on with the unfinished run." if RESUMING else "Starting a new run.")
"""),
    *[code(f"%%writefile {name}\n" + (HERE / name).read_text()) for name in SCRIPTS],
    md("## 2. Your photos and the deployed model\n\nPaste the access code from the website. It is hidden while you type and is not saved in this notebook."),
    code("""
OWN, CURRENT = pathlib.Path("/content/own"), pathlib.Path("/content/current")
for attempt in range(3):
    # Clear a failed or earlier download, so old photos never slip in.
    shutil.rmtree(OWN, ignore_errors=True); shutil.rmtree(CURRENT, ignore_errors=True)
    code_ = getpass.getpass("Access code: ")
    rc = run([sys.executable, "-u", "fetch_safetynet.py", "--url", SITE, "--out", str(OWN), "--model-out", str(CURRENT),
              "--lock", str(STORE / "own_photos.json"), *(["--reuse-lock"] if RESUMING else [])],
             env={**os.environ, "SAFETYNET_CODE": code_})
    del code_
    if rc != 3:
        break
if rc != 0:
    raise RuntimeError("❌ The photos could not be fetched. Create a new access code on the website, then Run all again.")
"""),
    md("""## 3. Public datasets

| Dataset | Photos | Gives the model | Licence |
|---|---|---|---|
| [Ultralytics Construction-PPE](https://docs.ultralytics.com/datasets/detect/construction-ppe) | 1,000 | person, helmet, vest, footwear and their "missing" versions | CC BY 4.0 |
| [Helmet Detection for Industrial Warehouses](https://data.mendeley.com/datasets/3gsccdgbjw/1) (includes Hard Hat Workers) | 7,830 | helmet, bare head | CC BY 4.0 |
| [Safety Helmet and Reflective Jacket](https://www.kaggle.com/datasets/niravnaik/safety-helmet-and-reflective-jacket) | 10,500 | helmet, reflective jacket | Apache 2.0 |
| [Construction Site Safety](https://www.kaggle.com/datasets/snehilsanyal/construction-site-safety-image-dataset-roboflow) | 2,801 | person, helmet, no helmet, vest, no vest | CC BY 4.0 |
| [COCO 2017](https://cocodataset.org), only photos that allow commercial use | 1,133 | person, mobile phone | CC BY 4.0 (labels), CC BY / CC BY-SA (photos) |
| [Open Images](https://storage.googleapis.com/openimages/web/index.html) | up to 6,911 | mobile phone, boots, sandals and heels, person | CC BY 4.0 (labels), CC BY 2.0 (photos) |

SH17 is not used: its licence covers research and education only. Details and credits: `training/DATASETS.md`."""),
    code("""
!pip -q install "rfdetr[train,augment,onnx]==1.13.2" kagglehub
# Check that the GPU really computes with this PyTorch.
t = subprocess.run([sys.executable, "-c", "import torch; x = torch.ones(64, 64, device='cuda'); print(float((x @ x).sum()))"], capture_output=True, text=True)
if t.returncode != 0:
    print(t.stderr[-800:])
    raise RuntimeError("❌ PyTorch cannot use this GPU. Choose A100 in Runtime → Change runtime type, then Run all again.")
"""),
    code("""
SRC = pathlib.Path("/content/sources"); SRC.mkdir(exist_ok=True)
SOURCES, UNBOXED, USED, MISSING = [], [], [], []

def get_zip(url, dest):
    if not dest.exists():
        z = SRC / (dest.name + ".zip")
        if subprocess.run(["curl", "-fsSL", "--retry", "4", "-A", "Mozilla/5.0", "-o", str(z), url]).returncode:
            return False
        part = dest.with_name(dest.name + ".part")
        shutil.rmtree(part, ignore_errors=True)
        try:
            with zipfile.ZipFile(z) as f: f.extractall(part)
            for inner in list(part.rglob("*")):  # some archives hold another archive
                if inner.is_file() and zipfile.is_zipfile(inner):
                    with zipfile.ZipFile(inner) as f: f.extractall(inner.parent)
                    inner.unlink()
        except zipfile.BadZipFile:
            return False
        part.rename(dest); z.unlink()
    return True

def kaggle(slug):
    try:
        import kagglehub
        return kagglehub.dataset_download(slug)
    except Exception as e:
        print(f"⚠️ {slug}: {e}")

def use(name, args, unboxed=None):
    SOURCES.extend(args); USED.append(name); print("✅", name)
    if unboxed: UNBOXED.append((name.split(" (")[0].replace(" ", "_").replace(",", ""), str(unboxed)))

d = SRC / "construction-ppe"
if get_zip("https://github.com/ultralytics/assets/releases/download/v0.0.0/construction-ppe.zip", d):
    use("Construction-PPE (CC BY 4.0)", ["--construction-ppe", str(next(d.rglob("data.yaml")).parent)])
else: MISSING.append("Construction-PPE")

d = SRC / "warehouse-helmets"
roots = {f.parent.parent for f in d.rglob("train/_annotations.coco.json")} if get_zip("https://data.mendeley.com/public-api/zip/3gsccdgbjw/download/1", d) else set()
if len(roots) == 1:
    r = roots.pop()
    use("Helmet Detection for Industrial Warehouses (CC BY 4.0)", ["--coco-split-root", str(r)], r)
elif p := kaggle("andrewmvd/hard-hat-detection"):  # the same helmet photos without the warehouse ones
    use("Hard Hat Workers (CC0)", ["--voc", p], p)
else: MISSING.append("Hard Hat Workers")

if p := kaggle("niravnaik/safety-helmet-and-reflective-jacket"):
    use("Safety Helmet and Reflective Jacket (Apache 2.0)", ["--yolo", p], p)
else: MISSING.append("Safety Helmet and Reflective Jacket")
if p := kaggle("snehilsanyal/construction-site-safety-image-dataset-roboflow"):
    # Class order of this dataset, used only if it has no data.yaml.
    use("Construction Site Safety (CC BY 4.0)", ["--yolo", p + "::Hardhat,Mask,NO-Hardhat,NO-Mask,NO-Safety Vest,Person,Safety Cone,Safety Vest,machinery,vehicle"])
else: MISSING.append("Construction Site Safety")
if run([sys.executable, "-u", "fetch_coco_phones.py", "--out", str(SRC / "coco" / "phones")]) == 0:
    use("COCO 2017, commercial-use photos (CC BY 4.0)", ["--coco", str(SRC / "coco" / "phones")])
else: MISSING.append("COCO")
if run([sys.executable, "-u", "fetch_open_images.py", "--out", str(SRC / "openimages")]) == 0:
    use("Open Images (CC BY 4.0 / CC BY 2.0)", ["--coco-people", str(SRC / "openimages")], SRC / "openimages")
else: MISSING.append("Open Images")

if MISSING:
    # Training without a dataset would waste hours of GPU time on a weaker model.
    raise RuntimeError("❌ Not downloaded: " + ", ".join(MISSING) + ". Choose Run all again in a few minutes.")

# Box the people some datasets leave unboxed. The result is kept in Drive: a resumed run needs exactly the same boxes.
for name, folder in UNBOXED:
    saved = STORE / f"people_{name}.json"
    local = pathlib.Path(folder) / "_people.json"
    if saved.exists() and not local.exists():
        shutil.copy(saved, local)
    if run([sys.executable, "-u", "autolabel_people.py", folder]) != 0:
        raise RuntimeError("❌ Boxing the people failed. Read the last lines above, then Run all again.")
    shutil.copy(local, saved)
if len(json.loads((OWN / "_annotations.coco.json").read_text())["images"]):
    SOURCES += ["--own", str(OWN)]
    USED.append("SafetyNet Training Lab photos")
"""),
    md("## 4. Merge into one dataset\n\nThe GPU is idle here, so a Colab warning about an unused GPU is normal."),
    code("""
if run([sys.executable, "-u", "prepare_dataset.py", "--out", "/content/dataset", "--min-boxes", "200", *SOURCES]) != 0:
    raise RuntimeError("❌ The merge stopped with an error. Read the last lines above.")
"""),
    md("## 5. Train\n\nThe longest step. The first run starts from RF-DETR's public weights (Apache 2.0); later runs start from the last SafetyNet weights in this Drive folder."),
    code("""
BEST = STORE / f"best_weights_{MODEL_SIZE}.pth"
pathlib.Path("settings.json").write_text(json.dumps({
    "model_size": MODEL_SIZE, "epochs": EPOCHS, "batch_size": BATCH_SIZE, "patience": PATIENCE, "dataset_dir": "/content/dataset",
    "checkpoint_dir": str(CKPT), "export_dir": "/content/export", "init_weights": str(BEST), "save_best_to": str(BEST)}))
shutil.rmtree("/content/export", ignore_errors=True)
RESULT = pathlib.Path("/content/export/result.json")
if run([sys.executable, "-u", "train_model.py", "settings.json"]) != 0 or not RESULT.exists():
    raise RuntimeError("❌ Training stopped with an error. Scroll up in this cell to the first error message.")
result = json.loads(RESULT.read_text())
new = result["metrics"]
"""),
    md("## 6. Compare with the deployed model\n\nBoth models are scored on the **same test photos** with the same code."),
    code("""
old = None
if (CURRENT / "model.onnx").exists():
    if run([sys.executable, "-u", "evaluate_onnx.py", str(CURRENT / "model.onnx"), "/content/dataset/test",
            "--config", str(CURRENT / "config.json"), "--out", str(CURRENT / "metrics.json")]) != 0:
        raise RuntimeError("❌ The deployed model could not be scored. Read the last lines above.")
    old = json.loads((CURRENT / "metrics.json").read_text())

import pandas as pd
def column(m):
    own = m.get("own_photos")
    return {"mAP50-95": m["map50_95"], "mAP50": m["map50"], **m["per_class"], **({"your own photos (mAP50-95)": own["map50_95"]} if own else {})}
display((pd.DataFrame({"New model": column(new), **({"Deployed model": column(old)} if old else {})}) * 100).round(1))
if old:
    print("RESULT:", "✅ The new model is better." if new["map50_95"] >= old["map50_95"] else "❌ The deployed model is better. Keep it.")
    print("Note: models from before 22-12-2026 may have trained on some of these test photos, which flatters their score.")
if "own_photos" not in new:
    print("Fewer than 20 of your own photos are in the test set, so nothing here shows how the model does in your factories.")
"""),
    md("## 7. Download the model package"),
    code("""
stamp = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=5, minutes=30))).strftime("%Y-%m-%d %H:%M")
previous = None
if old:
    cur = json.loads((CURRENT / "config.json").read_text())
    previous = {"model_id": cur["id"], "name": cur["name"], **old}
config = {
    "name": f"{MODEL_NAME} ({MODEL_SIZE}, {stamp})", "model": "model.onnx",
    "classes": result["classes"], "inputSize": result["input_size"], "scoreThreshold": 0.4,
    "metrics": {**new, "test_images": len(json.loads(pathlib.Path("/content/dataset/test/_annotations.coco.json").read_text())["images"])},
    "previous": previous,
    "training": {"size": MODEL_SIZE, "epochs": EPOCHS, "augmentation": result["augmentation"], "sources": USED},
}
package = pathlib.Path("/content/safetynet-model.zip")
with zipfile.ZipFile(package, "w", zipfile.ZIP_STORED) as z:
    z.write(result["onnx"], "model.onnx")
    z.writestr("config.json", json.dumps(config, indent=2))
backup = STORE / f"safetynet-model-{stamp.replace(':', '').replace(' ', '_')}.zip"
shutil.copy(package, backup)
print("Copy kept at:", backup)
from google.colab import files
files.download(str(package))
"""),
    md("Next: website → **Training Lab → Models → Upload Model** and choose `safetynet-model.zip`."),
]

nb = {"cells": cells, "metadata": {"accelerator": "GPU", "colab": {"provenance": [], "gpuType": "A100", "machine_shape": "hm"},
      "kernelspec": {"name": "python3", "display_name": "Python 3"}, "language_info": {"name": "python"}},
      "nbformat": 4, "nbformat_minor": 0}
OUT.parent.mkdir(exist_ok=True)
OUT.write_text(json.dumps(nb, indent=1, ensure_ascii=False))
print("Wrote", OUT)
