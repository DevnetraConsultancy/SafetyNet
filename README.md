# SafetyNet

AI-based PPE compliance monitoring. A camera feed, photo or video is checked in the browser; each worker is marked
**Compliant** (green) or **Non-compliant** (red, with the missing PPE named). Every violation is logged with a snapshot.

## Stack

| Part | Technology |
|---|---|
| Website | React + Vite (`src/`) |
| API | Cloudflare Worker + Hono (`worker/`) |
| Database | Cloudflare D1 (`migrations/`) |
| Snapshots | Cloudflare R2 |
| Sign-in | Email and password (PBKDF2), one-time password links by email |
| Detection | In the browser (onnxruntime-web, WebGPU or WASM). RF-DETR PPE model deployed from the Training Lab; COCO-SSD person-only baseline until then |
| Compliance rule | `shared/ppe.ts` (unit tested) |

## Run locally

```bash
npm install
cp .dev.vars.example .dev.vars          # local secrets, including the local master password
npm run db:migrate:local                # create local D1 tables
npm run build && npx wrangler dev       # http://localhost:8787
npm test
```

For hot reload of the website, run `npx wrangler dev` in one terminal and `npm run dev` in another (http://localhost:5173).

## Training the PPE model

Open `notebooks/SafetyNet_Train_PPE_Model.ipynb` in Google Colab (free T4 GPU) and run all cells. Choose **Runtime → Change runtime type → T4 GPU** first; the notebook stops if there is no GPU. Do not use "Save in GitHub" in Colab: it commits to `main`. It:

1. downloads public PPE datasets (Ultralytics Construction-PPE, CC BY 4.0; optional Roboflow Universe sets),
2. merges them with your Training Lab export (`training/prepare_dataset.py`),
3. fine-tunes RF-DETR with augmentation (flip, brightness, blur, rotation, noise) in `training/train_model.py`,
4. exports ONNX and scores it on the test split (`training/evaluate_onnx.py`), optionally next to the deployed model,
5. downloads `safetynet-model.zip`.

Upload that zip in **Training Lab → Models** and press **Deploy**. Deploy is refused if its mAP is lower than the deployed model.
If you edit the scripts in `training/`, rebuild the notebook with `python3 training/build_notebook.py`.

## Going live

See [docs/GO-LIVE.md](docs/GO-LIVE.md).

## Roles

| Role | Can do |
|---|---|
| Master Administrator | Create organisations and their first administrator, connect Gmail, Training Data, Training Lab |
| Organisation administrator | Organisation Management, Configuration, Live Monitoring, all violations of the organisation |
| User | Live Monitoring, own violations |

The Master Administrator is `MASTER_EMAIL` (`wrangler.jsonc`) with the Cloudflare secret `MASTER_PASSWORD`.
