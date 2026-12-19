# Going live on Cloudflare

Cloudflare builds and publishes the site straight from GitHub every time `main` changes.

## Already done

| Item | Value |
|---|---|
| D1 database | `safetynet` (Asia-Pacific), tables created |
| Google OAuth Client ID | in `wrangler.jsonc` (`GOOGLE_CLIENT_ID`) |

## Steps for the account owner

| # | Where | What to do |
|---|---|---|
| 1 | dash.cloudflare.com → R2 Object Storage | Enable R2 (free up to 10 GB-month; a card is required). |
| 2 | R2 → Create bucket | Name: `safetynet-media`, location: Automatic. (Or ask Claude to create it once R2 is enabled.) |
| 3 | GitHub | Merge the open pull request into `main`. |
| 4 | Workers & Pages → Create → Import a repository | Connect GitHub, pick **SafetyNet**. Project name: `safetynet`. Build command: `npm run build`. Deploy command: `npx wrangler deploy`. Press **Deploy**. |
| 5 | Workers & Pages → safetynet → Settings → Variables and Secrets | Add **Secret** `SESSION_SECRET` = any random text of 32+ characters. Save (the site redeploys). |
| 6 | Same page, top | Copy the live address, e.g. `https://safetynet.<your-subdomain>.workers.dev`. |
| 7 | Google Cloud Console → APIs & Services → Credentials → SafetyNet Web | Add that address under **Authorised JavaScript origins**. Save. Wait 5 minutes. |
| 8 | The live site | Sign in with the Google account listed in `ADMIN_EMAILS` (`wrangler.jsonc`). It becomes Administrator; everyone else is a User. |

## Later

- Custom domain: Workers & Pages → safetynet → Settings → Domains & Routes → Add. Then add it to Google origins too.
- Train the model: Training Lab → Export and train.
