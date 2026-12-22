"""Download the checked Training Lab photos and the deployed model from the SafetyNet website.

Needs the short-lived access code from Training Lab -> Export and Train. The code is read from the environment
variable SAFETYNET_CODE, so it is never written in the notebook or shown in its output. The photos show workers:
keep them on the Colab machine only (it is wiped after the session) and never copy them to Google Drive.

    python fetch_safetynet.py --url https://... --out /content/own --model-out /content/current [--lock ids.json] [--reuse-lock]

Exit code 3 = the code is wrong or has expired.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path


class Site:
    def __init__(self, url: str, code: str):
        self.base, self.code = url.rstrip("/") + "/api/colab", code

    def get(self, path: str) -> bytes:
        req = urllib.request.Request(self.base + path, headers={"authorization": f"Bearer {self.code}", "user-agent": "SafetyNet-Training/1.0"})
        for attempt in range(4):
            try:
                with urllib.request.urlopen(req, timeout=120) as r:
                    return r.read()
            except urllib.error.HTTPError as e:
                if e.code in (401, 404):
                    raise
                error: Exception = e
            except OSError as e:
                error = e
            time.sleep(2 * (attempt + 1))
        raise error

    def json(self, path: str) -> dict:
        return json.loads(self.get(path))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--url", required=True)
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--model-out", required=True, type=Path)
    ap.add_argument("--lock", type=Path, help="remembers which photos this training run uses")
    ap.add_argument("--reuse-lock", action="store_true", help="resuming: use only the photos in the lock file")
    a = ap.parse_args()
    site = Site(a.url, os.environ.get("SAFETYNET_CODE", "").strip())

    photos, after = [], ""
    try:
        while True:
            page = site.json(f"/images?after={after}")
            photos += page["images"]
            after = page["next"]
            if not after:
                break
    except urllib.error.HTTPError as e:
        if e.code == 401:
            print("The access code is wrong or has expired.")
            sys.exit(3)
        raise

    # A run that resumes must see the same photos, or its checkpoints no longer fit.
    if a.reuse_lock and a.lock and a.lock.exists():
        ids = set(json.loads(a.lock.read_text()))
        photos = [p for p in photos if p["id"] in ids]
    elif a.lock:
        a.lock.parent.mkdir(parents=True, exist_ok=True)
        a.lock.write_text(json.dumps([p["id"] for p in photos]))

    a.out.mkdir(parents=True, exist_ok=True)

    def fetch(p: dict) -> None:
        (a.out / f"{p['id']}.jpg").write_bytes(site.get(f"/images/{p['id']}/file"))

    with ThreadPoolExecutor(8) as pool:
        list(pool.map(fetch, photos))
    names = sorted({b["label"] for p in photos for b in p["annotations"]})
    coco = {"images": [], "annotations": [], "categories": [{"id": i, "name": n} for i, n in enumerate(names)]}
    for n, p in enumerate(photos, start=1):
        coco["images"].append({"id": n, "file_name": f"{p['id']}.jpg", "width": p["width"], "height": p["height"], "group": p["group"]})
        for b in p["annotations"]:
            coco["annotations"].append({"id": len(coco["annotations"]) + 1, "image_id": n, "category_id": names.index(b["label"]),
                                        "bbox": [b["x"], b["y"], b["w"], b["h"]], "area": b["w"] * b["h"], "iscrowd": 0})
    (a.out / "_annotations.coco.json").write_text(json.dumps(coco))
    print(f"SafetyNet: {len(photos)} checked photos, {len(coco['annotations'])} boxes")

    model = site.json("/model")["model"]
    if model:
        a.model_out.mkdir(parents=True, exist_ok=True)
        (a.model_out / "model.onnx").write_bytes(site.get("/model/file"))
        (a.model_out / "config.json").write_text(json.dumps(model))
        print("Deployed model:", model["name"])
    else:
        print("No model is deployed on the website yet.")


if __name__ == "__main__":
    main()
