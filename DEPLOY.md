# Publishing DTC Charts (no command line)

Everything runs on **Cloudflare Workers** (the app and its API) with a **D1 database**
(Cloudflare's hosted SQLite), deployed straight from **GitHub**. After setup, publishing an
update is just "Push" in GitHub Desktop: Cloudflare rebuilds and deploys it by itself.

You need: a GitHub account with [GitHub Desktop](https://desktop.github.com), a free Cloudflare
account and a Discord account. About 20 minutes.

---

## 1. Put the project on GitHub (GitHub Desktop)

1. Open GitHub Desktop → **File → Add local repository…** → choose the `aurora-charts` folder.
2. It says "this directory does not appear to be a Git repository": click **create a repository**,
   then **Create repository**.
3. Click **Publish repository**. Keep **"Keep this code private"** ticked → **Publish**.

## 2. Create the database (Cloudflare dashboard)

1. Go to <https://dash.cloudflare.com> → **Storage & Databases → D1 SQL Database → Create**.
2. Name it `dtc-charts` → **Create**.
3. On the database page, copy the **Database ID** (a long code like `4f1c…`).

## 3. Paste the database ID (GitHub website)

1. Open your repository on github.com and click the file **`wrangler.jsonc`**.
2. Click the ✏️ pencil (Edit), replace `PASTE-YOUR-D1-DATABASE-ID-HERE` with the ID you copied.
3. **Commit changes…** → **Commit changes**.
4. In GitHub Desktop, click **Fetch origin**, then **Pull origin** so your computer has the change too.

## 4. Connect GitHub to Cloudflare

1. Cloudflare dashboard → **Compute (Workers) → Workers & Pages → Create → Import a repository**.
2. **Connect GitHub**, allow access to your repository, and select it.
3. Settings (these are the defaults, just check them):
   - Project name: `dtc-charts`
   - Build command: `npm run build`
   - Deploy command: `npx wrangler deploy`
4. **Create and deploy**. After a couple of minutes you get an address like
   `https://dtc-charts.<your-name>.workers.dev`. Opening it shows the home page;
   the charts stay locked until step 6.

## 5. Discord application

1. <https://discord.com/developers/applications> → **New Application** → name it "DTC Charts".
2. **OAuth2** page: copy the **Client ID**, then **Reset Secret** and copy the **Client Secret**.
3. Under **Redirects**, add: `https://dtc-charts.<your-name>.workers.dev/auth/discord/callback`
   (use your custom domain instead if you add one in step 7) → **Save Changes**.

Members sign in with the `identify` and `guilds` permissions only: the app sees their name,
avatar and which servers they're in. Never their messages or email.

## 6. Settings (Cloudflare dashboard)

Workers & Pages → **dtc-charts → Settings → Variables and Secrets → Add**:

| Type   | Name                    | Value |
|--------|-------------------------|-------|
| Text   | `DISCORD_CLIENT_ID`     | Client ID from step 5 |
| Secret | `DISCORD_CLIENT_SECRET` | Client Secret from step 5 |
| Text   | `DISCORD_GUILD_IDS`     | `1446055718372249673` (Da Traders' Convex; add more IDs comma-separated) |
| Text   | `OWNER_DISCORD_ID`      | Your own Discord user ID* |
| Secret | `SESSION_SECRET`        | Any 40+ random characters (a password generator works) |
| Text   | `PUBLIC_URL`            | Only if you use a custom domain, e.g. `https://charts.yourdomain.com` |
| Secret | `LSE_KEY`               | Optional: London Strategic Edge key for deeper forex/metals history |
| Secret | `OANDA_TOKEN`           | Recommended: real-time forex, gold/silver, index CFDs and oil (see below) |
| Text   | `OANDA_ENV`             | `practice` for a demo account (default) or `live` for a real one |

\* Discord → User Settings → Advanced → turn on **Developer Mode**, then right-click your
name → **Copy User ID**. This attaches your existing scripts and settings to your account.

Click **Deploy** when it asks. Sign in on your site with Discord. If you're in the server,
the charts open.

> Never add a variable called `MODE`: `MODE=local` turns login off (it's only for your computer).

### Real-time forex, gold and indices (OANDA, free)

1. Open a free **demo (practice) account** at <https://www.oanda.com> (no deposit needed).
2. Sign in to the demo account → **Manage API Access** (under your profile/tools menu) → **Generate** a token, then copy it.
3. Add it in Cloudflare as the **Secret** `OANDA_TOKEN` (step 6) and click **Deploy**.

Forex pairs, gold/silver, index CFDs (US30, NAS100, SPX500, GER40, UK100…) and oil then update about
every second, and the chart legend shows **OANDA** as the source. Which instruments you get depends on
your OANDA account's region; anything it doesn't offer keeps using Yahoo. Stocks always use Yahoo.

## 7. Your own domain (optional)

Your domain must be on Cloudflare (Websites → Add a domain).
Then dtc-charts → **Settings → Domains & Routes → Add → Custom domain** → `charts.yourdomain.com`.
Afterwards, update the Discord redirect (step 5) and set `PUBLIC_URL` (step 6) to the new address.

## 8. Bring over your current scripts and settings (once)

1. On your computer, open `deploy/import-my-data.sql` in any text editor and copy everything (it stays off GitHub on purpose: it holds your private script and settings).
2. Cloudflare → **Storage & Databases → D1 → dtc-charts → Console**, paste, click **Execute**.
3. Sign in with Discord. With `OWNER_DISCORD_ID` set, your scripts, layouts, drawings and settings
   appear on your account.

## 9. Recommended protection (Cloudflare dashboard)

- **Security → Settings → Bot Fight Mode**: on.
- **Security → WAF → Rate limiting rules → Create**: if the URI path starts with `/auth/`,
  allow 20 requests per minute per IP, then block.

## Publishing updates

Make changes → GitHub Desktop → **Commit to main** → **Push origin**. Cloudflare builds and
deploys automatically (watch it under dtc-charts → **Deployments**). If a build fails, the
previous version stays live.

---

## What's protected

- `/app` and everything under `/api` need a signed-in member of an allowed Discord server;
  membership is re-checked every hour, so leaving or being removed ends access.
- Sessions are random 256-bit IDs in HttpOnly, Secure, SameSite cookies, stored hashed.
  Discord tokens never reach the browser.
- Cross-site writes are blocked (Origin check plus JSON-only bodies). Strict Content-Security-Policy,
  HSTS and anti-framing headers are set on every page.
- Each member's settings, drawings, alerts and scripts are separate. Public scripts are shared.
  Per-member storage is capped at 25 MB.

## Working on your computer

`npm run dev` runs the site at <http://localhost:5173> with no login. Your local data lives in
`apps/worker/.data/local.db`. To try Discord sign-in locally, create `apps/worker/.dev.vars`
with the same names as step 6, plus `PUBLIC_URL=http://localhost:5173` and `MODE=production`.
