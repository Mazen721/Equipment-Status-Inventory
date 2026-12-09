# Shared Schemas & Cloud IaC Contracts

**Feature**: `001-mnu-low-current-platform`  
**Date**: 2026-12-06

---

## 1. Root Workspace Scripts Contract (`package.json`)

The root `package.json` MUST expose `"workspaces": ["shared", "server", "client"]` and these exact scripts:

```json
{
  "name": "mnu-low-current-platform",
  "private": true,
  "workspaces": ["shared", "server", "client"],
  "scripts": {
    "dev": "npm run build -w shared && concurrently -n server,client -c blue,yellow \"npm run dev -w server\" \"npm run dev -w client\"",
    "build": "npm run build -w shared && npm run build -w server && npm run build -w client",
    "build:client": "npm run build -w shared && npm run build -w client",
    "build:server": "npm run build -w shared && npm run build -w server",
    "start:server": "npm run start -w server",
    "seed": "npm run build -w shared && npm run seed -w server",
    "typecheck": "npm run build -w shared && npm run typecheck -w shared && npm run typecheck -w server && npm run typecheck -w client",
    "test": "npm run build -w shared && npm run test -w shared && npm run test -w server && npm run test -w client",
    "test:e2e": "playwright test"
  }
}
```

---

## 2. `DESIGN.md` Section 9 Shared Badge Matrix Contract (`shared/src/status-matrices.ts`)

Every status badge rendered in `client/` or exported in `server/` MUST resolve its Arabic label and token family from `shared/src/status-matrices.ts`:

| Matrix | Keys & Exact Arabic Labels |
|--------|----------------------------|
| **9.1 Handover Inspection** | `passed` (`ناجح`) · `blocked` (`معوق`) · `not_testable` (`غير قابل للفحص`) · `pending` (`لم يُفحص بعد`) |
| **9.1b Room Smart-Readiness Attributes** | `operating` (`متوفر ويعمل`, success) · `installed_inactive` (`مركب غير مفعل`, warning) · `manual_only` (`يدوي/تقليدي`, info) · `not_installed` (`غير متوفر`, danger) · `unknown` (`غير معروف`, neutral — excluded from negative gap rollups) |
| **9.2 Obstacle Lifecycle & Severity** | Lifecycle: `open` (`مفتوح`) · `conflict_review` (`قيد مراجعة التعارض`, warning) · `in_progress` (`قيد الإصلاح`) · `awaiting_retest` (`بانتظار إعادة الفحص`) · `overdue` (`متجاوز للموعد`) · `closed` (`مغلق`) \| Severity: `critical` (`حرجة`) · `high` (`عالية`) · `medium` (`متوسطة`) · `low` (`منخفضة`) |
| **9.3 Equipment Status (5 Stored + Derived Overlay)** | Stored `EquipmentStatus`: `not_delivered` (`لم يُسلّم`) · `delivered_not_installed` (`سُلّم ولم يُركّب`) · `delivered_not_approved` (`سُلّم ولم يُعتمد`) · `partially_operating` (`يعمل جزئياً`) · `operating` (`يعمل`) \| **Derived overlay badge (`isLicenseExpired`)**: `license_expired` (`ترخيص منتهٍ`, danger tint — NEVER overwrites stored `status`) |
| **9.4 Digital Readiness** | `yes` (`متحقق`) · `partially` (`جزئياً`) · `no` (`غير متحقق`) · `na` (`لا ينطبق`) · `unanswered` (`بدون إجابة`) |

---

## 3. Early Cloud Deployment Contracts (Phase 2 — Foundational Infrastructure)

### 3.1 Vercel Frontend Contract (`vercel.json` at Repository Root)

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "installCommand": "npm install",
  "buildCommand": "npm run build:client",
  "outputDirectory": "client/dist",
  "framework": "vite",
  "rewrites": [
    {
      "source": "/(.*)",
      "destination": "/index.html"
    }
  ]
}
```

### 3.2 Railway TypeScript IaC Contract (`.railway/railway.ts`)

> **Strict Prohibition**: Never create `railway.json` or `railway.toml` (deprecated on `2026-12-01`). All Railway project, MongoDB, persistent upload volume, scheduled-jobs configuration, and API service definitions live exclusively in `.railway/railway.ts`.

```ts
import {
  defineRailway,
  mongo,
  preserve,
  project,
  service,
  volume,
} from "railway/iac";

export default defineRailway(() => {
  const db = mongo("mongo");

  const api = service("api", {
    source: {
      repo: preserve(),
      rootDirectory: ".",
    },
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "server/Dockerfile",
    },
    deploy: {
      startCommand: "node server/dist/index.js",
      healthcheckPath: "/api/health",
      healthcheckTimeout: 120,
      restartPolicyType: "ON_FAILURE",
      restartPolicyMaxRetries: 5,
    },
    env: {
      NODE_ENV: "production",
      MONGODB_URI: db.env.MONGO_URL, // Establishes MongoDB dependency ordering + server bootstrap waits for Mongo ping readiness before listening
      UPLOAD_DIR: "/data/uploads",
      UPLOAD_VOLUME_LIMIT_MB: "4096",
      UPLOAD_QUOTA_ALERT_PCT: "80",
      SEED_DEMO_USERS: "false", // CRITICAL: Demo accounts NEVER seeded in production by default
      ENABLE_DEMO_LOGIN: "false", // CRITICAL: Showcase demo-login endpoint stays disabled in production (env default is false)
      ALLOW_VERCEL_PREVIEWS: "false", // CRITICAL: Explicit CLIENT_URL only in production; never bare *.vercel.app
      VERCEL_PROJECT_SLUG: "mnu-low-current",
      SCHEDULER_ENABLED: "true", // Runs server/src/jobs/scheduler.ts (48h deadline warnings, overdue flags, 30d license alerts, 24h orphan-photo sweep, 80% disk quota check)
      CLIENT_URL: preserve(),
      JWT_SECRET: preserve(),
    },
    volumeMounts: {
      "/data/uploads": volume("uploads", { sizeMB: 4096 }),
    },
  });

  return project("mnu-low-current-platform", {
    resources: [db, api],
  });
});
```

- **MongoDB Readiness Ordering**: Referencing `db.env.MONGO_URL` wires Railway deployment dependency ordering, AND `server/src/index.ts` MUST run an exponential-backoff MongoDB connection & `ping` readiness loop (up to 60s) before binding `PORT` and before starting `server/src/jobs/scheduler.ts`, so `/api/health` only returns `200 OK` once MongoDB is connected and indexes are ready.
- **Server-Side Scheduled-Jobs Component (`server/src/jobs/scheduler.ts`)**: Started when `SCHEDULER_ENABLED=true` (singleton lock in MongoDB to prevent duplicate runs across restarts/deploys). Fires independently of any user opening a page:
  1. **Hourly**: 48-hour obstacle deadline warnings & automatic `overdue` flagging + notifications.
  2. **Daily (02:00 UTC)**: 30-day warranty/licence expiry alerts (deduped via `Notification.dedupeKey`).
  3. **Every 6 hours**: Orphaned photo sweep deleting `StoredFile` rows where `isOrphanCandidate === true && createdAt < now - 24h` from both `UPLOAD_DIR` and MongoDB.
  4. **Every 6 hours**: `UPLOAD_DIR` filesystem usage check firing an `admin` alert whenever usage reaches `>= UPLOAD_QUOTA_ALERT_PCT` (`80%`).

### 3.3 Backend Container Contract (`server/Dockerfile` — Built from Repo Root Context)

- **npm-Workspaces Hoisting Rule**: Because root `package.json` uses `"workspaces": ["shared", "server", "client"]`, npm hoists shared dependencies into the **repository-root `node_modules/`**. Therefore:
  1. **Stage 1 (`builder`)**: `node:22-alpine` → `WORKDIR /app` → copy root `package.json`, `package-lock.json`, `shared/package.json`, `server/package.json`, `client/package.json` → run `npm ci --workspace=shared --workspace=server --include-workspace-root` at repo root → copy `shared/` and `server/` source → run `npm run build:server` (which compiles `shared` then `server`) → run `npm prune --omit=dev --workspace=shared --workspace=server --include-workspace-root` to strip TypeScript/Vitest devDependencies while keeping hoisted runtime dependencies intact.
  2. **Stage 2 (`runner`)**: `node:22-alpine` → `WORKDIR /app` → copy pruned root `node_modules/`, root `package.json`, `shared/package.json`, `shared/dist`, `server/package.json`, `server/dist`, and read-only `reference-data/` (canonical seed inputs) → create `/data/uploads` owned by non-root `node` user → `USER node` → expose `PORT` (default `4000`) → `HEALTHCHECK` probing `GET http://127.0.0.1:${PORT}/api/health` → `CMD ["node", "server/dist/index.js"]`.

### 3.4 Evidence Storage Resilience, Backup & Growth Path (The Dorak Rule)

- **Volume Sizing Rationale (`4096 MB` / `4 GB` initial allocation)**:
  - Estimated field handover photos: ~`2,000` mobile photos (`~1 MB` compressed average) ≈ `2.0 GB`.
  - Floor plans, As-Built CAD/PDF sets & OTDR/Fluke test reports: ~`60` multi-version packages (`~15 MB` average) ≈ `0.9 GB`.
  - Operational headroom: `~1.1 GB` (`>25%` free margin for initial campus handover).
- **80%-Full Quota Alert**: `scheduler.ts` checks `statfs(UPLOAD_DIR)` every 6 hours and reports `uploadVolumeUsagePct` in `GET /api/health`; crossing `80%` triggers a persistent `admin` notification and structured warning log.
- **Coordinated Backup & Restore Requirement (Dorak Rule)**:
  - MongoDB records (`StoredFile`, `Obstacle`, `InspectionRecord`, `HandoverApprovalSnapshot`) and binary evidence files in `UPLOAD_DIR` MUST be backed up **together as one coordinated daily snapshot unit** (running `mongodump --archive --gzip` alongside a timestamped `tar.gz` of `/data/uploads` pushed to encrypted off-cluster backup storage) so database records and photo evidence NEVER diverge.
  - **Mandatory Launch Gate**: A documented end-to-end **restore test** (restoring both the MongoDB archive and `UPLOAD_DIR` tarball into a staging environment and verifying authenticated `GET /api/files/:fileId` retrieval of an obstacle photo and Final Handover Certificate) MUST pass before production launch.
- **Growth Path**: If `UPLOAD_DIR` approaches sustained `>75%` utilization (or if horizontal multi-replica API scaling is required), increase the Railway volume as an immediate step or migrate the `StorageProvider` interface behind `StoredFile` to S3-compatible object storage (e.g., Railway Bucket or Cloudflare R2) keyed by the existing UUID/ULID `fileId` with zero API or frontend contract changes.

### 3.5 Environment Variable Templates (`.env.example`) & Exact `VITE_API_URL` Convention

- **Single `/api` Base-Path Rule**: `VITE_API_URL` ALWAYS ends with `/api` (no trailing slash), and `client/src/lib/api-client.ts` ALWAYS appends resource paths starting with `/` (never `/api/...`), ensuring `/api` appears **exactly once** in dev proxy, contract, and production.
- **`server/.env.example`**:
  - `PORT=4000`
  - `MONGODB_URI=mongodb://127.0.0.1:27017/mnu_low_current`
  - `JWT_SECRET=replace-with-strong-secret`
  - `JWT_EXPIRES_IN=7d`
  - `UPLOAD_DIR=./uploads`
  - `UPLOAD_VOLUME_LIMIT_MB=4096`
  - `UPLOAD_QUOTA_ALERT_PCT=80`
  - `CLIENT_URL=http://localhost:5173`
  - `ALLOW_VERCEL_PREVIEWS=false` *(set `true` ONLY in preview/staging, scoped strictly to `VERCEL_PROJECT_SLUG`)*
  - `VERCEL_PROJECT_SLUG=mnu-low-current`
  - `SEED_DEMO_USERS=true` *(local dev only; MUST be `false` in production Railway IaC)*
  - `ENABLE_DEMO_LOGIN=false` *(showcase-only `POST /api/auth/demo-login`; defaults to `false` in `server/src/config/env.ts` and MUST stay `false` in production Railway IaC)*
  - `SCHEDULER_ENABLED=true`
- **`client/.env.example`**:
  - `VITE_API_URL=/api` *(local dev uses Vite proxy `/api` → `http://localhost:4000/api`; Vercel production sets `VITE_API_URL=https://<railway-api-domain>/api`)*
