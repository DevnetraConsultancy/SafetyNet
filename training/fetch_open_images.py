"""Download Open Images photos of people with mobile phones, boots, sandals and high heels.

Open Images (storage.googleapis.com/openimages): annotations CC BY 4.0 by Google; photos listed as CC BY 2.0.
Writes <out>/_annotations.coco.json plus the photos. Read it with prepare_dataset.py --coco-people after
autolabel_people.py, because many of these photos show a person that is not boxed.

Boot counts as safety footwear; sandals and high heels count as none, like the ordinary shoes in Construction-PPE.
Photos with the general "Footwear" label are not used for footwear: it does not say what kind of shoe it is.

    python fetch_open_images.py --out /content/sources/openimages [--max-images 200]
"""
from __future__ import annotations

import argparse
import io
import json
import time
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image

BOXES_URL = "https://storage.googleapis.com/openimages/v6/oidv6-train-annotations-bbox.csv"
IMG_URL = "https://open-images-dataset.s3.amazonaws.com/train/{}.jpg"

LABELS = {
    "/m/01g317": "person", "/m/04yx4": "person", "/m/03bt1vf": "person", "/m/01bl7v": "person", "/m/05r655": "person",
    "/m/050k8": "phone", "/m/01b638": "shoes", "/m/03nfch": "no_shoes", "/m/06k2mb": "no_shoes",
    "/m/04hgtk": "no_helmet",  # human head; photos with any helmet are left out below
}
FOOTWEAR = "/m/09j5n"
HELMETS = {"/m/0zvk5", "/m/03p3bw", "/m/07qxg_"}  # helmet, bicycle helmet, football helmet
MAX_PEOPLE = 15


def select(lines) -> dict[str, list[tuple[str, float, float, float, float]]]:
    """Photo id -> boxes (class, x1, y1, x2, y2 as shares of the photo size)."""
    boxes, bad, footwear = defaultdict(list), set(), set()
    next(lines)
    for line in lines:
        r = line.rstrip("\n").split(",", 13)
        img, label = r[0], r[2]
        if label in HELMETS:
            bad.add(img)
        elif label == FOOTWEAR:
            footwear.add(img)
        elif label in LABELS:
            if r[10] == "1" or r[11] == "1":  # one box around a group, or a drawing
                bad.add(img)
            boxes[img].append((LABELS[label], float(r[4]), float(r[6]), float(r[5]), float(r[7])))
    out = {}
    for img, b in boxes.items():
        if img in footwear:
            b = [x for x in b if x[0] not in ("shoes", "no_shoes")]
        names = [x[0] for x in b]
        if img not in bad and {"phone", "shoes", "no_shoes"} & set(names) and names.count("person") <= MAX_PEOPLE:
            out[img] = b
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--boxes", help="a local copy of the box list (default: read it from Google, 2.2 GB)")
    ap.add_argument("--max-images", type=int, default=0, help="0 = all")
    a = ap.parse_args()
    a.out.mkdir(parents=True, exist_ok=True)

    print("Reading the Open Images box list (2.2 GB, about 2 minutes)…", flush=True)
    if a.boxes:
        with open(a.boxes) as f:
            chosen = select(f)
    else:
        with urllib.request.urlopen(BOXES_URL, timeout=120) as r:
            chosen = select(io.TextIOWrapper(r, encoding="utf-8"))
    ids = sorted(chosen)[: a.max_images or None]

    def fetch(img: str) -> tuple[int, int] | None:
        dest = a.out / f"{img}.jpg"
        for _ in range(4):
            try:
                if not dest.exists():
                    with urllib.request.urlopen(IMG_URL.format(img), timeout=60) as r:
                        dest.write_bytes(r.read())
                with Image.open(dest) as im:
                    return im.size
            except OSError:
                dest.unlink(missing_ok=True)
                time.sleep(2)
        return None

    print(f"Downloading {len(ids)} photos…", flush=True)
    names = sorted(set(LABELS.values()))
    coco = {"images": [], "annotations": [], "categories": [{"id": i, "name": n} for i, n in enumerate(names)]}
    with ThreadPoolExecutor(32) as pool:
        for n, (img, size) in enumerate(zip(ids, pool.map(fetch, ids)), start=1):
            if n % 1000 == 0:
                print(f"  {n}/{len(ids)}", flush=True)
            if not size:
                continue
            w, h = size
            coco["images"].append({"id": n, "file_name": f"{img}.jpg", "width": w, "height": h})
            for cls, x1, y1, x2, y2 in chosen[img]:
                bw, bh = (x2 - x1) * w, (y2 - y1) * h
                coco["annotations"].append({"id": len(coco["annotations"]) + 1, "image_id": n, "category_id": names.index(cls),
                                            "bbox": [x1 * w, y1 * h, bw, bh], "area": bw * bh, "iscrowd": 0})
    (a.out / "_annotations.coco.json").write_text(json.dumps(coco))
    print(f"Open Images: {len(coco['images'])} photos, {len(coco['annotations'])} boxes -> {a.out}")


if __name__ == "__main__":
    main()
