"""Build one COCO-format dataset for RF-DETR from several PPE sources.

Output layout (what RF-DETR expects):
    <out>/train/_annotations.coco.json + images
    <out>/valid/_annotations.coco.json + images
    <out>/test/_annotations.coco.json  + images

Sources supported:
    - YOLO folders (images/<split>, labels/<split>) with a class-name map, e.g. Ultralytics Construction-PPE
    - COCO folders (an _annotations.coco.json next to the images), e.g. a SafetyNet Training Lab export
Every source class is mapped onto the SafetyNet class list below; unmapped classes are dropped.
"""
from __future__ import annotations

import argparse
import json
import random
import shutil
from dataclasses import dataclass, field
from pathlib import Path

from PIL import Image

# The single class list the website understands (see shared/ppe.ts). Order = class index in the model.
CLASSES = [
    "person",
    "helmet", "no_helmet",
    "vest", "no_vest",
    "shoes", "no_shoes",
    "gloves", "no_gloves",
    "goggles", "no_goggles",
    "mask", "no_mask",
]
CLASS_ID = {c: i for i, c in enumerate(CLASSES)}

# Ultralytics Construction-PPE (CC BY 4.0): index -> SafetyNet class (None = drop)
CONSTRUCTION_PPE_MAP = {
    0: "helmet", 1: "gloves", 2: "vest", 3: "shoes", 4: "goggles", 5: "person",
    6: "no_helmet", 7: "no_goggles", 8: "no_gloves", 9: "no_shoes", 10: None, 11: "no_vest",
}

# Common class names in public PPE datasets (e.g. Roboflow Universe "Construction Site Safety") -> SafetyNet class.
# Matching is case-insensitive and ignores spaces, dashes and underscores.
NAME_MAP = {
    "person": "person", "worker": "person", "people": "person",
    "helmet": "helmet", "hardhat": "helmet", "hard-hat": "helmet", "safetyhelmet": "helmet",
    "nohelmet": "no_helmet", "nohardhat": "no_helmet", "head": "no_helmet",
    "vest": "vest", "safetyvest": "vest", "reflectivevest": "vest", "jacket": "vest",
    "novest": "no_vest", "nosafetyvest": "no_vest",
    "shoes": "shoes", "boots": "shoes", "safetyshoes": "shoes", "safetyboot": "shoes", "safetyboots": "shoes",
    "noshoes": "no_shoes", "noboots": "no_shoes",
    "gloves": "gloves", "glove": "gloves", "nogloves": "no_gloves", "noglove": "no_gloves",
    "goggles": "goggles", "glasses": "goggles", "safetyglasses": "goggles", "nogoggles": "no_goggles", "nogoggle": "no_goggles",
    "mask": "mask", "facemask": "mask", "nomask": "no_mask",
}


def normalise(name: str) -> str | None:
    key = "".join(ch for ch in name.lower() if ch.isalnum())
    if name in CLASS_ID:
        return name
    return NAME_MAP.get(key)


IMG_EXT = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}


@dataclass
class Item:
    image: Path
    boxes: list[tuple[str, float, float, float, float]] = field(default_factory=list)  # (class, x, y, w, h) pixels
    width: int = 0
    height: int = 0
    group: str = "train"  # suggested split from the source


def read_yolo(root: Path, class_map: dict[int, str | None], name: str) -> list[Item]:
    """Read a YOLO dataset: root/images/<split>/*.jpg with root/labels/<split>/*.txt."""
    items: list[Item] = []
    for img in sorted((root / "images").rglob("*")):
        if img.suffix.lower() not in IMG_EXT:
            continue
        split = img.parent.name
        lbl = root / "labels" / img.relative_to(root / "images").with_suffix(".txt")
        with Image.open(img) as im:
            w, h = im.size
        it = Item(image=img, width=w, height=h, group="train" if split == "train" else "holdout")
        if lbl.exists():
            for line in lbl.read_text().splitlines():
                parts = line.split()
                if len(parts) < 5:
                    continue
                cls = class_map.get(int(parts[0]))
                if cls is None:
                    continue
                cx, cy, bw, bh = (float(v) for v in parts[1:5])
                it.boxes.append((cls, (cx - bw / 2) * w, (cy - bh / 2) * h, bw * w, bh * h))
        items.append(it)
    print(f"{name}: {len(items)} images, {sum(len(i.boxes) for i in items)} boxes")
    return items


def read_coco(folder: Path, name: str, class_map: dict[str, str] | None = None) -> list[Item]:
    """Read a COCO folder (a Training Lab export or a Roboflow COCO download). Class names are matched by name."""
    ann = json.loads((folder / "_annotations.coco.json").read_text())
    cats = {c["id"]: c["name"] for c in ann["categories"]}
    by_img: dict[int, Item] = {}
    for im in ann["images"]:
        by_img[im["id"]] = Item(image=folder / im["file_name"], width=im["width"], height=im["height"], group="any")
    for a in ann["annotations"]:
        raw = cats[a["category_id"]]
        cname = (class_map or {}).get(raw) or normalise(raw)
        if cname is None or a["image_id"] not in by_img:
            continue
        x, y, w, h = a["bbox"]
        by_img[a["image_id"]].boxes.append((cname, x, y, w, h))
    items = [i for i in by_img.values() if i.image.exists()]
    print(f"{name}: {len(items)} images, {sum(len(i.boxes) for i in items)} boxes")
    return items


def split(items: list[Item], valid: float, test: float, seed: int) -> dict[str, list[Item]]:
    """Source 'train' images stay in train; 'holdout' images are split between valid and test;
    'any' images (e.g. Lab exports) are spread over all three."""
    rnd = random.Random(seed)
    out = {"train": [], "valid": [], "test": []}
    holdout = [i for i in items if i.group == "holdout"]
    anyg = [i for i in items if i.group == "any"]
    out["train"] += [i for i in items if i.group == "train"]
    rnd.shuffle(holdout)
    half = len(holdout) // 2
    out["valid"] += holdout[:half]
    out["test"] += holdout[half:]
    rnd.shuffle(anyg)
    nv, nt = int(len(anyg) * valid), int(len(anyg) * test)
    out["valid"] += anyg[:nv]
    out["test"] += anyg[nv:nv + nt]
    out["train"] += anyg[nv + nt:]
    return out


def write_coco(items: list[Item], dest: Path) -> None:
    dest.mkdir(parents=True, exist_ok=True)
    images, anns = [], []
    aid = 1
    for n, it in enumerate(items, start=1):
        fname = f"{n:06d}{it.image.suffix.lower()}"
        shutil.copy2(it.image, dest / fname)
        images.append({"id": n, "file_name": fname, "width": it.width, "height": it.height})
        for cls, x, y, w, h in it.boxes:
            x, y = max(0.0, x), max(0.0, y)
            w, h = min(w, it.width - x), min(h, it.height - y)
            if w < 1 or h < 1:
                continue
            anns.append({"id": aid, "image_id": n, "category_id": CLASS_ID[cls],
                         "bbox": [round(x, 2), round(y, 2), round(w, 2), round(h, 2)],
                         "area": round(w * h, 2), "iscrowd": 0})
            aid += 1
    cats = [{"id": i, "name": c, "supercategory": "ppe"} for i, c in enumerate(CLASSES)]
    (dest / "_annotations.coco.json").write_text(json.dumps({"images": images, "annotations": anns, "categories": cats}))


def summary(splits: dict[str, list[Item]]) -> None:
    print(f"\n{'class':<12}" + "".join(f"{s:>8}" for s in splits))
    for c in CLASSES:
        print(f"{c:<12}" + "".join(f"{sum(b[0] == c for i in v for b in i.boxes):>8}" for v in splits.values()))
    print(f"{'images':<12}" + "".join(f"{len(v):>8}" for v in splits.values()))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--construction-ppe", type=Path, help="folder with images/ and labels/")
    ap.add_argument("--coco", type=Path, action="append", default=[], help="extra COCO folder (repeatable)")
    ap.add_argument("--coco-split-root", type=Path, action="append", default=[],
                    help="COCO dataset with train/valid/test sub-folders, e.g. a Roboflow download (repeatable)")
    ap.add_argument("--max-images", type=int, default=0, help="keep only N images (quick tests)")
    ap.add_argument("--seed", type=int, default=42)
    a = ap.parse_args()

    items: list[Item] = []
    if a.construction_ppe:
        items += read_yolo(a.construction_ppe, CONSTRUCTION_PPE_MAP, "Construction-PPE")
    for c in a.coco:
        items += read_coco(c, f"COCO {c.name}")
    for root in a.coco_split_root:
        for sub in ("train", "valid", "test"):
            if (root / sub / "_annotations.coco.json").exists():
                part = read_coco(root / sub, f"{root.name}/{sub}")
                for it in part:
                    it.group = "train" if sub == "train" else "holdout"
                items += part
    if not items:
        raise SystemExit("No images found. Give at least one source.")
    if a.max_images:
        random.Random(a.seed).shuffle(items)
        items = items[: a.max_images]
    if a.out.exists():
        shutil.rmtree(a.out)
    splits = split(items, valid=0.1, test=0.1, seed=a.seed)
    for name, part in splits.items():
        write_coco(part, a.out / name)
    summary(splits)
    print(f"\nDataset written to {a.out}")


if __name__ == "__main__":
    main()
