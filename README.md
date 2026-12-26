# SafetyNet

AI-based PPE compliance monitoring. A camera feed, photo or video is checked in the browser; each worker is marked
**Compliant** (green) or **Non-compliant** (red, with the missing PPE named). Every violation is logged with a snapshot.

## <picture><source media="(prefers-color-scheme: dark)" srcset="docs/icons/dark/layers.svg"><img src="docs/icons/light/layers.svg" width="20" height="20" align="absmiddle" alt=""></picture> Stack

| Part | Technology |
|---|---|
| Website | React + Vite (`src/`) |
| API | Cloudflare Worker + Hono (`worker/`) |
| Database | Cloudflare D1 (`migrations/`) |
| Snapshots | Cloudflare R2 |
| Sign-in | Email and password (PBKDF2), one-time password links by email |
| Detection | In the browser (onnxruntime-web, WebGPU or WASM). RF-DETR PPE model deployed from the Training Lab; COCO-SSD person-only baseline until then |
| Compliance rule | `shared/ppe.ts` (unit tested) |

## <picture><source media="(prefers-color-scheme: dark)" srcset="docs/icons/dark/terminal.svg"><img src="docs/icons/light/terminal.svg" width="20" height="20" align="absmiddle" alt=""></picture> Run Locally

```bash
npm install
cp .dev.vars.example .dev.vars          # local secrets, including the local master password
npm run db:migrate:local                # create local D1 tables
npm run build && npx wrangler dev       # http://localhost:8787
npm test
```

For hot reload of the website, run `npx wrangler dev` in one terminal and `npm run dev` in another (http://localhost:5173).

## <picture><source media="(prefers-color-scheme: dark)" srcset="docs/icons/dark/brain.svg"><img src="docs/icons/light/brain.svg" width="20" height="20" align="absmiddle" alt=""></picture> Training the PPE Model

In **Training Lab → Export and Train**, create an access code, open the notebook in Google Colab, choose **Run all** (A100 or G4 GPU) and paste the code. Do not use "Save in GitHub" in Colab: it commits to `main`. The notebook:

1. fetches the checked Training Lab photos and the deployed model with the code (read only, valid for 2 hours),
2. downloads public datasets whose licences allow commercial use ([training/DATASETS.md](training/DATASETS.md)),
3. merges everything (`training/prepare_dataset.py`) and fine-tunes RF-DETR (`training/train_model.py`),
4. scores the new and the deployed model on the same test photos (`training/evaluate_onnx.py`),
5. downloads `safetynet-model.zip`.

Upload that zip in **Training Lab → Models** and press **Deploy**. Nothing goes live by itself, and Deploy is refused if the new model scored lower.
Violation snapshots have boxes drawn on them, so each new violation also stores an unmarked copy for training, unless the organisation is set to **Opted Out** on the Organisations page.
If you edit the scripts in `training/`, rebuild the notebook with `python3 training/build_notebook.py`.

## <picture><source media="(prefers-color-scheme: dark)" srcset="docs/icons/dark/rocket.svg"><img src="docs/icons/light/rocket.svg" width="20" height="20" align="absmiddle" alt=""></picture> Going Live

See [docs/GO-LIVE.md](docs/GO-LIVE.md).

## <picture><source media="(prefers-color-scheme: dark)" srcset="docs/icons/dark/users.svg"><img src="docs/icons/light/users.svg" width="20" height="20" align="absmiddle" alt=""></picture> Roles

| Role | Can do |
|---|---|
| Master Administrator | Create organisations and their first administrator, connect Gmail, Training Data, Training Lab |
| Organisation administrator | Organisation Management, Configuration, Live Monitoring, all violations of the organisation |
| User | Live Monitoring, own violations |

The Master Administrator is `MASTER_EMAIL` (`wrangler.jsonc`) with the Cloudflare secret `MASTER_PASSWORD`.

<div align="center">

<br>

<a href="https://devnetra.in/connect?product=SafetyNet"><img src="docs/connect.svg" alt="Connect with Us" height="52"></a>

<br><br>

<sub>© 2026 Devnetra Consultancy · Icons by <a href="https://lucide.dev">Lucide</a>, under the <a href="docs/icons/LICENSE.txt">ISC License</a></sub>

</div>
