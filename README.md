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
| Sign-in | Google Identity Services (ID token checked on the server) |
| Detection | In the browser. Baseline: COCO-SSD (persons only). Target: RF-DETR PPE model (ONNX) placed in `public/models/ppe/` |
| Compliance rule | `shared/ppe.ts` (unit tested) |

## Run locally

```bash
npm install
cp .dev.vars.example .dev.vars          # local secrets; DEV_LOGIN=true shows a development sign-in
npm run db:migrate:local                # create local D1 tables
npm run build && npx wrangler dev       # http://localhost:8787
npm test
```

For hot reload of the website, run `npx wrangler dev` in one terminal and `npm run dev` in another (http://localhost:5173).

## Adding the trained PPE model (phase 3)

Put these two files in `public/models/ppe/`:

- `model.onnx`: RF-DETR exported to ONNX
- `config.json`: for example
  `{"name":"RF-DETR PPE v1","classes":["person","helmet","no_helmet","vest","no_vest","shoes","no_shoes","gloves","no_gloves","goggles","no_goggles","mask","no_mask"],"inputSize":560}`

The site picks it up automatically and switches from the person-only baseline.

## Production setup (phase 5, manual steps)

1. Create a Cloudflare account and run `npx wrangler login`.
2. `npx wrangler d1 create safetynet` and paste the `database_id` into `wrangler.jsonc`.
3. `npx wrangler r2 bucket create safetynet-media`.
4. `npx wrangler secret put SESSION_SECRET` (any long random string).
5. In Google Cloud Console, create an OAuth 2.0 **Web application** client. Add the site URL to *Authorised JavaScript origins*. Put the Client ID in `GOOGLE_CLIENT_ID` in `wrangler.jsonc`.
6. Set `ADMIN_EMAILS` to the administrator Google emails. Keep `DEV_LOGIN` as `"false"`.
7. `npx wrangler d1 migrations apply safetynet --remote` then `npm run deploy`.

## Roles

| Role | Can do |
|---|---|
| User | Live monitoring, own violation log |
| Administrator | Everything a user can, plus all violations, user management, Training Lab |

The first person to sign in on a new install becomes an administrator.
