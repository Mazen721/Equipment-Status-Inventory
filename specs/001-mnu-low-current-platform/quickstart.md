# Quickstart & End-to-End Validation Guide

**Feature**: `001-mnu-low-current-platform`  
**References**: [plan.md](./plan.md) · [data-model.md](./data-model.md) · [rest-api.md](./contracts/rest-api.md) · [shared-schemas-and-cloud-iac.md](./contracts/shared-schemas-and-cloud-iac.md) · [DESIGN.md](../../DESIGN.md)

---

## 1. Prerequisites

- **Node.js**: `>= 22.x` LTS + `npm >= 10.x` (supports root workspaces `["shared", "server", "client"]`)
- **MongoDB**: Local MongoDB `7.x` instance (`mongodb://127.0.0.1:27017/mnu_low_current`, replica-set recommended for ACID transactions; automatic outbox fallback on single-node dev) or Railway-managed MongoDB URI
- **Cloud CLIs (optional for Phase 2 live demo deployment)**:
  - `vercel` CLI (for frontend deployment)
  - `railway` CLI `>= 5.49.1` (for `.railway/railway.ts` TypeScript IaC `plan`/`apply`)

---

## 2. Local Setup & Safe Idempotent MNU Data Seeding

1. **Install all workspaces from repository root**:
   ```powershell
   npm install
   ```
2. **Configure environment files**:
   ```powershell
   Copy-Item server/.env.example server/.env
   Copy-Item client/.env.example client/.env
   ```
   - Local `server/.env` sets `SEED_DEMO_USERS=true` to provision local development demo accounts (in Railway production `.railway/railway.ts`, `SEED_DEMO_USERS` defaults to `"false"` so demo accounts are NEVER created automatically in production).
   - Local `client/.env` sets `VITE_API_URL=/api` (matching the Vite dev proxy so `/api` appears exactly once).
3. **Verify official brand asset placement**:
   - Confirm `reference-data/brand/mnu-emblem.png` has been copied to `client/public/mnu-emblem.png` during setup (`DESIGN.md` Section 2).
4. **Seed canonical Mansoura National University data**:
   ```powershell
   npm run seed
   ```
   **Expected seed summary output**:
   - `3` internal demo accounts (`admin`, `inspector`, `executive`) created **only when `SEED_DEMO_USERS=true`** — each flagged `mustChangePassword: true` (forced password change on first login) — and `0` contractor login accounts
   - `3` contractors in directory (`Teletech`, `WE`, `Orange`)
   - `8` campus buildings (`DC`, `A`..`G`) + `OUTDOOR` perimeter zone
   - **`241` total seeded spaces**: `47 + 23 + 2 + 55 + 65 + 41 = 233` canonical workbook rooms + `3` enumerated `Main Data Center` operational spaces (`DC-01`, `DC-02`, `DC-03`) + `5` enumerated `Building B` Humanities spaces (`B001`, `B002`, `B003`, `B101`, `B102`), each with `22` normalized smart-readiness attributes (5 states incl. `unknown` for blank cells; `0` files read from `reference-data/duplicates-archive/`)
   - `7` MOHESR Section A DC electromechanical rows (with placeholder `اسم الجهة او المقاول` treated as empty) + `33` Section B equipment batches mapped row-by-row to canonical MOHESR categories (all `33` raw `"Delivered"` rows mapped `1-to-1` to `delivered_not_approved`)
   - `153` MOHESR Digital Readiness V2 items across `6` Sections and `20` storage sub-tables (`2.C_D` merged) paired with reviewed Arabic prompts from `server/src/seed/data/readiness-prompts-ar.json`
   - **Edit-Preserving Re-Seed Check**: Re-running `npm run seed` a second time completes with `0` duplicate documents created; any record edited by a user (`userModifiedAt !== null`) is NEVER overwritten and is reported under `skipped_user_modified`.
4b. **Showcase / demo run (optional, local only)**: With `SEED_DEMO_USERS=true` the seed additionally plants the whole showcase story — demo handover plans/points/obstacles with a full obstacle lifecycle (open, in progress, one overdue, one awaiting re-test, one closed), inspection records behind every non-pending point (several dated **today**, so today's Daily Handover report is populated), one small Building E × CCTV plan carried to **final approval** with a frozen `HandoverApprovalSnapshot` (the Final Handover Certificate renders real content), two readiness remediation actions on real gap items, and demo notifications. None of this exists when `SEED_DEMO_USERS=false`: the production seed is exactly the canonical dataset above (`241 / 33+7 / 153`, zero demo handover or inspection content).
   - **Demo login**: Start the server with `ENABLE_DEMO_LOGIN=true` (in `server/.env`) and the login page shows three extra buttons — «دخول تجريبي — مدير النظام / مهندس الفحص / الإدارة التنفيذية» — that sign in the matching seeded demo account with **no password** via `POST /api/auth/demo-login` (rate-limited like password login; the forced password change does not apply to demo sessions, while password login for the same accounts still forces it). The server advertises the flag as `demoLoginEnabled` on `GET /api/health`; with the flag off the endpoint answers `404` and the buttons stay hidden. **Production keeps both flags off** (`.railway/railway.ts` pins `SEED_DEMO_USERS="false"` and `ENABLE_DEMO_LOGIN="false"`).
5. **Start full stack in development**:
   ```powershell
   npm run dev
   ```
   - API healthcheck: `http://localhost:4000/api/health` → `{ "status": "ok", "db": "connected", "uploadVolumeUsagePct": <number> }`
   - Arabic RTL web app: `http://localhost:5173`

---

## 3. Early Cloud Deployment & Launch Resilience Validation (Phase 2 — Vercel + Railway)

1. **Railway Backend + MongoDB + Uploads Volume + Scheduler (`.railway/railway.ts`)**:
   - Verify no legacy `railway.json` or `railway.toml` exists in the repository.
   - Confirm `.railway/railway.ts` wires `api` to `server/Dockerfile` (repo-root build context, `node server/dist/index.js` start command, MongoDB readiness ordering), sets `SEED_DEMO_USERS="false"`, `ENABLE_DEMO_LOGIN="false"`, `ALLOW_VERCEL_PREVIEWS="false"`, `VERCEL_PROJECT_SLUG="mnu-low-current"`, `UPLOAD_QUOTA_ALERT_PCT="80"`, and `SCHEDULER_ENABLED="true"`.
   - Preview and apply infrastructure:
     ```powershell
     railway config plan
     railway config apply
     ```
   - Set sealed variables (`JWT_SECRET`, `CLIENT_URL`), deploy `server/` via `server/Dockerfile`, run `npm run seed` against the Railway MongoDB instance (with `SEED_DEMO_USERS=false` in production; provision real MNU admin credentials directly), and verify `https://<railway-api-domain>/api/health` returns `200 OK`.
   - **Mandatory Launch Backup & Restore Test (Dorak Rule)**: Trigger a coordinated daily backup (`mongodump` + `/data/uploads` tarball together), restore both into a staging environment, and confirm an authenticated `GET /api/files/:fileId` inspection photo and Final Handover Certificate snapshot render cleanly.
2. **Vercel Frontend (`vercel.json`)**:
   - Set `VITE_API_URL=https://<railway-api-domain>/api` in Vercel project environment variables (`/api` appears once).
   - Deploy via `vercel` / `vercel --prod` from repository root (`buildCommand: npm run build:client`, `outputDirectory: client/dist`).
   - Verify SPA deep links (`/buildings`, `/my-inspections`, `/readiness`) load via rewrites and authenticate cleanly via Bearer JWT against Railway with strict `CLIENT_URL` CORS.

---

## 4. Automated Quality, RBAC, Offline Sync & Viewport Gates

1. **Strict Typecheck & Build Gate**:
   ```powershell
   npm run typecheck
   npm run build
   ```
   - Expected: `0` TypeScript errors across `shared/`, `server/`, and `client/` under `"strict": true`.
2. **Unit & API Integration Suite**:
   ```powershell
   npm test
   ```
   - Expected: Verifies `shared/` Zod schemas, workbook/inventory/checklist seed normalizers (`241` spaces, general shift detection, 22-attr 5-state mapping incl. `unknown`, `33` equipment batches w/ `NFKC`, `153` readiness items / `20` sub-tables, `skipped_user_modified`), Bearer-only RBAC (`isActive` re-check, `express-rate-limit`, `GET /api/users` admin-only, assigned-inspector/admin re-test check), file hardening (UUID/ULID `fileId`, magic-byte sniffing, SVG `attachment`/`nosniff`, download audit), transactional `AuditEntry` (mutations + logins + report exports), multi-obstacle closure, `HandoverApprovalSnapshot`, and `POST /api/inspections/sync` chunked photos (`awaiting_photos`, 24h orphan sweep) + `baseRevision` two-way conflict engine (`conflict_preserved_blocked`, `conflict_review_created`, `rejected_locked`, `duplicate_noop`).
3. **Playwright E2E & Mandatory Viewport Gate (`DESIGN.md` Section 11)**:
   ```powershell
   npm run test:e2e
   ```
   - Expected across `1440×900`, `1280×800`, `390×844`, and `360×740`:
     - `scrollWidth <= clientWidth` on every route, modal/bottom-sheet, table/card stack, and floor-plan viewer (with markers anchored inside the zoom/pan layer).
     - Single-row desktop nav at `1280×800`; `>=44×44px` mobile touch targets and `>=52px` segmented inspection buttons on `390×844` and `360×740`.
     - Offline inspection & obstacle re-test capture in `فحصي` (with inline `معوق` obstacle + photo) displays the Arabic offline banner, exact pending count, and «افتح التطبيق لإتمام المزامنة» prompt, then auto-syncs within 15s when connectivity resumes **while the app is open/foregrounded**; logout wipes Dexie cache, queue, photo blobs, and stored token.
     - Official client-side `@media print` `A4 PDF` views (Certificate #3 from frozen `HandoverApprovalSnapshot`) and `.xlsx` downloads validate across both internal Arabic RTL reports (1–4) and bilingual MOHESR-faithful reports (5–6).
