# saweria-qris-payments

An [Agent Skills](https://agentskills.io/specification) package that adds a complete Saweria QRIS payment gateway to a web app with **one input: the owner's Saweria username**.

Buyers never type a Saweria username. They just pick a plan and pay the QRIS. The skill guides any coding agent through installing the vendored `payment.js` core, database tables, server modules, API routes, checkout UI, admin controls, and background reconciliation.

Works with **Hermes CLI / Hermes Desktop, Claude Code, Codex CLI, OpenCode, and Freebuff** because it follows the shared Agent Skills standard (`SKILL.md` + `references/` + `templates/` + `scripts/`).

## What you get

- **One input only** — the Saweria username of the site owner. Plan prices, auth, DB, and UI are read from the project. If the repo has no pricing, the skill seeds sensible defaults.
- **Vendored gateway core** — `assets/payment.js` unchanged, byte-identical to the proven MahirBelajar gateway.
- **Server-side safety** — prices always come from the DB, exact Saweria amount is stored and displayed, activation is idempotent per Saweria transaction, and users cannot read other users' transactions.
- **Never expires a paid order** — asks Saweria first, keeps checking during a grace window, and stays `pending` when Saweria is unreachable.
- **Background reconciliation** — a protected endpoint plus cron-friendly script catches payments made after the modal is closed or after the 15-minute countdown.
- **Admin tools** — list transactions, mark paid/failed, edit plan prices (whitelisted fields only).
- **Tests and checklist** — mock-mode test matrix, auth matrix, safe live smoke procedure, and troubleshooting guide based on real production lessons.

## Requirements

- Node.js 18+ server (Next.js App Router or any Node HTTP framework).
- Outbound HTTPS to `https://saweria.co` and `https://backend.saweria.co`.
- Owner's Saweria account active, with bank/e-wallet payout details filled at saweria.co.
- A scheduler (cron, systemd timer, Vercel Cron, or Windows Task Scheduler) for reconciliation.

## Quick start

### 1. Install the skill

Copy this folder into your agent's skill directory:

| Agent | Folder |
| --- | --- |
| Hermes CLI / Hermes Desktop | `~/.hermes/skills/payments/saweria-qris-payments/` |
| Claude Code | `~/.claude/skills/saweria-qris-payments/` |
| Codex CLI | `~/.agents/skills/saweria-qris-payments/` (also reads `~/.codex/skills/`) |
| OpenCode | `~/.config/opencode/skills/saweria-qris-payments/` (also reads `~/.agents/skills/` and `~/.claude/skills/`) |
| Freebuff | Account skill in Settings → Skills, or `.agents/skills/` in the project |

Or run the installer:

```bash
node scripts/install.mjs --target=all
```

Options:

```bash
node scripts/install.mjs --target=hermes
node scripts/install.mjs --target=claude,codex
node scripts/install.mjs --target=all --project ./my-app
```

For Hermes: if the skill lives inside a repository (`.hermes/skills` or `.agents/skills`), run `hermes skills trust` in that repo root.

### 2. Ask your agent

```text
Use the saweria-qris-payments skill. Add a Saweria QRIS payment gateway
to this project. Saweria username: mahirbelajar
```

or in Indonesian:

```text
Pakai skill saweria-qris-payments untuk integrasi payment gateway ke project ini.
Username Saweria: mahirbelajar
```

Then set the env vars the agent reports in your server env file (`.env.local` or the platform secret store):

```env
SAWERIA_USERNAME=mahirbelajar
SAWERIA_MOCK=false
PAYMENT_RECONCILE_SECRET=<32+ random chars>
```

Never commit real values. `.env.local` stays server-side only.

## How it works

```text
Buyer picks a plan
  → POST /api/payment/create (session + plan from DB, price from DB)
  → payment.js creates a Saweria QRIS invoice (owner's username)
  → order saved as pending with 15-minute expiry and exact finalAmount
  → QR modal polls /api/payment/status/[id] every ~4.5 s
  → Saweria says paid (qr_string === '')
  → idempotent subscription activation, order marked paid, QR file removed
Cron every 5 min → POST /api/payment/reconcile (x-reconcile-secret)
  → catches late payments, expires unpaid orders after grace
```

Full details: `references/architecture.md` and `references/integration-contract.md`.

## Repository structure

```text
saweria-qris-payments/
├── SKILL.md                      # Agent entry point (Agent Skills format)
├── README.md
├── NOTICE.md                     # Third-party license notice for payment.js
├── LICENSE
├── assets/
│   └── payment.js                # Vendored Saweria gateway core (do not edit)
├── references/
│   ├── architecture.md           # Flow, data model, API contract
│   ├── integration-contract.md   # Required behavior per layer
│   ├── security.md               # Auth matrix, validation, abuse resistance
│   ├── reconciliation.md         # Expiry rules and scheduler setup
│   ├── testing.md                # Test matrix and safe live smoke
│   └── troubleshooting.md        # Real failure modes and fixes
├── templates/
│   ├── env.example
│   ├── schema.sql
│   ├── lib/payment/              # db, stores, service, auth adapter, rate limit
│   ├── api/payment/              # Next.js App Router handlers
│   └── components/               # QrisModal, PricingCards
└── scripts/
    ├── verify-account.mjs        # Read-only Saweria username check
    ├── install.mjs               # Install into every agent skill folder
    └── reconcile.mjs             # Cron client for /api/payment/reconcile
```

## Scripts

```bash
# Check that a Saweria username resolves (no invoice created)
node scripts/verify-account.mjs mahirbelajar

# Install into all agent skill folders
node scripts/install.mjs --target=all

# Run reconciliation from cron
APP_URL=http://127.0.0.1:3000 PAYMENT_RECONCILE_SECRET=secret node scripts/reconcile.mjs
```

Cron example (every 5 minutes):

```cron
*/5 * * * * cd /opt/app && APP_URL=http://127.0.0.1:3000 PAYMENT_RECONCILE_SECRET=replace-with-secret /usr/bin/node scripts/reconcile.mjs >> /var/log/app-reconcile.log 2>&1
```

## Good to know

- **Money goes to the owner's Saweria account.** Buyers pay the QRIS; the owner withdraws manually from the Saweria dashboard. The app never holds funds.
- **No webhook.** Saweria's public web endpoints are used without an API key. They can change; update `payment.js` from its upstream source, never fork its logic into app code.
- **Live creation makes a real unpaid invoice** on the owner's Saweria dashboard. The skill tells the agent to create at most one for smoke testing and to report it.
- **Testing:** all template logic is tested in mock mode (`SAWERIA_MOCK=true`) with no network calls.

## Verification done on this package

- Agent Skills / Hermes authoring standards check passed (`description` 54 chars, required frontmatter, section order, no machine-local paths).
- Strict TypeScript typecheck of all templates passed.
- 13 mock-mode functional tests passed: unique 3-digit amount, pending reuse, idempotent activation, renewal, basic→pro upgrade proration, expiry after grace, reconciliation, unknown Saweria status keeps pending, revoke and reactivate, admin plan update whitelist.
- `assets/payment.js` SHA-256 equals the live gateway file: `5cc38cc16ec8dabdd1554ada5fea94238b2e583f944d85c66e89575719751c53`.
- `verify-account.mjs` tested with the real username `mahirbelajar`.
- `install.mjs` tested against a temporary home folder: copies to all target folders without duplicates.
- Not tested in this package: creating a live invoice with the templates (would create a real invoice) and installing the cron job on a live server.

## Ringkasan (Bahasa Indonesia)

Skill Agent Skills untuk menambah payment gateway QRIS Saweria ke aplikasi web. Cukup satu input dari pemilik situs: username Saweria. Pembeli tidak pernah mengetik username Saweria.

Isi: `SKILL.md`, `assets/payment.js`, referensi lengkap, template server/API/UI Next.js, skrip verifikasi akun, skrip rekonsiliasi, dan installer semua agent. Pasang dengan `node scripts/install.mjs --target=all`, lalu minta agent memakai skill `saweria-qris-payments`.

Syarat: akun Saweria pemilik aktif dan rekening/e-wallet pencairan sudah diisi. Uang masuk ke akun Saweria pemilik dan dicairkan manual dari dashboard Saweria.

## License

Skill documentation, references, templates, and scripts: MIT (see `LICENSE`).
`assets/payment.js` (the "PG Saweria" gateway core) is MIT-licensed like the rest of this repository — see `NOTICE.md`.
