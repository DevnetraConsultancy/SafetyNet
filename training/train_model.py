"""Train RF-DETR on the merged dataset, export the best checkpoint to ONNX and score it on the test split.

Runs as its own process (python train_model.py settings.json) so the packages installed in the notebook
are loaded fresh. This avoids the "restart session" problems Colab has after pip changes a package.
Writes <export_dir>/result.json with the ONNX path, input size and metrics.
"""
from __future__ import annotations

import hashlib
import json
import shutil
import sys
import time
from pathlib import Path

from evaluate_onnx import evaluate
from prepare_dataset import CLASSES

AUGMENT = {
    "HorizontalFlip": {"p": 0.5},
    "RandomBrightnessContrast": {"brightness_limit": [-0.4, 0.2], "contrast_limit": 0.2, "p": 0.5},  # dark sites
    "GaussianBlur": {"blur_limit": [3, 7], "p": 0.2},                                               # blur / motion
    "Rotate": {"limit": 10, "p": 0.3},                                                              # tilted cameras
    "GaussNoise": {"p": 0.15},                                                                      # noisy CCTV
}


def main(settings_path: str) -> None:
    s = json.loads(Path(settings_path).read_text())
    from rfdetr import RFDETRMedium, RFDETRNano, RFDETRSmall
    Model = {"nano": RFDETRNano, "small": RFDETRSmall, "medium": RFDETRMedium}[s["model_size"]]
    ckpt = Path(s["checkpoint_dir"]); ckpt.mkdir(parents=True, exist_ok=True)
    export_dir = Path(s["export_dir"]); export_dir.mkdir(parents=True, exist_ok=True)

    # Resume only a run with the same model size and the same training data. Otherwise keep the old
    # checkpoints aside and start fresh (e.g. after changing MODEL_SIZE or adding a Lab export).
    # The key uses the photo list (not exact boxes), so tiny differences from re-running the person
    # auto-labeller on a new Colab machine do not throw away a half-finished run.
    ann = json.loads((Path(s["dataset_dir"]) / "train" / "_annotations.coco.json").read_text())
    photos = sorted((i["file_name"], i.get("width"), i.get("height")) for i in ann["images"])
    run_key = {"model_size": s["model_size"], "classes": CLASSES,
               "data": hashlib.sha1(json.dumps(photos).encode()).hexdigest()}
    key_file = ckpt / "run.json"
    finished = ckpt / "finished.txt"  # written when a run completes, so the next run starts fresh
    # Runs started before 2026-12-20 20:00 UTC stored a key made from the exact annotation bytes.
    old_key = dict(run_key, data=hashlib.sha1(
        (Path(s["dataset_dir"]) / "train" / "_annotations.coco.json").read_bytes()).hexdigest())
    changed = not key_file.exists() or json.loads(key_file.read_text()) not in (run_key, old_key)
    if any(ckpt.iterdir()) and (changed or finished.exists()):
        if changed:
            old = ckpt.with_name(f"{ckpt.name}_old_{time.strftime('%Y%m%d_%H%M%S')}")
            shutil.move(str(ckpt), old)
            print("Settings or data changed: earlier checkpoints moved to", old, flush=True)
        else:
            # Its best weights and model zip are already saved, so free the Drive space.
            shutil.rmtree(ckpt)
            print("The last run had finished: starting a new run (old checkpoints removed).", flush=True)
        ckpt.mkdir(parents=True)
    key_file.write_text(json.dumps(run_key))

    if s.get("epochs", 0) > 0:
        resume = ckpt / "last.ckpt"  # written after every epoch
        if resume.exists():
            print("Resuming from", resume, flush=True)
        init = s.get("init_weights")
        if s.get("no_pretrained"):
            model = Model(pretrain_weights=None)
        elif init and Path(init).is_file() and not resume.exists():
            # Fine-tune: start from the previous SafetyNet model instead of the general COCO model.
            print("Starting from earlier SafetyNet weights:", init, flush=True)
            model = Model(pretrain_weights=init)
        else:
            model = Model()
        model.train(
            dataset_dir=s["dataset_dir"], epochs=s["epochs"], batch_size=s["batch_size"],
            grad_accum_steps=max(1, 16 // s["batch_size"]), output_dir=str(ckpt), aug_config=AUGMENT,
            early_stopping=True, early_stopping_patience=s.get("patience", 12), tensorboard=False,
            resume=str(resume) if resume.exists() else None,
        )
        finished.write_text(time.strftime("%Y-%m-%d %H:%M:%S"))

    best_pth = ckpt / "checkpoint_best_total.pth"
    if s.get("save_best_to"):
        # Keep these weights (in Google Drive when it is connected) so the next run can start from them.
        Path(s["save_best_to"]).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(best_pth, s["save_best_to"])
        print("Best weights saved for next time:", s["save_best_to"], flush=True)
    best = Model(pretrain_weights=str(best_pth))
    assert list(best.class_names) == CLASSES, best.class_names
    onnx_path = best.export(output_dir=str(export_dir))
    if not onnx_path or not Path(str(onnx_path)).is_file():
        onnx_path = max(export_dir.glob("*.onnx"), key=lambda f: f.stat().st_mtime)
    onnx_path = str(onnx_path)
    metrics = evaluate(onnx_path, Path(s["dataset_dir"]) / "test", CLASSES)
    result = {"onnx": onnx_path, "input_size": best.model_config.resolution, "classes": CLASSES,
              "augmentation": list(AUGMENT), "metrics": metrics}
    (export_dir / "result.json").write_text(json.dumps(result, indent=2))
    print("New model  mAP50-95 = %.1f%%   mAP50 = %.1f%%" % (metrics["map50_95"] * 100, metrics["map50"] * 100))


if __name__ == "__main__":
    main(sys.argv[1])
