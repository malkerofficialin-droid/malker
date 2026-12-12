# BizOps — Internal Business Management & Inventory System

A full-stack internal business operations application built on **Cloudflare Workers**, **Cloudflare D1 (SQLite)**, **Cloudflare Pages**, **React + Vite + TypeScript**, **Tailwind CSS**, **Recharts**, **Lucide React**, and **Zod**.

All monetary values are stored and calculated in integer minor currency units (**paise**, `1 INR = 100 paise`) to prevent floating-point inaccuracies.

---

## Architecture

- **`shared/`** (`@bizops/shared`) — Shared Zod validation schemas, role constants, and TypeScript interfaces used by both the Worker API and the React frontend.
- **`worker/`** — Cloudflare Worker backend (Hono router) bound exclusively to Cloudflare D1 (`DB`):
  - Custom PBKDF2-SHA256 password hashing (`100,000` iterations, 16-byte random salt, constant-time verification).
  - HTTP-only, `Secure`, `SameSite` session cookies backed by SHA-256 hashed session tokens in D1.
  - Per-session CSRF token validation (`X-CSRF-Token`) on all mutating requests.
  - IP-based rate limiting (`rate_limits`) and per-account temporary lockout (`locked_until`).
  - Strict server-side RBAC for the 3 predefined roles (`owner`, `manager`, `staff`).
  - Atomic D1 `db.batch()` transactions with SQLite triggers (`prevent_negative_stock`, `prevent_archived_product_sale`, `prevent_audit_log_update`, `prevent_audit_log_delete`).
- **`frontend/`** — React + Vite + TypeScript + Tailwind CSS dashboard, POS/sales invoicing (print + PDF download), inventory & stock movements, purchase orders, expense tracking (with validated receipts + CSV/PDF export), suppliers, customers, reports & analytics, audit logs, and settings.
- **`functions/api/[[path]].ts`** (and `frontend/functions/api/[[path]].ts`) — Cloudflare Pages Function proxy so `/api/*` can run same-origin against the Worker via a Cloudflare Service Binding (`API_WORKER`) or `WORKER_API_URL`.

---

## Roles & Permissions

1. **Owner / Admin (`owner`)**
   - Full access to all modules, financial P&L reports, user credential management, negative stock overrides, business settings, and immutable audit logs.
2. **Manager (`manager`)**
   - Manage inventory, categories, sales, refunds/cancellations, purchase orders, suppliers, customers, expenses, and financial reports.
   - Cannot access Audit Logs or Settings / account credentials.
3. **Staff (`staff`)**
   - Create sales, view available inventory, manage/view customers, and view their own sales history.
   - Cannot delete/refund records, cannot view purchase costs/COGS/profit/expenses, and cannot access Purchases, Expenses, Suppliers, Reports, Audit Logs, or Settings.

---

## 1. Local Development Setup

### Prerequisites
- Node.js `>= 20` (tested on Node `24.15.0`)
- npm `>= 10`

### Step 1: Install dependencies
```bash
npm install
```

### Step 2: Configure local Worker secrets
Copy `worker/.dev.vars.example` to `worker/.dev.vars` and set strong initial credentials for the 3 predefined accounts:
```bash
cp worker/.dev.vars.example worker/.dev.vars
```
> Never commit `worker/.dev.vars` to version control. No credentials are stored in frontend JavaScript.

### Step 3: Apply D1 migrations locally
```bash
npm run db:migrate:local
```

### Step 4: Start both Worker API (`:8787`) and Vite Frontend (`:5173`)
```bash
npm run dev
```

### Step 5: Initialize the 3 predefined user accounts
The three accounts are automatically initialized from `worker/.dev.vars` on the first `/api/auth/login` request if the `users` table is empty, OR you can explicitly run:
```bash
npm run db:seed:local
```
To reset the 3 accounts back to `.dev.vars` credentials:
```bash
npm run db:seed:local -- --reset
```

---

## 2. Cloudflare D1 Setup

1. Authenticate Wrangler:
   ```bash
   npx wrangler login
   ```
2. Create the production D1 database:
   ```bash
   npx wrangler d1 create bizops-db
   ```
3. Copy the returned `database_id` into `worker/wrangler.toml` under `[[d1_databases]]`.
4. Apply migrations to the remote D1 database:
   ```bash
   npm run db:migrate:remote
   ```

---

## 3. Cloudflare Worker Deployment & Secrets

Configure the 3 predefined accounts and setup secret in Cloudflare Worker secrets (never in `wrangler.toml` or frontend code):

```bash
cd worker
npx wrangler secret put BOOTSTRAP_OWNER_USERNAME
npx wrangler secret put BOOTSTRAP_OWNER_PASSWORD
npx wrangler secret put BOOTSTRAP_OWNER_NAME

npx wrangler secret put BOOTSTRAP_MANAGER_USERNAME
npx wrangler secret put BOOTSTRAP_MANAGER_PASSWORD
npx wrangler secret put BOOTSTRAP_MANAGER_NAME

npx wrangler secret put BOOTSTRAP_STAFF_USERNAME
npx wrangler secret put BOOTSTRAP_STAFF_PASSWORD
npx wrangler secret put BOOTSTRAP_STAFF_NAME

npx wrangler secret put SETUP_SECRET
```

Update `worker/wrangler.toml` `[vars]` for production:
```toml
[vars]
ENVIRONMENT = "production"
ALLOWED_ORIGIN = "https://your-pages-domain.pages.dev"
COOKIE_SAMESITE = "Lax" # Use "Lax" when proxied via Pages Function / custom domain; "None" if cross-origin
SESSION_TTL_HOURS = "12"
```

Deploy the Worker:
```bash
npx wrangler deploy
```

Initialize the 3 production accounts via the protected bootstrap endpoint:
```bash
curl -X POST https://your-worker.workers.dev/api/auth/bootstrap \
  -H "X-Setup-Secret: <YOUR_SETUP_SECRET>"
```
*(Or simply log in once with the Owner credentials; if `users` is empty, `/api/auth/login` initializes all 3 accounts from Worker secrets.)*

---

## 4. Cloudflare Web Dashboard Deployment (No CLI Required)

You can deploy and configure the entire app directly inside **Cloudflare Web Dashboard (`dash.cloudflare.com`)** using Cloudflare Pages + Pages Functions + D1:

1. **Create D1 Database & Run Schema:**
   - Go to **Storage & Databases → D1 SQL Database → Create** (name it `bizops-db`).
   - Open `bizops-db` → **Console**, paste and execute [worker/migrations/0001_initial_schema.sql](worker/migrations/0001_initial_schema.sql), then paste and execute [worker/migrations/0002_triggers_and_indexes.sql](worker/migrations/0002_triggers_and_indexes.sql).
2. **Deploy Cloudflare Pages from GitHub:**
   - Go to **Workers & Pages → Create → Pages → Connect to Git** and select your repository.
   - **Build command:** `npm run build`
   - **Build output directory:** `frontend/dist`
   - **Root directory:** `/`
3. **Bind D1 & Set Account Secrets in Pages:**
   - Open your Pages project → **Settings → Bindings → Add → D1 database**:
     - **Variable name:** `DB`
     - **D1 database:** `bizops-db`
   - Go to **Settings → Variables and Secrets → Add** (encrypted Secrets) for the 3 initial accounts:
     - `BOOTSTRAP_OWNER_USERNAME`, `BOOTSTRAP_OWNER_PASSWORD`, `BOOTSTRAP_OWNER_NAME`
     - `BOOTSTRAP_MANAGER_USERNAME`, `BOOTSTRAP_MANAGER_PASSWORD`, `BOOTSTRAP_MANAGER_NAME`
     - `BOOTSTRAP_STAFF_USERNAME`, `BOOTSTRAP_STAFF_PASSWORD`, `BOOTSTRAP_STAFF_NAME`
   - Trigger **Retry deployment** (or push a commit) so the new bindings and secrets take effect.
4. **First Login:**
   - Open your `https://<your-site>.pages.dev` URL and sign in with your configured `BOOTSTRAP_OWNER_USERNAME` and `BOOTSTRAP_OWNER_PASSWORD`—the 3 accounts will be hashed (PBKDF2-SHA256) and saved to D1 automatically on first login.

---

## 5. Cloudflare Pages Deployment (Frontend + Separate Worker)

1. Push the repository to GitHub/GitLab or deploy directly with Wrangler:
   - **Root directory:** `/`
   - **Build command:** `npm run build`
   - **Build output directory:** `frontend/dist`
2. **Recommended Same-Origin API Routing:**
   - The file `functions/api/[[path]].ts` at the repository root proxies `/api/*` requests directly from your Pages site to your Worker.
   - In Cloudflare Dashboard → **Pages → Settings → Functions → Service bindings**, add a binding named `API_WORKER` pointing to `bizops-worker` (or set `WORKER_API_URL` environment variable to your Worker's `https://...workers.dev` URL).
   - Keeping `/api/*` same-origin allows strict `SameSite=Lax; HttpOnly; Secure` session cookies without cross-site cookie issues.
3. Alternatively, if calling the Worker directly cross-origin, set `VITE_API_BASE_URL` at build time and configure `ALLOWED_ORIGIN` + `COOKIE_SAMESITE = "None"` on the Worker.

---

## 5. Financial Calculation Rules

- **Revenue** = Sum of `(subtotal_paise - discount_paise)` for completed sales (`status = 'completed'`). Refunded and cancelled sales are excluded.
- **Cost of Goods Sold (COGS)** = Sum of `(quantity * unit_cost_paise)` recorded at the exact time of each completed sale.
- **Gross Profit** = `Revenue - COGS`.
- **Operating Expenses** = Sum of recorded expenses in `expenses`. Unsold inventory purchases remain inventory value and are not treated as operating expenses.
- **Net Profit** = `Gross Profit - Operating Expenses`.

---

## 6. Testing & Verification

Run the Node SQLite + WebCrypto end-to-end verification suite:
```bash
node --test worker/test/sqlite-e2e.test.mjs
```
When all npm packages are installed locally, you can also run typechecking and the Miniflare Worker suite:
```bash
npm run typecheck
npm test
```
