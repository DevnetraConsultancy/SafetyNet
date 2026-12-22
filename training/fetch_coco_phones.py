"""Download the COCO 2017 images that show a person with a mobile phone, for the "phone" class.

COCO (cocodataset.org): annotations CC BY 4.0; every photo keeps its own Flickr licence. Only photos whose licence
allows commercial use are taken (see COMMERCIAL); the NonCommercial and NoDerivs ones are left out.
Writes <out>/_annotations.coco.json (only "person" and "cell phone" boxes) plus the images,
which prepare_dataset.py reads with --coco <out>.

    python fetch_coco_phones.py --out /content/sources/coco-phones
"""
from __future__ import annotations

import argparse
import json
import random
import time
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ANN_URL = "http://images.cocodataset.org/annotations/annotations_trainval2017.zip"
IMG_URL = "http://images.cocodataset.org/{split}/{file}"


# COCO licence ids: 4 = CC BY, 5 = CC BY-SA, 7 = no known copyright restrictions, 8 = United States Government work.
COMMERCIAL = {4, 5, 7, 8}


def load_instances(cache: Path) -> list[tuple[str, dict]]:
    zpath = cache / "annotations_trainval2017.zip"
    if not zpath.exists():
        print("Downloading COCO annotations (241 MB)…", flush=True)
        tmp = zpath.with_suffix(".part")
        urllib.request.urlretrieve(ANN_URL, tmp)
        tmp.rename(zpath)
    with zipfile.ZipFile(zpath) as z:
        return [(split, json.loads(z.read(f"annotations/instances_{split}.json")))
                for split in ("train2017", "val2017")]


def select(ann: dict) -> dict:
    cats = {c["name"]: c["id"] for c in ann["categories"]}
    person, phone = cats["person"], cats["cell phone"]
    has_phone = {a["image_id"] for a in ann["annotations"] if a["category_id"] == phone and not a.get("iscrowd")}
    has_person = {a["image_id"] for a in ann["annotations"] if a["category_id"] == person}
    keep = has_phone & has_person & {i["id"] for i in ann["images"] if i["license"] in COMMERCIAL}
    return {
        "images": [im for im in ann["images"] if im["id"] in keep],
        "annotations": [a for a in ann["annotations"] if a["image_id"] in keep and a["category_id"] in (person, phone)],
        "categories": [{"id": person, "name": "person"}, {"id": phone, "name": "cell phone"}],
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--max-images", type=int, default=0, help="0 = every image with a person and a phone")
    ap.add_argument("--seed", type=int, default=42)
    a = ap.parse_args()
    a.out.mkdir(parents=True, exist_ok=True)

    merged = {"images": [], "annotations": [], "categories": None}
    for split, ann in load_instances(a.out.parent):
        part = select(ann)
        for im in part["images"]:
            im["_split"] = split
        merged["images"] += part["images"]
        merged["annotations"] += part["annotations"]
        merged["categories"] = part["categories"]
    random.Random(a.seed).shuffle(merged["images"])
    if a.max_images:
        merged["images"] = merged["images"][: a.max_images]
    keep = {im["id"] for im in merged["images"]}
    merged["annotations"] = [x for x in merged["annotations"] if x["image_id"] in keep]

    def fetch(im: dict) -> bool:
        dest = a.out / im["file_name"]
        if dest.exists():
            return True
        for _ in range(4):
            try:
                with urllib.request.urlopen(IMG_URL.format(split=im["_split"], file=im["file_name"]), timeout=60) as r:
                    dest.write_bytes(r.read())
                return True
            except OSError:
                time.sleep(2)
        return False

    print(f"Downloading {len(merged['images'])} COCO images with a person and a phone…", flush=True)
    ok = []
    with ThreadPoolExecutor(32) as pool:
        for good in pool.map(fetch, merged["images"]):
            ok.append(good)
            if len(ok) % 500 == 0:
                print(f"  {len(ok)}/{len(merged['images'])}", flush=True)
    merged["images"] = [im for im, good in zip(merged["images"], ok) if good]
    for im in merged["images"]:
        im.pop("_split", None)
    (a.out / "_annotations.coco.json").write_text(json.dumps(merged))
    print(f"COCO phones: {len(merged['images'])} images, {len(merged['annotations'])} boxes -> {a.out}")


if __name__ == "__main__":
    main()
