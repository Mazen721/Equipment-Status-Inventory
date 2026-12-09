# Implementation Plan: MNU Low-Current Systems & Digital Transformation Platform — منصة أنظمة التيار الخفيف والتحول الرقمي بجامعة المنصورة الأهلية

**Branch**: `001-mnu-low-current-platform` | **Date**: 2026-12-06 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-mnu-low-current-platform/spec.md`, visual specification from `/DESIGN.md`, governance principles from `/.specify/memory/constitution.md`, and canonical MNU datasets from `/reference-data/`.

## Summary

Deliver a unified, production-grade Arabic-first (`dir="rtl"`, `lang="ar"`) full-stack TypeScript MERN platform for Mansoura National University (MNU) built as a direct visual sibling to MNU's "Dorak (دورك)" (`DESIGN.md`). Orchestrated from a single root `package.json` across `shared/`, `server/`, and `client/`, the platform integrates internal-only Bearer-JWT RBAC (`admin`, `inspector`, `executive`, with `isActive` re-check on every request, login rate limiting, logout Dexie wipe, and `SEED_DEMO_USERS`-gated demo accounts) and a non-login Contractors Directory (`Teletech`, `WE`, `Orange`), the 8-building spatial hierarchy with 22-attribute smart-room surveys (`47 + 23 + 2 + 55 + 65 + 41 = 233` canonical workbook rooms + `3` enumerated DC spaces + `5` enumerated Building B spaces = **`241` seeded spaces**), interactive image/`PDF` floor plans (`pdfjs-dist` + `react-zoom-pan-pinch` with in-layer markers and per-page PDF normalization) and versioned As-Built documents behind hardened UUID/ULID file downloads, the MOHESR Tier-1 Equipment Inventory (`7` DC electromechanical rows + `33` explicitly categorized equipment batches with dynamic 5-status Category × Status matrix + derived `isLicenseExpired` overlay), one-thumb offline-first field inspection & re-tests (`Dexie.js` + `vite-plugin-pwa` + chunked photo sync + max-50 batch `POST /api/inspections/sync` with `baseRevision` two-way conflict protection + immutable `HandoverApprovalSnapshot`), the MOHESR Digital Readiness V2 tracker (`6` Sections, `20` storage sub-tables with `2.C_D` merged, `153` items with curated `promptAr` seed file), a server-side scheduled-jobs component (`scheduler.ts`), and `6` official print-ready `@media print` `A4 PDF` & `ExcelJS` reports — with **early Vercel + Railway TypeScript IaC (`.railway/railway.ts`) cloud deployment** and coordinated MongoDB + `UPLOAD_DIR` backup resilience built into Phase 2.

## Technical Context

**Language/Version**: TypeScript `5.7+` (`"strict": true`, zero unjustified `any`) on Node.js `22 LTS`  
**Primary Dependencies**:
- `shared/`: `zod`
- `server/`: `express`, `mongoose`, `jsonwebtoken`, `bcryptjs`, `express-rate-limit`, `multer`, `file-type` *(magic-byte content sniffing)*, `node-cron` *(scheduled-jobs runner)*, `cors`, `helmet`, `compression`, `exceljs`, `adm-zip`, `fast-xml-parser`
- `client/`: `react` (`19.x`), `react-dom`, `react-router`, `tailwindcss` (`v4`), `recharts`, `dexie`, `vite-plugin-pwa`, `pdfjs-dist`, `react-zoom-pan-pinch`, `lucide-react`
- Client data layer (as built): a hand-written `fetch` wrapper in `client/src/lib/api-client.ts` (single `/api` base path, Bearer token, Arabic toast errors, blob downloads) consumed with per-page `useState`/`useEffect`; `Dexie.js` (`client/src/offline/`) is the only client-side cache and persistent queue (assigned-points cache, inspection outbox, photo blobs). There is intentionally **no** server-state library (`TanStack Query`) and **no** `dexie-react-hooks`; data freshness is handled by explicit refresh-after-mutation and the offline drain loop.
- Cloud IaC & DevOps: `railway` (`railway/iac` for `.railway/railway.ts`), `concurrently`

**Storage**: MongoDB `7+` (`Mongoose` with unique idempotency & compound indexes + single-transaction mutation/audit writes) + persistent Railway filesystem volume (`UPLOAD_DIR=/data/uploads`, `4096 MB` initial sizing for ~`2,000` photos + `~60` drawing packages with 80% quota alert, coordinated daily MongoDB + `UPLOAD_DIR` backup + mandatory launch restore test per Dorak rule, and S3-compatible object-storage growth path) + client-side IndexedDB (`Dexie.js`) wiped on logout  
**Testing**: `Vitest` + `Supertest` + `mongodb-memory-server` (unit, seed-normalizer, shift-detection, RBAC, file-hardening, transactional-audit, and chunked-photo/revision-conflict integration tests) + `Playwright` (multi-viewport `1440×900`, `1280×800`, `390×844`, `360×740` zero-overflow & offline E2E verification)  
**Target Platform**: Responsive Desktop & Mobile Web + Offline-Capable PWA (`Vercel` frontend + `Railway` Dockerized API, MongoDB & scheduled jobs)  
**Project Type**: Full-Stack Web Monorepo (`npm` workspaces: `["shared", "server", "client"]`)  
**Performance Goals**: `< 250ms` p95 dashboard/matrix summary aggregation; `< 15s` one-thumb passing mobile inspection; `< 15s` automatic offline queue sync upon connectivity restoration **while the app is open/foregrounded** (with a visible «افتح التطبيق لإتمام المزامنة» state for iOS Safari; no background promise on iOS); `0px` horizontal overflow across all 4 mandatory viewports  
**Constraints**: Strict adherence to `DESIGN.md` (Dorak navy `#04143b` + gold `#d4af37` + `#f4f7fa`/`#ffffff` light identity, `'Cairo'` `letter-spacing: 0` + `tabular-nums`, logical CSS only, `.bidi-ltr` isolation, official `mnu-emblem.png` light-zone + empty zero-shift fallback, initials-only users with no avatar uploads, Section 9 status matrices including 9.1b `unknown`, 9.2 `conflict_review`, and 9.3 derived `license_expired` overlay); internal-only Bearer JWT auth (zero contractor logins); authenticated-only hardened UUID/ULID file downloads; no deprecated `railway.json` or `railway.toml`  
**Scale/Scope**: `8` campus buildings (`DC`, `A`..`G`) + Outdoor Perimeter, **`241` exact seeded spaces** (`47 + 23 + 2 + 55 + 65 + 41 = 233` canonical workbook rooms + `3` enumerated DC rooms `DC-01..DC-03` + `5` enumerated Building B rooms `B001..B102`) × `22` attributes (5 states incl. `unknown`), `33` explicitly categorized MOHESR equipment batches + `7` DC systems, `153` MOHESR Digital Readiness V2 items across `20` storage sub-tables (`2.C_D` merged), `6` official print-ready `@media print` A4 PDF / `ExcelJS` report generators, ~`12` primary screens across desktop and mobile shells

## Constitution Check

*GATE: Evaluated before Phase 0 research, verified after Phase 1 design, and **re-verified after Review Fixes A–D** — **PASS (`0` violations)**.*

| Constitution Principle / Gate | Pre-Research Check | Post-Design Check | Post-Review-Fixes Re-Check | Verification Evidence in Corrected Plan Artifacts |
|-------------------------------|--------------------|-------------------|----------------------------|---------------------------------------------------|
| **I. Visual Identity & Design System Fidelity (`DESIGN.md`)** | PASS | PASS | **PASS** | Tailwind v4 `@theme` tokens from `DESIGN.md` §4; `mnu-emblem.png` in `#f4f7fa` light zone with fixed-size empty `onError` fallback; initials-only user chips (unused avatar surface removed); `shared/src/status-matrices.ts` & `DESIGN.md` §9 explicitly cover §9.1b `unknown` («غير معروف»), §9.2 `conflict_review` («قيد مراجعة التعارض»), and §9.3 derived `license_expired` overlay («ترخيص منتهٍ») without ad-hoc colors |
| **II. Native Arabic-First & RTL Architecture** | PASS | PASS | **PASS** | `<html lang="ar" dir="rtl">`; exclusive `'Cairo'` (`400–800`), `letter-spacing: 0`, `tabular-nums`; logical CSS only; `<BidiLtr>` wrapper; RTL `Recharts` Y-axis; curated 153-item `server/src/seed/data/readiness-prompts-ar.json` eliminates machine-invented runtime prompts; Arabic row-number validation errors on imports |
| **III. Monorepo Layout, Strict TS & Early Cloud Readiness** | PASS | PASS | **PASS** | Root `package.json` workspaces `["shared", "server", "client"]` + `"strict": true`; `.railway/railway.ts` wires `api` to `server/Dockerfile` (repo-root context, npm-workspaces hoisting & `npm prune --omit=dev`, explicit start command, MongoDB readiness ordering, `SEED_DEMO_USERS=false`, `ALLOW_VERCEL_PREVIEWS=false` + `VERCEL_PROJECT_SLUG`, `SCHEDULER_ENABLED=true`); single `/api` `VITE_API_URL` rule; coordinated MongoDB + `UPLOAD_DIR` backup & 80% quota alert; zero `railway.json`/`railway.toml` |
| **IV. Internal University Security, RBAC & Audit Trail** | PASS | PASS | **PASS** | Bearer-only JWT (`Authorization: Bearer <jwt>`), per-request `isActive` DB re-check, `express-rate-limit` on login, `SEED_DEMO_USERS=true` gate + forced first-login password change, shared-tablet logout Dexie/token wipe; `GET /api/users` `admin`-only + minimal `/api/users/directory`; admin archive (`isArchived`) across 5 entities; assigned-inspector/admin re-test authorization; UUID/ULID `fileId` + magic-byte sniffing + SVG `Content-Disposition: attachment`/`nosniff` + per-entity auth + download audit; single-transaction `AuditEntry` covering mutations, logins, downloads, and report exports |
| **V. Field-Ready Mobile UX, Offline Sync & Viewport Gate** | PASS | PASS | **PASS** | `>=44×44px` mobile targets, `>=52px` segmented buttons, `>=16px` inputs, dock safe-area clearance; Dexie chunked photo sync (`clientPhotoId` + `awaiting_photos` + 24h orphan sweep), max-50 sequential batch draining, unique `clientOperationId` DB indexes (`duplicate_noop`), two-way `baseRevision` conflict protection (`conflict_preserved_blocked`, `conflict_review_created`, `rejected_locked`), offline re-tests, multi-obstacle closure rule, immutable `HandoverApprovalSnapshot`, honest iOS foreground sync (`SC-003`) + visible «افتح التطبيق لإتمام المزامنة» pending banner; `Playwright` 4-viewport gate |
| **Canonical Reference Data & Domain Integrity** | PASS | PASS | **PASS** | Provenance (`seededFromSource`, `userModifiedAt`) guarantees re-seeds NEVER overwrite user edits (`skipped_user_modified`); complete 22-attr raw-value table (`unknown` excluded from negative gaps, size-vs-count, general shift detection, separated `labPcCount`/`officePcCount`); explicit 33-row MOHESR category table + `NFKC` + deterministic `seedKey` + Section A placeholder guard & verbatim `hasIssue` rule; exact `20` readiness sub-tables (`2.C_D` merged) + `N-03a`/`N-03b` (`= 153`); exact `241` enumerated spaces; `duplicates-archive/` excluded |

## Project Structure

### Documentation (this feature)

```text
specs/001-mnu-low-current-platform/
├── plan.md                                     # Technical implementation plan (this file)
├── research.md                                 # Phase 0 architectural, 22-attr, 33-row equipment & readiness parsing rules
├── data-model.md                               # Phase 1 shared enums, Mongoose schemas, HandoverApprovalSnapshot & Dexie tables
├── quickstart.md                               # Phase 1 setup, gated seed, cloud deploy, backup/restore & verification guide
├── checklists/
│   ├── requirements.md                         # Built-in specification quality checklist (16/16 passing)
│   └── governance-and-domain.md                # Reviewer-owned 38-item requirements-quality checklist
├── contracts/
│   ├── rest-api.md                             # REST endpoints, RBAC, UserDTO, archive, hardened files & chunked sync contracts
│   └── shared-schemas-and-cloud-iac.md         # Workspace scripts, Section 9 matrices, Vercel, Railway IaC, scheduler & storage resilience
└── tasks.md                                    # Phase 2 task breakdown (generated next by /speckit-tasks after external review)
```

### Source Code (repository root)

```text
.railway/
└── railway.ts                                  # Modern Railway TypeScript IaC (mongo + Dockerfile api + uploads volume + scheduler env)

shared/                                         # Workspace 1: Single-source-of-truth TypeScript & Zod contracts
├── package.json
├── tsconfig.json
└── src/
    ├── index.ts
    ├── enums.ts                                # Roles, FloorLevel, SpaceType (17), RoomAttributeKey (22), RoomAttributeState (5 incl. unknown), MOHESR categories (8), ReadinessSubTableCode (20 incl. 2.C_D)
    ├── status-matrices.ts                      # DESIGN.md Section 9.1, 9.1b, 9.2 (incl. conflict_review), 9.3 (5 stored + derived license_expired), 9.4
    ├── room-attributes.ts                      # 22 smart-room attribute metadata, shift signatures, peripherals grammar & rollup helpers
    └── schemas/                                # Shared Zod request/response DTO & validation schemas (incl. UserDTO, UserDirectoryItemDTO)
        ├── auth.schema.ts
        ├── campus.schema.ts
        ├── equipment.schema.ts
        ├── handover.schema.ts
        ├── readiness.schema.ts
        └── reports.schema.ts

server/                                         # Workspace 2: Express + TypeScript + Mongoose + ExcelJS API
├── Dockerfile                                  # Multi-stage production image from repo root (npm workspaces root install + prune --omit=dev)
├── .env.example
├── package.json
├── tsconfig.json
├── src/
│   ├── index.ts                                # Server bootstrap, MongoDB ping readiness loop, scheduler start, graceful shutdown
│   ├── app.ts                                  # Express app, project-scoped CLIENT_URL / VERCEL_PROJECT_SLUG CORS, GET /api/health
│   ├── config/
│   │   └── env.ts                              # Zod-validated server env (SEED_DEMO_USERS, ALLOW_VERCEL_PREVIEWS, VERCEL_PROJECT_SLUG, SCHEDULER_ENABLED)
│   ├── jobs/
│   │   ├── scheduler.ts                        # Server-side scheduled jobs: 48h obstacle warnings, overdue flagging, 30d license alerts, 24h orphan-photo sweep, 80% UPLOAD_DIR quota alert
│   │   └── backup-restore-verify.ts            # Coordinated daily MongoDB (mongodump) + UPLOAD_DIR (tar.gz) backup & staging restore verification (Dorak Rule)
│   ├── middleware/
│   │   ├── auth.ts                             # Bearer-only JWT verify, per-request isActive DB check, requireRole, login express-rate-limit
│   │   ├── upload.ts                           # Multer UPLOAD_DIR storage, UUID/ULID fileId, magic-byte content sniffing, SVG attachment+nosniff
│   │   └── error-handler.ts                    # Standardized Arabic error envelope
│   ├── models/                                 # Mongoose models matching data-model.md (incl. HandoverApprovalSnapshot, provenance & isArchived)
│   ├── services/
│   │   ├── audit.service.ts                    # Transactional append-only AuditEntry recorder (mutations + logins, file downloads, report exports)
│   │   ├── notification.service.ts             # Deduplicated alert creation (48h, overdue, retest, sync conflict, conflict_review, 30d license, 80% quota)
│   │   ├── excel-spaces.service.ts             # Room-survey ExcelJS importer (general shift detector, row-shape validation, Building F/G rules) & exporter
│   │   ├── excel-equipment.service.ts          # MOHESR Equipment ExcelJS importer (NFKC, 33-row category map, deterministic seedKey, placeholder guard) & exporter
│   │   ├── inspection-sync.service.ts          # Chunked photo gate (awaiting_photos), max-50 batch idempotency, baseRevision two-way conflict engine, offline re-tests & multi-obstacle closure
│   │   └── reports.service.ts                  # Aggregations (HandoverApprovalSnapshot for Certificate #3) & ExcelJS builders for all 6 official reports
│   ├── routes/                                 # Modular Express routers matching contracts/rest-api.md (incl. archive endpoints & /users/directory)
│   └── seed/
│       ├── data/
│       │   └── readiness-prompts-ar.json       # Phase 2 Deliverable: Human-reviewed Arabic prompts (promptAr) for all 153 MOHESR V2 items
│       ├── index.ts                            # Safe idempotent npm run seed (respects seededFromSource/userModifiedAt -> skipped_user_modified; gates demos on SEED_DEMO_USERS=true)
│       ├── parse-equipment-xlsx.ts             # Parses equipment-status-inventory-v2.xlsx (Sec A w/ placeholder guard & 33 Sec B rows w/ NFKC & row-by-row categories)
│       ├── parse-buildings-xlsx.ts             # Parses 5 canonical workbooks (47+23+2+55+65+41=233 rooms + 8 enumerated DC/B spaces = 241, skips duplicates-archive/)
│       ├── parse-readiness-docx.ts             # Parses digital-readiness-checklist-v2.docx (153 items / 20 sub-tables w/ Response split rule + readiness-prompts-ar.json)
│       └── seed-handover-demo.ts               # Seeds vendors, plans (w/ plannedPointCount), points, maps, docs & Building G/E obstacles
└── tests/                                      # Vitest + Supertest + mongodb-memory-server integration suites

client/                                         # Workspace 3: React 19 + Vite + Tailwind v4 + PWA RTL Frontend
├── .env.example                                # VITE_API_URL=/api (single /api convention)
├── index.html                                  # <html lang="ar" dir="rtl">, Cairo font, mnu-emblem.png favicon
├── package.json
├── tsconfig.json
├── vite.config.ts                              # Tailwind v4 + vite-plugin-pwa + /api dev proxy
├── public/
│   └── mnu-emblem.png                          # Copied from reference-data/brand/mnu-emblem.png
└── src/
    ├── styles/
    │   ├── theme.css                           # Exact DESIGN.md @theme tokens, :root vars, .glass-nav, .bidi-ltr
    │   └── print.css                           # @media print A4 masthead, Cairo tables & signature blocks (deliberate client-side PDF print strategy)
    ├── lib/
    │   ├── api-client.ts                       # Single-/api VITE_API_URL fetch wrapper + Bearer-only auth + Arabic toast errors
    │   └── auth-context.tsx                    # Role-aware session context, forced password-change gate & full Dexie/token wipe on logout
    ├── offline/
    │   ├── db.ts                               # Dexie.js IndexedDB tables (assignedPointsCache w/ revision & obstacles, offlineInspectionQueue, offlinePhotoBlobs)
    │   └── use-offline-sync.ts                 # Foreground online/visibility sync, chunked photo upload, max-50 sequential batch drain & iOS «افتح التطبيق لإتمام المزامنة» banner
    ├── components/
    │   ├── shell/                              # AppShell, DesktopHeader (80px, initials-only user block), MobileTopBar (60px), MobileDock, BrandLockup
    │   ├── ui/                                 # StatusBadge (§9 incl. unknown, conflict_review, derived license_expired), BidiLtr, KpiCard, ProgressBar, AuditTimeline, ModalOrSheet
    │   └── maps/                               # FloorPlanViewer (pdfjs-dist + react-zoom-pan-pinch + in-layer markers + per-page PDF normalization + nudge mode)
    └── pages/
        ├── LoginPage.tsx                       # Login + forced first-login password change flow
        ├── DashboardPage.tsx                   # KPIs + Building × System Progress Matrix + charts + alerts
        ├── BuildingsAndSpacesPage.tsx          # Spatial tree (mdfCount) + 22-attr smart room table/cards (5 states incl. unknown) + Excel import + admin archive
        ├── SpaceDetailPage.tsx                 # 22-attribute editor + separated lab/office PCs + linked points + audit log
        ├── SystemsAndEquipmentPage.tsx         # Systems catalog + MOHESR Sec A (canonical status + hasIssue), Sec B (5 stored + derived isLicenseExpired + mapPosition) & Summary matrix
        ├── HandoverAndInspectionsPage.tsx      # Handover plans (plannedPointCount, HandoverApprovalSnapshot) + one-thumb mobile فحصي + offline re-tests
        ├── ObstaclesPage.tsx                   # Lifecycle filters (incl. conflict_review resolution), overdue chips & authorized assigned-inspector/admin re-test modal
        ├── DigitalReadinessPage.tsx            # MOHESR V2 6 Sections / 20 sub-tables (2.C_D) / 153 items (authored promptAr + user/vendor remediation owner + interactive_screens_count)
        ├── MapsAndDocumentsPage.tsx            # Interactive floor plans (room, equipment & handover markers) + versioned As-Built/CAD/OTDR hub
        ├── VendorsAndUsersPage.tsx             # Non-login Contractors Directory + admin-only User management (initials only)
        └── ReportsCenterPage.tsx               # 6 official reports (@media print A4 PDF from /data + ExcelJS download; Certificate #3 from HandoverApprovalSnapshot)

e2e/                                            # Playwright end-to-end & DESIGN.md §11 viewport verification tests
├── playwright.config.ts                        # Projects for 1440×900, 1280×800, 390×844, 360×740
└── viewport-and-workflows.spec.ts

package.json                                    # Root npm workspaces & unified scripts
vercel.json                                     # Root Vercel SPA build & rewrite config
```

**Structure Decision**: Selected a 3-workspace TypeScript monorepo (`shared/`, `server/`, `client/`) managed from root `package.json`, accompanied by `.railway/railway.ts`, `server/Dockerfile`, `vercel.json`, and `e2e/`. This structure satisfies Constitution Principle III while enabling independent Vercel static/SPA hosting for `client/` and containerized Railway deployment with persistent volume storage, scheduled jobs, and coordinated backup/restore for `server/`.

## Phased Implementation & Early Cloud Delivery Strategy

1. **Phase 1 — Setup & Workspace Scaffolding**: Initialize root `package.json` workspaces, strict `tsconfig` inheritance, `shared/` canonical Section 9 status matrices (incl. §9.1b `unknown`, §9.2 `conflict_review`, §9.3 derived `license_expired`), 22 room attributes + peripherals grammar, 20 readiness sub-table codes (`2.C_D`), and `Zod` schemas (`UserDTO`, `UserDirectoryItemDTO`), Tailwind v4 `DESIGN.md` tokens, and copy `reference-data/brand/mnu-emblem.png` into `client/public/`.
2. **Phase 2 — Foundational Backend, Dorak Shell, Safe MNU Seed Pipeline, Scheduler & Early Cloud Deployment (`Vercel` + `Railway`)**:
   - Stand up Express + Mongoose models/indexes (including provenance `seededFromSource`/`userModifiedAt`, `isArchived`, `HandoverApprovalSnapshot`, unique `clientOperationId` on `InspectionRecord` & `Obstacle`, UUID/ULID `StoredFile.fileId`), MongoDB ping readiness loop, `GET /api/health` (with `uploadVolumeUsagePct`), Bearer-only JWT auth + per-request `isActive` check + `express-rate-limit` + `requireRole`, hardened `Multer` `/api/files/:fileId` (magic-byte sniffing, SVG `attachment` + `nosniff`, per-entity auth, download audit), single-transaction `AuditEntry` service, and `server/src/jobs/scheduler.ts` (48h deadline warnings, overdue flagging, 30d license alerts, 24h orphan-photo sweep, 80% disk quota alert).
   - **Author Phase 2 Seed Deliverables**:
     - `server/src/seed/data/readiness-prompts-ar.json`: human-reviewed Arabic prompts (`promptAr`) for all 153 MOHESR Digital Readiness V2 items (zero runtime machine-invented prompts).
     - Idempotent, edit-preserving `npm run seed` (`seededFromSource: true`, skipping `userModifiedAt !== null` as `skipped_user_modified`; demo accounts created ONLY when `SEED_DEMO_USERS=true` with `mustChangePassword: true`; exact `241` enumerated spaces, 33 row-by-row equipment categories with `NFKC` & placeholder guard, 153 readiness items across 20 sub-tables).
   - Stand up the Dorak-sibling RTL `AppShell` (`DesktopHeader` `80px` initials-only user chip, `MobileTopBar` `60px`, `MobileDock`, `BrandLockup` with empty-slot fallback, `LoginPage` + forced password change + full Dexie/token logout wipe).
   - Author `vercel.json`, `.railway/railway.ts` (`railway/iac` wired to `server/Dockerfile`, repo-root context, start command, `SEED_DEMO_USERS="false"`, `ALLOW_VERCEL_PREVIEWS="false"`, `VERCEL_PROJECT_SLUG`), `server/Dockerfile` (npm-workspaces root install + `npm prune --omit=dev`), `.env.example` (single `/api` `VITE_API_URL`), and document the coordinated MongoDB + `UPLOAD_DIR` backup & staging restore test gate.
3. **Phase 3 — Executive Dashboard, `Building × System` Progress Matrix & Internal Role/Vendor Governance (`US1` + `US6` — MVP)**: Campus KPIs, desktop/mobile `Building × System` Progress Matrix with cell click-through, RTL `Recharts` analytics, forced first-login password change, header notification bell & Audit Timeline drawer, non-login Contractors Directory (`Teletech`, `WE`, `Orange`), and `admin`-only Users management + minimal `/api/users/directory`.
4. **Phase 4 — Campus Hierarchy, Buildings/Floors/Spaces & 22-Column Room Smart-Readiness Matrix with Excel Import/Export (`US2`)**: Buildings (`mdfCount`), floors, 17 space types, 22-attribute 5-state room profile CRUD (`unknown` excluded from gaps, size-vs-count, Building F `nameAr` fallback, `labPcCount`/`officePcCount`), Excel import (general column-shift detection & Arabic row-shape validation) and `.xlsx` export, and admin archive/unarchive.
5. **Phase 5 — Interactive Floor/Campus Plan Viewer & Versioned Engineering Documents Hub (`US5`)**: `pdfjs-dist` + `react-zoom-pan-pinch` viewer with markers anchored INSIDE the transformed layer, per-page PDF rotation/dimension normalization, revision-persistent `(xPercent, yPercent, pageNumber)` markers for rooms + equipment + handover points + "Verify / Nudge Markers" mode, system filter chips, blocked danger rings, and `v1`/`v2` As-Built/CAD/OTDR document repository.
6. **Phase 6 — Systems Registry, Licenses/Warranties & MOHESR Equipment Status Inventory with Dynamic Summary Matrix & Excel Import/Export (`US4`)**: Extensible 3-domain Systems Registry, MOHESR Section A (`7` DC systems with canonical `status` + verbatim `hasIssue` rule), Section B (`33` batches + optional `mapPosition` + rack U-capacity + derived `isLicenseExpired` overlay + 30-day scheduled alerts), dynamic 5-status Category × Status Summary matrix + expired-licences overlay counter, and Excel import/export with loud row-shape validation.
7. **Phase 7 — Handover Plans, Handover Points, Mobile Field Inspection with Offline IndexedDB Sync & Obstacle Lifecycle (`US3`)**: Handover plans (`plannedPointCount`), `HandoverApprovalSnapshot` approval lock + admin exception notes, `Dexie.js` + `vite-plugin-pwa` offline `فحصي` (foreground auto-sync + iOS «افتح التطبيق لإتمام المزامنة» pending state), chunked photo upload (`clientPhotoId` + `awaiting_photos`), max-50 sequential batch `POST /api/inspections/sync` with `baseRevision` two-way conflict engine (`conflict_preserved_blocked`, `conflict_review_created`, `rejected_locked`, `duplicate_noop`), `conflict_review` confirm/discard flow, offline obstacle re-tests with assigned-inspector/admin authorization, and multi-obstacle point-pass closure rule.
8. **Phase 8 — MOHESR Digital Readiness Checklist V2 (`US6`)**: Interactive `6`-Section / `20`-sub-table (`2.C_D`) / `153`-item checklist (`promptAr` from seed file, live `interactive_screens_count` and inventory indicators, evidence links, internal `User` OR `Vendor` remediation owner, and General Notes).
9. **Phase 9 — Official `A4 PDF` Print & `Excel` Reports Hub (`US6`)**: All `6` official client-side `@media print` A4 PDF (Certificate #3 strictly from `HandoverApprovalSnapshot`) & `#04143B` `ExcelJS` reports (internal reports 1–4 100% Arabic RTL, Ministry reports 5–6 bilingual MOHESR) with export audit entries.
10. **Phase 10 — Final Integration, Backup/Restore Gate & Mandatory `Playwright` Viewport Verification**: `Vitest`/`Supertest` API/RBAC/seed/sync/file-hardening suites, coordinated MongoDB + `UPLOAD_DIR` staging restore verification (`backup-restore-verify.ts`), and `Playwright` verification across `1440×900`, `1280×800`, `390×844`, and `360×740` (`scrollWidth <= clientWidth`).

## Complexity Tracking

> **0 Constitution Check violations.** Every architectural component maps directly to a non-negotiable requirement in `constitution.md`, `DESIGN.md`, or `spec.md`.
