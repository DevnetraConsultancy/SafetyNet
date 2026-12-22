"""Score an exported RF-DETR ONNX model on a COCO test folder, the same way for every model.

Used to compare the new model with the one currently active on the website, on the same images.
Prints mAP@0.50:0.95 and mAP@0.50 overall and per class, and returns them as a dict.
"""
from __future__ import annotations

import argparse
import contextlib
import io
import json
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image
from pycocotools.coco import COCO
from pycocotools.cocoeval import COCOeval

MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)


MIN_OWN = 20  # fewer own test photos than this say nothing reliable


def evaluate(onnx_path: str | Path, test_dir: str | Path, classes: list[str], threshold: float = 0.001) -> dict:
    """Scores on every test photo, plus "own_photos" for the Training Lab photos among them when there are enough."""
    test_dir = Path(test_dir)
    with contextlib.redirect_stdout(io.StringIO()):
        gt = COCO(str(test_dir / "_annotations.coco.json"))
    name_to_gt_id = {c["name"]: c["id"] for c in gt.loadCats(gt.getCatIds())}
    sess = ort.InferenceSession(str(onnx_path), providers=ort.get_available_providers())
    inp = sess.get_inputs()[0]
    size = inp.shape[2]
    out_names = [o.name for o in sess.get_outputs()]
    results = []
    for img_id in gt.getImgIds():
        info = gt.loadImgs(img_id)[0]
        im = Image.open(test_dir / info["file_name"]).convert("RGB")
        w, h = im.size
        x = np.asarray(im.resize((size, size), Image.BILINEAR), dtype=np.float32) / 255.0
        x = ((x - MEAN) / STD).transpose(2, 0, 1)[None]
        outs = dict(zip(out_names, sess.run(None, {inp.name: x})))
        boxes, logits = outs["dets"][0], outs["labels"][0]
        n_cls = min(logits.shape[1], len(classes))
        scores = 1 / (1 + np.exp(-logits[:, :n_cls]))
        flat = scores.reshape(-1)
        top = np.argsort(-flat)[:300]
        for k in top:
            s = float(flat[k])
            if s < threshold:
                break
            q, c = divmod(int(k), n_cls)
            gt_id = name_to_gt_id.get(classes[c])
            if gt_id is None:
                continue
            cx, cy, bw, bh = boxes[q]
            results.append({"image_id": img_id, "category_id": gt_id, "score": s,
                            "bbox": [float((cx - bw / 2) * w), float((cy - bh / 2) * h), float(bw * w), float(bh * h)]})
    if not results:
        return {"map50_95": 0.0, "map50": 0.0, "per_class": {}}
    with contextlib.redirect_stdout(io.StringIO()):
        dt = gt.loadRes(results)
    out = _score(gt, dt, gt.getImgIds())
    own = [i["id"] for i in gt.loadImgs(gt.getImgIds()) if i.get("own")]
    if len(own) >= MIN_OWN:
        out["own_photos"] = {**_score(gt, dt, own), "images": len(own)}
    return out


def _score(gt: COCO, dt: COCO, img_ids: list[int]) -> dict:
    with contextlib.redirect_stdout(io.StringIO()):
        ev = COCOeval(gt, dt, "bbox")
        ev.params.imgIds = sorted(img_ids)
        ev.evaluate()
        ev.accumulate()
        ev.summarize()
    names = {c["id"]: c["name"] for c in gt.loadCats(gt.getCatIds())}
    per_class = {}
    prec = ev.eval["precision"]  # [T, R, K, A, M]
    for k_idx, cat_id in enumerate(ev.params.catIds):
        p = prec[:, :, k_idx, 0, -1]
        p = p[p > -1]
        if p.size:
            per_class[names[int(cat_id)]] = round(float(p.mean()), 4)
    return {"map50_95": round(float(ev.stats[0]), 4), "map50": round(float(ev.stats[1]), 4), "per_class": per_class}


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("onnx")
    ap.add_argument("test_dir")
    ap.add_argument("--config", help="config.json with the class list; default = SafetyNet classes")
    ap.add_argument("--out", help="also write the result to this JSON file")
    a = ap.parse_args()
    if a.config:
        classes = json.loads(Path(a.config).read_text())["classes"]
    else:
        from prepare_dataset import CLASSES as classes
    result = evaluate(a.onnx, a.test_dir, classes)
    if a.out:
        Path(a.out).write_text(json.dumps(result, indent=2))
    print(json.dumps(result, indent=2))
