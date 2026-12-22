# Going live on Cloudflare

Cloudflare builds and publishes the site straight from GitHub every time `main` changes.

## Already done

| Item | Value |
|---|---|
| D1 database | `safetynet` (Asia-Pacific), tables created |
| Google OAuth Client ID (for sending email) | in `wrangler.jsonc` (`GOOGLE_CLIENT_ID`) |

## Steps for the account owner

| # | Where | What to do |
|---|---|---|
| 1 | dash.cloudflare.com → R2 Object Storage | Enable R2 (free up to 10 GB-month; a card is required). |
| 2 | R2 → Create bucket | Name: `safetynet-media`, location: Automatic. (Or ask Claude to create it once R2 is enabled.) |
| 3 | GitHub | Merge the open pull request into `main`. |
| 4 | Workers & Pages → Create → Import a repository | Connect GitHub, pick **SafetyNet**. Project name: `safetynet`. Build command: `npm run build`. Deploy command: `npx wrangler deploy`. Press **Deploy**. |
| 5 | Workers & Pages → safetynet → Settings → Variables and Secrets | Add three entries, each with type **Secret** (plain-text entries are removed by the next deploy): `SESSION_SECRET` (random text, 32+ characters), `MASTER_PASSWORD` (long and used nowhere else), `GMAIL_CLIENT_SECRET` (from the Google OAuth Web client). |
| 6 | Google Cloud Console → APIs & Services → Credentials → SafetyNet Web | Authorised redirect URI: `<live address>/api/master/gmail/callback`. |
| 7 | The live site | Sign in as the Master Administrator, then Organisations → Connect Gmail. |

Changing `SESSION_SECRET` signs everyone out, and Gmail must be connected again (its saved token is encrypted with this secret).

## Later

- Custom domain: Workers & Pages → safetynet → Settings → Domains & Routes → Add. Then add its `/api/master/gmail/callback` address to the Google redirect URIs too.
- Train the model: Training Lab → Export and train.
