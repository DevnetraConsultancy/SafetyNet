"""Add the missing "person" boxes to datasets that only box helmets, heads or vests.

Some public PPE datasets (Hard Hat Workers, Safety Helmet and Reflective Jacket, Open Images) box the helmet but not the
person wearing it. Training on them as they are teaches the model that people are background, which lowers
person accuracy. This script runs RF-DETR (pretrained on COCO, where people are boxed exhaustively) over
each image and writes the people it finds to <folder>/_people.json. prepare_dataset.py adds those boxes,
skipping any that overlap a person box the dataset already has.

Usage: python autolabel_people.py FOLDER [FOLDER ...] [--threshold 0.5] [--batch 16]
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from PIL import Image

IMG_EXT = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("folders", nargs="+", type=Path)
    ap.add_argument("--threshold", type=float, default=0.5)
    ap.add_argument("--batch", type=int, default=16)
    ap.add_argument("--size", default="medium", choices=["nano", "small", "medium", "large"])
    ap.add_argument("--no-pretrained", action="store_true", help="tests only: random weights, no download")
    a = ap.parse_args()

    import rfdetr
    Model = {"nano": rfdetr.RFDETRNano, "small": rfdetr.RFDETRSmall, "medium": rfdetr.RFDETRMedium,
             "large": rfdetr.RFDETRLarge}[a.size]
    model = Model(**({"pretrain_weights": None} if a.no_pretrained else {}))

    for root in a.folders:
        out = root / "_people.json"
        if out.exists():
            print(f"{root}: people already added ({out.name}), skipping", flush=True)
            continue
        paths = sorted(p for p in root.rglob("*") if p.suffix.lower() in IMG_EXT)
        found: dict[str, list[list[float]]] = {}
        n_boxes = 0
        for i in range(0, len(paths), a.batch):
            chunk = paths[i:i + a.batch]
            imgs = []
            for p in chunk:
                try:
                    with Image.open(p) as im:
                        imgs.append(im.convert("RGB"))
                except OSError:
                    imgs.append(None)
            ok = [(p, im) for p, im in zip(chunk, imgs) if im is not None]
            if not ok:
                continue
            preds = model.predict([im for _, im in ok], threshold=a.threshold, include_source_image=False)
            if not isinstance(preds, list):
                preds = [preds]
            for (p, _), d in zip(ok, preds):
                names = d.data.get("class_name")
                boxes = [[round(float(x1), 1), round(float(y1), 1), round(float(x2 - x1), 1), round(float(y2 - y1), 1)]
                         for (x1, y1, x2, y2), name in zip(d.xyxy, names if names is not None else [])
                         if str(name) == "person"]
                if boxes:
                    found[p.relative_to(root).as_posix()] = boxes
                    n_boxes += len(boxes)
            done = min(i + a.batch, len(paths))
            if done % (a.batch * 50) < a.batch or done == len(paths):
                print(f"  {root.name}: {done}/{len(paths)} photos, {n_boxes} people", flush=True)
        out.write_text(json.dumps(found))
        print(f"{root}: {n_boxes} people found in {len(found)} of {len(paths)} photos", flush=True)


if __name__ == "__main__":
    sys.exit(main())
