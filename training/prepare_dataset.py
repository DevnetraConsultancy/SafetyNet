"""Build one COCO-format dataset for RF-DETR from several PPE sources.

Output layout (what RF-DETR expects):
    <out>/train/_annotations.coco.json + images
    <out>/valid/_annotations.coco.json + images
    <out>/test/_annotations.coco.json  + images

Sources supported:
    - YOLO folders (images/<split>, labels/<split>) with a class-name map, e.g. Ultralytics Construction-PPE
    - Pascal VOC folders (one .xml per image), e.g. Kaggle "Safety Helmet Detection"
    - COCO folders (an _annotations.coco.json next to the images), e.g. a SafetyNet Training Lab export
      or the COCO "cell phone" subset made by fetch_coco_phones.py
Every source class is mapped onto the SafetyNet class list below; unmapped classes are dropped.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import random
import shutil
from dataclasses import dataclass, field, replace
from pathlib import Path

import os
import xml.etree.ElementTree as ET
from concurrent.futures import ProcessPoolExecutor

from PIL import Image

# The single class list the website understands (see shared/ppe.ts). Order = class index in the model.
# SafetyNet detects exactly these: person count, helmet yes/no (colour is read in the browser from the helmet pixels),
# high-visibility vest / PPE kit, safety footwear and mobile phone use.
CLASSES = [
    "person",
    "helmet", "no_helmet",
    "vest", "no_vest",
    "shoes", "no_shoes",
    "phone",
]
CLASS_ID = {c: i for i, c in enumerate(CLASSES)}

# Ultralytics Construction-PPE (CC BY 4.0): index -> SafetyNet class (None = drop)
CONSTRUCTION_PPE_MAP = {
    0: "helmet", 1: None, 2: "vest", 3: "shoes", 4: None, 5: "person",
    6: "no_helmet", 7: None, 8: None, 9: "no_shoes", 10: None, 11: "no_vest",
}

# Common class names in public PPE datasets (e.g. Roboflow Universe "Construction Site Safety") -> SafetyNet class.
# Matching is case-insensitive and ignores spaces, dashes and underscores.
NAME_MAP = {
    "person": "person", "worker": "person", "people": "person",
    "helmet": "helmet", "hardhat": "helmet", "hard-hat": "helmet", "safetyhelmet": "helmet",
    "nohelmet": "no_helmet", "nohardhat": "no_helmet", "head": "no_helmet",
    "vest": "vest", "safetyvest": "vest", "reflectivevest": "vest", "jacket": "vest",
    "safetysuit": "vest", "coverall": "vest", "coveralls": "vest", "ppekit": "vest", "boilersuit": "vest",
    "reflectivejacket": "vest", "hivis": "vest", "hivisvest": "vest", "highvisibilityvest": "vest",
    "novest": "no_vest", "nosafetyvest": "no_vest",
    "shoes": "shoes", "boots": "shoes", "safetyshoes": "shoes", "safetyboot": "shoes", "safetyboots": "shoes",
    "noshoes": "no_shoes", "noboots": "no_shoes",
    "phone": "phone", "cellphone": "phone", "mobilephone": "phone", "mobile": "phone", "smartphone": "phone",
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
    group: str = "any"    # "train", "valid" or "test" when the source fixes it; "holdout" = valid or test; "any" = all three
    key: str = ""         # photos with the same key always land in the same split
    own: bool = False     # a photo from the Training Lab


def read_yolo(root: Path, class_map: dict[int, str | None], name: str) -> list[Item]:
    """Read a YOLO dataset: root/images/<split>/*.jpg with root/labels/<split>/*.txt."""
    items: list[Item] = []
    for img in sorted((root / "images").rglob("*")):  # official "train" photos stay in train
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


def iou(a: tuple, b: tuple) -> float:
    ax, ay, aw, ah = a; bx, by, bw, bh = b
    ix = max(0.0, min(ax + aw, bx + bw) - max(ax, bx)); iy = max(0.0, min(ay + ah, by + bh) - max(ay, by))
    inter = ix * iy
    union = aw * ah + bw * bh - inter
    return inter / union if union > 0 else 0.0


def apply_people(items: list[Item], root: Path) -> None:
    """Add people found by autolabel_people.py (root/_people.json), skipping ones the dataset already boxes."""
    f = root / "_people.json"
    if not f.exists():
        return
    found = json.loads(f.read_text())
    added = 0
    for it in items:
        try:
            key = it.image.relative_to(root).as_posix()
        except ValueError:
            continue
        have = [b[1:] for b in it.boxes if b[0] == "person"]
        for box in found.get(key, []):
            if all(iou(tuple(box), h) < 0.5 for h in have):
                it.boxes.append(("person", *box))
                added += 1
    print(f"  + {added} people added by the person auto-labeller")


def yolo_names(root: Path) -> list[str] | None:
    """Class names from a YOLO data.yaml anywhere under root."""
    import yaml
    for y in sorted(root.rglob("*.yaml")):
        try:
            names = (yaml.safe_load(y.read_text()) or {}).get("names")
        except Exception:
            continue
        if isinstance(names, dict):
            names = [names[k] for k in sorted(names)]
        if isinstance(names, list) and names:
            return [str(n) for n in names]
    return None


def read_yolo_anywhere(root: Path, class_map: dict[int, str], name: str) -> list[Item]:
    """YOLO labels anywhere under root (e.g. SH17 from Kaggle): each image's .txt is found by file name."""
    labels = {p.stem: p for p in root.rglob("*.txt")}
    items: list[Item] = []
    for img in sorted(root.rglob("*")):
        if img.suffix.lower() not in IMG_EXT or img.stem not in labels:
            continue
        try:
            with Image.open(img) as im:
                w, h = im.size
        except OSError:
            continue
        it = Item(image=img, width=w, height=h, group="any")
        for line in labels[img.stem].read_text().splitlines():
            parts = line.split()
            if len(parts) < 5 or int(float(parts[0])) not in class_map:
                continue
            cx, cy, bw, bh = (float(v) for v in parts[1:5])
            it.boxes.append((class_map[int(float(parts[0]))], (cx - bw / 2) * w, (cy - bh / 2) * h, bw * w, bh * h))
        items.append(it)
    print(f"{name}: {len(items)} images, {sum(len(i.boxes) for i in items)} boxes")
    return items


def read_voc(root: Path, name: str) -> list[Item]:
    """Pascal VOC: one .xml per image anywhere under root. Class names go through NAME_MAP ("head" = no helmet)."""
    images = {p.name: p for p in root.rglob("*") if p.suffix.lower() in IMG_EXT}
    items: list[Item] = []
    for xml in sorted(root.rglob("*.xml")):
        try:
            doc = ET.parse(xml).getroot()
        except ET.ParseError:
            continue
        fname = (doc.findtext("filename") or "").strip()
        img = images.get(fname) or images.get(xml.stem + ".png") or images.get(xml.stem + ".jpg")
        if img is None:
            continue
        w = int(float(doc.findtext("size/width") or 0)); h = int(float(doc.findtext("size/height") or 0))
        if not w or not h:
            with Image.open(img) as im:
                w, h = im.size
        it = Item(image=img, width=w, height=h, group="any")
        for obj in doc.iter("object"):
            cls = normalise(obj.findtext("name") or "")
            bb = obj.find("bndbox")
            if cls is None or bb is None:
                continue
            x1, y1, x2, y2 = (float(bb.findtext(k) or 0) for k in ("xmin", "ymin", "xmax", "ymax"))
            it.boxes.append((cls, x1, y1, x2 - x1, y2 - y1))
        items.append(it)
    print(f"{name}: {len(items)} images, {sum(len(i.boxes) for i in items)} boxes")
    return items


def read_coco(folder: Path, name: str, class_map: dict[str, str] | None = None) -> list[Item]:
    """Read a COCO folder (a Training Lab export or a Roboflow COCO download). Class names are matched by name."""
    ann = json.loads((folder / "_annotations.coco.json").read_text())
    cats = {c["id"]: c["name"] for c in ann["categories"]}
    by_img: dict[int, Item] = {}
    for im in ann["images"]:
        by_img[im["id"]] = Item(image=folder / im["file_name"], width=im["width"], height=im["height"], key=im.get("group", ""))
    for a in ann["annotations"]:
        if a.get("iscrowd"):
            continue
        raw = cats[a["category_id"]]
        cname = (class_map or {}).get(raw) or normalise(raw)
        if cname is None or a["image_id"] not in by_img:
            continue
        x, y, w, h = a["bbox"]
        by_img[a["image_id"]].boxes.append((cname, x, y, w, h))
    items = [i for i in by_img.values() if i.image.exists()]
    print(f"{name}: {len(items)} images, {sum(len(i.boxes) for i in items)} boxes")
    return items


def part_of(it: Item) -> str:
    """The split of a photo, from a hash of its key. It never changes between runs, so the test photos of one model
    are never training photos of the next, and scores stay comparable over time."""
    if it.group in ("train", "valid", "test"):
        return it.group
    # Roboflow exports hold several altered copies of one photo, named <photo>.rf.<hash>; keep the copies together.
    key = it.key or it.image.stem.split(".rf.")[0]
    n = int(hashlib.sha1(key.encode()).hexdigest(), 16) % 100
    if it.group == "holdout":
        return "valid" if n < 50 else "test"
    return "test" if n < 10 else "valid" if n < 20 else "train"


def split(items: list[Item], own_repeat: int) -> dict[str, list[Item]]:
    out: dict[str, list[Item]] = {"train": [], "valid": [], "test": []}
    for it in items:
        out[part_of(it)].append(it)
    # Our own factory photos are few next to the public ones, so each is seen several times per pass.
    out["train"] += [replace(i, boxes=list(i.boxes)) for i in out["train"] if i.own for _ in range(own_repeat - 1)]
    return out


def _shrink(job: tuple[str, str, int, int]) -> tuple[int, int]:
    """Resize one photo (runs in a worker process). draft() lets JPEG decode at reduced size, which is much faster."""
    src, dst, w, h = job
    with Image.open(src) as im:
        im.draft("RGB", (w, h))
        im = im.convert("RGB").resize((w, h), Image.BILINEAR if max(im.size) > 2 * max(w, h) else Image.LANCZOS)
        im.save(dst, quality=92)
    return w, h


def write_coco(items: list[Item], dest: Path, max_side: int = 1280) -> None:
    """Write images and annotations. Images larger than max_side are shrunk (boxes scaled to match),
    which keeps a dataset of many high-resolution photos fast to train on. Uses every CPU core."""
    dest.mkdir(parents=True, exist_ok=True)
    images, anns, jobs = [], [], []
    aid = 1
    for n, it in enumerate(items, start=1):
        k = min(1.0, max_side / max(it.width, it.height)) if max_side else 1.0
        if k < 1.0:
            fname = f"{n:06d}.jpg"
            nw, nh = max(1, round(it.width * k)), max(1, round(it.height * k))
            jobs.append((str(it.image), str(dest / fname), nw, nh))
            it.boxes = [(c, x * k, y * k, w * k, h * k) for c, x, y, w, h in it.boxes]
            it.width, it.height = nw, nh
        else:
            fname = f"{n:06d}{it.image.suffix.lower()}"
            shutil.copy2(it.image, dest / fname)
        images.append({"id": n, "file_name": fname, "width": it.width, "height": it.height, "own": it.own})
        for cls, x, y, w, h in it.boxes:
            x, y = max(0.0, x), max(0.0, y)
            w, h = min(w, it.width - x), min(h, it.height - y)
            if w < 1 or h < 1:
                continue
            anns.append({"id": aid, "image_id": n, "category_id": CLASS_ID[cls],
                         "bbox": [round(x, 2), round(y, 2), round(w, 2), round(h, 2)],
                         "area": round(w * h, 2), "iscrowd": 0})
            aid += 1
    if jobs:
        print(f"  {dest.name}: shrinking {len(jobs)} large photos on {os.cpu_count()} CPU cores…", flush=True)
        with ProcessPoolExecutor() as pool:
            for done, _ in enumerate(pool.map(_shrink, jobs, chunksize=16), start=1):
                if done % 500 == 0 or done == len(jobs):
                    print(f"    {done}/{len(jobs)}", flush=True)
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
    ap.add_argument("--yolo", action="append", default=[],
                    help="YOLO dataset folder, class names from its data.yaml; FOLDER::name1,name2,... gives names to use if there is none (repeatable)")
    ap.add_argument("--voc", type=Path, action="append", default=[], help="Pascal VOC folder (repeatable)")
    ap.add_argument("--coco", type=Path, action="append", default=[], help="extra COCO folder (repeatable)")
    ap.add_argument("--coco-people", type=Path, action="append", default=[],
                    help="COCO folder whose people come partly from autolabel_people.py; photos without a person are dropped (repeatable)")
    ap.add_argument("--own", type=Path, help="COCO folder with the checked Training Lab photos (fetch_safetynet.py)")
    ap.add_argument("--own-repeat", type=int, default=3, help="how often each own photo is used in training")
    ap.add_argument("--min-boxes", type=int, default=0, help="stop when a class has fewer training boxes than this")
    ap.add_argument("--coco-split-root", type=Path, action="append", default=[],
                    help="COCO dataset with train/valid/test sub-folders, e.g. a Roboflow download (repeatable)")
    ap.add_argument("--max-images", type=int, default=0, help="keep only N images (quick tests)")
    ap.add_argument("--max-side", type=int, default=1280, help="shrink larger images to this many pixels (0 = keep)")
    ap.add_argument("--seed", type=int, default=42)
    a = ap.parse_args()

    items: list[Item] = []
    if a.construction_ppe:
        items += read_yolo(a.construction_ppe, CONSTRUCTION_PPE_MAP, "Construction-PPE")
    for spec in a.yolo:
        folder, _, given = spec.partition("::")
        root = Path(folder)
        names = yolo_names(root) or (given.split(",") if given else None)  # the dataset's own data.yaml wins
        if not names:
            print(f"Skipped {root}: no data.yaml with class names found")
            continue
        cmap = {i: c for i, n in enumerate(names) if (c := normalise(n))}
        print(f"{root.name}: classes used -> " + ", ".join(f"{names[i]}={c}" for i, c in cmap.items()))
        part = read_yolo_anywhere(root, cmap, f"YOLO {root.name}")
        apply_people(part, root)
        items += part
    for v in a.voc:
        part = read_voc(v, f"VOC {v.name}")
        apply_people(part, v)
        items += part
    for c in a.coco:
        items += read_coco(c, f"COCO {c.name}")
    for c in a.coco_people:
        part = read_coco(c, f"COCO {c.name}")
        apply_people(part, c)
        items += [i for i in part if any(b[0] == "person" for b in i.boxes)]
    if a.own:
        part = read_coco(a.own, "SafetyNet Training Lab")
        for it in part:
            it.own = True
        items += part
    for root in a.coco_split_root:
        for sub in ("train", "valid", "test"):
            if (root / sub / "_annotations.coco.json").exists():
                part = read_coco(root / sub, f"{root.name}/{sub}")
                apply_people(part, root)
                for it in part:
                    it.group = sub
                items += part
    if not items:
        raise SystemExit("No images found. Give at least one source.")
    if a.max_images:
        random.Random(a.seed).shuffle(items)
        items = items[: a.max_images]
    if a.out.exists():
        shutil.rmtree(a.out)
    splits = split(items, a.own_repeat)
    for name, part in splits.items():
        write_coco(part, a.out / name, a.max_side)
    summary(splits)
    few = [c for c in CLASSES if sum(b[0] == c for i in splits["train"] for b in i.boxes) < a.min_boxes]
    if few:
        raise SystemExit(f"Too few training examples for: {', '.join(few)}. A dataset probably did not download.")
    print(f"\nDataset written to {a.out}")


if __name__ == "__main__":
    main()
