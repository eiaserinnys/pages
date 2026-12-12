# pages

A lightweight HTML page hosting service. It runs as a Cloudflare Worker, or on one Linux server with Node and SQLite. Clients upload HTML or multifile bundles through a Bearer-token-authenticated API and receive a stable page URL; a Google OAuth-protected dashboard lets authorized users manage visibility and deletion.

![Dashboard](docs/dashboard.png)

## Features

- **HTML upload** — POST an HTML string or a multifile bundle and get back a `/p/:id` page URL
- **Document revisions** — opt-in `/d/:slug` stable URLs keep an immutable revision history without changing anonymous uploads
- **Multifile bundles** — opt-in manifest upload serves `index.html` plus relative assets under `/p/:id/...` and `/d/:slug/...`
- **Review annotations** — opt-in reviewable pages receive rev-scoped comment storage and capability tokens
- **Private pages** — a page is public unless it is uploaded with `private: true`; re-publishing into an existing document follows that document's latest revision visibility, and the dashboard can flip visibility at any time
- **Google OAuth dashboard** — only allowlisted Google accounts can access `/` and manage pages
- **Bearer token auth** — API writes require `Authorization: Bearer <token>`
- **Bundle limits** — uploads are capped at 200 files and 50 MB per bundle; request bodies are capped at 75 MB; large bundles go up file by file with `PUT /api/uploads/…` and are published by a small `POST /api/pages`

## Install

Pick one way to run pages:

- **[Your own Linux server](#install-on-a-linux-server-with-node)** — one Node 22 process, one SQLite file, nginx in front for HTTPS. The steps are written for a fresh Debian 13 or Ubuntu 24.04 server and can be pasted from top to bottom.
- **[Cloudflare Workers](#install-on-cloudflare-workers)** — the Worker with a D1 database, an R2 bucket and a Durable Object.

### Before you start

Both ways need the same three things. What every variable means is listed once, in [Configuration](#configuration).

1. **A public HTTPS address** for `BASE_URL`, for example `https://pages.example.com` (no trailing slash). On your own server, create a DNS `A` (and `AAAA`) record that points the name at the server first.
2. **A Google OAuth client** for the dashboard sign-in. In the Google Cloud Console open *APIs & Services* → *Credentials* → *Create credentials* → *OAuth client ID* (Google asks you to configure the OAuth consent screen first if the project has none). Choose the application type *Web application* and add this authorized redirect URI:

   ```
   <BASE_URL>/auth/google/callback
   ```

   Copy the client ID and the client secret; they become `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
3. **The Google accounts allowed to sign in**, as a comma-separated list for `ALLOWED_EMAILS`.

### Install on a Linux server with Node

Run everything as `root` on the server (`sudo -i` if you log in as a sudo user), in one shell session. Step 6 reuses the variables set in step 3.

**1. Install Node 22, git and openssl.** Debian 13 ships Node 20 and Ubuntu 24.04 ships Node 18, which are too old, so Node 22 comes from NodeSource:

```bash
apt-get update </dev/null
apt-get install -y curl ca-certificates git openssl </dev/null
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt-get install -y nodejs </dev/null
node --version
```

`node --version` must print `v22.x`. If `npm ci` in step 2 fails while building `better-sqlite3` (no prebuilt binary for your CPU), run `apt-get install -y build-essential python3` and repeat it.

**2. Create the service user and install the code.** The code stays owned by `root`; the service user can only write the data folder:

```bash
useradd --system --user-group --home-dir /var/lib/pages --no-create-home --shell /usr/sbin/nologin pages
install -d -o pages -g pages /var/lib/pages
git clone https://github.com/eiaserinnys/pages.git /opt/pages
cd /opt/pages
npm ci --omit=dev
```

**3. Write the configuration.** Replace the four values in the first block, then paste both blocks. The two secrets are generated for you:

```bash
export PAGES_DOMAIN=pages.example.com          # your domain, already pointing at this server
export ADMIN_EMAIL=you@example.com             # a real address you can receive mail at (see below)
export GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
export GOOGLE_CLIENT_SECRET=your-client-secret
```

```bash
install -m 640 -o root -g pages /dev/null /opt/pages/.env
cat >> /opt/pages/.env <<EOF
PAGES_API_TOKEN=$(openssl rand -hex 32)
SESSION_SECRET=$(openssl rand -hex 32)
BASE_URL=https://$PAGES_DOMAIN
ALLOWED_EMAILS=$ADMIN_EMAIL
GOOGLE_CLIENT_ID=$GOOGLE_CLIENT_ID
GOOGLE_CLIENT_SECRET=$GOOGLE_CLIENT_SECRET
PAGES_DB_FILE=/var/lib/pages/pages.sqlite
EOF
```

`ADMIN_EMAIL` is the account allowed to sign in and also the contact address certbot registers with Let's Encrypt in step 6, so it must be a real address; Let's Encrypt rejects placeholder addresses such as `you@example.com`.

`PORT` (default `3110`) and `HOST` (default `127.0.0.1`) are optional and left out; the nginx example below proxies to `127.0.0.1:3110`.

**4. Start it once by hand.** The server reads `.env` from its working directory, so start it from `/opt/pages`. It runs as the service user, exactly as it will under systemd:

```bash
cd /opt/pages
runuser -u pages -- node src/node/server.mjs
```

It prints `[pages-node] listening on http://127.0.0.1:3110 (database: /var/lib/pages/pages.sqlite)` and applies the database migrations on the first start. (`npm start` runs the same file.) Leave it running, open a second shell on the server and create a category and upload a document with the API token:

```bash
TOKEN=$(grep '^PAGES_API_TOKEN=' /opt/pages/.env | cut -d= -f2)
curl -sS -X POST http://127.0.0.1:3110/api/categories \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' --data '{"name":"Reports"}'
curl -sS -w '\n%{http_code}\n' -X POST http://127.0.0.1:3110/api/pages \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  --data '{"doc":"hello","category":"Reports","title":"Hello","html":"<html><body><h1>It works</h1></body></html>"}'
curl -sS -w '\n%{http_code}\n' http://127.0.0.1:3110/d/hello/
```

The upload call prints the JSON answer (the page `url`, `stableUrl` and `private`) and then `201`; the last call prints the page you just uploaded and then `200`. The request body is the same as in [Upload a page](#upload-a-page). Stop the server with `Ctrl-C` in the first shell.

**5. Run it with systemd.** One process only; do not start a second copy, because the change event stream (`/api/events`) lives inside the process.

```bash
cat > /etc/systemd/system/pages.service <<'EOF'
[Unit]
Description=pages
After=network.target

[Service]
Type=simple
User=pages
Group=pages
WorkingDirectory=/opt/pages
ExecStart=/usr/bin/node src/node/server.mjs
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now pages
systemctl --no-pager status pages
```

Logs: `journalctl -u pages -f`.

**6. Put nginx and HTTPS in front.** The session cookie is `Secure`, so signing in does not work over plain `http://`; the dashboard needs the HTTPS address. This installs nginx, proxies the domain to the local port and gets a Let's Encrypt certificate with certbot (ports 80 and 443 must be reachable from the internet):

```bash
apt-get install -y nginx certbot python3-certbot-nginx </dev/null
cat > /etc/nginx/conf.d/pages.conf <<'EOF'
server {
    listen 80;
    listen [::]:80;
    server_name pages.example.com;

    # Uploads are capped at 75 MB by the server; nginx's default of 1 MB would reject them first.
    client_max_body_size 80m;

    location / {
        proxy_pass http://127.0.0.1:3110;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header Connection "";
    }

    # Server-Sent Events: do not buffer the stream.
    location = /api/events {
        proxy_pass http://127.0.0.1:3110;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header Connection "";
        proxy_buffering off;
    }
}
EOF
sed -i "s/pages.example.com/$PAGES_DOMAIN/" /etc/nginx/conf.d/pages.conf
nginx -t && systemctl reload nginx
certbot --nginx -d "$PAGES_DOMAIN" -m "$ADMIN_EMAIL" --agree-tos --no-eff-email --non-interactive --redirect
```

certbot rewrites the `server` block for HTTPS and renews the certificate with its systemd timer. Check it from anywhere:

```bash
curl -sS "https://$PAGES_DOMAIN/d/hello/"
```

Then open `https://<your domain>/` in a browser and sign in with an account from `ALLOWED_EMAILS`. To upload from another machine, use the same `curl` as in step 4 with `https://<your domain>` instead of `http://127.0.0.1:3110` and the `PAGES_API_TOKEN` value from `/opt/pages/.env`.

**7. Update.** Migrations in `migrations/` that are not yet applied run by themselves when the service starts:

```bash
cd /opt/pages
git pull --ff-only
npm ci --omit=dev
systemctl restart pages
```

**8. Back up.** All data is one SQLite file in WAL mode, so copy it with SQLite's own backup command (safe while the service runs), then move the copy off the server:

```bash
apt-get install -y sqlite3 </dev/null
install -d -o pages -g pages /var/lib/pages/backups
runuser -u pages -- sqlite3 /var/lib/pages/pages.sqlite ".backup '/var/lib/pages/backups/pages-$(date +%F).sqlite'"
```

Or stop the service (`systemctl stop pages`) and copy `pages.sqlite` together with `pages.sqlite-wal` and `pages.sqlite-shm` if they exist. [Node server behavior](#node-server-behavior) explains what lives in that file.

### Install on Cloudflare Workers

Run these on any machine with Node 22 and git (your laptop is fine). They use the Wrangler version the repository pins, `4.86.0`, through `npx`.

**1. Get the code and sign in to Cloudflare:**

```bash
git clone https://github.com/eiaserinnys/pages.git
cd pages
npx --yes wrangler@4.86.0 login
```

`login` opens a browser. On a machine without one, export `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` (an API token that may edit Workers, D1 and R2) instead of running `login`.

**2. Create the D1 database and the R2 bucket:**

```bash
npx --yes wrangler@4.86.0 d1 create pages
npx --yes wrangler@4.86.0 r2 bucket create pages-content
```

`d1 create` prints the new `database_id`. If Wrangler offers to add the database to `wrangler.toml`, answer no; the binding is already there and you pass the id in the next step.

**3. Render your deploy config.** `wrangler.toml` is a template with example values. Set the four `PAGES_*` values and let `scripts/render_wrangler_config.mjs` write `wrangler.deploy.toml` from it (git ignores that file):

```bash
export PAGES_BASE_URL=https://pages.example.com
export PAGES_D1_DATABASE_ID=<database_id from step 2>
export PAGES_ROUTE_PATTERN=pages.example.com
export PAGES_ZONE_NAME=example.com
node scripts/render_wrangler_config.mjs
```

- `PAGES_BASE_URL` becomes `BASE_URL` under `[vars]` (no trailing slash).
- `PAGES_D1_DATABASE_ID` becomes `database_id` under `[[d1_databases]]`. Keep `database_name = "pages"` in `wrangler.toml`; `npm run worker:migrate:d1` applies the migrations to the database of that name. If you named the bucket differently, change `bucket_name` under `[[r2_buckets]]` in `wrangler.toml` before rendering.
- `PAGES_ROUTE_PATTERN` and `PAGES_ZONE_NAME` add a custom domain route: the domain and its Cloudflare zone (the zone must be in your account). To use only the `workers.dev` address, leave both unset and set `PAGES_BASE_URL` to `https://pages-cloudflare.<your-subdomain>.workers.dev` (the Cloudflare dashboard shows your `workers.dev` subdomain under *Workers & Pages*). The script stops with the missing names if a value is absent, or if `PAGES_BASE_URL` is not on `workers.dev` and there is no route.

`ALLOWED_EMAILS` is not in the config; it is a Worker secret (step 6).

**4. Apply the database migrations** (`npm run` needs no `npm install`; it only calls Wrangler):

```bash
npm run worker:migrate:d1 -- --config wrangler.deploy.toml
```

**5. Deploy:**

```bash
npx --yes wrangler@4.86.0 deploy --config wrangler.deploy.toml
```

Wrangler prints the Worker's URL. If it differs from `PAGES_BASE_URL`, render again with the printed address and deploy again.

**6. Set the five secrets.** Each command asks for the value. Use `openssl rand -hex 32` for `PAGES_API_TOKEN` and `SESSION_SECRET`, the client ID and secret from [Before you start](#before-you-start) for the Google values, and the comma-separated accounts for `ALLOWED_EMAILS`:

```bash
npx --yes wrangler@4.86.0 secret put PAGES_API_TOKEN
npx --yes wrangler@4.86.0 secret put SESSION_SECRET
npx --yes wrangler@4.86.0 secret put GOOGLE_CLIENT_ID
npx --yes wrangler@4.86.0 secret put GOOGLE_CLIENT_SECRET
npx --yes wrangler@4.86.0 secret put ALLOWED_EMAILS
```

If the five values are in a dotenv file, `npm run worker:set-secrets -- --source-env <file>` sets all of them (it needs `python3`; without `--source-env` it reads the same names from the environment). Secrets survive later deploys. Until all five exist, every request answers `500`.

**7. Add the redirect URI** `<BASE_URL>/auth/google/callback` to the Google OAuth client if you have not yet (with `workers.dev`, this is the first time you know the address). Then create a category, upload a document and open `<BASE_URL>/` to sign in:

```bash
curl -sS -X POST https://pages.example.com/api/categories \
  -H 'Authorization: Bearer <your PAGES_API_TOKEN>' -H 'Content-Type: application/json' --data '{"name":"Reports"}'
curl -sS -X POST https://pages.example.com/api/pages \
  -H 'Authorization: Bearer <your PAGES_API_TOKEN>' -H 'Content-Type: application/json' \
  --data '{"doc":"hello","category":"Reports","title":"Hello","html":"<html><body><h1>It works</h1></body></html>"}'
```

Replace the address with your `BASE_URL`; `https://pages.example.com/d/hello/` (your address) then shows the page.

**Deploying from GitHub Actions.** `.github/workflows/cloudflare-worker.yml` deploys the `main` branch of your copy of the repository. Under *Settings* → *Secrets and variables* → *Actions*, add four repository variables, `PAGES_BASE_URL`, `PAGES_D1_DATABASE_ID`, `PAGES_ROUTE_PATTERN` and `PAGES_ZONE_NAME` (the same values as step 3; leave the last two out for `workers.dev`), and three repository secrets, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` and `PAGES_ALLOWED_EMAILS` (the comma-separated accounts). A push that touches the workflow, the Worker sources, `wrangler.toml`, `scripts/render_wrangler_config.mjs`, `migrations/**`, or `package.json`/`package-lock.json` runs `npm ci`, renders `wrangler.deploy.toml` from the variables, runs `npm test`, the Chromium install for Playwright, `npm run worker:check`, a dry-run build and the review-browser test against the built Worker, then deploys with `wrangler@4.86.0 deploy --config wrangler.deploy.toml --secrets-file <file>`. Every deploy uploads `PAGES_ALLOWED_EMAILS` as the Worker secret `ALLOWED_EMAILS` together with the code, so the deploy log shows it only as `(hidden)`. Set the other four secrets once with step 6 or `npm run worker:set-secrets`; they survive deploys. A push or manual run stops before deploying if a required variable or `PAGES_ALLOWED_EMAILS` is missing. Pull requests run the same checks but never deploy; when the repository variables are not available to a pull request (for example from a fork), it renders example values for the dry-run.

A push that changes `migrations/**` stops the automatic deploy. Run the workflow manually from the *Actions* tab with `apply_d1_migrations` checked to apply the D1 migrations and then deploy.

## Configuration

Both runtimes read the same variable names. On Cloudflare the secrets, `ALLOWED_EMAILS` included, are set with `wrangler secret put` and `BASE_URL` is rendered into `wrangler.deploy.toml` ([Install on Cloudflare Workers](#install-on-cloudflare-workers), step 3); on Node every value comes from the environment or from the `.env` file in the working directory (`PAGES_ENV_FILE` points to another file). If a required value is missing, every Worker request fails with `500` and the Node server refuses to start.

| Name | Kind | Runtime | Description |
|---|---|---|---|
| `PAGES_API_TOKEN` | required, secret | both | Bearer token for `POST /api/pages` |
| `SESSION_SECRET` | required, secret | both | Signs session cookies, annotation capability tokens, OAuth tokens and signed view links; changing it signs everyone out and invalidates issued links |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | required, secret | both | The Google OAuth client; its redirect URI is `<BASE_URL>/auth/google/callback` |
| `BASE_URL` | required | both | Public base URL without a trailing slash |
| `ALLOWED_EMAILS` | required, secret on Cloudflare | both | Comma-separated Google accounts allowed to sign in |
| `VTUBER_OPENAI_API_KEY` | optional, secret | both | For `POST /api/vtuber-live/session` of the private VTuber voice demo; without it the endpoint answers `503`. See `docs/vtuber-live.md` |
| `PORT` | optional | Node | Listening port, default `3110` |
| `HOST` | optional | Node | Listening address, default `127.0.0.1` |
| `PAGES_DB_FILE` | optional | Node | The SQLite database file, default `./data/pages.sqlite` relative to the working directory; missing parent folders are created |
| `PAGES_ENV_FILE` | optional | Node | Path of the env file, default `.env` in the working directory |

The Worker also needs three bindings. They are declared in `wrangler.toml`; the Node server provides its own stand-ins.

| Binding | Kind | Description |
|---|---|---|
| `PAGES_DB` | D1 | Metadata for documents, revisions, bundle assets, annotations, and webhook secrets |
| `PAGES_BUCKET` | R2 | Page metadata, entrypoint HTML, and bundle assets |
| `PAGES_EVENTS` | Durable Object | `PagesEvents` hub that holds open change-event streams |

## This repository's deployment

`wrangler.toml` holds example values only. The author's deployment is rendered from this repository's GitHub variables `PAGES_BASE_URL`, `PAGES_D1_DATABASE_ID`, `PAGES_ROUTE_PATTERN` and `PAGES_ZONE_NAME`, and `ALLOWED_EMAILS` comes from the repository secret `PAGES_ALLOWED_EMAILS` ([Install on Cloudflare Workers](#install-on-cloudflare-workers), *Deploying from GitHub Actions*). The deployment has:

- Worker `pages-cloudflare`, with `workers_dev = true` keeping the workers.dev URL
- A custom domain route in the author's zone (the `[[routes]]` block the render script adds)
- D1 database `pages`, bound as `PAGES_DB`; its id belongs to the author's account
- Private R2 bucket `pages-content`, bound as `PAGES_BUCKET`; uploaded HTML and bundle files are stored here so private pages are not exposed through a public R2 URL
- `BASE_URL` under `[vars]` and `ALLOWED_EMAILS` as a Worker secret
- Durable Object class `PagesEvents` (SQLite-backed), bound as `PAGES_EVENTS`; keep the `[[migrations]]` block that creates it

On the author's server the Node entry point runs under pm2: `pm2 start ecosystem.config.js` starts it from `~/services/pages/current`. `ecosystem.config.js` sets `cwd` via `process.env.HOME`, so do not change it to a relative path.

## API

### Upload a page

```
POST /api/pages
Authorization: Bearer <PAGES_API_TOKEN>
Content-Type: application/json

{
  "html": "<html>...</html>",
  "title": "My Report",          // optional, defaults to "(제목 없음)"
  "owner": "api",                // optional document owner, defaults to "api"
  "doc": "my-report",            // optional, opt-in stable document slug
  "category": "Reports",        // required for a new document
  "private": false,              // optional boolean; omitted means public or inherited (see below)
  "reviewable": true,            // optional boolean; enables review annotations
  "reviewPaths": ["index.html"], // optional, requires reviewable=true; omit to attach the review UI to all HTML files
  "webhookUrl": "https://example.com/hook", // optional, requires reviewable=true
  "webhookSecret": "<signing secret>"       // optional, requires webhookUrl
}
```

The upload endpoint accepts a JSON body only; it does not accept `multipart/form-data`. Send either `html` (one HTML string) or `files` with an `entrypoint` (a multifile bundle), never both. Request bodies above 75 MB are rejected with `413`.

`private` is optional. When it is a boolean, that value is stored. When it is omitted, an upload without `doc`, and a first upload to a new `doc`, is public; a re-upload to an existing `doc` follows the latest revision visibility of that document.

`category` is required when publishing a new `doc`; omitting it returns `400` with the available categories (the same items as `GET /api/categories`). Re-publishing an existing document may omit `category` to retain its current category.

**Response `201`** — the response always includes the page id, its URL, and the resolved visibility:

```json
{
  "id": "a1b2c3d4e5f6",
  "url": "https://pages.example.com/p/a1b2c3d4e5f6",
  "private": false
}
```

When the resolved visibility is private, the response also includes `viewUrl`: a signed `/v/:token/` link bound to the uploaded revision. It opens the page and its relative assets without a session cookie for seven days. Anyone with the link can use it until it expires or is revoked in the dashboard. The link is recorded and appears in the item details. Public upload responses do not include `viewUrl`.

If `doc` is present, the same response adds the document fields:

```json
{
  "id": "b2c3d4e5f6a7",
  "url": "https://pages.example.com/p/b2c3d4e5f6a7",
  "private": false,
  "docId": "doc_123abc456def",
  "revId": "b2c3d4e5f6a7",
  "revNumber": 2,
  "stableUrl": "https://pages.example.com/d/my-report",
  "revisionUrl": "https://pages.example.com/d/my-report/r/2"
}
```

`doc` is opt-in. If it is omitted, the backend records an internal anonymous one-revision document and the response has no document fields. Slugs must match `^[a-z0-9][a-z0-9_-]{2,63}$`; reserved names `api`, `auth`, `d`, `dashboard`, `login`, `logout`, `p`, and `static` are rejected.

If `reviewable` is `true`, the response also includes a rev-scoped capability token and the served HTML receives an inline `window.__PAGES_REVIEW__` config:

```json
{
  "id": "a1b2c3d4e5f6",
  "url": "https://pages.example.com/p/a1b2c3d4e5f6",
  "private": false,
  "review": {
    "revId": "a1b2c3d4e5f6",
    "annotationsUrl": "/api/annotations/a1b2c3d4e5f6",
    "tokenHeader": "X-Pages-Annotation-Token",
    "capabilityToken": "<rev-scoped-token>",
    "expiresAt": "2026-06-29T00:00:00.000Z"
  }
}
```

When `webhookUrl` is configured, `review` also carries `webhook: { "enabled": true, "signed": <boolean> }`, where `signed` is true when `webhookSecret` was supplied.

`webhookUrl` and `webhookSecret` are accepted only for reviewable pages, and `webhookSecret` requires `webhookUrl`. `webhookUrl` must be an absolute `http`/`https` URL. Page metadata stores `review.webhookUrl` and, when signing is enabled, `review.webhookSecretHash`; the raw signing secret is kept in the D1 `webhook_secrets` table, not in the page JSON metadata or injected HTML.

`reviewPaths` is accepted only together with `reviewable: true`. Each entry must be a bundle path that exists and holds HTML; when omitted, the review UI is attached to every HTML asset in the bundle.

For multifile bundles, send `files` instead of `html`. Each file is base64 encoded and addressed by a safe relative POSIX path. The single HTML upload above is treated internally as a one-file bundle with `index.html`.

```json
{
  "title": "My Report",
  "entrypoint": "index.html",
  "files": [
    {
      "path": "index.html",
      "content": "PGh0bWw+Li4uPC9odG1sPg==",
      "encoding": "base64",
      "contentType": "text/html; charset=utf-8"
    },
    {
      "path": "assets/style.css",
      "content": "Ym9keSB7IGNvbG9yOiByZWQ7IH0=",
      "encoding": "base64",
      "contentType": "text/css; charset=utf-8"
    }
  ]
}
```

Each file needs `path` and base64 `content` (or `uploaded: true`, see below); `encoding`, when present, must be `base64`, and `contentType` falls back to inference from the file extension. The `entrypoint` must exist in the bundle. Bundle paths reject traversal and ambiguous platform paths: `..`, absolute paths, backslashes, NULL bytes, empty segments, and Windows reserved names such as `CON` and `NUL`. Server limits are 200 files and 50 MB total bytes per bundle; the request body limit is 75 MB.

#### Large bundles: upload files one by one

A single JSON body holding the whole bundle base64-encoded can exceed what the Worker can hold in memory (Cloudflare error 1102). For large bundles, send each file as a raw streamed body first, then publish with a small `POST /api/pages` that names the uploaded files:

```
PUT /api/uploads/<uploadId>/<path>
Authorization: Bearer <PAGES_API_TOKEN>
Content-Length: <bytes>

<raw file bytes>
```

`<uploadId>` is a client-chosen id of 8-64 characters (`A-Z`, `a-z`, `0-9`, `_`, `-`) shared by every file of one bundle. `<path>` follows the bundle path rules above (percent-encode each segment). `Content-Length` is required (`411` otherwise) and a single file above 50 MB is rejected with `413`. The response is `201` with `{"path": "<normalized path>", "size": <bytes>}`.

Then publish with `uploadId` and `uploaded` entries (no `content`):

```
POST /api/pages
{
  "doc": "my-report", "category": "Reports", "entrypoint": "index.html",
  "uploadId": "<uploadId>",
  "files": [
    { "path": "index.html", "content": "<base64>", "encoding": "base64" },
    { "path": "assets/video.mp4", "contentType": "video/mp4", "uploaded": true }
  ]
}
```

The entrypoint must be sent inline; every `uploaded` file must already exist under that `uploadId` (otherwise `400` naming the path). The 200-file and 50 MB limits count uploaded files too. Inline files still work exactly as before.

The revision number is assigned only after every file is stored, so an upload that fails while storing files, or that references a file that was never uploaded, does not consume a revision number. Files uploaded under an `uploadId` that is never published are not cleaned up automatically.

### Document revisions

```
GET /d/:slug
```

Serves the latest published revision while keeping the stable document URL. The
slashless form redirects only to `/d/:slug/` so relative bundle assets resolve
correctly; it does not expose or pin the current revision number in the browser URL.

```
GET /d/:slug/r/:revNumber
```

Serves that fixed revision's HTML. Revision URLs do not move when newer revisions are published.

### OAuth access and private view links

The Worker exposes OAuth metadata at `/.well-known/oauth-authorization-server`, dynamic client registration at `POST /auth/oauth/register`, authorization code with PKCE S256 at `GET /auth/oauth/authorize`, and token exchange or refresh at `POST /auth/oauth/token`. Register loopback HTTP redirect URIs. Google sign-in and `ALLOWED_EMAILS` authorize access. Access tokens expire after one hour; refresh tokens expire after 30 days.

OAuth Bearer access is accepted by `GET /api/dashboard/documents`, `GET /api/dashboard/pages`, their detail routes, document visibility at `PATCH /api/dashboard/documents/:slug/visibility`, page visibility at `PATCH /api/pages/:id/visibility`, and `DELETE /api/pages/:id`. The upload endpoint continues to use `PAGES_API_TOKEN`. Authenticated list and detail responses include `url` and `viewUrl`; public items use the public URL for both, while private items receive an unrecorded signed seven-day `/v/:token/` link. These automatic links are not listed or individually revocable. Dashboard detail responses also include up to 50 recorded `viewLinks`. For a private document or one-off page, the dashboard issues a link for 1, 7, or 30 days and shows its expiry, revision, and status; active links can be copied or revoked. Private uploads record their seven-day links in the same list. Revoking a link prevents access to the page and its assets but does not revoke previously issued comment capabilities.

```
GET /p/:pageId/:path
GET /d/:slug/:path
GET /d/:slug/r/:revNumber/:path
```

Serve bundle assets from the immutable page, the latest document revision, or a fixed revision. Unknown manifest paths return `404`; content type comes from the stored manifest or extension inference. Single `Range: bytes=…` requests get `206 Partial Content` with `Content-Range`, so browsers can seek inside video and audio files; unsatisfiable ranges get `416` with `Content-Range: bytes */<size>`. Responses whose body is not the stored file verbatim (review-window HTML and legacy single-HTML pages) are served whole.

```
GET /api/documents/:slug
```

Returns document metadata and revisions in newest-first order:

```json
{
  "docId": "doc_123abc456def",
  "slug": "my-report",
  "title": "My Report",
  "owner": "api",
  "latestRevision": "b2c3d4e5f6a7",
  "stableUrl": "https://pages.example.com/d/my-report",
  "createdAt": "2026-06-15T00:00:00.000Z",
  "updatedAt": "2026-06-15T01:00:00.000Z",
  "revisions": [
    {
      "revId": "b2c3d4e5f6a7",
      "revNumber": 2,
      "status": "published",
      "createdAt": "2026-06-15T01:00:00.000Z",
      "pageUrl": "https://pages.example.com/p/b2c3d4e5f6a7",
      "revisionUrl": "https://pages.example.com/d/my-report/r/2"
    }
  ]
}
```

Review comments remain scoped to a single `revId`. Publishing a new revision starts with an empty comment set; unresolved comments are not carried over automatically.

### Annotation comments

```
GET /api/annotations/:revId
```

Returns the comments payload for one reviewable revision. Non-reviewable pages return `404`. On the Cloudflare Worker, private revisions require a Google session or OAuth Bearer token unless the page was opened through a signed private view link, which grants its page-scoped comment capability.

The Worker injects a comment button and an isolated review panel when serving reviewable HTML, including previously published revisions. Opening the page refreshes its 14-day capability token. Public review pages do not require Google sign-in. Select text before opening the panel to attach a quotation.

The review panel uses `POST /api/annotations/:revId` with the capability header and `{ "id": "client-generated-unique-id", "comment": "Text", "author": "Optional name", "selected_text": "Optional quote" }`. This appends one comment without replacing existing comments. Identical retries with the same ID succeed without duplication; conflicting ID reuse returns `409`.

```
PUT /api/annotations/:revId
X-Pages-Annotation-Token: <capability token>
Content-Type: application/json

{
  "schema_version": "1.0",
  "document_id": "a1b2c3d4e5f6",
  "comments": []
}
```

`PUT` replaces the full comment set for the revision. The capability token is scoped to the single `revId` and expires automatically.

If the page has `review.webhookUrl`, a successful annotation write queues a fire-and-forget webhook POST:

```json
{
  "event": "pages.annotations.updated",
  "rev_id": "a1b2c3d4e5f6",
  "count": 3,
  "annotations_url": "/api/annotations/a1b2c3d4e5f6",
  "page_url": "/p/a1b2c3d4e5f6",
  "timestamp": "2026-06-15T00:00:00.000Z"
}
```

When a webhook secret is configured, the request includes:

```
X-Pages-Webhook-Signature: sha256=<hex hmac over the exact JSON body>
```

Webhook delivery has a 5 second timeout, logs failures to stderr, and does not retry. Delivery failure does not change the annotation response.

### Change events

`GET /api/events` keeps a Server-Sent Events stream open so dashboard clients can refresh their lists when stored data changes. It accepts the same Google OAuth session cookie or OAuth Bearer token as the other `/api/dashboard/*` routes and answers `401` without one. A Durable Object (`PagesEvents`) holds the open connections, so every Worker instance can publish to the same stream.

Server-sent frames:

```
event: document_updated
data: {"type":"document_updated","id":"<slug>"}

event: page_updated
data: {"type":"page_updated","id":"<pageId>"}
```

| Event kind         | Sent after                                                                                     |
|--------------------|------------------------------------------------------------------------------------------------|
| `document_updated` | Upload into a document, document visibility change, comment or reply on a document revision   |
| `page_updated`     | Standalone page upload, page visibility change, page deletion, comment or reply on a page     |

Only the event kind and the affected id are sent, never page content. The stream sends a `: keepalive` comment line every 30 seconds. Notifications are best-effort: each write publishes after it succeeds, and a failed notification is logged without changing the write response.

### Document state

A published document can opt in to a password-locked server-side state: the browser encrypts a state blob with a key derived from the page password, and the Worker only stores the opaque string and a version number. `GET` and `PUT /api/documents/:slug/state` read and write it; a `PUT` with a stale `baseVersion` answers `409`. See `docs/document-state.md` for the marker format, key derivation, responses and the `scripts/build-encrypted-page.mjs` builder.

### Other endpoints

Private pages and documents require a Google OAuth session or OAuth Bearer token unless they are opened through a signed `/v/:token/` link. Annotation writes always require the rev-scoped capability token.

| Method   | Path                                             | Auth                                 | Description                                    |
|----------|--------------------------------------------------|--------------------------------------|------------------------------------------------|
| `GET`    | `/.well-known/oauth-authorization-server`        | none                                 | OAuth authorization server metadata            |
| `POST`   | `/auth/oauth/register`                           | none                                 | Dynamic client registration                    |
| `GET`    | `/auth/oauth/authorize`                          | Google sign-in                       | Authorization code endpoint (PKCE S256)        |
| `POST`   | `/auth/oauth/token`                              | none                                 | Code exchange and refresh                      |
| `GET`    | `/auth/google`                                   | none                                 | Start Google OAuth sign-in                     |
| `GET`    | `/auth/google/callback`                          | none                                 | Google OAuth callback                          |
| `GET`    | `/auth/logout`                                   | none                                 | Clear the session                              |
| `GET`    | `/auth/error`                                    | none                                 | Forbidden sign-in result                       |
| `POST`   | `/api/pages`                                     | Bearer `PAGES_API_TOKEN`             | Upload a page                                  |
| `PUT`    | `/api/uploads/:uploadId/:path`                   | Bearer `PAGES_API_TOKEN`             | Upload one bundle file as a raw stream         |
| `GET`    | `/v/:token`                                      | signed view token                    | Redirect to `/v/:token/`                       |
| `GET`    | `/v/:token/:path`                                | signed view token                    | Serve a private page without a session cookie  |
| `GET`    | `/p/:pageId`                                     | public / private auth                | Redirect to `/p/:pageId/`                      |
| `GET`    | `/p/:pageId/:path`                               | public / private auth                | Serve the page or a bundle asset               |
| `GET`    | `/d/:slug`                                       | public / private auth                | Redirect to `/d/:slug/`                        |
| `GET`    | `/d/:slug/:path`                                 | public / private auth                | Serve the latest revision or bundle asset      |
| `GET`    | `/d/:slug/r/:revNumber`                          | public / private auth                | Redirect to `/d/:slug/r/:revNumber/`           |
| `GET`    | `/d/:slug/r/:revNumber/:path`                    | public / private auth                | Serve a fixed revision or bundle asset         |
| `GET`    | `/api/documents/:slug`                           | none / private auth                  | Document metadata and revisions                |
| `GET`    | `/api/annotations/:revId`                        | none (public); capability or OAuth (private) | List review comments                   |
| `POST`   | `/api/annotations/:revId`                        | capability                           | Append one review comment                      |
| `PUT`    | `/api/annotations/:revId`                        | capability                           | Replace the review comment set                 |
| `POST`   | `/api/annotations/:revId/:commentId/replies`     | capability                           | Append a reply to a comment                    |
| `GET`    | `/api/dashboard/documents`                       | Google OAuth                         | List documents (paginated)                     |
| `GET`    | `/api/dashboard/documents/:slug`                 | Google OAuth                         | Document detail                                |
| `PATCH`  | `/api/dashboard/documents/:slug/visibility`      | Google OAuth                         | Set visibility for every revision of a document |
| `GET`    | `/api/events`                                    | Google OAuth                         | Change events as a Server-Sent Events stream   |
| `GET`    | `/api/dashboard/pages`                           | Google OAuth                         | List standalone pages (paginated)              |
| `GET`    | `/api/dashboard/pages/:pageId`                   | Google OAuth                         | Page detail                                    |
| `PATCH`  | `/api/pages/:id/visibility`                      | Google OAuth                         | Set page visibility (`{ "private": boolean }`) |
| `DELETE` | `/api/pages/:id`                                 | Google OAuth                         | Delete a page and its bundle                   |
| `POST`   | `/api/vtuber-live/session`                       | Google session                       | Start a WebRTC voice session for the private VTuber demo |
| `GET`    | `/`, `/dashboard`                                | Google OAuth                         | Admin dashboard                                |
| `GET`    | `/dashboard/documents/:slug`                     | Google OAuth                         | Document detail page                           |

## Development

Local checks:

```bash
npm ci
npm test
npm run worker:check
npm run worker:dry-run
```

`npm test` runs the Node test suite; `worker:check` syntax-checks every Worker module; `worker:dry-run` bundles the Worker with Wrangler without deploying. How `main` is deployed to Cloudflare is described under [Install on Cloudflare Workers](#install-on-cloudflare-workers).

`node scripts/capture-dashboard.mjs docs/dashboard.png` regenerates the README dashboard screenshot from the local Worker with fabricated sample data; it needs the Playwright Chromium install.

## Node server behavior

The same Worker code runs on plain Node 22 without Cloudflare. `src/node/` is a thin entry point: it turns `node:http` requests into `Request`s for `src/worker.mjs`, and provides SQLite-backed stand-ins for the bindings the Worker uses (`PAGES_DB` and `PAGES_BUCKET` both on one SQLite file through `better-sqlite3`, `PAGES_EVENTS` in memory). There is no second implementation of the upload, document, review or dashboard logic. The steps to run it are in [Install on a Linux server with Node](#install-on-a-linux-server-with-node).

- All data, document records and uploaded files alike, lives in the one SQLite file (WAL mode). Uploaded files sit in the `node_bucket_objects` table, which the server creates itself.
- On start the server applies the files in `migrations/` that are not yet applied, recorded in the `pages_migrations` table. Cloudflare's own migration table is not used.
- Requests are handled as if they arrived at the origin of `BASE_URL`, so redirects and cookie attributes match the public address.
- Run a single process: the change event stream (`/api/events`) lives inside the process.
- Data written by the earlier Express server (`PAGES_DIR` files, `pages-meta.sqlite`) is not read.

## Migration helpers

The one-time migration helpers live in `scripts/` (`npm run worker:migrate:data`, `npm run worker:set-secrets`). `worker:migrate:data` needs the old store folder as `--source-dir` (or `PAGES_SOURCE_DIR`) and, unless `--skip-d1` is given, the D1 id as `--database-id` (or `PAGES_D1_DATABASE_ID`).

### 카테고리 API

로그인 세션 또는 `PAGES_API_TOKEN` Bearer 토큰으로 `GET/POST /api/categories`, `PATCH/DELETE /api/categories/:id`, `PUT /api/documents/:slug/category`를 사용할 수 있습니다. 문서 목록은 `category=<id>` 또는 `category=uncategorized`로 필터링합니다. `POST /api/pages`로 새 문서를 발행할 때는 기존 `category` 이름을 함께 보내야 하며, 생략하면 카테고리 목록과 함께 400을 반환합니다. `category`를 생략한 재발행은 기존 분류를 유지합니다.

TSV의 `slug`와 `category` 열로 일괄 배정하려면 `PAGES_API_TOKEN`을 설정한 뒤 `node scripts/assign-categories.mjs --tsv <경로> --base-url <주소> [--order "이름,이름"]`을 실행합니다.
